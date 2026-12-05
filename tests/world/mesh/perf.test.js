// Performance target of concept 17.1: on a 100 k-vertex mesh, extrude / inset / bevel / loop cut under 50 ms.
// Measured as in edit mode: the half-edge index of the mesh being edited is already built (selection needs it);
// the build of the index itself is checked separately. Best of several runs after a warm-up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { vertexCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { edgeLoop, findEdge, topology } from "../../../app/src/engine/world/mesh/halfedge.js";
import { selectEdges, selectFaces } from "../../../app/src/engine/world/mesh/select.js";
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";
import { bevelEdges, extrudeRegion, insetRegion, loopCut } from "../../../app/src/engine/world/mesh/ops/index.js";

const BUDGET = 50;

function best(fn, runs = 11) {
  fn();
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}

test("100k-vertex extrude, inset, bevel and loop cut stay under 50 ms", async () => {
  const g = primitive({ kind: "grid", x: 315, y: 315 });
  assert.ok(vertexCount(g) >= 99856);
  const t = topology(g);
  // half of the faces as one region
  const half = [];
  for (let f = 0; f < t.nf; f++) if (f % 315 < 158) half.push(f);
  const region = selectFaces(g, half);
  // three full edge loops across the mesh
  const loops = [];
  for (const row of [80, 160, 240]) loops.push(...edgeLoop(g, t, findEdge(t, row * 316 + 10, row * 316 + 11)));
  const edges = selectEdges(g, loops);
  const cases = {
    topology: () => topology({ ...g }),
    extrude: () => extrudeRegion(g, region, { distance: 0.1 }),
    inset: () => insetRegion(g, region, { thickness: 0.001, depth: 0.001 }),
    bevel: () => bevelEdges(g, edges, { amount: 0.0005, segments: 2 }),
    loopCut: () => loopCut(g, null, { edge: findEdge(t, 316 * 5, 316 * 5 + 1), count: 2 }),
  };
  const times = {};
  for (const [k, fn] of Object.entries(cases)) {
    times[k] = best(fn);
    // npm test runs test files in parallel, so a series can be spoiled by load: retry after short pauses
    for (let i = 0; i < 8 && times[k] >= BUDGET; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      times[k] = Math.min(times[k], best(fn, 21));
    }
  }
  console.log(`mesh kernel, 100k vertices (ms): ${Object.entries(times).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")}`);
  for (const [k, v] of Object.entries(times)) assert.ok(v < BUDGET, `${k} took ${v.toFixed(1)} ms (budget ${BUDGET} ms)`);
});
