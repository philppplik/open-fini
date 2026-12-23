// Local notation of the Spreadsheet app (app/src/office/sheet/notation.js): what people read and type, against the
// canonical form in the model.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as N from "../../app/src/office/sheet/notation.js";
import { FUNCTIONS } from "../../app/src/office/sheet/functions.js";
import { formatCode } from "../../app/src/office/sheet/numfmt-code.js";
import { parseInput, inputCell, templateWorkbook, normalizeWorkbook } from "../../app/src/office/sheet/model.js";
import { createCalc } from "../../app/src/office/sheet/formula.js";
import { writeXlsx, readXlsx } from "../../app/src/office/sheet/xlsx.js";
import { writeOds, readOds } from "../../app/src/office/sheet/ods.js";

const de = N.notationFor("de-DE");
const en = N.notationFor("en-US");
const read = (text) => parseInput(N.inputToCanonical(text, de));

test("function names: every translation belongs to a function and none hides an English one", () => {
  const names = Object.values(de.functions);
  assert.equal(new Set(names).size, names.length);
  for (const [name, local] of Object.entries(de.functions)) {
    assert.ok(FUNCTIONS[name], name);
    assert.ok(!FUNCTIONS[local], local);
  }
});

test("typed numbers, dates and truth values are read the local way", () => {
  for (const [text, value] of [["3,5", 3.5], ["-3,5", -3.5], [",5", 0.5], ["1,500", 1.5], ["1.234,50", 1234.5], ["1.234", 1234], ["1.234.567", 1234567], ["1.234 €", 1234], ["1.234,50 €", 1234.5], ["50 %", 0.5], ["12,5 %", 0.125], ["1,5E3", 1500], ["12", 12], ["wahr", true], ["FALSCH", false], ["28.10.2026", 46323], ["28.10.26", 46323]]) assert.equal(read(text).v, value, text);
  for (const text of ["a, b", "1,2,3", "", ",", "31.02.26", "Müller"]) assert.equal(N.inputToCanonical(text, de), text, text);
  assert.deepEqual(read("'3,5"), { v: "3,5" });
  assert.equal(N.inputToCanonical("3,5", en), "3,5");
});

test("formulas: German names with semicolons, English ones stay accepted", () => {
  for (const [typed, stored, shown] of [
    ["=SUMME(1,5;A1)", "SUM(1.5,A1)", "=SUMME(1,5;A1)"],
    ["=wenn(A1>1,5;\"a,b\";FALSCH)", 'IF(A1>1.5,"a,b",FALSE)', '=WENN(A1>1,5;"a,b";FALSCH)'],
    ["=SVERWEIS(A1;'Blatt, 2'!B:C;2;0)", "VLOOKUP(A1,'Blatt, 2'!B:C,2,0)", "=SVERWEIS(A1;'Blatt, 2'!B:C;2;0)"],
    ["=SUM(A1:B2,5)", "SUM(A1:B2,5)", "=SUMME(A1:B2;5)"],
    ["=ROUND(2.5,1)", "ROUND(2.5,1)", "=RUNDEN(2,5;1)"],
    ["=SUM(1,2,3)", "SUM(1,2,3)", "=SUMME(1;2;3)"],
    ["=1,5+2,5", "1.5+2.5", "=1,5+2,5"],
    ["=WENNFEHLER(A1;#NV)", "IFERROR(A1,#N/A)", "=WENNFEHLER(A1;#NV)"],
    ['=TEXT(A1;"#.##0,00")', 'TEXT(A1,"[$-407]#,##0.00")', '=TEXT(A1;"#.##0,00")'],
    ['=TEXT(A1;"TT.MM.JJJJ")', 'TEXT(A1,"[$-407]dd.mm.yyyy")', '=TEXT(A1;"TT.MM.JJJJ")'],
  ]) {
    assert.equal(read(typed).f, stored, typed);
    assert.equal(N.editTextLocal({ f: stored }, de), shown, stored);
  }
});

