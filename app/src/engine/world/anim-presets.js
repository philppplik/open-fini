// Ready-made motion and keying for World (docs/concepts/world-studio.md §8, task T11). Pure: every helper returns
// operations (one `batch` is one undo step) or a new track; nothing here touches a document.
//
// Public API
//   keyAt(track, t, v) → track              sets a key with the easing a hand would choose (see below)
//   smooth(before, after) → track           re-derives untouched automatic tangents after keys moved
//   turntable(model, ids, o) / dolly(model, cameraId, o) / orbit(model, cameraId, o) / followPath(model, ids, o)
//   lookAt(model, ids, targetId) / setCut(model, t, cameraId) / setMarkers(model, markers)
//   newMarkerId(model) / eulerXf(xf)
//   `random` in the options is the source of new ids (reproducible scripts).
//
// Automatic easing: the first and last keys and turning points have flat tangents (the motion starts, turns and stops
// softly); keys in between keep moving with a slope that never overshoots. A key set beside linear, held or named
// easings takes over that easing instead.
import { isTrack, removeKeyframe } from "../../scene/keyframes.js";
import { newId, ID_PREFIX } from "./ids.js";
import { field, nodeDefaults } from "./schema.js";
import { eulerToQuat, worldMatrix } from "./tree.js";
import { pathSampler } from "./evaluate.js";

const EPS = 1e-4;
const THIRD = 1 / 3;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const flat = () => ({ i: [0, THIRD], o: [0, THIRD] });

/** The automatic slope of key i (value units per second): monotone, zero at the ends and at turning points. */
function autoSlope(kf, i) {
  const a = kf[i - 1];
  const k = kf[i];
  const b = kf[i + 1];
  if (!a || !b || !isNum(a.v) || !isNum(b.v)) return 0;
  const d0 = (k.v - a.v) / (k.t - a.t || 1);
  const d1 = (b.v - k.v) / (b.t - k.t || 1);
  if (d0 * d1 <= 0) return 0;
  return (2 * d0 * d1) / (d0 + d1);
}

const near = (a, b) => Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(a), Math.abs(b));
const isAuto = (kf, i) => {
  const k = kf[i];
  if (!isNum(k.v) || !k.i || !k.o || k.b || k.e) return false;
  const s = autoSlope(kf, i);
  return near(k.i[0], s) && near(k.o[0], s) && near(k.i[1], THIRD) && near(k.o[1], THIRD);
};
const withAuto = (kf, i) => {
  const s = autoSlope(kf, i);
  return { ...kf[i], i: [s, THIRD], o: [s, THIRD] };
};

/** Sets the key at t (see the header for its easing). */
export function keyAt(track, t, v) {
  const old = isTrack(track) ? track.kf : [];
  const auto = new Set(old.filter((_, i) => isAuto(old, i)));
  const at = old.findIndex((k) => Math.abs(k.t - t) < EPS);
  const kf = old.slice();
  let fresh;
  if (at >= 0) {
    fresh = { ...old[at], v };
    if (auto.has(old[at])) auto.add(fresh);
    kf[at] = fresh;
  } else {
    fresh = { t, v };
    const before = old.filter((k) => k.t < t).at(-1) || old.find((k) => k.t > t);
    if (isNum(v)) {
      if (!before || before.o) auto.add(fresh);
      else if (before.e) fresh.e = before.e;
    }
    kf.push(fresh);
    kf.sort((a, b) => a.t - b.t);
  }
  return { kf: kf.map((k, i) => (auto.has(k) ? withAuto(kf, i) : k)) };
}

/** After an edit that moved, removed or added keys: keys that had automatic tangents get them again. */
export function smooth(before, after) {
  if (!isTrack(before) || !isTrack(after) || before === after) return after;
  const auto = new Set(before.kf.filter((_, i) => isAuto(before.kf, i)).map((k) => k.i));
  if (!auto.size) return after;
  return { kf: after.kf.map((k, i) => (k.i && auto.has(k.i) && isNum(k.v) ? withAuto(after.kf, i) : k)) };
}

/** The track without the key at t; null when it was the last one. */
export function unkeyAt(track, t) {
  const next = removeKeyframe(track, t);
  return isTrack(next) ? smooth(track, next) : null;
}

