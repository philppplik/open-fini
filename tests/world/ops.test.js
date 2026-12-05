// World operation layer (docs/concepts/world-studio.md §3, task T1): every operation, its inverse, atomicity and the
// refusals, plus property tests (random operation sequences keep the model valid, inverses restore deep-equal input,
// order keys stay sorted, no cycles, the cached children index matches a rebuilt one).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { apply, applyAll, OpError, OPS, createNode, updateNode, moveNodes, deleteNodes, duplicateNodes } from "../../app/src/engine/world/ops.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";
import * as T from "../../app/src/engine/world/tree.js";
import * as S from "../../app/src/engine/world/schema.js";
import { meshEntrySync } from "../../app/src/engine/world/mesh-body.js";
import { CUBE } from "./fixtures/cube.js";

const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/schema-1/sample.json", import.meta.url), "utf8"));
const sample = () => structuredClone(SAMPLE);
const opts = (seed = 1) => ({ random: seededRandom(seed) });

/** Applies `op`, checks the result is valid and that the inverse restores the input exactly; returns the result. */
function check(model, op, o = opts()) {
  const r = apply(model, op, o);
  const v = validate(r.model);
  assert.deepEqual(v.errors, [], `${op.op}: ${JSON.stringify(v.errors)}`);
  assert.deepEqual(apply(r.model, r.inverse).model, model, `${op.op}: the inverse restores the input`);
  return r;
}

const refuses = (model, op, code) => assert.throws(() => apply(model, op, opts()), (e) => e instanceof OpError && (!code || e.code === code), `${op.op} → ${code}`);

test("the operation list covers nodes, scenes, every shared entry kind and the document", () => {
  for (const op of ["node.create", "node.insert", "node.update", "node.move", "node.delete", "node.duplicate", "anim.set", "scene.create", "scene.update", "scene.move", "scene.delete", "meta.update", "timeline.update", "batch", "restore"]) assert.ok(OPS.includes(op), op);
  for (const kind of ["mesh", "material", "shader", "texture", "env", "render", "media"]) for (const verb of ["create", "update", "delete"]) assert.ok(OPS.includes(`${kind}.${verb}`), `${kind}.${verb}`);
  refuses(sample(), { op: "node.explode" }, "bad-op");
  assert.throws(() => apply({ nodes: {} }, { op: "batch", ops: [] }), (e) => e.code === "bad-model");
});

test("node.create: defaults, fields, children, positions; structural sharing", () => {
  const m = sample();
  const r = check(m, { op: "node.create", type: "light", parent: "n2", before: "n5", fields: { name: "Fill" }, children: [{ type: "group", id: "nchild" }] });
  const n = r.model.nodes[r.ids[0]];
  assert.equal(n.name, "Fill");
  assert.equal(n.light.kind, "point");
  assert.deepEqual(T.children(r.model, "n2"), ["n3", r.ids[0], "n5"]);
  assert.deepEqual(T.children(r.model, r.ids[0]), ["nchild"]);
  assert.equal(r.model.nodes.n1, m.nodes.n1, "untouched nodes keep their identity");
  assert.equal(r.model.materials, m.materials, "untouched maps keep their identity");
  const top = check(m, { op: "node.create", type: "group", scene: "s2", index: 0 }).model;
  assert.equal(T.roots(top, "s2")[0].startsWith("n"), true);
  assert.equal(createNode(m, { type: "camera" }, opts()).model.nodes[createNode(m, { type: "camera" }, opts()).ids[0]].scene, "s1", "the first scene by default");
  refuses(m, { op: "node.create", type: "blob" }, "type");
  refuses(m, { op: "node.create", type: "group", id: "mt1" }, "exists");
  refuses(m, { op: "node.create", type: "group", fields: { parent: "n1" } }, "field");
  refuses(m, { op: "node.create", type: "group", parent: "n404" }, "not-found");
  refuses(m, { op: "node.create", type: "group", parent: "n2", scene: "s2" }, "scene-mismatch");
  refuses(m, { op: "node.create", type: "group", after: "n404" }, "position");
  refuses(m, { op: "node.create", type: "instance" }, "invalid");
  refuses(m, { op: "node.create", type: "light", fields: { light: { kind: "laser" } } }, "invalid");
});

