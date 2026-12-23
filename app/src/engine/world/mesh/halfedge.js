// Derived half-edge index of a polygon mesh (concept 5.1). Every corner c is the half-edge that starts at
// corners[c] and ends at the next corner of its face. The index adds the face of each half-edge, next and previous
// half-edges, the twin (the opposite half-edge of a manifold, consistently oriented edge, else -1), undirected edge
// ids, and vertex -> outgoing half-edge and vertex -> edge tables (CSR). It is built in linear time without hashing
// and cached per corner list (meshes are immutable), so a mesh that only moved its vertices keeps its index.

import { MeshError, faceCount, vertexCount } from "./mesh.js";

const cache = new WeakMap();

/** Returns the (cached) half-edge index of `m`. */
export function topology(m) {
  const nv = vertexCount(m);
  let k = cache.get(m.corners);
  if (!k || k.faceStart !== m.faceStart || k.nv !== nv) {
    k = { faceStart: m.faceStart, nv, t: buildTopology(m) };
    cache.set(m.corners, k);
  }
  return k.t;
}

function buildTopology(m) {
  const nv = vertexCount(m);
  const nf = faceCount(m);
  const nc = m.corners.length;
  const corners = m.corners;
  const fs = m.faceStart;
  const cFace = new Uint32Array(nc);
  const cNext = new Uint32Array(nc);
  const cPrev = new Uint32Array(nc);
  for (let f = 0; f < nf; f++) {
    const s = fs[f];
    const e = fs[f + 1];
    for (let c = s; c < e; c++) {
      cFace[c] = f;
      cNext[c] = c + 1 < e ? c + 1 : s;
      cPrev[c] = c > s ? c - 1 : e - 1;
    }
  }
  // vertex -> outgoing half-edges
  const vOut = new Uint32Array(nv + 1);
  for (let c = 0; c < nc; c++) vOut[corners[c] + 1]++;
  for (let v = 0; v < nv; v++) vOut[v + 1] += vOut[v];
  const vOutList = new Uint32Array(nc);
  const fill = vOut.slice(0, nv);
  for (let c = 0; c < nc; c++) vOutList[fill[corners[c]]++] = c;
  // bucket half-edges by their lower vertex, pair by the higher one
  const bStart = new Uint32Array(nv + 1);
  for (let c = 0; c < nc; c++) {
    const a = corners[c];
    const b = corners[cNext[c]];
    bStart[(a < b ? a : b) + 1]++;
  }
  for (let v = 0; v < nv; v++) bStart[v + 1] += bStart[v];
  const bList = new Uint32Array(nc);
  const bFill = bStart.slice(0, nv);
  for (let c = 0; c < nc; c++) {
    const a = corners[c];
    const b = corners[cNext[c]];
    bList[bFill[a < b ? a : b]++] = c;
  }
  const cEdge = new Uint32Array(nc);
  const twin = new Int32Array(nc).fill(-1);
  let edgeV = new Uint32Array(Math.max(8, nc));
  let edgeC = new Uint32Array(Math.max(4, nc >> 1));
  let edgeN = new Uint8Array(Math.max(4, nc >> 1));
  let ne = 0;
  let nonManifold = 0;
  let flipped = 0;
  for (let v = 0; v < nv; v++) {
    const s = bStart[v];
    const e = bStart[v + 1];
    for (let i = s; i < e; i++) {
      const c = bList[i];
      const a = corners[c];
      const b = corners[cNext[c]];
      const hi = a < b ? b : a;
      let found = -1;
      for (let j = s; j < i; j++) {
        const d = bList[j];
        const x = corners[d];
        const y = corners[cNext[d]];
        if ((x < y ? y : x) === hi) {
          found = d;
          break;
        }
      }
      if (found < 0) {
        if (ne >= edgeC.length) {
          edgeC = growU32(edgeC, ne * 2);
          edgeN = growU8(edgeN, ne * 2);
          edgeV = growU32(edgeV, ne * 4);
        }
        edgeV[ne * 2] = a < b ? a : b;
        edgeV[ne * 2 + 1] = hi;
        edgeC[ne] = c;
        edgeN[ne] = 1;
        cEdge[c] = ne++;
      } else {
        const ed = cEdge[found];
        cEdge[c] = ed;
        const n = edgeN[ed];
        if (n < 255) edgeN[ed] = n + 1;
        if (n === 1) {
          const d = edgeC[ed];
          if (corners[d] === b) {
            twin[c] = d;
            twin[d] = c;
          } else flipped++;
        } else {
          if (n === 2) {
            nonManifold++;
            // drop the pairing made for the first two
            const d = edgeC[ed];
            const tw = twin[d];
            twin[d] = -1;
            if (tw >= 0) twin[tw] = -1;
          }
        }
      }
    }
  }
  edgeV = edgeV.slice(0, ne * 2);
  edgeC = edgeC.slice(0, ne);
  edgeN = edgeN.slice(0, ne);
  // vertex -> edges
  const vEdge = new Uint32Array(nv + 1);
  for (let e = 0; e < ne; e++) {
    vEdge[edgeV[e * 2] + 1]++;
    vEdge[edgeV[e * 2 + 1] + 1]++;
  }
  for (let v = 0; v < nv; v++) vEdge[v + 1] += vEdge[v];
  const vEdgeList = new Uint32Array(ne * 2);
  const eFill = vEdge.slice(0, nv);
  for (let e = 0; e < ne; e++) {
    vEdgeList[eFill[edgeV[e * 2]]++] = e;
    vEdgeList[eFill[edgeV[e * 2 + 1]]++] = e;
  }
  return { nv, nf, nc, ne, cFace, cNext, cPrev, twin, cEdge, edgeV, edgeC, edgeN, vOut, vOutList, vEdge, vEdgeList, nonManifold, flipped };
}

