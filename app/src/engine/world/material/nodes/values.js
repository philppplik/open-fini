// Input, color, math and utility nodes of the material graph (docs/concepts/world-studio.md §7.2), written against the
// algebra of ../cpu.js.
import { VECTOR, UNIT, COLOR, rotate, luminance } from "./common.js";
import { rampParam } from "./texture.js";

const FLOAT = (def, o = {}) => ({ type: "float", def, ...o });
const VEC = (def = [0, 0, 0], o = {}) => ({ type: "vec3", def, ...o });
const c3 = (O, v) => [0, 1, 2].map((k) => O.comp(v, k));

export const INPUT = {
  "input.value": { group: "input", inputs: { value: FLOAT(0.5) }, outputs: { value: "float" }, run: (O, i) => ({ value: i("value") }) },
  "input.color": { group: "input", inputs: { color: COLOR("#cccccc") }, outputs: { color: "color" }, run: (O, i) => ({ color: i("color") }) },
  "input.vector": { group: "input", inputs: { vector: VEC() }, outputs: { vector: "vec3" }, run: (O, i) => ({ vector: i("vector") }) },
  "input.coords": {
    group: "input",
    inputs: {},
    outputs: { uv: "vec3", object: "vec3", world: "vec3", normal: "vec3", normalWorld: "vec3" },
    run: (O, i, c) => ({ uv: () => O.vec(O.comp(c.geo("uv"), 0), O.comp(c.geo("uv"), 1), 0), object: () => c.geo("position"), world: () => c.geo("positionWorld"), normal: () => c.geo("normal"), normalWorld: () => c.geo("normalWorld") }),
  },
  "input.view": {
    group: "input",
    inputs: {},
    outputs: { direction: "vec3", distance: "float", screen: "vec2" },
    view: true, // depends on the camera: cannot be baked
    run: (O, i, c) => ({ direction: () => c.geo("viewDir"), distance: () => c.geo("cameraDistance"), screen: () => c.geo("screen") }),
  },
  /**
   * Time that closes: all outputs are the same at the start and at the end of a loop (`seconds` with the help of `fade`),
   * so an animation repeats without a jump. `length` 0 is the length of the timeline.
   */
  "input.time": {
    group: "input",
    time: true,
    inputs: { amount: UNIT(1), speed: FLOAT(1, { min: 0, max: 100, soft: 5 }), length: FLOAT(0, { min: 0, max: 3600, soft: 20, unit: "s" }) },
    outputs: { drift: "vec3", turns: "float", fade: "float", seconds: "float", before: "float" },
    run(O, i, c) {
      const own = i("length");
      const span = O.max(O.select(O.lt(0, own), own, O.comp(c.time(), 1)), 1e-3);
      const fade = O.fract(O.div(O.comp(c.time(), 0), span));
      const way = O.mul(i("amount"), i("speed"), span); // how far it goes in one loop
      const seconds = O.mul(fade, way);
      const angle = O.mul(fade, Math.PI * 2);
      const r = O.div(way, Math.PI * 2);
      return {
        fade,
        seconds,
        // the same movement one loop earlier: mix(at seconds, at before, fade) flows on and on without a jump
        before: () => O.sub(seconds, way),
        // once around a circle through the start
        drift: () => O.vec(O.mul(r, O.sin(angle)), O.mul(r, O.sub(1, O.cos(angle))), 0),
        // whole turns only: for what repeats after 1, such as waves
        turns: () => O.mul(fade, O.ceil(O.sub(way, 1e-3))),
      };
    },
  },
  "input.object": { group: "input", inputs: {}, outputs: { random: "float" }, run: (O, i, c) => ({ random: c.geo("random") }) },
  "input.vertexColor": {
    group: "input",
    inputs: {},
    outputs: { color: "color", alpha: "float" },
    run(O, i, c) {
      const v = c.geo("vertexColor");
      return { color: O.vec(...c3(O, v)), alpha: O.comp(v, 3) };
    },
  },
  "input.facing": {
    group: "input",
    inputs: { ior: FLOAT(1.45, { min: 1, max: 5 }), power: FLOAT(1, { min: 0.05, max: 10 }) },
    outputs: { facing: "float", fresnel: "float" },
    view: true,
    run(O, i, c) {
      const cos = O.sat(O.abs(O.dot(c.geo("normalWorld"), c.geo("viewDir"))));
      return {
        facing: () => O.pow(O.sub(1, cos), i("power")),
        fresnel() {
          // unpolarized Fresnel reflectance of a dielectric
          const n = i("ior");
          const g = O.sqrt(O.add(O.sub(O.mul(n, n), 1), O.mul(cos, cos)));
          const a = O.div(O.sub(g, cos), O.add(g, cos));
          const b = O.div(O.sub(O.mul(O.add(g, cos), cos), 1), O.add(O.mul(O.sub(g, cos), cos), 1));
          return O.mul(0.5, a, a, O.add(1, O.mul(b, b)));
        },
      };
    },
  },
};

