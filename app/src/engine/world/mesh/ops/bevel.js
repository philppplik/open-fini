// Bevel of edges (amount, segments, profile, clamp overlap) and of vertices.
//
// Edge bevel: every beveled edge becomes a strip of `segments` quads. At each end vertex the faces around it are
// split into sectors between consecutive beveled edges; the corner of a face next to a beveled edge moves onto the
// face's other edge (or, between two beveled edges, to the crossing of the two offset lines); the hole left around
// the vertex is closed by one polygon, or merged into the single face in between for the common "edge ends at a
// corner of three faces" case. Beveled edges must be manifold (two faces, consistent orientation) and their end
// vertices manifold; boundary edges in the selection are skipped.

import { MeshBuilder, MeshError, faceCount, vertexCount } from "../mesh.js";
import { compactMesh } from "../mesh.js";
import { fanOrThrow, faceSelection, result, selectedEdges, topology, vertSelection } from "./common.js";
import { requireManifoldEdges } from "../halfedge.js";
import { bsHas } from "../select.js";

const sub = (p, a, b) => [p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);

/** Superellipse profile exponent from Blender's 0..1 profile (0.5 = circle, 0.25 ~ chamfer, 1 = sharp). */
function profileExponent(pr) {
  const p = Math.min(0.999, Math.max(0, pr));
  return p <= 0.5 ? 1 + 2 * p : 1 / (1 - p);
}

/**
 * Bevels the selected edges. params: amount (offset width), segments, profile (0..1), clamp (limit the width so
 * offsets do not cross).
 */
export function bevelEdges(m, sel, { amount = 0.1, segments = 1, profile = 0.5, clamp = true } = {}) {
  const t = topology(m);
  const segs = Math.max(1, Math.min(64, segments | 0));
  const all = selectedEdges(m, sel);
  const edges = all.filter((e) => t.edgeN[e] >= 2);
  if (!edges.length || amount <= 0) return result(m, sel);
  requireManifoldEdges(m, t, edges, "Bevel");
  const nv = vertexCount(m);
  const p = m.positions;
  const bev = new Uint8Array(t.ne);
  for (const e of edges) bev[e] = 1;
  const isBevV = new Uint8Array(nv);
  for (const e of edges) isBevV[t.edgeV[e * 2]] = isBevV[t.edgeV[e * 2 + 1]] = 1;
  const verts = [];
  for (let v = 0; v < nv; v++) if (isBevV[v]) verts.push(v);
  // plan per vertex: fan, sectors and slide requests
  const plans = verts.map((v) => planVertex(m, t, v, bev));
  // clamp: slides scale linearly with the width; keep every slide under half its edge
  let w = amount;
  if (clamp) {
    let k = Infinity;
    for (const pl of plans) for (const s of pl.slides) k = Math.min(k, s.limit / s.perUnit);
    if (k < w) w = k;
  }
  const b = new MeshBuilder(m, { vertices: nv + plans.length * 4 + edges.length * (segs + 1) * 2, faces: faceCount(m) + edges.length * segs + plans.length, corners: m.corners.length * 2 });
  b.copyVertices();
  // replacement lists per corner: arrays of items { v, kind, ... } in polygon order
  const rep = new Map();
  // the point of a fan face next to a beveled edge, per corner
  const pointOf = new Map();
  const profiles = new Map(); // key v * edges + edge -> vertex ids [0..segs] from F_{k-1} side to F_k side
  const patches = [];
  for (const pl of plans) buildVertex(m, t, b, pl, w, segs, profile, rep, pointOf, profiles, patches);
  // faces
  const out = [];
  for (let f = 0; f < t.nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    let touched = false;
    for (let c = s; c < e && !touched; c++) touched = isBevV[m.corners[c]] === 1;
    if (!touched) {
      out.push(b.copyFace(f));
      continue;
    }
    b.beginFace(f);
    for (let c = s; c < e; c++) {
      const list = rep.get(c);
      if (!list) {
        b.corner(m.corners[c], c, c);
        continue;
      }
      for (let i = 0; i < list.length; i++) emitItem(b, list[i], i === list.length - 1 ? c : -1);
    }
    out.push(b.endFace());
  }
  // strips
  const strips = [];
  for (const e of edges) {
    const h1 = t.edgeC[e];
    const h2 = t.twin[h1];
    const a = m.corners[h1];
    const bb = m.corners[h2];
    const profA = profiles.get(a * t.ne + e); // F2 side -> F1 side at a
    const profB = profiles.get(bb * t.ne + e); // F1 side -> F2 side at b
    const f1 = t.cFace[h1];
    const n1 = t.cNext[h1]; // corner of F1 at b
    const n2 = t.cNext[h2]; // corner of F2 at a
    for (let i = 0; i < segs; i++) {
      const f = i / segs;
      const g = (i + 1) / segs;
      b.beginFace(f1);
      // r_i (at b, F1 -> F2), q_i (at a, F1 -> F2) = profA[segs - i]
      b.cornerLerp(profB[i], n1, h2, f, -1);
      b.cornerLerp(profA[segs - i], h1, n2, f, -1);
      b.cornerLerp(profA[segs - i - 1], h1, n2, g, -1);
      b.cornerLerp(profB[i + 1], n1, h2, g, -1);
      strips.push(b.endFace());
    }
  }
  for (const pt of patches) {
    b.beginFace(pt.face);
    for (const it of pt.items) emitItem(b, it, -1);
    b.endFace();
  }
  let mesh = b.build();
  mesh = compactMesh(mesh);
  return result(mesh, faceSelection(mesh, strips.filter((f) => f >= 0)));
}

