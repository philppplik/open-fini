// Environment image readers and tone mapping (docs/concepts/world-studio.md §3.5, §4.3, §16.2, task T4): Radiance HDR
// and OpenEXR round trips, bounded and malformed input rejected with messages, and the CPU tone mappers.
import test from "node:test";
import assert from "node:assert/strict";
import { readHdr, writeHdr, HdrError } from "../../../app/src/engine/world/formats/hdr.js";
import { readExr, writeExr, ExrError, halfToFloat, floatToHalf } from "../../../app/src/engine/world/formats/exr.js";
import { toneMap, linearToSrgb, srgbToLinear, hexToLinear, resolveToRgba8, exposureScale } from "../../../app/src/engine/world/tonemap.js";

/** A small HDR test image with a wide range of values (and runs, for the RLE path). */
function sampleImage(w = 37, h = 5) {
  const data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < 10 ? 0.5 : Math.pow(2, (x - 18) / 2) * (y + 1);
      data.set([v, v * 0.5, x % 3 === 0 ? 0 : v * 2, 1], i);
    }
  return { width: w, height: h, data };
}

const rel = (a, b) => Math.abs(a - b) / Math.max(1e-6, Math.abs(b));

test("HDR: RLE and flat files round trip within RGBE precision", () => {
  const img = sampleImage();
  for (const rle of [true, false]) {
    const bytes = writeHdr(img, { rle });
    const back = readHdr(bytes);
    assert.equal(back.width, img.width);
    assert.equal(back.height, img.height);
    for (let i = 0; i < img.data.length; i++) {
      if (i % 4 === 3) assert.equal(back.data[i], 1);
      else {
        const p = i - (i % 4);
        const peak = Math.max(img.data[p], img.data[p + 1], img.data[p + 2]);
        assert.ok(Math.abs(back.data[i] - img.data[i]) <= peak * 0.01, `channel ${i}: ${back.data[i]} vs ${img.data[i]}`); // 8-bit mantissas share the exponent
      }
    }
  }
  const flat = { width: 64, height: 2, data: new Float32Array(64 * 2 * 4).fill(0.75) };
  assert.ok(writeHdr(flat).length < writeHdr(flat, { rle: false }).length, "runs compress");
});

test("HDR: bad input fails with a message, never a hang", () => {
  const enc = (s) => new TextEncoder().encode(s);
  assert.throws(() => readHdr(enc("P6\n")), HdrError);
  assert.throws(() => readHdr(enc("#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 1\n\0\0\0\0")), /xyze/);
  assert.throws(() => readHdr(enc("#?RADIANCE\n\n+Y 1 +X 1\n\0\0\0\0")), /orientation/);
  assert.throws(() => readHdr(enc("#?RADIANCE\n\n-Y 9000 +X 9000\n")), /limited to 8192 × 4096/);
  const ok = writeHdr(sampleImage(16, 4));
  assert.throws(() => readHdr(ok.subarray(0, ok.length - 10)), /truncated|run length/);
  const exposed = enc("#?RADIANCE\nEXPOSURE=2\n\n-Y 1 +X 1\n");
  const px = new Uint8Array([128, 128, 128, 129]);
  const r = readHdr(new Uint8Array([...exposed, ...px]));
  assert.ok(Math.abs(r.data[0] - ((128.5 * 2) / 256) / 2) < 1e-6, "EXPOSURE divides the stored value");
});

test("EXR: half and float, ZIP and none, round trip", () => {
  const img = sampleImage(23, 37); // 37 rows: two full ZIP blocks of 16 and a partial one
  for (const type of ["half", "float"])
    for (const compression of ["zip", "none"]) {
      const back = readExr(writeExr(img, { type, compression }));
      assert.equal(back.width, 23);
      assert.equal(back.height, 37);
      assert.deepEqual(back.channels, ["A", "B", "G", "R"]);
      for (let i = 0; i < img.data.length; i++) {
        const tol = type === "half" ? 1e-3 : 1e-7;
        assert.ok(Math.abs(back.data[i] - img.data[i]) <= Math.abs(img.data[i]) * tol + 1e-7, `${type}/${compression} ${i}: ${back.data[i]} vs ${img.data[i]}`);
      }
    }
  const flat = { width: 64, height: 16, data: new Float32Array(64 * 16 * 4).fill(1) };
  assert.ok(writeExr(flat).length < writeExr(flat, { compression: "none" }).length, "ZIP compresses");
});

test("EXR: half conversion is exact for representable values", () => {
  for (const v of [0, 1, -2, 0.5, 65504, 6.103515625e-5, 5.960464477539063e-8, 0.333251953125]) assert.equal(halfToFloat(floatToHalf(v)), v);
  assert.equal(halfToFloat(floatToHalf(1e9)), Infinity);
  assert.ok(Number.isNaN(halfToFloat(floatToHalf(NaN))));
});

test("EXR: unsupported and malformed files are rejected with a message", () => {
  const good = writeExr(sampleImage(8, 4), { compression: "none" });
  assert.throws(() => readExr(new Uint8Array(16)), /not an OpenEXR/);
  const tiled = good.slice();
  tiled[5] |= 0x02; // version flag 0x200
  assert.throws(() => readExr(tiled), /Tiled/);
  // compression PIZ (4)
  const piz = good.slice();
  const at = Buffer.from(piz).indexOf("compression\0compression\0") + 24 + 4;
  piz[at] = 4;
  assert.throws(() => readExr(piz), /PIZ compression are not supported/);
  assert.throws(() => readExr(good.subarray(0, good.length - 5)), ExrError);
  assert.throws(() => readExr(writeExr(sampleImage(20, 2)), { maxWidth: 16 }), /limited to 16/);
});

test("tone mapping: the operators are monotone, bounded and agree with known values", () => {
  for (const name of ["agx", "neutral", "aces", "reinhard", "linear"]) {
    let prev = -1;
    for (const v of [0, 0.01, 0.1, 0.18, 0.5, 1, 2, 8, 64]) {
      const [r, g, b] = toneMap(name, v, v, v);
      assert.ok(r >= 0 && r <= 1 && g >= 0 && b <= 1, `${name}(${v}) in range`);
      assert.ok(r >= prev - 1e-9, `${name} is monotone at ${v}`);
      assert.ok(Math.abs(r - g) < 0.02 && Math.abs(r - b) < 0.02, `${name} keeps grays gray at ${v}`);
      prev = r;
    }
  }
  assert.deepEqual(toneMap("neutral", 0.5, 0.25, 0.1).map((v) => Math.round(v * 1000)), [460, 210, 60]);
  assert.ok(toneMap("aces", 100, 100, 100)[0] > 0.99);
  assert.equal(exposureScale(1), 2);
  assert.equal(Math.round(linearToSrgb(srgbToLinear(0.5)) * 1e6), 500000);
  assert.deepEqual(hexToLinear("#ffffff"), [1, 1, 1]);
  const out = resolveToRgba8(Float32Array.of(2, 2, 2, 2), 1, 1, { tone: "linear", divisor: 2, transparent: true });
  assert.deepEqual([...out], [255, 255, 255, 255]);
});
