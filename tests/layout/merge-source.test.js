// The list of a data merge: saved with the document, checked against its placeholders, previewed without changing it.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { createNode } from "../../app/src/core/nodes.js";
import { storyFromPlain, plainText } from "../../app/src/engine/layout/text-model.js";
import { sourceOf, setSource, clearSource, usedFields, checkMerge, showRecord, recordAt } from "../../app/src/engine/layout/merge-source.js";

const CSV = "Vorname;Firma;Ort\nAda;Alpha;Bonn\nBen;;Wien\n;;\n";
function setup(...texts) {
  const doc = new Doc({ name: "Karten", width: 400, height: 300, studio: "layout" });
  for (const text of texts) {
    const storyId = doc.createStory(storyFromPlain(text));
    doc.insert(createNode("text", { name: "Text", storyId, w: 200, h: 50, mode: "frame" }), doc.pages[0].root, 0);
  }
  doc.history.clear();
  return doc;
}

test("fields are found in every text, in groups and on master pages", () => {
  const doc = setup("Hallo <<Vorname>>", "<<Ort>> und <<vorname>>");
  const g = createNode("group", { name: "G" });
  doc.insert(g, doc.pages[0].root, 0);
  doc.insert(createNode("text", { name: "T", storyId: doc.createStory(storyFromPlain("<<Firma>>")), w: 10, h: 10 }), g, 0);
  const m = doc.addMaster("A");
  doc.insert(createNode("text", { name: "T", storyId: doc.createStory(storyFromPlain("<<Kopf>>")), w: 10, h: 10 }), m.root, 0);
  assert.deepEqual(usedFields(doc).map((x) => x.toLowerCase()).sort(), ["firma", "kopf", "ort", "vorname"]);
});

test("the list is one undo step and is still there after saving and opening", () => {
  const doc = setup("<<Vorname>>");
  setSource(doc, { name: "gaeste.csv", text: CSV });
  assert.equal(sourceOf(doc).rows.length, 2, "empty rows do not count");
  sourceOf(doc).index = 1;
  const again = Doc.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())));
  assert.deepEqual(sourceOf(again), sourceOf(doc));
  assert.deepEqual(recordAt(sourceOf(again), 1), { Vorname: "Ben", Firma: "", Ort: "Wien" });
  doc.undo();
  assert.equal(sourceOf(doc), null);
  doc.redo();
  clearSource(doc);
  assert.equal(sourceOf(doc), null);
  assert.throws(() => setSource(doc, { text: "Name;Ort" }), /at least one row/);
});

test("the check names unknown fields, what was meant, and records with gaps", () => {
  const doc = setup("<<VORNAME>> <<Frima>> <<Telefon>> <<Firma>>");
  setSource(doc, { name: "l", text: CSV });
  const c = checkMerge(doc);
  assert.deepEqual(c.unknown, [{ field: "Frima", meant: "Firma" }, { field: "Telefon", meant: null }]);
  assert.deepEqual(c.empty, [{ record: 1, fields: ["Firma"] }]);
  const d2 = setup("<<Vor name>> <<Firm>>");
  setSource(d2, { name: "l", text: CSV });
  assert.deepEqual(checkMerge(d2).unknown, [{ field: "Vor name", meant: "Vorname" }, { field: "Firm", meant: "Firma" }]);
});

test("a preview shows the record and leaves the document alone", () => {
  const doc = setup("Hallo <<Vorname>>");
  setSource(doc, { name: "l", text: CSV });
  const before = JSON.stringify({ ...doc.toJSON(), modifiedAt: 0 });
  const steps = doc.history.entries.length;
  const story = Object.values(doc.stories)[0].story;
  let ended = 0;
  showRecord(doc, 1, () => ended++);
  assert.equal(plainText(doc.mergeView.story(story)), "Hallo Ben");
  assert.equal(doc.mergeView.story(story), doc.mergeView.story(story), "the same result each time, for the layout cache");
  assert.equal(JSON.stringify({ ...doc.toJSON(), modifiedAt: 0 }), before);
  assert.equal(doc.history.entries.length, steps);
  doc.mergeView.off();
  assert.equal(doc.mergeView, null);
  assert.equal(ended, 1);
});