const range = (model) => {
  const tl = model.timeline || {};
  const start = isNum(tl.start) ? tl.start : 0;
  const end = isNum(tl.end) && tl.end > start ? tl.end : start + 4;
  return [start, end];
};
const ramp = ([start, end], a, b, ease) => ({ kf: [{ t: start, v: a, ...(ease ? flat() : {}) }, { t: end, v: b, ...(ease ? flat() : {}) }] });
const taken = (model) => new Set(["scenes", "nodes", "meshes", "materials", "shaders", "textures", "envs", "renders", "media"].flatMap((m) => Object.keys(model[m] || {})));
const claim = (used, kind, random) => {
  const id = newId(ID_PREFIX[kind], used, random);
  used.add(id);
  return id;
};

/** One revolution about the vertical axis over the range, per node; loops without a seam. */
export function turntable(model, ids, { turns = 1, ease = false } = {}) {
  const ops = [];
  for (const id of ids) {
    const n = model.nodes[id];
    if (!n) continue;
    let xf = field(n, "xf");
    // a tilted object spins about the vertical through an order that applies Y last
    const tilted = xf.q || Math.abs(xf.r?.[0] || 0) > 1e-6 || Math.abs(xf.r?.[2] || 0) > 1e-6;
    if (tilted && (xf.q || !String(xf.ro || "XYZ").startsWith("Y"))) {
      xf = eulerXf(xf);
      ops.push({ op: "node.update", id, set: { xf } });
    }
    const y = xf.r?.[1] || 0;
    for (const c of [0, 2]) if (n.anim?.[`xf.r.${c}`]) ops.push({ op: "anim.set", id, path: `xf.r.${c}`, track: null });
    ops.push({ op: "anim.set", id, path: "xf.r.1", track: ramp(range(model), y, y + 360 * turns, ease) });
  }
  return ops;
}

/** Euler degrees in the order YXZ of a quaternion. */
function yxz([x, y, z, w]) {
  const D = 180 / Math.PI;
  const m23 = 2 * (y * z - w * x);
  const rx = Math.asin(Math.max(-1, Math.min(1, -m23)));
  if (Math.abs(m23) < 0.9999999) return [rx * D, Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)) * D, Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) * D];
  return [rx * D, Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z)) * D, 0];
}

/** The same rotation as Euler angles that turn about Y last, without a quaternion. */
export function eulerXf({ q, ...xf }) {
  return { ...xf, r: yxz(q || eulerToQuat(xf.r, xf.ro)), ro: "YXZ" };
}

const position = (model, id) => worldMatrix(model, id).slice(12, 15);

/** The camera moves along its view: towards what it looks at (or away with a negative amount). */
export function dolly(model, cameraId, { center = [0, 0, 0], amount = 0.4 } = {}) {
  const n = model.nodes[cameraId];
  if (!n) return [];
  const m = worldMatrix(model, cameraId);
  const l = Math.hypot(m[8], m[9], m[10]) || 1;
  const fwd = [-m[8] / l, -m[9] / l, -m[10] / l];
  const eye = [m[12], m[13], m[14]];
  const depth = fwd.reduce((s, f, i) => s + f * (center[i] - eye[i]), 0);
  const step = (depth > 0.1 ? depth : 3) * amount;
  // in the space of the parent: an unparented camera moves by exactly this step
  const p = field(n, "xf").p || [0, 0, 0];
  const local = localDir(model, n, fwd.map((f) => f * step));
  return [0, 1, 2].filter((c) => Math.abs(local[c]) > 1e-9 || n.anim?.[`xf.p.${c}`]).map((c) => ({ op: "anim.set", id: cameraId, path: `xf.p.${c}`, track: ramp(range(model), p[c], p[c] + local[c], true) }));
}

function localDir(model, n, d) {
  if (n.parent == null) return d;
  const m = worldMatrix(model, n.parent);
  // solve the 3 × 3 system by Cramer's rule
  const [a, b, c, , e, f, g, , h, i, j] = m;
  const D = (x) => x[0] * (x[4] * x[8] - x[5] * x[7]) - x[3] * (x[1] * x[8] - x[2] * x[7]) + x[6] * (x[1] * x[5] - x[2] * x[4]);
  const det = D([a, b, c, e, f, g, h, i, j]);
  if (!det) return d;
  return [D([d[0], d[1], d[2], e, f, g, h, i, j]) / det, D([a, b, c, d[0], d[1], d[2], h, i, j]) / det, D([a, b, c, e, f, g, d[0], d[1], d[2]]) / det];
}

/** Circle path data of a radius in meters (path units are 1/100 m). */
export function circleSvg(radius) {
  const r = Math.round(radius * 1e5) / 1e3;
  return `M${r} 0 A${r} ${r} 0 1 0 ${-r} 0 A${r} ${r} 0 1 0 ${r} 0 Z`;
}

