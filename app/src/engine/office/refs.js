// Captions and cross-references of a text document (pure, no DOM).
//
// A caption is a paragraph in the "Caption" style that contains a sequence field: { type: "field", field: "seq", seq }.
// Every sequence name ("Figure", "Table", …) counts for itself, in reading order; numbers are never stored.
// A paragraph that is referred to carries a bookmark id (`bm`). A reference is { type: "field", field: "ref", to, show }
// with show: "label" ("Figure 2"), "number" ("2", or the list number), "text" (heading or caption text), "full" (the
// whole caption) or "page". Its text is computed when shown or exported, so it follows every edit.
import { headingLevel, isText, listLabel, mergeRuns, para, paragraphs, paraText, setBlock, getBlock, uid } from "./model.js";

export const SHOWS = ["label", "number", "text", "full", "page"];
/** What a reference to deleted text shows. */
export const MISSING = "[?]";
const key = (path) => path.join(".");
const seqOf = (p) => p.runs.find((r) => r.type === "field" && r.field === "seq");
const bare = (runs) => runs.map((r) => (isText(r) ? (r.del ? "" : r.text) : r.type === "break" ? " " : "")).join("");
const tidy = (s) => s.replace(/\s+/g, " ").trim();

/** Numbers and targets of a document, computed once per rendering or export. */
export function refIndex(doc) {
  const seqs = new Map(); // paragraph path → its sequence numbers in order
  const byRun = new Map(); // sequence field → its number (for documents fresh from normalizeDoc: no shared runs)
  const byId = new Map(); // bookmark → target
  const targets = [];
  const count = new Map();
  const lists = new Map();
  for (const { path, para: p } of paragraphs(doc)) {
    const nums = [];
    for (const r of p.runs) {
      if (r.type !== "field" || r.field !== "seq") continue;
      count.set(r.seq, (count.get(r.seq) || 0) + 1);
      nums.push(count.get(r.seq));
      byRun.set(r, count.get(r.seq));
    }
    if (nums.length) seqs.set(key(path), nums);
    let listNo = "";
    if (p.list) {
      const k = p.list.id || p.list.kind;
      const arr = lists.get(k) || [];
      const L = p.list.level || 0;
      arr.length = L + 1;
      arr[L] = (arr[L] || 0) + 1;
      lists.set(k, arr);
      if (p.list.kind === "number") listNo = listLabel("number", L, arr[L]).replace(/[.)]$/, "");
    }
    const level = headingLevel(doc, p);
    let t = null;
    if (nums.length) {
      const at = p.runs.indexOf(seqOf(p));
      const label = tidy(`${bare(p.runs.slice(0, at))}${nums[0]}`);
      const text = tidy(bare(p.runs.slice(at + 1))).replace(/^[\s:.–—-]+/, "");
      t = { kind: "caption", seq: seqOf(p).seq, number: String(nums[0]), label, text, full: tidy(`${bare(p.runs.slice(0, at))}${nums[0]}${bare(p.runs.slice(at + 1))}`) };
    } else {
      const text = tidy(bare(p.runs));
      if (level) t = { kind: "heading", level, number: listNo, label: listNo || text, text, full: text };
      else if (listNo) t = { kind: "item", number: listNo, label: listNo, text, full: text };
      else if (p.bm) t = { kind: "text", number: "", label: text, text, full: text };
    }
    if (!t) continue;
    t = { path, ...(p.bm ? { bm: p.bm } : {}), ...t };
    targets.push(t);
    if (p.bm && !byId.has(p.bm)) byId.set(p.bm, t);
  }
  return { seqs, byRun, byId, targets };
}

/** What can be referred to, in reading order (empty headings are left out). */
export const refTargets = (doc) => refIndex(doc).targets.filter((t) => t.kind !== "text" && t.full);

/** The ways a target can be shown; the first one is the default. */
export const showsFor = (t) => (t.kind === "caption" ? ["label", "number", "text", "full", "page"] : t.number ? ["number", "text", "page"] : ["text", "page"]);

/** The text of a reference; `pageOf(target)` gives its page number where pages are known. */
export function refText(r, index, pageOf) {
  const t = index.byId.get(r.to);
  if (!t) return MISSING;
  if (r.show === "page") return String(pageOf?.(t) || "") || MISSING;
  return t[r.show] || t.label || t.text || MISSING;
}

