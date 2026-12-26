// The sound plan: what an engine needs to play a song, and nothing about the document (docs/adr/0044-sound-engine.md,
// decision 2). Every studio that makes sound compiles its model into this form; the Rust engine reads it as the binary
// block of plan-bin.js. Pure, and the same model always gives the same plan.
//
//   compilePlan(model, { from?, to?, solo?, frozen?, onWarning? }) → plan
//       from, to   the range in frames (default: the whole song). Notes and clips that sound inside it are listed at
//                  their true positions, also when they begin before `from`
//       solo       track ids that are heard alone (personal, so it is not in the document)
//       frozen     false: play the tracks themselves instead of their frozen copies
//       onWarning  ({ code, path, message }) for parts that cannot be played yet
//   songLength(model) → frames
//   diffPlan(before, after) → patch           patchPlan(before, patch) → after
//   swung(tick, swing) → where a tick of the grid is heard (patterns.js ▸ unswung is the way back)
//
// The plan (all positions are frames of the song at `rate`, counted from its start; gains are dB, the engine converts
// them, because powers are not equal on every system; pan is −1 … 1)
//   { version: 1, rate, from, to, length,
//     tempo:   [{ frame, tick, bpm }]                      for effects and voices that follow the beat
//     meter:   [{ frame, num, den }]                       for the metronome
//     sources: [{ id, kind: "media" | "asset", ref, rate, channels, frames }]     only what the plan plays
//     nodes:   [{ id, kind, track, type, preset, on, params: { name: number | string | boolean }, pads: [{ note, source, params }] }]
//     connections: [{ from, to, port, gain }]              indexes into `nodes`; port 0 is the input, 1 the key input
//     notes:   [{ at, len, node, note, velocity, gain }]   sorted by at, node, note; `gain` is that of the clip
//     clips:   [{ at, len, node, id, source, in, frames, gain, fadeIn, fadeOut, shapeIn, shapeOut, speed, stretch, semitones, reverse }]
//     curves:  [{ target: "node" | "connection", index, param, points: [[frame, value, shape]] }] }
//
// Nodes stand in the order they are computed: a connection always goes from a lower to a higher index, and the last
// node is the output. Kinds, with their id for a track "t1":
//   player "t1:in"      plays the `clips` of an audio or speech track     instrument "<id>"  plays the `notes` of a pattern track
//   sum    "t1:in"      input of a bus or the master                      effect     "<id>"  one effect
//   strip  "t1"         gain, pan and mute of a track; sends leave behind it, or before it when they are `pre`
// The parameters of a strip are gain, pan and mute. Ids are stable, so an engine keeps the state of a node over a patch.
// A node that is off passes the sound through. A frozen track is a player and its strip: the file holds the sound before
// the fader.
//
// Notes: `velocity` is 1–127. Swing, humanize, chance and repeats are resolved here from the seed of the song, the
// clip, the note, its tick and the turn of the loop. So a render is equal every time, also from the middle.
//
// A patch is a plan without the notes and clips of nodes whose lists did not change: `{ …plan, patch: true, keep: [node
// ids] }`. An engine keeps those lists from the plan before and finds the node and the sources by id.
import { CLIPS_OF_TRACK, MASTER, own, trackClips, trackList } from "./model.js";
import { clipSpan } from "./validate.js";
import { STEP, fileFrames, framesToTicks, tempoSegments, ticksToFrames } from "./time.js";

export const PLAN_VERSION = 1;
/** Notes a plan holds at most; short loops over hours would be endless otherwise. */
export const MAX_NOTES = 1000000;
/** Numbers of the binary form (plan-bin.js); never reorder, only append. */
export const NODE_KINDS = Object.freeze(["player", "instrument", "sum", "effect", "strip"]);
export const SHAPES = Object.freeze(["linear", "hold", "smooth", "power", "sharp"]);

// ------------------------------------------------------------------------------------------------- random values

