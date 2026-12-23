// Starter materials of World Studio: procedural graphs of our own, without downloaded images (docs/concepts/
// world-studio.md, T8). Pure data. Names are translated by the app (world/material/labels.js).
//
// A library with other sources (S2.11, for example CC0 scans) adds entries of the same shape through
// `registerMaterialSource`; the gallery asks `materialSources()` and nothing else knows where a material comes from.
//
// Public API
//   PRESETS → [{ id, group, name, material, tags }] (material: an entry without an id; tags: English words for the search)
//   presetMaterial(id, name?) → a fresh material entry (without id) | null
//   findPresets(text, group?, title?) → the presets whose name, group or tags have every word
//   expandPresets(ops) → the same operations with `material.create { preset: "oak" }` written out, for scripts
//   presetControls(preset) → [{ path, name, value }] what the simple panel offers; `path` fits `material.update`
//   registerMaterialSource({ id, list(): [{ id, group, material }] }) → unregister()
//   materialSources() → [{ id, list }]
//
// In a graph node, `show` names the inputs that the simple panel offers as controls of the material.

import { LIBRARY } from "./library.js";
import { nodeType } from "./nodes/index.js";

/** nodes: { id: [type, column, row, in?, show?] }; links as in the model. Columns run from left to right. */
function make(out, { nodes = {}, links = [], model = "pbr", ...rest } = {}) {
  const all = { g1: { id: "g1", type: `output.${model}`, in: out } };
  for (const [id, [type, col, row, input = {}, show]] of Object.entries(nodes)) all[id] = { id, type, in: input, ...(show ? { show } : {}) };
  return { name: "", model, graph: { nodes: all, links }, side: "front", blend: "opaque", alphaCutoff: 0.5, shadow: "opaque", ...rest };
}
const ramp = (...stops) => ({ gradient: { stops: stops.map(([o, color]) => ({ o, color, alpha: 1 })) } });