/** Runs with every sequence and reference field turned into text. `nums`: the paragraph's sequence numbers. */
function flat(runs, nums, index, pageOf, extra) {
  let k = 0;
  const near = (i) => {
    const n = runs[i - 1] && isText(runs[i - 1]) ? runs[i - 1] : runs[i + 1] && isText(runs[i + 1]) ? runs[i + 1] : null;
    if (!n) return {};
    const { text: _t, link: _l, ...marks } = n;
    return marks;
  };
  return mergeRuns(runs.map((r, i) => {
    if (r.type !== "field" || (r.field !== "seq" && r.field !== "ref")) return r;
    return { text: r.field === "seq" ? String(nums?.[k++] ?? "") : refText(r, index, pageOf), ...near(i), ...(extra?.(r) || {}) };
  }).filter((r) => !isText(r) || r.text));
}

const hasRefs = (p) => p.runs.some((r) => r.type === "field" && (r.field === "seq" || r.field === "ref"));

/** The document with captions and references as plain text (formats without such fields, PDF). */
export function flattenRefs(doc, { pageOf } = {}) {
  const index = refIndex(doc);
  let changed = false;
  const fix = (p, path) => {
    if (!hasRefs(p)) return p;
    changed = true;
    return { ...p, runs: flat(p.runs, index.seqs.get(key(path)), index, pageOf) };
  };
  const blocks = doc.blocks.map((b, i) => {
    if (b.type === "paragraph") return fix(b, [i]);
    if (b.type !== "table" || !b.rows.some((r) => r.cells.some((c) => c.blocks.some(hasRefs)))) return b;
    return { ...b, rows: b.rows.map((row, r) => ({ ...row, cells: row.cells.map((c, ci) => ({ ...c, blocks: c.blocks.map((p, k) => fix(p, [i, r, ci, k])) })) })) };
  });
  const footnotes = Object.fromEntries(Object.entries(doc.footnotes || {}).map(([id, list]) => [id, list.map((p) => fix(p, []))]));
  return changed ? { ...doc, blocks, footnotes } : doc;
}

/** True when the text shows page numbers of other places (they need a layout before an export). */
export const usesPages = (doc) => [...paragraphs(doc)].some(({ para: p }) => p.runs.some((r) => r.field === "ref" && r.show === "page"));

/** References whose target is gone. */
export function brokenRefs(doc) {
  const { byId } = refIndex(doc);
  const out = [];
  for (const { path, para: p } of paragraphs(doc)) for (const r of p.runs) if (r.type === "field" && r.field === "ref" && !byId.has(r.to)) out.push({ path, to: r.to });
  return out;
}

/** The text of a paragraph with its numbers and references filled in. */
export function shownText(doc, path, index = refIndex(doc), object = "") {
  const p = getBlock(doc, path);
  return p?.runs ? paraText({ runs: flat(p.runs, index.seqs.get(key(path)), index) }).replace(/\uFFFC/g, object) : "";
}

