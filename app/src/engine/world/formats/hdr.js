// Radiance RGBE (.hdr) reader and writer (docs/concepts/world-studio.md §3.5, §16.2). Pure: no DOM, runs in Node and
// workers. Environment images (HDRIs) are decoded here and handed to the renderer as linear float RGBA.
//
// Format: a text header ("#?RADIANCE" or "#?RGBE", KEY=VALUE lines, FORMAT=32-bit_rle_rgbe), an empty line, the
// resolution line "-Y <height> +X <width>" (the standard orientation; others are rejected), then the scanlines, each
// either flat RGBE quadruples or new-style run-length encoded (2, 2, hi, lo, then four channel runs). Old-style RLE is
// rejected with a message. The reader checks dimensions against the HDRI limits (§3.6) before allocating.
//
// Public API
//   readHdr(bytes, { maxWidth?, maxHeight? }) → { width, height, data: Float32Array(4·w·h) RGBA, exposure }
//   writeHdr({ width, height, data }, { rle = true }) → Uint8Array   (RGBA or RGB float input; alpha is ignored)
//   HdrError (message, offset)
export const HDR_LIMITS = Object.freeze({ width: 8192, height: 4096 });

export class HdrError extends Error {
  constructor(message, offset = -1) {
    super(message);
    this.name = "HdrError";
    this.offset = offset;
  }
}

function readLine(bytes, pos) {
  let end = pos;
  while (end < bytes.length && bytes[end] !== 0x0a) {
    if (end - pos > 4096) throw new HdrError("The HDR header has a line longer than 4096 bytes.", pos);
    end++;
  }
  if (end >= bytes.length) throw new HdrError("The HDR header ends before the image data.", pos);
  let s = "";
  for (let i = pos; i < end; i++) s += String.fromCharCode(bytes[i]);
  return [s.replace(/\r$/, ""), end + 1];
}

/** Linear value of one RGBE channel (Greg Ward's conversion, with the 0.5 offset into the bucket). */
function rgbeScale(e) {
  return e === 0 ? 0 : Math.pow(2, e - 136); // 2^(e - 128) / 256
}

/**
 * Decodes a Radiance HDR image.
 * @param {Uint8Array} bytes
 * @param {{ maxWidth?: number, maxHeight?: number }} [o]
 */
