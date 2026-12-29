// Three-way merge for values two people changed at the same time (live editing). Pure; tests: tests/collab/merge3.test.js.
//
// The live formats keep the later of two writes to one value (a paragraph, a slide object, a story). When somebody's
// write replaces one I made a moment ago, the side that lost puts its own change on top of the winner and sends the
// result as an ordinary new edit. Nothing about the messages changes, older versions simply receive one more edit.
//
//   mergeText(base, mine, theirs, mineFirst)      text by characters: what either side deleted is gone, what either
//                                                 side typed stays; at the same place the order depends only on
//                                                 `mineFirst`, so both sides get the same text
//   mergeValue(base, mine, theirs, { mineFirst, key })   JSON values: objects field by field, lists of things with an id
//                                                 by id, rich text (runs, paragraphs of runs, text with spans) by
//                                                 characters with their formatting; anything else: theirs wins
//   rebaseValue(cur, from, to)                    Undo/Redo of a step on a value others changed since
//   mapOffset(prev, next, at)                     where a caret at `at` in prev is in next
//   new RecentWrites()  .note(key, prev, next, own)   .resolve(key, theirs, { since, mineFirst }) → value | undefined
import { log } from "../core/log.js";

const MAX_TOKENS = 200_000;
const MAX_EDITS = 1000; // more differences than this count as one replaced stretch
const TEXT_KEYS = new Set(["text", "t", "html", "notes", "note", "caption", "alt"]);

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const js = (v) => JSON.stringify(v);
const same = (a, b) => a === b || (typeof a === "object" && typeof b === "object" && js(a) === js(b));

/** For every index of `a` the index of the same item in `b`, or -1 (Myers' shortest edit script on what differs). */
export function align(a, b) {
  const map = new Int32Array(a.length).fill(-1);
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) map[lo] = lo++;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) map[--ea] = --eb;
  const n = ea - lo;
  const m = eb - lo;
  if (!n || !m) return map;
  const cap = Math.min(n + m, MAX_EDITS);
  const off = cap + 1;
  const v = new Int32Array(2 * cap + 3);
  const trace = [];
  for (let d = 0; d <= cap; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[lo + x] === b[lo + y]) x++, y++;
      v[off + k] = x;
      if (x < n || y < m) continue;
      // walk back through the saved rows
      for (let e = d; e >= 0; e--) {
        const row = trace[e];
        const at = (q) => row[q + e + 1];
        const q = x - y;
        const from = e === 0 ? 0 : q === -e || (q !== e && at(q - 1) < at(q + 1)) ? q + 1 : q - 1;
        const px = e === 0 ? 0 : at(from);
        const py = e === 0 ? 0 : px - from;
        while (x > px && y > py) map[lo + --x] = lo + --y;
        x = px;
        y = py;
      }
      return map;
    }
  }
  return map;
}

/** Merges two edited versions of a list of keys: [{ base, mine, theirs }] with the indices each item comes from. */
function weave(base, mine, theirs, mineFirst) {
  const am = align(base, mine);
  const at = align(base, theirs);
  const out = [];
  let im = 0;
  let it = 0;
  for (let i = 0; i <= base.length; i++) {
    // what each side put in front of item i: up to the next item that side still has
    let em = im;
    let et = it;
    if (i === base.length) {
      em = mine.length;
      et = theirs.length;
    } else {
      if (am[i] >= 0) em = am[i];
      if (at[i] >= 0) et = at[i];
    }
    const x = mine.slice(im, em).join("\u0000");
    const y = theirs.slice(it, et).join("\u0000");
    const twice = x === y || (x && y && em - im > 3 && y.includes(x)); // both typed the same, or theirs has mine already
    const addMine = () => {
      if (!twice) for (let k = im; k < em; k++) out.push({ base: -1, mine: k, theirs: -1 });
    };
    if (mineFirst) addMine();
    for (let k = it; k < et; k++) out.push({ base: -1, mine: -1, theirs: k });
    if (!mineFirst) addMine();
    im = em;
    it = et;
    if (i < base.length) {
      if (am[i] >= 0 && at[i] >= 0) out.push({ base: i, mine: am[i], theirs: at[i] });
      if (am[i] >= 0) im = am[i] + 1;
      if (at[i] >= 0) it = at[i] + 1;
    }
  }
  return out;
}