function emitItem(b, it, ec) {
  if (it.kind === "copy") b.corner(it.v, it.c, ec);
  else if (it.kind === "lerp") b.cornerLerp(it.v, it.a, it.b, it.t, ec);
  else b.cornerWeighted(it.v, it.srcs, it.ws, ec);
}

function planVertex(m, t, v, bev) {
  const fan = fanOrThrow(t, v, "Bevel");
  const hes = fan.hes;
  const n = hes.length;
  const p = m.positions;
  // edges around: E_k = edge of hes[k] (out-edge of F_k); for an open fan E_n is the in-edge of F_{n-1}
  const E = hes.map((h) => t.cEdge[h]);
  if (!fan.closed) E.push(t.cEdge[t.cPrev[hes[n - 1]]]);
  const faceInfo = hes.map((h) => {
    const pv = m.corners[t.cPrev[h]];
    const nx = m.corners[t.cNext[h]];
    const din = sub(p, pv, v);
    const dout = sub(p, nx, v);
    const lin = len(din);
    const lout = len(dout);
    const ui = lin > 1e-20 ? din.map((x) => x / lin) : [0, 0, 0];
    const uo = lout > 1e-20 ? dout.map((x) => x / lout) : [0, 0, 0];
    const cr = [ui[1] * uo[2] - ui[2] * uo[1], ui[2] * uo[0] - ui[0] * uo[2], ui[0] * uo[1] - ui[1] * uo[0]];
    const sin = Math.max(0.05, len(cr));
    return { h, ui, uo, lin, lout, sin };
  });
  const bevIdx = [];
  for (let k = 0; k < n; k++) if (bev[E[k]]) bevIdx.push(k);
  // sectors: runs of faces between beveled edges
  const sectors = [];
  if (fan.closed) {
    for (let i = 0; i < bevIdx.length; i++) {
      const s = bevIdx[i];
      const e = i + 1 < bevIdx.length ? bevIdx[i + 1] : bevIdx[0] + n;
      const faces = [];
      for (let k = s; k < e; k++) faces.push(k % n);
      sectors.push({ faces, open: null, endEdge: e % n });
    }
  } else {
    let prev = 0;
    const cuts = [...bevIdx, n];
    let first = true;
    for (const c of cuts) {
      const faces = [];
      for (let k = prev; k < c; k++) faces.push(k);
      if (faces.length) sectors.push({ faces, open: first ? "start" : c === n ? "end" : null, endEdge: c < n ? c : -1 });
      else if (c < n && first) sectors.push({ faces: [], open: "start", endEdge: c });
      first = false;
      prev = c;
    }
  }
  // slides for clamping: amount per unit width and the allowed limit
  const slides = [];
  for (const sec of sectors) {
    const fs = sec.faces;
    if (!fs.length) continue;
    const startBev = sec.open !== "start";
    const endBev = sec.open !== "end";
    if (fs.length === 1 && startBev && endBev) {
      const fi = faceInfo[fs[0]];
      slides.push({ perUnit: 1 / fi.sin, limit: Math.min(fi.lin, fi.lout) * 0.5 });
    } else {
      if (startBev) {
        const fi = faceInfo[fs[0]];
        slides.push({ perUnit: 1 / fi.sin, limit: fi.lin * 0.5 });
      }
      if (endBev) {
        const fi = faceInfo[fs[fs.length - 1]];
        slides.push({ perUnit: 1 / fi.sin, limit: fi.lout * 0.5 });
      }
    }
  }
  return { v, fan, hes, n, E, faceInfo, sectors, bevIdx, slides };
}

