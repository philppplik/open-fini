// Edit-mode selection (concept 5.1): three bitsets over vertices, edges (ids of the half-edge index) and faces,
// with conversions. A selection is { v, e, f }, each a Uint32Array bitset or null; edges may be null and are then
// derived from the vertices (an edge is selected when both of its vertices are).
//
// Functions returning a selection always return a new object; the "flushed" builders keep the three sets
// consistent the way edit mode does: selecting faces selects their edges and vertices, selecting vertices selects
// the edges and faces whose vertices are all selected.

import { faceCount, faceNormalInto, vertexCount } from "./mesh.js";
import { edgeHalfEdges, edgeLoop, edgeRing, faceComponents, topology, vertexFan } from "./halfedge.js";

// ------------------------------------------------------------------------------------------------ bitsets

export const bitset = (n) => new Uint32Array((n + 31) >>> 5);
export const bsHas = (bs, i) => (bs[i >>> 5] & (1 << (i & 31))) !== 0;
export function bsSet(bs, i) {
  bs[i >>> 5] |= 1 << (i & 31);
}
export function bsClear(bs, i) {
  bs[i >>> 5] &= ~(1 << (i & 31));
}
export function bsCount(bs) {
  let n = 0;
  for (let i = 0; i < bs.length; i++) {
    let x = bs[i];
    x -= (x >>> 1) & 0x55555555;
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    n += (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return n;
}
export function bsIndices(bs, n = bs.length * 32) {
  const out = [];
  for (let w = 0; w < bs.length; w++) {
    let x = bs[w];
    while (x) {
      const b = 31 - Math.clz32(x & -x);
      const i = (w << 5) + b;
      if (i < n) out.push(i);
      x &= x - 1;
    }
  }
  return out;
}
export function bsFromIndices(n, idx) {
  const bs = bitset(n);
  for (const i of idx) if (i >= 0 && i < n) bsSet(bs, i);
  return bs;
}
export function bsFill(n) {
  const bs = bitset(n);
  bs.fill(0xffffffff);
  if (n & 31) bs[bs.length - 1] = (1 << (n & 31)) - 1;
  return bs;
}

/** Deterministic PRNG (mulberry32) returning floats in [0, 1). */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------------------------------------ accessors

export const selectedFaces = (m, sel) => (sel?.f ? bsIndices(sel.f, faceCount(m)) : []);
export const selectedVerts = (m, sel) => (sel?.v ? bsIndices(sel.v, vertexCount(m)) : []);

/** Selected edge ids (derived from the vertices when the edge set is null). */
export function selectedEdges(m, sel) {
  const t = topology(m);
  if (sel?.e) return bsIndices(sel.e, t.ne);
  if (!sel?.v) return [];
  const out = [];
  for (let e = 0; e < t.ne; e++) if (bsHas(sel.v, t.edgeV[e * 2]) && bsHas(sel.v, t.edgeV[e * 2 + 1])) out.push(e);
  return out;
}

/** Face mask as a Uint8Array (fast inner-loop access). */
export function faceMask(m, sel) {
  const nf = faceCount(m);
  const out = new Uint8Array(nf);
  if (!sel?.f) return out;
  for (let f = 0; f < nf; f++) if (bsHas(sel.f, f)) out[f] = 1;
  return out;
}

export function vertMask(m, sel) {
  const nv = vertexCount(m);
  const out = new Uint8Array(nv);
  if (!sel?.v) return out;
  for (let v = 0; v < nv; v++) if (bsHas(sel.v, v)) out[v] = 1;
  return out;
}

export function edgeMask(m, sel) {
  const t = topology(m);
  const out = new Uint8Array(t.ne);
  for (const e of selectedEdges(m, sel)) out[e] = 1;
  return out;
}

// ------------------------------------------------------------------------------------------------ builders

export function emptySelection(m) {
  return { v: bitset(vertexCount(m)), e: null, f: bitset(faceCount(m)) };
}

export function selectAll(m) {
  const t = topology(m);
  return { v: bsFill(vertexCount(m)), e: bsFill(t.ne), f: bsFill(faceCount(m)) };
}

/** Faces plus their edges and vertices. */
export function selectFaces(m, faces) {
  return flushFromFaces(m, bsFromIndices(faceCount(m), faces));
}

/** Vertices plus the edges and faces they complete. */
export function selectVerts(m, verts) {
  return flushFromVerts(m, bsFromIndices(vertexCount(m), verts));
}

/** Edges plus their vertices and the faces whose edges are all selected. */
export function selectEdges(m, edges) {
  const t = topology(m);
  const e = bsFromIndices(t.ne, edges);
  const v = bitset(vertexCount(m));
  for (const i of edges) {
    bsSet(v, t.edgeV[i * 2]);
    bsSet(v, t.edgeV[i * 2 + 1]);
  }
  const f = bitset(faceCount(m));
  for (let fi = 0; fi < t.nf; fi++) {
    let all = true;
    for (let c = m.faceStart[fi]; c < m.faceStart[fi + 1] && all; c++) all = bsHas(e, t.cEdge[c]);
    if (all) bsSet(f, fi);
  }
  return { v, e, f };
}

export function flushFromFaces(m, f) {
  const t = topology(m);
  const v = bitset(vertexCount(m));
  const e = bitset(t.ne);
  for (let fi = 0; fi < t.nf; fi++) {
    if (!bsHas(f, fi)) continue;
    for (let c = m.faceStart[fi]; c < m.faceStart[fi + 1]; c++) {
      bsSet(v, m.corners[c]);
      bsSet(e, t.cEdge[c]);
    }
  }
  return { v, e, f };
}

export function flushFromVerts(m, v) {
  const t = topology(m);
  const e = bitset(t.ne);
  for (let i = 0; i < t.ne; i++) if (bsHas(v, t.edgeV[i * 2]) && bsHas(v, t.edgeV[i * 2 + 1])) bsSet(e, i);
  const f = bitset(faceCount(m));
  for (let fi = 0; fi < t.nf; fi++) {
    let all = true;
    for (let c = m.faceStart[fi]; c < m.faceStart[fi + 1] && all; c++) all = bsHas(v, m.corners[c]);
    if (all) bsSet(f, fi);
  }
  return { v, e, f };
}

/** Recomputes the derived sets from one mode: "v", "e" or "f". */
export function flush(m, sel, mode = "v") {
  if (mode === "f") return flushFromFaces(m, sel.f || bitset(faceCount(m)));
  if (mode === "e") return selectEdges(m, selectedEdges(m, sel));
  return flushFromVerts(m, sel.v || bitset(vertexCount(m)));
}

export function invert(m, sel, mode = "v") {
  if (mode === "f") return selectFaces(m, selectedFaces(m, sel).length ? bsIndices(notBits(sel.f, faceCount(m)), faceCount(m)) : [...Array(faceCount(m)).keys()]);
  return flushFromVerts(m, notBits(sel.v || bitset(vertexCount(m)), vertexCount(m)));
}

function notBits(bs, n) {
  const out = bsFill(n);
  for (let i = 0; i < out.length; i++) out[i] &= ~bs[i];
  return out;
}

// ------------------------------------------------------------------------------------------------ conversions

/** Grows by one ring of vertices across faces. */
export function grow(m, sel) {
  const nv = vertexCount(m);
  const v = (sel.v || bitset(nv)).slice();
  for (let f = 0; f < faceCount(m); f++) {
    let any = false;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1] && !any; c++) any = bsHas(sel.v, m.corners[c]);
    if (any) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) bsSet(v, m.corners[c]);
  }
  return flushFromVerts(m, v);
}

