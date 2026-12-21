// Subdivision surface modifier: Catmull-Clark with crease weights and boundary rules, in our own code (concept 5.2).
//
// One level turns every face with k corners into k quads: vertex points, edge points and face points, in this order
// in the output (old vertices keep their indices). Rules:
//   * face point: the centroid.
//   * edge point: (a + b + F1 + F2) / 4 for a smooth edge, the midpoint for a sharp one; boundary and non-manifold
//     edges are always sharp. A semi-sharp edge (0 < sharpness < 1) blends the two.
//   * vertex point: the smooth rule (Q + 2R + (n - 3)V) / n with fewer than two sharp edges, the crease rule
//     (a + 6V + b) / 8 with exactly two, the corner rule (V stays) with three or more, and a boundary vertex of only
//     one face is a corner ("keep corners"). Semi-sharp vertices blend smooth and sharp by their mean sharpness.
// Crease weights: an edge crease of 1 is infinitely sharp; a crease c < 1 is a sharpness of c × CREASE_LEVELS that
// drops by one per level (OpenSubdiv's semi-sharp creases), so 0.25 stays sharp for one level and then softens.
// Attributes: positions and vertex attributes follow the vertex rules; UV sets are subdivided as their own
// face-varying mesh ("smooth-boundary": UV islands keep their corners, "smooth-all": UV boundaries are smoothed
// too, "sharp": UVs are interpolated linearly); other corner attributes are interpolated linearly; custom split
// normals are dropped (they do not survive smoothing); materials, smooth flags, seams and sharp flags follow their
// faces and edges.

import { faceCount } from "../mesh/mesh.js";
import { topology } from "../mesh/halfedge.js";

export const CREASE_LEVELS = 4;

/**
 * One Catmull-Clark level on raw arrays.
 * @param {Uint32Array} fs faceStart
 * @param {Uint32Array} corners
 * @param {number} nv vertex count
 * @param {Float64Array|Float32Array} data nv × dim values (positions first, then vertex attributes)
 * @param {number} dim
 * @param {Float64Array|null} sharp sharpness per corner edge (Infinity = sharp), or null
 * @param {boolean} cornerRule boundary vertices of one face stay where they are
 */
