// The timeline without a screen: axis, ruler, snapping, peaks, and the operations every gesture makes.
import test from "node:test";
import assert from "node:assert/strict";
import { applyAll } from "../../../app/src/engine/sound/ops.js";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";
import { emptyModel, starterModel } from "../../../app/src/engine/sound/model.js";
import { clipSpan, validate } from "../../../app/src/engine/sound/validate.js";
import { ticksToFrames } from "../../../app/src/engine/sound/time.js";
import { buildPeaks, peakRange } from "../../../app/src/engine/sound/peaks.js";
import { finestStep, gridAt, makeAxis, rulerLines, snap, zoomAt } from "../../../app/src/ui/timeline/scale.js";
import * as E from "../../../app/src/sound/arrange/edits.js";

const BAR = 3840;
const run = (m, ops) => {
  const { model } = applyAll(m, ops);
  assert.deepEqual(validate(model).filter((p) => p.severity === "error"), []);
  return model;
};
const audio = (start = "song") =>
  run(emptyModel({ start }), [
    { op: "track.create", id: "t1", type: start === "speech" ? "speech" : "audio" },
    { op: "track.create", id: "t2", type: start === "speech" ? "speech" : "audio" },
    { op: "track.create", id: "t3", type: "pattern" },
    { op: "source.create", id: "s1", fields: { asset: "x@1", rate: 24000, channels: 1, frames: 240000 } },
    { op: "clip.create", id: "c1", track: "t1", fields: { src: "s1", at: 0, in: 24000, frames: 48000 } },
    { op: "clip.create", id: "c2", track: "t1", fields: { src: "s1", at: start === "speech" ? 96000 : BAR, in: 96000, frames: 48000 } },
  ]);

test("the axis follows tempo changes exactly, both ways", () => {
  const m = run(emptyModel(), [{ op: "song.update", set: { tempo: [{ at: 0, bpm: 120 }, { at: BAR, bpm: 93.7 }] } }]);
  const axis = makeAxis(m);
  for (const u of [0, 1, 960, BAR, BAR + 1, 50000]) {
    assert.ok(Math.abs(axis.toFrames(u) - ticksToFrames(m, u)) <= 0.51, `${u}`);
    assert.ok(Math.abs(axis.fromFrames(axis.toFrames(u)) - u) < 1e-6);
  }
});

test("the ruler counts bars over a change of meter and never draws lines too close", () => {
  const m = run(emptyModel(), [{ op: "song.update", set: { meter: [{ at: 0, num: 4, den: 4 }, { at: BAR * 2, num: 3, den: 4 }] } }]);
  const axis = makeAxis(m);
  const near = rulerLines(m, axis, 0, BAR * 4, 0.05);
  assert.deepEqual(near.filter((l) => l.level === 0).map((l) => [l.u, l.label]), [[0, "1"], [BAR, "2"], [BAR * 2, "3"], [BAR * 2 + 2880, "4"], [BAR * 2 + 5760, "5"]]);
  for (const zoom of [0.0005, 0.003, 0.02, 0.3, 4]) {
    const lines = rulerLines(m, axis, 0, 1200 / zoom, zoom);
    assert.ok(lines.length > 3 && lines.length < 200, `${zoom}: ${lines.length}`);
    const gaps = lines.slice(1).map((l, i) => (l.u - lines[i].u) * zoom);
    assert.ok(gaps.filter((g) => g < 10).length <= 1, `${zoom}`);
  }
  assert.equal(finestStep(m, axis, 0, 0.05), 240);
  assert.equal(gridAt(m, axis, BAR * 2 + 2900, 2880), BAR * 2 + 2880);
  const speech = emptyModel({ start: "speech" });
  assert.deepEqual(rulerLines(speech, makeAxis(speech), 0, 48000 * 20, 0.0005).filter((l) => l.label).map((l) => l.label), ["0:00", "0:05", "0:10", "0:15", "0:20"]);
});

test("snapping takes the nearest point in reach, and zooming keeps the place under the pointer", () => {
  assert.deepEqual(snap(100, [90, 104, 200], 8), { u: 104, hit: 104 });
  assert.deepEqual(snap(100, [90], 8), { u: 100, hit: null });
  const v = zoomAt({ zoom: 0.1, scroll: 300 }, 0.4, 100);
  assert.equal((100 + v.scroll) / v.zoom, (100 + 300) / 0.1);
});

test("peaks give the true extremes of any range, for silence and for damaged samples too", () => {
  const x = Float32Array.from({ length: 100000 }, (_, i) => Math.sin(i / 50) * (i / 100000));
  x[77777] = -1;
  const p = buildPeaks([x, new Float32Array(100000)]);
  assert.deepEqual(peakRange(p, 77000, 78000)[0], -1);
  assert.ok(peakRange(p, 0, 100000)[1] > 0.99);
  assert.ok(peakRange(p, 0, 200)[1] < 0.01);
  assert.deepEqual(peakRange(p, 100000, 200000), [0, 0]);
  assert.deepEqual(peakRange(buildPeaks([Float32Array.of(NaN, Infinity)]), 0, 2), [0, 0]);
  assert.deepEqual(peakRange(buildPeaks([]), 0, 10), [0, 0]);
});

