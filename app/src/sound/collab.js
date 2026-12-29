// "Edit together" adapter of the Sound Studio (docs/collaboration.md, docs/concepts/sound-studio.md §8). Pure: no DOM;
// tests in tests/sound/model/collab.test.js. Loaded by ui/collab/live.js when a song is shared live and used through
// collab/office-sync.js (the record engine of the Office apps and Scene).
//
// Records (the last writer wins per record, so edits in different records merge):
//   song:<field>                 tempo, meter, key, chords, swing … each on its own; a missing `key` means no key
//   track:<id>                   type, name, order, color;   track:<id>/<part>   gain, pan, mute, fx, sends, out, inst:
//                                one person moves the fader while the other adds an effect
//   pattern:<id>                 a pattern without its notes; lane:<pattern>/<note>#<n>   the hits of one row in the n-th
//                                stretch of 16 beats, so two people can draw in one pattern
//   curve:<curve id>#<n>         the points of a curve in the n-th stretch
//   clip: section: instrument: effect: design: marker: source: frozen:<id>     whole entries
//   media:<id>                   description of a file (its bytes travel as chunk records of office-sync.js)
//
// Invariants: the model after applyRecords is always valid (engine/sound/validate.js), whatever arrives.
//   * A malformed record is ignored; what was there stays.
//   * Concurrent edits can fit together badly (a clip on a track someone just deleted). `fit` settles that the same way
//     on every computer: clips, curves and frozen copies that lead nowhere are left out, a track keeps playing with
//     what it still has. office-sync.js keeps what was left out and tries again when something changes, so it comes back
//     with an undo and is never deleted for the others.
//   * A track needs all its parts, so deleting a track wins over someone who renames it at the same time.
import { t } from "../i18n/index.js";
import { KIND_OF_MAP, LIMITS, MAPS, MAP_OF_KIND, MASTER, PERSONAL_FIELDS, SONG_FIELDS, checkCurve, checkLane, defaultsOf, fieldsOf, isId, isNote, isObj, notesIn, own } from "../engine/sound/model.js";
import { entryProblems, openModel, routingProblems, songProblems } from "../engine/sound/validate.js";

const SHARED = Object.keys(SONG_FIELDS).filter((k) => !PERSONAL_FIELDS.includes(k));
const PARTS = ["gain", "pan", "mute", "fx", "sends", "out", "inst"];
const STRETCH = 960 * 16; // ticks of one lane or curve record: small enough for 64 KiB, large enough to be few
const WHOLE = ["section", "clip", "instrument", "effect", "design", "marker", "source", "frozen"];
const OWN_IDS = MAPS.filter((m) => m !== "curves" && m !== "frozen");

// ------------------------------------------------------------------------------------------------- model → records

/** Remembers fn(value) per immutable value, so records of untouched parts stay identical and compare at once. */
const memo = (fn) => {
  const cache = new WeakMap();
  return (v) => {
    if (!cache.has(v)) cache.set(v, fn(v));
    return cache.get(v);
  };
};
/** Rows by stretch: { n: [row, …] } */
const stretches = memo((rows) => {
  const out = {};
  for (const r of rows) (out[Math.floor(r[0] / STRETCH)] ||= []).push(r);
  return out;
});
const trackCore = memo((track) => Object.fromEntries(Object.entries(track).filter(([k]) => !PARTS.includes(k))));
const patternCore = memo(({ lanes: _lanes, ...rest }) => rest);
const mediaInfo = memo((m) => Object.fromEntries(Object.entries(m).filter(([k, v]) => k !== "id" && k !== "missing" && ["string", "number", "boolean"].includes(typeof v))));