test("node.update: allow-list, dotted paths, exact inverse; anim only as a whole", () => {
  const m = sample();
  const r = check(m, { op: "node.update", id: "n5", set: { "light.power": 1200, "xf.p": [0, 3, 0], name: "Key 2", "light.extra.deep": 1 }, unset: ["note"] });
  assert.equal(r.model.nodes.n5.light.power, 1200);
  assert.equal(r.model.nodes.n5.light.extra.deep, 1);
  assert.deepEqual(r.inverse.unset, ["light.extra"]);
  assert.equal(r.inverse.set.name, "Key");
  assert.equal(r.inverse.set["light.power"], 900);
  assert.equal(updateNode(m, "n5", {}, []).model, m, "a no-op returns the same model");
  refuses(m, { op: "node.update", id: "n5", set: { parent: "n1" } }, "field");
  refuses(m, { op: "node.update", id: "n5", set: { "mods.0": {} } }, "path");
  refuses(m, { op: "node.update", id: "n5", set: { "anim.x": {} } }, "path");
  refuses(m, { op: "node.update", id: "n5", set: { light: 1, "light.power": 2 } }, "path");
  refuses(m, { op: "node.update", id: "n5", set: { "light.power": -5 } }, "invalid");
  refuses(m, { op: "node.update", id: "n1", set: { mats: ["mt404"] } }, "invalid");
  refuses(m, { op: "node.update", id: "n404", set: { name: "x" } }, "not-found");
  check(m, { op: "node.update", id: "n1", set: { anim: {} } });
});

test("anim.set: one channel of a node or a material, removable; exact inverse", () => {
  const m = sample();
  const r = check(m, { op: "anim.set", id: "n9", path: "xf.p.2", track: { kf: [{ t: 0, v: 1 }, { t: 1, v: 2 }] } });
  assert.equal(r.model.nodes.n9.anim["xf.p.2"].kf.length, 2);
  const off = check(m, { op: "anim.set", id: "n1", path: "xf.r.1", track: null });
  assert.deepEqual(off.model.nodes.n1.anim, {});
  check(m, { op: "anim.set", id: "n6", path: "visible", track: { kf: [{ t: 0, v: true }, { t: 1, v: false }] } });
  check(m, { op: "anim.set", id: "mt1", path: "g1.in.ior", track: { kf: [{ t: 0, v: 1.5 }] } });
  refuses(m, { op: "anim.set", id: "n9", path: "a..b", track: null }, "path");
  refuses(m, { op: "anim.set", id: "n9", path: "cam.fov", track: { kf: [{ t: 1, v: 1 }, { t: 0, v: 2 }] } }, "invalid");
  refuses(m, { op: "anim.set", id: "n404", path: "xf.p.0", track: null }, "not-found");
});

test("node.move: reorder, reparent, change scene with the subtree; cycles refused", () => {
  const m = sample();
  const r = check(m, { op: "node.move", ids: ["n9"], parent: null, index: 0 });
  assert.equal(T.roots(r.model, "s1")[0], "n9");
  const into = check(m, { op: "node.move", ids: ["n6", "n7"], parent: "n2", after: "n3" });
  assert.deepEqual(T.children(into.model, "n2"), ["n3", "n6", "n7", "n5"]);
  const scene = check(m, { op: "node.move", ids: ["n2"], parent: null, scene: "s2" });
  assert.equal(scene.model.nodes.n3.scene, "s2");
  assert.equal(scene.model.nodes.n5.scene, "s2");
  assert.deepEqual(T.children(moveNodes(m, ["n5"], { parent: "n2", index: 0 }, opts()).model, "n2"), ["n5", "n3"]);
  refuses(m, { op: "node.move", ids: ["n2"], parent: "n3" }, "cycle");
  refuses(m, { op: "node.move", ids: ["n2"], parent: "n2" }, "cycle");
  refuses(m, { op: "node.move", ids: [] }, "bad-op");
  // a scene's camera that moves to another scene makes the scene invalid
  refuses(m, { op: "node.move", ids: ["n9"], parent: null, scene: "s2" });
});

test("node.move re-keys siblings whose keys collide (concurrent inserts) and the inverse undoes it", () => {
  const m = sample();
  m.nodes.n6.ord = "V";
  m.nodes.n7.ord = "V";
  const r = check(m, { op: "node.move", ids: ["n9"], parent: null, after: "n6" });
  const keys = T.roots(r.model, "s1").map((id) => r.model.nodes[id].ord);
  assert.deepEqual([...keys].sort(), keys);
  assert.equal(new Set(keys).size, keys.length);
});

