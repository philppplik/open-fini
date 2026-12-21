// The world.evaluate job through the worker pool's public entry (local fallback in Node): same result as calling
// the evaluator, transferable buffers, and the per-position cache across calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runJob } from "../../../app/src/core/workers/index.js";
import { runJob as runJobDirect } from "../../../app/src/core/workers/jobs.js";
import { evaluate } from "../../../app/src/engine/world/mods/index.js";
import { meshHash } from "../../../app/src/engine/world/mesh/mesh.js";
import { at, primitive } from "./helpers.js";

const mods = [
  { id: "a", type: "subsurf", on: true, view: 1 },
  { id: "b", type: "boolean", on: true, op: "difference", with: "c" },
  { id: "c", type: "scatter", on: true, instance: "x", count: 5 },
];
const refs = { c: { mesh: primitive({ kind: "box", size: [0.4, 0.4, 2] }), matrix: at(0.4, 0.4, 0) } };

test("world.evaluate gives the evaluator's result and lists its buffers for transfer", async () => {
  const base = primitive({ kind: "box" });
  const direct = await evaluate(base, mods, { refs });
  const viaPool = await runJob("world.evaluate", { node: "j1", base, baseHash: "body-1", mods, refs });
  assert.equal(meshHash(viaPool.mesh), meshHash(direct.mesh));
  assert.equal(viaPool.instances[0].count, 5);
  const { transfer } = await runJobDirect("world.evaluate", { node: "j2", base, mods, refs });
  assert.ok(transfer.length >= 9 && transfer.every((b) => b instanceof ArrayBuffer));
});

test("the job keeps intermediate results per stack position between calls", async () => {
  const base = primitive({ kind: "box" });
  const one = await runJob("world.evaluate", { node: "j3", base, baseHash: "body-3", mods, refs });
  assert.deepEqual(one.stats.evaluated, [0, 1, 2]);
  const changed = mods.map((m) => (m.id === "c" ? { ...m, count: 8 } : m));
  const two = await runJob("world.evaluate", { node: "j3", base, baseHash: "body-3", mods: changed, refs });
  assert.deepEqual(two.stats.evaluated, [2]);
  assert.equal(two.instances[0].count, 8);
  await assert.rejects(runJob("world.evaluate", { node: "j4", mods }), /base mesh/);
});
