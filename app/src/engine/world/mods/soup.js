// Indexed triangle lists with per-vertex properties: the exchange format of the WebAssembly libraries (manifold's
// MeshGL, meshoptimizer's index buffers). A "property vertex" is one (vertex, material, smooth flag, UV values)
// combination, so faces with different materials or UV islands meeting at a vertex use different property vertices
// of the same position (manifold's merge vectors and meshoptimizer's seams link them back).

import { faceCount, vertexCount } from "../mesh/mesh.js";
import { triangulateFaceLocal } from "../mesh/triangulate.js";

/** UV layout shared by several meshes: names of corner UV sets in order of first appearance. */
export function uvLayout(meshes) {
  const names = [];
  for (const m of meshes) for (const a of m.attrs) if (a.kind === "uv" && a.domain === "corner" && a.size === 2 && !names.includes(a.name)) names.push(a.name);
  return names;
}

/**
 * Triangulates `m` into property vertices with the channels [x, y, z, material, smooth, u0, v0, u1, v1, …].
 * @returns {{ numProp, props: Float32Array, tris: Uint32Array, triFace: Uint32Array, propVertex: Uint32Array, count, firstOf: Int32Array }}
 *   firstOf[v] is the first property vertex of mesh vertex v (-1 when unused); propVertex maps back.
 */
export function toSoup(m, uvNames = uvLayout([m]), { faceIdBase = 0 } = {}) {
  const nf = faceCount(m);
  const nv = vertexCount(m);
  const uvs = uvNames.map((n) => m.attrs.find((a) => a.name === n && a.kind === "uv" && a.domain === "corner") || null);
  const numProp = 5 + uvs.length * 2;
  // triangles as corner triples
  const triC = [];
  const triFace = [];
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const loc = m.faceStart[f + 1] - s === 3 ? [0, 1, 2] : triangulateFaceLocal(m, f, "beauty");
    for (let i = 0; i < loc.length; i += 3) {
      triC.push(s + loc[i], s + loc[i + 1], s + loc[i + 2]);
      triFace.push(f + faceIdBase);
    }
  }
  // property vertex per distinct corner value, chained per vertex
  const nc = m.corners.length;
  const cornerFace = new Uint32Array(nc);
  for (let f = 0; f < nf; f++) cornerFace.fill(f, m.faceStart[f], m.faceStart[f + 1]);
  const pvOfCorner = new Int32Array(nc).fill(-1);
  const firstOf = new Int32Array(nv).fill(-1);
  const nextPv = [];
  const pvCorner = [];
  const same = (c, d) => {
    const fc = cornerFace[c];
    const fd = cornerFace[d];
    if (m.faceMat[fc] !== m.faceMat[fd] || (m.faceSmooth[fc] ? 1 : 0) !== (m.faceSmooth[fd] ? 1 : 0)) return false;
    for (const a of uvs) if (a && (a.data[c * 2] !== a.data[d * 2] || a.data[c * 2 + 1] !== a.data[d * 2 + 1])) return false;
    return true;
  };
  for (let c = 0; c < nc; c++) {
    const v = m.corners[c];
    let pv = firstOf[v];
    let last = -1;
    while (pv >= 0 && !same(pvCorner[pv], c)) {
      last = pv;
      pv = nextPv[pv];
    }
    if (pv < 0) {
      pv = pvCorner.length;
      pvCorner.push(c);
      nextPv.push(-1);
      if (last >= 0) nextPv[last] = pv;
      else firstOf[v] = pv;
    }
    pvOfCorner[c] = pv;
  }
  const count = pvCorner.length;
  const props = new Float32Array(count * numProp);
  const propVertex = new Uint32Array(count);
  for (let pv = 0; pv < count; pv++) {
    const c = pvCorner[pv];
    const v = m.corners[c];
    const f = cornerFace[c];
    const o = pv * numProp;
    propVertex[pv] = v;
    props[o] = m.positions[v * 3];
    props[o + 1] = m.positions[v * 3 + 1];
    props[o + 2] = m.positions[v * 3 + 2];
    props[o + 3] = m.faceMat[f];
    props[o + 4] = m.faceSmooth[f] ? 1 : 0;
    for (let i = 0; i < uvs.length; i++) {
      if (!uvs[i]) continue;
      props[o + 5 + i * 2] = uvs[i].data[c * 2];
      props[o + 6 + i * 2] = uvs[i].data[c * 2 + 1];
    }
  }
  const tris = new Uint32Array(triC.length);
  for (let i = 0; i < triC.length; i++) tris[i] = pvOfCorner[triC[i]];
  return { numProp, props, tris, triFace: Uint32Array.from(triFace), propVertex, count, firstOf, nextPv: Int32Array.from(nextPv) };
}

