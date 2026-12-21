// Small 3D math for the World Studio shell (camera, transform tools, picking). Pure: no DOM, no three.js; tested in
// Node. Matrices are column-major arrays of 16 numbers like engine/world/tree.js (which supplies composeMatrix,
// multiply, transformPoint and eulerToQuat); vectors are [x, y, z]; quaternions [x, y, z, w]; angles of the model are
// Euler degrees with an order ("XYZ" = Rx · Ry · Rz, three.js semantics).
//
// Public API
//   add, sub, scale, dot, cross, len, norm, lerp                       vectors
//   IDENTITY, invert(m), linear(m) (3 × 3 columns), applyLinear(m, v), translation(t), axisAngleMatrix(axis, deg)
//   quatFromMatrix(m), quatMul(a, b), quatAxisAngle(axis, deg), quatToEuler(q, order) → degrees
//   decompose(m, order?) → { p, r, s }                                 (no shear)
//   boxCorners([[min], [max]]) → 8 points, unionBounds(list) → bounds | null, transformBounds(m, bounds) → bounds
//   rayBox(origin, dir, bounds) → distance | null                      slab test (local space)
import { composeMatrix, multiply, transformPoint, eulerToQuat } from "../engine/world/tree.js";

export { composeMatrix, multiply, transformPoint, eulerToQuat };

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Inverse of a 4 × 4 matrix (null when singular). */
export function invert(m) {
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

/** The three axis columns of a matrix (scaled). */
export const linear = (m) => [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
/** A direction transformed by the linear part of a matrix. */
export const applyLinear = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
export const translation = (t) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];

/** Quaternion of a rotation of `deg` degrees around `axis` (normalized here). */
export function quatAxisAngle(axis, deg) {
  const a = norm(axis);
  const h = (deg * RAD) / 2;
  const s = Math.sin(h);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(h)];
}

export function quatMul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

export const axisAngleMatrix = (axis, deg) => composeMatrix([0, 0, 0], quatAxisAngle(axis, deg), [1, 1, 1]);

/** Quaternion of the rotation part of a matrix (its columns are normalized first). */
export function quatFromMatrix(m) {
  const [c0, c1, c2] = linear(m).map(norm);
  const m11 = c0[0], m21 = c0[1], m31 = c0[2], m12 = c1[0], m22 = c1[1], m32 = c1[2], m13 = c2[0], m23 = c2[1], m33 = c2[2];
  const tr = m11 + m22 + m33;
  let x, y, z, w;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s;
    x = (m32 - m23) * s;
    y = (m13 - m31) * s;
    z = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    w = (m32 - m23) / s;
    x = 0.25 * s;
    y = (m12 + m21) / s;
    z = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    w = (m13 - m31) / s;
    x = (m12 + m21) / s;
    y = 0.25 * s;
    z = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    w = (m21 - m12) / s;
    x = (m13 + m31) / s;
    y = (m23 + m32) / s;
    z = 0.25 * s;
  }
  return [x, y, z, w];
}

const clamp1 = (v) => (v < -1 ? -1 : v > 1 ? 1 : v);

/** Euler degrees of a quaternion in `order` (three.js's Euler.setFromRotationMatrix, all six orders). */
export function quatToEuler(q, order = "XYZ") {
  const m = composeMatrix([0, 0, 0], q, [1, 1, 1]);
  const m11 = m[0], m12 = m[4], m13 = m[8], m21 = m[1], m22 = m[5], m23 = m[9], m31 = m[2], m32 = m[6], m33 = m[10];
  let x = 0, y = 0, z = 0;
  const lock = 0.9999999;
  switch (order) {
    case "YXZ":
      x = Math.asin(-clamp1(m23));
      if (Math.abs(m23) < lock) (y = Math.atan2(m13, m33)), (z = Math.atan2(m21, m22));
      else y = Math.atan2(-m31, m11);
      break;
    case "ZXY":
      x = Math.asin(clamp1(m32));
      if (Math.abs(m32) < lock) (y = Math.atan2(-m31, m33)), (z = Math.atan2(-m12, m22));
      else z = Math.atan2(m21, m11);
      break;
    case "ZYX":
      y = Math.asin(-clamp1(m31));
      if (Math.abs(m31) < lock) (x = Math.atan2(m32, m33)), (z = Math.atan2(m21, m11));
      else z = Math.atan2(-m12, m22);
      break;
    case "YZX":
      z = Math.asin(clamp1(m21));
      if (Math.abs(m21) < lock) (x = Math.atan2(-m23, m22)), (y = Math.atan2(-m31, m11));
      else y = Math.atan2(m13, m33);
      break;
    case "XZY":
      z = Math.asin(-clamp1(m12));
      if (Math.abs(m12) < lock) (x = Math.atan2(m32, m22)), (y = Math.atan2(m13, m11));
      else x = Math.atan2(-m23, m33);
      break;
    default:
      y = Math.asin(clamp1(m13));
      if (Math.abs(m13) < lock) (x = Math.atan2(-m23, m33)), (z = Math.atan2(-m12, m11));
      else x = Math.atan2(m32, m22);
  }
  return [x * DEG, y * DEG, z * DEG].map((v) => (Math.abs(v) < 1e-9 ? 0 : v));
}

/** Translation, Euler rotation (degrees, `order`) and scale of a matrix without shear. */
export function decompose(m, order = "XYZ") {
  const cols = linear(m);
  const s = cols.map(len);
  // a mirrored matrix: put the sign on X
  const det = dot(cols[0], cross(cols[1], cols[2]));
  if (det < 0) s[0] = -s[0];
  const rm = [cols[0][0] / s[0], cols[0][1] / s[0], cols[0][2] / s[0], 0, cols[1][0] / s[1], cols[1][1] / s[1], cols[1][2] / s[1], 0, cols[2][0] / s[2], cols[2][1] / s[2], cols[2][2] / s[2], 0, 0, 0, 0, 1];
  return { p: [m[12], m[13], m[14]], r: quatToEuler(quatFromMatrix(rm), order), s };
}

export function boxCorners([a, b]) {
  const out = [];
  for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) out.push([x, y, z]);
  return out;
}

/** The union of bounds (null entries are skipped). */
export function unionBounds(list) {
  let out = null;
  for (const b of list) {
    if (!b) continue;
    if (!out) out = [b[0].slice(), b[1].slice()];
    else for (let i = 0; i < 3; i++) (out[0][i] = Math.min(out[0][i], b[0][i])), (out[1][i] = Math.max(out[1][i], b[1][i]));
  }
  return out;
}

/** Axis-aligned bounds of transformed bounds. */
export const transformBounds = (m, b) =>
  unionBounds(
    boxCorners(b).map((p) => {
      const q = transformPoint(m, p);
      return [q, q];
    }),
  );

/** Distance along a ray to an axis-aligned box (0 when the origin is inside), or null. */
export function rayBox(o, d, [lo, hi]) {
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < lo[i] - 1e-9 || o[i] > hi[i] + 1e-9) return null;
      continue;
    }
    let a = (lo[i] - o[i]) / d[i];
    let b = (hi[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  if (t1 < 0) return null;
  return Math.max(0, t0);
}
