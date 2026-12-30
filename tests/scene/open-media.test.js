import test from "node:test";
import assert from "node:assert/strict";
import { commonRate, rateOf } from "../../app/src/ui/open-media.js";

test("measured frame rates become the common ones", () => {
  assert.deepEqual([29.98, 23.98, 59.9, 25.0001, 0, NaN, 15, 27.2, 500].map(commonRate), [29.97, 23.976, 59.94, 25, 30, 30, 15, 27, 120]);
});

test("the frame rate comes from the usual step between frames, whatever a file has twice or lost", async () => {
  const { readFileSync } = await import("node:fs");
  const { demuxVideo } = await import("../../app/src/scene/demux.js");
  const clip = demuxVideo(new Uint8Array(readFileSync(new URL("../fixtures/media/clip.mp4", import.meta.url))), "video/mp4");
  assert.equal(rateOf(clip.times), 30, "a clip with one time twice");
  // WebM rounds to milliseconds
  for (const fps of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) assert.equal(rateOf(Array.from({ length: 300 }, (_, i) => Math.round((i * 1000) / fps) * 1000)), fps);
  const gap = Array.from({ length: 100 }, (_, i) => i * 40000 + (i > 50 ? 2e6 : 0));
  assert.equal(rateOf(gap), 25, "a recording that stood still for two seconds");
  assert.equal(rateOf(Array.from({ length: 60 }, (_, i) => i * 1e6 / 15)), 15, "an unusual rate stays");
  assert.equal(rateOf([]), 30);
  assert.equal(rateOf(undefined), 30);
});