/**
 * Builds a kernel mesh from triangles over property vertices. `vertexOf[pv]` names the mesh vertex of each property
 * vertex (property vertices of one position share it). Material and smooth flag come from the triangle's first
 * corner; UV sets from each corner.
 */
export function fromSoup({ numProp, props, tris, vertexOf }, uvNames) {
  const npv = props.length / numProp;
  const nt = tris.length / 3;
  // compact vertices in order of first use
  const map = new Map();
  let nv = 0;
  const vid = new Int32Array(npv).fill(-1);
  for (let i = 0; i < tris.length; i++) {
    const pv = tris[i];
    if (vid[pv] >= 0) continue;
    const key = vertexOf[pv];
    let v = map.get(key);
    if (v === undefined) {
      v = nv++;
      map.set(key, v);
    }
    vid[pv] = v;
  }
  const positions = new Float32Array(nv * 3);
  for (let pv = 0; pv < npv; pv++) {
    const v = vid[pv];
    if (v < 0) continue;
    positions[v * 3] = props[pv * numProp];
    positions[v * 3 + 1] = props[pv * numProp + 1];
    positions[v * 3 + 2] = props[pv * numProp + 2];
  }
  // drop degenerate triangles (a repeated vertex after merging)
  const keep = [];
  for (let t = 0; t < nt; t++) {
    const a = vid[tris[t * 3]];
    const b = vid[tris[t * 3 + 1]];
    const c = vid[tris[t * 3 + 2]];
    if (a !== b && b !== c && a !== c) keep.push(t);
  }
  const nf = keep.length;
  const faceStart = new Uint32Array(nf + 1);
  const corners = new Uint32Array(nf * 3);
  const faceMat = new Uint16Array(nf);
  const faceSmooth = new Uint8Array(nf);
  const attrs = uvNames.map((name) => ({ name, kind: "uv", domain: "corner", size: 2, data: new Float32Array(nf * 6) }));
  for (let i = 0; i < nf; i++) {
    const t = keep[i];
    faceStart[i + 1] = (i + 1) * 3;
    const p0 = tris[t * 3];
    if (numProp >= 5) {
      faceMat[i] = Math.max(0, Math.min(65535, Math.round(props[p0 * numProp + 3])));
      faceSmooth[i] = props[p0 * numProp + 4] >= 0.5 ? 1 : 0;
    }
    for (let k = 0; k < 3; k++) {
      const pv = tris[t * 3 + k];
      corners[i * 3 + k] = vid[pv];
      for (let u = 0; u < attrs.length; u++) {
        if (6 + u * 2 >= numProp) continue;
        attrs[u].data[(i * 3 + k) * 2] = props[pv * numProp + 5 + u * 2];
        attrs[u].data[(i * 3 + k) * 2 + 1] = props[pv * numProp + 6 + u * 2];
      }
    }
  }
  const nc = nf * 3;
  return { positions, faceStart, corners, faceMat, faceSmooth, crease: new Float32Array(nc), seam: new Uint8Array(nc), sharp: new Uint8Array(nc), attrs };
}