export function ccLevel(fs, corners, nv, data, dim, sharp, cornerRule = true) {
  const t = topology({ positions: { length: nv * 3 }, faceStart: fs, corners });
  const nf = fs.length - 1;
  const nc = corners.length;
  const ne = t.ne;
  const N = nv + ne + nf;
  const out = new Float64Array(N * dim);
  const FP = nv + ne;
  // face points
  for (let f = 0; f < nf; f++) {
    const s = fs[f];
    const e = fs[f + 1];
    const w = 1 / (e - s);
    const o = (FP + f) * dim;
    for (let c = s; c < e; c++) {
      const i = corners[c] * dim;
      for (let k = 0; k < dim; k++) out[o + k] += data[i + k] * w;
    }
  }
  // edge sharpness: creases from the corners, boundary and non-manifold edges sharp
  const es = new Float64Array(ne);
  if (sharp) for (let c = 0; c < nc; c++) if (sharp[c] > es[t.cEdge[c]]) es[t.cEdge[c]] = sharp[c];
  const eff = new Float64Array(ne);
  for (let e = 0; e < ne; e++) eff[e] = t.edgeN[e] !== 2 ? Infinity : es[e];
  // edge points; the faces of a manifold edge are those of its two half-edges (found through cEdge)
  const ef = new Int32Array(ne * 2).fill(-1);
  for (let c = 0; c < nc; c++) {
    const e = t.cEdge[c];
    if (ef[e * 2] < 0) ef[e * 2] = t.cFace[c];
    else if (ef[e * 2 + 1] < 0) ef[e * 2 + 1] = t.cFace[c];
  }
  for (let e = 0; e < ne; e++) {
    const a = t.edgeV[e * 2] * dim;
    const b = t.edgeV[e * 2 + 1] * dim;
    const o = (nv + e) * dim;
    const s = eff[e];
    if (s >= 1) {
      for (let k = 0; k < dim; k++) out[o + k] = (data[a + k] + data[b + k]) * 0.5;
    } else {
      const f1 = (FP + ef[e * 2]) * dim;
      const f2 = (FP + ef[e * 2 + 1]) * dim;
      for (let k = 0; k < dim; k++) {
        const smooth = (data[a + k] + data[b + k] + out[f1 + k] + out[f2 + k]) * 0.25;
        out[o + k] = s > 0 ? smooth * (1 - s) + (data[a + k] + data[b + k]) * 0.5 * s : smooth;
      }
    }
  }
  // vertex points
  const nFace = new Uint32Array(nv);
  const qSum = new Float64Array(nv * dim);
  for (let c = 0; c < nc; c++) {
    const v = corners[c];
    nFace[v]++;
    const o = (FP + t.cFace[c]) * dim;
    for (let k = 0; k < dim; k++) qSum[v * dim + k] += out[o + k];
  }
  const nEdge = new Uint32Array(nv);
  const rSum = new Float64Array(nv * dim);
  const nSharp = new Uint32Array(nv);
  const sharpSum = new Float64Array(nv);
  const sharpNb = new Float64Array(nv * dim);
  for (let e = 0; e < ne; e++) {
    const a = t.edgeV[e * 2];
    const b = t.edgeV[e * 2 + 1];
    nEdge[a]++;
    nEdge[b]++;
    for (let k = 0; k < dim; k++) {
      const mid = (data[a * dim + k] + data[b * dim + k]) * 0.5;
      rSum[a * dim + k] += mid;
      rSum[b * dim + k] += mid;
    }
    if (eff[e] > 0) {
      nSharp[a]++;
      nSharp[b]++;
      sharpSum[a] += eff[e];
      sharpSum[b] += eff[e];
      for (let k = 0; k < dim; k++) {
        sharpNb[a * dim + k] += data[b * dim + k];
        sharpNb[b * dim + k] += data[a * dim + k];
      }
    }
  }
  const smooth = new Float64Array(dim);
  for (let v = 0; v < nv; v++) {
    const o = v * dim;
    const n = nEdge[v];
    const ns = nSharp[v];
    const boundaryCorner = cornerRule && nFace[v] === 1 && ns >= 2;
    if (n < 2 || nFace[v] === 0 || ns >= 3 || boundaryCorner) {
      for (let k = 0; k < dim; k++) out[o + k] = data[o + k];
      continue;
    }
    // smooth rule (only meaningful for interior vertices: a boundary vertex always has two sharp edges)
    const canSmooth = nFace[v] === n && n >= 3;
    for (let k = 0; k < dim; k++) smooth[k] = canSmooth ? (qSum[o + k] / nFace[v] + (2 * rSum[o + k]) / n + (n - 3) * data[o + k]) / n : data[o + k];
    if (ns < 2) {
      for (let k = 0; k < dim; k++) out[o + k] = smooth[k];
      continue;
    }
    const vs = sharpSum[v] / ns;
    for (let k = 0; k < dim; k++) {
      const crease = (sharpNb[o + k] + 6 * data[o + k]) / 8;
      out[o + k] = vs >= 1 || !canSmooth ? crease : smooth[k] * (1 - vs) + crease * vs;
    }
  }
  // topology: corner c of face f becomes quad 4c .. 4c+3 = [V(c), E(c), F(f), E(prev c)]
  const ofs = new Uint32Array(nc + 1);
  for (let i = 0; i <= nc; i++) ofs[i] = i * 4;
  const oc = new Uint32Array(nc * 4);
  const osharp = sharp ? new Float64Array(nc * 4) : null;
  for (let c = 0; c < nc; c++) {
    const cp = t.cPrev[c];
    const f = t.cFace[c];
    const o = c * 4;
    oc[o] = corners[c];
    oc[o + 1] = nv + t.cEdge[c];
    oc[o + 2] = FP + f;
    oc[o + 3] = nv + t.cEdge[cp];
    if (osharp) {
      const s0 = es[t.cEdge[c]];
      const s3 = es[t.cEdge[cp]];
      osharp[o] = s0 === Infinity ? Infinity : Math.max(0, s0 - 1);
      osharp[o + 3] = s3 === Infinity ? Infinity : Math.max(0, s3 - 1);
    }
  }
  return { faceStart: ofs, corners: oc, nv: N, data: out, sharp: osharp, topo: t };
}

