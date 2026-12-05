// Shared pieces of the World Studio import and export modules (docs/concepts/world-studio.md §9 and §16.2). Pure: no
// DOM, no GPU, no three.js; imports in plain Node.
//
//   FormatError(message, code, path?)       every reader and writer throws only this (or BodyError of mesh-body.js)
//   FORMAT_LIMITS                           size and count caps checked before anything is allocated
//   Report                                  { warnings, dropped, notes, … } collected while reading or writing
//   Clock                                   time limit of one job (`timeLimit` ms, checked inside long loops)
//   sniffImage(bytes) / imageInfo(bytes)    media type and pixel size of PNG, JPEG, WebP, AVIF and KTX2 bytes
//   safePath(base, uri)                     a relative URI resolved inside the imported folder, or null
//   decodeDataUri(uri, max) / base64 helpers
//   linear ↔ sRGB colors, hex colors, quaternions ↔ Euler degrees, TRS ↔ matrices
//   weldPositions(positions)                exact duplicates merged (a typed-array hash table, no strings)
import { LIMITS } from "../schema.js";
import { eulerToQuat } from "../tree.js";

export class FormatError extends Error {
  /** @param {string} message @param {string} [code] @param {string} [path] */
  constructor(message, code = "malformed", path = "") {
    super(path ? `${path}: ${message}` : message);
    this.name = "FormatError";
    this.code = code;
    this.path = path;
    this.detail = message;
  }
}

/** Caps of the readers (§3.6 and §16.2). Callers may pass smaller ones (tests, MCP). */
export const FORMAT_LIMITS = Object.freeze({
  fileBytes: 1024 * 1048576,
  jsonBytes: 64 * 1048576,
  dataUriBytes: 64 * 1048576,
  textLineBytes: 1048576,
  imageBytes: LIMITS.mediaBytes,
  imagePixels: LIMITS.textureSize * LIMITS.textureSize,
  imageSide: LIMITS.textureSize,
  images: LIMITS.textures,
  textures: LIMITS.textures,
  materials: 4096,
  meshes: 20000,
  nodes: LIMITS.nodes,
  depth: LIMITS.depth,
  accessors: 200000,
  bufferViews: 200000,
  buffers: 1024,
  primitives: 65536,
  animations: 4096,
  channels: LIMITS.channels,
  keyframes: LIMITS.keyframes,
  instances: 100000,
  vertices: LIMITS.verticesPerMesh,
  facesPerMesh: LIMITS.facesPerMesh,
  facesPerDocument: LIMITS.facesPerDocument,
  corners: LIMITS.cornersPerMesh,
  uvSets: LIMITS.uvSets,
  colorSets: LIMITS.colorSets,
  timeMs: 120000,
});

/** Merges caller limits over FORMAT_LIMITS. */
export const limitsOf = (o) => (o ? { ...FORMAT_LIMITS, ...o } : FORMAT_LIMITS);

/** A time budget: `tick()` inside loops throws once the job ran longer than `ms`. */
export class Clock {
  constructor(ms = FORMAT_LIMITS.timeMs, now = () => Date.now()) {
    this.now = now;
    this.end = now() + ms;
    this.n = 0;
  }
  tick(step = 1) {
    this.n += step;
    if (this.n < 65536) return;
    this.n = 0;
    if (this.now() > this.end) throw new FormatError("The file took too long to read and was stopped.", "time");
  }
  check() {
    if (this.now() > this.end) throw new FormatError("The file took too long to process and was stopped.", "time");
  }
}

/** Problems and notes collected while reading or writing a file. */
export class Report {
  constructor(format = "") {
    this.format = format;
    this.warnings = [];
    this.dropped = [];
    this.baked = [];
    this.notes = [];
    this.external = [];
    this.extensions = { used: [], unsupported: [] };
    this.stats = {};
    this.seen = new Set();
  }
  /** A warning (once per text). */
  warn(text) {
    if (!this.seen.has(text)) (this.seen.add(text), this.warnings.push(text));
  }
  drop(text) {
    if (!this.seen.has(text)) (this.seen.add(text), this.dropped.push(text));
  }
  bake(text) {
    if (!this.seen.has(text)) (this.seen.add(text), this.baked.push(text));
  }
  note(text) {
    if (!this.seen.has(text)) (this.seen.add(text), this.notes.push(text));
  }
  toJSON() {
    const out = { format: this.format, warnings: this.warnings, dropped: this.dropped, baked: this.baked, notes: this.notes, stats: this.stats };
    if (this.external.length) out.external = this.external;
    if (this.extensions.used.length || this.extensions.unsupported.length) out.extensions = this.extensions;
    return out;
  }
}