export function mergeText(base, mine, theirs, mineFirst = false) {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  if (base.length + mine.length + theirs.length > MAX_TOKENS) return theirs;
  // whole characters (an emoji is two units), and tags of HTML in one piece
  const parts = (s) => s.match(/<[^<>]*>|&[#\w]+;|[\s\S]/gu) || [];
  const M = parts(mine);
  const T = parts(theirs);
  return weave(parts(base), M, T, mineFirst).map((e) => (e.theirs >= 0 ? T[e.theirs] : M[e.mine])).join("");
}

/** Where a caret at `at` in `prev` is in `next`: behind the same character. */
export function mapOffset(prev, next, at) {
  if (prev === next || at <= 0) return Math.min(at, next.length);
  const map = align([...Array(prev.length).keys()].map((i) => prev[i]), [...Array(next.length).keys()].map((i) => next[i]));
  for (let i = Math.min(at, prev.length) - 1; i >= 0; i--) if (map[i] >= 0) return map[i] + 1;
  return 0;
}

// ------------------------------------------------------------------ rich text as a list of characters with formatting

const textKey = (list) => (list.every((r) => isObj(r)) && ["text", "t"].find((k) => list.some((r) => typeof r[k] === "string" && !r.type))) || null;
const isRuns = (v) => Array.isArray(v) && v.length > 0 && !!textKey(v);
const isParas = (v) => Array.isArray(v) && v.length > 0 && v.every((p) => isObj(p) && Array.isArray(p.runs));

function runTokens(runs, out) {
  const key = textKey(runs) || "text";
  for (const r of runs) {
    if (typeof r[key] !== "string" || r.type) {
      out.push({ c: `\u0001${js(r)}`, atom: r }); // a picture, a line break, a field: one character
      continue;
    }
    const { [key]: text, ...rest } = r;
    for (const c of text.match(/[\s\S]/gu) || []) out.push({ c, a: rest });
  }
  return out;
}

function paraTokens(paras) {
  const out = [];
  for (const p of paras) {
    const { runs, ...rest } = p;
    runTokens(runs, out);
    out.push({ c: "\u0002", p: rest });
  }
  return out;
}

function mergeTokens(B, M, T, opt) {
  if (B.length + M.length + T.length > MAX_TOKENS) return null;
  const keys = (l) => l.map((x) => x.c);
  const memo = new Map(); // formatting triples repeat for whole runs
  const merged = (b, m, t) => {
    if (m === t) return t;
    let byB = memo.get(b);
    if (!byB) memo.set(b, (byB = new Map()));
    let byM = byB.get(m);
    if (!byM) byB.set(m, (byM = new Map()));
    if (!byM.has(t)) byM.set(t, mergeValue(b, m, t, opt));
    return byM.get(t);
  };
  return weave(keys(B), keys(M), keys(T), opt.mineFirst).map((e) => {
    if (e.base < 0) return e.theirs >= 0 ? T[e.theirs] : M[e.mine];
    const [b, m, t] = [B[e.base], M[e.mine], T[e.theirs]];
    if (t.atom) return t;
    return t.p ? { c: t.c, p: merged(b.p, m.p, t.p) } : { c: t.c, a: merged(b.a, m.a, t.a) };
  });
}

function toRuns(tokens, key) {
  const runs = [];
  let last = null;
  let sig = "";
  for (const k of tokens) {
    if (k.atom) {
      runs.push(k.atom);
      last = null;
      continue;
    }
    const s = last?.a === k.a ? sig : js(k.a);
    if (last && s === sig) last.run[key] += k.c;
    else {
      last = { run: { [key]: k.c, ...k.a }, a: k.a };
      runs.push(last.run);
      sig = s;
    }
    last.a = k.a;
  }
  return runs;
}

function mergeRuns(base, mine, theirs, opt) {
  const key = textKey(theirs) || textKey(mine) || "text";
  const out = mergeTokens(runTokens(base, []), runTokens(mine, []), runTokens(theirs, []), opt);
  if (!out) return theirs;
  return out.length ? toRuns(out, key) : theirs.length ? [{ ...theirs[0], [key]: "" }] : [];
}

function mergeParas(base, mine, theirs, opt) {
  const all = [...theirs, ...mine, ...base];
  const key = all.map((p) => textKey(p.runs)).find(Boolean) || "text";
  const blank = all.find((p) => p.runs.length === 1 && p.runs[0][key] === "")?.runs;
  const out = mergeTokens(paraTokens(base), paraTokens(mine), paraTokens(theirs), opt);
  if (!out) return theirs;
  const paras = [];
  let line = [];
  for (const k of out) {
    if (!k.p) {
      line.push(k);
      continue;
    }
    const runs = line.length ? toRuns(line, key) : blank ? blank.map((r) => ({ ...r })) : [];
    paras.push({ runs, ...k.p });
    line = [];
  }
  return paras.length ? paras : theirs;
}

/** Text with formatting by position ({ text, spans: [{ start, end, … }] }): the spans follow their characters. */
function mergeSpans(base, mine, theirs, text) {
  const list = (o) => (Array.isArray(o.spans) ? o.spans : []);
  const moved = (o) => list(o).map((s) => ({ ...s, start: startOf(o.text, text, s.start), end: mapOffset(o.text, text, s.end) })).filter((s) => s.end > s.start);
  const [b, m, t] = [moved(base), moved(mine), moved(theirs)];
  return same(t, b) ? m : t;
}
const startOf = (prev, next, at) => next.length - mapOffset([...prev].reverse().join(""), [...next].reverse().join(""), prev.length - at);

// ------------------------------------------------------------------ values

function mergeIds(base, mine, theirs, opt) {
  const by = (l) => new Map(l.map((x) => [x.id, x]));
  const [B, M, T] = [by(base), by(mine), by(theirs)];
  const ids = (l) => l.map((x) => x.id);
  const seen = new Set();
  const out = [];
  for (const e of weave(ids(base), ids(mine), ids(theirs), opt.mineFirst)) {
    const id = e.theirs >= 0 ? theirs[e.theirs].id : mine[e.mine].id;
    // moved by one side and removed by the other: removed
    if (seen.has(id) || (B.has(id) && (!M.has(id) || !T.has(id)))) continue;
    seen.add(id);
    out.push(M.has(id) && T.has(id) ? mergeValue(B.get(id) || {}, M.get(id), T.get(id), opt) : T.get(id) || M.get(id));
  }
  return out;
}

/**
 * Undo/Redo of a step `from` → `to` on a value that others changed since: only the step is taken back, their work stays.
 * What the step made (from or to is null) goes only while nobody else changed it.
 */
export function rebaseValue(cur, from, to) {
  if (same(cur, from) || cur === undefined || cur === null) return to;
  if (to === null || to === undefined) return cur;
  if (from === null || from === undefined) return to;
  return mergeValue(from, cur, to, { mineFirst: true });
}

export function mergeValue(base, mine, theirs, { mineFirst = false, key = "" } = {}) {
  if (same(mine, base) || same(mine, theirs)) return theirs;
  if (same(theirs, base)) return mine;
  const opt = { mineFirst };
  if (typeof base === "string" && typeof mine === "string" && typeof theirs === "string") return TEXT_KEYS.has(key) ? mergeText(base, mine, theirs, mineFirst) : theirs;
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = Array.isArray(base) ? base : [];
    const all = [b, mine, theirs];
    const every = (test) => all.every((l) => !l.length || test(l)) && all.some((l) => l.length);
    if (every(isParas)) return mergeParas(b, mine, theirs, opt);
    if (key === "runs" || every(isRuns)) return all.every((l) => l.every(isObj)) ? mergeRuns(b, mine, theirs, opt) : theirs;
    if (every((l) => l.every((x) => isObj(x) && typeof x.id === "string"))) return mergeIds(b, mine, theirs, opt);
    return theirs;
  }
  if (!isObj(mine) || !isObj(theirs) || !isObj(base)) return theirs;
  if (mine.type !== theirs.type) return theirs; // it became something else: do not mix the two
  const out = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const v = mergeValue(base[k], mine[k], theirs[k], { mineFirst, key: k });
    if (v !== undefined) out[k] = v;
  }
  const spanned = [base, mine, theirs].every((o) => typeof o.text === "string") && [base, mine, theirs].some((o) => Array.isArray(o.spans));
  if (spanned && typeof out.text === "string") {
    const spans = mergeSpans(base, mine, theirs, out.text);
    if (spans.length) out.spans = spans;
    else delete out.spans;
  }
  return out;
}