export function soundRecords(model) {
  const out = {};
  for (const k of SHARED) if (model[k] !== undefined && model[k] !== null) out[`song:${k}`] = model[k];
  for (const [id, track] of Object.entries(model.tracks)) {
    out[`track:${id}`] = trackCore(track);
    for (const p of PARTS) if (track[p] !== undefined) out[`track:${id}/${p}`] = track[p];
  }
  for (const [id, p] of Object.entries(model.patterns)) {
    out[`pattern:${id}`] = patternCore(p);
    for (const [note, hits] of Object.entries(p.lanes)) for (const [n, rows] of Object.entries(stretches(hits))) out[`lane:${id}/${note}#${n}`] = rows;
  }
  for (const [id, points] of Object.entries(model.curves)) for (const [n, rows] of Object.entries(stretches(points))) out[`curve:${id}#${n}`] = rows;
  for (const kind of WHOLE) for (const [id, e] of Object.entries(model[MAP_OF_KIND[kind]])) out[`${kind}:${id}`] = e;
  for (const [id, m] of Object.entries(model.media)) out[`media:${id}`] = mediaInfo(m);
  return out;
}

// ------------------------------------------------------------------------------------------------- records → model

/** A copy of the model whose maps are copied at the first change. */
class Next {
  constructor(model) {
    this.m = { ...model };
    this.copied = new Set();
    this.changed = new Set(); // "map id"
    this.wide = false; // entries elsewhere may depend on a change
  }
  put(map, id, value) {
    if (!this.copied.has(map)) (this.m[map] = { ...this.m[map] }), this.copied.add(map);
    if (value === undefined) {
      if (!own(this.m[map], id)) return;
      delete this.m[map][id];
      this.wide = true;
    } else {
      this.m[map][id] = value;
      this.changed.add(`${map} ${id}`);
    }
  }
}

const passes = (spec, v) => (v === undefined ? !!spec?.opt : !spec || !spec.check(v));
/** Every field has the right form (what it refers to is the business of `fit`). */
const wellFormed = (kind, v) => isObj(v) && Object.entries(fieldsOf(kind, v)).every(([k, spec]) => passes(spec, v[k])) && !(kind === "clip" && v.type === "audio" && v.fade[0] + v.fade[1] > v.frames);
const inStretch = (rows, n) => rows.length > 0 && Math.floor(rows[0][0] / STRETCH) === n && Math.floor(rows.at(-1)[0] / STRETCH) === n;

/** `rows` with the changed stretches replaced; malformed ones are ignored. */
function merged(rows, changes, check) {
  const parts = { ...stretches(rows) };
  for (const [n, v] of changes) {
    if (v === null) delete parts[n];
    else if (Array.isArray(v) && !check(v) && inStretch(v, n)) parts[n] = v;
  }
  return Object.keys(parts).map(Number).sort((a, b) => a - b).flatMap((n) => parts[n]);
}

