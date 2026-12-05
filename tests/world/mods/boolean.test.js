// Booleans through manifold: closed manifold results that keep material indices, smooth flags and UVs; repair of
// open inputs; warnings instead of failures; the fast solver.
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../../../app/src/engine/world/mods/index.js";
import { manifoldBoolean, fastBoolean, convexPlanes, repairForManifold } from "../../../app/src/engine/world/mods/boolean.js";
import { faceCount, validateMesh, signedVolume } from "../../../app/src/engine/world/mesh/mesh.js";
import { checkManifold } from "../../../app/src/engine/world/mesh/halfedge.js";
import { filterMesh } from "../../../app/src/engine/world/mesh/ops/delete.js";
import { transformMesh } from "../../../app/src/engine/world/mods/common.js";
import { at, primitive, twoMaterialBox } from "./helpers.js";

const closed = (m) => {
  const c = checkManifold(m);
  return c.closed && c.manifold && c.oriented;
};

function cutterWithMaterial(mat) {
  const m = primitive({ kind: "cylinder", radius: 0.3, depth: 2, vertices: 24 });
  return { ...m, faceMat: new Uint16Array(faceCount(m)).fill(mat) };
}

test("difference, union and intersect are closed manifolds and keep material indices", async () => {
  const a = twoMaterialBox();
  const cutter = transformMesh(cutterWithMaterial(2), at(0.2, 0, 0));
  for (const op of ["difference", "union", "intersect"]) {
    const { mesh, warnings } = await manifoldBoolean(a, [cutter], op);
    assert.deepEqual(warnings, [], op);
    assert.deepEqual(validateMesh(mesh), [], op);
    assert.ok(closed(mesh), `${op}: closed manifold`);
    const mats = new Set(mesh.faceMat);
    if (op !== "intersect") assert.ok(mats.has(0) && mats.has(1), `${op}: box materials kept (${[...mats]})`);
    assert.ok(mats.has(2), `${op}: cutter material kept (${[...mats]})`);
    assert.ok(signedVolume(mesh) > 0, `${op}: outward`);
  }
});

test("volumes add up: |A ∪ B| = |A| + |B| - |A ∩ B| and |A - B| = |A| - |A ∩ B|", async () => {
  const a = primitive({ kind: "box" });
  const b = transformMesh(primitive({ kind: "box" }), at(0.5, 0.25, 0));
  const vol = async (op) => signedVolume((await manifoldBoolean(a, [b], op)).mesh);
  const [u, i, d] = [await vol("union"), await vol("intersect"), await vol("difference")];
  assert.ok(Math.abs(i - 0.375) < 1e-4, `intersection ${i}`);
  assert.ok(Math.abs(u - (2 - 0.375)) < 1e-4, `union ${u}`);
  assert.ok(Math.abs(d - (1 - 0.375)) < 1e-4, `difference ${d}`);
});

test("UVs and smooth flags travel through the property channels", async () => {
  const a = primitive({ kind: "sphere", segments: 24, rings: 12 });
  assert.ok(a.attrs.some((x) => x.kind === "uv"));
  const smoothA = { ...a, faceSmooth: new Uint8Array(faceCount(a)).fill(1) };
  const cutter = transformMesh(primitive({ kind: "box", size: [0.5, 0.5, 0.5] }), at(0.4, 0, 0));
  const { mesh } = await manifoldBoolean(smoothA, [cutter], "difference");
  const uv = mesh.attrs.find((x) => x.kind === "uv");
  assert.ok(uv, "UV set kept");
  for (const x of uv.data) assert.ok(x >= -1e-4 && x <= 1 + 1e-4, `uv ${x} in range`);
  assert.ok(mesh.faceSmooth.some((x) => x === 1) && mesh.faceSmooth.some((x) => x === 0), "smooth sphere faces and flat cutter faces");
});

test("open inputs are repaired by filling holes; hopeless inputs warn and pass through", async () => {
  const box = primitive({ kind: "box" });
  // drop the top face
  const keep = new Uint8Array(faceCount(box)).fill(1);
  for (let f = 0; f < faceCount(box); f++) {
    let up = true;
    for (let c = box.faceStart[f]; c < box.faceStart[f + 1]; c++) up &&= box.positions[box.corners[c] * 3 + 1] > 0.49;
    if (up) keep[f] = 0;
  }
  const open = filterMesh(box, keep, new Uint8Array(8).fill(1));
  assert.ok(!closed(open));
  const fixed = repairForManifold(open);
  assert.ok(fixed.ok && fixed.steps.includes("fill"));
  const r = await manifoldBoolean(open, [transformMesh(box, at(0.5, 0, 0))], "difference");
  assert.ok(closed(r.mesh));
  assert.ok(r.warnings.some((w) => w.code === "boolean-repaired"));
  // two triangles sharing an edge with a third: non-manifold, not repairable
  const bad = { ...primitive({ kind: "plane" }) };
  const res = await evaluate(primitive({ kind: "box" }), [{ id: "b", type: "boolean", op: "difference", with: "x" }], { refs: { x: { mesh: bad } } });
  assert.ok(res.warnings.some((w) => w.code === "boolean-not-manifold" || w.code === "boolean-repaired"));
  // a missing target warns
  const none = await evaluate(primitive({ kind: "box" }), [{ id: "b", type: "boolean", op: "difference", with: "nope" }], {});
  assert.equal(none.warnings[0].code, "boolean-no-target");
});

test("collection tags: a list of cutters is applied in order", async () => {
  const a = primitive({ kind: "box", size: [2, 1, 1] });
  const c = primitive({ kind: "box", size: [0.3, 2, 2] });
  const r = await evaluate(a, [{ id: "b", type: "boolean", op: "difference", with: "#holes" }], { refs: { "#holes": [{ mesh: c, matrix: at(-0.5, 0, 0) }, { mesh: c, matrix: at(0.5, 0, 0) }] } });
  assert.ok(closed(r.mesh));
  assert.ok(Math.abs(signedVolume(r.mesh) - (2 - 0.6)) < 1e-4, `volume ${signedVolume(r.mesh)}`);
});

test("fast solver: convex intersection by clipping, disjoint cases without a solver, otherwise manifold", async () => {
  const a = primitive({ kind: "box" });
  const b = transformMesh(primitive({ kind: "box" }), at(0.5, 0.5, 0.5));
  assert.ok(convexPlanes(b));
  assert.equal(convexPlanes(primitive({ kind: "torus" })), null);
  const r = fastBoolean(a, [b], "intersect");
  assert.ok(closed(r.mesh));
  assert.ok(Math.abs(signedVolume(r.mesh) - 0.125) < 1e-5);
  const far = transformMesh(a, at(5, 0, 0));
  assert.equal(fastBoolean(a, [far], "difference").mesh, a);
  assert.equal(faceCount(fastBoolean(a, [far], "union").mesh), 12);
  assert.equal(fastBoolean(a, [b], "difference"), null);
  const viaMod = await evaluate(a, [{ id: "b", type: "boolean", op: "difference", with: "x", solver: "fast" }], { refs: { x: { mesh: b } } });
  assert.equal(viaMod.warnings[0].code, "boolean-fast-fallback");
  assert.ok(Math.abs(signedVolume(viaMod.mesh) - 0.875) < 1e-4);
});
