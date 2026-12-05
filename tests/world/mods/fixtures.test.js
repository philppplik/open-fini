// Every modifier on fixed inputs: valid meshes, expected topology, and golden counts, bounds and hashes.
// Regenerate after an intended change with: OFINI_UPDATE_FIXTURES=1 node --test tests/world/mods/fixtures.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { evaluate, MODIFIERS } from "../../../app/src/engine/world/mods/index.js";
import { modDefaults, MOD_TYPES } from "../../../app/src/engine/world/schema.js";
import { validateMesh, euler, faceCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { checkManifold } from "../../../app/src/engine/world/mesh/halfedge.js";
import { at, halfX, primitive, summary, twoMaterialBox } from "./helpers.js";

const FIXTURE = new URL("../fixtures/mods/golden.json", import.meta.url);

const box = () => twoMaterialBox();
const sphere = () => primitive({ kind: "sphere", segments: 16, rings: 8 });
const refs = {
  cutter: { mesh: primitive({ kind: "box", size: [0.6, 0.6, 2] }), matrix: at(0.5, 0.5, 0) },
  cap: { mesh: primitive({ kind: "sphere", segments: 8, rings: 4, radius: 0.3 }), matrix: at(0, 0, 0) },
  pivot: { mesh: null, matrix: at(0.25, 0, 0) },
};

// [name, input factory, mod overrides, expectations]
const CASES = [
  ["subsurf-1", box, { type: "subsurf", view: 1 }, { closed: true, chi: 2 }],
  ["subsurf-2-render", box, { type: "subsurf", view: 1, render: 2 }, { closed: true, chi: 2, mode: "render" }],
  ["subsurf-sphere-uv-all", sphere, { type: "subsurf", view: 1, uv: "smooth-all" }, { closed: true, chi: 2 }],
  ["mirror-x", () => halfX(box()), { type: "mirror" }, { closed: true, chi: 2 }],
  ["mirror-xyz-pivot", box, { type: "mirror", axes: [true, true, true], pivot: "pivot", merge: false }, {}],
  ["mirror-bisect-flipuv", box, { type: "mirror", bisect: true, flipUV: true }, { closed: true, chi: 2 }],
  ["array-3", box, { type: "array", count: 3 }, { closed: true }],
  ["array-merge", box, { type: "array", count: 3, merge: true }, { closed: true, chi: 2 }],
  ["array-caps-fit", box, { type: "array", count: 2, fitLength: 3.5, caps: { start: "cap", end: "cap" } }, {}],
  ["solidify", () => primitive({ kind: "grid", x: 3, y: 3 }), { type: "solidify", thickness: 0.1 }, { closed: true, chi: 2 }],
  ["solidify-even-closed", sphere, { type: "solidify", thickness: 0.05, even: true }, { closed: true }],
  ["bevel-angle", () => primitive({ kind: "box" }), { type: "bevel", amount: 0.1, segs: 2 }, { closed: true, chi: 2 }],
  ["bevel-none", () => primitive({ kind: "box" }), { type: "bevel", amount: 0.05, segs: 1, limit: "none" }, { closed: true, chi: 2 }],
  ["displace-default", sphere, { type: "displace" }, { closed: true, chi: 2 }],
  ["displace-noise-y", sphere, { type: "displace", texture: "noise:4", dir: "y", strength: 0.2 }, { closed: true, chi: 2 }],
  ["decimate-collapse", sphere, { type: "decimate", ratio: 0.25 }, { closed: true, chi: 2 }],
  ["decimate-planar", () => primitive({ kind: "box", segments: [3, 3, 3] }), { type: "decimate", mode: "planar" }, { closed: true, chi: 2 }],
  ["weld", () => primitive({ kind: "box", segments: [1, 1, 1] }), { type: "weld", distance: 0.01 }, { closed: true, chi: 2 }],
  ["triangulate", box, { type: "triangulate" }, { closed: true, chi: 2 }],
  ["smooth", sphere, { type: "smooth", factor: 0.5, repeat: 3 }, { closed: true, chi: 2 }],
  ["smooth-taubin", sphere, { type: "smooth", factor: 0.5, repeat: 3, keepVolume: true }, { closed: true, chi: 2 }],
  ["wireframe", () => primitive({ kind: "box" }), { type: "wireframe", thickness: 0.05 }, { closed: true }],
  ["wireframe-open-keep", () => primitive({ kind: "grid", x: 2, y: 2 }), { type: "wireframe", thickness: 0.05, replace: false }, {}],
  ["remesh", sphere, { type: "remesh", voxel: 0.1 }, { closed: true, chi: 2 }],
  ["remesh-smooth", () => primitive({ kind: "box" }), { type: "remesh", voxel: 0.125, smooth: 2 }, { closed: true, chi: 2 }],
  ["boolean-difference", box, { type: "boolean", op: "difference", with: "cutter" }, { closed: true, chi: 2 }],
  ["boolean-union", box, { type: "boolean", op: "union", with: "cutter" }, { closed: true, chi: 2 }],
  ["boolean-intersect", box, { type: "boolean", op: "intersect", with: "cutter" }, { closed: true, chi: 2 }],
  ["boolean-fast-intersect", box, { type: "boolean", op: "intersect", with: "cutter", solver: "fast" }, { closed: true, chi: 2 }],
  ["scatter", sphere, { type: "scatter", instance: "cap", count: 50, seed: 7, scale: [0.5, 1.5], rot: 90 }, { closed: true, instances: 50 }],
  ["scatter-density", sphere, { type: "scatter", instance: "cap", count: 50, seed: 7, density: "noise:2" }, { closed: true }],
];

test("every modifier type has an implementation and a fixture", () => {
  assert.deepEqual(Object.keys(MODIFIERS).sort(), [...MOD_TYPES].sort());
  for (const type of MOD_TYPES) assert.ok(CASES.some((c) => c[2].type === type), `fixture for ${type}`);
});

test("modifier outputs are valid and match the golden fixtures", async () => {
  const got = {};
  for (const [name, input, over, exp] of CASES) {
    const mod = { id: name, ...modDefaults(over.type), ...over };
    const r = await evaluate(input(), [mod], { refs, mode: exp.mode || "view" });
    assert.deepEqual(validateMesh(r.mesh), [], `${name}: valid`);
    assert.ok(faceCount(r.mesh) > 0, `${name}: faces`);
    const bad = r.warnings.filter((w) => !["boolean-repaired"].includes(w.code));
    assert.deepEqual(bad, [], `${name}: no warnings`);
    if (exp.closed) {
      const c = checkManifold(r.mesh);
      assert.ok(c.closed && c.manifold && c.oriented, `${name}: closed manifold (${c.boundaryEdges} boundary, ${c.nonManifoldEdges.length} non-manifold, ${c.flippedEdges.length} flipped)`);
    }
    if (exp.chi != null) assert.equal(euler(r.mesh), exp.chi, `${name}: Euler characteristic`);
    if (exp.instances != null) assert.equal(r.instances[0].count, exp.instances, `${name}: instances`);
    got[name] = summary(r.mesh, r.instances.length ? { instances: r.instances.map((x) => x.count) } : {});
  }
  if (process.env.OFINI_UPDATE_FIXTURES || !existsSync(FIXTURE)) writeFileSync(FIXTURE, `${JSON.stringify(got, null, 1)}\n`);
  const want = JSON.parse(readFileSync(FIXTURE, "utf8"));
  for (const name of Object.keys(got)) assert.deepEqual(got[name], want[name], `${name}: golden`);
});

test("evaluation is deterministic", async () => {
  for (const [name, input, over] of CASES.filter((c) => ["subsurf-1", "scatter", "decimate-collapse", "boolean-difference"].includes(c[0]))) {
    const mod = { id: name, ...modDefaults(over.type), ...over };
    const a = await evaluate(input(), [mod], { refs });
    const b = await evaluate(input(), [mod], { refs });
    assert.equal(summary(a.mesh).hash, summary(b.mesh).hash, name);
    if (a.instances.length) assert.deepEqual(Array.from(a.instances[0].matrices), Array.from(b.instances[0].matrices));
  }
});