const LIST = [
  ["plastic", "basic", make({ baseColor: "#d8452e", metallic: 0, roughness: 0.32 })],
  ["rubber", "basic", make({ baseColor: "#26272b", metallic: 0, roughness: 0.92, specular: 0.5 })],
  ["ceramic", "basic", make({ baseColor: "#eef0ee", metallic: 0, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.04 })],
  ["wax", "basic", make({ baseColor: "#e9c46a", metallic: 0, roughness: 0.55, sheenColor: "#7a4a16", sheenRoughness: 0.6, clearcoat: 0.25, clearcoatRoughness: 0.5 })],
  ["chrome", "metal", make({ baseColor: "#f2f3f5", metallic: 1, roughness: 0.04 })],
  ["gold", "metal", make({ baseColor: "#ffd277", metallic: 1, roughness: 0.18 })],
  ["copper", "metal", make({ baseColor: "#f3a183", metallic: 1, roughness: 0.25 })],
  [
    "brushed",
    "metal",
    make(
      { baseColor: "#c3c6cb", metallic: 1, roughness: 0.35 },
      {
        nodes: { g2: ["vector.mapping", 0, 0.6, { vector: { bind: "object" }, scale: [2, 160, 160] }], g3: ["noise.fbm", 1, 0.6, { scale: 1, octaves: 3 }], g4: ["math.remap", 2, 0.6, { from: [0.2, 0.8], to: [0.22, 0.5] }, ["to"]] },
        links: [["g2", "vector", "g3", "vector"], ["g3", "value", "g4", "x"], ["g4", "value", "g1", "roughness"]],
      }
    ),
  ],
  [
    "carpaint",
    "metal",
    make(
      { metallic: 0.55, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.03 },
      { nodes: { g2: ["input.facing", 1, 0, { power: 1.6 }], g3: ["color.mix", 2, 0, { a: "#1f4fd1", b: "#0a1538" }, ["a", "b"]] }, links: [["g2", "facing", "g3", "factor"], ["g3", "color", "g1", "baseColor"]] }
    ),
  ],
  [
    "rust",
    "metal",
    make(
      {},
      {
        nodes: {
          g2: ["noise.fbm", 0, 0.4, { scale: 3, octaves: 7, warp: 0.4 }, ["scale"]],
          g3: ["color.levels", 1, 0.4, { low: 0.46, high: 0.56 }, ["low"]],
          g4: ["noise.fbm", 1, 1.6, { scale: 18, octaves: 5 }],
          g5: ["color.ramp", 1.8, 1.6, { ramp: ramp([0.25, "#4a2413"], [0.55, "#8f4a22"], [0.8, "#c77a3c"]) }],
          g6: ["color.mix", 2.6, 0, { a: "#8d9298" }, ["a"]],
          g7: ["math.remap", 2.6, 0.9, { to: [0.35, 0.95] }],
          g8: ["color.levels", 2.6, 1.7, { outLow: 1, outHigh: 0 }],
          g9: ["normal.bump", 2.6, 2.6, { strength: 0.6, distance: 0.01 }],
        },
        links: [["g2", "value", "g3", "value"], ["g4", "value", "g5", "value"], ["g3", "value", "g6", "factor"], ["g5", "color", "g6", "b"], ["g3", "value", "g7", "x"], ["g3", "value", "g8", "value"], ["g4", "value", "g9", "height"], ["g6", "color", "g1", "baseColor"], ["g7", "value", "g1", "roughness"], ["g8", "value", "g1", "metallic"], ["g9", "normal", "g1", "normal"]],
      }
    ),
  ],
  ["glass", "glass", make({ baseColor: "#ffffff", metallic: 0, roughness: 0, transmission: 1, ior: 1.5, thickness: 0.2 })],
  ["frosted", "glass", make({ baseColor: "#e8f4f2", metallic: 0, roughness: 0.45, transmission: 1, ior: 1.45, thickness: 0.2 })],
  [
    "wood",
    "wood",
    make(
      {},
      {
        nodes: { g2: ["texture.wood", 0.8, 0, {}, ["light", "dark", "rings"]], g3: ["math.remap", 2, 0.7, { to: [0.42, 0.62] }], g4: ["normal.bump", 2, 1.5, { strength: 0.25, distance: 0.01 }] },
        links: [["g2", "color", "g1", "baseColor"], ["g2", "value", "g3", "x"], ["g3", "value", "g1", "roughness"], ["g2", "value", "g4", "height"], ["g4", "normal", "g1", "normal"]],
      }
    ),
  ],
  ["marble", "stone", make({ roughness: 0.12, clearcoat: 0.6, clearcoatRoughness: 0.05 }, { nodes: { g2: ["texture.marble", 2, 0, {}, ["base", "vein", "scale"]] }, links: [["g2", "color", "g1", "baseColor"]] })],
  [
    "stone",
    "stone",
    make(
      { roughness: 0.85 },
      {
        nodes: { g2: ["noise.voronoi", 0.2, 0, { scale: 4 }, ["scale"]], g3: ["noise.fbm", 0.2, 1.5, { scale: 9, octaves: 6 }], g4: ["color.ramp", 1.4, 0, { ramp: ramp([0.2, "#4c4a47"], [0.6, "#85817a"], [0.9, "#aca79d"]) }, ["ramp"]], g5: ["math.calc", 1.2, 1.1, { op: "multiply-add", b: 0.25 }], g6: ["normal.bump", 2.2, 1.2, { distance: 0.04 }] },
        links: [["g3", "value", "g4", "value"], ["g3", "value", "g5", "a"], ["g2", "distance", "g5", "c"], ["g5", "value", "g6", "height"], ["g4", "color", "g1", "baseColor"], ["g6", "normal", "g1", "normal"]],
      }
    ),
  ],
  [
    "concrete",
    "built",
    make(
      { roughness: 0.88 },
      {
        nodes: { g2: ["noise.fbm", 0.2, 0, { scale: 4, octaves: 7 }], g3: ["color.ramp", 1.4, 0, { ramp: ramp([0.3, "#7f7e7a"], [0.7, "#a9a7a1"]) }, ["ramp"]], g4: ["noise.fbm", 0.2, 1.5, { scale: 45, octaves: 3 }], g5: ["normal.bump", 1.6, 1.5, { strength: 0.5, distance: 0.005 }, ["strength"]] },
        links: [["g2", "value", "g3", "value"], ["g4", "value", "g5", "height"], ["g3", "color", "g1", "baseColor"], ["g5", "normal", "g1", "normal"]],
      }
    ),
  ],
  [
    "bricks",
    "built",
    make(
      { roughness: 0.86 },
      { nodes: { g2: ["texture.bricks", 1, 0, {}, ["color1", "color2", "mortarColor", "columns", "rows"]], g3: ["normal.bump", 2.4, 1, { distance: 0.015 }] }, links: [["g2", "color", "g1", "baseColor"], ["g2", "height", "g3", "height"], ["g3", "normal", "g1", "normal"]] }
    ),
  ],
  [
    "tiles",
    "built",
    make(
      {},
      {
        nodes: { g2: ["texture.bricks", 1, 0, { columns: 6, rows: 6, offset: 0, mortar: 0.06, variation: 0.35, color1: "#2f7f86", color2: "#1d5560", mortarColor: "#d9d6cd" }, ["color1", "color2", "mortarColor", "columns", "rows"]], g3: ["math.remap", 2.4, 0.4, { to: [0.8, 0.12] }], g4: ["normal.bump", 2.4, 1.2, { distance: 0.008 }] },
        links: [["g2", "color", "g1", "baseColor"], ["g2", "height", "g3", "x"], ["g3", "value", "g1", "roughness"], ["g2", "height", "g4", "height"], ["g4", "normal", "g1", "normal"]],
      }
    ),
  ],
  [
    "checker",
    "built",
    make({ roughness: 0.3 }, { nodes: { g2: ["texture.checker", 2, 0, {}, ["color1", "color2", "scale"]] }, links: [["g2", "color", "g1", "baseColor"]] }),
  ],
  [
    "terrazzo",
    "built",
    make(
      { roughness: 0.25 },
      {
        nodes: { g2: ["noise.voronoi", 0, 0, { scale: 14 }, ["scale"]], g3: ["color.levels", 1.2, 0.8, { low: 0.24, high: 0.3 }], g4: ["color.ramp", 1.2, 0, { ramp: { gradient: { steps: 5, stops: [[0, "#b0523c"], [0.25, "#2f4858"], [0.5, "#d9a066"], [0.75, "#6b8f71"], [1, "#4a4a52"]].map(([o, color]) => ({ o, color, alpha: 1 })) } } }, ["ramp"]], g5: ["color.mix", 2.5, 0, { b: "#ece7df" }, ["b"]] },
        links: [["g2", "distance", "g3", "value"], ["g2", "value", "g4", "value"], ["g4", "color", "g5", "a"], ["g3", "value", "g5", "factor"], ["g5", "color", "g1", "baseColor"]],
      }
    ),
  ],
  [
    "fabric",
    "soft",
    make(
      { baseColor: "#3f5f8a", roughness: 0.95, sheenColor: "#9db4d6", sheenRoughness: 0.4 },
      {
        nodes: { g2: ["texture.wave", 0.4, 0.4, { vector: { bind: "uv" }, scale: 60, axis: "x" }, ["scale"]], g3: ["texture.wave", 0.4, 1.8, { vector: { bind: "uv" }, scale: 60, axis: "y" }, ["scale"]], g4: ["math.calc", 1.6, 1, { op: "multiply" }], g5: ["normal.bump", 2.5, 1, { distance: 0.004 }] },
        links: [["g2", "value", "g4", "a"], ["g3", "value", "g4", "b"], ["g4", "value", "g5", "height"], ["g5", "normal", "g1", "normal"]],
      }
    ),
  ],
  [
    "leather",
    "soft",
    make(
      { baseColor: "#6b3d25", roughness: 0.52, specular: 0.7 },
      { nodes: { g2: ["noise.voronoi", 0.6, 0.6, { scale: 28 }, ["scale"]], g3: ["color.levels", 1.6, 0.6, { high: 0.35 }], g4: ["normal.bump", 2.5, 0.6, { strength: 0.7, distance: 0.006 }] }, links: [["g2", "edge", "g3", "value"], ["g3", "value", "g4", "height"], ["g4", "normal", "g1", "normal"]] }
    ),
  ],
  ["glow", "special", make({ baseColor: "#101014", roughness: 0.6, emissive: "#38e1ff", emissiveStrength: 4 })],
  [
    "lava",
    "special",
    make(
      { baseColor: "#1a1412", roughness: 0.9, emissiveStrength: 6 },
      { nodes: { g2: ["noise.fbm", 0.6, 0.4, { scale: 3, octaves: 6, style: "ridged", warp: 0.5 }, ["scale"]], g3: ["color.ramp", 2, 0.4, { ramp: ramp([0.55, "#000000"], [0.75, "#c22a04"], [0.95, "#ffc861"]) }, ["ramp"]], g4: ["normal.bump", 2, 1.6, { strength: -1, distance: 0.04 }] }, links: [["g2", "value", "g3", "value"], ["g3", "color", "g1", "emissive"], ["g2", "value", "g4", "height"], ["g4", "normal", "g1", "normal"]] }
    ),
  ],
  [
    "hologram",
    "special",
    make(
      { metallic: 1, roughness: 0.2, emissiveStrength: 0.2, iridescence: 1, iridescenceIor: 1.8, iridescenceThicknessMin: 200, iridescenceThicknessMax: 700 },
      { nodes: { g2: ["input.facing", 0.8, 0.4], g3: ["color.ramp", 2, 0.4, { ramp: ramp([0, "#8a5cff"], [0.35, "#3fd0ff"], [0.65, "#7dffb2"], [1, "#ff7ad9"]) }, ["ramp"]] }, links: [["g2", "facing", "g3", "value"], ["g3", "color", "g1", "baseColor"], ["g3", "color", "g1", "emissive"]] }
    ),
  ],
  ["toon", "special", make({ baseColor: "#ff7a59", steps: 3 }, { model: "toon" })],
];

