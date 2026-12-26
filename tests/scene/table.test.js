import test from "node:test";
import assert from "node:assert/strict";
import { parseTable, normTable, tableText, pickValue, axisLevels, niceLabel, cellNumber } from "../../app/src/scene/table.js";
import { formatValue, NUMBER_FORMATS } from "../../app/src/scene/numfmt.js";

const NB = "\u00a0";

test("numbers in English and German formats", () => {
  const f = (v, o) => formatValue(v, o).replaceAll(NB, " ");
  assert.equal(f(1234.5, { fmt: "eur", loc: "de" }), "1.234,50 €");
  assert.equal(f(1234.5, { fmt: "eur" }), "€1,234.50");
  assert.equal(f(-1234.5, { fmt: "usd" }), "−$1,234.50");
  assert.equal(f(1234.5, { fmt: "chf" }), "CHF 1,234.50");
  assert.equal(f(12.34, { fmt: "pct", loc: "de", sign: true }), "+12,3 %");
  assert.equal(f(12.34, { fmt: "pct" }), "12.3%");
  assert.equal(f(-0.01, { fmt: "pct", sign: true }), "0.0%", "a rounded zero has no sign");
  assert.equal(f(3.4e9, { fmt: "eurshort", loc: "de" }), "3,4 Mrd. €");
  assert.equal(f(3.4e9, { fmt: "usdshort" }), "$3.4B");
  assert.equal(f(400000, { fmt: "short", scale: 2e6 }), "0.4M", "the unit can be fixed");
  assert.equal(f(1234567, {}), "1,234,567");
  for (const fmt of NUMBER_FORMATS) assert.ok(formatValue(1, { fmt }));
});

test("cells: both ways to write numbers, currencies, minus in brackets, dates stay text", () => {
  assert.equal(cellNumber("1.234,5"), 1234.5);
  assert.equal(cellNumber("1,234.5"), 1234.5);
  assert.equal(cellNumber("1.234", true), 1234);
  assert.equal(cellNumber("1.234"), 1.234);
  assert.equal(cellNumber("1,234"), 1234);
  assert.equal(cellNumber("1,234", true), 1.234);
  assert.equal(cellNumber("(12.5 %)"), -12.5);
  assert.equal(cellNumber("−3,2 €", true), -3.2);
  assert.equal(cellNumber("2026-01-31"), null);
  assert.equal(cellNumber("Q1"), null);
  assert.equal(cellNumber(""), null);
});

test("tables from pasted cells, CSV and simple lines", () => {
  const excel = parseTable("Monat\tFonds A\tIndex\nJan\t100,0\t100\nFeb\t1.103,2\t\n");
  assert.deepEqual(excel, { cols: ["Monat", "Fonds A", "Index"], rows: [["Jan", 100, 100], ["Feb", 1103.2, null]] });
  assert.deepEqual(parseTable('Name,Value\n"A, B",12.5\nC,"1,200.0"').rows, [["A, B", 12.5], ["C", 1200]]);
  assert.deepEqual(parseTable("Mo: 3\nDi: 4,5").rows, [["Mo", 3], ["Di", 4.5]]);
  assert.deepEqual(parseTable("Region;2024;2025\nNord;1.200;1.300", { loc: "de" }), { cols: ["Region", "2024", "2025"], rows: [["Nord", 1200, 1300]] });
  assert.deepEqual(parseTable("| A | B |\n|---|---|\n| x | 2 |").rows, [["x", 2]]);
  assert.deepEqual(parseTable("2026-01-02,10\n2026-01-05,12"), { cols: ["", ""], rows: [["2026-01-02", 10], ["2026-01-05", 12]] });
  for (const bad of ["", "hello", "a;b\nc;d", null, 5, {}]) assert.equal(normTable(bad), null);
  assert.deepEqual(parseTable(tableText(excel, "de")), excel, "what the editor shows can be read again");
});

test("single values of a table feed texts and counters", () => {
  const tb = { cols: ["", "A"], rows: [["Jan", 100], ["Feb", 80], ["Mar", 125]] };
  assert.deepEqual(["last", "first", "change", "max", "min", "sum", "name", "from", "to"].map((pick) => pickValue(tb, { pick })), [125, 100, 25, 125, 80, 305, "A", "Jan", "Mar"]);
  assert.equal(pickValue({ cols: ["", ""], rows: [["a", null]] }, {}), 0);
});

test("axis labels of dates by day, month and year", () => {
  assert.equal(niceLabel("2026-03-05", "de"), "5. März 2026");
  assert.equal(niceLabel("2026-03-05"), "Mar 5, 2026");
  assert.equal(niceLabel("Q1"), "Q1");
  const rows = Array.from({ length: 30 }, (_, i) => [`${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, i]);
  const levels = axisLevels(rows, "de");
  assert.equal(levels[0][0].s, "Jan. 2023");
  assert.deepEqual(levels[2].map((x) => x.s), ["2023", "2024", "2025"]);
  assert.equal(axisLevels([["a", 1]]).length, 1);
});

test("cells copied with an empty corner keep their first row as names", () => {
  assert.deepEqual(parseTable("\t2025\nRent\t920"), { cols: ["", "2025"], rows: [["Rent", 920]] });
  assert.deepEqual(parseTable("\n\tA\tB\nx\t1\t2\n").cols, ["", "A", "B"]);
  assert.deepEqual(parseTable("\tEuro\nPay\t3200\nRent\t-965\nLeft\t").rows[2], ["Left", null], "an empty value in the last row is a sum");
  assert.deepEqual(parseTable("Pay\t3200\nRent\t-965\nLeft").rows[2], ["Left", null]);
  const tb = { cols: ["", "2025", "2026"], rows: [["Rent", 920, null], ["Power", 1.5, -2]] };
  assert.deepEqual(parseTable(tableText(tb)), tb);
});
