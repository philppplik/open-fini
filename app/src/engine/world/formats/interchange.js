// The interchange scene: what every reader produces and every writer consumes (docs/concepts/world-studio.md §9).
// Pure. import.js turns it into a World model, export.js builds it from one.
//
//   {
//     asset: { generator?, copyright? },
//     scenes: [{ name, nodes: [nodeIndex] }],               scene: index of the default scene
//     nodes: [{ name, p: [x, y, z], q: [x, y, z, w], s: [x, y, z], children: [index],
//               mesh?: meshIndex, mats?: [materialIndex | null] (one per material slot),
//               camera?: { kind: "persp" | "ortho", fov (degrees, vertical), near, far, aspect?, size? (ortho height) },
//               light?: { kind: "dir" | "point" | "spot", color: linear [r, g, b], intensity (lux | candela), range?,
//                         inner?, outer? (half angles in degrees) },
//               instances?: [{ p, q, s }], extras?, extensions? (opaque, kept on round trip) }],
//     meshes: [{ name, data: MeshData (mesh-body.js; per-corner UVs, colors and normals), extras? }],
//     materials: [{ name, unlit?, pbr: { baseColor: [r, g, b, a], metallic, roughness, emissive: [r, g, b], … },
//                   maps: { slot: { texture, uv, transform?: { offset, rotation, scale } } }, side, blend,
//                   alphaCutoff, extras?, extensions? }],
//     textures: [{ name, image, wrap: [u, v], filter, mip }],
//     images: [{ name, mime, bytes, w?, h? }],
//     animations: [{ name, channels: [{ node, path: "translation" | "rotation" | "scale", interp, times, values }] }],
//   }
//
// Colors and PBR factors are linear, as in glTF. Units are meters, +Y up (conversions happen on the way in, import.js).
import { FormatError, IDENTITY, compose, mulMat, transformArrays, flips, weldPositions, normQuat, mulQuat, rotateVec, finite } from "./common.js";
import { fromMeshData } from "../mesh/ofwm.js";
import { cornerNormals } from "../mesh/normals.js";
import { triangulatePolygon, projectPolygon } from "../mesh/triangulate.js";

/** An empty interchange scene. */
export const emptyScene = () => ({ asset: {}, scenes: [], scene: 0, nodes: [], meshes: [], materials: [], textures: [], images: [], animations: [] });

/** A node with an identity transform. */
export const irNode = (name, extra = {}) => ({ name, p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], children: [], ...extra });

/** The corner offsets of face starts (Uint32Array(F + 1)). */
export function faceStarts(faceSizes) {
  const out = new Uint32Array(faceSizes.length + 1);
  for (let f = 0; f < faceSizes.length; f++) out[f + 1] = out[f] + faceSizes[f];
  return out;
}

/**
 * Triangles of a polygon mesh as corner indices: { tris: Uint32Array(3T) of corner indices, face: Uint32Array(T) }.
 * Triangles and quads directly, larger faces by ear clipping (the kernel's triangulation).
 */
export function triangulateCorners(d, clock = null) {
  const F = d.faceSizes.length;
  let T = 0;
  for (let f = 0; f < F; f++) T += d.faceSizes[f] - 2;
  const tris = new Uint32Array(T * 3);
  const face = new Uint32Array(T);
  let t = 0;
  let base = 0;
  for (let f = 0; f < F; f++) {
    clock?.tick();
    const n = d.faceSizes[f];
    if (n === 3) {
      tris[t * 3] = base;
      tris[t * 3 + 1] = base + 1;
      tris[t * 3 + 2] = base + 2;
      face[t++] = f;
    } else {
      const idx = [];
      for (let k = 0; k < n; k++) idx.push(d.corners[base + k]);
      let local;
      if (n === 4) {
        const p = d.positions;
        const d2 = (a, b) => (p[a * 3] - p[b * 3]) ** 2 + (p[a * 3 + 1] - p[b * 3 + 1]) ** 2 + (p[a * 3 + 2] - p[b * 3 + 2]) ** 2;
        const pts = projectPolygon(p, idx);
        const cr = (i) => {
          const a = ((i + 3) % 4) * 2;
          const b = i * 2;
          const c = ((i + 1) % 4) * 2;
          return (pts[b] - pts[a]) * (pts[c + 1] - pts[a + 1]) - (pts[b + 1] - pts[a + 1]) * (pts[c] - pts[a]);
        };
        const reflex = [0, 1, 2, 3].find((i) => cr(i) < 0);
        let use13 = d2(idx[1], idx[3]) < d2(idx[0], idx[2]);
        if (reflex !== undefined) use13 = reflex === 1 || reflex === 3;
        local = use13 ? [0, 1, 3, 1, 2, 3] : [0, 1, 2, 0, 2, 3];
      } else local = Array.from(triangulatePolygon(projectPolygon(d.positions, idx)));
      for (let k = 0; k + 2 < local.length && t < T; k += 3) {
        tris[t * 3] = base + local[k];
        tris[t * 3 + 1] = base + local[k + 1];
        tris[t * 3 + 2] = base + local[k + 2];
        face[t++] = f;
      }
    }
    base += n;
  }
  return { tris: t === T ? tris : tris.slice(0, t * 3), face: t === T ? face : face.slice(0, t) };
}

