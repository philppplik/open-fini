// Bridge edge loops, fill and grid fill.

import { MeshBuilder, MeshError, faceCount, vertexCount } from "../mesh.js";
import { edgeHalfEdges } from "../halfedge.js";
import { faceSelection, result, selectedEdges, topology } from "./common.js";

/**
 * Orders selected edges into chains. Returns [{ verts, closed, he }] where verts follow the direction of the
 * existing half-edges (he[i] runs verts[i] -> verts[i + 1]) when the edges are boundary edges.
 */
export function edgeChains(m, t, edges) {
  const nv = vertexCount(m);
  const isSel = new Uint8Array(t.ne);
  for (const e of edges) isSel[e] = 1;
  const deg = new Uint16Array(nv);
  for (const e of edges) {
    deg[t.edgeV[e * 2]]++;
    deg[t.edgeV[e * 2 + 1]]++;
  }
  for (const e of edges) if (deg[t.edgeV[e * 2]] > 2 || deg[t.edgeV[e * 2 + 1]] > 2) throw new MeshError("The selected edges branch; select simple loops or chains");
  const used = new Uint8Array(t.ne);
  const other = (e, v) => (t.edgeV[e * 2] === v ? t.edgeV[e * 2 + 1] : t.edgeV[e * 2]);
  const nextAt = (v, from) => {
    for (let i = t.vEdge[v]; i < t.vEdge[v + 1]; i++) {
      const e = t.vEdgeList[i];
      if (isSel[e] && !used[e] && e !== from) return e;
    }
    return -1;
  };
  const chains = [];
  const order = [...edges].sort((a, b) => (deg[t.edgeV[a * 2]] === 1 || deg[t.edgeV[a * 2 + 1]] === 1 ? 0 : 1) - (deg[t.edgeV[b * 2]] === 1 || deg[t.edgeV[b * 2 + 1]] === 1 ? 0 : 1) || a - b);
  for (const e0 of order) {
    if (used[e0]) continue;
    let v = deg[t.edgeV[e0 * 2]] === 1 ? t.edgeV[e0 * 2] : deg[t.edgeV[e0 * 2 + 1]] === 1 ? t.edgeV[e0 * 2 + 1] : t.edgeV[e0 * 2];
    const verts = [v];
    const es = [];
    let e = e0;
    while (e >= 0) {
      used[e] = 1;
      es.push(e);
      v = other(e, v);
      verts.push(v);
      e = nextAt(v, e);
    }
    const closed = verts.length > 2 && verts[0] === verts[verts.length - 1];
    if (closed) verts.pop();
    // orient along existing half-edges (majority of boundary half-edges)
    let fwd = 0;
    let back = 0;
    es.forEach((ed, i) => {
      for (const h of edgeHalfEdges(t, ed)) {
        if (t.edgeN[ed] !== 1) continue;
        if (m.corners[h] === verts[i]) fwd++;
        else back++;
      }
    });
    if (back > fwd) {
      verts.reverse();
      if (closed) verts.unshift(verts.pop());
    }
    chains.push({ verts, closed, edges: es });
  }
  return chains;
}

function cornerAt(m, t, v) {
  return t.vOut[v + 1] > t.vOut[v] ? t.vOutList[t.vOut[v]] : -1;
}

/**
 * Bridges two selected edge loops (or open chains) with quads; loops of different lengths are joined with
 * triangles where needed. params: twist (rotate the second loop by n vertices).
 */
export function bridgeLoops(m, sel, { twist = 0 } = {}) {
  const t = topology(m);
  const chains = edgeChains(m, t, selectedEdges(m, sel));
  if (chains.length !== 2) throw new MeshError(`Bridge needs two edge loops; found ${chains.length}`);
  const [A, B] = chains;
  if (A.closed !== B.closed) throw new MeshError("Bridge needs two closed loops or two open chains");
  const p = m.positions;
  const a = A.verts;
  // the second loop runs against its half-edges in the new faces
  let c = B.verts.slice().reverse();
  const d2 = (x, y) => (p[x * 3] - p[y * 3]) ** 2 + (p[x * 3 + 1] - p[y * 3 + 1]) ** 2 + (p[x * 3 + 2] - p[y * 3 + 2]) ** 2;
  if (A.closed) {
    let best = 0;
    let bestD = Infinity;
    const n = c.length;
    const full = a.length === c.length && n <= 2048;
    for (let s = 0; s < n; s++) {
      let d = 0;
      if (full) for (let i = 0; i < n; i++) d += d2(a[i], c[(i + s) % n]);
      else d = d2(a[0], c[s]);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    best = (((best + twist) % n) + n) % n;
    c = [...c.slice(best), ...c.slice(0, best)];
  } else {
    // open chains: pair the closer ends
    if (d2(a[0], c[0]) + d2(a[a.length - 1], c[c.length - 1]) > d2(a[0], c[c.length - 1]) + d2(a[a.length - 1], c[0])) throw new MeshError("Bridge: the chains run in opposite directions; flip one side's faces first");
  }
  const aa = A.closed ? [...a, a[0]] : a;
  const cc = A.closed ? [...c, c[0]] : c;
  const b = new MeshBuilder(m, { faces: faceCount(m) + aa.length + cc.length });
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) b.copyFace(f);
  const srcF = t.cFace[cornerAt(m, t, a[0])];
  const created = [];
  const tri = (x, y, z) => {
    b.beginFace(srcF);
    for (const v of [x, y, z]) b.corner(v, cornerAt(m, t, v), -1);
    created.push(b.endFace());
  };
  if (aa.length === cc.length) {
    for (let i = 0; i + 1 < aa.length; i++) {
      b.beginFace(srcF);
      for (const v of [aa[i + 1], aa[i], cc[i], cc[i + 1]]) b.corner(v, cornerAt(m, t, v), -1);
      created.push(b.endFace());
    }
  } else {
    // zip by normalized arc length
    const param = (L) => {
      const out = [0];
      for (let i = 1; i < L.length; i++) out.push(out[i - 1] + Math.sqrt(d2(L[i - 1], L[i])));
      const tot = out[out.length - 1] || 1;
      return out.map((x) => x / tot);
    };
    const pa = param(aa);
    const pc = param(cc);
    let i = 0;
    let j = 0;
    while (i < aa.length - 1 || j < cc.length - 1) {
      const advA = j >= cc.length - 1 || (i < aa.length - 1 && pa[i + 1] <= pc[j + 1]);
      if (advA) {
        tri(aa[i + 1], aa[i], cc[j]);
        i++;
      } else {
        tri(aa[i], cc[j], cc[j + 1]);
        j++;
      }
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, created.filter((f) => f >= 0)));
}

