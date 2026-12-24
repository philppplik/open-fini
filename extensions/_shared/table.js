// Text tables (CSV and friends) for extensions; the reader is the one of the app.
import { detectDelimiter, parseDelimited } from "../../app/src/engine/layout/data-merge.js";

export const delimiterOf = (text) => detectDelimiter(text);
export const readTable = (text, delimiter = "auto") => parseDelimited(text, { delimiter });

/** Rows as delimited text; fields that need it are quoted. */
export const writeTable = (rows, delimiter = ",") => rows.map((r) => r.map((c) => {
  const s = c === null || c === undefined ? "" : String(c);
  return s.includes(delimiter) || /["\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(delimiter)).join("\n");
