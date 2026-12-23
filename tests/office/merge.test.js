// Mail merge (engine/office/merge.js): fields in the text, one letter per record, fields in Word, OpenDocument and RTF.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/engine/office/model.js";
import * as G from "../../app/src/engine/office/merge.js";
import { importOffice, exportOffice } from "../../app/src/engine/office/index.js";
import { exportPdfs, layoutPages } from "../../app/src/engine/office/pdf.js";
import { readZip } from "../../app/src/engine/office/zip.js";

const names = ["Title", "First name", "Name", "Street", "City"];
const letter = (extra = {}) => M.normalizeDoc({
  ...M.createDocument(),
  mergeFields: names,
  header: [M.para("For «Name»")],
  footer: [M.para([{ text: "Page " }, { type: "field", field: "page" }])],
  blocks: [
    M.para([{ text: "«First name» «Name»", b: true }, { type: "break" }, { text: "«Street»" }, { type: "break" }, { text: "«City»" }]),
    M.para("«Street»"),
    M.para([{ text: "Dear «Ti" }, { text: "tle» «Name», «hello» there", i: true }]),
    ...(extra.blocks || []),
  ],
  footnotes: extra.footnotes || {},
});
const table = G.tableFrom([["Title", "First name", "Name", "", "Street", "City", "name"], ["Dr.", "Ada", "Lovelace", "", "Main 1", "01234 Town", "x"], ["", "", "", "", "", "", ""], ["", "Bo", "Li", "", "", "City", ""]]);
const lines = (d) => d.blocks.map(M.paraText);

test("the first row names the columns; empty rows and columns are left out, names are unique", () => {
  assert.deepEqual(table.headers, ["Title", "First name", "Name", "Street", "City", "name 2"]);
  assert.equal(table.records.length, 2);
  assert.equal(table.records[0][4], "01234 Town");
});

test("fields are filled in with their formatting; lines with only empty fields disappear", () => {
  const [a, b] = table.records.map((r) => G.mergeDoc(letter(), table.headers, r));
  assert.deepEqual(lines(a), ["Ada Lovelace\nMain 1\n01234 Town", "Main 1", "Dear Dr. Lovelace, «hello» there"]);
  assert.deepEqual(lines(b), ["Bo Li\nCity", "Dear Li, «hello» there"]);
  assert.equal(a.blocks[0].runs[0].b, true);
  assert.equal(M.paraText(b.header[0]), "For Li");
  assert.equal("mergeFields" in a, false);
  assert.deepEqual(G.fieldsIn(letter()).sort(), [...names].sort());
});

test("line breaks in a value, names in Word's spelling, table cells and tracked changes", () => {
  const cell = M.createTable(1, 1);
  cell.rows[0].cells[0].blocks = [M.para("«Street»")];
  const d = M.normalizeDoc({ ...M.createDocument(), mergeFields: ["First_Name", "Street"], blocks: [M.para([{ text: "«First_Name»" }, { text: " gone", del: "A" }]), cell] });
  const r = G.mergeDoc(d, ["First Name", "Street"], ["A\nB", ""]);
  assert.equal(M.paraText(r.blocks[0]), "A\nB");
  assert.equal(r.blocks[1].rows[0].cells[0].blocks.length, 1);
});

test("all letters in one document: new pages, own footnotes, lists and numbers", () => {
  const extra = { blocks: [M.para([{ text: "Note" }, { type: "footnote", id: "f1" }]), M.para("one", "List", { list: { kind: "number", level: 0, id: "L" } }), M.para([{ text: "Figure " }, { type: "field", field: "seq", seq: "Figure" }], "Caption")], footnotes: { f1: [M.para("About «Name»")] } };
  const d = G.combineDocs(table.records.map((r) => G.mergeDoc(letter(extra), table.headers, r)));
  assert.equal(d.blocks.filter((b) => b.type === "pageBreak").length, 1);
  assert.deepEqual(Object.values(d.footnotes).map((l) => M.paraText(l[0])), ["About Lovelace", "About Li"]);
  assert.equal(new Set(d.blocks.filter((b) => b.list).map((b) => b.list.id)).size, 2);
  assert.equal(lines({ blocks: d.blocks.filter((b) => b.style === "Caption") }).join(), "Figure 1,Figure 1");
  assert.equal(layoutPages(d).length, 2);
});

test("one PDF: page numbers and headers start again with each letter", () => {
  const docs = table.records.map((r) => G.mergeDoc(letter(), table.headers, r));
  const pdf = new TextDecoder("latin1").decode(exportPdfs(docs));
  assert.equal((pdf.match(/\/Type\s*\/Page\b/g) || []).length, 2);
});

for (const fmt of ["docx", "odt", "rtf"]) {
  test(`${fmt} stores real merge fields and reads them back`, () => {
    const d = letter();
    const bytes = exportOffice(d, fmt).bytes;
    const raw = fmt === "rtf" ? new TextDecoder().decode(bytes) : new TextDecoder().decode(readZip(bytes).entries[fmt === "docx" ? "word/document.xml" : "content.xml"]);
    assert.match(raw, { docx: /MERGEFIELD "First name"/, odt: /text:column-name="First name"/, rtf: /MERGEFIELD "First name"/ }[fmt]);
    const { doc } = importOffice(`x.${fmt}`, bytes);
    assert.deepEqual(lines(doc), lines(d));
    assert.equal(doc.blocks[0].runs[0].b, true);
    assert.equal(M.paraText(doc.header[0]), "For «Name»");
    assert.ok(G.matchField(doc.mergeFields, "Name") >= 0 && !doc.mergeFields.includes("hello"));
  });
}

test("the assistant checks the fields and refuses to create letters with missing data", async () => {
  const { officeDesignTools } = await import("../../app/src/vibe/tools/office-design.js");
  const { Doc } = await import("../../app/src/core/doc.js");
  const { OfficeProject } = await import("../../app/src/core/office.js");
  const doc = new Doc({ name: "x", studio: "office", width: 10, height: 10, pages: 1 });
  doc.office = new OfficeProject(M.normalizeDoc({ ...M.createDocument(), mergeFields: ["Old"], blocks: [M.para("Dear «name», «Old»")] }), "document");
  const run = (a) => officeDesignTools({ doc, docs: [doc] }).find((x) => x.name === "office_mail_merge").run(a);
  const rows = [{ Name: "Ada" }, { Name: "", City: "Rome" }];
  assert.deepEqual(await run({ action: "check", rows }), { columns: ["Name", "City"], letters: 2, fields: ["name", "Old"], missingInData: ["Old"], emptyValues: { name: 1 } });
  await assert.rejects(async () => run({ action: "create", rows }), /Not in the data: Old/);
  await assert.rejects(async () => run({ action: "check" }), /Open spreadsheets: none/);
});

test("300 letters are quick", () => {
  const start = performance.now();
  const docs = Array.from({ length: 300 }, () => G.mergeDoc(letter(), table.headers, table.records[0]));
  assert.ok(exportPdfs(docs).length > 1000);
  assert.ok(performance.now() - start < 20000);
});
