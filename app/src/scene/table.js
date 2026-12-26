// Scene Studio tables (docs/scene-studio.md ▸ Data): the data of charts with several columns, of rankings, heat maps and
// lists. Pure; tested in tests/scene/table.test.js.
//
//   { cols: ["Month", "Fund A", "Index"], rows: [["Jan", 100, 100], ["Feb", 103.2, 101]] }    a gap is null
//   parseTable(text, { loc })   pasted cells, CSV (comma, semicolon, tab) or lines "Jan: 100"; reads "1.234,5" and "1,234.5"
//   normTable(any)              the stored form of a table, or null
//   dateLabels(rows, loc)       ISO dates in the first column → axis labels in levels (day, month, year)
const MAX_ROWS = 1000;
const MAX_COLS = 25;
const NUM = /^[-+−(]?\s*(?:[€$£]|CHF|EUR|USD|GBP)?\s*[-+−]?[\d.,'\u00a0\u202f ]*\d\s*(?:%|€|\$|£|CHF|EUR|USD|GBP)?\)?$/i;

const isDate = (s) => /^\d{4}-\d\d(-\d\d)?$/.test(s);

/** Number of one cell or null. `de`: a point groups thousands and a comma starts the decimals. */
export function cellNumber(s, de = false) {
  if (typeof s === "number") return Number.isFinite(s) ? s : null;
  const raw = String(s ?? "").trim();
  if (!raw || isDate(raw) || !NUM.test(raw)) return null;
  const neg = /^\(.*\)$/.test(raw) || /[-−]/.test(raw);
  let x = raw.replace(/[^\d.,]/g, "");
  const dot = x.lastIndexOf(".");
  const com = x.lastIndexOf(",");
  if (dot >= 0 && com >= 0) x = com > dot ? x.replace(/\./g, "").replace(",", ".") : x.replace(/,/g, "");
  else if (com >= 0) x = de || !/^\d{1,3}(,\d{3})+$/.test(x) ? (x.match(/,/g).length > 1 ? x.replace(/,/g, "") : x.replace(",", ".")) : x.replace(/,/g, "");
  else if (dot >= 0 && ((de && /^\d{1,3}(\.\d{3})+$/.test(x)) || x.match(/\./g).length > 1)) x = x.replace(/\./g, "");
  const n = +x;
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

function split(text, sep) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) [quoted, cell] = [true, ""];
    else if (ch === sep) [cell] = ["", row.push(cell.trim())];
    else if (ch === "\n") {
      row.push(cell.trim());
      rows.push(row);
      [row, cell] = [[], ""];
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c !== ""));
}

/** Cells of pasted text, or null. The separator is the one that gives the same number of columns in most lines. */
function cells(text) {
  const src = String(text ?? "").replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/^\s*\n|\n\s*$/g, ""); // empty cells at the edges stay: their tabs are part of the table
  if (!src.trim()) return null;
  const count = (sep) => {
    const n = split(src, sep).slice(0, 30).map((r) => r.length);
    return n[0] > 1 && n.filter((x) => x === n[0]).length >= n.length * 0.6 ? n[0] : 0;
  };
  // a comma comes last: in German numbers it is part of the number
  const sep = ["\t", ";", "|"].find(count);
  if (sep) return split(src, sep).filter((r) => !r.every((c) => /^:?-{2,}:?$|^$/.test(c))).map((r) => (sep === "|" && r[0] === "" ? r.slice(1, r[r.length - 1] === "" ? -1 : undefined) : r));
  const colon = src.split("\n").filter((l) => l.trim()).map((l) => /^\s*(.*?)\s*[:=]\s*(\S.*?)\s*$/.exec(l));
  if (colon.every((m) => m && cellNumber(m[2]) !== null)) return colon.map((m) => [m[1], m[2]]);
  return count(",") ? split(src, ",") : null;
}

export function parseTable(text, { loc = "en" } = {}) {
  const grid = cells(text);
  if (!grid) return null;
  const all = grid.flat();
  const german = all.some((c) => /\d,\d{1,2}(?!\d)|\d\.\d{3},\d/.test(c));
  const english = all.some((c) => /\d\.\d{1,2}(?!\d)|\d,\d{3}\.\d/.test(c) && !isDate(c));
  const de = german === english ? loc === "de" : german;
  const val = (c) => cellNumber(c, de);
  // the first row holds names when a later row has a number where it has none, or when it is a row of years
  const body = grid.slice(1);
  const year = (c) => /^(19|20)\d\d$/.test(c);
  const head = grid.length > 1 && ((grid[0][0] === "" && body.every((r) => r[0] !== "")) || grid[0].slice(1).some((c, i) => c !== "" && val(c) === null && body.some((r) => val(r[i + 1]) !== null)) || (grid[0].length > 2 && grid[0].slice(1).every(year) && !body.some((r) => r.slice(1).every(year))));
  // a name without any value is a sum or a gap, as long as the other rows have values
  const rows = (head ? body : grid).map((r) => (r.length < 2 ? [r[0], null] : [r[0], ...r.slice(1).map(val)]));
  return normTable({ cols: head ? grid[0] : [], rows });
}

