// The second set of starter materials of World Studio (docs/concepts/world-studio.md, T8): calculated surfaces of wood,
// stone, ground, water, metal, building materials and fabric. All of them are graphs of our own node library: no
// images, no downloads. Sizes are meters in object space, so an object of about one meter looks right at once.
//
// Public API
//   LIBRARY → [[id, group, material, tags]] in the shape of presets.js ▸ LIST; ids are stable (scenes and scripts use them)
//   build(out, nodes, rest?) → a material entry without a name
//
// A node is `name: [type, inputs, show?]`; an input "@name.output" is a link. `show`: controls of the simple panel.

export function build(out, nodes = {}, rest = {}) {
  const ids = Object.fromEntries(Object.keys(nodes).map((k, i) => [k, `g${i + 2}`]));
  const links = [];
  const split = (id, inputs) =>
    Object.fromEntries(
      Object.entries(inputs).filter(([socket, v]) => {
        if (typeof v !== "string" || v[0] !== "@") return true;
        const [name, output] = v.slice(1).split(".");
        links.push([ids[name], output, id, socket]);
        return false;
      })
    );
  const all = { g1: { id: "g1", type: "output.pbr", in: split("g1", out) } };
  for (const [k, [type, inputs = {}, show]] of Object.entries(nodes)) all[ids[k]] = { id: ids[k], type, in: split(ids[k], inputs), ...(show ? { show } : {}) };
  return { name: "", model: "pbr", graph: { nodes: all, links }, side: "front", blend: "opaque", alphaCutoff: 0.5, shadow: "opaque", ...rest };
}

const ramp = (...stops) => ({ gradient: { stops: stops.map(([o, color]) => ({ o, color, alpha: 1 })) } });
const fbm = (scale, octaves = 5, more = {}, show) => ["noise.fbm", { scale, octaves, ...more }, show];
const cells = (scale, more = {}, show = ["scale"]) => ["noise.voronoi", { scale, ...more }, show];
const colors = (value, ...stops) => ["color.ramp", { value, ramp: ramp(...stops) }, ["ramp"]];
const levels = (value, low, high, outLow = 0, outHigh = 1) => ["color.levels", { value, low, high, outLow, outHigh }];
const calc = (op, a, b, c) => ["math.calc", { op, a, ...(b === undefined ? {} : { b }), ...(c === undefined ? {} : { c }) }];
const mix = (a, b, factor, blend = "mix") => ["color.mix", { a, b, factor, blend }];
const bump = (height, distance, strength = 1) => ["normal.bump", { height, distance, strength }, ["strength"]];
const stretch = (x, y, z, bind = "object") => ["vector.mapping", { vector: { bind }, scale: [x, y, z] }];
/** A position pushed about by noise: edges of cells become uneven. */
const warped = (scale, amount) => ({
  wn: fbm(scale, 3),
  wm: ["vector.calc", { op: "multiply", a: "@wn.color", b: [amount, amount, amount] }],
  wp: ["vector.calc", { op: "add", a: "@wc.object", b: "@wm.vector" }],
  wc: ["input.coords", {}],
});

/** The “Movement” control (0 stands still); `t` comes last, so that the ids of the other nodes stay. */
const time = (amount, speed) => ({ t: ["input.time", { amount, speed }, ["amount"]] });
const along = (location) => ["vector.mapping", { vector: { bind: "object" }, location }];

const water = (amount) =>
  build({ baseColor: "#1f7f94", roughness: 0.04, normal: "@b.normal", transmission: 0.55, ior: 1.33, thickness: 0.4, attenuationColor: "#2f9db0", attenuationDistance: 0.8, clearcoat: 0.6, clearcoatRoughness: 0.02 }, {
    a: ["noise.fbm", { vector: "@p.vector", scale: 3.2, octaves: 3, warp: 0.5 }, ["scale"]], r: ["noise.fbm", { vector: "@q.vector", scale: 8, octaves: 3, style: "ridged", seed: 3 }], h: calc("multiply-add", "@r.value", 0.22, "@a.value"), b: bump("@h.value", 0.045, 0.8),
    p: along("@t.drift"), o: ["vector.calc", { op: "multiply", a: "@t.drift", b: [-0.6, 0.6, 1] }], q: along("@o.vector"), ...time(amount, 0.5),
  });

const lava = (amount) =>
  build({ baseColor: "#1a1412", roughness: 0.9, emissive: "@g3.color", emissiveStrength: 6, normal: "@g4.normal" }, {
    g2: ["noise.fbm", { vector: "@p.vector", scale: 3, octaves: 6, style: "ridged", warp: 0.5 }, ["scale"]], g3: colors("@g2.value", [0.55, "#000000"], [0.75, "#c22a04"], [0.95, "#ffc861"]), g4: ["normal.bump", { height: "@g2.value", strength: -1, distance: 0.04 }],
    p: along("@t.drift"), ...time(amount, 0.22),
  });

