import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeText, mergeValue, mapOffset, align, RecentWrites, rebaseValue } from "../../app/src/collab/merge3.js";

const both = (b, x, y) => {
  const one = mergeText(b, x, y, true);
  assert.equal(mergeText(b, y, x, false), one, "both sides get the same text");
  return one;
};

test("align finds what stayed, also in random edits", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 300; round++) {
    const a = Array.from({ length: rnd(30) }, () => rnd(4));
    const b = a.flatMap((x) => (rnd(5) === 0 ? [] : rnd(5) === 0 ? [rnd(4), x] : [x]));
    let last = -1;
    align(a, b).forEach((j, i) => {
      if (j < 0) return;
      assert.ok(j > last);
      assert.equal(b[j], a[i]);
      last = j;
    });
  }
  assert.deepEqual([...align([..."quick fox"], [..."quick red fox"])], [0, 1, 2, 3, 4, 5, 10, 11, 12]);
});

test("text: both people's words stay, deletions count, both sides agree", () => {
  assert.equal(both("The quick fox", "The quick fox A1", "B2 The quick fox"), "B2 The quick fox A1");
  assert.equal(both("The quick fox", "The fox", "The quick fox runs"), "The fox runs");
  assert.equal(both("ab", "aXb", "aYb"), "aXYb");
  assert.equal(both("", "one", "two"), "onetwo");
  assert.equal(both("a", "a 🙂", "🎉 a"), "🎉 a 🙂");
  assert.equal(mergeText("<p>Hi</p>", "<p><b>Hi</b></p>", "<p>Hi you</p>", true), "<p><b>Hi</b> you</p>");
});

test("rich text: words of one side, formatting of the other", () => {
  const story = (...paras) => ({ paragraphs: paras.map((runs) => ({ runs })) });
  const base = story([{ text: "The quick fox" }]);
  const mine = story([{ text: "The " }, { text: "quick", attrs: { fontWeight: 700 } }, { text: " fox" }]);
  const theirs = story([{ text: "The quick fox" }], [{ text: "runs" }]);
  assert.deepEqual(mergeValue(base, mine, theirs), story([{ text: "The " }, { text: "quick", attrs: { fontWeight: 700 } }, { text: " fox" }], [{ text: "runs" }]));
  const block = (runs, props) => ({ z: "a1", b: { type: "paragraph", style: "Normal", ...(props ? { props } : {}), runs } });
  assert.deepEqual(mergeValue(block([{ text: "one" }]), block([{ text: "one two" }]), block([{ text: "one" }], { align: "center" })), block([{ text: "one two" }], { align: "center" }));
  const empty = mergeValue(story([]), story([{ text: "a" }]), story([{ text: "b" }]), { mineFirst: true });
  assert.deepEqual(empty, story([{ text: "ab" }]));
});

test("text with spans keeps the spans on their characters", () => {
  const el = (text, spans) => ({ id: "e", type: "text", text, ...(spans ? { spans } : {}) });
  assert.deepEqual(mergeValue(el("quick fox", [{ start: 0, end: 5, bold: true }]), el("quick fox!", [{ start: 0, end: 5, bold: true }]), el("A quick fox", [{ start: 2, end: 7, bold: true }])), el("A quick fox!", [{ start: 2, end: 7, bold: true }]));
});

test("objects merge field by field, lists by id, single values take theirs", () => {
  assert.deepEqual(mergeValue({ x: 1, w: 5, fill: "red" }, { x: 2, w: 5, fill: "blue" }, { x: 1, w: 9, fill: "teal" }), { x: 2, w: 9, fill: "teal" });
  const n = (id, v = 0) => ({ id, v });
  assert.deepEqual(mergeValue([n("a"), n("b"), n("c")], [n("a", 1), n("c"), n("d")], [n("a"), n("b"), n("c", 2), n("e")], { mineFirst: true }), [n("a", 1), n("c", 2), n("d"), n("e")]);
  assert.deepEqual(mergeValue({ type: "a", x: 1 }, { type: "b", x: 2 }, { type: "a", x: 1, y: 3 }), { type: "a", x: 1, y: 3 });
});

test("a caret stays behind its character", () => {
  assert.equal(mapOffset("The fox", "B1 The fox", 7), 10);
  assert.equal(mapOffset("The fox", "The red fox", 3), 3);
  assert.equal(mapOffset("abc", "", 2), 0);
});

test("recent writes: only what the other person did not know goes on top", () => {
  const r = new RecentWrites();
  const v = (text) => ({ text });
  r.note("k", v("fox"), v("fox a"), true);
  r.note("k", v("fox a"), v("fox ab"), true);
  const at = { since: Date.now() - 4000, mineFirst: false };
  assert.deepEqual(r.resolve("k", v("X fox"), at), v("X fox ab")); // knew nothing
  assert.deepEqual(r.resolve("k", v("X fox a"), at), v("X fox ab")); // knew the first letter
  assert.equal(r.resolve("k", v("X fox ab"), at), undefined); // knew all
  assert.equal(r.resolve("k", v("fox a"), at), undefined); // took my last letter away
  assert.equal(r.resolve("k", v("X fox"), { ...at, since: Date.now() + 1 }), undefined); // long ago
});

test("undo of a step on a value others changed since", () => {
  const run = (text) => ({ type: "p", runs: [{ text }] });
  assert.deepEqual(rebaseValue(run("BB fox AA"), run("fox AA"), run("fox")), run("BB fox"));
  assert.deepEqual(rebaseValue(run("BB fox"), run("fox"), run("fox AA")), run("BB fox AA"), "and redo");
  assert.deepEqual(rebaseValue({ x: 5, c: "red" }, { x: 1, c: "red" }, { x: 1, c: "blue" }), { x: 5, c: "blue" });
  assert.equal(rebaseValue({ x: 1 }, { x: 1 }, null), null, "what I made goes again");
  assert.deepEqual(rebaseValue({ x: 2 }, { x: 1 }, null), { x: 2 }, "unless somebody worked on it");
});
