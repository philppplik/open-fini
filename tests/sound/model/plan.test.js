// The sound plan and its binary form OFSP (docs/adr/0044-sound-engine.md, task SO-A1).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PATCH, VALID } from "./make-fixtures.mjs";
import { compilePlan, diffPlan, patchPlan } from "../../../app/src/engine/sound/plan.js";
import { checksumOf, decodePlan, encodePlan, PlanError } from "../../../app/src/engine/sound/plan-bin.js";
import { applyAll } from "../../../app/src/engine/sound/ops.js";

const file = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const json = (name) => JSON.parse(file(name));
const shuffled = (v) => (Array.isArray(v) || !v || typeof v !== "object" ? v : Object.fromEntries(Object.keys(v).reverse().map((k) => [k, shuffled(v[k])])));

test("every fixture gives its expected plan and block, whatever the order of the keys", () => {
  for (const [name, make] of Object.entries(VALID)) {
    const plan = compilePlan(make());
    assert.deepEqual(plan, json(`${name}.plan.json`), name);
    const bytes = encodePlan(plan);
    assert.ok(Buffer.from(bytes).equals(file(`${name}.ofsp`)), `${name}: other bytes`);
    assert.ok(Buffer.from(encodePlan(compilePlan(shuffled(make())))).equals(file(`${name}.ofsp`)), `${name}: depends on key order`);
    assert.deepEqual(decodePlan(bytes), plan, name);
  }
});

test("nodes stand in the order they are computed and the master is last", () => {
  for (const make of Object.values(VALID)) {
    const p = compilePlan(make());
    for (const c of p.connections) assert.ok(c.from < c.to);
    assert.equal(p.nodes.at(-1).id, "master");
  }
});

test("a part of the song has the same notes as the whole", () => {
  const m = VALID.beat();
  const all = compilePlan(m);
  const [from, to] = [100000, 260000];
  const part = compilePlan(m, { from, to });
  assert.ok(part.notes.length > 5 && part.notes.length < all.notes.length);
  assert.deepEqual(part.notes, all.notes.filter((n) => n.at < to && n.at + n.len > from));
});

test("chance follows the seed: equal for one seed, different for another", () => {
  const m = VALID.beat();
  const hits = (seed) => compilePlan({ ...m, seed }).notes.filter((n) => n.note === 46).map((n) => n.at).join();
  assert.equal(hits(1), hits(1));
  assert.ok(new Set(Array.from({ length: 12 }, (_, s) => hits(s))).size > 3);
});

test("solo and mute silence strips; a soloed bus keeps what feeds it", () => {
  const mutes = (solo) => compilePlan(VALID.audio(), { solo }).nodes.filter((n) => n.kind === "strip" && n.params.mute).map((n) => n.id);
  assert.deepEqual(mutes([]), []);
  assert.deepEqual(mutes(["t1"]), ["t2"]);
  assert.deepEqual(mutes(["b1"]), []);
});

test("a patch leaves out what did not change and gives the new plan back", () => {
  const m = VALID.beat();
  const before = compilePlan(m);
  const after = compilePlan(applyAll(m, PATCH).model);
  const patch = diffPlan(before, after);
  assert.deepEqual(patch, json("beat.patch.json"));
  assert.ok(patch.notes.length < after.notes.length && patch.keep.length === 1);
  assert.deepEqual(patchPlan(before, patch), after);
  const base = checksumOf(encodePlan(before));
  const bytes = encodePlan(patch, { base });
  assert.ok(Buffer.from(bytes).equals(file("beat.patch.ofsp")));
  assert.deepEqual(decodePlan(bytes), { ...patch, base });
});

test("a damaged, cut or newer block is refused with a sentence", () => {
  const bytes = encodePlan(compilePlan(VALID.beat()));
  const broken = (change) => {
    const b = bytes.slice();
    return () => decodePlan(change(b) || b);
  };
  assert.throws(broken((b) => void (b[200] ^= 1)), PlanError);
  assert.throws(broken((b) => b.slice(0, 500)), /incomplete/);
  assert.throws(broken((b) => void (b[4] = 9)), /version is 9/);
  assert.throws(broken((b) => void (b[0] = 0)), /mark is missing/);
  assert.throws(() => decodePlan(new Uint8Array(3)), /too short/);
});
