// Baking material graphs into images (engine/world/material/bake.js, bake-run.js).
import test from "node:test";
import assert from "node:assert/strict";
import { PRESETS, presetMaterial } from "../../../app/src/engine/world/material/presets.js";
import { createCpu } from "../../../app/src/engine/world/material/cpu.js";
import { lower } from "../../../app/src/engine/world/material/graph.js";
import { bakePlan, bakeRows, composeTile, dilate, inputsOfMaps, isWide, surface, uvOverlap } from "../../../app/src/engine/world/material/bake.js";
import { bakeForExport, bakeImages, bakeOps, needsBake } from "../../../app/src/engine/world/material/bake-run.js";
import { apply } from "../../../app/src/engine/world/ops.js";
import { validate } from "../../../app/src/engine/world/validate.js";
import { emptyDocument, materialDefaults, nodeDefaults, primDefaults } from "../../../app/src/engine/world/schema.js";
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";
import { pbrFromGraph } from "../../../app/src/engine/world/formats/materials.js";

const px = (d, w, x, y) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];

test("a tile: the joints and the colors where the nodes put them", () => {
  const m = presetMaterial("tiles", "Tiles"); // 6 × 6
  const { rows } = bakeRows(m, { maps: ["baseColor", "roughness", "metalness", "normal", "orm"], size: 96 });
  const joint = px(rows.baseColor, 96, 0, 40);
  assert.ok(joint[0] > 180 && joint[2] > 160, `the light joint: ${joint}`);
  assert.ok(px(rows.baseColor, 96, 8, 8)[0] < 90, "a tile is dark green");
  assert.ok(px(rows.roughness, 96, 0, 40)[0] > px(rows.roughness, 96, 8, 8)[0] + 100, "joints are rough");
  assert.deepEqual(px(rows.orm, 96, 8, 8), [255, px(rows.roughness, 96, 8, 8)[0], px(rows.metalness, 96, 8, 8)[0]]);
  assert.deepEqual(px(rows.normal, 96, 8, 8).map((x) => Math.round(x / 10)), [13, 13, 26], "flat in the middle");
  const normals = new Set(Array.from({ length: 96 }, (_, x) => px(rows.normal, 96, x, 8)[0]));
  assert.ok(Math.min(...normals) < 110 && Math.max(...normals) > 145, "both sides of a joint lean");
});

test("bands of rows are the same as one image", () => {
  const m = presetMaterial("marble", "Marble");
  const all = bakeRows(m, { maps: ["baseColor"], size: 48, seam: 0.2 }).rows.baseColor;
  const a = bakeRows(m, { maps: ["baseColor"], size: 48, seam: 0.2, from: 0, to: 20 }).rows.baseColor;
  const b = bakeRows(m, { maps: ["baseColor"], size: 48, seam: 0.2, from: 20, to: 48 }).rows.baseColor;
  assert.deepEqual([...a, ...b], [...all]);
});

test("the seam makes any pattern repeat", () => {
  const m = presetMaterial("stone", "Stone");
  const n = 128;
  const jump = (seam) => {
    const d = bakeRows(m, { maps: ["baseColor"], size: n, seam }).rows.baseColor;
    let edge = 0;
    let inner = 0;
    for (let i = 0; i < n; i++) {
      edge += Math.abs(px(d, n, n - 1, i)[0] - px(d, n, 0, i)[0]) + Math.abs(px(d, n, i, n - 1)[0] - px(d, n, i, 0)[0]);
      inner += Math.abs(px(d, n, 40, i)[0] - px(d, n, 41, i)[0]) + Math.abs(px(d, n, i, 40)[0] - px(d, n, i, 41)[0]);
    }
    return edge / inner;
  };
  assert.ok(jump(0) > 2, "without it the borders do not meet");
  assert.ok(jump(0.2) < 1.6, `with it they do: ${jump(0.2)}`);
});

test("the way of the GPU baker gives the same tile", () => {
  const m = presetMaterial("stone", "Stone");
  const o = { maps: ["baseColor", "orm", "normal"], size: 40, seam: 0.25 };
  const at = (dx, dy) => {
    const n = 40 * 40;
    const u = Float32Array.from({ length: n }, (_, i) => ((i % 40) + 0.5) / 40 + dx);
    const v = Float32Array.from({ length: n }, (_, i) => (Math.floor(i / 40) + 0.5) / 40 + dy);
    const O = createCpu({ count: n, detail: 1 / 40, geo: { uv: [u, v], position: [u.map((x) => x - 0.5), v.map((y) => 0.5 - y), 0], dPdu: [1, 0, 0], dPdv: [0, -1, 0] } });
    const r = lower(O, m).values;
    return Object.fromEntries(inputsOfMaps(o.maps).map((k) => {
      const w = isWide(k) ? 3 : 1;
      const x = r[k] ?? [0, 0, 1];
      return [k, Float32Array.from({ length: n * w }, (_, i) => { const c = Array.isArray(x) ? x[i % w] : x; return typeof c === "number" ? c : c[Math.floor(i / w)]; })];
    }));
  };
  const a = composeTile(m, o, [at(0, 0), at(-1, 0), at(0, -1), at(-1, -1)]);
  const b = bakeRows(m, o).rows;
  for (const k of o.maps) assert.ok(a[k].every((x, i) => Math.abs(x - b[k][i]) <= 1), k);
});