function growU32(a, n) {
  const o = new Uint32Array(n);
  o.set(a);
  return o;
}
function growU8(a, n) {
  const o = new Uint8Array(n);
  o.set(a);
  return o;
}

/** Vertex at the end of half-edge c. */
export const heEnd = (m, t, c) => m.corners[t.cNext[c]];

/** The other vertex of edge e. */
export const edgeOther = (t, e, v) => (t.edgeV[e * 2] === v ? t.edgeV[e * 2 + 1] : t.edgeV[e * 2]);

/** Half-edges (corners) of edge e. */
export function edgeHalfEdges(t, e) {
  const c = t.edgeC[e];
  if (t.edgeN[e] === 1) return [c];
  if (t.twin[c] >= 0) return [c, t.twin[c]];
  // non-manifold or flipped: scan the lower vertex's outgoing and the upper vertex's outgoing half-edges
  const out = [];
  for (const v of [t.edgeV[e * 2], t.edgeV[e * 2 + 1]]) {
    for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) if (t.cEdge[t.vOutList[i]] === e) out.push(t.vOutList[i]);
  }
  return out;
}

/** Faces using edge e. */
export function edgeFaces(t, e) {
  return edgeHalfEdges(t, e).map((c) => t.cFace[c]);
}

/** Finds the edge between vertices a and b, or -1. */
export function findEdge(t, a, b) {
  for (let i = t.vEdge[a]; i < t.vEdge[a + 1]; i++) {
    const e = t.vEdgeList[i];
    if (edgeOther(t, e, a) === b) return e;
  }
  return -1;
}

export const isBoundaryEdge = (t, e) => t.edgeN[e] === 1;
export const isManifoldEdge = (t, e) => t.edgeN[e] === 2 && t.twin[t.edgeC[e]] >= 0;

/** Vertices adjacent to v by an edge. */
export function vertexNeighbors(t, v) {
  const out = [];
  for (let i = t.vEdge[v]; i < t.vEdge[v + 1]; i++) out.push(edgeOther(t, t.vEdgeList[i], v));
  return out;
}

/**
 * Ordered fan of outgoing half-edges around v, rotating counter-clockwise seen from outside. Returns
 * { hes, closed } or null when v is not manifold (more than one fan, or a non-manifold edge).
 * For an open fan the first half-edge is a boundary edge (no twin) and the last face's incoming edge is a boundary.
 */
