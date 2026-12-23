// Picking mesh elements on screen for edit mode (docs/concepts/world-studio.md §4.8, §17.1). Pure: no DOM, no GPU;
// tested in Node (tests/world/edit.test.js).
//
// The mesh is projected once per view into typed arrays, and a small software rasterizer fills an id and depth buffer
// (face per pixel) when something asks for visibility. Both work the same on WebGPU, WebGL 2 and in tests, answer
// synchronously, and are reused until the view, the object's transform or the mesh changes; a click on a mesh of
// 100,000 triangles costs a few milliseconds.
//
// Public API
//   createScreen({ mesh, matrix, lens, w, h }) → screen
//     screen.x, .y                     vertex positions in pixels (NaN behind the camera)
//     screen.vertexAt(px, py, { through, radius, skip }) → vertex | -1
//     screen.edgeAt(px, py, { through, radius, skip }) → edge | -1       (edge ids of the half-edge index)
//     screen.faceAt(px, py) → face | -1
//     screen.region(shape, mode, { through }) → indices            mode "v" | "e" | "f"
//     screen.vertexVisible(v) / screen.edgePoint(edge, px, py) → { t, d }   the nearest point of an edge on screen
//                                    shape: a region of edit/regions.js
//   triangles(mesh) → { index (vertices, 3 per triangle), face (per triangle) }
import { topology } from "../../engine/world/mesh/halfedge.js";
import { faceNormalInto } from "../../engine/world/mesh/mesh.js";
import { faceTriangles } from "../../engine/world/drawable.js";

const EPS = 0.004; // relative depth tolerance: an element on the surface counts as visible
const MAX_PIXELS = 1400000; // larger viewports use a buffer of half the size

// ------------------------------------------------------------------------------------------------ triangles

const triCache = new WeakMap(); // corners array (shared by meshes that differ only in positions) → triangles

export function triangles(m) {
  let t = triCache.get(m.corners);
  if (t) return t;
  const nf = m.faceStart.length - 1;
  const index = new Uint32Array(Math.max(0, m.corners.length - 2 * nf) * 3);
  const face = new Uint32Array(index.length / 3);
  const n = [0, 0, 0];
  let k = 0;
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const size = m.faceStart[f + 1] - s;
    let list = null;
    if (size > 3) {
      faceNormalInto(m, f, n);
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      list = faceTriangles(m.positions, m.corners, s, size, [n[0] / l, n[1] / l, n[2] / l]);
    }
    for (let i = 0; i + 2 < size; i++) {
      face[k / 3] = f;
      index[k++] = m.corners[s + (list ? list[i * 3] : 0)];
      index[k++] = m.corners[s + (list ? list[i * 3 + 1] : i + 1)];
      index[k++] = m.corners[s + (list ? list[i * 3 + 2] : i + 2)];
    }
  }
  t = { index, face };
  triCache.set(m.corners, t);
  return t;
}

// ------------------------------------------------------------------------------------------------ the screen

