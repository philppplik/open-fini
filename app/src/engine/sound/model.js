// The model of a Sound document, schema 1 (docs/adr/0044-sound-engine.md, docs/concepts/sound-studio.md §5). Pure.
//
// A Sound document is an OpenFini document whose project (doc.office, core/office.js) has the kind "sound". The model
// is plain JSON, an immutable value: only ops.js makes a changed copy. Flat maps with ids, so two people can edit
// two things at the same time.
//
//   schema 1 · title · rate (frames per second of the song) · start ("song" | "beat" | "speech" | "effect": layout only)
//   tempo    [{ at, bpm }]                        sorted, first at 0; a tempo holds until the next entry
//   meter    [{ at, num, den }]                   sorted, first at 0; changes stand on bar lines
//   key      { root, scale } | null
//   chords   [{ at, name }]                       sorted
//   swing    0.5 (straight) … 0.75                part of a pair of sixteenths that the first one takes
//   seed     whole number                         every random value of the song comes from it (chance, humanize)
//   loop?    { mode: "off" | "song" | "part", at?, len? }   what is repeated while playing (loop.js); ticks of the part. Not
//            an undo step, and each person has their own while a song is edited together
//   sections { id: { name, at, len, color? } }
//   tracks   { id: { type, name, ord, gain, pan, mute, inst?, fx, sends, out?, color? } }
//              type  pattern (notes for `inst`) | audio | speech (audio clips on sample positions) | bus | master
//              ord   order key (collab/fractional.js)     gain  dB     pan  -1 … 1     fx  effect ids in order
//              sends [{ to: bus id, gain, pre? }]         out   "master" or a bus id
//              There is exactly one master, with the id "master"; it has no `ord`, `sends` or `out`.
//   clips    { id: { track, type, at, unit?, gain, mute?, name?, color?, … } }
//              at    ticks, or frames of the song with `unit: "frame"` (audio and design clips; always on speech tracks)
//              pattern  len, pattern, offset?, transpose?     the pattern repeats until `len`; `offset` ticks are
//                                                             skipped at the start (set by a cut on the left)
//              audio    src, in, frames, fade, shape?, speed?, stretch?, semitones?, reverse?
//                       `in`, `frames` and both fades are samples of the file; speed 2 is an octave up and half as long;
//                       stretch 2 is twice as long at the same pitch
//              design   design, len                           an effect made in the designer
//   patterns { id: { name?, len, step?, swing?, humanize?, lanes } }
//              lanes { "<note 0–127>": [[tick, velocity 1–127, extras?], …] }   sorted by tick, one hit per tick
//              extras { len?: ticks, chance?: 0–1, repeats?: 1–16 hits inside len, shift?: ticks }
//              A hit without `len` lasts one `step` (default 240). humanize { time: ticks, velocity } are the largest
//              deviations. The lanes hold drums and melodies alike; there is no second list of notes.
//   instruments { id: { type, preset?, params, pads? } }   pads { "<note>": { name?, voice?, src?, gain?, pan?, tune?,
//              choke?, mute?, params? } }: pads with the same `choke` number stop each other
//   effects  { id: { type, on, params, key? } }            key: a track that controls the effect (sidechain)
//   curves   { "<track, effect or instrument id>/<control>": [[tick, value, shape?], …] }   shape linear | hold | smooth
//              controls of a track: gain, pan, send:<bus id>
//   designs  { id: { name, len, seed, layers: [ … ] } }    reserved for the effect designer (layers are not checked yet)
//   markers  { id: { name, at, unit? } }
//   sources  { id: { media | asset, rate, channels, frames, name?, license?, author?, origin?, model?, bpm?, key? } }
//              media: id in `media`; asset: a built-in sound by name and version ("kits/deep-house/kick@1")
//   media    { id: { id, mime, name, bytes, missing? } }   the generic container of core/office.js; `missing` marks a
//                                                          file that was not there when the song was opened (not saved)
//   frozen   { "<track id>": { src, hash, on } }           a rendered copy that plays instead while `on`
//
// Not in the document: solo, zoom, selection, devices, waveform peaks, stretched copies.
//
// Public API
//   SCHEMA_VERSION, LIMITS, MASTER, MAPS, FIELDS (kind → field → check), KIND_OF_MAP, MAP_OF_KIND
//   emptyModel({ title, start, seed }) · starterModel(start, { title, seed }) · trackDefaults(type) …
//   openModel lives in validate.js: what the studio, the CLI and the Doctor call after loading
//   protectMaster(model) → model with a limiter as the last effect of the master, unless it has one
//   trackList(model) / trackClips(model, trackId)             in order
//   notesIn(pattern) / countNotes(model)                      cached per pattern
//   newId(prefix, taken, random) / isId / seededRandom        the ids of World and Proto
import { keyBetween, keysBetween, isKey } from "../../collab/fractional.js";
import { isId as isToken, newId, seededRandom } from "../proto/ids.js";
import { PPQ, STEP } from "./time.js";

