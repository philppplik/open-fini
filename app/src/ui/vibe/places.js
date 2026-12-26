// Where the assistant works, as data. Pure (no DOM); the studio adapters (live-adapters.js) turn it into screen positions.
//
//   placeOfStep(step, files, doc?) → Place | null     what a finished step changed (vibe/checkpoints.js)
//   placeOfCall(name, input, doc) → Place | null      what a call that just started names in its arguments
//   freshOf(step, place) → Set of ids | null            which of them are new (Office and Proto; the others need no answer)
//   nameOf(doc, id) / pageOf(doc, id)                 what the person calls it, and the page it is on (null: only one)
//
// Place: { doc, ids?: string[], blocks?: [from, to], cells?: { sheet, r0, c0, r1, c1 }, file?: { path, from, to } }
import { changedIds, same } from "../../vibe/merge.js";
import { touchedNodes } from "../../vibe/step-ops.js";
import { touchedBy } from "./tool-format.js";

/** First and last+1 entry of `b` that differ from `a`. */
function span(a, b, eq) {
  let from = 0;
  while (from < a.length && from < b.length && eq(a[from], b[from])) from++;
  let end = 0;
  while (end < a.length - from && end < b.length - from && eq(a[a.length - 1 - end], b[b.length - 1 - end])) end++;
  return [from, Math.max(from + 1, b.length - end)];
}

function cellsOf(before, after) {
  for (const s of after.sheets) {
    const was = before.sheets.find((x) => x.id === s.id);
    if (was === s) continue;
    const g = { sheet: s.id, r0: Infinity, c0: Infinity, r1: -1, c1: -1 };
    const old = was?.cells || {};
    for (const k of new Set([...Object.keys(old), ...Object.keys(s.cells || {})])) {
      if (same(old[k], s.cells?.[k])) continue;
      const m = /^([A-Z]+)(\d+)$/.exec(k);
      if (!m) continue;
      const c = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const r = m[2] - 1;
      Object.assign(g, { r0: Math.min(g.r0, r), c0: Math.min(g.c0, c), r1: Math.max(g.r1, r), c1: Math.max(g.c1, c) });
    }
    if (g.r1 >= 0) return g;
    if (!was || !same(was, s)) return { sheet: s.id };
  }
  return null;
}

export function placeOfStep(step, files, active = null) {
  const parts = step.parts.filter((p) => p.ops || p.office || p.files);
  const part = parts.find((p) => p.doc === active) || parts.at(-1);
  if (!part) return null;
  const { doc, office } = part;
  if (office) {
    if (doc.office.kind === "document") return { doc, blocks: span(office.before.blocks || [], office.after.blocks || [], same) };
    if (doc.office.kind === "sheet") return { doc, cells: cellsOf(office.before, office.after) };
    return { doc, ids: changedIds(office.before, office.after).slice(0, 200) };
  }
  const f = part.files && files.steps.findLast((s) => s.step === step.id && s.doc === doc && s.now?.text != null);
  if (f) {
    const lines = (s) => (s?.text || "").split("\n");
    const [from, to] = span(lines(f.was), lines(f.now), (a, b) => a === b);
    return { doc, file: { path: f.path, from: from + 1, to } };
  }
  const ops = doc.history.entries.filter((e) => e.tag?.step === step.id).flatMap((e) => e.ops);
  return { doc, ids: touchedNodes(ops).map((n) => n.id) };
}

export function freshOf(step, place) {
  const o = step.parts.find((p) => p.doc === place.doc)?.office;
  if (!o) return null;
  if (place.blocks) return (o.after.blocks?.length || 0) > (o.before.blocks?.length || 0) ? new Set(["blocks"]) : null;
  const ids = (place.ids || []).filter((id) => !lookup({ office: { model: o.before } }, id));
  return ids.length ? new Set(ids) : null;
}

function lookup(doc, id) {
  const m = doc?.office?.model;
  if (!m) return doc?.find?.(id) || null;
  for (const map of [m.nodes, m.elements, m.clips, m.pages]) if (map && !Array.isArray(map) && Object.hasOwn(map, id)) return map[id];
  for (const s of m.slides || []) {
    if (s.id === id) return s;
    const e = s.elements.find((x) => x.id === id);
    if (e) return e;
  }
  return null;
}

export function placeOfCall(name, input, doc) {
  if (!doc) return null;
  const refs = touchedBy(name, input);
  const ids = refs.filter((r) => r.type === "node" && lookup(doc, r.ref)).map((r) => r.ref);
  if (ids.length) return { doc, ids };
  const path = refs.find((r) => r.type === "path" && doc.web?.has?.(r.ref))?.ref;
  return path ? { doc, file: { path, from: 0, to: 0 } } : null;
}

const short = (s) => {
  const v = String(s || "").replace(/\s+/g, " ").trim();
  return v.length > 32 ? `${v.slice(0, 31)}…` : v;
};
/** "" when it has no name of its own. */
export function nameOf(doc, id) {
  const x = lookup(doc, id);
  if (!x || (!doc.office && !x.type)) return "";
  const own = typeof x.name === "string" ? x.name : "";
  return short(own || (typeof x.text === "string" ? x.text : "") || (typeof x.title === "string" ? x.title : ""));
}

/** { kind: "page" | "slide", n } or { kind: "in", name }, or null when there is only one. */
export function pageOf(doc, id) {
  const m = doc?.office?.model;
  if (!m) {
    if (!doc?.pages || doc.pages.length < 2) return null;
    const page = doc.pages.find((p) => p.id === id) || doc.find?.(id)?._page;
    const n = doc.pages.indexOf(page) + 1;
    return n ? { kind: "page", n } : null;
  }
  if (m.slides) {
    const n = m.slides.findIndex((s) => s.id === id || s.elements.some((e) => e.id === id)) + 1;
    return n ? { kind: "slide", n } : null;
  }
  const page = m.elements?.[id]?.page ?? m.nodes?.[id]?.page;
  const list = Array.isArray(m.pages) ? m.pages : Object.values(m.pages || {});
  const p = list.length > 1 && list.find((x) => x.id === (page ?? id));
  return p?.name ? { kind: "in", name: short(p.name) } : null;
}
