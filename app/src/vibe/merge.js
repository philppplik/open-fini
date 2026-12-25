// Three-way merge of values, and "what would this look like without that step". Pure; used by checkpoints.js.
//
//   merge(base, ours, theirs) → value          throws CONFLICT when both sides changed the same place differently
//   mergeText(base, ours, theirs) → string     the same for the lines of a file
//   without(step, later, now, mergeFn) → { value } | { by }
//       takes one step out of a chain of changes: starts from the state before the step and applies every later change to
//       it. `by` is the later change that needs the step (or null: an edit nobody recorded, so the person's own)
//   changedIds(before, after) → string[]       ids of the objects that are new or different, the innermost ones
//
// Lists whose items have ids merge by id; other lists (paragraphs, lines) by position between unchanged neighbors. Changes
// that only touch each other are not a conflict: removing one paragraph leaves the paragraph added after it alone.
import { diffBlocks, splitLines } from "../engine/git/diff.js";

export const CONFLICT = Symbol("conflict");

/** Which sheet or scene is in front is no content: the later choice wins. */
const VIEW_KEYS = new Set(["active", "modified"]);

const isMap = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer);

export function same(a, b) {
  if (a === b || (a !== a && b !== b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return ArrayBuffer.isView(a) && ArrayBuffer.isView(b) && a.length === b.length && a.every((x, i) => x === b[i]);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

const hasIds = (l) => l.every((x) => isMap(x) && typeof x.id === "string") && new Set(l.map((x) => x.id)).size === l.length;

export function merge(base, ours, theirs, key = "") {
  if (same(ours, theirs) || same(base, theirs)) return ours;
  if (same(base, ours)) return theirs;
  if (isMap(base) && isMap(ours) && isMap(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
      const v = merge(base[k], ours[k], theirs[k], k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs)) return hasIds(base) && hasIds(ours) && hasIds(theirs) ? mergeById(base, ours, theirs) : mergeRuns(base, ours, theirs, (x) => JSON.stringify(x), merge);
  if (VIEW_KEYS.has(key)) return theirs;
  throw CONFLICT;
}

function mergeById(base, ours, theirs) {
  const [b, o, th] = [base, ours, theirs].map((l) => new Map(l.map((x) => [x.id, x])));
  const items = new Map();
  for (const id of new Set([...o.keys(), ...th.keys()])) {
    const v = merge(b.get(id), o.get(id), th.get(id)); // gone on one side and changed on the other: a conflict
    if (v !== undefined) items.set(id, v);
  }
  const order = (l, other) => l.filter((x) => b.has(x.id) && other.has(x.id)).map((x) => x.id);
  const movedO = !same(order(ours, o), order(base, o));
  const movedT = !same(order(theirs, th), order(base, th));
  if (movedO && movedT) throw CONFLICT;
  const [lead, rest] = movedT ? [theirs, ours] : [ours, theirs];
  const ids = lead.map((x) => x.id).filter((id) => items.has(id));
  rest.forEach((x, i) => {
    if (!items.has(x.id) || ids.includes(x.id)) return;
    let k = i - 1;
    while (k >= 0 && !ids.includes(rest[k].id)) k--;
    ids.splice(k < 0 ? 0 : ids.indexOf(rest[k].id) + 1, 0, x.id);
  });
  return ids.map((id) => items.get(id));
}

/** Lists without ids. `item` merges two versions of one entry when both sides changed the same entries one to one. */
function mergeRuns(base, ours, theirs, keyOf, item) {
  const kb = base.map(keyOf);
  const sides = [ours, theirs].map((l) => ({ l, blocks: diffBlocks(kb, l.map(keyOf)) }));
  const out = [];
  const next = [0, 0]; // next block per side
  let i = 0;
  while (next[0] < sides[0].blocks.length || next[1] < sides[1].blocks.length) {
    const heads = sides.map((s, k) => s.blocks[next[k]]);
    // an insertion goes before a change that starts at the same entry
    const rank = (h) => (h ? h.aStart * 2 + (h.aLen ? 1 : 0) : Infinity);
    const first = rank(heads[1]) < rank(heads[0]) ? 1 : 0;
    const h = heads[first];
    const o = heads[1 - first];
    const end = h.aStart + h.aLen;
    for (; i < h.aStart; i++) out.push(base[i]);
    if (o && o.aStart < end) {
      const same1 = o.aStart === h.aStart && o.aLen === h.aLen && h.bLen === h.aLen && o.bLen === o.aLen;
      if (!same1) {
        // both sides may have made the very same change
        const ta = sides[first].l.slice(h.bStart, h.bStart + h.bLen);
        const tb = sides[1 - first].l.slice(o.bStart, o.bStart + o.bLen);
        if (o.aStart !== h.aStart || o.aLen !== h.aLen || !same(ta, tb)) throw CONFLICT;
        out.push(...ta);
      } else for (let k = 0; k < h.aLen; k++) out.push(item(base[h.aStart + k], sides[0].l[heads[0].bStart + k], sides[1].l[heads[1].bStart + k]));
      next[0]++;
      next[1]++;
    } else {
      out.push(...sides[first].l.slice(h.bStart, h.bStart + h.bLen));
      next[first]++;
    }
    i = end;
  }
  out.push(...base.slice(i));
  return out;
}

export function mergeText(base, ours, theirs) {
  const bare = (l) => l.replace(/\r?\n$/, "");
  const line = (b, o, th) => {
    if (bare(o) === bare(th) || bare(b) === bare(th)) return o;
    if (bare(b) === bare(o)) return th;
    throw CONFLICT;
  };
  const eol = theirs.includes("\r\n") ? "\r\n" : "\n";
  const lines = mergeRuns(splitLines(base), splitLines(ours), splitLines(theirs), bare, line);
  // the last line of a file may have no line end; a line that is no longer last needs one
  return lines.map((l, i) => (i < lines.length - 1 || /\n$/.test(theirs) ? bare(l) + (/\r?\n$/.exec(l)?.[0] || eol) : bare(l))).join("");
}

/**
 * @param {{before:any, after:any}} step
 * @param {{before:any, after:any, id?:string, undoes?:string}[]} later   recorded changes after it, oldest first
 */
export function without(step, later, now, mergeFn = merge, equal = same) {
  // every change since the step, with the person's own edits as the gaps between recorded ones
  let list = [];
  let at = step.after;
  const add = (from, to, by) => !equal(from, to) && list.push({ from, to, by });
  for (const l of later) {
    add(at, l.before, null);
    add(l.before, l.after, l);
    at = l.after;
  }
  add(at, now, null);
  // back to an earlier state (Ctrl+Z): nothing in between counts any more
  for (let i = 0; i <= list.length; i++) {
    const state = i ? list[i - 1].to : step.after;
    let j = list.length - 1;
    while (j >= i && !equal(list[j].to, state)) j--;
    if (j >= i) list.splice(i, j - i + 1);
  }
  list = live(list, (c) => c.by);
  let value = step.before;
  for (const { from, to, by } of list) {
    try {
      value = mergeFn(from, value, to);
    } catch (err) {
      if (err !== CONFLICT) throw err;
      return { by };
    }
  }
  return { value };
}

/** Leaves out steps that were undone on their own, together with the change that undid them. Oldest first. */
export function live(list, stepOf = (x) => x) {
  const inside = new Set(list.map((x) => stepOf(x)?.id).filter(Boolean));
  const gone = new Set();
  return [...list].reverse().filter((x) => {
    const s = stepOf(x);
    if (!s) return true;
    if (gone.has(s.id)) return false;
    if (!s.undoes || !inside.has(s.undoes)) return true;
    gone.add(s.undoes).add(s.id);
    return false;
  }).reverse();
}

export function changedIds(before, after) {
  const out = new Set();
  const walk = (a, b, id) => {
    if (same(a, b)) return;
    const own = typeof b.id === "string" ? b.id : id;
    const old = Array.isArray(b) && Array.isArray(a) && hasIds(b) && hasIds(a) ? new Map(a.map((x) => [x.id, x])) : null;
    for (const [k, v] of Object.entries(b)) {
      const was = old ? old.get(v.id) : a?.[k];
      if (same(was, v)) continue;
      if (isMap(v) && typeof v.id === "string" && was === undefined) out.add(v.id); // new: its parts are no news
      else if (isMap(v) || Array.isArray(v)) walk(was, v, own);
      else if (own) out.add(own);
    }
    if (own && isMap(a) && Object.keys(a).some((k) => !(k in b))) out.add(own);
  };
  if (after && typeof after === "object") walk(before, after, "");
  return [...out];
}

const NO_LINKS = new Set(["id", "name", "text", "title", ...VIEW_KEYS]);
/** Does something in `v` point to the object `id`? Its own id and what people typed do not count. */
export const pointsTo = (v, id, key = "") => (typeof v === "string" ? v === id && !NO_LINKS.has(key) : !!v && typeof v === "object" && !ArrayBuffer.isView(v) && Object.entries(v).some(([k, x]) => pointsTo(x, id, k)));

/** Ids that `now` has and `next` lost, but that `next` still names somewhere (a link to a removed object). */
export function dangling(now, next) {
  const ids = (v, out = new Set()) => {
    if (!v || typeof v !== "object" || ArrayBuffer.isView(v)) return out;
    if (typeof v.id === "string") out.add(v.id);
    for (const x of Object.values(v)) if (x && typeof x === "object") ids(x, out);
    return out;
  };
  const left = ids(next);
  const lost = new Set([...ids(now)].filter((id) => id.length > 1 && !left.has(id)));
  if (!lost.size) return [];
  const found = new Set();
  const scan = (v, key) => {
    if (typeof v === "string") return void (lost.has(v) && !NO_LINKS.has(key) && found.add(v));
    if (v && typeof v === "object" && !ArrayBuffer.isView(v)) for (const [k, x] of Object.entries(v)) scan(x, k);
  };
  scan(next, "");
  return [...found];
}
