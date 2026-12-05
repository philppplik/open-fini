// Boolean modifier (concept 5.2): union, difference and intersect with another node (or every node of a collection
// tag) through manifold (Apache-2.0, WebAssembly, app/vendor/manifold/, loaded on first use).
//
// Meshes go to manifold as triangles over property vertices [x, y, z, material, smooth, UV sets …] (soup.js), so
// the result keeps material indices, smooth flags and UVs: manifold carries properties through its property
// channels and interpolates them on new vertices (a triangle has one material, so the interpolation never mixes
// two). Inputs that are not manifold are repaired where that is safe (welding near-coincident vertices, filling
// holes with one polygon) or reported with a warning, and the modifier then passes its input through.
// The result is triangles. solver "fast" is the simple path for convex cutters: an intersection clips the mesh by
// the cutter's planes and caps the cuts in our own code, and cutters whose bounds do not touch the mesh are
// resolved without any solver; everything else falls back to manifold.

import { bounds, concatMeshes, emptyMesh, faceCount, MeshError, vertexCount } from "../mesh/mesh.js";
import { checkManifold } from "../mesh/halfedge.js";
import { boundary as boundarySel } from "../mesh/select.js";
import { mergeByDistance } from "../mesh/ops/merge.js";
import { fill } from "../mesh/ops/bridge.js";
import { bisect } from "../mesh/ops/knife.js";
import { faceNormals } from "../mesh/normals.js";
import { transformMesh } from "./common.js";
import { fromSoup, toSoup, uvLayout } from "./soup.js";
import { loadManifold } from "./vendor.js";

export const BOOLEAN_OPS = ["union", "difference", "intersect"];

/** The cutters named by `with`: a node id, or a collection tag resolved by the caller into a list. */
export function cutters(ctx, ref) {
  if (!ref) return [];
  const r = ctx?.refs?.[ref];
  const list = Array.isArray(r) ? r : r ? [r] : [];
  return list.filter((x) => x?.mesh && faceCount(x.mesh)).map((x) => transformMesh(x.mesh, x.matrix));
}

/** Makes a mesh fit for manifold where that is safe: weld near-coincident vertices, fill holes. */
export function repairForManifold(m) {
  let out = m;
  const steps = [];
  let report = checkManifold(out);
  if (isClosed(report)) return { mesh: out, steps, ok: true };
  const [lo, hi] = bounds(out);
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
  const w = mergeByDistance(out, null, { distance: diag * 1e-6 });
  if (w.removed) {
    out = w.mesh;
    steps.push("weld");
    report = checkManifold(out);
    if (isClosed(report)) return { mesh: out, steps, ok: true };
  }
  try {
    const sel = boundarySel(out);
    out = fill(out, sel).mesh;
    steps.push("fill");
    report = checkManifold(out);
  } catch (err) {
    if (!(err instanceof MeshError)) throw err;
  }
  return { mesh: out, steps, ok: isClosed(report), report };
}

function isClosed(r) {
  return !!r && r.closed && r.manifold && r.oriented;
}

/** A manifold.Manifold for mesh `m` (caller deletes it), or throws with manifold's status. */
export function toManifold(wasm, m, uvNames, originalId) {
  const s = toSoup(m, uvNames);
  // property vertices of one position merge into its first one
  const from = [];
  const to = [];
  for (let pv = 0; pv < s.count; pv++) {
    const first = s.firstOf[s.propVertex[pv]];
    if (first !== pv) {
      from.push(pv);
      to.push(first);
    }
  }
  const mesh = new wasm.Mesh({
    numProp: s.numProp,
    vertProperties: s.props,
    triVerts: s.tris,
    mergeFromVert: Uint32Array.from(from),
    mergeToVert: Uint32Array.from(to),
    faceID: s.triFace,
    runIndex: Uint32Array.from([0, s.tris.length]),
    runOriginalID: Uint32Array.from([originalId ?? 0]),
  });
  const man = new wasm.Manifold(mesh);
  const status = typeof man.status === "function" ? man.status() : "NoError";
  if (status && status !== "NoError" && status.value !== 0) {
    man.delete();
    throw new MeshError(`manifold rejected the mesh (${status.name || status})`);
  }
  return man;
}

/** Kernel mesh from manifold's getMesh() output. */
export function fromManifold(gl, uvNames) {
  const npv = gl.vertProperties.length / gl.numProp;
  const vertexOf = new Uint32Array(npv);
  for (let i = 0; i < npv; i++) vertexOf[i] = i;
  const from = gl.mergeFromVert || [];
  const to = gl.mergeToVert || [];
  for (let i = 0; i < from.length; i++) vertexOf[from[i]] = to[i];
  // chase chains (manifold's merge targets are roots, but be safe)
  for (let i = 0; i < npv; i++) {
    let r = vertexOf[i];
    let guard = 0;
    while (vertexOf[r] !== r && guard++ < 64) r = vertexOf[r];
    vertexOf[i] = r;
  }
  return fromSoup({ numProp: gl.numProp, props: gl.vertProperties, tris: gl.triVerts, vertexOf }, uvNames);
}

