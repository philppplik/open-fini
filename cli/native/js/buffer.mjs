// The part of Node's Buffer that the command line uses: conversions, concat and big-endian numbers.
import { N, toBytes } from "./native.mjs";

const HEX = "0123456789abcdef";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_VALUES = new Int8Array(256).fill(-1);
for (let i = 0; i < 64; i++) B64_VALUES[B64.charCodeAt(i)] = i;
B64_VALUES[45] = 62; // the URL alphabet: "-" and "_"
B64_VALUES[95] = 63;

export function base64Encode(b, url = false) {
  let out = "";
  let chunk = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    chunk += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
    if (chunk.length > 8192) {
      out += chunk;
      chunk = "";
    }
  }
  out += chunk;
  return url ? out.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : out;
}

/** Lenient like Node: skips characters outside the alphabet, stops at "=". */
export function base64Decode(s) {
  const out = new Uint8Array(Math.ceil((s.length * 3) / 4));
  let n = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 61) break;
    const v = c < 256 ? B64_VALUES[c] : -1;
    if (v < 0) continue;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 255;
    }
  }
  return out.slice(0, n);
}

function latin1(b) {
  let s = "";
  for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096));
  return s;
}

function encode(s, enc = "utf8") {
  switch (String(enc).toLowerCase()) {
    case "utf8":
    case "utf-8":
      return toBytes(s);
    case "base64":
    case "base64url":
      return base64Decode(s);
    case "hex":
      return Uint8Array.from(s.match(/[0-9a-fA-F]{2}/g) || [], (h) => parseInt(h, 16));
    case "latin1":
    case "binary":
    case "ascii":
      return Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
    default:
      throw new TypeError(`Unknown encoding: ${enc}`);
  }
}

export class Buffer extends Uint8Array {
  static from(value, a, b) {
    if (typeof value === "string") return view(encode(value, a));
    if (value instanceof ArrayBuffer) return new Buffer(value, a, b);
    const out = new Buffer(value.length ?? 0);
    out.set(value);
    return out;
  }
  static alloc(n, fill = 0) {
    const out = new Buffer(n);
    if (fill) out.fill(fill);
    return out;
  }
  static allocUnsafe(n) {
    return new Buffer(n);
  }
  static concat(list, total = list.reduce((s, x) => s + x.length, 0)) {
    const out = new Buffer(total);
    let at = 0;
    for (const x of list) {
      out.set(x, at);
      at += x.length;
    }
    return out;
  }
  static byteLength(data, enc) {
    return typeof data === "string" ? encode(data, enc).length : data.byteLength;
  }
  static isBuffer(x) {
    return x instanceof Buffer;
  }
  // like Node, and unlike a typed array: a slice shares the memory
  slice(a, b) {
    return this.subarray(a, b);
  }
  toString(enc = "utf8") {
    switch (String(enc).toLowerCase()) {
      case "utf8":
      case "utf-8":
        return N.utf8Decode(this, false);
      case "base64":
        return base64Encode(this);
      case "base64url":
        return base64Encode(this, true);
      case "hex": {
        let s = "";
        for (const x of this) s += HEX[x >> 4] + HEX[x & 15];
        return s;
      }
      case "latin1":
      case "binary":
      case "ascii":
        return latin1(this);
      default:
        throw new TypeError(`Unknown encoding: ${enc}`);
    }
  }
  toJSON() {
    return { type: "Buffer", data: [...this] };
  }
  equals(o) {
    return this.length === o.length && this.every((x, i) => x === o[i]);
  }
  write(s, at = 0, enc = "utf8") {
    const b = encode(s, typeof at === "string" ? at : enc);
    this.set(b, typeof at === "string" ? 0 : at);
    return b.length;
  }
  writeUInt32BE(n, at = 0) {
    new DataView(this.buffer, this.byteOffset, this.byteLength).setUint32(at, n);
    return at + 4;
  }
  readUInt32BE(at = 0) {
    return new DataView(this.buffer, this.byteOffset, this.byteLength).getUint32(at);
  }
}

const view = (b) => new Buffer(b.buffer, b.byteOffset, b.byteLength);
export default { Buffer };
