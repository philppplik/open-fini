// The sound engine as the app uses it: the shipped module, exports, the messages of the audio thread and the pieces of
// recordings. The signal itself is tested in engines/ (cargo test) and in a browser (tests/journeys/sound-engine).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import catalog from "../../../app/src/platform/sound/catalog.js";
import { encodePlan } from "../../../app/src/engine/sound/plan-bin.js";
import { compilePlan, diffPlan } from "../../../app/src/engine/sound/plan.js";
import { lane, starterModel } from "../../../app/src/engine/sound/model.js";
import { CHUNK, neededChunks, planarChunk, toStereo } from "../../../app/src/platform/sound/chunks.js";
import { createFeeder } from "../../../app/src/platform/sound/feeder.js";
import { createHost } from "../../../app/src/platform/sound/host.js";
import { createSoundRuntime } from "../../../app/src/platform/sound/index.js";
import { renderPlan } from "../../../app/src/platform/sound/render.js";
import { WasmEngine, hashId } from "../../../app/src/platform/sound/wasm.js";
import { CASES, everything, hashSound, renderCase, wasm } from "./all.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const beat = () => compilePlan(starterModel("beat"));
const top = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

test("the shipped module is the pinned one, is small and asks for nothing", () => {
  const bytes = wasm();
  const pin = JSON.parse(read("../../../app/vendor/engines/of-sound.json"));
  const sha = createHash("sha256").update(bytes).digest("hex");
  assert.equal(sha, pin.sha256);
  assert.equal(bytes.length, pin.bytes);
  assert.ok(read("../../../THIRD_PARTY_NOTICES.md").includes(sha), "THIRD_PARTY_NOTICES.md names the module by its hash");
  assert.ok(gzipSync(bytes).length < 150 * 1024);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
});

test("every system renders the same bits", async () => {
  assert.deepEqual(new Uint8Array(encodePlan(everything())), new Uint8Array(readFileSync(new URL("all.ofsp", import.meta.url))), "all.mjs and all.ofsp belong together");
  const expected = JSON.parse(read("hashes.json"));
  for (const name of CASES) assert.equal(hashSound((await renderCase(name)).channels), expected[name], name);
});

test("swing moves the second sixteenth of a pair to its exact frame", async () => {
  const hit = async (swing) => {
    const m = starterModel("beat");
    m.tempo = [{ at: 0, bpm: 120 }];
    m.swing = swing;
    m.patterns.p1.lanes = { 36: lane(".x..............") };
    return (await renderPlan(wasm(), compilePlan(m), { from: 0, to: 48000 })).channels[0];
  };
  const [straight, swung] = [await hit(0.5), await hit(0.625)];
  const first = (x) => x.findIndex((v) => v !== 0);
  // a pair lasts 12000 frames at 120 beats per minute: 0.625 of it instead of a half
  assert.equal(first(swung) - first(straight), 1500);
  assert.ok(Math.abs(first(straight) - 6000) <= 2, `${first(straight)}`);
});

test("an export has its length, can start anywhere, tells its progress and can be stopped", async () => {
  const plan = beat();
  const steps = [];
  const whole = await renderPlan(wasm(), plan, { from: 0, to: 300001, onProgress: (p) => steps.push(p) });
  assert.equal(whole.channels[1].length, 300001);
  assert.ok(top(whole.channels[0]) > 0.1);
  assert.ok(steps[0] === 0 && steps.at(-1) === 1 && steps.length > 2);
  const signal = AbortSignal.abort();
  await assert.rejects(renderPlan(wasm(), plan, { signal }), { name: "AbortError" });
  const { missing } = await renderPlan(wasm(), everything(), { from: 0, to: 1000 });
  assert.ok(missing.includes("s1"));
});

test("a broken plan is an error and the engine goes on", () => {
  const e = new WasmEngine(wasm());
  const plan = encodePlan(beat());
  assert.match(e.patch(plan).message, /no song is loaded/);
  assert.equal(e.load(plan), null);
  const bad = plan.slice();
  bad[300] ^= 1;
  assert.match(e.patch(bad).message, /checksum/);
  assert.equal(e.load(plan.subarray(0, 40)).code, 1);
  e.start(0, null);
  let sum = 0;
  for (let i = 0; i < 200; i++) sum += top(e.process());
  assert.ok(sum > 0.1);
});

/** A host with a list of what it posted. */
function host(plan) {
  const out = [];
  const h = createHost(wasm(), (m) => out.push(m), plan.rate);
  h.handle({ t: "load", seq: 1, plan: encodePlan(plan) });
  assert.deepEqual(out.splice(0), [{ t: "done", seq: 1, error: null }]);
  let frame = 0;
  const run = (n) => {
    let peak = 0;
    for (let i = 0; i < n; i++, frame += 128) peak = Math.max(peak, top(h.block(frame)));
    return peak;
  };
  return { h, out, run };
}

test("a start that is stopped at once makes no sound: that is how the playhead is moved", () => {
  const { h, run, out } = host(beat());
  h.handle({ t: "start", at: 0, loop: null, run: 1 });
  h.handle({ t: "stop" });
  assert.equal(run(100), 0);
  assert.ok(out.every((m) => !m.playing));
  h.handle({ t: "start", at: 0, loop: [0, 24000], run: 2 });
  assert.ok(run(400) > 0.1);
  const last = out.at(-1);
  assert.deepEqual([last.run, last.playing, last.turns], [2, true, 2]);
  assert.ok(last.position < 24000 && last.frame % 128 === 0);
  h.handle({ t: "stop" });
  run(400);
  assert.ok(run(10) < 1e-3, "only the end of a tail is left");
});

