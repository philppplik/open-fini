// Shared checks for the mesh kernel tests.
import assert from "node:assert/strict";
import { euler, meshHash, validateMesh, vertexCount, faceCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { checkManifold } from "../../../app/src/engine/world/mesh/halfedge.js";
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";

/** Small test meshes: closed ones with their Euler characteristic, open ones with null. */
export function testMeshes() {
  return [
    ["box", primitive({ kind: "box", segments: [2, 1, 2] }), 2],
    ["sphere", primitive({ kind: "sphere", segments: 8, rings: 6 }), 2],
    ["torus", primitive({ kind: "torus", majorSegments: 10, minorSegments: 6 }), 0],
    ["cylinder", primitive({ kind: "cylinder", vertices: 8, segments: 2 }), 2],
    ["icosphere", primitive({ kind: "icosphere", subdivisions: 1 }), 2],
    ["grid", primitive({ kind: "grid", x: 5, y: 4 }), null],
    ["rounded-box", primitive({ kind: "rounded-box", segments: 2 }), 2],
  ];
}

function range(a) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of a) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return [lo, hi];
}

/** Valid mesh; attributes in the input's ranges; materials from the input; returns the manifold report. */
export function checkResult(input, out, label) {
  const errs = validateMesh(out);
  assert.deepEqual(errs, [], `${label}: ${errs.join("; ")}`);
  for (const a of input.attrs) {
    const b = out.attrs.find((x) => x.name === a.name);
    assert.ok(b, `${label}: attribute ${a.name} kept`);
    if (!b.data.length || !a.data.length) continue;
    const [lo, hi] = range(a.data);
    const [lo2, hi2] = range(b.data);
    const tol = 1e-4 * Math.max(1, hi - lo);
    assert.ok(lo2 >= Math.min(lo, 0) - tol && hi2 <= Math.max(hi, a.kind === "color" ? 1 : hi) + tol, `${label}: ${a.name} range [${lo2}, ${hi2}] outside [${lo}, ${hi}]`);
  }
  const mats = new Set(input.faceMat);
  for (const x of out.faceMat) assert.ok(mats.has(x) || faceCount(input) === 0, `${label}: unknown material ${x}`);
  for (const x of out.crease) assert.ok(x >= 0 && x <= 1, `${label}: crease range`);
  return checkManifold(out);
}

/** Closed manifold, oriented, with the given Euler characteristic. */
export function assertClosed(out, chi, label, { pinchOk = false } = {}) {
  const r = checkManifold(out);
  if (pinchOk) assert.equal(r.nonManifoldEdges.length, 0, `${label}: non-manifold edges`);
  else assert.ok(r.manifold, `${label}: not manifold (${r.nonManifoldEdges.length} edges, ${r.nonManifoldVertices.length} vertices)`);
  assert.ok(r.oriented, `${label}: inconsistent orientation (${r.flippedEdges.length} edges)`);
  assert.ok(r.closed, `${label}: not closed (${r.boundaryEdges} boundary edges)`);
  assert.equal(euler(out), chi, `${label}: Euler characteristic`);
}

/** Runs op twice and checks the results are identical. */
export function runTwice(op, m, sel, params, label) {
  const a = op(m, sel, params);
  const b = op(m, sel, params);
  assert.equal(meshHash(a.mesh), meshHash(b.mesh), `${label}: deterministic`);
  assert.ok(a.selection, `${label}: returns a selection`);
  if (a.selection.v) assert.equal(a.selection.v.length, (vertexCount(a.mesh) + 31) >>> 5, `${label}: selection size`);
  return a;
}
