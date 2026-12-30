import test from "node:test";
import assert from "node:assert/strict";
import { previewSong } from "../../../app/src/sound/beat/preview.js";
import { KITS, PATTERNS, beatSong, instrumentOf } from "../../../app/src/sound/presets/index.js";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";
import { validate } from "../../../app/src/engine/sound/validate.js";

const errors = (m) => validate(m).filter((p) => p.severity === "error");

test("a pattern is heard with the kit and in the tempo of the song", () => {
  const song = { ...beatSong({ kit: KITS[3] }), tempo: [{ at: 0, bpm: 77 }] };
  const m = previewSong(song, { pattern: PATTERNS[20] }, { instrument: song.instruments.i1, now: null });
  assert.equal(m.tempo[0].bpm, 77);
  assert.equal(m.instruments.i1, song.instruments.i1);
  assert.deepEqual(m.patterns.p1.lanes, PATTERNS[20].pattern.lanes);
  assert.deepEqual(errors(m), []);
  assert.ok(compilePlan(m).notes.length > 0);
});

test("a kit is heard with the pattern of the song", () => {
  const song = beatSong({ preset: PATTERNS[5] });
  const m = previewSong(song, { kit: KITS[2] }, { instrument: song.instruments.i1, now: { id: "p1", ...song.patterns.p1 } });
  assert.deepEqual(m.instruments.i1.pads, instrumentOf(KITS[2]).pads);
  assert.deepEqual(m.patterns.p1, song.patterns.p1);
  assert.deepEqual(errors(m), []);
});
