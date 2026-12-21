// Mesh gradients ("gradient mesh", German "Netzverlauf"): a rows × cols grid of Coons patches whose corners carry
// colors. Pure: no DOM, no canvas. Runs in the browser, in workers and in Node, and is deterministic (same input,
// same bytes).
//
// Model (unit space: 0..1 is the bounding box of the painted shape, like the other gradients of the paint model):
//   { type: "mesh", rows, cols, smooth, points }
//   rows, cols   number of patches down and across (1..MESH_MAX)
//   smooth       true: bicubic (Catmull-Rom) color interpolation, continuous in color and slope across patch borders;
//                false: bilinear colors per patch (PDF shading type 6 style)
//   points       (rows + 1) × (cols + 1) grid points, row-major: { x, y, color: "#rrggbb", alpha, l, r, t, b }
//                l / r / t / b are the Bézier handles towards the left / right / upper / lower neighbor as offsets
//                [dx, dy] from the point. Handles that point outside the grid are kept at [0, 0].
//
// Patch (i, j) has the corners P00 = point(i, j), P10 = point(i, j + 1), P01 = point(i + 1, j), P11 = point(i + 1, j + 1);
// u runs along the columns, v along the rows. Its four boundary curves are cubic Béziers built from the corners and
// their handles, and the surface is the bilinearly blended Coons patch of those curves. Splitting a patch along an
// iso-line is exact (the Coons space is closed under restriction to a sub-rectangle and an iso-curve of a Coons patch
// with cubic boundaries is itself cubic), so adding rows and columns keeps the surface.
//
// Rasterization subdivides every patch into a grid of small cells (adaptive to the patch size in pixels), evaluates
// positions and premultiplied colors at the cell corners once (shared corners are shared vertices, so the triangles
// are watertight) and fills the triangles with Gouraud shading in 1/16 pixel fixed point with a consistent tie rule.
//
// Public API
//   createMesh({ rows, cols, colors, smooth, x, y, w, h }) → mesh       a straight grid over a unit rectangle
//   normalizeMesh(any) → mesh | null                                  sanitized copy of untrusted data
//   isMesh(f)                                                         fill.type === "mesh" with a usable grid
//   pointIndex(mesh, row, col)                                        index into mesh.points
//   evalPoint(mesh, i, j, u, v) → [x, y]                              position on patch (i, j)
//   evalColor(mesh, i, j, u, v) → [r, g, b, a]                        color (r, g, b 0..255 straight, a 0..1)
//   locate(mesh, x, y) → { i, j, u, v } | null                        the patch parameters under a unit point
//   insertColumn(mesh, j, u) / insertRow(mesh, i, v) → mesh          split a column / row of patches
//   removeColumn(mesh, c) / removeRow(mesh, r) → mesh                remove an interior grid line
//   meshBounds(mesh) → { x, y, w, h }                                 unit-space bounds of the surface
//   meshKey(mesh) → string                                            stable cache key
//   averageColor(mesh) → { color, alpha }                             fallback paint where a mesh cannot be drawn
//   rasterizeMesh(mesh, { width, height, transform?, data?, tolerance? }) → { width, height, data }
//       transform maps unit space to pixels ([a, b, c, d, e, f], default: the unit square fills width × height);
//       data (Uint8ClampedArray, straight RGBA) is drawn into when given, otherwise a cleared buffer is allocated.

export const MESH_MAX = 24;
const LIMIT = 64; // coordinates and handles are clamped to ±LIMIT unit boxes

// ------------------------------------------------------------------------------------------------ colors