/** Per-corner normals of MeshData: the custom normals when present, else the kernel's (face smooth flags, sharp edges). */
export function cornerNormalsOf(d) {
  if (d.normals) return d.normals;
  if (!d.faceSizes.length) return new Float32Array(0);
  return cornerNormals(fromMeshData(d));
}

/**
 * Vertices of a renderer-style mesh: one per distinct (vertex, normal, UVs, colors) combination of the corners.
 * `attrs` lists per-corner arrays with their item size: [{ data, size }]. Returns { ofCorner: Uint32Array (corner →
 * new vertex), source: Uint32Array (new vertex → first corner), count }.
 */
export function splitCorners(corners, attrs, clock = null) {
  const C = corners.length;
  const ofCorner = new Uint32Array(C);
  let size = 16;
  while (size < C * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1);
  const source = new Uint32Array(C);
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  const bits = (v) => {
    f32[0] = v === 0 ? 0 : v;
    return u32[0];
  };
  let count = 0;
  const same = (a, b) => {
    if (corners[a] !== corners[b]) return false;
    for (const { data, size: n } of attrs) for (let k = 0; k < n; k++) if (bits(data[a * n + k]) !== bits(data[b * n + k])) return false;
    return true;
  };
  for (let c = 0; c < C; c++) {
    clock?.tick();
    let h = Math.imul(corners[c] + 1, 0x9e3779b1);
    for (const { data, size: n } of attrs) for (let k = 0; k < n; k++) h = Math.imul(h ^ bits(data[c * n + k]), 0x85ebca6b) ^ (h >>> 13);
    h = (h >>> 0) & (size - 1);
    for (;;) {
      const j = table[h];
      if (j < 0) {
        table[h] = count;
        source[count] = c;
        ofCorner[c] = count++;
        break;
      }
      if (same(source[j], c)) {
        ofCorner[c] = j;
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  return { ofCorner, source: source.slice(0, count), count };
}

/**
 * MeshData from polygons over a vertex list, with per-vertex attributes turned into per-corner ones.
 *   positions: Float32Array(3V); faceSizes, corners (vertex indices); faceMats?: per face; smooth?: boolean | per face
 *   normals?: Float32Array(3V) per vertex (become custom split normals), uvs?: [{ name, data: Float32Array(2V) }],
 *   colors?: [{ name, data: Float32Array(4V) }], cornerUvs/cornerNormals?: already per corner
 *   weld: merge vertices with equal positions (seams of renderer meshes); faces that collapse are dropped
 * Returns { data, dropped } (dropped: degenerate faces removed).
 */
export function polygonsToMesh(src, { weld = true, clock = null } = {}) {
  const V = src.positions.length / 3;
  let positions = src.positions;
  let remap = null;
  if (weld && V) {
    const w = weldPositions(src.positions, { clock });
    if (w.count < V) {
      positions = w.positions;
      remap = w.remap;
    }
  }
  const F = src.faceSizes.length;
  const keepFace = new Uint8Array(F);
  let keptFaces = 0;
  let keptCorners = 0;
  let base = 0;
  for (let f = 0; f < F; f++) {
    const n = src.faceSizes[f];
    let ok = n >= 3;
    if (ok && remap) {
      for (let a = 0; a < n && ok; a++) for (let b = a + 1; b < n && ok; b++) if (remap[src.corners[base + a]] === remap[src.corners[base + b]]) ok = false;
    } else if (ok) {
      for (let a = 0; a < n && ok; a++) for (let b = a + 1; b < n && ok; b++) if (src.corners[base + a] === src.corners[base + b]) ok = false;
    }
    if (ok) {
      keepFace[f] = 1;
      keptFaces++;
      keptCorners += n;
    }
    base += n;
  }
  const faceSizes = new Uint32Array(keptFaces);
  const corners = new Uint32Array(keptCorners);
  const srcCorner = new Uint32Array(keptCorners);
  const faceMats = src.faceMats ? new Uint16Array(keptFaces) : null;
  const faceSmooth = src.smooth !== undefined && src.smooth !== false ? new Uint8Array(keptFaces) : null;
  base = 0;
  let fo = 0;
  let co = 0;
  for (let f = 0; f < F; f++) {
    const n = src.faceSizes[f];
    if (keepFace[f]) {
      faceSizes[fo] = n;
      if (faceMats) faceMats[fo] = src.faceMats[f];
      if (faceSmooth) faceSmooth[fo] = src.smooth === true ? 1 : src.smooth[f] ? 1 : 0;
      for (let k = 0; k < n; k++) {
        const v = src.corners[base + k];
        corners[co] = remap ? remap[v] : v;
        srcCorner[co++] = base + k;
      }
      fo++;
    }
    base += n;
  }
  const perCorner = (data, size, perVertex) => {
    const out = new Float32Array(keptCorners * size);
    for (let c = 0; c < keptCorners; c++) {
      const s = perVertex ? src.corners[srcCorner[c]] : srcCorner[c];
      for (let k = 0; k < size; k++) out[c * size + k] = data[s * size + k];
    }
    return out;
  };
  const uvs = (src.uvs || []).map((u) => ({ name: u.name, data: perCorner(u.data, 2, !u.perCorner) }));
  const colors = (src.colors || []).map((u) => ({ name: u.name, data: perCorner(u.data, 4, !u.perCorner) }));
  let normals = null;
  if (src.normals) normals = perCorner(src.normals, 3, !src.normalsPerCorner);
  const data = {
    positions: positions === src.positions ? Float32Array.from(positions) : positions,
    faceSizes,
    corners,
    uvs,
    colors,
    faceMats: faceMats && faceMats.some((x) => x) ? faceMats : null,
    faceSmooth: faceSmooth && faceSmooth.some((x) => x) ? faceSmooth : null,
    edgeCrease: null,
    edgeSeam: null,
    edgeSharp: null,
    normals,
    extra: src.extra || [],
  };
  if (remap || keptFaces < F) compactVertices(data);
  return { data, dropped: F - keptFaces };
}

/** Removes vertices no corner uses (in place). Point clouds (no faces) are left alone. */
export function compactVertices(d) {
  if (!d.faceSizes.length) return d;
  const V = d.positions.length / 3;
  const used = new Int32Array(V).fill(-1);
  let n = 0;
  for (let c = 0; c < d.corners.length; c++) if (used[d.corners[c]] < 0) used[d.corners[c]] = -2;
  for (let v = 0; v < V; v++) if (used[v] === -2) used[v] = n++;
  if (n === V) return d;
  const pos = new Float32Array(n * 3);
  for (let v = 0; v < V; v++)
    if (used[v] >= 0) {
      pos[used[v] * 3] = d.positions[v * 3];
      pos[used[v] * 3 + 1] = d.positions[v * 3 + 1];
      pos[used[v] * 3 + 2] = d.positions[v * 3 + 2];
    }
  for (let c = 0; c < d.corners.length; c++) d.corners[c] = used[d.corners[c]];
  d.positions = pos;
  return d;
}

/** A copy of MeshData with positions and custom normals transformed by a matrix (winding reversed when it mirrors). */
export function transformMesh(d, m) {
  const out = { ...d, positions: Float32Array.from(d.positions), normals: d.normals ? Float32Array.from(d.normals) : null };
  transformArrays(m, out.positions, out.normals);
  if (flips(m) && d.faceSizes.length) reverseWinding(out);
  return out;
}

/** Reverses every face's corner order (keeping the first corner), carrying per-corner attributes along. In place. */
export function reverseWinding(d) {
  const C = d.corners.length;
  const order = new Uint32Array(C);
  let base = 0;
  for (let f = 0; f < d.faceSizes.length; f++) {
    const n = d.faceSizes[f];
    order[base] = base;
    for (let k = 1; k < n; k++) order[base + k] = base + n - k;
    base += n;
  }
  const perm = (arr, size) => {
    if (!arr) return arr;
    const out = new arr.constructor(arr.length);
    for (let c = 0; c < C; c++) for (let k = 0; k < size; k++) out[c * size + k] = arr[order[c] * size + k];
    return out;
  };
  d.corners = perm(d.corners, 1);
  d.normals = perm(d.normals, 3);
  d.uvs = (d.uvs || []).map((u) => ({ ...u, data: perm(u.data, 2) }));
  d.colors = (d.colors || []).map((u) => ({ ...u, data: perm(u.data, 4) }));
  // edge flags follow the canonical edge order, which changes with the winding: drop them rather than misplace them
  d.edgeCrease = d.edgeSeam = d.edgeSharp = null;
  return d;
}

/** Concatenates MeshData (same UV and color set counts are padded with zeros). */
export function concatMeshData(list) {
  const nu = Math.max(0, ...list.map((d) => d.uvs?.length || 0));
  const ncol = Math.max(0, ...list.map((d) => d.colors?.length || 0));
  let V = 0;
  let F = 0;
  let C = 0;
  for (const d of list) {
    V += d.positions.length / 3;
    F += d.faceSizes.length;
    C += d.corners.length;
  }
  const out = {
    positions: new Float32Array(V * 3),
    faceSizes: new Uint32Array(F),
    corners: new Uint32Array(C),
    uvs: Array.from({ length: nu }, (_, i) => ({ name: list.find((d) => d.uvs?.[i])?.uvs[i].name ?? `UVMap${i || ""}`, data: new Float32Array(C * 2) })),
    colors: Array.from({ length: ncol }, (_, i) => ({ name: list.find((d) => d.colors?.[i])?.colors[i].name ?? `Col${i || ""}`, data: new Float32Array(C * 4) })),
    faceMats: list.some((d) => d.faceMats) ? new Uint16Array(F) : null,
    faceSmooth: list.some((d) => d.faceSmooth) ? new Uint8Array(F) : null,
    edgeCrease: null,
    edgeSeam: null,
    edgeSharp: null,
    normals: list.some((d) => d.normals) ? new Float32Array(C * 3) : null,
    extra: [],
  };
  let v0 = 0;
  let f0 = 0;
  let c0 = 0;
  for (const d of list) {
    out.positions.set(d.positions, v0 * 3);
    out.faceSizes.set(d.faceSizes, f0);
    for (let c = 0; c < d.corners.length; c++) out.corners[c0 + c] = d.corners[c] + v0;
    d.uvs?.forEach((u, i) => out.uvs[i].data.set(u.data, c0 * 2));
    d.colors?.forEach((u, i) => {
      if (u.data instanceof Uint8Array) for (let k = 0; k < u.data.length; k++) out.colors[i].data[c0 * 4 + k] = u.data[k] / 255;
      else out.colors[i].data.set(u.data, c0 * 4);
    });
    if (out.faceMats && d.faceMats) out.faceMats.set(d.faceMats, f0);
    if (out.faceSmooth && d.faceSmooth) out.faceSmooth.set(d.faceSmooth, f0);
    if (out.normals) out.normals.set(cornerNormalsOf(d), c0 * 3);
    v0 += d.positions.length / 3;
    f0 += d.faceSizes.length;
    c0 += d.corners.length;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- axes and units

export const UNITS = Object.freeze({ m: 1, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048 });
export const UP_AXES = Object.freeze(["y", "z"]);

/** The rotation that maps a Z-up file into World's Y-up frame (−90° about X): (x, y, z) → (x, z, −y). */
const Z_TO_Y = normQuat([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);

/** { q, k } of the conversion from a file's `up` axis and `units` into World (meters, +Y up). */
export function conversion({ up = "y", units = "m" } = {}) {
  if (!UP_AXES.includes(up)) throw new FormatError(`Unknown up axis “${up}” (expected y or z).`, "option");
  if (!finite(UNITS[units])) throw new FormatError(`Unknown unit “${units}” (expected ${Object.keys(UNITS).join(", ")}).`, "option");
  return { q: up === "z" ? Z_TO_Y : [0, 0, 0, 1], k: UNITS[units] };
}

/** True when a conversion changes nothing. */
export const isIdentityConversion = (c) => c.k === 1 && c.q[3] === 1;

/** The matrix of a conversion (or its inverse, for exports). */
export function conversionMatrix(c, { inverse = false } = {}) {
  if (!inverse) return compose([0, 0, 0], c.q, [c.k, c.k, c.k]);
  const qi = [-c.q[0], -c.q[1], -c.q[2], c.q[3]];
  return compose([0, 0, 0], qi, [1 / c.k, 1 / c.k, 1 / c.k]);
}

/**
 * Applies a conversion to an interchange scene in place: baked into the meshes when every node is a root with an
 * identity transform (OBJ, STL, PLY), else applied to the root nodes' transforms and their animation channels.
 */
export function convertScene(ir, c) {
  if (isIdentityConversion(c)) return ir;
  const roots = new Set(ir.scenes.flatMap((s) => s.nodes));
  const flat = ir.nodes.every((n, i) => roots.has(i) && !n.children.length && n.p.every((x) => x === 0) && n.q[3] === 1 && n.s.every((x) => x === 1) && !n.camera && !n.light);
  if (flat && !ir.animations.length) {
    const m = conversionMatrix(c);
    ir.meshes = ir.meshes.map((mesh) => ({ ...mesh, data: transformMesh(mesh.data, m) }));
    return ir;
  }
  for (const i of roots) {
    const n = ir.nodes[i];
    n.p = rotateVec(c.q, n.p).map((x) => x * c.k);
    n.q = normQuat(mulQuat(c.q, n.q));
    n.s = n.s.map((x) => x * c.k);
  }
  for (const a of ir.animations)
    for (const ch of a.channels) {
      if (!roots.has(ch.node)) continue;
      const v = ch.values;
      if (ch.path === "translation")
        for (let i = 0; i + 2 < v.length; i += 3) {
          const r = rotateVec(c.q, [v[i], v[i + 1], v[i + 2]]);
          v[i] = r[0] * c.k;
          v[i + 1] = r[1] * c.k;
          v[i + 2] = r[2] * c.k;
        }
      else if (ch.path === "scale") for (let i = 0; i < v.length; i++) v[i] *= c.k;
      else if (ch.path === "rotation")
        for (let i = 0; i + 3 < v.length; i += 4) {
          const r = mulQuat(c.q, [v[i], v[i + 1], v[i + 2], v[i + 3]]);
          for (let k = 0; k < 4; k++) v[i + k] = r[k];
        }
    }
  return ir;
}

/**
 * The meshes of a scene placed in world space: [{ node, name, mesh, mats, matrix }] for writers without a hierarchy
 * (OBJ, STL, PLY). Instances (EXT_mesh_gpu_instancing) are expanded.
 */
export function flattenScene(ir, sceneIndex = ir.scene || 0) {
  const out = [];
  const scene = ir.scenes[sceneIndex] || { nodes: ir.nodes.map((_, i) => i) };
  const visit = (i, parent, depth) => {
    const n = ir.nodes[i];
    if (!n || depth > 512) return;
    const m = mulMat(parent, compose(n.p, n.q, n.s));
    if (Number.isInteger(n.mesh) && ir.meshes[n.mesh]) {
      const list = n.instances?.length ? n.instances.map((t) => mulMat(m, compose(t.p, t.q, t.s))) : [m];
      for (const matrix of list) out.push({ node: i, name: n.name, mesh: ir.meshes[n.mesh], mats: n.mats || [], matrix });
    }
    for (const c of n.children) visit(c, m, depth + 1);
  };
  for (const r of scene.nodes) visit(r, IDENTITY, 0);
  return out;
}
