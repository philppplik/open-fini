// Adapter between the kernel mesh (mesh.js) and the decoded OFWM body ("MeshData" of engine/world/mesh-body.js,
// concept 14.2). Differences it bridges:
//   * faces: faceStart offsets <-> faceSizes;
//   * edge flags: the kernel keeps them on both half-edges (corners), OFWM per edge in the canonical edge order
//     (edges in order of first appearance walking faces in order, corner k -> k + 1, each edge once);
//     crease is a float 0..1 in the kernel and a byte 0..255 in OFWM;
//   * attributes: UV sets and corner colors map one to one, custom split normals to NORM; vertex colors become
//     corner colors (OFWM stores colors per corner) and vertex weights are not part of OFWM 1 (dropped).
// Unknown sections (`extra`) ride along on the mesh as a non-enumerable property, so edits that rebuild the mesh
// drop them only when the geometry changed.

import { readBody, writeBody } from "../mesh-body.js";

/** Canonical edge order of OFWM: vertex pairs [a0, b0, …] with a < b, and the edge id of every corner. */
export function canonicalEdges(faceStart, corners) {
  const k = edgeCache.get(corners);
  if (k?.faceStart === faceStart) return k.edges;
  const edges = buildEdges(faceStart, corners);
  edgeCache.set(corners, { faceStart, edges });
  return edges;
}
const edgeCache = new WeakMap(); // corners (never changed in place) → { faceStart, edges }

function buildEdges(faceStart, corners) {
  const nf = faceStart.length - 1;
  let stride = 1;
  for (let i = 0; i < corners.length; i++) if (corners[i] >= stride) stride = corners[i] + 1;
  const seen = new Map();
  const pairs = [];
  const cornerEdge = new Uint32Array(corners.length);
  for (let f = 0; f < nf; f++) {
    const s = faceStart[f];
    const e = faceStart[f + 1];
    for (let c = s; c < e; c++) {
      const u = corners[c];
      const v = corners[c + 1 < e ? c + 1 : s];
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      const key = a * stride + b;
      let id = seen.get(key);
      if (id === undefined) {
        id = pairs.length >> 1;
        seen.set(key, id);
        pairs.push(a, b);
      }
      cornerEdge[c] = id;
    }
  }
  return { pairs: Uint32Array.from(pairs), cornerEdge, count: pairs.length >> 1 };
}

/** Kernel mesh -> MeshData for writeBody(). */
export function toMeshData(m) {
  const nf = m.faceStart.length - 1;
  const nc = m.corners.length;
  const faceSizes = new Uint32Array(nf);
  for (let f = 0; f < nf; f++) faceSizes[f] = m.faceStart[f + 1] - m.faceStart[f];
  const { cornerEdge, count } = canonicalEdges(m.faceStart, m.corners);
  const crease = new Uint8Array(count);
  const seam = new Uint8Array(count);
  const sharp = new Uint8Array(count);
  let anyCrease = false;
  let anySeam = false;
  let anySharp = false;
  for (let c = 0; c < nc; c++) {
    const e = cornerEdge[c];
    const k = Math.round(Math.max(0, Math.min(1, m.crease[c])) * 255);
    if (k > crease[e]) crease[e] = k;
    if (m.seam[c]) seam[e] = 1;
    if (m.sharp[c]) sharp[e] = 1;
    anyCrease ||= k > 0;
    anySeam ||= m.seam[c] > 0;
    anySharp ||= m.sharp[c] > 0;
  }
  const uvs = m.attrs.filter((a) => a.kind === "uv" && a.domain === "corner").map((a) => ({ name: a.name, data: a.data.slice() }));
  const colors = [];
  for (const a of m.attrs) {
    if (a.kind !== "color") continue;
    if (a.domain === "corner") colors.push({ name: a.name, data: a.data.slice() });
    else {
      const data = new Float32Array(nc * 4);
      for (let c = 0; c < nc; c++) for (let k = 0; k < 4; k++) data[c * 4 + k] = a.data[m.corners[c] * 4 + k];
      colors.push({ name: a.name, data });
    }
  }
  const nrm = m.attrs.find((a) => a.kind === "normal" && a.domain === "corner");
  let anySmooth = false;
  for (let f = 0; f < nf && !anySmooth; f++) anySmooth = m.faceSmooth[f] > 0;
  let anyMat = false;
  for (let f = 0; f < nf && !anyMat; f++) anyMat = m.faceMat[f] > 0;
  return {
    positions: m.positions.slice(),
    faceSizes,
    corners: m.corners.slice(),
    uvs,
    colors,
    faceMats: anyMat ? m.faceMat.slice() : null,
    faceSmooth: anySmooth ? Uint8Array.from(m.faceSmooth, (x) => (x ? 1 : 0)) : null,
    edgeCrease: anyCrease ? crease : null,
    edgeSeam: anySeam ? seam : null,
    edgeSharp: anySharp ? sharp : null,
    normals: nrm ? nrm.data.slice() : null,
    extra: m.ofwmExtra ? m.ofwmExtra.map((x) => ({ ...x })) : [],
  };
}

/** MeshData from readBody() -> kernel mesh. */
export function fromMeshData(d) {
  const nf = d.faceSizes.length;
  const faceStart = new Uint32Array(nf + 1);
  for (let f = 0; f < nf; f++) faceStart[f + 1] = faceStart[f] + d.faceSizes[f];
  const corners = Uint32Array.from(d.corners);
  const nc = corners.length;
  const { cornerEdge } = canonicalEdges(faceStart, corners);
  const crease = new Float32Array(nc);
  const seam = new Uint8Array(nc);
  const sharp = new Uint8Array(nc);
  for (let c = 0; c < nc; c++) {
    const e = cornerEdge[c];
    if (d.edgeCrease) crease[c] = d.edgeCrease[e] / 255;
    if (d.edgeSeam) seam[c] = d.edgeSeam[e] ? 1 : 0;
    if (d.edgeSharp) sharp[c] = d.edgeSharp[e] ? 1 : 0;
  }
  const attrs = [];
  for (const u of d.uvs || []) attrs.push({ name: u.name, kind: "uv", domain: "corner", size: 2, data: Float32Array.from(u.data) });
  for (const c of d.colors || []) {
    const data = c.data instanceof Uint8Array ? Float32Array.from(c.data, (x) => x / 255) : Float32Array.from(c.data);
    attrs.push({ name: c.name, kind: "color", domain: "corner", size: 4, data });
  }
  if (d.normals) attrs.push({ name: "normal", kind: "normal", domain: "corner", size: 3, data: Float32Array.from(d.normals) });
  const mesh = {
    positions: Float32Array.from(d.positions),
    faceStart,
    corners,
    faceMat: d.faceMats ? Uint16Array.from(d.faceMats) : new Uint16Array(nf),
    faceSmooth: d.faceSmooth ? Uint8Array.from(d.faceSmooth, (x) => (x ? 1 : 0)) : new Uint8Array(nf),
    crease,
    seam,
    sharp,
    attrs,
  };
  if (d.extra?.length) Object.defineProperty(mesh, "ofwmExtra", { value: d.extra.map((x) => ({ ...x })), enumerable: false });
  return mesh;
}

/** Kernel mesh -> OFWM bytes. */
export function meshToBody(m) {
  return writeBody(toMeshData(m));
}

/** OFWM bytes -> kernel mesh (readBody validates lengths, indices and limits). */
export function meshFromBody(bytes, opts) {
  return fromMeshData(readBody(bytes, opts));
}