test("a pad sounds in the next block, also while the song rests", () => {
  const plan = beat();
  const { h, run } = host(plan);
  assert.equal(run(5), 0);
  h.handle({ t: "trigger", key: 1, track: hashId("t1"), note: 38, velocity: 110 });
  assert.ok(run(1) > 0.01);
  h.handle({ t: "release", key: 1 });
});

test("a patch from the model is accepted while playing", () => {
  const plan = beat();
  const { h, run, out } = host(plan);
  h.handle({ t: "start", at: 0, loop: null, run: 1 });
  run(50);
  const next = structuredClone(plan);
  next.nodes.find((n) => n.kind === "strip").params.gain = -12;
  h.handle({ t: "patch", seq: 2, plan: encodePlan(diffPlan(plan, next)) });
  assert.ok(out.some((m) => m.t === "done" && m.seq === 2 && m.error === null));
  assert.ok(run(300) > 0.01);
});

test("only the pieces of recordings that sound soon are needed", () => {
  const src = (frames, rate = 48000) => ({ id: "s", rate, channels: 2, frames });
  const clip = (more) => ({ at: 0, len: 10 * CHUNK, node: 0, source: 0, in: 0, frames: 10 * CHUNK, speed: 1, stretch: 1, semitones: 0, reverse: false, ...more });
  const need = (clips, from, to, s = src(20 * CHUNK)) => [...neededChunks({ rate: 48000, sources: [s], clips, nodes: [{ pads: [] }] }, from, to).values()].map((c) => c.index).sort((a, b) => a - b);
  assert.deepEqual(need([clip()], 2 * CHUNK + 1000, 3 * CHUNK + 1000), [2, 3]);
  assert.deepEqual(need([clip({ reverse: true })], 1000, 2000), [9]);
  assert.deepEqual(need([clip({ speed: 2, frames: 20 * CHUNK })], CHUNK + 5000, CHUNK + 6000), [1, 2]);
  assert.deepEqual(need([clip({ at: 99 * CHUNK })], 0, CHUNK), []);
  const pads = neededChunks({ rate: 48000, sources: [src(100)], clips: [], nodes: [{ pads: [{ source: 0 }, { source: -1 }] }] }, 0, 0);
  assert.equal(pads.size, 1);
  assert.deepEqual([...planarChunk({ frames: 3, channels: 2 }, [Float32Array.of(1, 2, 3)], 0)], [1, 2, 3, 1, 2, 3]);
  const [l, r] = toStereo([1, 2, 4, 9, 0, 1].map((x) => Float32Array.of(x)));
  assert.ok(Math.abs(l[0] - (1 + 4 * Math.SQRT1_2)) < 1e-6 && Math.abs(r[0] - (2 + 5 * Math.SQRT1_2)) < 1e-6);
});

test("the feeder sends each piece once, takes it back later and names what is missing", async () => {
  const plan = { rate: 48000, nodes: [{ pads: [] }], sources: [{ id: "a", rate: 48000, channels: 1, frames: 30 * CHUNK }, { id: "gone", rate: 48000, channels: 1, frames: 100 }], clips: [0, 1].map((source) => ({ at: 0, len: source ? 100 : 30 * CHUNK, node: 0, source, in: 0, frames: source ? 100 : 30 * CHUNK, speed: 1, stretch: 1, semitones: 0, reverse: false })) };
  const posts = [];
  const lost = [];
  let decoded = 0;
  const f = createFeeder({ post: (m) => posts.push(m), files: async (id) => (id === "a" ? { bytes: new Uint8Array(1) } : null), decode: async () => (decoded++, [new Float32Array(30 * CHUNK)]), missing: (id) => lost.push(id) });
  f.setPlan(plan);
  await f.update(0);
  await f.update(1000);
  assert.deepEqual([decoded, lost], [1, ["gone"]]);
  const sent = posts.filter((m) => m.t === "chunk").map((m) => m.index);
  assert.deepEqual(sent, [...new Set(sent)]);
  await f.update(20 * CHUNK);
  assert.ok(posts.some((m) => m.t === "drop" && m.index === 0 && m.source === hashId("a")));
});

test("who asks for a piece that is still being read waits for it, so a song never starts without its recordings", async () => {
  const plan = { rate: 48000, sources: [{ id: "a", rate: 48000, frames: 1000, channels: 1 }], clips: [{ at: 0, len: 1000, in: 0, frames: 1000, source: 0, speed: 1, stretch: 1, semitones: 0 }], nodes: [] };
  const posted = [];
  let decoded;
  const feeder = createFeeder({ post: (m) => posted.push(m.t), files: async () => ({ bytes: new Uint8Array(1) }), decode: () => new Promise((done) => (decoded = done)), missing: assert.fail });
  feeder.setPlan(plan);
  feeder.update(0); // load
  let ready = false;
  const start = feeder.update(0).then(() => (ready = true));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(ready, false);
  decoded([new Float32Array(1000)]);
  await start;
  assert.deepEqual(posted, ["chunk"]);
});

test("the catalog names a main control for each effect of the engine", () => {
  assert.equal(catalog.effects.length, 10);
  for (const e of [...catalog.effects, catalog.drum, catalog.synth]) assert.ok(e.params.some((p) => p.id === e.main), e.id);
  assert.ok(catalog.drumVoices.includes("kick"));
});

test("the runtime without a device moves the playhead, also while playing, and stays inside the loop", async () => {
  let clock = 0;
  const rt = createSoundRuntime({ now: () => clock });
  await rt.load(beat());
  await rt.seek(9600);
  assert.deepEqual([rt.position(), rt.playing], [9600, false]);
  await rt.start(0, { loop: [0, 48000] });
  clock = 500;
  await rt.seek(36000);
  clock = 1000;
  assert.deepEqual([rt.position(), rt.playing], [12000, true]);
  assert.equal(await rt.wake(), false);
});