function buildVertex(m, t, b, pl, w, segs, profile, rep, pointOf, profiles, patches) {
  const { v, hes, n, E, faceInfo, sectors, fan } = pl;
  const p = m.positions;
  const P = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
  const mk = (x, y, z) => b.addVertex(x, y, z, v);
  const keepV = { v, kind: "copy" };
  const pointAlong = (fi, onIn, s) => {
    const u = onIn ? fi.ui : fi.uo;
    return [P[0] + u[0] * s, P[1] + u[1] * s, P[2] + u[2] * s];
  };
  // sector point lists in fan order, and corner replacements
  const lists = [];
  const single = fan.closed && sectors.length === 1;
  for (const sec of sectors) {
    const fs = sec.faces;
    const k = fs.length;
    const startBev = sec.open !== "start";
    const endBev = sec.open !== "end";
    if (!k) {
      lists.push({ sec, pts: [] });
      continue;
    }
    if (k === 1 && startBev && endBev) {
      const fi = faceInfo[fs[0]];
      const s = w / fi.sin;
      const c = fi.h;
      const pos = [P[0] + (fi.ui[0] + fi.uo[0]) * s, P[1] + (fi.ui[1] + fi.uo[1]) * s, P[2] + (fi.ui[2] + fi.uo[2]) * s];
      const id = mk(...pos);
      const fa = fi.lin > 1e-20 ? s / fi.lin : 0;
      const fb = fi.lout > 1e-20 ? s / fi.lout : 0;
      const it = { v: id, kind: "w", srcs: [c, t.cPrev[c], t.cNext[c]], ws: [1 - fa - fb, fa, fb] };
      rep.set(c, [it]);
      pointOf.set(c, it);
      lists.push({ sec, pts: [it] });
      continue;
    }
    // A: first face slides along its in-edge (its out-edge is beveled); B: last face slides along its out-edge
    let A = null;
    let B = null;
    if (startBev) {
      const fi = faceInfo[fs[0]];
      const s = w / fi.sin;
      A = { v: -1, kind: "lerp", a: fi.h, b: t.cPrev[fi.h], t: fi.lin > 1e-20 ? Math.min(1, s / fi.lin) : 0, pos: pointAlong(fi, true, s) };
    }
    if (endBev) {
      const fi = faceInfo[fs[k - 1]];
      const s = w / fi.sin;
      B = { v: -1, kind: "lerp", a: fi.h, b: t.cNext[fi.h], t: fi.lout > 1e-20 ? Math.min(1, s / fi.lout) : 0, pos: pointAlong(fi, false, s) };
    }
    if (A && B && k === 2) {
      // both on the shared edge: one point
      const pos = [(A.pos[0] + B.pos[0]) / 2, (A.pos[1] + B.pos[1]) / 2, (A.pos[2] + B.pos[2]) / 2];
      const id = mk(...pos);
      const itA = { ...A, v: id };
      const itB = { ...B, v: id };
      rep.set(faceInfo[fs[0]].h, [itA]);
      rep.set(faceInfo[fs[1]].h, [itB]);
      pointOf.set(faceInfo[fs[0]].h, itA);
      pointOf.set(faceInfo[fs[1]].h, itB);
      lists.push({ sec, pts: [itA] });
      continue;
    }
    if (A) {
      A.v = mk(...A.pos);
      rep.set(faceInfo[fs[0]].h, [A]);
      pointOf.set(faceInfo[fs[0]].h, A);
    }
    if (B) {
      B.v = mk(...B.pos);
      rep.set(faceInfo[fs[k - 1]].h, [B]);
      pointOf.set(faceInfo[fs[k - 1]].h, B);
    }
    if (single && k === 3) {
      // merged into the middle face later (needs the profile)
      lists.push({ sec, pts: [A, B], merge: faceInfo[fs[1]].h });
      continue;
    }
    // middle faces keep v; the neighbors of A and B get the slid point on their shared edge
    const pts = [];
    if (A) {
      pts.push(A);
      if (k >= 2) {
        const h = faceInfo[fs[1]].h;
        const prev = rep.get(h);
        rep.set(h, prev ? [...prev, { ...A, kind: "lerp", a: h, b: t.cNext[h], t: A.t }] : [{ ...keepV, c: h }, { ...A, kind: "lerp", a: h, b: t.cNext[h], t: A.t }]);
      }
    }
    // v stays in the hole when faces of this sector keep it (open sectors of 2+, closed sectors of 3+ faces)
    if (k >= 2) pts.push({ ...keepV, c: faceInfo[fs[A ? 1 : 0]].h });
    if (B) {
      if (k >= 2) {
        const h = faceInfo[fs[k - 2]].h;
        const prev = rep.get(h);
        const bItem = { ...B, kind: "lerp", a: h, b: t.cPrev[h], t: B.t };
        if (prev && prev.length === 2 && prev[0].kind === "copy" && prev[0].v === v) rep.set(h, [bItem, ...prev]);
        else rep.set(h, [bItem, { ...keepV, c: h }]);
      }
      pts.push(B);
    }
    lists.push({ sec, pts });
  }
  // profiles across beveled edges: from P(F_{k-1}) to P(F_k)
  const q = profileExponent(profile);
  const profOf = (k) => {
    const e = E[k];
    const key = v * t.ne + e;
    if (profiles.has(key)) return profiles.get(key);
    const cur = pointOf.get(hes[k]);
    const prv = pointOf.get(hes[(k - 1 + n) % n]);
    const ids = [prv.v];
    const S = vpos(b, prv.v);
    const En = vpos(b, cur.v);
    const O = [S[0] + En[0] - P[0], S[1] + En[1] - P[1], S[2] + En[2] - P[2]];
    for (let i = 1; i < segs; i++) {
      const th = ((Math.PI / 2) * i) / segs;
      const x = Math.cos(th) ** (2 / q);
      const y = Math.sin(th) ** (2 / q);
      ids.push(mk(O[0] + (P[0] - S[0]) * y + (P[0] - En[0]) * x, O[1] + (P[1] - S[1]) * y + (P[1] - En[1]) * x, O[2] + (P[2] - S[2]) * y + (P[2] - En[2]) * x));
    }
    ids.push(cur.v);
    profiles.set(key, ids);
    return ids;
  };
  // hole polygon in fan order
  const items = [];
  const profItems = (k) => {
    const ids = profOf(k);
    const prv = pointOf.get(hes[(k - 1 + n) % n]);
    const cur = pointOf.get(hes[k]);
    const out = [];
    for (let i = 1; i < segs; i++) out.push({ v: ids[i], kind: "lerp", a: prv.kind === "copy" ? prv.c : srcCorner(prv), b: srcCorner(cur), t: i / segs });
    return out;
  };
  for (const L of lists) {
    if (L.merge !== undefined) {
      // single beveled edge ending at a vertex with three faces: the middle face takes B, the profile, A
      const [A, B] = L.pts;
      const k = L.sec.endEdge;
      const h = L.merge;
      const prof = profItems(k).map((it) => ({ ...it, kind: "copy", c: h }));
      rep.set(h, [{ ...B, kind: "lerp", a: h, b: t.cPrev[h], t: B.t }, ...prof, { ...A, kind: "lerp", a: h, b: t.cNext[h], t: A.t }]);
      return;
    }
    items.push(...L.pts);
    if (L.sec.endEdge >= 0 && (fan.closed || L.sec.open !== "end")) items.push(...profItems(L.sec.endEdge));
  }
  // drop consecutive duplicates (cyclic)
  const poly = [];
  for (const it of items) if (!poly.length || poly[poly.length - 1].v !== it.v) poly.push(it);
  while (poly.length > 1 && poly[0].v === poly[poly.length - 1].v) poly.pop();
  // v kept by several sectors pinches the hole: split it at every occurrence of v
  const h0 = hes[0];
  const pieces = [];
  const first = poly.findIndex((it) => it.v === v);
  if (first < 0) pieces.push(poly);
  else {
    const rot = [...poly.slice(first), ...poly.slice(0, first)];
    let cur = [];
    for (const it of rot) {
      if (it.v === v && cur.length) {
        pieces.push(cur);
        cur = [];
      }
      cur.push(it);
    }
    pieces.push(cur);
  }
  for (const piece of pieces) if (piece.length >= 3) patches.push({ face: t.cFace[h0], items: piece.map((it) => ({ v: it.v, kind: "copy", c: h0 })) });
  // profiles for beveled edges at this vertex must exist even when the hole needs no polygon
  for (const k of pl.bevIdx) profOf(k);
}