const BLEND = {
  mix: (O, a, b) => b,
  multiply: (O, a, b) => O.mul(a, b),
  screen: (O, a, b) => O.sub(1, O.mul(O.sub(1, a), O.sub(1, b))),
  overlay: (O, a, b) => O.mix(O.mul(2, a, b), O.sub(1, O.mul(2, O.sub(1, a), O.sub(1, b))), O.sub(1, O.lt(a, 0.5))),
  "soft-light": (O, a, b) => O.add(O.mul(a, a, O.sub(1, O.mul(2, b))), O.mul(2, a, b)),
  add: (O, a, b) => O.add(a, b),
  subtract: (O, a, b) => O.sub(a, b),
  difference: (O, a, b) => O.abs(O.sub(a, b)),
  darken: (O, a, b) => O.min(a, b),
  lighten: (O, a, b) => O.max(a, b),
  divide: (O, a, b) => O.div(a, O.max(b, 1e-4)),
  dodge: (O, a, b) => O.min(O.div(a, O.max(O.sub(1, b), 1e-4)), 1),
  burn: (O, a, b) => O.sub(1, O.min(O.div(O.sub(1, a), O.max(b, 1e-4)), 1)),
};

/** Hue (0..1), saturation, value of a color. */
function toHsv(O, c) {
  const [r, g, b] = c3(O, c);
  const hi = O.max(r, g, b);
  const lo = O.min(r, g, b);
  const d = O.sub(hi, lo);
  const e = O.max(d, 1e-10);
  const isR = O.sub(1, O.lt(r, hi));
  const isG = O.mul(O.sub(1, isR), O.sub(1, O.lt(g, hi)));
  const h = O.select(isR, O.div(O.sub(g, b), e), O.select(isG, O.add(2, O.div(O.sub(b, r), e)), O.add(4, O.div(O.sub(r, g), e))));
  return O.vec(O.fract(O.add(O.div(h, 6), 1)), O.div(d, O.max(hi, 1e-10)), hi);
}
function fromHsv(O, c) {
  const [h, s, v] = c3(O, c);
  const k = (n) => O.sat(O.sub(O.abs(O.sub(O.mul(O.fract(O.add(h, n)), 6), 3)), 1));
  return O.mul(O.mix(O.vec(1, 1, 1), O.vec(k(0), k(2 / 3), k(1 / 3)), O.sat(s)), v);
}

