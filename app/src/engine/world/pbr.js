// Plain PBR parameters of a material (docs/concepts/world-studio.md §7.1, task T4). Pure: no DOM, no GPU.
//
// Until the material graph compiler lands (T8), renderers read only the graph's output node: its constant inputs, and
// a base-color texture when the output's `baseColor` input is linked from a `texture.image` node whose `in.texture`
// names a texture entry. Every other link is ignored (the input keeps its constant or default). The GPU adapter
// (world/render/materials.js) and the software rasterizer (raster.js) both use this, so they agree.
//
// Public API
//   PBR_DEFAULTS
//   outputNode(material) → the graph's output node or null
//   pbrParams(material) → { model, baseColor: "#rrggbb", baseColorLinear: [r, g, b], alpha, metallic, roughness,
//       emissive: "#rrggbb", emissiveStrength, ior, transmission, clearcoat, clearcoatRoughness, sheen, specular,
//       baseColorTexture: textureId | null, side, blend, alphaCutoff, shadow }
//   paramsKey(params) → string (stable; equal parameters give equal keys)
import { hexToLinear } from "./tonemap.js";

export const PBR_DEFAULTS = Object.freeze({
  baseColor: "#cccccc",
  alpha: 1,
  metallic: 0,
  roughness: 0.5,
  emissive: "#000000",
  emissiveStrength: 0,
  ior: 1.5,
  transmission: 0,
  clearcoat: 0,
  clearcoatRoughness: 0,
  sheen: 0,
  specular: 0.5,
});

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** The output node of a material graph (the first `output.*` node), or null. */
export function outputNode(material) {
  const nodes = isObj(material?.graph?.nodes) ? material.graph.nodes : null;
  if (!nodes) return null;
  for (const id of Object.keys(nodes)) if (isObj(nodes[id]) && typeof nodes[id].type === "string" && nodes[id].type.startsWith("output.")) return { ...nodes[id], id };
  return null;
}

/**
 * The plain PBR parameters of a material entry; a missing material gives the defaults.
 * @param {object|null} material
 */
export function pbrParams(material) {
  const out = outputNode(material);
  const inp = isObj(out?.in) ? out.in : {};
  const color = (k) => (typeof inp[k] === "string" && HEX.test(inp[k]) ? inp[k].toLowerCase() : PBR_DEFAULTS[k]);
  let baseColorTexture = null;
  const links = Array.isArray(material?.graph?.links) ? material.graph.links : [];
  for (const l of links) {
    if (!Array.isArray(l) || l[2] !== out?.id || l[3] !== "baseColor") continue;
    const src = material.graph.nodes[l[0]];
    if (isObj(src) && src.type === "texture.image" && typeof src.in?.texture === "string") baseColorTexture = src.in.texture;
  }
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
