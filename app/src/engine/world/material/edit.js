// Edits of materials as operations (engine/world/ops.js). Pure: every function returns the operations (or the fields of
// one `material.update`), so that a gesture is one undo step and the panel, the node editor and the assistant share
// them. Graph nodes are written by path (`graph.nodes.g3`), so two people can edit different nodes of one material.
//
// Public API
//   IMAGE_SLOTS                             input → how an image feeds it: { out, srgb, normal? }
//   slotOf(material, input) → { kind: "value" | "image" | "nodes", from?: [id, socket], texture? }
//   graphIds(material) / nextNodeId(material, taken?) → "g7"
//   setInput(material, input, value) → op   a constant of the output node (with what belongs to it, such as blending)
//   linkImage(material, input, textureId, { alpha }) → op    an image in a slot (replaces what fed it)
//   tiling(material) → number | null / setTiling(material, n) → op    how often its images repeat (all of them)
//   unlink(material, input) → op            takes the link away, with the nodes only it used
//   prune(graph, ids) → graph               removes nodes that lead nowhere, starting from `ids`
//   pinned(material) → [{ id, node, name, def }]    inputs of graph nodes that the simple panel offers (`show`)
//   assign(model, ids, materialId, slot?) → ops      the material of objects
//   assignFaces(model, ids, mesh, faces, materialId) → { mesh, ops }    a slot for faces of a shared kernel mesh
//   users(model, materialId) → object ids that use it
import { graphLinks, outputNode, imagesOf } from "./graph.js";
import { nodeType } from "./nodes/index.js";

export const IMAGE_SLOTS = Object.freeze({
  baseColor: { out: "color", srgb: true },
  metallic: { out: "b" },
  roughness: { out: "g" },
  alpha: { out: "r" },
  transmission: { out: "r" },
  emissive: { out: "color", srgb: true },
  occlusion: { out: "r" },
  normal: { out: "normal", normal: true },
  clearcoat: { out: "r" },
  clearcoatRoughness: { out: "g" },
  sheenColor: { out: "color", srgb: true },
});

export function slotOf(material, input) {
  const out = outputNode(material);
  const from = out && graphLinks(material).get(`${out.id}.${input}`);
  if (!from) return { kind: "value" };
  const src = material.graph.nodes[from[0]];
  if ((src.type === "texture.image" || src.type === "texture.normal") && !src.off) return { kind: "image", from, texture: imagesOf({ graph: { nodes: { [src.id]: src, o: { id: "o", type: "output.pbr" } }, links: [[src.id, from[1], "o", src.type === "texture.normal" ? "normal" : "baseColor"]] } })[0] || null };
  return { kind: "nodes", from };
}

export function nextNodeId(material, taken = new Set()) {
  let n = 1;
  for (const id of [...Object.keys(material.graph?.nodes || {}), ...taken]) n = Math.max(n, (Number(/^g(\d+)$/.exec(id)?.[1]) || 0) + 1);
  return `g${n}`;
}

/** Removes the nodes of `ids` (and what fed them) that no link leads away from any more. */
export function prune(graph, ids) {
  const nodes = { ...graph.nodes };
  let links = graph.links;
  const queue = [...ids];
  while (queue.length) {
    const id = queue.pop();
    if (!nodes[id] || nodes[id].type.startsWith("output.") || nodes[id].type === "util.frame" || links.some((l) => l[0] === id)) continue;
    queue.push(...links.filter((l) => l[2] === id).map((l) => l[0]));
    links = links.filter((l) => l[2] !== id);
    delete nodes[id];
  }
  return { nodes, links };
}

/** One `material.update` from the old graph to the new one, by node. */
export function graphUpdate(material, graph, more = {}) {
  const set = { ...more };
  const unset = [];
  for (const [id, n] of Object.entries(graph.nodes)) if (material.graph.nodes[id] !== n) set[`graph.nodes.${id}`] = n;
  for (const id of Object.keys(material.graph.nodes)) if (!graph.nodes[id]) unset.push(`graph.nodes.${id}`);
  if (graph.links !== material.graph.links) set["graph.links"] = graph.links;
  return { op: "material.update", id: material.id, ...(Object.keys(set).length ? { set } : {}), ...(unset.length ? { unset } : {}) };
}

/** See-through materials need blending; it goes away again with the last reason for it. */
function blendFor(material, clear) {
  const blend = material.blend || "opaque";
  if (clear && blend === "opaque") return { blend: "blend", shadow: "blend" };
  if (!clear && blend === "blend") return { blend: "opaque", shadow: "opaque" };
  return {};
}