function parseHex(s) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(s || "").trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = (k) => parseInt(h.slice(k, k + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}

const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
const toHex = (r, g, b) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** { color: "#rrggbb", alpha } from a color string or { color, alpha }. */
function normColor(c) {
  if (c && typeof c === "object") {
    const p = parseHex(c.color) || { r: 0, g: 0, b: 0, a: 1 };
    const alpha = Number.isFinite(c.alpha) ? Math.max(0, Math.min(1, c.alpha)) : 1;
    return { color: toHex(p.r, p.g, p.b), alpha: alpha * p.a };
  }
  const p = parseHex(c) || { r: 255, g: 255, b: 255, a: 1 };
  return { color: toHex(p.r, p.g, p.b), alpha: p.a };
}

// ------------------------------------------------------------------------------------------------ model

export const pointIndex = (mesh, row, col) => row * (mesh.cols + 1) + col;
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
const fin = (v, d = 0) => (Number.isFinite(v) ? Math.max(-LIMIT, Math.min(LIMIT, v)) : d);
const handle = (h) => (Array.isArray(h) ? [fin(h[0]), fin(h[1])] : [0, 0]);

/**
 * A straight grid over the rectangle (x, y, w, h) of unit space.
 * `colors`: an array of colors (row-major, repeated when short) or (row, col) → color.
 */
export function createMesh({ rows = 1, cols = 1, colors, smooth = true, x = 0, y = 0, w = 1, h = 1 } = {}) {
  rows = clampInt(rows, 1, MESH_MAX);
  cols = clampInt(cols, 1, MESH_MAX);
  const hx = w / cols / 3;
  const hy = h / rows / 3;
  const points = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      const raw = typeof colors === "function" ? colors(r, c) : Array.isArray(colors) && colors.length ? colors[(r * (cols + 1) + c) % colors.length] : "#ffffff";
      const { color, alpha } = normColor(raw);
      points.push({
        x: x + (w * c) / cols, y: y + (h * r) / rows, color, alpha,
        l: c > 0 ? [-hx, 0] : [0, 0], r: c < cols ? [hx, 0] : [0, 0],
        t: r > 0 ? [0, -hy] : [0, 0], b: r < rows ? [0, hy] : [0, 0],
      });
    }
  return { type: "mesh", rows, cols, smooth: smooth !== false, points };
}

/** A sanitized deep copy (untrusted documents, paste, plugins); null when the data cannot form a mesh. */
export function normalizeMesh(m) {
  if (!m || typeof m !== "object" || !Array.isArray(m.points)) return null;
  const rows = clampInt(m.rows, 1, MESH_MAX);
  const cols = clampInt(m.cols, 1, MESH_MAX);
  if (rows !== m.rows || cols !== m.cols || m.points.length !== (rows + 1) * (cols + 1)) return null;
  const points = m.points.map((p, k) => {
    const r = Math.floor(k / (cols + 1));
    const c = k % (cols + 1);
    const q = p && typeof p === "object" ? p : {};
    const { color, alpha } = normColor({ color: q.color, alpha: q.alpha });
    return {
      x: fin(q.x), y: fin(q.y), color, alpha,
      l: c > 0 ? handle(q.l) : [0, 0], r: c < cols ? handle(q.r) : [0, 0],
      t: r > 0 ? handle(q.t) : [0, 0], b: r < rows ? handle(q.b) : [0, 0],
    };
  });
  return { type: "mesh", rows, cols, smooth: m.smooth !== false, points };
}

export const isMesh = (f) => !!f && f.type === "mesh" && Array.isArray(f.points) && f.rows >= 1 && f.cols >= 1 && f.points.length === (f.rows + 1) * (f.cols + 1);

const clonePoint = (p) => ({ x: p.x, y: p.y, color: p.color, alpha: p.alpha, l: [p.l[0], p.l[1]], r: [p.r[0], p.r[1]], t: [p.t[0], p.t[1]], b: [p.b[0], p.b[1]] });

// ------------------------------------------------------------------------------------------------ geometry

/** The 12 boundary control points of patch (i, j) as a Float64Array: top (4), bottom (4), left (4), right (4) x/y pairs. */
function patchControls(mesh, i, j, out = new Float64Array(32)) {
  const P = mesh.points;
  const a = P[pointIndex(mesh, i, j)];
  const b = P[pointIndex(mesh, i, j + 1)];
  const c = P[pointIndex(mesh, i + 1, j)];
  const d = P[pointIndex(mesh, i + 1, j + 1)];
  // top: a → b
  out[0] = a.x; out[1] = a.y; out[2] = a.x + a.r[0]; out[3] = a.y + a.r[1]; out[4] = b.x + b.l[0]; out[5] = b.y + b.l[1]; out[6] = b.x; out[7] = b.y;
  // bottom: c → d
  out[8] = c.x; out[9] = c.y; out[10] = c.x + c.r[0]; out[11] = c.y + c.r[1]; out[12] = d.x + d.l[0]; out[13] = d.y + d.l[1]; out[14] = d.x; out[15] = d.y;
  // left: a → c
  out[16] = a.x; out[17] = a.y; out[18] = a.x + a.b[0]; out[19] = a.y + a.b[1]; out[20] = c.x + c.t[0]; out[21] = c.y + c.t[1]; out[22] = c.x; out[23] = c.y;
  // right: b → d
  out[24] = b.x; out[25] = b.y; out[26] = b.x + b.b[0]; out[27] = b.y + b.b[1]; out[28] = d.x + d.t[0]; out[29] = d.y + d.t[1]; out[30] = d.x; out[31] = d.y;
  return out;
}

