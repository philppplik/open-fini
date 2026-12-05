// Voxel remesh (concept 5.2; also sculpt mode's voxel remesh): the mesh becomes a signed distance grid in our own
// code (narrow-band distances to the triangles, inside/outside by ray parity along x), manifold's level set
// (Apache-2.0, WebAssembly, loaded on first use) extracts the zero surface at the voxel size, then optional Taubin
// smoothing (`smooth` = iterations). The result is an even, closed triangle mesh with the input's most used material.

import { bounds, faceCount } from "../mesh/mesh.js";
import { triangulateFaceLocal } from "../mesh/triangulate.js";
import { clamp } from "./common.js";
import { laplacian } from "./deform.js";
import { fromManifold } from "./boolean.js";
import { loadManifold } from "./vendor.js";

export const MAX_CELLS = 4_000_000;

function triangles(m) {
  const out = [];
  for (let f = 0; f < faceCount(m); f++) {
    const s = m.faceStart[f];
    const loc = m.faceStart[f + 1] - s === 3 ? [0, 1, 2] : triangulateFaceLocal(m, f, "beauty");
    for (const k of loc) out.push(m.corners[s + k]);
  }
  return Uint32Array.from(out);
}

/** Squared distance from p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
function triDist2(px, py, pz, P, a, b, c) {
  const ax = P[a], ay = P[a + 1], az = P[a + 2];
  const abx = P[b] - ax, aby = P[b + 1] - ay, abz = P[b + 2] - az;
  const acx = P[c] - ax, acy = P[c + 1] - ay, acz = P[c + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) [qx, qy, qz] = [ax, ay, az];
  else {
    const bpx = px - P[b], bpy = py - P[b + 1], bpz = pz - P[b + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - P[c], cpy = py - P[c + 1], cpz = pz - P[c + 2];
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2;
    const vb = d5 * d2 - d1 * d6;
    const va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) [qx, qy, qz] = [P[b], P[b + 1], P[b + 2]];
    else if (d6 >= 0 && d5 <= d6) [qx, qy, qz] = [P[c], P[c + 1], P[c + 2]];
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3);
      [qx, qy, qz] = [ax + abx * v, ay + aby * v, az + abz * v];
    } else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6);
      [qx, qy, qz] = [ax + acx * w, ay + acy * w, az + acz * w];
    } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      [qx, qy, qz] = [P[b] + (P[c] - P[b]) * w, P[b + 1] + (P[c + 1] - P[b + 1]) * w, P[b + 2] + (P[c + 2] - P[b + 2]) * w];
    } else {
      const den = 1 / (va + vb + vc);
      const v = vb * den;
      const w = vc * den;
      [qx, qy, qz] = [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
    }
  }
  return (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
}

/**
 * Signed distance grid (positive inside) of a closed mesh: { origin, h, n: [nx, ny, nz], data: Float32Array }.
 * Distances are exact within `band` cells of the surface and clamped beyond.
 */
