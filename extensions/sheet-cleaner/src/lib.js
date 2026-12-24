// Tidies tables: spaces, empty and double rows, numbers and dates that are text, upper and lower case, split columns.
import { tr } from "../../_shared/text.js";
import { delimiterOf, readTable, writeTable } from "../../_shared/table.js";
import {} from "../../_shared/tools.js";

/** Column letters: 0 → A, 26 → AA. */
export const letters = (i) => (i < 26 ? "" : letters(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
export const columnIndex = (s) => [...s.trim().toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** "1.234,50 €" or "$1,234.50" → a number; null when it is not clearly one. `style`: "de" or "us" for 1.234 and 1,234. */
export function asNumber(s, style) {
  const t = s.trim().replace(/^(?:[€$£¥]|EUR|USD|GBP|CHF)\s*|\s*(?:[€$£¥]|EUR|USD|GBP|CHF)$/g, "").replace(/[\u00a0\u202f]/g, " ").replace(/(\d)[ '’](?=\d{3}(?:\D|$))/g, "$1");
  if (/^[+-]?0\d/.test(t) || !/^[+-]?(\d[\d.,]*|[.,]\d+)$/.test(t)) return null; // 0049 is a code, not a number
  if ((/\d{16,}/.test(t.replace(/[.,]/g, ""))) || /[.,]$/.test(t)) return null;
  const [dots, commas] = [t.split(".").length - 1, t.split(",").length - 1];
  const group = (sep) => new RegExp(`^[+-]?\\d{1,3}(\\${sep}\\d{3})+$`);
  let plain = null;
  if (!dots && !commas) plain = t;
  else if (dots && commas) {
    const [dec, sep] = t.lastIndexOf(",") > t.lastIndexOf(".") ? [",", "."] : [".", ","];
    const [whole, rest] = t.split(dec);
    if (t.split(dec).length === 2 && group(sep).test(whole)) plain = `${whole.split(sep).join("")}.${rest}`;
  } else {
    const sep = dots ? "." : ",";
    if (dots + commas > 1) plain = group(sep).test(t) ? t.split(sep).join("") : null;
    else if (group(sep).test(t)) plain = (sep === ".") === (style === "de") ? t.replace(sep, "") : t.replace(",", ".");
    else plain = t.replace(",", ".");
  }
  return plain === null || Number.isNaN(Number(plain)) ? null : Number(plain);
}

/** "14.3.2027", "3/14/2027" → "2027-03-14"; null when it is not a date. With slashes `style` decides which comes first. */
export function asDate(s, style) {
  const m = /^\s*(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})\s*$/.exec(s);
  if (!m) return null;
  let [d, mo] = [Number(m[1]), Number(m[3])];
  if (m[2] === "/" && style === "us") [d, mo] = [mo, d];
  const y = m[4].length === 2 ? (Number(m[4]) < 70 ? 2000 : 1900) + Number(m[4]) : Number(m[4]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

const CASES = {
  lower: (s) => s.toLocaleLowerCase(),
  upper: (s) => s.toLocaleUpperCase(),
  title: (s) => s.toLocaleLowerCase().replace(/(^|[\s\-/("'])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase()),
};

/**
 * Cleans rows. `formulas[r][c]`: that cell is a formula and stays. → { rows, counts }.
 * The first row is the header when `v.header`: it is trimmed but not converted, and it is never a double.
 */
export function clean(rows, v, formulas = []) {
  const counts = { spaces: 0, numbers: 0, dates: 0, letters: 0, empty: 0, double: 0, split: 0 };
  const width = Math.max(0, ...rows.map((r) => r.length));
  const only = v.columns.trim() ? new Set(v.columns.split(/[\s,;]+/).filter(Boolean).flatMap((s) => {
    const m = /^([a-z]{1,3})(?:[:-]([a-z]{1,3}))?$/i.exec(s);
    if (!m) throw new Error(tr("“{text}” is not a column. Write letters, for example B or B:D.", { text: s }));
    const [a, b] = [columnIndex(m[1]), columnIndex(m[2] || m[1])];
    return Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
  })) : null;
  const inside = (c) => !only || only.has(c);
  let out = rows.map((row, r) => Array.from({ length: width }, (_, c) => {
    let x = row[c] ?? "";
    if (typeof x !== "string" || !x || formulas[r]?.[c] || !inside(c)) return x;
    if (v.spaces) {
      const t = x.replace(/[\u200b\u200c\u200d\ufeff]/g, "").replace(/[ \t\u00a0\u202f]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
      if (t !== x) counts.spaces++, (x = t);
    }
    if (v.header && r === 0) return x;
    if (v.dates) {
      const d = asDate(x, v.style);
      if (d) return counts.dates++, d;
    }
    if (v.numbers) {
      const num = asNumber(x, v.style);
      if (num !== null) return counts.numbers++, num;
    }
    if (v.letters !== "keep") {
      const t = CASES[v.letters](x);
      if (t !== x) counts.letters++, (x = t);
    }
    return x;
  }));
  const fixed = formulas.some((r) => r?.some(Boolean));
  if (v.split.trim()) {
    if (fixed) throw new Error(tr("This table has formulas. Splitting a column would move them, so it is not possible here."));
    const at = columnIndex(v.split);
    if (!/^\s*[a-z]{1,3}\s*$/i.test(v.split) || at >= width) throw new Error(tr("There is no column {name}.", { name: v.split.trim().toUpperCase() }));
    const by = v.by || " ";
    const parts = out.map((r, i) => (v.header && i === 0 ? [r[at]] : String(r[at] ?? "").split(by === " " ? /\s+/ : by).map((s) => s.trim())));
    const n = Math.max(1, ...parts.map((p) => p.length));
    if (n > 50) throw new Error(tr("This would make more than 50 columns. Check the character between the parts."));
    out = out.map((r, i) => [...r.slice(0, at), ...Array.from({ length: n }, (_, k) => parts[i][k] ?? (v.header && i === 0 ? `${r[at]} ${k + 1}` : "")), ...r.slice(at + 1)]);
    counts.split = n;
  }
  const keep = (list) => {
    const seen = new Set();
    return list.filter((r, i) => {
      if (v.header && i === 0) return true;
      if (r.every((x) => x === "" || x === null || (typeof x === "string" && !x.trim()))) return !v.empty || (counts.empty++, false);
      if (!v.double) return true;
      const key = JSON.stringify(only && !v.split.trim() ? r.filter((_, c) => only.has(c)) : r).toLowerCase();
      if (seen.has(key)) return counts.double++, false;
      return seen.add(key), true;
    });
  };
  if (v.double || v.empty) {
    const seenKeep = keep(out);
    if (seenKeep.length !== out.length && fixed) throw new Error(tr("This table has formulas. Removing rows would move them, so switch off “Remove empty rows” and “Remove double rows”."));
    out = seenKeep;
  }
  return { rows: out, counts };
}

function notesOf(c) {
  const list = [
    c.spaces && tr("{n, plural, one {# cell} other {# cells}} without extra spaces", { n: c.spaces }),
    c.numbers && tr("{n, plural, one {# text} other {# texts}} turned into a number", { n: c.numbers }),
    c.dates && tr("{n, plural, one {# text} other {# texts}} turned into a date", { n: c.dates }),
    c.letters && tr("{n, plural, one {# cell} other {# cells}} with changed letters", { n: c.letters }),
    c.empty && tr("{n, plural, one {# empty row} other {# empty rows}} removed", { n: c.empty }),
    c.double && tr("{n, plural, one {# double row} other {# double rows}} removed", { n: c.double }),
    c.split > 1 && tr("one column split into {n}", { n: c.split }),
  ].filter(Boolean);
  return list.length ? list.map((text) => ({ kind: "ok", text })) : [{ kind: "ok", text: tr("There is nothing to clean.") }];
}

/** The table of the open spreadsheet with the place of its formulas. */
export async function readSheet(api, range) {
  const info = await api.document.pageInfo();
  if (info?.kind !== "sheet") throw new Error(tr("Open a spreadsheet first, or paste a table."));
  const r = await api.document.callTool("sheet_read_range", { ...(range.trim() && { range: range.trim() }), formulas: true });
  if (!r.values.length) throw new Error(tr("This sheet is empty."));
  if (r.truncated) throw new Error(tr("This table is too large. Clean it in parts: enter a range such as A1:F800."));
  return { range: r.range, sheet: r.sheet, rows: r.values, formulas: r.formulas };
}

/**
 * Writes the changes in as few blocks as possible; cells with a formula are left out. Texts are written with a leading
 * apostrophe, as a person would do it, so that "007" stays a text. → number of changed cells
 */
export async function writeSheet(api, sheet, rows, dates) {
  const m = /^([A-Z]+)(\d+)/.exec(sheet.range);
  const [c0, r0] = [columnIndex(m[1]), Number(m[2])];
  const height = Math.max(rows.length, sheet.rows.length);
  const width = Math.max(...sheet.rows.map((r) => r.length), ...rows.map((r) => r.length));
  const now = (r, c) => rows[r]?.[c] ?? "";
  const changed = (r, c) => now(r, c) !== (sheet.rows[r]?.[c] ?? "") && !sheet.formulas[r]?.[c];
  const cell = (x) => (x === "" ? null : typeof x === "string" && !(dates && /^\d{4}-\d\d-\d\d$/.test(x)) ? `'${x}` : x);
  const blocks = [];
  let cells = 0;
  for (let c = 0; c < width; c++) {
    let run = null;
    for (let r = 0; r < height; r++) {
      if (sheet.formulas[r]?.[c]) run = null;
      else if (changed(r, c)) {
        cells++;
        if (run) run.r1 = r;
        else blocks.push((run = { r0: r, r1: r, c0: c, c1: c }));
      }
    }
  }
  // blocks next to each other with the same rows become one
  for (let i = 1; i < blocks.length; ) {
    const [a, b] = [blocks[i - 1], blocks[i]];
    if (b.c0 === a.c1 + 1 && b.r0 === a.r0 && b.r1 === a.r1) (a.c1 = b.c1), blocks.splice(i, 1);
    else i++;
  }
  for (const b of blocks) {
    const step = Math.max(1, Math.floor(5000 / (b.c1 - b.c0 + 1)));
    for (let r = b.r0; r <= b.r1; r += step) {
      const values = Array.from({ length: Math.min(step, b.r1 - r + 1) }, (_, i) => Array.from({ length: b.c1 - b.c0 + 1 }, (_, k) => cell(now(r + i, b.c0 + k))));
      await api.document.callTool("sheet_write_range", { start: `${letters(c0 + b.c0)}${r0 + r}`, values, sheet: sheet.sheet });
    }
  }
  return cells;
}

export async function run(v, api) {
  const pasted = v.source === "text" || !api;
  if (pasted) {
    if (!v.text.trim()) throw new Error(tr("Paste a table first."));
    const by = delimiterOf(v.text);
    const { rows, counts } = clean(readTable(v.text, by), v);
    return { text: writeTable(rows, by), name: "table.csv", rows, notes: notesOf(counts), data: { rows: rows.length, changes: counts } };
  }
  const sheet = await readSheet(api, v.range);
  const { rows, counts } = clean(sheet.rows, v, sheet.formulas);
  const cells = v.look ? 0 : await writeSheet(api, sheet, rows, v.dates);
  return { rows, before: sheet.rows, notes: notesOf(counts), data: { range: sheet.range, rows: rows.length, changes: counts, cellsWritten: cells } };
}

export const CONTROLS = [
  { name: "source", label: "Table", type: "segmented", default: "sheet", options: [{ value: "sheet", label: "Open spreadsheet" }, { value: "text", label: "Pasted table" }], about: "sheet: the open spreadsheet; text: the option text" },
  { name: "text", label: "Paste the table here", type: "textarea", code: true, rows: 5, default: "", when: (v) => v.source === "text", about: "Table as CSV or with tabs" },
  { name: "range", label: "Range", type: "text", default: "", placeholder: "A1:F200", when: (v) => v.source === "sheet", hint: "Empty: the whole sheet.", more: true },
  { name: "header", label: "The first row has the names", type: "switch", default: true },
  { name: "spaces", label: "Remove extra spaces", type: "switch", default: true },
  { name: "empty", label: "Remove empty rows", type: "switch", default: true },
  { name: "double", label: "Remove double rows", type: "switch", default: false },
  { name: "numbers", label: "Turn texts into numbers", type: "switch", default: true, hint: "Also amounts such as 1,299.00 €." },
  { name: "dates", label: "Turn texts into dates", type: "switch", default: false },
  { name: "style", label: "Written like", type: "segmented", default: "us", options: [{ value: "us", label: "1,234.5 · 3/14/2027" }, { value: "de", label: "1.234,5 · 14/3/2027" }], when: (v) => v.numbers || v.dates },
  { name: "letters", label: "Upper and lower case", type: "select", default: "keep", options: [{ value: "keep", label: "Keep as is" }, { value: "title", label: "Title Case" }, { value: "lower", label: "lower case" }, { value: "upper", label: "UPPER CASE" }], more: true },
  { name: "columns", label: "Only these columns", type: "text", default: "", placeholder: "B, D:F", more: true, hint: "Rows are double when these columns are the same." },
  { name: "split", label: "Split this column", type: "text", default: "", placeholder: "A", more: true },
  { name: "by", label: "At this character", type: "text", default: "", more: true, when: (v) => !!v.split.trim(), hint: "Empty: at spaces.", about: "Character between the parts (default: spaces)" },
  { name: "look", label: "Only show what would change", type: "switch", default: false, about: "Do not change the spreadsheet" },
];
export const TOOLS = { run: { description: "Cleans a table, in the open spreadsheet or as pasted CSV: extra spaces, empty and double rows, numbers and dates stored as text (US or European style), upper and lower case, splitting a column. Formulas are never changed. Use look to see the changes first.", controls: CONTROLS, run } };
