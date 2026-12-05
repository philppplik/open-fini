// Inset: region (one border around the selected faces) and individual (a border inside every face), with depth.

import { MeshBuilder, faceCount, faceNormalInto, vertexCount } from "../mesh.js";
import { faceSelection, regionBoundary, result, targetFaces, topology, unitFaceNormals } from "./common.js";
import { regionExtrude, regionVertexNormals } from "./extrude.js";

/**
 * Insets the selected face region by `thickness` (in the surface) and moves the inner faces by `depth` along the
 * normals. The border vertices move along the bisector of the border edges so the border has an even width.
 */
export function insetRegion(m, sel, { thickness = 0.1, depth = 0 } = {}) {
  const mask = targetFaces(m, sel);
  if (!mask.some(Boolean)) return result(m, sel);
  const t = topology(m);
  const p = m.positions;
  const nv = vertexCount(m);
  const vn = depth ? regionVertexNormals(m, mask) : null;
  const dir = new Float64Array(nv * 3);
  const minDot = new Float64Array(nv).fill(1);
  const edgeIn = [];
  const border = [];
  const seen = new Uint8Array(nv);
  const fnrm = [0, 0, 0];
  let lastF = -1;
  for (const c of regionBoundary(m, t, mask)) {
    const a = m.corners[c];
    const b = m.corners[t.cNext[c]];
    const f = t.cFace[c];
    if (f !== lastF) {
      faceNormalInto(m, f, fnrm);
      const fl = Math.hypot(fnrm[0], fnrm[1], fnrm[2]) || 1;
      fnrm[0] /= fl;
      fnrm[1] /= fl;
      fnrm[2] /= fl;
      lastF = f;
    }
    const ex = p[b * 3] - p[a * 3];
    const ey = p[b * 3 + 1] - p[a * 3 + 1];
    const ez = p[b * 3 + 2] - p[a * 3 + 2];
    const [nx, ny, nz] = fnrm;
    // inward = n x edge
    let ix = ny * ez - nz * ey;
    let iy = nz * ex - nx * ez;
    let iz = nx * ey - ny * ex;
    const l = Math.hypot(ix, iy, iz) || 1;
    ix /= l;
    iy /= l;
    iz /= l;
    edgeIn.push([a, b, ix, iy, iz]);
    for (const v of [a, b]) {
      if (!seen[v]) {
        seen[v] = 1;
        border.push(v);
      }
      dir[v * 3] += ix;
      dir[v * 3 + 1] += iy;
      dir[v * 3 + 2] += iz;
    }
  }
  for (const v of border) {
    const l = Math.hypot(dir[v * 3], dir[v * 3 + 1], dir[v * 3 + 2]);
    if (l > 1e-12) {
      dir[v * 3] /= l;
      dir[v * 3 + 1] /= l;
      dir[v * 3 + 2] /= l;
    }
  }
  for (const [a, b, ix, iy, iz] of edgeIn) {
    for (const v of [a, b]) {
      const d = dir[v * 3] * ix + dir[v * 3 + 1] * iy + dir[v * 3 + 2] * iz;
      if (d < minDot[v]) minDot[v] = d;
    }
  }
  const place = (v, isCopy, out) => {
    let x = p[v * 3];
    let y = p[v * 3 + 1];
    let z = p[v * 3 + 2];
    if (isCopy) {
      const s = thickness / Math.max(0.25, minDot[v]);
      x += dir[v * 3] * s;
      y += dir[v * 3 + 1] * s;
      z += dir[v * 3 + 2] * s;
    }
    if (vn) {
      x += vn[v * 3] * depth;
      y += vn[v * 3 + 1] * depth;
      z += vn[v * 3 + 2] * depth;
    }
    out[0] = x;
    out[1] = y;
    out[2] = z;
  };
  const r = regionExtrude(m, mask, place);
  return result(r.mesh, faceSelection(r.mesh, r.top));
}

/** Insets every selected face on its own by `thickness`, inner face moved by `depth` along the face normal. */
export function insetIndividual(m, sel, { thickness = 0.1, depth = 0 } = {}) {
  const mask = targetFaces(m, sel);
  if (!mask.some(Boolean)) return result(m, sel);
  const nf = faceCount(m);
  const p = m.positions;
  const fn = unitFaceNormals(m, mask);
  let extra = 0;
  for (let f = 0; f < nf; f++) if (mask[f]) extra += m.faceStart[f + 1] - m.faceStart[f];
  const b = new MeshBuilder(m, { vertices: vertexCount(m) + extra, faces: nf + extra, corners: m.corners.length + extra * 5 });
  b.copyVertices();
  const top = [];
  const ids = [];
  const fr = [];
  for (let f = 0; f < nf; f++) {
    if (!mask[f]) {
      b.copyFace(f);
      continue;
    }
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    const n = e - s;
    const nx = fn[f * 3];
    const ny = fn[f * 3 + 1];
    const nz = fn[f * 3 + 2];
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let c = s; c < e; c++) {
      cx += p[m.corners[c] * 3];
      cy += p[m.corners[c] * 3 + 1];
      cz += p[m.corners[c] * 3 + 2];
    }
    cx /= n;
    cy /= n;
    cz /= n;
    ids.length = 0;
    fr.length = 0;
    for (let k = 0; k < n; k++) {
      const v = m.corners[s + k] * 3;
      const pv = m.corners[s + ((k + n - 1) % n)] * 3;
      const nv2 = m.corners[s + ((k + 1) % n)] * 3;
      const inw = (ax, ay, az) => {
        const ix = ny * az - nz * ay;
        const iy = nz * ax - nx * az;
        const iz = nx * ay - ny * ax;
        const l = Math.hypot(ix, iy, iz) || 1;
        return [ix / l, iy / l, iz / l];
      };
      const i1 = inw(p[v] - p[pv], p[v + 1] - p[pv + 1], p[v + 2] - p[pv + 2]);
      const i2 = inw(p[nv2] - p[v], p[nv2 + 1] - p[v + 1], p[nv2 + 2] - p[v + 2]);
      let bx = i1[0] + i2[0];
      let by = i1[1] + i2[1];
      let bz = i1[2] + i2[2];
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl;
      by /= bl;
      bz /= bl;
      let sdist = thickness / Math.max(0.2, bx * i2[0] + by * i2[1] + bz * i2[2]);
      const toC = Math.hypot(cx - p[v], cy - p[v + 1], cz - p[v + 2]);
      if (sdist > toC * 0.98) sdist = toC * 0.98;
      fr.push(toC > 1e-12 ? Math.min(1, sdist / toC) : 0);
      ids.push(b.addVertex(p[v] + bx * sdist + nx * depth, p[v + 1] + by * sdist + ny * depth, p[v + 2] + bz * sdist + nz * depth, m.corners[s + k]));
    }
    for (let k = 0; k < n; k++) {
      const c = s + k;
      const c2 = s + ((k + 1) % n);
      b.beginFace(f);
      b.corner(m.corners[c], c, c);
      b.corner(m.corners[c2], c2, -1);
      b.cornerFace(ids[(k + 1) % n], f, c2, fr[(k + 1) % n], -1);
      b.cornerFace(ids[k], f, c, fr[k], -1);
      b.endFace();
    }
    b.beginFace(f);
    for (let k = 0; k < n; k++) b.cornerFace(ids[k], f, s + k, fr[k], -1);
    top.push(b.endFace());
  }
  const out = b.build();
  return result(out, faceSelection(out, top));
}

export function inset(m, sel, params = {}) {
  return params.individual ? insetIndividual(m, sel, params) : insetRegion(m, sel, params);
}