/** Cubic Bézier of the control points at offset `o` of `C` (x/y pairs) at t → writes [x, y] into res. */
function bez(C, o, t, res) {
  const s = 1 - t;
  const k0 = s * s * s;
  const k1 = 3 * s * s * t;
  const k2 = 3 * s * t * t;
  const k3 = t * t * t;
  res[0] = k0 * C[o] + k1 * C[o + 2] + k2 * C[o + 4] + k3 * C[o + 6];
  res[1] = k0 * C[o + 1] + k1 * C[o + 3] + k2 * C[o + 5] + k3 * C[o + 7];
  return res;
}

const T0 = [0, 0];
const T1 = [0, 0];
const T2 = [0, 0];
const T3 = [0, 0];

/** Coons surface point of the controls `C` at (u, v). */
function coons(C, u, v, res = [0, 0]) {
  const top = bez(C, 0, u, T0);
  const bot = bez(C, 8, u, T1);
  const lef = bez(C, 16, v, T2);
  const rig = bez(C, 24, v, T3);
  const su = 1 - u;
  const sv = 1 - v;
  for (let k = 0; k < 2; k++) {
    const bil = su * sv * C[k] + u * sv * C[6 + k] + su * v * C[8 + k] + u * v * C[14 + k];
    res[k] = sv * top[k] + v * bot[k] + su * lef[k] + u * rig[k] - bil;
  }
  return res;
}

export function evalPoint(mesh, i, j, u, v) {
  return coons(patchControls(mesh, i, j), u, v, [0, 0]);
}

// ------------------------------------------------------------------------------------------------ color model

/** Premultiplied colors of the grid points, 0..1, 4 per point. */
function colorGrid(mesh) {
  const out = new Float64Array(mesh.points.length * 4);
  mesh.points.forEach((p, k) => {
    const c = parseHex(p.color) || { r: 0, g: 0, b: 0, a: 1 };
    const a = Math.max(0, Math.min(1, (Number.isFinite(p.alpha) ? p.alpha : 1) * c.a));
    out[k * 4] = (c.r / 255) * a;
    out[k * 4 + 1] = (c.g / 255) * a;
    out[k * 4 + 2] = (c.b / 255) * a;
    out[k * 4 + 3] = a;
  });
  return out;
}

/** Catmull-Rom weights for the samples at -1, 0, 1, 2 evaluated at t in [0, 1]. */
function crWeights(t, w) {
  const t2 = t * t;
  const t3 = t2 * t;
  w[0] = 0.5 * (-t + 2 * t2 - t3);
  w[1] = 0.5 * (2 - 5 * t2 + 3 * t3);
  w[2] = 0.5 * (t + 4 * t2 - 3 * t3);
  w[3] = 0.5 * (-t2 + t3);
  return w;
}

/** Folds the weights of virtual samples beyond the grid border (linear extrapolation) into real ones: [index, weight] × 4. */
function foldWeights(base, n, w, idx, wt) {
  // samples base - 1 .. base + 2 along an axis with grid indices 0..n; at most 4 distinct grid indices result
  let cnt = 0;
  const add = (g, x) => {
    for (let k = 0; k < cnt; k++)
      if (idx[k] === g) {
        wt[k] += x;
        return;
      }
    idx[cnt] = g;
    wt[cnt] = x;
    cnt++;
  };
  for (let k = 0; k < 4; k++) {
    const g = base - 1 + k;
    if (g < 0) {
      add(0, 2 * w[k]);
      add(1, -w[k]);
    } else if (g > n) {
      add(n, 2 * w[k]);
      add(n - 1, -w[k]);
    } else add(g, w[k]);
  }
  return cnt;
}