export function vertexFan(t, v) {
  const s = t.vOut[v];
  const e = t.vOut[v + 1];
  const n = e - s;
  if (!n) return { hes: [], closed: false };
  let start = t.vOutList[s];
  for (let i = s; i < e; i++) {
    const h = t.vOutList[i];
    if (t.edgeN[t.cEdge[h]] > 2 || (t.edgeN[t.cEdge[h]] === 2 && t.twin[h] < 0)) return null;
    if (t.twin[h] < 0) start = h;
  }
  const hes = [start];
  let h = start;
  let closed = false;
  for (;;) {
    const p = t.cPrev[h];
    if (t.edgeN[t.cEdge[p]] > 2) return null;
    const nx = t.twin[p];
    if (nx < 0) break;
    if (nx === start) {
      closed = true;
      break;
    }
    hes.push(nx);
    h = nx;
    if (hes.length > n) return null;
  }
  if (hes.length !== n) return null;
  return { hes, closed };
}

/** Edges of the loop through edge e (through valence-4 vertices; along the boundary through valence-3 ones). */
export function edgeLoop(m, t, e0) {
  const out = [e0];
  const seen = new Set([e0]);
  const walk = (e, v) => {
    for (;;) {
      const fan = vertexFan(t, v);
      if (!fan) return false;
      const edges = fan.hes.map((h) => t.cEdge[h]);
      let next = -1;
      if (fan.closed && edges.length === 4) {
        const i = edges.indexOf(e);
        next = edges[(i + 2) % 4];
      } else if (!fan.closed && isBoundaryEdge(t, e)) {
        // follow the boundary: open fan edges are [first boundary, ..., last boundary]
        const last = t.cEdge[t.cPrev[fan.hes[fan.hes.length - 1]]];
        const all = [...edges, last];
        if (all.length !== 3) return false;
        next = all[0] === e ? all[2] : all[2] === e ? all[0] : -1;
      }
      if (next < 0) return false;
      if (next === e0) return true;
      if (seen.has(next)) return false;
      seen.add(next);
      out.push(next);
      v = edgeOther(t, next, v);
      e = next;
    }
  };
  const a = t.edgeV[e0 * 2];
  const b = t.edgeV[e0 * 2 + 1];
  const closed = walk(e0, b);
  if (!closed) {
    const fwd = out.splice(0);
    out.push(e0);
    walk(e0, a);
    const back = out.splice(1).reverse();
    out.length = 0;
    out.push(...back, ...fwd);
  }
  return out;
}

/** Edges of the ring through edge e (across quads). */
export function edgeRing(m, t, e0) {
  const out = [e0];
  const seen = new Set([e0]);
  const hes = edgeHalfEdges(t, e0);
  let closed = false;
  const walk = (h) => {
    for (;;) {
      const f = t.cFace[h];
      if (m.faceStart[f + 1] - m.faceStart[f] !== 4) return;
      const o = t.cNext[t.cNext[h]];
      const e = t.cEdge[o];
      if (e === e0) {
        closed = true;
        return;
      }
      if (seen.has(e)) return;
      seen.add(e);
      out.push(e);
      if (t.twin[o] < 0) return;
      h = t.twin[o];
    }
  };
  walk(hes[0]);
  if (!closed && hes.length === 2) {
    const fwd = out.splice(0);
    walk(hes[1]);
    out.reverse();
    out.push(...fwd);
  }
  return out;
}

/**
 * Boundary loops as arrays of half-edges (each continuing at the end vertex of the previous). Requires manifold
 * vertices on the boundary; pinched vertices end a chain early.
 */
export function boundaryLoops(m, t) {
  const used = new Uint8Array(t.nc);
  const loops = [];
  for (let c = 0; c < t.nc; c++) {
    if (used[c] || t.twin[c] >= 0 || t.edgeN[t.cEdge[c]] !== 1) continue;
    const loop = [];
    let h = c;
    while (!used[h]) {
      used[h] = 1;
      loop.push(h);
      // next boundary half-edge leaving the end vertex
      let x = t.cNext[h];
      let guard = 0;
      while (t.twin[x] >= 0 && guard++ < 1e6) x = t.cNext[t.twin[x]];
      if (t.edgeN[t.cEdge[x]] !== 1) break;
      h = x;
    }
    loops.push(loop);
  }
  return loops;
}

