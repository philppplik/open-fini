// A World model at time t (docs/concepts/world-studio.md §8, task T11). Pure: no DOM, no GPU; frame = f(model, time).
//
// Tracks are Scene Studio tracks and evaluate with the same `valueAt` (scene/keyframes.js), so a World channel and a
// Scene property with the same keyframes agree at every frame. `anim` maps scalar paths to tracks:
//   node      xf.p|r|s.0..2 · visible · light.power|cone|penumbra|range|color.0..2 · cam.fov|size|dof.focus|dof.fstop ·
//             emit.rate · track.along · mods.<modifier id>.<parameter> (MOD_ANIMATABLE)
//   material  <graph node id>.in.<input> (numbers) and <graph node id>.in.<input>.0..3 (vectors, colors: linear)
//   env       intensity · rot
// Colors animate per channel in linear space. Rotation animates Euler channels; a node with an animated rotation
// ignores its quaternion `xf.q`.
//
// A node's `track` field constrains it: { target, up, path, along, align }. With `path` (a `shape3d` node) the node
// sits on that path at `along` (0..1 of its length, wrapping on closed paths); with `align` it looks along the path;
// with `target` it looks at that node. Evaluation writes the result into `xf` (rotation as `xf.q`), so the viewport,
// picking, exports and the software renderer all see plain transforms.
//
// Timeline markers with `camera` are cuts: from the marker on, the camera's scene shows that camera.
//
// Materials that move by themselves (a Time node) get `time: [seconds since the start, length of the timeline]`, which
// the graph reads (material/graph.js ▸ timeOf). It exists only in evaluated models, never in a document.
//
// Evaluated models share everything that did not change with the source (and with the previous frame), so renderers
// that compare identities touch only what moved.
//
// Public API
//   evaluateAt(model, t) → model            the same object when nothing is animated or constrained
//   isAnimated(model) → boolean / animatedTargets(model) → [{ kind, id, entry, paths }]
//   isAnimatable(kind, entry, path) → boolean / animatablePaths(kind, entry) → every path it has now
//   readPath(kind, entry, path) → number | boolean | undefined        the constant under a path (colors linear)
//   setOps(kind, entry, { path: value }) → op[]  the operation that sets the constants under paths
//   writePaths(kind, entry, { path: value }) → entry
//   findTarget(model, id) → { kind, entry } | null
//   activeCamera(model, sceneId, t) / cameraCuts(model, sceneId?)
//   pathSampler(node) → { closed, length, at(along) → { p, d } } | null
//   frameCount(timeline)
import { valueAt } from "../../scene/keyframes.js";
import { adoptIndex, composeMatrix, eulerToQuat, indexOf, localMatrix, multiply, transformPoint } from "./tree.js";
import { hexToLinear, linearToSrgb } from "./tonemap.js";
import { svgToPolylines } from "./mesh/shapes.js";
import { constant, isMoving } from "./material/graph.js";
import { nodeType } from "./material/nodes/index.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const own = (o, k) => (isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const HEX = /^#[0-9a-f]{6}$/i;

/** Modifier parameters that may be animated: continuous amounts, not counts. */
export const MOD_ANIMATABLE = Object.freeze({
  solidify: Object.freeze(["thickness", "offset"]),
  bevel: Object.freeze(["amount", "angle", "profile"]),
  displace: Object.freeze(["strength", "mid"]),
  decimate: Object.freeze(["ratio"]),
  smooth: Object.freeze(["factor"]),
  wireframe: Object.freeze(["thickness"]),
  weld: Object.freeze(["distance"]),
});

const XF_DEFAULT = { p: 0, r: 0, s: 1 };
const NODE_PATH = /^(?:(xf)\.([prs])\.([012])|(visible)|light\.(power|cone|penumbra|range)|light\.color\.([012])|cam\.(fov|size)|cam\.dof\.(focus|fstop)|emit\.(rate)|track\.(along)|mods\.([^.]+)\.([A-Za-z]+))$/;
const MAT_PATH = /^([^.]+)\.in\.([A-Za-z0-9_]+)(?:\.([0-3]))?$/;

