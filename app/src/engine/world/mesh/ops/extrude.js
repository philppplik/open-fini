// Extrude: region (with an offset or along normals), individual faces, edges and vertices.

import { MeshBuilder, faceCount, faceNormalInto, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { faceComponents } from "../halfedge.js";
import { faceSelection, regionBoundary, result, selectedEdges, targetFaces, topology, unitFaceNormals, vertSelection } from "./common.js";

/**
 * Shared core of region extrude, inset and solidify-like operations: duplicates the vertices on the boundary of the
 * face region (and vertices shared with faces outside it), rewires the region to the copies, adds one quad per
 * boundary edge and places region vertices with `place(v, isCopy, out)` (out receives x, y, z).
 * Returns { mesh, top } (indices of the region faces in the result, in order).
 */
export function regionExtrude(m, mask, place, { sides = true } = {}) {
  const t = topology(m);
  const nv = vertexCount(m);
  const nf = faceCount(m);
  const boundary = regionBoundary(m, t, mask);
  // vertices of the region, and those that must be split
  const inRegion = new Uint8Array(nv);
  const outside = new Uint8Array(nv);
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    const tgt = mask[f] ? inRegion : outside;
    for (let c = s; c < e; c++) tgt[m.corners[c]] = 1;
  }
  const split = new Uint8Array(nv);
  for (const c of boundary) {
    split[m.corners[c]] = 1;
    split[m.corners[t.cNext[c]]] = 1;
  }
  for (let v = 0; v < nv; v++) if (inRegion[v] && outside[v]) split[v] = 1;
  const b = new MeshBuilder(m, { vertices: nv + boundary.length + 8, faces: nf + boundary.length, corners: m.corners.length + boundary.length * 4 });
  b.copyVertices();
  const xyz = [0, 0, 0];
  // regions touching only at a vertex get one copy each (edge-connected pieces of the mask)
  const { comp } = faceComponents(m, t, (f) => mask[f] === 1);
  const copies = new Map();
  const moved = new Uint8Array(nv);
  const vOf = (v, f) => {
    if (!split[v]) {
      if (!moved[v]) {
        moved[v] = 1;
        place(v, false, xyz);
        b.setPosition(v, xyz[0], xyz[1], xyz[2]);
      }
      return v;
    }
    const key = v * 4294967296 + comp[f];
    let id = copies.get(key);
    if (id === undefined) {
      place(v, true, xyz);
      id = b.addVertex(xyz[0], xyz[1], xyz[2], v);
      copies.set(key, id);
    }
    return id;
  };
  // region corners: new vertex per corner (written into the copied faces after build, faces keep their order)
  const cornerV = new Int32Array(m.corners.length).fill(-1);
  const top = [];
  for (let f = 0; f < nf; f++) {
    if (!mask[f]) continue;
    top.push(f);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) cornerV[c] = vOf(m.corners[c], f);
  }
  for (let f = 0; f < nf; f++) b.copyFace(f);
  if (sides) {
    for (const c of boundary) {
      const f = t.cFace[c];
      const n = t.cNext[c];
      const a = m.corners[c];
      const bb = m.corners[n];
      b.beginFace(f);
      b.corner(a, c, c);
      b.corner(bb, n, -1);
      b.corner(vOf(bb, f), n, -1);
      b.corner(vOf(a, f), c, -1);
      b.endFace();
    }
  }
  const mesh = b.build();
  for (let c = 0; c < cornerV.length; c++) if (cornerV[c] >= 0) mesh.corners[c] = cornerV[c];
  return { mesh, top, boundary };
}

/** Vertex normals averaged over the faces of a mask (area weighted), Float64Array(3 * vertices). */
export function regionVertexNormals(m, mask) {
  const nv = vertexCount(m);
  const acc = new Float64Array(nv * 3);
  const n = [0, 0, 0];
  for (let f = 0; f < faceCount(m); f++) {
    if (!mask[f]) continue;
    faceNormalInto(m, f, n);
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) {
      const v = m.corners[c] * 3;
      acc[v] += n[0];
      acc[v + 1] += n[1];
      acc[v + 2] += n[2];
    }
  }
  for (let v = 0; v < nv; v++) {
    const l = Math.hypot(acc[v * 3], acc[v * 3 + 1], acc[v * 3 + 2]);
    if (l > 1e-30) {
      acc[v * 3] /= l;
      acc[v * 3 + 1] /= l;
      acc[v * 3 + 2] /= l;
    }
  }
  return acc;
}

