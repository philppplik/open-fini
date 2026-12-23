// Mesh bodies: the binary OFWM format, SHA-256 content addresses and 64 KiB chunk hashes
// (docs/concepts/world-studio.md §3.4 and §14.2, docs/file-format.md ▸ World scenes). Pure: no DOM, imports in Node.
//
// The document model never holds geometry as JSON. A mesh entry (`model.meshes[id]`) carries the SHA-256 of its body,
// the body's size, counts, bounds, attribute names and chunk hashes; the body itself is an OFWM byte array stored as
// `office/world/mesh/<hex>.ofwm` in the .ofini archive and, in memory, as `entry.body`. The mesh kernel
// (engine/world/mesh/) works on the decoded typed arrays (MeshData below); this module only encodes, decodes, checks
// and hashes them.
//
// OFWM, little endian:
//   magic "OFWM" | u16 version = 1 | u16 flags | u32 sectionCount
//   section: u32 tag (four ASCII characters) | u32 byteLength | bytes, zero-padded to a multiple of 4
//     POSN f32[3·V]  positions            VFSZ u8[F] (flag 1) or u32[F] face sizes   CORN u32[C] corner → vertex
//     UV0n named f32[2·C] UV set n (0–7)  COLn named u8[4·C] or f32[4·C] color set n (0–7)
//     FMAT u16[F] material slot           FSMO bitset[F] smooth flag
//     ECRE u8[E] crease (0–255 = 0–1)     ESEA bitset[E] seam                        ESHA bitset[E] sharp
//     NORM f32[3·C] custom split normals
//   A named section starts with u16 nameByteLength | u8 kind (0 = u8, 1 = f32) | u8 0 | UTF-8 name | zero pad to 4.
//   Bitsets are bit i of byte i >> 3 (LSB first). Edge attributes follow the canonical edge order (`deriveEdges`):
//   edges in order of first appearance when walking the faces in order and each face's corners in order
//   (corner k → corner k + 1, the last back to the first), each edge once regardless of direction.
//   Sections are written in the order above, then unknown sections in the order they were read (kept unchanged).
//
// Readers check every length against the header counts before allocating, reject out-of-range indices, face sizes
// below 3 and trailing bytes, cap sizes (LIMITS) and keep unknown sections. Errors are BodyError with a `path`
// ("CORN[12]", "UV01") and an English message.
//
// MeshData (decoded, what the kernel uses):
//   { positions: Float32Array(3V), faceSizes: Uint32Array(F), corners: Uint32Array(C),
//     uvs: [{ name, data: Float32Array(2C) }], colors: [{ name, data: Uint8Array(4C) | Float32Array(4C) }],
//     faceMats: Uint16Array(F) | null, faceSmooth: Uint8Array(F) of 0/1 | null,
//     edgeCrease: Uint8Array(E) | null, edgeSeam: Uint8Array(E) of 0/1 | null, edgeSharp: Uint8Array(E) of 0/1 | null,
//     normals: Float32Array(3C) | null, extra: [{ tag, bytes }] }
//
// Public API
//   writeBody(mesh) → Uint8Array            readBody(bytes, { counts?, limits? }) → MeshData
//   deriveEdges(faceSizes, corners) → Uint32Array (pairs)   edgeCount(...)
//   meshCounts(mesh) / meshBounds(mesh) / meshAttrs(mesh)
//   sha256(bytes) → Promise<hex>  (crypto.subtle, or the pure fallback)     sha256Sync(bytes) → hex (pure)
//   describeBody(bytes) → Promise<{ hash, size, chunks }>   describeBodySync(bytes)
//   meshEntry(meshOrBytes, { id, name }) → Promise<entry>   meshEntrySync(...)
//   verifyBody(entry, bytes, { hash? }) → [{ path, message }]
//   partName(hash) → "office/world/mesh/<hex>.ofwm" | null
export const MAGIC = "OFWM";
export const VERSION = 1;
export const CHUNK_SIZE = 65536;
export const FLAG_U8_FACE_SIZES = 1;
export const MESH_DIR = "office/world/mesh/";

