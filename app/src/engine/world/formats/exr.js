// A minimal OpenEXR reader and writer for environment images (docs/concepts/world-studio.md §3.5, §16.2). Pure: no
// DOM, runs in Node and workers.
//
// Supported: single-part scanline files (no tiles, no deep data, no multi-part), HALF and FLOAT channels (UINT is read
// as a number), compression NONE, RLE, ZIPS and ZIP (zlib through the vendored fflate). PIZ, PXR24, B44 and DWA are
// rejected with a message naming the compression; re-save the image with ZIP to use it. Channels R, G, B, A (also with
// a layer prefix such as "beauty.R") or a single Y (luminance) become linear RGBA floats, top row first. Sizes are
// checked against the HDRI limits (§3.6) before allocating, and every offset and length is bounds-checked.
//
// Public API
//   readExr(bytes, { maxWidth?, maxHeight? }) → { width, height, data: Float32Array(4·w·h) RGBA, channels: [names] }
//   writeExr({ width, height, data }, { type = "half", compression = "zip" }) → Uint8Array   (RGBA float input)
//   ExrError (message, offset)
//   halfToFloat(h) / floatToHalf(f)
import { unzlibSync, zlibSync } from "../../../../vendor/fflate/fflate.js";

export const EXR_LIMITS = Object.freeze({ width: 8192, height: 4096 });
const MAGIC = 20000630;
const COMPRESSION = ["none", "rle", "zips", "zip", "piz", "pxr24", "b44", "b44a", "dwaa", "dwab"];
const LINES = { none: 1, rle: 1, zips: 1, zip: 16 };
const SIZE = [4, 2, 4]; // UINT, HALF, FLOAT

export class ExrError extends Error {
  constructor(message, offset = -1) {
    super(message);
    this.name = "ExrError";
    this.offset = offset;
  }
}

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);

export function halfToFloat(h) {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 5.960464477539063e-8; // 2^-24
  if (e === 31) return m ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + m / 1024);
}

export function floatToHalf(f) {
  F32[0] = f;
  const x = U32[0];
  const sign = (x >>> 16) & 0x8000;
  const e = (x >>> 23) & 0xff;
  let m = x & 0x7fffff;
  if (e === 255) return sign | 0x7c00 | (m ? 0x200 : 0);
  let he = e - 127 + 15;
  if (he >= 31) return sign | 0x7c00;
  if (he <= 0) {
    if (he < -10) return sign;
    m |= 0x800000;
    const shift = 14 - he;
    let hm = m >> shift;
    if ((m >> (shift - 1)) & 1) hm += 1; // round half up
    return sign | hm;
  }
  let hm = m >> 13;
  if (m & 0x1000) {
    hm += 1;
    if (hm === 0x400) {
      hm = 0;
      he += 1;
      if (he >= 31) return sign | 0x7c00;
    }
  }
  return sign | (he << 10) | hm;
}

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.p = 0;
  }
  need(n) {
    if (this.p + n > this.b.length) throw new ExrError("The EXR file is truncated.", this.p);
  }
  u8() {
    this.need(1);
    return this.b[this.p++];
  }
  i32() {
    this.need(4);
    const v = this.dv.getInt32(this.p, true);
    this.p += 4;
    return v;
  }
  u64() {
    this.need(8);
    const lo = this.dv.getUint32(this.p, true);
    const hi = this.dv.getUint32(this.p + 4, true);
    this.p += 8;
    if (hi > 0x1fffff) throw new ExrError("An EXR offset is out of range.", this.p - 8);
    return hi * 4294967296 + lo;
  }
  str() {
    let s = "";
    for (let n = 0; ; n++) {
      if (n > 255) throw new ExrError("An EXR attribute name is too long.", this.p);
      const c = this.u8();
      if (c === 0) return s;
      s += String.fromCharCode(c);
    }
  }
}

