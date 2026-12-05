// Dissolve: faces, edges, vertices and limited dissolve (by angle).

import { MeshBuilder, compactMesh, faceCount, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { edgeHalfEdges, topology } from "../halfedge.js";
import { faceSelection, result, selectedEdges, targetFaces, unitFaceNormals, vertSelection } from "./common.js";

/**
 * Merges each group of faces (group[f] >= 0) into one polygon when the group's border is a single loop; groups with
 * holes or pinched borders stay as they are. Vertices are kept (callers compact). Returns { mesh, merged }.
 */
export function dissolveGroups(m, group) {
  const t = topology(m);
  const nf = t.nf;
  const byGroup = new Map();
  for (let f = 0; f < nf; f++) {
    const g = group[f];
    if (g < 0) continue;
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(f);
  }
  const loops = new Map();
  for (const [g, faces] of byGroup) {
    if (faces.length < 2) continue;
    const bnd = [];
    for (const f of faces) {
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        const hs = edgeHalfEdges(t, t.cEdge[c]);
        const inside = hs.length === 2 && t.twin[c] >= 0 && group[t.cFace[t.twin[c]]] === g;
        if (!inside) bnd.push(c);
      }
    }
    if (bnd.length < 3) continue;
    const startAt = new Map();
    let ok = true;
    for (const c of bnd) {
      const v = m.corners[c];
      if (startAt.has(v)) ok = false;
      startAt.set(v, c);
    }
    if (!ok) continue;
    const loop = [];
    let c = bnd[0];
    while (loop.length <= bnd.length) {
      loop.push(c);
      const nx = startAt.get(m.corners[t.cNext[c]]);
      if (nx === undefined) {
        ok = false;
        break;
      }
      if (nx === bnd[0]) break;
      c = nx;
    }
    if (!ok || loop.length !== bnd.length) continue;
    loops.set(g, loop);
  }
  const b = new MeshBuilder(m);
  b.copyVertices();
  const emitted = new Set();
  const merged = [];
  for (let f = 0; f < nf; f++) {
    const g = group[f];
    if (g >= 0 && loops.has(g)) {
      if (emitted.has(g)) continue;
      emitted.add(g);
      b.beginFace(f);
      for (const c of loops.get(g)) b.corner(m.corners[c], c, c);
      merged.push(b.endFace());
      continue;
    }
    b.copyFace(f);
  }
  return { mesh: b.build(), merged };
}

/** Removes the given vertices from faces where they only join two edges (keeps faces with at least 3 corners). */
function removeValence2(m, verts) {
  const t = topology(m);
  const drop = new Uint8Array(vertexCount(m));
  for (const v of verts) {
    if (t.vEdge[v + 1] - t.vEdge[v] !== 2) continue;
    // every face using v must stay a polygon
    let ok = true;
    for (let i = t.vOut[v]; i < t.vOut[v + 1] && ok; i++) {
      const f = t.cFace[t.vOutList[i]];
      ok = m.faceStart[f + 1] - m.faceStart[f] > 3;
    }
    if (ok) drop[v] = 1;
  }
  const b = new MeshBuilder(m);
  b.copyVertices();
  for (let f = 0; f < t.nf; f++) {
    b.beginFace(f);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      if (drop[m.corners[c]]) continue;
      b.corner(m.corners[c], c, c);
    }
    b.endFace();
  }
  return b.build();
}

/** Merges each connected region of selected faces into one face. */
export function dissolveFaces(m, sel) {
  const t = topology(m);
  const mask = targetFaces(m, sel);
  const group = new Int32Array(t.nf).fill(-1);
  let g = 0;
  for (let f0 = 0; f0 < t.nf; f0++) {
    if (!mask[f0] || group[f0] >= 0) continue;
    const stack = [f0];
    group[f0] = g;
    while (stack.length) {
      const f = stack.pop();
      for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
        const tw = t.twin[c];
        if (tw < 0) continue;
        const h = t.cFace[tw];
        if (mask[h] && group[h] < 0) {
          group[h] = g;
          stack.push(h);
        }
      }
    }
    g++;
  }
  const r = dissolveGroups(m, group);
  const out = compactMesh(r.mesh);
  return result(out, faceSelection(out, r.merged.map((f) => f)));
}