export function readHdr(bytes, { maxWidth = HDR_LIMITS.width, maxHeight = HDR_LIMITS.height } = {}) {
  if (!(bytes instanceof Uint8Array)) throw new HdrError("Expected the bytes of an HDR file.");
  let [line, pos] = readLine(bytes, 0);
  if (!/^#\?(RADIANCE|RGBE)/.test(line)) throw new HdrError("This is not a Radiance HDR file (the “#?RADIANCE” signature is missing).", 0);
  let format = null;
  let exposure = 1;
  for (let n = 0; ; n++) {
    if (n > 256) throw new HdrError("The HDR header is too long.", pos);
    [line, pos] = readLine(bytes, pos);
    if (line === "") break;
    const m = /^([A-Z]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue; // comments and unknown lines
    if (m[1] === "FORMAT") format = m[2].trim();
    else if (m[1] === "EXPOSURE") {
      const v = parseFloat(m[2]);
      if (Number.isFinite(v) && v > 0) exposure *= v;
    }
  }
  if (format && format !== "32-bit_rle_rgbe") throw new HdrError(`HDR images in the format “${format}” are not supported (only 32-bit_rle_rgbe).`, pos);
  [line, pos] = readLine(bytes, pos);
  const res = /^-Y\s+(\d+)\s+\+X\s+(\d+)$/.exec(line.trim());
  if (!res) throw new HdrError(`Unsupported HDR orientation “${line.trim().slice(0, 40)}” (expected “-Y height +X width”).`, pos);
  const height = Number(res[1]);
  const width = Number(res[2]);
  if (!(width > 0 && height > 0)) throw new HdrError("The HDR image has no pixels.", pos);
  if (width > maxWidth || height > maxHeight) throw new HdrError(`Environment images are limited to ${maxWidth} × ${maxHeight} pixels; this one is ${width} × ${height}.`, pos);
  if (bytes.length - pos < height * 4) throw new HdrError("The HDR file is truncated.", pos);

  const data = new Float32Array(width * height * 4);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (pos + 4 > bytes.length) throw new HdrError(`The HDR file is truncated at scanline ${y}.`, pos);
    const rle = width >= 8 && width < 32768 && bytes[pos] === 2 && bytes[pos + 1] === 2 && !(bytes[pos + 2] & 0x80);
    if (rle) {
      if (((bytes[pos + 2] << 8) | bytes[pos + 3]) !== width) throw new HdrError(`Scanline ${y} has the wrong width.`, pos);
      pos += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          if (pos >= bytes.length) throw new HdrError(`The HDR file is truncated at scanline ${y}.`, pos);
          let count = bytes[pos++];
          if (count > 128) {
            count -= 128;
            if (count > width - x || pos >= bytes.length) throw new HdrError(`Bad run length in scanline ${y}.`, pos);
            const v = bytes[pos++];
            for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = v;
          } else {
            if (count === 0 || count > width - x || pos + count > bytes.length) throw new HdrError(`Bad run length in scanline ${y}.`, pos);
            for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = bytes[pos++];
          }
        }
      }
    } else {
      if (bytes[pos] === 1 && bytes[pos + 1] === 1 && bytes[pos + 2] === 1) throw new HdrError("Old-style run-length encoded HDR files are not supported.", pos);
      if (pos + width * 4 > bytes.length) throw new HdrError(`The HDR file is truncated at scanline ${y}.`, pos);
      scan.set(bytes.subarray(pos, pos + width * 4));
      pos += width * 4;
    }
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = x * 4;
      const f = rgbeScale(scan[i + 3]) / exposure;
      data[row + i] = (scan[i] + 0.5) * f * (scan[i + 3] ? 1 : 0);
      data[row + i + 1] = (scan[i + 1] + 0.5) * f * (scan[i + 3] ? 1 : 0);
      data[row + i + 2] = (scan[i + 2] + 0.5) * f * (scan[i + 3] ? 1 : 0);
      data[row + i + 3] = 1;
    }
  }
  return { width, height, data, exposure };
}

function toRgbe(r, g, b, out, o) {
  const m = Math.max(r, g, b);
  if (!(m > 1e-32)) {
    out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
    return;
  }
  const e = Math.ceil(Math.log2(m) + 1e-9);
  const f = 256 / Math.pow(2, e);
  out[o] = Math.min(255, Math.floor(r * f));
  out[o + 1] = Math.min(255, Math.floor(g * f));
  out[o + 2] = Math.min(255, Math.floor(b * f));
  out[o + 3] = e + 128;
}

/** Run-length encodes one channel of a scanline (new-style). */
function encodeChannel(src, out) {
  const n = src.length;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 127 && src[i + run] === src[i]) run++;
    if (run >= 4) {
      out.push(128 + run, src[i]);
      i += run;
      continue;
    }
    let lit = 0;
    while (i + lit < n && lit < 128) {
      let r = 1;
      while (i + lit + r < n && r < 4 && src[i + lit + r] === src[i + lit]) r++;
      if (r >= 4) break;
      lit++;
    }
    out.push(lit);
    for (let k = 0; k < lit; k++) out.push(src[i + k]);
    i += lit;
  }
}

/**
 * Encodes linear float RGB(A) pixels as a Radiance HDR file.
 * @param {{ width: number, height: number, data: Float32Array|number[], channels?: number }} img
 * @param {{ rle?: boolean }} [o]
 */
export function writeHdr({ width, height, data, channels = 4 }, { rle = true } = {}) {
  const head = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const out = [];
  for (let i = 0; i < head.length; i++) out.push(head.charCodeAt(i));
  const scan = new Uint8Array(width * 4);
  const useRle = rle && width >= 8 && width < 32768;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      toRgbe(data[i], data[i + 1], data[i + 2], scan, x * 4);
    }
    if (!useRle) {
      for (const v of scan) out.push(v);
      continue;
    }
    out.push(2, 2, width >> 8, width & 0xff);
    const ch = new Uint8Array(width);
    for (let c = 0; c < 4; c++) {
      for (let x = 0; x < width; x++) ch[x] = scan[x * 4 + c];
      encodeChannel(ch, out);
    }
  }
  return Uint8Array.from(out);
}
