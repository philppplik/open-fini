// Scene Studio format 6: normalizers of the optional motion-design fields (docs/scene-studio.md ▸ Data model). Pure;
// used by scene/model.js ▸ normalizeClip, tested in tests/scene/extras.test.js.
//
//   text   accent ("*word*" is drawn in this color), color2 + ang (gradient), caps, fitW / fitH (shrink into a box),
//          n + dec, grp, pre, post (a number for "{n}" in the text: counters), ani: text animators (scene/type.js)
//   shape  kind "path" { d, vw, vh, d2, morph, evenodd }, "arc" { a0, a1, inner }, "chart" { chart, p };
//          every kind: trimS, trimE, trimO, trimSeq, dash, gap, dashO, cap, fill2, ang, grad, pic, picFit
//   text and chart: fmt + loc (a number format by name, scene/numfmt.js), sign
//   chart  table { cols, rows } and the options of scene/plot.js
//   clip   links { control or "table": where the table came from } (scene/links.js), pin { x, y }, stick { to, x, y }, hug { to, w, h }, rep (repeater), matte { clip, mode }, mp (motion path),
//          st { a, b, n } (stretched composition), vals (values of a template's controls)
// Invariant: a field that is absent stays absent, so clips of older files keep their exact shape (and their pixels).
import { normalizeValue, normalizeEasing } from "./keyframes.js";
import { normTable } from "./table.js";
import { NUMBER_FORMATS, LOCALES } from "./numfmt.js";

const num = (v, d = 0) => (Number.isFinite(+v) && v !== null && v !== "" ? +v : d);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const isId = (id) => typeof id === "string" && /^[\w-]{1,64}$/.test(id);
export const hexOr = (c, d) => (typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c) ? c : d);
const has = (o, k) => o && o[k] !== undefined && o[k] !== null;

/** Animatable fields that format 6 adds inside a clip's objects (merged into model.js ▸ NESTED_ANIMATABLE). */
export const EXTRA_ANIMATABLE = {
  text: ["n", "color2", "ang", "accent"],
  shape: ["fill2", "ang", "stroke", "trimS", "trimE", "trimO", "dashO", "morph", "a0", "a1", "inner", "p"],
  rep: ["x", "y", "rot", "s", "o", "r"],
  mp: ["p"],
};

export const ANI_BY = ["char", "word", "line", "all"];
export const ANI_EDGES = ["in", "out", "loop"];
export const ANI_ORDERS = ["forward", "reverse", "center", "edges", "random"];
export const MATTE_MODES = ["alpha", "alpha-inv", "luma", "luma-inv"];
export const REP_MODES = ["line", "grid", "radial"];
export const CHART_TYPES = ["bar", "hbar", "line", "area", "donut"];
/** Kinds that need a table (scene/plot.js); the five above work with one, too. */
export const TABLE_CHARTS = ["stack", "waterfall", "candles", "race", "heat", "tiles", "list", "value", "spark", "ticker", "cards", "circles"];
export const TILE_MAP_IDS = ["de", "eu"];
const PATH_RE = /^[\sMmLlHhVvCcSsQqTtAaZz0-9eE.,+-]*$/;
/** SVG path data, or "" when it holds anything else. */
export const pathData = (d) => (typeof d === "string" && d.length <= 60000 && PATH_RE.test(d) ? d.trim() : "");

// number fields: [name, default, min, max]
const numbers = (src, out, list) => {
  for (const [k, d, lo, hi] of list) if (has(src, k)) out[k] = clamp(num(src[k], d), lo, hi);
};

function normAni(a) {
  if (!a || typeof a !== "object") return null;
  const out = { by: ANI_BY.includes(a.by) ? a.by : "word", edge: ANI_EDGES.includes(a.edge) ? a.edge : "in", dur: clamp(num(a.dur, 0.6), 0.02, 60), step: clamp(num(a.step, 0.05), 0, 10) };
  if (ANI_ORDERS.includes(a.order) && a.order !== "forward") out.order = a.order;
  if (num(a.at)) out.at = clamp(num(a.at), 0, 600);
  const e = normalizeEasing(a.e);
  if (e) out.e = e;
  numbers(a, out, [["x", 0, -50, 50], ["y", 0, -50, 50], ["s", 1, 0, 20], ["rot", 0, -3600, 3600], ["o", 1, 0, 1], ["blur", 0, 0, 4], ["seed", 1, 0, 1e6]]);
  if (hexOr(a.color, null)) out.color = a.color;
  if (a.clip) out.clip = true;
  return out;
}