/** Caps of a body (§3.4): faces per mesh, UV and color sets; vertices and corners bound the allocations. */
export const LIMITS = Object.freeze({ vertices: 16000000, faces: 4000000, corners: 64000000, uvSets: 8, colorSets: 8, sections: 256, nameBytes: 256 });

export class BodyError extends Error {
  /** @param {string} path @param {string} message */
  constructor(path, message) {
    super(`${path ? `${path}: ` : ""}${message}`);
    this.name = "BodyError";
    this.code = "ofwm";
    this.path = path;
    this.detail = message;
  }
}

const LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const HASH_RE = /^sha256-([0-9a-f]{64})$/;
const TAG_RE = /^[A-Za-z0-9]{4}$/;
const pad4 = (n) => (n + 3) & ~3;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** Archive entry of a mesh body: `office/world/mesh/<hex>.ofwm`, or null for a malformed hash. */
export function partName(hash) {
  const m = HASH_RE.exec(typeof hash === "string" ? hash : "");
  return m ? `${MESH_DIR}${m[1]}.ofwm` : null;
}

// ------------------------------------------------------------------------------------------------- edges and bitsets

/**
 * The edges of a polygon mesh in canonical order as vertex pairs [a0, b0, a1, b1, …] with a < b (see the header).
 * @param {ArrayLike<number>} faceSizes
 * @param {ArrayLike<number>} corners
 */
export function deriveEdges(faceSizes, corners) {
  const seen = new Map();
  const out = [];
  let base = 0;
  let stride = 1;
  for (let i = 0; i < corners.length; i++) if (corners[i] >= stride) stride = corners[i] + 1;
  for (let f = 0; f < faceSizes.length; f++) {
    const n = faceSizes[f];
    for (let k = 0; k < n; k++) {
      const u = corners[base + k];
      const v = corners[base + ((k + 1) % n)];
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      const key = a * stride + b;
      if (!seen.has(key)) {
        seen.set(key, out.length >> 1);
        out.push(a, b);
      }
    }
    base += n;
  }
  return Uint32Array.from(out);
}

/** Number of distinct edges. */
export const edgeCount = (faceSizes, corners) => deriveEdges(faceSizes, corners).length >> 1;

function packBits(flags, n) {
  const out = new Uint8Array((n + 7) >> 3);
  for (let i = 0; i < n; i++) if (flags[i]) out[i >> 3] |= 1 << (i & 7);
  return out;
}

function unpackBits(bytes, n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (bytes[i >> 3] >> (i & 7)) & 1;
  return out;
}

// ------------------------------------------------------------------------------------------------- typed array I/O

const WRITERS = { Float32Array: "setFloat32", Uint32Array: "setUint32", Uint16Array: "setUint16", Uint8Array: "setUint8" };
const READERS = { f32: ["getFloat32", Float32Array], u32: ["getUint32", Uint32Array], u16: ["getUint16", Uint16Array] };

/** Little-endian bytes of a typed array (a copy). */
function bytesOf(ta) {
  if (ta instanceof Uint8Array) return ta.slice();
  if (LE) return new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength).slice();
  const out = new Uint8Array(ta.byteLength);
  const dv = new DataView(out.buffer);
  const set = WRITERS[ta.constructor.name];
  for (let i = 0; i < ta.length; i++) dv[set](i * ta.BYTES_PER_ELEMENT, ta[i], true);
  return out;
}

/** A typed array decoded from little-endian bytes (always a fresh, aligned copy). */
function arrayOf(bytes, off, len, kind) {
  const [get, Type] = READERS[kind];
  if (LE) return new Type(bytes.buffer.slice(bytes.byteOffset + off, bytes.byteOffset + off + len));
  const out = new Type(len / Type.BYTES_PER_ELEMENT);
  const dv = new DataView(bytes.buffer, bytes.byteOffset + off, len);
  for (let i = 0; i < out.length; i++) out[i] = dv[get](i * Type.BYTES_PER_ELEMENT, true);
  return out;
}

