// The model of the Sound Studio: files, operations, validation and time (docs/adr/0044-sound-engine.md, task SO-A1).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { BROKEN, VALID } from "./make-fixtures.mjs";
import { emptyModel, lane, LIMITS, protectMaster, seededRandom, starterModel, STARTS, trackList } from "../../../app/src/engine/sound/model.js";
import { apply, applyAll, OPERATIONS } from "../../../app/src/engine/sound/ops.js";
import { openModel, validate } from "../../../app/src/engine/sound/validate.js";
import * as T from "../../../app/src/engine/sound/time.js";
import { OfficeProject } from "../../../app/src/core/office.js";

const dir = new URL("./fixtures/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
const reload = (model) => {
  const p = new OfficeProject(model, "sound");
  const json = JSON.parse(JSON.stringify(p.manifest()));
  return openModel(OfficeProject.fromManifest(json, p.entries()).model);
};

test("the fixtures are what the code makes, and every one is valid", () => {
  for (const [name, make] of Object.entries(VALID)) {
    assert.deepEqual(read(`${name}.json`), make(), name);
    assert.deepEqual(validate(make()), [], name);
  }
  for (const s of STARTS) assert.deepEqual(validate(starterModel(s)), [], s);
});

test("saving and opening gives the same model, with its files", () => {
  for (const [name, make] of Object.entries(VALID)) {
    const model = make();
    for (const m of Object.values(model.media)) m.bytes = new Uint8Array([1, 2, 3, m.id.length]);
    const once = reload(model);
    assert.equal(once.readOnly, false, name);
    assert.deepEqual(once.model, model, name);
    assert.deepEqual(reload(once.model).model, model, name);
  }
});

test("every broken fixture is reported with its code and path, and opens read-only and unchanged", () => {
  assert.deepEqual(readdirSync(new URL("broken/", dir)).sort(), Object.keys(BROKEN).map((n) => `${n}.json`).sort());
  for (const name of Object.keys(BROKEN)) {
    const { expect, model } = read(`broken/${name}.json`);
    const found = validate(model);
    assert.ok(found.some((p) => p.severity === "error" && p.code === expect.code && p.path === expect.path), `${name}: ${JSON.stringify(found.slice(0, 4))}`);
    const o = openModel(model);
    assert.equal(o.readOnly, true, name);
    assert.deepEqual(o.model, model, name);
  }
});

test("a file of a newer version opens read-only; an unknown field is kept and only warned about", () => {
  const newer = openModel({ ...emptyModel(), schema: 2, shapes: {} });
  assert.deepEqual([newer.readOnly, newer.newer, newer.model.shapes], [true, true, {}]);
  const m = structuredClone(VALID.beat());
  m.tracks.t1.sparkle = 1;
  const o = openModel(m);
  assert.equal(o.readOnly, false);
  assert.deepEqual(o.problems.map((p) => [p.severity, p.path]), [["warning", "tracks.t1.sparkle"]]);
});

test("ticks, frames and bars convert exactly over tempo and meter changes", () => {
  const song = VALID.audio();
  assert.equal(T.ticksToFrames(song, 960), 24000);
  assert.equal(T.ticksToFrames(song, 7680), 192000);
  assert.equal(T.ticksToFrames(song, 7680 + 960), 192000 + Math.round((60 * 48000) / 90.5));
  for (let t = 0; t < 40000; t += 7) assert.equal(T.framesToTicks(song, T.ticksToFrames(song, t)), t);
  assert.deepEqual([0, 1, 2, 3, 4.5].map((b) => T.barsToTicks(song, b)), [0, 3840, 7680, 7680 + 2880, 7680 + 7200]);
  assert.equal(T.ticksToBars(song, 7680 + 1440), 2.5);
  assert.deepEqual(T.ticksToBeats(song, 7680 + 2880 + 500), { bar: 4, beat: 2, tick: 20 });
  assert.equal(T.formatBars(song, 0), "1.1.00");
  assert.equal(T.formatClock(48000 * 64.25, 48000), "00:01:04.250");
});

test("operations change one thing, keep the rest and undo exactly", () => {
  const m = VALID.beat();
  const r = apply(m, { op: "track.update", id: "t1", set: { gain: -6 } });
  assert.equal(r.model.tracks.t1.gain, -6);
  assert.equal(m.tracks.t1.gain, 0);
  assert.equal(r.model.clips, m.clips);
  assert.equal(r.model.tracks.t2, m.tracks.t2);
  assert.deepEqual(apply(r.model, r.inverse).model, m);
  assert.equal(apply(m, { op: "track.update", id: "t1", set: { gain: 0 } }).model, m, "nothing changed: the same model");
});

test("a failing operation names the path and changes nothing", () => {
  const m = VALID.audio();
  const error = (op, code, path) => assert.throws(() => apply(m, op), (e) => (assert.deepEqual([e.code, e.path], [code, path]), true));
  error({ op: "clip.update", id: "c1", set: { src: "s9" } }, "ref", "clips.c1.src");
  error({ op: "track.update", id: "t1", set: { gian: 3 } }, "unknown", "set.gian");
  error({ op: "track.delete", ids: ["master"] }, "fixed", "ids");
  error({ op: "source.delete", ids: ["s1"] }, "ref", "clips.c1.src");
  error({ op: "track.update", id: "b1", set: { sends: [{ to: "b1", gain: 0 }] } }, "cycle", "tracks.b1.out");
  error({ op: "nope" }, "op", "op");
  error({ op: "batch", ops: [{ op: "track.create", type: "audio" }, { op: "clip.delete", ids: ["c9"] }] }, "not-found", "ops.1.ids");
  assert.deepEqual(m, VALID.audio());
});

test("splitting an audio clip loses no sample, and trimming keeps the sound in place", () => {
  const m = VALID.audio();
  for (const id of ["c1", "c3"]) {
    const { model, ids } = apply(m, { op: "clip.split", id, at: 2000 });
    const [a, b] = ids.map((i) => model.clips[i]);
    assert.equal(a.frames + b.frames, m.clips[id].frames);
    assert.equal(id === "c3" ? b.in + b.frames : a.in + a.frames, id === "c3" ? a.in : b.in);
    assert.deepEqual([a.fade[1], b.fade[0]], [0, 0]);
  }
  const t = apply(m, { op: "clip.trim", id: "c1", start: 960 }).model.clips.c1;
  assert.deepEqual([t.at, t.in, t.frames], [960, 2400 + 22050, 176400 - 22050]);
  const p = apply(VALID.beat(), { op: "clip.split", id: "c1", at: 960 });
  assert.deepEqual([p.model.clips[p.ids[1]].offset, p.model.clips[p.ids[1]].len], [960, 3840 * 4 - 960]);
});

test("deleting a track takes its parts along and reroutes the others; a copy has its own parts", () => {
  const m = VALID.audio();
  const gone = apply(m, { op: "track.delete", ids: ["b1"] });
  assert.deepEqual([gone.model.tracks.t1.sends, gone.model.effects.f1, gone.model.curves["f1/size"], gone.model.curves["t2/send:b1"]], [[], undefined, undefined, undefined]);
  assert.deepEqual(apply(gone.model, gone.inverse).model, m);
  const b = VALID.beat();
  const { model, ids } = apply(b, { op: "track.duplicate", id: "t2" }, { random: seededRandom(4) });
  const copy = model.tracks[ids[0]];
  assert.notEqual(copy.inst, b.tracks.t2.inst);
  assert.notEqual(copy.fx[0], "f1");
  assert.equal(Object.keys(model.patterns).length, 3);
  assert.deepEqual(trackList(model).map((t) => t.id), ["t1", "t2", ids[0]]);
});

test("the limits of a song are enforced", () => {
  const tracks = Array.from({ length: LIMITS.tracks }, () => ({ op: "track.create", type: "audio" }));
  const full = applyAll(emptyModel(), tracks).model;
  assert.throws(() => apply(full, { op: "track.create", type: "audio" }), { code: "limit", path: "tracks" });
  const clips = structuredClone(VALID.beat());
  for (let i = 0; i < LIMITS.clips; i++) clips.clips[`n${i}`] = { ...clips.clips.c1, at: i };
  assert.ok(validate(clips).some((p) => p.code === "limit" && p.path === "clips"));
  const notes = structuredClone(VALID.beat());
  const row = Array.from({ length: 1600 }, (_, i) => [i, 100]);
  for (let n = 0; n < 126; n++) notes.patterns.p1.lanes[n] = row;
  assert.ok(validate(notes).some((p) => p.code === "limit" && p.path === "patterns"));
});

test("a short text makes a lane", () => assert.deepEqual(lane("x..o"), [[0, 96], [720, 60]]));

test("every operation is documented in ops.js", () => {
  const head = readFileSync(new URL("../../../app/src/engine/sound/ops.js", import.meta.url), "utf8").split("import {")[0];
  for (const name of OPERATIONS) {
    const [group, verb] = name.split(".");
    assert.ok(head.includes(name) || (["marker", "design"].includes(group) && head.includes(`section.${verb}`) && head.includes(`${group}.*`)), name);
  }
});

test("operations refuse to go past the limits", () => {
  const m = structuredClone(VALID.beat());
  for (let i = Object.keys(m.clips).length; i < LIMITS.clips; i++) m.clips[`n${i}`] = { ...m.clips.c1, at: i };
  assert.deepEqual(validate(m), []);
  assert.throws(() => apply(m, { op: "clip.duplicate", ids: ["c1"] }), { code: "limit", path: "clips" });
  const n = structuredClone(VALID.beat());
  const row = Array.from({ length: 1562 }, (_, i) => [i, 100]);
  for (let k = 0; k < 128; k++) n.patterns.p1.lanes[k] = row;
  assert.throws(() => apply(n, { op: "pattern.duplicate", id: "p1" }), { code: "limit", path: "patterns" });
  const fx = Array.from({ length: LIMITS.effectsPerTrack }, () => ({ op: "effect.create", track: "t1", type: "eq" }));
  assert.throws(() => apply(applyAll(emptyModel(), [{ op: "track.create", type: "audio", id: "t1" }, ...fx]).model, fx[0]), { code: "limit" });
  assert.throws(() => apply(VALID.beat(), { op: "clip.update", id: "c1", set: { at: 24 * 3600 * 2 * 960 } }), { code: "limit", path: "clips.c1.at" });
});

test("a step cannot break what it does not name", () => {
  const m = VALID.audio();
  assert.throws(() => apply(m, { op: "source.update", id: "s1", set: { frames: 1000 } }), { code: "source-range" });
  assert.throws(() => apply(m, { op: "restore", clips: { t1: m.clips.c1 } }), { code: "duplicate-id", path: "clips.t1" });
  assert.throws(() => apply(m, { op: "restore", clips: JSON.parse('{"__proto__": {}}') }), { code: "id" });
  assert.throws(() => apply(m, { op: "restore", tracks: { master: null } }), OpErrorLike);
});
const OpErrorLike = (e) => e.name === "OpError";

test("a song whose sound file is gone still opens, says so, and keeps the entry when it is saved", () => {
  const m = VALID.audio();
  const id = Object.keys(m.media)[0];
  for (const x of Object.values(m.media)) if (x.id !== id) x.bytes = new Uint8Array([1]);
  const o = reload(m);
  assert.equal(o.readOnly, false);
  assert.deepEqual(o.problems.map((p) => [p.code, p.path, p.severity]), [["missing-file", `media.${id}`, "warning"]]);
  assert.deepEqual(reload(o.model).model, o.model);
});

test("names every object has are neither types nor fields", () => {
  const m = structuredClone(VALID.beat());
  m.tracks.t1.type = "constructor";
  assert.ok(validate(m).some((p) => p.path === "tracks.t1.type"));
  const o = structuredClone(VALID.beat());
  o.meter[0].toString = 1;
  assert.ok(validate(o).some((p) => p.path === "meter"));
});

test("a room effect on a bus is all effect, and a new song ends in a limiter", () => {
  const { model } = applyAll(emptyModel(), [
    { op: "track.create", id: "b1", type: "bus" },
    { op: "track.create", id: "t1", type: "pattern" },
    { op: "effect.create", id: "f1", track: "b1", type: "reverb" },
    { op: "effect.create", id: "f2", track: "b1", type: "delay", fields: { params: { mix: 0.5 } } },
    { op: "effect.create", id: "f3", track: "t1", type: "reverb" },
    { op: "effect.create", id: "f4", track: "b1", type: "eq" },
  ]);
  assert.deepEqual(["f1", "f2", "f3", "f4"].map((id) => model.effects[id].params.mix), [1, 0.5, undefined, undefined]);
  const safe = protectMaster(model);
  assert.deepEqual(safe.tracks.master.fx.map((x) => safe.effects[x].type), ["limiter"]);
  assert.equal(protectMaster(safe), safe);
  assert.deepEqual(validate(safe), []);
});
