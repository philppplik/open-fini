// The CPU side of the material algebra (docs/concepts/world-studio.md §7.2, §7.5). Pure: no DOM, no GPU.
//
// Every graph node (nodes/*.js) is written once, against a small set of operations `O` (add, mix, floor, hash, texture
// lookups …). This module runs them on batches of samples; world/render/tsl.js builds a shader expression from the same
// calls, so previews, baking, the CLI and the viewport share one definition of every node (compared on the GPU by
// tests/world/material/gpu.test.js).
//
// A value is a number (the same for the whole batch, one component) or an array of 1 to 4 components, each a number or
// a Float32Array with one entry per sample. 32-bit storage keeps rounding close to the GPU's.
//
// Public API
//   createCpu({ count, geo, image, detail?, kernels? }) → O
//     geo      { uv: [u, v], position, positionWorld, normal, normalWorld, viewDir: [x, y, z], cameraDistance, random,
//                facing, vertexColor: [r, g, b, a], screen, dPdu, dPdv: [x, y, z] (object meters per unit of u and v) };
//                missing entries take neutral values
//     image    (ref) → { width, height, data: RGBA bytes, srgb, wrap: [u, v], filter } | null
//     detail   the step of finite differences (bump) in UV units, 1 / (width of the baked map); default 1 / 512
//     kernels  false runs the plain node definitions everywhere (to test the fast loops against)
//   BATCH      a good number of samples per batch
import { gradientLut, spreadT } from "../../paint/gradient.js";
import { rasterizeMesh, normalizeMesh, meshKey } from "../../paint/mesh-gradient.js";
import { srgbToLinear } from "../tonemap.js";
import { KERNELS } from "./kernels.js";

export const BATCH = 2048;
const NEUTRAL = { uv: [0, 0], position: [0, 0, 0], positionWorld: null, normal: [0, 0, 1], normalWorld: null, viewDir: [0, 0, 1], cameraDistance: 5, random: 0.5, vertexColor: [1, 1, 1, 1], screen: [0.5, 0.5], dPdu: [1, 0, 0], dPdv: [0, 1, 0] };

const comps = (v) => (Array.isArray(v) ? v : [v]);
const wide = (v) => (v.length === 1 ? v[0] : v);

/** One function per operation and arity, so that each loop is compiled for its own operation. */
function unary(f) {
  const one = (a) => {
    if (typeof a === "number") return f(a);
    const n = a.length;
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) r[i] = f(a[i]);
    return r;
  };
  return (v) => (Array.isArray(v) ? v.map(one) : one(v));
}
function pairs(one) {
  return (a, b) => {
    const x = comps(a);
    const y = comps(b);
    const n = Math.max(x.length, y.length);
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = one(x.length === 1 ? x[0] : x[i], y.length === 1 ? y[0] : y[i]);
    return wide(out);
  };
}
function binary(f) {
  return pairs((a, b) => {
    const an = typeof a === "number";
    const bn = typeof b === "number";
    if (an && bn) return f(a, b);
    const n = an ? b.length : a.length;
    const r = new Float32Array(n);
    if (an) for (let i = 0; i < n; i++) r[i] = f(a, b[i]);
    else if (bn) for (let i = 0; i < n; i++) r[i] = f(a[i], b);
    else for (let i = 0; i < n; i++) r[i] = f(a[i], b[i]);
    return r;
  });
}
const at = (a, i) => (typeof a === "number" ? a : a[i]);

const add = binary((a, b) => a + b);
const sub = binary((a, b) => a - b);
const mul = binary((a, b) => a * b);
const div = binary((a, b) => a / b);
const min = binary((a, b) => (a < b ? a : b));
const max = binary((a, b) => (a > b ? a : b));
const mod = binary((a, b) => a - b * Math.floor(a / b));
const pow = binary((a, b) => (a <= 0 ? 0 : Math.pow(a, b)));
const lt = binary((a, b) => (a < b ? 1 : 0));
const atan2 = binary((a, b) => Math.atan2(a, b));
const floor = unary(Math.floor);
const fract = unary((a) => a - Math.floor(a));
const sat = unary((a) => (a < 0 ? 0 : a > 1 ? 1 : a));
const sqrt = unary((a) => (a > 0 ? Math.sqrt(a) : 0));
const many = (f) => (...list) => list.reduce(f);