/** English names, for places without the app's language (command line, scripts); labels.js has the same for people. */
export const PRESET_TITLES = Object.freeze({
  plastic: "Plastic", rubber: "Rubber", ceramic: "Ceramic", wax: "Wax", chrome: "Chrome", gold: "Gold", copper: "Copper", brushed: "Brushed metal", carpaint: "Car paint", rust: "Rusty metal", glass: "Glass", frosted: "Frosted glass", wood: "Wood", marble: "Marble", stone: "Stone", concrete: "Concrete", bricks: "Bricks", tiles: "Tiles", checker: "Checker", terrazzo: "Terrazzo", fabric: "Fabric", leather: "Leather", glow: "Glow", lava: "Lava", hologram: "Hologram", toon: "Toon", oak: "Oak", walnut: "Walnut", parquet: "Parquet", bark: "Bark", cork: "Cork", granite: "Granite", blackmarble: "Black marble", onyx: "Green onyx", slate: "Slate", sandstone: "Sandstone", cobblestone: "Cobblestone", gravel: "Gravel", sand: "Sand", soil: "Soil", grass: "Grass", moss: "Moss", snow: "Snow", ice: "Ice", water: "Water", steel: "Stainless steel", galvanized: "Galvanized steel", patina: "Copper with patina", hammered: "Hammered gold", bronze: "Old bronze", wornpaint: "Worn paint", plaster: "Plaster", whitebrick: "White bricks", asphalt: "Asphalt", wetconcrete: "Wet concrete", mosaic: "Mosaic", crackle: "Crackle glaze", denim: "Denim", velvet: "Velvet", knit: "Knitted wool", carpet: "Carpet", snakeskin: "Snakeskin", galaxy: "Galaxy", pearl: "Pearl",
});
const GROUP_ORDER = ["basic", "metal", "glass", "wood", "stone", "ground", "built", "soft", "special"];
export const PRESETS = Object.freeze(
  [...LIST, ...LIBRARY]
    .map(([id, group, material, tags = ""]) => Object.freeze({ id, group, name: PRESET_TITLES[id], material, tags }))
    .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
);