function named(name, kind, data) {
  const nb = enc.encode(String(name ?? ""));
  if (nb.length > LIMITS.nameBytes) throw new BodyError("", `Attribute names are limited to ${LIMITS.nameBytes} bytes.`);
  const head = pad4(4 + nb.length);
  const body = bytesOf(data);
  const out = new Uint8Array(head + body.length);
  out[0] = nb.length & 0xff;
  out[1] = nb.length >> 8;
  out[2] = kind;
  out.set(nb, 4);
  out.set(body, head);
  return out;
}

// ------------------------------------------------------------------------------------------------- write

const isTA = (v, Type) => v instanceof Type;

/**
 * Encodes MeshData as OFWM bytes. Deterministic: equal meshes give identical bytes.
 * @param {object} mesh
 * @returns {Uint8Array}
 */
export function writeBody(mesh) {
  if (!mesh || !isTA(mesh.positions, Float32Array) || mesh.positions.length % 3) throw new BodyError("POSN", "Expected a Float32Array of x, y, z per vertex.");
  const faceSizes = mesh.faceSizes instanceof Uint32Array ? mesh.faceSizes : Uint32Array.from(mesh.faceSizes || []);
  if (!isTA(mesh.corners, Uint32Array)) throw new BodyError("CORN", "Expected a Uint32Array of vertex indices.");
  const V = mesh.positions.length / 3;
  const F = faceSizes.length;
  const C = mesh.corners.length;
  let sum = 0;
  for (let f = 0; f < F; f++) {
    if (faceSizes[f] < 3) throw new BodyError(`VFSZ[${f}]`, "A face needs at least three corners.");
    sum += faceSizes[f];
  }
  if (sum !== C) throw new BodyError("CORN", `The face sizes add up to ${sum} corners, not ${C}.`);
  for (let i = 0; i < C; i++) if (mesh.corners[i] >= V) throw new BodyError(`CORN[${i}]`, `Vertex ${mesh.corners[i]} does not exist.`);
  const sections = [];
  const add = (tag, bytes) => sections.push([tag, bytes]);
  const expect = (path, ta, Type, n) => {
    if (!isTA(ta, Type) || ta.length !== n) throw new BodyError(path, `Expected a ${Type.name} of ${n} values.`);
  };
  let flags = 0;
  add("POSN", bytesOf(mesh.positions));
  if (faceSizes.every((n) => n <= 255)) {
    flags |= FLAG_U8_FACE_SIZES;
    add("VFSZ", Uint8Array.from(faceSizes));
  } else add("VFSZ", bytesOf(faceSizes));
  add("CORN", bytesOf(mesh.corners));
  const uvs = mesh.uvs || [];
  const colors = mesh.colors || [];
  if (uvs.length > LIMITS.uvSets) throw new BodyError("UV0", `A mesh can have at most ${LIMITS.uvSets} UV sets.`);
  if (colors.length > LIMITS.colorSets) throw new BodyError("COL", `A mesh can have at most ${LIMITS.colorSets} color sets.`);
  uvs.forEach((u, i) => {
    expect(`UV0${i}`, u?.data, Float32Array, 2 * C);
    add(`UV0${i}`, named(u.name, 1, u.data));
  });
  colors.forEach((c, i) => {
    const f32 = c?.data instanceof Float32Array;
    expect(`COL${i}`, c?.data, f32 ? Float32Array : Uint8Array, 4 * C);
    add(`COL${i}`, named(c.name, f32 ? 1 : 0, c.data));
  });
  if (mesh.faceMats) {
    expect("FMAT", mesh.faceMats, Uint16Array, F);
    add("FMAT", bytesOf(mesh.faceMats));
  }
  if (mesh.faceSmooth) {
    expect("FSMO", mesh.faceSmooth, Uint8Array, F);
    add("FSMO", packBits(mesh.faceSmooth, F));
  }
  if (mesh.edgeCrease || mesh.edgeSeam || mesh.edgeSharp) {
    const E = edgeCount(faceSizes, mesh.corners);
    if (mesh.edgeCrease) {
      expect("ECRE", mesh.edgeCrease, Uint8Array, E);
      add("ECRE", mesh.edgeCrease.slice());
    }
    if (mesh.edgeSeam) {
      expect("ESEA", mesh.edgeSeam, Uint8Array, E);
      add("ESEA", packBits(mesh.edgeSeam, E));
    }
    if (mesh.edgeSharp) {
      expect("ESHA", mesh.edgeSharp, Uint8Array, E);
      add("ESHA", packBits(mesh.edgeSharp, E));
    }
  }
  if (mesh.normals) {
    expect("NORM", mesh.normals, Float32Array, 3 * C);
    add("NORM", bytesOf(mesh.normals));
  }
  for (const x of mesh.extra || []) {
    if (!TAG_RE.test(x?.tag || "") || !(x.bytes instanceof Uint8Array)) throw new BodyError("", "Unknown sections are { tag: four letters or digits, bytes }.");
    add(x.tag, x.bytes);
  }
  if (sections.length > LIMITS.sections) throw new BodyError("", `A mesh body can have at most ${LIMITS.sections} sections.`);
  const total = 12 + sections.reduce((s, [, b]) => s + 8 + pad4(b.length), 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(enc.encode(MAGIC), 0);
  dv.setUint16(4, VERSION, true);
  dv.setUint16(6, flags, true);
  dv.setUint32(8, sections.length, true);
  let off = 12;
  for (const [tag, bytes] of sections) {
    out.set(enc.encode(tag), off);
    dv.setUint32(off + 4, bytes.length, true);
    out.set(bytes, off + 8);
    off += 8 + pad4(bytes.length);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- read

/**
 * Decodes and checks OFWM bytes. `counts` ({ v, f, c, e? } from the mesh entry) must match the body.
 * @param {Uint8Array} bytes
 * @param {{ counts?: { v?: number, f?: number, c?: number, e?: number }, limits?: typeof LIMITS }} [o]
 */
export function readBody(bytes, { counts = null, limits = LIMITS } = {}) {
  if (!(bytes instanceof Uint8Array)) throw new BodyError("", "Expected the bytes of a mesh body.");
  if (bytes.length < 12 || dec.decode(bytes.subarray(0, 4)) !== MAGIC) throw new BodyError("", "Not a mesh body (OFWM).");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint16(4, true);
  if (version !== VERSION) throw new BodyError("", `Mesh body version ${version} is not supported (this version reads ${VERSION}).`);
  const flags = dv.getUint16(6, true);
  const count = dv.getUint32(8, true);
  if (count > limits.sections) throw new BodyError("", `More than ${limits.sections} sections.`);
  const found = new Map();
  const extra = [];
  let off = 12;
  for (let i = 0; i < count; i++) {
    if (off + 8 > bytes.length) throw new BodyError(`section[${i}]`, "The body ends inside a section header.");
    const tag = dec.decode(bytes.subarray(off, off + 4));
    const len = dv.getUint32(off + 4, true);
    if (!TAG_RE.test(tag)) throw new BodyError(`section[${i}]`, "A section tag must be four letters or digits.");
    if (off + 8 + pad4(len) > bytes.length) throw new BodyError(tag, "The section is longer than the body.");
    const sec = { tag, off: off + 8, len };
    if (/^(POSN|VFSZ|CORN|FMAT|FSMO|ECRE|ESEA|ESHA|NORM|UV0[0-7]|COL[0-7])$/.test(tag)) {
      if (found.has(tag)) throw new BodyError(tag, "The section appears twice.");
      found.set(tag, sec);
    } else extra.push({ tag, bytes: bytes.slice(sec.off, sec.off + len) });
    off += 8 + pad4(len);
  }
  if (off !== bytes.length) throw new BodyError("", "Unexpected bytes after the last section.");
  for (const t of ["POSN", "VFSZ", "CORN"]) if (!found.has(t)) throw new BodyError(t, "The section is missing.");
  const sec = (t) => found.get(t);
  const want = (path, actual, expected, what) => {
    if (actual !== expected) throw new BodyError(path, `Expected ${expected} ${what}, found ${actual}.`);
  };

  const posn = sec("POSN");
  if (posn.len % 12) throw new BodyError("POSN", "The length is not a whole number of vertices.");
  const V = posn.len / 12;
  const u8sizes = (flags & FLAG_U8_FACE_SIZES) !== 0;
  const vfsz = sec("VFSZ");
  if (!u8sizes && vfsz.len % 4) throw new BodyError("VFSZ", "The length is not a whole number of faces.");
  const F = u8sizes ? vfsz.len : vfsz.len / 4;
  const corn = sec("CORN");
  if (corn.len % 4) throw new BodyError("CORN", "The length is not a whole number of corners.");
  const C = corn.len / 4;
  if (V > limits.vertices) throw new BodyError("POSN", `A mesh can have at most ${limits.vertices} vertices.`);
  if (F > limits.faces) throw new BodyError("VFSZ", `A mesh can have at most ${limits.faces} faces.`);
  if (C > limits.corners) throw new BodyError("CORN", `A mesh can have at most ${limits.corners} corners.`);
  if (counts) {
    if (counts.v !== undefined) want("POSN", V, counts.v, "vertices");
    if (counts.f !== undefined) want("VFSZ", F, counts.f, "faces");
    if (counts.c !== undefined) want("CORN", C, counts.c, "corners");
  }
  // every other length is checked before anything else is decoded
  const sets = [];
  for (const [tag, s] of found) {
    const uv = /^UV0([0-7])$/.exec(tag);
    const col = /^COL([0-7])$/.exec(tag);
    if (!uv && !col) continue;
    if (s.len < 4) throw new BodyError(tag, "The section is too short for its name.");
    const nameLen = dv.getUint16(s.off, true);
    const kind = bytes[s.off + 2];
    const head = pad4(4 + nameLen);
    if (nameLen > limits.nameBytes || head > s.len) throw new BodyError(tag, "The attribute name is too long.");
    if (uv && kind !== 1) throw new BodyError(tag, "UV sets are 32-bit floats.");
    if (col && kind > 1) throw new BodyError(tag, "Color sets are bytes or 32-bit floats.");
    const per = uv ? 8 : kind === 1 ? 16 : 4;
    want(tag, s.len - head, per * C, "bytes");
    sets.push({ uv: !!uv, n: Number((uv || col)[1]), name: dec.decode(bytes.subarray(s.off + 4, s.off + 4 + nameLen)), off: s.off + head, len: s.len - head, kind });
  }
  if (found.has("FMAT")) want("FMAT", sec("FMAT").len, 2 * F, "bytes");
  if (found.has("FSMO")) want("FSMO", sec("FSMO").len, (F + 7) >> 3, "bytes");
  if (found.has("NORM")) want("NORM", sec("NORM").len, 12 * C, "bytes");

  const faceSizes = u8sizes ? Uint32Array.from(bytes.subarray(vfsz.off, vfsz.off + F)) : arrayOf(bytes, vfsz.off, vfsz.len, "u32");
  let sum = 0;
  for (let f = 0; f < F; f++) {
    if (faceSizes[f] < 3) throw new BodyError(`VFSZ[${f}]`, "A face needs at least three corners.");
    sum += faceSizes[f];
  }
  want("CORN", C, sum, "corners (the sum of the face sizes)");
  const corners = arrayOf(bytes, corn.off, corn.len, "u32");
  for (let i = 0; i < C; i++) if (corners[i] >= V) throw new BodyError(`CORN[${i}]`, `Vertex ${corners[i]} does not exist (the mesh has ${V}).`);
  const positions = arrayOf(bytes, posn.off, posn.len, "f32");

  let E = null;
  if (found.has("ECRE") || found.has("ESEA") || found.has("ESHA")) {
    E = counts && Number.isInteger(counts.e) ? counts.e : edgeCount(faceSizes, corners);
    if (counts && Number.isInteger(counts.e)) want("counts.e", edgeCount(faceSizes, corners), counts.e, "edges");
    if (found.has("ECRE")) want("ECRE", sec("ECRE").len, E, "bytes");
    for (const t of ["ESEA", "ESHA"]) if (found.has(t)) want(t, sec(t).len, (E + 7) >> 3, "bytes");
  }
  const bits = (t, n) => (found.has(t) ? unpackBits(bytes.subarray(sec(t).off, sec(t).off + sec(t).len), n) : null);
  sets.sort((a, b) => a.n - b.n);
  return {
    positions,
    faceSizes,
    corners,
    uvs: sets.filter((x) => x.uv).map((x) => ({ name: x.name, data: arrayOf(bytes, x.off, x.len, "f32") })),
    colors: sets.filter((x) => !x.uv).map((x) => ({ name: x.name, data: x.kind === 1 ? arrayOf(bytes, x.off, x.len, "f32") : bytes.slice(x.off, x.off + x.len) })),
    faceMats: found.has("FMAT") ? arrayOf(bytes, sec("FMAT").off, sec("FMAT").len, "u16") : null,
    faceSmooth: bits("FSMO", F),
    edgeCrease: found.has("ECRE") ? bytes.slice(sec("ECRE").off, sec("ECRE").off + sec("ECRE").len) : null,
    edgeSeam: bits("ESEA", E),
    edgeSharp: bits("ESHA", E),
    normals: found.has("NORM") ? arrayOf(bytes, sec("NORM").off, sec("NORM").len, "f32") : null,
    extra,
  };
}

// ------------------------------------------------------------------------------------------------- summaries

/** { v, f, c, e } of decoded MeshData. */
export function meshCounts(mesh) {
  return { v: mesh.positions.length / 3, f: mesh.faceSizes.length, c: mesh.corners.length, e: edgeCount(mesh.faceSizes, mesh.corners) };
}

/** [[minX, minY, minZ], [maxX, maxY, maxZ]] of the positions ([[0,0,0],[0,0,0]] for an empty mesh). */
export function meshBounds(mesh) {
  const p = mesh.positions;
  if (!p.length) return [[0, 0, 0], [0, 0, 0]];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = p[i + k];
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
  return [lo, hi];
}

/** The `attrs` of a mesh entry: UV and color set names and which edge and corner attributes exist. */
export function meshAttrs(mesh) {
  const out = { uv: (mesh.uvs || []).map((u) => String(u.name ?? "")), color: (mesh.colors || []).map((c) => String(c.name ?? "")), crease: !!mesh.edgeCrease, seam: !!mesh.edgeSeam, sharp: !!mesh.edgeSharp, weight: [] };
  if (mesh.normals) out.normals = true;
  return out;
}

// ------------------------------------------------------------------------------------------------- SHA-256

// signed words: values above 2^31 would leave the fast integer path of JavaScript engines
const K = Int32Array.from(new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]));

function blocks(H, W, b, off, end) {
  for (; off < end; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = (b[off + 4 * i] << 24) | (b[off + 4 * i + 1] << 16) | (b[off + 4 * i + 2] << 8) | b[off + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15];
      const y = W[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = H[0];
    let bb = H[1];
    let c = H[2];
    let d = H[3];
    let e = H[4];
    let f = H[5];
    let g = H[6];
    let h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = bb;
      bb = a;
      a = (t1 + t2) | 0;
    }
    H[0] += a;
    H[1] += bb;
    H[2] += c;
    H[3] += d;
    H[4] += e;
    H[5] += f;
    H[6] += g;
    H[7] += h;
  }
}

const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");

/** Hex SHA-256 of bytes, in pure JavaScript (FIPS 180-4). Used where Web Crypto is missing and by the sync Doctor. */
export function sha256Sync(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const H = Int32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19].map((x) => x | 0));
  const W = new Int32Array(64);
  const n = b.length;
  const full = n - (n % 64);
  blocks(H, W, b, 0, full);
  const rest = n - full;
  const tail = new Uint8Array(rest < 56 ? 64 : 128);
  tail.set(b.subarray(full));
  tail[rest] = 0x80;
  const tv = new DataView(tail.buffer);
  tv.setUint32(tail.length - 8, Math.floor(n / 0x20000000), false);
  tv.setUint32(tail.length - 4, (n * 8) >>> 0, false);
  blocks(H, W, tail, 0, tail.length);
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i], false);
  return hex(out);
}

