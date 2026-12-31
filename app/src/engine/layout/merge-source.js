// The list a document is merged with. It lives in the document (`doc.settings.merge`), so it is still there after
// opening the file again: { name, headers: [..], rows: [[..]], index }  (index: the record looked at last, 0-based).
//
//   setSource(doc, { name, text }) / clearSource(doc)   one undo step each
//   usedFields(doc)                 the <<Field>> names in texts and tables, masters included
//   checkMerge(doc)                 what does not fit: fields without a column, records with empty values
//   showRecord(doc, i | null)       draws the pages with the values of a record; the document itself is not changed
//
// The preview works through `doc.mergeView`, which engine/dl.js asks while it draws. Pure: runs in Node as well.
import { walk } from "../../core/nodes.js";
import { parseCSV, listFields, listTextFields, mergeFields, mergeText } from "./data-merge.js";

const N_ = (s) => s; // marks texts for the i18n catalog; app.toast translates them
export const MAX_RECORDS = 5000;
const norm = (s) => String(s).trim().toLowerCase();

export const sourceOf = (doc) => {
  const m = doc?.settings.merge;
  return m && Array.isArray(m.headers) && Array.isArray(m.rows) ? m : null;
};
export const recordAt = (m, i) => Object.fromEntries(m.headers.map((name, c) => [name, m.rows[i]?.[c] ?? ""]));
/** The record looked at last, always one that exists. */
export const currentIndex = (m) => Math.min(Math.max(0, m.index | 0), m.rows.length - 1);

export function setSource(doc, { name = "", text }) {
  const { headers, rows } = parseCSV(text, { delimiter: "auto" });
  const filled = rows.filter((r) => r.some((v) => v.trim()));
  if (!headers.length || !filled.length) throw new Error(N_("The list needs a first row with the column names and at least one row below it."));
  if (filled.length > MAX_RECORDS) throw new Error(N_("The list has more than 5000 rows. Split it into smaller files."));
  const merge = { name, headers, rows: filled, index: 0 };
  doc.set(doc.settings, { merge }, "Load Merge List");
  return merge;
}
export const clearSource = (doc) => doc.set(doc.settings, { merge: undefined }, "Remove Merge List");

/** Calls `fn(node)` for every text and table of the pages and master pages. */
function eachHolder(doc, fn) {
  for (const p of [...doc.pages, ...doc.masters]) {
    walk(p.root, (n) => {
      if (n.type === "table" || (n.type === "text" && doc.stories[n.storyId])) fn(n);
    });
  }
}
const fieldsIn = (doc, n) => (n.type === "text" ? listFields(doc.stories[n.storyId].story) : n.cells.flatMap((row) => row.flatMap((c) => listTextFields(c.v))));

export function usedFields(doc) {
  const out = new Map();
  eachHolder(doc, (n) => fieldsIn(doc, n).forEach((f) => out.has(norm(f)) || out.set(norm(f), f)));
  return [...out.values()];
}

/** Edits between two words, for “did you mean”. */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let k = 1; k <= b.length; k++) next[k] = Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
const plain = (s) => norm(s).replace(/[\s_.-]+/g, "");
function similar(name, headers) {
  const best = headers.map((x) => ({ x, d: distance(plain(name), plain(x)) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d <= (plain(name).length < 4 ? 1 : 2) ? best.x : null;
}

/** @returns {{ used: string[], unknown: { field, meant }[], empty: { record: number, fields: string[] }[] }} */
export function checkMerge(doc) {
  const m = sourceOf(doc);
  const used = usedFields(doc);
  if (!m) return { used, unknown: [], empty: [] };
  const col = new Map(m.headers.map((x, i) => [norm(x), i]));
  const known = used.filter((f) => col.has(norm(f)));
  const empty = [];
  m.rows.forEach((r, i) => {
    const fields = known.filter((f) => !String(r[col.get(norm(f))] ?? "").trim());
    if (fields.length) empty.push({ record: i, fields });
  });
  return { used, unknown: used.filter((f) => !col.has(norm(f))).map((field) => ({ field, meant: similar(field, m.headers) })), empty };
}

/** Draws every page with the values of record `i`; null shows the placeholders again. `onOff` hears when typing ends it. */
export function showRecord(doc, i, onOff) {
  const m = sourceOf(doc);
  const old = doc.mergeView;
  doc.mergeView = null;
  if (m && i != null) {
    const rec = recordAt(m, i);
    const memo = new WeakMap(); // one result per story and table state, so the layout caches keep working
    const once = (key, make) => memo.get(key) || (memo.set(key, make()), memo.get(key));
    doc.mergeView = {
      index: i,
      story: (story) => once(story, () => mergeFields(story, rec)),
      table: (n) => ({ ...n, cells: n.cells.map((row) => row.map((c) => (String(c.v).includes("<<") ? { ...c, v: mergeText(c.v, rec) } : c))) }),
      off: () => (showRecord(doc, null), onOff?.()),
    };
  }
  if (old || doc.mergeView) eachHolder(doc, (n) => fieldsIn(doc, n).length && doc.touch(n));
}
