// Loop cut and slide (count, slide, even) and edge slide.

import { MeshBuilder, MeshError, faceCount, vertexCount } from "../mesh.js";
import { edgeHalfEdges } from "../halfedge.js";
import { result, selectedEdges, topology, vertSelection } from "./common.js";

/**
 * Cuts `count` loops across the ring of quads through `edge` (an edge id; defaults to the first selected edge).
 * slide in -1..1 moves the cuts towards one side of the ring; even places them at the same distance from that side
 * on every ring edge (keeps the shape of the side). Faces that are not quads end the ring and get the new vertices
 * on their edge.
 */
export function loopCut(m, sel, { edge = null, count = 1, slide = 0, even = false } = {}) {
  const t = topology(m);
  const e0 = edge ?? selectedEdges(m, sel)[0];
  if (e0 == null || e0 < 0 || e0 >= t.ne) throw new MeshError("Loop cut needs an edge");
  const k = Math.max(1, Math.min(256, count | 0));
  const p = m.positions;
  // walk the ring: side0[e] is the vertex at parameter 0 of ring edge e
  const side0 = new Map();
  const split = new Map(); // face -> [h (entering), o (opposite)]
  const start = edgeHalfEdges(t, e0)[0];
  side0.set(e0, m.corners[start]);
  const walk = (h0) => {
    let h = h0;
    for (;;) {
      const f = t.cFace[h];
      if (m.faceStart[f + 1] - m.faceStart[f] !== 4 || split.has(f)) return;
      const o = t.cNext[t.cNext[h]];
      const pv = m.corners[h];
      const s0 = side0.get(t.cEdge[h]);
      const r = m.corners[o];
      const s = m.corners[t.cNext[o]];
      split.set(f, [h, o]);
      const eo = t.cEdge[o];
      if (!side0.has(eo)) side0.set(eo, s0 === pv ? s : r);
      const tw = t.twin[o];
      if (tw < 0 || t.edgeN[eo] !== 2) return;
      h = tw;
    }
  };
  const hes = edgeHalfEdges(t, e0);
  walk(hes[0]);
  if (hes.length === 2 && t.twin[hes[0]] >= 0) walk(hes[1]);
  // parameters along each ring edge
  const base = [];
  for (let i = 1; i <= k; i++) base.push(i / (k + 1));
  const sl = Math.max(-0.999, Math.min(0.999, slide));
  const shift = sl / (k + 1);
  const params = base.map((x) => x + shift);
  let minLen = Infinity;
  const elen = (e) => {
    const a = t.edgeV[e * 2];
    const b = t.edgeV[e * 2 + 1];
    return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  };
  if (even) for (const e of side0.keys()) minLen = Math.min(minLen, elen(e));
  const nv = vertexCount(m);
  const b = new MeshBuilder(m, { vertices: nv + side0.size * k, faces: faceCount(m) + split.size * k, corners: m.corners.length + split.size * 4 * k + side0.size * k * 2 });
  b.copyVertices();
  const pts = new Map(); // edge -> { ids, ts } from side0 to side1
  const newVerts = [];
  for (const [e, s0] of side0) {
    const s1 = t.edgeV[e * 2] === s0 ? t.edgeV[e * 2 + 1] : t.edgeV[e * 2];
    const L = elen(e) || 1;
    const ts = params.map((x) => (even ? Math.min(0.999, (x * minLen) / L) : x));
    const ids = ts.map((tt) =>
      b.addVertexLerp(p[s0 * 3] + (p[s1 * 3] - p[s0 * 3]) * tt, p[s0 * 3 + 1] + (p[s1 * 3 + 1] - p[s0 * 3 + 1]) * tt, p[s0 * 3 + 2] + (p[s1 * 3 + 2] - p[s0 * 3 + 2]) * tt, s0, s1, tt),
    );
    newVerts.push(...ids);
    pts.set(e, { s0, ids, ts });
  }
  // points along half-edge c (from its start to its end), with the parameter from the start
  const along = (c) => {
    const e = t.cEdge[c];
    const P = pts.get(e);
    if (!P) return null;
    if (P.s0 === m.corners[c]) return P.ids.map((id, i) => [id, P.ts[i]]);
    return P.ids.map((id, i) => [id, 1 - P.ts[i]]).reverse();
  };
  // faces next to a ring edge change; all others are copied as they are
  const touched = new Uint8Array(t.nf);
  for (const e of side0.keys()) for (const h of edgeHalfEdges(t, e)) touched[t.cFace[h]] = 1;
  for (let f = 0; f < t.nf; f++) {
    if (!touched[f]) {
      b.copyFace(f);
      continue;
    }
    const sp = split.get(f);
    if (sp) {
      const [h, o] = sp;
      const hn = t.cNext[h];
      const on = t.cNext[o];
      const L = [[m.corners[h], 0], ...along(h), [m.corners[hn], 1]]; // p -> q
      const R = [[m.corners[on], 0], ...along(o).map(([id, x]) => [id, 1 - x]).reverse(), [m.corners[o], 1]]; // s -> r
      for (let j = 0; j <= k; j++) {
        b.beginFace(f);
        b.cornerLerp(L[j][0], h, hn, L[j][1], h);
        b.cornerLerp(L[j + 1][0], h, hn, L[j + 1][1], j === k ? hn : -1);
        b.cornerLerp(R[j + 1][0], on, o, R[j + 1][1], o);
        b.cornerLerp(R[j][0], on, o, R[j][1], j === 0 ? on : -1);
        b.endFace();
      }
      continue;
    }
    // other faces: insert the points of ring edges they touch
    b.beginFace(f);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const n = t.cNext[c];
      b.corner(m.corners[c], c, c);
      const a = along(c);
      if (a) for (const [id, x] of a) b.cornerLerp(id, c, n, x, c);
    }
    b.endFace();
  }
  const out = b.build();
  return result(out, vertSelection(out, newVerts));
}

