// Animation as operations without a window (docs/cli.md ▸ World scenes): what `ofini world apply` and the assistant
// send. Pure. Each of them is written out as the operations of ops.js at the state it meets, so documents, undo and
// collaboration only ever see `anim.set`, `node.create`, `node.update` and `timeline.update`.
//
//   anim.key        { id, t, set: { <path>: value }, ease? }   keys of a node, material or environment. A path may name a
//                                                              whole vector or color: "xf.p": [x, y, z],
//                                                              "light.color": "#ffcc88". ease: an easing name or a
//                                                              cubic-bezier for the way to the next key (default: soft)
//   anim.unkey      { id, t, paths? }                          removes the keys at t
//   anim.clear      { ids, paths? }                            removes tracks; the constants stay
//   anim.turntable  { ids, turns?, ease? }                     anim.lookAt { ids, target }   (target null: stop looking)
//   anim.orbit      { camera, target? | center? }              anim.dolly  { camera, center?, amount? }
//   anim.followPath { ids, path? | center? }                   path: a shape3d node; without one a circle is made
//   anim.cut        { t, camera }                              anim.marker { t, name }  (markers name the glTF clips)
//
//   applyScript(model, ops, { random }) → { model, inverse, ids }   ops.js operations and these, all or nothing
//   expandAnim(model, op, { random }) → op[] | null            null: not one of these
import { EASING_NAMES } from "../../scene/keyframes.js";
import { apply, OpError } from "./ops.js";
import { animatablePaths, findTarget, isAnimatable } from "./evaluate.js";
import { hexToLinear } from "./tonemap.js";
import * as P from "./anim-presets.js";

const fail = (message) => {
  throw new OpError("bad-op", message);
};
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const time = (op) => (isNum(op.t) && op.t >= 0 ? op.t : fail(`${op.op} needs a time \`t\` in seconds (0 or more).`));
const node = (model, id, type) => {
  const n = model.nodes[id];
  if (!n || (type && n.type !== type)) fail(`“${id}” is not a ${type || "node"} of this document.`);
  return id;
};
const nodes = (model, op) => (Array.isArray(op.ids) && op.ids.length ? op.ids.map((id) => node(model, id)) : fail(`${op.op} needs \`ids\`.`));
const point = (op) => (op.center === undefined ? undefined : Array.isArray(op.center) && op.center.length === 3 && op.center.every(isNum) ? op.center : fail("`center` needs three numbers."));
const target = (model, id) => findTarget(model, id) || fail(`“${id}” is not a node, material or environment of this document.`);
/** Tracks under a path or under the vector it names. */
const under = (anim, paths) => Object.keys(anim || {}).filter((k) => !paths || paths.some((p) => k === p || k.startsWith(`${p}.`)));

/** { path: value } with vectors and colors split into their channels. */
function channels(kind, entry, set) {
  const out = {};
  const put = (path, v) => {
    if (!isAnimatable(kind, entry, path)) fail(`“${path}” cannot be animated on “${entry.id}”. It has: ${animatablePaths(kind, entry).join(", ")}.`);
    if (path === "visible" ? typeof v !== "boolean" : !isNum(v)) fail(`“${path}” needs ${path === "visible" ? "true or false" : "a number"}.`);
    out[path] = v;
  };
  for (const [path, v] of Object.entries(set)) {
    const list = Array.isArray(v) ? v : typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? hexToLinear(v) : null;
    if (list && list.length !== 3) fail(`“${path}” needs three values.`);
    if (list) list.forEach((x, i) => put(`${path}.${i}`, x));
    else put(path, v);
  }
  return out;
}

function keyed(track, t, v, ease) {
  const next = P.keyAt(track, t, v);
  if (ease === undefined) return next;
  const at = next.kf.findIndex((k) => Math.abs(k.t - t) < 1e-4);
  return {
    kf: next.kf.map((k, i) => {
      if (i !== at && i !== at + 1) return k;
      const { i: into, o: out, b: _b, e, ...rest } = k; // the easing replaces the handles of this segment
      return i === at ? { ...rest, ...(into ? { i: into } : {}), e: ease } : { ...rest, ...(out ? { o: out } : {}), ...(e !== undefined ? { e } : {}) };
    }),
  };
}

