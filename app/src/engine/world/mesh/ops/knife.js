// Plane cuts: bisect (a whole plane) and knife-lite (a polyline in the view plane), on the selected faces.

import { MeshBuilder, faceCount, vertexCount } from "../mesh.js";
import { result, targetFaces, topology, vertSelection } from "./common.js";
import { filterMesh } from "./delete.js";

const EPS = 1e-7;

/**
 * Cuts the masked faces with planes. cutters: [{ point, normal, accept(x, y, z) -> boolean }]; a crossing is made
 * only where accept allows it. A face is split when exactly two cut points lie on it and they are not neighbors;
 * otherwise it only gains the points on its edges. Returns { mesh, cutVerts }.
 */
export function planeCut(m, mask, cutters) {
  let mesh = m;
  let curMask = mask;
  const cutVerts = new Set();
  for (const cut of cutters) {
    const r = cutOnce(mesh, curMask, cut);
    mesh = r.mesh;
    curMask = r.mask;
    for (const v of cutVerts) if (v >= vertexCount(mesh)) cutVerts.delete(v);
    for (const v of r.onPlane) cutVerts.add(v);
  }
  return { mesh, cutVerts: [...cutVerts] };
}

function cutOnce(m, mask, { point, normal, accept = null }) {
  const t = topology(m);
  const nv = vertexCount(m);
  const p = m.positions;
  const nl = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const n = normal.map((x) => x / nl);
  const d = new Float64Array(nv);
  let span = 0;
  for (let v = 0; v < nv; v++) {
    d[v] = (p[v * 3] - point[0]) * n[0] + (p[v * 3 + 1] - point[1]) * n[1] + (p[v * 3 + 2] - point[2]) * n[2];
    span = Math.max(span, Math.abs(p[v * 3]), Math.abs(p[v * 3 + 1]), Math.abs(p[v * 3 + 2]));
  }
  const eps = EPS * Math.max(1, span);
  for (let v = 0; v < nv; v++) if (Math.abs(d[v]) < eps) d[v] = 0;
  const b = new MeshBuilder(m, { vertices: nv + t.ne, faces: faceCount(m) * 2, corners: m.corners.length * 2 });
  b.copyVertices();
  // crossing vertex per edge (only edges of masked faces)
  const cross = new Int32Array(t.ne).fill(-1);
  const crossT = new Float64Array(t.ne);
  const onPlane = [];
  for (let f = 0; f < t.nf; f++) {
    if (!mask[f]) continue;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const e = t.cEdge[c];
      if (cross[e] !== -1) continue;
      const a = t.edgeV[e * 2];
      const bb = t.edgeV[e * 2 + 1];
      if (!(d[a] * d[bb] < 0)) {
        cross[e] = -2;
        continue;
      }
      const tt = d[a] / (d[a] - d[bb]);
      const x = p[a * 3] + (p[bb * 3] - p[a * 3]) * tt;
      const y = p[a * 3 + 1] + (p[bb * 3 + 1] - p[a * 3 + 1]) * tt;
      const z = p[a * 3 + 2] + (p[bb * 3 + 2] - p[a * 3 + 2]) * tt;
      if (accept && !accept(x, y, z)) {
        cross[e] = -2;
        continue;
      }
      cross[e] = b.addVertexLerp(x, y, z, a, bb, tt);
      crossT[e] = tt;
      onPlane.push(cross[e]);
    }
  }
  const pointOn = (v) => d[v] === 0 && (!accept || accept(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]));
  for (let v = 0; v < nv; v++) if (pointOn(v)) onPlane.push(v);
  const newMask = [];
  for (let f = 0; f < t.nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    // augmented corner list
    const items = [];
    for (let c = s; c < e; c++) {
      items.push({ v: m.corners[c], c, x: 0, ec: c, on: mask[f] && pointOn(m.corners[c]) });
      const ed = t.cEdge[c];
      if (cross[ed] >= 0) {
        const fwd = t.edgeV[ed * 2] === m.corners[c];
        items.push({ v: cross[ed], c, x: fwd ? crossT[ed] : 1 - crossT[ed], ec: c, on: true });
      }
    }
    const emit = (list) => {
      b.beginFace(f);
      list.forEach((it, i) => {
        const keepFlag = i < list.length - 1 ? it.ec : -2;
        b.cornerLerp(it.v, it.c, t.cNext[it.c], it.x, keepFlag === -2 ? -1 : keepFlag);
      });
      const id = b.endFace();
      if (id >= 0) newMask[id] = mask[f];
    };
    const on = [];
    items.forEach((it, i) => it.on && on.push(i));
    if (!mask[f] || on.length !== 2 || (on[1] - on[0]) % (items.length - 1) === 1 || on[1] - on[0] === 1 || (on[0] === 0 && on[1] === items.length - 1)) {
      b.beginFace(f);
      for (const it of items) b.cornerLerp(it.v, it.c, t.cNext[it.c], it.x, it.ec);
      const id = b.endFace();
      if (id >= 0) newMask[id] = mask[f];
      continue;
    }
    const [i, j] = on;
    // two polygons: items[i..j] and items[j..i]; the closing edge (the cut) has no flags
    const A = items.slice(i, j + 1);
    const B = [...items.slice(j), ...items.slice(0, i + 1)];
    emit(A);
    emit(B);
  }
  const out = b.build();
  const mk = new Uint8Array(faceCount(out));
  newMask.forEach((x, i) => (mk[i] = x ? 1 : 0));
  return { mesh: out, mask: mk, onPlane };
}