/** Limits of a value, so an overshooting curve never produces an invalid model. */
const RANGE = { "light.power": [0, 1e9], "light.cone": [0.1, 90], "light.penumbra": [0, 1], "light.range": [0, 1e9], "cam.fov": [1, 179], "cam.size": [1e-4, 1e9], "cam.dof.focus": [0.001, 1e9], "cam.dof.fstop": [0.1, 128], "emit.rate": [0, 1e9], intensity: [0, 1e6] };
const MOD_RANGE = { amount: [0, 1e6], thickness: [0, 1e6], ratio: [0, 1], distance: [0, 1e6] };
const clamp = (v, r) => (r ? Math.min(r[1], Math.max(r[0], v)) : v);

const toHex = (rgb) => `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, linearToSrgb(Math.max(0, c)))) * 255).toString(16).padStart(2, "0")).join("")}`;

const linked = (mat, gid, input) => Array.isArray(mat?.graph?.links) && mat.graph.links.some((l) => Array.isArray(l) && l[2] === gid && l[3] === input);
const CONTINUOUS = new Set(["float", "color", "vec2", "vec3", "vec4"]);
/** The value of an input that can change smoothly: a number, or the numbers of a vector or color (linear). */
const constantIn = (mat, gid, input) => {
  const g = own(mat?.graph?.nodes, gid);
  const d = own(nodeType(g?.type)?.inputs, input);
  if (!d || d.static || d.link || !CONTINUOUS.has(d.type)) return undefined;
  const v = constant(d, own(g.in, input));
  return finite(v) || Array.isArray(v) ? v : undefined;
};

/**
 * The constant under an animation path (undefined when the entry has no such value).
 * @param {"node"|"material"|"env"} kind
 */
export function readPath(kind, e, path) {
  if (!isObj(e) || typeof path !== "string") return undefined;
  if (kind === "env") return path === "intensity" ? (finite(e.intensity) ? e.intensity : 1) : path === "rot" ? (finite(e.rot) ? e.rot : 0) : undefined;
  if (kind === "material") {
    const m = MAT_PATH.exec(path);
    if (!m || linked(e, m[1], m[2])) return undefined;
    const v = constantIn(e, m[1], m[2]);
    return m[3] === undefined ? (finite(v) ? v : undefined) : Array.isArray(v) ? v[+m[3]] : undefined;
  }
  const m = NODE_PATH.exec(path);
  if (!m) return undefined;
  if (m[1]) {
    const v = e.xf?.[m[2]]?.[+m[3]];
    return finite(v) ? v : XF_DEFAULT[m[2]];
  }
  if (m[4]) return e.visible !== false;
  if (m[5]) {
    const kind = e.light?.kind;
    if (!isObj(e.light) || ((m[5] === "cone" || m[5] === "penumbra") && kind !== "spot") || (m[5] === "range" && kind !== "spot" && kind !== "point")) return undefined;
    return finite(e.light[m[5]]) ? e.light[m[5]] : m[5] === "cone" ? 30 : 0;
  }
  if (m[6]) return isObj(e.light) ? hexToLinear(HEX.test(e.light.color) ? e.light.color : "#ffffff")[+m[6]] : undefined;
  if (m[7]) return isObj(e.cam) ? (finite(e.cam[m[7]]) ? e.cam[m[7]] : m[7] === "fov" ? 39.6 : 2) : undefined;
  if (m[8]) return isObj(e.cam) ? (finite(e.cam.dof?.[m[8]]) ? e.cam.dof[m[8]] : m[8] === "focus" ? 5 : 2.8) : undefined;
  if (m[9]) return isObj(e.emit) ? (finite(e.emit.rate) ? e.emit.rate : 0) : undefined;
  if (m[10]) return isObj(e.track) && e.track.path ? (finite(e.track.along) ? e.track.along : 0) : undefined;
  const mod = Array.isArray(e.mods) ? e.mods.find((x) => x?.id === m[11]) : null;
  return mod && MOD_ANIMATABLE[mod.type]?.includes(m[12]) && finite(mod[m[12]]) ? mod[m[12]] : undefined;
}

/** True when `path` names a value of this entry that can be animated. */
export const isAnimatable = (kind, e, path) => readPath(kind, e, path) !== undefined;

const NODE_PATHS = ["xf.p", "xf.r", "xf.s"].flatMap((p) => [0, 1, 2].map((c) => `${p}.${c}`)).concat("visible", "light.power", "light.color.0", "light.color.1", "light.color.2", "light.cone", "light.penumbra", "light.range", "cam.fov", "cam.size", "cam.dof.focus", "cam.dof.fstop", "emit.rate", "track.along");