export { newId, seededRandom };
/** True for a well-formed id. Names every object already has ("constructor") are not ids. */
export const isId = (s) => isToken(s) && !(s in Object.prototype);

export const SCHEMA_VERSION = 1;
export const MASTER = "master";
export const LIMITS = Object.freeze({ tracks: 256, clips: 20000, notes: 200000, effectsPerTrack: 32, hours: 24, sendsPerTrack: 32, curvePoints: 20000, text: 500 });
export const RATES = Object.freeze([44100, 48000, 88200, 96000, 192000]);
export const STARTS = Object.freeze(["song", "beat", "speech", "effect"]);
export const TRACK_TYPES = Object.freeze(["pattern", "audio", "speech", "bus", "master"]);
/** Clip types a track can hold. */
export const CLIPS_OF_TRACK = Object.freeze({ pattern: ["pattern"], audio: ["audio", "design"], speech: ["audio"], bus: [], master: [] });
export const FADE_SHAPES = Object.freeze(["power", "linear", "smooth", "sharp"]);
export const CURVE_SHAPES = Object.freeze(["linear", "hold", "smooth"]);
export const SCALES = Object.freeze(["major", "minor", "dorian", "phrygian", "lydian", "mixolydian", "locrian", "harmonic-minor", "melodic-minor", "major-pentatonic", "minor-pentatonic", "blues", "chromatic"]);
export const ROOTS = Object.freeze(["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"]);

/** Map name → kind of entry (the first part of an operation's name). */
export const KIND_OF_MAP = Object.freeze({ sections: "section", tracks: "track", clips: "clip", patterns: "pattern", instruments: "instrument", effects: "effect", curves: "curve", designs: "design", markers: "marker", sources: "source", media: "media", frozen: "frozen" });
export const MAPS = Object.freeze(Object.keys(KIND_OF_MAP));
export const MAP_OF_KIND = Object.freeze(Object.fromEntries(Object.entries(KIND_OF_MAP).map(([m, k]) => [k, m])));
export const ID_PREFIX = Object.freeze({ section: "x", track: "t", clip: "c", pattern: "p", instrument: "i", effect: "f", design: "d", marker: "k", source: "s", media: "m" });

// ------------------------------------------------------------------------------------------------- field checks
// A check returns null, or [code, text]. A spec is { check, opt } (opt: the field may be missing).

export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v);
export const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const TICKS = 1e9; // far beyond 24 hours; the length of the song is checked in frames (validate.js)
const FRAMES = LIMITS.hours * 3600 * 192000;

const num = (min, max, whole = false) => (v) =>
  typeof v !== "number" || !Number.isFinite(v) ? ["type", "must be a number"] : whole && !Number.isInteger(v) ? ["type", "must be a whole number"] : v < min || v > max ? ["range", `must be between ${min} and ${max}`] : null;