const WU = new Float64Array(4);
const WV = new Float64Array(4);
const IU = new Int32Array(4);
const IV = new Int32Array(4);
const FU = new Float64Array(4);
const FV = new Float64Array(4);

/** Premultiplied color (0..1) of patch (i, j) at (u, v) from the color grid G. */
function colorAtGrid(mesh, G, i, j, u, v, out) {
  const W = mesh.cols + 1;
  if (!mesh.smooth) {
    const a = pointIndex(mesh, i, j) * 4;
    const b = a + 4;
    const c = a + W * 4;
    const d = c + 4;
    const su = 1 - u;
    const sv = 1 - v;
    for (let k = 0; k < 4; k++) out[k] = sv * (su * G[a + k] + u * G[b + k]) + v * (su * G[c + k] + u * G[d + k]);
    return out;
  }
  const nu = foldWeights(j, mesh.cols, crWeights(u, WU), IU, FU);
  const nv = foldWeights(i, mesh.rows, crWeights(v, WV), IV, FV);
  out[0] = out[1] = out[2] = out[3] = 0;
  for (let y = 0; y < nv; y++) {
    const wy = FV[y];
    if (wy === 0) continue;
    const row = IV[y] * W;
    for (let x = 0; x < nu; x++) {
      const wgt = wy * FU[x];
      if (wgt === 0) continue;
      const o = (row + IU[x]) * 4;
      out[0] += wgt * G[o];
      out[1] += wgt * G[o + 1];
      out[2] += wgt * G[o + 2];
      out[3] += wgt * G[o + 3];
    }
  }
  // Catmull-Rom overshoots near sharp color changes: keep a valid premultiplied color
  const a = out[3] < 0 ? 0 : out[3] > 1 ? 1 : out[3];
  out[3] = a;
  for (let k = 0; k < 3; k++) out[k] = out[k] < 0 ? 0 : out[k] > a ? a : out[k];
  return out;
}

/** Straight color of patch (i, j) at (u, v): [r, g, b] 0..255 and alpha 0..1. */
export function evalColor(mesh, i, j, u, v) {
  const c = colorAtGrid(mesh, colorGrid(mesh), i, j, u, v, [0, 0, 0, 0]);
  const a = c[3];
  return a > 0 ? [(c[0] / a) * 255, (c[1] / a) * 255, (c[2] / a) * 255, a] : [0, 0, 0, 0];
}

// ------------------------------------------------------------------------------------------------ editing

/** Splits a cubic (p0, p1, p2, p3 as [x, y]) at t → [left 4 points, right 4 points]. */
function splitCubic(p0, p1, p2, p3, t) {
  const L = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const a = L(p0, p1);
  const b = L(p1, p2);
  const c = L(p2, p3);
  const d = L(a, b);
  const e = L(b, c);
  const m = L(d, e);
  return [[p0, a, d, m], [m, e, c, p3]];
}

/** Bézier control points [P1, P2] of the cubic through f0 (t = 0), f1 (1/3), f2 (2/3), f3 (1). */
function cubicThrough(f0, f1, f2, f3) {
  const out = [];
  for (const k of [0, 1]) {
    const a = 27 * f1[k] - 8 * f0[k] - f3[k];
    const b = 27 * f2[k] - f0[k] - 8 * f3[k];
    out.push([(2 * a - b) / 18, (2 * b - a) / 18]);
  }
  return [[out[0][0], out[1][0]], [out[0][1], out[1][1]]];
}

const colorOf = (mesh, G, i, j, u, v) => {
  const c = colorAtGrid(mesh, G, i, j, u, v, [0, 0, 0, 0]);
  const a = c[3];
  return a > 0 ? { color: toHex((c[0] / a) * 255, (c[1] / a) * 255, (c[2] / a) * 255), alpha: Math.round(a * 1e6) / 1e6 } : { color: "#000000", alpha: 0 };
};

