// The `world.evaluate` job of the worker pool (core/workers/jobs.js, ADR 0019): evaluates a node's modifier stack
// with a cache that lives as long as the worker (or the app thread, in the pool's local fallback), so an edit in
// the middle of a stack re-evaluates only from that entry on.
//
// args: { node, base, baseHash?, mods, mode?, matrix?, refs?: { [id]: { mesh, matrix, hash? } | [ … ] },
//         materials?: { [id]: material }, images?: { [textureId]: image }, textureKey? }
//   `materials`: what `material:<id>` textures of the stack refer to (../material/height.js); `textureKey` names their
//   state for the cache.
//   `base` and the referenced meshes are kernel meshes (plain objects of typed arrays: they cross the worker
//   boundary by structured clone or transfer).
// result: { mesh, instances, warnings, key, stats } with the mesh's buffers (and the instance matrices) transferred.

import { cloneMesh } from "../mesh/mesh.js";
import { materialTexture } from "../material/height.js";
import { EvalCache, evaluate } from "./index.js";

let cache = null;

/** The cache of this thread (tests reset it). */
export function jobCache() {
  cache ||= new EvalCache();
  return cache;
}

export async function evaluateJob({ node = "", base, baseHash, mods = [], mode = "view", matrix, refs, materials, images, textureKey }) {
  if (!base?.positions) throw new Error("world.evaluate needs a base mesh.");
  const r = await evaluate(base, mods, { node, baseHash, mode, matrix, refs, textureKey, cache: jobCache(), texture: materials ? materialTexture(materials, images) : undefined });
  // the cache keeps the evaluated mesh: hand out a copy whose buffers can move to the caller
  const mesh = cloneMesh(r.mesh);
  const instances = r.instances.map((x) => ({ ...x, matrices: x.matrices.slice() }));
  const transfer = [mesh.positions, mesh.faceStart, mesh.corners, mesh.faceMat, mesh.faceSmooth, mesh.crease, mesh.seam, mesh.sharp, ...mesh.attrs.map((a) => a.data), ...instances.map((x) => x.matrices)].map((a) => a.buffer);
  return { r: { mesh, instances, warnings: r.warnings, key: r.key, stats: r.stats }, transfer };
}
