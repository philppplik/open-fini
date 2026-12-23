// Edits of materials as operations, faces with their own material, and materials as height textures.
import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../../../app/src/engine/world/ops.js";
import { validate } from "../../../app/src/engine/world/validate.js";
import { emptyDocument, materialDefaults, nodeDefaults, primDefaults } from "../../../app/src/engine/world/schema.js";
import { presetMaterial } from "../../../app/src/engine/world/material/presets.js";
import { assign, assignFaces, linkImage, nextNodeId, pinned, prune, setInput, setTiling, slotOf, tiling, unlink, users } from "../../../app/src/engine/world/material/edit.js";
import { heightSource, materialHeights, materialRefs } from "../../../app/src/engine/world/material/height.js";
import { kernelMesh } from "../../../app/src/world/geometry.js";
import { evaluateJob } from "../../../app/src/engine/world/mods/job.js";

function doc() {
  const m = emptyDocument();
  const scene = Object.keys(m.scenes)[0];
  const ops = [
    { op: "material.create", id: "mt1", fields: materialDefaults("pbr", { name: "Plain" }) },
    { op: "material.create", id: "mt2", fields: presetMaterial("tiles", "Tiles") },
    { op: "media.create", id: "md1", fields: { mime: "image/png", name: "a.png", size: 3, hash: `sha256-${"a".repeat(64)}`, w: 1, h: 1, bytes: Uint8Array.of(1, 2, 3) } },
    { op: "texture.create", id: "t1", fields: { name: "A", media: "md1", color: "srgb" } },
    { op: "texture.create", id: "t2", fields: { name: "B", media: "md1", color: "linear" } },
    { op: "node.create", id: "n1", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), name: "Box", prim: primDefaults("box"), mats: [] } },
    { op: "node.create", id: "n2", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), name: "Ball", prim: primDefaults("sphere"), mats: ["mt1", "mt2"] } },
  ];
  return apply(m, { op: "batch", ops }).model;
}
/** Applies, checks that the document stays valid and that undo restores it. */
function run(model, op) {
  const r = apply(model, op);
  assert.deepEqual(validate(r.model).errors, []);
  assert.deepEqual(validate(r.model).warnings, []);
  assert.deepEqual(apply(r.model, r.inverse).model.materials, model.materials);
  return r.model;
}

test("an image in a slot, exchanged in place, taken away again", () => {
  let m = doc();
  m = run(m, linkImage(m.materials.mt1, "baseColor", "t1"));
  assert.equal(slotOf(m.materials.mt1, "baseColor").kind, "image");
  assert.equal(slotOf(m.materials.mt1, "baseColor").texture, "t1");
  const node = slotOf(m.materials.mt1, "baseColor").from[0];
  m = run(m, linkImage(m.materials.mt1, "baseColor", "t2"));
  assert.deepEqual(slotOf(m.materials.mt1, "baseColor"), { kind: "image", from: [node, "color"], texture: "t2" });
  m = run(m, linkImage(m.materials.mt1, "normal", "t2"));
  assert.equal(slotOf(m.materials.mt1, "normal").texture, "t2");
  m = run(m, setTiling(m.materials.mt1, 3));
  assert.equal(tiling(m.materials.mt1), 3);
  m = run(m, linkImage(m.materials.mt1, "roughness", "t2"));
  assert.deepEqual(m.materials.mt1.graph.nodes[slotOf(m.materials.mt1, "roughness").from[0]].in.scale, [3, 3], "a new image repeats like the others");
  m = run(m, unlink(m.materials.mt1, "roughness"));
  m = run(m, unlink(m.materials.mt1, "baseColor"));
  assert.equal(slotOf(m.materials.mt1, "baseColor").kind, "value");
  assert.equal(m.materials.mt1.graph.nodes[node], undefined);
  assert.equal(Object.keys(m.materials.mt1.graph.nodes).length, 2);
  assert.equal(unlink(m.materials.mt1, "baseColor"), null);
});