/** Average normal of a face region (area weighted), unit. */
export function regionNormal(m, mask) {
  const n = [0, 0, 0];
  const tmp = [0, 0, 0];
  for (let f = 0; f < faceCount(m); f++) {
    if (!mask[f]) continue;
    faceNormalInto(m, f, tmp);
    n[0] += tmp[0];
    n[1] += tmp[1];
    n[2] += tmp[2];
  }
  const l = Math.hypot(n[0], n[1], n[2]);
  return l > 1e-12 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 1];
}

/**
 * Extrudes the selected face region. params: distance (along the region normal), offset ([x, y, z], overrides the
 * normal), alongNormals (move each vertex along its own normal: "extrude along normals"), transform (function
 * (x, y, z) -> [x, y, z], used by spin).
 */
export function extrudeRegion(m, sel, { distance = 0, offset = null, alongNormals = false, transform = null } = {}) {
  const mask = targetFaces(m, sel);
  if (!mask.some(Boolean)) return result(m, sel);
  const p = m.positions;
  let place;
  if (transform) {
    place = (v, _s, out) => {
      const r = transform(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
      out[0] = r[0];
      out[1] = r[1];
      out[2] = r[2];
    };
  } else if (alongNormals) {
    const vn = regionVertexNormals(m, mask);
    place = (v, _s, out) => {
      out[0] = p[v * 3] + vn[v * 3] * distance;
      out[1] = p[v * 3 + 1] + vn[v * 3 + 1] * distance;
      out[2] = p[v * 3 + 2] + vn[v * 3 + 2] * distance;
    };
  } else {
    const d = offset || regionNormal(m, mask).map((x) => x * distance);
    place = (v, _s, out) => {
      out[0] = p[v * 3] + d[0];
      out[1] = p[v * 3 + 1] + d[1];
      out[2] = p[v * 3 + 2] + d[2];
    };
  }
  const r = regionExtrude(m, mask, place);
  return result(r.mesh, faceSelection(r.mesh, r.top));
}

/** Extrudes every selected face on its own along its normal by `distance`. */
export function extrudeIndividual(m, sel, { distance = 0 } = {}) {
  const mask = targetFaces(m, sel);
  if (!mask.some(Boolean)) return result(m, sel);
  const nf = faceCount(m);
  const fn = unitFaceNormals(m, mask);
  const p = m.positions;
  let extra = 0;
  for (let f = 0; f < nf; f++) if (mask[f]) extra += m.faceStart[f + 1] - m.faceStart[f];
  const b = new MeshBuilder(m, { vertices: vertexCount(m) + extra, faces: nf + extra, corners: m.corners.length + extra * 4 });
  b.copyVertices();
  const top = [];
  const ids = [];
  for (let f = 0; f < nf; f++) {
    if (!mask[f]) {
      b.copyFace(f);
      continue;
    }
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    ids.length = 0;
    for (let c = s; c < e; c++) {
      const v = m.corners[c];
      ids.push(b.addVertex(p[v * 3] + fn[f * 3] * distance, p[v * 3 + 1] + fn[f * 3 + 1] * distance, p[v * 3 + 2] + fn[f * 3 + 2] * distance, v));
    }
    b.beginFace(f);
    for (let c = s; c < e; c++) b.corner(ids[c - s], c, c);
    top.push(b.endFace());
    for (let c = s; c < e; c++) {
      const n = c + 1 < e ? c + 1 : s;
      b.beginFace(f);
      b.corner(m.corners[c], c, c);
      b.corner(m.corners[n], n, -1);
      b.corner(ids[n - s], n, -1);
      b.corner(ids[c - s], c, -1);
      b.endFace();
    }
  }
  const out = b.build();
  return result(out, faceSelection(out, top));
}

/**
 * Extrudes the selected edges into quads. params: offset ([x, y, z]); without it each new vertex moves by
 * `distance` outward in the plane of the adjacent face (boundary edges grow the surface).
 */
export function extrudeEdges(m, sel, { offset = null, distance = 0 } = {}) {
  const t = topology(m);
  const edges = selectedEdges(m, sel);
  if (!edges.length) return result(m, sel);
  const nv = vertexCount(m);
  const p = m.positions;
  const fn = unitFaceNormals(m);
  // per-vertex outward direction (sum of in-plane outward normals of the selected edges)
  const dir = new Float64Array(nv * 3);
  const used = new Uint8Array(nv);
  for (const e of edges) {
    const c = t.edgeC[e];
    const a = m.corners[c];
    const bb = m.corners[t.cNext[c]];
    used[a] = used[bb] = 1;
    const f = t.cFace[c];
    const ex = p[bb * 3] - p[a * 3];
    const ey = p[bb * 3 + 1] - p[a * 3 + 1];
    const ez = p[bb * 3 + 2] - p[a * 3 + 2];
    // outward = edge x normal
    const nx = fn[f * 3];
    const ny = fn[f * 3 + 1];
    const nz = fn[f * 3 + 2];
    const ox = ey * nz - ez * ny;
    const oy = ez * nx - ex * nz;
    const oz = ex * ny - ey * nx;
    const l = Math.hypot(ox, oy, oz) || 1;
    for (const v of [a, bb]) {
      dir[v * 3] += ox / l;
      dir[v * 3 + 1] += oy / l;
      dir[v * 3 + 2] += oz / l;
    }
  }
  const b = new MeshBuilder(m, { vertices: nv + edges.length * 2, faces: faceCount(m) + edges.length, corners: m.corners.length + edges.length * 4 });
  b.copyVertices();
  const nmap = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    if (!used[v]) continue;
    let d;
    if (offset) d = offset;
    else {
      const l = Math.hypot(dir[v * 3], dir[v * 3 + 1], dir[v * 3 + 2]) || 1;
      d = [(dir[v * 3] / l) * distance, (dir[v * 3 + 1] / l) * distance, (dir[v * 3 + 2] / l) * distance];
    }
    nmap[v] = b.addVertex(p[v * 3] + d[0], p[v * 3 + 1] + d[1], p[v * 3 + 2] + d[2], v);
  }
  for (let f = 0; f < faceCount(m); f++) b.copyFace(f);
  const newVerts = [];
  for (let v = 0; v < nv; v++) if (nmap[v] >= 0) newVerts.push(nmap[v]);
  for (const e of edges) {
    const c = t.edgeC[e];
    const n = t.cNext[c];
    const a = m.corners[c];
    const bb = m.corners[n];
    b.beginFace(t.cFace[c]);
    b.corner(bb, n, c);
    b.corner(a, c, -1);
    b.corner(nmap[a], c, -1);
    b.corner(nmap[bb], n, -1);
    b.endFace();
  }
  const out = b.build();
  return result(out, vertSelection(out, newVerts));
}