export function createScreen({ mesh, matrix: W, lens: l, w, h }) {
  const nv = mesh.positions.length / 3;
  const near = l.ortho ? -Infinity : Math.max(l.near, 1e-4);
  const aspect = w / Math.max(1, h);
  const half = l.ortho ? l.size : Math.tan((l.fov * Math.PI) / 360);
  const kx = w / 2 / (half * aspect);
  const ky = h / 2 / half;
  // rows of the view transform applied to local positions
  const row = (a) => [a[0] * W[0] + a[1] * W[1] + a[2] * W[2], a[0] * W[4] + a[1] * W[5] + a[2] * W[6], a[0] * W[8] + a[1] * W[9] + a[2] * W[10], a[0] * (W[12] - l.eye[0]) + a[1] * (W[13] - l.eye[1]) + a[2] * (W[14] - l.eye[2])];
  const R = row(l.right);
  const U = row(l.up);
  const B = row(l.back);
  const vx = new Float32Array(nv); // view space
  const vy = new Float32Array(nv);
  const vz = new Float32Array(nv); // distance in front of the eye
  const X = new Float32Array(nv); // pixels
  const Y = new Float32Array(nv);
  const D = new Float32Array(nv); // nearness, linear on screen: 1 / distance, or −distance when orthographic
  const p = mesh.positions;
  for (let v = 0, i = 0; v < nv; v++, i += 3) {
    const x = p[i];
    const y = p[i + 1];
    const z = p[i + 2];
    const cz = -(B[0] * x + B[1] * y + B[2] * z + B[3]);
    vx[v] = R[0] * x + R[1] * y + R[2] * z + R[3];
    vy[v] = U[0] * x + U[1] * y + U[2] * z + U[3];
    vz[v] = cz;
    if (cz <= near) {
      X[v] = Y[v] = NaN;
      continue;
    }
    const q = l.ortho ? 1 : 1 / cz;
    X[v] = w / 2 + vx[v] * q * kx;
    Y[v] = h / 2 - vy[v] * q * ky;
    D[v] = l.ortho ? -cz : q;
  }

  // ---------------------------------------------------------------------------------------------- id and depth buffer
  const s = w * h > MAX_PIXELS ? 0.5 : 1;
  const bw = Math.max(1, Math.ceil(w * s));
  const bh = Math.max(1, Math.ceil(h * s));
  let ids = null; // face + 1 per pixel
  let zbuf = null;
  // the part of the buffer that is filled: a click needs a few pixels, a box what it covers
  let win = [0, 0, -1, -1];

  function tri(ax, ay, ad, bx, by, bd, cx, cy, cd, id) {
    let area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) return;
    if (area < 0) {
      [bx, by, bd, cx, cy, cd] = [cx, cy, cd, bx, by, bd];
      area = -area;
    }
    const x0 = Math.max(win[0], Math.ceil(Math.min(ax, bx, cx) - 0.5));
    const x1 = Math.min(win[2], Math.floor(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(win[1], Math.ceil(Math.min(ay, by, cy) - 0.5));
    const y1 = Math.min(win[3], Math.floor(Math.max(ay, by, cy) - 0.5));
    if (x0 > x1 || y0 > y1) return;
    const inv = 1 / area;
    const e0x = by - cy;
    const e1x = cy - ay;
    const e2x = ay - by;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      const px = x0 + 0.5;
      let w0 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
      let w1 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
      let w2 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      for (let x = x0, o = y * bw + x0; x <= x1; x++, o++) {
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          const d = (w0 * ad + w1 * bd + w2 * cd) * inv;
          if (d > zbuf[o]) {
            zbuf[o] = d;
            ids[o] = id;
          }
        }
        w0 += e0x;
        w1 += e1x;
        w2 += e2x;
      }
    }
  }

  /** Fills the buffer for the pixels x0…x1, y0…y1 of the viewport (and what a neighboring question would need). */
  function raster(x0 = 0, y0 = 0, x1 = w, y1 = h) {
    const want = [Math.max(0, Math.floor(x0 * s)), Math.max(0, Math.floor(y0 * s)), Math.min(bw - 1, Math.floor(x1 * s)), Math.min(bh - 1, Math.floor(y1 * s))];
    if (want[0] > want[2] || want[1] > want[3]) return;
    if (want[0] >= win[0] && want[1] >= win[1] && want[2] <= win[2] && want[3] <= win[3]) return;
    win = [Math.max(0, want[0] - 48), Math.max(0, want[1] - 48), Math.min(bw - 1, want[2] + 48), Math.min(bh - 1, want[3] + 48)];
    if (!ids) {
      ids = new Uint32Array(bw * bh);
      zbuf = new Float32Array(bw * bh);
    }
    ids.fill(0);
    zbuf.fill(-Infinity);
    const { index, face } = triangles(mesh);
    const poly = [];
    for (let k = 0, i = 0; k < face.length; k++, i += 3) {
      const a = index[i];
      const b = index[i + 1];
      const c = index[i + 2];
      if (vz[a] > near && vz[b] > near && vz[c] > near) {
        tri(X[a] * s, Y[a] * s, D[a], X[b] * s, Y[b] * s, D[b], X[c] * s, Y[c] * s, D[c], face[k] + 1);
        continue;
      }
      if (vz[a] <= near && vz[b] <= near && vz[c] <= near) continue;
      // cut at the near plane
      poly.length = 0;
      const vs = [a, b, c];
      for (let j = 0; j < 3; j++) {
        const u = vs[j];
        const v = vs[(j + 1) % 3];
        if (vz[u] > near) poly.push([X[u] * s, Y[u] * s, D[u]]);
        if (vz[u] > near !== vz[v] > near) poly.push(cut(u, v).map((q, j2) => (j2 < 2 ? q * s : q)));
      }
      for (let j = 1; j + 1 < poly.length; j++) tri(...poly[0], ...poly[j], ...poly[j + 1], face[k] + 1);
    }
  }

  /** Where the segment u–v crosses the near plane: [x, y, nearness] (perspective only). */
  function cut(u, v) {
    const t = (near * 1.0001 - vz[u]) / (vz[v] - vz[u]);
    const q = 1 / (near * 1.0001);
    return [w / 2 + (vx[u] + (vx[v] - vx[u]) * t) * q * kx, h / 2 - (vy[u] + (vy[v] - vy[u]) * t) * q * ky, q];
  }

  const tol = (d) => (l.ortho ? Math.max(1e-5, l.size * EPS) : d * EPS);

  /** True when a point at (x, y) with nearness d is not behind the surface; `own(face)` accepts its own faces nearby. */
  function visibleAt(x, y, d, own) {
    raster(x - 2, y - 2, x + 2, y + 2);
    const bx = Math.floor(x * s);
    const by = Math.floor(y * s);
    if (bx < 0 || by < 0 || bx >= bw || by >= bh) return false;
    if (d >= zbuf[by * bw + bx] - tol(d)) return true;
    for (let j = Math.max(0, by - 1); j <= Math.min(bh - 1, by + 1); j++)
      for (let i = Math.max(0, bx - 1); i <= Math.min(bw - 1, bx + 1); i++) {
        const id = ids[j * bw + i];
        if (id && own(id - 1)) return true;
      }
    return false;
  }

  const t = topology(mesh);

  function vertexVisible(v) {
    if (!(vz[v] > near)) return false;
    return visibleAt(X[v], Y[v], D[v], (f) => {
      for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) if (t.cFace[t.vOutList[i]] === f) return true;
      return false;
    });
  }

  const seg = [0, 0, 0, 0, 0, 0]; // x, y, nearness of both ends of the edge last asked for
  function edgeSegment(e) {
    const a = t.edgeV[e * 2];
    const b = t.edgeV[e * 2 + 1];
    const fa = vz[a] > near;
    const fb = vz[b] > near;
    if (!fa && !fb) return false;
    const pa = fa ? null : cut(a, b);
    const pb = fb ? null : cut(b, a);
    seg[0] = fa ? X[a] : pa[0];
    seg[1] = fa ? Y[a] : pa[1];
    seg[2] = fa ? D[a] : pa[2];
    seg[3] = fb ? X[b] : pb[0];
    seg[4] = fb ? Y[b] : pb[1];
    seg[5] = fb ? D[b] : pb[2];
    return true;
  }
  const edgeOwn = (e) => (f) => {
    for (let c = mesh.faceStart[f]; c < mesh.faceStart[f + 1]; c++) if (t.cEdge[c] === e) return true;
    return false;
  };
  const nearestOn = (px, py) => {
    const dx = seg[3] - seg[0];
    const dy = seg[4] - seg[1];
    const l2 = dx * dx + dy * dy;
    return l2 > 0 ? Math.max(0, Math.min(1, ((px - seg[0]) * dx + (py - seg[1]) * dy) / l2)) : 0;
  };
  // the ends of a hidden edge touch visible corners, so visibility is asked a little inside
  const inner = (k) => Math.max(0.04, Math.min(0.96, k));
  const at = (k) => [seg[0] + (seg[3] - seg[0]) * k, seg[1] + (seg[4] - seg[1]) * k, seg[2] + (seg[5] - seg[2]) * k];

  return {
    w,
    h,
    x: X,
    y: Y,
    depth: vz,
    vertexVisible,
    vertexAt(px, py, { through = false, radius = 14, skip = null } = {}) {
      const list = [];
      for (let v = 0; v < nv; v++) {
        const d = (X[v] - px) ** 2 + (Y[v] - py) ** 2;
        if (d <= radius * radius && !skip?.(v)) list.push([d, v]);
      }
      // several vertices on one pixel: the front one
      list.sort((a, b) => (Math.abs(a[0] - b[0]) > 1 ? a[0] - b[0] : D[b[1]] - D[a[1]]));
      for (const [, v] of list) if (through || vertexVisible(v)) return v;
      return -1;
    },
    edgeAt(px, py, { through = false, radius = 12, skip = null } = {}) {
      const list = [];
      for (let e = 0; e < t.ne; e++) {
        if (!edgeSegment(e) || skip?.(e)) continue;
        if (Math.min(seg[0], seg[3]) - radius > px || Math.max(seg[0], seg[3]) + radius < px || Math.min(seg[1], seg[4]) - radius > py || Math.max(seg[1], seg[4]) + radius < py) continue;
        const k = nearestOn(px, py);
        const q = at(k);
        const d = (q[0] - px) ** 2 + (q[1] - py) ** 2;
        const i = at(inner(k));
        if (d <= radius * radius) list.push([d, e, i[2], i[0], i[1]]);
      }
      list.sort((a, b) => (Math.abs(a[0] - b[0]) > 1 ? a[0] - b[0] : b[2] - a[2]));
      for (const [, e, d, x, y] of list) if (through || visibleAt(x, y, d, edgeOwn(e))) return e;
      return -1;
    },
    faceAt(px, py) {
      raster(px, py, px, py);
      const bx = Math.floor(px * s);
      const by = Math.floor(py * s);
      return bx < 0 || by < 0 || bx >= bw || by >= bh ? -1 : ids[by * bw + bx] - 1;
    },
    /** Parameter (0 at the edge's first vertex) and distance in pixels of the point of an edge nearest to (px, py). */
    edgePoint(e, px, py) {
      if (!edgeSegment(e)) return null;
      const k = nearestOn(px, py);
      const q = at(k);
      return { t: k, d: Math.hypot(q[0] - px, q[1] - py), x: q[0], y: q[1] };
    },
    region(shape, mode, { through = false } = {}) {
      const [x0, y0, x1, y1] = shape.box;
      const out = [];
      if (!through) raster(x0 - 2, y0 - 2, x1 + 2, y1 + 2);
      if (mode === "v") {
        for (let v = 0; v < nv; v++) if (X[v] >= x0 && X[v] <= x1 && Y[v] >= y0 && Y[v] <= y1 && shape.has(X[v], Y[v]) && (through || vertexVisible(v))) out.push(v);
      } else if (mode === "e") {
        for (let e = 0; e < t.ne; e++) {
          if (!edgeSegment(e)) continue;
          if (Math.min(seg[0], seg[3]) > x1 || Math.max(seg[0], seg[3]) < x0 || Math.min(seg[1], seg[4]) > y1 || Math.max(seg[1], seg[4]) < y0) continue;
          const n = Math.min(200, Math.max(2, Math.ceil(Math.hypot(seg[3] - seg[0], seg[4] - seg[1]) / 3)));
          const own = edgeOwn(e);
          for (let i = 0; i <= n; i++) {
            const q = at(inner(i / n));
            if (shape.has(q[0], q[1]) && (through || visibleAt(q[0], q[1], q[2], own))) {
              out.push(e);
              break;
            }
          }
        }
      } else if (through) {
        // through the surface a face counts by its center, so a box does not catch every face it brushes
        for (let f = 0; f < t.nf; f++) {
          let cx = 0;
          let cy = 0;
          const n = mesh.faceStart[f + 1] - mesh.faceStart[f];
          for (let c = mesh.faceStart[f]; c < mesh.faceStart[f + 1]; c++) {
            cx += X[mesh.corners[c]] / n;
            cy += Y[mesh.corners[c]] / n;
          }
          if (shape.has(cx, cy)) out.push(f);
        }
      } else {
        const seen = new Uint8Array(t.nf);
        for (let y = Math.max(0, Math.floor(y0 * s)); y <= Math.min(bh - 1, Math.floor(y1 * s)); y++)
          for (let x = Math.max(0, Math.floor(x0 * s)); x <= Math.min(bw - 1, Math.floor(x1 * s)); x++) {
            const id = ids[y * bw + x];
            if (id && !seen[id - 1] && shape.has((x + 0.5) / s, (y + 0.5) / s)) seen[id - 1] = 1;
          }
        for (let f = 0; f < t.nf; f++) if (seen[f]) out.push(f);
      }
      return out;
    },
  };
}
