// Mail merge of a text document (pure, no DOM): one letter per row of a table.
//
// A merge field is ordinary text, «First name», whose name is listed in the document's `mergeFields`. It therefore
// keeps any formatting, can be typed, copied and tracked like other text, and guillemets that are not in the list
// ("«Hallo»") stay what they are. Word, OpenDocument and Rich Text files store real merge fields
// (splitFields / fieldMark in the codecs).
//
// Public API
//   fieldMark(name) → "«name»"           splitFields(text, names) → [{ text, field? }]
//   tableFrom(rows) → { headers, records }   the first row names the columns; empty rows are left out
//   fieldsIn(doc, names) → names used, addFields(doc, names) → doc
//   matchField(headers, name) → column index or -1 (letter case, spaces and "_" do not matter: Word writes First_Name)
//   mergeDoc(doc, headers, record) → doc      one letter
//   combineDocs(docs) → doc                   all letters in one document, each on a new page
import { HF_KEYS, isText, mergeRuns, normalizeDoc, sliceRuns } from "./model.js";
import { acceptAll, revisions } from "./track.js";
import { splitMarkers } from "./comments.js";
import { flattenRefs } from "./refs.js";

const FIELD = /«([^«»\r\n]{1,100})»/g;
const keyOf = (name) => String(name).toLowerCase().replace(/[\s_]+/g, "_").trim();
export const fieldMark = (name) => `«${name}»`;
export const matchField = (headers, name) => headers.findIndex((x) => keyOf(x) === keyOf(name));

/** Text in pieces; those that are a merge field carry its name. */
export function splitFields(text, names) {
  if (!names?.length || !text.includes("«")) return [{ text }];
  const out = [];
  let at = 0;
  for (const m of text.matchAll(FIELD)) {
    if (matchField(names, m[1]) < 0) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[0], field: m[1] });
    at = m.index + m[0].length;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) });
  return out;
}

export function tableFrom(rows) {
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const used = Array.from({ length: width }, (_, c) => rows.some((r) => String(r[c] ?? "").trim()));
  const seen = new Set();
  const headers = [];
  const cols = [];
  for (let c = 0; c < width; c++) {
    if (!used[c]) continue;
    const base = String(rows[0]?.[c] ?? "").replace(/[«»"\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || `Column ${c + 1}`;
    let name = base;
    for (let k = 2; seen.has(keyOf(name)); k++) name = `${base} ${k}`;
    seen.add(keyOf(name));
    headers.push(name);
    cols.push(c);
  }
  const records = rows.slice(1).map((r) => cols.map((c) => String(r[c] ?? "").trim())).filter((r) => r.some(Boolean));
  return { headers, records };
}

/** Every paragraph list of the document through `fn(paras, keepOne)`. */
function mapParas(doc, fn) {
  const boxes = (p) => (p.runs?.some((r) => r.type === "textbox") ? { ...p, runs: p.runs.map((r) => (r.type === "textbox" ? { ...r, paras: fn(r.paras, true) } : r)) } : p);
  const next = {
    ...doc,
    blocks: doc.blocks.flatMap((b) => {
      if (b.type === "paragraph") return fn([boxes(b)], false);
      if (b.type !== "table") return [b];
      return [{ ...b, rows: b.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, blocks: fn(c.blocks.map(boxes), true) })) })) }];
    }),
    footnotes: Object.fromEntries(Object.entries(doc.footnotes || {}).map(([id, list]) => [id, fn(list, true)])),
  };
  for (const k of HF_KEYS) if (doc[k]) next[k] = fn(doc[k], false);
  return next;
}

const textIn = (p) => p.runs.map((r) => (isText(r) ? (r.del ? "" : r.text) : "\n")).join("");

/** The names of `names` the text uses, in reading order. */
export function fieldsIn(doc, names = doc.mergeFields || []) {
  const out = [];
  mapParas(doc, (list) => {
    for (const p of list) for (const s of splitFields(textIn(p), names)) if (s.field && matchField(out, s.field) < 0) out.push(s.field);
    return list;
  });
  return out;
}