function unionFaces(m, t, pairs) {
  const parent = new Int32Array(t.nf);
  for (let f = 0; f < t.nf; f++) parent[f] = f;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const touched = new Uint8Array(t.nf);
  for (const [a, b] of pairs) {
    const ra = find(a);
    const rb = find(b);
    touched[a] = touched[b] = 1;
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
  const group = new Int32Array(t.nf).fill(-1);
  for (let f = 0; f < t.nf; f++) if (touched[f]) group[f] = find(f);
  return group;
}

/** Removes the selected edges by merging the two faces of each (manifold edges only). */
export function dissolveEdges(m, sel, { dissolveVerts = true } = {}) {
  const t = topology(m);
  const pairs = [];
  const ends = [];
  for (const e of selectedEdges(m, sel)) {
    const c = t.edgeC[e];
    if (t.edgeN[e] !== 2 || t.twin[c] < 0) continue;
    const a = t.cFace[c];
    const b = t.cFace[t.twin[c]];
    if (a === b) continue;
    pairs.push([a, b]);
    ends.push(t.edgeV[e * 2], t.edgeV[e * 2 + 1]);
  }
  if (!pairs.length) return result(m, sel);
  const r = dissolveGroups(m, unionFaces(m, t, pairs));
  const mesh = dissolveVerts ? removeValence2(r.mesh, ends) : r.mesh;
  const out = compactMesh(mesh);
  return result(out, faceSelection(out, r.merged));
}

/** Removes the selected vertices: their faces merge into one; vertices joining only two edges drop out of faces. */
export function dissolveVertices(m, sel) {
  const t = topology(m);
  const nv = vertexCount(m);
  const pairs = [];
  const verts = [];
  for (let v = 0; v < nv; v++) {
    if (!sel?.v || !bsHas(sel.v, v)) continue;
    verts.push(v);
    const faces = [];
    for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) faces.push(t.cFace[t.vOutList[i]]);
    for (let i = 1; i < faces.length; i++) pairs.push([faces[0], faces[i]]);
  }
  if (!verts.length) return result(m, sel);
  const r = dissolveGroups(m, unionFaces(m, t, pairs));
  const out = compactMesh(removeValence2(r.mesh, verts));
  return result(out, faceSelection(out, r.merged));
}

/**
 * Limited dissolve: merges faces across edges flatter than `angle` degrees (selected edges, or all), skipping seams
 * and sharp edges when `delimit` includes them, then removes vertices left between two nearly straight edges.
 */
export function limitedDissolve(m, sel, { angle = 5, delimit = ["seam", "sharp"] } = {}) {
  const t = topology(m);
  const fn = unitFaceNormals(m);
  const cos = Math.cos((angle * Math.PI) / 180);
  let edges = selectedEdges(m, sel);
  if (!edges.length) edges = [...Array(t.ne).keys()];
  const pairs = [];
  for (const e of edges) {
    const c = t.edgeC[e];
    const tw = t.twin[c];
    if (t.edgeN[e] !== 2 || tw < 0) continue;
    if (delimit.includes("seam") && (m.seam[c] || m.seam[tw])) continue;
    if (delimit.includes("sharp") && (m.sharp[c] || m.sharp[tw])) continue;
    if (delimit.includes("material") && m.faceMat[t.cFace[c]] !== m.faceMat[t.cFace[tw]]) continue;
    const a = t.cFace[c] * 3;
    const b = t.cFace[tw] * 3;
    if (fn[a] * fn[b] + fn[a + 1] * fn[b + 1] + fn[a + 2] * fn[b + 2] >= cos - 1e-9 && t.cFace[c] !== t.cFace[tw]) pairs.push([t.cFace[c], t.cFace[tw]]);
  }
  const r = pairs.length ? dissolveGroups(m, unionFaces(m, t, pairs)) : { mesh: m, merged: [] };
  // straight valence-2 vertices
  const m2 = r.mesh;
  const t2 = topology(m2);
  const p = m2.positions;
  const straight = [];
  for (let v = 0; v < vertexCount(m2); v++) {
    if (t2.vEdge[v + 1] - t2.vEdge[v] !== 2) continue;
    const e1 = t2.vEdgeList[t2.vEdge[v]];
    const e2 = t2.vEdgeList[t2.vEdge[v] + 1];
    const a = t2.edgeV[e1 * 2] === v ? t2.edgeV[e1 * 2 + 1] : t2.edgeV[e1 * 2];
    const b = t2.edgeV[e2 * 2] === v ? t2.edgeV[e2 * 2 + 1] : t2.edgeV[e2 * 2];
    const u = [p[v * 3] - p[a * 3], p[v * 3 + 1] - p[a * 3 + 1], p[v * 3 + 2] - p[a * 3 + 2]];
    const w = [p[b * 3] - p[v * 3], p[b * 3 + 1] - p[v * 3 + 1], p[b * 3 + 2] - p[v * 3 + 2]];
    const d = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / ((Math.hypot(...u) * Math.hypot(...w)) || 1);
    if (d >= cos - 1e-9) straight.push(v);
  }
  const out = compactMesh(straight.length ? removeValence2(m2, straight) : m2);
  return result(out, faceSelection(out, r.merged.filter((f) => f < faceCount(out))));
}

export function dissolve(m, sel, params = {}) {
  const mode = params.mode || "faces";
  if (mode === "edges") return dissolveEdges(m, sel, params);
  if (mode === "vertices") return dissolveVertices(m, sel, params);
  if (mode === "limited") return limitedDissolve(m, sel, params);
  return dissolveFaces(m, sel, params);
}

export { vertSelection };