/** A 32-bit hash of whole numbers (the mixer of MurmurHash3), the same on every system. */
function mix(...values) {
  let h = 0x9e3779b9;
  for (const v of values) {
    let k = Math.imul(v | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    h ^= Math.imul(k, 0x1b873593);
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const hashText = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
};
const unit = (h) => h / 4294967296; // [0, 1)

// ------------------------------------------------------------------------------------------------- notes

/** Moves the second sixteenth of a pair: at 0.5 nothing changes, at 0.66 it sits on the triplet. */
export function swung(tick, swing) {
  if (swing === 0.5) return tick;
  const pos = ((tick % (2 * STEP)) + 2 * STEP) % (2 * STEP);
  const base = tick - pos;
  return base + (pos < STEP ? pos * 2 * swing : 2 * STEP * swing + (pos - STEP) * 2 * (1 - swing));
}

/**
 * The hits of a pattern clip: calls add(start and end in ticks of the song, note, velocity) → go on? Turns of the loop
 * that cannot reach `range` (ticks) are skipped. False when `add` stopped it.
 */
function clipNotes(model, id, clip, range, add) {
  const p = model.patterns[clip.pattern];
  const swing = p.swing ?? model.swing;
  const offset = clip.offset || 0;
  const who = hashText(id);
  const hum = p.humanize || {};
  for (const key of Object.keys(p.lanes)) {
    const lane = +key;
    const note = lane + (clip.transpose || 0);
    if (note < 0 || note > 127) continue;
    for (const [tick, velocity, x = {}] of p.lanes[key]) {
      if (tick >= p.len) continue; // behind the end of a shortened pattern
      const len = x.len ?? p.step ?? STEP;
      const reach = len + 2 * STEP + Math.abs(x.shift || 0) + (hum.time || 0);
      const base = clip.at - offset + tick;
      const first = Math.max(0, Math.floor((Math.max(range[0], clip.at) - reach - base) / p.len));
      const last = Math.ceil((Math.min(range[1], clip.at + clip.len) + reach - base) / p.len);
      for (let turn = first; turn <= last; turn++) {
        const pos = turn * p.len + tick - offset; // in the clip, on the grid
        if (pos < 0 || pos >= clip.len) continue;
        const dice = (salt) => unit(mix(model.seed, who, lane, tick, turn, salt));
        if (x.chance !== undefined && dice(1) >= x.chance) continue;
        const start = turn * p.len + swung(tick, swing);
        const stop = turn * p.len + swung(tick + len, swing);
        const late = (x.shift || 0) + (hum.time ? Math.round((dice(2) * 2 - 1) * hum.time) : 0);
        const loud = hum.velocity ? Math.round((dice(3) * 2 - 1) * hum.velocity) : 0;
        const vel = Math.max(1, Math.min(127, velocity + loud));
        const n = x.repeats || 1;
        for (let r = 0; r < n; r++) {
          const a = clip.at + start - offset + late + ((stop - start) * r) / n;
          const b = Math.min(clip.at + start - offset + late + ((stop - start) * (r + 1)) / n, clip.at + clip.len);
          if (b > Math.max(0, a) && !add(Math.max(0, a), b, note, vel)) return false;
        }
      }
    }
  }
  return true;
}

// ------------------------------------------------------------------------------------------------- compile

/** Frames from the start to the end of the last clip. */
export const songLength = (model) => Object.values(model.clips).reduce((n, c) => Math.max(n, clipSpan(model, c).end), 0);

const strip = (id, t, mute) => ({ id, kind: "strip", track: id, type: "", preset: "", on: true, params: { gain: t.gain, mute, pan: t.pan }, pads: [] });
const sortedParams = (p) => Object.fromEntries(Object.keys(p || {}).sort().map((k) => [k, p[k] === 0 ? 0 : p[k]])); // no −0: it would not survive JSON

/** Tracks in the order they are computed: everything a track listens to comes before it. The master is last. */
function sortTracks(model) {
  const tracks = [...trackList(model), { id: MASTER, ...model.tracks[MASTER] }];
  const feeds = new Map(tracks.map((t) => [t.id, []])); // track → what must come before it
  for (const t of tracks) {
    if (t.id !== MASTER) for (const to of [t.out, ...t.sends.map((s) => s.to)]) feeds.get(to).push(t.id);
    for (const x of t.fx) if (model.effects[x].key) feeds.get(t.id).push(model.effects[x].key);
  }
  const out = [];
  const done = new Set();
  const visit = (id) => {
    if (done.has(id)) return;
    done.add(id);
    feeds.get(id).forEach(visit);
    out.push(id);
  };
  tracks.forEach((t) => visit(t.id));
  return out;
}

export function compilePlan(model, { from = 0, to = null, solo = [], frozen = true, onWarning = () => {} } = {}) {
  const length = songLength(model);
  const end = to ?? length;
  const plan = { version: PLAN_VERSION, rate: model.rate, from, to: end, length, tempo: tempoSegments(model).map(({ frame, tick, bpm }) => ({ frame, tick, bpm })), meter: model.meter.map((m) => ({ frame: ticksToFrames(model, m.at), num: m.num, den: m.den })), sources: [], nodes: [], connections: [], notes: [], clips: [], curves: [] };
  const index = new Map(); // node id → index
  const inputs = new Map(); // track id → index of its first node
  const links = new Map(); // "track/send:bus" → index of the connection
  const heard = (at, len) => at < end && at + len > from;
  const range = [framesToTicks(model, from) - 1, framesToTicks(model, end) + 1];

  const node = (n) => {
    index.set(n.id, plan.nodes.length);
    return plan.nodes.push(n) - 1;
  };
  const connect = (a, b, gain = 0, port = 0) => plan.connections.push({ from: a, to: b, port, gain: gain === 0 ? 0 : gain }) - 1;
  const sources = new Map();
  const sourceOf = (id) => {
    if (!sources.has(id)) {
      const s = model.sources[id];
      sources.set(id, plan.sources.push({ id, kind: s.media !== undefined ? "media" : "asset", ref: s.media ?? s.asset, rate: s.rate, channels: s.channels, frames: s.frames }) - 1);
    }
    return sources.get(id);
  };
  const isFrozen = (id) => frozen && own(model.frozen, id) && model.frozen[id].on;

  const alone = new Set(solo.filter((id) => own(model.tracks, id)));
  // a soloed bus needs what feeds it, and a soloed track needs the buses it runs through
  const feedsSolo = (id, seen = new Set()) => alone.has(id) || (id !== MASTER && !seen.has(id) && (seen.add(id), [model.tracks[id].out, ...model.tracks[id].sends.map((s) => s.to)].some((x) => x !== MASTER && feedsSolo(x, seen))));
  const silent = (id) => alone.size > 0 && model.tracks[id].type !== "bus" && id !== MASTER && !feedsSolo(id);

  const order = sortTracks(model);
  const clipsBy = new Map(order.map((id) => [id, []]));
  for (const id of order) if ((CLIPS_OF_TRACK[model.tracks[id].type] || []).length) clipsBy.set(id, trackClips(model, id));

  for (const id of order) {
    const t = model.tracks[id];
    const cold = isFrozen(id);
    let last;
    if (t.type === "pattern" && !cold) {
      const inst = model.instruments[t.inst];
      const pads = Object.keys(inst.pads || {}).map(Number).sort((a, b) => a - b).map((note) => {
        const { src, params, name: _name, ...rest } = inst.pads[note];
        return { note, source: src === undefined ? -1 : sourceOf(src), params: sortedParams({ ...params, ...rest }) };
      });
      last = node({ id: t.inst, kind: "instrument", track: id, type: inst.type, preset: inst.preset || "", on: true, params: sortedParams(inst.params), pads });
    } else last = node({ id: `${id}:in`, kind: t.type === "bus" || t.type === "master" ? "sum" : "player", track: id, type: "", preset: "", on: true, params: {}, pads: [] });
    inputs.set(id, last);
    if (!cold)
      for (const x of t.fx) {
        const e = model.effects[x];
        const n = node({ id: x, kind: "effect", track: id, type: e.type, preset: "", on: e.on, params: sortedParams(e.params), pads: [] });
        connect(last, n);
        if (e.key) connect(index.get(e.key), n, 0, 1);
        last = n;
      }
    const pre = last;
    const s = node(strip(id, t, t.mute || silent(id)));
    connect(pre, s);

    // content
    const input = inputs.get(id);
    if (cold) {
      const f = model.frozen[id];
      const file = model.sources[f.src];
      const len = fileFrames(file.frames, file.rate, model.rate);
      if (heard(0, len)) plan.clips.push(audio({ at: 0, len, node: input, id, source: sourceOf(f.src), frames: file.frames }));
    } else
      for (const c of clipsBy.get(id)) {
        if (c.mute) continue;
        const span = clipSpan(model, c);
        if (c.type === "pattern") {
          if (!heard(span.start, span.len)) continue;
          const gain = c.gain === 0 ? 0 : c.gain;
          const complete = clipNotes(model, c.id, c, range, (a, b, note, velocity) => {
            const at = ticksToFrames(model, a);
            const len = Math.min(0xffffffff, Math.max(1, ticksToFrames(model, b) - at));
            if (heard(at, len)) plan.notes.push({ at, len, node: input, note, velocity, gain });
            return plan.notes.length < MAX_NOTES;
          });
          if (!complete) onWarning({ code: "limit", path: `clips.${c.id}`, message: `only the first ${MAX_NOTES} notes are played` });
        } else if (c.type === "audio") {
          if (!heard(span.start, span.len)) continue;
          const doc = (n) => Math.round((n * span.len) / c.frames);
          const [shapeIn, shapeOut] = c.shape || ["power", "power"];
          plan.clips.push(audio({ at: span.start, len: span.len, node: input, id: c.id, source: sourceOf(c.src), in: c.in, frames: c.frames, gain: c.gain === 0 ? 0 : c.gain, fadeIn: doc(c.fade[0]), fadeOut: doc(c.fade[1]), shapeIn, shapeOut, speed: c.speed ?? 1, stretch: c.stretch ?? 1, semitones: c.semitones || 0, reverse: !!c.reverse }));
        } else onWarning({ code: "design", path: `clips.${c.id}`, message: "effects made in the designer cannot be played yet" });
      }
  }

  // outputs and sends; sorted, so the list does not depend on the order of the nodes above
  for (const id of order) {
    if (id === MASTER) continue;
    const t = model.tracks[id];
    const s = index.get(id);
    connect(s, inputs.get(t.out));
    for (const x of t.sends) links.set(`${id}/send:${x.to}`, connect(x.pre ? beforeStrip(plan, s) : s, inputs.get(x.to), x.gain));
  }

  for (const k of Object.keys(model.curves).sort()) {
    const [id, param] = k.split("/");
    const send = links.get(k);
    if (send === undefined && !index.has(id)) continue; // the parts of a frozen track are already in its file
    const points = curvePoints(model, model.curves[k]);
    if (points.length) plan.curves.push(send === undefined ? { target: "node", index: index.get(id), param, points } : { target: "connection", index: send, param: "gain", points });
  }

  plan.notes.sort(byNote);
  plan.clips.sort(byClip);
  return plan;
}

const byNote = (a, b) => a.at - b.at || a.node - b.node || a.note - b.note || a.len - b.len || a.velocity - b.velocity || a.gain - b.gain;
const byClip = (a, b) => a.at - b.at || a.node - b.node || (a.id < b.id ? -1 : 1);
const audio = (c) => ({ in: 0, gain: 0, fadeIn: 0, fadeOut: 0, shapeIn: "power", shapeOut: "power", speed: 1, stretch: 1, semitones: 0, reverse: false, ...c });
const beforeStrip = (plan, s) => plan.connections.find((c) => c.to === s && c.port === 0).from;

/** Points in frames. A straight line over a tempo change gets a point there, so it stays straight for the musician. */
function curvePoints(model, points) {
  const out = [];
  points.forEach(([tick, value, shape = "linear"], i) => {
    out.push([ticksToFrames(model, tick), value === 0 ? 0 : value, shape]);
    const next = points[i + 1];
    if (!next || shape !== "linear") return;
    for (const { at } of model.tempo) if (at > tick && at < next[0]) out.push([ticksToFrames(model, at), value + ((next[1] - value) * (at - tick)) / (next[0] - tick), "linear"]);
  });
  return out;
}

// ------------------------------------------------------------------------------------------------- patches

/** The notes and clips of every node, by node id, with sources by id (indexes can differ between two plans). */
function contents(plan) {
  const out = new Map(plan.nodes.map((n) => [n.id, { notes: [], clips: [] }]));
  for (const e of plan.notes) out.get(plan.nodes[e.node].id).notes.push(e);
  for (const e of plan.clips) out.get(plan.nodes[e.node].id).clips.push(e);
  return out;
}
const sameNote = (a, b) => a.at === b.at && a.len === b.len && a.note === b.note && a.velocity === b.velocity && a.gain === b.gain;

export function diffPlan(before, after) {
  const a = contents(before);
  const b = contents(after);
  const sameClip = (x, y) => before.sources[x.source].id === after.sources[y.source].id && Object.keys(x).every((k) => k === "node" || k === "source" || x[k] === y[k]);
  const equal = (x, y, test) => x.length === y.length && x.every((e, i) => test(e, y[i]));
  const sound = before.rate === after.rate;
  const keep = after.nodes.map((n) => n.id).filter((id) => {
    const x = a.get(id);
    const y = b.get(id);
    return sound && x && (y.notes.length || y.clips.length) && equal(x.notes, y.notes, sameNote) && equal(x.clips, y.clips, sameClip);
  });
  const kept = new Set(keep);
  const rest = (list) => list.filter((e) => !kept.has(after.nodes[e.node].id));
  return { ...after, notes: rest(after.notes), clips: rest(after.clips), patch: true, keep };
}

export function patchPlan(before, patch) {
  const { patch: _p, keep, ...plan } = patch;
  const index = new Map(plan.nodes.map((n, i) => [n.id, i]));
  const source = new Map(plan.sources.map((s, i) => [s.id, i]));
  const kept = new Set(keep);
  const again = (list, fn) => list.filter((e) => kept.has(before.nodes[e.node].id)).map((e) => ({ ...e, node: index.get(before.nodes[e.node].id), ...fn(e) }));
  const notes = [...plan.notes, ...again(before.notes, () => null)];
  const clips = [...plan.clips, ...again(before.clips, (e) => ({ source: source.get(before.sources[e.source].id) }))];
  notes.sort(byNote);
  clips.sort(byClip);
  return { ...plan, notes, clips };
}
