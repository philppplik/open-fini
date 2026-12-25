// Validation of a Sound model (docs/adr/0044-sound-engine.md). Pure.
//
// It reports and never repairs: every problem is { severity: "error" | "warning", code, path, message } with the path
// of the place ("clips.c1.src"). ops.js checks what an operation touched with the same functions; the studio, the
// Doctor and `ofini sound validate` check whole files.
//
//   validate(model) → problems          errors first; at most MAX problems
//   openModel(raw) → { model, readOnly, newer, problems }     after loading a file: a newer schema or errors → read-only
//   entryProblems(model, kind, id) · songProblems(model, fields?) · limitProblems(model) · routingProblems(model)
//
// Codes (each has a file in tests/sound/model/fixtures/broken/)
//   schema     not a Sound model, or no readable schema version       map        a map is missing or not an object
//   id         an id is malformed                                      duplicate-id   one id in two maps (tracks, effects, …)
//   type, range, value, missing, unknown, duplicate, order, start, note    a field (model.js ▸ FIELDS); "unknown" warns
//   ref        something named does not exist or is of the wrong type  master     the master track is missing or misplaced
//   clip-track a clip on a track that cannot hold it                   unit       a speech clip that is not on frames
//   source     neither or both of `media` and `asset`                  source-range   a clip outside its file
//   fade       fades longer than the clip                              bar        a meter change that is not on a bar line
//   cycle      buses that feed each other                              shared     an effect or instrument used twice
//   curve      a curve for something that has no such control          limit      more than LIMITS allows
//   missing-file  (warning) the bytes of a sound file are not in the document; everything else can be edited
import { CLIPS_OF_TRACK, KIND_OF_MAP, LIMITS, MAPS, MASTER, SCHEMA_VERSION, SONG_FIELDS, checkCurve, countNotes, fieldsOf, isId, isObj, own } from "./model.js";
import { barTicks, ticksToFrames } from "./time.js";

export const MAX = 500;
/** Clip types a track can hold. */
const holds = (t) => (own(CLIPS_OF_TRACK, t.type) ? CLIPS_OF_TRACK[t.type] : []);
const problem = (code, path, message, severity = "error") => ({ severity, code, path, message });

/** Problems of the plain fields of an object. */
function fieldProblems(fields, value, path, out) {
  for (const [k, spec] of Object.entries(fields)) {
    if (value[k] === undefined) {
      if (!spec.opt) out.push(problem("missing", `${path}${k}`, "is missing"));
      continue;
    }
    const bad = spec.check(value[k]);
    if (bad) out.push(problem(bad[0], `${path}${k}`, bad[1]));
  }
}

/** Problems of the song's own fields (all, or only `names`). */
export function songProblems(model, names = Object.keys(SONG_FIELDS)) {
  const out = [];
  fieldProblems(Object.fromEntries(names.map((k) => [k, SONG_FIELDS[k]])), model, "", out);
  if (!out.length && names.includes("meter"))
    model.meter.forEach((m, i) => {
      if (i && (m.at - model.meter[i - 1].at) % barTicks(model.meter[i - 1])) out.push(problem("bar", `meter.${i}.at`, "a meter change must stand on a bar line"));
    });
  return out;
}

const TARGETS = ["tracks", "effects", "instruments"];