/** Every path of an entry that can be animated. */
export function animatablePaths(kind, e) {
  let list = [];
  if (kind === "env") list = ["intensity", "rot"];
  else if (kind === "node") list = [...NODE_PATHS, ...(Array.isArray(e?.mods) ? e.mods.flatMap((m) => (MOD_ANIMATABLE[m?.type] || []).map((k) => `mods.${m.id}.${k}`)) : [])];
  else
    for (const [gid, g] of Object.entries(isObj(e?.graph?.nodes) ? e.graph.nodes : {})) {
      for (const k of Object.keys(nodeType(g?.type)?.inputs || {})) {
        const v = constantIn(e, gid, k);
        if (Array.isArray(v)) list.push(...v.map((_, c) => `${gid}.in.${k}.${c}`));
        else if (v !== undefined) list.push(`${gid}.in.${k}`);
      }
    }
  return list.filter((p) => isAnimatable(kind, e, p));
}

/** An entry with the values under `values` ({ path: value }); entries are never mutated. */
export function writePaths(kind, e, values) {
  const out = { ...e };
  if (kind === "env") {
    for (const [p, v] of Object.entries(values)) if (finite(v) && (p === "intensity" || p === "rot")) out[p] = clamp(v, RANGE[p]);
    return out;
  }
  if (kind === "material") {
    let nodes = null;
    const vectors = new Map();
    const inputs = (gid) => {
      if (!nodes) nodes = { ...e.graph.nodes };
      if (nodes[gid] === e.graph.nodes[gid]) nodes[gid] = { ...nodes[gid], in: { ...nodes[gid].in } };
      return nodes[gid].in;
    };
    for (const [p, v] of Object.entries(values)) {
      const m = MAT_PATH.exec(p);
      if (!m || !finite(v) || !own(e.graph?.nodes, m[1])) continue;
      if (m[3] === undefined) inputs(m[1])[m[2]] = v;
      else {
        const key = `${m[1]}.${m[2]}`;
        if (!vectors.has(key)) {
          const c = constantIn(e, m[1], m[2]);
          if (!Array.isArray(c)) continue;
          vectors.set(key, { gid: m[1], input: m[2], v: c.slice(), color: nodeType(e.graph.nodes[m[1]].type).inputs[m[2]].type === "color" });
        }
        if (+m[3] < vectors.get(key).v.length) vectors.get(key).v[+m[3]] = v;
      }
    }
    for (const c of vectors.values()) inputs(c.gid)[c.input] = c.color ? toHex(c.v) : c.v;
    if (nodes) out.graph = { ...e.graph, nodes };
    return out;
  }
  let color = null;
  let mods = null;
  for (const [p, v] of Object.entries(values)) {
    const m = NODE_PATH.exec(p);
    if (!m) continue;
    if (m[4]) {
      out.visible = !!v;
      continue;
    }
    if (!finite(v)) continue;
    const x = clamp(v, RANGE[p]);
    if (m[1]) {
      if (out.xf === e.xf) out.xf = { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ", ...e.xf };
      const k = m[2];
      if (out.xf[k] === e.xf?.[k]) out.xf[k] = [0, 1, 2].map((i) => (finite(out.xf[k]?.[i]) ? out.xf[k][i] : XF_DEFAULT[k]));
      out.xf[k][+m[3]] = x;
      if (k === "r") delete out.xf.q;
    } else if (m[5]) out.light = { ...out.light, [m[5]]: x };
    else if (m[6]) (color ??= hexToLinear(HEX.test(e.light?.color) ? e.light.color : "#ffffff"))[+m[6]] = x;
    else if (m[7]) out.cam = { ...out.cam, [m[7]]: x };
    else if (m[8]) out.cam = { ...out.cam, dof: { ...out.cam?.dof, [m[8]]: x } };
    else if (m[9]) out.emit = { ...out.emit, rate: x };
    else if (m[10]) out.track = { ...out.track, along: x };
    else if (Array.isArray(e.mods)) {
      mods ??= e.mods.slice();
      const i = mods.findIndex((d) => d?.id === m[11]);
      if (i >= 0) mods[i] = { ...mods[i], [m[12]]: clamp(v, MOD_RANGE[m[12]]) };
    }
  }
  if (color) out.light = { ...out.light, color: toHex(color) };
  if (mods) out.mods = mods;
  return out;
}

/** The entry an animation id names: a node, a material or an environment. */
export function findTarget(model, id) {
  const n = own(model?.nodes, id);
  if (n) return { kind: "node", entry: n };
  const m = own(model?.materials, id);
  if (m) return { kind: "material", entry: m };
  const e = own(model?.envs, id);
  return e ? { kind: "env", entry: e } : null;
}

/** The operations that set the constants under `values` of one entry (what an edit without a key writes). */
export function setOps(kind, e, values) {
  const next = writePaths(kind, e, values);
  if (kind === "material") return next.graph === e.graph ? [] : [{ op: "material.update", id: e.id, set: { graph: next.graph } }];
  const set = {};
  for (const k of Object.keys(next)) if (next[k] !== e[k]) set[k] = next[k];
  return Object.keys(set).length ? [{ op: kind === "env" ? "env.update" : "node.update", id: e.id, set }] : [];
}

const hasTracks = (e) => isObj(e?.anim) && Object.keys(e.anim).length > 0;

/** Everything with tracks: [{ kind, id, entry, paths }], nodes first. */
export function animatedTargets(model) {
  const out = [];
  for (const [kind, map] of [["node", model?.nodes], ["material", model?.materials], ["env", model?.envs]])
    for (const [id, entry] of Object.entries(isObj(map) ? map : {})) if (hasTracks(entry)) out.push({ kind, id, entry, paths: Object.keys(entry.anim) });
  return out;
}

const constrained = (model, n) => isObj(n?.track) && ((typeof n.track.target === "string" && n.track.target !== n.id && !!own(model.nodes, n.track.target)) || (typeof n.track.path === "string" && own(model.nodes, n.track.path)?.type === "shape3d"));

/** Camera cuts of the timeline: [{ t, camera, scene, name, id }] in time order (markers whose camera is gone are skipped). */
export function cameraCuts(model, sceneId) {
  return (Array.isArray(model?.timeline?.markers) ? model.timeline.markers : [])
    .filter((m) => isObj(m) && finite(m.t) && typeof m.camera === "string" && own(model.nodes, m.camera)?.type === "camera")
    .map((m) => ({ ...m, scene: model.nodes[m.camera].scene }))
    .filter((m) => sceneId === undefined || m.scene === sceneId)
    .sort((a, b) => a.t - b.t);
}

/** The camera a scene shows at time t: the last cut before it, else the scene's camera. */
export function activeCamera(model, sceneId, t) {
  let cam = own(model?.scenes, sceneId)?.camera ?? null;
  for (const c of cameraCuts(model, sceneId)) if (c.t <= t + 1e-6) cam = c.camera;
  return cam;
}

// ------------------------------------------------------------------------------------------------ paths in space

const samplers = new WeakMap();

/**
 * Samples the path of a `shape3d` node by length, in the node's own space (path units are 1/100 m, y up, exactly the
 * line a sweep of the path follows).
 */
export function pathSampler(node) {
  const src = node?.path;
  if (!isObj(src)) return null;
  if (samplers.has(src)) return samplers.get(src);
  let out = null;
  try {
    const pl = svgToPolylines(src.svg, { tolerance: 0.05, scale: 0.01 })[0];
    const pts = [];
    for (let i = 0; i < (pl?.pts.length || 0); i += 2) {
      const n = pts.length;
      if (!n || Math.hypot(pl.pts[i] - pts[n - 1][0], pl.pts[i + 1] - pts[n - 1][1]) > 1e-9) pts.push([pl.pts[i], pl.pts[i + 1], 0]);
    }
    const closed = !!(src.closed || pl?.closed);
    if (closed && pts.length > 2 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) > 1e-9) pts.push(pts[0].slice());
    if (pts.length > 1) {
      const at = [0];
      for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const length = at.at(-1);
      out = {
        closed,
        length,
        points: pts,
        at(along) {
          let u = finite(along) ? along : 0;
          u = closed ? u - Math.floor(u) : Math.min(1, Math.max(0, u));
          const s = u * length;
          let lo = 0;
          let hi = at.length - 1;
          while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (at[mid] <= s) lo = mid;
            else hi = mid;
          }
          const span = at[hi] - at[lo] || 1;
          const k = (s - at[lo]) / span;
          const a = pts[lo];
          const b = pts[hi];
          return { p: a.map((x, i) => x + (b[i] - x) * k), d: a.map((x, i) => (b[i] - x) / span) };
        },
      };
    }
  } catch {
    out = null; // an unreadable path leaves the node where it is
  }
  samplers.set(src, out);
  return out;
}

