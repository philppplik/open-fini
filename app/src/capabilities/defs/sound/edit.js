// The changes of the Sound capabilities. Each one plans its operations on a copy: plan(w, input) → { plan, result, select? }.
import { t } from "../../../i18n/index.js";
import { PLACES } from "../../../sound/presets/kits/kit.js";
import { KITS, kitById, kitOps, patternById, patternFields } from "../../../sound/presets/index.js";
import { clipSpan } from "../../../engine/sound/validate.js";
import { MASTER } from "../../../engine/sound/model.js";
import { framesToTicks, PPQ, STEP } from "../../../engine/sound/time.js";
import { bad, barAt, clipsOf, instrumentFor, lengthAt, noteOf, patternOf, Plan, plural, quoted, round, ticksAt, trackOf, tracksOf } from "./song.js";

const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const kitOf = (id, path = "kit") => kitById(id) || bad(path, `there is no kit “${id}”`, { candidates: KITS.map((k) => ({ ref: k.id, name: k.name })) });
const presetOf = (id) => patternById(id) || bad("rhythm", `there is no rhythm “${id}”. sound_describe with library "patterns" lists them.`);

export function song(w, a) {
  const plan = new Plan(w);
  const set = given({ title: a.title, swing: a.swing });
  if (a.tempo !== undefined) set.tempo = [{ at: 0, bpm: a.tempo }];
  if (a.meter !== undefined) {
    const [, num, den] = /^(\d+)\/(\d+)$/.exec(a.meter) || bad("meter", "write it like 4/4 or 6/8");
    set.meter = [{ at: 0, num: Number(num), den: Number(den) }];
  }
  if (a.key !== undefined) {
    const [, root, scale] = /^([A-G][#b]?) ?([a-z][a-z -]*)?$/.exec(a.key) || bad("key", "write it like “A minor” or “F# dorian”");
    set.key = { root, scale: (scale || "major").trim().replace(/ /g, "-") };
  }
  if (Object.keys(set).length) plan.do({ op: "song.update", set });
  if (a.sections) {
    const old = Object.keys(plan.model.sections);
    if (old.length) plan.do({ op: "section.delete", ids: old });
    let next = 1;
    a.sections.forEach((s, i) => {
      const at = ticksAt(plan.model, s.bar ?? next);
      const len = lengthAt(plan.model, at, s.bars);
      plan.do({ op: "section.create", fields: given({ name: s.name, at, len, color: s.color }) }, `sections[${i}]`);
      next = (s.bar ?? next) + s.bars;
    });
  }
  if (!plan.ops.length) bad("title", "nothing to change was named");
  return { plan, result: { summary: "Changed the song." } };
}

const look = (a) => given({ name: a.name, gain: a.volume, pan: a.pan, mute: a.mute });

export function trackCreate(w, a) {
  const plan = new Plan(w);
  if (a.kit && a.type !== "drums") bad("kit", "only a drum track plays a kit");
  const type = a.type === "drums" || a.type === "synth" ? "pattern" : a.type;
  const [id] = plan.do({ op: "track.create", type, fields: { name: { drums: t("Drums"), synth: t("Instrument"), audio: t("Audio"), bus: t("Bus") }[a.type], ...look(a) } });
  if (a.type === "drums") for (const op of kitOps(plan.model, id, kitOf(a.kit || "studio"), t)) plan.do(op);
  return { plan, select: { tracks: [id] }, result: { summary: `Added the track ${quoted(plan.model.tracks[id])}.`, track: id } };
}

export function trackUpdate(w, a) {
  const plan = new Plan(w);
  const list = tracksOf(w, w.model, a.tracks, "tracks");
  const set = look(a);
  if (!Object.keys(set).length && !a.kit) bad("volume", "nothing to change was named");
  for (const x of list) {
    if (Object.keys(set).length) plan.do({ op: "track.update", id: x.id, set }, x.name);
    if (a.kit) {
      if (w.model.instruments[x.inst]?.type !== "drums") bad("kit", `${quoted(x)} is not a drum track`);
      for (const op of kitOps(plan.model, x.id, kitOf(a.kit), t)) plan.do(op);
    }
  }
  return { plan, result: { summary: `Changed ${plural(list.length, "track")}.`, tracks: list.map((x) => x.id) } };
}

export function trackDelete(w, a) {
  const plan = new Plan(w);
  const list = tracksOf(w, w.model, a.tracks, "tracks");
  if (list.some((x) => x.id === MASTER)) bad("tracks", "the master track cannot be deleted");
  plan.do({ op: "track.delete", ids: list.map((x) => x.id) });
  return { plan, result: { summary: `Deleted ${plural(list.length, "track")} with their clips.`, deleted: list.length } };
}

const startOf = (model, c) => (c.unit === "frame" ? framesToTicks(model, c.at) : c.at);
const endOf = (model, c) => framesToTicks(model, clipSpan(model, c).end);

export function clipCreate(w, a) {
  const plan = new Plan(w);
  const track = trackOf(w.model, a.track, "track");
  if (track.type !== "pattern") bad("track", `${quoted(track)} plays recordings. A person puts them there by dropping a sound file`);
  if (a.pattern !== undefined && a.rhythm !== undefined) bad("rhythm", "use either pattern or rhythm");
  const at = ticksAt(w.model, a.bar);
  let id;
  if (a.pattern !== undefined) id = patternOf(w.model, a.pattern, "pattern").id;
  else {
    const preset = a.rhythm === undefined ? null : presetOf(a.rhythm);
    if (preset && w.model.instruments[track.inst]?.type !== "drums") bad("rhythm", `${quoted(track)} is not a drum track`);
    [id] = plan.do({ op: "pattern.create", fields: preset ? patternFields(preset, a.name || t(preset.name)) : { name: a.name || track.name, len: lengthAt(w.model, at, 1), lanes: {} } });
  }
  const len = a.bars === undefined ? plan.model.patterns[id].len : lengthAt(w.model, at, a.bars);
  const [clip] = plan.do({ op: "clip.create", track: track.id, type: "pattern", fields: given({ at, len, pattern: id, name: a.name }) });
  return { plan, select: { clips: [clip], tracks: [track.id] }, result: { summary: `Added a clip to ${quoted(track)}, bar ${barAt(w.model, at)} up to ${barAt(w.model, at + len)}.`, clips: [clip], pattern: id } };
}

export function clipUpdate(w, a) {
  const plan = new Plan(w);
  const clips = clipsOf(w, w.model, a.clips, "clips");
  const first = Math.min(...clips.map((c) => startOf(w.model, c)));
  const by = a.bar === undefined ? 0 : ticksAt(w.model, a.bar) - first;
  const track = a.track === undefined ? undefined : trackOf(w.model, a.track, "track").id;
  for (const c of clips) {
    // one at a time: recordings count in samples, patterns in ticks
    const at = c.unit === "frame" ? undefined : c.at + by;
    if (by && at === undefined) bad("clips", `${quoted(c)} is a voice recording; a person moves it on the timeline`);
    if (by || track !== undefined) plan.do({ op: "clip.move", ids: [c.id], ...(by && { at }), ...(track !== undefined && { track }) }, c.id);
    if (a.bars !== undefined) {
      const start = at ?? c.at;
      if (c.type !== "pattern") bad("bars", `${quoted(c)} is a recording; its length comes from the file`);
      plan.do({ op: "clip.trim", id: c.id, end: start + lengthAt(w.model, start, a.bars) }, c.id);
    }
    const set = given({ name: a.name, gain: a.volume, mute: a.mute, transpose: a.transpose });
    if (Object.keys(set).length) plan.do({ op: "clip.update", id: c.id, set }, c.id);
  }
  return { plan, select: { clips: clips.map((c) => c.id) }, result: { summary: `Changed ${plural(clips.length, "clip")}.`, clips: clips.map((c) => c.id) } };
}

export function clipDuplicate(w, a) {
  const plan = new Plan(w);
  const clips = clipsOf(w, w.model, a.clips, "clips");
  if (clips.some((c) => c.unit === "frame")) bad("clips", "voice recordings are copied by a person on the timeline");
  const from = Math.min(...clips.map((c) => c.at));
  const to = Math.max(...clips.map((c) => endOf(w.model, c)));
  const first = a.bar === undefined ? to : ticksAt(w.model, a.bar);
  const made = [];
  for (let i = 0; i < a.count; i++)
    for (const { id: _id, track, type, ...fields } of clips) made.push(...plan.do({ op: "clip.create", track, type, fields: { ...fields, at: fields.at + first - from + i * (to - from) } }));
  return { plan, result: { summary: `Added ${plural(made.length, "clip")}, the last one ends at bar ${barAt(w.model, first + a.count * (to - from))}. They play the same patterns: a change is heard in all of them.`, clips: made } };
}

export function clipDelete(w, a) {
  const plan = new Plan(w);
  const clips = clipsOf(w, w.model, a.clips, "clips");
  plan.do({ op: "clip.delete", ids: clips.map((c) => c.id) });
  return { plan, result: { summary: `Deleted ${plural(clips.length, "clip")}.`, deleted: clips.length } };
}

const VELOCITY = { X: 118, x: 96, o: 60, 2: 88, 3: 90, 4: 92 };

function rowNote(inst, ref) {
  const pads = Object.entries(inst?.pads || {});
  const hit = pads.find(([, p]) => p.name?.toLowerCase() === ref.toLowerCase()) || pads.find(([, p]) => p.voice === ref.toLowerCase());
  // the kit speaks the language of the person; the English names always work
  const place = Object.values(PLACES).find(([n, name]) => name.toLowerCase() === ref.toLowerCase() && inst?.pads?.[n]);
  return hit ? Number(hit[0]) : place ? place[0] : noteOf(ref) ?? bad(`steps.${ref}`, "this is neither a sound of this kit nor a note like C3", { candidates: pads.map(([n, p]) => ({ ref: p.name || n })) });
}

export function notes(w, a) {
  const plan = new Plan(w);
  const p = patternOf(w.model, a.pattern, "pattern");
  const inst = instrumentFor(w.model, p.id);
  if (!a.steps && !a.notes && !a.clear && !a.rhythm && a.beats === undefined) bad("steps", "write steps for drums or notes for melodies and chords");
  const preset = a.rhythm === undefined ? null : presetOf(a.rhythm);
  if (preset && inst && inst.type !== "drums") bad("rhythm", "only drum patterns play a built-in rhythm");
  const start = preset ? patternFields(preset, p.name) : p;
  const step = a.grid ? (PPQ * 4) / a.grid : start.step || STEP;
  const lanes = a.clear ? {} : { ...start.lanes };
  const rows = Object.entries(a.steps || {}).map(([ref, text]) => {
    const marks = [...text.replace(/[\s|]/g, "")];
    const wrong = marks.find((c) => !VELOCITY[c] && c !== "." && c !== "-");
    if (wrong) bad(`steps.${ref}`, `“${wrong}” is no step. Use X loud, x normal, o soft, 2 3 4 for rolls and . for silence`);
    return [rowNote(inst, ref), marks];
  });
  if (a.notes && !a.add) for (const k of Object.keys(lanes)) delete lanes[k];
  const played = (a.notes || []).map((n, i) => {
    const [ref, beat, beats = 1, velocity = 96] = n;
    const note = noteOf(ref) ?? bad(`notes[${i}]`, `“${ref}” is not a note. Write it like C4 or F#3`);
    if (![beat, beats, velocity].every(Number.isFinite) || beat < 1 || beats <= 0) bad(`notes[${i}]`, "write [note, beat, beats, velocity]; beats count from 1");
    return [note, Math.round((beat - 1) * PPQ), Math.max(1, Math.round(beats * PPQ)), Math.round(velocity)];
  });
  const need = Math.max(...rows.map(([, m]) => m.length * step), ...played.map(([, at]) => at + 1), 0);
  let len = a.beats === undefined ? start.len : Math.round(a.beats * PPQ);
  if (need > len) {
    if (a.beats !== undefined) bad("beats", `the notes need ${round(need / PPQ, 2)} beats`);
    const bar = lengthAt(w.model, 0, 1);
    len = Math.ceil(need / bar) * bar;
    plan.note(`The pattern is now ${round(len / PPQ)} beats long. Clips that are shorter play only its beginning: change them with sound_clip.`);
  }
  for (const [note, marks] of rows) {
    const hits = [];
    // a short row repeats until the end of the pattern
    if (marks.length) for (let i = 0; i * step < len; i++) if (VELOCITY[marks[i % marks.length]]) hits.push([i * step, VELOCITY[marks[i % marks.length]], ...(/\d/.test(marks[i % marks.length]) ? [{ repeats: Number(marks[i % marks.length]) }] : [])]);
    if (hits.length) lanes[note] = hits;
    else delete lanes[note];
  }
  for (const [note, at, long, velocity] of played) lanes[note] = [...(lanes[note] || []).filter((h) => h[0] !== at), [at, velocity, { len: long }]].sort((x, y) => x[0] - y[0]);
  plan.do({ op: "pattern.update", id: p.id, set: given({ len, lanes, step: a.grid ? step : start.step, swing: start.swing, humanize: start.humanize }) });
  const uses = Object.values(w.model.clips).filter((c) => c.pattern === p.id).length;
  return { plan, result: { summary: `Wrote ${plural(Object.values(lanes).reduce((n, l) => n + l.length, 0), "note")} into ${quoted(p)}, heard in ${plural(uses, "clip")}.`, pattern: p.id } };
}