test("moving keeps distances, stops at the start, changes tracks where the clip fits, and copies", () => {
  const m = starterModel("song");
  const axis = makeAxis(m);
  const a = run(m, E.moveOps(m, axis, ["c1", "c2"], 960));
  assert.deepEqual([a.clips.c1.at, a.clips.c2.at], [960, 960]);
  assert.deepEqual(E.moveOps(m, axis, ["c1"], -500), []);
  assert.equal(run(m, E.moveOps(m, axis, ["c1"], 0, { rows: 1 })).clips.c1.track, "t2");
  assert.deepEqual(E.moveOps(m, axis, ["c4"], 0, { rows: 1 }), []);
  const c = run(m, E.moveOps(m, axis, ["c1"], BAR * 8, { copy: true }));
  assert.equal(Object.keys(c.clips).length, 5);
  assert.equal(c.clips.c1.at, 0);
  const s = audio();
  assert.deepEqual(E.moveOps(s, makeAxis(s), ["c1"], 0, { rows: 2 }), []); // a recording does not fit on an instrument
});

test("recordings that overlap after a move fade into each other", () => {
  for (const start of ["song", "speech"]) {
    const m = audio(start);
    const axis = makeAxis(m);
    const half = axis.fromFrames(24000);
    const n = run(m, E.moveOps(m, axis, ["c2"], -half));
    const [a, b] = [clipSpan(n, n.clips.c1), clipSpan(n, n.clips.c2)];
    assert.equal(a.end - b.start, 24000, start);
    assert.deepEqual([n.clips.c1.fade, n.clips.c2.fade], [[0, 12000], [12000, 0]]);
  }
});

test("trimming moves an edge, never past the file or the other edge, and the sound stays in place", () => {
  const m = audio();
  const axis = makeAxis(m);
  const b = run(m, E.trimOps(m, axis, ["c1"], "end", 1e9));
  assert.equal(b.clips.c1.in + b.clips.c1.frames, 240000);
  const a = run(m, E.trimOps(m, axis, ["c2"], "start", 960));
  assert.deepEqual([a.clips.c2.at, a.clips.c2.in, a.clips.c2.frames], [BAR + 960, 96000 + 12000, 36000]);
  assert.ok(run(m, E.trimOps(m, axis, ["c2"], "start", 1e9)).clips.c2.frames >= 230);
  assert.deepEqual(E.trimOps(m, axis, ["c1"], "start", -5000), []);
  const p = starterModel("song");
  const longer = run(p, E.trimOps(p, makeAxis(p), ["c1"], "end", BAR));
  assert.equal(compilePlan(longer).notes.filter((n) => n.node === 0).length, (compilePlan(p).notes.filter((n) => n.node === 0).length / 8) * 9);
});

test("fades stay inside the clip, splitting cuts what lies under the playhead, touching clips can be crossfaded", () => {
  const m = audio();
  const axis = makeAxis(m);
  const f = run(m, E.fadeOps(m, axis, "c1", 0, 960));
  assert.deepEqual(f.clips.c1.fade, [12000, 0]);
  assert.deepEqual(run(f, E.fadeOps(f, axis, "c1", 1, 1e9)).clips.c1.fade, [12000, 36000]);
  assert.deepEqual(E.splitOps(m, axis, ["c1", "c2"], 960), [{ op: "clip.split", id: "c1", at: 960 }]);
  assert.deepEqual(E.splitOps(m, axis, ["c1"], BAR), []);
  const x = run(m, E.crossfadeOps(m, ["c2", "c1"], 0.1));
  const [a, b] = [clipSpan(x, x.clips.c1), clipSpan(x, x.clips.c2)];
  assert.ok(Math.abs(a.end - b.start - 4800) <= 60, `${a.end - b.start}`);
  assert.ok(x.clips.c1.fade[1] > 2300 && x.clips.c2.fade[0] > 2300);
  assert.deepEqual(E.crossfadeOps(m, ["c1"]), []);
});

test("points of a curve are added, moved and removed", () => {
  let m = starterModel("song");
  m = run(m, E.pointOps(m, "t1/gain", null, [960, -6]));
  m = run(m, E.pointOps(m, "t1/gain", 960, [1920, -3]));
  assert.deepEqual(m.curves["t1/gain"], [[1920, -3]]);
  m = run(m, E.shiftCurve(m, "t1/gain", -2, (v) => Math.max(-4, v)));
  assert.deepEqual(m.curves["t1/gain"], [[1920, -4]]);
  assert.equal(run(m, E.pointOps(m, "t1/gain", 1920, null)).curves["t1/gain"], undefined);
});
