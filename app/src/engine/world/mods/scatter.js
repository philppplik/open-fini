// Scatter modifier: places `count` instances of another node on this mesh's surface. It outputs instances, not
// geometry: the mesh passes through unchanged and the result gains { node, count, matrices } (column-major 4 × 4
// per instance, in this node's space) for the renderer to draw as instanced meshes.
// Points are area-weighted and deterministic for a seed; a `density` texture (the CPU texture hook of displace)
// thins them out by rejection. `align` turns each instance's +Y to the surface normal; `scale: [min, max]` and `rot`
// (degrees of random spin about the normal) vary them.

import { faceCount } from "../mesh/mesh.js";
import { faceNormals } from "../mesh/normals.js";
import { triangulateFaceLocal } from "../mesh/triangulate.js";
import { clamp, prng } from "./common.js";
import { sampleTexture as sampleDensity } from "./deform.js";

export const MAX_INSTANCES = 1_000_000;

/** scatter: { instance, count, density, seed, align, scale: [min, max], rot } */
export async function scatter(m, mod, ctx) {
  const count = Math.round(clamp(mod.count, 0, MAX_INSTANCES, 100));
  if (!count || !faceCount(m) || !mod.instance) return { mesh: m };
  const p = m.positions;
  // triangles of every face with cumulative areas
  const tris = [];
  const triFace = [];
  for (let f = 0; f < faceCount(m); f++) {
    const s = m.faceStart[f];
    const n = m.faceStart[f + 1] - s;
    const loc = n === 3 ? [0, 1, 2] : triangulateFaceLocal(m, f, "beauty");
    for (let i = 0; i < loc.length; i += 3) {
      tris.push(m.corners[s + loc[i]], m.corners[s + loc[i + 1]], m.corners[s + loc[i + 2]]);
      triFace.push(f);
    }
  }
  const nt = triFace.length;
  const cum = new Float64Array(nt);
  let total = 0;
  for (let i = 0; i < nt; i++) {
    const a = tris[i * 3] * 3;
    const b = tris[i * 3 + 1] * 3;
    const c = tris[i * 3 + 2] * 3;
    const ux = p[b] - p[a];
    const uy = p[b + 1] - p[a + 1];
    const uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a];
    const vy = p[c + 1] - p[a + 1];
    const vz = p[c + 2] - p[a + 2];
    total += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    cum[i] = total;
  }
  if (!(total > 0)) return { mesh: m };
  const rand = prng(Math.round(Number(mod.seed) || 1));
  const fn = faceNormals(m);
  const [smin, smax] = Array.isArray(mod.scale) ? mod.scale.map((x) => clamp(x, 0, 1e6, 1)) : [1, 1];
  const rot = (clamp(mod.rot, 0, 360, 0) * Math.PI) / 180;
  const align = mod.align !== false;
  // candidates (twice the count when a density texture thins them out)
  const want = mod.density ? Math.min(MAX_INSTANCES, count * 2) : count;
  const pts = new Float32Array(want * 3);
  const nrm = new Float32Array(want * 3);
  const extra = new Float32Array(want * 3);
  for (let k = 0; k < want; k++) {
    const r = rand() * total;
    let lo = 0;
    let hi = nt - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    let u = rand();
    let v = rand();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const a = tris[lo * 3] * 3;
    const b = tris[lo * 3 + 1] * 3;
    const c = tris[lo * 3 + 2] * 3;
    for (let q = 0; q < 3; q++) pts[k * 3 + q] = p[a + q] + (p[b + q] - p[a + q]) * u + (p[c + q] - p[a + q]) * v;
    const f = triFace[lo] * 3;
    nrm[k * 3] = fn[f];
    nrm[k * 3 + 1] = fn[f + 1];
    nrm[k * 3 + 2] = fn[f + 2];
    extra[k * 3] = rand();
    extra[k * 3 + 1] = rand();
    extra[k * 3 + 2] = rand();
  }
  let keep = null;
  const warnings = [];
  if (mod.density) {
    const d = await sampleDensity(mod.density, { count: want, positions: pts, uvs: null }, ctx);
    if (!d) warnings.push({ code: "scatter-density", message: `Scatter: the density texture “${mod.density}” cannot be evaluated on the CPU yet.` });
    else {
      keep = [];
      for (let k = 0; k < want && keep.length < count; k++) if (extra[k * 3 + 2] < d[k]) keep.push(k);
    }
  }
  const idx = keep || Array.from({ length: Math.min(count, want) }, (_, i) => i);
  const matrices = new Float32Array(idx.length * 16);
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i];
    const s = smin + (smax - smin) * extra[k * 3];
    const ang = (extra[k * 3 + 1] * 2 - 1) * rot;
    let Y = align ? [nrm[k * 3], nrm[k * 3 + 1], nrm[k * 3 + 2]] : [0, 1, 0];
    if (!(Math.hypot(...Y) > 0.5)) Y = [0, 1, 0];
    // an X axis perpendicular to Y, spun by `ang` about Y
    const ref = Math.abs(Y[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    let Z = cross(ref, Y);
    Z = norm(Z);
    let X = cross(Y, Z);
    const cs = Math.cos(ang);
    const sn = Math.sin(ang);
    const X2 = [X[0] * cs - Z[0] * sn, X[1] * cs - Z[1] * sn, X[2] * cs - Z[2] * sn];
    const Z2 = [X[0] * sn + Z[0] * cs, X[1] * sn + Z[1] * cs, X[2] * sn + Z[2] * cs];
    X = X2;
    Z = Z2;
    const o = i * 16;
    matrices.set([X[0] * s, X[1] * s, X[2] * s, 0, Y[0] * s, Y[1] * s, Y[2] * s, 0, Z[0] * s, Z[1] * s, Z[2] * s, 0, pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2], 1], o);
  }
  return { mesh: m, instances: [{ node: mod.instance, count: idx.length, matrices }], warnings };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
