// The endless loop: hundreds of turns through the shipped engine, sample by sample.
import test from "node:test";
import assert from "node:assert/strict";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";
import { encodePlan } from "../../../app/src/engine/sound/plan-bin.js";
import { emptyModel, starterModel } from "../../../app/src/engine/sound/model.js";
import { applyAll } from "../../../app/src/engine/sound/ops.js";
import { loopFrames, nextLoop, songRange } from "../../../app/src/engine/sound/loop.js";
import { createSoundRuntime } from "../../../app/src/platform/sound/index.js";
import { CHUNK, planarChunk } from "../../../app/src/platform/sound/chunks.js";
import { hashId, WasmEngine } from "../../../app/src/platform/sound/wasm.js";
import { fakeDevice } from "./device.mjs";
import { wasm } from "./all.mjs";

const BLOCK = 128;
const top = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** The left side of `turns` turns, plus the engine. `data`: the samples of the recordings, by id. */
function turnRound(plan, loop, turns, data = {}) {
  const e = new WasmEngine(wasm());
  assert.equal(e.load(encodePlan(plan)), null);
  for (const s of plan.sources) for (let i = 0; i * CHUNK < s.frames; i++) assert.ok(e.putChunk(hashId(s.id), i, planarChunk(s, [data[s.id]], i)));
  e.start(loop[0], loop);
  const len = loop[1] - loop[0];
  const out = new Float32Array(Math.ceil((len * turns + e.latency) / BLOCK) * BLOCK);
  for (let at = 0; at < out.length; at += BLOCK) out.set(e.process().subarray(0, BLOCK), at);
  return { x: out.subarray(e.latency), len, e };
}
/** How far two turns differ, and how large the largest step between two samples is around the seams and elsewhere. */
function compare(x, len, a, b) {
  let most = 0;
  for (let i = 0; i < len; i++) most = Math.max(most, Math.abs(x[a * len + i] - x[b * len + i]));
  return most;
}
/** The largest bend at a seam (a cut makes a corner that no sound of the song has) against the largest anywhere. */
function bends(x, len, turns) {
  const bend = (i) => Math.abs(x[i - 1] - 2 * x[i] + x[i + 1]);
  let [seam, all] = [0, 0];
  for (let n = 1; n < turns; n++) for (let i = -300; i <= 300; i++) seam = Math.max(seam, bend(n * len + i));
  for (let i = len + 400; i < 2 * len - 400; i++) all = Math.max(all, bend(i));
  return { seam, all };
}

test("a beat turns 240 times: no gap at the seam and not one sample of drift", () => {
  const m = { ...starterModel("beat"), tempo: [{ at: 0, bpm: 247 }] }; // a bar is not a whole number of samples
  const [from, to] = loopFrames(m, "part", [0, 3840]);
  const TURNS = 240;
  const { x, len, e } = turnRound(compilePlan(m), [from, to], TURNS);
  assert.equal(to, Math.round(4 * (60 / 247) * 48000));
  // the limiter and the filters come to rest in the first turns; from then on every one is the same
  assert.ok(top(x.subarray(len, 2 * len)) > 0.1);
  for (const n of [10, 50, 199, 200, TURNS - 1]) assert.ok(compare(x, len, 9, n) < 1e-4, `turn ${n} is turn 9 again: ${compare(x, len, 9, n)}`);
  // the first beat stands on the first frame of each turn
  const first = (n) => x.subarray(n * len, (n + 1) * len).findIndex((v, i, a) => i && Math.abs(v - a[i - 1]) > 0.01);
  assert.equal(first(TURNS - 1), first(1));
  assert.equal(e.position, (from + x.length + e.latency) % len, "the playhead is where the clock says");
});

const sine = (frames, hz) => Float32Array.from({ length: frames }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / 48000));
function recording(frames, clip = {}) {
  const m = emptyModel({ title: "R", seed: 1 });
  return applyAll(m, [
    { op: "source.create", id: "s1", media: { mime: "audio/wav", name: "a.wav" }, fields: { name: "a", rate: 48000, channels: 1, frames, license: "own", origin: "imported" } },
    { op: "track.create", id: "t9", type: "audio", fields: { name: "A" } },
    { op: "clip.create", id: "c9", track: "t9", fields: { src: "s1", at: 0, frames, ...clip } },
  ], { random: Math.random }).model;
}

test("a recording that fits is repeated without a trace of the seam, 220 times", () => {
  const frames = 48000; // 100 whole waves of 100 Hz
  const m = recording(frames);
  const range = loopFrames(m, "song");
  assert.deepEqual(range, [0, frames], "to the last sample, not to the bar line");
  const { x, len } = turnRound(compilePlan(m), range, 220, { s1: sine(frames, 100) });
  const b = bends(x, len, 220);
  assert.ok(b.seam <= b.all * 1.01 + 1e-6, `${b.seam} ${b.all}`);
  assert.ok(compare(x, len, 1, 219) < 1e-6);
});

test("a part cut out of a recording: the ends do not fit, and still there is no click", () => {
  const m = recording(480000);
  const { x, len } = turnRound(compilePlan(m), [12345, 60007], 60, { s1: sine(480000, 97) });
  const b = bends(x, len, 60);
  assert.ok(b.seam < 0.0012, `${b.seam}`); // the limit of engines/crates/of-sound/tests/engine.rs
  // and no gap either: the level around a seam is that of a crossfade
  for (let n = 1; n < 60; n++) assert.ok(top(x.subarray(n * len - 600, n * len + 600)) > 0.4);
});

