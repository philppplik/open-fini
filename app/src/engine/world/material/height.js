// A material as a height texture for the Displace and Scatter modifiers (docs/concepts/world-studio.md §5.4, the hook
// `registerTextureEvaluator` of mods/deform.js). A modifier names it as `material:<id>`. The height comes from the
// `height` input of the material's output node, else from what its bump node reads, else from the lightness of the base
// color. Pure; runs in the worker with the modifier stack.
//
// Public API
//   heightSource(material) → "height" | "bump" | "color"
//   materialHeights(material, { count, positions, uvs }, { image? }) → Float32Array
//   materialTexture(materials, images) → the evaluator `(ref, samples)` for references of the form material:<id>
//   materialRefs(mods) → material ids that a modifier stack reads
import { BATCH, createCpu } from "./cpu.js";
import { graphLinks, lower, outputNode } from "./graph.js";
import { luminance } from "./nodes/common.js";

const PREFIX = "material:";

/** A graph whose output node reads the height, and which of the three sources it is. */
function probe(material) {
  const out = outputNode(material);
  const links = graphLinks(material);
  const nodes = { ...material.graph.nodes };
  const rest = material.graph.links.filter((l) => l[2] !== out?.id);
  delete nodes[out?.id];
  nodes._h = { id: "_h", type: "output.pbr", in: { baseColor: out?.in?.baseColor ?? "#808080" } };
  const height = links.get(`${out?.id}.height`);
  if (height) return { how: "height", nodes, links: [...rest, [...height, "_h", "height"]] };
  const normal = links.get(`${out?.id}.normal`);
  const bump = normal && material.graph.nodes[normal[0]].type === "normal.bump" ? links.get(`${normal[0]}.height`) : null;
  if (bump) return { how: "bump", nodes, links: [...rest, [...bump, "_h", "height"]] };
  const color = links.get(`${out?.id}.baseColor`);
  return { how: "color", nodes, links: color ? [...rest, [...color, "_h", "baseColor"]] : rest };
}
export const heightSource = (material) => probe(material).how;

export function materialHeights(material, { count, positions, uvs }, { image } = {}) {
  const p = probe(material);
  const graph = { graph: { nodes: p.nodes, links: p.links }, ...(material.time ? { time: material.time } : {}) };
  const out = new Float32Array(count);
  for (let at = 0; at < count; at += BATCH) {
    const n = Math.min(BATCH, count - at);
    const pick = (src, width, k) => Float32Array.from({ length: n }, (_, i) => (src ? src[(at + i) * width + k] : 0));
    const O = createCpu({ count: n, image, geo: { position: [0, 1, 2].map((k) => pick(positions, 3, k)), uv: [0, 1].map((k) => pick(uvs, 2, k)) } });
    const r = lower(O, graph, { want: [p.how === "color" ? "baseColor" : "height"] });
    const v = p.how === "color" ? luminance(O, r.values.baseColor) : r.values.height;
    if (typeof v === "number") out.fill(v, at, at + n);
    else out.set(v, at);
  }
  return out;
}

export const materialTexture =
  (materials, images = {}) =>
  (ref, samples) => {
    const m = typeof ref === "string" && ref.startsWith(PREFIX) ? materials[ref.slice(PREFIX.length)] : null;
    return m ? materialHeights(m, samples, { image: (id) => images[id] || null }) : null;
  };

export const materialRefs = (mods) => [...new Set((mods || []).flatMap((m) => [m?.texture, m?.density]).filter((x) => typeof x === "string" && x.startsWith(PREFIX)).map((x) => x.slice(PREFIX.length)))];
