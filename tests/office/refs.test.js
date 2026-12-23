// Captions and cross-references of the Document app (engine/office/refs.js) and their way through every file format.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/engine/office/model.js";
import * as R from "../../app/src/engine/office/refs.js";
import { importOffice, exportOffice, writeHtml, readHtml } from "../../app/src/engine/office/index.js";
import { exportPdf, documentPages } from "../../app/src/engine/office/pdf.js";
import { readZip, writeZip } from "../../app/src/engine/office/zip.js";
import { trackDiff } from "../../app/src/engine/office/track.js";

const ref = (to, show) => ({ type: "field", field: "ref", to, show });
const cap = (label, text, bm) => ({ ...R.captionPara(label, text), bm });
const sample = () => M.normalizeDoc({
  ...M.createDocument(),
  blocks: [
    { ...M.heading(1, "Method"), bm: "h1" },
    M.para([{ text: "See " }, ref("f2", "label"), { text: ", " }, ref("f2", "number"), { text: ", " }, ref("f2", "text"), { text: ", " }, ref("f2", "full"), { text: " and " }, ref("h1", "text"), { text: "; step " }, ref("s2", "number"), { text: "." }]),
    cap("Figure", "First picture", "f1"),
    cap("Table", "Numbers", "t1"),
    cap("Figure", "Second picture", "f2"),
    M.para("Mix", "Normal", { list: { kind: "number", level: 0, id: "l" } }),
    M.para("Bake", "Normal", { list: { kind: "number", level: 0, id: "l" }, bm: "s2" }),
    M.para(""),
  ],
});
const SHOWN = "See Figure 2, 2, Second picture, Figure 2: Second picture and Method; step 2.";

test("every label counts for itself and references follow edits", () => {
  let d = sample();
  assert.equal(R.shownText(d, [1]), SHOWN);
  assert.equal(R.shownText(d, [3]), "Table 1: Numbers");
  assert.deepEqual(R.refTargets(d).map((t) => t.label), ["Method", "Figure 1", "Table 1", "Figure 2", "1", "2"]);
  // a new caption in front renumbers both, a changed heading changes its references
  d = R.insertCaption(d, [0], "Figure", "New").doc;
  assert.match(R.shownText(d, [2]), /^See Figure 3, 3, Second picture/);
  d = M.insertText(d, { path: [0], offset: 6 }, "s").doc;
  assert.match(R.shownText(d, [2]), /and Methods;/);
  // a deleted target says so, in the text and in the export notes
  const gone = { ...d, blocks: d.blocks.filter((b) => b.bm !== "f2") };
  assert.match(R.shownText(gone, [2]), /^See \[\?\]/);
  assert.match(exportOffice(gone, "docx").notes.join(" "), /4 cross-references point/);
});

test("the bookmark stays with its text when paragraphs are split, joined, pasted and tracked", () => {
  const d = M.normalizeDoc({ ...M.createDocument(), blocks: [M.para(""), { ...M.heading(1, "Title here"), bm: "h" }, M.para("Text")] });
  const bms = (x) => x.blocks.map((b) => b.bm || "");
  assert.deepEqual(bms(M.splitParagraph(d, { path: [1], offset: 0 }).doc), ["", "", "h", ""]);
  assert.deepEqual(bms(M.splitParagraph(d, { path: [1], offset: 5 }).doc), ["", "h", "", ""]);
  assert.deepEqual(bms(M.joinBackward(d, [1]).doc), ["h", ""]);
  assert.deepEqual(bms(M.joinBackward(d, [2]).doc), ["", "h"]);
  assert.deepEqual(bms(M.insertText(d, { path: [1], offset: 0 }, "a\nb").doc), ["", "", "h", ""]);
  assert.deepEqual(bms(M.insertText(d, { path: [1], offset: 3 }, "a\nb").doc), ["", "h", "", ""]);
  assert.deepEqual(bms(M.deleteRange(d, { path: [1], offset: 0 }, { path: [2], offset: 0 }).doc), ["", ""]);
  assert.deepEqual(bms(trackDiff(d, M.insertText(d, { path: [1], offset: 3 }, "x").doc, "A")), ["", "h", ""]);
  // copied text loses the id, cut text keeps it; ids stay unique
  assert.equal(R.pasteMarks(d, [d.blocks[1]]).blocks[0].bm, undefined);
  const cut = M.deleteRange(d, { path: [1], offset: 0 }, { path: [1], offset: 10 }).doc;
  const p = R.pasteMarks(cut, [d.blocks[1]]);
  assert.equal(p.blocks[0].bm, "h");
  assert.equal(p.doc.blocks[1].bm, undefined);
  assert.deepEqual(bms(M.normalizeDoc({ ...d, blocks: [d.blocks[1], d.blocks[1]] })), ["h", ""]);
});

test("captions go below pictures, above tables and into the cell of a picture", () => {
  const media = { m: { mime: "image/png", bytes: new Uint8Array([1]) } };
  const pic = M.para([{ type: "image", media: "m", width: 10, height: 10 }]);
  const t = M.createTable(1, 1);
  t.rows[0].cells[0].blocks = [pic];
  const d = M.normalizeDoc({ ...M.createDocument(), media, blocks: [pic, M.para("x"), M.createTable(2, 2), M.para("x"), t, M.para("")] });
  let r = R.insertCaption(d, [0], "Figure", "A");
  assert.deepEqual([r.doc.blocks[0].props.keepWithNext, r.doc.blocks[1].style, r.pos], [true, "Caption", { path: [1], offset: 11 }]);
  r = R.insertCaption(d, [2, 1, 0, 0], "Table", "B");
  assert.deepEqual([r.doc.blocks[2].style, r.doc.blocks[2].props.keepWithNext, r.doc.blocks[3].type], ["Caption", true, "table"]);
  r = R.insertCaption(d, [4, 0, 0, 0], "Figure", "C");
  assert.deepEqual([r.pos.path, R.shownText(r.doc, r.pos.path)], [[4, 0, 0, 1], "Figure 1: C"]);
});

