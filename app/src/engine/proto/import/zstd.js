// A small Zstandard decompressor (RFC 8878), written from the specification for the read-only Figma `.fig` reader
// (fig.js). Pure: no DOM, imports in plain Node.
//
//   zstdDecompress(bytes, { maxOutput }) → Uint8Array
//
// Supports every frame feature a compressor writes without a dictionary: raw, RLE and compressed blocks; raw, RLE,
// Huffman and treeless literals (one or four streams); predefined, RLE, FSE and repeated sequence tables; repeat
// offsets; skippable frames and several frames in a row. Not supported: dictionaries (refused). The optional content
// checksum is skipped, not verified. `maxOutput` bounds the decompressed size (decompression bombs): the reader
// throws as soon as the output would grow past it.

export class ZstdError extends Error {
  constructor(message) {
    super(message);
    this.name = "ZstdError";
  }
}
const fail = (m) => {
  throw new ZstdError(m);
};

const MAGIC = 0xfd2fb528;
const highBit = (v) => 31 - Math.clz32(v);

// ------------------------------------------------------------------------------------------------ bit readers

/** Reads a little-endian bit stream forwards (FSE table descriptions). */
class ForwardBits {
  constructor(buf, start, end) {
    this.buf = buf;
    this.start = start;
    this.end = end;
    this.pos = start * 8;
  }
  read(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const p = this.pos + i;
      const byte = p >> 3;
      if (byte >= this.end) fail("A table description runs past its block.");
      v |= ((this.buf[byte] >> (p & 7)) & 1) << i;
    }
    this.pos += n;
    return v >>> 0;
  }
  peek(n) {
    const p = this.pos;
    const v = this.read(n);
    this.pos = p;
    return v;
  }
  /** Bytes used so far, rounded up. */
  bytes() {
    return ((this.pos + 7) >> 3) - this.start;
  }
}

/** Reads a stream backwards from its end marker (Huffman and FSE streams); missing bits past the start are zeros. */
class BackwardBits {
  constructor(buf, start, end) {
    if (end <= start) fail("An empty bit stream.");
    const last = buf[end - 1];
    if (!last) fail("A bit stream has no end marker.");
    this.buf = buf;
    this.start = start;
    this.end = end;
    this.p = (end - start - 1) * 8 + highBit(last);
  }
  bits(p, n) {
    // n ≤ 24 bits starting at bit p (p ≥ 0)
    const b = this.start + (p >> 3);
    const B = this.buf;
    const w = (B[b] | ((b + 1 < this.end ? B[b + 1] : 0) << 8) | ((b + 2 < this.end ? B[b + 2] : 0) << 16) | ((b + 3 < this.end ? B[b + 3] : 0) << 24)) >>> 0;
    return (w >>> (p & 7)) & ((1 << n) - 1);
  }
  at(p, n) {
    if (n <= 0) return 0;
    if (n > 24) return this.at(p + 24, n - 24) * 16777216 + this.at(p, 24);
    if (p >= 0) return this.bits(p, n);
    if (p + n <= 0) return 0;
    return this.bits(0, p + n) << -p;
  }
  read(n) {
    this.p -= n;
    return this.at(this.p, n);
  }
  peek(n) {
    return this.at(this.p - n, n);
  }
  skip(n) {
    this.p -= n;
  }
  /** True once more bits were read than the stream holds. */
  get overflow() {
    return this.p < 0;
  }
}

// ------------------------------------------------------------------------------------------------ FSE

