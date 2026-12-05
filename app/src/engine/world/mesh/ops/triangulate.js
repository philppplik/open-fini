// Triangulate faces and join triangles into quads.

import { MeshBuilder, faceCount } from "../mesh.js";
import { triangulateFaceLocal } from "../triangulate.js";
import { faceSelection, result, targetFaces, topology, unitFaceNormals } from "./common.js";

/** Triangulates the selected faces (all when none). params: quadMethod "beauty" (shorter diagonal) | "fixed". */
export function triangulate(m, sel, { quadMethod = "beauty" } = {}) {
  const mask = targetFaces(m, sel, true);
  const b = new MeshBuilder(m, { faces: faceCount(m) * 2, corners: m.corners.length * 2 });
  b.copyVertices();
  const created = [];
  for (let f = 0; f < faceCount(m); f++) {
    const s = m.faceStart[f];
    const n = m.faceStart[f + 1] - s;
    if (!mask[f] || n === 3) {
      const id = b.copyFace(f);
      if (mask[f]) created.push(id);
      continue;
    }
    const tri = triangulateFaceLocal(m, f, quadMethod);
    for (let i = 0; i < tri.length; i += 3) {
      b.beginFace(f);
      for (let k = 0; k < 3; k++) {
        const a = tri[i + k];
        const nx = tri[i + ((k + 1) % 3)];
        // an edge of the original polygon keeps its flags
        b.corner(m.corners[s + a], s + a, (a + 1) % n === nx ? s + a : -1);
      }
      created.push(b.endFace());
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, created.filter((f) => f >= 0)));
}

function angleAt(p, a, b, c) {
  const u = [p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]];
  const v = [p[c * 3] - p[b * 3], p[c * 3 + 1] - p[b * 3 + 1], p[c * 3 + 2] - p[b * 3 + 2]];
  const d = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / ((Math.hypot(...u) * Math.hypot(...v)) || 1);
  return Math.acos(Math.max(-1, Math.min(1, d)));
}

/**
 * Joins pairs of selected triangles into quads, best shapes first. params: faceAngle and shapeAngle (degrees),
 * seams / sharp / materials (true: do not join across them).
 */
export function trisToQuads(m, sel, { faceAngle = 40, shapeAngle = 40, seams = false, sharp = false, materials = false } = {}) {
  const mask = targetFaces(m, sel, true);
  const t = topology(m);
  const p = m.positions;
  const fn = unitFaceNormals(m);
  const isTri = (f) => m.faceStart[f + 1] - m.faceStart[f] === 3;
  const cosF = Math.cos((faceAngle * Math.PI) / 180);
  const maxShape = (shapeAngle * Math.PI) / 180;
  const cands = [];
  for (let e = 0; e < t.ne; e++) {
    const c = t.edgeC[e];
    const tw = t.twin[c];
    if (t.edgeN[e] !== 2 || tw < 0) continue;
    const f1 = t.cFace[c];
    const f2 = t.cFace[tw];
    if (!mask[f1] || !mask[f2] || !isTri(f1) || !isTri(f2)) continue;
    if (seams && (m.seam[c] || m.seam[tw])) continue;
    if (sharp && (m.sharp[c] || m.sharp[tw])) continue;
    if (materials && m.faceMat[f1] !== m.faceMat[f2]) continue;
    const dn = fn[f1 * 3] * fn[f2 * 3] + fn[f1 * 3 + 1] * fn[f2 * 3 + 1] + fn[f1 * 3 + 2] * fn[f2 * 3 + 2];
    if (dn < cosF - 1e-9) continue;
    // quad a, x2, b, x1
    const a = m.corners[c];
    const b = m.corners[t.cNext[c]];
    const x1 = m.corners[t.cPrev[c]];
    const x2 = m.corners[t.cPrev[tw]];
    const q = [a, x2, b, x1];
    let err = 0;
    let ok = true;
    for (let i = 0; i < 4; i++) {
      const ang = angleAt(p, q[(i + 3) % 4], q[i], q[(i + 1) % 4]);
      if (ang >= Math.PI - 1e-3) ok = false;
      err += Math.abs(ang - Math.PI / 2);
    }
    // convexity: the diagonal x1-x2 must cross a-b (both triangles on either side)
    const n = [fn[f1 * 3] + fn[f2 * 3], fn[f1 * 3 + 1] + fn[f2 * 3 + 1], fn[f1 * 3 + 2] + fn[f2 * 3 + 2]];
    const side = (u, v, w) => {
      const d1 = [p[v * 3] - p[u * 3], p[v * 3 + 1] - p[u * 3 + 1], p[v * 3 + 2] - p[u * 3 + 2]];
      const d2 = [p[w * 3] - p[u * 3], p[w * 3 + 1] - p[u * 3 + 1], p[w * 3 + 2] - p[u * 3 + 2]];
      return (d1[1] * d2[2] - d1[2] * d2[1]) * n[0] + (d1[2] * d2[0] - d1[0] * d2[2]) * n[1] + (d1[0] * d2[1] - d1[1] * d2[0]) * n[2];
    };
    for (let i = 0; i < 4 && ok; i++) if (side(q[i], q[(i + 1) % 4], q[(i + 2) % 4]) <= 0) ok = false;
    if (!ok || err / 4 > maxShape) continue;
    cands.push({ e, c, tw, f1, f2, score: err + (1 - dn) });
  }
  cands.sort((x, y) => x.score - y.score || x.e - y.e);
  const used = new Uint8Array(t.nf);
  const pair = new Map();
  for (const cd of cands) {
    if (used[cd.f1] || used[cd.f2]) continue;
    used[cd.f1] = used[cd.f2] = 1;
    pair.set(Math.min(cd.f1, cd.f2), cd);
  }
  const b = new MeshBuilder(m);
  b.copyVertices();
  const created = [];
  for (let f = 0; f < t.nf; f++) {
    const cd = pair.get(f);
    if (cd) {
      const { c, tw } = cd;
      const tn = t.cNext[tw];
      const tp = t.cPrev[tw];
      const cn = t.cNext[c];
      const cp = t.cPrev[c];
      b.beginFace(cd.f1);
      b.corner(m.corners[tn], tn, tn);
      b.corner(m.corners[tp], tp, tp);
      b.corner(m.corners[cn], cn, cn);
      b.corner(m.corners[cp], cp, cp);
      created.push(b.endFace());
      continue;
    }
    if (used[f]) continue;
    b.copyFace(f);
  }
  const out = b.build();
  return result(out, faceSelection(out, created));
}
