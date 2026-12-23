import { test } from "node:test";
import assert from "node:assert/strict";
import { anchorLabel, describeAnchor, itemAnchor, sortByPlace } from "../../app/src/office/comment-places.js";
import { newWorkbook, setCells, shiftAxis } from "../../app/src/office/sheet/model.js";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject, commitOffice } from "../../app/src/core/office.js";
import { CommentsHost } from "../../app/src/ui/collab/comments-host.js";
import { moveCellComments } from "../../app/src/ui/collab/office-anchors.js";
import * as M from "../../app/src/engine/office/model.js";

const book = () => {
  const m = newWorkbook({ sheets: ["Data", "More"] });
  return setCells(m, m.sheets[0].id, { B3: { v: 5 }, C1: { f: "B3*2" } });
};
const deck = { slides: [{ id: "a", elements: [{ id: "t", ph: "title", type: "text", text: "Hello" }] }, { id: "b", elements: [{ id: "x", type: "shape", text: "" }] }] };
const words = { slide: (n) => `Slide ${n}` };

test("comments are listed in reading order, those without a place last", () => {
  const m = book();
  const th = (item, ts = 1) => ({ anchor: { kind: "item", item }, ts });
  const [a, b] = m.sheets.map((s) => s.id);
  const list = [th("cell:gone!A1"), th(`cell:${b}!A1`), th(`cell:${a}!A10`), th(`cell:${a}!B2`), th(`cell:${a}!A2`)];
  assert.deepEqual(sortByPlace(list, m).map((x) => x.anchor.item), [`cell:${a}!A2`, `cell:${a}!B2`, `cell:${a}!A10`, `cell:${b}!A1`, "cell:gone!A1"]);
  const text = (path, from) => ({ anchor: { kind: "text", path: JSON.stringify(path), from }, ts: 1 });
  assert.deepEqual(sortByPlace([text([2], 0), text([1, 0, 1, 0], 3), text([1, 0, 0, 0], 9), text([0], 4)], {}).map((x) => x.anchor.path), ["[0]", "[1,0,0,0]", "[1,0,1,0]", "[2]"]);
});

test("labels name the place as it is now", () => {
  const m = book();
  const a = itemAnchor(m, { cell: "data!b3" });
  assert.equal(anchorLabel(a, m, words), "Data!B3");
  assert.equal(anchorLabel({ kind: "item", item: "obj:a/t" }, deck, words), "Slide 1 · Hello");
  assert.equal(anchorLabel({ kind: "item", item: "obj:a/gone" }, deck, words), null);
});

test("the assistant sees values and texts, and gets a plain message for places that do not exist", () => {
  const m = book();
  assert.deepEqual(describeAnchor(itemAnchor(m, { cell: "C1" }), m, () => 10), { exists: true, sheet: "Data", cell: "C1", formula: "B3*2", value: 10 });
  assert.equal(describeAnchor(itemAnchor(deck, { slide: 1, element: "t" }), deck).element.text, "Hello");
  assert.equal(describeAnchor({ item: "slide:gone" }, deck).exists, false);
  assert.throws(() => itemAnchor(m, { cell: "Nope!A1" }), /no cell/);
  assert.throws(() => itemAnchor(deck, { slide: 9 }), /no slide/);
  assert.throws(() => itemAnchor(deck, { slide: 1, element: "x" }), /no element/);
});

const hostFor = (model, kind) => {
  const doc = new Doc({ name: "x", studio: "office", width: 10, height: 10, pages: 1 });
  doc.office = new OfficeProject(model, kind);
  const app = { prefs: {}, emit() {}, on() {} };
  const host = new CommentsHost(app);
  app.comments = host;
  host.threads(doc);
  return { doc, host, app };
};

test("undo and redo of inserted rows take cell comments along, also comments written in between", () => {
  const m = book();
  const { doc, host, app } = hostFor(m, "sheet");
  const sid = m.sheets[0].id;
  const add = (cell) => host.addThread(doc, itemAnchor(doc.office.model, { cell }), cell);
  add("B3");
  add("B1");
  commitOffice(doc, "Insert Rows", shiftAxis(doc.office.model, sid, "row", 1, 2));
  moveCellComments(app, doc, { sid, axis: "row", at: 1, n: 2 });
  const cells = () => doc.comments.map((th) => th.anchor.item.split("!")[1]);
  assert.deepEqual(cells(), ["B5", "B1"]);
  add("C9");
  doc.undo();
  assert.deepEqual(cells(), ["B3", "B1", "C7"]);
  doc.redo();
  assert.deepEqual(cells(), ["B5", "B1", "C9"]);
});

test("undo of a deleted paragraph puts its comment back on the exact words", () => {
  const model = { ...M.createDocument(), blocks: [M.para("One"), M.para("the word the word"), M.para("Three")] };
  const { doc, host } = hostFor(model, "document");
  const anchor = { kind: "text", path: "[1]", from: 9, to: 17, quote: "the word" };
  host.addThread(doc, anchor, "This one");
  commitOffice(doc, "Delete", { ...model, blocks: [model.blocks[0], model.blocks[2]] });
  assert.equal(doc.comments[0].anchor.to - doc.comments[0].anchor.from, 0);
  doc.undo();
  assert.deepEqual(doc.comments[0].anchor, anchor);
});

test("without a room, comments that came with a file can be deleted", async () => {
  const { threadsFromFile } = await import("../../app/src/engine/office/comments.js");
  const { doc, host } = hostFor(book(), "sheet");
  doc.comments.push(...threadsFromFile([{ anchor: { kind: "doc" }, author: "Ana", ts: 1, text: "Hi" }]));
  assert.equal(host.commentOp(doc, { op: "drop", threadId: doc.comments[0].id }), true);
  assert.equal(doc.comments.length, 0);
});