const int = (min, max) => num(min, max, true);
const text = (max = LIMITS.text) => (v) => (typeof v !== "string" ? ["type", "must be text"] : v.length > max ? ["range", `must have at most ${max} characters`] : null);
const token = (v) => (typeof v === "string" && /^[a-z0-9][\w.:@/-]{0,119}$/i.test(v) ? null : ["type", "must be a short name of letters, digits and dashes"]);
const bool = (v) => (typeof v === "boolean" ? null : ["type", "must be true or false"]);
const oneOf = (list) => (v) => (list.includes(v) ? null : ["value", `must be one of ${list.join(", ")}`]);
const id = (v) => (isId(v) ? null : ["id", "must be an id"]);
const idList = (v) => (!Array.isArray(v) || !v.every(isId) ? ["type", "must be a list of ids"] : new Set(v).size !== v.length ? ["duplicate", "names something twice"] : null);
const nullable = (check) => (v) => (v === null ? null : check(v));
const params = (v) => {
  if (!isObj(v)) return ["type", "must be an object"];
  const bad = Object.keys(v).find((k) => token(k) || !(typeof v[k] === "boolean" || (typeof v[k] === "number" && Number.isFinite(v[k])) || (typeof v[k] === "string" && v[k].length <= LIMITS.text)));
  return bad === undefined ? null : ["type", `“${bad}” must be a number, a short text, true or false`];
};
const shape = (fields, required = []) => (v) => {
  if (!isObj(v)) return ["type", "must be an object"];
  for (const k of required) if (v[k] === undefined) return ["missing", `needs “${k}”`];
  for (const k of Object.keys(v)) {
    if (!own(fields, k)) return ["unknown", `has the unknown field “${k}”`];
    const bad = fields[k](v[k]);
    if (bad) return [bad[0], `“${k}” ${bad[1]}`];
  }
  return null;
};
const pair = (check) => (v) => (!Array.isArray(v) || v.length !== 2 ? ["type", "must be two values"] : check(v[0]) || check(v[1]));
const listOf = (check) => (v) => {
  if (!Array.isArray(v)) return ["type", "must be a list"];
  for (let i = 0; i < v.length; i++) {
    const bad = check(v[i]);
    if (bad) return [bad[0], `entry ${i} ${bad[1]}`];
  }
  return null;
};
/** A list of positions: sorted, each position once; `first0`: it starts at 0. */
const timed = (check, { first0 = false } = {}) => (v) => {
  const bad = listOf(check)(v);
  if (bad) return bad;
  if (first0 && v[0]?.at !== 0) return ["start", "must begin with an entry at 0"];
  for (let i = 1; i < v.length; i++) if (v[i].at <= v[i - 1].at) return ["order", `entry ${i} is not after the one before it`];
  return null;
};

const key = shape({ root: oneOf(ROOTS), scale: oneOf(SCALES) }, ["root", "scale"]);
const GAIN = num(-144, 48);
const PAN = num(-1, 1);
const NOTE_RE = /^(0|[1-9]\d?|1[01]\d|12[0-7])$/;
export const isNote = (k) => NOTE_RE.test(String(k));

const EXTRAS = shape({ len: int(1, TICKS), chance: num(0, 1), repeats: int(1, 16), shift: int(-PPQ * 4, PPQ * 4) });
/** One hit of a lane: [tick, velocity, extras?]. */
export const checkHit = (h) =>
  !Array.isArray(h) || h.length < 2 || h.length > 3
    ? ["type", "must be [tick, velocity] or [tick, velocity, extras]"]
    : (int(0, TICKS)(h[0]) && ["range", "starts at an impossible tick"]) || (int(1, 127)(h[1]) && ["range", "needs a velocity from 1 to 127"]) || (h.length === 3 ? EXTRAS(h[2]) : null);
/** A lane: hits sorted by tick, one per tick. */
export const checkLane = (lane) => {
  const bad = listOf(checkHit)(lane);
  if (bad) return bad;
  for (let i = 1; i < lane.length; i++) if (lane[i][0] <= lane[i - 1][0]) return ["order", `hit ${i} is not after the one before it`];
  return null;
};
const PAD = shape({ name: text(80), voice: token, src: id, gain: GAIN, pan: PAN, tune: num(-48, 48), choke: int(0, 64), mute: bool, params });
const perNote = (check, what) => (v) => {
  if (!isObj(v)) return ["type", "must be an object"];
  for (const k of Object.keys(v)) {
    if (!isNote(k)) return ["note", `“${k}” is not a note from 0 to 127`];
    const bad = check(v[k]);
    if (bad) return [bad[0], `${what} ${k}: ${bad[1]}`];
  }
  return null;
};
export const checkCurve = (points) => {
  if (!Array.isArray(points)) return ["type", "must be a list of points"];
  if (points.length > LIMITS.curvePoints) return ["limit", `has more than ${LIMITS.curvePoints} points`];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!Array.isArray(p) || p.length < 2 || p.length > 3 || int(0, TICKS)(p[0]) || num(-1e9, 1e9)(p[1]) || (p.length === 3 && !CURVE_SHAPES.includes(p[2]))) return ["type", `point ${i} must be [tick, value] or [tick, value, shape]`];
    if (i && p[0] <= points[i - 1][0]) return ["order", `point ${i} is not after the one before it`];
  }
  return null;
};