const EXPAND = {
  "anim.key"(model, op) {
    const { kind, entry } = target(model, op.id);
    const t = time(op);
    if (!op.set || typeof op.set !== "object" || Array.isArray(op.set) || !Object.keys(op.set).length) fail("anim.key needs `set`: { path: value }.");
    if (op.ease !== undefined && !EASING_NAMES.includes(op.ease) && !(Array.isArray(op.ease) && op.ease.length === 4 && op.ease.every(isNum))) fail(`\`ease\` is one of ${EASING_NAMES.join(", ")} or four numbers.`);
    const values = channels(kind, entry, op.set);
    const ops = [];
    // a rotation kept as a quaternion has no channels to key
    if (kind === "node" && entry.xf?.q && Object.keys(values).some((p) => p.startsWith("xf.r."))) ops.push({ op: "node.update", id: op.id, set: { xf: P.eulerXf(entry.xf) } });
    for (const [path, v] of Object.entries(values)) ops.push({ op: "anim.set", id: op.id, path, track: keyed(entry.anim?.[path], t, v, op.ease) });
    return ops;
  },
  "anim.unkey"(model, op) {
    const { entry } = target(model, op.id);
    const t = time(op);
    return under(entry.anim, op.paths).filter((p) => entry.anim[p].kf.some((k) => Math.abs(k.t - t) < 1e-4)).map((path) => ({ op: "anim.set", id: op.id, path, track: P.unkeyAt(entry.anim[path], t) }));
  },
  "anim.clear": (model, op) => (Array.isArray(op.ids) && op.ids.length ? op.ids : fail("anim.clear needs `ids`.")).flatMap((id) => under(target(model, id).entry.anim, op.paths).map((path) => ({ op: "anim.set", id, path, track: null }))),
  "anim.turntable": (model, op) => P.turntable(model, nodes(model, op), { turns: isNum(op.turns) ? op.turns : 1, ease: op.ease === true }),
  "anim.orbit": (model, op, random) => P.orbit(model, node(model, op.camera, "camera"), { target: op.target ? node(model, op.target) : null, center: point(op), random }).ops,
  "anim.dolly": (model, op) => P.dolly(model, node(model, op.camera, "camera"), { center: point(op), amount: isNum(op.amount) ? op.amount : undefined }),
  "anim.followPath"(model, op, random) {
    if (op.path && !P.isPath(model.nodes[op.path])) fail(`“${op.path}” is not a path (a shape3d node).`);
    return P.followPath(model, nodes(model, op), { path: op.path || null, center: point(op), random }).ops;
  },
  "anim.lookAt": (model, op) => P.lookAt(model, nodes(model, op), op.target === null ? null : node(model, op.target)),
  "anim.cut": (model, op, random) => P.setCut(model, time(op), node(model, op.camera, "camera"), random),
  "anim.marker": (model, op, random) => P.setMarkers(model, [...(model.timeline?.markers || []), { id: P.newMarkerId(model, random), t: time(op), name: String(op.name || "") }]),
};

export const ANIM_OPS = Object.keys(EXPAND);

export const expandAnim = (model, op, { random } = {}) => (Object.hasOwn(EXPAND, op?.op) ? EXPAND[op.op](model, op, random) : null);

const isScripted = (op) => ANIM_OPS.includes(op?.op) || (op?.op === "batch" && Array.isArray(op.ops) && op.ops.some(isScripted));

/** Applies a list of operations in order; nothing changes when one of them fails. */
export function applyScript(model, ops, opts = {}) {
  const run = (m, list) => {
    if (!list.some(isScripted)) return apply(m, list.length === 1 ? list[0] : { op: "batch", ops: list }, opts);
    const inverses = [];
    const ids = [];
    let cur = m;
    const step = (r) => {
      cur = r.model;
      inverses.unshift(r.inverse);
      ids.push(...r.ids);
    };
    let plain = [];
    const flush = () => {
      if (plain.length) step(apply(cur, { op: "batch", ops: plain }, opts));
      plain = [];
    };
    for (const op of list) {
      if (!isScripted(op)) {
        plain.push(op);
        continue;
      }
      flush();
      step(op.op === "batch" ? run(cur, op.ops) : apply(cur, { op: "batch", ops: expandAnim(cur, op, opts) }, opts));
    }
    flush();
    return { model: cur, inverse: { op: "batch", ops: inverses }, ids: [...new Set(ids)] };
  };
  return run(model, ops);
}
