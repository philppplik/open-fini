// The software preview rasterizer (docs/concepts/world-studio.md §4.7). Pure: no DOM, no GPU; runs in Node, workers and
// the browser.
//
// Renders a World scene to an RGBA buffer: a z-buffer, Lambert shading with one key light and an ambient term, base
// colors and base-color textures (through a callback, since decoding PNG or JPEG is not this module's job), vertex
// colors, optional polygon edges. Used by `ofini world render --preview`, by thumbnails when no GPU is available, by
// the read-only fallback and by tests. The output is labeled approximate (`approximate: true`): no shadows, no image
// lighting, no PBR. It is never used for the editor viewport.
//
// Conventions follow the model (§3.1): meters, +Y up, right-handed, cameras look down −Z. The scene camera is used
// (its `track.target` too); without one, the camera frames everything from the front right. The key light is the
// scene's first visible directional light, or a light from the upper left of the camera.
//
// Public API
//   rasterize(model, {
//     width = 256, height = 256, scene?: sceneId, camera?: nodeId,
//     background = "#202024" | null (transparent), ambient = 0.25, edges = false, edgeColor = "#111111",
//     geometry?: (node, model) → MeshData | null      evaluated geometry for primitives, text, shapes (the kernel's)
//     texture?: (textureEntry, model) → { width, height, data: RGBA bytes (sRGB) } | null
//     hidden?: Set<nodeId>                              extra nodes to skip
//   }) → { width, height, data: Uint8ClampedArray, approximate: true, triangles, meshes }
//   frameBounds(bounds, aspect, fov) → { eye, target }   the automatic camera
import { readBody } from "./mesh-body.js";
import { drawable } from "./drawable.js";
import { pbrParams } from "./pbr.js";
import { hexToLinear, linearToSrgb, srgbToLinear } from "./tonemap.js";
import { multiply, sceneList, walk, worldMatrix } from "./tree.js";

const RAD = Math.PI / 180;

// ------------------------------------------------------------------------------------------------- small math

function invert4(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ];
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** View matrix (world → camera) looking from `eye` at `target`. */
function lookAt(eye, target, up = [0, 1, 0]) {
  const z = norm(sub(eye, target));
  let x = cross(up, z);
  if (Math.hypot(...x) < 1e-9) x = cross([0, 0, 1], z);
  x = norm(x);
  const y = cross(z, x);
  const world = [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, eye[0], eye[1], eye[2], 1];
  return invert4(world);
}

/** The automatic camera: the bounds' sphere seen from the front right, slightly above. */
export function frameBounds(bounds, aspect = 1, fov = 40) {
  const [min, max] = bounds;
  const target = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const r = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
  const half = Math.min(fov, fov * aspect) * RAD * 0.5;
  const dist = (r / Math.sin(half)) * 1.05;
  const d = norm([0.55, 0.45, 1]);
  return { eye: [target[0] + d[0] * dist, target[1] + d[1] * dist, target[2] + d[2] * dist], target };
}

// ------------------------------------------------------------------------------------------------- geometry

const bodyCache = new WeakMap(); // body bytes → MeshData
const drawCache = new WeakMap(); // MeshData → drawable

function meshDataOf(node, model, geometry) {
  if (typeof node.mesh === "string") {
    const entry = model.meshes?.[node.mesh];
    const body = entry?.body;
    if (body instanceof Uint8Array) {
      let m = bodyCache.get(body);
      if (!m) bodyCache.set(body, (m = readBody(body)));
      return m;
    }
  }
  return geometry ? geometry(node, model) || null : null;
}

function drawableOf(mesh) {
  let d = drawCache.get(mesh);
  if (!d) drawCache.set(mesh, (d = drawable(mesh)));
  return d;
}

// ------------------------------------------------------------------------------------------------- rasterizer

/**
 * Renders a scene of a World model to RGBA bytes (sRGB, straight alpha).
 * @param {object} model
 * @param {object} [o] see the header
 */
