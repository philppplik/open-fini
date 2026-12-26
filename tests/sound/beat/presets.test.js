// The kits and patterns that come along: complete, playable, and never too loud. Rendered with the shipped engine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import catalog from "../../../app/src/platform/sound/catalog.js";
import { renderPlan } from "../../../app/src/platform/sound/render.js";
import { applyAll } from "../../../app/src/engine/sound/ops.js";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";
import { validate } from "../../../app/src/engine/sound/validate.js";
import { songFrom } from "../../../app/src/engine/sound/song-form.js";
import { trackClips } from "../../../app/src/engine/sound/model.js";
import { KITS, PATTERNS, STYLES, beatSong, kitById, kitOps, patternOps } from "../../../app/src/sound/presets/index.js";

const code = readFileSync(new URL("../../../app/vendor/engines/of-sound.wasm", import.meta.url));
const peak = ({ channels }) => channels.reduce((m, c) => c.reduce((n, v) => Math.max(n, Math.abs(v)), m), 0);
const dB = (x) => 20 * Math.log10(x);

test("ten kits with sixteen pads each, only with sounds and controls the engine knows", () => {
  assert.equal(KITS.length, 10);
  assert.equal(new Set(KITS.map((k) => k.id)).size, 10);
  const text = JSON.stringify(catalog);
  for (const kit of KITS) {
    assert.deepEqual(Object.keys(kit.pads).map(Number), Array.from({ length: 16 }, (_, i) => 36 + i), kit.id);
    for (const [n, pad] of Object.entries(kit.pads)) {
      assert.ok(text.includes(`"${pad.voice}"`), `${kit.id}/${n}: ${pad.voice}`);
      for (const p of Object.keys(pad.params || {})) assert.ok(text.includes(`"id":"${p}"`), `${kit.id}/${n}: ${p}`);
    }
    assert.equal(kit.pads[42].choke, kit.pads[46].choke, `${kit.id}: the closed hat stops the open one`);
  }
});

test("sixty different patterns in ten styles; each is a valid song with its kit", () => {
  assert.equal(PATTERNS.length, 60);
  assert.equal(new Set(PATTERNS.map((p) => p.id)).size, 60);
  assert.equal(new Set(PATTERNS.map((p) => JSON.stringify(p.pattern.lanes))).size, 60);
  for (const s of STYLES) assert.equal(PATTERNS.filter((p) => p.style === s.id).length, 6, s.id);
  for (const p of PATTERNS) {
    assert.ok(kitById(p.kit), p.id);
    assert.deepEqual(validate(beatSong({ kit: kitById(p.kit), preset: p })), [], p.id);
    assert.equal(p.pattern.len % 3840, 0, `${p.id} is whole bars`);
  }
});

test("choosing a kit keeps the beat and what is muted; choosing a pattern keeps the kit", () => {
  const m = beatSong({ seed: 1 });
  m.instruments.i1.pads[42].mute = true;
  const a = applyAll(m, kitOps(m, "t1", KITS[4])).model;
  const inst = a.instruments[a.tracks.t1.inst];
  assert.equal(inst.preset, `kits/${KITS[4].id}`);
  assert.equal(inst.pads[42].mute, true);
  assert.equal(a.patterns.p1, m.patterns.p1);
  const shuffle = PATTERNS.find((p) => p.pattern.step === 320);
  const b = applyAll(a, patternOps(a, "p1", shuffle, { tempo: true })).model;
  assert.equal(b.tempo[0].bpm, shuffle.bpm);
  const c = applyAll(b, patternOps(b, "p1", PATTERNS.find((p) => !p.pattern.step && !p.pattern.humanize))).model;
  assert.equal(c.patterns.p1.step, undefined, "nothing of the pattern before stays");
  assert.equal(c.patterns.p1.humanize, undefined);
});

