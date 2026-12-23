import { test } from "node:test";
import assert from "node:assert/strict";
import { exportOffice, importOffice } from "../../app/src/engine/office/index.js";
import { createDocument, createTable, para, paragraphs, paraText } from "../../app/src/engine/office/model.js";
import { commentsForFile, threadsFromFile } from "../../app/src/engine/office/comments.js";
import { readZip, text as zipText } from "../../app/src/engine/office/zip.js";
import { parseXml } from "../../app/src/engine/office/xml.js";
import sheetApp from "../../app/src/office/sheet/app.js";
import slidesApp from "../../app/src/office/slides/app.js";
import { newWorkbook, setCells } from "../../app/src/office/sheet/model.js";
import { createDeck, addElement } from "../../app/src/office/slides/model.js";

const T = Date.UTC(2026, 11, 1, 9, 30, 0);
const msg = (author, text, k = 0) => ({ author, ts: T + k * 60000, text });
const plain = (c) => ({ author: c.author, ts: c.ts, text: c.text, resolved: !!c.resolved, replies: (c.replies || []).map(({ author, ts, text }) => ({ author, ts, text })) });

const textDoc = () => {
  const doc = createDocument();
  const table = createTable(2, 2);
  table.rows[1].cells[0].blocks = [para("In a cell")];
  doc.blocks = [para([{ text: "The quick " }, { text: "brown", b: true }, { text: " fox & friends" }]), table, para([{ text: "See " }, { text: "the link", link: "https://example.com/" }, { text: " here" }]), para("")];
  return doc;
};
const at = (path, from, to, quote) => ({ kind: "text", path: JSON.stringify(path), from, to, ...(quote ? { quote } : {}) });
const textComments = () => [
  { anchor: at([0], 4, 15, "quick brown"), ...msg("Ana <1>", "Which fox?\nSecond line"), replies: [msg("Ben", "The red one", 1), msg("Ana <1>", "Fine & good", 2)] },
  { anchor: at([0], 10, 15, "brown"), ...msg("Ben", "Overlaps the first", 3), resolved: true },
  { anchor: at([1, 1, 0, 0], 5, 9, "cell"), ...msg("Ana <1>", "About the cell", 4) },
  { anchor: at([2], 6, 10, "e li"), ...msg("Cleo", "Inside a link", 5) },
  { anchor: at([3], 0, 0), ...msg("Cleo", "A point in an empty paragraph", 6) },
];

for (const format of ["docx", "odt"]) {
  test(`${format}: comments, replies and the resolved state keep their place in the text`, () => {
    const doc = textDoc();
    const comments = textComments();
    const out = exportOffice(doc, format, { comments });
    const back = importOffice(`a.${format}`, out.bytes);
    assert.deepEqual(back.comments.map(plain), comments.map(plain));
    assert.deepEqual(back.comments.map((c) => c.anchor), comments.map((c) => c.anchor));
    const texts = (d) => [...paragraphs(d)].map((p) => paraText(p.para));
    assert.deepEqual(texts(back.doc), texts(doc), "the text is unchanged");
    assert.doesNotMatch(JSON.stringify(back.doc.blocks), /[\uFDD0-\uFDD2]/);
  });

  test(`${format}: a document without comments is written without comment parts`, () => {
    const { entries } = readZip(exportOffice(textDoc(), format).bytes);
    assert.ok(!Object.keys(entries).some((n) => /comments/.test(n)));
    assert.doesNotMatch(zipText(entries, format === "docx" ? "word/document.xml" : "content.xml"), /omment|annotation/);
  });
}

test("docx: Word finds the parts of the comments", () => {
  const { entries } = readZip(exportOffice(textDoc(), "docx", { comments: textComments() }).bytes);
  const types = zipText(entries, "[Content_Types].xml");
  const rels = zipText(entries, "word/_rels/document.xml.rels");
  for (const part of ["comments", "commentsExtended"]) {
    assert.ok(entries[`word/${part}.xml`]);
    assert.match(types, new RegExp(`/word/${part}\\.xml`));
    assert.match(rels, new RegExp(`Target="${part}\\.xml"`));
  }
  const body = zipText(entries, "word/document.xml");
  const ids = (re) => [...body.matchAll(re)].map((m) => m[1]).sort((a, b) => a - b);
  const all = [...zipText(entries, "word/comments.xml").matchAll(/<w:comment w:id="(\d+)"/g)].map((m) => m[1]);
  assert.equal(all.length, 7);
  for (const el of ["commentRangeStart", "commentRangeEnd", "commentReference"]) assert.deepEqual(ids(new RegExp(`<w:${el} w:id="(\\d+)"`, "g")), all);
});