export function addFields(doc, names) {
  const have = doc.mergeFields || [];
  const add = names.filter((n) => matchField(have, n) < 0);
  return add.length ? { ...doc, mergeFields: [...have, ...add] } : doc;
}

/** One line of a paragraph with its fields filled in; null when only empty fields were on it. */
function fillLine(runs, headers, record) {
  const text = runs.map((r) => (isText(r) ? r.text : "\uFFFC")).join("");
  const parts = splitFields(text, headers);
  if (!parts.some((s) => s.field)) return runs;
  const out = [];
  let at = 0;
  let shown = "";
  let gap = false; // the last field was empty
  for (const s of parts) {
    const from = at;
    at += s.text.length;
    if (!s.field) {
      // no double space where a field in the middle ("Dr. «Title» Doe") is empty
      const skip = gap && /(^|\s)$/.test(shown) && s.text.startsWith(" ") ? 1 : 0;
      out.push(...sliceRuns(runs, from + skip, at));
      shown += s.text.slice(skip);
      gap = false;
      continue;
    }
    const value = record[matchField(headers, s.field)] || "";
    if (!value) {
      gap = true;
      continue;
    }
    const first = sliceRuns(runs, from, from + 1)[0];
    value.split(/\r\n?|\n/).forEach((line, i) => {
      if (i) out.push({ type: "break" });
      if (line) out.push({ ...first, text: line });
    });
    shown += value;
    gap = false;
  }
  return shown.trim() ? out : null;
}

/** The document for one record: fields filled in, lines with nothing but empty fields left out. */
export function mergeDoc(doc, headers, record) {
  if (revisions(doc).length) doc = acceptAll(doc);
  const next = mapParas(doc, (list, keepOne) => {
    const out = list.flatMap((p) => {
      const runs = mergeRuns(splitMarkers(p.runs).filter((r) => r.type !== "cstart" && r.type !== "cend"));
      const lines = [[]];
      for (const r of runs) if (r.type === "break") lines.push([]);
      else lines[lines.length - 1].push(r);
      const filled = lines.map((l) => fillLine(l, headers, record)).filter(Boolean);
      if (!filled.length) return [];
      return [{ ...p, runs: mergeRuns(filled.flatMap((l, i) => (i ? [{ type: "break" }, ...l] : l))) }];
    });
    return out.length || !keepOne || !list.length ? out : [{ ...list[0], runs: [] }];
  });
  delete next.mergeFields;
  delete next.trackChanges;
  return normalizeDoc(next);
}

/** All letters in one document. Headers and footers are those of the first letter. */
export function combineDocs(docs, pageOf = () => undefined) {
  const sections = docs[0].blocks.some((b) => b.type === "sectionBreak");
  const blocks = [];
  const footnotes = {};
  docs.forEach((d, k) => {
    // numbers and references of a letter count for that letter only
    d = flattenRefs(d, { pageOf: pageOf(d) });
    const own = (id) => `m${k + 1}.${id}`;
    const fix = (p) => {
      const { bm: _b, ...q } = p;
      return { ...q, ...(p.list?.id ? { list: { ...p.list, id: own(p.list.id) } } : {}), runs: p.runs.map((r) => (r.type === "footnote" ? { ...r, id: own(r.id) } : { ...r })) };
    };
    if (k) blocks.push(sections ? { type: "sectionBreak", columns: d.page.columns || 1, columnGap: d.page.columnGap, start: "page" } : { type: "pageBreak" });
    for (const b of d.blocks) blocks.push(b.type === "paragraph" ? fix(b) : b.type === "table" ? { ...b, rows: b.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, blocks: c.blocks.map(fix) })) })) } : b);
    for (const [id, list] of Object.entries(d.footnotes || {})) footnotes[own(id)] = list.map(fix);
  });
  return normalizeDoc({ ...docs[0], blocks, footnotes });
}