/** Sharpness per corner edge from the crease channel. */
function creaseSharpness(m, useCreases) {
  const nc = m.corners.length;
  const s = new Float64Array(nc);
  if (!useCreases) return s;
  for (let c = 0; c < nc; c++) {
    const k = m.crease[c];
    s[c] = k >= 1 ? Infinity : k * CREASE_LEVELS;
  }
  return s;
}

/** Face-varying UV mesh: one UV vertex per (vertex, UV value), chained per vertex (no hashing). */
function uvMesh(m, a) {
  const nc = m.corners.length;
  const nv = m.positions.length / 3;
  const ids = new Uint32Array(nc);
  const first = new Int32Array(nv).fill(-1);
  const next = new Int32Array(nc);
  const vals = new Float64Array(nc * 2);
  const d = a.data;
  let n = 0;
  for (let c = 0; c < nc; c++) {
    const u = d[c * 2];
    const v = d[c * 2 + 1];
    const vert = m.corners[c];
    let id = first[vert];
    let last = -1;
    while (id >= 0 && (vals[id * 2] !== u || vals[id * 2 + 1] !== v)) {
      last = id;
      id = next[id];
    }
    if (id < 0) {
      id = n++;
      vals[id * 2] = u;
      vals[id * 2 + 1] = v;
      next[id] = -1;
      if (last >= 0) next[last] = id;
      else first[vert] = id;
    }
    ids[c] = id;
  }
  return { corners: ids, nv: n, data: vals.subarray(0, n * 2) };
}