test("node.delete: subtrees; refused while an instance shows a deleted node", () => {
  const m = sample();
  const r = check(m, { op: "node.delete", ids: ["n7", "n8"] });
  assert.equal(r.model.nodes.n7, undefined);
  refuses(m, { op: "node.delete", ids: ["n3"] }, "in-use");
  refuses(m, { op: "node.delete", ids: ["n2"] }, "in-use");
  const both = check(m, { op: "node.delete", ids: ["n2", "n4"] });
  assert.deepEqual(["n2", "n3", "n4", "n5"].map((id) => both.model.nodes[id]), [undefined, undefined, undefined, undefined]);
  // removing the scene camera leaves a warning, not an error
  const cam = deleteNodes(m, ["n9"], opts());
  assert.ok(validate(cam.model).warnings.some((w) => w.path === "scenes.s1.camera"));
  refuses(m, { op: "node.delete", ids: ["n404"] }, "not-found");
});

test("node.duplicate: deep copies with remapped references, linked duplicates as instances, offsets", () => {
  const m = sample();
  const r = check(m, { op: "node.duplicate", ids: ["n2", "n3"], offset: [1, 0, 0] });
  const copy = r.model.nodes[r.ids[0]];
  assert.deepEqual(r.ids.length, 1, "nested selections copy the topmost node");
  assert.deepEqual(copy.xf.p, [1, 0.12, 0]);
  assert.equal(T.siblings(r.model, copy.id)[T.siblings(r.model, copy.id).indexOf("n2") + 1], copy.id, "right after the source");
  const kids = T.children(r.model, copy.id);
  assert.equal(kids.length, 2);
  assert.deepEqual(kids, [r.map.n3, r.map.n5]);
  assert.ok(kids.every((k) => !m.nodes[k]));
  // references inside the copied set point at the copies
  const mm = check(m, { op: "node.duplicate", ids: ["n1", "n2"] });
  assert.equal(mm.model.nodes[mm.map.n1].mods[1].pivot, mm.map.n2);
  const cam = check(m, { op: "node.duplicate", ids: ["n9", "n1"] });
  assert.equal(cam.model.nodes[cam.map.n9].cam.dof.target, cam.map.n1);
  assert.equal(cam.model.nodes[cam.map.n9].track.target, cam.map.n1);
  // references outside stay
  const alone = check(m, { op: "node.duplicate", ids: ["n9"] });
  assert.equal(alone.model.nodes[alone.ids[0]].cam.dof.target, "n1");
  // linked duplicates (Alt+D)
  const l = duplicateNodes(m, ["n1", "n4"], { linked: true, offset: [0, 0, 1] }, opts());
  assert.deepEqual(validate(l.model).errors, []);
  assert.deepEqual(apply(l.model, l.inverse).model, m);
  const [a, b] = l.ids.map((id) => l.model.nodes[id]);
  assert.deepEqual([a.type, a.of, b.type, b.of], ["instance", "n1", "instance", "n3"]);
  assert.deepEqual(b.mats, ["mt1"]);
  assert.deepEqual(a.xf.p, [0, 0, 1]);
  refuses(m, { op: "node.duplicate", ids: ["n1"], offset: [1, 2] }, "bad-op");
});

test("instances that would contain themselves are refused", () => {
  const m = sample();
  refuses(m, { op: "node.move", ids: ["n4"], parent: "n3" }, "instance-cycle");
  refuses(m, { op: "node.update", id: "n4", set: { of: "n4" } }, "invalid");
  refuses(m, { op: "node.create", type: "instance", parent: "n2", fields: { of: "n2" } }, "instance-cycle");
  // through two instances
  const two = check(m, { op: "node.create", type: "instance", id: "nA", parent: "n2", fields: { of: "n1" } }).model;
  refuses(two, { op: "node.move", ids: ["n2"], parent: "n1" }, "instance-cycle");
});

