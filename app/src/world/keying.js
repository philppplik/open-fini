// Edits at the playhead (docs/world-studio.md ▸ Animation). Pure; tested in tests/world/keying.test.js.
//
// The viewport shows the scene at the playhead, so tools and panels write values as they see them there.
// `keyedOp(source, shown, op, o)` turns such an operation into what it means for the animated document: a property
// that has keys gets a key at the playhead, with auto-key on every changed property that can be animated does, and
// everything else changes its constant. Values that come from tracks or constraints are never written into the
// constants. This is the one place that knows about keys: the gizmos, the modal tools, Properties, menus and the
// material panel all go through it (world/workspace.js ▸ apply, preview).
//
//   keyedOp(source, shown, op, { t, auto?, start? }) → operation
//     source  the document's model; shown  the same model evaluated at t (engine/world/evaluate.js)
//     auto    auto-key. A property animated for the first time after `start` also gets a key at `start` with its old
//             value, so it moves from there to the playhead.
// An object that gets another parent keeps its motion: its keys shift by the change instead of getting a new one.
//   groupOf(path) → the paths keyed together (the channels of a color)
import { apply } from "../engine/world/ops.js";
import { animatablePaths, readPath, writePaths } from "../engine/world/evaluate.js";
import { keyAt } from "../engine/world/anim-presets.js";

const KINDS = { "node.update": ["node", "nodes"], "material.update": ["material", "materials"], "env.update": ["env", "envs"] };
const FIELDS = { node: ["visible", "xf", "light", "cam", "emit", "track", "mods"], material: ["graph"], env: ["intensity", "rot"] };
const COLOR = /^(light\.color|[^.]+\.in\.[A-Za-z0-9_]+)\.[0-3]$/;

const differs = (a, b) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) > 1e-7 * Math.max(1, Math.abs(a), Math.abs(b)) : a !== b);
function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((x) => equal(a[x], b[x]));
}

export function groupOf(path) {
  const m = COLOR.exec(path);
  return m ? [0, 1, 2, 3].map((c) => `${m[1]}.${c}`) : [path];
}

/** Paths whose value a constraint decides. */
function boundPaths(n) {
  const tr = n?.track;
  if (!tr) return [];
  return [...(tr.path ? ["xf.p.0", "xf.p.1", "xf.p.2"] : []), ...(tr.target || (tr.path && tr.align) ? ["xf.r.0", "xf.r.1", "xf.r.2"] : [])];
}

/** All keys of a transform channel after a change from `a` to `b`: scale multiplies, location and rotation add. */
const shift = (track, path, a, b) => {
  const times = path.startsWith("xf.s.") && a;
  return { kf: track.kf.map((k) => ({ ...k, v: times ? (k.v * b) / a : k.v + b - a, ...Object.fromEntries(["i", "o"].filter((d) => k[d]).map((d) => [d, times ? [(k[d][0] * b) / a, k[d][1]] : k[d]])) })) };
};

const moves = (op) => (op?.op === "batch" ? (op.ops || []).flatMap(moves) : op?.op === "node.move" ? op.ids || [op.id] : []);
const updates = (op) => (op?.op === "batch" ? (op.ops || []).flatMap(updates) : KINDS[op?.op] ? [op] : []);

export function keyedOp(source, shown, op, { t, auto = false, start = 0 } = {}) {
  const list = updates(op);
  const animated = (o) => {
    const e = source[KINDS[o.op][1]]?.[o.id];
    return e && ((e.anim && Object.keys(e.anim).length > 0) || boundPaths(e).length > 0);
  };
  if (!list.length || (!auto && !list.some(animated))) return op;
  let after;
  try {
    after = apply(shown, op).model;
  } catch {
    return op; // the operation itself reports what is wrong when it runs
  }
  const keyed = new Set();
  const moved = new Set(moves(op));
  const visit = (o) => {
    if (o.op === "batch") return [{ ...o, ops: o.ops.flatMap(visit) }];
    if (!KINDS[o.op]) return [o];
    const [kind, map] = KINDS[o.op];
    const base = source[map]?.[o.id];
    const seen = shown[map]?.[o.id];
    const now = after[map]?.[o.id];
    if (!base || !seen || !now) return [o];
    const out = [];
    const tracks = base.anim || {};
    const bound = new Set(kind === "node" ? boundPaths(base) : []);
    const changed = new Set();
    for (const p of animatablePaths(kind, now)) {
      if (bound.has(p) || !differs(readPath(kind, seen, p), readPath(kind, now, p)) || readPath(kind, seen, p) === undefined) continue;
      const parented = moved.has(o.id) && p.startsWith("xf.");
      if (parented ? tracks[p] : auto || groupOf(p).some((x) => tracks[x])) for (const x of groupOf(p)) if (readPath(kind, now, x) !== undefined) changed.add(x);
    }
    // a rotation kept as a quaternion is keyed as a whole
    const turn = base.xf?.q && [...changed].some((p) => p.startsWith("xf.r."));
    if (turn) for (const c of [0, 1, 2]) changed.add(`xf.r.${c}`);
    if (!keyed.has(o.id)) {
      keyed.add(o.id);
      for (const p of changed) {
        const v = readPath(kind, now, p);
        if (moved.has(o.id) && tracks[p] && p.startsWith("xf.")) {
          out.push({ op: "anim.set", id: o.id, path: p, track: shift(tracks[p], p, readPath(kind, seen, p), v) });
          continue;
        }
        const first = !tracks[p] && t > start + 1e-6 ? keyAt(undefined, start, readPath(kind, seen, p)) : tracks[p];
        out.push({ op: "anim.set", id: o.id, path: p, track: keyAt(first, t, v) });
      }
    }
    // the constants: everything keyed, animated or constrained goes back to what the document has
    const keep = {};
    for (const p of [...changed, ...Object.keys(tracks), ...bound]) {
      const v = readPath(kind, base, p);
      if (v !== undefined) keep[p] = v;
    }
    const plain = writePaths(kind, now, keep);
    if (base.xf?.q && !turn && Object.keys(keep).some((p) => p.startsWith("xf.r."))) plain.xf = { ...plain.xf, q: base.xf.q };
    const top = (k) => k.split(".")[0];
    const touched = new Set([...Object.keys(o.set || {}), ...(o.unset || [])].map(top).filter((f) => FIELDS[kind].includes(f)));
    const set = Object.fromEntries(Object.entries(o.set || {}).filter(([k]) => !touched.has(top(k))));
    const unset = (o.unset || []).filter((k) => !touched.has(top(k)));
    for (const f of touched) {
      if (equal(plain[f], base[f])) continue;
      if (plain[f] === undefined) unset.push(f);
      else set[f] = plain[f];
    }
    if (Object.keys(set).length || unset.length) out.push({ op: o.op, id: o.id, set, ...(unset.length ? { unset } : {}) });
    return out;
  };
  const ops = visit(op);
  return ops.length === 1 ? ops[0] : { op: "batch", ops };
}