// ------------------------------------------------------------------------------------------------ constraints

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};

/** Quaternion of an orthonormal basis (columns x, y, z). */
function basisQuat(x, y, z) {
  const tr = x[0] + y[1] + z[2];
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    return [(y[2] - z[1]) * s, (z[0] - x[2]) * s, (x[1] - y[0]) * s, 0.25 / s];
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]);
    return [0.25 * s, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  }
  if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]);
    return [(y[0] + x[1]) / s, 0.25 * s, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  }
  const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]);
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, 0.25 * s, (x[1] - y[0]) / s];
}

/** The rotation whose −Z axis points along `dir` (what cameras and lights look along). */
function lookQuat(dir, up = [0, 1, 0]) {
  const z = unit([-dir[0], -dir[1], -dir[2]]);
  if (!z) return null;
  const x = unit(cross(unit(up) || [0, 1, 0], z)) || unit(cross([0, 0, 1], z)) || [1, 0, 0];
  return basisQuat(x, cross(z, x), z);
}

const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];

function invertAffine(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!det) return null;
  const k = 1 / det;
  const r = [A * k, (c * h - b * i) * k, (b * f - c * e) * k, 0, B * k, (a * i - c * g) * k, (c * d - a * f) * k, 0, C * k, (b * g - a * h) * k, (a * e - b * d) * k, 0, 0, 0, 0, 1];
  const t = transformPoint(r, [m[12], m[13], m[14]]);
  r[12] = -t[0];
  r[13] = -t[1];
  r[14] = -t[2];
  return r;
}