test("node.insert puts back exact nodes (paste) and refuses taken ids", () => {
  const m = sample();
  const node = { ...m.nodes.n6, id: "n77", ord: "x" };
  const r = check(m, { op: "node.insert", nodes: [node] });
  assert.deepEqual(r.model.nodes.n77, node);
  refuses(m, { op: "node.insert", nodes: [{ ...node, id: "n1" }] }, "exists");
  refuses(m, { op: "node.insert", nodes: [{ ...node, ord: "" }] }, "invalid");
  refuses(m, { op: "node.insert", nodes: [{ ...node, parent: "n404" }] }, "invalid");
});

test("scenes: create, update, move, delete with their nodes; never the last one", () => {
  const m = sample();
  const c = check(m, { op: "scene.create", fields: { name: "Variant", env: "e2" }, index: 0 });
  assert.equal(T.sceneList(c.model)[0].name, "Variant");
  check(m, { op: "scene.update", id: "s2", set: { name: "Spin", render: "r1" } });
  refuses(m, { op: "scene.update", id: "s2", set: { camera: "n1" } }, "invalid");
  refuses(m, { op: "scene.update", id: "s2", set: { ord: "a" } }, "field");
  const mv = check(m, { op: "scene.move", id: "s2", index: 0 });
  assert.deepEqual(T.sceneList(mv.model).map((s) => s.id), ["s2", "s1"]);
  const del = check(m, { op: "scene.delete", id: "s2" });
  assert.deepEqual([del.model.nodes.n10, del.model.nodes.n11, del.model.scenes.s2], [undefined, undefined, undefined]);
  const one = del.model;
  refuses(one, { op: "scene.delete", id: "s1" }, "last-scene");
  refuses(m, { op: "scene.delete", id: "s9" }, "not-found");
});

test("shared entries: create with defaults, update, delete refused while in use", () => {
  const m = sample();
  const mat = check(m, { op: "material.create", fields: { name: "Chrome" } });
  assert.equal(mat.model.materials[mat.ids[0]].graph.nodes.g1.type, "output.pbr");
  assert.match(mat.ids[0], /^mt[0-9a-z]{8}$/);
  check(m, { op: "material.update", id: "mt2", set: { "graph.nodes.g1.in.roughness": 0.9, side: "front" } });
  refuses(m, { op: "material.update", id: "mt2", set: { model: "phong" } }, "invalid");
  refuses(m, { op: "material.update", id: "mt2", set: { "anim.x": 1 } }, "path");
  refuses(m, { op: "material.delete", ids: ["mt2"] }, "in-use");
  const freed = applyAll(m, [{ op: "node.update", id: "n3", set: { mats: [] } }, { op: "node.update", id: "n6", set: { mats: ["mt1"] } }, { op: "material.delete", ids: ["mt2"] }], opts());
  assert.equal(freed.model.materials.mt2, undefined);
  assert.deepEqual(apply(freed.model, freed.inverse).model, m);
  // meshes come from mesh-body.js
  const { id: _id, ...fields } = meshEntrySync(CUBE, { id: "x", name: "Cube 2" });
  const mesh = check(m, { op: "mesh.create", id: "m2", fields });
  assert.ok(mesh.model.meshes.m2.body instanceof Uint8Array);
  assert.equal(mesh.model.meshes.m2.body, fields.body, "bytes are shared, never copied");
  refuses(m, { op: "mesh.create", fields: { name: "No hash" } }, "invalid");
  refuses(m, { op: "mesh.delete", ids: ["m1"] }, "in-use");
  refuses(m, { op: "mesh.update", id: "m1", set: { "counts.f": 4000001 } }, "invalid");
  // media, textures, environments, renders, shaders
  const bytes = new Uint8Array(10);
  const media = check(m, { op: "media.create", id: "md9", fields: { mime: "image/png", name: "x.png", size: 10, bytes } });
  assert.equal(media.model.media.md9.bytes, bytes);
  refuses(m, { op: "media.create", fields: { mime: "image/bmp" } }, "invalid");
  refuses(m, { op: "media.delete", ids: ["md1"] }, "in-use");
  refuses(m, { op: "media.delete", ids: ["md2"] }, "in-use");
  check(m, { op: "texture.create", fields: { media: "md1", color: "linear" } });
  refuses(m, { op: "texture.delete", ids: ["t1"] }, "in-use");
  check(m, { op: "env.update", id: "e2", set: { intensity: 2 } });
  refuses(m, { op: "env.delete", ids: ["e2"] }, "in-use");
  check(m, { op: "render.update", id: "r1", set: { tier: "quality", "shadows.cascades": 4 } });
  refuses(m, { op: "render.update", id: "r1", set: { tier: "ultra" } }, "invalid");
  refuses(m, { op: "shader.delete", ids: ["sh1"] }, "in-use");
  check(m, { op: "shader.create", fields: { name: "Waves", wgsl: "fn waves() -> f32 { return 1.0; }" } });
  refuses(m, { op: "shader.update", id: "sh1", set: { glsl: "x".repeat(40000) } }, "invalid");
  refuses(m, { op: "texture.create", fields: { bogus: 1 } }, "field");
  refuses(m, { op: "texture.update", id: "t404", set: { mip: false } }, "not-found");
});