/** Hex SHA-256 through `crypto.subtle` when available (browsers, workers, Node 20+), else the pure implementation. */
export async function sha256(bytes, { subtle = globalThis.crypto?.subtle } = {}) {
  if (subtle && typeof subtle.digest === "function") {
    try {
      return hex(new Uint8Array(await subtle.digest("SHA-256", bytes)));
    } catch {
      /* e.g. an insecure context: fall back */
    }
  }
  return sha256Sync(bytes);
}

const slices = (bytes) => {
  const out = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) out.push(bytes.subarray(i, Math.min(bytes.length, i + CHUNK_SIZE)));
  return out;
};

/** Content address of a body: { hash: "sha256-…", size, chunks: ["sha256-…" per 64 KiB slice] }. */
export async function describeBody(bytes, opts) {
  const [whole, ...parts] = await Promise.all([sha256(bytes, opts), ...slices(bytes).map((s) => sha256(s, opts))]);
  return { hash: `sha256-${whole}`, size: bytes.length, chunks: parts.map((h) => `sha256-${h}`) };
}

/** describeBody without Web Crypto (pure, synchronous). */
export function describeBodySync(bytes) {
  return { hash: `sha256-${sha256Sync(bytes)}`, size: bytes.length, chunks: slices(bytes).map((s) => `sha256-${sha256Sync(s)}`) };
}

