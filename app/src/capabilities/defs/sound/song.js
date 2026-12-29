// What every Sound capability works with: the open song, a plan of operations on a working copy, references to tracks,
// clips and patterns, and positions in bars. Pure; loaded with the first call (index.js holds only the definitions).
//
//   songOf(ctx) → { doc, model, ws }                 throws when no song is open or it is read-only; ws: the studio, if shown
//   new Plan(w)      do(op, path?) → ids (runs on the copy; OpErrors become readable CapabilityErrors), model, note(text)
//   commit(ctx, plan, { select })                    the plan as one undo step inside that of the runtime
//   tracksOf · clipsOf · patternOf                   references: id, name, "all", "selection"
//   ticksAt(model, bar) / barAt(model, ticks)        bars counted from 1; 2.5 is the middle of the second bar
//   noteOf("C#3" | 49) → 49      noteName(49) → "C#3"      C4 is 60
import { CapabilityError } from "../../errors.js";
import { apply, OpError } from "../../../engine/sound/ops.js";
import { MASTER, own, trackClips, trackList } from "../../../engine/sound/model.js";
import { runStep } from "../../../engine/sound/step.js";
import { barsToTicks, ticksToBars } from "../../../engine/sound/time.js";
import { openModel } from "../../../engine/sound/validate.js";

export const fail = (code, message, more) => {
  throw new CapabilityError(code, message, more);
};
export const bad = (path, message, more = {}) => fail("invalid_input", `${path}: ${message}`, { path, ...more });
export const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d || 0;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const quoted = (x) => `“${x.name || x.id}”`;

const checked = new WeakMap();
export function songOf(ctx) {
  const { doc, app } = ctx;
  if (doc.office?.kind !== "sound") fail("not_found", `“${doc.name}” is not a song.`, { hint: app ? "Create one with sound_new, or ask the person to open one." : "Create one with: ofini new sound song.ofini" });
  const model = doc.office.model;
  if (!checked.has(model)) checked.set(model, openModel(model));
  if (checked.get(model).readOnly) fail("not_allowed", "This song has problems or comes from a newer OpenFini, so it cannot be used here.");
  return { doc, model, ws: app?.soundUI?.doc === doc ? app.soundUI : null };
}

export class Plan {
  constructor(w) {
    this.w = w;
    this.model = w.model;
    this.ops = [];
    this.notes = [];
  }
  note(text) {
    if (!this.notes.includes(text)) this.notes.push(text);
  }
  do(op, path = "") {
    let r;
    try {
      r = apply(this.model, op);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      fail(e.code === "limit" ? "limit" : "invalid_input", `${path ? `${path}: ` : ""}${e.message}`, path ? { path } : {});
    }
    if (r.model === this.model) return r.ids || [];
    this.model = r.model;
    // the copy decides the ids, the song gets the same ones
    this.ops.push(/\.create$/.test(op.op) && !op.id ? { ...op, id: r.ids[0] } : op);
    return r.ids;
  }
}

export function commit(ctx, plan, { select } = {}) {
  plan.notes.forEach(ctx.warn);
  if (!plan.ops.length) return;
  runStep(plan.w.doc, plan.ops, "Edit Sound");
  if (select) ctx.after((app) => app.soundUI?.doc === plan.w.doc && app.soundUI.set(select));
}

// ------------------------------------------------------------------------------------------------ references

const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const unknown = (path, what, ref, list) => fail("not_found", `${path}: there is no ${what} “${ref}”.`, { path, candidates: list.slice(0, 12).map((x) => ({ ref: x.id, name: x.name || "" })) });
function pick(list, ref, path, what) {
  const byId = list.find((x) => x.id === ref);
  if (byId) return byId;
  const hits = list.filter((x) => x.name && same(x.name, ref));
  if (hits.length > 1) fail("ambiguous", `${path}: ${hits.length} ${what}s are called “${ref}”. Use the id.`, { path, candidates: hits.map((x) => ({ ref: x.id, name: x.name })) });
  return hits[0] || unknown(path, what, ref, list);
}

export const allTracks = (model) => [...trackList(model), { id: MASTER, ...model.tracks[MASTER] }];
export const trackOf = (model, ref, path) => pick(allTracks(model), ref, path, "track");
export function tracksOf(w, model, refs, path) {
  if (refs === "all") return trackList(model);
  const list = refs === "selection" ? w.ws?.session.tracks || [] : [refs].flat();
  if (!list.length) fail("not_found", `${path}: no track is selected.`, { path });
  return [...new Map(list.map((r) => trackOf(model, r, path)).map((t) => [t.id, t])).values()];
}

const allClips = (model) => trackList(model).flatMap((t) => trackClips(model, t.id));
/** Clips by id or name; the name of a track means all of its clips. */
export function clipsOf(w, model, refs, path) {
  const list = refs === "selection" ? w.ws?.session.clips || [] : [refs].flat();
  if (!list.length) fail("not_found", `${path}: no clip is selected.`, { path });
  const found = list.flatMap((ref) => {
    if (own(model.clips, ref)) return [ref];
    const named = allClips(model).filter((c) => c.name && same(c.name, ref));
    if (named.length) return named.map((c) => c.id);
    const track = trackList(model).find((t) => t.id === ref || same(t.name, ref));
    return track ? trackClips(model, track.id).map((c) => c.id) : unknown(path, "clip or track", ref, allClips(model));
  });
  return [...new Set(found)].map((id) => ({ id, ...model.clips[id] }));
}

export const allPatterns = (model) => Object.entries(model.patterns).map(([id, p]) => ({ id, ...p }));
/** A pattern by id or name, or the only pattern a track plays. */
export function patternOf(model, ref, path) {
  const list = allPatterns(model);
  if (!list.some((p) => p.id === ref || same(p.name || "", ref))) {
    const track = trackList(model).find((t) => t.id === ref || same(t.name, ref));
    const ids = track ? [...new Set(trackClips(model, track.id).map((c) => c.pattern).filter(Boolean))] : [];
    if (ids.length === 1) return { id: ids[0], ...model.patterns[ids[0]] };
    if (ids.length) fail("ambiguous", `${path}: the track plays ${ids.length} patterns. Use the id of one.`, { path, candidates: ids.map((id) => ({ ref: id, name: model.patterns[id].name || "" })) });
  }
  return pick(list, ref, path, "pattern");
}
/** The instrument that plays a pattern, or null. */
export function instrumentFor(model, pattern) {
  const clip = Object.values(model.clips).find((c) => c.pattern === pattern);
  return clip ? model.instruments[model.tracks[clip.track].inst] || null : null;
}

// ------------------------------------------------------------------------------------------------ time and notes

export const ticksAt = (model, bar) => Math.round(barsToTicks(model, bar - 1));
export const barAt = (model, ticks) => round(ticksToBars(model, ticks) + 1);
/** Ticks of a length in bars that begins at `at`. */
export const lengthAt = (model, at, bars) => Math.max(1, Math.round(barsToTicks(model, ticksToBars(model, at) + bars)) - at);

const STEPS = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
/** The number of a note, or null. */
export function noteOf(ref) {
  if (/^\d{1,3}$/.test(ref)) return Number(ref) < 128 ? Number(ref) : null;
  const m = /^([a-g])([#b]?)(-?\d)$/i.exec(String(ref).trim());
  const n = m ? STEPS[m[1].toLowerCase()] + ({ "#": 1, b: -1 }[m[2]] || 0) + (Number(m[3]) + 1) * 12 : -1;
  return n >= 0 && n < 128 ? n : null;
}