test("meta and timeline updates are validated and exactly reversible", () => {
  const m = sample();
  check(m, { op: "meta.update", set: { title: "Renamed" } });
  refuses(m, { op: "meta.update", set: { unit: "cm" } }, "field");
  refuses(m, { op: "meta.update", set: { title: 5 } }, "invalid");
  check(m, { op: "timeline.update", set: { fps: 24, end: 10, markers: [] } });
  refuses(m, { op: "timeline.update", set: { fps: 0 } }, "invalid");
  refuses(m, { op: "timeline.update", set: { end: -1 } }, "invalid");
});

test("batch is atomic; restore is exact", () => {
  const m = sample();
  assert.throws(() => applyAll(m, [{ op: "node.update", id: "n1", set: { name: "A" } }, { op: "node.delete", ids: ["n404"] }]));
  assert.equal(m.nodes.n1.name, "Bottle", "the input never changes");
  const r = check(m, { op: "batch", ops: [{ op: "node.create", type: "group", id: "nG" }, { op: "node.move", ids: ["n6"], parent: "nG" }, { op: "node.update", id: "nG", set: { name: "Texts" } }] });
  assert.deepEqual(T.children(r.model, "nG"), ["n6"]);
  check(m, { op: "restore", nodes: { n7: null }, meta: { ...m.meta, title: "T" }, timeline: null });
  refuses(m, { op: "restore", nodes: { n2: null } }, "orphans");
  refuses(m, { op: "restore", scenes: { s2: null } }, "orphans");
  refuses(m, { op: "restore", nodes: { n7: { id: "n8" } } }, "bad-op");
  assert.equal(apply(m, { op: "batch", ops: [] }).model, m);
});

test("limits are enforced by the operations", () => {
  const m = sample();
  const many = Array.from({ length: S.LIMITS.mods + 1 }, (_, i) => ({ ...S.modDefaults("weld"), id: `d${i}` }));
  refuses(m, { op: "node.update", id: "n3", set: { mods: many } }, "invalid");
  refuses(m, { op: "node.update", id: "n8", set: { "emit.count": S.LIMITS.particles + 1 } }, "invalid");
  let deep = m;
  let parent = null;
  for (let i = 0; i < S.LIMITS.depth; i++) {
    const r = apply(deep, { op: "node.create", type: "group", parent, scene: "s2" }, opts(i));
    deep = r.model;
    parent = r.ids[0];
  }
  refuses(deep, { op: "node.create", type: "group", parent }, "depth");
});

// ------------------------------------------------------------------------------------------------ property tests