test("every starter material bakes, and camera nodes are named", () => {
  for (const p of PRESETS) {
    const plan = bakePlan(p.material);
    if (plan.linked.size) bakeRows(p.material, { maps: [...plan.linked], size: 16 });
  }
  assert.deepEqual(bakePlan(presetMaterial("carpaint")).notes.map((n) => n.code), ["view"]);
  assert.deepEqual([...bakePlan(presetMaterial("gold")).linked], []);
});

test("on an object: pixels at their place on the surface, gaps filled", () => {
  const plane = surface(primitive({ ...primDefaults("plane") }));
  assert.equal(uvOverlap(plane), 0);
  assert.ok(uvOverlap(surface(primitive({ ...primDefaults("box") }))) > 0.9, "the sides of a box share the UV square");
  // the object position as color
  const m = materialDefaults("pbr");
  m.graph.nodes.g2 = { id: "g2", type: "input.coords", in: {} };
  m.graph.links = [["g2", "object", "g1", "baseColor"]];
  const r = bakeRows(m, { maps: ["baseColor"], size: 32, mesh: plane });
  const row = Array.from({ length: 32 }, (_, x) => px(r.rows.baseColor, 32, x, 16)[0]);
  assert.ok(row[31] > row[20] && row[20] > row[17], `red grows with X: ${row}`);
  const half = { uv: Float32Array.of(0, 0, 0.5, 0, 0, 0.5), position: new Float32Array(9), normal: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1) };
  const s = bakeRows(m, { maps: ["baseColor"], size: 16, mesh: half });
  const used = s.cover.reduce((a, b) => a + b, 0);
  assert.ok(used > 20 && used < 45);
  const data = new Uint8ClampedArray([9, 9, 9, 255, ...Array(12).fill(0)]);
  assert.deepEqual([...dilate(data, Uint8Array.of(1, 0, 0, 0), 4, 1, 2)].filter((_, i) => i % 4 === 0), [9, 9, 9, 0]);
});

const doc = () => {
  const m = emptyDocument();
  const scene = Object.keys(m.scenes)[0];
  const node = (id, prim, mats) => ({ op: "node.create", id, type: "mesh", scene, fields: { ...nodeDefaults("mesh"), name: id, prim: primDefaults(prim), mats } });
  return apply(m, { op: "batch", ops: [{ op: "material.create", id: "mt1", fields: presetMaterial("bricks", "Bricks") }, { op: "material.create", id: "mt2", fields: materialDefaults("pbr", { name: "Plain" }) }, node("n1", "plane", ["mt1"]), node("n2", "box", ["mt2"])] }).model;
};

test("the baked material is valid, plain and one batch of operations", async () => {
  const m = doc();
  const steps = [];
  const { ops, id } = await bakeOps(m, "mt1", { name: "Bricks (baked)", maps: ["baseColor", "orm", "normal"], size: 32, onProgress: (p) => steps.push(p) });
  const next = apply(m, { op: "batch", ops }).model;
  assert.deepEqual(validate(next).errors, []);
  assert.deepEqual(validate(next).warnings, []);
  assert.deepEqual(pbrFromGraph(next.materials[id], () => 0).problems, []);
  assert.equal(needsBake(m.materials.mt1), true);
  assert.equal(needsBake(next.materials[id]), false);
  assert.equal(needsBake(m.materials.mt2), false);
  assert.equal(steps.at(-1), 1);
  assert.deepEqual(Object.values(next.textures).map((t) => t.color), ["srgb", "linear", "linear"]);
});

test("export: materials that glTF cannot describe become images, the document stays", async () => {
  const m = doc();
  const r = await bakeForExport(m, { size: 32, meshOf: (n) => primitive(n.prim) });
  assert.deepEqual(r.baked.map((b) => [b.name, b.layout, b.view]), [["Bricks", "object", false]]);
  assert.deepEqual(validate(r.model).errors, []);
  assert.deepEqual(pbrFromGraph(r.model.materials.mt1, () => 0).problems, []);
  assert.equal(Object.keys(m.textures).length, 0);
});

test("baking can be stopped", async () => {
  const c = new AbortController();
  c.abort();
  await assert.rejects(bakeImages(presetMaterial("bricks"), { maps: ["baseColor"], size: 32, signal: c.signal }), { name: "AbortError" });
});
