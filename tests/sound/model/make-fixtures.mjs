// Writes the fixtures of the Sound model: valid songs with the plans they must give (JSON and the binary block OFSP),
// and one broken file per validation rule. The other sound packages read them too (the Rust engine: *.ofsp).
//
//   node tests/sound/model/make-fixtures.mjs
//
// Run it only after a deliberate change of the model or the plan, and look at the difference: the tests compare the
// code with these files.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { emptyModel, seededRandom, starterModel } from "../../../app/src/engine/sound/model.js";
import { applyAll } from "../../../app/src/engine/sound/ops.js";
import { compilePlan, diffPlan } from "../../../app/src/engine/sound/plan.js";
import { checksumOf, encodePlan } from "../../../app/src/engine/sound/plan-bin.js";

const BAR = 3840;
const build = (model, ops) => applyAll(model, ops, { random: seededRandom(1) }).model;

/** Every feature of patterns: swing, chance, repeats, shift, humanize, choke, a pad with a file, an effect with a key. */
const beat = () =>
  build(starterModel("beat", { title: "Four bars", seed: 7411 }), [
    { op: "pattern.update", id: "p1", set: { humanize: { time: 12, velocity: 8 } } },
    { op: "pattern.notes", id: "p1", add: [[46, 3360, 80, { chance: 0.5 }], [38, 3600, 70, { repeats: 3, len: 240 }], [36, 1200, 60, { shift: -20 }]] },
    { op: "source.create", id: "s1", fields: { asset: "kits/deep-house/clap@1", name: "Clap", rate: 48000, channels: 2, frames: 24000, license: "MIT", origin: "built-in" } },
    { op: "instrument.pad", id: "i1", note: 39, set: { name: "Clap", src: "s1", gain: -3 } },
    { op: "pattern.lane", id: "p1", note: 39, hits: [[960, 90], [2880, 100]] },
    { op: "track.create", id: "t2", type: "pattern", fields: { name: "Bass", gain: -4 } },
    { op: "pattern.create", id: "p2", fields: { len: BAR, swing: 0.5, lanes: { 33: [[0, 100, { len: 900 }], [1920, 90, { len: 480 }]] } } },
    { op: "clip.create", id: "c2", track: "t2", fields: { pattern: "p2", at: BAR, len: BAR * 3 - 960, offset: 960, transpose: 2 } },
    { op: "effect.create", id: "f1", track: "t2", type: "compressor", fields: { key: "t1", params: { amount: 0.4, style: "pump", soft: true } } },
  ]);

/** Audio: fades, a crossfade, another sample rate, speed, reverse, a send with a curve, a tempo and a meter change. */
const audio = () =>
  build(emptyModel({ title: "Two tracks", seed: 3 }), [
    { op: "song.update", set: { tempo: [{ at: 0, bpm: 120 }, { at: BAR * 2, bpm: 90.5 }], meter: [{ at: 0, num: 4, den: 4 }, { at: BAR * 2, num: 6, den: 8 }] } },
    { op: "source.create", id: "s1", media: { mime: "audio/flac", name: "guitar.flac" }, fields: { name: "Guitar", rate: 44100, channels: 1, frames: 1322999, license: "own", origin: "imported" } },
    { op: "source.create", id: "s2", media: { mime: "audio/wav", name: "voice.wav" }, fields: { name: "Voice", rate: 48000, channels: 2, frames: 480000, license: "own", origin: "recorded" } },
    { op: "track.create", id: "t1", type: "audio", fields: { name: "Guitar" } },
    { op: "track.create", id: "t2", type: "audio", fields: { name: "Voice", gain: -2, pan: 0.25 } },
    { op: "track.create", id: "b1", type: "bus", fields: { name: "Room" } },
    { op: "effect.create", id: "f1", track: "b1", type: "reverb", fields: { params: { size: 0.7 } } },
    { op: "effect.create", id: "f2", track: "master", type: "limiter", fields: { params: { ceiling: -1 } } },
    { op: "track.update", id: "t2", set: { sends: [{ to: "b1", gain: -12 }] } },
    { op: "track.update", id: "t1", set: { sends: [{ to: "b1", gain: -18, pre: true }] } },
    { op: "clip.create", id: "c1", track: "t1", fields: { src: "s1", at: 0, in: 2400, frames: 176400, fade: [240, 4410] } },
    { op: "clip.create", id: "c2", track: "t1", fields: { src: "s1", at: 7560, in: 200000, frames: 88200, fade: [4410, 480], shape: ["linear", "smooth"], gain: -1.5 } },
    { op: "clip.create", id: "c3", track: "t2", fields: { src: "s2", at: 960, frames: 96000, speed: 0.5, reverse: true } },
    { op: "clip.create", id: "c4", track: "t2", fields: { src: "s2", at: 11520, in: 96000, frames: 48000, stretch: 1.25, semitones: -2, mute: false } },
    { op: "curve.set", id: "t2/gain", points: [[0, -20], [BAR * 4, 0]] },
    { op: "curve.set", id: "t2/send:b1", points: [[0, -30, "hold"], [BAR, -12, "smooth"], [BAR * 3, -40]] },
    { op: "curve.set", id: "f1/size", points: [[0, 0.2], [BAR * 2, 0.9]] },
  ]);