export function applySoundRecords(model, changes) {
  const d = new Next(model);
  const tracks = new Map(); // id → { core?, <part>? }
  const rows = new Map(); // "lane:<pattern>/<note>" or "curve:<id>" → [[n, value]]
  const group = (map, key, make) => (map.has(key) ? map.get(key) : (map.set(key, make()), map.get(key)));

  for (const [key, v] of Object.entries(changes)) {
    const i = key.indexOf(":");
    const kind = key.slice(0, i);
    const id = key.slice(i + 1);
    if (kind === "song") {
      if (!SHARED.includes(id) || (v === null && id !== "key" && id !== "title")) continue;
      const test = { ...d.m, [id]: v };
      if (v === null && id === "title") delete test.title;
      if (songProblems(test, [id]).length) continue;
      d.m = test;
      if (id === "tempo" || id === "rate") d.wide = true;
    } else if (kind === "track") {
      const [track, part] = id.split("/");
      if (isId(track) && (part === undefined || PARTS.includes(part))) group(tracks, track, () => ({}))[part ?? "core"] = v;
    } else if (kind === "lane" || kind === "curve") {
      const at = key.lastIndexOf("#");
      const n = Number(key.slice(at + 1));
      if (at > i && Number.isInteger(n) && n >= 0) group(rows, key.slice(0, at), () => []).push([n, v]);
    } else if (kind === "pattern" && isId(id)) {
      if (v === null) d.put("patterns", id, undefined);
      else if (isObj(v) && wellFormed("pattern", { ...v, lanes: {} })) d.put("patterns", id, { ...v, lanes: own(d.m.patterns, id) ? d.m.patterns[id].lanes : {} });
    } else if (kind === "media" && isId(id)) {
      const old = own(d.m.media, id) ? d.m.media[id] : null;
      if (v === null) d.put("media", id, undefined);
      else if (isObj(v) && typeof v.mime === "string") d.put("media", id, { ...mediaInfo(v), id, ...(old?.bytes ? { bytes: old.bytes } : { missing: true }) }); // office-sync.js adds the bytes
    } else if (WHOLE.includes(kind) && isId(id)) {
      const map = MAP_OF_KIND[kind];
      if (v === null) d.put(map, id, undefined);
      else if (wellFormed(kind, v)) {
        if (map === "sources") d.wide = true;
        d.put(map, id, v);
      }
    }
  }

  for (const [id, parts] of tracks) {
    const old = own(d.m.tracks, id) ? d.m.tracks[id] : null;
    let core = parts.core === undefined ? old && trackCore(old) : parts.core;
    if (id === MASTER && (!isObj(core) || core.type !== MASTER)) core = trackCore(old);
    if (!isObj(core)) {
      d.put("tracks", id, undefined);
      continue;
    }
    const form = fieldsOf("track", core);
    const next = {};
    for (const k of Object.keys(core)) {
      if (PARTS.includes(k) || k === "__proto__") continue;
      const v = passes(own(form, k) ? form[k] : null, core[k]) ? core[k] : old && own(old, k) ? old[k] : undefined;
      if (v !== undefined) next[k] = v;
    }
    for (const p of PARTS) {
      const v = parts[p] === undefined ? old?.[p] : parts[p] === null && id !== MASTER ? undefined : passes(form[p], parts[p]) ? parts[p] : old?.[p];
      if (v !== undefined && form[p]) next[p] = v;
    }
    // a part that is missing was deleted together with the track, or is still on its way
    const whole = Object.entries(form).every(([k, spec]) => passes(spec, next[k]));
    d.wide ||= parts.core !== undefined || parts.sends !== undefined;
    if (whole) d.put("tracks", id, next);
    else if (id !== MASTER) d.put("tracks", id, undefined);
  }

  for (const [key, list] of rows) {
    const id = key.slice(key.indexOf(":") + 1);
    if (key.startsWith("lane:")) {
      const [pattern, note] = id.split("/");
      if (!own(d.m.patterns, pattern) || !isNote(note)) continue;
      const p = d.m.patterns[pattern];
      const { [note]: hits = [], ...lanes } = p.lanes;
      const now = merged(hits, list, checkLane);
      if (now.length) lanes[note] = now;
      d.put("patterns", pattern, { ...p, lanes });
    } else if (id !== "__proto__") {
      const now = merged(own(d.m.curves, id) ? d.m.curves[id] : [], list, checkCurve).slice(0, LIMITS.curvePoints);
      d.put("curves", id, now.length ? now : undefined);
    }
  }
  fit(d);
  return d.m;
}

// ------------------------------------------------------------------------------------------------- fitting together

const wrong = (m, map, id) => entryProblems(m, KIND_OF_MAP[map], id).some((p) => p.severity === "error");

