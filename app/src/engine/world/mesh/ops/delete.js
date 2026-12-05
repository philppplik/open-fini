// Delete vertices, edges, faces or only faces.

import { MeshBuilder, faceCount, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { result, selectedEdges, targetFaces, topology, vertSelection } from "./common.js";

/** Keeps faces with keepFace[f] and vertices with keepVert[v] (faces using a dropped vertex are dropped too). */
export function filterMesh(m, keepFace, keepVert) {
  const nv = vertexCount(m);
  const b = new MeshBuilder(m);
  const map = new Int32Array(nv).fill(-1);
  const p = m.positions;
  for (let v = 0; v < nv; v++) if (keepVert[v]) map[v] = b.addVertex(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], v);
  for (let f = 0; f < faceCount(m); f++) {
    if (!keepFace[f]) continue;
    let ok = true;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1] && ok; c++) ok = map[m.corners[c]] >= 0;
    if (ok) b.copyFace(f, map);
  }
  return b.build();
}

function usage(m, keepFace) {
  const nv = vertexCount(m);
  const usedKept = new Uint8Array(nv);
  const usedAny = new Uint8Array(nv);
  for (let f = 0; f < faceCount(m); f++) {
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      usedAny[m.corners[c]] = 1;
      if (keepFace[f]) usedKept[m.corners[c]] = 1;
    }
  }
  return { usedKept, usedAny };
}

/** Deletes the selected vertices and every face using them. */
export function deleteVertices(m, sel) {
  const nv = vertexCount(m);
  const keepVert = new Uint8Array(nv).fill(1);
  for (let v = 0; v < nv; v++) if (sel?.v && bsHas(sel.v, v)) keepVert[v] = 0;
  const keepFace = new Uint8Array(faceCount(m)).fill(1);
  const out = filterMesh(m, keepFace, keepVert);
  return result(out, vertSelection(out, []));
}

/** Deletes the selected edges with their faces; vertices of those edges left without faces go too. */
export function deleteEdges(m, sel) {
  const t = topology(m);
  const edges = selectedEdges(m, sel);
  const nf = faceCount(m);
  const keepFace = new Uint8Array(nf).fill(1);
  const onEdge = new Uint8Array(vertexCount(m));
  for (const e of edges) {
    onEdge[t.edgeV[e * 2]] = onEdge[t.edgeV[e * 2 + 1]] = 1;
    for (let i = t.vOut[t.edgeV[e * 2]]; i < t.vOut[t.edgeV[e * 2] + 1]; i++) {
      const h = t.vOutList[i];
      if (t.cEdge[h] === e || t.cEdge[t.cPrev[h]] === e) keepFace[t.cFace[h]] = 0;
    }
  }
  const { usedKept } = usage(m, keepFace);
  const keepVert = new Uint8Array(vertexCount(m)).fill(1);
  for (let v = 0; v < keepVert.length; v++) if (onEdge[v] && !usedKept[v]) keepVert[v] = 0;
  const out = filterMesh(m, keepFace, keepVert);
  return result(out, vertSelection(out, []));
}

/**
 * Deletes the selected faces. With `only` the vertices and edges stay (loose vertices are kept); otherwise
 * vertices used only by the deleted faces go too.
 */
export function deleteFaces(m, sel, { only = false } = {}) {
  const mask = targetFaces(m, sel);
  const keepFace = mask.map((x) => (x ? 0 : 1));
  const keepVert = new Uint8Array(vertexCount(m)).fill(1);
  if (!only) {
    const { usedKept } = usage(m, keepFace);
    const inDeleted = new Uint8Array(vertexCount(m));
    for (let f = 0; f < mask.length; f++) if (mask[f]) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) inDeleted[m.corners[c]] = 1;
    for (let v = 0; v < keepVert.length; v++) if (inDeleted[v] && !usedKept[v]) keepVert[v] = 0;
  }
  const out = filterMesh(m, keepFace, keepVert);
  return result(out, vertSelection(out, []));
}

/** Dispatcher: mode "vertices" | "edges" | "faces" | "only-faces". */
export function deleteGeometry(m, sel, { mode = "faces" } = {}) {
  if (mode === "vertices") return deleteVertices(m, sel);
  if (mode === "edges") return deleteEdges(m, sel);
  return deleteFaces(m, sel, { only: mode === "only-faces" });
}