function parseChannels(bytes, start, size) {
  const r = new Reader(bytes.subarray(start, start + size));
  const out = [];
  for (;;) {
    const name = r.str();
    if (name === "") break;
    const type = r.i32();
    r.p += 4; // pLinear + reserved
    const xs = r.i32();
    const ys = r.i32();
    if (type < 0 || type > 2) throw new ExrError(`The EXR channel “${name}” has an unknown pixel type.`, start);
    if (xs !== 1 || ys !== 1) throw new ExrError("Subsampled EXR channels are not supported.", start);
    out.push({ name, type });
    if (out.length > 64) throw new ExrError("The EXR file has too many channels.", start);
  }
  return out;
}

function undoPredictorAndInterleave(t) {
  for (let i = 1; i < t.length; i++) t[i] = (t[i - 1] + t[i] - 128) & 0xff;
  const out = new Uint8Array(t.length);
  const half = (t.length + 1) >> 1;
  for (let i = 0, a = 0, b = half; i < t.length; i += 2) {
    out[i] = t[a++];
    if (i + 1 < t.length) out[i + 1] = t[b++];
  }
  return out;
}

function applyPredictorAndInterleave(raw) {
  const t = new Uint8Array(raw.length);
  const half = (raw.length + 1) >> 1;
  for (let i = 0, a = 0, b = half; i < raw.length; i += 2) {
    t[a++] = raw[i];
    if (i + 1 < raw.length) t[b++] = raw[i + 1];
  }
  let prev = t[0];
  for (let i = 1; i < t.length; i++) {
    const cur = t[i];
    t[i] = (cur - prev + 128 + 256) & 0xff;
    prev = cur;
  }
  return t;
}

function unRle(src, expected) {
  const out = new Uint8Array(expected);
  let o = 0;
  let i = 0;
  while (i < src.length) {
    const c = (src[i++] << 24) >> 24;
    if (c < 0) {
      const n = -c;
      if (o + n > expected || i + n > src.length) throw new ExrError("Bad RLE data in the EXR file.");
      out.set(src.subarray(i, i + n), o);
      o += n;
      i += n;
    } else {
      const n = c + 1;
      if (o + n > expected || i >= src.length) throw new ExrError("Bad RLE data in the EXR file.");
      out.fill(src[i++], o, o + n);
      o += n;
    }
  }
  if (o !== expected) throw new ExrError("Bad RLE data in the EXR file.");
  return out;
}

/** Index of the channel for a component ("R", "G", "B", "A", "Y"), with or without a layer prefix. */
function pick(channels, comp) {
  let i = channels.findIndex((c) => c.name === comp);
  if (i < 0) i = channels.findIndex((c) => c.name.endsWith(`.${comp}`));
  return i;
}

/**
 * Decodes a scanline OpenEXR image.
 * @param {Uint8Array} bytes
 * @param {{ maxWidth?: number, maxHeight?: number }} [o]
 */