/** Shrinks by one ring: keeps vertices whose faces are all fully selected. */
export function shrink(m, sel) {
  const t = topology(m);
  const nv = vertexCount(m);
  const full = new Uint8Array(t.nf);
  for (let f = 0; f < t.nf; f++) {
    let all = true;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1] && all; c++) all = bsHas(sel.v, m.corners[c]);
    full[f] = all ? 1 : 0;
  }
  const v = bitset(nv);
  for (let i = 0; i < nv; i++) {
    if (!bsHas(sel.v, i)) continue;
    let keep = t.vOut[i + 1] > t.vOut[i];
    for (let k = t.vOut[i]; k < t.vOut[i + 1] && keep; k++) keep = full[t.cFace[t.vOutList[k]]] === 1;
    if (keep) bsSet(v, i);
  }
  return flushFromVerts(m, v);
}

/** Edge loops through the selected edges. */
export function loop(m, sel) {
  const t = topology(m);
  const out = new Set();
  for (const e of selectedEdges(m, sel)) for (const x of edgeLoop(m, t, e)) out.add(x);
  return selectEdges(m, [...out]);
}

/** Edge rings through the selected edges. */
export function ring(m, sel) {
  const t = topology(m);
  const out = new Set();
  for (const e of selectedEdges(m, sel)) for (const x of edgeRing(m, t, e)) out.add(x);
  return selectEdges(m, [...out]);
}

/** Everything connected to the selection. */
export function linked(m, sel) {
  const t = topology(m);
  const { comp } = faceComponents(m, t);
  const want = new Set();
  for (let f = 0; f < t.nf; f++) {
    let any = sel.f && bsHas(sel.f, f);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1] && !any; c++) any = sel.v && bsHas(sel.v, m.corners[c]);
    if (any) want.add(comp[f]);
  }
  const faces = [];
  for (let f = 0; f < t.nf; f++) if (want.has(comp[f])) faces.push(f);
  return selectFaces(m, faces);
}

