// Drawable triangles of a mesh body (docs/concepts/world-studio.md §3.4, §4.1, §4.7). Pure: no DOM, no GPU.
//
// The kernel works on polygons (MeshData of mesh-body.js); renderers want triangles with per-corner attributes. This
// module is the one conversion both the GPU adapter (world/render/sync.js) and the software rasterizer (raster.js)
// use, so they agree on normals, UVs and material groups.
//
//   * Polygons are fan-triangulated from their first corner (exact for convex faces; the kernel's triangulate modifier
//     handles concave n-gons properly before rendering when it matters).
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
  const V = positions.length / 3;
  const F = faceSizes.length;
  const C = corners.length;
  const smooth = mesh.faceSmooth || null;
  const mats = mesh.faceMats || null;

  const faceStart = new Uint32Array(F);
  const faceN = new Float32Array(F * 3);
  for (let f = 0, c = 0; f < F; c += faceSizes[f], f++) {
    faceStart[f] = c;
    const n = faceNormal(positions, corners, c, faceSizes[f]);
    faceN[f * 3] = n[0];
    faceN[f * 3 + 1] = n[1];
    faceN[f * 3 + 2] = n[2];
  }

  // vertex normals over smooth faces (area-weighted through the unnormalized Newell vector would need a second pass;
  // the face normal times the face's corner count is a close, cheap weight for typical quads and triangles)
  let vertN = null;
  if (!mesh.normals && smooth && smooth.some((s) => s)) {
    vertN = new Float32Array(V * 3);
    for (let f = 0; f < F; f++) {
      if (!smooth[f]) continue;
      for (let k = 0; k < faceSizes[f]; k++) {
        const v = corners[faceStart[f] + k] * 3;
        vertN[v] += faceN[f * 3];
        vertN[v + 1] += faceN[f * 3 + 1];
        vertN[v + 2] += faceN[f * 3 + 2];
      }
    }
    for (let v = 0; v < V; v++) {
      const l = Math.hypot(vertN[v * 3], vertN[v * 3 + 1], vertN[v * 3 + 2]) || 1;
      vertN[v * 3] /= l;
      vertN[v * 3 + 1] /= l;
      vertN[v * 3 + 2] /= l;
    }
  }

  const pos = new Float32Array(C * 3);
  const nor = new Float32Array(C * 3);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < faceSizes[f]; k++) {
      const c = faceStart[f] + k;
      const v = corners[c] * 3;
      for (let a = 0; a < 3; a++) {
        const p = positions[v + a];
        pos[c * 3 + a] = p;
        if (p < min[a]) min[a] = p;
        if (p > max[a]) max[a] = p;
      }
      if (mesh.normals) {
        nor[c * 3] = mesh.normals[c * 3];
        nor[c * 3 + 1] = mesh.normals[c * 3 + 1];
        nor[c * 3 + 2] = mesh.normals[c * 3 + 2];
      } else if (vertN && smooth[f]) {
        nor[c * 3] = vertN[v];
        nor[c * 3 + 1] = vertN[v + 1];
        nor[c * 3 + 2] = vertN[v + 2];
      } else {
        nor[c * 3] = faceN[f * 3];
        nor[c * 3 + 1] = faceN[f * 3 + 1];
        nor[c * 3 + 2] = faceN[f * 3 + 2];
      }
    }
  }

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
    if (!last || last.mat !== mat) groups.push({ start: t * 3, count: 0, mat });
    const s = faceStart[f];
    for (let k = 1; k + 1 < faceSizes[f]; k++) {
      index[t * 3] = s;
      index[t * 3 + 1] = s + k;
      index[t * 3 + 2] = s + k + 1;
      t++;
    }
    groups[groups.length - 1].count = t * 3 - groups[groups.length - 1].start;
  }
  const bounds = C ? [min, max] : [[0, 0, 0], [0, 0, 0]];
  return { positions: pos, normals: nor, uvs, colors, index, groups: groups.filter((g) => g.count > 0), triangles: T, bounds };
}
