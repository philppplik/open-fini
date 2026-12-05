// Normals (concept 5.1): face normals, angle-weighted vertex normals and per-corner (split) normals. Corner normals
// follow the face smooth flags, marked sharp edges, an optional auto-smooth angle and custom split normals (a
// corner attribute of kind "normal", kept from imports) when present.

import { faceCount, faceNormalInto, vertexCount } from "./mesh.js";
import { topology } from "./halfedge.js";

/** Unit face normals, Float32Array(3 * faces). */
export function faceNormals(m) {
  const nf = faceCount(m);
  const out = new Float32Array(nf * 3);
  const n = [0, 0, 0];
  for (let f = 0; f < nf; f++) {
    faceNormalInto(m, f, n);
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l > 1e-30) {
      out[f * 3] = n[0] / l;
      out[f * 3 + 1] = n[1] / l;
      out[f * 3 + 2] = n[2] / l;
    }
  }
  return out;
}

// corner angle at corner c of face f (between the edges to the previous and next corner)
function cornerAngle(p, a, b, c) {
  const ux = p[a] - p[b];
  const uy = p[a + 1] - p[b + 1];
  const uz = p[a + 2] - p[b + 2];
  const vx = p[c] - p[b];
  const vy = p[c + 1] - p[b + 1];
  const vz = p[c + 2] - p[b + 2];
  const lu = Math.hypot(ux, uy, uz);
  const lv = Math.hypot(vx, vy, vz);
  if (lu < 1e-30 || lv < 1e-30) return 0;
  const d = (ux * vx + uy * vy + uz * vz) / (lu * lv);
  return Math.acos(d > 1 ? 1 : d < -1 ? -1 : d);
}

/** Corner angles, Float32Array(corners). */
export function cornerAngles(m) {
  const p = m.positions;
  const out = new Float32Array(m.corners.length);
  for (let f = 0; f < faceCount(m); f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    for (let c = s; c < e; c++) {
      const prev = m.corners[c > s ? c - 1 : e - 1] * 3;
      const next = m.corners[c + 1 < e ? c + 1 : s] * 3;
      out[c] = cornerAngle(p, prev, m.corners[c] * 3, next);
    }
  }
  return out;
}

/** Angle-weighted unit vertex normals, Float32Array(3 * vertices). */
export function vertexNormals(m, fn = faceNormals(m)) {
  const nv = vertexCount(m);
  const acc = new Float64Array(nv * 3);
  const ang = cornerAngles(m);
  for (let f = 0; f < faceCount(m); f++) {
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const v = m.corners[c] * 3;
      const w = ang[c];
      acc[v] += fn[f * 3] * w;
      acc[v + 1] += fn[f * 3 + 1] * w;
      acc[v + 2] += fn[f * 3 + 2] * w;
    }
  }
  const out = new Float32Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    const l = Math.hypot(acc[v * 3], acc[v * 3 + 1], acc[v * 3 + 2]);
    if (l > 1e-30) {
      out[v * 3] = acc[v * 3] / l;
      out[v * 3 + 1] = acc[v * 3 + 1] / l;
      out[v * 3 + 2] = acc[v * 3 + 2] / l;
    }
  }
  return out;
}

/** The custom split normals attribute, or null. */
export function customNormals(m) {
  return m.attrs.find((a) => a.kind === "normal" && a.domain === "corner") || null;
}

/**
 * Per-corner normals, Float32Array(3 * corners). Flat faces use the face normal; smooth faces average the faces
 * around each vertex that are reachable without crossing a sharp edge, a flat face, a boundary or (with
 * `autoSmooth`, in degrees) an edge steeper than that angle. Custom split normals win when present unless
 * `ignoreCustom` is set.
 */
export function cornerNormals(m, { autoSmooth = null, ignoreCustom = false } = {}) {
  const nc = m.corners.length;
  const custom = !ignoreCustom && customNormals(m);
  if (custom) return Float32Array.from(custom.data);
  const t = topology(m);
  const fn = faceNormals(m);
  const ang = cornerAngles(m);
  // union-find over corners: corners of the same vertex joined across smooth edges
  const parent = new Int32Array(nc);
  for (let c = 0; c < nc; c++) parent[c] = c;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra < rb ? rb : ra] = ra < rb ? ra : rb;
  };
  const cos = autoSmooth == null ? -2 : Math.cos((autoSmooth * Math.PI) / 180);
  for (let c = 0; c < nc; c++) {
    const tw = t.twin[c];
    if (tw < 0 || tw < c) continue;
    const f1 = t.cFace[c];
    const f2 = t.cFace[tw];
    if (!m.faceSmooth[f1] || !m.faceSmooth[f2]) continue;
    if (m.sharp[c] || m.sharp[tw]) continue;
    if (autoSmooth != null) {
      const d = fn[f1 * 3] * fn[f2 * 3] + fn[f1 * 3 + 1] * fn[f2 * 3 + 1] + fn[f1 * 3 + 2] * fn[f2 * 3 + 2];
      if (d < cos - 1e-7) continue;
    }
    // c: a -> b in f1; tw: b -> a in f2. Corner at a in f2 is next(tw); corner at b in f1 is next(c).
    unite(c, t.cNext[tw]);
    unite(t.cNext[c], tw);
  }
  const acc = new Float64Array(nc * 3);
  for (let c = 0; c < nc; c++) {
    const f = t.cFace[c];
    const r = find(c);
    const w = m.faceSmooth[f] ? ang[c] || 1e-6 : 1;
    acc[r * 3] += fn[f * 3] * w;
    acc[r * 3 + 1] += fn[f * 3 + 1] * w;
    acc[r * 3 + 2] += fn[f * 3 + 2] * w;
  }
  const out = new Float32Array(nc * 3);
  for (let c = 0; c < nc; c++) {
    const r = find(c);
    const l = Math.hypot(acc[r * 3], acc[r * 3 + 1], acc[r * 3 + 2]);
    if (l > 1e-30) {
      out[c * 3] = acc[r * 3] / l;
      out[c * 3 + 1] = acc[r * 3 + 1] / l;
      out[c * 3 + 2] = acc[r * 3 + 2] / l;
    } else {
      const f = t.cFace[c];
      out[c * 3] = fn[f * 3];
      out[c * 3 + 1] = fn[f * 3 + 1];
      out[c * 3 + 2] = fn[f * 3 + 2];
    }
  }
  return out;
}

/** Returns a copy with custom split normals set from `data` (Float32Array(3 * corners), normalized here). */
export function setCustomNormals(m, data, name = "normal") {
  const d = Float32Array.from(data);
  for (let i = 0; i < d.length; i += 3) {
    const l = Math.hypot(d[i], d[i + 1], d[i + 2]);
    if (l > 1e-30) {
      d[i] /= l;
      d[i + 1] /= l;
      d[i + 2] /= l;
    } else d[i + 2] = 1;
  }
  const attrs = m.attrs.filter((a) => !(a.kind === "normal" && a.domain === "corner"));
  attrs.push({ name, kind: "normal", domain: "corner", size: 3, data: d });
  return { ...m, attrs };
}

/** Returns a copy without custom split normals. */
export function clearCustomNormals(m) {
  return { ...m, attrs: m.attrs.filter((a) => !(a.kind === "normal" && a.domain === "corner")) };
}
