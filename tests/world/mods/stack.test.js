// The evaluator: order, skipping, per-position caching (re-evaluation starts at the first changed entry, checked by
// call counts), keys that follow referenced nodes, LRU budget, warnings, apply.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EvalCache, MODIFIERS, applyModifier, evaluate, stackKeys } from "../../../app/src/engine/world/mods/index.js";
import { faceCount, meshHash } from "../../../app/src/engine/world/mesh/mesh.js";
import { at, primitive } from "./helpers.js";

/** A registry whose modifiers count their calls. */
function counting() {
  const calls = {};
  const registry = {};
  for (const [type, fn] of Object.entries(MODIFIERS)) {
    registry[type] = (m, mod, ctx) => {
      calls[mod.id] = (calls[mod.id] || 0) + 1;
      return fn(m, mod, ctx);
    };
  }
  return { calls, registry };
}

const STACK = () => [
  { id: "a", type: "array", on: true, count: 2, offset: { rel: [1.5, 0, 0] } },
  { id: "b", type: "smooth", on: true, factor: 0.3, repeat: 1 },
  { id: "c", type: "subsurf", on: true, view: 1, render: 2 },
  { id: "d", type: "displace", on: true, texture: "noise:2", strength: 0.05 },
];

test("re-evaluation starts at the first changed entry", async () => {
  const base = primitive({ kind: "box" });
  const cache = new EvalCache();
  const { calls, registry } = counting();
  const ctx = { node: "n1", cache, registry };
  const mods = STACK();
  const first = await evaluate(base, mods, ctx);
  assert.deepEqual(calls, { a: 1, b: 1, c: 1, d: 1 });
  assert.deepEqual(first.stats.evaluated, [0, 1, 2, 3]);
  // nothing changed: nothing runs
  const again = await evaluate(base, mods, ctx);
  assert.deepEqual(calls, { a: 1, b: 1, c: 1, d: 1 });
  assert.equal(meshHash(again.mesh), meshHash(first.mesh));
  // change entry 2: entries 2 and 3 run again
  mods[2] = { ...mods[2], view: 2 };
  const r = await evaluate(base, mods, ctx);
  assert.deepEqual(calls, { a: 1, b: 1, c: 2, d: 2 });
  assert.equal(r.stats.resumedAt, 2);
  // change the last entry: only it runs
  mods[3] = { ...mods[3], strength: 0.1 };
  await evaluate(base, mods, ctx);
  assert.deepEqual(calls, { a: 1, b: 1, c: 2, d: 3 });
  // toggle the first entry off: everything after it runs again on the base mesh
  mods[0] = { ...mods[0], on: false };
  const off = await evaluate(base, mods, ctx);
  assert.deepEqual(calls, { a: 1, b: 2, c: 3, d: 4 });
  assert.deepEqual(off.stats.evaluated, [1, 2, 3]);
  // the same result as a fresh evaluation without cache
  const fresh = await evaluate(base, mods, {});
  assert.equal(meshHash(off.mesh), meshHash(fresh.mesh));
  // a new base mesh invalidates everything
  await evaluate(primitive({ kind: "box", size: [2, 1, 1] }), mods, ctx);
  assert.deepEqual(calls, { a: 1, b: 3, c: 4, d: 5 });
});

test("view: false entries are skipped in the viewport and used for renders; subsurf picks its level by mode", async () => {
  const base = primitive({ kind: "box" });
  const mods = [{ id: "s", type: "subsurf", on: true, view: 1, render: 2 }, { id: "w", type: "wireframe", on: true, view: false, thickness: 0.01 }];
  const v = await evaluate(base, mods, { mode: "view" });
  const r = await evaluate(base, mods, { mode: "render" });
  assert.equal(faceCount(v.mesh), 24);
  assert.equal(faceCount(r.mesh), 96 * 4 * 3);
  const keysV = stackKeys("x", mods, { mode: "view" });
  assert.equal(keysV[1], null);
});

test("keys follow the meshes and transforms of referenced nodes", async () => {
  const base = primitive({ kind: "box" });
  const cutter = primitive({ kind: "box", size: [0.5, 0.5, 2] });
  const mods = [{ id: "b", type: "boolean", on: true, op: "difference", with: "c" }, { id: "t", type: "triangulate", on: true }];
  const cache = new EvalCache();
  const { calls, registry } = counting();
  await evaluate(base, mods, { node: "n", cache, registry, refs: { c: { mesh: cutter, matrix: at(0.5, 0, 0) } } });
  await evaluate(base, mods, { node: "n", cache, registry, refs: { c: { mesh: cutter, matrix: at(0.5, 0, 0) } } });
  assert.deepEqual(calls, { b: 1, t: 1 });
  await evaluate(base, mods, { node: "n", cache, registry, refs: { c: { mesh: cutter, matrix: at(0.4, 0, 0) } } });
  assert.deepEqual(calls, { b: 2, t: 2 });
  await evaluate(base, mods, { node: "n", cache, registry, refs: { c: { mesh: primitive({ kind: "sphere", segments: 8, rings: 4 }), matrix: at(0.4, 0, 0) } } });
  assert.deepEqual(calls, { b: 3, t: 3 });
});

test("the cache is an LRU capped in bytes", async () => {
  const cache = new EvalCache({ maxBytes: 64 * 1024 });
  const base = primitive({ kind: "sphere", segments: 16, rings: 8 });
  const mods = [{ id: "s", type: "subsurf", on: true, view: 1 }];
  for (const n of ["a", "b", "c", "d"]) await evaluate(base, mods, { node: n, cache });
  assert.ok(cache.bytes <= 64 * 1024 || cache.nodes.size === 1);
  assert.ok(cache.nodes.has("d"));
  assert.ok(!cache.nodes.has("a"));
});

test("unknown types and failing modifiers warn and pass the mesh through", async () => {
  const base = primitive({ kind: "box" });
  const r = await evaluate(base, [{ id: "x", type: "nope", on: true }, { id: "y", type: "smooth", on: true, factor: 0.5 }], { registry: { smooth: () => { throw new Error("boom"); } } });
  assert.deepEqual(r.warnings.map((w) => w.code), ["mod-unknown", "mod-failed"]);
  assert.equal(meshHash(r.mesh), meshHash(base));
});

test("stacks longer than 32 entries are cut with a warning", async () => {
  const mods = Array.from({ length: 34 }, (_, i) => ({ id: `t${i}`, type: "weld", on: true, distance: 0 }));
  const r = await evaluate(primitive({ kind: "box" }), mods, {});
  assert.equal(r.warnings[0].code, "mods-limit");
  assert.equal(r.stats.evaluated.length, 32);
});

test("applying bakes the entries up to the index with render settings", async () => {
  const base = primitive({ kind: "box" });
  const mods = [{ id: "s", type: "subsurf", on: true, view: 1, render: 2 }, { id: "t", type: "triangulate", on: true }];
  const r = await applyModifier(base, mods, 0);
  assert.equal(faceCount(r.mesh), 96);
  assert.deepEqual(r.mods.map((m) => m.id), ["t"]);
});
