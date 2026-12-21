// Interchange PBR materials ↔ World material graphs (docs/concepts/world-studio.md §7.1 and §9; docs/file-format.md ▸
// World imports and exports). Pure.
//
// An imported material is one `output.pbr` (or `output.unlit`) node whose constant inputs carry glTF's factors, plus one
// texture node per textured slot linked into the output:
//
//   output.pbr in: baseColor, alpha, metallic, roughness, emissive, emissiveStrength, normalScale, occlusionStrength,
//                  ior, transmission, thickness, attenuationColor, attenuationDistance, clearcoat, clearcoatRoughness,
//                  sheenColor, sheenRoughness, specular, specularColor, iridescence, iridescenceIor,
//                  iridescenceThicknessMin, iridescenceThicknessMax, anisotropy, anisotropyRotation, dispersion
//   texture.image  in: image ({ tex }), uv (set index), offset, rotation, scale (KHR_texture_transform), factor
//                  (per-channel multiplier [r, g, b, a]: glTF's factor of that slot); out: color, alpha, r, g, b, a
//   texture.normal in: image, uv, offset, rotation, scale, strength (normal scale); out: normal
//
// Colors are "#rrggbb" (sRGB) when exact, else linear [r, g, b] lists (common.js ▸ colorValue). A linked input takes the
// texture node's output (times its `factor`); the output's constant for that input is then unused. Graphs that do not
// have this shape (procedural nodes, other links) cannot be written to glTF without baking (T8): the exporter uses the
// constants and says so in the export report.
import { colorValue, linearOf, finite, round6 } from "./common.js";

/** Default PBR factors (glTF 2.0 and the KHR_materials_* extensions). */
export const PBR_DEFAULTS = Object.freeze({
  baseColor: Object.freeze([1, 1, 1, 1]),
  metallic: 1,
  roughness: 1,
  emissive: Object.freeze([0, 0, 0]),
  emissiveStrength: 1,
  normalScale: 1,
  occlusionStrength: 1,
  ior: 1.5,
  transmission: 0,
  thickness: 0,
  attenuationColor: Object.freeze([1, 1, 1]),
  attenuationDistance: Infinity,
  clearcoat: 0,
  clearcoatRoughness: 0,
  clearcoatNormalScale: 1,
  sheenColor: Object.freeze([0, 0, 0]),
  sheenRoughness: 0,
  specular: 1,
  specularColor: Object.freeze([1, 1, 1]),
  iridescence: 0,
  iridescenceIor: 1.3,
  iridescenceThicknessMin: 100,
  iridescenceThicknessMax: 400,
  anisotropy: 0,
  anisotropyRotation: 0,
  dispersion: 0,
});

/** Inputs of output.pbr that hold colors (linear in the interchange scene). */
const COLOR_INPUTS = new Set(["baseColor", "emissive", "attenuationColor", "sheenColor", "specularColor"]);

/**
 * Texture slots: glTF name → { links: [[texture node output, output.pbr input]], normal?, srgb? }. The order is the
 * export order of glTF properties.
 */
export const SLOTS = Object.freeze({
  baseColor: { links: [["color", "baseColor"], ["alpha", "alpha"]], srgb: true },
  metallicRoughness: { links: [["b", "metallic"], ["g", "roughness"]] },
  normal: { normal: "normal" },
  occlusion: { links: [["r", "occlusion"]] },
  emissive: { links: [["color", "emissive"]], srgb: true },
  transmission: { links: [["r", "transmission"]] },
  thickness: { links: [["g", "thickness"]] },
  clearcoat: { links: [["r", "clearcoat"]] },
  clearcoatRoughness: { links: [["g", "clearcoatRoughness"]] },
  clearcoatNormal: { normal: "clearcoatNormal" },
  sheenColor: { links: [["color", "sheenColor"]], srgb: true },
  sheenRoughness: { links: [["a", "sheenRoughness"]] },
  specular: { links: [["a", "specular"]] },
  specularColor: { links: [["color", "specularColor"]], srgb: true },
  iridescence: { links: [["r", "iridescence"]] },
  iridescenceThickness: { links: [["g", "iridescenceThickness"]] },
  anisotropy: { links: [["color", "anisotropyDirection"]] },
});