test("every pad of every kit sounds, and no pattern clips before the limiter", async () => {
  for (const kit of KITS) {
    const m = beatSong({ kit });
    m.patterns.p1 = { len: 3840 * 4, lanes: Object.fromEntries(Object.keys(kit.pads).map((n, i) => [n, [[i * 960, 127]]])) };
    m.tempo = [{ at: 0, bpm: 60 }];
    m.effects.f1.on = false;
    const { channels: [l, r] } = await renderPlan(code, compilePlan(m), { from: 0, to: 48000 * 16 });
    for (let i = 0; i < 16; i++) {
      const top = peak({ channels: [l.subarray(i * 48000, (i + 1) * 48000), r.subarray(i * 48000, (i + 1) * 48000)] });
      assert.ok(dB(top) > -24 && dB(top) < -1, `${kit.id}, pad ${i + 1}: ${dB(top).toFixed(1)} dB`);
    }
  }
  for (const preset of PATTERNS) {
    const m = beatSong({ kit: kitById(preset.kit), preset });
    m.effects.f1.on = false;
    const top = peak(await renderPlan(code, compilePlan(m), { from: 0, to: Math.min(compilePlan(m).length, 48000 * 8) }));
    assert.ok(top > 0.2 && dB(top) < -0.9, `${preset.id}: ${dB(top).toFixed(1)} dB`);
  }
});

test("a song from a beat: six parts without gaps, the beat itself stays, and it does not clip", async () => {
  for (const preset of PATTERNS) {
    const m = beatSong({ kit: kitById(preset.kit), preset });
    const { ops, bars } = songFrom(m, "t1", { seed: 9, names: { verse: "Strophe" } });
    const { model } = applyAll(m, ops);
    assert.deepEqual(validate(model), [], preset.id);
    assert.equal(bars, 40, preset.id);
    const parts = Object.values(model.sections).sort((a, b) => a.at - b.at);
    assert.deepEqual(parts.map((s) => s.name), ["Intro", "Strophe", "Chorus", "Strophe", "Chorus", "End"]);
    let at = 0;
    for (const c of trackClips(model, "t1")) assert.equal(c.at, at, preset.id), (at += c.len);
    assert.equal(at, 40 * 3840);
    assert.equal(model.patterns.p1, m.patterns.p1);
    for (const p of Object.values(model.patterns)) assert.ok(Object.keys(p.lanes).length, `${preset.id}: ${p.name} is not empty`);
    assert.deepEqual(songFrom(m, "t1", { seed: 9 }).ops, songFrom(m, "t1", { seed: 9 }).ops);
  }
  const loud = beatSong({ kit: kitById("night"), preset: PATTERNS.find((p) => p.id === "trap/side-road") });
  const song = applyAll(loud, songFrom(loud, "t1", { seed: 3 }).ops).model;
  const plan = compilePlan(song);
  assert.ok(dB(peak(await renderPlan(code, plan, { from: Math.round(plan.length * 0.3), to: Math.round(plan.length * 0.42) }))) <= -0.9);
});

test("two patterns become verse and chorus, and other instruments play in both", () => {
  let m = beatSong({ seed: 2 });
  m = applyAll(m, [
    { op: "pattern.create", id: "p2", fields: { name: "B", len: 3840, lanes: { 36: [[0, 100]] } } },
    { op: "clip.create", id: "c2", track: "t1", type: "pattern", fields: { at: 15360, len: 15360, pattern: "p2" } },
    { op: "track.create", type: "pattern", id: "t2" },
    { op: "pattern.create", id: "p3", fields: { len: 7680, lanes: { 48: [[0, 90, { len: 960 }]] } } },
    { op: "clip.create", id: "c3", track: "t2", type: "pattern", fields: { at: 0, len: 7680, pattern: "p3" } },
    { op: "section.create", fields: { name: "Old", at: 0, len: 960 } },
  ]).model;
  const { model } = applyAll(m, songFrom(m, "t1").ops);
  const at = (bar) => trackClips(model, "t1").find((c) => c.at === bar * 3840)?.pattern;
  assert.equal(at(4), "p1");
  assert.equal(at(12), "p2");
  assert.equal(Object.keys(model.sections).length, 6);
  assert.deepEqual(trackClips(model, "t2").map((c) => c.at / 3840), Array.from({ length: 16 }, (_, i) => 4 + i * 2));
  assert.deepEqual(songFrom({ ...m, clips: {} }, "t1"), { ops: [], bars: 0 });
});