test("docx: a range over several paragraphs starts in the first, a bare reference is a point", async () => {
  const { writeZip } = await import("../../app/src/engine/office/zip.js");
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const r = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const ref = (n) => `<w:r><w:commentReference w:id="${n}"/></w:r>`;
  const doc = `<w:document ${W}><w:body><w:p>${r("One ")}<w:commentRangeStart w:id="3"/>${r("two")}</w:p><w:p>${r("three")}<w:commentRangeEnd w:id="3"/>${ref(3)}</w:p><w:p>${r("four")}${ref(8)}</w:p></w:body></w:document>`;
  const com = (n, t) => `<w:comment w:id="${n}" w:author="Ana" w:date="2026-12-01T09:30:00Z"><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:comment>`;
  const bytes = writeZip([
    ["[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ["_rels/.rels", '<Relationships><Relationship Id="r1" Type="x/officeDocument" Target="word/document.xml"/></Relationships>'],
    ["word/document.xml", doc],
    ["word/comments.xml", `<w:comments ${W}>${com(3, "Long")}${com(8, "Point")}</w:comments>`],
  ]);
  const { comments } = importOffice("a.docx", bytes);
  assert.deepEqual(comments.map((c) => c.anchor), [at([0], 4, 7, "two"), at([2], 4, 4)]);
});

test("formats without comments say so", () => {
  for (const id of ["rtf", "md", "txt", "html"]) {
    const out = exportOffice(textDoc(), id, { comments: textComments() });
    assert.ok(out.notes.some((n) => /Comments/.test(n)), id);
    assert.doesNotMatch(new TextDecoder().decode(out.bytes), /[\uFDD0-\uFDD2]/);
  }
});

const book = () => {
  let m = newWorkbook({ sheets: ["Data", "More & more"] });
  m = setCells(m, m.sheets[0].id, { B3: { v: 5 }, A1: { v: "Name" } });
  return m;
};
const cell = (m, i, ref) => ({ kind: "item", item: `cell:${m.sheets[i].id}!${ref}`, quote: `${m.sheets[i].name}!${ref}` });

test("xlsx: cell comments with replies and resolved state, also on empty cells and next to charts", async () => {
  const m = book();
  m.sheets[0].charts = [{ id: "c1", type: "column", range: "A1:B3", r: 5, c: 1, w: 300, h: 200, title: "" }];
  const comments = [
    { anchor: cell(m, 0, "B3"), ...msg("Ana", "Why 5?"), replies: [msg("Ben", "Counted < twice", 1)] },
    { anchor: cell(m, 1, "D9"), ...msg("Ben", "Empty cell", 2), resolved: true },
  ];
  const out = await sheetApp.save(m, "xlsx", { comments });
  const { entries } = readZip(out.bytes);
  const sheet = zipText(entries, "xl/worksheets/sheet1.xml");
  assert.ok(sheet.indexOf("<drawing ") < sheet.indexOf("<legacyDrawing "), "schema order");
  for (const n of Object.keys(entries).filter((x) => /omment|person|vml/i.test(x))) assert.ok(zipText(entries, "[Content_Types].xml").includes(`/${n}`), n);
  const back = await sheetApp.open(out.bytes, "a.xlsx");
  assert.deepEqual(back.comments.map(plain), comments.map(plain));
  assert.deepEqual(back.comments.map((c) => c.anchor), comments.map((c) => ({ ...c.anchor, item: c.anchor.item.replace(/:.*!/, `:${back.model.sheets.find((s) => c.anchor.quote.startsWith(s.name)).id}!`) })));
  assert.equal(back.model.sheets[0].charts.length, 1);
});

test("xlsx: a note without a thread is read, without the repeated author name", async () => {
  const m = book();
  const { bytes } = await sheetApp.save(m, "xlsx", { comments: [{ anchor: cell(m, 0, "A1"), ...msg("Ana", "Old note") }] });
  const { writeZip } = await import("../../app/src/engine/office/zip.js");
  const { entries } = readZip(bytes);
  const dec = (n) => zipText(entries, n);
  const files = Object.keys(entries).filter((n) => !/threaded|persons/.test(n)).map((n) => [n, n === "xl/comments1.xml" ? dec(n).replace(/<author>[^<]*/, "<author>Ana") : entries[n]]);
  const back = await sheetApp.open(writeZip(files), "a.xlsx");
  assert.deepEqual(back.comments.map((c) => [c.author, c.text]), [["Ana", "Old note"]]);
});

test("ods: cell comments, replies become part of the text, values stay", async () => {
  const m = book();
  const comments = [{ anchor: cell(m, 0, "A1"), ...msg("Ana", "Line 1\nLine 2"), replies: [msg("Ben", "Yes", 1)] }, { anchor: cell(m, 1, "D9"), ...msg("Ben", "Empty cell", 2) }];
  const out = await sheetApp.save(m, "ods", { comments });
  assert.ok(out.notes.some((n) => /Replies/.test(n)));
  const back = await sheetApp.open(out.bytes, "a.ods");
  assert.deepEqual(back.comments.map((c) => [c.anchor.quote, c.author, c.ts, c.text]), [["Data!A1", "Ana", T, "Line 1\nLine 2\nBen: Yes"], ["More & more!D9", "Ben", T + 120000, "Empty cell"]]);
  assert.equal(back.model.sheets[0].cells.A1.v, "Name");
  assert.equal(back.model.sheets[1].cells.D9?.v, undefined);
});

for (const format of ["pptx", "odp"]) {
  test(`${format}: comments find their slide and their object again`, async () => {
    let deck = createDeck({ template: "blank", title: "Deck" });
    const { addSlide } = await import("../../app/src/office/slides/model.js");
    const added = addSlide(deck, {});
    deck = added.deck || added;
    const s = deck.slides[1];
    deck = addElement(deck, s.id, { id: "box", type: "text", x: 100, y: 120, w: 300, h: 90, text: "Look here" });
    deck = deck.deck || deck;
    const comments = [
      { anchor: { kind: "item", item: `obj:${s.id}/box` }, ...msg("Ana", "Bigger, please"), replies: [msg("Ben", "Done", 1)] },
      { anchor: { kind: "item", item: `slide:${deck.slides[0].id}` }, ...msg("Ben", "Good start", 2) },
    ];
    const out = await slidesApp.save(deck, format, { comments });
    const back = await slidesApp.open(out.bytes, `a.${format}`);
    const by = (t) => back.comments.find((c) => c.text === t);
    assert.deepEqual(plain(by("Bigger, please")), plain(comments[0]));
    assert.deepEqual(plain(by("Good start")), plain(comments[1]));
    const [, slide, obj] = /^obj:(.+)\/(.+)$/.exec(by("Bigger, please").anchor.item);
    assert.equal(slide, back.model.slides[1].id);
    assert.equal(back.model.slides[1].elements.find((e) => e.id === obj).text, "Look here");
    assert.equal(by("Good start").anchor.item, `slide:${back.model.slides[0].id}`);
  });
}

test("odp keeps the resolved state, pptx says that it cannot", async () => {
  const deck = createDeck({ template: "blank" });
  const comments = [{ anchor: { kind: "item", item: `slide:${deck.slides[0].id}` }, ...msg("Ana", "Done"), resolved: true }];
  const odp = await slidesApp.save(deck, "odp", { comments });
  assert.equal((await slidesApp.open(odp.bytes, "a.odp")).comments[0].resolved, true);
  assert.ok((await slidesApp.save(deck, "pptx", { comments })).notes.some((n) => /Resolved/.test(n)));
});

test("threads and file comments convert both ways; deleted messages stay out", () => {
  const threads = threadsFromFile(textComments());
  assert.equal(threads.length, 5);
  assert.equal(threads[0].messages.length, 3);
  assert.equal(threads[0].author, threads[2].author, "one person has one id");
  assert.notEqual(threads[0].author, threads[1].author);
  assert.deepEqual(commentsForFile(threads).map(plain), textComments().map(plain));
  assert.deepEqual(threadsFromFile(textComments()), threads, "stable ids");
  threads[0].messages[1] = { ...threads[0].messages[1], deleted: true, text: "" };
  assert.equal(commentsForFile(threads)[0].replies.length, 1);
  assert.ok(parseXml("<a/>"));
});

test("pptx: current PowerPoint comments are read, on their shape and with their replies", async () => {
  const { readPptxComments } = await import("../../app/src/office/slides/comments.js");
  const parts = {
    "ppt/authors.xml": '<p188:authorLst xmlns:p188="x"><p188:author id="{A}" name="Ana"/><p188:author id="{B}" name="Ben"/></p188:authorLst>',
    "s1": '<p:sld xmlns:p="p" xmlns:a="a"><p:sp><p:nvSpPr><p:cNvPr id="4"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="952500" y="1143000"/></a:xfrm></p:spPr></p:sp></p:sld>',
    "c1": '<p188:cmLst xmlns:p188="x" xmlns:ac="y" xmlns:a="a"><p188:cm id="{1}" authorId="{A}" status="resolved" created="2026-12-01T09:30:00.123"><ac:deMkLst><ac:spMk id="4"/></ac:deMkLst><p188:replyLst><p188:reply id="{2}" authorId="{B}" created="2026-12-01T09:31:00"><p188:txBody><a:p><a:r><a:t>Yes</a:t></a:r></a:p></p188:txBody></p188:reply></p188:replyLst><p188:txBody><a:p><a:r><a:t>Modern</a:t></a:r></a:p></p188:txBody></p188:cm></p188:cmLst>',
  };
  const deck = { slides: [{ id: "s", elements: [{ id: "e", x: 100, y: 120, w: 50, h: 50, text: "Box" }] }] };
  const [c] = readPptxComments({ deck, slidePaths: ["s1"], relsOf: () => ({ r1: { type: "http://schemas.microsoft.com/office/2018/10/relationships/comments", path: "c1" } }), xml: (p) => (parts[p] ? parseXml(parts[p]) : null) });
  assert.deepEqual([c.author, c.text, c.resolved, c.anchor.item, c.replies[0].author, c.replies[0].text], ["Ana", "Modern", true, "obj:s/e", "Ben", "Yes"]);
});
