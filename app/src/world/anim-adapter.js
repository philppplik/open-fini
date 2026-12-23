// World animation as a sequence for the Scene Studio's keyframe rows and graph editor (docs/concepts/world-studio.md
// §8): scene/timeline.js, scene/graph.js and scene/keyops.js edit sequences of clips; here every animated object,
// material and environment is a track with one clip that starts at 0, and `props` tells the editors how its property
// paths are read and written. Pure apart from the translated labels; tested in tests/world/anim-adapter.test.js.
//
//   sequenceOf(model, sceneId, { only? }) → sequence     { fps, tracks, clips, markers, span, props }
//     only   a Set of ids: just these objects (null: everything animated in the scene)
//   sequenceOps(before, after) → op[]                    what an edited sequence changes in the model
//   propLabel(clip, path) / pathLabel(kind, entry, path) "Location X", "Bevel › Amount"
//   groupLabel(kind, entry, paths)                       one name for the paths of a key button
import { t, N_ } from "../i18n/index.js";
import { isTrack, pasteKeys } from "../scene/keyframes.js";
import { animatedTargets, readPath, setOps, writePaths } from "../engine/world/evaluate.js";
import { nodeType } from "../engine/world/material/nodes/index.js";
import { nodeName, socketName } from "./material/labels.js";
import { keyAt, smooth } from "../engine/world/anim-presets.js";

const NAMES = {
  "xf.p": N_("Location"), "xf.r": N_("Rotation"), "xf.s": N_("Scale"), visible: N_("Visible"),
  "light.power": N_("Power"), "light.color": N_("Color"), "light.cone": N_("Cone angle"), "light.penumbra": N_("Penumbra"), "light.range": N_("Range"),
  "cam.fov": N_("Field of view"), "cam.size": N_("Size"), "cam.dof.focus": N_("Focus distance"), "cam.dof.fstop": N_("F-stop"),
  "emit.rate": N_("Rate"), "track.along": N_("Position on the path"), intensity: N_("Intensity"), rot: N_("Rotation"),
};
const MODS = { bevel: N_("Bevel"), solidify: N_("Solidify"), displace: N_("Displace"), decimate: N_("Decimate"), smooth: N_("Smooth"), wireframe: N_("Wireframe"), weld: N_("Weld") };
const PARAMS = { amount: N_("Amount"), angle: N_("Angle"), profile: N_("Profile"), thickness: N_("Thickness"), offset: N_("Offset"), strength: N_("Strength"), mid: N_("Middle level"), ratio: N_("Ratio"), factor: N_("Factor"), distance: N_("Distance") };
const AXES = ["X", "Y", "Z"];
const RGB = [N_("Red"), N_("Green"), N_("Blue")];

/** “Roughness” of the surface, “Noise › Scale” of a node behind it. */
function inputLabel(entry, id, input) {
  const node = entry?.graph?.nodes?.[id];
  if (!node || String(node.type).startsWith("output.")) return socketName(input);
  return `${nodeName(node)} › ${socketName(input)}`;
}
const isColor = (entry, id, input) => (nodeType(entry?.graph?.nodes?.[id]?.type)?.inputs[input]?.type || "color") === "color";

export function pathLabel(kind, entry, path) {
  if (NAMES[path]) return t(NAMES[path]);
  let m = /^(xf\.[prs])\.([012])$/.exec(path);
  if (m) return `${t(NAMES[m[1]])} ${AXES[+m[2]]}`;
  m = /^light\.color\.([012])$/.exec(path);
  if (m) return `${t("Color")} ${t(RGB[+m[1]])}`;
  m = /^mods\.([^.]+)\.(.+)$/.exec(path);
  if (m) {
    const mod = entry?.mods?.find((x) => x.id === m[1]);
    return `${mod ? t(MODS[mod.type] || mod.type) : m[1]} › ${t(PARAMS[m[2]] || m[2])}`;
  }
  m = /^([^.]+)\.in\.([A-Za-z0-9_]+)(?:\.([0-3]))?$/.exec(path);
  if (m) return `${inputLabel(entry, m[1], m[2])}${m[3] === undefined ? "" : ` ${isColor(entry, m[1], m[2]) ? t(RGB[+m[3]]) : "XYZW"[+m[3]]}`}`;
  return path;
}

export const propLabel = (c, path) => pathLabel(c?.kind, c?.entry, path);

