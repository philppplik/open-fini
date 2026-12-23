// Mesh tools that work across objects (docs/world-studio.md ▸ Edit mode): Separate makes objects from parts of a mesh,
// Join makes one mesh of several objects. Pure: they return one batch operation (engine/world/ops.js), one undo step;
// tested in Node (tests/world/edit-tools.test.js).
//
//   separateOps(model, id, mesh, parts, scene) → { op, ids }     `mesh` stays in the object, every part becomes a copy of
//                                                              the object (place, materials, modifiers) with its mesh
//   meshCreate(mesh, name, takenIds) → op / replaceMesh(model, ids, create) → ops
//   joinOps(model, ids, active, scene) → { op, skipped }               the meshes of `ids` go into `active`, which keeps its place
import { worldMatrix, children } from "../../engine/world/tree.js";
import { UPDATABLE_FIELDS } from "../../engine/world/schema.js";
import { newId, ID_PREFIX } from "../../engine/world/ids.js";
import { meshEntrySync } from "../../engine/world/mesh-body.js";
import { meshToBody } from "../../engine/world/mesh/ofwm.js";
import { withPositions } from "../../engine/world/mesh/mesh.js";
import { runOp } from "../../engine/world/mesh/ops/index.js";
import { kernelMesh } from "../geometry.js";
import { reparentOps } from "../transform.js";
import { invert, multiply, transformPoint, linear, dot, cross } from "../math.js";

const allIds = (m) => new Set([...Object.keys(m.nodes), ...Object.keys(m.meshes || {}), ...Object.keys(m.materials || {})]);

export function meshCreate(mesh, name, taken) {
  const { id: _drop, ...fields } = meshEntrySync(meshToBody(mesh), { name });
  const id = newId(ID_PREFIX.mesh, taken);
  taken.add(id);
  return { op: "mesh.create", id, fields };
}

/** Operations that give the objects `ids` a new mesh in place of the one they share. */
export function replaceMesh(model, ids, create) {
  const old = model.nodes[ids[0]].mesh;
  const ops = [create, ...ids.map((id) => ({ op: "node.update", id, set: { mesh: create.id }, unset: ["prim"] }))];
  if (typeof old === "string" && !Object.values(model.nodes).some((n) => n.mesh === old && !ids.includes(n.id))) ops.push({ op: "mesh.delete", ids: [old] });
  return ops;
}

export function separateOps(model, id, mesh, parts, scene) {
  const n = model.nodes[id];
  const taken = allIds(model);
  const sharing = typeof n.mesh === "string" ? Object.values(model.nodes).filter((x) => x.mesh === n.mesh).map((x) => x.id) : [id];
  const ops = replaceMesh(model, sharing, meshCreate(mesh, n.name || "Mesh", taken));
  const ids = [];
  parts.forEach((part, i) => {
    const create = meshCreate(part, n.name || "Mesh", taken);
    const nid = newId(ID_PREFIX.node, taken);
    taken.add(nid);
    ids.push(nid);
    const fields = structuredClone(Object.fromEntries(UPDATABLE_FIELDS.filter((k) => k in n && !["mesh", "prim", "anim"].includes(k)).map((k) => [k, n[k]])));
    ops.push(create, { op: "node.create", id: nid, type: "mesh", ...(n.parent ? { parent: n.parent } : { scene }), fields: { ...fields, name: `${n.name || "Mesh"} ${i + 2}` } }, { op: "node.update", id: nid, set: { mesh: create.id }, unset: ["prim"] });
  });
  return { op: { op: "batch", ops }, ids };
}

export function joinOps(model, ids, active, scene) {
  const target = model.nodes[active];
  const base = kernelMesh(target, model);
  const inv = invert(worldMatrix(model, active));
  if (!base || !inv) return { op: null, skipped: ids.length };
  const mats = (target.mats || []).slice();
  const slot = (mat) => {
    let i = mats.indexOf(mat);
    if (i < 0) i = mats.push(mat) - 1;
    return i;
  };
  const used = [];
  const meshes = [];
  let modified = 0;
  for (const id of ids) {
    const n = model.nodes[id];
    if (id === active || n?.type !== "mesh" || n.locked) continue;
    let m = kernelMesh(n, model);
    if (!m) continue;
    const L = multiply(inv, worldMatrix(model, id));
    const out = m.positions.slice();
    for (let v = 0; v < out.length; v += 3) out.set(transformPoint(L, [m.positions[v], m.positions[v + 1], m.positions[v + 2]]), v);
    m = withPositions(m, out);
    const own = n.mats || [];
    if (own.length || mats.length) {
      if (!mats.length) mats.push(null);
      const map = (own.length ? own : [null]).map(slot);
      m = { ...m, faceMat: m.faceMat.map((k) => map[k] ?? map[0]) };
    }
    const [x, y, z] = linear(L);
    if (dot(cross(x, y), z) < 0) m = runOp("flip-normals", m, null).mesh;
    if (n.mods?.length) modified++;
    used.push(id);
    meshes.push(m);
  }
  if (!used.length) return { op: null, skipped: 0 };
  const joined = runOp("join", base, null, { meshes }).mesh;
  const ops = replaceMesh(model, [active], meshCreate(joined, target.name || "Mesh", allIds(model)));
  if (mats.length) ops.push({ op: "node.update", id: active, set: { mats } });
  // children of the joined objects stay where they are, under the object that is left
  const kids = used.flatMap((id) => children(model, id)).filter((id) => !used.includes(id) && id !== active);
  if (kids.length) ops.push(...reparentOps(model, kids, active, scene).ops);
  ops.push({ op: "node.delete", ids: used });
  return { op: { op: "batch", ops }, skipped: modified };
}