/** Splits patch column j at u (0 < u < 1): a new grid column between j and j + 1. */
export function insertColumn(mesh, j, u) {
  if (!(u > 0 && u < 1) || j < 0 || j >= mesh.cols || mesh.cols >= MESH_MAX) return mesh;
  const { rows, cols } = mesh;
  const G = colorGrid(mesh);
  const pts = mesh.points.map(clonePoint);
  const at = (r, c) => pts[r * (cols + 1) + c];
  const mid = [];
  for (let r = 0; r <= rows; r++) {
    const a = at(r, j);
    const b = at(r, j + 1);
    const [L, R] = splitCubic([a.x, a.y], [a.x + a.r[0], a.y + a.r[1]], [b.x + b.l[0], b.y + b.l[1]], [b.x, b.y], u);
    a.r = [L[1][0] - a.x, L[1][1] - a.y];
    b.l = [R[2][0] - b.x, R[2][1] - b.y];
    const m = L[3];
    const i = Math.min(r, rows - 1);
    const col = colorOf(mesh, G, i, j, u, r === rows ? 1 : 0);
    mid.push({ x: m[0], y: m[1], ...col, l: [L[2][0] - m[0], L[2][1] - m[1]], r: [R[1][0] - m[0], R[1][1] - m[1]], t: [0, 0], b: [0, 0] });
  }
  // the new vertical curves are iso-curves of the old patches (exactly cubic)
  for (let i = 0; i < rows; i++) {
    const C = patchControls(mesh, i, j);
    const f = [0, 1 / 3, 2 / 3, 1].map((v) => coons(C, u, v, [0, 0]));
    const [p1, p2] = cubicThrough(...f);
    mid[i].b = [p1[0] - f[0][0], p1[1] - f[0][1]];
    mid[i + 1].t = [p2[0] - f[3][0], p2[1] - f[3][1]];
  }
  const points = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      points.push(at(r, c));
      if (c === j) points.push(mid[r]);
    }
  return { ...mesh, cols: cols + 1, points };
}

/** Splits patch row i at v (0 < v < 1): a new grid row between i and i + 1. */
export function insertRow(mesh, i, v) {
  return transpose(insertColumn(transpose(mesh), i, v));
}

/** Removes the interior grid column c (1..cols - 1); the neighbors' handles are stretched to span both patches. */
export function removeColumn(mesh, c) {
  if (c <= 0 || c >= mesh.cols) return mesh;
  const { rows, cols } = mesh;
  const points = [];
  for (let r = 0; r <= rows; r++)
    for (let k = 0; k <= cols; k++) {
      if (k === c) continue;
      const p = clonePoint(mesh.points[r * (cols + 1) + k]);
      if (k === c - 1) p.r = [p.r[0] * 2, p.r[1] * 2];
      if (k === c + 1) p.l = [p.l[0] * 2, p.l[1] * 2];
      points.push(p);
    }
  return { ...mesh, cols: cols - 1, points };
}

/** Removes the interior grid row r (1..rows - 1). */
export function removeRow(mesh, r) {
  return transpose(removeColumn(transpose(mesh), r));
}

/** Swaps rows and columns (and the handle directions with them). */
function transpose(mesh) {
  const { rows, cols } = mesh;
  const points = [];
  for (let c = 0; c <= cols; c++)
    for (let r = 0; r <= rows; r++) {
      const p = mesh.points[r * (cols + 1) + c];
      points.push({ x: p.y, y: p.x, color: p.color, alpha: p.alpha, l: [p.t[1], p.t[0]], r: [p.b[1], p.b[0]], t: [p.l[1], p.l[0]], b: [p.r[1], p.r[0]] });
    }
  return { ...mesh, rows: cols, cols: rows, points };
}

// ------------------------------------------------------------------------------------------------ queries

