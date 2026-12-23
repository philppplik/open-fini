import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/engine/office/model.js";
import { mapCellAnchor, mapTextAnchor } from "../../app/src/collab/office-follow.js";

const doc = (...texts) => ({ ...M.createDocument(), blocks: texts.map((t) => M.para(t)) });
const at = (path, from, to, quote) => ({ kind: "text", path: JSON.stringify(path), from, to, quote });
const read = (d, a) => M.paraText(M.getBlock(d, JSON.parse(a.path))).slice(a.from, a.to);
const pos = (i, offset) => ({ path: [i], offset });
const unwrap = (r) => r.doc || r;

test("a comment stays on its words while the text around it changes", () => {
  const d = doc("Intro", "The quick brown fox", "End");
  const a = at([1], 4, 9, "quick");
  const steps = {
    before: M.insertText(d, pos(1, 0), "Look: "),
    "directly before": M.insertText(d, pos(1, 4), "very "),
    after: M.insertText(d, pos(1, 9), "est"),
    "in another paragraph": M.insertText(d, pos(0, 5), " text"),
    "split before": M.splitParagraph(d, pos(1, 4)),
    "split above": M.splitParagraph(d, pos(0, 2)),
    joined: M.joinBackward(d, [1]),
    "deleted before": M.deleteRange(d, pos(0, 2), pos(1, 4)),
    "blocks above": { ...d, blocks: [M.createTable(2, 2), M.para("x"), ...d.blocks] },
    formatted: M.formatRange(d, pos(1, 2), pos(1, 12), { b: true }),
  };
  for (const [name, r] of Object.entries(steps)) {
    const next = unwrap(r);
    assert.equal(read(next, mapTextAnchor(d, next, a)), "quick", name);
  }
});

test("edits inside the commented text widen or narrow it", () => {
  const d = doc("The quick brown fox");
  const a = at([0], 4, 15, "quick brown");
  const ins = unwrap(M.insertText(d, pos(0, 9), " dark"));
  assert.equal(read(ins, mapTextAnchor(d, ins, a)), "quick dark brown");
  const del = unwrap(M.deleteRange(d, pos(0, 0), pos(0, 10)));
  assert.equal(read(del, mapTextAnchor(d, del, a)), "brown");
});

test("deleted text leaves a point; pasted elsewhere in the changed part it is found again", () => {
  const d = doc("One quick step", "Two");
  const a = at([0], 4, 9, "quick");
  const cut = unwrap(M.deleteRange(d, pos(0, 4), pos(0, 10)));
  const p = mapTextAnchor(d, cut, a);
  assert.deepEqual([p.path, p.from, p.to, p.quote], ["[0]", 4, 4, "quick"]);
  const back = unwrap(M.insertText(cut, pos(0, 0), "quick "));
  assert.equal(read(back, mapTextAnchor(cut, back, p)), "quick");
});

test("paragraphs that swap places take their comments along", () => {
  const d = doc("Alpha", "Beta", "Gamma");
  const next = { ...d, blocks: [d.blocks[1], d.blocks[0], d.blocks[2]] };
  assert.equal(mapTextAnchor(d, next, at([0], 0, 5, "Alpha")).path, "[1]");
});

test("nothing changed: the same anchor object", () => {
  const d = doc("Alpha", "Beta");
  const a = at([0], 0, 5, "Alpha");
  assert.equal(mapTextAnchor(d, d, a), a);
  assert.equal(mapTextAnchor(d, unwrap(M.insertText(d, pos(1, 0), "x")), a), a);
});

test("cell comments follow inserted, deleted and moved cells", () => {
  const a = { kind: "item", item: "cell:s1!C5", quote: "S!C5" };
  const item = (move) => mapCellAnchor(a, { sid: "s1", ...move }).item;
  assert.equal(item({ axis: "row", at: 2, n: 3 }), "cell:s1!C8");
  assert.equal(item({ axis: "row", at: 5, n: 3 }), "cell:s1!C5");
  assert.equal(item({ axis: "col", at: 0, n: 25 }), "cell:s1!AB5");
  assert.equal(item({ axis: "row", at: 0, n: -2 }), "cell:s1!C3");
  assert.equal(item({ axis: "row", at: 3, n: -4 }), "cell:s1!C4", "its row was deleted: the row that took its place");
  assert.equal(item({ range: { r0: 4, c0: 2, r1: 6, c1: 3 }, to: { sid: "s2", r: 0, c: 0 } }), "cell:s2!A1");
  assert.equal(mapCellAnchor(a, { sid: "s2", axis: "row", at: 0, n: 1 }), a);
});