export function readExr(bytes, { maxWidth = EXR_LIMITS.width, maxHeight = EXR_LIMITS.height } = {}) {
  if (!(bytes instanceof Uint8Array)) throw new ExrError("Expected the bytes of an EXR file.");
  const r = new Reader(bytes);
  if (r.i32() !== MAGIC) throw new ExrError("This is not an OpenEXR file.", 0);
  const ver = r.i32();
  if ((ver & 0xff) !== 2) throw new ExrError(`OpenEXR version ${ver & 0xff} is not supported.`, 4);
  if (ver & 0x200) throw new ExrError("Tiled EXR files are not supported; save the image as scanlines.", 4);
  if (ver & 0x800) throw new ExrError("Deep EXR files are not supported.", 4);
  if (ver & 0x1000) throw new ExrError("Multi-part EXR files are not supported.", 4);
  let channels = null;
  let compression = null;
  let win = null;
  let lineOrder = 0;
  for (let n = 0; ; n++) {
    if (n > 512) throw new ExrError("The EXR header has too many attributes.", r.p);
    const name = r.str();
    if (name === "") break;
    const type = r.str();
    const size = r.i32();
    if (size < 0 || r.p + size > bytes.length) throw new ExrError(`The EXR attribute “${name}” is truncated.`, r.p);
    const at = r.p;
    if (name === "channels" && type === "chlist") channels = parseChannels(bytes, at, size);
    else if (name === "compression") compression = COMPRESSION[bytes[at]] ?? `#${bytes[at]}`;
    else if (name === "dataWindow" && size >= 16) win = [0, 4, 8, 12].map((k) => r.dv.getInt32(at + k, true));
    else if (name === "lineOrder") lineOrder = bytes[at];
    r.p = at + size;
  }
  if (!channels || !channels.length) throw new ExrError("The EXR file has no channels.", r.p);
  if (!win) throw new ExrError("The EXR file has no data window.", r.p);
  if (!(compression in LINES)) throw new ExrError(`EXR files with ${String(compression).toUpperCase()} compression are not supported; save the image with ZIP or no compression.`, r.p);
  if (lineOrder === 2) throw new ExrError("EXR files with random line order are not supported.", r.p);
  const width = win[2] - win[0] + 1;
  const height = win[3] - win[1] + 1;
  if (!(width > 0 && height > 0)) throw new ExrError("The EXR image has no pixels.", r.p);
  if (width > maxWidth || height > maxHeight) throw new ExrError(`Environment images are limited to ${maxWidth} × ${maxHeight} pixels; this one is ${width} × ${height}.`, r.p);

  const per = LINES[compression];
  const blocks = Math.ceil(height / per);
  const offsets = [];
  for (let i = 0; i < blocks; i++) offsets.push(r.u64());
  const pixelBytes = channels.reduce((s, c) => s + SIZE[c.type], 0);
  const lineBytes = pixelBytes * width;

  const comp = ["R", "G", "B", "A"].map((c) => pick(channels, c));
  const y = pick(channels, "Y");
  if (comp[0] < 0 && y < 0) throw new ExrError("The EXR file has no R, G, B or Y channel.", r.p);
  const src = comp[0] < 0 ? [y, y, y, comp[3]] : comp;
  // byte offset of each channel inside a line, in file order
  const chanOffset = [];
  let acc = 0;
  for (const c of channels) {
    chanOffset.push(acc);
    acc += SIZE[c.type] * width;
  }

  const data = new Float32Array(width * height * 4);
  for (let b = 0; b < blocks; b++) {
    const off = offsets[b];
    if (off < 8 || off + 8 > bytes.length) throw new ExrError(`The offset of EXR block ${b} is out of range.`, off);
    const by = r.dv.getInt32(off, true) - win[1];
    const size = r.dv.getInt32(off + 4, true);
    if (by < 0 || by >= height || by % per) throw new ExrError(`EXR block ${b} has a bad line number.`, off);
    if (size < 0 || off + 8 + size > bytes.length) throw new ExrError(`EXR block ${b} is truncated.`, off);
    const lines = Math.min(per, height - by);
    const expected = lines * lineBytes;
    let raw = bytes.subarray(off + 8, off + 8 + size);
    if (size !== expected) {
      if (compression === "none") throw new ExrError(`EXR block ${b} has the wrong size.`, off);
      if (compression === "rle") raw = undoPredictorAndInterleave(unRle(raw, expected));
      else {
        let inflated;
        try {
          inflated = unzlibSync(raw, { out: new Uint8Array(expected) });
        } catch {
          throw new ExrError(`EXR block ${b} could not be decompressed.`, off);
        }
        if (inflated.length !== expected) throw new ExrError(`EXR block ${b} has the wrong size.`, off);
        raw = undoPredictorAndInterleave(inflated);
      }
    }
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    for (let l = 0; l < lines; l++) {
      const row = by + l;
      const base = l * lineBytes;
      for (let k = 0; k < 4; k++) {
        const ci = src[k];
        if (ci < 0) {
          if (k === 3) for (let x = 0; x < width; x++) data[(row * width + x) * 4 + 3] = 1;
          continue;
        }
        const t = channels[ci].type;
        const o = base + chanOffset[ci];
        for (let x = 0; x < width; x++) {
          const v = t === 1 ? halfToFloat(dv.getUint16(o + x * 2, true)) : t === 2 ? dv.getFloat32(o + x * 4, true) : dv.getUint32(o + x * 4, true);
          data[(row * width + x) * 4 + k] = v;
        }
      }
    }
  }
  return { width, height, data, channels: channels.map((c) => c.name) };
}