function mixOne(a, b, t) {
  if (typeof t === "number") {
    if (t === 0) return a;
    if (t === 1) return b;
  }
  const n = Math.max(a.length || 0, b.length || 0, t.length || 0);
  if (!n) return a + (b - a) * t;
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = at(a, i);
    r[i] = x + (at(b, i) - x) * at(t, i);
  }
  return r;
}
function mix(a, b, t) {
  const x = comps(a);
  const y = comps(b);
  const z = comps(t);
  const n = Math.max(x.length, y.length);
  return wide(Array.from({ length: n }, (_, i) => mixOne(x.length === 1 ? x[0] : x[i], y.length === 1 ? y[0] : y[i], z.length === 1 ? z[0] : z[i])));
}
const dot = (a, b) => comps(mul(a, b)).reduce((s, x) => add(s, x));
const length = (a) => sqrt(dot(a, a));
/** The PCG3D hash (Jarzynski and Olano): integer cells to three values in 0..1. */
function hash(p) {
  const [px, py, pz] = p;
  const n = Math.max(px.length || 0, py.length || 0, pz.length || 0);
  const len = n || 1;
  const X = new Float32Array(len);
  const Y = new Float32Array(len);
  const Z = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let x = (Math.imul(at(px, i) | 0, 1664525) + 1013904223) | 0;
    let y = (Math.imul(at(py, i) | 0, 1664525) + 1013904223) | 0;
    let z = (Math.imul(at(pz, i) | 0, 1664525) + 1013904223) | 0;
    x = (x + Math.imul(y, z)) | 0;
    y = (y + Math.imul(z, x)) | 0;
    z = (z + Math.imul(x, y)) | 0;
    x ^= x >>> 16;
    y ^= y >>> 16;
    z ^= z >>> 16;
    x = (x + Math.imul(y, z)) | 0;
    y = (y + Math.imul(z, x)) | 0;
    z = (z + Math.imul(x, y)) | 0;
    X[i] = (x >>> 8) / 16777216;
    Y[i] = (y >>> 8) / 16777216;
    Z[i] = (z >>> 8) / 16777216;
  }
  return n ? [X, Y, Z] : [X[0], Y[0], Z[0]];
}

// ------------------------------------------------------------------------------------------------ lookups

/** Entries of a gradient lookup table (the GPU samples the same table as a texture). */
export const RAMP_SIZE = 1024;
const ramps = new WeakMap();
/** A gradient of the shared model as RAMP_SIZE linear RGBA entries. */
export function rampTable(g) {
  let t = ramps.get(g);
  if (!t) {
    t = gradientLut(g, RAMP_SIZE);
    for (let i = 0; i < t.length; i += 4) for (let k = 0; k < 3; k++) t[i + k] = srgbToLinear(t[i + k] / 255);
    ramps.set(g, t);
  }
  return t;
}

export const MESH_IMAGE = 256;
const meshes = new Map();
/** A mesh gradient of the shared model as an sRGB image over its unit box. */
export function meshImage(g) {
  const m = normalizeMesh(g);
  if (!m) return null;
  const key = meshKey(m);
  let img = meshes.get(key);
  if (!img) {
    img = { ...rasterizeMesh(m, { width: MESH_IMAGE, height: MESH_IMAGE }), srgb: true, wrap: ["clamp", "clamp"], filter: "linear" };
    meshes.set(key, img);
    if (meshes.size > 32) meshes.delete(meshes.keys().next().value);
  }
  return img;
}

const SRGB = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const wrapped = (i, n, mode) => {
  if (mode === "clamp") return i < 0 ? 0 : i >= n ? n - 1 : i;
  if (mode === "mirror") {
    const m = ((i % (2 * n)) + 2 * n) % (2 * n);
    return m < n ? m : 2 * n - 1 - m;
  }
  return ((i % n) + n) % n;
};