// ------------------------------------------------------------------ what was written lately

const KEEP_MS = 180_000;
const KEEP_WRITES = 80; // per value; older own writes in a row are joined

/** How far `to` is from `from`: taking something away counts double (somebody who saw it seldom deletes it at once). */
function distance(from, to) {
  if (from.length + to.length > 2 * MAX_TOKENS) return Math.abs(from.length - to.length);
  if (from === to) return 0;
  let lo = 0;
  while (lo < from.length && from[lo] === to[lo]) lo++;
  let a = from.length;
  let b = to.length;
  while (a > lo && b > lo && from[a - 1] === to[b - 1]) a--, b--;
  let kept = 0;
  for (const i of align([...from.slice(lo, a)], [...to.slice(lo, b)])) if (i >= 0) kept++;
  return 2 * (a - lo - kept) + (b - lo - kept);
}

export class RecentWrites {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.keys = new Map(); // key → [{ at, own, prev, next }]
    this.keepFrom = Infinity; // while there is no connection: nothing written since is forgotten
  }

  note(key, prev, next, own) {
    if (prev === undefined || next === undefined || prev === null || next === null) return void this.keys.delete(key); // made anew or deleted
    const at = this.now();
    if (this.keys.size > 200) this.prune();
    const list = this.keys.get(key) || [];
    const last = list.at(-1);
    if (last?.own && own && list.length > KEEP_WRITES && last.next === prev) last.next = next;
    else list.push({ at, own, prev, next });
    const old = Math.min(at - KEEP_MS, this.keepFrom);
    while (list.length && list[0].at < old) list.shift();
    this.keys.set(key, list);
  }

  prune() {
    const old = Math.min(this.now() - KEEP_MS, this.keepFrom);
    for (const [k, list] of this.keys) if (!list.length || list.at(-1).at < old) this.keys.delete(k);
  }

  /** Keys I wrote since `since`. */
  own(since) {
    return [...this.keys].filter(([, l]) => l.some((w) => w.own && w.at >= since)).map(([k]) => k);
  }

  /**
   * `theirs` replaced the value of `key`. Did its author know what I wrote since `since`? The value they started from
   * is the one closest to theirs; what I wrote after that one goes on top. undefined: nothing of mine is missing.
   */
  resolve(key, theirs, { since, mineFirst }) {
    const list = (this.keys.get(key) || []).filter((w) => w.at >= since);
    if (theirs === null || theirs === undefined || !list.some((w) => w.own)) return undefined;
    try {
      const goal = js(theirs);
      let from = list.length;
      let best = distance(js(list.at(-1).next), goal);
      for (let i = list.length - 1; i >= 0 && best > 0; i--) {
        const d = distance(js(list[i].prev), goal);
        if (!d) return undefined; // back to an earlier value: they took my change away, knowing it
        if (d < best) [best, from] = [d, i];
      }
      let out = theirs;
      for (let i = from; i < list.length; i++) {
        if (!list[i].own) continue;
        const { prev } = list[i];
        while (list[i + 1]?.own && same(list[i + 1].prev, list[i].next)) i++;
        out = mergeValue(prev, list[i].next, out, { mineFirst });
      }
      return same(out, theirs) ? undefined : out;
    } catch (e) {
      log.warn("collab", `Two edits could not be merged: ${e.message}`);
      return undefined;
    }
  }
}