/** Reads an FSE table description; returns { norm, log, bytes }. */
function readFseTable(buf, start, end, maxLog, maxSymbol) {
  const r = new ForwardBits(buf, start, end);
  const log = r.read(4) + 5;
  if (log > maxLog) fail("An FSE table is too precise.");
  let remaining = (1 << log) + 1;
  let threshold = 1 << log;
  let nbBits = log + 1;
  const norm = [];
  let symbol = 0;
  let prev0 = false;
  while (remaining > 1 && symbol <= maxSymbol) {
    if (prev0) {
      let repeat;
      do {
        repeat = r.read(2);
        for (let i = 0; i < repeat; i++) norm[symbol++] = 0;
      } while (repeat === 3);
      if (symbol > maxSymbol) break;
    }
    const max = 2 * threshold - 1 - remaining;
    let count;
    const low = r.peek(nbBits - 1);
    if (low < max) {
      count = low;
      r.read(nbBits - 1);
    } else {
      count = r.peek(nbBits) & (2 * threshold - 1);
      if (count >= threshold) count -= max;
      r.read(nbBits);
    }
    count--;
    remaining -= Math.abs(count);
    norm[symbol++] = count;
    prev0 = count === 0;
    while (remaining < threshold) {
      nbBits--;
      threshold >>= 1;
    }
  }
  if (remaining !== 1) fail("An FSE table description is damaged.");
  for (let i = 0; i < norm.length; i++) norm[i] ??= 0;
  return { norm, log, bytes: r.bytes() };
}

/** Builds a decoding table from normalized counts: { log, sym, bits, base }. */
function buildFse(norm, log) {
  const size = 1 << log;
  const sym = new Uint8Array(size);
  const bits = new Uint8Array(size);
  const base = new Uint16Array(size);
  const next = new Uint16Array(norm.length);
  let high = size - 1;
  for (let s = 0; s < norm.length; s++) {
    if (norm[s] === -1) {
      sym[high--] = s;
      next[s] = 1;
    } else next[s] = norm[s];
  }
  const step = (size >> 1) + (size >> 3) + 3;
  const mask = size - 1;
  let pos = 0;
  for (let s = 0; s < norm.length; s++) {
    for (let i = 0; i < norm[s]; i++) {
      sym[pos] = s;
      do pos = (pos + step) & mask;
      while (pos > high);
    }
  }
  if (pos !== 0) fail("An FSE table is damaged.");
  for (let u = 0; u < size; u++) {
    const s = sym[u];
    const n = next[s]++;
    const nb = log - highBit(n);
    bits[u] = nb;
    base[u] = (n << nb) - size;
  }
  return { log, sym, bits, base };
}
const rleTable = (symbol) => ({ log: 0, sym: Uint8Array.of(symbol), bits: Uint8Array.of(0), base: Uint16Array.of(0) });

// predefined distributions (RFC 8878 §3.1.1.3.2.2)
const LL_DEFAULT = buildFse([4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1], 6);
const ML_DEFAULT = buildFse([1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1], 6);
const OF_DEFAULT = buildFse([1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1], 5);

const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = [];
const ML_BITS = [];
for (let i = 0; i < 32; i++) {
  ML_BASE.push(i + 3);
  ML_BITS.push(0);
}
ML_BASE.push(35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539);
ML_BITS.push(1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);

// ------------------------------------------------------------------------------------------------ Huffman

/** Reads a Huffman tree description at `start`; returns { table, bytes }. */
function readHuffman(buf, start, end) {
  const header = buf[start];
  const weights = [];
  let used;
  if (header >= 128) {
    const n = header - 127;
    used = 1 + Math.ceil(n / 2);
    if (start + used > end) fail("A Huffman table runs past its block.");
    for (let i = 0; i < n; i++) {
      const byte = buf[start + 1 + (i >> 1)];
      weights.push(i & 1 ? byte & 15 : byte >> 4);
    }
  } else {
    used = 1 + header;
    if (start + used > end) fail("A Huffman table runs past its block.");
    const { norm, log, bytes } = readFseTable(buf, start + 1, start + used, 6, 255);
    const t = buildFse(norm, log);
    const r = new BackwardBits(buf, start + 1 + bytes, start + used);
    let s1 = r.read(log);
    let s2 = r.read(log);
    for (;;) {
      if (weights.length > 255) fail("A Huffman table is damaged.");
      weights.push(t.sym[s1]);
      s1 = t.base[s1] + r.read(t.bits[s1]);
      if (r.overflow) {
        weights.push(t.sym[s2]);
        break;
      }
      weights.push(t.sym[s2]);
      s2 = t.base[s2] + r.read(t.bits[s2]);
      if (r.overflow) {
        weights.push(t.sym[s1]);
        break;
      }
    }
  }
  let sum = 0;
  for (const w of weights) {
    if (w > 11) fail("A Huffman weight is out of range.");
    if (w) sum += 1 << (w - 1);
  }
  if (!sum) fail("A Huffman table is empty.");
  const maxBits = highBit(sum) + 1;
  const left = (1 << maxBits) - sum;
  if (left & (left - 1)) fail("A Huffman table is damaged.");
  weights.push(highBit(left) + 1);
  if (maxBits > 11) fail("A Huffman table is too deep.");
  const size = 1 << maxBits;
  const sym = new Uint8Array(size);
  const nb = new Uint8Array(size);
  let pos = 0;
  for (let w = 1; w <= maxBits; w++)
    for (let s = 0; s < weights.length; s++) {
      if (weights[s] !== w) continue;
      const len = 1 << (w - 1);
      sym.fill(s, pos, pos + len);
      nb.fill(maxBits + 1 - w, pos, pos + len);
      pos += len;
    }
  if (pos !== size) fail("A Huffman table is damaged.");
  return { table: { maxBits, sym, nb }, bytes: used };
}

