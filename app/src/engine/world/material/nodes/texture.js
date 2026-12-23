// Texture and pattern nodes of the material graph (docs/concepts/world-studio.md §7.2): images, normal maps, bump,
// gradients of the shared gradient model, and the repeating patterns. Written against the algebra of ../cpu.js.
import { VECTOR, UNIT, COLOR } from "./common.js";
import { fractal, distort } from "./noise.js";

const TAU = Math.PI * 2;
const IMAGE = {
  image: { type: "image", static: true, def: null },
  uv: { type: "int", static: true, def: 0, min: 0, max: 7, hidden: true },
  offset: { type: "vec2", flag: true, def: [0, 0] },
  rotation: { type: "float", flag: true, def: 0 },
  scale: { type: "vec2", flag: true, def: [1, 1] },
};

/** UV coordinates after KHR_texture_transform (rotation in radians). */
function imageUv(O, i, c) {
  if (i.linked("vector")) return O.vec(O.comp(i("vector"), 0), O.comp(i("vector"), 1));
  const uv = c.geo(i("uv") ? `uv${i("uv")}` : "uv");
  if (!["offset", "rotation", "scale"].some((k) => i.used(k))) return uv;
  const s = i("scale");
  const r = i("rotation");
  const [x, y] = [O.mul(O.comp(uv, 0), O.comp(s, 0)), O.mul(O.comp(uv, 1), O.comp(s, 1))];
  const [cos, sin] = [O.cos(r), O.sin(r)];
  return O.add(O.vec(O.add(O.mul(x, cos), O.mul(y, sin)), O.sub(O.mul(y, cos), O.mul(x, sin))), i("offset"));
}

/** Projects an image along the three axes of the object and blends by the direction of the surface. */
function triplanar(O, look, i, c, sharp) {
  const s = i("scale");
  const p = c.geo("position");
  const n = O.abs(c.geo("normal"));
  const w = O.pow(n, O.vec(sharp, sharp, sharp));
  const sum = O.max(O.add(O.comp(w, 0), O.comp(w, 1), O.comp(w, 2)), 1e-5);
  const side = (a, b) => look(O.add(O.vec(O.mul(O.comp(p, a), O.comp(s, 0)), O.mul(O.comp(p, b), O.mul(O.comp(s, 1), -1))), i("offset")));
  const [x, y, z] = [side(2, 1), side(0, 2), side(0, 1)];
  if (!x) return null;
  return O.div(O.add(O.mul(x, O.comp(w, 0)), O.mul(y, O.comp(w, 1)), O.mul(z, O.comp(w, 2))), sum);
}

function lookup(O, i, c) {
  const ref = i("image");
  if (!ref) {
    c.problem("no-image", "No image is chosen.");
    return null;
  }
  const look = (uv) => O.image(ref, uv);
  const kind = i("projection");
  const px = kind === "box" || kind === "triplanar" ? triplanar(O, look, i, c, kind === "box" ? 24 : 4) : look(imageUv(O, i, c));
  if (!px) c.problem("missing-image", "The image is missing or cannot be read.");
  return px;
}

const wave = (O, x, profile) => {
  if (profile === "saw") return O.fract(x);
  if (profile === "triangle") return O.abs(O.sub(O.mul(O.fract(x), 2), 1));
  return O.add(0.5, O.mul(O.sin(O.mul(x, TAU)), 0.5));
};

/** The ramp parameter of a gradient shape for a point centered on (0.5, 0.5). */
function gradientParam(O, shape, p) {
  const [x, y, z] = [0, 1, 2].map((k) => O.comp(p, k));
  if (shape === "radial") return O.mul(O.length(O.vec(O.sub(x, 0.5), O.sub(y, 0.5))), 2);
  if (shape === "spherical") return O.length(O.vec(x, y, z));
  if (shape === "conic") return O.fract(O.add(O.div(O.atan2(O.sub(y, 0.5), O.sub(x, 0.5)), TAU), 1));
  return x;
}
/** Repeat, reflect and steps of the shared model (`spreadT` and `stepT` in engine/paint/gradient.js). */
export function rampParam(O, g, t) {
  let u = t;
  if (g.spread === "repeat") u = O.fract(u);
  else if (g.spread === "reflect") u = O.sub(1, O.abs(O.sub(O.mul(O.fract(O.mul(u, 0.5)), 2), 1)));
  return O.sat(u); // steps are part of the lookup table
}
const RAMP = { type: "gradient", def: { gradient: { stops: [{ o: 0, color: "#000000", alpha: 1 }, { o: 1, color: "#ffffff", alpha: 1 }] } } };

