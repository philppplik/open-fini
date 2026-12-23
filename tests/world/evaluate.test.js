// A World model at time t (docs/concepts/world-studio.md §8, task T11): the same values as Scene Studio, what can be
// animated, constraints, camera cuts, presets and automatic easing.
import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../../app/src/scene/keyframes.js";
import { emptyDocument, nodeDefaults, entryDefaults, lightDefaults } from "../../app/src/engine/world/schema.js";
import { apply, applyAll } from "../../app/src/engine/world/ops.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { worldMatrix, children, sceneKey as rootKey } from "../../app/src/engine/world/tree.js";
import { activeCamera, evaluateAt, frameCount, isAnimatable, isAnimated, pathSampler, readPath, setOps, writePaths } from "../../app/src/engine/world/evaluate.js";
import { circleSvg, dolly, followPath, keyAt, lookAt, orbit, setCut, smooth, turntable, unkeyAt } from "../../app/src/engine/world/anim-presets.js";
import { importOps } from "../../app/src/engine/world/formats/import.js";
import { modelToScene } from "../../app/src/engine/world/formats/export.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";

const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const nearAll = (a, b, e = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], e));

function doc() {
  let m = emptyDocument({ random: seededRandom(3), created: "2026-01-01T00:00:00.000Z" });
  const scene = Object.keys(m.scenes)[0];
  m = apply(m, { op: "material.create", id: "mt1", fields: entryDefaults("material") }).model;
  m = apply(m, { op: "node.create", id: "box", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), mats: ["mt1"], mods: [{ id: "d1", type: "bevel", on: true, amount: 0.02, segs: 2 }, { id: "d2", type: "array", on: true, count: 3 }] } }).model;
  m = apply(m, { op: "node.create", id: "spot", type: "light", scene, fields: { name: "Spot", light: lightDefaults("spot") } }).model;
  const cam = m.scenes[scene].camera;
  return { m, scene, cam };
}
const key = (m, id, path, kf) => apply(m, { op: "anim.set", id, path, track: { kf } }).model;
const run = (m, ops) => {
  const out = applyAll(m, ops).model;
  assert.deepEqual(validate(out).errors, []);
  return out;
};

test("a World track and a Scene property with the same keyframes agree at every frame", () => {
  const keys = [
    { t: 0, v: 0, o: [2, 0.4] },
    { t: 0.7, v: 3, i: [0, 1 / 3], o: [0, 1 / 3] },
    { t: 1.1, v: -2, e: "bounce" },
    { t: 1.8, v: 5, e: "hold" },
    { t: 2.2, v: 1, e: [0.3, -0.4, 0.2, 1.6] },
    { t: 3, v: 4 },
  ];
  const base = doc();
  const world = key(base.m, "box", "xf.p.1", keys);
  assert.deepEqual(validate(world).errors, []);
  for (let f = 0; f <= 120; f++) {
    const t = f / 30;
    assert.equal(evaluateAt(world, t).nodes.box.xf.p[1], valueAt({ kf: keys }, t), `frame ${f}`);
  }
});

test("what can be animated: continuous values yes, counts and linked inputs no", () => {
  const { m, cam } = doc();
  const box = m.nodes.box;
  for (const p of ["xf.p.0", "xf.r.2", "xf.s.1", "visible", "mods.d1.amount"]) assert.ok(isAnimatable("node", box, p), p);
  for (const p of ["mods.d2.count", "mods.d1.segs", "light.power", "cam.fov", "name", "track.along", "xf.p.3"]) assert.ok(!isAnimatable("node", box, p), p);
  for (const p of ["light.power", "light.cone", "light.color.0"]) assert.ok(isAnimatable("node", m.nodes.spot, p), p);
  for (const p of ["cam.fov", "cam.dof.focus", "cam.dof.fstop"]) assert.ok(isAnimatable("node", m.nodes[cam], p), p);
  const mat = m.materials.mt1;
  assert.equal(readPath("material", mat, "g1.in.roughness"), 0.5);
  assert.equal(readPath("material", mat, "g1.in.emissiveStrength"), 1, "an omitted input has its default");
  assert.ok(near(readPath("material", mat, "g1.in.baseColor.0"), 0.6038, 1e-3), "colors are linear");
  assert.equal(readPath("material", { ...mat, graph: { ...mat.graph, links: [["g2", "out", "g1", "roughness"]] } }, "g1.in.roughness"), undefined);
});

