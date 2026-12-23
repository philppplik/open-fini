// Drawable triangles of a mesh body (docs/concepts/world-studio.md §3.4, §4.1, §4.7). Pure: no DOM, no GPU.
//
// The kernel works on polygons (MeshData of mesh-body.js); renderers want triangles with per-corner attributes. This
// module is the one conversion both the GPU adapter (world/render/sync.js) and the software rasterizer (raster.js)
// use, so they agree on normals, UVs and material groups.
//
//   * Convex polygons are fan-triangulated from their first corner; concave ones go through the kernel's ear clipping
//     (mesh/triangulate.js), so an L-shaped face shows as it is.
//   * Normals: custom split normals when the body has them; otherwise smooth faces (faceSmooth = 1) get area-weighted
//     vertex normals over the smooth faces around the vertex, and flat faces get their face normal (Newell's method).
//     A body without a smooth flag section is flat, as in the kernel.
//   * Triangles are ordered by material slot, and `groups` lists one range per slot.
//
// Public API
//   drawable(mesh) → { positions: Float32Array(3C), normals: Float32Array(3C), uvs: Float32Array(2C) | null,
//                      colors: Float32Array(4C) | null, index: Uint32Array(3T), groups: [{ start, count, mat }],
//                      triangles: T, bounds: [[x, y, z], [x, y, z]] }
//   faceNormal(positions, corners, start, size) → [x, y, z] (unit, or [0, 0, 0] for a degenerate face)
//   triangleCount(mesh) → T
//   faceTriangles(positions, corners, start, size, normal) → null (a fan from the first corner) | [a, b, c, …] corner
//                      offsets within the face (concave faces)
//   refreshDrawable(drawable, mesh, positions)   new vertex positions for the same topology: updates `positions`,
//                      `normals` and `bounds` of a drawable in place (dragging mesh elements)
import { triangulateFaceLocal } from "./mesh/triangulate.js";

export function faceNormal(positions, corners, start, size) {
  let nx = 0, ny = 0, nz = 0;
  for (let k = 0; k < size; k++) {
    const a = corners[start + k] * 3;
    const b = corners[start + ((k + 1) % size)] * 3;
    nx += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2]);
    ny += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b]);
    nz += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1]);
  }
  const len = Math.hypot(nx, ny, nz);
  return len > 0 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
}

/** Triangles of a concave face as corner offsets, or null when a fan from the first corner is right. */
export function faceTriangles(positions, corners, start, size, n) {
  if (size < 4) return null;
  let concave = false;
  for (let k = 0; k < size && !concave; k++) {
    const a = corners[start + k] * 3;
    const b = corners[start + ((k + 1) % size)] * 3;
    const c = corners[start + ((k + 2) % size)] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[b], vy = positions[c + 1] - positions[b + 1], vz = positions[c + 2] - positions[b + 2];
    const turn = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    concave = turn < -1e-6 * (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) + 1e-30);
  }
  if (!concave) return null;
  const local = triangulateFaceLocal({ positions, corners, faceStart: { [0]: start, [1]: start + size } }, 0);
  return local.length === (size - 2) * 3 ? local : null;
}

/** Number of triangles a fan triangulation gives. */
export function triangleCount(mesh) {
  let t = 0;
  for (const s of mesh.faceSizes) t += s - 2;
  return t;
}

/**
 * Triangles with per-corner attributes for a renderer.
 * @param {object} mesh MeshData (engine/world/mesh-body.js)
 */