function numberFormat(src, out) {
  if (src.fmt && NUMBER_FORMATS.includes(src.fmt)) out.fmt = src.fmt;
  if (LOCALES.includes(src.loc)) out.loc = src.loc;
  if (src.sign) out.sign = true;
}

export function extraText(tx, out) {
  for (const k of ["accent", "color2"]) if (hexOr(tx[k], null)) out[k] = tx[k];
  if (tx.accent?.kf) out.accent = "#ffffff";
  if (tx.color2?.kf) out.color2 = "#ffffff";
  if (tx.caps) out.caps = true;
  numbers(tx, out, [["ang", 90, -3600, 3600], ["fitW", 0, 0, 16000], ["fitH", 0, 0, 16000], ["n", 0, -1e15, 1e15], ["dec", 0, 0, 6]]);
  if (tx.n?.kf) out.n = 0;
  if (typeof tx.grp === "string" && ["", ",", ".", " ", "'"].includes(tx.grp)) out.grp = tx.grp;
  numberFormat(tx, out);
  for (const k of ["pre", "post"]) if (typeof tx[k] === "string" && tx[k]) out[k] = tx[k].slice(0, 20);
  if (Array.isArray(tx.ani)) {
    const list = tx.ani.slice(0, 8).map(normAni).filter(Boolean);
    if (list.length) out.ani = list;
  }
  return out;
}