/** The per-channel factor of a slot from the PBR factors (what glTF multiplies the texture by). */
function slotFactor(slot, pbr) {
  switch (slot) {
    case "baseColor":
      return pbr.baseColor.slice(0, 4);
    case "metallicRoughness":
      return [1, pbr.roughness, pbr.metallic, 1];
    case "emissive":
      return [...pbr.emissive.slice(0, 3), 1];
    case "transmission":
      return [pbr.transmission, 1, 1, 1];
    case "thickness":
      return [1, pbr.thickness, 1, 1];
    case "clearcoat":
      return [pbr.clearcoat, 1, 1, 1];
    case "clearcoatRoughness":
      return [1, pbr.clearcoatRoughness, 1, 1];
    case "sheenColor":
      return [...pbr.sheenColor.slice(0, 3), 1];
    case "sheenRoughness":
      return [1, 1, 1, pbr.sheenRoughness];
    case "specular":
      return [1, 1, 1, pbr.specular];
    case "specularColor":
      return [...pbr.specularColor.slice(0, 3), 1];
    case "iridescence":
      return [pbr.iridescence, 1, 1, 1];
    default:
      return null;
  }
}

/** Writes a slot's factor back into the PBR factors (export). */
function applyFactor(slot, f, pbr) {
  if (!Array.isArray(f) || f.length < 4 || !f.every(finite)) return;
  switch (slot) {
    case "baseColor":
      pbr.baseColor = f.slice(0, 4);
      break;
    case "metallicRoughness":
      pbr.roughness = f[1];
      pbr.metallic = f[2];
      break;
    case "emissive":
      pbr.emissive = f.slice(0, 3);
      break;
    case "transmission":
      pbr.transmission = f[0];
      break;
    case "thickness":
      pbr.thickness = f[1];
      break;
    case "clearcoat":
      pbr.clearcoat = f[0];
      break;
    case "clearcoatRoughness":
      pbr.clearcoatRoughness = f[1];
      break;
    case "sheenColor":
      pbr.sheenColor = f.slice(0, 3);
      break;
    case "sheenRoughness":
      pbr.sheenRoughness = f[3];
      break;
    case "specular":
      pbr.specular = f[3];
      break;
    case "specularColor":
      pbr.specularColor = f.slice(0, 3);
      break;
    case "iridescence":
      pbr.iridescence = f[0];
      break;
  }
}

const same = (a, b) => (Array.isArray(a) ? a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9) : a === b || (Number.isNaN(a) && Number.isNaN(b)));

/**
 * The World material (without id) of an interchange material. `textureId(irTextureIndex, srgb)` returns the World
 * texture id for a slot (or null when the texture was dropped).
 */
export function graphFromPbr(mat, textureId) {
  const pbr = { ...PBR_DEFAULTS, ...(mat.pbr || {}) };
  const unlit = !!mat.unlit;
  const out = { id: "g1", type: unlit ? "output.unlit" : "output.pbr", at: [600, 120], in: {} };
  const inputs = out.in;
  const bc = pbr.baseColor;
  inputs.baseColor = colorValue(bc);
  inputs.alpha = round6(bc[3] ?? 1);
  if (!unlit) {
    // glTF's defaults for metallic and roughness are 1; write them always so the material reads the same everywhere
    inputs.metallic = round6(pbr.metallic);
    inputs.roughness = round6(pbr.roughness);
    for (const [k, v] of Object.entries(pbr)) {
      if (k === "baseColor" || k === "metallic" || k === "roughness" || !(k in PBR_DEFAULTS)) continue;
      if (same(v, PBR_DEFAULTS[k])) continue;
      if (COLOR_INPUTS.has(k)) inputs[k] = colorValue(v);
      else if (finite(v)) inputs[k] = round6(v);
      else if (v === Infinity) continue;
    }
  }
  const nodes = { g1: out };
  const links = [];
  let n = 2;
  let row = 0;
  for (const [slot, info] of Object.entries(SLOTS)) {
    const map = mat.maps?.[slot];
    if (!map) continue;
    if (unlit && slot !== "baseColor") continue;
    const tex = textureId(map.texture, !!info.srgb);
    if (!tex) continue;
    const id = `g${n++}`;
    const node = { id, type: info.normal ? "texture.normal" : "texture.image", at: [240, 40 + 160 * row++], in: { image: { tex } } };
    if (map.uv) node.in.uv = map.uv;
    const t = map.transform;
    if (t) {
      if (t.offset && (t.offset[0] || t.offset[1])) node.in.offset = t.offset.map(round6);
      if (t.rotation) node.in.rotation = round6(t.rotation);
      if (t.scale && (t.scale[0] !== 1 || t.scale[1] !== 1)) node.in.scale = t.scale.map(round6);
    }
    if (info.normal) {
      const s = slot === "normal" ? pbr.normalScale : pbr.clearcoatNormalScale;
      if (s !== 1) node.in.strength = round6(s);
      links.push([id, "normal", "g1", info.normal]);
    } else {
      const f = slotFactor(slot, pbr);
      if (f && f.some((x) => x !== 1)) node.in.factor = f.map(round6);
      for (const [from, to] of info.links) links.push([id, from, "g1", to]);
    }
    nodes[id] = node;
  }
  const res = { name: mat.name || "Material", model: unlit ? "unlit" : "pbr", graph: { nodes, links }, side: mat.side || "front", blend: mat.blend || "opaque", alphaCutoff: finite(mat.alphaCutoff) ? mat.alphaCutoff : 0.5, shadow: mat.blend === "blend" ? "blend" : mat.blend === "mask" ? "mask" : "opaque" };
  if (mat.extras !== undefined) res.extras = mat.extras;
  if (mat.extensions && Object.keys(mat.extensions).length) res.gltfExtensions = mat.extensions;
  return res;
}