const f = (check) => ({ check, opt: false });
const o = (check) => ({ check, opt: true });
const COLOR = o((v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? null : ["type", "must be a color like #3366ff"]));
const ORD = (v) => (isKey(v) ? null : ["type", "must be an order key"]);

/** Fields of the song itself (`song.update`). */
export const SONG_FIELDS = Object.freeze({
  title: o(text()),
  rate: f(oneOf(RATES)),
  start: f(oneOf(STARTS)),
  tempo: f(timed(shape({ at: int(0, TICKS), bpm: num(20, 400) }, ["at", "bpm"]), { first0: true })),
  meter: f(timed(shape({ at: int(0, TICKS), num: int(1, 32), den: oneOf([1, 2, 4, 8, 16, 32]) }, ["at", "num", "den"]), { first0: true })),
  key: f(nullable(key)),
  chords: f(timed(shape({ at: int(0, TICKS), name: text(32) }, ["at", "name"]))),
  swing: f(num(0.5, 0.75)),
  seed: f(int(0, 0xffffffff)),
  loop: o(shape({ mode: oneOf(["off", "song", "part"]), at: int(0, TICKS), len: int(1, TICKS) }, ["mode"])),
});
/** Fields each person has for themselves while a song is edited together (sound/collab.js). */
export const PERSONAL_FIELDS = Object.freeze(["loop"]);

const TRACK = { type: f(oneOf(TRACK_TYPES)), name: f(text()), gain: f(GAIN), pan: f(PAN), mute: f(bool), fx: f(idList), color: COLOR };
const ROUTED = { ...TRACK, ord: f(ORD), sends: f(listOf(shape({ to: id, gain: GAIN, pre: bool }, ["to", "gain"]))), out: f(id) };
const CLIP = { track: f(id), type: f(oneOf(["pattern", "audio", "design"])), at: f(int(0, FRAMES)), unit: o(oneOf(["tick", "frame"])), gain: f(GAIN), mute: o(bool), name: o(text()), color: COLOR };

/** Fields per kind. Tracks and clips depend on their type: use `fieldsOf`. */
export const FIELDS = Object.freeze({
  section: { name: f(text()), at: f(int(0, TICKS)), len: f(int(1, TICKS)), color: COLOR },
  pattern: { name: o(text()), len: f(int(1, TICKS)), step: o(int(1, PPQ * 4)), swing: o(num(0.5, 0.75)), humanize: o(shape({ time: int(0, STEP), velocity: int(0, 64) })), lanes: f(perNote(checkLane, "lane")) },
  instrument: { type: f(token), name: o(text()), preset: o(token), params: f(params), pads: o(perNote(PAD, "pad")) },
  effect: { type: f(token), on: f(bool), params: f(params), key: o(nullable(id)) },
  design: { name: f(text()), len: f(int(1, FRAMES)), seed: f(int(0, 0xffffffff)), layers: f((v) => (Array.isArray(v) ? null : ["type", "must be a list"])) },
  marker: { name: f(text()), at: f(int(0, FRAMES)), unit: o(oneOf(["tick", "frame"])) },
  source: { media: o(id), asset: o(token), name: o(text()), rate: f(int(4000, 768000)), channels: f(int(1, 32)), frames: f(int(1, FRAMES * 4)), license: o(text()), author: o(text()), origin: o(oneOf(["imported", "recorded", "built-in", "generated", "rendered"])), model: o(text()), bpm: o(num(20, 400)), key: o(nullable(key)) },
  frozen: { src: f(id), hash: f(text(128)), on: f(bool) },
});
const TRACK_FIELDS = { master: TRACK, bus: ROUTED, audio: ROUTED, speech: ROUTED, pattern: { ...ROUTED, inst: f(id) } };
const FILE_POS = int(0, FRAMES * 4);
const CLIP_FIELDS = {
  pattern: { ...CLIP, unit: o(oneOf(["tick"])), len: f(int(1, TICKS)), pattern: f(id), offset: o(int(0, TICKS)), transpose: o(int(-48, 48)) },
  audio: { ...CLIP, src: f(id), in: f(FILE_POS), frames: f(int(1, FRAMES * 4)), fade: f(pair(FILE_POS)), shape: o(pair(oneOf(FADE_SHAPES))), speed: o(num(0.05, 20)), stretch: o(num(0.25, 4)), semitones: o(num(-48, 48)), reverse: o(bool) },
  design: { ...CLIP, len: f(int(1, FRAMES)), design: f(id) },
};
const typed = (table, entry, common) => (own(table, entry?.type) ? table[entry.type] : common);
/** The fields an entry can have. An unknown type gets the common ones, so the type itself is reported. */
export const fieldsOf = (kind, entry) => (kind === "track" ? typed(TRACK_FIELDS, entry, TRACK) : kind === "clip" ? typed(CLIP_FIELDS, entry, CLIP) : FIELDS[kind]);

