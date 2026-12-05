// optimize.js: dedupe, weld, prune and the codec hooks, with the documented reductions (T7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleModel } from "./helpers.js";
import { optimize, modelStats } from "../../../app/src/engine/world/optimize.js";
import { importFile } from "../../../app/src/engine/world/formats/import.js";
import { exportModel } from "../../../app/src/engine/world/formats/export.js";
import { validate } from "../../../app/src/engine/world/validate.js";
import { meshEntrySync } from "../../../app/src/engine/world/mesh-body.js";
import { initialKey } from "../../../app/src/collab/fractional.js";

/** The sample plus duplicates: a second copy of the box mesh, a copy of a material, an unused texture and media item. */
function bloated() {
  const m = sampleModel();
  const scene = Object.keys(m.scenes)[0];
  m.meshes.m2 = { ...m.meshes.m1, id: "m2", name: "Box copy" };
  m.materials.mt3 = { ...m.materials.mt1, id: "mt3", name: "Red copy" };
  m.media.md2 = { ...m.media.md1, id: "md2", name: "unused.png" };
  m.textures.t2 = { ...m.textures.t1, id: "t2", name: "Unused" };
  m.nodes.n6 = { id: "n6", type: "mesh", name: "Box 2", scene, parent: null, ord: initialKey(3, 4), xf: { p: [3, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, mesh: "m2", mods: [], mats: ["mt3", "mt2"] };
  return m;
}

test("dedupe and prune remove duplicated and unused entries", async () => {
  const src = bloated();
  assert.deepEqual(validate(src).errors, []);
  const { model, report } = await optimize(src);
  assert.deepEqual(validate(model).errors, []);
  assert.deepEqual(report.before, modelStats(src));
  assert.deepEqual([report.after.meshes, report.after.materials, report.after.textures, report.after.media], [1, 2, 1, 1]);
  assert.equal(model.nodes.n6.mesh, "m1");
  assert.deepEqual(model.nodes.n6.mats, ["mt1", "mt2"]);
  assert.ok(report.after.bytes < report.before.bytes);
  assert.deepEqual(report.steps.find((s) => s.step === "dedupe").detail, { meshes: 1, materials: 1, textures: 1, media: 1 });
});

test("weld merges the split vertices of an STL-style mesh (36 → 8 for a cube)", async () => {
  // a renderer-style cube: every triangle with its own three vertices, as an unwelded STL or OBJ gives it
  const q = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const pos = [];
  for (const f of q) for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...v[f[k]]);
  const data = { positions: Float32Array.from(pos), faceSizes: new Uint32Array(12).fill(3), corners: Uint32Array.from({ length: 36 }, (_, i) => i), uvs: [], colors: [], faceMats: null, faceSmooth: null, edgeCrease: null, edgeSeam: null, edgeSharp: null, normals: null, extra: [] };
  const m = sampleModel();
  m.meshes.m1 = meshEntrySync(data, { id: "m1", name: "Soup" });
  const { model, report } = await optimize(m, { dedupe: false, prune: false });
  assert.equal(model.meshes.m1.counts.v, 8);
  assert.equal(model.meshes.m1.counts.f, 12);
  assert.equal(report.steps.find((s) => s.step === "weld").detail.vertices, 28);
});

test("steps that need meshoptimizer or an image codec are skipped with a note, or run through the hooks", async () => {
  const m = sampleModel();
  const r1 = await optimize(m, { simplify: 0.5, reorder: true, textureMax: 2 });
  assert.equal(r1.report.skipped.length, 3);
  let calls = 0;
  const codecs = { meshopt: { simplify: (d) => (calls++, d), reorder: (d) => (calls++, d) } };
  const images = { resize: (bytes, mime) => (calls++, { bytes: bytes.subarray(0, bytes.length - 1), mime, w: 2, h: 2 }) };
  const r2 = await optimize(m, { simplify: 0.5, reorder: true, textureMax: 2, codecs, images });
  assert.deepEqual(r2.report.skipped, []);
  assert.equal(calls, 3);
  assert.equal(r2.model.media.md1.w, 2);
});

test("an optimized import exports smaller than the original", async () => {
  const glb = exportModel(bloated()).files[0].bytes;
  const { model } = await importFile("b.glb", glb, { created: "2026-12-01T00:00:00Z" });
  const { model: opt } = await optimize(model);
  const out = exportModel(opt).files[0].bytes;
  assert.ok(out.length < glb.length, `${out.length} < ${glb.length}`);
});