/** Sequence names used so far, most used first. */
export function usedLabels(doc) {
  const n = new Map();
  for (const t of refIndex(doc).targets) if (t.kind === "caption") n.set(t.seq, (n.get(t.seq) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/** A caption paragraph: "Figure 1: text". */
export function captionPara(label, text = "", extra = {}) {
  const seq = tidy(String(label)).replace(/["\\]/g, "").slice(0, 40) || "Figure";
  const t = tidy(String(text));
  return para([{ text: `${seq} ` }, { type: "field", field: "seq", seq }, ...(t ? [{ text: `: ${t}` }] : [])], "Caption", extra);
}

/**
 * Adds a caption for the block at `path`: above a table, below a picture or any other paragraph; inside a table cell it
 * stays in the cell when that paragraph holds a picture. Returns { doc, pos } with the caret at the end of the caption.
 */
export function insertCaption(doc, path, label, text) {
  const cell = path.length === 4;
  const inCell = cell && getBlock(doc, path)?.runs?.some((r) => r.type === "image");
  const i = inCell ? path[3] : path[0];
  const table = !inCell && doc.blocks[path[0]]?.type === "table";
  const c = captionPara(label, text, table ? { props: { keepWithNext: true, spaceAfter: 4 } } : {});
  const at = table ? i : i + 1;
  const put = (l) => [...l.slice(0, at), c, ...l.slice(at)];
  // the picture stays on the page of its caption
  const keep = (p) => (!table && p?.type === "paragraph" && p.runs.some((r) => r.type === "image") ? { ...p, props: { ...(p.props || {}), keepWithNext: true } } : p);
  let next = keep(getBlock(doc, inCell ? path : [i]));
  next = next === getBlock(doc, inCell ? path : [i]) ? doc : setBlock(doc, inCell ? path : [i], next);
  if (inCell) {
    const t = next.blocks[path[0]];
    const rows = t.rows.map((row, r) => (r !== path[1] ? row : { ...row, cells: row.cells.map((x, k) => (k !== path[2] ? x : { ...x, blocks: put(x.blocks) })) }));
    next = { ...next, blocks: next.blocks.map((b, k) => (k === path[0] ? { ...t, rows } : b)) };
  } else next = { ...next, blocks: put(next.blocks) };
  const p = inCell ? [path[0], path[1], path[2], at] : [at];
  return { doc: next, pos: { path: p, offset: c.runs.reduce((n, r) => n + (isText(r) ? r.text.length : 1), 0) } };
}

/** Gives the paragraph at `path` a bookmark id (or keeps the one it has). Returns { doc, bm }. */
export function ensureBookmark(doc, path) {
  const p = getBlock(doc, path);
  if (p.bm) return { doc, bm: p.bm };
  const bm = uid("b");
  return { doc: setBlock(doc, path, { ...p, bm }), bm };
}

/**
 * Pasted paragraphs keep their bookmark id when the text was cut (the id is free, or left on an emptied paragraph) and
 * lose it when the original is still there. Returns { doc, blocks }.
 */
export function pasteMarks(doc, blocks) {
  const strip = ({ bm: _bm, ...p }) => p;
  const at = new Map();
  for (const { path, para: p } of paragraphs(doc)) if (p.bm) at.set(p.bm, { path, empty: !p.runs.length });
  const out = blocks.map((b) => {
    if (b.type !== "paragraph" || !b.bm || !at.has(b.bm)) return b;
    const old = at.get(b.bm);
    if (!old.empty) return strip(b);
    doc = setBlock(doc, old.path, strip(getBlock(doc, old.path)));
    return b;
  });
  return { doc, blocks: out };
}

/**
 * Finishes the references a reader found. Readers push { type: "field", field: "ref", _name, show, _text, _marks } and
 * fill `marks`: bookmark name → { bm, show?, partial? } (`show`: the part of a caption it covers; `partial`: it covers only
 * some of the text, so only the page or number can follow). A reference
 * to something else becomes the text the file stored for it. Works on the reader's own objects.
 */
export function settleRefs(model, marks) {
  let kept = 0;
  let flattened = 0;
  const used = new Set();
  const fix = (body) => (p) => {
    if (p.runs?.some((r) => r.type === "field" && r._name !== undefined)) {
      p.runs = mergeRuns(p.runs.map((r) => {
        if (r._name === undefined) return r;
        const t = body && marks.get(r._name);
        if (t && (!t.partial || r.show === "page" || r.show === "number")) {
          kept++;
          used.add(t.bm);
          return { type: "field", field: "ref", to: t.bm, show: r.show === "page" || r.show === "number" ? r.show : t.show || r.show || "text" };
        }
        flattened++;
        return { text: r._text || "", ...(r._marks || {}) };
      }).filter((r) => !isText(r) || r.text));
    }
  };
  const walk = (blocks, fn) => {
    for (const b of blocks || []) {
      if (b.type === "paragraph") fn(b);
      else if (b.type === "table") for (const row of b.rows) for (const c of row.cells) walk(c.blocks, fn);
    }
  };
  walk(model.blocks, fix(true));
  for (const list of Object.values(model.footnotes || {})) walk(list, fix(true));
  for (const k of ["header", "footer"]) walk(model[k], fix(false));
  // bookmarks nothing refers to are not kept
  walk(model.blocks, (p) => p.bm && !used.has(p.bm) && delete p.bm);
  return { kept, flattened };
}
