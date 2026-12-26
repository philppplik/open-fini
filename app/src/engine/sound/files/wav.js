// WAV files, and what happens to the end of a song before it is written. Pure: no DOM, runs in Node.js too.
//
//   encodeWav({ rate, channels }, { bits: 16 | 24 }) → Uint8Array     PCM; 16 bit with dither from a fixed seed, so the
//                                                                      same song always gives the same file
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