/**
 * Manifold report: { manifold, closed, oriented, nonManifoldEdges, nonManifoldVertices, flippedEdges,
 * boundaryEdges }. A mesh is manifold when every edge has one or two faces, every vertex has one fan, and it is
 * oriented when neighbors agree on edge direction.
 */
export function checkManifold(m) {
  const t = topology(m);
  const nonManifoldEdges = [];
  const flippedEdges = [];
  let boundaryEdges = 0;
  for (let e = 0; e < t.ne; e++) {
    if (t.edgeN[e] > 2) nonManifoldEdges.push(e);
    else if (t.edgeN[e] === 2 && t.twin[t.edgeC[e]] < 0) flippedEdges.push(e);
    else if (t.edgeN[e] === 1) boundaryEdges++;
  }
  const nonManifoldVertices = [];
  for (let v = 0; v < t.nv; v++) if (t.vOut[v + 1] > t.vOut[v] && !vertexFan(t, v)) nonManifoldVertices.push(v);
  return {
    manifold: !nonManifoldEdges.length && !nonManifoldVertices.length,
    oriented: !flippedEdges.length,
    closed: boundaryEdges === 0 && !nonManifoldEdges.length,
    nonManifoldEdges,
    nonManifoldVertices,
    flippedEdges,
    boundaryEdges,
  };
}

/** Throws a MeshError naming the problem edges unless the given edges are manifold and consistently oriented. */
export function requireManifoldEdges(m, t, edges, what) {
  const bad = edges.filter((e) => t.edgeN[e] > 2 || (t.edgeN[e] === 2 && t.twin[t.edgeC[e]] < 0));
  if (bad.length) {
    const list = bad.slice(0, 8).map((e) => `${t.edgeV[e * 2]}-${t.edgeV[e * 2 + 1]}`).join(", ");
    throw new MeshError(`${what} needs manifold, consistently oriented edges; problem edges: ${list}${bad.length > 8 ? ", …" : ""}`, { edges: bad });
  }
}

/** Connected components of faces across shared edges. Returns Int32Array face -> component and the count. */
export function faceComponents(m, t = topology(m), faceMask = null) {
  const comp = new Int32Array(t.nf).fill(-1);
  let n = 0;
  const stack = [];
  for (let f0 = 0; f0 < t.nf; f0++) {
    if (comp[f0] >= 0 || (faceMask && !faceMask(f0))) continue;
    comp[f0] = n;
    stack.push(f0);
    while (stack.length) {
      const f = stack.pop();
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        const tw = t.twin[c];
        if (tw >= 0) {
          const g = t.cFace[tw];
          if (comp[g] < 0 && (!faceMask || faceMask(g))) {
            comp[g] = n;
            stack.push(g);
          }
          continue;
        }
        if (t.edgeN[t.cEdge[c]] < 2) continue;
        for (const h of edgeHalfEdges(t, t.cEdge[c])) {
          const g = t.cFace[h];
          if (comp[g] < 0 && (!faceMask || faceMask(g))) {
            comp[g] = n;
            stack.push(g);
          }
        }
      }
    }
    n++;
  }
  return { comp, count: n };
}

/** Faces around vertex v (any order, unique). */
export function vertexFaces(t, v) {
  const out = [];
  for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) {
    const f = t.cFace[t.vOutList[i]];
    if (!out.includes(f)) out.push(f);
  }
  return out;
}

/** Corner of face f at vertex v, or -1. */
export function faceCornerAt(m, f, v) {
  for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) if (m.corners[c] === v) return c;
  return -1;
}

/** Undirected edge flag value (max over the half-edges): "crease" | "seam" | "sharp". */
export function edgeFlag(m, t, e, name) {
  let v = 0;
  for (const h of edgeHalfEdges(t, e)) if (m[name][h] > v) v = m[name][h];
  return v;
}
