// Different headers and footers on the first page and on even pages (Document app), through every format.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/engine/office/model.js";
import { importOffice, exportOffice } from "../../app/src/engine/office/index.js";
import { layoutPages } from "../../app/src/engine/office/pdf.js";
import { readZip } from "../../app/src/engine/office/zip.js";

const page = { type: "field", field: "page" };
const right = (runs) => M.para(runs, "Normal", { props: { align: "right" } });
const base = (extra = {}) => M.normalizeDoc({
  ...M.createDocument(),
  header: [M.para("Odd")],
  footer: [right([{ text: "Page ", b: true }, page])],
  blocks: [M.para("one"), { type: "pageBreak" }, M.para("two"), { type: "pageBreak" }, M.para("three")],
  ...extra,
});
const texts = (d) => Object.fromEntries(M.HF_KEYS.map((k) => [k, d[k]?.map(M.paraText).join("|")]));

test("each page takes its own header, and an empty first page stays empty", () => {
  const d = base({ headerFirst: [], headerEven: [M.para("Even")], footerEven: [M.para("E")] });
  assert.deepEqual([1, 2, 3, 4].map((n) => M.headerFor(d, "header", n).map(M.paraText).join()), ["", "Even", "Odd", "Even"]);
  assert.deepEqual(d.footerFirst, [], "pairs are complete");
  const on = layoutPages(d).map((p) => p.items.filter((i) => i.t === "text").map((i) => i.runs.map((r) => r.text).join("")));
  assert.deepEqual(on, [["one"], ["two", "Even", "E"], ["three", "Odd", "Page 3"]]);
  assert.equal("headerFirst" in base(), false);
});

for (const fmt of ["docx", "odt", "rtf"]) {
  test(`${fmt} keeps them`, () => {
    for (const extra of [{}, { headerFirst: [], footerFirst: [] }, { headerFirst: [M.para("First")], footerFirst: [] }, { headerEven: [M.para("Even")], footerEven: [M.para("E")] }, { headerFirst: [], footerFirst: [M.para("F")], headerEven: [], footerEven: [M.para("E")], header: [] }]) {
      const d = base(extra);
      const { doc } = importOffice(`x.${fmt}`, exportOffice(d, fmt).bytes);
      assert.deepEqual(texts(doc), texts(d), JSON.stringify(Object.keys(extra)));
      assert.equal(doc.footer[0].props.align, "right");
      assert.equal(doc.footer[0].runs[0].b, true);
    }
  });
}

test("in Word files the first section names the headers, so every section shows them", () => {
  const d = base({ headerFirst: [], blocks: [M.para("a"), { type: "sectionBreak", columns: 2, start: "page" }, M.para("b"), { type: "sectionBreak", columns: 1, start: "page" }, M.para("c")] });
  const bytes = exportOffice(d, "docx").bytes;
  const xml = new TextDecoder().decode(readZip(bytes).entries["word/document.xml"]);
  const sects = xml.match(/<w:sectPr>.*?<\/w:sectPr>/g);
  assert.deepEqual(sects.map((s) => [(s.match(/headerReference/g) || []).length, s.includes("titlePg")]), [[2, true], [0, false], [0, false]]);
  assert.deepEqual(texts(importOffice("x.docx", bytes).doc), texts(d));
});
