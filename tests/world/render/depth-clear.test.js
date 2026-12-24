// The sure way to clear a depth buffer on WebGL 2 (world/render/depth-clear.js), with a context that records its calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawnDepthClears, needsDrawnClears } from "../../../app/src/world/render/depth-clear.js";

function context() {
  const calls = [];
  const gl = { SCISSOR_TEST: 3089, DEPTH: 6145, DEPTH_STENCIL: 34041, COLOR: 6144, DEPTH_BUFFER_BIT: 256, STENCIL_BUFFER_BIT: 1024, COLOR_BUFFER_BIT: 16384 };
  for (const k of ["enable", "disable", "scissor", "clear", "clearBufferfv", "clearBufferfi"]) gl[k] = (...a) => calls.push([k, ...a].join(" "));
  return { gl, calls, take: () => calls.splice(0) };
}

test("only Adreno over Direct3D 11 clears this way from the start", () => {
  assert.ok(needsDrawnClears({ vendor: "Google Inc. (Qualcomm)", renderer: "ANGLE (Qualcomm, Qualcomm(R) Adreno(TM) X1-85 GPU (0x36334330) Direct3D11 vs_5_0 ps_5_0, D3D11)" }));
  assert.ok(!needsDrawnClears({ vendor: "Qualcomm", renderer: "Adreno (TM) 740" })); // phones: a part of a tile buffer is dear
  assert.ok(!needsDrawnClears({ vendor: "Google Inc. (Intel)", renderer: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)" }));
  assert.ok(!needsDrawnClears(null));
});

test("a depth clear never covers the whole buffer at once, and color clears stay as they are", () => {
  const { gl, take } = context();
  assert.equal(drawnDepthClears(gl), true);
  gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
  assert.deepEqual(take(), ["enable 3089", "scissor 0 0 1 32767", "clearBufferfi 34041 0 1 0", "scissor 1 0 32767 32767", "clearBufferfi 34041 0 1 0", "disable 3089"]);
  gl.scissor(5, 6, 7, 8);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  assert.deepEqual(take(), ["scissor 5 6 7 8", "clear 16384", "enable 3089", "scissor 0 0 1 32767", "clear 256", "scissor 1 0 32767 32767", "clear 256", "disable 3089", "scissor 5 6 7 8"]);
  gl.clearBufferfv(gl.COLOR, 0, "c");
  assert.deepEqual(take(), ["clearBufferfv 6144 0 c"]);
  gl.clearBufferfv(gl.DEPTH, 0, "d");
  assert.equal(take().filter((c) => c.startsWith("clearBufferfv")).length, 2);
});

test("a view that clears its own part keeps its scissor; the change can be taken back", () => {
  const { gl, take } = context();
  drawnDepthClears(gl);
  gl.enable(gl.SCISSOR_TEST);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  assert.deepEqual(take(), ["enable 3089", "clear 256"]);
  gl.disable(gl.SCISSOR_TEST);
  assert.equal(drawnDepthClears(gl, false), true);
  assert.equal(drawnDepthClears(gl, false), false);
  take();
  gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
  assert.deepEqual(take(), ["clearBufferfi 34041 0 1 0"]);
});