/** Makes the parts of a merged song fit. Depends only on the content, never on who sent what first. */
function fit(d) {
  const keys = (map) => Object.keys(d.m[map]).sort();
  const drop = (map, id) => d.put(map, id, undefined);
  /** The entries to look at: the changed ones, or all of them when others may depend on a change. */
  const affected = (map) => (d.wide ? keys(map) : [...d.changed].filter((x) => x.startsWith(`${map} `)).map((x) => x.slice(map.length + 1)).filter((id) => own(d.m[map], id)).sort());
  const dropWrong = (map) => affected(map).forEach((id) => wrong(d.m, map, id) && drop(map, id));

  for (const x of [...d.changed]) {
    const [map, id] = x.split(" ");
    if (OWN_IDS.includes(map)) OWN_IDS.filter((m) => own(d.m[m], id)).slice(1).forEach((m) => drop(m, id));
  }

  dropWrong("sources");
  let notes = 0;
  for (const id of keys("patterns")) if ((notes += notesIn(d.m.patterns[id])) > LIMITS.notes) (notes -= notesIn(d.m.patterns[id])), drop("patterns", id);
  for (const id of affected("instruments")) {
    const e = d.m.instruments[id];
    const lost = Object.entries(e.pads || {}).filter(([, p]) => p.src !== undefined && !own(d.m.sources, p.src));
    if (lost.length) d.put("instruments", id, { ...e, pads: { ...e.pads, ...Object.fromEntries(lost.map(([n, { src: _src, ...p }]) => [n, p])) } });
  }

  keys("tracks").filter((id) => id !== MASTER).slice(LIMITS.tracks).forEach((id) => drop("tracks", id));
  const used = new Set();
  for (const id of keys("tracks")) {
    const track = d.m.tracks[id];
    if ((track.type === MASTER) !== (id === MASTER) || (track.inst && used.has(track.inst))) {
      drop("tracks", id);
      continue;
    }
    if (track.inst) {
      used.add(track.inst);
      if (!own(d.m.instruments, track.inst)) d.put("instruments", track.inst, defaultsOf("instrument"));
    }
    const isBus = (x) => own(d.m.tracks, x) && d.m.tracks[x].type === "bus";
    const next = { fx: track.fx.filter((x) => own(d.m.effects, x) && !used.has(x)).slice(0, LIMITS.effectsPerTrack) };
    next.fx.forEach((x) => used.add(x));
    if (id !== MASTER) {
      next.sends = track.sends.filter((s, i, all) => isBus(s.to) && all.findIndex((x) => x.to === s.to) === i).slice(0, LIMITS.sendsPerTrack);
      next.out = isBus(track.out) ? track.out : MASTER;
    }
    if (next.fx.length !== track.fx.length || (id !== MASTER && (next.sends.length !== track.sends.length || next.out !== track.out))) {
      d.wide = true;
      d.put("tracks", id, { ...track, ...next });
    }
  }
  for (const id of affected("effects")) {
    const e = d.m.effects[id];
    if (e.key && (e.key === MASTER || !own(d.m.tracks, e.key))) d.put("effects", id, { ...e, key: null });
  }
  if (routingProblems(d.m).some((p) => p.code === "cycle")) cutCycles(d);

  dropWrong("clips");
  if (Object.keys(d.m.clips).length > LIMITS.clips) keys("clips").slice(LIMITS.clips).forEach((id) => drop("clips", id));
  dropWrong("curves");
  dropWrong("frozen");
}

/** Two people connected two buses with each other: connections are added in a fixed order, and what closes a circle goes. */
function cutCycles(d) {
  const next = new Map(); // track → tracks it feeds
  const reaches = (from, to, seen = new Set()) => from === to || (!seen.has(from) && (seen.add(from), [...(next.get(from) || [])].some((x) => reaches(x, to, seen))));
  const connect = (from, to) => {
    if (reaches(to, from)) return false;
    next.set(from, [...(next.get(from) || []), to]);
    return true;
  };
  const ids = Object.keys(d.m.tracks).sort();
  for (const id of ids) {
    if (id === MASTER) continue;
    const track = d.m.tracks[id];
    const out = connect(id, track.out) ? track.out : MASTER;
    if (out !== track.out) d.put("tracks", id, { ...track, out });
  }
  for (const id of ids) {
    const track = d.m.tracks[id];
    const sends = (track.sends || []).filter((s) => connect(id, s.to));
    if (id !== MASTER && sends.length !== track.sends.length) d.put("tracks", id, { ...track, sends });
  }
  for (const id of ids) for (const x of d.m.tracks[id].fx) if (d.m.effects[x].key && !connect(d.m.effects[x].key, id)) d.put("effects", x, { ...d.m.effects[x], key: null });
  d.wide = true;
}

/** Called once before a song is shared. A song that is locked (newer, or with an error) cannot be edited, also not live. */
function prepare(prj) {
  const { model, readOnly } = openModel(prj.model);
  if (readOnly) throw new Error(t("This song is read-only."));
  prj.model = model;
}

export const soundCollabAdapter = { records: soundRecords, applyRecords: applySoundRecords, inlineMedia: 0, prepare, retryAfterLocal: true };
