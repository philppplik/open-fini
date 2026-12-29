// The operation layer of the Sound model (docs/adr/0044-sound-engine.md, docs/concepts/sound-studio.md §5). Pure.
//
// The only way a Sound model changes: the interface, the assistant, MCP, `ofini sound apply` and live editing all call
// it. An operation is plain JSON, `{ op: "<name>", …args }`.
//
//   apply(model, op, { random }?)      → { model, inverse, ids }
//   applyAll(model, ops, { random }?)  → { model, inverse, ids }     one atomic step: all of them or none
//
// `model` is the new immutable model; untouched entries and maps keep their identity, and an operation that changes
// nothing returns the input model itself. `inverse` is an operation that restores the previous state exactly. `ids` are
// the ids created or mainly affected, in order. A failing operation throws an OpError { code, path, message, problems }
// and nothing changes; `path` names the place ("clips.c1.src"), in a list with the operation before it ("ops.3.id").
//
// Common arguments: `id?` a wish for the new id; `fields` values of a new entry (the rest are defaults, model.js ▸
// defaultsOf); `set` { field: value } and `unset` [field], where a field may be a path ("params.cutoff"). Fields an
// entry does not have are refused. Positions of tracks and effects: `index`, `before` or `after` an id; default: the end.
//
//   song.update        { set?, unset? }                      title, rate, start, tempo, meter, key, chords, swing, seed, loop
//   track.create       { type, fields?, index?|before?|after?, id? }   a pattern track without `inst` gets a new synth
//   track.update       { id, set?, unset? }
//   track.move         { ids, index?|before?|after? }
//   track.duplicate    { id }                                right after it, with its clips, patterns, instrument, effects, curves
//   track.delete       { ids }                               with its clips, instrument, effects and curves; what fed a deleted
//                                                            bus goes to the master; patterns stay
//   clip.create        { track, type?, fields?, id? }        type: what the track holds
//   clip.update        { id, set?, unset? }                  clip.delete { ids }
//   clip.move          { ids, by?, at?, track? }             `by` ticks (frames for clips on frames); `at` for the first clip,
//                                                            the others keep their distance. Between a speech track and an
//                                                            audio track the position is converted
//   clip.duplicate     { ids, by?, track? }                  default `by`: right after the last one
//   clip.split         { id, at }                            in the unit of the clip; ids: [left, right]
//   clip.trim          { id, start?, end? }                  new edges in the unit of the clip; the sound stays in place
//   section.create     { fields, id? }   section.update { id, set?, unset? }   section.delete { ids }   (marker.*, design.* alike)
//   pattern.create     { fields?, id? }  pattern.update { id, set?, unset? }   pattern.delete { ids }   refused while in use
//   pattern.duplicate  { id }
//   pattern.lane       { id, note, hits: [[tick, velocity, extras?]] | null }  a whole lane (sorted here); null removes it
//   pattern.notes      { id, add?: [[note, tick, velocity, extras?]], remove?: [[note, tick]] }   removes first; a hit on the
//                                                            same tick is replaced
//   instrument.create  { fields?, track?, id? }              `track`: replaces its instrument
//   instrument.update  { id, set?, unset? }   instrument.delete { ids }   refused while in use
//   instrument.pad     { id, note, set?: { … } | null }      changes one pad; null removes it
//   effect.create      { track, type, fields?, index?|before?|after?, id? }   a reverb or delay on a bus gets `mix: 1`: the
//                                                            dry sound reaches the master on its own way
//   effect.update      { id, set?, unset? }   effect.delete { ids }
//   effect.move        { id, track?, index?|before?|after? }
//   source.create      { fields, media?: { mime, name, bytes }, id? }   `media` adds the file as well
//   source.update      { id, set?, unset? }   source.delete { ids }      refused while in use; the file goes with its last source
//   curve.set          { id: "<id>/<control>", points: [[tick, value, shape?]] | null }   sorted here
//   curve.points       { id, add?: [[tick, value, shape?]], remove?: [tick] }
//   freeze.set         { track, src, hash, on? }   freeze.update { track, on }   freeze.clear { track }
//   batch              { ops }                                 one step
//   restore            { song?: { field: value | null }, <map>?: { id: value | null } }   exact values; what inverses use
import { keysBetween } from "../../collab/fractional.js";
import { CLIPS_OF_TRACK, ID_PREFIX, KIND_OF_MAP, MAPS, MAP_OF_KIND, MASTER, SONG_FIELDS, defaultsOf, fieldsOf, isId, isNote, isObj, newId, own, trackList } from "./model.js";
import { clipSpan, entryProblems, limitProblems, routingProblems, songProblems } from "./validate.js";
import { fileFrames, framesToTicks, ticksToFrames } from "./time.js";