export const COLORS = {
  "color.mix": {
    group: "color",
    inputs: { a: COLOR("#808080"), b: COLOR("#ffffff"), factor: UNIT(0.5), blend: { type: "enum", static: true, def: "mix", of: Object.keys(BLEND) } },
    outputs: { color: "color" },
    run: (O, i) => ({ color: O.mix(i("a"), O.max((BLEND[i("blend")] || BLEND.mix)(O, i("a"), i("b")), 0), O.sat(i("factor"))) }),
  },
  "color.ramp": {
    group: "color",
    inputs: { value: UNIT(0.5), ramp: { type: "gradient", def: { gradient: { stops: [{ o: 0, color: "#000000", alpha: 1 }, { o: 1, color: "#ffffff", alpha: 1 }] } } } },
    outputs: { color: "color", alpha: "float", value: "float" },
    run(O, i) {
      const px = O.ramp(i("ramp"), rampParam(O, i("ramp"), i("value")), i.key("ramp"));
      const color = O.vec(...c3(O, px));
      return { color, alpha: O.comp(px, 3), value: () => luminance(O, color) };
    },
  },
  "color.adjust": {
    group: "color",
    inputs: { color: COLOR("#cccccc"), hue: FLOAT(0, { flag: true, min: -180, max: 180, step: 1, unit: "°" }), saturation: FLOAT(1, { flag: true, min: 0, max: 4, soft: 2 }), value: FLOAT(1, { flag: true, min: 0, max: 10, soft: 2 }), contrast: FLOAT(1, { flag: true, min: 0, max: 10, soft: 2 }), gamma: FLOAT(1, { flag: true, min: 0.05, max: 10, soft: 3 }) },
    outputs: { color: "color" },
    run(O, i) {
      let c = i("color");
      if (["hue", "saturation", "value"].some((k) => i.used(k))) {
        const h = toHsv(O, c);
        c = fromHsv(O, O.vec(O.fract(O.add(O.comp(h, 0), O.div(i("hue"), 360), 1)), O.mul(O.comp(h, 1), i("saturation")), O.mul(O.comp(h, 2), i("value"))));
      }
      if (i.used("contrast")) c = O.max(O.add(O.mul(O.sub(c, 0.18), i("contrast")), 0.18), 0); // around middle gray
      if (i.used("gamma")) c = O.pow(c, O.div(1, O.max(i("gamma"), 0.01)));
      return { color: c };
    },
  },
  "color.invert": { group: "color", inputs: { color: COLOR("#cccccc"), factor: UNIT(1) }, outputs: { color: "color" }, run: (O, i) => ({ color: O.mix(i("color"), O.max(O.sub(1, i("color")), 0), i("factor")) }) },
  "color.levels": {
    group: "color",
    inputs: { value: UNIT(0.5), low: UNIT(0), high: UNIT(1), gamma: FLOAT(1, { flag: true, min: 0.05, max: 10, soft: 3 }), outLow: UNIT(0), outHigh: UNIT(1) },
    outputs: { value: "float" },
    run(O, i) {
      const t = O.sat(O.div(O.sub(i("value"), i("low")), O.max(O.sub(i("high"), i("low")), 1e-5)));
      return { value: O.mix(i("outLow"), i("outHigh"), i.used("gamma") ? O.pow(t, O.div(1, O.max(i("gamma"), 0.01))) : t) };
    },
  },
  "color.blackbody": {
    group: "color",
    inputs: { kelvin: FLOAT(3200, { min: 1000, max: 15000, step: 100, unit: "K" }) },
    outputs: { color: "color" },
    run(O, i) {
      // a fit of the Planckian locus (Krystek's u, v), as linear sRGB with the brightest channel at 1
      const k = O.clamp(i("kelvin"), 1000, 15000);
      const k2 = O.mul(k, k);
      const u = O.div(O.add(0.860117757, O.mul(k, 1.54118254e-4), O.mul(k2, 1.28641212e-7)), O.add(1, O.mul(k, 8.42420235e-4), O.mul(k2, 7.08145163e-7)));
      const v = O.div(O.add(0.317398726, O.mul(k, 4.22806245e-5), O.mul(k2, 4.20481691e-8)), O.add(1, O.mul(k, -2.89741816e-5), O.mul(k2, 1.61456053e-7)));
      const d = O.add(O.sub(O.mul(u, 2), O.mul(v, 8)), 4);
      const x = O.div(O.mul(u, 3), d);
      const y = O.div(O.mul(v, 2), d);
      const X = O.div(x, y);
      const Z = O.div(O.sub(O.sub(1, x), y), y);
      const rgb = O.max(O.vec(O.add(O.mul(X, 3.2404542), -1.5371385, O.mul(Z, -0.4985314)), O.add(O.mul(X, -0.969266), 1.8760108, O.mul(Z, 0.041556)), O.add(O.mul(X, 0.0556434), -0.2040259, O.mul(Z, 1.0572252))), 0);
      return { color: O.div(rgb, O.max(...c3(O, rgb))) };
    },
  },
  "color.separate": {
    group: "color",
    inputs: { color: COLOR("#cccccc"), mode: { type: "enum", static: true, def: "rgb", of: ["rgb", "hsv"] } },
    outputs: { x: "float", y: "float", z: "float" },
    run(O, i) {
      const [x, y, z] = c3(O, i("mode") === "hsv" ? toHsv(O, i("color")) : i("color"));
      return { x, y, z };
    },
  },
  "color.combine": {
    group: "color",
    inputs: { x: UNIT(0), y: UNIT(0), z: UNIT(0), mode: { type: "enum", static: true, def: "rgb", of: ["rgb", "hsv"] } },
    outputs: { color: "color" },
    run(O, i) {
      const v = O.vec(i("x"), i("y"), i("z"));
      return { color: i("mode") === "hsv" ? fromHsv(O, v) : v };
    },
  },
};

