// What several parts of the beat tools do: add drums, choose a kit or a pattern, vary, fill, and make a song.
import { t, N_ } from "../../i18n/index.js";
import { newId, own, trackClips } from "../../engine/sound/model.js";
import { barsToTicks } from "../../engine/sound/time.js";
import { fill, resize, rolesOf, vary } from "../../engine/sound/patterns.js";
import { songFrom } from "../../engine/sound/song-form.js";
import { KITS, beatLength, kitOps, kitPreset, instrumentOf, patternOps } from "../presets/index.js";
import { beatOf } from "./state.js";

const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The first free letter for a pattern, so a song reads A, A, B, A. */
export function freeName(model) {
  const used = new Set(Object.values(model.patterns).map((p) => p.name));
  return [...LETTERS].find((l) => !used.has(l)) || t("Pattern {n}", { n: Object.keys(model.patterns).length + 1 });
}

const fresh = (prefix) => newId(prefix, () => false); // ids are long enough to be free in every song

/** A new track with drums, a pattern to fill and a clip that plays it. */
export function addBeatTrack(ws, { kit = KITS[0] } = {}) {
  const beat = beatOf(ws);
  const m = ws.model();
  const [track, pattern, clip] = [fresh("t"), fresh("p"), fresh("c")];
  const done = beat.edit([
    { op: "track.create", type: "pattern", id: track, fields: { name: t("Drums") } },
    { op: "instrument.create", track, fields: instrumentOf(kit, t) },
    { op: "pattern.create", id: pattern, fields: { name: freeName(m), len: barsToTicks(m, 1), lanes: {} } },
    { op: "clip.create", id: clip, track, type: "pattern", fields: { at: 0, len: barsToTicks(m, 4), pattern } },
  ], N_("Add Drum Track"));
  if (!done.length) return null;
  ws.set({ tracks: [track], clips: [] });
  beat.set({ note: 36, bank: 0, pattern });
  return track;
}

/** The drum track to work on; adds one when the song has none or another instrument is selected. */
function drums(ws, kit) {
  const beat = beatOf(ws);
  if (beat.kit()) return beat.track();
  const m = ws.model();
  const other = Object.keys(m.tracks).find((id) => m.instruments[m.tracks[id].inst]?.type === "drums");
  if (other) return ws.set({ tracks: [other], clips: [] }), other;
  return addBeatTrack(ws, { kit });
}

export function chooseKit(ws, kit) {
  const track = drums(ws, kit);
  if (!track) return;
  const beat = beatOf(ws);
  if (beat.instrument().preset !== kitPreset(kit)) beat.edit(kitOps(ws.model(), track, kit, t), N_("Choose Kit"));
  if (!ws.transport.playing) ws.transport.start();
}

export function choosePattern(ws, preset) {
  if (!drums(ws)) return;
  const beat = beatOf(ws);
  const p = beat.pattern();
  const m = ws.model();
  if (!p) return;
  const alone = Object.keys(m.patterns).length === 1; // a beat on its own takes the tempo as well
  beat.edit([...patternOps(m, p.id, preset, { tempo: alone }), ...fitClip(ws, p.id, preset.pattern.len)], N_("Choose Pattern"));
  if (!ws.transport.playing) ws.transport.start();
}

/** While a beat is one clip, the clip holds whole turns of the pattern: the loop would stumble otherwise. */
function fitClip(ws, id, len) {
  const m = ws.model();
  const clips = trackClips(m, beatOf(ws).track());
  if (m.start !== "beat" || Object.keys(m.sections).length || clips.length !== 1 || clips[0].pattern !== id) return [];
  return [{ op: "clip.update", id: clips[0].id, set: { len: beatLength(len) } }];
}

export function setSteps(ws, steps) {
  const beat = beatOf(ws);
  const p = beat.pattern();
  const ops = resize(ws.model(), p.id, steps);
  beat.edit([...ops, ...fitClip(ws, p.id, ops[0].set.len)], N_("Change Length"));
}

const roles = (beat) => rolesOf(beat.instrument(), beat.pattern());
export function varyPattern(ws) {
  const beat = beatOf(ws);
  const p = beat.pattern();
  beat.edit(vary(p, p.id, { seed: seed(), roles: roles(beat) }), N_("Vary Pattern"));
}
export function fillPattern(ws) {
  const beat = beatOf(ws);
  const p = beat.pattern();
  beat.edit(fill(p, p.id, { seed: seed(), roles: roles(beat) }), N_("Add Fill"));
}

/** Shows a pattern of the track; while a beat turns in its loop, the loop moves to it (state.js). */
export function openPattern(ws, id) {
  const beat = beatOf(ws);
  const clip = trackClips(ws.model(), beat.track()).find((c) => c.pattern === id);
  beat.set({ pattern: id });
  ws.set({ clips: clip ? [clip.id] : [] });
}

/** A new pattern behind the last one, empty or as a copy, ready to be changed. */
export function newPattern(ws, { copy = false } = {}) {
  const beat = beatOf(ws);
  const m = ws.model();
  const old = beat.pattern();
  const clips = trackClips(m, beat.track());
  const { id, name: _name, lanes, ...rest } = old;
  const [pattern, clip] = [fresh("p"), fresh("c")];
  const done = beat.edit([
    { op: "pattern.create", id: pattern, fields: { ...rest, name: freeName(m), lanes: copy ? lanes : {} } },
    { op: "clip.create", id: clip, track: beat.track(), type: "pattern", fields: { at: Math.max(...clips.map((c) => c.at + c.len)), len: beat.clip().len, pattern } },
  ], copy ? N_("Duplicate Pattern") : N_("New Pattern"));
  if (done.length) openPattern(ws, pattern);
}

export function deletePattern(ws) {
  const beat = beatOf(ws);
  const { id } = beat.pattern();
  const clips = Object.entries(ws.model().clips).filter(([, c]) => c.pattern === id).map(([k]) => k);
  if (beat.edit([{ op: "clip.delete", ids: clips }, { op: "pattern.delete", ids: [id] }], N_("Delete Pattern")).length) ws.set({ clips: [] });
}

/** The patterns the track plays, in the order they are first heard: [{ id, name }]. */
export function patternsOf(ws) {
  const track = beatOf(ws).track();
  const m = ws.model();
  return [...new Set(trackClips(m, track).map((c) => c.pattern).filter(Boolean))].map((id) => ({ id, name: m.patterns[id].name || t("Pattern") }));
}

export async function makeSong(ws) {
  const beat = beatOf(ws);
  const track = beat.track();
  const m = ws.model();
  if (!track) return;
  const shown = beat.pattern()?.id;
  let made;
  try {
    made = songFrom(m, track, { seed: seed(), names: { intro: t("Intro"), verse: t("Verse"), chorus: t("Chorus"), end: t("End"), full: t("full"), thin: t("calm"), fill: t("fill") } });
  } catch (err) {
    return ws.app.toast(err.message, "warning", 6000);
  }
  if (!made.ops.length) return ws.app.toast(t("There is no pattern to make a song from yet."), "neutral", 4000);
  await beat.record(false, { quiet: true });
  beat.edit(made.ops, N_("Make a Song"));
  beat.set({ pattern: shown });
  ws.set({ clips: [] });
  await ws.transport.seek(0);
  ws.app.toast(t("Your song has {n} bars.", { n: made.bars }), "success", 5000, { label: t("Undo"), run: () => ws.app.run("edit.undo") });
}

export const canMakeSong = (ws) => {
  const track = beatOf(ws).track();
  return !!track && own(ws.model().tracks, track) && trackClips(ws.model(), track).length > 0;
};