function randomOp(model, rnd) {
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const nodes = Object.keys(model.nodes);
  const scenes = Object.keys(model.scenes);
  const mats = Object.keys(model.materials);
  const node = () => pick(nodes);
  const pos = () => (rnd() < 0.3 ? { index: Math.floor(rnd() * 4) - 1 } : rnd() < 0.5 && nodes.length ? { after: node() } : {});
  const k = Math.floor(rnd() * 16);
  switch (k) {
    case 0:
    case 1: {
      const type = pick(S.NODE_TYPES.filter((t) => t !== "instance"));
      return { op: "node.create", type, parent: rnd() < 0.5 && nodes.length ? node() : null, scene: pick(scenes), ...pos(), ...(rnd() < 0.3 ? { children: [{ type: "group" }, { type: "light" }] } : {}) };
    }
    case 2:
      return { op: "node.create", type: "instance", parent: rnd() < 0.5 && nodes.length ? node() : null, fields: { of: node() } };
    case 3:
      return { op: "node.update", id: node(), set: { name: `N${Math.floor(rnd() * 100)}`, "xf.p": [rnd(), rnd() * 2, -rnd()], visible: rnd() < 0.5 } };
    case 4:
      return { op: "node.update", id: node(), set: { mats: rnd() < 0.5 && mats.length ? [pick(mats)] : [] } };
    case 5:
    case 6: {
      const ids = [node(), ...(rnd() < 0.3 ? [node()] : [])];
      return { op: "node.move", ids, parent: rnd() < 0.5 ? node() : null, scene: pick(scenes), ...pos() };
    }
    case 7:
      return { op: "node.delete", ids: [node(), ...(rnd() < 0.2 ? [node()] : [])] };
    case 8:
      return { op: "node.duplicate", ids: [node()], linked: rnd() < 0.4, ...(rnd() < 0.5 ? { offset: [1, 0, 0] } : {}) };
    case 9:
      return { op: "anim.set", id: node(), path: pick(["xf.p.0", "xf.r.1", "visible", "light.power"]), track: rnd() < 0.2 ? null : { kf: [{ t: 0, v: 0 }, { t: 1 + rnd(), v: rnd() }] } };
    case 10:
      return rnd() < 0.5 ? { op: "scene.create", fields: { name: "S" }, index: Math.floor(rnd() * 3) } : { op: "scene.move", id: pick(scenes), index: Math.floor(rnd() * 3) };
    case 11:
      return { op: "scene.delete", id: pick(scenes) };
    case 12:
      return rnd() < 0.5 ? { op: "material.create", fields: { name: "M" } } : { op: "material.delete", ids: [pick(mats.length ? mats : ["mt1"])] };
    case 13:
      return { op: "scene.update", id: pick(scenes), set: { camera: rnd() < 0.5 ? null : node() } };
    case 14:
      return { op: "timeline.update", set: { end: 1 + Math.floor(rnd() * 10) } };
    default:
      return { op: "batch", ops: [randomOp(model, rnd), randomOp(model, rnd)] };
  }
}

function invariants(model, label) {
  const v = validate(model);
  assert.deepEqual(v.errors, [], `${label}: ${JSON.stringify(v.errors.slice(0, 3))}`);
  // the cached index matches a rebuilt one, and siblings are sorted by strictly increasing keys
  const cached = T.indexOf(model);
  const fresh = T.Index.build(model.nodes);
  assert.deepEqual([...cached.map.entries()].sort(), [...fresh.map.entries()].sort(), `${label}: index`);
  for (const ids of fresh.map.values()) {
    const keys = ids.map((id) => model.nodes[id].ord);
    for (let i = 1; i < keys.length; i++) assert.ok(keys[i - 1] < keys[i], `${label}: order keys ${keys}`);
  }
  // no parent cycles: every node reaches its scene root
  for (const id of Object.keys(model.nodes)) assert.ok(T.ancestors(model, id).length === T.depthOf(model, id) && !T.ancestors(model, id).includes(id));
}

test("property: random operation sequences keep the model valid and every inverse restores the input", () => {
  let applied = 0;
  let refused = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    const rnd = seededRandom(seed * 7919);
    let model = sample();
    const history = [];
    for (let step = 0; step < 150; step++) {
      const op = randomOp(model, rnd);
      const before = model;
      const frozen = JSON.stringify(before);
      let r;
      try {
        r = apply(model, op, { random: rnd });
      } catch (e) {
        assert.ok(e instanceof OpError, `seed ${seed} step ${step} ${op.op}: ${e.stack}`);
        assert.equal(JSON.stringify(before), frozen, "a refused operation changes nothing");
        refused++;
        continue;
      }
      applied++;
      assert.equal(JSON.stringify(before), frozen, "the input is never mutated");
      invariants(r.model, `seed ${seed} step ${step} ${op.op}`);
      assert.deepEqual(apply(r.model, r.inverse).model, before, `seed ${seed} step ${step} ${op.op}: inverse`);
      history.push({ before, inverse: r.inverse });
      model = r.model;
    }
    // undo everything, newest first
    for (const h of history.reverse()) {
      model = apply(model, h.inverse).model;
      assert.deepEqual(model, h.before);
    }
    assert.deepEqual(model, sample());
  }
  assert.ok(applied > 400, `applied ${applied}`);
  assert.ok(refused > 10, `refused ${refused}`);
});