/** Problems of one entry: its fields and everything it refers to. */
export function entryProblems(model, kind, id) {
  const map = `${kind === "media" || kind === "frozen" ? kind : `${kind}s`}`;
  const e = model[map][id];
  const path = `${map}.${id}`;
  const out = [];
  const err = (code, field, message) => out.push(problem(code, field ? `${path}.${field}` : path, message));
  const ref = (field, target, value, test = () => true) => {
    if (!own(model[target], value)) err("ref", field, `“${value}” does not exist`);
    else if (!test(model[target][value])) err("ref", field, `“${value}” cannot be used here`);
  };
  if (kind === "curve") {
    const [target, control, extra] = id.split("/");
    if (!isId(target) || !control || control.length > 120 || extra !== undefined) return [problem("id", path, "must be named <id>/<control>")];
    const where = TARGETS.find((m) => own(model[m], target));
    if (!where) err("ref", "", `“${target}” does not exist`);
    else if (where === "tracks" && !["gain", "pan"].includes(control) && !(control.startsWith("send:") && (model.tracks[target].sends || []).some((s) => s.to === control.slice(5)))) err("curve", "", `a track has no control “${control}”`);
    const bad = checkCurve(e);
    if (bad) err(bad[0], "", bad[1]);
    return out;
  }
  if (!isId(id)) return [problem("id", path, "is not a valid id")];
  if (!isObj(e)) return [problem("type", path, "must be an object")];
  if (kind === "media") {
    if (typeof e.mime !== "string") err("missing", "mime", "is missing");
    if (e.missing) out.push(problem("missing-file", path, `the file “${String(e.name || id).slice(0, 80)}” is not in this document and stays silent`, "warning"));
    return out;
  }
  const fields = fieldsOf(kind, e);
  fieldProblems(fields, e, `${path}.`, out);
  for (const k of Object.keys(e)) if (!own(fields, k)) out.push(problem("unknown", `${path}.${k}`, "is not known to this version and is kept as it is", "warning"));
  if (out.some((p) => p.severity === "error")) return out; // references of a malformed entry would only repeat the message

  if (kind === "track") {
    if ((id === MASTER) !== (e.type === "master")) err("master", "type", "the master track has the id “master”, and only it");
    e.fx.forEach((x, i) => ref(`fx.${i}`, "effects", x));
    if (e.fx.length > LIMITS.effectsPerTrack) err("limit", "fx", `a track has at most ${LIMITS.effectsPerTrack} effects`);
    if (e.type === "pattern") ref("inst", "instruments", e.inst);
    if (e.type !== "master") {
      ref("out", "tracks", e.out, (t) => t.type === "bus" || t.type === "master");
      if (e.sends.length > LIMITS.sendsPerTrack) err("limit", "sends", `a track has at most ${LIMITS.sendsPerTrack} sends`);
      e.sends.forEach((s, i) => ref(`sends.${i}.to`, "tracks", s.to, (t) => t.type === "bus"));
      if (new Set(e.sends.map((s) => s.to)).size !== e.sends.length) err("duplicate", "sends", "sends to the same bus twice");
    }
  } else if (kind === "clip") {
    const t = model.tracks[e.track];
    if (!t) ref("track", "tracks", e.track);
    else if (!holds(t).includes(e.type)) err("clip-track", "track", `a ${t.type} track cannot hold this clip`);
    else if (t.type === "speech" && e.unit !== "frame") err("unit", "unit", "clips on a speech track stand on frames");
    if (e.type === "pattern") ref("pattern", "patterns", e.pattern);
    if (e.type === "design") ref("design", "designs", e.design);
    if (e.type === "audio") {
      const s = model.sources[e.src];
      if (!s) ref("src", "sources", e.src);
      else if (e.in + e.frames > s.frames) err("source-range", "frames", `reaches past the end of the file (${s.frames} samples)`);
      if (e.fade[0] + e.fade[1] > e.frames) err("fade", "fade", "the fades are longer than the clip");
    }
    if (!out.length && clipSpan(model, e).end > LIMITS.hours * 3600 * model.rate) err("limit", "at", `ends after ${LIMITS.hours} hours`);
  } else if (kind === "instrument") {
    for (const [n, p] of Object.entries(e.pads || {})) if (p.src !== undefined) ref(`pads.${n}.src`, "sources", p.src);
  } else if (kind === "effect") {
    if (e.key) ref("key", "tracks", e.key, (t) => t.type !== "master");
  } else if (kind === "source") {
    if ((e.media === undefined) === (e.asset === undefined)) err("source", "", "needs either a file (media) or a built-in sound (asset)");
    else if (e.media !== undefined) ref("media", "media", e.media);
  } else if (kind === "frozen") {
    ref("", "tracks", id, (t) => holds(t).length > 0);
    ref("src", "sources", e.src);
  }
  return out;
}

/** Where a clip lies in the song, in frames: { start, len, end }. */
export function clipSpan(model, c) {
  const start = c.unit === "frame" ? c.at : ticksToFrames(model, c.at);
  let len;
  if (c.type === "audio") len = Math.max(1, Math.round((c.frames * model.rate * (c.stretch || 1)) / (model.sources[c.src].rate * (c.speed || 1))));
  else if (c.type === "design") len = c.len; // designs have a length in frames
  else len = ticksToFrames(model, c.at + c.len) - start;
  return { start, len, end: start + len };
}

