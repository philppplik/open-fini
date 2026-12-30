// The limit for counters of live edits (collab/clock.js): nobody can win for good, and nobody honest is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { inReach, stateInReach, CLOCK_JUMP } from "../../app/src/collab/clock.js";
import { TreeCRDT } from "../../app/src/collab/tree-crdt.js";
import { RecordsCRDT } from "../../app/src/collab/office-records.js";

const wire = (x) => JSON.parse(JSON.stringify(x));

test("a counter may grow with every edit but not jump", () => {
  assert.ok(inReach([1, 2, 3], 0) && inReach([CLOCK_JUMP], 0) && inReach([5], 1_000_000));
  assert.ok(!inReach([CLOCK_JUMP + 1], 0) && !inReach([2 ** 47], 5) && !inReach([1, 2 ** 47], 5));
  const long = Array.from({ length: 512 }, (_, i) => 7 + i);
  assert.ok(inReach(long, 6), "a full message");
});

test("the counter of a state may be as far as the room can have come meanwhile", () => {
  const day = 86_400_000;
  assert.ok(stateInReach(90_000, 0) && !stateInReach(200_000, 0));
  assert.ok(stateInReach(20_000_000, 0, day), "a day of work by many");
  assert.ok(!stateInReach(2 ** 47, 0, 30 * day));
  assert.ok(stateInReach(undefined, 0) && stateInReach(3, 1_000_000), "an older or missing counter is no jump");
});

test("layers and records: who was away for long or joins an old room goes on with the counter of the state", () => {
  const flat = new Map();
  for (const make of [
    { crdt: (s) => TreeCRDT.fromFlat(flat, s), back: (j, s) => TreeCRDT.fromJSON(j, s), now: (c) => c.lamport, set: (c, n) => (c.lamport = n), edit: (c, v) => c.applyLocal([{ o: "add", id: "n1", p: "#pages", k: "a", v: { name: v } }])[0], put: (c, op, s) => c.apply(op, s), read: (c) => JSON.parse(c.entry("n1").props.get("name").v) },
    { crdt: (s) => RecordsCRDT.fromRecords({}, s), back: (j, s) => RecordsCRDT.fromJSON(j, s), now: (c) => c.clock, set: (c, n) => (c.clock = n), edit: (c, v) => c.applyLocal([{ k: "n1", v }])[0], put: (c, op) => c.apply(op), read: (c) => c.map.get("n1").v },
  ]) {
    const [A, B] = ["a".repeat(22), "b".repeat(22)];
    const ada = make.crdt(A);
    make.set(ada, 5_000_000); // the room went on for months
    const far = wire(make.edit(ada, "ada"));
    assert.ok(!inReach([far.c], make.now(make.crdt(B))), "the edit alone would be refused");
    const ben = make.back(wire(ada.toJSON()), B);
    assert.ok(inReach([far.c], make.now(ben)));
    const mine = wire(make.edit(ben, "ben"));
    assert.ok(inReach([mine.c], make.now(ada)));
    make.put(ada, mine, B);
    assert.equal(make.read(ada), "ben");
    assert.equal(make.read(ben), "ben");
  }
});
