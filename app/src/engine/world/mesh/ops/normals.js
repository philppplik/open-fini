// Normal operations: flip, recalculate (consistent and outward), smooth / flat shading; edge marks.

import { MeshBuilder, faceCount, faceNormalInto } from "../mesh.js";
import { edgeHalfEdges } from "../halfedge.js";
import { result, selectedEdges, targetFaces, topology } from "./common.js";

function rebuild(m, flip) {
  const b = new MeshBuilder(m);
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) {
    if (flip[f]) b.copyFaceReversed(f);
    else b.copyFace(f);
  }
  return b.build();
}

/** Reverses the winding of the selected faces (all when none). */
export function flipNormals(m, sel) {
  const mask = targetFaces(m, sel, true);
  return result(rebuild(m, mask), sel);
}

/**
 * Makes the selected faces (all when none) consistently oriented per connected piece and pointing outward (closed
 * pieces by signed volume, open ones by facing away from their center); `inside` points them inward.
 */
export function recalcNormals(m, sel, { inside = false } = {}) {
  const mask = targetFaces(m, sel, true);
  const t = topology(m);
  const nf = t.nf;
  const flip = new Uint8Array(nf);
  const comp = new Int32Array(nf).fill(-1);
  const comps = [];
  for (let f0 = 0; f0 < nf; f0++) {
    if (!mask[f0] || comp[f0] >= 0) continue;
    const id = comps.length;
    const list = [f0];
    comp[f0] = id;
    for (let qi = 0; qi < list.length; qi++) {
      const f = list[qi];
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        const e = t.cEdge[c];
        if (t.edgeN[e] !== 2) continue;
        const hs = edgeHalfEdges(t, e);
        const d = hs[0] === c ? hs[1] : hs[0];
        const g = t.cFace[d];
        if (!mask[g] || g === f) continue;
        const same = m.corners[d] === m.corners[c];
        const want = flip[f] ^ (same ? 1 : 0);
        if (comp[g] < 0) {
          comp[g] = id;
          flip[g] = want;
          list.push(g);
        }
      }
    }
    comps.push(list);
  }
  const p = m.positions;
  const n = [0, 0, 0];
  for (const list of comps) {
    // sum of n . (face center - piece center): 6 x the signed volume for a closed piece, a facing test for an open one
    let vol = 0;
    const ctr = [0, 0, 0];
    let cnt = 0;
    for (const f of list) {
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        for (let k = 0; k < 3; k++) ctr[k] += p[m.corners[c] * 3 + k];
        cnt++;
      }
    }
    for (let k = 0; k < 3; k++) ctr[k] /= cnt || 1;
    for (const f of list) {
      faceNormalInto(m, f, n);
      const sgn = flip[f] ? -1 : 1;
      const s = m.faceStart[f];
      let fx = 0;
      let fy = 0;
      let fz = 0;
      const e = m.faceStart[f + 1];
      for (let c = s; c < e; c++) {
        fx += p[m.corners[c] * 3] / (e - s);
        fy += p[m.corners[c] * 3 + 1] / (e - s);
        fz += p[m.corners[c] * 3 + 2] / (e - s);
      }
      vol += sgn * (n[0] * (fx - ctr[0]) + n[1] * (fy - ctr[1]) + n[2] * (fz - ctr[2]));
    }
    if (vol < 0 !== inside) for (const f of list) flip[f] ^= 1;
  }
  return result(rebuild(m, flip), sel);
}

/** Sets the smooth flag of the selected faces (all when none). */
export function setShading(m, sel, { smooth = true } = {}) {
  const mask = targetFaces(m, sel, true);
  const fs = m.faceSmooth.slice();
  for (let f = 0; f < fs.length; f++) if (mask[f]) fs[f] = smooth ? 1 : 0;
  return result({ ...m, faceSmooth: fs }, sel);
}

function markEdges(m, sel, name, value) {
  const t = topology(m);
  const arr = m[name].slice();
  for (const e of selectedEdges(m, sel)) for (const h of edgeHalfEdges(t, e)) arr[h] = value;
  return result({ ...m, [name]: arr }, sel);
}

/** Marks (or with clear, clears) seams on the selected edges. */
export const markSeam = (m, sel, { clear = false } = {}) => markEdges(m, sel, "seam", clear ? 0 : 1);
/** Marks (or clears) sharp edges. */
export const markSharp = (m, sel, { clear = false } = {}) => markEdges(m, sel, "sharp", clear ? 0 : 1);
/** Sets the subdivision crease (0..1) of the selected edges. */
export const setCrease = (m, sel, { value = 1 } = {}) => markEdges(m, sel, "crease", Math.max(0, Math.min(1, value)));