/** Patch parameters under the unit point (x, y); the patch painted last wins where the mesh folds over itself. */
export function locate(mesh, x, y) {
  const N = 12;
  const C = new Float64Array(32);
  const P = new Float64Array((N + 1) * (N + 1) * 2);
  const q = [0, 0];
  for (let i = mesh.rows - 1; i >= 0; i--)
    for (let j = mesh.cols - 1; j >= 0; j--) {
      patchControls(mesh, i, j, C);
      for (let b = 0; b <= N; b++)
        for (let a = 0; a <= N; a++) {
          coons(C, a / N, b / N, q);
          P[(b * (N + 1) + a) * 2] = q[0];
          P[(b * (N + 1) + a) * 2 + 1] = q[1];
        }
      for (let b = 0; b < N; b++)
        for (let a = 0; a < N; a++) {
          const k = (b * (N + 1) + a) * 2;
          const k2 = k + 2;
          const k3 = k + (N + 1) * 2;
          const k4 = k3 + 2;
          // two triangles: (00, 10, 11) and (00, 11, 01), with barycentric (s, t) mapped to local (du, dv)
          const tri = [[k, k2, k4, 0, 0, 1, 0, 1, 1], [k, k4, k3, 0, 0, 1, 1, 0, 1]];
          for (const [p0, p1, p2, u0, v0, u1, v1, u2, v2] of tri) {
            const x0 = P[p0], y0 = P[p0 + 1];
            const ex1 = P[p1] - x0, ey1 = P[p1 + 1] - y0;
            const ex2 = P[p2] - x0, ey2 = P[p2 + 1] - y0;
            const det = ex1 * ey2 - ey1 * ex2;
            if (Math.abs(det) < 1e-18) continue;
            const s = ((x - x0) * ey2 - (y - y0) * ex2) / det;
            const t = (ex1 * (y - y0) - ey1 * (x - x0)) / det;
            if (s < -1e-9 || t < -1e-9 || s + t > 1 + 1e-9) continue;
            let u = (a + u0 + s * (u1 - u0) + t * (u2 - u0)) / N;
            let v = (b + v0 + s * (v1 - v0) + t * (v2 - v0)) / N;
            // Newton refinement on the surface
            for (let it = 0; it < 4; it++) {
              const p = coons(C, u, v, [0, 0]);
              const h = 1e-5;
              const pu = coons(C, Math.min(1, u + h), v, [0, 0]);
              const pv = coons(C, u, Math.min(1, v + h), [0, 0]);
              const du = u + h > 1 ? -h : h;
              const dv = v + h > 1 ? -h : h;
              const ju = du > 0 ? [(pu[0] - p[0]) / h, (pu[1] - p[1]) / h] : derivBack(C, u, v, h, 0, p);
              const jv = dv > 0 ? [(pv[0] - p[0]) / h, (pv[1] - p[1]) / h] : derivBack(C, u, v, h, 1, p);
              const d = ju[0] * jv[1] - ju[1] * jv[0];
              if (Math.abs(d) < 1e-14) break;
              const rx = x - p[0];
              const ry = y - p[1];
              u = Math.max(0, Math.min(1, u + (rx * jv[1] - ry * jv[0]) / d));
              v = Math.max(0, Math.min(1, v + (ju[0] * ry - ju[1] * rx) / d));
            }
            return { i, j, u, v };
          }
        }
    }
  return null;
}

function derivBack(C, u, v, h, axis, p) {
  const q = axis === 0 ? coons(C, u - h, v, [0, 0]) : coons(C, u, v - h, [0, 0]);
  return [(p[0] - q[0]) / h, (p[1] - q[1]) / h];
}

/** Unit-space bounds of the surface (sampled; the handles are not included). */
export function meshBounds(mesh) {
  const C = new Float64Array(32);
  const q = [0, 0];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const N = 8;
  for (let i = 0; i < mesh.rows; i++)
    for (let j = 0; j < mesh.cols; j++) {
      patchControls(mesh, i, j, C);
      for (let b = 0; b <= N; b++)
        for (let a = 0; a <= N; a++) {
          coons(C, a / N, b / N, q);
          if (q[0] < x0) x0 = q[0];
          if (q[0] > x1) x1 = q[0];
          if (q[1] < y0) y0 = q[1];
          if (q[1] > y1) y1 = q[1];
        }
    }
  if (!(x1 >= x0)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A stable string key of everything that changes the rendering. */
export function meshKey(mesh) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = JSON.stringify([mesh.rows, mesh.cols, mesh.smooth !== false, mesh.points.map((p) => [p.x, p.y, p.color, p.alpha, p.l, p.r, p.t, p.b])]);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519) ^ (h2 >>> 13);
  }
  return `${mesh.rows}x${mesh.cols}:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}:${s.length}`;
}

