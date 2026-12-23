// Plain PBR parameters of a material (docs/concepts/world-studio.md §7.1, task T4). Pure: no DOM, no GPU.
//
// Renderers without a shader compiler (the software rasterizer raster.js, the CLI) and quick checks read a material as
// one set of numbers. Constants come straight from the output node of the graph. A linked input is the average of what
// its nodes give (material/cpu.js on a few samples), except a base color that is plainly an image: its texture id is
// reported, so that the rasterizer can sample it. The GPU viewport compiles the whole graph instead
// (world/render/materials.js).
//
// Public API
//   PBR_DEFAULTS
//   outputNode(material) → the graph's output node or null
//   pbrParams(material) → { model, baseColor: "#rrggbb", baseColorLinear: [r, g, b], alpha, metallic, roughness,
//       emissive: "#rrggbb", emissiveStrength, ior, transmission, clearcoat, clearcoatRoughness, sheen, specular,
//       baseColorTexture: textureId | null, side, blend, alphaCutoff, shadow }
//   paramsKey(params) → string (stable; equal parameters give equal keys)
import { hexToLinear, linearToSrgb } from "./tonemap.js";
import { outputNode, graphLinks, lower } from "./material/graph.js";
import { createCpu } from "./material/cpu.js";

export { outputNode };

export const PBR_DEFAULTS = Object.freeze({
  baseColor: "#cccccc",
  alpha: 1,
  metallic: 0,
  roughness: 0.5,
  emissive: "#000000",
  emissiveStrength: 1,
  ior: 1.5,
  transmission: 0,
  clearcoat: 0,
  clearcoatRoughness: 0,
  sheen: 0,
  specular: 1,
});

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

const FLAT = 16;
const flatGeo = () => {
  const uv = [new Float32Array(FLAT * FLAT), new Float32Array(FLAT * FLAT)];
  for (let i = 0; i < FLAT * FLAT; i++) {
    // a low-discrepancy set (R2), so that regular patterns do not fall between the samples
    uv[0][i] = (0.5 + i * 0.7548776662466927) % 1;
    uv[1][i] = (0.5 + i * 0.5698402909980532) % 1;
  }
  const at = (v) => v.map((x) => x - 0.5);
  return { uv, position: [at(uv[0]), at(uv[1]).reverse(), 0.5] };
};
const mean = (v) => (typeof v === "number" ? v : v.reduce((s, x) => s + x, 0) / v.length);
const toHex = (rgb) => `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, linearToSrgb(v))) * 255).toString(16).padStart(2, "0")).join("")}`;
const averages = new WeakMap();
/** The average of every linked input: { [input]: number | [r, g, b] }. Images count as white. */
function linkedAverages(material, names) {
  const seen = averages.get(material);
  if (seen) return seen;
  const O = createCpu({ count: FLAT * FLAT, geo: flatGeo(), detail: 1 / 64, image: () => null });
  const r = lower(O, material, { want: names });
  const out = {};
  for (const k of r.linked) out[k] = Array.isArray(r.values[k]) ? r.values[k].map(mean) : mean(r.values[k]);
  averages.set(material, out);
  return out;
}

/**
 * The plain PBR parameters of a material entry; a missing material gives the defaults.
 * @param {object|null} material
 */
export function pbrParams(material) {
  const out = outputNode(material);
  const inp = isObj(out?.in) ? { ...out.in } : {};
  const links = out ? graphLinks(material) : new Map();
  const linked = Object.keys(PBR_DEFAULTS).filter((k) => links.has(`${out?.id}.${k}`));
  let baseColorTexture = null;
  if (linked.length) {
    const src = material.graph.nodes[links.get(`${out.id}.baseColor`)?.[0]];
    if (src?.type === "texture.image") baseColorTexture = typeof src.in?.image?.tex === "string" ? src.in.image.tex : typeof src.in?.texture === "string" ? src.in.texture : null;
    for (const [k, v] of Object.entries(linkedAverages(material, linked))) if (!(k === "baseColor" && baseColorTexture)) inp[k] = Array.isArray(v) ? toHex(v) : v;
    if (baseColorTexture) {
      // the texture is multiplied with the color, as in glTF
      const f = src.in?.factor;
      if (Array.isArray(f) && f.length >= 3 && f.every(Number.isFinite)) inp.baseColor = toHex(f.slice(0, 3));
      else if (src.in?.image) inp.baseColor = "#ffffff";
    }
  }
  const color = (k) => (typeof inp[k] === "string" && HEX.test(inp[k]) ? inp[k].toLowerCase() : PBR_DEFAULTS[k]);
  const baseColor = color("baseColor");
  return {
    model: typeof material?.model === "string" ? material.model : "pbr",
    baseColor,
    baseColorLinear: hexToLinear(baseColor),
    alpha: clamp(inp.alpha, 0, 1, PBR_DEFAULTS.alpha),
    metallic: clamp(inp.metallic, 0, 1, PBR_DEFAULTS.metallic),
    roughness: clamp(inp.roughness, 0, 1, PBR_DEFAULTS.roughness),
    emissive: color("emissive"),
    emissiveStrength: clamp(inp.emissiveStrength, 0, 1e6, PBR_DEFAULTS.emissiveStrength),
    ior: clamp(inp.ior, 1, 3, PBR_DEFAULTS.ior),
    transmission: clamp(inp.transmission, 0, 1, PBR_DEFAULTS.transmission),
    clearcoat: clamp(inp.clearcoat, 0, 1, PBR_DEFAULTS.clearcoat),
    clearcoatRoughness: clamp(inp.clearcoatRoughness, 0, 1, PBR_DEFAULTS.clearcoatRoughness),
    sheen: clamp(inp.sheen, 0, 1, PBR_DEFAULTS.sheen),
    specular: clamp(inp.specular, 0, 1, PBR_DEFAULTS.specular),
    baseColorTexture,
    side: ["front", "back", "double"].includes(material?.side) ? material.side : "front",
    blend: ["opaque", "mask", "blend", "add"].includes(material?.blend) ? material.blend : "opaque",
    alphaCutoff: clamp(material?.alphaCutoff, 0, 1, 0.5),
    shadow: ["opaque", "mask", "blend", "none"].includes(material?.shadow) ? material.shadow : "opaque",
  };
}

/** A stable key of PBR parameters (for material caches). */
export function paramsKey(p) {
  const { baseColorLinear, ...rest } = p;
  return JSON.stringify(Object.keys(rest).sort().map((k) => [k, rest[k]]));
}