export class OpError extends Error {
  constructor(code, path, message, problems = null) {
    super(path ? `${path}: ${message}` : message);
    this.name = "OpError";
    this.code = code;
    this.path = path;
    if (problems) this.problems = problems;
  }
}
const fail = (code, path, message) => {
  throw new OpError(code, path, message);
};

/** A deep copy of plain JSON; bytes are shared. */
function clone(v, path) {
  if (v === null || typeof v !== "object" || ArrayBuffer.isView(v)) return typeof v === "function" || v === undefined ? fail("value", path, "must be plain JSON") : v;
  if (Array.isArray(v)) return v.map((x) => clone(x, path));
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) fail("value", path, "must be plain JSON");
  return Object.fromEntries(Object.keys(v).filter((k) => v[k] !== undefined && k !== "__proto__").map((k) => [k, clone(v[k], path)]));
}
const same = (a, b) => a === b || (isObj(a) && isObj(b) ? sameKeys(a, b) : Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i])));
const sameKeys = (a, b) => {
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((x) => own(b, x) && same(a[x], b[x]));
};
const list = (v, path) => (Array.isArray(v) ? [...new Set(v)] : fail("type", path, "must be a list"));

/** Maps whose ids are their own; curves and frozen copies are named after a part. */
const OWN_IDS = MAPS.filter((k) => k !== "curves" && k !== "frozen");

/** The working copy of one step: maps are copied at the first change, and the old values are kept for the inverse. */
class Draft {
  constructor(model, random) {
    this.m = { ...model };
    this.random = random;
    this.copied = new Set();
    this.old = new Map(); // map name (or "song") → Map(id → value before the step, undefined when it was missing)
    this.wide = false; // something changed that entries elsewhere may depend on
  }
  remember(map, id, value) {
    if (!this.old.has(map)) this.old.set(map, new Map());
    const m = this.old.get(map);
    if (!m.has(id)) m.set(id, value);
  }
  has(map, id) {
    return typeof id === "string" && own(this.m[map], id);
  }
  /** The entry an argument names, or an error with the path of the argument. */
  need(map, id, arg = "id") {
    return this.has(map, id) ? this.m[map][id] : fail("not-found", arg, `there is no ${KIND_OF_MAP[map]} “${id}”`);
  }
  put(map, id, value) {
    const old = own(this.m[map], id) ? this.m[map][id] : undefined;
    if (same(old, value)) return;
    if (id === "__proto__") fail("id", map, "“__proto__” is not a valid id");
    this.remember(map, id, old);
    // a removed entry may still be in use, and clips depend on the length of their file
    if (value === undefined || (map === "sources" && old)) this.wide = true;
    if (!this.copied.has(map)) (this.m[map] = { ...this.m[map] }), this.copied.add(map);
    if (value === undefined) delete this.m[map][id];
    else this.m[map][id] = value;
  }
  drop(map, id) {
    this.put(map, id, undefined);
  }
  song(field, value) {
    if (same(this.m[field], value)) return;
    this.remember("song", field, this.m[field]);
    if (value === undefined) delete this.m[field];
    else this.m[field] = value;
  }
  id(kind, wish) {
    const taken = (x) => OWN_IDS.some((k) => own(this.m[k], x));
    if (wish === undefined || wish === null) return newId(ID_PREFIX[kind], taken, this.random);
    if (!isId(wish)) fail("id", "id", `“${wish}” is not a valid id`);
    return taken(wish) ? fail("exists", "id", `the id “${wish}” is already used`) : wish;
  }
  add(kind, value, wish) {
    const id = this.id(kind, wish);
    this.put(MAP_OF_KIND[kind], id, value);
    return id;
  }
  /** What changed, with the values from before. */
  inverse() {
    const out = { op: "restore" };
    for (const [map, m] of this.old) {
      const back = {};
      for (const [id, v] of m) if (!same(v, map === "song" ? this.m[id] : own(this.m[map], id) ? this.m[map][id] : undefined)) back[id] = v === undefined ? null : v;
      if (Object.keys(back).length) out[map] = back;
    }
    return out;
  }
}