/** Noise that rises without a jump: two copies, one loop apart, blended over the loop. */
const rising = (scale, more) => ({
  up: calc("multiply", "@t.seconds", -1), up2: calc("multiply", "@t.before", -1),
  v1: ["vector.combine", { y: "@up.value" }], v2: ["vector.combine", { y: "@up2.value" }],
  s1: ["vector.mapping", { vector: { bind: "object" }, location: "@v1.vector", scale: [1, 0.55, 1] }], s2: ["vector.mapping", { vector: { bind: "object" }, location: "@v2.vector", scale: [1, 0.55, 1] }],
  n1: ["noise.fbm", { vector: "@s1.vector", scale, ...more }, ["scale"]], n2: ["noise.fbm", { vector: "@s2.vector", scale, ...more }],
  n: calc("mix", "@n1.value", "@n2.value", "@t.fade"),
});

export const LIBRARY = [
  // ---------------------------------------------------------------- wood
  ["oak", "wood", build({ baseColor: "@tone.color", roughness: "@r.value", normal: "@b.normal" }, {
    w: ["texture.wood", { rings: 7, distortion: 0.1, grain: 0.55, light: "#c9a26b", dark: "#94693a" }, ["light", "dark", "rings"]],
    s: stretch(3, 60, 60), pores: ["noise.fbm", { vector: "@s.vector", scale: 1.6, octaves: 3 }],
    pl: levels("@pores.value", 0.28, 0.5, 0.55, 1), pc: ["color.combine", { x: "@pl.value", y: "@pl.value", z: "@pl.value" }],
    tone: mix("@w.color", "@pc.color", 0.75, "multiply"), r: levels("@w.value", 0, 1, 0.5, 0.68), b: bump("@pl.value", 0.003, 0.7),
  }), "timber plank floor furniture"],
  ["walnut", "wood", build({ baseColor: "@tone.color", roughness: "@r.value", normal: "@b.normal", clearcoat: 0.35, clearcoatRoughness: 0.25 }, {
    w: ["texture.wood", { rings: 10, distortion: 0.16, grain: 0.4, light: "#7d5234", dark: "#3a2114" }, ["light", "dark", "rings"]],
    n: fbm(1.8, 3), nl: levels("@n.value", 0.3, 0.7, 0.72, 1), nc: ["color.combine", { x: "@nl.value", y: "@nl.value", z: "@nl.value" }],
    tone: mix("@w.color", "@nc.color", 1, "multiply"), r: levels("@w.value", 0, 1, 0.38, 0.55), b: bump("@w.value", 0.004, 0.25),
  }), "timber dark furniture"],
  ["parquet", "wood", build({ baseColor: "@tone.color", roughness: 0.38, normal: "@b.normal", clearcoat: 0.5, clearcoatRoughness: 0.18 }, {
    p: ["texture.bricks", { vector: { bind: "uv" }, columns: 2, rows: 8, offset: 0.5, mortar: 0.03, smooth: 0.2, variation: 1, color1: "#c08a52", color2: "#7d4d27", mortarColor: "#2c190d" }, ["color1", "color2", "columns", "rows"]],
    s: stretch(3, 70, 1, "uv"), g: ["noise.fbm", { vector: "@s.vector", scale: 1, octaves: 4 }], gl: levels("@g.value", 0.25, 0.7, 0.7, 1.08), gc: ["color.combine", { x: "@gl.value", y: "@gl.value", z: "@gl.value" }],
    tone: mix("@p.color", "@gc.color", 1, "multiply"), b: bump("@p.height", 0.003, 0.8),
  }), "floor timber planks"],
  ["bark", "wood", build({ baseColor: "@c.color", roughness: 0.95, normal: "@b.normal" }, {
    s: stretch(9, 2.2, 9), n: ["noise.fbm", { vector: "@s.vector", scale: 1, octaves: 6, style: "ridged", warp: 0.7 }], f: fbm(30, 4),
    h: calc("multiply-add", "@f.value", 0.25, "@n.value"), c: colors("@h.value", [0.2, "#8d7a66"], [0.55, "#5f4a39"], [0.95, "#261a13"]), i: levels("@h.value", 0.2, 1.1, 1, 0), b: bump("@i.value", 0.07),
  }), "tree trunk forest"],
  ["cork", "wood", build({ baseColor: "@tone.color", roughness: 0.9, normal: "@b.normal" }, {
    v: cells(38), n: fbm(60, 3), c: colors("@v.value", [0, "#8a5a31"], [0.25, "#b98650"], [1, "#d3a36c"]), nl: levels("@n.value", 0.3, 0.55, 0.62, 1), nc: ["color.combine", { x: "@nl.value", y: "@nl.value", z: "@nl.value" }],
    tone: mix("@c.color", "@nc.color", 1, "multiply"), b: bump("@nl.value", 0.004, 0.8),
  }), "board pin"],

  // ---------------------------------------------------------------- stone
  ["granite", "stone", build({ baseColor: "@d.color", roughness: 0.22, clearcoat: 0.5, clearcoatRoughness: 0.08 }, {
    v: cells(48), c: colors("@v.value", [0, "#3a3738"], [0.2, "#6d6664"], [0.5, "#b3a7a0"], [0.8, "#d8cec6"], [1, "#8d7468"]), n: fbm(70, 3), l: levels("@n.value", 0.33, 0.43), d: mix("#232224", "@c.color", "@l.value"),
  }), "worktop kitchen rock polished"],
  ["blackmarble", "stone", build({ baseColor: "@d.color", roughness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.04 }, {
    m: ["texture.marble", { scale: 1.7, turbulence: 1.8, veins: 1.2, base: "#121317", vein: "#e9e2d4" }, ["base", "vein", "scale", "veins"]],
    n: fbm(2.2, 5, { style: "ridged", warp: 0.9, seed: 7 }), l: levels("@n.value", 0.83, 0.97), d: mix("@m.color", "#c79a4e", "@l.value"),
  }), "nero gold veins luxury"],
  ["onyx", "stone", build({ baseColor: "@c.color", roughness: 0.08, clearcoat: 0.8, clearcoatRoughness: 0.03, transmission: 0.15, thickness: 0.3 }, {
    w: ["texture.wave", { scale: 2.6, distortion: 5, detail: 1.4, axis: "diagonal" }, ["scale", "distortion"]], c: colors("@w.value", [0, "#0f4a3c"], [0.35, "#2f8d6d"], [0.6, "#8fcfae"], [0.8, "#e6f0d8"], [1, "#3a9a78"]),
  }), "green malachite agate gem banded"],
  ["slate", "stone", build({ baseColor: "@c.color", roughness: 0.72, normal: "@b.normal" }, {
    s: stretch(2, 11, 2), n: ["noise.fbm", { vector: "@s.vector", scale: 1, octaves: 7, warp: 0.6 }], c: colors("@n.value", [0.25, "#23282e"], [0.55, "#444c54"], [0.8, "#6b7278"]), b: bump("@n.value", 0.05),
  }), "roof rock layers dark"],
  ["sandstone", "stone", build({ baseColor: "@tone.color", roughness: 0.92, normal: "@b.normal" }, {
    s: stretch(0.8, 5, 0.8), n: ["noise.fbm", { vector: "@s.vector", scale: 1.4, octaves: 4, warp: 0.5 }], c: colors("@n.value", [0.25, "#a8693f"], [0.45, "#d09a63"], [0.6, "#e6c08d"], [0.8, "#bf7d4d"]), g: fbm(90, 3), gl: levels("@g.value", 0.2, 0.8, 0.82, 1.1), gc: ["color.combine", { x: "@gl.value", y: "@gl.value", z: "@gl.value" }],
    tone: mix("@c.color", "@gc.color", 1, "multiply"), h: calc("multiply-add", "@g.value", 0.12, "@n.value"), b: bump("@h.value", 0.03, 0.8),
  }), "desert canyon rock layers"],
  ["cobblestone", "stone", build({ baseColor: "@d.color", roughness: "@r.value", normal: "@b.normal" }, {
    ...warped(5, 0.05), v: cells(7, { vector: "@wp.vector", jitter: 0.75 }), e: levels("@v.edge", 0.03, 0.3), f: fbm(26, 4), c: colors("@v.value", [0, "#5d5a58"], [0.4, "#827c76"], [0.7, "#9c9488"], [1, "#6b6f75"]), fl: levels("@f.value", 0.2, 0.8, 0.72, 1.12), fc: ["color.combine", { x: "@fl.value", y: "@fl.value", z: "@fl.value" }],
    tone: mix("@c.color", "@fc.color", 1, "multiply"), d: mix("#2f2a24", "@tone.color", "@e.value"), r: levels("@e.value", 0, 1, 0.98, 0.7), q: calc("power", "@e.value", 0.5), h: calc("multiply-add", "@f.value", 0.12, "@q.value"), b: bump("@h.value", 0.05),
  }), "street pavement road medieval"],
  ["gravel", "stone", build({ baseColor: "@d.color", roughness: 0.9, normal: "@b.normal" }, {
    v: cells(20), e: levels("@v.edge", 0, 0.35), c: colors("@v.value", [0, "#76706a"], [0.3, "#a39b90"], [0.6, "#c9c1b4"], [0.85, "#8a7d6f"], [1, "#5b5a5c"]), d: mix("#2b2622", "@c.color", "@e.value"), q: calc("power", "@e.value", 0.6), b: bump("@q.value", 0.03),
  }), "pebbles path stones"],

  // ---------------------------------------------------------------- ground, snow and water
  ["sand", "ground", build({ baseColor: "@tone.color", roughness: 0.95, normal: "@b.normal", sheenColor: "#5c4526", sheenRoughness: 0.5 }, {
    w: ["texture.wave", { scale: 5, distortion: 1.7, detail: 1.6, axis: "x" }, ["scale", "distortion"]], g: ["noise.white", { scale: 260 }], gl: levels("@g.value", 0, 1, 0.86, 1.06), gc: ["color.combine", { x: "@gl.value", y: "@gl.value", z: "@gl.value" }],
    c: colors("@w.value", [0, "#c9a26a"], [1, "#e9cd97"]), tone: mix("@c.color", "@gc.color", 1, "multiply"), n: fbm(70, 2), h: calc("multiply-add", "@n.value", 0.18, "@w.value"), b: bump("@h.value", 0.022),
  }), "beach desert dunes"],
  ["soil", "ground", build({ baseColor: "@c.color", roughness: 0.97, normal: "@b.normal" }, {
    n: fbm(9, 7, { warp: 0.5 }), v: cells(22), l: levels("@v.distance", 0.1, 0.6, 1, 0), h: calc("multiply-add", "@l.value", 0.35, "@n.value"), c: colors("@h.value", [0.3, "#24170e"], [0.6, "#4b3320"], [0.95, "#7a593b"]), b: bump("@h.value", 0.06),
  }), "earth dirt mud garden"],
  ["grass", "ground", build({ baseColor: "@tone.color", roughness: 0.82, normal: "@b.normal", sheenColor: "#33501a", sheenRoughness: 0.5 }, {
    s1: ["vector.mapping", { vector: { bind: "object" }, rotation: [20, 35, 25], scale: [75, 9, 75] }], a: ["noise.fbm", { vector: "@s1.vector", scale: 1, octaves: 2 }],
    s2: ["vector.mapping", { vector: { bind: "object" }, rotation: [-30, -50, -20], scale: [9, 75, 75] }], o: ["noise.fbm", { vector: "@s2.vector", scale: 1, octaves: 2 }],
    m: calc("max", "@a.value", "@o.value"), c: colors("@m.value", [0.42, "#16290b"], [0.56, "#3c6a1c"], [0.68, "#6c9c30"], [0.82, "#b2c964"]), p: fbm(2.4, 4), pc: colors("@p.value", [0.3, "#c2d08a"], [0.7, "#ffffff"]),
    tone: mix("@c.color", "@pc.color", 0.8, "multiply"), b: bump("@m.value", 0.05),
  }), "lawn meadow garden plant"],
  ["moss", "ground", build({ baseColor: "@c.color", roughness: 1, normal: "@b.normal", sheenColor: "#5e7a24", sheenRoughness: 0.35 }, {
    v: cells(34), n: fbm(5, 5), l: levels("@v.distance", 0, 0.8, 1, 0), h: calc("multiply-add", "@l.value", 0.4, "@n.value"), c: colors("@h.value", [0.35, "#1c2a0b"], [0.65, "#466318"], [0.95, "#8ba53a"]), b: bump("@h.value", 0.05),
  }), "forest green plant"],
  ["snow", "ground", build({ baseColor: "@c.color", roughness: 0.62, normal: "@b.normal", sheenColor: "#8ea8d0", sheenRoughness: 0.3 }, {
    n: fbm(2.6, 4), g: fbm(80, 2), h: calc("multiply-add", "@g.value", 0.08, "@n.value"), c: colors("@n.value", [0.3, "#d9e6f7"], [0.6, "#ffffff"]), b: bump("@h.value", 0.07),
  }), "winter white"],
  ["ice", "ground", build({ baseColor: "@c.color", roughness: "@r.value", normal: "@b.normal", transmission: 0.45, ior: 1.31, thickness: 0.3, attenuationColor: "#8fd0ea", attenuationDistance: 0.6, clearcoat: 0.6, clearcoatRoughness: 0.05 }, {
    ...warped(3, 0.18), v: cells(2.6, { vector: "@wp.vector" }), k: levels("@v.edge", 0, 0.035, 1, 0), n: fbm(4, 6, { style: "ridged", warp: 0.6 }), nl: levels("@n.value", 0.6, 1, 0, 0.55), f: calc("max", "@k.value", "@nl.value"), c: mix("#8cc7e0", "#f5fcff", "@f.value"), r: levels("@f.value", 0, 1, 0.06, 0.45), b: bump("@n.value", 0.012, 0.6),
  }), "frozen winter cracks glacier"],
  ["water", "ground", water(0), "sea ocean pool lake waves"],

  // ---------------------------------------------------------------- metal
  ["steel", "metal", build({ baseColor: "#b9bdc2", metallic: 1, roughness: "@r.value", normal: "@b.normal" }, {
    s: stretch(3, 220, 220), n: ["noise.fbm", { vector: "@s.vector", scale: 1, octaves: 3 }], p: fbm(3, 4), h: calc("multiply-add", "@p.value", 0.35, "@n.value"), r: levels("@h.value", 0.3, 1, 0.2, 0.52), b: bump("@n.value", 0.0012, 0.5),
  }), "stainless brushed industrial"],
  ["galvanized", "metal", build({ baseColor: "@c.color", metallic: 1, roughness: "@r.value" }, {
    ...warped(9, 0.05), v: cells(9, { vector: "@wp.vector" }), c: colors("@v.value", [0, "#8e979e"], [0.5, "#b4bcc2"], [1, "#d5dadd"]), r: levels("@v.value", 0, 1, 0.26, 0.5),
  }), "zinc steel industrial bucket"],
  ["patina", "metal", build({ baseColor: "@d.color", metallic: "@m.value", roughness: "@r.value", normal: "@b.normal" }, {
    s: stretch(1, 0.55, 1), n: ["noise.fbm", { vector: "@s.vector", scale: 3.2, octaves: 7, warp: 0.6 }, ["scale"]], k: levels("@n.value", 0.42, 0.54), g: fbm(22, 4), c: colors("@g.value", [0.25, "#2f7f70"], [0.55, "#5fb7a0"], [0.8, "#a9dcc6"]),
    cu: colors("@g.value", [0.3, "#8a4a2c"], [0.7, "#cf8258"]), d: mix("@cu.color", "@c.color", "@k.value"), m: levels("@k.value", 0, 1, 1, 0), r: levels("@k.value", 0, 1, 0.32, 0.88), h: calc("multiply-add", "@g.value", 0.3, "@k.value"), b: bump("@h.value", 0.008, 0.8),
  }), "copper verdigris green roof statue aged"],
  ["hammered", "metal", build({ baseColor: "#f2c063", metallic: 1, roughness: 0.2, normal: "@b.normal" }, {
    v: cells(11, { jitter: 0.8 }), q: calc("multiply", "@v.distance", "@v.distance"), b: bump("@q.value", 0.035, 0.6),
  }), "gold brass jewelry dents"],
  ["bronze", "metal", build({ baseColor: "@c.color", metallic: 1, roughness: "@r.value", normal: "@b.normal" }, {
    n: fbm(4, 6, { warp: 0.4 }), c: colors("@n.value", [0.3, "#3b2413"], [0.55, "#8a5a2e"], [0.75, "#c08a4c"]), r: levels("@n.value", 0.3, 0.7, 0.55, 0.28), b: bump("@n.value", 0.012, 0.7),
  }), "statue antique brass"],
  ["wornpaint", "metal", build({ baseColor: "@d.color", metallic: "@m.value", roughness: "@r.value", normal: "@b.normal" }, {
    n: fbm(4, 8, { warp: 0.5, seed: 4 }, ["scale"]), k: levels("@n.value", 0.425, 0.445), e: levels("@n.value", 0.34, 0.41), g: fbm(24, 4), ru: colors("@g.value", [0.3, "#4b2513"], [0.7, "#a65d2c"]), me: mix("#9aa0a5", "@ru.color", "@e.value"), d: ["color.mix", { a: "@me.color", b: "#d8a015", factor: "@k.value" }, ["b"]],
    m: levels("@e.value", 0, 1, 1, 0), r: levels("@k.value", 0, 1, 0.7, 0.42), b: bump("@k.value", 0.006),
  }), "chipped industrial yellow machine rust"],

  // ---------------------------------------------------------------- built
  ["plaster", "built", build({ baseColor: "@c.color", roughness: 0.94, normal: "@b.normal" }, {
    n: fbm(7, 6, { warp: 0.8 }), g: fbm(55, 3), h: calc("multiply-add", "@g.value", 0.25, "@n.value"), c: colors("@n.value", [0.25, "#ddd5c6"], [0.7, "#f3eee3"]), b: bump("@h.value", 0.02, 0.8),
  }), "wall stucco white facade"],
  ["whitebrick", "built", build({ baseColor: "@tone.color", roughness: 0.8, normal: "@b.normal" }, {
    p: ["texture.bricks", { columns: 4, rows: 10, mortar: 0.12, smooth: 0.8, variation: 1, color1: "#f1eee8", color2: "#d3cdc2", mortarColor: "#b6b0a5" }, ["color1", "color2", "mortarColor", "columns", "rows"]],
    n: fbm(14, 5), nl: levels("@n.value", 0.25, 0.7, 0.82, 1.04), nc: ["color.combine", { x: "@nl.value", y: "@nl.value", z: "@nl.value" }], tone: mix("@p.color", "@nc.color", 1, "multiply"), h: calc("multiply-add", "@n.value", 0.35, "@p.height"), b: bump("@h.value", 0.018),
  }), "wall loft painted"],
  ["asphalt", "built", build({ baseColor: "@c.color", roughness: 0.93, normal: "@b.normal" }, {
    v: cells(48), l: levels("@v.distance", 0.1, 0.7, 1, 0), n: fbm(3, 4), h: calc("multiply", "@v.value", "@l.value"), c: colors("@h.value", [0, "#202124"], [0.35, "#3d3e41"], [0.9, "#a2a19d"]), b: bump("@l.value", 0.008),
  }), "road street tarmac"],
  ["wetconcrete", "built", build({ baseColor: "@c.color", roughness: "@r.value", normal: "@b.normal" }, {
    n: fbm(2.2, 6, { warp: 0.4 }, ["scale"]), g: fbm(40, 3), k: levels("@n.value", 0.44, 0.52), c: mix("#3f4041", "#8d8c88", "@k.value"), r: levels("@k.value", 0, 1, 0.06, 0.82), h: calc("multiply", "@g.value", "@k.value"), b: bump("@h.value", 0.006),
  }), "puddles rain floor industrial"],
  ["mosaic", "built", build({ baseColor: "@d.color", roughness: "@r.value", normal: "@b.normal", clearcoat: 0.6, clearcoatRoughness: 0.06 }, {
    p: ["texture.bricks", { columns: 16, rows: 16, offset: 0, mortar: 0.14, variation: 1 }, ["columns", "rows"]], c: ["color.ramp", { value: "@p.value", ramp: { gradient: { steps: 6, stops: [[0, "#0d3b66"], [0.2, "#1f7a8c"], [0.4, "#3fb8af"], [0.6, "#f4d35e"], [0.8, "#e9f1f2"], [1, "#145c9e"]].map(([o, color]) => ({ o, color, alpha: 1 })) } } }, ["ramp"]],
    d: mix("#d9d4c8", "@c.color", "@p.height"), r: levels("@p.height", 0, 1, 0.9, 0.14), b: bump("@p.height", 0.006),
  }), "pool bath tiles colorful"],
  ["crackle", "built", build({ baseColor: "@d.color", roughness: 0.12, normal: "@b.normal", clearcoat: 1, clearcoatRoughness: 0.03 }, {
    ...warped(6, 0.06), v: cells(6, { vector: "@wp.vector" }), k: levels("@v.edge", 0.005, 0.03), d: ["color.mix", { a: "#2c3b3a", b: "#9fc9bd", factor: "@k.value" }, ["a", "b"]], b: bump("@k.value", 0.003, 0.7),
  }), "celadon ceramic glaze pottery vase"],

  // ---------------------------------------------------------------- fabric, leather and skin
  ["denim", "soft", build({ baseColor: "@d.color", roughness: 0.94, normal: "@b.normal", sheenColor: "#2c3f63", sheenRoughness: 0.5 }, {
    u: ["input.coords", {}], x: ["vector.measure", { a: "@u.object", b: [3, 1, 3] }], v: ["vector.combine", { x: "@x.dot", y: 0, z: 0 }], w: ["texture.wave", { vector: "@v.vector", scale: 26, axis: "x" }, ["scale"]], n: fbm(60, 3),
    h: calc("multiply-add", "@n.value", 0.6, "@w.value"), hc: levels("@h.value", 0, 1.3), c: colors("@hc.value", [0.15, "#0f1a33"], [0.58, "#27426d"], [1, "#7d97bb"]), f: fbm(2, 3), fl: levels("@f.value", 0.45, 0.8, 0, 0.35), d: mix("@c.color", "#a9bdd6", "@fl.value"), b: bump("@h.value", 0.004),
  }), "jeans cotton cloth"],
  ["velvet", "soft", build({ baseColor: "@c.color", roughness: 0.85, normal: "@b.normal", sheenColor: "#ff8aa8", sheenRoughness: 0.28 }, {
    n: fbm(3.5, 4, { warp: 0.6 }), c: colors("@n.value", [0.3, "#3d0514"], [0.7, "#7d1230"]), b: bump("@n.value", 0.03, 0.5),
  }), "curtain cloth red theater"],
  ["knit", "soft", build({ baseColor: "@c.color", roughness: 0.98, normal: "@b.normal", sheenColor: "#d8c4a6", sheenRoughness: 0.5 }, {
    u: ["input.coords", {}], x: ["vector.separate", { vector: "@u.object" }], xz: calc("add", "@x.x", "@x.z"), cx: calc("multiply", "@xz.value", 14), fr: calc("fract", "@cx.value", 0), ce: calc("subtract", "@fr.value", 0.5), ab: calc("abs", "@ce.value", 0), sl: calc("multiply-add", "@ab.value", -1.1, "@ry.value"), ry: calc("multiply", "@x.y", 14), st: calc("fract", "@sl.value", 0), sc: calc("subtract", "@st.value", 0.5), sa: calc("abs", "@sc.value", 0), a1: levels("@sa.value", 0.02, 0.5, 1, 0), a2: levels("@ab.value", 0.4, 0.5, 1, 0), a3: levels("@ab.value", 0, 0.08), m1: calc("multiply", "@a1.value", "@a2.value"), m2: calc("multiply", "@m1.value", "@a3.value"),
    q: calc("power", "@m2.value", 0.55), n: fbm(110, 2), h: calc("multiply-add", "@n.value", 0.2, "@q.value"), hc: levels("@h.value", 0, 1.1), c: colors("@hc.value", [0.05, "#6d5337"], [0.55, "#c9ab80"], [1, "#efdcbb"]), b: bump("@h.value", 0.012),
  }), "wool sweater pullover cloth"],
  ["carpet", "soft", build({ baseColor: "@c.color", roughness: 1, normal: "@b.normal", sheenColor: "#8fa39a", sheenRoughness: 0.6 }, {
    v: cells(90), l: levels("@v.distance", 0, 0.8, 1, 0), n: fbm(4, 3), h: calc("multiply-add", "@n.value", 0.5, "@l.value"), hc: levels("@h.value", 0, 1.2), c: colors("@hc.value", [0.25, "#24423f"], [0.67, "#47706a"], [1, "#7ea59c"]), b: bump("@l.value", 0.012),
  }), "rug floor pile"],
  ["snakeskin", "soft", build({ baseColor: "@d.color", roughness: 0.34, normal: "@b.normal", clearcoat: 0.4, clearcoatRoughness: 0.2 }, {
    s: stretch(20, 12, 20), v: ["noise.voronoi", { vector: "@s.vector", scale: 1, jitter: 0.35 }], e: levels("@v.edge", 0.02, 0.3), n: fbm(3.4, 3, { warp: 0.5 }), c: colors("@n.value", [0.4, "#2c2a18"], [0.48, "#7c7a3b"], [0.6, "#c9bd80"]), d: mix("#15140c", "@c.color", "@e.value"), b: bump("@e.value", 0.01),
  }), "reptile scales leather dragon"],

  // ---------------------------------------------------------------- special
  ["galaxy", "special", build({ baseColor: "#05060d", roughness: 0.3, emissive: "@e.color", emissiveStrength: 1.6, clearcoat: 1, clearcoatRoughness: 0.03 }, {
    n: fbm(2.2, 7, { warp: 1.1 }, ["scale"]), c: colors("@n.value", [0.35, "#02030a"], [0.5, "#2b1a6b"], [0.62, "#b0358f"], [0.75, "#ffb067"]), v: cells(26), s: levels("@v.distance", 0.04, 0.1, 1, 0), e: mix("@c.color", "#ffffff", "@s.value", "add"),
  }), "space stars nebula night"],
  ["pearl", "special", build({ baseColor: "@c.color", metallic: 0.15, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06, iridescence: 0.7, iridescenceIor: 1.5, iridescenceThicknessMin: 180, iridescenceThicknessMax: 420, sheenColor: "#ffdff0", sheenRoughness: 0.4 }, {
    n: fbm(2, 3, { warp: 0.8 }), c: colors("@n.value", [0.3, "#f1e2e6"], [0.55, "#f8f4ec"], [0.8, "#dfe9f1"]),
  }), "nacre shell jewelry iridescent"],
  ["lava", "special", lava(0), "magma volcano fire hot"],

  // ---------------------------------------------------------------- moving: they follow the timeline and close as a loop
  ["waves", "moving", water(0.5), "moving animated water sea ocean pool lake"],
  ["lavaflow", "moving", lava(0.5), "moving animated magma volcano hot"],
  ["clouds", "moving", build({ baseColor: "@c.color", roughness: 1, specular: 0 }, {
    n: ["noise.fbm", { vector: "@p.vector", scale: 2.2, octaves: 6, warp: 0.35 }, ["scale"]], c: colors("@n.value", [0.42, "#3f7fc4"], [0.56, "#a9c9e8"], [0.7, "#ffffff"]),
    p: ["vector.mapping", { vector: { bind: "object" }, location: "@t.drift", scale: [1, 1.6, 1] }], ...time(0.5, 0.35),
  }), "moving animated sky weather"],
  ["fire", "moving", build({ baseColor: "#000000", roughness: 1, specular: 0, emissive: "@c.color", emissiveStrength: 2.2, alpha: "@a.value" }, {
    ...rising(4.5, { octaves: 5, warp: 0.4 }),
    xyz: ["input.coords", {}], y: ["vector.separate", { vector: "@xyz.object" }], cool: levels("@y.y", -0.5, 0.5, 0.2, -0.3), heat: calc("add", "@n.value", "@cool.value"),
    c: colors("@heat.value", [0.38, "#1a0200"], [0.5, "#c42002"], [0.64, "#ff7a12"], [0.8, "#ffd66b"]), a: levels("@heat.value", 0.36, 0.52), ...time(0.5, 1.6),
  }, { blend: "blend", side: "double" }), "moving animated flame burning campfire"],
  ["flag", "moving", build({ baseColor: "#c8243c", roughness: 0.8, sheenColor: "#ff9aa8", sheenRoughness: 0.5, normal: "@b.normal", height: "@h.value" }, {
    w: ["texture.wave", { vector: "@p.vector", scale: 1.6, axis: "diagonal" }, ["scale"]], xyz: ["input.coords", {}], x: ["vector.separate", { vector: "@xyz.object" }], loose: levels("@x.x", -0.5, 0.6, 0.15, 1),
    mid: calc("subtract", "@w.value", 0.5), h0: calc("multiply", "@mid.value", "@loose.value"), h: calc("add", "@h0.value", 0.5), b: bump("@h.value", 0.12),
    p: ["vector.mapping", { vector: { bind: "object" }, location: "@shift.vector" }], back: calc("multiply", "@t.turns", -1.08253), shift: ["vector.combine", { x: "@back.value" }], ...time(0.5, 2),
  }, { side: "double" }), "moving animated cloth banner wind waving fabric"],
  ["ripples", "moving", build({ baseColor: "#15607a", roughness: 0.03, normal: "@b.normal", clearcoat: 1, clearcoatRoughness: 0.02 }, {
    xyz: ["input.coords", {}], ground: ["vector.calc", { op: "multiply", a: "@xyz.object", b: [1, 0, 1] }], far: ["vector.measure", { a: "@ground.vector" }], k: ["math.calc", { op: "multiply", a: "@far.length", b: 8 }, ["b"]], run: calc("subtract", "@k.value", "@t.turns"), angle: calc("multiply", "@run.value", 6.283185), s: calc("sin", "@angle.value"),
    fade: levels("@far.length", 0, 0.9, 1, 0), h: calc("multiply", "@s.value", "@fade.value"), b: bump("@h.value", 0.012), ...time(0.5, 2),
  }), "moving animated water drop rings rain pond"],
  ["aurora", "moving", build({ baseColor: "#03060d", roughness: 0.5, emissive: "@c.color", emissiveStrength: 2.2 }, {
    p: ["vector.mapping", { vector: { bind: "object" }, location: "@t.drift", scale: [1.6, 0.16, 1.6] }], n: ["noise.fbm", { vector: "@p.vector", scale: 2.4, octaves: 5, style: "ridged", warp: 0.8 }, ["scale"]],
    c: colors("@n.value", [0.6, "#000000"], [0.76, "#0a7d5c"], [0.88, "#3df09c"], [1, "#a066ff"]), ...time(0.5, 0.4),
  }), "moving animated northern lights night sky glow"],
  ["plasma", "moving", build({ baseColor: "#07040f", roughness: 0.2, emissive: "@c.color", emissiveStrength: 3.5, clearcoat: 1, clearcoatRoughness: 0.05 }, {
    p: along("@t.drift"), n: ["noise.fbm", { vector: "@p.vector", scale: 2.6, octaves: 5, style: "ridged", warp: 1.4 }, ["scale"]], c: colors("@n.value", [0.6, "#06010f"], [0.78, "#6a21ff"], [0.9, "#3fd0ff"], [1, "#ffffff"]), ...time(0.5, 0.5),
  }), "moving animated energy magic electric portal shield"],
];
