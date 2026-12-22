// World animation in the Scene Studio's editors (world/anim-adapter.js): the sequence and the way back to operations.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument, nodeDefaults } from "../../app/src/engine/world/schema.js";
import { apply } from "../../app/src/engine/world/ops.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { valueAt } from "../../app/src/scene/keyframes.js";
import * as KO from "../../app/src/scene/keyops.js";
import { sequenceOf, sequenceOps, PROPS, pathLabel, groupLabel } from "../../app/src/world/anim-adapter.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";

const auto = { i: [0, 1 / 3], o: [0, 1 / 3] };
function doc() {
  let m = emptyDocument({ random: seededRandom(5) });
  const scene = Object.keys(m.scenes)[0];
  for (const op of [
    { op: "node.create", id: "box", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), name: "Box" } },
    { op: "node.create", id: "still", type: "group", scene, fields: { name: "Still" } },
    { op: "anim.set", id: "box", path: "xf.p.0", track: { kf: [{ t: 0, v: 0, ...auto }, { t: 1, v: 2, ...auto }] } },
    { op: "anim.set", id: "box", path: "visible", track: { kf: [{ t: 2, v: false }] } },
    { op: "timeline.update", set: { markers: [{ id: "k1", t: 1, name: "Beat" }] } },
  ]) m = apply(m, op).model;
  return { m, scene };
}
function edit(m, scene, fn) {
  const seq = sequenceOf(m, scene);
  const ops = sequenceOps(seq, fn(seq));
  const next = ops.length ? apply(m, { op: "batch", ops }).model : m;
  assert.deepEqual(validate(next).errors, []);
  return { next, ops };
}

test("only animated objects are rows; an unchanged sequence changes nothing", () => {
  const { m, scene } = doc();
  const seq = sequenceOf(m, scene);
  assert.deepEqual(seq.tracks.map((k) => k.name), ["Box"]);
  assert.deepEqual(PROPS.animatedPaths(seq.clips.box), ["xf.p.0", "visible"]);
  assert.deepEqual(sequenceOps(seq, seq), []);
  assert.deepEqual(sequenceOf(m, scene, { only: new Set(["still"]) }).tracks, []);
});

test("moving, easing, pasting and deleting keys become anim.set operations", () => {
  const { m, scene } = doc();
  const last = [{ id: "box", path: "xf.p.0", t: 1 }];
  const moved = edit(m, scene, (s) => KO.retimeKeys(s, last, { dt: 1 }).model);
  assert.deepEqual(moved.ops.map((o) => [o.op, o.path]), [["anim.set", "xf.p.0"]]);
  assert.deepEqual(moved.next.nodes.box.anim["xf.p.0"].kf.map((k) => k.t), [0, 2]);
  const eased = edit(m, scene, (s) => KO.easeKeys(s, KO.keysOfClip(s.clips.box, "xf.p.0"), "linear")).next.nodes.box.anim["xf.p.0"];
  assert.ok(Math.abs(valueAt(eased, 0.25) - 0.5) < 1e-6);
  const pasted = edit(m, scene, (s) => KO.pasteKeySel(s, "box", KO.copyKeySel(s, last), 3).model);
  assert.equal(pasted.next.nodes.box.anim["xf.p.0"].kf.length, 3);
  const off = edit(m, scene, (s) => KO.toggleAnimation(s, "box", "xf.p.0", 1)).next.nodes.box;
  assert.deepEqual([off.anim["xf.p.0"], off.xf.p[0]], [undefined, 2]);
});

test("markers move without their display color", () => {
  const { m, scene } = doc();
  const { next } = edit(m, scene, (s) => ({ ...s, markers: s.markers.map((k) => ({ ...k, t: 3 })) }));
  assert.deepEqual(next.timeline.markers, [{ id: "k1", t: 3, name: "Beat" }]);
});

test("labels name the property, not the path", () => {
  const { m } = doc();
  assert.equal(pathLabel("node", m.nodes.box, "xf.r.1"), "Rotation Y");
  assert.equal(groupLabel("node", null, ["light.color.0", "light.color.1", "light.color.2"]), "Color");
  assert.equal(pathLabel("material", null, "g1.in.baseColor.2"), "Base color Blue");
  assert.equal(pathLabel("node", { mods: [{ id: "m1", type: "bevel" }] }, "mods.m1.amount"), "Bevel › Amount");
});