export function rasterize(model, o = {}) {
  const width = Math.max(1, Math.min(8192, Math.floor(o.width || 256)));
  const height = Math.max(1, Math.min(8192, Math.floor(o.height || 256)));
  const aspect = width / height;
  const sceneId = o.scene || sceneList(model)[0]?.id;
  const scene = model.scenes?.[sceneId];
  const ambient = typeof o.ambient === "number" ? o.ambient : 0.25;
  const hidden = o.hidden instanceof Set ? o.hidden : new Set();

  // what to draw
  const items = [];
  let keyLight = null;
  if (scene)
    walk(model, sceneId, (n) => {
      if (n.visible === false || hidden.has(n.id)) return false;
      if (n.type === "mesh" || n.type === "instance" || n.type === "text3d" || n.type === "shape3d") {
        const src = n.type === "instance" ? model.nodes[n.of] : n;
        const mesh = src ? meshDataOf(src, model, o.geometry) : null;
        if (mesh && mesh.corners.length) items.push({ node: n, mats: n.mats?.length ? n.mats : src.mats || [], d: drawableOf(mesh), m: worldMatrix(model, n.id) });
      } else if (n.type === "light" && n.light?.kind === "dir" && !keyLight) {
        const w = worldMatrix(model, n.id);
        keyLight = norm([w[8], w[9], w[10]]); // towards the light: the node's +Z (it shines down −Z)
      }
      return true;
    });

  // world bounds for the automatic camera and the edge depth tolerance
  const wmin = [Infinity, Infinity, Infinity];
  const wmax = [-Infinity, -Infinity, -Infinity];
  for (const it of items) {
    const [a, b] = it.d.bounds;
    for (let k = 0; k < 8; k++) {
      const p = [k & 1 ? b[0] : a[0], k & 2 ? b[1] : a[1], k & 4 ? b[2] : a[2]];
      const m = it.m;
      const w = [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
      for (let i = 0; i < 3; i++) {
        if (w[i] < wmin[i]) wmin[i] = w[i];
        if (w[i] > wmax[i]) wmax[i] = w[i];
      }
    }
  }
  const bounds = items.length ? [wmin, wmax] : [[-1, -1, -1], [1, 1, 1]];

  // camera
  const camId = o.camera || scene?.camera;
  const camNode = camId ? model.nodes?.[camId] : null;
  let view;
  let persp = true;
  let fov = 40;
  let orthoHalf = 1;
  let near = 0.01;
  if (camNode?.type === "camera") {
    const cam = camNode.cam || {};
    persp = cam.kind !== "ortho";
    fov = Number.isFinite(cam.fov) && cam.fov > 0 ? cam.fov : 39.6;
    orthoHalf = (Number.isFinite(cam.size) && cam.size > 0 ? cam.size : 2) / 2;
    near = Number.isFinite(cam.near) && cam.near > 0 ? cam.near : 0.01;
    const w = worldMatrix(model, camNode.id);
    const target = camNode.track?.target && model.nodes[camNode.track.target] ? worldMatrix(model, camNode.track.target) : null;
    view = target ? lookAt([w[12], w[13], w[14]], [target[12], target[13], target[14]], Array.isArray(camNode.track.up) ? camNode.track.up : [0, 1, 0]) : invert4(w);
  }
  if (!view) {
    const f = frameBounds(bounds, aspect, fov);
    view = lookAt(f.eye, f.target);
    near = Math.max(1e-4, Math.hypot(...sub(f.eye, f.target)) * 1e-3);
  }
  const camWorld = invert4(view);
  const light = keyLight || norm([camWorld[0] * -0.35 + camWorld[4] * 0.55 + camWorld[8] * 0.75, camWorld[1] * -0.35 + camWorld[5] * 0.55 + camWorld[9] * 0.75, camWorld[2] * -0.35 + camWorld[6] * 0.55 + camWorld[10] * 0.75]);
  const fy = persp ? 1 / Math.tan((fov * RAD) / 2) : 1 / orthoHalf;
  const fx = fy / aspect;

  // buffers
  const color = new Float32Array(width * height * 4);
  const bg = o.background === null ? null : hexToLinear(o.background || "#202024");
  if (bg) for (let i = 0; i < width * height; i++) color.set([bg[0], bg[1], bg[2], 1], i * 4);
  const depth = new Float32Array(width * height).fill(-Infinity);
  let triangles = 0;

  // one clipped, projected vertex: screen x, y, depth key, 1/w and attributes (normal, uv, color)
  const project = (vx, vy, vz) => {
    const inv = persp ? 1 / -vz : 1;
    const nx = persp ? fx * vx * inv : fx * vx;
    const ny = persp ? fy * vy * inv : fy * vy;
    return [(nx * 0.5 + 0.5) * width, (0.5 - ny * 0.5) * height, persp ? inv : vz, inv];
  };

  const textureCache = new Map();
  const texOf = (id) => {
    if (!id || !o.texture) return null;
    if (!textureCache.has(id)) {
      const entry = model.textures?.[id];
      const img = entry ? o.texture(entry, model) : null;
      textureCache.set(id, img && img.width > 0 && img.height > 0 && img.data?.length >= img.width * img.height * 4 ? img : null);
    }
    return textureCache.get(id);
  };

  for (const it of items) {
    const { d, m } = it;
    const mv = multiply(view, m);
    const nmat = invert4(m); // normal matrix = transpose(inverse(m)) (upper 3 × 3)
    const C = d.positions.length / 3;
    const vp = new Float32Array(C * 3);
    const wn = new Float32Array(C * 3);
    for (let c = 0; c < C; c++) {
      const x = d.positions[c * 3], y = d.positions[c * 3 + 1], z = d.positions[c * 3 + 2];
      vp[c * 3] = mv[0] * x + mv[4] * y + mv[8] * z + mv[12];
      vp[c * 3 + 1] = mv[1] * x + mv[5] * y + mv[9] * z + mv[13];
      vp[c * 3 + 2] = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
      if (nmat) {
        const a = d.normals[c * 3], b = d.normals[c * 3 + 1], e = d.normals[c * 3 + 2];
        const n = norm([nmat[0] * a + nmat[1] * b + nmat[2] * e, nmat[4] * a + nmat[5] * b + nmat[6] * e, nmat[8] * a + nmat[9] * b + nmat[10] * e]);
        wn.set(n, c * 3);
      }
    }
    for (const g of d.groups) {
      const matId = it.mats[g.mat] ?? it.mats[0];
      const p = pbrParams(matId ? model.materials?.[matId] : null);
      const tex = texOf(p.baseColorTexture);
      const emissive = hexToLinear(p.emissive).map((v) => v * p.emissiveStrength);
      const blend = p.blend === "blend" && p.alpha < 1;
      const cullBack = p.side === "front";
      const cullFront = p.side === "back";
      for (let t = g.start; t < g.start + g.count; t += 3) {
        const ids = [d.index[t], d.index[t + 1], d.index[t + 2]];
        // clip against the near plane in view space
        let poly = ids.map((c) => ({ c, w: 1, v: [vp[c * 3], vp[c * 3 + 1], vp[c * 3 + 2]] }));
        if (poly.some((q) => q.v[2] > -near)) poly = clipNear(poly, near);
        if (poly.length < 3) continue;
        const pts = poly.map((q) => ({ q, s: project(q.v[0], q.v[1], q.v[2]) }));
        // facing: signed area in screen space (y down) of the first triangle
        const area = (pts[1].s[0] - pts[0].s[0]) * (pts[2].s[1] - pts[0].s[1]) - (pts[2].s[0] - pts[0].s[0]) * (pts[1].s[1] - pts[0].s[1]);
        const front = area < 0;
        if ((cullBack && !front) || (cullFront && front)) continue;
        triangles++;
        const flip = !front ? -1 : 1;
        for (let k = 1; k + 1 < pts.length; k++) fill(pts[0], pts[k], pts[k + 1]);
        function fill(A, B, Cv) {
          const x0 = Math.max(0, Math.floor(Math.min(A.s[0], B.s[0], Cv.s[0])));
          const x1 = Math.min(width - 1, Math.ceil(Math.max(A.s[0], B.s[0], Cv.s[0])));
          const y0 = Math.max(0, Math.floor(Math.min(A.s[1], B.s[1], Cv.s[1])));
          const y1 = Math.min(height - 1, Math.ceil(Math.max(A.s[1], B.s[1], Cv.s[1])));
          const den = (B.s[1] - Cv.s[1]) * (A.s[0] - Cv.s[0]) + (Cv.s[0] - B.s[0]) * (A.s[1] - Cv.s[1]);
          if (!den || x0 > x1 || y0 > y1) return;
          for (let y = y0; y <= y1; y++) {
            const py = y + 0.5;
            for (let x = x0; x <= x1; x++) {
              const px = x + 0.5;
              const b0 = ((B.s[1] - Cv.s[1]) * (px - Cv.s[0]) + (Cv.s[0] - B.s[0]) * (py - Cv.s[1])) / den;
              const b1 = ((Cv.s[1] - A.s[1]) * (px - Cv.s[0]) + (A.s[0] - Cv.s[0]) * (py - Cv.s[1])) / den;
              const b2 = 1 - b0 - b1;
              if (b0 < -1e-7 || b1 < -1e-7 || b2 < -1e-7) continue;
              const key = b0 * A.s[2] + b1 * B.s[2] + b2 * Cv.s[2];
              const i = y * width + x;
              if (key <= depth[i]) continue;
              // perspective-correct weights
              const w0 = b0 * A.s[3], w1 = b1 * B.s[3], w2 = b2 * Cv.s[3];
              const ws = w0 + w1 + w2 || 1;
              const attr = (get) => (get(A.q) * w0 + get(B.q) * w1 + get(Cv.q) * w2) / ws;
              const nx = attr((q) => lerpAttr(q, wn, 3, 0)) * flip;
              const ny = attr((q) => lerpAttr(q, wn, 3, 1)) * flip;
              const nz = attr((q) => lerpAttr(q, wn, 3, 2)) * flip;
              const nl = Math.hypot(nx, ny, nz) || 1;
              const lambert = Math.max(0, (nx * light[0] + ny * light[1] + nz * light[2]) / nl);
              let [r, gg, b] = p.baseColorLinear;
              if (tex && d.uvs) {
                const u = attr((q) => lerpAttr(q, d.uvs, 2, 0));
                const v = attr((q) => lerpAttr(q, d.uvs, 2, 1));
                const tx = ((Math.floor((u - Math.floor(u)) * tex.width) % tex.width) + tex.width) % tex.width;
                const ty = ((Math.floor((v - Math.floor(v)) * tex.height) % tex.height) + tex.height) % tex.height;
                const ti = (ty * tex.width + tx) * 4;
                r *= srgbToLinear(tex.data[ti] / 255);
                gg *= srgbToLinear(tex.data[ti + 1] / 255);
                b *= srgbToLinear(tex.data[ti + 2] / 255);
              }
              if (d.colors) {
                r *= attr((q) => lerpAttr(q, d.colors, 4, 0));
                gg *= attr((q) => lerpAttr(q, d.colors, 4, 1));
                b *= attr((q) => lerpAttr(q, d.colors, 4, 2));
              }
              const light1 = ambient + (1 - ambient) * lambert;
              r = r * light1 + emissive[0];
              gg = gg * light1 + emissive[1];
              b = b * light1 + emissive[2];
              const o4 = i * 4;
              if (blend) {
                const a = p.alpha;
                color[o4] = r * a + color[o4] * (1 - a);
                color[o4 + 1] = gg * a + color[o4 + 1] * (1 - a);
                color[o4 + 2] = b * a + color[o4 + 2] * (1 - a);
                color[o4 + 3] = a + color[o4 + 3] * (1 - a);
              } else {
                color[o4] = r;
                color[o4 + 1] = gg;
                color[o4 + 2] = b;
                color[o4 + 3] = 1;
                depth[i] = key;
              }
            }
          }
        }
      }
    }
    if (o.edges) drawEdges(it, vp);
  }

  function drawEdges(it, vp) {
    const ec = hexToLinear(o.edgeColor || "#111111");
    const { d } = it;
    // polygon outlines: consecutive triangles of a fan share the polygon; draw the triangle edges that are polygon
    // edges (the fan's diagonals are interior): edge (s, s+1), (s+k, s+k+1) and the closing (s+n-1, s)
    const seen = new Set();
    for (let t = 0; t < d.index.length; t += 3) {
      const s = d.index[t];
      const a = d.index[t + 1];
      const b = d.index[t + 2];
      const pairs = [[a, b]];
      if (a === s + 1) pairs.push([s, a]);
      const nextIsSameFace = t + 3 < d.index.length && d.index[t + 3] === s && d.index[t + 4] === b;
      if (!nextIsSameFace) pairs.push([b, s]);
      for (const [c0, c1] of pairs) {
        const k = c0 < c1 ? `${c0},${c1}` : `${c1},${c0}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const p0 = [vp[c0 * 3], vp[c0 * 3 + 1], vp[c0 * 3 + 2]];
        const p1 = [vp[c1 * 3], vp[c1 * 3 + 1], vp[c1 * 3 + 2]];
        if (p0[2] > -near || p1[2] > -near) continue;
        line(project(...p0), project(...p1), ec);
      }
    }
  }

  function line(a, b, ec) {
    const steps = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), 1));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = Math.floor(a[0] + (b[0] - a[0]) * t);
      const y = Math.floor(a[1] + (b[1] - a[1]) * t);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const key = a[2] + (b[2] - a[2]) * t;
      const i = y * width + x;
      const eps = persp ? Math.abs(depth[i]) * 0.004 : 0.004 * Math.hypot(...sub(bounds[1], bounds[0]));
      if (key < depth[i] - eps) continue;
      color[i * 4] = ec[0];
      color[i * 4 + 1] = ec[1];
      color[i * 4 + 2] = ec[2];
      color[i * 4 + 3] = 1;
    }
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const a = color[i * 4 + 3];
    data[i * 4] = Math.round(linearToSrgb(color[i * 4]) * 255);
    data[i * 4 + 1] = Math.round(linearToSrgb(color[i * 4 + 1]) * 255);
    data[i * 4 + 2] = Math.round(linearToSrgb(color[i * 4 + 2]) * 255);
    data[i * 4 + 3] = Math.round(Math.min(1, a) * 255);
  }
  return { width, height, data, approximate: true, triangles, meshes: items.length };
}

/** An attribute of a clipped vertex: corner attributes, or the blend of two corners for a vertex the clip created. */
function lerpAttr(q, arr, n, k) {
  if (q.mix) return lerpAttr(q.mix[0], arr, n, k) * (1 - q.mix[2]) + lerpAttr(q.mix[1], arr, n, k) * q.mix[2];
  return arr[q.c * n + k];
}

/** Sutherland–Hodgman against the plane z = −near (keeps z ≤ −near). */
function clipNear(poly, near) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ain = a.v[2] <= -near;
    const bin = b.v[2] <= -near;
    if (ain) out.push(a);
    if (ain !== bin) {
      const t = (-near - a.v[2]) / (b.v[2] - a.v[2]);
      out.push({ mix: [a, b, t], v: [a.v[0] + (b.v[0] - a.v[0]) * t, a.v[1] + (b.v[1] - a.v[1]) * t, -near] });
    }
  }
  return out;
}