export function normTable(v) {
  if (typeof v === "string") return parseTable(v);
  if (Array.isArray(v)) v = { rows: v.map((r) => (Array.isArray(r) ? r : [r?.l, r?.v])) };
  if (!v || !Array.isArray(v.rows)) return null;
  const rows = v.rows.filter((r) => Array.isArray(r) && r.length > 1).slice(0, MAX_ROWS);
  const n = Math.min(MAX_COLS, Math.max(0, ...rows.map((r) => r.length)));
  if (n < 2 || !rows.some((r) => r.slice(1).some((x) => typeof x === "number" && Number.isFinite(x)))) return null;
  const cols = Array.isArray(v.cols) ? v.cols : [];
  return {
    cols: Array.from({ length: n }, (_, i) => String(cols[i] ?? "").slice(0, 80)),
    rows: rows.map((r) => Array.from({ length: n }, (_, i) => (i ? (r[i] !== null && r[i] !== "" && Number.isFinite(+r[i]) ? +r[i] : null) : String(r[0] ?? "").slice(0, 80)))),
  };
}

/** Text to edit a table with: tab-separated, as a spreadsheet copies it. */
export function tableText(tb, loc = "en") {
  if (!tb) return "";
  const num = (x) => (x === null ? "" : loc === "de" ? String(x).replace(".", ",") : String(x));
  return [...(tb.cols.some(Boolean) ? [tb.cols] : []), ...tb.rows.map((r) => [r[0], ...r.slice(1).map(num)])].map((r) => r.join("\t")).join("\n");
}

/** One value of a table for a text or a counter: last, first, change (percent from first to last), max, min, sum of a column. */
export function pickValue(tb, { pick = "last", col = 1 } = {}) {
  if (pick === "name") return tb.cols[col] || "";
  const rows = tb.rows.filter((r) => r[col] !== null && r[col] !== undefined);
  if (pick === "from" || pick === "to") return (pick === "from" ? tb.rows[0] : tb.rows[tb.rows.length - 1])?.[0] ?? "";
  if (!rows.length) return 0;
  const v = rows.map((r) => r[col]);
  const [a, b] = [v[0], v[v.length - 1]];
  if (pick === "first") return a;
  if (pick === "change") return a ? ((b - a) / Math.abs(a)) * 100 : 0;
  if (pick === "max") return v.reduce((x, y) => Math.max(x, y));
  if (pick === "min") return v.reduce((x, y) => Math.min(x, y));
  if (pick === "sum") return v.reduce((x, y) => x + y, 0);
  return b;
}

const MONTHS = { en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], de: ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."] };
/** A label as people read it: ISO dates in words of the language, everything else as it is. */
export function niceLabel(l, loc = "en", { year = true } = {}) {
  if (!isDate(l)) return l;
  const [y, m, d] = l.split("-").map(Number);
  const mon = (MONTHS[loc] || MONTHS.en)[m - 1] || "";
  if (!d) return year ? `${mon} ${y}` : mon;
  if (loc === "de") return `${d}. ${mon}${year ? ` ${y}` : ""}`;
  return `${mon} ${d}${year ? `, ${y}` : ""}`;
}

/** Axis labels from fine to coarse, each [{ i, s }]: dates by day, month, quarter start and year; other labels by halves. */
export function axisLevels(rows, loc = "en") {
  const n = rows.length;
  if (n > 1 && rows.every((r) => isDate(r[0]))) {
    const day = rows[0][0].length > 7;
    const mon = MONTHS[loc] || MONTHS.en;
    const starts = (key) => rows.map((r, i) => ({ i, r: r[0] })).filter((x, i) => i === 0 || key(x.r) !== key(rows[i - 1][0]));
    const y = (s) => s.slice(0, 4);
    const month = (list) => list.map((x, j) => ({ i: x.i, s: j === 0 || +x.r.slice(5, 7) === 1 ? `${mon[+x.r.slice(5, 7) - 1]} ${y(x.r)}` : mon[+x.r.slice(5, 7) - 1] }));
    // a level that starts within a month or a year begins with its first full one
    const full = (list, test) => (list.length > 2 && !test(list[0].r) ? list.slice(1) : list);
    const years = full(starts(y), (s) => s.slice(5, 7) === "01").map((x) => ({ i: x.i, s: y(x.r) }));
    return [
      ...(day ? [rows.map((r, i) => ({ i, s: niceLabel(r[0], loc, { year: false }) }))] : []),
      month(full(starts((s) => s.slice(0, 7)), (s) => !day || +s.slice(8) < 6)),
      month(full(starts((s) => y(s) + Math.floor((+s.slice(5, 7) - 1) / 3)), (s) => +s.slice(5, 7) % 3 === 1)),
      years,
      years.filter((x) => +x.s % 5 === 0),
    ].filter((l) => l.length);
  }
  const out = [];
  for (let k = 1; k < n || k === 1; k *= 2) out.push(rows.map((r, i) => ({ i, s: r[0] })).filter((x) => x.i % k === 0));
  return out;
}