/**
 * Extrudes the selected vertices: boundary edges between selected vertices extrude as edges; other selected
 * vertices get a loose copy at the offset (the polygon model has no wire edges, 3.4).
 */
export function extrudeVertices(m, sel, { offset = [0, 0, 0] } = {}) {
  const t = topology(m);
  const nv = vertexCount(m);
  const edges = [];
  const onEdge = new Uint8Array(nv);
  for (let e = 0; e < t.ne; e++) {
    const a = t.edgeV[e * 2];
    const bb = t.edgeV[e * 2 + 1];
    if (t.edgeN[e] === 1 && sel?.v && bsHas(sel.v, a) && bsHas(sel.v, bb)) {
      edges.push(e);
      onEdge[a] = onEdge[bb] = 1;
    }
  }
  let mesh = m;
  let newVerts = [];
  if (edges.length) {
    const r = extrudeEdges(m, { v: null, e: edgesToBits(t.ne, edges), f: null }, { offset });
    mesh = r.mesh;
    newVerts = [];
    for (let v = 0; v < vertexCount(mesh); v++) if (bsHas(r.selection.v, v)) newVerts.push(v);
  }
  const loose = [];
  for (let v = 0; v < nv; v++) if (sel?.v && bsHas(sel.v, v) && !onEdge[v]) loose.push(v);
  if (loose.length) {
    const b = new MeshBuilder(mesh, { vertices: vertexCount(mesh) + loose.length });
    b.copyVertices();
    const p = m.positions;
    for (const v of loose) newVerts.push(b.addVertex(p[v * 3] + offset[0], p[v * 3 + 1] + offset[1], p[v * 3 + 2] + offset[2], v));
    for (let f = 0; f < faceCount(mesh); f++) b.copyFace(f);
    mesh = b.build();
  }
  return result(mesh, vertSelection(mesh, newVerts));
}

function edgesToBits(n, edges) {
  const bs = new Uint32Array((n + 31) >>> 5);
  for (const e of edges) bs[e >>> 5] |= 1 << (e & 31);
  return bs;
}

/** Dispatcher: mode "region" | "normals" | "individual" | "edges" | "vertices". */
export function extrude(m, sel, params = {}) {
  const mode = params.mode || "region";
  if (mode === "normals") return extrudeRegion(m, sel, { ...params, alongNormals: true });
  if (mode === "individual") return extrudeIndividual(m, sel, params);
  if (mode === "edges") return extrudeEdges(m, sel, params);
  if (mode === "vertices") return extrudeVertices(m, sel, params);
  return extrudeRegion(m, sel, params);
}