export function drawable(mesh) {
  const { positions, faceSizes, corners } = mesh;
  const F = faceSizes.length;
  const C = corners.length;
  const mats = mesh.faceMats || null;

  const faceStart = new Uint32Array(F);
  for (let f = 0, c = 0; f < F; c += faceSizes[f], f++) faceStart[f] = c;
  const d = { positions: new Float32Array(C * 3), normals: new Float32Array(C * 3), faceNormals: new Float32Array(F * 3) };
  refreshDrawable(d, mesh, positions);
  const n = [0, 0, 0];

  const uvs = mesh.uvs?.[0]?.data instanceof Float32Array && mesh.uvs[0].data.length === C * 2 ? mesh.uvs[0].data.slice() : null;
  let colors = null;
  const col = mesh.colors?.[0]?.data;
  if (col && col.length === C * 4) colors = col instanceof Float32Array ? col.slice() : Float32Array.from(col, (x) => x / 255);

  // triangles grouped by material slot (stable within a slot)
  const order = Array.from({ length: F }, (_, f) => f);
  if (mats) order.sort((a, b) => mats[a] - mats[b] || a - b);
  const T = triangleCount(mesh);
  const index = new Uint32Array(T * 3);
  const groups = [];
  let t = 0;
  for (const f of order) {
    const mat = mats ? mats[f] : 0;
    const last = groups[groups.length - 1];
    if (!last || last.mat !== mat) groups.push({ start: t, count: 0, mat });
    const s = faceStart[f];
    if (faceSizes[f] > 3) for (let a = 0; a < 3; a++) n[a] = d.faceNormals[f * 3 + a];
    const tris = faceTriangles(positions, corners, s, faceSizes[f], n);
    if (tris) for (const k of tris) index[t++] = s + k;
    else for (let k = 1; k + 1 < faceSizes[f]; k++) {
      index[t++] = s;
      index[t++] = s + k;
      index[t++] = s + k + 1;
    }
    groups[groups.length - 1].count = t - groups[groups.length - 1].start;
  }
  return { ...d, uvs, colors, index, groups: groups.filter((g) => g.count > 0), triangles: T };
}

/**
 * Writes positions, normals and bounds of a drawable for `positions` (one xyz per vertex of `mesh`); topology, groups
 * and other attributes stay. Smooth faces get vertex normals over the smooth faces around a vertex (each face normal
 * weighted by its corners, a close and cheap stand-in for area weights), flat faces their own normal.
 */
export function refreshDrawable(d, mesh, positions) {
  const { faceSizes, corners } = mesh;
  const smooth = mesh.faceSmooth || null;
  const F = faceSizes.length;
  const C = corners.length;
  const pos = d.positions;
  const nor = d.normals;
  const faceN = d.faceNormals;
  let vertN = null;
  if (!mesh.normals && smooth && smooth.some((x) => x)) vertN = new Float32Array(positions.length);
  for (let f = 0, s = 0; f < F; s += faceSizes[f], f++) {
    const e = s + faceSizes[f];
    let nx = 0, ny = 0, nz = 0;
    for (let c = s, b = corners[e - 1] * 3; c < e; c++) {
      const a = b;
      b = corners[c] * 3;
      nx += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2]);
      ny += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b]);
      nz += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1]);
    }
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    faceN[f * 3] = nx / l;
    faceN[f * 3 + 1] = ny / l;
    faceN[f * 3 + 2] = nz / l;
    if (vertN && smooth[f])
      for (let c = s; c < e; c++) {
        const v = corners[c] * 3;
        vertN[v] += faceN[f * 3];
        vertN[v + 1] += faceN[f * 3 + 1];
        vertN[v + 2] += faceN[f * 3 + 2];
      }
  }
  if (vertN)
    for (let v = 0; v < vertN.length; v += 3) {
      const l = Math.sqrt(vertN[v] * vertN[v] + vertN[v + 1] * vertN[v + 1] + vertN[v + 2] * vertN[v + 2]) || 1;
      vertN[v] /= l;
      vertN[v + 1] /= l;
      vertN[v + 2] /= l;
    }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  if (mesh.normals) nor.set(mesh.normals);
  for (let f = 0, c = 0; f < F; f++) {
    const own = !(vertN && smooth[f]);
    for (const e = c + faceSizes[f]; c < e; c++) {
      const v = corners[c] * 3;
      const o = c * 3;
      for (let a = 0; a < 3; a++) {
        const p = positions[v + a];
        pos[o + a] = p;
        if (p < min[a]) min[a] = p;
        if (p > max[a]) max[a] = p;
        if (!mesh.normals) nor[o + a] = own ? faceN[f * 3 + a] : vertN[v + a];
      }
    }
  }
  d.bounds = C ? [min, max] : [[0, 0, 0], [0, 0, 0]];
}
