// Animation without a window (engine/world/anim-ops.js): the operations of `ofini world apply` and the assistant.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument, nodeDefaults } from "../../app/src/engine/world/schema.js";
import { apply } from "../../app/src/engine/world/ops.js";
import { ANIM_OPS, applyScript } from "../../app/src/engine/world/anim-ops.js";
import { evaluateAt } from "../../app/src/engine/world/evaluate.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { valueAt } from "../../app/src/scene/keyframes.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} ≠ ${b}`);
function doc() {
  const m = emptyDocument({ created: "2026-01-01T00:00:00Z", random: seededRandom(5) });
  const scene = Object.keys(m.scenes)[0];
  return applyScript(m, [
    { op: "node.create", id: "box", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), name: "Box" } },
    { op: "node.create", id: "lamp", type: "light", scene, fields: nodeDefaults("light") },
    { op: "node.create", id: "cam", type: "camera", scene, fields: { ...nodeDefaults("camera"), xf: { ...nodeDefaults("camera").xf, p: [0, 1, 5] } } },
    { op: "node.create", id: "cam2", type: "camera", scene, fields: nodeDefaults("camera") },
  ]).model;
}
const script = (m, ops) => {
  const r = applyScript(m, ops, { random: seededRandom(9) });
  assert.deepEqual(validate(r.model).errors, []);
  assert.deepEqual(apply(r.model, r.inverse).model, m); // one step back
  return r.model;
};

test("anim.key sets vectors and colors, with soft or named easing", () => {
  const m = script(doc(), [
    { op: "anim.key", id: "box", t: 0, set: { "xf.p": [0, 0, 0], "xf.s.1": 1 } },
    { op: "anim.key", id: "box", t: 2, set: { "xf.p": [4, 0, 0], "xf.s.1": 3 } },
    { op: "anim.key", id: "lamp", t: 0, set: { "light.color": "#ffffff", "light.power": 100 }, ease: "linear" },
    { op: "anim.key", id: "lamp", t: 2, set: { "light.color": "#ff0000", "light.power": 300 } },
  ]);
  const a = m.nodes.box.anim;
  assert.ok(valueAt(a["xf.p.0"], 0.2) < 0.4); // starts softly
  near(valueAt(a["xf.p.0"], 1), 2);
  near(valueAt(m.nodes.lamp.anim["light.power"], 0.5), 150);
  assert.equal(evaluateAt(m, 2).nodes.lamp.light.color, "#ff0000");
});

test("an easing changes one segment", () => {
  let m = script(doc(), [0, 1, 2].map((t) => ({ op: "anim.key", id: "box", t, set: { "xf.p.0": t * t } })));
  m = script(m, [{ op: "anim.key", id: "box", t: 1, set: { "xf.p.0": 1 }, ease: "hold" }]);
  const track = m.nodes.box.anim["xf.p.0"];
  near(valueAt(track, 1.9), 1);
  near(valueAt(track, 2), 4);
});

test("camera moves, look at, cuts and markers; operations after them see their result", () => {
  const m = script(doc(), [
    { op: "timeline.update", set: { end: 6 } },
    { op: "anim.orbit", camera: "cam", target: "box" },
    { op: "anim.turntable", ids: ["box"], turns: 2 },
    { op: "batch", ops: [{ op: "anim.lookAt", ids: ["cam2"], target: "box" }, { op: "anim.cut", t: 3, camera: "cam2" }, { op: "anim.marker", t: 1, name: "Walk" }] },
  ]);
  assert.equal(m.nodes.box.anim["xf.r.1"].kf.at(-1).v, 720);
  assert.equal(m.nodes.cam.anim["track.along"].kf.at(-1).t, 6);
  assert.deepEqual(m.timeline.markers.map((k) => [k.t, k.name, k.camera]), [[1, "Walk", undefined], [3, m.nodes.cam2.name || "Camera", "cam2"]]);
  assert.equal(m.nodes.cam2.track.target, "box");
  const again = applyScript(doc(), [{ op: "anim.orbit", camera: "cam" }], { random: seededRandom(1) }).model;
  assert.deepEqual(applyScript(doc(), [{ op: "anim.orbit", camera: "cam" }], { random: seededRandom(1) }).model, again);
});

test("unkey and clear", () => {
  const m = script(doc(), [0, 1].map((t) => ({ op: "anim.key", id: "box", t, set: { "xf.p": [t, 0, 0], "xf.r.1": t } })));
  const less = script(m, [{ op: "anim.unkey", id: "box", t: 1, paths: ["xf.p"] }]).nodes.box.anim;
  assert.deepEqual([less["xf.p.0"].kf.length, less["xf.r.1"].kf.length], [1, 2]);
  assert.deepEqual(Object.keys(script(m, [{ op: "anim.clear", ids: ["box"] }]).nodes.box.anim || {}), []);
});

test("a rotation kept as a quaternion turns into angles", () => {
  const s = Math.SQRT1_2;
  let m = apply(doc(), { op: "node.update", id: "box", set: { xf: { ...nodeDefaults("mesh").xf, q: [s, 0, 0, s] } } }).model;
  m = script(m, [{ op: "anim.key", id: "box", t: 0, set: { "xf.r.1": 30 } }]);
  assert.equal(m.nodes.box.xf.q, undefined);
  near(m.nodes.box.xf.r[0], 90);
});

test("mistakes name what would work and change nothing", () => {
  const m = doc();
  assert.throws(() => applyScript(m, [{ op: "anim.key", id: "box", t: 0, set: { "light.power": 1 } }]), /cannot be animated on “box”.*xf\.p\.0/);
  assert.throws(() => applyScript(m, [{ op: "anim.key", id: "box", t: 0, set: { "xf.p": [1, 2] } }]), /three values/);
  assert.throws(() => applyScript(m, [{ op: "anim.key", id: "box", t: 0, set: { "xf.p.0": 1 }, ease: "wobbly" }]), /easeInOut/);
  assert.throws(() => applyScript(m, [{ op: "anim.key", id: "nope", t: 0, set: {} }]), /not a node/);
  assert.throws(() => applyScript(m, [{ op: "anim.cut", t: 1, camera: "box" }]), /not a camera/);
  assert.throws(() => applyScript(m, [{ op: "anim.followPath", ids: ["box"], path: "lamp" }]), /not a path/);
  for (const op of ANIM_OPS) assert.throws(() => applyScript(m, [{ op }]), { name: "OpError" }, op);
});