/** Fills every selected closed boundary loop with one n-gon. */
export function fill(m, sel) {
  const t = topology(m);
  const chains = edgeChains(m, t, selectedEdges(m, sel)).filter((c) => c.closed && c.verts.length >= 3);
  if (!chains.length) throw new MeshError("Fill needs a closed loop of boundary edges");
  const b = new MeshBuilder(m);
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) b.copyFace(f);
  const created = [];
  for (const ch of chains) {
    const vs = ch.verts;
    const ord = [vs[0], ...vs.slice(1).reverse()];
    b.beginFace(t.cFace[cornerAt(m, t, vs[0])]);
    for (const v of ord) b.corner(v, cornerAt(m, t, v), -1);
    created.push(b.endFace());
  }
  const out = b.build();
  return result(out, faceSelection(out, created));
}

/**
 * Grid fill: fills one closed boundary loop with an even number of edges by a grid of quads (a Coons patch).
 * params: span (edges along the first side, default a quarter of the loop), offset (rotates the corners).
 */
export function gridFill(m, sel, { span = null, offset = 0 } = {}) {
  const t = topology(m);
  const chains = edgeChains(m, t, selectedEdges(m, sel)).filter((c) => c.closed);
  if (chains.length !== 1) throw new MeshError("Grid fill needs one closed loop of boundary edges");
  const vs = chains[0].verts;
  const N = vs.length;
  if (N < 4 || N % 2) throw new MeshError("Grid fill needs an even number of edges (4 or more)");
  // loop in face order (reversed half-edge direction)
  let loop = [vs[0], ...vs.slice(1).reverse()];
  const off = ((offset % N) + N) % N;
  loop = [...loop.slice(off), ...loop.slice(0, off)];
  const half = N / 2;
  const a = Math.max(1, Math.min(half - 1, span ?? Math.floor(half / 2)));
  const bb = half - a;
  const p = m.positions;
  const P = (v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
  const G = [];
  for (let i = 0; i <= a; i++) G.push(new Array(bb + 1).fill(-1));
  for (let i = 0; i <= a; i++) {
    G[i][0] = loop[i];
    G[i][bb] = loop[a + bb + (a - i)];
  }
  for (let j = 0; j <= bb; j++) {
    G[a][j] = loop[a + j];
    G[0][j] = loop[(2 * a + 2 * bb - j) % N];
  }
  const b = new MeshBuilder(m, { vertices: vertexCount(m) + (a + 1) * (bb + 1) });
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) b.copyFace(f);
  const c00 = P(G[0][0]);
  const ca0 = P(G[a][0]);
  const c0b = P(G[0][bb]);
  const cab = P(G[a][bb]);
  for (let i = 1; i < a; i++) {
    for (let j = 1; j < bb; j++) {
      const u = i / a;
      const v = j / bb;
      const B0 = P(G[i][0]);
      const B1 = P(G[i][bb]);
      const L0 = P(G[0][j]);
      const L1 = P(G[a][j]);
      const xyz = [0, 1, 2].map((k) => (1 - v) * B0[k] + v * B1[k] + (1 - u) * L0[k] + u * L1[k] - ((1 - u) * (1 - v) * c00[k] + u * (1 - v) * ca0[k] + (1 - u) * v * c0b[k] + u * v * cab[k]));
      G[i][j] = b.addVertex(xyz[0], xyz[1], xyz[2], G[i][0]);
    }
  }
  const srcF = t.cFace[cornerAt(m, t, loop[0])];
  const created = [];
  for (let i = 0; i < a; i++) {
    for (let j = 0; j < bb; j++) {
      b.beginFace(srcF);
      const near = [G[i][0], G[i + 1][0], G[i + 1][0], G[i][0]];
      [G[i][j], G[i + 1][j], G[i + 1][j + 1], G[i][j + 1]].forEach((v, k) => b.corner(v, cornerAt(m, t, v < vertexCount(m) ? v : near[k]), -1));
      created.push(b.endFace());
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, created));
}