/** Chart rows from anything a person or the assistant writes: [{ l, v, c? }], [["Mon", 3]], or lines "Mon: 3". */
export function chartRows(v) {
  let list = v;
  if (typeof v === "string") {
    list = v.split(/\r?\n|;/).map((line) => {
      const m = /^\s*(.*?)\s*[:=\t]\s*([-+]?[\d.,]+)\s*%?\s*$/.exec(line);
      if (!m) return null;
      const s = m[2];
      // "1.250,5" and "1,250.5" are both read; a single comma is a decimal comma
      const n = s.includes(",") && s.includes(".") ? (s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")) : s.replace(",", ".");
      return [m[1], n];
    });
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((r) => (Array.isArray(r) ? { l: r[0], v: r[1], c: r[2] } : r))
    .filter((r) => r && Number.isFinite(+r.v))
    .slice(0, 60)
    .map((r) => ({ l: String(r.l ?? "").slice(0, 60), v: +r.v, ...(hexOr(r.c, null) ? { c: r.c } : {}) }));
}

function normChart(k = {}) {
  const out = { type: CHART_TYPES.includes(k.type) || TABLE_CHARTS.includes(k.type) ? k.type : "bar", data: chartRows(k.data) };
  const table = normTable(k.table) || (TABLE_CHARTS.includes(out.type) ? normTable(out.data) : null);
  if (table) {
    Object.assign(out, { table, data: [] });
    numberFormat(k, out);
    for (const f of ["paper", "up", "down"]) if (hexOr(k[f], null)) out[f] = k[f];
    for (const f of ["zero", "noTag", "noDelta"]) if (k[f]) out[f] = true;
    if (k.run === "live") out.run = "live";
    if (k.mark === "last") out.mark = "last";
    if (["bad", "neutral"].includes(k.rise)) out.rise = k.rise;
    if (typeof k.font === "string" && k.font.trim()) out.font = k.font.slice(0, 100);
    if (TILE_MAP_IDS.includes(k.map)) out.map = k.map;
    for (const f of ["refl", "since"]) if (typeof k[f] === "string" && k[f]) out[f] = k[f].slice(0, 80);
    numbers(k, out, [["ref", 0, -1e15, 1e15], ["top", 8, 1, 25], ["from", 0, -1e15, 1e15], ["least", 0, 0, 400]]);
  }
  if (Array.isArray(k.pal)) out.pal = k.pal.filter((c) => hexOr(c, null)).slice(0, 12);
  if (hexOr(k.ink, null)) out.ink = k.ink;
  if (hexOr(k.hi, null)) out.hi = k.hi;
  numbers(k, out, [["size", 28, 4, 400], ["gap", 0.35, 0, 0.95], ["r", 8, 0, 400], ["max", 0, 0, 1e15], ["dec", 0, 0, 6], ["lw", 6, 1, 200]]);
  if (typeof k.grp === "string" && k.grp.length <= 1) out.grp = k.grp;
  for (const f of ["pre", "post"]) if (typeof k[f] === "string" && k[f]) out[f] = k[f].slice(0, 20);
  for (const f of ["noLabels", "noValues", "grid"]) if (k[f]) out[f] = true;
  return out;
}

export function extraShape(s, out) {
  if (out.kind === "path") {
    out.d = pathData(s.d);
    out.vw = clamp(num(s.vw, out.w), 0.01, 1e5);
    out.vh = clamp(num(s.vh, out.h), 0.01, 1e5);
    if (pathData(s.d2)) out.d2 = pathData(s.d2);
    if (s.evenodd) out.evenodd = true;
  }
  if (out.kind === "chart") out.chart = normChart(s.chart);
  numbers(s, out, [["morph", 0, 0, 1], ["a0", 0, -36000, 36000], ["a1", 360, -36000, 36000], ["inner", 0, 0, 0.999], ["p", 1, 0, 1], ["trimS", 0, 0, 1], ["trimE", 1, 0, 1], ["trimO", 0, -1000, 1000], ["dash", 0, 0, 4000], ["gap", 0, 0, 4000], ["dashO", 0, -1e6, 1e6], ["ang", 90, -3600, 3600]]);
  if (s.trimSeq) out.trimSeq = true;
  if (["butt", "square"].includes(s.cap)) out.cap = s.cap;
  if (hexOr(s.fill2, null) || s.fill2?.kf) out.fill2 = hexOr(s.fill2, "#000000");
  if (s.stroke?.kf) out.stroke = "#000000";
  if (s.grad === "radial") out.grad = "radial";
  if (isId(s.pic)) out.pic = s.pic;
  if (s.picFit === "contain") out.picFit = "contain";
  return out;
}

/** The optional clip-level fields of format 6. `c` is the raw clip, `out` the normalized one. */
export function extraClip(c, out) {
  if (c.pin && (num(c.pin.x, 0.5) !== 0.5 || num(c.pin.y, 0.5) !== 0.5)) out.pin = { x: clamp(num(c.pin.x, 0.5), 0, 1), y: clamp(num(c.pin.y, 0.5), 0, 1) };
  if (c.stick && isId(c.stick.to) && c.stick.to !== out.id) out.stick = { to: c.stick.to, x: clamp(num(c.stick.x, 0.5), 0, 1), y: clamp(num(c.stick.y, 0.5), 0, 1) };
  if (c.hug && out.type === "shape") {
    const to = (Array.isArray(c.hug.to) ? c.hug.to : [c.hug.to]).filter((id) => isId(id) && id !== out.id).slice(0, 8);
    if (to.length) out.hug = { to, w: c.hug.w === null || c.hug.w === undefined ? null : num(c.hug.w), h: c.hug.h === null || c.hug.h === undefined ? null : num(c.hug.h) };
  }
  if (c.rep && num(c.rep.n, 0) > 1) {
    const r = c.rep;
    const o = { n: clamp(Math.round(num(r.n, 1)), 2, 400), mode: REP_MODES.includes(r.mode) ? r.mode : "line" };
    numbers(r, o, [["x", 0, -1e5, 1e5], ["y", 0, -1e5, 1e5], ["rot", 0, -36000, 36000], ["s", 1, 0, 10], ["o", 1, 0, 1], ["r", 200, 0, 1e5], ["dt", 0, -60, 60], ["cols", 4, 1, 100], ["jx", 0, 0, 1e5], ["jy", 0, 0, 1e5], ["jr", 0, 0, 36000], ["js", 0, 0, 1], ["jt", 0, 0, 600], ["seed", 1, 0, 1e6]]);
    if (r.upright) o.upright = true;
    if (Array.isArray(r.pal)) {
      const pal = r.pal.filter((x) => hexOr(x, null)).slice(0, 12);
      if (pal.length) o.pal = pal;
    }
    out.rep = o;
  }
  if (c.matte && isId(c.matte.clip) && c.matte.clip !== out.id) out.matte = { clip: c.matte.clip, mode: MATTE_MODES.includes(c.matte.mode) ? c.matte.mode : "alpha" };
  if (c.mp && pathData(c.mp.d)) out.mp = { d: pathData(c.mp.d), p: clamp(num(c.mp.p, 0), -100, 100), ...(c.mp.orient ? { orient: true } : {}) };
  if (c.links && typeof c.links === "object") {
    const links = Object.fromEntries(Object.entries(c.links).slice(0, 16).filter(([id]) => isId(id)).map(([id, l]) => [id, normLink(l)]).filter(([, l]) => l));
    if (Object.keys(links).length) out.links = links;
  }
  if (out.type === "comp") {
    if (c.st && num(c.st.n) > 0) out.st = normStretch(c.st);
    if (c.vals && typeof c.vals === "object") {
      const v = normVals(c.vals);
      if (Object.keys(v).length) out.vals = v;
    }
  }
  return out;
}

/** Where a table came from: { kind: "sheet", doc, id?, sheet, range } or { kind: "url", url }. */
export function normLink(l) {
  const str = (v, n) => String(v ?? "").slice(0, n);
  if (l?.kind === "sheet" && l.doc) return { kind: "sheet", doc: str(l.doc, 200), sheet: str(l.sheet, 100), range: str(l.range, 40), ...(l.id ? { id: str(l.id, 80) } : {}) };
  if (l?.kind === "url" && /^https?:\/\//i.test(l.url || "")) return { kind: "url", url: str(l.url, 2000) };
  return null;
}

/** Stretch marks of a composition: `a` seconds at the start and `b` at the end keep their speed; n = natural length. */
export const normStretch = (s) => ({ a: clamp(num(s.a, 0), 0, 600), b: clamp(num(s.b, 0), 0, 600), ...(num(s.n) > 0 ? { n: num(s.n) } : {}) });

export function normVals(v) {
  const out = {};
  for (const [k, x] of Object.entries(v).slice(0, 64)) {
    if (!isId(k)) continue;
    if (typeof x === "string") out[k] = x.slice(0, 5000);
    else if ((typeof x === "number" && Number.isFinite(x)) || typeof x === "boolean") out[k] = x;
    else if (Array.isArray(x)) out[k] = chartRows(x);
    else if (x?.rows) {
      const table = normTable(x);
      if (table) out[k] = table;
    }
  }
  return out;
}

export const CONTROL_TYPES = ["text", "color", "number", "choice", "bool", "data", "table", "media"];

/** Controls of a composition: [{ id, label, type, targets: [[clip id, path, { k, b, inv, map }?]], options?, min?, max? … }]. */
export function normControls(list) {
  if (!Array.isArray(list)) return undefined;
  const out = [];
  for (const c of list.slice(0, 64)) {
    if (!c || !isId(c.id) || !CONTROL_TYPES.includes(c.type) || out.some((x) => x.id === c.id)) continue;
    const targets = (Array.isArray(c.targets) ? c.targets : []).filter((x) => Array.isArray(x) && isId(x[0]) && typeof x[1] === "string" && /^[\w.:-]{1,120}$/.test(x[1])).slice(0, 1000).map((x) => [x[0], x[1], ...(x[2] && typeof x[2] === "object" ? [x[2]] : [])]);
    const o = { id: c.id, label: String(c.label || c.id).slice(0, 80), type: c.type, targets };
    if (c.group) o.group = String(c.group).slice(0, 80);
    if (c.lines) o.lines = true;
    for (const k of ["min", "max", "step"]) if (has(c, k)) o[k] = num(c[k]);
    if (c.type === "choice") o.options = (Array.isArray(c.options) ? c.options : []).slice(0, 40).map((x) => (typeof x === "object" && x ? { v: x.v, label: String(x.label ?? x.v).slice(0, 80) } : { v: x, label: String(x) }));
    if (has(c, "def")) o.def = c.type === "table" ? normTable(c.def) : Array.isArray(c.def) ? chartRows(c.def) : c.def;
    out.push(o);
  }
  return out.length ? out : undefined;
}