export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v);
export const finite = (v) => typeof v === "number" && Number.isFinite(v);
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Bytes of a Uint8Array, ArrayBuffer or string input (strings as UTF-8). */
export function toBytes(input, what = "file") {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (typeof input === "string") return new TextEncoder().encode(input);
  throw new FormatError(`Expected the bytes of the ${what}.`, "input");
}

const utf8 = new TextDecoder("utf-8", { fatal: false });
export const decodeText = (bytes) => utf8.decode(bytes);

// ------------------------------------------------------------------------------------------------- base64 and URIs

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INV = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_INV[B64.charCodeAt(i)] = i;
B64_INV[45] = 62; // '-' (URL alphabet)
B64_INV[95] = 63; // '_'

/** Decodes base64 (standard or URL alphabet, padding and whitespace tolerated). */
export function base64Decode(s, max = Infinity) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 128 && B64_INV[c] >= 0) n++;
    else if (c !== 61 && c !== 32 && c !== 10 && c !== 13 && c !== 9) throw new FormatError("The base64 data contains invalid characters.", "data-uri");
  }
  const len = Math.floor((n * 3) / 4);
  if (len > max) throw new FormatError(`Embedded data is larger than ${Math.round(max / 1048576)} MiB.`, "limit");
  const out = new Uint8Array(len);
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < s.length && o < len; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? B64_INV[c] : -1;
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

export function base64Encode(bytes) {
  let out = "";
  const chunk = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    chunk.push(B64[a >> 2], B64[((a & 3) << 4) | (b >> 4)], i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=", i + 2 < bytes.length ? B64[c & 63] : "=");
    if (chunk.length >= 4096) {
      out += chunk.join("");
      chunk.length = 0;
    }
  }
  return out + chunk.join("");
}

/** { mime, bytes } of a `data:` URI (base64 or percent-encoded), size-capped. */
export function decodeDataUri(uri, max = FORMAT_LIMITS.dataUriBytes) {
  const comma = uri.indexOf(",");
  if (!uri.startsWith("data:") || comma < 0) throw new FormatError("A data URI is malformed.", "data-uri");
  const head = uri.slice(5, comma);
  const mime = head.split(";")[0].trim().toLowerCase();
  const body = uri.slice(comma + 1);
  if (/;base64$/i.test(head)) return { mime, bytes: base64Decode(body, max) };
  if (body.length > max) throw new FormatError(`Embedded data is larger than ${Math.round(max / 1048576)} MiB.`, "limit");
  let text;
  try {
    text = decodeURIComponent(body);
  } catch {
    throw new FormatError("A data URI is malformed.", "data-uri");
  }
  return { mime, bytes: new TextEncoder().encode(text) };
}

/** Classifies a URI found in a file: "data", "remote" (http, https, ftp …: never fetched automatically) or "file". */
export function uriKind(uri) {
  if (typeof uri !== "string") return "bad";
  if (/^data:/i.test(uri)) return "data";
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri) && !/^[a-z]:[\\/]/i.test(uri)) return "remote";
  return "file";
}

/**
 * A relative file reference resolved against `base` (the folder of the imported file, "" for its root), or null when
 * it is absolute, has a scheme, or leaves the imported folder (`..` above the root). Percent-escapes are decoded.
 */
