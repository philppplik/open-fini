// Edits at the playhead (world/keying.js): what gets a key, what stays a constant.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument, nodeDefaults, entryDefaults, lightDefaults } from "../../app/src/engine/world/schema.js";
import { apply } from "../../app/src/engine/world/ops.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { evaluateAt } from "../../app/src/engine/world/evaluate.js";
import { orbit } from "../../app/src/engine/world/anim-presets.js";
import { keyedOp } from "../../app/src/world/keying.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";

function doc() {
  let m = emptyDocument({ random: seededRandom(3) });
  const scene = Object.keys(m.scenes)[0];
  m = apply(m, { op: "material.create", id: "mt1", fields: entryDefaults("material") }).model;
  m = apply(m, { op: "node.create", id: "box", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), mats: ["mt1"] } }).model;
  m = apply(m, { op: "node.create", id: "lamp", type: "light", scene, fields: { light: lightDefaults("spot") } }).model;
  return { m, cam: m.scenes[scene].camera };
}
const track = (m, id, path, kf) => apply(m, { op: "anim.set", id, path, track: { kf } }).model;
const edit = (m, op, o) => {
  const real = keyedOp(m, evaluateAt(m, o.t), op, o);
  const next = real.op === "batch" && !real.ops.length ? m : apply(m, real).model;
  assert.deepEqual(validate(next).errors, []);
  return next;
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

test("without animation and auto-key an operation passes through", () => {
  const { m } = doc();
  const op = { op: "node.update", id: "box", set: { "xf.p": [1, 0, 0] } };
  assert.equal(keyedOp(m, m, op, { t: 1 }), op);
});

test("an animated property gets a key at the playhead; its neighbours change their constant", () => {
  const { m } = doc();
  const a = track(m, "box", "xf.p.0", [{ t: 0, v: 0 }, { t: 2, v: 4 }]);
  const b = edit(a, { op: "node.update", id: "box", set: { xf: { ...a.nodes.box.xf, p: [3, 5, 0] } } }, { t: 1 });
  assert.deepEqual(b.nodes.box.anim["xf.p.0"].kf.map((k) => [k.t, k.v]), [[0, 0], [1, 3], [2, 4]]);
  assert.deepEqual(b.nodes.box.xf.p, [0, 5, 0], "the shown x is not written into the constant");
  assert.deepEqual(Object.keys(b.nodes.box.anim), ["xf.p.0"]);
});

test("editing something else at the playhead leaves the animation alone", () => {
  const { m } = doc();
  const a = track(m, "box", "xf.p.0", [{ t: 0, v: 0 }, { t: 2, v: 4 }]);
  const shown = evaluateAt(a, 1).nodes.box;
  const b = edit(a, { op: "batch", ops: [{ op: "node.update", id: "box", set: { xf: { ...shown.xf, s: [2, 2, 2] } } }] }, { t: 1 });
  assert.deepEqual(b.nodes.box.anim, a.nodes.box.anim);
  assert.deepEqual(b.nodes.box.xf, { ...a.nodes.box.xf, s: [2, 2, 2] });
});

test("auto-key keys what changed, and from the start of the range", () => {
  const { m } = doc();
  const b = edit(m, { op: "node.update", id: "box", set: { "xf.p": [0, 2, 0] } }, { t: 1, auto: true });
  assert.deepEqual(Object.keys(b.nodes.box.anim), ["xf.p.1"]);
  assert.deepEqual(b.nodes.box.anim["xf.p.1"].kf.map((k) => [k.t, k.v]), [[0, 0], [1, 2]]);
  assert.deepEqual(b.nodes.box.xf.p, [0, 0, 0]);
  const c = edit(m, { op: "node.update", id: "box", set: { "xf.p": [0, 2, 0] } }, { t: 0, auto: true });
  assert.equal(c.nodes.box.anim["xf.p.1"].kf.length, 1);
  const name = { op: "node.update", id: "box", set: { name: "Crate" } };
  assert.equal(edit(m, name, { t: 1, auto: true }).nodes.box.name, "Crate");
});

test("colors are keyed as a whole; materials and mixed batches work", () => {
  const { m } = doc();
  const b = edit(m, { op: "batch", ops: [{ op: "node.update", id: "lamp", set: { "light.color": "#ff0000", name: "Red" } }, { op: "material.update", id: "mt1", set: { "graph.nodes.g1.in.roughness": 1 } }] }, { t: 1, auto: true });
  assert.deepEqual(Object.keys(b.nodes.lamp.anim).sort(), ["light.color.0", "light.color.1", "light.color.2"]);
  assert.equal(b.nodes.lamp.light.color, "#ffffff");
  assert.equal(b.nodes.lamp.name, "Red");
  assert.equal(b.materials.mt1.graph.nodes.g1.in.roughness, 0.5);
  assert.equal(evaluateAt(b, 1).materials.mt1.graph.nodes.g1.in.roughness, 1);
  assert.equal(evaluateAt(b, 1).nodes.lamp.light.color, "#ff0000");
});

test("moving a camera on a path does not write the path's position", () => {
  const { m, cam } = doc();
  const a = apply(m, { op: "batch", ops: orbit(m, cam).ops }).model;
  const seen = evaluateAt(a, 1).nodes[cam];
  const b = edit(a, { op: "node.update", id: cam, set: { xf: { ...seen.xf, p: [9, 9, 9] } } }, { t: 1, auto: true });
  assert.deepEqual(b.nodes[cam].xf, a.nodes[cam].xf);
  const c = edit(a, { op: "node.update", id: cam, set: { "cam.fov": 20 } }, { t: 1 });
  assert.equal(c.nodes[cam].cam.fov, 20);
});

test("a glTF quaternion turns into Euler keys as a whole", () => {
  const { m } = doc();
  const q = apply(m, { op: "node.update", id: "box", set: { xf: { p: [0, 0, 0], r: [0, 90, 0], s: [1, 1, 1], ro: "XYZ", q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] } } }).model;
  const b = edit(q, { op: "node.update", id: "box", set: { "xf.r": [0, 120, 0] }, unset: ["xf.q"] }, { t: 1, auto: true });
  assert.deepEqual(Object.keys(b.nodes.box.anim).sort(), ["xf.r.0", "xf.r.1", "xf.r.2"]);
  near(evaluateAt(b, 1).nodes.box.xf.r[1], 120);
  near(evaluateAt(b, 0).nodes.box.xf.r[1], 90);
});

test("a new parent shifts the keys, so the motion stays", () => {
  const { m } = doc();
  const a = track(m, "box", "xf.p.0", [{ t: 0, v: 0 }, { t: 2, v: 4 }]);
  const scene = Object.keys(a.scenes)[0];
  const withGroup = apply(a, { op: "node.create", id: "grp", type: "group", scene, fields: { name: "G", xf: { p: [1, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } }).model;
  const seen = evaluateAt(withGroup, 1).nodes.box.xf;
  const b = edit(withGroup, { op: "batch", ops: [{ op: "node.move", ids: ["box"], parent: "grp" }, { op: "node.update", id: "box", set: { xf: { ...seen, p: [seen.p[0] - 1, 0, 0] } } }] }, { t: 1 });
  assert.deepEqual(b.nodes.box.anim["xf.p.0"].kf.map((k) => [k.t, k.v]), [[0, -1], [2, 3]]);
});