// ------------------------------------------------------------------------------------------------- new content

/** Values a new entry gets for what the caller leaves out (`ops.js` ▸ create). */
export function defaultsOf(kind, type) {
  if (kind === "track") return { type, name: { pattern: "Instrument", audio: "Audio", speech: "Voice", bus: "Bus", master: "Master" }[type] || "Track", gain: 0, pan: 0, mute: false, fx: [], ...(type === "master" ? {} : { sends: [], out: MASTER }) };
  if (kind === "clip") return { type, at: 0, gain: 0, ...(type === "audio" ? { in: 0, fade: [0, 0] } : { len: PPQ * 4 }) };
  return { section: { name: "Section", at: 0, len: PPQ * 16 }, pattern: { len: PPQ * 4, lanes: {} }, instrument: { type: "synth", params: {} }, effect: { on: true, params: {} }, design: { name: "Effect", len: 48000, seed: 1, layers: [] }, marker: { name: "Marker", at: 0 }, source: {}, frozen: { on: true } }[kind] || {};
}

/** A song without tracks. Every map is present, so nothing has to ask whether one exists. */
export function emptyModel({ title = "", start = "song", seed = 1 } = {}) {
  return {
    schema: SCHEMA_VERSION, title, rate: 48000, start,
    tempo: [{ at: 0, bpm: 120 }], meter: [{ at: 0, num: 4, den: 4 }], key: null, chords: [], swing: 0.5, seed: seed >>> 0,
    sections: {}, tracks: { [MASTER]: defaultsOf("track", "master") }, clips: {}, patterns: {}, instruments: {}, effects: {}, curves: {}, designs: {}, markers: {}, sources: {}, media: {}, frozen: {},
  };
}

/** A limiter on the master, so a loud mix never distorts at the output. Songs made in the studio begin with it. */
export function protectMaster(model) {
  const master = model.tracks[MASTER];
  if (master.fx.some((x) => model.effects[x]?.type === "limiter")) return model;
  let id = "limiter";
  while (own(model.effects, id)) id += "1";
  return { ...model, effects: { ...model.effects, [id]: { ...defaultsOf("effect"), type: "limiter", params: { ceiling: -1 } } }, tracks: { ...model.tracks, [MASTER]: { ...master, fx: [...master.fx, id] } } };
}

/** Hits of a lane from a text of steps: "x" hit, "X" loud, "o" soft, anything else silence. */
export const lane = (steps, step = STEP) => [...steps].flatMap((c, i) => (({ X: 118, x: 96, o: 60 })[c] ? [[i * step, { X: 118, x: 96, o: 60 }[c]]] : []));

const BAR = PPQ * 4;
const held = (notes, len) => notes.map(([at, vel = 90]) => [at, vel, { len }]);

/**
 * The document a starting point begins with. Every one is an ordinary song: the start chooses layout and content, never
 * what is possible.
 */