export function safePath(base, uri) {
  if (typeof uri !== "string" || !uri || uri.length > 4096 || uriKind(uri) !== "file") return null;
  let s = uri.split(/[?#]/)[0];
  try {
    s = decodeURIComponent(s);
  } catch {
    return null;
  }
  s = s.replace(/\\/g, "/");
  if (s.startsWith("/") || /^[a-z]:/i.test(s) || s.includes("\0")) return null;
  const parts = [];
  for (const seg of `${base ? `${base}/` : ""}${s}`.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length ? parts.join("/") : null;
}

/** The folder part of a file name ("models/a.gltf" → "models"). */
export const dirOf = (name) => {
  const s = String(name || "").replace(/\\/g, "/");
  const i = s.lastIndexOf("/");
  return i < 0 ? "" : s.slice(0, i);
};

/** The file name without folder and extension. */
export const baseName = (name) => {
  const s = String(name || "").replace(/\\/g, "/");
  const file = s.slice(s.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  return (dot > 0 ? file.slice(0, dot) : file) || "Untitled";
};

/** A file name safe to write next to an export ("Bottle label.png" → "Bottle_label.png"). */
export const fileSafe = (s, fallback = "file") => String(s || "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 80) || fallback;

/** Calls `resolve(path)` and normalizes the result to bytes or null. */
export async function fetchResource(resolve, path) {
  if (typeof resolve !== "function" || !path) return null;
  try {
    const r = await resolve(path);
    if (r == null) return null;
    return toBytes(r);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------- images

export const IMAGE_EXT = Object.freeze({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/avif": "avif", "image/ktx2": "ktx2" });
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

/** The media type of image bytes (PNG, JPEG, WebP, AVIF, KTX2), or null. */
export function sniffImage(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (KTX2_MAGIC.every((x, i) => b[i] === x)) return "image/ktx2";
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return null;
}

const u16be = (b, o) => (b[o] << 8) | b[o + 1];
const u32be = (b, o) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + ((b[o + 3] << 24) >>> 0);

function jpegSize(b) {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) return null;
    const m = b[o + 1];
    if (m === 0xff) {
      o++;
      continue;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      o += 2;
      continue;
    }
    const len = u16be(b, o + 2);
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16be(b, o + 7), h: u16be(b, o + 5) };
    o += 2 + len;
  }
  return null;
}

function webpSize(b) {
  const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (kind === "VP8 " && b.length >= 30) return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
  if (kind === "VP8L" && b.length >= 25) {
    const v = u32le(b, 21);
    return { w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8X" && b.length >= 30) return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  return null;
}

function avifSize(b) {
  const n = Math.min(b.length - 20, 1 << 20);
  for (let i = 4; i < n; i++) if (b[i] === 0x69 && b[i + 1] === 0x73 && b[i + 2] === 0x70 && b[i + 3] === 0x65) return { w: u32be(b, i + 8), h: u32be(b, i + 12) };
  return null;
}

/** { mime, w, h } of image bytes (w and h null when the header does not say), or null for an unknown format. */
export function imageInfo(bytes) {
  const mime = sniffImage(bytes);
  if (!mime) return null;
  let size = null;
  if (mime === "image/png" && bytes.length >= 24) size = { w: u32be(bytes, 16), h: u32be(bytes, 20) };
  else if (mime === "image/jpeg") size = jpegSize(bytes);
  else if (mime === "image/webp") size = webpSize(bytes);
  else if (mime === "image/avif") size = avifSize(bytes);
  else if (mime === "image/ktx2" && bytes.length >= 28) size = { w: u32le(bytes, 20), h: Math.max(1, u32le(bytes, 24)) };
  return { mime, w: size?.w ?? null, h: size?.h ?? null };
}

/**
 * Checks image bytes against the caps; returns { mime, w, h } or throws FormatError with a message for the report.
 */
export function checkImage(bytes, limits = FORMAT_LIMITS, what = "An image") {
  const info = imageInfo(bytes);
  if (!info) throw new FormatError(`${what} is not a PNG, JPEG, WebP, AVIF or KTX2 file.`, "image");
  if (bytes.length > limits.imageBytes) throw new FormatError(`${what} is larger than ${Math.round(limits.imageBytes / 1048576)} MiB.`, "limit");
  const { w, h } = info;
  if (w !== null && h !== null) {
    if (!w || !h) throw new FormatError(`${what} has no pixels.`, "image");
    if (w > limits.imageSide || h > limits.imageSide || w * h > limits.imagePixels) throw new FormatError(`${what} is ${w} × ${h} pixels; textures are limited to ${limits.imageSide} × ${limits.imageSide}.`, "limit");
  }
  return info;
}

// ------------------------------------------------------------------------------------------------- colors

export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** "#rrggbb" (sRGB) → linear [r, g, b]. */
export function hexToLinear(hex) {
  const m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(hex || "");
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => srgbToLinear(x / 255));
}

/** Linear [r, g, b] → "#rrggbb" (sRGB, rounded). */
export function linearToHex(rgb) {
  return `#${rgb
    .slice(0, 3)
    .map((c) => Math.round(clamp01(linearToSrgb(clamp01(c))) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * A color input of a material graph from linear [r, g, b]: "#rrggbb" (sRGB) when that is exact, else the linear list
 * itself (material graphs accept both; docs/file-format.md ▸ World imports).
 */
export function colorValue(rgb) {
  const hex = linearToHex(rgb);
  const back = hexToLinear(hex);
  return back.every((c, i) => Math.abs(c - rgb[i]) < 1e-6) ? hex : rgb.slice(0, 3).map(round6);
}

/** Linear [r, g, b] of a graph color value ("#hex" or a list), or `fallback`. */
export function linearOf(v, fallback = [1, 1, 1]) {
  if (typeof v === "string") return hexToLinear(v) || fallback;
  if (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(finite)) return v.slice(0, 3);
  if (finite(v)) return [v, v, v];
  return fallback;
}

export const round6 = (x) => Math.round(x * 1e6) / 1e6 || 0;

// ------------------------------------------------------------------------------------------------- rotations

/** Unit quaternion [x, y, z, w] → column-major 3×3 values as [m11, m12, m13, m21, m22, m23, m31, m32, m33] (row-major). */
function quatRows([x, y, z, w]) {
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  return [1 - (yy + zz), xy - wz, xz + wy, xy + wz, 1 - (xx + zz), yz - wx, xz - wy, yz + wx, 1 - (xx + yy)];
}

const DEG = 180 / Math.PI;

/** Quaternion [x, y, z, w] → Euler degrees in the order "XYZ" (three.js semantics, as tree.js ▸ eulerToQuat). */
export function quatToEuler(q) {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const [m11, m12, m13, , m22, m23, , m32, m33] = quatRows(q.map((v) => v / n));
  const y = Math.asin(Math.max(-1, Math.min(1, m13)));
  let x;
  let z;
  if (Math.abs(m13) < 0.9999999) {
    x = Math.atan2(-m23, m33);
    z = Math.atan2(-m12, m11);
  } else {
    x = Math.atan2(m32, m22);
    z = 0;
  }
  return [x * DEG, y * DEG, z * DEG];
}

export { eulerToQuat };

/** Normalized quaternion. */
export function normQuat(q) {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return n > 1e-12 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : [0, 0, 0, 1];
}

/** Hamilton product a · b of [x, y, z, w] quaternions. */
export function mulQuat(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** Rotates [x, y, z] by a unit quaternion. */
export function rotateVec(q, v) {
  const r = quatRows(q);
  return [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]];
}

/** Spherical interpolation of unit quaternions. */
export function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) {
    d = -d;
    bb = b.map((x) => -x);
  }
  if (d > 0.9995) return normQuat(a.map((x, i) => x + (bb[i] - x) * t));
  const th = Math.acos(d);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return a.map((x, i) => x * wa + bb[i] * wb);
}

/** Angle between unit quaternions in degrees. */
export const quatAngle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * DEG;

/** Euler degrees `e` moved by multiples of 360 per component to be close to `prev` (continuous animation curves). */
export function unwrapEuler(e, prev) {
  if (!prev) return e;
  return e.map((v, i) => v + 360 * Math.round((prev[i] - v) / 360));
}

/** { p, q, s } of a column-major 4×4 matrix (negative determinant flips x scale). */
export function decompose(m) {
  let sx = Math.hypot(m[0], m[1], m[2]);
  const sy = Math.hypot(m[4], m[5], m[6]);
  const sz = Math.hypot(m[8], m[9], m[10]);
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (det < 0) sx = -sx;
  const ix = sx ? 1 / sx : 0;
  const iy = sy ? 1 / sy : 0;
  const iz = sz ? 1 / sz : 0;
  const m11 = m[0] * ix;
  const m21 = m[1] * ix;
  const m31 = m[2] * ix;
  const m12 = m[4] * iy;
  const m22 = m[5] * iy;
  const m32 = m[6] * iy;
  const m13 = m[8] * iz;
  const m23 = m[9] * iz;
  const m33 = m[10] * iz;
  const tr = m11 + m22 + m33;
  let q;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }
  return { p: [m[12], m[13], m[14]], q: normQuat(q), s: [sx, sy, sz] };
}

/** Column-major matrix of p, q, s (T · R · S). */
export function compose(p, q, s) {
  const r = quatRows(normQuat(q));
  return [r[0] * s[0], r[3] * s[0], r[6] * s[0], 0, r[1] * s[1], r[4] * s[1], r[7] * s[1], 0, r[2] * s[2], r[5] * s[2], r[8] * s[2], 0, p[0], p[1], p[2], 1];
}

/** a · b of column-major 4×4 matrices. */
export function mulMat(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

export const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Transforms positions (Float32Array xyz) by a column-major matrix in place; normals (optional) by its rotation part. */
export function transformArrays(m, positions, normals = null) {
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    positions[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    positions[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    positions[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  if (normals) {
    const inv = normalMatrix(m);
    for (let i = 0; i < normals.length; i += 3) {
      const x = normals[i];
      const y = normals[i + 1];
      const z = normals[i + 2];
      const nx = inv[0] * x + inv[3] * y + inv[6] * z;
      const ny = inv[1] * x + inv[4] * y + inv[7] * z;
      const nz = inv[2] * x + inv[5] * y + inv[8] * z;
      const l = Math.hypot(nx, ny, nz) || 1;
      normals[i] = nx / l;
      normals[i + 1] = ny / l;
      normals[i + 2] = nz / l;
    }
  }
}

/** Inverse transpose of the upper 3×3 of a column-major matrix, column-major 3×3. */
function normalMatrix(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1;
  // inverse (column-major) then transpose → cofactor matrix / det
  return [A / det, B / det, C / det, -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det, (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det];
}

/** True when a matrix flips orientation (negative determinant): faces must be reversed after transforming. */
export function flips(m) {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0;
}

// ------------------------------------------------------------------------------------------------- welding

/**
 * Merges vertices with equal positions. Returns { remap: Uint32Array (old → new), positions: Float32Array (unique, in
 * order of first appearance), count }. With `epsilon` > 0 positions are snapped to a grid of that size first (a weld
 * by distance; neighbours across a cell border stay apart, the usual approximation). -0 and 0 are the same.
 */
export function weldPositions(positions, { epsilon = 0, clock = null } = {}) {
  const n = positions.length / 3;
  const keys = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    const v = positions[i];
    keys[i] = epsilon > 0 ? Math.round(v / epsilon) : v === 0 ? 0 : v;
  }
  const remap = new Uint32Array(n);
  let size = 16;
  while (size < n * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1);
  const firstOf = new Uint32Array(n);
  const f64 = new Float64Array(1);
  const u32 = new Uint32Array(f64.buffer);
  const hashOf = (x) => {
    f64[0] = x;
    return Math.imul(u32[0] ^ u32[1], 0x9e3779b1);
  };
  let count = 0;
  for (let i = 0; i < n; i++) {
    clock?.tick();
    const a = keys[i * 3];
    const b = keys[i * 3 + 1];
    const c = keys[i * 3 + 2];
    let h = ((hashOf(a) ^ Math.imul(hashOf(b), 31) ^ Math.imul(hashOf(c), 961)) >>> 0) & (size - 1);
    for (;;) {
      const j = table[h];
      if (j < 0) {
        table[h] = count;
        firstOf[count] = i;
        remap[i] = count++;
        break;
      }
      const f = firstOf[j] * 3;
      if (keys[f] === a && keys[f + 1] === b && keys[f + 2] === c) {
        remap[i] = j;
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  const out = new Float32Array(count * 3);
  for (let j = 0; j < count; j++) {
    const f = firstOf[j] * 3;
    out[j * 3] = positions[f];
    out[j * 3 + 1] = positions[f + 1];
    out[j * 3 + 2] = positions[f + 2];
  }
  return { remap, positions: out, count };
}