/** One level on a kernel mesh. */
function subdivideOnce(m, { creases = true, uv = "smooth-boundary" } = {}) {
  const nv = m.positions.length / 3;
  const vAttrs = m.attrs.filter((a) => a.domain === "vertex");
  const dim = 3 + vAttrs.reduce((s, a) => s + a.size, 0);
  const data = new Float64Array(nv * dim);
  for (let v = 0; v < nv; v++) {
    data[v * dim] = m.positions[v * 3];
    data[v * dim + 1] = m.positions[v * 3 + 1];
    data[v * dim + 2] = m.positions[v * 3 + 2];
    let o = 3;
    for (const a of vAttrs) {
      for (let k = 0; k < a.size; k++) data[v * dim + o + k] = a.data[v * a.size + k];
      o += a.size;
    }
  }
  const r = ccLevel(m.faceStart, m.corners, nv, data, dim, creaseSharpness(m, creases), true);
  const t = r.topo;
  const N = r.nv;
  const nc = m.corners.length;
  const positions = new Float32Array(N * 3);
  for (let v = 0; v < N; v++) {
    positions[v * 3] = r.data[v * dim];
    positions[v * 3 + 1] = r.data[v * dim + 1];
    positions[v * 3 + 2] = r.data[v * dim + 2];
  }
  const attrs = [];
  for (const a of m.attrs) {
    if (a.kind === "normal") continue;
    if (a.domain === "vertex") {
      let o = 3;
      for (const b of vAttrs) {
        if (b === a) break;
        o += b.size;
      }
      const d = new Float32Array(N * a.size);
      for (let v = 0; v < N; v++) for (let k = 0; k < a.size; k++) d[v * a.size + k] = r.data[v * dim + o + k];
      attrs.push({ ...a, data: d });
      continue;
    }
    const sz = a.size;
    const d = new Float32Array(nc * 4 * sz);
    if (a.kind === "uv" && sz === 2 && uv !== "sharp") {
      const um = uvMesh(m, a);
      const ur = ccLevel(m.faceStart, um.corners, um.nv, um.data, 2, null, uv !== "smooth-all");
      for (let o = 0; o < nc * 4; o++) {
        d[o * 2] = ur.data[ur.corners[o] * 2];
        d[o * 2 + 1] = ur.data[ur.corners[o] * 2 + 1];
      }
    } else {
      // linear: corner, edge midpoints, face average
      for (let f = 0; f < t.nf; f++) {
        const s = m.faceStart[f];
        const e = m.faceStart[f + 1];
        const w = 1 / (e - s);
        for (let k = 0; k < sz; k++) {
          let avg = 0;
          for (let c = s; c < e; c++) avg += a.data[c * sz + k];
          avg *= w;
          for (let c = s; c < e; c++) {
            const cn = c + 1 < e ? c + 1 : s;
            const cp = c > s ? c - 1 : e - 1;
            const o = c * 4 * sz + k;
            d[o] = a.data[c * sz + k];
            d[o + sz] = (a.data[c * sz + k] + a.data[cn * sz + k]) * 0.5;
            d[o + 2 * sz] = avg;
            d[o + 3 * sz] = (a.data[cp * sz + k] + a.data[c * sz + k]) * 0.5;
          }
        }
      }
    }
    attrs.push({ ...a, data: d });
  }
  const crease = new Float32Array(nc * 4);
  const seam = new Uint8Array(nc * 4);
  const sharpF = new Uint8Array(nc * 4);
  const faceMat = new Uint16Array(nc);
  const faceSmooth = new Uint8Array(nc);
  for (let c = 0; c < nc; c++) {
    const cp = t.cPrev[c];
    const f = t.cFace[c];
    faceMat[c] = m.faceMat[f];
    faceSmooth[c] = m.faceSmooth[f];
    const o = c * 4;
    const s0 = r.sharp[o];
    const s3 = r.sharp[o + 3];
    crease[o] = s0 === Infinity ? 1 : Math.min(1, s0 / CREASE_LEVELS);
    crease[o + 3] = s3 === Infinity ? 1 : Math.min(1, s3 / CREASE_LEVELS);
    seam[o] = m.seam[c];
    seam[o + 3] = m.seam[cp];
    sharpF[o] = m.sharp[c];
    sharpF[o + 3] = m.sharp[cp];
  }
  if (!creases) crease.set(creaseCopy(m, t, nc));
  return { positions, faceStart: r.faceStart, corners: r.corners, faceMat, faceSmooth, crease, seam, sharp: sharpF, attrs };
}

/** With creases off the crease values are carried along unchanged (they are data, not used for smoothing). */
function creaseCopy(m, t, nc) {
  const out = new Float32Array(nc * 4);
  for (let c = 0; c < nc; c++) {
    out[c * 4] = m.crease[c];
    out[c * 4 + 3] = m.crease[t.cPrev[c]];
  }
  return out;
}

/** Catmull-Clark subdivision, `levels` times. */
export function catmullClark(m, levels = 1, opts = {}) {
  let out = m;
  for (let i = 0; i < levels; i++) out = subdivideOnce(out, opts);
  return out;
}

/** The `subsurf` modifier: { view, render, creases, uv }. */
export function subsurf(m, mod, ctx) {
  const render = ctx.mode === "render";
  const raw = render ? mod.render : typeof mod.view === "number" ? mod.view : 2;
  const levels = Math.max(0, Math.min(render ? 6 : 4, Math.round(Number(raw) || 0)));
  if (!levels) return { mesh: m };
  const warnings = [];
  if (!render && levels > 2 && faceCount(m) * 4 ** levels > 1_000_000) warnings.push({ code: "subsurf-heavy", message: `Subdivision level ${levels} makes about ${(faceCount(m) * 4 ** levels).toLocaleString("en-US")} faces in the viewport.` });
  return { mesh: catmullClark(m, levels, { creases: mod.creases !== false, uv: mod.uv || "smooth-boundary" }), warnings };
}