/**
 * The interchange material of a World material: { mat, problems }. `textureOf(worldTextureId)` returns the interchange
 * texture index (or null). Problems name what could not be expressed (to be baked, T8).
 */
export function pbrFromGraph(material, textureOf) {
  const problems = [];
  const graph = material?.graph || { nodes: {}, links: [] };
  const nodes = graph.nodes || {};
  const out = Object.values(nodes).find((g) => typeof g?.type === "string" && g.type.startsWith("output."));
  const unlit = material?.model === "unlit" || out?.type === "output.unlit";
  if (out && !["output.pbr", "output.unlit"].includes(out.type)) problems.push(`its ${out.type.slice(7)} shading model`);
  const pbr = { ...PBR_DEFAULTS, baseColor: [...PBR_DEFAULTS.baseColor], emissive: [...PBR_DEFAULTS.emissive] };
  const inp = out?.in || {};
  for (const k of Object.keys(PBR_DEFAULTS)) {
    const v = inp[k];
    if (v === undefined) continue;
    if (COLOR_INPUTS.has(k)) {
      const rgb = linearOf(v, null);
      if (rgb) pbr[k] = k === "baseColor" ? [...rgb, pbr.baseColor[3]] : rgb;
    } else if (finite(v)) pbr[k] = v;
  }
  if (finite(inp.alpha)) pbr.baseColor[3] = inp.alpha;
  if (!out || out.type !== "output.pbr") {
    // unlit and other models: the PBR factors of glTF's unlit convention
    pbr.metallic = finite(inp.metallic) ? inp.metallic : 0;
    pbr.roughness = finite(inp.roughness) ? inp.roughness : 1;
  }
  const maps = {};
  const byTarget = new Map();
  for (const l of graph.links || []) if (Array.isArray(l) && out && l[2] === out.id) byTarget.set(l[3], l);
  const used = new Set();
  for (const [slot, info] of Object.entries(SLOTS)) {
    const targets = info.normal ? [[ "normal", info.normal ]] : info.links;
    const found = targets.map(([from, to]) => {
      const l = byTarget.get(to);
      return l && l[1] === from ? nodes[l[0]] : l ? false : null;
    });
    if (found.every((x) => x === null)) continue;
    const src = found.find((x) => x);
    const ok = src && found.every((x) => x === src || x === null) && src.type === (info.normal ? "texture.normal" : "texture.image");
    if (!ok) {
      problems.push(`the ${slot} input`);
      continue;
    }
    for (const [, to] of info.normal ? [[null, info.normal]] : info.links) used.add(to);
    const ti = textureOf(src.in?.image?.tex);
    if (ti === null || ti === undefined) {
      problems.push(`the missing texture of ${slot}`);
      continue;
    }
    const map = { texture: ti, uv: Number.isInteger(src.in?.uv) ? src.in.uv : 0 };
    const off = src.in?.offset;
    const rot = src.in?.rotation;
    const sc = src.in?.scale;
    if ((Array.isArray(off) && (off[0] || off[1])) || (finite(rot) && rot) || (Array.isArray(sc) && (sc[0] !== 1 || sc[1] !== 1))) map.transform = { offset: Array.isArray(off) ? off.slice(0, 2) : [0, 0], rotation: finite(rot) ? rot : 0, scale: Array.isArray(sc) ? sc.slice(0, 2) : [1, 1] };
    maps[slot] = map;
    if (info.normal) {
      const s = finite(src.in?.strength) ? src.in.strength : 1;
      if (slot === "normal") pbr.normalScale = s;
      else pbr.clearcoatNormalScale = s;
    } else applyFactor(slot, src.in?.factor, pbr);
  }
  for (const [to] of byTarget) if (!used.has(to)) problems.push(`the ${to} input`);
  const mat = { name: material?.name || "Material", unlit, pbr, maps, side: material?.side || "front", blend: material?.blend || "opaque", alphaCutoff: finite(material?.alphaCutoff) ? material.alphaCutoff : 0.5 };
  if (material?.extras !== undefined) mat.extras = material.extras;
  if (material?.gltfExtensions) mat.extensions = material.gltfExtensions;
  return { mat, problems: [...new Set(problems)] };
}