export function sdfGrid(m, h, band = 2) {
  const P = m.positions;
  const T = triangles(m);
  const [lo, hi] = bounds(m);
  const pad = (band + 1) * h;
  const origin = lo.map((x) => x - pad);
  const n = [0, 1, 2].map((k) => Math.max(2, Math.ceil((hi[k] - lo[k] + 2 * pad) / h) + 1));
  const [nx, ny, nz] = n;
  const cap = band * h;
  const dist = new Float32Array(nx * ny * nz).fill(cap * cap);
  const idx = (i, j, k) => (k * ny + j) * nx + i;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    const r = [0, 1, 2].map((q) => {
      const mn = Math.min(P[a + q], P[b + q], P[c + q]) - cap;
      const mx = Math.max(P[a + q], P[b + q], P[c + q]) + cap;
      return [Math.max(0, Math.floor((mn - origin[q]) / h)), Math.min(n[q] - 1, Math.ceil((mx - origin[q]) / h))];
    });
    for (let k = r[2][0]; k <= r[2][1]; k++)
      for (let j = r[1][0]; j <= r[1][1]; j++)
        for (let i = r[0][0]; i <= r[0][1]; i++) {
          const d = triDist2(origin[0] + i * h, origin[1] + j * h, origin[2] + k * h, P, a, b, c);
          const o = idx(i, j, k);
          if (d < dist[o]) dist[o] = d;
        }
  }
  // inside / outside: crossings of rays along +x through every (j, k) grid line (slightly offset to miss edges)
  const rows = Array.from({ length: ny * nz }, () => []);
  const ey = h * 1.234e-4;
  const ez = h * 2.345e-4;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    const j0 = Math.max(0, Math.floor((Math.min(P[a + 1], P[b + 1], P[c + 1]) - origin[1]) / h));
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(P[a + 1], P[b + 1], P[c + 1]) - origin[1]) / h));
    const k0 = Math.max(0, Math.floor((Math.min(P[a + 2], P[b + 2], P[c + 2]) - origin[2]) / h));
    const k1 = Math.min(nz - 1, Math.ceil((Math.max(P[a + 2], P[b + 2], P[c + 2]) - origin[2]) / h));
    for (let k = k0; k <= k1; k++) {
      const z = origin[2] + k * h + ez;
      for (let j = j0; j <= j1; j++) {
        const y = origin[1] + j * h + ey;
        // barycentric in the yz projection
        const y0 = P[a + 1], z0 = P[a + 2], y1 = P[b + 1], z1 = P[b + 2], y2 = P[c + 1], z2 = P[c + 2];
        const det = (y1 - y0) * (z2 - z0) - (y2 - y0) * (z1 - z0);
        if (Math.abs(det) < 1e-30) continue;
        const u = ((y - y0) * (z2 - z0) - (y2 - y0) * (z - z0)) / det;
        const v = ((y1 - y0) * (z - z0) - (y - y0) * (z1 - z0)) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        rows[k * ny + j].push(P[a] + (P[b] - P[a]) * u + (P[c] - P[a]) * v);
      }
    }
  }
  const data = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++) {
      const xs = rows[k * ny + j].sort((p, q) => p - q);
      let ci = 0;
      for (let i = 0; i < nx; i++) {
        const x = origin[0] + i * h;
        while (ci < xs.length && xs[ci] < x) ci++;
        const o = idx(i, j, k);
        const d = Math.sqrt(dist[o]);
        data[o] = ci & 1 ? d : -d;
      }
    }
  return { origin, h, n, data };
}

/** Trilinear sample of a grid (outside the grid: the clamped edge value). */
export function sampleGrid(g, x, y, z) {
  const [nx, ny, nz] = g.n;
  const fx = Math.min(nx - 1.000001, Math.max(0, (x - g.origin[0]) / g.h));
  const fy = Math.min(ny - 1.000001, Math.max(0, (y - g.origin[1]) / g.h));
  const fz = Math.min(nz - 1.000001, Math.max(0, (z - g.origin[2]) / g.h));
  const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
  const tx = fx - i, ty = fy - j, tz = fz - k;
  const d = g.data;
  const at = (a, b, c) => d[((k + c) * ny + (j + b)) * nx + (i + a)];
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(at(0, 0, 0), at(1, 0, 0), tx), l(at(0, 1, 0), at(1, 1, 0), tx), ty), l(l(at(0, 0, 1), at(1, 0, 1), tx), l(at(0, 1, 1), at(1, 1, 1), tx), ty), tz);
}

/** remesh: { voxel, smooth } */
export async function remesh(m, mod) {
  if (!faceCount(m)) return { mesh: m };
  const warnings = [];
  let h = clamp(mod.voxel, 1e-5, 1e6, 0.05);
  const [lo, hi] = bounds(m);
  const cells = () => [0, 1, 2].reduce((s, k) => s * (Math.ceil((hi[k] - lo[k]) / h) + 7), 1);
  if (cells() > MAX_CELLS) {
    while (cells() > MAX_CELLS) h *= 1.25;
    warnings.push({ code: "remesh-coarse", message: `Remesh: the voxel size was raised to ${h.toPrecision(3)} (at most ${MAX_CELLS.toLocaleString("en-US")} voxels).` });
  }
  const wasm = await loadManifold();
  const grid = sdfGrid(m, h);
  const max = grid.origin.map((o, k) => o + (grid.n[k] - 1) * grid.h);
  const man = wasm.Manifold.levelSet((p) => sampleGrid(grid, p[0], p[1], p[2]), { min: grid.origin, max }, h, 0);
  let out;
  try {
    out = fromManifold(man.getMesh(), []);
  } finally {
    man.delete?.();
  }
  // material: the most used one; smooth shading when the input had any smooth face
  const tally = new Map();
  let anySmooth = 0;
  for (let f = 0; f < faceCount(m); f++) {
    tally.set(m.faceMat[f], (tally.get(m.faceMat[f]) || 0) + 1);
    anySmooth |= m.faceSmooth[f];
  }
  const mat = [...tally].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  out.faceMat.fill(mat);
  out.faceSmooth.fill(anySmooth ? 1 : 0);
  const it = Math.round(clamp(mod.smooth, 0, 100, 0));
  if (it) out = { ...out, positions: laplacian(out, 0.5, it, true) };
  return { mesh: out, warnings };
}