// ------------------------------------------------------------------------------------------------- shared steps

/** `value` with `set` and `unset` applied; paths ("params.cutoff") reach into objects. Refuses unknown fields. */
function edited(value, fields, { set = {}, unset = [] }, fixed = []) {
  if (!isObj(set)) fail("type", "set", "must be an object of fields and values");
  let out = value;
  const change = (path, arg, v) => {
    const keys = String(path).split(".");
    if (!own(fields, keys[0]) || keys.some((k) => !k || k === "__proto__")) fail("unknown", `${arg}.${path}`, "is not a field that can be changed");
    if (fixed.includes(keys[0])) fail("fixed", `${arg}.${path}`, "cannot be changed here");
    const step = (o, i) => {
      const next = Array.isArray(o) ? o.slice() : { ...o };
      const k = keys[i];
      if (i < keys.length - 1) {
        if (own(next, k) && (isObj(next[k]) || Array.isArray(next[k]))) next[k] = step(next[k], i + 1);
        else if (own(next, k) || v === undefined) {
          if (v !== undefined) fail("type", `${arg}.${path}`, `“${keys.slice(0, i + 1).join(".")}” has no fields`);
        } else next[k] = step({}, i + 1);
      } else if (v === undefined) Array.isArray(next) ? next.splice(+k, 1) : delete next[k];
      else next[k] = clone(v, `${arg}.${path}`);
      return next;
    };
    out = step(out, 0);
  };
  for (const p of list(unset, "unset")) change(p, "unset", undefined);
  for (const [p, v] of Object.entries(set)) change(p, "set", v);
  return out;
}

const created = (kind, type, fields = {}, more = {}) => ({ ...defaultsOf(kind, type), ...clone(isObj(fields) ? fields : fail("type", "fields", "must be an object"), "fields"), ...more });

/** The index in `ids` (without the moved ones) that `index`, `before` or `after` asks for. */
function place(ids, { index, before, after }) {
  for (const [arg, id] of [["before", before], ["after", after]]) {
    if (id === undefined || id === null) continue;
    const i = ids.indexOf(id);
    return i < 0 ? fail("not-found", arg, `“${id}” is not in this list`) : i + (arg === "after" ? 1 : 0);
  }
  if (index === undefined || index === null) return ids.length;
  if (!Number.isInteger(index)) fail("type", "index", "must be a whole number");
  return Math.max(0, Math.min(ids.length, index < 0 ? ids.length + 1 + index : index));
}

const insert = (ids, i, id) => [...ids.slice(0, i), id, ...ids.slice(i)];

/** Gives `moved` order keys at a place among the other tracks. Equal neighbors (two people at once) get new keys. */
function orderTracks(d, moved, args) {
  const rest = trackList(d.m).filter((t) => !moved.includes(t.id));
  const i = place(rest.map((t) => t.id), args);
  const a = rest[i - 1]?.ord ?? null;
  const b = rest[i]?.ord ?? null;
  if (a !== null && a === b) {
    const ids = [...rest.slice(0, i).map((t) => t.id), ...moved, ...rest.slice(i).map((t) => t.id)];
    keysBetween(null, null, ids.length).forEach((ord, n) => d.put("tracks", ids[n], { ...d.m.tracks[ids[n]], ord }));
  } else keysBetween(a, b, moved.length).forEach((ord, n) => d.put("tracks", moved[n], { ...d.m.tracks[moved[n]], ord }));
}

const curvesOf = (d, id) => Object.keys(d.m.curves).filter((k) => k.slice(0, k.indexOf("/")) === id);
const dropCurves = (d, id) => curvesOf(d, id).forEach((k) => d.drop("curves", k));

function dropEffect(d, id) {
  dropCurves(d, id);
  d.drop("effects", id);
}