function huffStream(buf, start, end, table, out, at, count) {
  const r = new BackwardBits(buf, start, end);
  const { maxBits, sym, nb } = table;
  for (let i = 0; i < count; i++) {
    const k = r.peek(maxBits);
    out[at + i] = sym[k];
    r.skip(nb[k]);
  }
  if (r.p !== 0) fail("A Huffman stream does not end where it should.");
}

// ------------------------------------------------------------------------------------------------ frames

/**
 * Decompresses one or more Zstandard frames.
 * @param {Uint8Array} src
 * @param {{ maxOutput?: number }} [o]
 */
export function zstdDecompress(src, { maxOutput = 512 * 1048576 } = {}) {
  let out = new Uint8Array(Math.min(maxOutput, Math.max(1024, src.length * 4)));
  let len = 0;
  const ensure = (n) => {
    if (len + n > maxOutput) fail(`The data decompresses to more than ${Math.round(maxOutput / 1048576)} MiB.`);
    if (len + n <= out.length) return;
    let size = out.length * 2;
    while (size < len + n) size *= 2;
    const next = new Uint8Array(Math.min(maxOutput, size));
    next.set(out.subarray(0, len));
    out = next;
  };
  let i = 0;
  const u32 = (p) => (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0;
  while (i < src.length) {
    if (i + 4 > src.length) fail("Trailing bytes after the last frame.");
    const magic = u32(i);
    if ((magic & 0xfffffff0) === 0x184d2a50) {
      i += 8 + u32(i + 4);
      continue;
    }
    if (magic !== MAGIC) fail("This is not Zstandard data.");
    i += 4;
    const fhd = src[i++];
    const fcsFlag = fhd >> 6;
    const single = (fhd >> 5) & 1;
    const checksum = (fhd >> 2) & 1;
    const dictFlag = fhd & 3;
    if (fhd & 8) fail("A reserved frame flag is set.");
    let windowSize = 0;
    if (!single) {
      const wd = src[i++];
      const exp = (wd >> 3) + 10;
      windowSize = 2 ** exp + (2 ** exp / 8) * (wd & 7);
    }
    const dictBytes = [0, 1, 2, 4][dictFlag];
    let dictId = 0;
    for (let k = 0; k < dictBytes; k++) dictId += src[i + k] * 2 ** (8 * k);
    i += dictBytes;
    if (dictId) fail("Zstandard dictionaries are not supported.");
    const fcsBytes = [single ? 1 : 0, 2, 4, 8][fcsFlag];
    let fcs = 0;
    for (let k = 0; k < fcsBytes; k++) fcs += src[i + k] * 2 ** (8 * k);
    if (fcsBytes === 2) fcs += 256;
    i += fcsBytes;
    if (single) windowSize = fcs;
    if (fcsBytes && fcs > maxOutput - len) fail(`The data decompresses to more than ${Math.round(maxOutput / 1048576)} MiB.`);
    if (fcsBytes && fcs <= 64 * 1048576) ensure(fcs);
    if (windowSize > maxOutput * 2 + 1024) fail("The Zstandard window is too large.");
    const frameStart = len;
    // per frame state
    const rep = [1, 4, 8];
    let huff = null;
    let llT = null;
    let ofT = null;
    let mlT = null;
    let last = 0;
    while (!last) {
      if (i + 3 > src.length) fail("A block header is missing.");
      const bh = src[i] | (src[i + 1] << 8) | (src[i + 2] << 16);
      i += 3;
      last = bh & 1;
      const type = (bh >> 1) & 3;
      const size = bh >>> 3;
      if (type === 0) {
        if (i + size > src.length) fail("A block is cut off.");
        ensure(size);
        out.set(src.subarray(i, i + size), len);
        len += size;
        i += size;
      } else if (type === 1) {
        ensure(size);
        out.fill(src[i], len, len + size);
        len += size;
        i += 1;
      } else if (type === 2) {
        const end = i + size;
        if (end > src.length) fail("A block is cut off.");
        // literals
        const lh = src[i];
        const ltype = lh & 3;
        const sf = (lh >> 2) & 3;
        let regen;
        let comp = 0;
        let hsize;
        let streams = 1;
        if (ltype < 2) {
          if (!(sf & 1)) {
            regen = lh >> 3;
            hsize = 1;
          } else if (sf === 1) {
            regen = (lh >> 4) + (src[i + 1] << 4);
            hsize = 2;
          } else {
            regen = (lh >> 4) + (src[i + 1] << 4) + (src[i + 2] << 12);
            hsize = 3;
          }
        } else {
          if (sf < 2) {
            regen = (lh >> 4) + ((src[i + 1] & 63) << 4);
            comp = (src[i + 1] >> 6) + (src[i + 2] << 2);
            hsize = 3;
            streams = sf === 0 ? 1 : 4;
          } else if (sf === 2) {
            regen = (lh >> 4) + (src[i + 1] << 4) + ((src[i + 2] & 3) << 12);
            comp = (src[i + 2] >> 2) + (src[i + 3] << 6);
            hsize = 4;
            streams = 4;
          } else {
            regen = (lh >> 4) + (src[i + 1] << 4) + ((src[i + 2] & 63) << 12);
            comp = (src[i + 2] >> 6) + (src[i + 3] << 2) + (src[i + 4] << 10);
            hsize = 5;
            streams = 4;
          }
        }
        if (regen > 131072) fail("A literals section is too large.");
        let lit;
        let p = i + hsize;
        if (ltype === 0) {
          if (p + regen > end) fail("Literals run past their block.");
          lit = src.subarray(p, p + regen);
          p += regen;
        } else if (ltype === 1) {
          lit = new Uint8Array(regen).fill(src[p]);
          p += 1;
        } else {
          const cend = p + comp;
          if (cend > end) fail("Literals run past their block.");
          if (ltype === 2) {
            const h = readHuffman(src, p, cend);
            huff = h.table;
            p += h.bytes;
          } else if (!huff) fail("Treeless literals without a previous Huffman table.");
          lit = new Uint8Array(regen);
          if (streams === 1) huffStream(src, p, cend, huff, lit, 0, regen);
          else {
            const s1 = src[p] | (src[p + 1] << 8);
            const s2 = src[p + 2] | (src[p + 3] << 8);
            const s3 = src[p + 4] | (src[p + 5] << 8);
            const q = p + 6;
            const s4 = cend - q - s1 - s2 - s3;
            if (s4 < 1) fail("Huffman streams are damaged.");
            const seg = Math.ceil(regen / 4);
            const last4 = regen - 3 * seg;
            if (last4 < 0) fail("Huffman streams are damaged.");
            huffStream(src, q, q + s1, huff, lit, 0, seg);
            huffStream(src, q + s1, q + s1 + s2, huff, lit, seg, seg);
            huffStream(src, q + s1 + s2, q + s1 + s2 + s3, huff, lit, 2 * seg, seg);
            huffStream(src, q + s1 + s2 + s3, cend, huff, lit, 3 * seg, last4);
          }
          p = cend;
        }
        // sequences
        let nseq = 0;
        if (p < end) {
          const b0 = src[p];
          if (b0 < 128) {
            nseq = b0;
            p += 1;
          } else if (b0 < 255) {
            nseq = ((b0 - 128) << 8) + src[p + 1];
            p += 2;
          } else {
            nseq = src[p + 1] + (src[p + 2] << 8) + 0x7f00;
            p += 3;
          }
        }
        let litPos = 0;
        if (nseq) {
          const modes = src[p++];
          const pick = (mode, def, maxLog, maxSym, prev) => {
            if (mode === 0) return def;
            if (mode === 1) {
              const s = src[p++];
              if (s > maxSym) fail("A sequence code is out of range.");
              return rleTable(s);
            }
            if (mode === 2) {
              const t = readFseTable(src, p, end, maxLog, maxSym);
              p += t.bytes;
              return buildFse(t.norm, t.log);
            }
            if (!prev) fail("A repeated sequence table without a previous one.");
            return prev;
          };
          llT = pick(modes >> 6, LL_DEFAULT, 9, 35, llT);
          ofT = pick((modes >> 4) & 3, OF_DEFAULT, 8, 31, ofT);
          mlT = pick((modes >> 2) & 3, ML_DEFAULT, 9, 52, mlT);
          const r = new BackwardBits(src, p, end);
          let ls = r.read(llT.log);
          let os = r.read(ofT.log);
          let ms = r.read(mlT.log);
          for (let s = 0; s < nseq; s++) {
            const ofCode = ofT.sym[os];
            const mlCode = mlT.sym[ms];
            const llCode = llT.sym[ls];
            if (ofCode > 31 || mlCode > 52 || llCode > 35) fail("A sequence code is out of range.");
            const ofValue = 2 ** ofCode + r.read(ofCode);
            const ml = ML_BASE[mlCode] + r.read(ML_BITS[mlCode]);
            const ll = LL_BASE[llCode] + r.read(LL_BITS[llCode]);
            let offset;
            if (ofValue > 3) {
              offset = ofValue - 3;
              rep[2] = rep[1];
              rep[1] = rep[0];
              rep[0] = offset;
            } else {
              const k = ofValue + (ll === 0 ? 1 : 0);
              if (k === 1) offset = rep[0];
              else if (k === 2) {
                offset = rep[1];
                rep[1] = rep[0];
                rep[0] = offset;
              } else if (k === 3) {
                offset = rep[2];
                rep[2] = rep[1];
                rep[1] = rep[0];
                rep[0] = offset;
              } else {
                offset = rep[0] - 1;
                if (offset < 1) fail("A repeat offset is out of range.");
                rep[2] = rep[1];
                rep[1] = rep[0];
                rep[0] = offset;
              }
            }
            if (litPos + ll > lit.length) fail("A sequence copies more literals than exist.");
            ensure(ll + ml);
            out.set(lit.subarray(litPos, litPos + ll), len);
            len += ll;
            litPos += ll;
            if (offset > len - frameStart) fail("A match refers to data before the frame.");
            let from = len - offset;
            if (offset >= ml) {
              out.copyWithin(len, from, from + ml);
              len += ml;
            } else for (let k = 0; k < ml; k++) out[len++] = out[from++];
            if (s < nseq - 1) {
              ls = llT.base[ls] + r.read(llT.bits[ls]);
              ms = mlT.base[ms] + r.read(mlT.bits[ms]);
              os = ofT.base[os] + r.read(ofT.bits[os]);
            }
          }
          if (r.p !== 0) fail("A sequence stream does not end where it should.");
        }
        const restLit = lit.length - litPos;
        ensure(restLit);
        out.set(lit.subarray(litPos), len);
        len += restLit;
        i = end;
      } else fail("A reserved block type.");
    }
    if (fcsBytes && len - frameStart !== fcs) fail("A frame's size does not match its header.");
    if (checksum) i += 4;
  }
  return out.slice(0, len);
}

/** True when `bytes` start with the Zstandard frame magic number. */
export const isZstd = (b) => b && b.length >= 4 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd;