const rotationOf = (n) => {
  const q = n.xf?.q;
  return Array.isArray(q) && q.length === 4 && q.every(finite) ? q : eulerToQuat(n.xf?.r, n.xf?.ro);
};

/** Resolves the constraints of `ids` in `nodes` (mutated: a fresh map); returns nothing. */
function constrain(nodes, ids) {
  const todo = new Set(ids);
  const active = new Set();
  // world matrix and world rotation of a node whose constraints (and its ancestors') are resolved first
  const world = (id, depth = 0) => {
    const n = own(nodes, id);
    if (!n || depth > 256) return { m: composeMatrix([0, 0, 0], [0, 0, 0, 1], [1, 1, 1]), q: [0, 0, 0, 1] };
    if (todo.has(id) && !active.has(id)) solve(id, depth);
    const p = n.parent == null ? null : world(n.parent, depth + 1);
    const l = localMatrix(nodes[id].xf);
    const q = rotationOf(nodes[id]);
    return p ? { m: multiply(p.m, l), q: qmul(p.q, q) } : { m: l, q };
  };
  function solve(id, depth = 0) {
    active.add(id);
    const n = nodes[id];
    const { target, path, along, align, up } = n.track;
    const parent = n.parent == null ? null : world(n.parent, depth + 1);
    const xf = { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ", ...n.xf };
    let eye = parent ? transformPoint(parent.m, xf.p) : xf.p;
    let dir = null;
    const rail = typeof path === "string" && path !== id ? own(nodes, path) : null;
    const s = rail?.type === "shape3d" ? pathSampler(rail) : null;
    if (s) {
      const at = s.at(along);
      const w = world(path, depth + 1).m;
      eye = transformPoint(w, at.p);
      const inv = parent ? invertAffine(parent.m) : null;
      xf.p = inv ? transformPoint(inv, eye) : eye;
      if (align) dir = sub(transformPoint(w, at.p.map((v, i) => v + at.d[i])), eye);
    }
    if (typeof target === "string" && target !== id && own(nodes, target)) {
      const w = world(target, depth + 1).m;
      dir = sub([w[12], w[13], w[14]], eye);
    }
    const q = dir ? lookQuat(dir, Array.isArray(up) && up.length === 3 ? up : undefined) : null;
    if (q) xf.q = parent ? qmul(conj(parent.q), q) : q;
    nodes[id] = { ...n, xf };
    todo.delete(id);
    active.delete(id);
  }
  for (const id of ids) if (todo.has(id)) solve(id);
}

// ------------------------------------------------------------------------------------------------ evaluation

/** What to evaluate, per model (tracks never change inside one immutable model). */
const plans = new WeakMap();

function planOf(model) {
  let plan = plans.get(model);
  if (plan) return plan;
  const targets = [];
  for (const { kind, id, entry } of animatedTargets(model)) {
    const list = Object.entries(entry.anim).filter(([p, t]) => Array.isArray(t?.kf) && t.kf.length && isAnimatable(kind, entry, p));
    if (list.length) targets.push({ kind, id, entry, paths: list.map((x) => x[0]), tracks: list.map((x) => x[1]), last: null, out: entry });
  }
  const bound = Object.keys(isObj(model?.nodes) ? model.nodes : {}).filter((id) => constrained(model, model.nodes[id]));
  const cuts = cameraCuts(model);
  const movers = Object.values(isObj(model?.materials) ? model.materials : {}).filter(isMoving).map((m) => m.id);
  plan = { targets, bound, cuts, movers, prev: null, idle: !targets.length && !bound.length && !cuts.length && !movers.length };
  plans.set(model, plan);
  return plan;
}

/** True when the picture depends on time or on constraints. */
export const isAnimated = (model) => {
  const p = planOf(model);
  return p.targets.length > 0 || p.cuts.length > 0 || p.movers.length > 0;
};

/** The model at time t (seconds). */
export function evaluateAt(model, t) {
  if (!isObj(model)) return model;
  const plan = planOf(model);
  if (plan.idle) return model;
  let changed = !plan.prev;
  for (const x of plan.targets) {
    const now = x.tracks.map((k) => valueAt(k, t));
    if (x.last && now.every((v, i) => v === x.last[i])) continue;
    x.last = now;
    x.out = writePaths(x.kind, x.entry, Object.fromEntries(x.paths.map((p, i) => [p, now[i]])));
    changed = true;
  }
  if (plan.movers.length && plan.t !== t) changed = true;
  plan.t = t;
  const cams = {};
  for (const c of plan.cuts) if (c.t <= t + 1e-6) cams[c.scene] = c.camera;
  const camKey = JSON.stringify(cams);
  if (!changed && plan.camKey === camKey) return plan.prev;
  plan.camKey = camKey;
  const next = { ...model };
  const nodeTargets = plan.targets.filter((x) => x.kind === "node");
  if (nodeTargets.length || plan.bound.length) {
    const nodes = { ...model.nodes };
    for (const x of nodeTargets) nodes[x.id] = x.out;
    if (plan.bound.length) {
      constrain(nodes, plan.bound);
      // a constrained node that did not move keeps its identity
      for (const id of plan.bound) if (plan.prev && same(plan.prev.nodes[id], nodes[id])) nodes[id] = plan.prev.nodes[id];
    }
    adoptIndex(nodes, indexOf(model).fork());
    next.nodes = nodes;
  }
  for (const [kind, map] of [["material", "materials"], ["env", "envs"]]) {
    const list = plan.targets.filter((x) => x.kind === kind);
    if (list.length) next[map] = { ...model[map], ...Object.fromEntries(list.map((x) => [x.id, x.out])) };
  }
  if (plan.movers.length) {
    const start = model.timeline?.start ?? 0;
    const time = [t - start, Math.max(1e-3, (model.timeline?.end ?? 4) - start)];
    next.materials = { ...next.materials };
    for (const id of plan.movers) next.materials[id] = { ...next.materials[id], time };
  }
  if (Object.keys(cams).length) {
    next.scenes = { ...model.scenes };
    for (const [sid, cam] of Object.entries(cams)) if (own(next.scenes, sid) && next.scenes[sid].camera !== cam) next.scenes[sid] = { ...next.scenes[sid], camera: cam };
  }
  plan.prev = next;
  return next;
}

function same(a, b) {
  if (!a) return false;
  for (const k of Object.keys(b)) if (k !== "xf" && a[k] !== b[k] && !(k === "track" && JSON.stringify(a.track) === JSON.stringify(b.track))) return false;
  return JSON.stringify(a.xf) === JSON.stringify(b.xf);
}

// ------------------------------------------------------------------------------------------------ time

/** The frames of the timeline, without the end frame (which repeats the start of a loop). */
export const frameCount = (tl) => Math.max(1, Math.round(((tl?.end ?? 4) - (tl?.start ?? 0)) * (tl?.fps || 30)));