/**
 * Slides the vertices of the selected edges along their neighboring edges: factor in -1..1 (positive towards the
 * faces on the left of the edge direction, negative to the right).
 */
export function edgeSlide(m, sel, { factor = 0.5 } = {}) {
  const t = topology(m);
  const edges = selectedEdges(m, sel);
  if (!edges.length || !factor) return result(m, sel);
  const nv = vertexCount(m);
  const isSel = new Uint8Array(t.ne);
  for (const e of edges) isSel[e] = 1;
  // order selected edges into chains and orient them
  const deg = new Uint8Array(nv);
  for (const e of edges) {
    deg[t.edgeV[e * 2]]++;
    deg[t.edgeV[e * 2 + 1]]++;
  }
  const used = new Uint8Array(t.ne);
  const target = new Int32Array(nv).fill(-1);
  const p = m.positions;
  const nextSel = (v, from) => {
    for (let i = t.vEdge[v]; i < t.vEdge[v + 1]; i++) {
      const e = t.vEdgeList[i];
      if (isSel[e] && !used[e] && e !== from) return e;
    }
    return -1;
  };
  const heFrom = (e, a) => edgeHalfEdges(t, e).find((h) => m.corners[h] === a) ?? -1;
  const other = (e, v) => (t.edgeV[e * 2] === v ? t.edgeV[e * 2 + 1] : t.edgeV[e * 2]);
  const left = factor > 0;
  for (const e0 of edges) {
    if (used[e0]) continue;
    // walk backwards to the start of the chain (or once around a closed loop)
    let v = t.edgeV[e0 * 2];
    let e = e0;
    const seen = new Set([e0]);
    while (deg[v] === 2) {
      let ne = -1;
      for (let i = t.vEdge[v]; i < t.vEdge[v + 1]; i++) {
        const x = t.vEdgeList[i];
        if (isSel[x] && x !== e && !seen.has(x)) ne = x;
      }
      if (ne < 0) break;
      seen.add(ne);
      e = ne;
      v = other(e, v);
    }
    // forward from v along e; slide every vertex along the face on the chosen side of the chain direction
    let cv = v;
    let ce = e;
    while (ce >= 0 && !used[ce]) {
      used[ce] = 1;
      const nx = other(ce, cv);
      const hL = heFrom(ce, cv); // cv -> nx, face on the left
      const hR = heFrom(ce, nx); // nx -> cv, face on the right
      const rail = (vtx, atStart) => {
        if (target[vtx] >= 0) return;
        let x = -1;
        if (left && hL >= 0) x = atStart ? m.corners[t.cPrev[hL]] : m.corners[t.cNext[t.cNext[hL]]];
        if (!left && hR >= 0) x = atStart ? m.corners[t.cNext[t.cNext[hR]]] : m.corners[t.cPrev[hR]];
        if (x >= 0 && x !== vtx) target[vtx] = x;
      };
      rail(cv, true);
      rail(nx, false);
      cv = nx;
      ce = nextSel(cv, ce);
    }
  }
  const pos = m.positions.slice();
  const f = Math.min(1, Math.abs(factor));
  for (let v = 0; v < nv; v++) {
    const x = target[v];
    if (x < 0) continue;
    for (let k = 0; k < 3; k++) pos[v * 3 + k] = p[v * 3 + k] + (p[x * 3 + k] - p[v * 3 + k]) * f;
  }
  return result({ ...m, positions: pos }, sel);
}
