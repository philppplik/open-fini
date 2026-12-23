// A document with changed master items, opened by a program that has not used master pages yet (no import of
// master-ops.js here): the items follow their master from the first edit on.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { saveOfini, loadOfini } from "../../app/src/core/ofini.js";
import { createNode } from "../../app/src/core/nodes.js";

test("opening a file with changed master items loads what keeps them in step", async () => {
  const doc = new Doc({ pages: 1, studio: "layout" });
  const m = doc.addMaster("A");
  const item = doc.insert(createNode("rect", { w: 10, h: 10 }), m.root);
  const copy = doc.insert(createNode("rect", { w: 5, h: 10, fromMaster: { item: item.id, dx: 0, own: ["w"] } }), doc.pages[0].root);
  doc.set(doc.pages[0], { masterId: m.id, overridden: [item.id] });
  const back = await loadOfini(await saveOfini(doc));
  back.set(back.find(item.id), { w: 99, h: 44 });
  assert.deepEqual([back.find(copy.id).w, back.find(copy.id).h], [5, 44]);
});