export function limitProblems(model) {
  const out = [];
  const over = (n, max, path, what) => n > max && out.push(problem("limit", path, `a song has at most ${max.toLocaleString("en-US")} ${what} (this one has ${n.toLocaleString("en-US")})`));
  over(Object.keys(model.tracks).length - (own(model.tracks, MASTER) ? 1 : 0), LIMITS.tracks, "tracks", "tracks");
  over(Object.keys(model.clips).length, LIMITS.clips, "clips", "clips");
  over(countNotes(model), LIMITS.notes, "patterns", "notes");
  return out;
}

/** Buses that feed each other (through output, sends or the key input of an effect), and parts used twice. */
export function routingProblems(model) {
  const out = [];
  const users = new Map();
  const use = (id, path) => (users.has(id) ? out.push(problem("shared", path, `“${id}” already belongs to another track`)) : users.set(id, path));
  const state = new Map();
  const visit = (id) => {
    if (state.get(id) === 2) return false;
    if (state.get(id) === 1) return true;
    state.set(id, 1);
    const t = model.tracks[id];
    const next = [];
    if (t && id !== MASTER) next.push(t.out, ...(t.sends || []).map((s) => s.to));
    next.push(...(keyed.get(id) || []));
    const hit = next.some(visit);
    state.set(id, 2);
    return hit;
  };
  // the key input of an effect makes its track depend on another track, like a send
  const keyed = new Map();
  for (const [id, t] of Object.entries(model.tracks)) {
    if (!isObj(t)) continue;
    if (t.inst) use(t.inst, `tracks.${id}.inst`);
    (t.fx || []).forEach((x, i) => {
      use(x, `tracks.${id}.fx.${i}`);
      const k = model.effects[x]?.key;
      if (k) keyed.set(k, [...(keyed.get(k) || []), id]);
    });
  }
  for (const id of Object.keys(model.tracks).sort()) if (!state.has(id) && visit(id)) out.push(problem("cycle", `tracks.${id}.out`, "this track feeds itself through a bus, a send or a key input"));
  return out;
}

export function validate(model) {
  if (!isObj(model)) return [problem("schema", "", "is not a Sound document")];
  if (!Number.isInteger(model.schema) || model.schema < 1) return [problem("schema", "schema", "has no readable schema version")];
  const out = [];
  for (const m of MAPS) if (!isObj(model[m])) out.push(problem("map", m, "must be an object"));
  out.push(...songProblems(model));
  if (out.length) return out;
  if (!own(model.tracks, MASTER)) out.push(problem("master", "tracks.master", "the master track is missing"));
  const seen = new Map();
  for (const m of MAPS) {
    if (m === "curves" || m === "frozen") continue;
    for (const id of Object.keys(model[m])) {
      if (seen.has(id)) out.push(problem("duplicate-id", `${m}.${id}`, `the id is also used in ${seen.get(id)}`));
      else seen.set(id, m);
    }
  }
  out.push(...limitProblems(model));
  for (const m of MAPS) {
    for (const id of Object.keys(model[m])) {
      if (out.length >= MAX) break;
      out.push(...entryProblems(model, KIND_OF_MAP[m], id));
    }
  }
  if (!out.some((p) => p.severity === "error")) out.push(...routingProblems(model));
  const errors = out.filter((p) => p.severity === "error");
  return [...errors, ...out.filter((p) => p.severity !== "error")].slice(0, MAX);
}

/**
 * The model of a loaded file. Nothing is repaired: a file with errors, or from a newer version, opens read-only, so
 * saving cannot lose what this version does not understand.
 */
export function openModel(raw) {
  if (!isObj(raw)) return { model: raw, readOnly: true, newer: false, problems: validate(raw) };
  const { _raw, ...model } = raw; // the mark of core/office.js ▸ fromManifest
  if (Number.isInteger(model.schema) && model.schema > SCHEMA_VERSION)
    return { model, readOnly: true, newer: true, problems: [problem("newer", "schema", `was saved by a newer version of OpenFini (Sound schema ${model.schema}; this version understands ${SCHEMA_VERSION})`, "warning")] };
  const problems = validate(model);
  return { model, readOnly: problems.some((p) => p.severity === "error"), newer: false, problems };
}

export const errorText = (p) => (p.path ? `${p.path}: ${p.message}` : p.message);