export function byMaterial(m, mat) {
  const faces = [];
  for (let f = 0; f < faceCount(m); f++) if (m.faceMat[f] === mat) faces.push(f);
  return selectFaces(m, faces);
}

/** Faces whose normal is within `angle` degrees of `dir`. */
export function byNormal(m, dir, angle = 30) {
  const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const cos = Math.cos((angle * Math.PI) / 180);
  const n = [0, 0, 0];
  const faces = [];
  for (let f = 0; f < faceCount(m); f++) {
    faceNormalInto(m, f, n);
    const nl = Math.hypot(n[0], n[1], n[2]);
    if (nl > 0 && (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]) / (nl * l) >= cos - 1e-9) faces.push(f);
  }
  return selectFaces(m, faces);
}

/** Random selection of `ratio` of the elements of `mode`, deterministic for a seed. */
export function random(m, { seed = 1, ratio = 0.5, mode = "f" } = {}) {
  const r = rng(seed);
  if (mode === "f") {
    const faces = [];
    for (let f = 0; f < faceCount(m); f++) if (r() < ratio) faces.push(f);
    return selectFaces(m, faces);
  }
  if (mode === "e") {
    const t = topology(m);
    const edges = [];
    for (let e = 0; e < t.ne; e++) if (r() < ratio) edges.push(e);
    return selectEdges(m, edges);
  }
  const verts = [];
  for (let v = 0; v < vertexCount(m); v++) if (r() < ratio) verts.push(v);
  return selectVerts(m, verts);
}

/** Deselects every other face (by edge distance from the first selected face): nth, skip and offset as Blender. */
export function checkerDeselect(m, sel, { nth = 2, skip = 1, offset = 0 } = {}) {
  const t = topology(m);
  const faces = selectedFaces(m, sel);
  if (!faces.length) return sel;
  const inSel = faceMask(m, sel);
  const dist = new Int32Array(t.nf).fill(-1);
  const keep = [];
  for (const f0 of faces) {
    if (dist[f0] >= 0) continue;
    dist[f0] = 0;
    const queue = [f0];
    for (let qi = 0; qi < queue.length; qi++) {
      const f = queue[qi];
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        const tw = t.twin[c];
        if (tw < 0) continue;
        const g = t.cFace[tw];
        if (inSel[g] && dist[g] < 0) {
          dist[g] = dist[f] + 1;
          queue.push(g);
        }
      }
    }
  }
  for (const f of faces) if (((dist[f] + offset) % nth + nth) % nth < nth - skip) keep.push(f);
  return selectFaces(m, keep);
}

/** Edges whose dihedral angle is above `angle` degrees (and boundary edges when `boundary`). */
export function sharpEdges(m, angle = 30, { boundary = false } = {}) {
  const t = topology(m);
  const fn = new Float64Array(t.nf * 3);
  for (let f = 0; f < t.nf; f++) {
    faceNormalInto(m, f, fn, f * 3);
    const l = Math.hypot(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]) || 1;
    fn[f * 3] /= l;
    fn[f * 3 + 1] /= l;
    fn[f * 3 + 2] /= l;
  }
  const cos = Math.cos((angle * Math.PI) / 180);
  const edges = [];
  for (let e = 0; e < t.ne; e++) {
    const hes = edgeHalfEdges(t, e);
    if (hes.length === 1) {
      if (boundary) edges.push(e);
      continue;
    }
    if (hes.length !== 2) continue;
    const a = t.cFace[hes[0]] * 3;
    const b = t.cFace[hes[1]] * 3;
    if (fn[a] * fn[b] + fn[a + 1] * fn[b + 1] + fn[a + 2] * fn[b + 2] < cos) edges.push(e);
  }
  return selectEdges(m, edges);
}

/** Boundary edges. */
export function boundary(m) {
  const t = topology(m);
  const edges = [];
  for (let e = 0; e < t.ne; e++) if (t.edgeN[e] === 1) edges.push(e);
  return selectEdges(m, edges);
}

/** Non-manifold edges and vertices (and inconsistently oriented edges). */
export function nonManifold(m) {
  const t = topology(m);
  const edges = [];
  for (let e = 0; e < t.ne; e++) if (t.edgeN[e] > 2 || (t.edgeN[e] === 2 && t.twin[t.edgeC[e]] < 0)) edges.push(e);
  const s = selectEdges(m, edges);
  for (let v = 0; v < t.nv; v++) if (t.vOut[v + 1] > t.vOut[v] && !vertexFan(t, v)) bsSet(s.v, v);
  return s;
}
