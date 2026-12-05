// Separate, join, split and rip.

import { MeshBuilder, MeshError, concatMeshes, faceCount, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { faceComponents } from "../halfedge.js";
import { faceSelection, fanOrThrow, result, selectedEdges, targetFaces, topology, vertSelection } from "./common.js";
import { filterMesh } from "./delete.js";

function facesOnly(m, keepFace) {
  const keepVert = new Uint8Array(vertexCount(m));
  for (let f = 0; f < faceCount(m); f++) if (keepFace[f]) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) keepVert[m.corners[c]] = 1;
  return filterMesh(m, keepFace, keepVert);
}

/**
 * Separates geometry into parts. by "selected" (default): { mesh: the rest, parts: [selected faces] };
 * "material": one part per material slot; "loose": one part per connected piece. For "material" and "loose",
 * mesh is the first part and parts holds the others.
 */
export function separate(m, sel, { by = "selected" } = {}) {
  const nf = faceCount(m);
  if (by === "selected") {
    const mask = targetFaces(m, sel);
    const part = facesOnly(m, mask);
    const rest = facesOnly(m, mask.map((x) => (x ? 0 : 1)));
    return result(rest, vertSelection(rest, []), { parts: [part] });
  }
  let key;
  if (by === "material") key = (f) => m.faceMat[f];
  else if (by === "loose") {
    const { comp } = faceComponents(m);
    // join components that share a vertex
    const t = topology(m);
    const parent = Array.from({ length: Math.max(...comp, -1) + 1 }, (_, i) => i);
    const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    for (let v = 0; v < t.nv; v++) {
      let first = -1;
      for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) {
        const c = comp[t.cFace[t.vOutList[i]]];
        if (first < 0) first = c;
        else {
          const a = find(first);
          const b = find(c);
          if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
        }
      }
    }
    key = (f) => find(comp[f]);
  } else throw new MeshError(`Unknown separate mode "${by}"`);
  const keys = [];
  for (let f = 0; f < nf; f++) if (!keys.includes(key(f))) keys.push(key(f));
  const parts = keys.map((k) => facesOnly(m, Uint8Array.from({ length: nf }, (_, f) => (key(f) === k ? 1 : 0))));
  if (!parts.length) return result(m, sel, { parts: [] });
  return result(parts[0], vertSelection(parts[0], []), { parts: parts.slice(1) });
}

/** Joins other meshes into this one (params.meshes); the added faces are selected. */
export function join(m, sel, { meshes = [] } = {}) {
  const out = concatMeshes([m, ...meshes]);
  const faces = [];
  for (let f = faceCount(m); f < faceCount(out); f++) faces.push(f);
  return result(out, faceSelection(out, faces));
}

/** Detaches the selected faces from the rest: shared vertices are duplicated for the selected side. */
export function split(m, sel) {
  const mask = targetFaces(m, sel);
  const nv = vertexCount(m);
  const inSel = new Uint8Array(nv);
  const inRest = new Uint8Array(nv);
  for (let f = 0; f < faceCount(m); f++) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) (mask[f] ? inSel : inRest)[m.corners[c]] = 1;
  const b = new MeshBuilder(m);
  b.copyVertices();
  const map = new Uint32Array(nv);
  const p = m.positions;
  for (let v = 0; v < nv; v++) map[v] = inSel[v] && inRest[v] ? b.addVertex(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], v) : v;
  const faces = [];
  for (let f = 0; f < faceCount(m); f++) {
    if (mask[f]) faces.push(b.copyFace(f, map));
    else b.copyFace(f);
  }
  const out = b.build();
  return result(out, faceSelection(out, faces));
}

/**
 * Rips the selected edges open: around each vertex of a ripped edge the faces are split into wedges at ripped edges
 * and boundaries, and every wedge but the first gets its own copy of the vertex. Selected vertices without selected
 * edges are ripped into two halves of their fan. An interior edge whose ends touch no other ripped edge or boundary
 * cannot open (its ends would stay joined) and is left as it is.
 */
export function rip(m, sel) {
  const t = topology(m);
  const nv = vertexCount(m);
  const edges = selectedEdges(m, sel).filter((e) => t.edgeN[e] === 2);
  const isRip = new Uint8Array(t.ne);
  for (const e of edges) isRip[e] = 1;
  const onEdge = new Uint8Array(nv);
  for (const e of edges) onEdge[t.edgeV[e * 2]] = onEdge[t.edgeV[e * 2 + 1]] = 1;
  const cornerVert = Int32Array.from(m.corners);
  const b = new MeshBuilder(m);
  b.copyVertices();
  const p = m.positions;
  const dup = (v) => b.addVertex(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], v);
  const newVerts = [];
  for (let v = 0; v < nv; v++) {
    const viaEdge = onEdge[v] === 1;
    const viaVert = !viaEdge && sel?.v && bsHas(sel.v, v) && !edges.length;
    if (!viaEdge && !viaVert) continue;
    const fan = fanOrThrow(t, v, "Rip");
    const hes = fan.hes;
    const n = hes.length;
    if (n < 2) continue;
    const wedges = [];
    if (viaEdge) {
      // cut before face k when its out-edge (shared with face k-1) is ripped
      const cuts = [];
      for (let k = 0; k < n; k++) if ((fan.closed || k > 0) && isRip[t.cEdge[hes[k]]]) cuts.push(k);
      if (!cuts.length || (fan.closed && cuts.length < 2)) continue;
      if (fan.closed) {
        for (let i = 0; i < cuts.length; i++) {
          const w = [];
          const end = i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + n;
          for (let k = cuts[i]; k < end; k++) w.push(hes[k % n]);
          wedges.push(w);
        }
      } else {
        let prev = 0;
        for (const c of [...cuts, n]) {
          wedges.push(hes.slice(prev, c));
          prev = c;
        }
      }
    } else {
      const h = Math.floor(n / 2);
      wedges.push(hes.slice(0, h), hes.slice(h));
    }
    for (let i = 1; i < wedges.length; i++) {
      if (!wedges[i].length) continue;
      const nvx = dup(v);
      newVerts.push(nvx);
      for (const h of wedges[i]) cornerVert[h] = nvx;
    }
  }
  for (let f = 0; f < faceCount(m); f++) {
    b.beginFace(f);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) b.corner(cornerVert[c], c, c);
    b.endFace();
  }
  const out = b.build();
  return result(out, vertSelection(out, newVerts));
}
