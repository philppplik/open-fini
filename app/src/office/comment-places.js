// Where the comments of a Document, Spreadsheet or Presentation are: reading order, labels and a description for the
// assistant. Pure (no DOM); tests/office/comment-places.test.js. The whiteboard has its own (office/board/comments.js).
//
//   sortByPlace(threads, model) → threads in reading order; comments whose place is gone come last
//   anchorLabel(anchor, model, words) → "Sheet1!B3", "Slide 2 · Title" | null when the place is gone
//                                       words = { slide: (n) => text } (translated by the caller)
//   describeAnchor(anchor, model, valueOf) → { exists, … } for collab/comment-context.js ▸ officeItem
//   itemAnchor(model, { cell, slide, element }) → anchor (assistant tools); throws a plain message
import { t } from "../i18n/index.js";
import { slideTitle } from "./slides/model.js";
import { parseRef } from "./toolkit/selection.js";

const CELL = /^cell:(.+)!([A-Z]{1,3}\d+)$/;
const SLIDE = /^(?:slide:|obj:)([^/]+)(?:\/(.+))?$/;

export function cellOf(a, model) {
  const m = CELL.exec(a?.item || "");
  const index = m && model.sheets ? model.sheets.findIndex((s) => s.id === m[1]) : -1;
  return index < 0 ? null : { sheet: model.sheets[index], index, ref: m[2], ...parseRef(m[2]) };
}

export function slideOf(a, model) {
  const m = SLIDE.exec(a?.item || "");
  const index = m && model.slides ? model.slides.findIndex((s) => s.id === m[1]) : -1;
  if (index < 0) return null;
  const slide = model.slides[index];
  const at = m[2] ? slide.elements.findIndex((e) => e.id === m[2]) : -1;
  return { slide, index, element: slide.elements[at] || null, at, gone: !!m[2] && at < 0 };
}

function key(a, model) {
  if (a.kind === "text") {
    try {
      return [...JSON.parse(a.path), a.from || 0];
    } catch {
      return [Infinity];
    }
  }
  const c = cellOf(a, model);
  if (c) return [c.index, c.r, c.c];
  const s = slideOf(a, model);
  return s ? [s.index, s.at] : [Infinity];
}

export function sortByPlace(threads, model) {
  const keys = new Map(threads.map((th) => [th, key(th.anchor, model)]));
  return [...threads].sort((x, y) => {
    const a = keys.get(x);
    const b = keys.get(y);
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return a.length - b.length || x.ts - y.ts;
  });
}

const short = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 60);

export function anchorLabel(a, model, words) {
  const c = cellOf(a, model);
  if (c) return `${c.sheet.name}!${c.ref}`;
  const s = slideOf(a, model);
  if (!s || s.gone) return null;
  const what = short(s.element ? s.element.text : slideTitle(s.slide));
  return `${words.slide(s.index + 1)}${what ? ` · ${what}` : ""}`;
}

export function describeAnchor(a, model, valueOf = null) {
  const c = cellOf(a, model);
  if (c) {
    const cell = c.sheet.cells[c.ref];
    const value = valueOf ? valueOf(c.sheet.id, c.ref) : cell?.v;
    return { exists: true, sheet: c.sheet.name, cell: c.ref, ...(cell?.f ? { formula: cell.f } : {}), value: value ?? null };
  }
  const s = slideOf(a, model);
  if (s) return { exists: !s.gone, slide: s.index + 1, slideId: s.slide.id, slideTitle: slideTitle(s.slide), ...(s.element ? { element: { id: s.element.id, type: s.element.type, ...(s.element.text ? { text: s.element.text.slice(0, 1200) } : {}) } } : {}), ...(s.gone ? { note: t("The object was deleted; the comment belongs to its slide now.") } : {}) };
  return { exists: false, note: t("The place of this comment was deleted.") };
}

export function itemAnchor(model, { cell, slide, element }) {
  if (cell) {
    const m = /^(?:'?(.+?)'?!)?\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(String(cell).trim());
    const sheet = m && (m[1] ? model.sheets?.find((s) => s.name.toLowerCase() === m[1].replace(/''/g, "'").toLowerCase()) : model.sheets?.find((s) => s.id === model.active) || model.sheets?.[0]);
    if (!sheet) throw new Error(`There is no cell “${cell}” in this document.`);
    const ref = `${m[2].toUpperCase()}${m[3]}`;
    return { kind: "item", item: `cell:${sheet.id}!${ref}`, quote: `${sheet.name}!${ref}` };
  }
  const s = element && !slide ? model.slides?.find((x) => x.elements.some((e) => e.id === element)) : model.slides?.[slide - 1];
  if (!s) throw new Error(`There is no slide ${slide ?? `with an element “${element}”`} in this document.`);
  const e = element ? s.elements.find((x) => x.id === element) : null;
  if (element && !e) throw new Error(`Slide ${slide} has no element “${element}”.`);
  const quote = short(e ? e.text || e.type : slideTitle(s));
  return { kind: "item", item: e ? `obj:${s.id}/${e.id}` : `slide:${s.id}`, ...(quote ? { quote } : {}) };
}