function srcCorner(it) {
  return it.kind === "copy" ? it.c : it.a ?? it.srcs?.[0];
}

function vpos(b, v) {
  return [b.pos[v * 3], b.pos[v * 3 + 1], b.pos[v * 3 + 2]];
}

/** Bevels the selected vertices: each corner is cut at `amount` along its edges and the hole closed by a polygon. */
export function bevelVertices(m, sel, { amount = 0.1, clamp = true } = {}) {
  const t = topology(m);
  const nv = vertexCount(m);
  const p = m.positions;
  const verts = [];
  for (let v = 0; v < nv; v++) if (sel?.v && bsHas(sel.v, v) && t.vOut[v + 1] > t.vOut[v]) verts.push(v);
  if (!verts.length || amount <= 0) return result(m, sel);
  const isSel = new Uint8Array(nv);
  for (const v of verts) isSel[v] = 1;
  let w = amount;
  if (clamp) {
    for (const v of verts) {
      for (let i = t.vEdge[v]; i < t.vEdge[v + 1]; i++) {
        const e = t.vEdgeList[i];
        const o = t.edgeV[e * 2] === v ? t.edgeV[e * 2 + 1] : t.edgeV[e * 2];
        const L = len(sub(p, o, v));
        w = Math.min(w, isSel[o] ? L * 0.5 : L * 0.98);
      }
    }
  }
  const b = new MeshBuilder(m, { vertices: nv + verts.length * 8 });
  b.copyVertices();
  const rep = new Map();
  const patches = [];
  for (const v of verts) {
    const fan = fanOrThrow(t, v, "Vertex bevel");
    const hes = fan.hes;
    const n = hes.length;
    // point on every edge around v: E_k = out-edge of F_k; open fans add the in-edge of the last face
    const pts = [];
    const along = (h, other) => {
      const o = m.corners[other];
      const d = sub(p, o, v);
      const L = len(d) || 1;
      const s = Math.min(w, L);
      return { v: b.addVertex(p[v * 3] + (d[0] / L) * s, p[v * 3 + 1] + (d[1] / L) * s, p[v * 3 + 2] + (d[2] / L) * s, v), t: s / L };
    };
    for (let k = 0; k < n; k++) pts.push(along(hes[k], t.cNext[hes[k]]));
    if (!fan.closed) pts.push(along(hes[n - 1], t.cPrev[hes[n - 1]]));
    for (let k = 0; k < n; k++) {
      const h = hes[k];
      const inP = fan.closed ? pts[(k + 1) % n] : pts[k + 1];
      const outP = pts[k];
      rep.set(h, [
        { v: inP.v, kind: "lerp", a: h, b: t.cPrev[h], t: inP.t },
        { v: outP.v, kind: "lerp", a: h, b: t.cNext[h], t: outP.t },
      ]);
    }
    if (pts.length >= 3) patches.push({ face: t.cFace[hes[0]], items: pts.map((x) => ({ v: x.v, kind: "copy", c: hes[0] })) });
  }
  for (let f = 0; f < t.nf; f++) {
    b.beginFace(f);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const list = rep.get(c);
      if (!list) b.corner(m.corners[c], c, c);
      else for (let i = 0; i < list.length; i++) emitItem(b, list[i], i === list.length - 1 ? c : -1);
    }
    b.endFace();
  }
  const newFaces = [];
  for (const pt of patches) {
    b.beginFace(pt.face);
    for (const it of pt.items) emitItem(b, it, -1);
    newFaces.push(b.endFace());
  }
  const mesh = compactMesh(b.build());
  return result(mesh, newFaces.length ? faceSelection(mesh, newFaces.filter((f) => f >= 0)) : vertSelection(mesh, []));
}

export function bevel(m, sel, params = {}) {
  if (params.vertices) return bevelVertices(m, sel, params);
  return bevelEdges(m, sel, params);
}

export { MeshError };
