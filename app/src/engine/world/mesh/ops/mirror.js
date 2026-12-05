// Mirror and symmetrize.

import { MeshBuilder, faceCount, remapMesh, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { axisVector, faceSelection, result, targetFaces, vertSelection } from "./common.js";
import { planeCut } from "./knife.js";

function reflect(p, v, n, c, out, o) {
  const d = (p[v * 3] - c[0]) * n[0] + (p[v * 3 + 1] - c[1]) * n[1] + (p[v * 3 + 2] - c[2]) * n[2];
  out[o] = p[v * 3] - 2 * d * n[0];
  out[o + 1] = p[v * 3 + 1] - 2 * d * n[1];
  out[o + 2] = p[v * 3 + 2] - 2 * d * n[2];
}

/**
 * Mirrors the selection across the plane through `center` with normal `axis` (0 / 1 / 2, "x" / "y" / "z" or a
 * vector). In place: selected vertices move and fully selected faces flip winding so they keep facing out. With
 * duplicate: a mirrored copy of the selected faces is added and vertices on the plane (within `merge`) are welded.
 */
export function mirror(m, sel, { axis = 0, center = [0, 0, 0], duplicate = false, merge = 1e-4 } = {}) {
  const n = axisVector(axis);
  const p = m.positions;
  const nv = vertexCount(m);
  if (!duplicate) {
    const pos = p.slice();
    const isSel = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) {
      if (sel?.v && bsHas(sel.v, v)) {
        isSel[v] = 1;
        reflect(p, v, n, center, pos, v * 3);
      }
    }
    const b = new MeshBuilder({ ...m, positions: pos });
    b.copyVertices();
    for (let f = 0; f < faceCount(m); f++) {
      let all = true;
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1] && all; c++) all = isSel[m.corners[c]] === 1;
      if (all) b.copyFaceReversed(f);
      else b.copyFace(f);
    }
    return result(b.build(), sel);
  }
  const mask = targetFaces(m, sel);
  if (!mask.some(Boolean)) return result(m, sel);
  const b = new MeshBuilder(m);
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) b.copyFace(f);
  const map = new Int32Array(nv).fill(-1);
  const tmp = [0, 0, 0];
  const onPlane = new Uint8Array(nv);
  for (let f = 0; f < faceCount(m); f++) {
    if (!mask[f]) continue;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const v = m.corners[c];
      if (map[v] >= 0) continue;
      const d = (p[v * 3] - center[0]) * n[0] + (p[v * 3 + 1] - center[1]) * n[1] + (p[v * 3 + 2] - center[2]) * n[2];
      if (Math.abs(d) <= merge) {
        map[v] = v;
        onPlane[v] = 1;
      } else {
        reflect(p, v, n, center, tmp, 0);
        map[v] = b.addVertex(tmp[0], tmp[1], tmp[2], v);
      }
    }
  }
  const created = [];
  for (let f = 0; f < faceCount(m); f++) if (mask[f]) created.push(b.copyFaceReversed(f, map));
  const out = b.build();
  // faces lying in the plane mirror onto themselves: drop such duplicates
  const res = dropDuplicateFaces(out);
  return result(res, faceSelection(res, created.filter((f) => f >= 0 && f < faceCount(res))));
}

function dropDuplicateFaces(m) {
  const seen = new Map();
  const keep = new Uint8Array(faceCount(m)).fill(1);
  let any = false;
  for (let f = 0; f < faceCount(m); f++) {
    const vs = Array.from(m.corners.subarray(m.faceStart[f], m.faceStart[f + 1])).sort((a, b) => a - b).join(",");
    if (seen.has(vs)) {
      keep[f] = 0;
      keep[seen.get(vs)] = 0;
      any = true;
    } else seen.set(vs, f);
  }
  if (!any) return m;
  const b = new MeshBuilder(m);
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) if (keep[f]) b.copyFace(f);
  return b.build();
}

/**
 * Symmetrize: makes the mesh symmetric across the plane through `center` with normal `axis`, copying the side the
 * normal points to (direction 1) or the other side (-1) over the other half. Faces crossing the plane are cut first.
 */
export function symmetrize(m, sel, { axis = 0, center = [0, 0, 0], direction = 1, merge = 1e-4 } = {}) {
  const n0 = axisVector(axis);
  const n = direction < 0 ? n0.map((x) => -x) : n0;
  const mask = targetFaces(m, sel, true);
  const cut = planeCut(m, mask, [{ point: center, normal: n }]).mesh;
  const p = cut.positions;
  const dist = (v) => (p[v * 3] - center[0]) * n[0] + (p[v * 3 + 1] - center[1]) * n[1] + (p[v * 3 + 2] - center[2]) * n[2];
  // keep faces on the source side (and faces outside the original selection)
  const b = new MeshBuilder(cut);
  b.copyVertices();
  for (let f = 0; f < faceCount(cut); f++) {
    let sum = 0;
    const s = cut.faceStart[f];
    const e = cut.faceStart[f + 1];
    for (let c = s; c < e; c++) sum += dist(cut.corners[c]);
    if (sum / (e - s) < -merge) continue;
    b.copyFace(f);
  }
  const half = b.build();
  // snap vertices close to the plane onto it, then mirror-duplicate the half and weld the seam
  const hp = half.positions;
  for (let v = 0; v < vertexCount(half); v++) {
    const d = (hp[v * 3] - center[0]) * n[0] + (hp[v * 3 + 1] - center[1]) * n[1] + (hp[v * 3 + 2] - center[2]) * n[2];
    if (Math.abs(d) <= merge) for (let k = 0; k < 3; k++) hp[v * 3 + k] -= d * n[k];
  }
  const all = { v: null, e: null, f: faceSelection(half, [...Array(faceCount(half)).keys()]).f };
  const r = mirror(half, all, { axis: n, center, duplicate: true, merge });
  const out = r.mesh;
  const id = new Int32Array(vertexCount(out));
  for (let v = 0; v < id.length; v++) id[v] = v;
  const res = remapMesh(out, id, { keepLoose: false });
  return result(res, vertSelection(res, []));
}
