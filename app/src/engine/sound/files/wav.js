// WAV files, and what happens to the end of a song before it is written. Pure: no DOM, runs in Node.js too.
//
//   encodeWav({ rate, channels }, { bits: 16 | 24 }) → Uint8Array     PCM; 16 bit with dither from a fixed seed, so the
//                                                                      same song always gives the same file
//   decodeWav(bytes) → { rate, channels }                             PCM with 8 to 32 bits and floating point; throws for
//                                                                      anything else
//   trimEnd({ rate, channels }, from) → { rate, channels }            cuts silence off, but nothing before frame `from`
//   foldLoop({ rate, channels }, length) → { rate, channels }         exactly `length` frames: what still sounds after the
//                                                                      end is laid over the beginning, so it loops cleanly
const SILENT = 10 ** (-80 / 20);

export function encodeWav({ rate, channels }, { bits = 16 } = {}) {
  if (bits !== 16 && bits !== 24) throw new RangeError(`WAV files have 16 or 24 bit here, not ${bits}`);
  const size = bits / 8;
  const n = channels[0].length;
  const data = n * channels.length * size;
  if (data > 0xffffffff - 44) throw new RangeError("The song is too long for a WAV file.");
  const out = new Uint8Array(44 + data + (data % 2));
  const v = new DataView(out.buffer);
  const text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"), v.setUint32(4, out.length - 8, true), text(8, "WAVEfmt "), v.setUint32(16, 16, true);
  v.setUint16(20, 1, true), v.setUint16(22, channels.length, true), v.setUint32(24, rate, true), v.setUint32(28, rate * channels.length * size, true);
  v.setUint16(32, channels.length * size, true), v.setUint16(34, bits, true), text(36, "data"), v.setUint32(40, data, true);
  const top = 2 ** (bits - 1);
  let seed = 1;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  let at = 44;
  for (let i = 0; i < n; i++)
    for (const c of channels) {
      // digital silence stays silence
      const noise = bits === 16 && c[i] !== 0 ? random() - random() : 0;
      const x = Math.max(-top, Math.min(top - 1, Math.round(c[i] * top + noise))) || 0;
      v.setUint16(at, x & 0xffff, true);
      if (bits === 24) v.setInt8(at + 2, x >> 16);
      at += size;
    }
  return out;
}

export function decodeWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => (at + 4 <= bytes.length ? String.fromCharCode(...bytes.subarray(at, at + 4)) : "");
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("it is not a WAV file");
  let fmt = null;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === "fmt " && size >= 16 && body + size <= bytes.length) {
      const code = v.getUint16(body, true);
      // "extensible" files say in their first extra bytes what they really are
      fmt = { code: code === 0xfffe && size >= 26 ? v.getUint16(body + 24, true) : code, count: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (tag(at) === "data" && fmt) {
      const { code, count, rate, bits } = fmt;
      const read = {
        "1/8": (p) => (v.getUint8(p) - 128) / 128, "1/16": (p) => v.getInt16(p, true) / 32768, "1/24": (p) => ((v.getInt8(p + 2) << 16) | v.getUint16(p, true)) / 8388608,
        "1/32": (p) => v.getInt32(p, true) / 2147483648, "3/32": (p) => v.getFloat32(p, true), "3/64": (p) => v.getFloat64(p, true),
      }[`${code}/${bits}`];
      if (!read || !count) throw new Error("this kind of WAV file is not supported");
      const width = bits / 8;
      const n = Math.floor(Math.min(size, bytes.length - body) / (width * count));
      return { rate, channels: Array.from({ length: count }, (_, c) => Float32Array.from({ length: n }, (_x, i) => read(body + (i * count + c) * width))) };
    }
    at = body + size + (size % 2);
  }
  throw new Error("the WAV file has no sound");
}

export function trimEnd({ rate, channels }, from = 0) {
  let end = channels[0].length;
  while (end > from && channels.every((c) => Math.abs(c[end - 1]) < SILENT)) end--;
  return { rate, channels: channels.map((c) => c.subarray(0, end)) };
}

export function foldLoop({ rate, channels }, length) {
  return {
    rate,
    channels: channels.map((c) => {
      const out = c.slice(0, length);
      for (let i = length; i < c.length; i++) out[i % length] += c[i];
      return out;
    }),
  };
}
