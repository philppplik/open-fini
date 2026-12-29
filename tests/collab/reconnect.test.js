import { test } from "node:test";
import assert from "node:assert/strict";
import { compareBack, sameLines } from "../../app/src/collab/reconnect.js";

const pic = (o) => new Map(Object.entries(o).map(([id, f]) => [id, new Map(Object.entries(f).map(([k, v]) => [k, k === "#live" ? v : JSON.stringify(v)]))]));
const run = (base, mine, theirs, final, touched) => compareBack({ base: pic(base), mine: pic(mine), theirs: pic(theirs), final: pic(final), touched: new Set(touched) });

test("different places, and different fields of one place, merge without loss", () => {
  const r = run({ a: { x: 1, c: "red" }, b: { x: 1 } }, { a: { x: 2, c: "red" }, b: { x: 1 }, n: { x: 0 } }, { a: { x: 1, c: "blue" }, b: { x: 3 } }, { a: { x: 2, c: "blue" }, b: { x: 3 }, n: { x: 0 } });
  assert.deepEqual(r, { mine: ["a", "n"], theirs: ["a", "b"], dropped: { mine: [], theirs: [] } });
});

test("the same value changed by both: the missing side is named", () => {
  assert.deepEqual(run({ a: { c: "red" } }, { a: { c: "blue" } }, { a: { c: "green" } }, { a: { c: "green" } }).dropped, { mine: ["a"], theirs: [] });
  assert.deepEqual(run({ a: { c: "red" } }, { a: { c: "blue" } }, { a: { c: "green" } }, { a: { c: "blue" } }).dropped, { mine: [], theirs: ["a"] });
  assert.deepEqual(run({ a: { c: "red" } }, { a: { c: "blue" } }, { a: { c: "blue" } }, { a: { c: "blue" } }).dropped, { mine: [], theirs: [] });
});

test("text of both in the result is no loss; inside a record each field counts", () => {
  assert.deepEqual(run({ a: { t: "one" } }, { a: { t: "one A" } }, { a: { t: "B one" } }, { a: { t: "B one A" } }).dropped, { mine: [], theirs: [] });
  const r = run({ a: { v: { x: 1, t: "one" } } }, { a: { v: { x: 2, t: "one A" } } }, { a: { v: { x: 3, t: "B one" } } }, { a: { v: { x: 3, t: "B one A" } } });
  assert.deepEqual(r.dropped, { mine: ["a"], theirs: [] });
});

test("deleted by one, changed by the other", () => {
  const gone = { "#live": "0" };
  assert.deepEqual(run({ a: { c: 1 } }, { a: { c: 2 } }, {}, {}).dropped, { mine: ["a"], theirs: [] });
  assert.deepEqual(run({ a: { c: 1 } }, { a: gone }, { a: { c: 2 } }, { a: gone }).dropped, { mine: [], theirs: ["a"] });
  assert.deepEqual(run({ a: { c: 1 } }, { a: gone }, { a: { c: 2 } }, { a: { c: 2 } }).dropped, { mine: [], theirs: [] });
  assert.deepEqual(run({ a: { c: 1 } }, {}, {}, {}).dropped, { mine: [], theirs: [] });
});

test("what was written before the loss was noticed counts as mine", () => {
  assert.deepEqual(run({ a: { c: "blue" } }, { a: { c: "blue" } }, { a: { c: "green" } }, { a: { c: "green" } }).dropped, { mine: [], theirs: [] });
  assert.deepEqual(run({ a: { c: "blue" } }, { a: { c: "blue" } }, { a: { c: "green" } }, { a: { c: "green" } }, ["a"]).dropped, { mine: ["a"], theirs: [] });
});

test("both replaced the same line of a text", () => {
  const base = "a\nb\nc\n";
  assert.ok(sameLines(base, "a\nx\nc\n", "a\ny\nc\n"));
  assert.ok(!sameLines(base, "x\nb\nc\n", "a\nb\ny\n"), "different lines");
  assert.ok(!sameLines(base, "a\nx\nb\nc\n", "a\ny\nb\nc\n"), "two new lines");
  assert.ok(!sameLines(base, "a\nx\nc\n", "a\nx\nc\n") && !sameLines(base, base, "a\ny\nc\n"));
});
