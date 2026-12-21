// Shared helpers of the modifier stack: matrices (4 × 4, column-major as in tree.js), mesh transforms, referenced
// nodes and selections built from rules.

import { faceCount, vertexCount, MeshBuilder } from "../mesh/mesh.js";
import { topology } from "../mesh/halfedge.js";
import { faceNormals } from "../mesh/normals.js";
import { bsFill, bsFromIndices, bitset, bsSet } from "../mesh/select.js";

export const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** a · b (column-major). */
export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

export const translation = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** Inverse of an affine matrix (null when singular). */
export function invertAffine(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-30) return null;
  const k = 1 / det;
  const r = [
    A * k, (c * h - b * i) * k, (b * f - c * e) * k, 0,
    B * k, (a * i - c * g) * k, (c * d - a * f) * k, 0,
    C * k, (b * g - a * h) * k, (a * e - b * d) * k, 0,
    0, 0, 0, 1,
  ];
  const tx = m[12];
  const ty = m[13];
  const tz = m[14];
  r[12] = -(r[0] * tx + r[4] * ty + r[8] * tz);
  r[13] = -(r[1] * tx + r[5] * ty + r[9] * tz);
  r[14] = -(r[2] * tx + r[6] * ty + r[10] * tz);
  return r;
}

const det3 = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);

/** Applies a matrix to positions (and corner normals); a mirroring matrix flips the faces so they keep facing out. */
export function transformMesh(m, M) {
  if (!M || M.every((x, i) => x === IDENTITY[i])) return m;
  const p = m.positions;
  const pos = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const y = p[i + 1];
    const z = p[i + 2];
    pos[i] = M[0] * x + M[4] * y + M[8] * z + M[12];
    pos[i + 1] = M[1] * x + M[5] * y + M[9] * z + M[13];
    pos[i + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
  }
  let out = { ...m, positions: pos };
  const nrm = m.attrs.some((a) => a.kind === "normal");
  if (nrm) {
    const inv = invertAffine(M);
    if (inv) {
      out.attrs = m.attrs.map((a) => {
        if (a.kind !== "normal") return a;
        const d = new Float32Array(a.data.length);
        for (let i = 0; i < d.length; i += 3) {
          // inverse transpose
          const x = inv[0] * a.data[i] + inv[1] * a.data[i + 1] + inv[2] * a.data[i + 2];
          const y = inv[4] * a.data[i] + inv[5] * a.data[i + 1] + inv[6] * a.data[i + 2];
          const z = inv[8] * a.data[i] + inv[9] * a.data[i + 1] + inv[10] * a.data[i + 2];
          const l = Math.hypot(x, y, z) || 1;
          d[i] = x / l;
          d[i + 1] = y / l;
          d[i + 2] = z / l;
        }
        return { ...a, data: d };
      });
    }
  }
  if (det3(M) < 0) out = flipAll(out);
  return out;
}

/** Reverses the winding of every face (edge flags stay on their edges). */
export function flipAll(m) {
  const b = new MeshBuilder(m, { faces: faceCount(m), corners: m.corners.length });
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) b.copyFaceReversed(f);
  return b.build();
}

/** The referenced node `id`: { mesh, matrix } with `matrix` from that node's space into this node's space, or null. */
export function refNode(ctx, id) {
  if (!id) return null;
  const r = ctx?.refs?.[id];
  if (!r) return null;
  return { mesh: r.mesh || null, matrix: r.matrix || IDENTITY };
}

/** Every edge (as a selection) whose faces meet at more than `angle` degrees, plus boundary-free rules. */
export function edgesByRule(m, rule, angle = 30) {
  const t = topology(m);
  const e = [];
  if (rule === "none") {
    for (let i = 0; i < t.ne; i++) if (t.edgeN[i] === 2 && t.twin[t.edgeC[i]] >= 0) e.push(i);
  } else if (rule === "weight") {
    for (let i = 0; i < t.ne; i++) {
      const c = t.edgeC[i];
      const tw = t.twin[c];
      if (tw < 0) continue;
      if (m.crease[c] > 0 || m.crease[tw] > 0 || m.sharp[c] || m.sharp[tw]) e.push(i);
    }
  } else {
    const fn = faceNormals(m);
    const cos = Math.cos((angle * Math.PI) / 180);
    for (let i = 0; i < t.ne; i++) {
      const c = t.edgeC[i];
      const tw = t.twin[c];
      if (tw < 0) continue;
      const a = t.cFace[c] * 3;
      const b = t.cFace[tw] * 3;
      if (fn[a] * fn[b] + fn[a + 1] * fn[b + 1] + fn[a + 2] * fn[b + 2] < cos - 1e-9) e.push(i);
    }
  }
  const v = bitset(vertexCount(m));
  for (const i of e) {
    bsSet(v, t.edgeV[i * 2]);
    bsSet(v, t.edgeV[i * 2 + 1]);
  }
  return { v, e: bsFromIndices(t.ne, e), f: bitset(faceCount(m)), count: e.length };
}

/** Everything selected (modifiers act on the whole mesh). */
export function all(m) {
  const t = topology(m);
  return { v: bsFill(vertexCount(m)), e: bsFill(t.ne), f: bsFill(faceCount(m)) };
}

export const clamp = (x, lo, hi, d) => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/** Deterministic PRNG (mulberry32). */
export function prng(seed = 1) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