/** "Location" for all three axes, else the label of the first path. */
export function groupLabel(kind, entry, paths) {
  const m = /^(.+)\.[0-3]$/.exec(paths[0]);
  if (paths.length < 2 || !m) return pathLabel(kind, entry, paths[0]);
  if (NAMES[m[1]]) return t(NAMES[m[1]]);
  const [id, input] = m[1].split(".in.");
  return input ? inputLabel(entry, id, input) : m[1];
}

const order = (path) => (path.startsWith("xf.") ? 0 : path === "visible" ? 1 : 2);
const withEntry = (m, c, entry) => ({ ...m, clips: { ...m.clips, [c.id]: { ...c, entry } } });
const withTrack = (m, c, path, track) => withEntry(m, c, { ...c.entry, anim: { ...c.entry.anim, [path]: track } });
const snap = (m, T) => Math.max(0, Math.round(T * m.fps) / m.fps);

/** The property functions the shared editors use (scene/keyops.js ▸ propsOf). */
export const PROPS = Object.freeze({
  animatedPaths: (c) => Object.keys(c.entry.anim || {}).filter((p) => c.entry.anim[p]?.kf?.length && readPath(c.kind, c.entry, p) !== undefined).sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1)),
  propValue: (c, path) => c.entry.anim?.[path] ?? readPath(c.kind, c.entry, path),
  setProp(m, id, path, v) {
    const c = m.clips[id];
    const { [path]: _gone, ...anim } = c.entry.anim || {};
    return withEntry(m, c, { ...writePaths(c.kind, c.entry, { [path]: v }), anim });
  },
  setKeyframe(m, id, path, T, v) {
    const c = m.clips[id];
    return withTrack(m, c, path, keyAt(c.entry.anim?.[path], snap(m, T), v));
  },
  editKeyframes(m, id, path, fn) {
    const c = m.clips[id];
    const cur = c.entry.anim?.[path];
    const next = fn(cur, c);
    if (next === cur) return m;
    return isTrack(next) ? withTrack(m, c, path, next) : PROPS.setProp(m, id, path, next);
  },
  pasteKeyframes(m, id, path, keys, T) {
    const c = m.clips[id];
    if (readPath(c.kind, c.entry, path) === undefined) return m;
    return withTrack(m, c, path, pasteKeys(c.entry.anim?.[path], keys, snap(m, T)));
  },
  propLabel,
});

const CUT = "#7cc4ff";
const MARK = "#9ca3af";

export function sequenceOf(model, sceneId, { only = null } = {}) {
  const tl = model.timeline || {};
  const start = tl.start ?? 0;
  const end = Math.max(start, tl.end ?? 4);
  const env = model.scenes?.[sceneId]?.env;
  const tracks = [];
  const clips = {};
  for (const { kind, id, entry } of animatedTargets(model)) {
    if (kind === "node" ? entry.scene !== sceneId : kind === "env" && id !== env) continue;
    if (only && !only.has(id)) continue;
    let dur = end;
    for (const k of Object.values(entry.anim)) dur = Math.max(dur, k?.kf?.at(-1)?.t || 0);
    tracks.push({ id, kind: "object", name: entry.name || id, type: kind === "node" ? entry.type : kind });
    clips[id] = { id, track: id, name: entry.name || id, start: 0, dur, kind, entry, props: PROPS };
  }
  const markers = (tl.markers || []).map((k, i) => ({ ...k, id: k.id || `marker-${i}`, color: k.camera ? CUT : MARK }));
  return { fps: tl.fps || 30, tracks, clips, markers, span: [start, end], props: PROPS };
}

/** The operations that bring the model from one sequence to an edited one. */
export function sequenceOps(before, after) {
  const ops = [];
  for (const [id, c] of Object.entries(after.clips)) {
    const old = before.clips[id];
    if (!old || old === c) continue;
    const a = old.entry.anim || {};
    const b = c.entry.anim || {};
    for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[path] !== b[path]) ops.push({ op: "anim.set", id, path, track: b[path] ? smooth(a[path], b[path]) : null });
    const values = {};
    for (const path of Object.keys(a)) if (!b[path] && readPath(c.kind, c.entry, path) !== readPath(c.kind, old.entry, path)) values[path] = readPath(c.kind, c.entry, path);
    if (Object.keys(values).length) ops.push(...setOps(c.kind, old.entry, values));
  }
  if (before.markers !== after.markers) ops.push({ op: "timeline.update", set: { markers: after.markers.map(({ color: _c, ...k }) => k).sort((x, y) => x.t - y.t) } });
  return ops;
}