export function setInput(material, input, value) {
  const out = outputNode(material);
  const set = { [`graph.nodes.${out.id}.in.${input}`]: value };
  if (input === "alpha") Object.assign(set, blendFor(material, value < 1));
  // glass needs some thickness to bend light
  if (input === "transmission" && value > 0 && out.in?.thickness === undefined && out.type === "output.pbr") set[`graph.nodes.${out.id}.in.thickness`] = 0.1;
  return { op: "material.update", id: material.id, set };
}

export function linkImage(material, input, texture, { alpha = false } = {}) {
  const slot = IMAGE_SLOTS[input];
  const out = outputNode(material);
  const links = graphLinks(material);
  const from = links.get(`${out.id}.${input}`);
  const src = from && material.graph.nodes[from[0]];
  const type = slot.normal ? "texture.normal" : "texture.image";
  // an image that only feeds this input is exchanged in place and keeps its position and size
  if (src?.type === type && material.graph.links.filter((l) => l[0] === src.id).length === 1) return { op: "material.update", id: material.id, set: { [`graph.nodes.${src.id}.in.image`]: { tex: texture } } };
  const id = nextNodeId(material);
  const row = Object.keys(IMAGE_SLOTS).indexOf(input);
  const node = { id, type, ...(out.at ? { at: [Math.round(out.at[0] - 320), Math.round(out.at[1] - 120 + row * 190)] } : {}), in: { image: { tex: texture }, ...(tiling(material) && tiling(material) !== 1 ? { scale: [tiling(material), tiling(material)] } : {}) } };
  let graph = { nodes: { ...material.graph.nodes, [id]: node }, links: [...material.graph.links.filter((l) => !(l[2] === out.id && l[3] === input)), [id, input === "alpha" && alpha ? "alpha" : slot.out, out.id, input]] };
  if (from) graph = prune(graph, [from[0]]);
  return graphUpdate(material, graph, input === "alpha" ? blendFor(material, true) : {});
}

const imageNodes = (material) => Object.values(material.graph?.nodes || {}).filter((n) => n.type === "texture.image" || n.type === "texture.normal");

/** How often the images repeat over the surface: one number for all of them, null without images. */
export function tiling(material) {
  const n = imageNodes(material)[0];
  return n ? (n.in?.scale?.[0] ?? 1) : null;
}
export const setTiling = (material, v) => ({ op: "material.update", id: material.id, set: Object.fromEntries(imageNodes(material).map((n) => [`graph.nodes.${n.id}.in.scale`, [v, v]])) });

export function unlink(material, input) {
  const out = outputNode(material);
  const from = graphLinks(material).get(`${out.id}.${input}`);
  if (!from) return null;
  const graph = prune({ nodes: material.graph.nodes, links: material.graph.links.filter((l) => !(l[2] === out.id && l[3] === input)) }, [from[0]]);
  return graphUpdate(material, graph, input === "alpha" ? blendFor(material, (out.in?.alpha ?? 1) < 1) : {});
}

export function pinned(material) {
  const links = graphLinks(material);
  return Object.values(material.graph?.nodes || {}).flatMap((node) =>
    (Array.isArray(node.show) ? node.show : []).flatMap((name) => {
      const def = nodeType(node.type)?.inputs[name];
      return def && !links.has(`${node.id}.${name}`) ? [{ id: node.id, node, name, def }] : [];
    })
  );
}

export const users = (model, id) => Object.values(model.nodes || {}).filter((n) => n.mats?.includes(id)).map((n) => n.id);

export function assign(model, ids, materialId, slot = 0) {
  return ids.flatMap((id) => {
    const n = model.nodes[id];
    if (n?.type !== "mesh" && n?.type !== "instance" && n?.type !== "shape3d") return [];
    const mats = (n.mats || []).slice();
    const at = slot < Math.max(1, mats.length) ? slot : 0;
    if (mats[at] === materialId) return [];
    mats[at] = materialId;
    return [{ op: "node.update", id, set: { mats: Array.from(mats, (x) => x ?? null) } }];
  });
}

export function assignFaces(model, ids, mesh, faces, materialId) {
  const first = model.nodes[ids[0]].mats || [];
  // without a material yet, slot 0 stays the default one
  let slot = first.indexOf(materialId);
  if (slot < 0) slot = Math.max(1, first.length);
  const faceMat = mesh.faceMat.slice();
  for (const f of faces) faceMat[f] = slot;
  const ops = [];
  for (const id of ids) {
    const mats = Array.from(model.nodes[id].mats || [], (x) => x ?? null);
    while (mats.length < slot) mats.push(null);
    if (mats[slot] === materialId) continue;
    // objects that share the mesh share its slots; one with a material of its own there keeps it
    if (id !== ids[0] && mats[slot]) continue;
    mats[slot] = materialId;
    ops.push({ op: "node.update", id, set: { mats } });
  }
  return { mesh: { ...mesh, faceMat }, ops, slot };
}