function setTrack(d, id, track) {
  const before = d.m.tracks[id];
  // curves of sends that no longer exist would point nowhere
  for (const s of before.sends || []) if (!(track.sends || []).some((x) => x?.to === s.to)) d.drop("curves", `${id}/send:${s.to}`);
  d.put("tracks", id, track);
}

function deleteTracks(d, ids) {
  const gone = new Set(ids);
  if (gone.has(MASTER)) fail("fixed", "ids", "the master track cannot be deleted");
  for (const id of ids) d.need("tracks", id, "ids");
  for (const [id, c] of Object.entries(d.m.clips)) if (gone.has(c.track)) d.drop("clips", id);
  for (const id of ids) {
    const t = d.m.tracks[id];
    dropCurves(d, id);
    t.fx.forEach((x) => dropEffect(d, x));
    if (t.inst) dropCurves(d, t.inst), d.drop("instruments", t.inst);
    d.drop("frozen", id);
    d.drop("tracks", id);
  }
  for (const [id, t] of Object.entries(d.m.tracks)) {
    if (id === MASTER || (!gone.has(t.out) && !t.sends.some((s) => gone.has(s.to)))) continue;
    setTrack(d, id, { ...t, out: gone.has(t.out) ? MASTER : t.out, sends: t.sends.filter((s) => !gone.has(s.to)) });
  }
  for (const [id, e] of Object.entries(d.m.effects)) if (gone.has(e.key)) d.put("effects", id, { ...e, key: null });
}

/** Clips as arguments: exist, in the order of their position. */
const clipsOf = (d, ids) => list(ids, "ids").map((id) => [id, d.need("clips", id, "ids")]).sort(([, a], [, b]) => clipSpan(d.m, a).start - clipSpan(d.m, b).start);

/** A clip on another track; the position changes its unit where the track asks for it. */
function onTrack(d, clip, track) {
  const t = d.need("tracks", track, "track");
  if (!(CLIPS_OF_TRACK[t.type] || []).includes(clip.type)) fail("clip-track", "track", `a ${t.type} track cannot hold this clip`);
  const next = { ...clip, track };
  if (t.type === "speech" && clip.unit !== "frame") Object.assign(next, { at: ticksToFrames(d.m, clip.at), unit: "frame" });
  else if (t.type !== "speech" && clip.unit === "frame" && d.m.tracks[clip.track]?.type === "speech") {
    next.at = framesToTicks(d.m, clip.at);
    delete next.unit;
  }
  return next;
}

const whole = (v, arg) => (Number.isInteger(v) ? v : fail("type", arg, "must be a whole number"));
const toFrames = (d, clip, at) => (clip.unit === "frame" ? at : ticksToFrames(d.m, at));

/** The part of a clip between two positions (in its unit); what is heard stays where it was. */
function part(d, clip, from, to) {
  const { start, end } = clipSpan(d.m, clip);
  if (clip.type === "pattern") {
    const next = { ...clip, at: from, len: to - from };
    const len = d.m.patterns[clip.pattern].len;
    const offset = ((((clip.offset || 0) + from - clip.at) % len) + len) % len;
    delete next.offset;
    return offset ? { ...next, offset } : next;
  }
  const a = toFrames(d, clip, from);
  const b = to === null ? end : toFrames(d, clip, to);
  if (clip.type === "design") return from === clip.at ? { ...clip, len: b - a } : fail("design", "id", "an effect can only be shortened at its end");
  const source = d.m.sources[clip.src];
  const file = (n) => Math.round((fileFrames(n, d.m.rate, source.rate) * (clip.speed || 1)) / (clip.stretch || 1));
  const left = file(a - start);
  const right = to === null || b === end ? 0 : file(end - b);
  const frames = clip.frames - left - right;
  // a reversed clip plays the file from its end, so its left edge is the end of the region
  return { ...clip, at: from, in: clip.in + (clip.reverse ? right : left), frames, fade: fitFades(clip.fade, frames) };
}
const fitFades = ([i, o], frames) => (i + o <= frames ? [i, o] : ((i = Math.min(i, Math.max(0, frames))), [i, Math.max(0, frames - i)]));