/** Speech: clips that touch at single samples, chapters, a muted cut and a frozen track. */
const speech = () =>
  build(starterModel("speech", { title: "Episode 1", seed: 1 }), [
    { op: "song.update", set: { rate: 44100 } },
    { op: "source.create", id: "s1", media: { mime: "audio/flac", name: "aylin.flac" }, fields: { name: "Aylin", rate: 44100, channels: 1, frames: 7938000, license: "own", origin: "recorded" } },
    { op: "clip.create", id: "c1", track: "t1", fields: { src: "s1", at: 0, in: 11025, frames: 441001, fade: [220, 220] } },
    { op: "clip.create", id: "c2", track: "t1", fields: { src: "s1", at: 441001, in: 460317, frames: 1000003, fade: [220, 220] } },
    { op: "clip.create", id: "c3", track: "t1", fields: { src: "s1", at: 1441004, in: 1500000, frames: 5000, mute: true } },
    { op: "track.create", id: "t2", type: "speech", fields: { name: "Guest" } },
    { op: "clip.create", id: "c4", track: "t2", fields: { src: "s1", at: 100, in: 2000000, frames: 220500 } },
    { op: "source.create", id: "s2", media: { mime: "audio/flac", name: "guest frozen.flac" }, fields: { rate: 44100, channels: 2, frames: 220600, origin: "rendered" } },
    { op: "freeze.set", track: "t2", src: "s2", hash: "ofsp-00000000" },
    { op: "marker.create", id: "k1", fields: { name: "The bread", at: 441001, unit: "frame" } },
  ]);

export const VALID = { empty: () => emptyModel({ title: "Empty", seed: 1 }), beat, song: () => starterModel("song", { title: "Song", seed: 42 }), audio, speech };

/** Broken files: [the song it starts from, what is changed, the code and path that must be reported]. */
export const BROKEN = {
  schema: ["empty", (m) => delete m.schema, "schema", "schema"],
  map: ["empty", (m) => (m.clips = []), "map", "clips"],
  id: ["beat", (m) => (m.sections["1 x"] = { name: "A", at: 0, len: 960 }), "id", "sections.1 x"],
  "duplicate-id": ["beat", (m) => (m.sections.t1 = { name: "A", at: 0, len: 960 }), "duplicate-id", "tracks.t1"],
  type: ["beat", (m) => (m.tracks.t1.gain = "loud"), "type", "tracks.t1.gain"],
  range: ["beat", (m) => (m.tracks.t1.pan = 2), "range", "tracks.t1.pan"],
  value: ["beat", (m) => (m.tracks.t1.type = "tape"), "value", "tracks.t1.type"],
  missing: ["beat", (m) => delete m.clips.c1.len, "missing", "clips.c1.len"],
  duplicate: ["beat", (m) => (m.tracks.t2.fx = ["f1", "f1"]), "duplicate", "tracks.t2.fx"],
  order: ["beat", (m) => m.patterns.p1.lanes[36].reverse(), "order", "patterns.p1.lanes"],
  start: ["empty", (m) => (m.tempo[0].at = 960), "start", "tempo"],
  note: ["beat", (m) => (m.patterns.p1.lanes[128] = [[0, 100]]), "note", "patterns.p1.lanes"],
  ref: ["beat", (m) => (m.clips.c1.pattern = "p9"), "ref", "clips.c1.pattern"],
  master: ["beat", (m) => delete m.tracks.master, "master", "tracks.master"],
  "clip-track": ["beat", (m) => (m.tracks.t1 = { ...m.tracks.t1, type: "audio" }), "clip-track", "clips.c1.track"],
  unit: ["speech", (m) => delete m.clips.c1.unit, "unit", "clips.c1.unit"],
  source: ["audio", (m) => (m.sources.s1.asset = "kits/a/b@1"), "source", "sources.s1"],
  "source-range": ["audio", (m) => (m.clips.c1.frames = 2000000), "source-range", "clips.c1.frames"],
  fade: ["audio", (m) => (m.clips.c1.fade = [100000, 100000]), "fade", "clips.c1.fade"],
  bar: ["empty", (m) => m.meter.push({ at: 1000, num: 3, den: 4 }), "bar", "meter.1.at"],
  cycle: ["audio", (m) => ((m.tracks.b2 = { ...m.tracks.b1, fx: [], ord: "z", out: "b1" }), (m.tracks.b1.out = "b2")), "cycle", "tracks.b1.out"],
  shared: ["beat", (m) => (m.tracks.t1.inst = m.tracks.t2.inst), "shared", "tracks.t2.inst"],
  curve: ["audio", (m) => (m.curves["t1/wobble"] = [[0, 1]]), "curve", "curves.t1/wobble"],
  limit: ["empty", (m) => (m.tracks.master.fx = Array.from({ length: 33 }, (_, i) => ((m.effects[`f${i}`] = { type: "eq", on: true, params: {} }), `f${i}`))), "limit", "tracks.master.fx"],
};

/** The change of the patch example: a louder bass and one more hit of the drums. */
export const PATCH = [{ op: "track.update", id: "t2", set: { gain: -1 } }, { op: "pattern.notes", id: "p1", add: [[36, 2640, 100]] }];

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase()) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "broken"), { recursive: true });
  const json = (name, value) => writeFileSync(join(dir, name), `${JSON.stringify(value, null, 1)}\n`);
  for (const [name, make] of Object.entries(VALID)) {
    const model = make();
    const plan = compilePlan(model);
    json(`${name}.json`, model);
    json(`${name}.plan.json`, plan);
    writeFileSync(join(dir, `${name}.ofsp`), encodePlan(plan));
  }
  const before = compilePlan(beat());
  const patch = diffPlan(before, compilePlan(build(beat(), PATCH)));
  json("beat.patch.json", patch);
  writeFileSync(join(dir, "beat.patch.ofsp"), encodePlan(patch, { base: checksumOf(encodePlan(before)) }));
  for (const [name, [from, change, code, path]] of Object.entries(BROKEN)) {
    const model = structuredClone(VALID[from]());
    change(model);
    json(`broken/${name}.json`, { expect: { code, path }, model });
  }
}
