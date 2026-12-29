// What the timeline does to a song, as operations of engine/sound/ops.js. Pure: a drag shows the result of these
// operations while it lasts and runs the same ones at the end, so what was seen is what is kept.
//
// `axis` is that of ui/timeline/scale.js; `u` and `by` are in its units. Every function returns a list of operations; an
// empty one means there is nothing to do.
//
//   spanOf(model, axis, clip) → [from, to]
//   moveOps(model, axis, ids, by, { rows?, copy? })       `rows`: how many tracks further down. Clips that do not fit there keep
//                                                         their track. Overlapping recordings get a crossfade
//   trimOps(model, axis, ids, edge, by)                   edge "start" | "end"; a recording ends where its file ends
//   fadeOps(model, axis, id, side, len)                   side 0: in, 1: out; a fade never reaches into the other one
//   splitOps(model, axis, ids, u)                         every clip that lies under `u`
//   crossfadeOps(model, ids, seconds)                     two recordings that follow each other
//   newClipOps(model, axis, track, u, ids)                an empty pattern of one bar
//   pointOps(model, id, from, to)                         moves, adds (`from` null) or removes (`to` null) a point of a curve
//   shiftCurve(model, id, by, clamp)                      all points of a curve higher or lower
//   edges(model, axis, skip) → [u]                        what positions snap to besides the grid
import { CLIPS_OF_TRACK, own, trackList } from "../../engine/sound/model.js";
import { clipSpan } from "../../engine/sound/validate.js";
import { fileFrames, barTicks, framesToTicks, meterAt } from "../../engine/sound/time.js";
import { applyAll } from "../../engine/sound/ops.js";

export function spanOf(model, axis, c) {
  if (axis.musical && c.unit !== "frame") {
    if (c.type === "pattern") return [c.at, c.at + c.len];
    return [c.at, axis.fromFrames(clipSpan(model, c).end)];
  }
  const { start, end } = clipSpan(model, c);
  return [axis.fromFrames(start), axis.fromFrames(end)];
}

/** A position of the axis in the unit of a clip. */
const inUnit = (model, axis, c, u) => (c.unit === "frame" ? Math.round(axis.toFrames(u)) : axis.musical ? Math.round(u) : framesToTicks(model, u));

export function moveOps(model, axis, ids, by, { rows = 0, copy = false } = {}) {
  const list = trackList(model).map((t) => t.id);
  const clips = ids.filter((id) => own(model.clips, id)).map((id) => [id, model.clips[id]]);
  if (!clips.length) return [];
  const left = Math.min(...clips.map(([, c]) => spanOf(model, axis, c)[0]));
  const move = Math.max(-left, by);
  const targets = clips.map(([, c]) => list[list.indexOf(c.track) + rows]);
  const fits = rows && targets.every((id, i) => id && (CLIPS_OF_TRACK[model.tracks[id].type] || []).includes(clips[i][1].type));
  const ops = clips.map(([id, c], i) => {
    const at = inUnit(model, axis, c, spanOf(model, axis, c)[0] + move);
    const track = fits ? { track: targets[i] } : {};
    if (copy) return { op: "clip.duplicate", ids: [id], by: at - c.at, ...track };
    return at === c.at && !fits ? null : { op: "clip.move", ids: [id], at, ...track };
  }).filter(Boolean);
  if (!ops.length) return [];
  const res = applyAll(model, ops);
  return [...ops, ...(copy ? [] : overlapOps(res.model, clips.map(([id]) => id)))];
}

/** Recordings that lie over each other after a move: the first fades out while the second fades in. */
function overlapOps(model, moved) {
  const ops = [];
  const fades = {};
  for (const track of new Set(moved.map((id) => model.clips[id].track))) {
    const clips = Object.entries(model.clips).filter(([, c]) => c.track === track && c.type === "audio").map(([id, c]) => ({ id, c, ...clipSpan(model, c) })).sort((a, b) => a.start - b.start);
    for (let i = 1; i < clips.length; i++) {
      const [a, b] = [clips[i - 1], clips[i]];
      const over = a.end - b.start;
      if (over <= 0 || b.end <= a.end || !(moved.includes(a.id) || moved.includes(b.id))) continue;
      (fades[a.id] ||= [...a.c.fade])[1] = Math.round((over * a.c.frames) / a.len);
      (fades[b.id] ||= [...b.c.fade])[0] = Math.round((over * b.c.frames) / b.len);
    }
  }
  for (const [id, f] of Object.entries(fades)) {
    const { frames } = model.clips[id];
    const out = Math.min(f[1], frames);
    ops.push({ op: "clip.update", id, set: { fade: [Math.min(f[0], frames - out), out] } });
  }
  return ops;
}

