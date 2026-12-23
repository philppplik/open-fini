// Reads PNG images for texture baking in the CLI (W3C PNG specification): every color type, 1 to 16 bits, without
// interlacing. Other formats have no decoder here; the caller says so.
//
//   readPng(bytes) → { width, height, data: RGBA bytes } | null
import { unzlibSync } from "../../app/vendor/fflate/fflate.js";

const SIGN = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX = 8192;

export function readPng(bytes) {
  if (!SIGN.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let head = null;
  let palette = null;
  let trns = null;
  const parts = [];
  for (let p = 8; p + 12 <= bytes.length; ) {
    const n = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (p + 12 + n > bytes.length) return null;
    const body = bytes.subarray(p + 8, p + 8 + n);
    if (type === "IHDR") head = { w: view.getUint32(p + 8), h: view.getUint32(p + 12), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    p += 12 + n;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[head?.color];
  if (!ch || head.interlace || ![1, 2, 4, 8, 16].includes(head.depth) || (head.color === 3 && !palette)) return null;
  const { w, h, depth, color } = head;
  if (!w || !h || w > MAX || h > MAX) return null;
  const packed = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
  parts.reduce((at, x) => (packed.set(x, at), at + x.length), 0);
  const stride = Math.ceil((w * ch * depth) / 8);
  let raw;
  try {
    raw = unzlibSync(packed, { out: new Uint8Array((stride + 1) * h) });
  } catch {
    return null;
  }
  const bpp = Math.max(1, (ch * depth) >> 3);
  const rows = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[o + x - bpp] : 0;
      const b = y ? rows[o + x - stride] : 0;
      const c = y && x >= bpp ? rows[o + x - stride - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rows[o + x] = raw[y * (stride + 1) + 1 + x] + add;
    }
  }
  const top = (1 << Math.min(depth, 8)) - 1;
  const read = (y, i) => {
    if (depth === 8) return rows[y * stride + i];
    if (depth === 16) return rows[y * stride + i * 2]; // the high byte
    return (rows[y * stride + ((i * depth) >> 3)] >> (8 - depth - ((i * depth) & 7))) & top;
  };
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const v = Array.from({ length: ch }, (_, k) => read(y, x * ch + k));
      if (color === 3) data.set([palette[v[0] * 3], palette[v[0] * 3 + 1], palette[v[0] * 3 + 2], trns?.[v[0]] ?? 255], o);
      else if (color === 0 || color === 4) {
        const g = (v[0] * 255) / top;
        data.set([g, g, g, color === 4 ? v[1] : 255], o);
      } else data.set([v[0], v[1], v[2], color === 6 ? v[3] : 255], o);
    }
  return { width: w, height: h, data };
}