for (const fmt of ["docx", "odt"]) {
  test(`${fmt} keeps captions and references as fields`, () => {
    const d = sample();
    d.blocks[1].runs.push({ text: " Page " }, ref("t1", "page"), ref("h1", "page"));
    d.footnotes.a = [M.para([{ text: "cf. " }, ref("t1", "label")])];
    d.blocks[1].runs.push({ type: "footnote", id: "a" });
    const { doc, report } = importOffice(`x.${fmt}`, exportOffice(d, fmt).bytes);
    const shows = (p) => p.runs.filter((r) => r.field === "ref").map((r) => r.show);
    assert.deepEqual(shows(doc.blocks[1]), ["label", "number", "text", "full", "text", "number", "page", "page"]);
    assert.ok(R.shownText(doc, [1]).startsWith(SHOWN), R.shownText(doc, [1]));
    assert.equal(R.shownText(doc, [3]), "Table 1: Numbers");
    assert.equal(doc.blocks[3].style, "Caption");
    assert.deepEqual(R.brokenRefs(doc), []);
    assert.deepEqual(shows(Object.values(doc.footnotes)[0][0]), ["label"]);
    assert.equal(doc.blocks[2].bm, undefined, "only targets keep a bookmark");
    assert.match(report.by("kept").join(" "), /9 cross-references/);
  });
}

test("Word references to anything else keep their stored text", () => {
  const { entries } = readZip(exportOffice(sample(), "docx").bytes);
  const fld = (instr, text) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const xml = new TextDecoder().decode(entries["word/document.xml"]).replace("<w:body>", `<w:body><w:p><w:r><w:t>The </w:t></w:r><w:bookmarkStart w:id="90" w:name="word"/><w:r><w:t>word</w:t></w:r><w:bookmarkEnd w:id="90"/><w:r><w:t> here</w:t></w:r></w:p><w:p>${fld("REF word \\h", "word")}${fld("REF gone", "old")}${fld("PAGEREF word", "7")}${fld("SEQ Fig \\r 5", "5")}<w:fldSimple w:instr="SEQ Plate"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>`);
  const { doc, report } = importOffice("x.docx", writeZip(Object.entries({ ...entries, "word/document.xml": xml })));
  assert.deepEqual(doc.blocks[1].runs, [{ text: "wordold", b: true }, { type: "field", field: "ref", to: doc.blocks[0].bm, show: "page" }, { text: "5", b: true }, { type: "field", field: "seq", seq: "Plate" }]);
  assert.match(report.by("flattened").join(" "), /plain text/);
});

test("other formats and PDF get the text, with real page numbers", () => {
  const d = sample();
  for (const f of ["txt", "md", "rtf", "html"]) assert.match(importOffice(`x.${f}`, exportOffice(d, f).bytes).doc.blocks.map(M.paraText).join("\n"), /See Figure 2, 2, Second picture/, f);
  const long = M.normalizeDoc({ ...d, blocks: [{ type: "toc", levels: 2, title: "Contents" }, M.para([{ text: "Page " }, ref("z", "page")]), M.heading(1, "Start"), { type: "pageBreak" }, M.para("x"), { type: "pageBreak" }, { ...M.heading(1, "Zed"), bm: "z" }] });
  const p = documentPages(long);
  assert.deepEqual([p.blocks.get(2), p.blocks.get(6)], [1, 3]);
  const pdf = new TextDecoder("latin1").decode(exportPdf(long));
  assert.ok(pdf.startsWith("%PDF"));
});

test("the clipboard keeps fields and bookmark ids", () => {
  const d = sample();
  const index = R.refIndex(d);
  const back = readHtml(writeHtml(d, { fragment: true, seqs: [1, 1, 2], refText: (r) => R.refText(r, index) })).doc;
  assert.equal(R.shownText(back, [1]), SHOWN);
});

test("the assistant captions, lists targets and refers in one undo step each", async () => {
  const { officeDesignTools } = await import("../../app/src/vibe/tools/office-design.js");
  const { officeTools } = await import("../../app/src/vibe/tools/office.js");
  const { Doc } = await import("../../app/src/core/doc.js");
  const { OfficeProject } = await import("../../app/src/core/office.js");
  const doc = new Doc({ name: "x", studio: "office", width: 10, height: 10, pages: 1 });
  doc.office = new OfficeProject(M.normalizeDoc({ ...M.createDocument(), blocks: [M.heading(1, "Intro"), M.para("Look at now"), M.createTable(1, 2), M.para("")] }), "document");
  const app = { doc };
  const run = (n, a = {}) => [...officeDesignTools(app), ...officeTools(app)].find((x) => x.name === n).run(a);
  assert.deepEqual(await run("office_insert_caption", { index: 2, text: "Sizes" }), { at: 2, caption: "Table 1: Sizes" });
  assert.deepEqual((await run("office_insert_reference")).targets.map((x) => x.index), [0, 2]);
  assert.deepEqual(await run("office_insert_reference", { index: 1, target: 2, after: "Look at " }), { paragraph: "Look at Table 1now" });
  assert.equal((await run("office_read_document")).blocks[1].text, "Look at Table 1now");
  await assert.rejects(async () => run("office_insert_reference", { index: 1, target: 1 }), /Possible targets: 0 “Intro”/);
  await assert.rejects(async () => run("office_insert_reference", { index: 1, target: 0, show: "label" }), /text, page/);
  doc.undo();
  assert.equal(M.paraText(doc.office.model.blocks[1]), "Look at now");
});
