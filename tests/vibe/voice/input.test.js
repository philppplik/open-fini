// The ears: a person speaking over the app's voice, problems with a way out, and how long the microphone stays on.
import test from "node:test";
import assert from "node:assert/strict";
import { createOnset, createVoiceInput, problemOf, PROBLEMS } from "../../../app/src/vibe/voice-input.js";

test("a person speaking over the app is noticed within 200 ms, its own voice is not", () => {
  const o = createOnset();
  const own = [0.05, 0.07, 0.04, 0.08, 0.06];
  for (let i = 0; i < 200; i++) assert.equal(o.push(own[i % 5]), false);
  let readings = 0;
  while (!o.push(0.2)) readings++;
  assert.ok((readings + 1) * 40 < 200, `${(readings + 1) * 40} ms`);
  o.reset();
  for (let i = 0; i < 50; i++) assert.equal(o.push(0.001), false, "silence");
});

/** A recognizer under control of the test. */
function setup({ stt = "system", once = true } = {}) {
  const w = { recs: [], heard: [], problems: [], states: [] };
  globalThis.SpeechRecognition = class {
    constructor() { w.recs.push(this); }
    start() { this.on = true; }
    stop() { if (this.on) (this.on = false), this.onend?.(); }
  };
  const input = createVoiceInput({ settings: () => ({ stt }), lang: () => "en-US", onHear: (u) => w.heard.push(u), onState: (s) => w.states.push(s), onProblem: (c) => w.problems.push(c) });
  return { w, input, go: () => input.start({ once }) };
}

test("one utterance, then the microphone is off", async () => {
  const { w, input, go } = setup();
  await go();
  assert.equal(input.listening, true);
  w.recs[0].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "open" }], { isFinal: false })] });
  w.recs[0].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "open World Studio" }], { isFinal: true })] });
  w.recs[0].stop();
  assert.deepEqual(w.heard.map((u) => [u.text, u.final]), [["open", false], ["open World Studio", true]]);
  assert.equal(w.heard[0].id, w.heard[1].id);
  assert.equal(input.listening, false);
  assert.deepEqual(w.problems, []);
});

test("every problem has a sentence, and the microphone is off", async () => {
  for (const [error, code] of [["not-allowed", "denied"], ["audio-capture", "nomic"], ["network", "refused"], ["strange", "failed"]]) {
    const { w, input, go } = setup({ once: false });
    await go();
    w.recs[0].onerror({ error });
    assert.deepEqual(w.problems, [code]);
    assert.ok(PROBLEMS[code]);
    assert.equal(input.listening, false);
  }
  const { w, go } = setup();
  await go();
  w.recs[0].stop();
  assert.deepEqual(w.problems, ["silence"]);
  const off = setup({ stt: "off" });
  await off.go();
  assert.deepEqual(off.w.problems, ["off"]);
  const none = setup();
  delete globalThis.SpeechRecognition;
  await none.go();
  assert.deepEqual(none.w.problems, ["none"]);
  const local = setup({ stt: "local" });
  await local.go();
  assert.deepEqual(local.w.problems, ["none"], "no engine for this device");
});

test("keep listening starts again after a pause, stop ends it", async () => {
  const { w, input, go } = setup({ once: false });
  await go();
  w.recs[0].stop();
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(w.recs.length, 2);
  input.stop();
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(w.recs.length, 2);
});

test("a refused speech service is told apart from a missing connection", () => {
  assert.equal(problemOf({ code: "network" }, true), "refused");
  assert.equal(problemOf({ code: "network" }, false), "offline");
  assert.equal(problemOf(new Error("Microphone access was denied."), true), "denied");
  assert.equal(problemOf(new Error("strange"), true), "failed");
});
