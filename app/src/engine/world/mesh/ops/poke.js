// Poke faces and solidify (destructive).

import { MeshBuilder, faceCount, vertexCount } from "../mesh.js";
import { faceSelection, regionBoundary, result, targetFaces, topology, unitFaceNormals } from "./common.js";
import { regionVertexNormals } from "./extrude.js";

/** Splits every selected face into a fan of triangles around its center, moved by `offset` along the normal. */
export function poke(m, sel, { offset = 0 } = {}) {
  const mask = targetFaces(m, sel, true);
  const nf = faceCount(m);
  const fn = unitFaceNormals(m, mask);
  const p = m.positions;
  const b = new MeshBuilder(m, { vertices: vertexCount(m) + nf, faces: nf + m.corners.length, corners: m.corners.length * 3 });
  b.copyVertices();
  const created = [];
  for (let f = 0; f < nf; f++) {
    if (!mask[f]) {
      b.copyFace(f);
      continue;
    }
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    const ctr = [0, 0, 0];
    for (let c = s; c < e; c++) for (let k = 0; k < 3; k++) ctr[k] += p[m.corners[c] * 3 + k] / (e - s);
    const cv = b.addVertex(ctr[0] + fn[f * 3] * offset, ctr[1] + fn[f * 3 + 1] * offset, ctr[2] + fn[f * 3 + 2] * offset, m.corners[s]);
    for (let c = s; c < e; c++) {
      const n = c + 1 < e ? c + 1 : s;
      b.beginFace(f);
      b.corner(m.corners[c], c, c);
      b.corner(m.corners[n], n, -1);
      b.cornerFace(cv, f, -1, 1, -1);
      created.push(b.endFace());
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, created));
}

/**
 * Gives the selected faces (all when none) a thickness: an inner copy with reversed winding and rim quads along the
 * border. offset -1 keeps the original surface outside, 1 inside, 0 centered; even keeps the thickness even at
 * corners.
 */
export function solidify(m, sel, { thickness = 0.1, offset = -1, even = true, rim = true } = {}) {
  const mask = targetFaces(m, sel, true);
  const t = topology(m);
  const nv = vertexCount(m);
  const nf = t.nf;
  const p = m.positions;
  const vn = regionVertexNormals(m, mask);
  const fn = unitFaceNormals(m, mask);
  const scale = new Float64Array(nv).fill(1);
  if (even) {
    const acc = new Float64Array(nv);
    const cnt = new Uint32Array(nv);
    for (let f = 0; f < nf; f++) {
      if (!mask[f]) continue;
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        const v = m.corners[c];
        acc[v] += vn[v * 3] * fn[f * 3] + vn[v * 3 + 1] * fn[f * 3 + 1] + vn[v * 3 + 2] * fn[f * 3 + 2];
        cnt[v]++;
      }
    }
    for (let v = 0; v < nv; v++) if (cnt[v]) scale[v] = 1 / Math.max(0.3, acc[v] / cnt[v]);
  }
  const outer = (thickness * (1 + offset)) / 2;
  const inner = (-thickness * (1 - offset)) / 2;
  const used = new Uint8Array(nv);
  for (let f = 0; f < nf; f++) if (mask[f]) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) used[m.corners[c]] = 1;
  const b = new MeshBuilder(m, { vertices: nv * 2, faces: nf * 3, corners: m.corners.length * 4 });
  b.copyVertices();
  const innerId = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    if (!used[v]) continue;
    const k = scale[v];
    b.setPosition(v, p[v * 3] + vn[v * 3] * outer * k, p[v * 3 + 1] + vn[v * 3 + 1] * outer * k, p[v * 3 + 2] + vn[v * 3 + 2] * outer * k);
    innerId[v] = b.addVertex(p[v * 3] + vn[v * 3] * inner * k, p[v * 3 + 1] + vn[v * 3 + 1] * inner * k, p[v * 3 + 2] + vn[v * 3 + 2] * inner * k, v);
  }
  const created = [];
  for (let f = 0; f < nf; f++) {
    const id = b.copyFace(f);
    if (mask[f]) created.push(id);
  }
  for (let f = 0; f < nf; f++) if (mask[f]) created.push(b.copyFaceReversed(f, innerId));
  if (rim) {
    for (const c of regionBoundary(m, t, mask)) {
      const n = t.cNext[c];
      const a = m.corners[c];
      const bb = m.corners[n];
      b.beginFace(t.cFace[c]);
      b.corner(bb, n, -1);
      b.corner(a, c, -1);
      b.corner(innerId[a], c, -1);
      b.corner(innerId[bb], n, -1);
      created.push(b.endFace());
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, created));
}
