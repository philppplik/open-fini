// Playing cannot get stuck: every transition of transport/player.js, with the real runtime and engine and a device that
// is moved by hand (tests/sound/engine/device.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createPlayer } from "../../../app/src/sound/transport/player.js";
import { createSoundRuntime } from "../../../app/src/platform/sound/index.js";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";
import { emptyModel, starterModel } from "../../../app/src/engine/sound/model.js";
import { apply } from "../../../app/src/engine/sound/ops.js";
import { loopFrames } from "../../../app/src/engine/sound/loop.js";
import { fakeDevice, fakeTime, tick } from "../engine/device.mjs";

const top = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

function studio(t, { model = starterModel("beat"), mode = "off", part = null, device = {} } = {}) {
  const d = fakeDevice(t, device);
  const s = { model, mode, part, d, states: [], messages: [] };
  let plan = null;
  let of = null;
  const runtime = createSoundRuntime();
  s.runtime = runtime;
  s.player = createPlayer({ runtime, plan: () => (of === s.model ? plan : (plan = compilePlan((of = s.model)))), media: async () => null, range: () => loopFrames(s.model, s.mode, s.part) });
  s.player.on((x) => s.states.push(x));
  runtime.onProblem((p) => s.messages.push(p.code));
  s.edit = (op) => ((s.model = apply(s.model, op).model), s.player.refresh());
  s.audible = async (what) => {
    await s.d.play(1);
    assert.ok(top((await s.d.play(2.5))[0]) > 0.05, `${what}: it can be heard`);
  };
  t.after(() => s.player.dispose());
  return s;
}

test("play, pause, go on, to the end, and again from the start", async (t) => {
  const s = studio(t);
  assert.equal(s.player.state, "idle");
  const started = s.player.start();
  assert.deepEqual([s.player.state, s.player.active, s.player.playing], ["loading", true, false], "pressed before the engine is there");
  await started;
  assert.equal(s.player.state, "playing");
  await s.d.play(1);
  s.player.stop();
  assert.equal(s.player.state, "paused");
  const at = s.player.position();
  assert.ok(Math.abs(at - 48000) < 300, `${at}`);
  await s.player.start();
  await s.d.play(0.5);
  assert.ok(s.player.position() > at, "it goes on where it was");
  await s.d.play(s.player.length / 48000);
  assert.equal(s.player.state, "ended", "the end is noticed without a picture being drawn (hidden window)");
  assert.equal(s.player.position(), s.player.length);
  await s.player.toggle();
  await s.d.play(0.5);
  assert.equal(s.player.state, "playing");
  assert.ok(s.player.position() < 30000, "from the start again");
});

test("fast play and stop: the last wish counts", async (t) => {
  const s = studio(t);
  const wishes = [];
  for (let i = 0; i < 7; i++) {
    wishes.push(s.player.toggle());
    if (i % 3 === 1) await tick(1);
  }
  await Promise.all(wishes);
  assert.equal(s.player.state, "playing");
  await s.audible("after seven presses");
  for (let i = 0; i < 5; i++) s.player.toggle();
  await tick(20);
  assert.equal(s.player.active, false);
  assert.equal(s.runtime.playing, false, "nothing plays behind the back of the button");
  await s.d.play(4);
  assert.ok(top((await s.d.play(0.5))[0]) < 1e-3);
});

test("stop while the engine loads: it never starts by itself", async (t) => {
  const s = studio(t);
  const p = s.player.start();
  s.player.stop();
  await p;
  await tick(20);
  assert.deepEqual([s.player.state, s.runtime.playing], ["idle", false]);
  await s.player.start();
  await s.audible("the next press");
});