export const TEXTURE = {
  "texture.image": {
    group: "texture",
    inputs: { ...IMAGE, projection: { type: "enum", static: true, def: "uv", of: ["uv", "triplanar", "box"] }, factor: { type: "vec4", flag: true, def: [1, 1, 1, 1], hidden: true }, vector: { type: "vec3", def: null, optional: true } },
    outputs: { color: "color", alpha: "float", r: "float", g: "float", b: "float", a: "float" },
    run(O, i, c) {
      let px = lookup(O, i, c) || O.vec(1, 1, 1, 1);
      if (i.used("factor")) px = O.mul(px, i("factor"));
      const [r, g, b, a] = [0, 1, 2, 3].map((k) => O.comp(px, k));
      return { color: O.vec(r, g, b), alpha: a, r, g, b, a };
    },
  },
  "texture.normal": {
    group: "texture",
    inputs: { ...IMAGE, strength: { type: "float", def: 1, min: -10, max: 10, soft: 2 }, vector: { type: "vec3", def: null, optional: true } },
    outputs: { normal: "normal" },
    run(O, i, c) {
      const px = lookup(O, i, c);
      return { normal: px ? O.normalMap(px, i("strength")) : null };
    },
  },
  "normal.bump": {
    group: "texture",
    inputs: { height: { type: "float", def: 0.5, min: 0, max: 1, link: true }, strength: { type: "float", def: 1, min: -10, max: 10, soft: 2 }, distance: { type: "float", def: 0.02, min: 0, max: 10, soft: 0.2, step: 0.001, unit: "m" } },
    outputs: { normal: "normal" },
    run: (O, i) => ({ normal: i.linked("height") ? O.bump((shift) => i.at(shift, "height"), i("strength"), i("distance")) : null }),
  },
  "normal.mix": {
    group: "texture",
    inputs: { a: { type: "normal", def: null }, b: { type: "normal", def: null }, factor: UNIT(0.5) },
    outputs: { normal: "normal" },
    run(O, i) {
      const [a, b] = [i("a"), i("b")];
      return { normal: a && b ? O.normalMix(a, b, i("factor")) : a || b };
    },
  },
  "texture.gradient": {
    group: "texture",
    inputs: { vector: VECTOR("uv"), scale: { type: "float", def: 1, min: 0, max: 100, soft: 10 }, shape: { type: "enum", static: true, def: "linear", of: ["linear", "radial", "conic", "spherical"] }, ramp: RAMP },
    outputs: { color: "color", alpha: "float", value: "float" },
    run(O, i) {
      const g = i("ramp");
      const t = O.mul(gradientParam(O, i("shape"), i("vector")), i("scale"));
      const px = O.ramp(g, rampParam(O, g, t), i.key("ramp"));
      return { color: O.vec(O.comp(px, 0), O.comp(px, 1), O.comp(px, 2)), alpha: O.comp(px, 3), value: rampParam(O, g, t) };
    },
  },
  "texture.meshGradient": {
    group: "texture",
    inputs: { vector: VECTOR("uv"), mesh: { type: "mesh", def: { mesh: { type: "mesh", rows: 1, cols: 1, smooth: true, points: [["#f7b267", 0, 0], ["#f25c54", 1, 0], ["#4f5d95", 0, 1], ["#2ec4b6", 1, 1]].map(([color, x, y]) => ({ x, y, color, alpha: 1, l: [0, 0], r: [0, 0], t: [0, 0], b: [0, 0] })) } } } },
    outputs: { color: "color", alpha: "float" },
    run(O, i) {
      const v = i("vector");
      const px = O.meshGradient(i("mesh"), O.vec(O.comp(v, 0), O.comp(v, 1)), i.key("mesh"));
      return { color: O.vec(O.comp(px, 0), O.comp(px, 1), O.comp(px, 2)), alpha: O.comp(px, 3) };
    },
  },
  "texture.checker": {
    group: "texture",
    inputs: { vector: VECTOR("uv"), scale: { type: "float", def: 8, min: 0, max: 1000, soft: 32 }, color1: COLOR("#e6e6e6"), color2: COLOR("#2f2f33") },
    outputs: { color: "color", value: "float" },
    run(O, i) {
      const p = O.floor(O.add(O.mul(i("vector"), i("scale")), 1e-4));
      const value = O.mod(O.add(O.comp(p, 0), O.comp(p, 1), O.comp(p, 2)), 2);
      return { value, color: O.mix(i("color1"), i("color2"), value) };
    },
  },
  "texture.bricks": {
    group: "texture",
    inputs: {
      vector: VECTOR("uv"),
      columns: { type: "float", def: 4, min: 0.1, max: 200, soft: 20, step: 1 },
      rows: { type: "float", def: 8, min: 0.1, max: 200, soft: 40, step: 1 },
      offset: UNIT(0.5),
      mortar: { type: "float", def: 0.06, min: 0, max: 0.5 },
      smooth: UNIT(0.3),
      variation: UNIT(0.5),
      color1: COLOR("#9c4a34"),
      color2: COLOR("#6f2f22"),
      mortarColor: COLOR("#b8b2a6"),
    },
    outputs: { color: "color", height: "float", value: "float" },
    run(O, i) {
      const v = i("vector");
      const [cols, rows] = [i("columns"), i("rows")];
      const y = O.mul(O.comp(v, 1), rows);
      const row = O.floor(y);
      const x = O.add(O.mul(O.comp(v, 0), cols), O.mul(O.mod(row, 2), i("offset")));
      // columns and rows repeat after one tile, so that the pattern of the colors tiles as well
      const cell = O.vec(O.mod(O.floor(x), O.max(O.floor(cols), 1)), O.mod(row, O.max(O.floor(rows), 1)), 7);
      const value = O.comp(O.hash(cell), 0);
      const [fx, fy] = [O.fract(x), O.fract(y)];
      // the joint has the same width in both directions
      const dx = O.div(O.min(fx, O.sub(1, fx)), cols);
      const dy = O.div(O.min(fy, O.sub(1, fy)), rows);
      const joint = O.div(O.mul(i("mortar"), 0.5), rows);
      const height = O.smoothstep(joint, O.add(O.mul(joint, O.add(1, O.mul(i("smooth"), 2))), 1e-5), O.min(dx, dy));
      const brick = O.mix(i("color1"), i("color2"), O.mul(value, i("variation")));
      return { value, height, color: O.mix(i("mortarColor"), brick, height) };
    },
  },
  "texture.wave": {
    group: "texture",
    inputs: {
      vector: VECTOR("object"),
      scale: { type: "float", def: 5, min: 0, max: 1000, soft: 30 },
      distortion: { type: "float", flag: true, def: 0, min: 0, max: 50, soft: 10 },
      detail: { type: "float", def: 1.5, min: 0, max: 50, soft: 10 },
      shape: { type: "enum", static: true, def: "bands", of: ["bands", "rings"] },
      axis: { type: "enum", static: true, def: "x", of: ["x", "y", "z", "diagonal"] },
      profile: { type: "enum", static: true, def: "sine", of: ["sine", "saw", "triangle"] },
    },
    outputs: { value: "float" },
    run(O, i) {
      const p = i("vector");
      const [x, y, z] = [0, 1, 2].map((k) => O.comp(p, k));
      const axis = i("axis");
      let t;
      if (i("shape") === "rings") t = O.length(axis === "x" ? O.vec(y, z) : axis === "y" ? O.vec(x, z) : axis === "z" ? O.vec(x, y) : p);
      else t = axis === "diagonal" ? O.mul(O.add(x, y, z), 1 / Math.sqrt(3)) : { x, y, z }[axis];
      t = O.mul(t, i("scale"));
      if (i.used("distortion")) t = O.add(t, O.mul(O.sub(fractal(O, O.mul(p, i("detail")), { octaves: 3 }), 0.5), i("distortion")));
      return { value: wave(O, t, i("profile")) };
    },
  },
  "texture.wood": {
    group: "texture",
    inputs: { vector: VECTOR("object"), scale: { type: "float", def: 1, min: 0, max: 100, soft: 10 }, rings: { type: "float", def: 9, min: 0, max: 100, soft: 30 }, distortion: { type: "float", def: 0.07, min: 0, max: 2, soft: 0.6 }, grain: UNIT(0.35), light: COLOR("#c98f55"), dark: COLOR("#6f4322") },
    outputs: { color: "color", value: "float" },
    run(O, i) {
      const p = O.mul(i("vector"), i("scale"));
      const [x, y, z] = [0, 1, 2].map((k) => O.comp(distort(O, p, i("distortion"), 1.5), k));
      // a trunk along X, its middle beside the object: long curved rings on the sides, circles on the ends
      const ring = O.fract(O.mul(O.length(O.vec(O.add(y, 0.7), O.mul(O.add(z, 0.4), 0.9), O.mul(x, 0.04))), i("rings")));
      const band = O.mul(O.smoothstep(0, 0.75, ring), O.sub(1, O.smoothstep(0.86, 1, ring)));
      const fiber = fractal(O, O.mul(p, O.vec(4, 90, 90)), { octaves: 2 });
      const value = O.sat(O.add(O.mul(band, 0.85), O.mul(O.sub(fiber, 0.5), i("grain"), 1.6)));
      return { value, color: O.mix(i("light"), i("dark"), value) };
    },
  },
  "texture.marble": {
    group: "texture",
    inputs: { vector: VECTOR("object"), scale: { type: "float", def: 1.6, min: 0, max: 100, soft: 10 }, veins: { type: "float", def: 1, min: 0, max: 4 }, turbulence: { type: "float", def: 1.4, min: 0, max: 10, soft: 4 }, base: COLOR("#eeebe6"), vein: COLOR("#5d5f66") },
    outputs: { color: "color", value: "float" },
    run(O, i) {
      const p = O.mul(i("vector"), i("scale"));
      const q = distort(O, p, O.mul(i("turbulence"), 0.45), 1.1);
      const fine = fractal(O, O.mul(q, 1.7), { style: "ridged", octaves: 5 });
      const wide = fractal(O, q, { octaves: 4 });
      const vein = O.smoothstep(0.62, 0.98, fine);
      const value = O.sat(O.mul(O.add(O.mul(vein, O.smoothstep(0.35, 0.65, wide)), O.mul(O.sub(1, wide), 0.18)), i("veins")));
      return { value, color: O.mix(i("base"), i("vein"), value) };
    },
  },
};
