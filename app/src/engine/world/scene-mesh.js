// The meshes of a scene outside of the viewport: a node's base mesh, the mesh after its modifier stack, bounds in world
// space. Pure; the command line tool, lint, the software preview and the assistant's tools share it. (The studio's own
// evaluation runs in workers: world/evaluate.js.)
import { readBody, meshEntry, meshBounds } from "./mesh-body.js";
import { primitive } from "./mesh/prims.js";
import { shapeMesh } from "./mesh/shapes.js";
import { toMeshData, fromMeshData } from "./mesh/ofwm.js";
import { evaluate, isActive, modRefs } from "./mods/index.js";
import { materialTexture } from "./material/height.js";
import { newId, ID_PREFIX } from "./ids.js";
import { walk, worldMatrix, multiply } from "./tree.js";

/** The inverse of a 4 × 4 matrix (column-major), or null. */
export function invert4(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ];
}

/** The base kernel mesh of a node (body, primitive or shape), or null (cameras, lights, text, groups). */
export function baseMesh(model, node) {
  try {
    if (typeof node.mesh === "string") {
      const body = model.meshes?.[node.mesh]?.body;
      return body instanceof Uint8Array ? fromMeshData(readBody(body)) : null;
    }
    if (node.type === "mesh" && node.prim) return primitive(node.prim);
    if (node.type === "shape3d") return shapeMesh(node.path, node.op);
  } catch {
    return null;
  }
  return null;
}

const activeMods = (node) => (Array.isArray(node.mods) ? node.mods : []).filter((m) => isActive(m, { mode: "render" }));

/** The mesh of a node after its modifier stack (render quality): { mesh, warnings } or null without geometry. */
export async function evaluatedMesh(model, node) {
  const base = baseMesh(model, node);
  if (!base) return null;
  const mods = activeMods(node);
  if (!mods.length) return { mesh: base, warnings: [], mods: 0 };
  const matrix = worldMatrix(model, node.id);
  const inv = invert4(matrix);
  const refs = {};
  for (const mod of mods)
    for (const id of modRefs(mod)) {
      const rn = model.nodes[id];
      const m = rn ? baseMesh(model, rn) : null;
      if (m && inv) refs[id] = { mesh: m, matrix: multiply(inv, worldMatrix(model, id)) };
    }
  const r = await evaluate(base, mods, { mode: "render", node: node.id, matrix, refs, texture: materialTexture(model.materials || {}) });
  return { mesh: r.mesh, warnings: r.warnings || [], mods: mods.length };
}

/**
 * A copy of the model in which every node with active modifiers carries the evaluated mesh as its own mesh entry (and
 * no modifiers), so renderers and exporters that ignore modifiers show the result.
 * @returns {Promise<{ model, baked: number, warnings: { node: string, message: string }[] }>}
 */
export async function bakeModifiers(model) {
  const nodes = { ...model.nodes };
  const meshes = { ...model.meshes };
  const warnings = [];
  const taken = new Set([...Object.keys(model.nodes), ...Object.keys(model.meshes || {})]);
  let baked = 0;
  for (const n of Object.values(model.nodes)) {
    if ((n.type !== "mesh" && n.type !== "shape3d") || !activeMods(n).length) continue;
    const r = await evaluatedMesh(model, n);
    for (const w of r?.warnings || []) warnings.push({ node: n.id, message: w.message || String(w.code) });
    if (!r) continue;
    const id = newId(ID_PREFIX.mesh, taken);
    taken.add(id);
    meshes[id] = await meshEntry(toMeshData(r.mesh), { id, name: n.name || id });
    const { prim: _p, path: _path, op: _op, mods: _mods, ...rest } = n;
    nodes[n.id] = { ...rest, type: "mesh", mesh: id };
    baked++;
  }
  return { model: baked ? { ...model, nodes, meshes } : model, baked, warnings };
}

/** Bounds of a scene in world space: { min, max } or null when it has no geometry. Modifiers are not applied. */
export function sceneBounds(model, sceneId) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const cache = new Map();
  walk(model, sceneId, (n) => {
    if (n.visible === false) return false;
    const src = n.type === "instance" ? model.nodes[n.of] : n;
    if (!src) return true;
    const key = src.mesh || `${src.id}`;
    let b = cache.get(key);
    if (b === undefined) {
      const m = baseMesh(model, src);
      b = m && m.positions.length ? meshBounds(m) : null;
      cache.set(key, b);
    }
    if (!b) return true;
    const w = worldMatrix(model, n.id);
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? b[1][0] : b[0][0];
      const y = k & 2 ? b[1][1] : b[0][1];
      const z = k & 4 ? b[1][2] : b[0][2];
      const p = [w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]];
      for (let i = 0; i < 3; i++) {
        if (p[i] < lo[i]) lo[i] = p[i];
        if (p[i] > hi[i]) hi[i] = p[i];
      }
    }
    return true;
  });
  return Number.isFinite(lo[0]) ? { min: lo, max: hi } : null;
}

/** Triangles, vertices and faces of a kernel mesh. */
export function meshStats(m) {
  const faces = m.faceStart.length - 1;
  return { vertices: m.positions.length / 3, faces, triangles: m.corners.length - 2 * faces };
}