test("tempo, notes, loop and tracks change while it plays", async (t) => {
  const s = studio(t, { mode: "song" });
  await s.player.start();
  await s.d.play(1);
  const tick0 = (s.player.position() / 48000) * (s.model.tempo[0].bpm / 60);
  await s.edit({ op: "song.update", set: { tempo: [{ at: 0, bpm: 60 }] } });
  assert.ok(Math.abs(s.player.position() / 48000 - tick0) < 0.01, "the playhead stays at its beat");
  await s.d.play(0.1);
  assert.ok(Math.abs(s.player.position() / 48000 - tick0 - 0.1) < 0.02);
  const length = compilePlan(s.model).length;
  await s.d.play(length / 48000);
  assert.ok(s.player.position() < length && s.player.playing, "the loop is as long as the song is now");
  await s.edit({ op: "pattern.lane", id: "p1", note: 36, hits: [[0, 127]] });
  s.part = [0, 1920];
  s.mode = "part";
  await s.player.loop();
  for (let i = 0; i < 20; i++) {
    await s.d.play(0.3);
    assert.ok(s.player.position() < 96000, "inside the part");
  }
  s.mode = "off";
  await s.player.loop();
  await s.d.play(3);
  assert.ok(s.player.position() > 96000 && s.player.playing, "it leaves the part");
  await s.edit({ op: "track.duplicate", id: "t1" });
  await s.edit({ op: "track.delete", ids: ["t1"] });
  assert.equal(s.player.state, "playing");
  // the clip that plays is deleted: the song is empty now
  await s.edit({ op: "clip.delete", ids: Object.keys(s.model.clips) });
  await s.d.play(0.5);
  assert.equal(s.player.state, "ended");
  await s.player.start();
  assert.equal(s.states.at(-1), "empty", "and Play says that there is nothing to play");
  assert.equal(s.player.active, false);
});

test("an edit while the start waits for its recordings does not swallow the start", async (t) => {
  const s = studio(t);
  await s.player.start();
  s.player.stop();
  const p = s.player.start(0);
  const e = s.edit({ op: "song.update", set: { tempo: [{ at: 0, bpm: 150 }] } });
  await Promise.all([p, e]);
  await s.audible("after the edit");
});

test("behind the loop and at the end it does not run on in silence", async (t) => {
  const s = studio(t, { mode: "part", part: [0, 3840] });
  await s.player.start(200000);
  await s.d.play(0.2);
  assert.ok(s.player.position() < 96000, "Play behind the part begins with the part");
  await s.player.seek(s.player.length - 24000);
  await s.d.play(1.5);
  assert.ok(s.player.playing && s.player.position() < 96000, "a playhead put behind it returns at the end of the song");
});

test("the browser holds the sound back: it says so, and goes on by itself when it is let go", async (t) => {
  const s = studio(t, { device: { allowed: false } });
  await s.player.start();
  assert.deepEqual([s.player.state, s.player.problem], ["failed", "blocked"]);
  s.d.allowed = true;
  await s.d.contexts.at(-1).resume();
  assert.equal(s.player.state, "playing");
  await s.audible("let go");
  // the system takes the device for a moment, for example for a call
  s.d.contexts.at(-1).interrupt();
  await tick(10);
  assert.equal(s.player.state, "playing");
  await s.audible("after the call");
});

test("blocked for good: one button starts everything anew", async (t) => {
  const s = studio(t, { device: { allowed: false } });
  await s.player.start(48000);
  s.d.allowed = true;
  await s.player.restart();
  assert.equal(s.player.state, "playing");
  assert.equal(s.d.contexts.length, 2, "a new device");
  await s.audible("restarted");
});

test("without a connection it says so, and the button helps when it is back", async (t) => {
  const s = studio(t);
  // the module is kept once it was loaded, so this runs only when the engine itself fails
  s.d.fail = Object.assign(new Error("none"), { name: "NotSupportedError" });
  await s.player.start();
  assert.deepEqual([s.player.state, s.player.problem], ["failed", "no-output"]);
  await s.player.start();
  assert.equal(s.messages.filter((x) => x === "no-output").length, 2, "every press is answered");
  s.d.fail = null;
  await s.player.restart();
  assert.equal(s.player.state, "playing");
  await s.audible("plugged in");
});

test("the device is gone, also after sleep: opened again in the same place, by itself", { timeout: 20000 }, async (t) => {
  const s = studio(t, { mode: "song" });
  await s.player.start();
  await s.d.play(1.5);
  const at = s.player.position();
  s.d.dead = true;
  while (s.d.contexts.length < 2) await tick(50);
  s.d.dead = false;
  await tick(50);
  assert.equal(s.player.state, "playing");
  assert.ok(Math.abs(s.player.position() - at) < 5000, `${s.player.position()} ${at}`);
  await s.audible("the new device");
  assert.deepEqual(s.messages, ["engine-lost"]);
});

test("two songs at once: each has its own state", async (t) => {
  const a = studio(t);
  const b = studio(t);
  await a.player.start();
  assert.deepEqual([a.player.state, b.player.state], ["playing", "idle"]);
  a.player.stop();
  await b.player.start();
  assert.deepEqual([a.player.state, b.player.state], ["paused", "playing"]);
  await b.audible("the second song");
});

test("an empty song in a loop is a place to record", async (t) => {
  const s = studio(t, { model: emptyModel({ title: "", seed: 1 }), mode: "song" });
  await s.player.start();
  await s.d.play(9);
  assert.equal(s.player.state, "playing");
  assert.ok(s.player.position() < 8 * 48000 + 1, "four bars at 120");
});

