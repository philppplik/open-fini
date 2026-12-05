// Shared helpers of the edit operations. Every operation is pure: (mesh, selection, params) -> { mesh, selection }
// and is one undo step for the caller. Returned selections carry vertices and faces; their edge set is null and
// derived from the vertices on demand (building the half-edge index of the result is left to whoever needs it).

import { MeshError, faceCount, faceNormalInto, vertexCount } from "../mesh.js";
import { bitset, bsHas, bsSet, edgeMask, faceMask, selectedEdges, selectedFaces, vertMask } from "../select.js";
import { topology, vertexFan } from "../halfedge.js";

export { MeshError, edgeMask, faceMask, selectedEdges, selectedFaces, vertMask };

/** Selection of the given faces (and their vertices). */
export function faceSelection(m, faces) {
  const v = bitset(vertexCount(m));
  const f = bitset(faceCount(m));
  for (const fi of faces) {
    bsSet(f, fi);
    for (let c = m.faceStart[fi]; c < m.faceStart[fi + 1]; c++) bsSet(v, m.corners[c]);
  }
  return { v, e: null, f };
}

/** Selection of the given vertices (and the faces they complete). */
export function vertSelection(m, verts) {
  const nv = vertexCount(m);
  const v = bitset(nv);
  for (const i of verts) if (i >= 0 && i < nv) bsSet(v, i);
  const nf = faceCount(m);
  const f = bitset(nf);
  for (let fi = 0; fi < nf; fi++) {
    let all = true;
    for (let c = m.faceStart[fi]; c < m.faceStart[fi + 1] && all; c++) all = bsHas(v, m.corners[c]);
    if (all) bsSet(f, fi);
  }
  return { v, e: null, f };
}

/** Operation result; a missing selection becomes an empty one sized for the mesh. */
export const result = (mesh, selection, extra) => ({ mesh, selection: selection || vertSelection(mesh, []), ...extra });

/** Selected faces, or every face when the selection has none and `allIfEmpty`. */
export function targetFaces(m, sel, allIfEmpty = false) {
  const mask = faceMask(m, sel);
  let any = false;
  for (let i = 0; i < mask.length && !any; i++) any = mask[i] === 1;
  if (!any && allIfEmpty) mask.fill(1);
  return mask;
}

/** Unit face normals into a Float64Array(3 * faces) for the faces in mask (all when mask is null). */
export function unitFaceNormals(m, mask = null) {
  const nf = faceCount(m);
  const out = new Float64Array(nf * 3);
  for (let f = 0; f < nf; f++) {
    if (mask && !mask[f]) continue;
    faceNormalInto(m, f, out, f * 3);
    const l = Math.hypot(out[f * 3], out[f * 3 + 1], out[f * 3 + 2]);
    if (l > 1e-30) {
      out[f * 3] /= l;
      out[f * 3 + 1] /= l;
      out[f * 3 + 2] /= l;
    }
  }
  return out;
}

/** Fan of v or a MeshError naming the vertex. */
export function fanOrThrow(t, v, what) {
  const fan = vertexFan(t, v);
  if (!fan) throw new MeshError(`${what} needs a manifold vertex; vertex ${v} is not`, { vertices: [v] });
  return fan;
}

export function axisVector(axis) {
  if (Array.isArray(axis)) {
    const l = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    return [axis[0] / l, axis[1] / l, axis[2] / l];
  }
  const i = typeof axis === "number" ? axis : { x: 0, y: 1, z: 2 }[String(axis || "x").toLowerCase()] ?? 0;
  return [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0];
}

/** Region boundary half-edges of a face mask: corners of masked faces whose opposite face is unmasked or absent. */
export function regionBoundary(m, t, mask) {
  const out = [];
  for (let f = 0; f < t.nf; f++) {
    if (!mask[f]) continue;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const tw = t.twin[c];
      if (tw < 0 || !mask[t.cFace[tw]]) out.push(c);
    }
  }
  return out;
}

export { topology };
