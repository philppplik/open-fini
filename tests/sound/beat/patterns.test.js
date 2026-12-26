// The step grid as operations: every change goes through ops.js, keeps what it does not name and can be undone (SO-A3).
import test from "node:test";
import assert from "node:assert/strict";
import { apply, applyAll } from "../../../app/src/engine/sound/ops.js";
import { compilePlan, swung } from "../../../app/src/engine/sound/plan.js";
import { ticksToFrames } from "../../../app/src/engine/sound/time.js";
import { validate } from "../../../app/src/engine/sound/validate.js";
import { cells, euclid, fill, fillRow, nextRepeat, paintCells, recordHits, repeatRow, resize, rolesOf, roleOf, rowsOf, setCell, setGrid, shiftRow, soloRows, stepsOf, unswung, vary } from "../../../app/src/engine/sound/patterns.js";
import { PATTERNS, beatSong, kitById } from "../../../app/src/sound/presets/index.js";

const song = () => beatSong({ seed: 5 });
const steps = (m, note, id = "p1") => [...cells(m.patterns[id], note).keys()];
/** Applies operations, checks the result and that undo gives the same song. */
function run(m, ops) {
  const r = applyAll(m, ops);
  assert.deepEqual(validate(r.model), []);
  assert.deepEqual(apply(r.model, r.inverse).model, m);
  return r.model;
}

test("a cell is set, changed and cleared; other cells and values stay", () => {
  const m = song();
  let n = run(m, setCell(m.patterns.p1, "p1", 36, 3, { velocity: 200, extras: { chance: 0.5, repeats: 1 } }));
  assert.deepEqual(cells(n.patterns.p1, 36).get(3), [720, 127, { chance: 0.5 }], "loudness is limited, a roll of one is no roll");
  n = run(n, setCell(n.patterns.p1, "p1", 36, 3, { extras: { repeats: 4 } }));
  assert.deepEqual(cells(n.patterns.p1, 36).get(3), [720, 127, { chance: 0.5, repeats: 4 }]);
  n = run(n, setCell(n.patterns.p1, "p1", 36, 3, { extras: { chance: 1, repeats: 1 } }));
  assert.deepEqual(cells(n.patterns.p1, 36).get(3), [720, 127], "values that change nothing are not stored");
  n = run(n, setCell(n.patterns.p1, "p1", 36, 3, null));
  assert.deepEqual(n.patterns.p1.lanes, m.patterns.p1.lanes);
});

test("a hit beside the grid belongs to its cell and is not moved", () => {
  let m = song();
  m = run(m, [{ op: "pattern.lane", id: "p1", note: 36, hits: [[250, 80], [500, 90]] }]);
  assert.deepEqual(steps(m, 36), [1, 2]);
  m = run(m, setCell(m.patterns.p1, "p1", 36, 1, { velocity: 100 }));
  assert.deepEqual(m.patterns.p1.lanes[36], [[250, 100], [500, 90]]);
});

test("a row that repeats every five steps is written to the end, and so is a change in it", () => {
  let m = song();
  m = run(m, [{ op: "pattern.lane", id: "p1", note: 50, hits: [[0, 90], [2400, 90]] }]);
  m = run(m, repeatRow(m.patterns.p1, "p1", 50, 5));
  assert.deepEqual(steps(m, 50), [0, 5, 10, 15]);
  m = run(m, paintCells(m.patterns.p1, "p1", 50, { 7: { velocity: 70 }, 0: null }, { cycle: 5 }));
  assert.deepEqual(steps(m, 50), [2, 7, 12]);
});

test("rows turn, fill and spread", () => {
  let m = song();
  m = run(m, fillRow(m.patterns.p1, "p1", 44, 4));
  assert.deepEqual(steps(m, 44), [0, 4, 8, 12]);
  m = run(m, shiftRow(m.patterns.p1, "p1", 44, -1));
  assert.deepEqual(steps(m, 44), [3, 7, 11, 15]);
  assert.deepEqual(euclid(3, 8), [0, 3, 6]);
  assert.deepEqual(euclid(4, 16), [0, 4, 8, 12]);
  assert.deepEqual(euclid(0, 8), []);
  assert.equal(new Set(euclid(7, 16)).size, 7);
});

test("a longer pattern repeats the beat; a shorter one keeps what is behind its end", () => {
  const m = song();
  const long = run(m, resize(m, "p1", 32));
  assert.equal(stepsOf(long.patterns.p1), 32);
  assert.deepEqual(steps(long, 36), [...steps(m, 36), ...steps(m, 36).map((s) => s + 16)]);
  const cut = run(long, [...resize(long, "p1", 16), ...setCell(long.patterns.p1, "p1", 36, 31, { velocity: 77 })]);
  assert.deepEqual(steps(cut, 36), steps(m, 36));
  assert.deepEqual(steps(run(cut, resize(cut, "p1", 32)), 36).at(-1), 31, "it comes back");
  assert.deepEqual(setGrid({ ...long.patterns.p1, len: 15360 }, "p1", 120), [], "never more than 64 steps");
});

