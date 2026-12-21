// Modifiers built on the kernel's edit operations: mirror, array, solidify, bevel, weld and triangulate.
// Each is (mesh, mod, ctx) -> { mesh, warnings? }; see index.js.

import { MeshError, bounds, concatMeshes, faceCount } from "../mesh/mesh.js";
import { bsHas } from "../mesh/select.js";
import { mirror as mirrorOp } from "../mesh/ops/mirror.js";
import { bisect } from "../mesh/ops/knife.js";
import { mergeByDistance } from "../mesh/ops/merge.js";
import { filterMesh } from "../mesh/ops/delete.js";
import { solidify as solidifyOp } from "../mesh/ops/poke.js";
import { bevelEdges } from "../mesh/ops/bevel.js";
import { triangulate as triangulateOp } from "../mesh/ops/triangulate.js";
import { IDENTITY, all, clamp, edgesByRule, invertAffine, mul, refNode, transformMesh, translation } from "./common.js";

/** mirror: { axes: [x, y, z], pivot, merge, mergeDist, clip, bisect, flipUV } */
export function mirror(m, mod, ctx) {
  const axes = Array.isArray(mod.axes) ? mod.axes : [true, false, false];
  const pivot = refNode(ctx, mod.pivot);
  const center = pivot ? [pivot.matrix[12], pivot.matrix[13], pivot.matrix[14]] : [0, 0, 0];
  const merge = mod.merge !== false;
  const dist = merge ? clamp(mod.mergeDist, 0, 1, 0.001) : -1;
  let out = m;
  for (let k = 0; k < 3; k++) {
    if (!axes[k] || !faceCount(out)) continue;
    const normal = [0, 0, 0];
    normal[k] = 1;
    // bisect: drop the half on the negative side first, so the mirror replaces it
    if (mod.bisect) out = bisect(out, null, { point: center, normal, clearInner: true }).mesh;
    if (mod.clip && dist >= 0) {
      // clip: vertices within the merge distance of the plane snap onto it, so the halves join without a gap
      const p = out.positions.slice();
      for (let i = k; i < p.length; i += 3) if (Math.abs(p[i] - center[k]) <= dist) p[i] = center[k];
      out = { ...out, positions: p };
    }
    const r = mirrorOp(out, all(out), { axis: k, center, duplicate: true, merge: dist });
    out = r.mesh;
    if (mod.flipUV && r.selection?.f) out = flipU(out, r.selection.f);
  }
  return { mesh: out };
}

function flipU(m, faces) {
  const uvs = m.attrs.filter((a) => a.kind === "uv" && a.domain === "corner");
  if (!uvs.length) return m;
  const attrs = m.attrs.map((a) => {
    if (!uvs.includes(a)) return a;
    const d = a.data.slice();
    for (let f = 0; f < faceCount(m); f++) {
      if (!bsHas(faces, f)) continue;
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) d[c * 2] = 1 - d[c * 2];
    }
    return { ...a, data: d };
  });
  return { ...m, attrs };
}

/** array: { count, offset: { rel, abs, node }, merge, mergeDist, caps: { start, end }, fitLength } */
export function array(m, mod, ctx) {
  const off = mod.offset || {};
  const [lo, hi] = bounds(m);
  const rel = Array.isArray(off.rel) ? off.rel : [1, 0, 0];
  const abs = Array.isArray(off.abs) ? off.abs : [0, 0, 0];
  const t = [0, 1, 2].map((k) => (Number(rel[k]) || 0) * (hi[k] - lo[k]) + (Number(abs[k]) || 0));
  let step = translation(t[0], t[1], t[2]);
  const node = refNode(ctx, off.node);
  if (node) step = mul(step, node.matrix);
  let count = Math.round(clamp(mod.count, 1, 10_000, 2));
  const fit = Number(mod.fitLength);
  if (fit > 0) {
    const len = Math.hypot(step[12], step[13], step[14]);
    count = len > 1e-9 ? Math.max(1, Math.min(10_000, Math.floor(fit / len + 1e-9) + 1)) : 1;
  }
  const warnings = [];
  if (faceCount(m) * count > 4_000_000) {
    count = Math.max(1, Math.floor(4_000_000 / Math.max(1, faceCount(m))));
    warnings.push({ code: "array-limit", message: `Array stopped at ${count} copies (4 million faces per mesh).` });
  }
  const parts = [];
  let M = IDENTITY;
  for (let i = 0; i < count; i++) {
    parts.push(transformMesh(m, M));
    M = mul(step, M);
  }
  const caps = mod.caps || {};
  const start = refNode(ctx, caps.start);
  const end = refNode(ctx, caps.end);
  if (start?.mesh) {
    const inv = invertAffine(step);
    if (inv) parts.unshift(transformMesh(start.mesh, inv));
  }
  if (end?.mesh) parts.push(transformMesh(end.mesh, M));
  let out = parts.length === 1 ? parts[0] : concatMeshes(parts);
  if (mod.merge) out = dropFacePairs(mergeByDistance(out, null, { distance: clamp(mod.mergeDist, 0, 1, 0.001) }).mesh);
  return { mesh: out, warnings };
}

/** Removes faces that occur twice on the same vertices (the touching walls of welded copies). */
export function dropFacePairs(m) {
  const nf = faceCount(m);
  const seen = new Map();
  const keep = new Uint8Array(nf).fill(1);
  let any = false;
  for (let f = 0; f < nf; f++) {
    const key = Array.from(m.corners.subarray(m.faceStart[f], m.faceStart[f + 1])).sort((a, b) => a - b).join(",");
    const g = seen.get(key);
    if (g === undefined) seen.set(key, f);
    else {
      keep[f] = 0;
      keep[g] = 0;
      seen.delete(key);
      any = true;
    }
  }
  if (!any) return m;
  const used = new Uint8Array(m.positions.length / 3);
  for (let f = 0; f < nf; f++) if (keep[f]) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) used[m.corners[c]] = 1;
  return filterMesh(m, keep, used);
}

/** solidify: { thickness, offset, rim, even } */
export function solidify(m, mod) {
  if (!faceCount(m)) return { mesh: m };
  const thickness = clamp(mod.thickness, -1e6, 1e6, 0.01);
  const r = solidifyOp(m, null, { thickness, offset: clamp(mod.offset, -1, 1, -1), even: !!mod.even, rim: mod.rim !== false });
  return { mesh: r.mesh };
}

/** bevel: { amount, segs, limit: "angle" | "weight" | "none", angle, profile } */
export function bevel(m, mod) {
  const sel = edgesByRule(m, mod.limit || "angle", clamp(mod.angle, 0, 180, 30));
  if (!sel.count) return { mesh: m };
  try {
    const r = bevelEdges(m, sel, { amount: clamp(mod.amount, 0, 1e6, 0.02), segments: Math.round(clamp(mod.segs, 1, 64, 2)), profile: clamp(mod.profile, 0, 1, 0.5), clamp: true });
    return { mesh: r.mesh };
  } catch (err) {
    if (!(err instanceof MeshError)) throw err;
    return { mesh: m, warnings: [{ code: "bevel-skipped", message: `Bevel skipped: ${err.message}` }] };
  }
}

/** weld: { distance } */
export function weld(m, mod) {
  return { mesh: mergeByDistance(m, null, { distance: clamp(mod.distance, 0, 1e6, 0.001) }).mesh };
}

/** triangulate: { quads: "beauty" | "fixed" | …, ngons } */
export function triangulate(m, mod) {
  return { mesh: triangulateOp(m, null, { quadMethod: mod.quads === "fixed" ? "fixed" : "beauty" }).mesh };
}