/** Bilinear (or nearest) lookup of an RGBA byte image; v runs down, as in glTF. */
function sample(img, uv, count) {
  const { width: w, height: h, data: d } = img;
  const [wu, wv] = img.wrap || ["repeat", "repeat"];
  const out = [0, 1, 2, 3].map(() => new Float32Array(count));
  const near = img.filter === "nearest";
  for (let i = 0; i < count; i++) {
    const x = at(uv[0], i) * w - (near ? 0 : 0.5);
    const y = at(uv[1], i) * h - (near ? 0 : 0.5);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = near ? 0 : x - x0;
    const fy = near ? 0 : y - y0;
    const xa = wrapped(x0, w, wu);
    const xb = near ? xa : wrapped(x0 + 1, w, wu);
    const ya = wrapped(y0, h, wv) * w;
    const yb = near ? ya : wrapped(y0 + 1, h, wv) * w;
    const a = (ya + xa) * 4;
    const b = (ya + xb) * 4;
    const c = (yb + xa) * 4;
    const e = (yb + xb) * 4;
    for (let k = 0; k < 4; k++) {
      const v = k < 3 && img.srgb ? SRGB : null;
      const g = (o) => (v ? v[d[o + k]] : d[o + k] / 255);
      const top = g(a) + (g(b) - g(a)) * fx;
      const low = g(c) + (g(e) - g(c)) * fx;
      out[k][i] = top + (low - top) * fy;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the operations

export function createCpu({ count = BATCH, geo = {}, image = () => null, detail = 1 / 512, kernels = true } = {}) {
  const base = { ...NEUTRAL, ...geo };
  base.positionWorld ||= base.position;
  base.normalWorld ||= base.normal;
  const shifted = new Map();
  /** Geometry at a neighboring point: `detail` further along u ("x") or v ("y"). */
  const geometry = (name, shift) => {
    if (!shift || !(name === "uv" || name === "position" || name === "positionWorld")) return base[name];
    const key = shift + name;
    if (!shifted.has(key)) shifted.set(key, name === "uv" ? [shift === "x" ? add(base.uv[0], detail) : base.uv[0], shift === "y" ? add(base.uv[1], detail) : base.uv[1]] : add(base[name], mul(shift === "x" ? base.dPdu : base.dPdv, detail)));
    return shifted.get(key);
  };
  const select = (c, a, b) => mix(b, a, c);
  const normalize = (a) => div(a, max(length(a), 1e-20));
  const O = {
    backend: "cpu",
    /** Two to four single components as one vector. */
    vec: (...list) => list,
    comp: (v, i) => (Array.isArray(v) ? v[i] : v),
    add: many(add),
    sub,
    mul: many(mul),
    div,
    neg: (a) => mul(a, -1),
    min: many(min),
    max: many(max),
    mod,
    pow,
    abs: unary(Math.abs),
    sign: unary(Math.sign),
    floor,
    ceil: unary(Math.ceil),
    fract,
    sqrt,
    exp: unary(Math.exp),
    log: unary((a) => (a > 0 ? Math.log(a) : 0)),
    sin: unary(Math.sin),
    cos: unary(Math.cos),
    atan2,
    sat,
    clamp: (a, lo, hi) => min(max(a, lo), hi),
    mix,
    smoothstep: (a, b, x) => {
      const t = sat(div(sub(x, a), sub(b, a)));
      return mul(mul(t, t), sub(3, mul(2, t)));
    },
    /** 1 where a < b, else 0. */
    lt,
    /** `a` where `c` is 1, `b` where it is 0. */
    select,
    dot,
    length,
    normalize,
    cross: (a, b) => [sub(mul(a[1], b[2]), mul(a[2], b[1])), sub(mul(a[2], b[0]), mul(a[0], b[2])), sub(mul(a[0], b[1]), mul(a[1], b[0]))],
    hash,
    /** A helper used several times: a shader function on the GPU; here a fast loop (kernels.js) or a plain call. */
    fn: (name, inputs, output, body) => (kernels && KERNELS[name]) || body,
    /** Repeats `body(k, ...state) → state` for k = 0 … count − 1. On the GPU only inside `fn`. */
    loop(n, state, body) {
      const times = typeof n === "number" ? Math.round(n) : Math.round(n[0]);
      for (let k = 0; k < times; k++) state = body(k, ...state);
      return state;
    },
    image(ref, uv) {
      const img = image(ref);
      return img ? sample(img, uv, count) : null;
    },
    ramp(g, t) {
      const lut = rampTable(g);
      const one = (v, i, o) => {
        const x = (v < 0 ? 0 : v > 1 ? 1 : v) * RAMP_SIZE - 0.5;
        const a = Math.max(0, Math.floor(x));
        const b = Math.min(RAMP_SIZE - 1, a + 1);
        const f = Math.max(0, x - a);
        for (let k = 0; k < 4; k++) o[k][i] = lut[a * 4 + k] + (lut[b * 4 + k] - lut[a * 4 + k]) * f;
      };
      if (typeof t === "number") {
        const o = [[0], [0], [0], [0]];
        one(spreadT(t, "pad"), 0, o);
        return o.map((c) => c[0]);
      }
      const out = [0, 1, 2, 3].map(() => new Float32Array(t.length));
      for (let i = 0; i < t.length; i++) one(t[i], i, out);
      return out;
    },
    meshGradient(g, uv) {
      const img = meshImage(g);
      return img ? sample(img, uv, count) : [0.5, 0.5, 0.5, 1];
    },
    geo: geometry,
    // Normals are tangent-space vectors here (x right, y up in the image, z out of the surface), as baked maps hold them.
    normalMap: (rgb, strength) => normalize([mul(sub(mul(rgb[0], 2), 1), strength), mul(sub(mul(rgb[1], 2), 1), strength), sub(mul(rgb[2], 2), 1)]),
    /** `height(shift)` → the height in 0..1; `distance` in meters. */
    bump(height, strength, distance) {
      const h = height(null);
      const k = mul(strength, distance);
      const slope = (shift, d) => div(mul(sub(height(shift), h), k), max(mul(length(d), detail), 1e-9));
      return normalize([mul(slope("x", base.dPdu), -1), slope("y", base.dPdv), 1]);
    },
    normalMix: (a, b, t) => normalize(mix(a, b, t)),
  };
  return O;
}

/** The value of component `i` at sample `k` (tests, small previews). */
export const readAt = (v, i, k) => at(comps(v)[comps(v).length === 1 ? 0 : i], k);
