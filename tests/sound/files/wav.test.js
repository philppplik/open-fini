// The WAV writer, and the end of a song: cut at silence or folded into a loop.
import test from "node:test";
import assert from "node:assert/strict";
import { encodeWav, foldLoop, trimEnd } from "../../../app/src/engine/sound/files/wav.js";

const sound = (l, r = l) => ({ rate: 48000, channels: [Float32Array.from(l), Float32Array.from(r)] });

test("the header says what is in the file", () => {
  for (const bits of [16, 24]) {
    const b = encodeWav(sound([0, 0.5, -0.5]), { bits });
    const v = new DataView(b.buffer);
    const size = (3 * 2 * bits) / 8;
    assert.equal(new TextDecoder().decode(b.subarray(0, 4)) + new TextDecoder().decode(b.subarray(8, 16)), "RIFFWAVEfmt ");
    assert.deepEqual([v.getUint32(4, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true), v.getUint32(40, true)], [b.length - 8, 2, 48000, (48000 * 2 * bits) / 8, bits / 4, bits, size]);
  }
  assert.throws(() => encodeWav(sound([0]), { bits: 8 }), RangeError);
});

test("samples: full scale does not turn over, silence stays silent, the same song gives the same file", () => {
  const s = sound([0, 1, -1, 1.5, -1.5], [0, 0, 0, 0, 0]);
  const v = new DataView(encodeWav(s, { bits: 24 }).buffer);
  const at = (i) => (v.getInt8(44 + 6 * i + 2) << 16) | v.getUint16(44 + 6 * i, true);
  assert.deepEqual([0, 1, 2, 3, 4].map(at), [0, 8388607, -8388608, 8388607, -8388608]);
  const b = encodeWav(s);
  const w = new DataView(b.buffer);
  assert.equal(w.getInt16(44, true), 0);
  assert.ok(w.getInt16(48, true) >= 32766 && w.getInt16(52, true) <= -32767);
  assert.equal(w.getInt16(50, true), 0);
  assert.deepEqual(encodeWav(s), b);
});

test("silence is cut, but never the bars of the song; a loop has exactly its length and keeps what sounds on", () => {
  assert.equal(trimEnd(sound([1, 0, 0, 0.5, 0, 0]), 2).channels[0].length, 4);
  assert.equal(trimEnd(sound([1, 0, 0, 0]), 3).channels[0].length, 3);
  assert.deepEqual([...foldLoop(sound([1, 2, 3, 0.5, 0.25]), 3).channels[1]], [1.5, 2.25, 3]);
});