const safeDiv = (O, a, b) => O.div(a, O.select(O.lt(O.abs(b), 1e-6), 1e-6, b));
const CALC = {
  add: (O, a, b) => O.add(a, b),
  subtract: (O, a, b) => O.sub(a, b),
  multiply: (O, a, b) => O.mul(a, b),
  divide: safeDiv,
  "multiply-add": (O, a, b, c) => O.add(O.mul(a, b), c),
  power: (O, a, b) => O.pow(a, b),
  sqrt: (O, a) => O.sqrt(O.max(a, 0)),
  log: (O, a) => O.log(O.max(a, 1e-20)),
  exp: (O, a) => O.exp(a),
  abs: (O, a) => O.abs(a),
  min: (O, a, b) => O.min(a, b),
  max: (O, a, b) => O.max(a, b),
  less: (O, a, b) => O.lt(a, b),
  greater: (O, a, b) => O.lt(b, a),
  floor: (O, a) => O.floor(a),
  ceil: (O, a) => O.ceil(a),
  fract: (O, a) => O.fract(a),
  mod: (O, a, b) => O.mod(a, O.select(O.lt(O.abs(b), 1e-6), 1, b)),
  sin: (O, a) => O.sin(a),
  cos: (O, a) => O.cos(a),
  smoothstep: (O, a, b, c) => O.smoothstep(b, O.select(O.lt(O.abs(O.sub(c, b)), 1e-6), O.add(b, 1e-6), c), a),
  mix: (O, a, b, c) => O.mix(a, b, c),
};
const V3 = (O, v) => O.vec(...c3(O, v));
const VCALC = {
  add: (O, a, b) => O.add(a, b),
  subtract: (O, a, b) => O.sub(a, b),
  multiply: (O, a, b) => O.mul(a, b),
  cross: (O, a, b) => O.cross(V3(O, a), V3(O, b)),
  reflect: (O, a, b) => O.sub(a, O.mul(b, O.mul(2, O.dot(a, b)))),
  normalize: (O, a) => O.div(a, O.max(O.length(a), 1e-6)),
  abs: (O, a) => O.abs(a),
  floor: (O, a) => O.floor(a),
  fract: (O, a) => O.fract(a),
  min: (O, a, b) => O.min(a, b),
  max: (O, a, b) => O.max(a, b),
};
/** How many inputs an operation reads (the editor hides the others). */
export const ARITY = { sqrt: 1, log: 1, exp: 1, abs: 1, floor: 1, ceil: 1, fract: 1, sin: 1, cos: 1, normalize: 1, "multiply-add": 3, smoothstep: 3, mix: 3 };
const arity = (order) => (n) => order.slice(0, ARITY[n.in?.op] || 2);