/** The mean corner color: what a renderer without the rasterizer shows. */
export function averageColor(mesh) {
  const G = colorGrid(mesh);
  const n = mesh.points.length;
  const s = [0, 0, 0, 0];
  for (let k = 0; k < n; k++) for (let c = 0; c < 4; c++) s[c] += G[k * 4 + c];
  const a = s[3] / n;
  return a > 0 ? { color: toHex((s[0] / n / a) * 255, (s[1] / n / a) * 255, (s[2] / n / a) * 255), alpha: a } : { color: "#000000", alpha: 0 };
}

// ------------------------------------------------------------------------------------------------ rasterizer

const SUB = 16; // fixed-point subpixel steps
const HALF = SUB / 2;

/** Length of the control polygon of the cubic at offset o of C after the transform t (pixels). */
function polyLen(C, o, t) {
  let len = 0;
  for (let k = 0; k < 3; k++) {
    const dx = C[o + 2 * k + 2] - C[o + 2 * k];
    const dy = C[o + 2 * k + 3] - C[o + 2 * k + 1];
    len += Math.hypot(t[0] * dx + t[2] * dy, t[1] * dx + t[3] * dy);
  }
  return len;
}

/**
 * Renders the mesh into straight RGBA pixels. Pixels outside the surface are left untouched (a fresh buffer is
 * transparent there); where patches overlap the later one wins.
 */
export function rasterizeMesh(mesh, o = {}) {
  const width = Math.max(1, o.width | 0);
  const height = Math.max(1, o.height | 0);
  const T = o.transform || [width, 0, 0, height, 0, 0];
  const data = o.data || new Uint8ClampedArray(width * height * 4);
  const tol = Math.max(1, o.tolerance || 6);
  const { rows, cols } = mesh;
  const G = colorGrid(mesh);
  const C = new Float64Array(32);
  // subdivision per patch column / row, so that neighbors share their border vertices
  const nu = new Int32Array(cols);
  const nv = new Int32Array(rows);
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      patchControls(mesh, i, j, C);
      const lu = Math.max(polyLen(C, 0, T), polyLen(C, 8, T));
      const lv = Math.max(polyLen(C, 16, T), polyLen(C, 24, T));
      nu[j] = Math.max(nu[j], Math.min(160, Math.max(2, Math.ceil(lu / tol))));
      nv[i] = Math.max(nv[i], Math.min(160, Math.max(2, Math.ceil(lv / tol))));
    }
  const u0 = new Int32Array(cols + 1);
  const v0 = new Int32Array(rows + 1);
  for (let j = 0; j < cols; j++) u0[j + 1] = u0[j] + nu[j];
  for (let i = 0; i < rows; i++) v0[i + 1] = v0[i] + nv[i];
  const GW = u0[cols] + 1;
  const GH = v0[rows] + 1;
  const X = new Float64Array(GW * GH);
  const Y = new Float64Array(GW * GH);
  const K = new Float32Array(GW * GH * 4);
  const q = [0, 0];
  const col = [0, 0, 0, 0];
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      patchControls(mesh, i, j, C);
      // vertices owned by this patch: its own range plus the far border on the last row / column
      const bEnd = i === rows - 1 ? nv[i] : nv[i] - 1;
      const aEnd = j === cols - 1 ? nu[j] : nu[j] - 1;
      for (let b = 0; b <= bEnd; b++) {
        const v = b / nv[i];
        for (let a = 0; a <= aEnd; a++) {
          const u = a / nu[j];
          coons(C, u, v, q);
          const g = (v0[i] + b) * GW + u0[j] + a;
          X[g] = Math.round((T[0] * q[0] + T[2] * q[1] + T[4]) * SUB);
          Y[g] = Math.round((T[1] * q[0] + T[3] * q[1] + T[5]) * SUB);
          colorAtGrid(mesh, G, i, j, u, v, col);
          K[g * 4] = col[0] * 255;
          K[g * 4 + 1] = col[1] * 255;
          K[g * 4 + 2] = col[2] * 255;
          K[g * 4 + 3] = col[3] * 255;
        }
      }
    }
  // patches in paint order (row by row), cells within a patch in order
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++)
      for (let b = v0[i]; b < v0[i + 1]; b++)
        for (let a = u0[j]; a < u0[j + 1]; a++) {
          const g = b * GW + a;
          fillTri(data, width, height, X, Y, K, g, g + 1, g + GW + 1);
          fillTri(data, width, height, X, Y, K, g, g + GW + 1, g + GW);
        }
  return { width, height, data };
}

