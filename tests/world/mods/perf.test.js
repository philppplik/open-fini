// Performance targets of concept 17.1, recorded: subdivision level 2 on a 10 k-quad cage (< 100 ms) and a boolean
// of two 50 k-triangle meshes (< 300 ms). CI machines vary a lot, so the assertions use generous limits (a hang or
// an accidental quadratic step still fails) and the measured numbers are printed as test diagnostics for the PR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { catmullClark } from "../../../app/src/engine/world/mods/subsurf.js";
import { manifoldBoolean } from "../../../app/src/engine/world/mods/boolean.js";
import { loadManifold } from "../../../app/src/engine/world/mods/vendor.js";
import { transformMesh } from "../../../app/src/engine/world/mods/common.js";
import { faceCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { at, primitive } from "./helpers.js";

const CI_LIMIT = { subsurf: 2500, boolean: 5000 };
const TARGET = { subsurf: 100, boolean: 300 };

async function best(fn, runs = 5) {
  await fn();
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}

test("subdivision level 2 on a 10k-quad cage (target < 100 ms)", async (t) => {
  const cage = primitive({ kind: "box", segments: [41, 41, 41] });
  assert.ok(faceCount(cage) >= 10_000);
  const ms = await best(() => catmullClark(cage, 2));
  t.diagnostic(`subsurf level 2, ${faceCount(cage)} quads: ${ms.toFixed(1)} ms (target ${TARGET.subsurf} ms)`);
  assert.ok(ms < CI_LIMIT.subsurf, `${ms} ms`);
});

test("boolean of two 50k-triangle meshes through manifold (target < 300 ms)", async (t) => {
  await loadManifold();
  const a = primitive({ kind: "sphere", segments: 200, rings: 126 });
  const b = transformMesh(a, at(0.3, 0.1, 0));
  let out;
  const ms = await best(async () => {
    out = await manifoldBoolean(a, [b], "difference");
  }, 3);
  assert.deepEqual(out.warnings, []);
  t.diagnostic(`boolean difference, 2 × ~50k triangles: ${ms.toFixed(1)} ms (target ${TARGET.boolean} ms)`);
  assert.ok(ms < CI_LIMIT.boolean, `${ms} ms`);
});