export function trimOps(model, axis, ids, edge, by) {
  const ops = [];
  for (const id of ids) {
    const c = model.clips[id];
    if (!c || (c.type === "design" && edge === "start")) continue;
    const [from, to] = spanOf(model, axis, c);
    let u = (edge === "start" ? from : to) + by;
    if (c.type === "audio") {
      // no further than the file reaches
      const s = model.sources[c.src];
      const song = (n) => (fileFrames(Math.max(0, n), s.rate, model.rate) * (c.stretch || 1)) / (c.speed || 1);
      const before = song(c.reverse ? s.frames - c.in - c.frames : c.in);
      const after = song(c.reverse ? c.in : s.frames - c.in - c.frames);
      const f = clipSpan(model, c);
      const least = model.rate / 100;
      const frame = axis.toFrames(u);
      u = axis.fromFrames(edge === "start" ? Math.max(0, f.start - before, Math.min(f.end - least, frame)) : Math.min(f.end + after, Math.max(f.start + least, frame)));
    } else {
      const least = axis.musical ? 30 : axis.fromTicks(30);
      u = edge === "start" ? Math.max(0, Math.min(to - least, u)) : Math.max(from + least, u);
    }
    const at = inUnit(model, axis, c, u);
    const was = inUnit(model, axis, c, edge === "start" ? from : to);
    if (at !== was) ops.push({ op: "clip.trim", id, [edge]: at });
  }
  return ops;
}

export function fadeOps(model, axis, id, side, len) {
  const c = model.clips[id];
  if (c?.type !== "audio") return [];
  const span = clipSpan(model, c);
  const [from, to] = spanOf(model, axis, c);
  const frames = side ? span.end - axis.toFrames(to - len) : axis.toFrames(from + len) - span.start;
  const fade = [...c.fade];
  fade[side] = Math.round(Math.max(0, Math.min(c.frames - fade[1 - side], (frames * c.frames) / span.len)));
  return fade[side] === c.fade[side] ? [] : [{ op: "clip.update", id, set: { fade } }];
}

export function splitOps(model, axis, ids, u) {
  return ids.filter((id) => {
    const c = model.clips[id];
    if (!c || c.type === "design") return false;
    const [from, to] = spanOf(model, axis, c);
    return u > from + 1e-6 && u < to - 1e-6;
  }).map((id) => ({ op: "clip.split", id, at: inUnit(model, axis, model.clips[id], u) }));
}

export function crossfadeOps(model, ids, seconds = 0.05) {
  const clips = ids.map((id) => ({ id, c: model.clips[id] })).filter(({ c }) => c?.type === "audio").map((x) => ({ ...x, ...clipSpan(model, x.c) })).sort((a, b) => a.start - b.start);
  if (clips.length !== 2 || clips[0].c.track !== clips[1].c.track) return [];
  const [a, b] = clips;
  if (b.start - a.end > model.rate / 1000) return []; // a gap has nothing to fade over
  let ops = [];
  let next = model;
  if (a.end - b.start < model.rate / 1000) {
    // they only touch: both grow into the part of their file that was cut away
    const half = (seconds * model.rate) / 2;
    const unit = { musical: false, toFrames: (x) => x, fromFrames: (x) => x, toTicks: (x) => framesToTicks(model, x) };
    ops = [...trimOps(model, unit, [a.id], "end", half), ...trimOps(model, unit, [b.id], "start", -half)];
    if (!ops.length) return [];
    next = applyAll(model, ops).model;
  }
  return [...ops, ...overlapOps(next, [a.id, b.id])];
}

export function newClipOps(model, axis, track, u, { pattern, clip, name }) {
  if (model.tracks[track]?.type !== "pattern") return [];
  const at = Math.max(0, axis.toTicks(u));
  const len = barTicks(meterAt(model, at));
  return [{ op: "pattern.create", id: pattern, fields: { name, len, lanes: {} } }, { op: "clip.create", id: clip, track, type: "pattern", fields: { at, len, pattern } }];
}

export function pointOps(model, id, from, to) {
  if (to && from === to[0]) return [{ op: "curve.points", id, add: [to] }];
  const drop = from === null ? {} : { remove: [from] };
  return [{ op: "curve.points", id, ...drop, ...(to && { add: [to] }) }];
}

export const shiftCurve = (model, id, by, clamp) => [{ op: "curve.set", id, points: model.curves[id].map(([tick, value, ...shape]) => [tick, clamp(value + by), ...shape]) }];

export function edges(model, axis, skip = []) {
  const out = [0];
  for (const [id, c] of Object.entries(model.clips)) if (!skip.includes(id)) out.push(...spanOf(model, axis, c));
  for (const s of Object.values(model.sections)) out.push(axis.fromTicks(s.at), axis.fromTicks(s.at + s.len));
  for (const m of Object.values(model.markers)) out.push(m.unit === "frame" ? axis.fromFrames(m.at) : axis.fromTicks(m.at));
  return out;
}