test("evaluation writes every kind of value and never touches the source", () => {
  const { m, cam, scene } = doc();
  const env = m.scenes[scene].env;
  let a = m;
  const ramp = (v) => [{ t: 0, v: v[0] }, { t: 2, v: v[1] }];
  a = key(a, "box", "visible", [{ t: 0, v: true }, { t: 1, v: false }]);
  a = key(a, "box", "mods.d1.amount", ramp([0, 0.2]));
  a = key(a, "spot", "light.color.0", ramp([1, 0]));
  a = key(a, "spot", "light.power", ramp([0, 100]));
  a = key(a, cam, "cam.dof.focus", ramp([2, 4]));
  a = key(a, "mt1", "g1.in.roughness", ramp([0, 1]));
  a = key(a, env, "rot", ramp([0, 90]));
  assert.deepEqual(validate(a).errors, []);
  const before = JSON.stringify(a);
  const e = evaluateAt(a, 1);
  assert.equal(e.nodes.box.visible, false);
  assert.ok(near(e.nodes.box.mods[0].amount, 0.1));
  assert.equal(e.nodes.spot.light.power, 50);
  assert.match(e.nodes.spot.light.color, /^#[0-9a-f]{2}ffff$/);
  assert.equal(e.nodes[cam].cam.dof.focus, 3);
  assert.equal(e.materials.mt1.graph.nodes.g1.in.roughness, 0.5);
  assert.equal(e.envs[env].rot, 45);
  assert.deepEqual(validate(e).errors, []);
  assert.equal(JSON.stringify(a), before);
});

test("evaluated models share what did not change", () => {
  const { m } = doc();
  assert.equal(evaluateAt(m, 1), m, "nothing animated: the model itself");
  const a = key(m, "box", "xf.p.0", [{ t: 0, v: 0, e: "hold" }, { t: 1, v: 5 }]);
  const e0 = evaluateAt(a, 0.1);
  assert.equal(evaluateAt(a, 0.5), e0, "the same values: the same model");
  const e1 = evaluateAt(a, 1);
  assert.notEqual(e1, e0);
  assert.equal(e1.nodes.spot, a.nodes.spot);
  assert.equal(e1.meshes, a.meshes);
  assert.deepEqual(children(e1, rootKey(a.nodes.box.scene)), children(a, rootKey(a.nodes.box.scene)));
  assert.equal(evaluateAt(a, 0.1).nodes.box.xf.p[0], 0, "scrubbing back gives the same picture");
});

test("an animated rotation replaces a quaternion", () => {
  const { m } = doc();
  const q = apply(m, { op: "node.update", id: "box", set: { xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ", q: [0, 1, 0, 0] } } }).model;
  assert.equal(evaluateAt(key(q, "box", "xf.r.1", [{ t: 0, v: 45 }]), 0).nodes.box.xf.q, undefined);
});

test("setOps writes a constant the way an edit does", () => {
  const { m } = doc();
  const ops = setOps("node", m.nodes.box, { "xf.p.0": 2, "xf.p.2": -1 });
  assert.deepEqual(ops, [{ op: "node.update", id: "box", set: { xf: { p: [2, 0, -1], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } }]);
  assert.equal(run(m, setOps("material", m.materials.mt1, { "g1.in.metallic": 1 })).materials.mt1.graph.nodes.g1.in.metallic, 1);
  assert.equal(writePaths("node", m.nodes.spot, { "light.power": -5 }).light.power, 0, "values stay in their range");
});

test("turntable: one revolution, and the first and last frame differ by exactly one step", () => {
  const { m } = doc();
  const a = run(m, turntable(m, ["box"]));
  const n = frameCount(a.timeline);
  assert.equal(n, 120);
  const step = 360 / n;
  const at = (f) => evaluateAt(a, f / 30).nodes.box.xf.r[1];
  for (let f = 1; f < n; f++) assert.ok(near(at(f) - at(f - 1), step, 1e-9), `frame ${f}`);
  assert.ok(near(at(0) + 360 - at(n - 1), step, 1e-9), "the seam is one step too");
  const tilted = apply(m, { op: "node.update", id: "box", set: { "xf.r": [30, 0, 20] } }).model;
  const b = run(tilted, turntable(tilted, ["box"]));
  const up = (t) => worldMatrix(evaluateAt(b, t), "box")[5];
  assert.ok(nearAll(worldMatrix(evaluateAt(b, 0), "box"), worldMatrix(tilted, "box"), 1e-9), "a tilted object starts where it was");
  for (const t of [0.5, 1.3, 3]) assert.ok(near(up(t), up(0), 1e-9), "it turns about the vertical");
});

test("orbit: the camera keeps its distance, starts where it was and looks at the target", () => {
  const { m, cam } = doc();
  const start = worldMatrix(m, cam).slice(12, 15);
  const { ops, target } = orbit(m, cam, { center: [0, 0.5, 0] });
  const a = run(m, ops);
  const eye = (t) => worldMatrix(evaluateAt(a, t), cam).slice(12, 15);
  assert.ok(nearAll(eye(0), start, 1e-3));
  assert.ok(nearAll(eye(4), eye(0), 1e-6), "a full circle");
  for (const t of [0, 0.6, 1.7, 3.1]) {
    const e = evaluateAt(a, t);
    const w = worldMatrix(e, cam);
    const p = w.slice(12, 15);
    assert.ok(near(Math.hypot(p[0], p[2]), 5, 5e-3), `radius at ${t}`);
    const c = worldMatrix(e, target).slice(12, 15);
    const d = Math.hypot(...c.map((v, i) => v - p[i]));
    assert.ok(nearAll([-w[8], -w[9], -w[10]], c.map((v, i) => (v - p[i]) / d), 1e-6), `aims at the target at ${t}`);
    assert.ok(w[5] > 0, "stays upright");
  }
});

test("look-at works inside a rotated parent and follows an animated target", () => {
  const { m, cam, scene } = doc();
  let a = apply(m, { op: "node.create", id: "rig", type: "group", scene, fields: { xf: { p: [1, 2, 0], r: [10, 70, 0], s: [1, 1, 1], ro: "XYZ" } } }).model;
  a = apply(a, { op: "node.move", ids: [cam], parent: "rig" }).model;
  a = run(a, lookAt(a, [cam], "box"));
  a = key(a, "box", "xf.p.0", [{ t: 0, v: -4 }, { t: 2, v: 4 }]);
  for (const t of [0, 0.9, 2]) {
    const e = evaluateAt(a, t);
    const w = worldMatrix(e, cam);
    const d = [0, 1, 2].map((i) => worldMatrix(e, "box")[12 + i] - w[12 + i]);
    const l = Math.hypot(...d);
    assert.ok(nearAll([-w[8], -w[9], -w[10]], d.map((v) => v / l), 1e-6), `at ${t}`);
  }
  assert.equal(run(a, lookAt(a, [cam], null)).nodes[cam].track, null);
});

test("two nodes that look at each other do not hang", () => {
  const { m, cam } = doc();
  const a = run(m, [...lookAt(m, [cam], "box"), ...lookAt(m, ["box"], cam)]);
  assert.ok(evaluateAt(a, 0).nodes.box.xf.q.every(Number.isFinite));
});

test("follow path: constant speed on the path; an open path holds at its ends", () => {
  const { m } = doc();
  const s = pathSampler({ path: { svg: "M0 0 L300 0 L300 100", closed: false } });
  assert.ok(near(s.length, 4));
  assert.ok(nearAll(s.at(0.5).p, [2, 0, 0]));
  assert.ok(nearAll(s.at(2).p, [3, -1, 0]), "clamped");
  assert.equal(pathSampler({ path: { svg: "" } }), null);
  assert.ok(near(pathSampler({ path: { svg: circleSvg(2), closed: true } }).length, 4 * Math.PI, 0.02));
  const { ops, path } = followPath(m, ["box", "spot"], { center: [3, 0, 0] });
  const a = run(m, ops);
  assert.equal(a.nodes[path].render, false, "a guide is not rendered");
  const step = [];
  for (let f = 0; f < 119; f++) {
    const p = worldMatrix(evaluateAt(a, f / 30), "box");
    const q = worldMatrix(evaluateAt(a, (f + 1) / 30), "box");
    step.push(Math.hypot(p[12] - q[12], p[13] - q[13], p[14] - q[14]));
  }
  assert.ok(Math.max(...step) - Math.min(...step) < 2e-3, "even speed");
});

test("dolly moves along the view and eases", () => {
  const { m, cam } = doc();
  const a = run(m, dolly(m, cam));
  const z = (t) => evaluateAt(a, t).nodes[cam].xf.p[2];
  assert.equal(z(0), 5);
  assert.ok(near(z(4), 3));
  assert.ok(5 - z(0.2) < 0.02, "a soft start");
});

test("camera cuts: the last marker before t decides; a cut replaces one at the same time", () => {
  const { m, scene, cam } = doc();
  let a = apply(m, { op: "node.create", id: "cam2", type: "camera", scene, fields: { name: "Close-up" } }).model;
  a = run(a, setCut(a, 1, "cam2"));
  a = run(a, setCut(a, 2.5, cam));
  assert.deepEqual([0, 0.99, 1, 2, 2.5, 9].map((t) => evaluateAt(a, t).scenes[scene].camera), [cam, cam, "cam2", "cam2", cam, cam]);
  assert.equal(activeCamera(a, scene, 1.5), "cam2");
  assert.ok(isAnimated(a));
  a = run(a, setCut(a, 1, cam));
  assert.equal(a.timeline.markers.length, 2);
  const gone = apply(run(a, setCut(a, 1, "cam2")), { op: "node.delete", ids: ["cam2"] }).model;
  assert.equal(validate(gone).ok, true, "a cut to a deleted camera is a warning");
  assert.equal(evaluateAt(gone, 1).scenes[scene].camera, cam);
});

test("automatic easing: soft ends, no stops in between, no overshoot; neighbours decide otherwise", () => {
  let t = keyAt(undefined, 0, 0);
  t = keyAt(t, 2, 10);
  assert.deepEqual(t.kf.map((k) => k.i[0]), [0, 0]);
  t = keyAt(t, 1, 4);
  assert.ok(t.kf[1].o[0] > 0, "a key in between keeps moving");
  let prev = -Infinity;
  for (let x = 0; x <= 2; x += 0.02) {
    const v = valueAt(t, x);
    assert.ok(v >= prev - 1e-9 && v <= 10 + 1e-9);
    prev = v;
  }
  t = keyAt(t, 3, 5);
  assert.equal(t.kf[2].o[0], 0, "10 became a turning point");
  assert.equal(keyAt({ kf: [{ t: 0, v: 0, e: "hold" }] }, 1, 2).kf[1].e, "hold");
  assert.deepEqual(keyAt({ kf: [{ t: 0, v: 0 }, { t: 2, v: 2 }] }, 1, 5).kf[1], { t: 1, v: 5 }, "linear stays linear");
  assert.deepEqual(keyAt({ kf: [{ t: 0, v: true }] }, 1, false).kf[1], { t: 1, v: false });
  // moving a key re-derives automatic tangents only
  const moved = { kf: t.kf.map((k, i) => (i === 1 ? { ...k, v: 9 } : k)) };
  assert.notEqual(smooth(t, moved).kf[1].o[0], t.kf[1].o[0]);
  const hand = { kf: t.kf.map((k, i) => (i === 1 ? { ...k, o: [7, 0.2] } : k)) };
  assert.equal(smooth(hand, { kf: hand.kf.map((k) => ({ ...k })) }).kf[1].o[0], 7);
  assert.equal(unkeyAt({ kf: [{ t: 0, v: 1 }] }, 0), null);
});

test("glTF: look-at and paths are baked, what cannot be written is reported, imports extend the timeline", () => {
  const { m, cam } = doc();
  let a = run(m, orbit(m, cam).ops);
  a = key(a, "spot", "light.power", [{ t: 0, v: 0 }, { t: 1, v: 5 }]);
  a = key(a, "mt1", "g1.in.roughness", [{ t: 0, v: 0 }]);
  a = run(a, setCut(a, 1, cam));
  const { scene: ir, report } = modelToScene(a);
  const r = JSON.stringify(report.toJSON());
  const ch = ir.animations[0].channels.filter((c) => ir.nodes[c.node].camera);
  assert.deepEqual(ch.map((c) => c.path).sort(), ["rotation", "translation"]);
  assert.equal(ch[0].times.length, 121);
  for (const what of [/light\.power/, /material/, /Camera cuts/, /one key per frame/]) assert.match(r, what);
  // merging a model with a longer animation and markers
  const long = run(key(m, "box", "xf.p.0", [{ t: 0, v: 0 }, { t: 9, v: 1 }]), [{ op: "timeline.update", set: { end: 9, markers: [{ id: "k1", t: 0, name: "Walk" }] } }]);
  const into = run(a, importOps(a, long));
  assert.equal(into.timeline.end, 9);
  assert.deepEqual(into.timeline.markers.map((x) => x.name), ["Walk", "Camera"]);
});