/** Effects that give back an echo of what they get. */
const ROOMS = ["reverb", "delay"];
const copyPattern = (d, id) => d.add("pattern", d.m.patterns[id]);
const generic = (kind) => ({
  create: (d, a) => [d.add(kind, created(kind, undefined, a.fields), a.id)],
  update(d, a) {
    const map = MAP_OF_KIND[kind];
    const e = d.need(map, a.id);
    d.put(map, a.id, edited(e, fieldsOf(kind, e), a));
    return [a.id];
  },
  delete(d, a) {
    const ids = list(a.ids, "ids");
    for (const id of ids) d.need(MAP_OF_KIND[kind], id, "ids"), d.drop(MAP_OF_KIND[kind], id);
    return ids;
  },
});
const sorted = (rows) => rows.slice().sort((x, y) => x[0] - y[0]);

// ------------------------------------------------------------------------------------------------- operations

const section = generic("section");
const marker = generic("marker");
const design = generic("design");
const pattern = generic("pattern");
const instrument = generic("instrument");
const source = generic("source");

/** Every operation: (draft, arguments) → ids. */
const OPS = {
  "song.update"(d, a) {
    const next = edited(d.m, SONG_FIELDS, a);
    for (const k of Object.keys(SONG_FIELDS)) d.song(k, next[k]);
    return [];
  },

  "track.create"(d, a) {
    if (a.type === MASTER) fail("fixed", "type", "a song has exactly one master track");
    const fields = created("track", a.type, a.fields, { type: a.type });
    if (a.type === "pattern" && !fields.inst) fields.inst = d.add("instrument", defaultsOf("instrument"));
    const id = d.add("track", fields, a.id);
    if (!fields.ord) orderTracks(d, [id], a);
    return [id];
  },
  "track.update"(d, a) {
    const t = d.need("tracks", a.id);
    setTrack(d, a.id, edited(t, fieldsOf("track", t), a, ["type"]));
    return [a.id];
  },
  "track.move"(d, a) {
    const ids = list(a.ids, "ids");
    for (const id of ids) if (d.need("tracks", id, "ids") && id === MASTER) fail("fixed", "ids", "the master track cannot be moved");
    orderTracks(d, ids, a);
    return ids;
  },
  "track.duplicate"(d, a) {
    const t = d.need("tracks", a.id);
    if (a.id === MASTER) fail("fixed", "id", "a song has exactly one master track");
    const names = new Map([[a.id, d.id("track")]]);
    const copy = names.get(a.id);
    const fx = t.fx.map((x) => {
      names.set(x, d.add("effect", d.m.effects[x]));
      return names.get(x);
    });
    if (t.inst) names.set(t.inst, d.add("instrument", d.m.instruments[t.inst]));
    d.put("tracks", copy, { ...t, fx, ...(t.inst && { inst: names.get(t.inst) }) });
    for (const [from, to] of names) for (const k of curvesOf(d, from)) d.put("curves", `${to}${k.slice(k.indexOf("/"))}`, d.m.curves[k]);
    for (const [, c] of Object.entries(d.m.clips).filter(([, x]) => x.track === a.id)) {
      if (c.type === "pattern" && !names.has(c.pattern)) names.set(c.pattern, copyPattern(d, c.pattern));
      d.add("clip", { ...c, track: copy, ...(c.type === "pattern" && { pattern: names.get(c.pattern) }) });
    }
    orderTracks(d, [copy], { after: a.id });
    return [copy];
  },
  "track.delete"(d, a) {
    const ids = list(a.ids, "ids");
    deleteTracks(d, ids);
    return ids;
  },

  "clip.create"(d, a) {
    const t = d.need("tracks", a.track, "track");
    const type = a.type ?? CLIPS_OF_TRACK[t.type][0] ?? fail("clip-track", "track", `a ${t.type} track holds no clips`);
    const fields = created("clip", type, a.fields, { type, track: a.track });
    if (t.type === "speech") fields.unit = "frame";
    if (type === "audio" && fields.frames === undefined && d.has("sources", fields.src)) fields.frames = d.m.sources[fields.src].frames - fields.in;
    return [d.add("clip", fields, a.id)];
  },
  "clip.update"(d, a) {
    const c = d.need("clips", a.id);
    d.put("clips", a.id, edited(c, fieldsOf("clip", c), a, ["type"]));
    return [a.id];
  },
  "clip.delete": generic("clip").delete,
  "clip.move"(d, a) {
    const clips = clipsOf(d, a.ids);
    const by = a.at !== undefined && clips.length ? whole(a.at, "at") - clips[0][1].at : whole(a.by ?? 0, "by");
    for (const [id, c] of clips) {
      const next = { ...c, at: c.at + by };
      if (next.at < 0) fail("range", `clips.${id}.at`, "a clip cannot start before the song");
      d.put("clips", id, a.track === undefined ? next : onTrack(d, next, a.track));
    }
    return clips.map(([id]) => id);
  },
  "clip.duplicate"(d, a) {
    const clips = clipsOf(d, a.ids);
    if (!clips.length) return [];
    const spans = clips.map(([, c]) => clipSpan(d.m, c));
    const from = Math.min(...spans.map((s) => s.start));
    const to = Math.max(...spans.map((s) => s.end));
    return clips.map(([, c]) => {
      const by = a.by !== undefined ? whole(a.by, "by") : c.unit === "frame" ? to - from : framesToTicks(d.m, to) - framesToTicks(d.m, from);
      const next = { ...c, at: c.at + by };
      return d.add("clip", a.track === undefined ? next : onTrack(d, next, a.track));
    });
  },
  "clip.split"(d, a) {
    const c = d.need("clips", a.id);
    const { start, end } = clipSpan(d.m, c);
    const f = toFrames(d, c, whole(a.at, "at"));
    if (f <= start || f >= end) fail("range", "at", "is not inside the clip");
    const left = part(d, c, c.at, a.at);
    const right = part(d, c, a.at, c.type === "pattern" ? c.at + c.len : null);
    if (c.type === "audio") {
      // one region cut in two: no sample is lost or doubled, and only the outer edges keep their fades
      right.frames = c.frames - left.frames;
      if (left.frames < 1 || right.frames < 1) fail("range", "at", "is too close to the edge of the clip");
      right.in = c.reverse ? c.in : c.in + left.frames;
      left.in = c.reverse ? c.in + right.frames : c.in;
      left.fade = fitFades([c.fade[0], 0], left.frames);
      right.fade = fitFades([0, c.fade[1]], right.frames);
    }
    d.put("clips", a.id, left);
    return [a.id, d.add("clip", right)];
  },
  "clip.trim"(d, a) {
    const c = d.need("clips", a.id);
    const from = a.start === undefined ? c.at : whole(a.start, "start");
    const to = a.end === undefined ? (c.type === "pattern" ? c.at + c.len : null) : whole(a.end, "end");
    if (from < 0) fail("range", "start", "a clip cannot start before the song");
    if (to !== null && to <= from) fail("range", "end", "must be after the start");
    d.put("clips", a.id, part(d, c, from, to));
    return [a.id];
  },

  "section.create": section.create, "section.update": section.update, "section.delete": section.delete,
  "marker.create": marker.create, "marker.update": marker.update, "marker.delete": marker.delete,
  "design.create": design.create, "design.update": design.update, "design.delete": design.delete,

  "pattern.create": pattern.create, "pattern.update": pattern.update, "pattern.delete": pattern.delete,
  "pattern.duplicate": (d, a) => (d.need("patterns", a.id), [copyPattern(d, a.id)]),
  "pattern.lane"(d, a) {
    const p = d.need("patterns", a.id);
    if (!isNote(a.note)) fail("note", "note", "must be a note from 0 to 127");
    const lanes = { ...p.lanes };
    if (a.hits?.length) lanes[a.note] = sorted(clone(a.hits, "hits"));
    else delete lanes[a.note];
    d.put("patterns", a.id, { ...p, lanes });
    return [a.id];
  },
  "pattern.notes"(d, a) {
    const p = d.need("patterns", a.id);
    const lanes = { ...p.lanes };
    const edit = (rows, arg, fn) =>
      (rows === undefined ? [] : Array.isArray(rows) ? rows : fail("type", arg, "must be a list")).forEach((row, i) => {
        if (!Array.isArray(row) || !isNote(row[0])) fail("note", `${arg}.${i}`, "must begin with a note from 0 to 127");
        const [note, tick, ...rest] = row;
        fn(note, (lanes[note] || []).filter((h) => h[0] !== tick), clone([tick, ...rest], `${arg}.${i}`));
      });
    edit(a.remove, "remove", (note, hits) => (hits.length ? (lanes[note] = hits) : delete lanes[note]));
    edit(a.add, "add", (note, hits, hit) => (lanes[note] = sorted([...hits, hit])));
    d.put("patterns", a.id, { ...p, lanes });
    return [a.id];
  },

  "instrument.create"(d, a) {
    const [id] = instrument.create(d, a);
    if (a.track !== undefined) {
      const t = d.need("tracks", a.track, "track");
      if (t.type !== "pattern") fail("type", "track", "only a pattern track has an instrument");
      dropCurves(d, t.inst);
      d.drop("instruments", t.inst);
      d.put("tracks", a.track, { ...t, inst: id });
    }
    return [id];
  },
  "instrument.update": instrument.update, "instrument.delete": instrument.delete,
  "instrument.pad"(d, a) {
    const e = d.need("instruments", a.id);
    if (!isNote(a.note)) fail("note", "note", "must be a note from 0 to 127");
    const pads = { ...e.pads };
    if (a.set === null) delete pads[a.note];
    else pads[a.note] = { ...pads[a.note], ...clone(a.set || {}, "set") };
    d.put("instruments", a.id, { ...e, pads });
    return [a.id];
  },

  "effect.create"(d, a) {
    const t = d.need("tracks", a.track, "track");
    const fields = created("effect", undefined, a.fields, { type: a.type });
    if (t.type === "bus" && ROOMS.includes(a.type) && isObj(fields.params) && fields.params.mix === undefined) fields.params = { ...fields.params, mix: 1 };
    const id = d.add("effect", fields, a.id);
    d.put("tracks", a.track, { ...t, fx: insert(t.fx, place(t.fx, a), id) });
    return [id];
  },
  "effect.update": generic("effect").update,
  "effect.move"(d, a) {
    d.need("effects", a.id);
    const [from, t] = Object.entries(d.m.tracks).find(([, x]) => x.fx.includes(a.id)) || fail("not-found", "id", "belongs to no track");
    d.put("tracks", from, { ...t, fx: t.fx.filter((x) => x !== a.id) });
    const to = d.need("tracks", a.track ?? from, "track");
    d.put("tracks", a.track ?? from, { ...to, fx: insert(to.fx, place(to.fx, a), a.id) });
    return [a.id];
  },
  "effect.delete"(d, a) {
    const ids = list(a.ids, "ids");
    for (const id of ids) d.need("effects", id, "ids"), dropEffect(d, id);
    for (const [id, t] of Object.entries(d.m.tracks)) if (t.fx.some((x) => ids.includes(x))) d.put("tracks", id, { ...t, fx: t.fx.filter((x) => !ids.includes(x)) });
    return ids;
  },

  "source.create"(d, a) {
    const more = {};
    if (a.media !== undefined) {
      if (!isObj(a.media)) fail("type", "media", "must be { mime, name, bytes }");
      more.media = d.id("media");
      d.put("media", more.media, { ...clone(a.media, "media"), id: more.media });
    }
    return [d.add("source", created("source", undefined, a.fields, more), a.id)];
  },
  "source.update": source.update,
  "source.delete"(d, a) {
    const files = list(a.ids, "ids").map((id) => d.need("sources", id, "ids").media);
    const ids = source.delete(d, a);
    const used = new Set(Object.values(d.m.sources).map((s) => s.media));
    for (const m of files) if (m !== undefined && !used.has(m)) d.drop("media", m);
    return ids;
  },

  "curve.set"(d, a) {
    if (typeof a.id !== "string") fail("id", "id", "must be named <id>/<control>");
    if (a.points?.length) d.put("curves", a.id, sorted(clone(a.points, "points")));
    else d.drop("curves", a.id);
    return [a.id];
  },
  "curve.points"(d, a) {
    if (typeof a.id !== "string") fail("id", "id", "must be named <id>/<control>");
    const add = clone(a.add || [], "add");
    if (!Array.isArray(add) || !add.every(Array.isArray)) fail("type", "add", "must be a list of points");
    const drop = new Set([...list(a.remove || [], "remove"), ...add.map((p) => p[0])]);
    return OPS["curve.set"](d, { id: a.id, points: [...(d.has("curves", a.id) ? d.m.curves[a.id] : []).filter((p) => !drop.has(p[0])), ...add] });
  },

  "freeze.set"(d, a) {
    d.need("tracks", a.track, "track");
    d.put("frozen", a.track, { src: a.src, hash: a.hash, on: a.on ?? true });
    return [a.track];
  },
  "freeze.update": (d, a) => (d.put("frozen", a.track, { ...d.need("frozen", a.track, "track"), on: a.on }), [a.track]),
  "freeze.clear": (d, a) => (d.need("frozen", a.track, "track"), d.drop("frozen", a.track), [a.track]),

  batch(d, a) {
    if (!Array.isArray(a.ops)) fail("type", "ops", "must be a list of operations");
    return a.ops.flatMap((op, i) => {
      try {
        return run(d, op);
      } catch (err) {
        if (!(err instanceof OpError)) throw err;
        throw Object.assign(new OpError(err.code, `ops.${i}${err.path ? `.${err.path}` : ""}`, err.path ? err.message.slice(err.path.length + 2) : err.message), { index: i });
      }
    });
  },
  restore(d, a) {
    const ids = [];
    d.wide = true;
    for (const [map, values] of Object.entries(a)) {
      if (map === "op") continue;
      if (map !== "song" && !MAPS.includes(map)) fail("unknown", map, "is not a part of a song");
      if (!isObj(values)) fail("type", map, "must be an object");
      for (const [id, v] of Object.entries(values)) {
        if (map === "song") own(SONG_FIELDS, id) ? d.song(id, v === null && id !== "key" ? undefined : v) : fail("unknown", `song.${id}`, "is not a field of a song");
        else d.put(map, id, v === null ? undefined : v), ids.push(id);
      }
    }
    return ids;
  },
};