function entryOf(mesh, bytes, { id, name = "Mesh" }, address) {
  return { id, name, hash: address.hash, size: address.size, counts: meshCounts(mesh), bounds: meshBounds(mesh), attrs: meshAttrs(mesh), chunks: address.chunks, body: bytes };
}

/**
 * A complete mesh entry (with `body`) for MeshData or OFWM bytes; ready for the `mesh.create` operation.
 * @param {object|Uint8Array} meshOrBytes
 * @param {{ id?: string, name?: string, subtle?: SubtleCrypto }} [o]
 */
export async function meshEntry(meshOrBytes, o = {}) {
  const bytes = meshOrBytes instanceof Uint8Array ? meshOrBytes : writeBody(meshOrBytes);
  const mesh = meshOrBytes instanceof Uint8Array ? readBody(bytes) : meshOrBytes;
  return entryOf(mesh, bytes, o, await describeBody(bytes, o));
}

/** meshEntry without Web Crypto (pure, synchronous). */
export function meshEntrySync(meshOrBytes, o = {}) {
  const bytes = meshOrBytes instanceof Uint8Array ? meshOrBytes : writeBody(meshOrBytes);
  const mesh = meshOrBytes instanceof Uint8Array ? readBody(bytes) : meshOrBytes;
  return entryOf(mesh, bytes, o, describeBodySync(bytes));
}

/**
 * Problems of a stored body against its mesh entry (size, hash and chunk hashes when `hash`, counts, decoding).
 * @returns {{ path: string, message: string }[]}
 */
export function verifyBody(entry, bytes, { hash = true } = {}) {
  if (!(bytes instanceof Uint8Array)) return [{ path: "body", message: "The mesh body is missing." }];
  if (bytes.length !== entry?.size) return [{ path: "size", message: `The mesh body has ${bytes.length} bytes, not ${entry?.size}.` }];
  if (hash) {
    const d = describeBodySync(bytes);
    if (d.hash !== entry.hash) return [{ path: "hash", message: "The mesh body does not match its hash." }];
    if (!Array.isArray(entry.chunks) || d.chunks.length !== entry.chunks.length || d.chunks.some((h, i) => h !== entry.chunks[i])) return [{ path: "chunks", message: "The chunk hashes do not match the mesh body." }];
  }
  try {
    readBody(bytes, { counts: entry?.counts || null });
  } catch (e) {
    return [{ path: e.path ? `body.${e.path}` : "body", message: e.detail || e.message }];
  }
  return [];
}