// The device stands still although the browser says that it runs. The clock of the test is moved by hand.
const open = (s) => s.d.contexts.filter((c) => c.state !== "closed").length;
async function stalled(t, options = {}) {
  const s = studio(t, { mode: "part", part: [0, 7680], ...options });
  s.run = fakeTime(t, s.d);
  await s.player.start();
  await s.run(1.5);
  s.at = s.player.position();
  assert.equal(s.player.state, "playing");
  s.stall = async (seconds) => ((s.d.dead = true), await s.run(seconds), (s.d.dead = false), await s.run(0.5));
  s.goesOn = async (from, what) => {
    assert.equal(s.player.state, "playing", what);
    assert.ok(Math.abs(s.player.position() - from) < 0.8 * 48000, `${what}: in the same place, ${from} → ${s.player.position()}`);
    assert.equal(open(s), 1, `${what}: one device`);
    assert.ok(top((await s.d.play(2.5))[0]) > 0.05, `${what}: it can be heard`);
  };
  return s;
}

for (const seconds of [1, 4])
  test(`the device stands still for ${seconds} s: it goes on by itself, nothing is opened and nothing said`, async (t) => {
    const s = await stalled(t);
    await s.stall(seconds);
    await s.goesOn(s.at, "after the pause");
    assert.deepEqual([s.d.contexts.length, s.messages], [1, []]);
  });

test("again and again for 4 s: still the same device and the same loop", async (t) => {
  const s = await stalled(t);
  for (let i = 0; i < 6; i++) {
    const at = s.player.position();
    await s.stall(4);
    await s.goesOn(at, `pause ${i + 1}`);
  }
  assert.deepEqual([s.d.contexts.length, s.messages], [1, []]);
  await s.run(5);
  assert.ok(s.player.position() < loopFrames(s.model, "part", [0, 7680])[1], "it still turns in its loop");
});

test("30 s: three tries with growing pauses, never two devices, and it goes on in the same place", async (t) => {
  const s = await stalled(t);
  const opened = [];
  s.d.dead = true;
  for (let i = 0; i < 300; i++) {
    const n = s.d.contexts.length;
    await s.run(0.1);
    if (s.d.contexts.length > n) opened.push(i / 10);
    assert.ok(open(s) <= 1, "never two devices");
  }
  assert.equal(opened.length, 3);
  assert.ok(opened[1] - opened[0] < opened[2] - opened[1], `${opened}`);
  assert.deepEqual(s.messages, ["no-answer", "no-answer"], "nobody says that it plays while it does not");
  s.d.dead = false;
  await s.run(0.5);
  assert.deepEqual(s.messages, ["no-answer", "no-answer", "engine-lost"]);
  await s.goesOn(s.at, "after 30 s");
});

test("it never comes back: a plain failure, nothing is opened any more, and Play again repairs it with the loop", async (t) => {
  const s = await stalled(t);
  const song = s.model;
  s.d.dead = true;
  await s.run(60);
  assert.deepEqual([s.player.state, s.player.problem, s.d.contexts.length], ["failed", "lost", 4]);
  await s.run(120);
  assert.equal(s.d.contexts.length, 4, "no more tries");
  assert.ok(Math.abs(s.player.position() - s.at) < 5000, "the place is kept");
  s.d.dead = false;
  const again = s.player.restart();
  await s.run(0.4);
  await again;
  await s.goesOn(s.at, "after the button");
  assert.equal(s.model, song);
  await s.run(5);
  assert.ok(s.player.position() < loopFrames(s.model, "part", [0, 7680])[1], "the loop is kept");
});

test("no device at all for a while: the tries go on, and Stop ends them", async (t) => {
  const s = await stalled(t);
  s.d.dead = true;
  s.d.fail = new Error("no device");
  await s.run(7);
  assert.equal(s.player.state, "playing");
  s.d.fail = null;
  s.d.dead = false;
  for (let i = 0; i < 100 && !s.messages.includes("engine-lost"); i++) await s.run(0.1);
  await s.goesOn(s.at, "plugged in again");
  await s.run(65); // a minute without trouble: the tries begin anew
  s.d.dead = true;
  s.d.fail = new Error("no device");
  await s.run(7);
  assert.equal(s.player.state, "playing", "the next try waits");
  s.player.stop();
  const n = s.messages.length;
  await s.run(60);
  assert.deepEqual([s.player.state, s.messages.length], ["paused", n]);
});