test("what the editor shows always reads back as the same cell", () => {
  const cells = [{ v: 3.5 }, { v: 1234.567 }, { v: -0.001 }, { v: 1e21 }, { v: 1.5e-10 }, { v: 46323, s: { nf: "dd.mm.yyyy" } }, { v: 46323, s: { nf: "mm/dd/yyyy" } }, { v: 46323.5, s: { nf: "yyyy-mm-dd" } }, { v: 0.5, s: { nf: "hh:mm" } }, { v: 0.125, s: { nf: "0.0%" } }, { v: 0.07, s: { nf: "0%" } }, { v: 1 / 3, s: { nf: "0%" } }, { v: true }, { v: "3,5" }, { v: "3.5" }, { v: "1.234" }, { v: "WAHR" }, { v: "TRUE" }, { v: "28.10.2026" }, { v: "=x" }, { v: "'q" }, { v: "a, b" }, { f: "SUM(1.5,A1)" }, { f: 'TEXT(A1,"#,##0.00")' }, { f: 'TEXT(A1,"0")&", "&B1' }, { f: "SUM(A1:A3" }, { f: "IF(A1, 2.5 ,Data!$B$2)" }];
  for (const n of [en, de])
    for (const cell of cells) {
      const text = N.editTextLocal(cell, n);
      const back = parseInput(N.inputToCanonical(text, n));
      if (cell.f !== undefined) assert.equal(back.f, cell.f, `${n.id}: ${text}`);
      else assert.strictEqual(back.v, cell.v, `${n.id}: ${text}`);
    }
  assert.equal(N.editTextLocal(cells[5], de), "28.10.2026");
  assert.equal(N.editTextLocal(cells[9], de), "12,5%");
});

test("cells and format codes in German", () => {
  const show = (v, code) => formatCode(v, code, de).text;
  assert.equal(show(1234.5, "#,##0.00"), "1.234,50");
  assert.equal(show(-1234.5, '#,##0.00 "€"'), "-1.234,50 €");
  assert.equal(show(3.5, "General"), "3,5");
  assert.equal(show(12345, "0.00E+00"), "1,23E+04");
  assert.equal(show(46323, "dddd, d. mmmm yyyy"), "Mittwoch, 28. Oktober 2026");
  assert.equal(show(true, "General"), "WAHR");
  assert.equal(formatCode(1234.5, "[$-407]#,##0.00").text, "1.234,50");
  assert.equal(formatCode(1234.5, "#,##0.00").text, "1,234.50");
  for (const code of ["#,##0.00", '#,##0.00 "a.b,€"', "yyyy-mm-dd", "dddd, mmmm d, yyyy", "[h]:mm", "General", "0.00%", "[Red]-0.0;0", "hh:mm AM/PM"]) assert.equal(N.codeToCanonical(N.codeToLocal(code, de), de).toLowerCase(), code.toLowerCase(), code);
  assert.equal(N.codeToLocal("dd.mm.yyyy", de), "TT.MM.JJJJ");
});

test("a German workbook is stored like an English one, also in XLSX and ODS", () => {
  const make = (rows, n) => {
    let m = normalizeWorkbook(templateWorkbook("blank"));
    rows.forEach((text, i) => (m = inputCell(m, m.sheets[0].id, `A${i + 1}`, N.inputToCanonical(text, n))));
    return m;
  };
  const a = make(["3,5", "1.234,50", "=SUMME(A1:A2;1,5)", "=WENN(A1>3,4;WAHR;FALSCH)"], de);
  const b = make(["3.5", "1,234.50", "=SUM(A1:A2,1.5)", "=IF(A1>3.4,TRUE,FALSE)"], en);
  assert.deepEqual(a.sheets[0].cells, b.sheets[0].cells);
  const calc = createCalc(a);
  assert.equal(calc.get(a.sheets[0].id, 2, 0), 1239.5);
  for (const back of [readXlsx(writeXlsx(a, { calc }), {}), readOds(writeOds(a, { calc }), {})]) {
    const cells = back.sheets[0].cells;
    assert.equal(N.editTextLocal(cells.A1, de), "3,5");
    assert.equal(N.editTextLocal(cells.A3, de), "=SUMME(A1:A2;1,5)");
    assert.equal(N.editTextLocal(cells.A4, de), "=WENN(A1>3,4;WAHR;FALSCH)");
  }
});