/** Gouraud-shaded triangle in 1/SUB pixel fixed point; pixel centers on the shared edge go to exactly one side. */
function fillTri(out, W, H, X, Y, K, i0, i1, i2) {
  let x0 = X[i0], y0 = Y[i0], x1 = X[i1], y1 = Y[i1], x2 = X[i2], y2 = Y[i2];
  let area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  if (area === 0) return;
  if (area < 0) {
    [x1, x2] = [x2, x1];
    [y1, y2] = [y2, y1];
    [i1, i2] = [i2, i1];
    area = -area;
  }
  const minX = Math.max(0, Math.ceil((Math.min(x0, x1, x2) - HALF) / SUB));
  const maxX = Math.min(W - 1, Math.floor((Math.max(x0, x1, x2) - HALF) / SUB));
  const minY = Math.max(0, Math.ceil((Math.min(y0, y1, y2) - HALF) / SUB));
  const maxY = Math.min(H - 1, Math.floor((Math.max(y0, y1, y2) - HALF) / SUB));
  if (minX > maxX || minY > maxY) return;
  // edge functions w0 (edge 1→2), w1 (2→0), w2 (0→1); tie rule: an edge owns its pixels when dy > 0 or (dy == 0 and dx < 0)
  const bias = (dx, dy) => (dy > 0 || (dy === 0 && dx < 0) ? 0 : -1);
  const b0 = bias(x2 - x1, y2 - y1);
  const b1 = bias(x0 - x2, y0 - y2);
  const b2 = bias(x1 - x0, y1 - y0);
  const px = minX * SUB + HALF;
  const py = minY * SUB + HALF;
  let r0 = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1) + b0;
  let r1 = (x0 - x2) * (py - y2) - (y0 - y2) * (px - x2) + b1;
  let r2 = (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0) + b2;
  const ax0 = -(y2 - y1) * SUB, ay0 = (x2 - x1) * SUB;
  const ax1 = -(y0 - y2) * SUB, ay1 = (x0 - x2) * SUB;
  const ax2 = -(y1 - y0) * SUB, ay2 = (x1 - x0) * SUB;
  const inv = 1 / area;
  const c0 = i0 * 4, c1 = i1 * 4, c2 = i2 * 4;
  // color planes: value = (w0 * k0 + w1 * k1 + w2 * k2) / area
  const R0 = K[c0] * inv, R1 = K[c1] * inv, R2 = K[c2] * inv;
  const G0 = K[c0 + 1] * inv, G1 = K[c1 + 1] * inv, G2 = K[c2 + 1] * inv;
  const B0 = K[c0 + 2] * inv, B1 = K[c1 + 2] * inv, B2 = K[c2 + 2] * inv;
  const A0 = K[c0 + 3] * inv, A1 = K[c1 + 3] * inv, A2 = K[c2 + 3] * inv;
  for (let y = minY; y <= maxY; y++) {
    let w0 = r0, w1 = r1, w2 = r2;
    let o = (y * W + minX) * 4;
    let inside = false;
    for (let x = minX; x <= maxX; x++, o += 4, w0 += ax0, w1 += ax1, w2 += ax2) {
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
        inside = true;
        const a = w0 * A0 + w1 * A1 + w2 * A2;
        if (a > 0.5) {
          const k = 255 / a;
          out[o] = (w0 * R0 + w1 * R1 + w2 * R2) * k;
          out[o + 1] = (w0 * G0 + w1 * G1 + w2 * G2) * k;
          out[o + 2] = (w0 * B0 + w1 * B1 + w2 * B2) * k;
          out[o + 3] = a;
        } else out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
      } else if (inside) break;
    }
    r0 += ay0;
    r1 += ay1;
    r2 += ay2;
  }
}
