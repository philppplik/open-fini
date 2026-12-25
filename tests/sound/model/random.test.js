// A thousand random operations (docs/adr/0044-sound-engine.md): the song stays valid after every one, undo leads back to
// the exact start, redo to the exact end, and every plan and patch on the way survives the binary form.
import test from "node:test";
import assert from "node:assert/strict";
import { VALID } from "./make-fixtures.mjs";
import { NAMES, randomOp } from "./random-ops.mjs";
import { seededRandom, starterModel } from "../../../app/src/engine/sound/model.js";
import { apply, OpError } from "../../../app/src/engine/sound/ops.js";
import { validate } from "../../../app/src/engine/sound/validate.js";
import { compilePlan, diffPlan, patchPlan } from "../../../app/src/engine/sound/plan.js";
import { decodePlan, encodePlan } from "../../../app/src/engine/sound/plan-bin.js";

/** Freezes a model as far as it is new, so an operation that writes into the old one fails here. */
const seen = new WeakSet();
const freeze = (v) => {
  if (!v || typeof v !== "object" || ArrayBuffer.isView(v) || seen.has(v)) return v;
  seen.add(v);
  Object.values(v).forEach(freeze);
  return Object.freeze(v);
};

function edit(model, count, seed, each = () => {}) {
  const random = seededRandom(seed);
  const steps = [];
  const refused = {};
  let m = freeze(model);
  for (let tries = 0; steps.length < count; tries++) {
    assert.ok(tries < count * 20, "the generator is stuck");
    const op = randomOp(m, random);
    let r;
    try {
      r = apply(m, op, { random });
    } catch (e) {
      if (!(e instanceof OpError)) throw new Error(`${JSON.stringify(op)}: ${e.stack}`);
      refused[e.code] = (refused[e.code] || 0) + 1;
      continue;
    }
    if (r.model === m) continue;
    const bad = validate(r.model).filter((p) => p.severity === "error");
    assert.deepEqual(bad, [], `step ${steps.length}: ${JSON.stringify(op)}`);
    each(m, r.model, steps.length);
    steps.push({ name: op.op, inverse: r.inverse });
    m = freeze(r.model);
  }
  return { model: m, steps, refused };
}

test("1,000 random operations undo to the start and redo to the same end", () => {
  const start = VALID.audio();
  const { model: end, steps } = edit(start, 1000, 11);
  assert.deepEqual(NAMES.filter((n) => !steps.some((s) => s.name === n)), [], "every operation took part");
  let m = end;
  const redo = [];
  for (const s of [...steps].reverse()) {
    const r = apply(m, s.inverse);
    redo.push(r.inverse);
    m = r.model;
  }
  assert.deepEqual(m, start);
  for (const op of redo.reverse()) m = apply(m, op).model;
  assert.deepEqual(m, end);
});

test("every plan and patch along a random session is exact, also in its binary form", () => {
  let plan = null;
  const start = starterModel("song");
  edit(start, 250, 5, (before, after) => {
    plan ??= compilePlan(before);
    const next = compilePlan(after);
    const patch = diffPlan(plan, next);
    assert.deepEqual(patchPlan(plan, decodePlan(encodePlan(patch))), next);
    assert.deepEqual(decodePlan(encodePlan(next)), next);
    plan = next;
  });
});