/** Fields of a flat circular guide path around `center`, starting on the side of `from`. */
function circlePath(center, from, name) {
  const dx = from[0] - center[0];
  const dz = from[2] - center[2];
  const radius = Math.max(0.1, Math.hypot(dx, dz));
  return { ...nodeDefaults("shape3d"), name, render: false, shadow: { cast: false, receive: false }, xf: { p: [center[0], from[1], center[2]], r: [-90, (Math.atan2(-dz, dx) * 180) / Math.PI, 0], s: [1, 1, 1], ro: "YXZ" }, path: { svg: circleSvg(radius), closed: true }, op: { kind: "sweep", depth: Math.max(0.01, radius / 200), segs: 6 } };
}

/**
 * The camera travels a circle around `target` (or a new target at `center`) once over the range and keeps looking at
 * it. Returns { ops, path, target }.
 */
export function orbit(model, cameraId, { target = null, center = [0, 0, 0], names = {}, random } = {}) {
  const n = model.nodes[cameraId];
  const used = taken(model);
  const ops = [];
  const mid = target ? position(model, target) : center;
  let aim = target;
  if (!aim) {
    aim = claim(used, "node", random);
    ops.push({ op: "node.create", id: aim, type: "group", scene: n.scene, parent: null, fields: { name: names.target || "Camera target", xf: { ...nodeDefaults("group").xf, p: mid.slice() } } });
  }
  const path = claim(used, "node", random);
  const { name, ...fields } = circlePath(mid, position(model, cameraId), names.path || "Camera path");
  ops.push({ op: "node.create", id: path, type: "shape3d", scene: n.scene, parent: null, fields: { name, ...fields } });
  ops.push(...follow(model, cameraId, { path, target: aim }));
  return { ops, path, target: aim };
}

function follow(model, id, { path, target = null, align = false }) {
  const n = model.nodes[id];
  const ops = [{ op: "node.update", id, set: { track: { ...(n.track || {}), target, path, along: 0, ...(align ? { align: true } : {}) } } }];
  for (const c of [0, 1, 2]) if (n.anim?.[`xf.p.${c}`]) ops.push({ op: "anim.set", id, path: `xf.p.${c}`, track: null });
  ops.push({ op: "anim.set", id, path: "track.along", track: ramp(range(model), 0, 1, false) });
  return ops;
}

/**
 * Nodes travel along a `shape3d` path once over the range, one behind the other. Without `path` a circular guide
 * around `center` is made. Returns { ops, path }.
 */
export function followPath(model, ids, { path = null, center = [0, 0, 0], names = {}, random } = {}) {
  const list = ids.filter((id) => model.nodes[id] && id !== path);
  if (!list.length) return { ops: [], path };
  const ops = [];
  let rail = path;
  if (!rail) {
    rail = claim(taken(model), "node", random);
    const { name, ...fields } = circlePath(center, position(model, list[0]), names.path || "Path");
    ops.push({ op: "node.create", id: rail, type: "shape3d", scene: model.nodes[list[0]].scene, parent: null, fields: { name, ...fields } });
  }
  for (const id of list) ops.push(...follow(model, id, { path: rail, target: model.nodes[id].track?.target ?? null, align: !model.nodes[id].track?.target }));
  return { ops, path: rail };
}

/** Nodes always look at another node (null removes the constraint and keeps a path). */
export function lookAt(model, ids, target) {
  const ops = [];
  for (const id of ids) {
    const n = model.nodes[id];
    if (!n || id === target) continue;
    const track = { ...(n.track || {}), target };
    if (target === null && !track.path) ops.push({ op: "node.update", id, set: { track: null } });
    else ops.push({ op: "node.update", id, set: { track } });
  }
  return ops;
}

export const newMarkerId = (model, random) => newId(ID_PREFIX.marker, new Set((model.timeline?.markers || []).map((m) => m.id)), random);

export const setMarkers = (model, markers) => [{ op: "timeline.update", set: { markers: markers.slice().sort((a, b) => a.t - b.t) } }];

/** From t on, the camera's scene shows this camera; a cut at the same time is replaced. */
export function setCut(model, t, cameraId, random) {
  const cam = model.nodes[cameraId];
  const markers = (model.timeline?.markers || []).filter((m) => !(m.camera && Math.abs(m.t - t) < EPS && model.nodes[m.camera]?.scene === cam.scene));
  return setMarkers(model, [...markers, { id: newMarkerId(model, random), t, name: cam.name || "Camera", camera: cameraId }]);
}

/** Paths usable by Follow Path. */
export const isPath = (n) => n?.type === "shape3d" && !!pathSampler(n);