/**
 * Bisects the selected faces (all when none) with the plane through `point` with `normal`. clearInner / clearOuter
 * remove the faces behind / in front of the plane afterwards.
 */
export function bisect(m, sel, { point = [0, 0, 0], normal = [1, 0, 0], clearInner = false, clearOuter = false } = {}) {
  const mask = targetFaces(m, sel, true);
  const { mesh, cutVerts } = planeCut(m, mask, [{ point, normal }]);
  let out = mesh;
  if (clearInner || clearOuter) {
    const p = out.positions;
    const nl = Math.hypot(...normal) || 1;
    const dist = (v) => ((p[v * 3] - point[0]) * normal[0] + (p[v * 3 + 1] - point[1]) * normal[1] + (p[v * 3 + 2] - point[2]) * normal[2]) / nl;
    const keepFace = new Uint8Array(faceCount(out)).fill(1);
    for (let f = 0; f < faceCount(out); f++) {
      let sum = 0;
      for (let c = out.faceStart[f]; c < out.faceStart[f + 1]; c++) sum += dist(out.corners[c]);
      const side = sum / (out.faceStart[f + 1] - out.faceStart[f]);
      if ((clearInner && side < -EPS) || (clearOuter && side > EPS)) keepFace[f] = 0;
    }
    const used = new Uint8Array(vertexCount(out));
    for (let f = 0; f < faceCount(out); f++) if (keepFace[f]) for (let c = out.faceStart[f]; c < out.faceStart[f + 1]; c++) used[out.corners[c]] = 1;
    const remap = new Int32Array(vertexCount(out)).fill(-1);
    let k = 0;
    for (let v = 0; v < used.length; v++) if (used[v]) remap[v] = k++;
    const kept = cutVerts.map((v) => remap[v]).filter((v) => v >= 0);
    out = filterMesh(out, keepFace, used);
    return result(out, vertSelection(out, kept));
  }
  return result(out, vertSelection(out, cutVerts));
}

/**
 * Knife-lite: cuts the selected faces (all when none) along a polyline drawn in the view plane. points: [[x, y, z],
 * …] on the polyline, view: the view direction. Each segment cuts with the plane through it that contains the view
 * direction, only where the cut projects inside the segment. Faces are split where the line crosses them fully.
 */
export function knife(m, sel, { points = [], view = [0, 0, -1] } = {}) {
  const mask = targetFaces(m, sel, true);
  const vl = Math.hypot(...view) || 1;
  const V = view.map((x) => x / vl);
  const cutters = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const s = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    // remove the view component of the segment
    const sv = s[0] * V[0] + s[1] * V[1] + s[2] * V[2];
    const sp = [s[0] - V[0] * sv, s[1] - V[1] * sv, s[2] - V[2] * sv];
    const L2 = sp[0] ** 2 + sp[1] ** 2 + sp[2] ** 2;
    if (L2 < 1e-20) continue;
    const normal = [sp[1] * V[2] - sp[2] * V[1], sp[2] * V[0] - sp[0] * V[2], sp[0] * V[1] - sp[1] * V[0]];
    const accept = (x, y, z) => {
      const u = ((x - a[0]) * sp[0] + (y - a[1]) * sp[1] + (z - a[2]) * sp[2]) / L2;
      return u >= -1e-9 && u <= 1 + 1e-9;
    };
    cutters.push({ point: a, normal, accept });
  }
  if (!cutters.length) return result(m, sel);
  const { mesh, cutVerts } = planeCut(m, mask, cutters);
  return result(mesh, vertSelection(mesh, cutVerts));
}