const OP_NAME = { union: "add", difference: "subtract", intersect: "intersect" };

/** Boolean of `a` with every mesh of `list` through manifold. Returns { mesh, warnings }. */
export async function manifoldBoolean(a, list, op = "difference") {
  const wasm = await loadManifold();
  const warnings = [];
  const uvNames = uvLayout([a, ...list]);
  const fixed = [];
  for (const [i, m] of [a, ...list].entries()) {
    const r = repairForManifold(m);
    if (!r.ok) {
      warnings.push({ code: "boolean-not-manifold", message: i === 0 ? "Boolean skipped: this mesh is not a closed manifold and cannot be repaired safely." : "Boolean skipped: the cutter is not a closed manifold and cannot be repaired safely." });
      return { mesh: a, warnings };
    }
    if (r.steps.length) warnings.push({ code: "boolean-repaired", message: `Boolean: ${i === 0 ? "this mesh" : "a cutter"} was repaired (${r.steps.join(", ")}).` });
    fixed.push(r.mesh);
  }
  const owned = [];
  try {
    let acc;
    try {
      acc = toManifold(wasm, fixed[0], uvNames, 1);
      owned.push(acc);
      for (let i = 1; i < fixed.length; i++) {
        const b = toManifold(wasm, fixed[i], uvNames, i + 1);
        owned.push(b);
        const next = acc[OP_NAME[op] || "subtract"](b);
        owned.push(next);
        acc = next;
      }
    } catch (err) {
      warnings.push({ code: "boolean-failed", message: `Boolean skipped: ${err?.message || err}` });
      return { mesh: a, warnings };
    }
    const gl = acc.getMesh();
    const out = fromManifold(gl, uvNames);
    return { mesh: faceCount(out) ? out : emptyMesh(a), warnings };
  } finally {
    for (const m of owned) m.delete?.();
  }
}

// ------------------------------------------------------------------------------------------------ fast solver

function overlaps(a, b) {
  const [alo, ahi] = bounds(a);
  const [blo, bhi] = bounds(b);
  for (let k = 0; k < 3; k++) if (ahi[k] < blo[k] || bhi[k] < alo[k]) return false;
  return true;
}

/** Outward planes of a convex closed mesh, or null when it is not convex. */
export function convexPlanes(m, eps = 1e-6) {
  const fn = faceNormals(m);
  const p = m.positions;
  const nv = vertexCount(m);
  const [lo, hi] = bounds(m);
  const tol = eps * (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1);
  const planes = [];
  for (let f = 0; f < faceCount(m); f++) {
    const n = [fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]];
    const v = m.corners[m.faceStart[f]] * 3;
    const d = n[0] * p[v] + n[1] * p[v + 1] + n[2] * p[v + 2];
    if (planes.some((q) => Math.abs(q.n[0] - n[0]) + Math.abs(q.n[1] - n[1]) + Math.abs(q.n[2] - n[2]) < 1e-9 && Math.abs(q.d - d) < tol)) continue;
    for (let i = 0; i < nv; i++) if (n[0] * p[i * 3] + n[1] * p[i * 3 + 1] + n[2] * p[i * 3 + 2] - d > tol) return null;
    planes.push({ n, d, point: [p[v], p[v + 1], p[v + 2]] });
  }
  return planes;
}

/** The "fast" solver. Returns { mesh, warnings } or null when manifold must do it. */
export function fastBoolean(a, list, op) {
  const touching = list.filter((b) => overlaps(a, b));
  if (op === "union" && !touching.length) return { mesh: concatMeshes([a, ...list]) };
  if (op === "difference" && !touching.length) return { mesh: a };
  if (op === "intersect" && touching.length < list.length) return { mesh: emptyMesh(a) };
  if (op !== "intersect") return null;
  let out = a;
  for (const b of list) {
    const planes = convexPlanes(b);
    if (!planes) return null;
    for (const pl of planes) {
      out = bisect(out, null, { point: pl.point, normal: pl.n, clearOuter: true }).mesh;
      if (!faceCount(out)) return { mesh: emptyMesh(a) };
      const sel = boundarySel(out);
      try {
        out = fill(out, sel).mesh;
      } catch (err) {
        if (!(err instanceof MeshError)) throw err;
      }
    }
  }
  return { mesh: out };
}

/** boolean: { op, with, solver: "manifold" | "fast", hideCutter } */
export async function boolean(m, mod, ctx) {
  const op = BOOLEAN_OPS.includes(mod.op) ? mod.op : "difference";
  const list = cutters(ctx, mod.with);
  if (!list.length) return { mesh: m, warnings: mod.with ? [{ code: "boolean-no-target", message: `Boolean: “${mod.with}” has no mesh to cut with.` }] : [] };
  if (!faceCount(m)) return { mesh: m };
  if (mod.solver === "fast") {
    const r = fastBoolean(m, list, op);
    if (r) return r;
    const out = await manifoldBoolean(m, list, op);
    out.warnings.unshift({ code: "boolean-fast-fallback", message: "Boolean: the fast solver handles only convex cutters in an intersection; manifold was used." });
    return out;
  }
  return manifoldBoolean(m, list, op);
}