/**
 * Encodes linear RGBA floats as a scanline OpenEXR file (channels A, B, G, R as the format sorts them).
 * @param {{ width: number, height: number, data: Float32Array|number[] }} img
 * @param {{ type?: "half"|"float", compression?: "none"|"zip" }} [o]
 */
export function writeExr({ width, height, data }, { type = "half", compression = "zip" } = {}) {
  const t = type === "float" ? 2 : 1;
  const sz = SIZE[t];
  const names = ["A", "B", "G", "R"];
  const comps = { R: 0, G: 1, B: 2, A: 3 };
  const head = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) head.push(s.charCodeAt(i));
    head.push(0);
  };
  const pushI32 = (v) => head.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);
  const pushF32 = (v) => {
    F32[0] = v;
    pushI32(U32[0]);
  };
  const attr = (name, typ, size, fill) => {
    pushStr(name);
    pushStr(typ);
    pushI32(size);
    fill();
  };
  pushI32(MAGIC);
  pushI32(2);
  attr("channels", "chlist", names.length * 18 + 1, () => {
    for (const n of names) {
      pushStr(n);
      pushI32(t);
      head.push(0, 0, 0, 0);
      pushI32(1);
      pushI32(1);
    }
    head.push(0);
  });
  attr("compression", "compression", 1, () => head.push(compression === "zip" ? 3 : 0));
  const box = () => [0, 0, width - 1, height - 1].forEach(pushI32);
  attr("dataWindow", "box2i", 16, box);
  attr("displayWindow", "box2i", 16, box);
  attr("lineOrder", "lineOrder", 1, () => head.push(0));
  attr("pixelAspectRatio", "float", 4, () => pushF32(1));
  attr("screenWindowCenter", "v2f", 8, () => (pushF32(0), pushF32(0)));
  attr("screenWindowWidth", "float", 4, () => pushF32(1));
  head.push(0);

  const per = compression === "zip" ? 16 : 1;
  const blocks = Math.ceil(height / per);
  const lineBytes = names.length * sz * width;
  const chunks = [];
  for (let b = 0; b < blocks; b++) {
    const y0 = b * per;
    const lines = Math.min(per, height - y0);
    const raw = new Uint8Array(lines * lineBytes);
    const dv = new DataView(raw.buffer);
    for (let l = 0; l < lines; l++)
      names.forEach((n, ci) => {
        for (let x = 0; x < width; x++) {
          const v = data[((y0 + l) * width + x) * 4 + comps[n]];
          const o = l * lineBytes + ci * sz * width + x * sz;
          if (t === 1) dv.setUint16(o, floatToHalf(v), true);
          else dv.setFloat32(o, v, true);
        }
      });
    let body = raw;
    if (compression === "zip") {
      const z = zlibSync(applyPredictorAndInterleave(raw), { level: 6 });
      if (z.length < raw.length) body = z;
    }
    chunks.push({ y: y0, body });
  }
  let pos = head.length + blocks * 8;
  const total = pos + chunks.reduce((s, c) => s + 8 + c.body.length, 0);
  const out = new Uint8Array(total);
  out.set(head, 0);
  const dv = new DataView(out.buffer);
  chunks.forEach((c, i) => {
    dv.setUint32(head.length + i * 8, pos, true);
    dv.setUint32(head.length + i * 8 + 4, 0, true);
    dv.setInt32(pos, c.y, true);
    dv.setInt32(pos + 4, c.body.length, true);
    out.set(c.body, pos + 8);
    pos += 8 + c.body.length;
  });
  return out;
}
