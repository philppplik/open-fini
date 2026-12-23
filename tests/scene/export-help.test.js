// The sentence and the next step after a failed export or render (scene/export-help.js), and a full disk in the browser.
import test from "node:test";
import assert from "node:assert/strict";
import { exportProblem, saveProblem } from "../../app/src/scene/export-help.js";

test("a stopped export goes on when frames are finished, else it starts again", () => {
  const err = Object.assign(new Error("Frame at 1.23 s could not be rendered: Cannot read properties of null"), { code: "frame", frame: true });
  const a = exportProblem(err, { done: 37, total: 120 });
  assert.equal(a.next, "continue");
  assert.match(a.text, /37 of 120/);
  assert.doesNotMatch(a.text, /Cannot read/, "no technical text");
  assert.equal(exportProblem(err).next, "again");
  for (const code of ["lost", "timeout", "memory", "no-gpu", "encoder"]) assert.doesNotMatch(exportProblem(Object.assign(new Error("zzz"), { code })).text, /zzz/);
});

test("a missing codec leads to a format that works here", () => {
  const err = Object.assign(new Error("x"), { code: "codec" });
  assert.equal(exportProblem(err, { support: { webm: true }, format: "mp4" }).format, "webm");
  assert.equal(exportProblem(err, { support: {}, format: "mp4" }).format, "frames");
  assert.equal(exportProblem(err, { support: { webm: true }, format: "webm" }).format, "frames");
});

test("a full disk is told apart, in the browser and in the desktop app", async (t) => {
  const full = saveProblem(new Error("There is not enough space on the disk."));
  assert.equal(saveProblem(new Error("failed to write: There is not enough space (os error 112)")), full);
  assert.equal(saveProblem(new Error("No space left on device (os error 28)")), full);
  assert.match(saveProblem(new Error("Access denied")), /Access denied/);

  const before = globalThis.window;
  t.after(() => (globalThis.window = before));
  const { platform } = await import("../../app/src/platform/web.js");
  globalThis.window = { showSaveFilePicker: async () => ({ name: "a.png", createWritable: async () => ({ write: async () => { throw new DOMException("quota", "QuotaExceededError"); }, close: async () => {} }) }) };
  await assert.rejects(platform.saveFile({ suggestedName: "a.png", bytes: new Uint8Array(3) }), (err) => saveProblem(err) === full);
});