test("a variation and a fill keep the main beats, differ from the beat and follow the seed", () => {
  for (const preset of PATTERNS) {
    const m = beatSong({ kit: kitById(preset.kit), preset });
    const p = m.patterns.p1;
    const roles = rolesOf(m.instruments.i1, p);
    const v = run(m, vary(p, "p1", { seed: 3, roles }));
    assert.deepEqual(run(m, vary(p, "p1", { seed: 3, roles })), v, preset.id);
    assert.notDeepEqual(v.patterns.p1.lanes, p.lanes, preset.id);
    for (const n of Object.keys(p.lanes))
      if (["kick", "snare"].includes(roles[n])) for (const [tick] of p.lanes[n]) if (tick % 960 === 0) assert.ok(v.patterns.p1.lanes[n].some((h) => h[0] === tick), `${preset.id}: ${n} at ${tick}`);
    const f = run(m, fill(p, "p1", { seed: 3, roles }));
    const before = (x) => Object.values(x).flat().filter(([t]) => t < p.len - 960).length;
    assert.equal(before(f.patterns.p1.lanes), before(p.lanes), `${preset.id}: only the last beat changes`);
    assert.notDeepEqual(f.patterns.p1.lanes, p.lanes, preset.id);
  }
});

test("hits played exactly on the swung grid are written on their step, wherever the loop is", () => {
  const m = song();
  assert.equal(m.patterns.p1.swing, 0.58);
  const at = (step, turn = 0) => ticksToFrames(m, swung(step * 240, 0.58) + turn * 3840);
  const { ops, lost } = recordHits(m, "t1", [{ note: 48, velocity: 99, frame: at(3) }, { note: 48, velocity: 60, frame: at(6, 2) }, { note: 48, velocity: 80, frame: at(6, 3) }, { note: 48, velocity: 50, frame: 1e9 }]);
  assert.equal(lost, 1);
  assert.deepEqual(run(m, ops).patterns.p1.lanes[48], [[720, 99], [1440, 80]], "of two hits on one step the louder one stays");
});

test("timing: on the grid, halfway, as played; a hit just before the bar belongs to the first step", () => {
  const m = song();
  const frame = ticksToFrames(m, 960 + 60);
  const written = (strength) => recordHits(m, "t1", [{ note: 48, velocity: 90, frame }], { strength }).ops[0].add[0];
  assert.deepEqual(written(1), [48, 960, 90]);
  assert.ok(Math.abs(written(0.5)[3].shift - 30) <= 1);
  assert.ok(Math.abs(written(0)[3].shift - 60) <= 1);
  assert.equal(recordHits(m, "t1", [{ note: 48, velocity: 90, frame: ticksToFrames(m, 3840 - 50) }]).ops[0].add[0][1], 0);
  // what was played is heard where it was played
  const n = run(m, recordHits(m, "t1", [{ note: 48, velocity: 90, frame }], { strength: 0 }).ops);
  const plain = { ...n, patterns: { p1: { ...n.patterns.p1, humanize: undefined } } };
  delete plain.patterns.p1.humanize;
  const heard = compilePlan(plain).notes.find((x) => x.note === 48).at;
  assert.ok(Math.abs(heard - frame) < 60, `${heard} and ${frame}`);
});

test("swing and back; a repeated note stays on the swung grid", () => {
  for (const s of [0.5, 0.58, 0.66, 0.75]) for (let t = 0; t < 960; t += 7) assert.ok(Math.abs(unswung(swung(t, s), s) - t) < 1e-6);
  assert.equal(nextRepeat(0, 240, 0.5), 240);
  assert.equal(nextRepeat(0, 240, 0.6), 288);
  assert.equal(nextRepeat(288, 240, 0.6), 480);
});

test("solo rows silence the others in the plan and never in the song", () => {
  const m = song();
  const s = soloRows(m, { t1: [36], gone: [1] });
  const pads = compilePlan(s).nodes.find((n) => n.kind === "instrument").pads;
  assert.deepEqual(pads.filter((p) => !p.params.mute).map((p) => p.note), [36]);
  assert.equal(soloRows(m, { t1: [] }), m);
  assert.ok(!Object.values(m.instruments.i1.pads).some((p) => p.mute));
});

test("rows show every pad and every note; a kick with a long tail is a bass", () => {
  assert.deepEqual(rowsOf({ type: "drums", pads: { 36: { name: "Kick", voice: "kick" } } }, { lanes: { 60: [[0, 90]] } }).map((r) => [r.note, r.name, r.role]), [[36, "Kick", "kick"], [60, "", "perc"]]);
  assert.equal(roleOf({ voice: "kick", params: { decay: 4 } }, 36), "bass");
});