export function presetMaterial(id, name = "") {
  const p = PRESETS.find((x) => x.id === id);
  return p ? { ...structuredClone(p.material), name: name || p.name } : null;
}

export function findPresets(text = "", group = "", title = (p) => p.name, list = PRESETS) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((p) => {
    const hay = `${p.id} ${title(p)} ${p.name || ""} ${p.group} ${p.tags || ""}`.toLowerCase();
    return (!group || p.group === group) && words.every((w) => hay.includes(w));
  });
}

export function expandPresets(ops) {
  return ops.map((op) => {
    if (op?.op === "batch" && Array.isArray(op.ops)) return { ...op, ops: expandPresets(op.ops) };
    if (op?.op !== "material.create" || op.preset === undefined) return op;
    const { preset, ...rest } = op;
    const material = presetMaterial(preset);
    if (!material) throw new Error(`No starter material “${preset}”. Known: ${PRESETS.map((p) => p.id).join(", ")}.`);
    return { ...rest, fields: { ...material, ...op.fields } };
  });
}

export const presetControls = ({ material }) =>
  Object.values(material.graph.nodes).flatMap((n) => (n.show || []).map((k) => ({ path: `graph.nodes.${n.id}.in.${k}`, name: k, value: n.in[k] ?? nodeType(n.type)?.inputs[k]?.def ?? null })));

const sources = new Map([["builtin", { id: "builtin", list: () => PRESETS }]]);
export function registerMaterialSource(source) {
  sources.set(source.id, source);
  return () => sources.get(source.id) === source && sources.delete(source.id);
}
export const materialSources = () => [...sources.values()];