export const OPERATIONS = Object.freeze(Object.keys(OPS));

function run(d, op) {
  if (!isObj(op) || typeof op.op !== "string") fail("op", "", "an operation is an object with “op”");
  if (!own(OPS, op.op)) fail("op", "op", `“${op.op}” is not an operation`);
  return OPS[op.op](d, op);
}

/** Checks what a step changed, and everything when other entries may depend on it (Draft.wide). */
function check(d) {
  const problems = [];
  const song = [...(d.old.get("song")?.keys() || [])];
  if (song.length) problems.push(...songProblems(d.m, song));
  if (!problems.length) {
    for (const [map, old] of d.old) if (map !== "song") for (const id of old.keys()) if (own(d.m[map], id)) problems.push(...entryProblems(d.m, KIND_OF_MAP[map], id));
    if (!own(d.m.tracks, MASTER)) fail("master", "tracks.master", "the master track is missing");
    for (const [map, old] of d.old) if (OWN_IDS.includes(map)) for (const [id, was] of old) if (was === undefined && OWN_IDS.some((k) => k !== map && own(d.m[k], id))) fail("duplicate-id", `${map}.${id}`, "the id is also used elsewhere");
    // a new tempo or rate moves everything
    if (d.wide || song.some((k) => k === "tempo" || k === "rate")) for (const map of MAPS) for (const id of Object.keys(d.m[map])) if (!d.old.get(map)?.has(id)) problems.push(...entryProblems(d.m, KIND_OF_MAP[map], id));
    if (["tracks", "clips", "patterns"].some((k) => d.old.has(k))) problems.push(...limitProblems(d.m));
  }
  let errors = problems.filter((p) => p.severity === "error");
  if (!errors.length && (d.old.has("tracks") || d.old.has("effects"))) errors = routingProblems(d.m);
  if (!errors.length) return;
  const e = errors[0];
  throw new OpError(e.code, e.path, e.message, errors);
}

export function apply(model, op, { random = Math.random } = {}) {
  const d = new Draft(model, random);
  const ids = run(d, op);
  const inverse = d.inverse();
  if (Object.keys(inverse).length === 1) return { model, inverse, ids };
  check(d);
  return { model: d.m, inverse, ids };
}

export const applyAll = (model, ops, options) => apply(model, { op: "batch", ops }, options);