export function starterModel(start = "song", { title = "", seed = 1 } = {}) {
  const m = emptyModel({ title, start, seed });
  const ords = keysBetween(null, null, 4);
  const track = (id, type, name, i, more = {}) => (m.tracks[id] = { ...defaultsOf("track", type), name, ord: ords[i], ...more });
  const drums = { "36": lane("x.....x...x....."), "38": lane("....x.......x..."), "42": lane("x.o.x.o.x.o.x.oo") };
  const kit = { type: "drums", params: {}, pads: { "36": { name: "Kick", voice: "kick" }, "38": { name: "Snare", voice: "snare" }, "42": { name: "Hat", voice: "hat-closed", choke: 1 }, "46": { name: "Open hat", voice: "hat-open", choke: 1 } } };
  if (start === "beat") {
    m.tempo = [{ at: 0, bpm: 92 }];
    m.swing = 0.56;
    track("t1", "pattern", "Drums", 0, { inst: "i1" });
    m.instruments.i1 = kit;
    m.patterns.p1 = { name: "A", len: BAR, lanes: drums };
    m.clips.c1 = { ...defaultsOf("clip", "pattern"), track: "t1", len: BAR * 4, pattern: "p1" };
  } else if (start === "song") {
    m.tempo = [{ at: 0, bpm: 96 }];
    m.key = { root: "A", scale: "minor" };
    m.chords = ["Am", "F", "C", "G"].map((name, i) => ({ at: i * BAR, name }));
    const parts = [
      ["Drums", kit, { len: BAR, lanes: drums }],
      ["Bass", { type: "synth", params: {} }, { len: BAR * 4, lanes: Object.fromEntries([33, 29, 36, 31].map((n, i) => [n, held([[i * BAR], [i * BAR + 1440, 76], [i * BAR + 2400, 84]], 720)])) }],
      ["Chords", { type: "synth", params: {} }, { len: BAR * 4, lanes: chordLanes([[57, 60, 64], [57, 60, 65], [55, 60, 64], [55, 59, 62]]) }],
      ["Melody", { type: "synth", params: {} }, { len: BAR * 4, lanes: { "69": held([[0], [BAR * 2 + 1920]], 960), "72": held([[1440], [BAR]], 960), "74": held([[BAR * 3]], 1920), "76": held([[BAR * 2]], 1440) } }],
    ];
    parts.forEach(([name, inst, pattern], i) => {
      const n = i + 1;
      track(`t${n}`, "pattern", name, i, { inst: `i${n}`, gain: i ? -6 : 0 });
      m.instruments[`i${n}`] = inst;
      m.patterns[`p${n}`] = { name, ...pattern };
      m.clips[`c${n}`] = { ...defaultsOf("clip", "pattern"), track: `t${n}`, len: BAR * 8, pattern: `p${n}` };
    });
    m.sections = { x1: { name: "Verse", at: 0, len: BAR * 4 }, x2: { name: "Chorus", at: BAR * 4, len: BAR * 4 } };
  } else if (start === "speech") {
    track("t1", "speech", "Voice", 0);
  } else if (start === "effect") {
    track("t1", "audio", "Effect", 0);
  }
  return m;
}

function chordLanes(chords) {
  const out = {};
  chords.forEach((notes, i) => notes.forEach((n) => (out[n] ||= []).push([i * BAR, 72, { len: BAR - STEP }])));
  return out;
}

// ------------------------------------------------------------------------------------------------- reading

const byOrd = ([a, x], [b, y]) => (x.ord < y.ord ? -1 : x.ord > y.ord ? 1 : a < b ? -1 : a > b ? 1 : 0);
/** Tracks in their order, without the master: [{ id, ...track }]. */
export const trackList = (model) => Object.entries(model.tracks).filter(([k]) => k !== MASTER).sort(byOrd).map(([k, v]) => ({ id: k, ...v }));

/** Clips of a track by position: [{ id, ...clip }]. All clips of one track use the same unit in practice; ties by id. */
export const trackClips = (model, track) => Object.entries(model.clips).filter(([, c]) => c.track === track).map(([k, v]) => ({ id: k, ...v })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

/** An order key after the last track, or right after `after`. */
export function nextOrd(model, after = null) {
  const list = trackList(model);
  const i = after ? list.findIndex((t) => t.id === after) : list.length - 1;
  const a = list[i]?.ord ?? null;
  const b = list[i + 1]?.ord ?? null;
  return a !== null && a === b ? keyBetween(a, null) : keyBetween(a, b);
}

const noteCounts = new WeakMap();
export function notesIn(pattern) {
  const lanes = pattern?.lanes;
  if (!isObj(lanes)) return 0;
  let n = noteCounts.get(lanes);
  if (n === undefined) noteCounts.set(lanes, (n = Object.values(lanes).reduce((s, l) => s + (Array.isArray(l) ? l.length : 0), 0)));
  return n;
}
export const countNotes = (model) => Object.values(model.patterns).reduce((n, p) => n + notesIn(p), 0);