export const MATH = {
  "math.calc": {
    group: "math",
    inputs: { op: { type: "enum", static: true, def: "add", of: Object.keys(CALC) }, a: FLOAT(0.5), b: FLOAT(0.5), c: FLOAT(0.5) },
    shown: arity(["a", "b", "c"]),
    outputs: { value: "float" },
    run: (O, i) => ({ value: (CALC[i("op")] || CALC.add)(O, i("a"), i("b"), i("c")) }),
  },
  "math.remap": {
    group: "math",
    inputs: { x: FLOAT(0.5), from: { type: "vec2", def: [0, 1] }, to: { type: "vec2", def: [0, 1] }, clamp: { type: "bool", static: true, def: true } },
    outputs: { value: "float" },
    run(O, i) {
      const [a, b] = [O.comp(i("from"), 0), O.comp(i("from"), 1)];
      const t = safeDiv(O, O.sub(i("x"), a), O.sub(b, a));
      return { value: O.mix(O.comp(i("to"), 0), O.comp(i("to"), 1), i("clamp") ? O.sat(t) : t) };
    },
  },
  "vector.mapping": {
    group: "vector",
    inputs: { vector: VECTOR("object"), location: VEC(), rotation: VEC([0, 0, 0], { flag: true, step: 5, unit: "°" }), scale: VEC([1, 1, 1]) },
    outputs: { vector: "vec3" },
    run(O, i) {
      let p = O.mul(i("vector"), i("scale"));
      if (i.used("rotation")) p = rotate(O, p, i("rotation"));
      return { vector: O.add(p, i("location")) };
    },
  },
  "vector.calc": {
    group: "vector",
    inputs: { op: { type: "enum", static: true, def: "add", of: Object.keys(VCALC) }, a: VEC(), b: VEC() },
    shown: arity(["a", "b"]),
    outputs: { vector: "vec3" },
    run: (O, i) => ({ vector: (VCALC[i("op")] || VCALC.add)(O, i("a"), i("b")) }),
  },
  "vector.measure": {
    group: "vector",
    inputs: { a: VEC(), b: VEC() },
    outputs: { dot: "float", distance: "float", length: "float" },
    run: (O, i) => ({ dot: () => O.dot(i("a"), i("b")), distance: () => O.length(O.sub(i("a"), i("b"))), length: () => O.length(i("a")) }),
  },
  "vector.separate": {
    group: "vector",
    inputs: { vector: VEC() },
    outputs: { x: "float", y: "float", z: "float" },
    run(O, i) {
      const [x, y, z] = c3(O, i("vector"));
      return { x, y, z };
    },
  },
  "vector.combine": { group: "vector", inputs: { x: FLOAT(0), y: FLOAT(0), z: FLOAT(0) }, outputs: { vector: "vec3" }, run: (O, i) => ({ vector: O.vec(i("x"), i("y"), i("z")) }) },
  "util.switch": { group: "util", inputs: { on: { type: "bool", def: true }, a: COLOR("#000000"), b: COLOR("#ffffff") }, outputs: { color: "color" }, run: (O, i) => ({ color: O.select(O.lt(0.5, i("on")), i("b"), i("a")) }) },
  // a waypoint for links: it takes and gives any type (../graph.js ▸ outputType)
  "util.reroute": { group: "util", inputs: { value: { type: "any", def: null } }, outputs: { value: "any" }, run: (O, i) => ({ value: i("value") }) },
  // a box with a title around other nodes; not part of the calculation
  "util.frame": { group: "util", inputs: { title: { type: "text", static: true, def: "" }, size: { type: "vec2", static: true, def: [320, 220] } }, outputs: {}, run: () => ({}) },
};
