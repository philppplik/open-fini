// CSV / TSV for the Spreadsheet app: one sheet of values. Reading sniffs the separator (comma, semicolon, tab) and
// turns numbers, booleans, dates and "=formulas" into cells like typed input; writing exports the active sheet's
// computed values (dates in their display format, everything else raw). Pure; tests in tests/office/sheet-codecs.test.js.
//
// Public API: readDelimitedSheet(bytes, name) → workbook, writeDelimitedSheet(model, { calc, sep }) → Uint8Array
import { parseDelimited, toDelimited, sniffSeparator } from "../toolkit/clipboard.js";
import { newWorkbook, parseInput, activeSheet, usedRange } from "./model.js";
import { rcKey, isErr, toText } from "./formula.js";
import { decodeText, encodeText } from "../../core/text-encoding.js";
import { formatCode, isDateCode } from "./numfmt-code.js";

/** Digits that are an identifier, not an amount: as a number 01234 and a 20-digit code would come back changed. */
const isCode = (s) => /^\s*[+-]?0\d/.test(s) || (/^\s*[+-]?\d+\s*$/.test(s) && !Number.isSafeInteger(Number(s)));

/** `traits` receives how the file is written (separator, encoding, line ending), for saving it back the same way. */
export function readDelimitedSheet(bytes, name = "", traits = {}) {
  const { text, ...form } = decodeText(bytes); // Excel writes "CSV" in the old Windows encoding
  const sep = /\.tsv$/i.test(name) ? "\t" : sniffSeparator(text);
  Object.assign(traits, form, { sep });
  const rows = parseDelimited(text, sep);
  while (rows.length && rows[rows.length - 1].every((c) => c === "")) rows.pop();
  const wb = newWorkbook();
  const s = wb.sheets[0];
  s.name = (String(name).replace(/\.[^.]+$/, "").replace(/[[\]:*?/\\']/g, "").slice(0, 31) || "Sheet1").trim() || "Sheet1";
  rows.forEach((row, r) =>
    row.forEach((text, c) => {
      const p = parseInput(text);
      if (!p) return;
      const code = typeof p.v === "number" && !p.nf && isCode(text);
      const cell = p.f !== undefined ? { f: p.f } : { v: code ? text : p.v };
      if (p.nf) cell.s = { nf: p.nf };
      s.cells[rcKey(r, c)] = cell;
    }));
  return wb;
}

export function writeDelimitedSheet(model, { calc = null, sep = ",", sheetId = null, source = null } = {}) {
  sep = source?.sep || sep;
  const s = (sheetId && model.sheets.find((x) => x.id === sheetId)) || activeSheet(model);
  const used = usedRange(s);
  const rows = [];
  if (used) {
    for (let r = 0; r <= used.r1; r++) {
      const row = [];
      for (let c = 0; c <= used.c1; c++) {
        const k = rcKey(r, c);
        const cell = s.cells[k];
        let v = cell?.f !== undefined && calc ? calc.value(s.id, k) : cell?.v;
        if (isErr(v)) v = v.code;
        if (typeof v === "number" && cell?.s?.nf && isDateCode(cell.s.nf)) row.push(formatCode(v, cell.s.nf).text);
        else if (source && typeof v === "number" && /[%€$]/.test(cell?.s?.nf || "")) {
          // 50% and 3.00 € were read from the file like this: write them like this while nothing is rounded away
          const shown = formatCode(v, cell.s.nf).text;
          row.push(parseInput(shown)?.v === v ? shown : toText(v));
        }
        else row.push(toText(v ?? null));
      }
      rows.push(row);
    }
  }
  const text = rows.length ? `${toDelimited(rows, sep).replace(/\r\n/g, "\n")}\n` : "";
  return encodeText(text, source ? { ...source, eol: source.eol === "none" ? "crlf" : source.eol } : { eol: "crlf" });
}
