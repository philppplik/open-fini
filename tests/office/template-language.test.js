// Office templates in German (app/src/office/template-language.js) and fields in HTML files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { localizeTemplate } from "../../app/src/office/template-language.js";
import { templateModel } from "../../app/src/ui/office/dialogs.js";
import { templateWorkbook } from "../../app/src/office/sheet/model.js";
import { createDeck } from "../../app/src/office/slides/model.js";
import { templateBoard } from "../../app/src/office/board/model.js";
import { createCalc } from "../../app/src/office/sheet/formula.js";
import * as M from "../../app/src/engine/office/model.js";
import { readHtml, writeHtml } from "../../app/src/engine/office/html.js";
import { SHEET_APP as sheetManifest } from "../../app/src/office/sheet/manifest.js";
import { SLIDES_APP as slidesManifest } from "../../app/src/office/slides/manifest.js";
import { BOARD_APP as boardManifest } from "../../app/src/office/board/manifest.js";

/** Every text a person reads: strings under the text keys, line by line. */
function lines(model) {
  const out = [];
  const walk = (v, key) => {
    if (typeof v === "string") ["text", "v", "title", "rows", "categories"].includes(key) && out.push(...v.split("\n").map((x) => x.trim()));
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object" && !ArrayBuffer.isView(v)) for (const [k, x] of Object.entries(v)) if (!["styles", "theme", "master", "media", "meta"].includes(k)) walk(x, k);
  };
  walk(model, "");
  return out.filter((x) => /[A-Za-z]{2}/.test(x));
}
// words that are the same in both languages
const SAME = new Set(["Memo", "Name", "Details", "Budget", "Workshop", "SD", "Hosting", "Trends", "Team", "Definition", "Start"]);
const NUMBERS = /^([ABQ]\d?|Q\d|\d[\d.,-]*|email@example\.com.*)$/;

test("every line of every template has a German text", async () => {
  const models = [
    ...["letter", "report", "invoice", "memo", "meeting", "resume", "newsletter", "proposal", "paper", "flyer"].map((id) => [id, templateModel(id, "A4", "portrait")]),
    ...sheetManifest.templates.map((x) => [x.id, templateWorkbook(x.id)]),
    ...slidesManifest.templates.map((x) => [x.id, createDeck({ template: x.id })]),
    ...boardManifest.templates.map((x) => [x.id, templateBoard(x.id)]),
  ];
  const left = [];
  for (const [id, model] of models) {
    const before = lines(model);
    const after = lines(await localizeTemplate(model, "de"));
    assert.equal(after.length, before.length, id);
    before.forEach((x, i) => x === after[i] && !SAME.has(x) && !NUMBERS.test(x) && left.push(`${id}: ${x}`));
  }
  assert.deepEqual(left, []);
});

test("a localized workbook calculates the same; English stays untouched", async () => {
  const m = templateWorkbook("invoice-table");
  assert.equal(await localizeTemplate(m, "en"), m);
  const de = await localizeTemplate(m, "de");
  assert.ok(JSON.stringify(de).includes("dd.mm.yyyy"));
  const values = (wb) => {
    const calc = createCalc(wb);
    return Object.entries(wb.sheets[0].cells).filter(([, c]) => c.f).map(([k]) => calc.get(wb.sheets[0].id, Number(/\d+/.exec(k)[0]) - 1, k.charCodeAt(0) - 65));
  };
  assert.deepEqual(values(de), values(m));
});

test("page number and date fields survive an HTML file", () => {
  const doc = M.createDocument();
  doc.blocks = [M.para([{ text: "Page " }, { type: "field", field: "page" }, { text: " of " }, { type: "field", field: "pages" }, { text: ", " }, { type: "field", field: "date" }])];
  const res = readHtml(writeHtml(doc));
  const runs = (res.doc || res).blocks[0].runs;
  assert.deepEqual(runs.filter((r) => r.type === "field").map((r) => r.field), ["page", "pages", "date"]);
  assert.equal(runs.map((r) => r.text || "#").join(""), "Page # of #, #");
});