test("the whole song ends with its last bar; a recording that is a moment longer does not add silence", () => {
  const m = starterModel("beat");
  const bar = 3840;
  assert.deepEqual(songRange(m).ticks, [0, 4 * bar]);
  const [id] = Object.keys(m.clips);
  const len = (n) => ({ ...m, clips: { [id]: { ...m.clips[id], len: n } } });
  assert.deepEqual(songRange(len(3 * bar + 960)).ticks, [0, 4 * bar]);
  assert.deepEqual(songRange(len(4 * bar + 60)).ticks, [0, 4 * bar]);
  assert.deepEqual(songRange({ ...m, clips: {} }).ticks, [0, 4 * bar], "an empty song has four bars");
  assert.deepEqual([nextLoop(m, "off", null), nextLoop(m, "song", null), nextLoop(m, "song", [0, bar]), nextLoop(m, "part", [0, bar]), nextLoop(m, "song", [0, 4 * bar])], ["song", "off", "part", "off", "off"]);
});

test("the runtime over 200 turns: the playhead follows the clock and only turns at the end", async (t) => {
  const d = fakeDevice(t);
  const m = starterModel("beat");
  const range = [0, 19200];
  const rt = createSoundRuntime();
  t.after(() => rt.dispose());
  await rt.load(compilePlan(m));
  await rt.start(0, { loop: range });
  const ctx = d.contexts[0];
  const began = ctx.frame;
  let backwards = 0;
  let before = 0;
  while (ctx.frame - began < 205 * 19200) {
    await d.play(0.05, { every: 6 });
    ctx.outputLatency = 0.01 + 0.004 * Math.sin(ctx.frame); // browsers guess it anew all the time
    const at = rt.position();
    if (at < before && before - at < 9600) backwards++;
    before = at;
    // the first sound needs the time that the limiter looks ahead
    const due = ctx.frame - began - 0.01 * 48000;
    const off = Math.abs((((at - due) % 19200) + 28800) % 19200 - 9600);
    assert.ok(off < 1200, `${off} frames beside the clock after ${Math.floor(due / 19200)} turns`);
  }
  assert.equal(backwards, 0, "never back, except at the end of the loop");
});

test("the playhead does not step back when the browser corrects the delay of the device", async (t) => {
  const d = fakeDevice(t);
  const rt = createSoundRuntime();
  t.after(() => rt.dispose());
  await rt.load(compilePlan(starterModel("beat")));
  await rt.start(0);
  await d.play(1);
  const at = rt.position();
  d.contexts[0].outputLatency = 0.03;
  assert.equal(rt.position(), at);
  await d.play(0.05);
  assert.ok(rt.position() > at);
});

/** Watches the playhead while the clock runs: `steps` times back, apart from the jumps that were asked for. */
async function backwards(d, rt, steps, each = 0.02) {
  let back = 0;
  let before = rt.position();
  for (let i = 0; i < steps; i++) {
    await d.play(each);
    const at = rt.position();
    if (at < before) back++;
    before = at;
  }
  return back;
}

for (const [what, jump, lowest, highest] of [
  ["a restart further on", (rt) => rt.start(96000), 96000, 100000],
  ["a restart further back", (rt) => rt.start(4800), 4800, 9600],
  ["a jump", (rt) => rt.seek(144000), 144000, 148000],
])
  test(`messages from before ${what} that arrive after it do not move the playhead`, async (t) => {
    const d = fakeDevice(t);
    const rt = createSoundRuntime();
    t.after(() => rt.dispose());
    await rt.load(compilePlan(starterModel("beat")));
    await rt.start(0);
    await d.play(1);
    d.held = [];
    await d.play(0.2); // these are on their way when the person jumps
    const late = d.held;
    assert.ok(late.length > 3 && late.every((m) => m.data.t === "state"));
    d.held = null;
    await jump(rt);
    await d.play(0.01);
    const at = rt.position();
    assert.ok(at >= lowest && at < highest, `${at}`);
    d.deliver(late); // the older ones come last
    assert.ok(rt.position() >= at && rt.position() < highest, `${at} → ${rt.position()}`);
    assert.equal(await backwards(d, rt, 30), 0);
  });

test("messages from before the border of a loop, or from an older loop, do not move the playhead back", async (t) => {
  const d = fakeDevice(t);
  const rt = createSoundRuntime();
  t.after(() => rt.dispose());
  await rt.load(compilePlan(starterModel("beat")));
  await rt.start(0, { loop: [0, 48000] });
  await d.play(0.9);
  d.held = []; // from here on nothing arrives while the song turns
  await d.play(0.2);
  const inside = rt.position();
  assert.ok(inside > 3000 && inside < 5400, `past the border by the clock alone: ${inside}`);
  const [before, after] = [d.held.filter((m) => m.data.turns === 0), d.held.filter((m) => m.data.turns === 1)];
  assert.ok(before.length && after.length);
  d.deliver([...before, ...after]);
  assert.ok(Math.abs(rt.position() - inside) <= 1, "the messages say the same as the clock");
  d.held = [];
  await d.play(0.1);
  const old = d.held;
  d.held = null;
  await rt.loop([0, 96000]);
  await d.play(0.01);
  const at = rt.position();
  d.deliver(old);
  assert.ok(rt.position() >= at && rt.position() - at < 2400, `${at} → ${rt.position()}`);
});

test("a drop-out of the device holds the playhead for a moment and never turns it back", async (t) => {
  const d = fakeDevice(t);
  const rt = createSoundRuntime();
  t.after(() => rt.dispose());
  await rt.load(compilePlan(starterModel("beat")));
  await rt.start(0);
  await d.play(0.5);
  assert.equal(await backwards(d, rt, 5), 0);
  d.skip = 1024;
  assert.equal(await backwards(d, rt, 20), 0);
});
