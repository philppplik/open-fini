// What Sound Studio brings along: ten drum kits and sixty patterns (docs/concepts/sound-studio.md §8). Data only, no
// recordings. Loaded with the studio; pure, so the command line and the assistant can use it as well.
//
//   KITS, PATTERNS, STYLES                                     kitById(id) / patternById(id)
//   instrumentOf(kit, tr?) → fields of an instrument            patternFields(preset, name) → fields of a pattern
//   kitOps(model, track, kit, tr?) → operations                 the track plays this kit; its pattern stays
//   patternOps(model, id, preset, { tempo?, name? }) → operations     the pattern plays this rhythm
//   beatSong({ title, seed, kit?, preset?, tr?, names? }) → model     what *New ▸ Beat* opens
// `tr` translates the English names (i18n ▸ t).
import { keyBetween } from "../../collab/fractional.js";
import { defaultsOf, emptyModel } from "../../engine/sound/model.js";
import KITS from "./kits/index.js";
import PATTERNS, { STYLES } from "./patterns/index.js";

export { KITS, PATTERNS, STYLES };
export const kitById = (id) => KITS.find((k) => k.id === id) || null;
export const patternById = (id) => PATTERNS.find((p) => p.id === id) || null;

const same = (x) => x;
const copy = (v) => JSON.parse(JSON.stringify(v));

export const kitPreset = (kit) => `kits/${kit.id}`;
export const instrumentOf = (kit, tr = same) => ({ type: "drums", name: tr(kit.name), preset: kitPreset(kit), params: {}, pads: Object.fromEntries(Object.entries(kit.pads).map(([n, p]) => [n, copy({ ...p, name: tr(p.name) })])) });
export const patternFields = (preset, name) => ({ name, ...copy(preset.pattern) });

/** The new kit takes the place of the old one; what was muted stays muted. */
export function kitOps(model, track, kit, tr = same) {
  const old = model.instruments[model.tracks[track].inst];
  const fields = instrumentOf(kit, tr);
  for (const [n, pad] of Object.entries(old?.pads || {})) if (pad.mute && fields.pads[n]) fields.pads[n].mute = true;
  return [{ op: "instrument.create", track, fields }];
}

export function patternOps(model, id, preset, { tempo = false, name = null } = {}) {
  const { len, lanes, ...rest } = copy(preset.pattern);
  const unset = ["step", "swing", "humanize"].filter((k) => rest[k] === undefined && model.patterns[id][k] !== undefined);
  return [
    { op: "pattern.update", id, set: { len, lanes, ...rest, ...(name && { name }) }, ...(unset.length && { unset }) },
    ...(tempo ? [{ op: "song.update", set: { tempo: [{ at: 0, bpm: preset.bpm }] } }] : []),
  ];
}

/** Bars a beat plays before it starts again: whole patterns, at least four bars. */
export const beatLength = (len, bar = 3840) => Math.ceil((4 * bar) / len) * len;

export function beatSong({ title = "", seed = 1, kit = KITS[1], preset = PATTERNS[0], tr = same, names = {} } = {}) {
  const m = emptyModel({ title, start: "beat", seed });
  m.tempo = [{ at: 0, bpm: preset.bpm }];
  m.swing = preset.pattern.swing;
  m.instruments.i1 = instrumentOf(kit, tr);
  m.patterns.p1 = patternFields(preset, names.pattern || "A");
  m.tracks.t1 = { ...defaultsOf("track", "pattern"), name: names.track || "Drums", ord: keyBetween(null, null), inst: "i1" };
  // a limiter at the end, so more drums and more tracks never clip; it leaves a beat below its ceiling as it is
  m.effects.f1 = { type: "limiter", on: true, params: { ceiling: -1 } };
  m.tracks.master = { ...m.tracks.master, fx: ["f1"] };
  m.clips.c1 = { ...defaultsOf("clip", "pattern"), track: "t1", len: beatLength(preset.pattern.len), pattern: "p1" };
  return m;
}