test("a value over a node graph removes only the nodes nothing else uses", () => {
  let m = doc();
  assert.equal(slotOf(m.materials.mt2, "roughness").kind, "nodes");
  m = run(m, unlink(m.materials.mt2, "roughness"));
  const left = Object.values(m.materials.mt2.graph.nodes).map((n) => n.type).sort();
  assert.deepEqual(left, ["normal.bump", "output.pbr", "texture.bricks"], "the bricks still feed the color and the relief");
  assert.equal(nextNodeId(m.materials.mt2), "g5");
  const g = m.materials.mt2.graph;
  assert.deepEqual(Object.keys(prune({ nodes: g.nodes, links: [] }, Object.keys(g.nodes)).nodes), ["g1"]);
});

test("opacity switches blending on and off, glass gets a thickness", () => {
  let m = doc();
  m = run(m, setInput(m.materials.mt1, "alpha", 0.4));
  assert.equal(m.materials.mt1.blend, "blend");
  m = run(m, setInput(m.materials.mt1, "alpha", 1));
  assert.equal(m.materials.mt1.blend, "opaque");
  m = run(m, setInput(m.materials.mt1, "transmission", 1));
  assert.ok(m.materials.mt1.graph.nodes.g1.in.thickness > 0);
});

test("pinned controls of a starter material", () => {
  assert.deepEqual(pinned(doc().materials.mt2).map((p) => p.name), ["color1", "color2", "mortarColor", "columns", "rows"]);
});

test("materials for objects and for faces", () => {
  let m = doc();
  m = run(m, { op: "batch", ops: assign(m, ["n1", "n2"], "mt2", 1) });
  assert.deepEqual([m.nodes.n1.mats, m.nodes.n2.mats], [["mt2"], ["mt1", "mt2"]]);
  assert.deepEqual(users(m, "mt2"), ["n1", "n2"]);
  const box = kernelMesh(doc().nodes.n1, doc());
  const a = assignFaces(doc(), ["n1"], box, [2, 3], "mt1");
  assert.deepEqual([...a.mesh.faceMat], [0, 0, 1, 1, 0, 0]);
  assert.deepEqual(a.ops[0].set.mats, [null, "mt1"], "slot 0 stays the default material");
  assert.deepEqual([...box.faceMat], [0, 0, 0, 0, 0, 0], "the mesh itself is not changed");
  const b = assignFaces(m, ["n1"], box, [0], "mt1");
  assert.deepEqual(b.ops[0].set.mats, ["mt2", "mt1"]);
  assert.deepEqual(assignFaces(m, ["n2"], box, [0], "mt2").ops, [], "an existing slot is used again");
});

test("a material as height: its bump source, its color, and the displace modifier", async () => {
  const m = doc();
  const s = { count: 2, positions: new Float32Array(6), uvs: Float32Array.of(0.001, 0.5 / 6, 0.5 / 6, 0.5 / 6) };
  assert.equal(heightSource(m.materials.mt2), "bump");
  assert.deepEqual([...materialHeights(m.materials.mt2, s)].map(Math.round), [0, 1], "joint and tile");
  assert.equal(heightSource(m.materials.mt1), "color");
  assert.deepEqual(materialRefs([{ texture: "material:mt2" }, { density: "noise:3" }, { texture: "material:mt2" }]), ["mt2"]);
  const base = kernelMesh({ ...m.nodes.n1, prim: { ...primDefaults("grid"), x: 24, y: 24 } }, m);
  const args = { base, mods: [{ id: "m1", type: "displace", on: true, texture: "material:mt2", strength: 1, mid: 0, dir: "y", space: "local" }], textureKey: "a", materials: { mt2: m.materials.mt2 } };
  const { r } = await evaluateJob(args);
  assert.deepEqual(r.warnings, []);
  const ys = new Set([...r.mesh.positions].filter((_, i) => i % 3 === 1).map((y) => y.toFixed(2)));
  assert.ok(ys.has("0.00") && ys.has("1.00"), [...ys].join());
  const none = await evaluateJob({ ...args, materials: undefined, textureKey: "b" });
  assert.equal(none.r.warnings[0].code, "displace-texture");
});
