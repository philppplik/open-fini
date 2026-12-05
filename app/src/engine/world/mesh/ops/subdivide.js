// Subdivide: simple (cuts) and smooth (one Catmull-Clark step on the selected faces).

import { MeshBuilder, faceCount, vertexCount } from "../mesh.js";
import { vertexFan } from "../halfedge.js";
import { faceSelection, result, targetFaces, topology } from "./common.js";

/**
 * Subdivides the selected faces (all when none are selected). params: cuts (simple), smooth (true: Catmull-Clark
 * positions, one level; edges with crease 1 stay sharp). Quads become grids, triangles triangle grids, other
 * polygons fans around their center. Neighbor faces get the new edge vertices so no T-junctions remain.
 */
export function subdivide(m, sel, { cuts = 1, smooth = false } = {}) {
  const mask = targetFaces(m, sel, true);
  const t = topology(m);
  const n = smooth ? 1 : Math.max(1, Math.min(64, cuts | 0));
  const N = n + 1;
  const nv = vertexCount(m);
  const p = m.positions;
  // face points (centroids)
  const fc = new Float64Array(t.nf * 3);
  for (let f = 0; f < t.nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    for (let c = s; c < e; c++) for (let k = 0; k < 3; k++) fc[f * 3 + k] += p[m.corners[c] * 3 + k] / (e - s);
  }
  const crease = (e) => {
    const c = t.edgeC[e];
    const tw = t.twin[c];
    return Math.max(m.crease[c], tw >= 0 ? m.crease[tw] : 0) >= 1 || m.sharp[c] === 2;
  };
  const b = new MeshBuilder(m, { vertices: nv * (n + 2) * 2, faces: t.nf * N * N, corners: m.corners.length * N * N * 2 });
  b.copyVertices();
  // edge points
  const pts = new Map();
  for (let f = 0; f < t.nf; f++) {
    if (!mask[f]) continue;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const e = t.cEdge[c];
      if (pts.has(e)) continue;
      const a = t.edgeV[e * 2];
      const bb = t.edgeV[e * 2 + 1];
      const ids = [];
      for (let i = 1; i <= n; i++) {
        const u = i / N;
        let x = p[a * 3] + (p[bb * 3] - p[a * 3]) * u;
        let y = p[a * 3 + 1] + (p[bb * 3 + 1] - p[a * 3 + 1]) * u;
        let z = p[a * 3 + 2] + (p[bb * 3 + 2] - p[a * 3 + 2]) * u;
        if (smooth && t.edgeN[e] === 2 && t.twin[t.edgeC[e]] >= 0 && !crease(e)) {
          const f1 = t.cFace[t.edgeC[e]];
          const f2 = t.cFace[t.twin[t.edgeC[e]]];
          if (mask[f1] && mask[f2]) {
            x = (p[a * 3] + p[bb * 3] + fc[f1 * 3] + fc[f2 * 3]) / 4;
            y = (p[a * 3 + 1] + p[bb * 3 + 1] + fc[f1 * 3 + 1] + fc[f2 * 3 + 1]) / 4;
            z = (p[a * 3 + 2] + p[bb * 3 + 2] + fc[f1 * 3 + 2] + fc[f2 * 3 + 2]) / 4;
          }
        }
        ids.push(b.addVertexLerp(x, y, z, a, bb, u));
      }
      pts.set(e, { s0: a, ids });
    }
  }
  // smoothed original vertices
  if (smooth) {
    for (let v = 0; v < nv; v++) {
      const deg = t.vOut[v + 1] - t.vOut[v];
      if (!deg) continue;
      let all = true;
      for (let i = t.vOut[v]; i < t.vOut[v + 1] && all; i++) all = mask[t.cFace[t.vOutList[i]]] === 1;
      if (!all) continue;
      const fan = vertexFan(t, v);
      if (!fan) continue;
      const creases = [];
      const bnd = [];
      for (let i = t.vEdge[v]; i < t.vEdge[v + 1]; i++) {
        const e = t.vEdgeList[i];
        const o = t.edgeV[e * 2] === v ? t.edgeV[e * 2 + 1] : t.edgeV[e * 2];
        if (t.edgeN[e] === 1) bnd.push(o);
        else if (crease(e)) creases.push(o);
      }
      const sharpN = fan.closed ? creases : bnd.length === 2 ? bnd : [];
      if (!fan.closed && bnd.length !== 2) continue;
      if (sharpN.length > 2) continue;
      if (sharpN.length === 2) {
        const [a, c] = sharpN;
        b.setPosition(v, ...[0, 1, 2].map((k) => (p[a * 3 + k] + 6 * p[v * 3 + k] + p[c * 3 + k]) / 8));
        continue;
      }
      if (sharpN.length === 1 || !fan.closed) continue;
      const k = deg;
      const Q = [0, 0, 0];
      const R = [0, 0, 0];
      for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) {
        const h = t.vOutList[i];
        const f = t.cFace[h];
        const o = m.corners[t.cNext[h]];
        for (let q = 0; q < 3; q++) {
          Q[q] += fc[f * 3 + q] / k;
          R[q] += (p[v * 3 + q] + p[o * 3 + q]) / 2 / k;
        }
      }
      b.setPosition(v, ...[0, 1, 2].map((q) => (Q[q] + 2 * R[q] + (k - 3) * p[v * 3 + q]) / k));
    }
  }
  const along = (c) => {
    const P = pts.get(t.cEdge[c]);
    if (!P) return null;
    const fwd = P.s0 === m.corners[c];
    return P.ids.map((id, i) => [id, fwd ? (i + 1) / N : 1 - (i + 1) / N]).sort((x, y) => x[1] - y[1]);
  };
  const created = [];
  for (let f = 0; f < t.nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    const size = e - s;
    if (!mask[f]) {
      b.beginFace(f);
      for (let c = s; c < e; c++) {
        b.corner(m.corners[c], c, c);
        const a = along(c);
        if (a) for (const [id, x] of a) b.cornerLerp(id, c, t.cNext[c], x, c);
      }
      b.endFace();
      continue;
    }
    if (!smooth && size === 4) {
      const cs = [s, s + 1, s + 2, s + 3];
      const G = [];
      for (let i = 0; i <= N; i++) G.push(new Array(N + 1).fill(-1));
      const e0 = along(cs[0]);
      const e1 = along(cs[1]);
      const e2 = along(cs[2]);
      const e3 = along(cs[3]);
      G[0][0] = m.corners[cs[0]];
      G[N][0] = m.corners[cs[1]];
      G[N][N] = m.corners[cs[2]];
      G[0][N] = m.corners[cs[3]];
      for (let i = 1; i < N; i++) {
        G[i][0] = e0[i - 1][0];
        G[N][i] = e1[i - 1][0];
        G[N - i][N] = e2[i - 1][0];
        G[0][N - i] = e3[i - 1][0];
      }
      const P4 = cs.map((c) => m.corners[c] * 3);
      for (let i = 1; i < N; i++) {
        for (let j = 1; j < N; j++) {
          const u = i / N;
          const v = j / N;
          const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
          G[i][j] = b.addVertex(...[0, 1, 2].map((k) => w[0] * p[P4[0] + k] + w[1] * p[P4[1] + k] + w[2] * p[P4[2] + k] + w[3] * p[P4[3] + k]), m.corners[cs[0]]);
        }
      }
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          b.beginFace(f);
          for (const [ii, jj, edgeSrc] of [[i, j, j === 0 ? cs[0] : -1], [i + 1, j, i + 1 === N ? cs[1] : -1], [i + 1, j + 1, j + 1 === N ? cs[2] : -1], [i, j + 1, i === 0 ? cs[3] : -1]]) {
            const u = ii / N;
            const v = jj / N;
            b.cornerWeighted(G[ii][jj], cs, [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], edgeSrc);
          }
          created.push(b.endFace());
        }
      }
      continue;
    }
    if (!smooth && size === 3) {
      const cs = [s, s + 1, s + 2];
      const key = (i, j) => i * (N + 1) + j;
      const G = new Map();
      const e0 = along(cs[0]);
      const e1 = along(cs[1]);
      const e2 = along(cs[2]);
      G.set(key(0, 0), m.corners[cs[0]]);
      G.set(key(N, 0), m.corners[cs[1]]);
      G.set(key(0, N), m.corners[cs[2]]);
      for (let k = 1; k < N; k++) {
        G.set(key(k, 0), e0[k - 1][0]);
        G.set(key(N - k, k), e1[k - 1][0]);
        G.set(key(0, N - k), e2[k - 1][0]);
      }
      const P3 = cs.map((c) => m.corners[c] * 3);
      for (let i = 1; i < N; i++) {
        for (let j = 1; i + j < N; j++) {
          const w = [1 - (i + j) / N, i / N, j / N];
          G.set(key(i, j), b.addVertex(...[0, 1, 2].map((k) => w[0] * p[P3[0] + k] + w[1] * p[P3[1] + k] + w[2] * p[P3[2] + k]), m.corners[cs[0]]));
        }
      }
      const corner = (i, j, ec) => b.cornerWeighted(G.get(key(i, j)), cs, [1 - (i + j) / N, i / N, j / N], ec);
      for (let i = 0; i < N; i++) {
        for (let j = 0; i + j < N; j++) {
          b.beginFace(f);
          corner(i, j, j === 0 ? cs[0] : -1);
          corner(i + 1, j, i + 1 + j === N ? cs[1] : -1);
          corner(i, j + 1, i === 0 ? cs[2] : -1);
          created.push(b.endFace());
          if (i + j < N - 1) {
            b.beginFace(f);
            corner(i + 1, j, -1);
            corner(i + 1, j + 1, -1);
            corner(i, j + 1, -1);
            created.push(b.endFace());
          }
        }
      }
      continue;
    }
    // polygons (and every face when smoothing): fan around the center
    const center = b.addVertex(fc[f * 3], fc[f * 3 + 1], fc[f * 3 + 2], m.corners[s]);
    const ring = [];
    for (let c = s; c < e; c++) {
      ring.push({ v: m.corners[c], c, x: 0, src: c });
      for (const [id, x] of along(c)) ring.push({ v: id, c, x, src: c });
    }
    const emit = (it, ec) => b.cornerLerp(it.v, it.c, t.cNext[it.c], it.x, ec);
    if (n === 1) {
      // quads: corner, next edge point, center, previous edge point
      for (let k = 0; k < size; k++) {
        const ci = k * 2;
        const prev = ring[(ci - 1 + ring.length) % ring.length];
        b.beginFace(f);
        emit(ring[ci], ring[ci].c);
        emit(ring[ci + 1], -1);
        b.cornerFace(center, f, -1, 1, -1);
        emit(prev, prev.c);
        created.push(b.endFace());
      }
    } else {
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k];
        const c2 = ring[(k + 1) % ring.length];
        b.beginFace(f);
        b.cornerFace(center, f, -1, 1, -1);
        emit(a, a.c);
        emit(c2, -1);
        created.push(b.endFace());
      }
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, created));
}

export function subdivideSmooth(m, sel) {
  return subdivide(m, sel, { smooth: true });
}
