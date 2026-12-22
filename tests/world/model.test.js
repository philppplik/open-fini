// World Studio document model (docs/concepts/world-studio.md §3 and §14, task T1): schema factories, ids, the tree index
// and world matrices, validation (every malformed variant of the sample is rejected with a path), migrations, stable
// serialization, the .ofini container (mesh bodies as parts) and the Doctor, `ofini info` and `ofini validate`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as S from "../../app/src/engine/world/schema.js";
import { newId, isId, seededRandom, ID_PREFIX } from "../../app/src/engine/world/ids.js";
import * as T from "../../app/src/engine/world/tree.js";
import { validate, nodeProblems, entryProblems, isColor, isHash } from "../../app/src/engine/world/validate.js";
import { migrate, MIGRATIONS } from "../../app/src/engine/world/migrate.js";
import { canonical, stringify, parse, round6 } from "../../app/src/engine/world/serialize.js";
import { loadModel, storeModel, bodyProblems, MEDIA_DIR, MESH_DIR, KIND } from "../../app/src/engine/world/format.js";
import { writeBody, partName } from "../../app/src/engine/world/mesh-body.js";
import { unzipSync, strFromU8 } from "../../app/vendor/fflate/fflate.js";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { diagnoseFile } from "../../app/src/core/doctor/file.js";
import { readOfini, writeOfini } from "../../cli/lib/project.mjs";
import { projectText, formatsFor } from "../../cli/lib/export.mjs";
import { main } from "../packaging/_ofini-runner.js";
import { CUBE } from "./fixtures/cube.js";

const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/schema-1/sample.json", import.meta.url), "utf8"));
const sample = () => structuredClone(SAMPLE);
const codes = (r) => r.errors.map((e) => e.code);
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const HDR = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n");
const withBodies = () => {
  const m = sample();
  m.meshes.m1.body = writeBody(CUBE);
  m.media.md1.bytes = PNG;
  m.media.md2.bytes = HDR;
  return m;
};

test("the engine imports in plain Node without a DOM or GPU", () => {
  assert.equal(typeof globalThis.document, "undefined");
  assert.equal(typeof globalThis.navigator?.gpu, "undefined");
  assert.equal(S.SCHEMA_VERSION, 1);
  assert.equal(KIND, "world");
  assert.equal(MEDIA_DIR, "office/world/media/");
  assert.equal(MESH_DIR, "office/world/mesh/");
});

test("ids: type prefix plus 8 base-36 characters, unique, deterministic with a seed", () => {
  const a = newId(ID_PREFIX.material, null, seededRandom(3));
  assert.match(a, /^mt[0-9a-z]{8}$/);
  assert.equal(newId("mt", null, seededRandom(3)), a);
  assert.notEqual(newId("mt", new Set([a]), seededRandom(3)), a);
  assert.ok(isId("n1") && isId("mt1") && isId("md2"));
  for (const bad of ["", "1n", "n.1", 7, null]) assert.equal(isId(bad), false);
  assert.deepEqual([ID_PREFIX.scene, ID_PREFIX.node, ID_PREFIX.mesh, ID_PREFIX.media], ["s", "n", "m", "md"]);
});

test("emptyDocument is valid, with a scene, a camera, a light, an environment and render settings", () => {
  const m = S.emptyDocument({ title: "T", created: "2026-01-01T00:00:00Z", random: seededRandom(1) });
  assert.deepEqual(validate(m), { ok: true, errors: [], warnings: [], truncated: false });
  const [scene] = Object.values(m.scenes);
  assert.equal(m.nodes[scene.camera].type, "camera");
  assert.equal(Object.keys(m.nodes).length, 2);
  assert.deepEqual(m.meta.unit + m.meta.up, "m+Y");
  const bare = S.emptyDocument({ starter: false, random: seededRandom(2) });
  assert.equal(Object.keys(bare.nodes).length, 0);
  assert.equal(validate(bare).ok, true);
  assert.match(S.emptyDocument().meta.created, /^\d{4}-/);
});

test("defaults: every node type, primitive, modifier and entry kind gives a valid value", () => {
  const m = S.emptyDocument({ starter: false, random: seededRandom(4) });
  const scene = Object.keys(m.scenes)[0];
  for (const type of S.NODE_TYPES) {
    const n = { ...S.nodeDefaults(type), id: "n1", type, scene, parent: null, ord: "V" };
    if (type === "instance") continue; // needs a target
    assert.deepEqual(nodeProblems(m, n), [], type);
  }
  for (const kind of S.PRIM_KINDS) assert.deepEqual(nodeProblems(m, { ...S.nodeDefaults("mesh"), prim: S.primDefaults(kind), id: "n1", type: "mesh", scene, parent: null, ord: "V" }), [], kind);
  const mods = S.MOD_TYPES.map((t, i) => ({ ...S.modDefaults(t), id: `d${i}` }));
  assert.deepEqual(nodeProblems(m, { ...S.nodeDefaults("mesh"), mods, id: "n1", type: "mesh", scene, parent: null, ord: "V" }), []);
  for (const kind of S.LIGHT_KINDS) assert.deepEqual(nodeProblems(m, { ...S.nodeDefaults("light"), light: S.lightDefaults(kind), id: "n1", type: "light", scene, parent: null, ord: "V" }), [], kind);
  for (const kind of ["material", "shader", "texture", "env", "render"]) assert.deepEqual(entryProblems(m, kind, { ...S.entryDefaults(kind), id: "x1" }), [], kind);
  for (const tier of S.RENDER_TIERS) assert.deepEqual(entryProblems(m, "render", { ...S.renderDefaults(tier), id: "r9" }), [], tier);
  assert.throws(() => S.nodeDefaults("blob"));
  assert.throws(() => S.primDefaults("blob"));
  assert.throws(() => S.modDefaults("blob"));
  assert.equal(S.field({}, "visible"), true);
  assert.deepEqual(S.field({}, "xf").s, [1, 1, 1]);
  assert.ok(S.UPDATABLE_FIELDS.includes("xf") && !S.UPDATABLE_FIELDS.includes("parent") && !S.UPDATABLE_FIELDS.includes("scene"));
});

test("the sample (every schema area) validates without errors or warnings", () => {
  const r = validate(sample());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.ok(isColor("#ffffff") && !isColor("white") && isHash(SAMPLE.meshes.m1.hash) && !isHash("sha256-abc"));
});

test("tree: ordered children, scene roots, ancestors, walks and a cached index", () => {
  const m = sample();
  assert.deepEqual(T.roots(m, "s1"), ["n1", "n2", "n4", "n6", "n7", "n8", "n9"]);
  assert.deepEqual(T.children(m, "n2"), ["n3", "n5"]);
  assert.deepEqual(T.siblings(m, "n5"), ["n3", "n5"]);
  assert.deepEqual(T.ancestors(m, "n3"), ["n2"]);
  assert.equal(T.depthOf(m, "n3"), 1);
  assert.ok(T.isInside(m, "n5", "n2") && !T.isInside(m, "n2", "n5"));
  assert.deepEqual(T.descendants(m, "n2"), ["n3", "n5"]);
  assert.deepEqual(T.topmost(m, ["n3", "n2", "n9"]), ["n2", "n9"]);
  assert.deepEqual(T.subtree(m, ["n5", "n2"]), ["n2", "n3", "n5"]);
  const seen = [];
  T.walk(m, "s1", (n, d) => void seen.push(`${n.id}:${d}`));
  assert.deepEqual(seen, ["n1:0", "n2:0", "n3:1", "n5:1", "n4:0", "n6:0", "n7:0", "n8:0", "n9:0"]);
  assert.deepEqual(T.sceneList(m).map((s) => s.id), ["s1", "s2"]);
  assert.equal(T.indexOf(m), T.indexOf(m), "cached per revision");
  const s = T.summarize(m);
  assert.deepEqual([s.scenes, s.nodes, s.meshes, s.faces, s.materials, s.cameras, s.lights, s.channels, s.keyframes], [2, 11, 1, 6, 2, 1, 1, 4, 8]);
  assert.deepEqual(T.summarize(null).nodes, 0);
});

const close = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

test("world matrices: Euler degrees in three.js order, quaternions win, parents compose", () => {
  // +90° about Y turns +X into −Z (right-handed, +Y up)
  assert.ok(close(T.transformPoint(T.localMatrix({ p: [0, 0, 0], r: [0, 90, 0], s: [1, 1, 1], ro: "XYZ" }), [1, 0, 0]), [0, 0, -1]));
  // XYZ = Rx · Ry · Rz: Z is applied first
  const p = T.transformPoint(T.localMatrix({ p: [0, 0, 0], r: [90, 0, 90], s: [1, 1, 1], ro: "XYZ" }), [1, 0, 0]);
  assert.ok(close(p, [0, 0, 1]), String(p));
  const q = T.transformPoint(T.localMatrix({ p: [0, 0, 0], r: [90, 0, 90], s: [1, 1, 1], ro: "ZYX" }), [1, 0, 0]);
  assert.ok(close(q, [0, 1, 0]), String(q));
  // a quaternion in xf.q wins over xf.r
  const quat = T.eulerToQuat([0, 45, 0], "XYZ");
  assert.ok(close(T.localMatrix({ p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ", q: quat }), T.localMatrix({ p: [0, 0, 0], r: [0, 45, 0], s: [1, 1, 1], ro: "XYZ" })));
  // scale, then rotation, then translation; children inherit their parents' transforms
  assert.ok(close(T.transformPoint(T.localMatrix({ p: [1, 2, 3], r: [0, 0, 0], s: [2, 2, 2], ro: "XYZ" }), [1, 1, 1]), [3, 4, 5]));
  const m = sample();
  const w = T.worldMatrix(m, "n3");
  assert.ok(close(w, T.multiply(T.localMatrix(m.nodes.n2.xf), T.localMatrix(m.nodes.n3.xf))));
  assert.deepEqual(T.worldMatrix(m, "n3"), w, "cached and stable");
  assert.deepEqual(T.localMatrix(undefined), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
});

// [description, mutation, expected error path, expected code]; a mutation may return { [REPLACE]: value } instead
const REPLACE = Symbol("replace");
const MALFORMED = [
  ["not an object", () => ({ [REPLACE]: 5 }), "", "object"],
  ["schema missing", (m) => delete m.schema, "schema", "schema"],
  ["unit not meters", (m) => (m.meta.unit = "cm"), "meta.unit", "enum"],
  ["no scenes", (m) => ((m.scenes = {}), (m.nodes = {})), "scenes", "no-scenes"],
  ["nodes not an object", (m) => (m.nodes = []), "nodes", "object"],
  ["scene id mismatch", (m) => (m.scenes.s2.id = "s9"), "scenes.s2.id", "id-key"],
  ["scene ord invalid", (m) => (m.scenes.s2.ord = "a0"), "scenes.s2.ord", "ord"],
  ["scene env missing", (m) => (m.scenes.s1.env = "e9"), "scenes.s1.env", "missing-env"],
  ["scene render missing", (m) => (m.scenes.s1.render = "r9"), "scenes.s1.render", "missing-render"],
  ["scene camera not a camera", (m) => (m.scenes.s1.camera = "n1"), "scenes.s1.camera", "camera"],
  ["scene camera in another scene", (m) => (m.scenes.s2.camera = "n9"), "scenes.s2.camera", "scene-mismatch"],
  ["node id mismatch", (m) => (m.nodes.n6.id = "n99"), "nodes.n6.id", "id-key"],
  ["unknown node type", (m) => (m.nodes.n6.type = "blob"), "nodes.n6.type", "enum"],
  ["missing scene", (m) => (m.nodes.n6.scene = "s9"), "nodes.n6.scene", "missing-scene"],
  ["missing parent", (m) => (m.nodes.n6.parent = "n404"), "nodes.n6.parent", "missing-parent"],
  ["parent in another scene", (m) => (m.nodes.n11.parent = "n1"), "nodes.n11.scene", "scene-mismatch"],
  ["own parent", (m) => (m.nodes.n6.parent = "n6"), "nodes.n6.parent", "cycle"],
  ["parent cycle", (m) => (m.nodes.n2.parent = "n3"), "nodes.n2.parent", "cycle"],
  ["bad ord", (m) => (m.nodes.n6.ord = ""), "nodes.n6.ord", "ord"],
  ["visible not boolean", (m) => (m.nodes.n6.visible = 1), "nodes.n6.visible", "bool"],
  ["position not a vector", (m) => (m.nodes.n1.xf.p = [0, 0]), "nodes.n1.xf.p", "vector"],
  ["position NaN", (m) => (m.nodes.n1.xf.p[1] = null), "nodes.n1.xf.p[1]", "number"],
  ["rotation order", (m) => (m.nodes.n1.xf.ro = "XXY"), "nodes.n1.xf.ro", "enum"],
  ["zero quaternion", (m) => (m.nodes.n2.xf.q = [0, 0, 0, 0]), "nodes.n2.xf.q", "quaternion"],
  ["mesh and prim", (m) => (m.nodes.n1.prim = { kind: "box" }), "nodes.n1", "mesh-source"],
  ["neither mesh nor prim", (m) => delete m.nodes.n3.prim, "nodes.n3", "mesh-source"],
  ["missing mesh", (m) => (m.nodes.n1.mesh = "m9"), "nodes.n1.mesh", "missing-mesh"],
  ["unknown primitive", (m) => (m.nodes.n3.prim.kind = "blob"), "nodes.n3.prim.kind", "enum"],
  ["unknown primitive parameter", (m) => (m.nodes.n3.prim.segs = 12), "nodes.n3.prim.segs", "unknown-param"],
  ["primitive parameter text", (m) => (m.nodes.n3.prim.radius = "big"), "nodes.n3.prim.radius", "number"],
  ["missing material", (m) => (m.nodes.n1.mats[0] = "mt9"), "nodes.n1.mats[0]", "missing-material"],
  ["unknown modifier", (m) => (m.nodes.n1.mods[0].type = "melt"), "nodes.n1.mods[0].type", "enum"],
  ["duplicate modifier id", (m) => (m.nodes.n1.mods[1].id = "d1"), "nodes.n1.mods[1].id", "duplicate"],
  ["subsurf level out of range", (m) => (m.nodes.n1.mods[0].render = 9), "nodes.n1.mods[0].render", "range"],
  ["modifier choice", (m) => (m.nodes.n1.mods[2].limit = "always"), "nodes.n1.mods[2].limit", "enum"],
  ["mirror axes", (m) => (m.nodes.n1.mods[1].axes = [1, 0, 0]), "nodes.n1.mods[1].axes", "vector"],
  ["too many modifiers", (m) => (m.nodes.n3.mods = Array.from({ length: 33 }, (_, i) => ({ ...S.modDefaults("weld"), id: `d${i}` }))), "nodes.n3.mods", "limit"],
  ["instance target missing", (m) => (m.nodes.n4.of = "n404"), "nodes.n4.of", "missing-node"],
  ["instance of itself", (m) => (m.nodes.n4.of = "n4"), "nodes.n4.of", "instance-cycle"],
  ["instance inside its target", (m) => ((m.nodes.n4.parent = "n2"), (m.nodes.n4.of = "n2")), "nodes.n4.of", "instance-cycle"],
  ["camera fov", (m) => (m.nodes.n9.cam.fov = 200), "nodes.n9.cam.fov", "range"],
  ["camera far before near", (m) => (m.nodes.n9.cam.far = 0.001), "nodes.n9.cam.far", "range"],
  ["light kind", (m) => (m.nodes.n5.light.kind = "laser"), "nodes.n5.light.kind", "enum"],
  ["light color", (m) => (m.nodes.n5.light.color = "warm"), "nodes.n5.light.color", "color"],
  ["light power negative", (m) => (m.nodes.n5.light.power = -1), "nodes.n5.light.power", "range"],
  ["shadow resolution", (m) => (m.nodes.n5.light.shadow.res = 100000), "nodes.n5.light.shadow.res", "range"],
  ["text size", (m) => (m.nodes.n6.text.size = 0), "nodes.n6.text.size", "range"],
  ["shape op", (m) => (m.nodes.n7.op.kind = "melt"), "nodes.n7.op.kind", "enum"],
  ["too many particles", (m) => (m.nodes.n8.emit.count = 2000000), "nodes.n8.emit.count", "limit"],
  ["particle seed", (m) => (m.nodes.n8.emit.seed = 1.5), "nodes.n8.emit.seed", "integer"],
  ["ref doc", (m) => (m.nodes.n10.doc = 5), "nodes.n10.doc", "string"],
  ["probe kind", (m) => (m.nodes.n11.probe.kind = "sphere"), "nodes.n11.probe.kind", "enum"],
  ["anim path", (m) => (m.nodes.n1.anim["xf..r"] = { kf: [] }), "nodes.n1.anim.xf..r", "anim-path"],
  ["keyframes out of order", (m) => (m.nodes.n1.anim["xf.r.1"].kf[1].t = 0), "nodes.n1.anim.xf.r.1.kf[1].t", "kf-order"],
  ["keyframe value", (m) => (m.nodes.n5.anim["light.power"].kf[0].v = "on"), "nodes.n5.anim.light.power.kf[0].v", "number"],
  ["mesh hash", (m) => (m.meshes.m1.hash = "md5-1"), "meshes.m1.hash", "hash"],
  ["mesh faces over the limit", (m) => (m.meshes.m1.counts.f = 4000001), "meshes.m1.counts.f", "limit"],
  ["mesh corners too few", (m) => (m.meshes.m1.counts.c = 10), "meshes.m1.counts.c", "counts"],
  ["mesh chunk count", (m) => (m.meshes.m1.chunks = []), "meshes.m1.chunks", "chunks"],
  ["mesh bounds inverted", (m) => (m.meshes.m1.bounds = [[1, 1, 1], [0, 0, 0]]), "meshes.m1.bounds", "bounds"],
  ["too many UV sets", (m) => (m.meshes.m1.attrs.uv = Array.from({ length: 9 }, (_, i) => `UV${i}`)), "meshes.m1.attrs.uv", "limit"],
  ["mesh body size", (m) => (m.meshes.m1.body = new Uint8Array(3)), "meshes.m1.body", "body-size"],
  ["material model", (m) => (m.materials.mt1.model = "phong"), "materials.mt1.model", "enum"],
  ["material without output", (m) => delete m.materials.mt2.graph.nodes.g1, "materials.mt2.graph.nodes", "output"],
  ["material with two outputs", (m) => (m.materials.mt1.graph.nodes.g2.type = "output.unlit"), "materials.mt1.graph.nodes", "output"],
  ["graph node type", (m) => (m.materials.mt1.graph.nodes.g2.type = "Noise"), "materials.mt1.graph.nodes.g2.type", "graph-type"],
  ["custom node without shader", (m) => (m.materials.mt1.graph.nodes.g4.type = "custom.sh9"), "materials.mt1.graph.nodes.g4.type", "missing-shader"],
  ["texture input missing", (m) => (m.materials.mt1.graph.nodes.g5.in.texture.tex = "t9"), "materials.mt1.graph.nodes.g5.in.texture.tex", "missing-texture"],
  ["link to a missing node", (m) => m.materials.mt1.graph.links.push(["g9", "value", "g1", "metallic"]), "materials.mt1.graph.links[3][0]", "missing-graph-node"],
  ["link shape", (m) => m.materials.mt1.graph.links.push(["g2", "value"]), "materials.mt1.graph.links[3]", "link"],
  ["two links into one input", (m) => m.materials.mt1.graph.links.push(["g2", "value", "g1", "roughness"]), "materials.mt1.graph.links[3]", "duplicate"],
  ["graph cycle", (m) => m.materials.mt1.graph.links.push(["g3", "value", "g2", "scale"]), "materials.mt1.graph.links", "graph-cycle"],
  ["graph too large", (m) => Object.assign(m.materials.mt2.graph.nodes, Object.fromEntries(Array.from({ length: 512 }, (_, i) => [`x${i}`, { id: `x${i}`, type: "math.add" }]))), "materials.mt2.graph.nodes", "limit"],
  ["shader without source", (m) => (delete m.shaders.sh1.wgsl, delete m.shaders.sh1.glsl), "shaders.sh1", "shader-source"],
  ["shader source too long", (m) => (m.shaders.sh1.glsl = "x".repeat(32769)), "shaders.sh1.glsl", "limit"],
  ["shader socket type", (m) => (m.shaders.sh1.inputs[0].type = "matrix"), "shaders.sh1.inputs[0].type", "enum"],
  ["shader socket twice", (m) => (m.shaders.sh1.inputs[1].name = "uv"), "shaders.sh1.inputs[1].name", "duplicate"],
  ["texture media missing", (m) => (m.textures.t1.media = "md9"), "textures.t1.media", "missing-media"],
  ["texture too large", (m) => (m.media.md1.w = 9000), "textures.t1.media", "limit"],
  ["texture wrap", (m) => (m.textures.t1.wrap = ["repeat", "spiral"]), "textures.t1.wrap[1]", "enum"],
  ["too many textures", (m) => Object.assign(m.textures, Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`tx${i}`, { id: `tx${i}`, media: null, color: "srgb" }]))), "textures", "limit"],
  ["hdri without media", (m) => delete m.envs.e1.media, "envs.e1.media", "reference"],
  ["hdri too large", (m) => (m.media.md2.h = 8192), "envs.e1.media", "limit"],
  ["env background", (m) => (m.envs.e1.bg = "video"), "envs.e1.bg", "enum"],
  ["render tier", (m) => (m.renders.r1.tier = "ultra"), "renders.r1.tier", "enum"],
  ["render size", (m) => (m.renders.r1.size = [0, 1080]), "renders.r1.size[0]", "range"],
  ["post pass type", (m) => (m.renders.r1.post[0].type = "lens-flare"), "renders.r1.post[0].type", "enum"],
  ["post pass ids", (m) => (m.renders.r1.post[1].id = "pp1"), "renders.r1.post[1].id", "duplicate"],
  ["media type", (m) => (m.media.md1.mime = "image/bmp"), "media.md1.mime", "mime"],
  ["media hash", (m) => (m.media.md1.hash = "abc"), "media.md1.hash", "hash"],
  ["timeline fps", (m) => (m.timeline.fps = 0), "timeline.fps", "range"],
  ["timeline end before start", (m) => (m.timeline.end = -1), "timeline.end", "range"],
  ["marker time", (m) => (m.timeline.markers[0].t = "2s"), "timeline.markers[0].t", "number"],
  ["id used twice across maps", (m) => (m.materials.n1 = { ...m.materials.mt2, id: "n1" }), "materials.n1", "duplicate-id"],
];

test("every malformed variant of the sample is rejected with the path of the problem", () => {
  for (const [what, mutate, path, code] of MALFORMED) {
    const m = sample();
    const out = mutate(m);
    const r = validate(out && typeof out === "object" && REPLACE in out ? out[REPLACE] : m);
    assert.equal(r.ok, false, `${what}: expected an error`);
    assert.ok(
      r.errors.some((e) => e.path === path && e.code === code),
      `${what}: expected ${code} at “${path}”, got ${JSON.stringify(r.errors.map((e) => [e.path, e.code]))}`,
    );
    for (const e of r.errors) assert.equal(typeof e.message, "string");
  }
});

test("soft references are warnings and unknown fields are kept silently", () => {
  const m = sample();
  m.nodes.n1.mods[1].pivot = "n404";
  m.nodes.n9.cam.dof.target = "n404";
  m.scenes.s1.camera = "n404";
  m.nodes.n1.futureField = { x: 1 };
  m.futureMap = {};
  const r = validate(m);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.warnings.map((w) => w.path).sort(), ["nodes.n1.mods[1].pivot", "nodes.n9.cam.dof.target", "scenes.s1.camera"]);
  assert.ok(stringify(m).includes("futureField"));
});

test("limits: node count, keyframes and channels, faces per document; maxProblems truncates", () => {
  const lim = { ...S.LIMITS, nodes: 5 };
  assert.ok(codes(validate(sample(), { limits: lim })).includes("limit"));
  assert.ok(codes(validate(sample(), { limits: { ...S.LIMITS, keyframes: 3 } })).includes("limit"));
  assert.ok(codes(validate(sample(), { limits: { ...S.LIMITS, channels: 2 } })).includes("limit"));
  assert.ok(codes(validate(sample(), { limits: { ...S.LIMITS, facesPerDocument: 5 } })).includes("limit"));
  const m = sample();
  for (const n of Object.values(m.nodes)) n.visible = 1;
  const r = validate(m, { maxProblems: 3 });
  assert.equal(r.errors.length, 3);
  assert.equal(r.truncated, true);
});

test("migrate: current schema unchanged, newer read-only, steps run in order, unreadable throws", () => {
  const m = sample();
  const same = migrate(m);
  assert.equal(same.model, m);
  assert.deepEqual([same.from, same.to, same.newer, same.readOnly], [1, 1, false, false]);
  assert.deepEqual(MIGRATIONS, {});
  const newer = migrate({ ...m, schema: 3 });
  assert.equal(newer.newer, true);
  assert.equal(newer.readOnly, true);
  assert.match(newer.notes[0], /newer version/);
  const stepped = migrate({ ...m, schema: 1 }, { target: 3, migrations: { 1: (x, notes) => (notes.push("one"), { ...x, a: 1 }), 2: (x) => ({ ...x, b: 2 }) } });
  assert.deepEqual([stepped.model.schema, stepped.model.a, stepped.model.b, stepped.notes], [3, 1, 2, ["one"]]);
  assert.throws(() => migrate({ ...m, schema: 1 }, { target: 2 }), /No migration/);
  assert.throws(() => migrate(null), /not an object/);
  assert.throws(() => migrate({ nodes: {} }), /schema/);
});

test("serialize → parse → serialize is byte-identical; key order does not matter; transforms keep 6 decimals", () => {
  const text = stringify(sample(), { pretty: true });
  assert.equal(stringify(parse(text), { pretty: true }), text);
  assert.equal(stringify(parse(stringify(sample()))), stringify(sample()));
  const reverse = (v) => (Array.isArray(v) ? v.map(reverse) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverse(x)])) : v);
  assert.equal(stringify(reverse(sample())), stringify(sample()));
  assert.deepEqual(Object.keys(canonical(reverse(sample()))), S.TOP_FIELDS);
  assert.deepEqual(Object.keys(canonical(sample()).nodes.n1).slice(0, 6), ["id", "type", "name", "scene", "parent", "ord"]);
  const m = sample();
  m.nodes.n1.xf.p = [0.1 + 0.2, -0, 1.23456789];
  const c = canonical(m).nodes.n1.xf.p;
  assert.deepEqual(c, [0.3, 0, 1.234568]);
  assert.ok(Object.is(round6(-0.0000001), 0));
  assert.equal(round6(1e12 + 0.5), 1e12 + 0.5);
  // binary data stays in the canonical model but never reaches the JSON
  const b = withBodies();
  assert.ok(canonical(b).meshes.m1.body instanceof Uint8Array);
  assert.ok(!stringify(b).includes('"body"') && !stringify(b).includes('"bytes"'));
  assert.equal(stringify(b), stringify(sample()));
});

test("loadModel and storeModel: container fields removed, validated, newer read-only", () => {
  const raw = { ...storeModel(sample()), kind: "world", _raw: true, media: { ...SAMPLE.media, md1: { ...SAMPLE.media.md1, file: `${MEDIA_DIR}md1.png` } } };
  const r = loadModel(raw);
  assert.deepEqual(r.errors, []);
  assert.equal(r.readOnly, false);
  assert.deepEqual(r.model, sample());
  const bad = loadModel({ ...sample(), nodes: { ...SAMPLE.nodes, n6: { ...SAMPLE.nodes.n6, parent: "n404" } } });
  assert.equal(bad.readOnly, true);
  assert.equal(bad.errors[0].path, "nodes.n6.parent");
  const newer = loadModel({ ...sample(), schema: 9 });
  assert.deepEqual([newer.newer, newer.readOnly, newer.errors.length], [true, true, 0]);
  assert.throws(() => loadModel(null));
  assert.deepEqual(bodyProblems(withBodies()), []);
  assert.deepEqual(bodyProblems(sample()).map((p) => p.code), ["mesh-missing"]);
  const wrong = withBodies();
  wrong.meshes.m1.body = writeBody({ ...CUBE, positions: new Float32Array(24).fill(2) });
  assert.deepEqual(bodyProblems(wrong).map((p) => p.path), ["meshes.m1.hash"]);
});

// ------------------------------------------------------------------------------------------------ container and CLI

function worldDoc(model, title = "Bottle shot") {
  const doc = new Doc({ name: title, studio: "world", width: 1920, height: 1080, pages: 1 });
  doc.office = new OfficeProject(storeModel(model), KIND);
  return doc;
}

let dir;
before(() => (dir = mkdtempSync(join(tmpdir(), "ofini-world-"))));
after(() => rmSync(dir, { recursive: true, force: true }));

function sink() {
  const chunks = [];
  return { isTTY: false, write: (s) => (chunks.push(typeof s === "string" ? s : Buffer.from(s).toString("utf8")), true), text: () => chunks.join("") };
}
async function ofini(...argv) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, env: {}, cwd: dir, tmpdir: dir });
  return { code, out: stdout.text(), err: stderr.text() };
}

test("a World document survives save and load through .ofini, mesh bodies as parts named by their hash", () => {
  const model = withBodies();
  const bytes = writeOfini(worldDoc(model));
  const zip = unzipSync(bytes);
  const json = JSON.parse(strFromU8(zip["document.json"]));
  assert.equal(json.studio, "world");
  assert.equal(json.office.kind, "world");
  assert.equal(json.office.meshes.m1.body, undefined, "bodies never go into the JSON");
  const part = partName(SAMPLE.meshes.m1.hash);
  assert.equal(part, `office/world/mesh/${SAMPLE.meshes.m1.hash.slice(7)}.ofwm`);
  assert.deepEqual([...zip[part]], [...model.meshes.m1.body]);
  assert.deepEqual([...zip[`${MEDIA_DIR}md1.png`]], [...PNG]);
  const { doc } = readOfini(bytes, "x.ofini");
  assert.equal(doc.office.kind, "world");
  const r = loadModel(doc.office.model);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(bodyProblems(r.model), []);
  assert.deepEqual(r.model, model);
  // two meshes with the same geometry share one part
  const twin = withBodies();
  twin.meshes.m2 = { ...twin.meshes.m1, id: "m2", name: "Twin" };
  const z2 = unzipSync(writeOfini(worldDoc(twin)));
  assert.equal(Object.keys(z2).filter((k) => k.startsWith(MESH_DIR)).length, 1);
  // saving twice gives the same document JSON
  const shuffled = Object.fromEntries(Object.entries(withBodies()).reverse());
  assert.equal(strFromU8(unzipSync(writeOfini(worldDoc(shuffled)))["document.json"]).length, strFromU8(zip["document.json"]).length);
  assert.equal(JSON.stringify(JSON.parse(strFromU8(unzipSync(writeOfini(worldDoc(shuffled)))["document.json"])).office), JSON.stringify(json.office));
});

test("the Doctor validates World scenes and their mesh bodies (world-invalid, world-newer) and summarizes them", () => {
  const ok = diagnoseFile(writeOfini(worldDoc(withBodies())), { name: "w.ofini" });
  assert.equal(ok.counts.error, 0, JSON.stringify(ok.findings));
  assert.ok(!ok.findings.some((f) => f.code === "orphan-file"), "mesh parts are known");
  assert.equal(ok.info.kind, "world");
  assert.deepEqual([ok.info.world.scenes, ok.info.world.nodes, ok.info.world.faces], [2, 11, 6]);
  const broken = withBodies();
  broken.nodes.n1.xf.s = [1, 1];
  broken.nodes.n4.of = "n404";
  const bad = diagnoseFile(writeOfini(worldDoc(broken)), { name: "w.ofini" });
  assert.ok(bad.findings.some((f) => f.code === "world-invalid" && f.params.where === "nodes.n1.xf.s"));
  assert.ok(bad.findings.some((f) => f.code === "world-invalid" && f.params.where === "nodes.n4.of"));
  const noBody = sample();
  const missing = diagnoseFile(writeOfini(worldDoc(noBody)), { name: "w.ofini" });
  assert.ok(missing.findings.some((f) => f.code === "world-invalid" && f.params.where === "meshes.m1.body"));
  const newer = diagnoseFile(writeOfini(worldDoc({ ...withBodies(), schema: 7 })), { name: "w.ofini" });
  assert.equal(newer.counts.error, 0);
  assert.ok(newer.findings.some((f) => f.code === "world-newer"));
  const unreadable = diagnoseFile(writeOfini(worldDoc({ title: "no schema", nodes: {} })), { name: "w.ofini" });
  assert.ok(unreadable.findings.some((f) => f.code === "world-invalid"));
});

test("ofini info, validate, formats and extract recognize World documents", async () => {
  writeFileSync(join(dir, "empty.ofini"), writeOfini(worldDoc(S.emptyDocument({ title: "Empty", random: seededRandom(5) }))));
  writeFileSync(join(dir, "sample.ofini"), writeOfini(worldDoc(withBodies())));
  const broken = withBodies();
  broken.nodes.n5.light.power = -1;
  writeFileSync(join(dir, "broken.ofini"), writeOfini(worldDoc(broken)));

  const info = await ofini("info", "sample.ofini", "--json");
  assert.equal(info.code, 0, info.err);
  const i = JSON.parse(info.out).info;
  assert.equal(i.kind, "world");
  assert.equal(i.world.meshes, 1);
  const text = await ofini("info", "sample.ofini");
  assert.match(text.out, /kind\s+world/);
  assert.match(text.out, /scene\s+2 scenes, 11 nodes, 1 mesh \(6 faces\), 2 materials, 1 camera, 1 light \(World schema 1\)/);
  assert.match(text.out, /anim\s+4 channels, 8 keyframes/);

  for (const f of ["empty.ofini", "sample.ofini"]) {
    const v = await ofini("validate", f, "--json");
    assert.equal(v.code, 0, v.out);
    assert.equal(JSON.parse(v.out).ok, true);
  }
  const v = await ofini("validate", "broken.ofini");
  assert.equal(v.code, 1);
  assert.match(v.out, /World scene, nodes\.n5\.light\.power: Expected a number from 0 to Infinity\./);

  const formats = await ofini("formats", "sample.ofini", "--json");
  assert.equal(JSON.parse(formats.out).kind, "world");
  const { doc } = readOfini(readFileSync(join(dir, "sample.ofini")), "sample.ofini");
  assert.deepEqual(formatsFor(doc).map((x) => x.id), ["ofini", "json"]);
  assert.equal(await projectText(doc), "Fresh Water");
  const conv = await ofini("convert", "sample.ofini", "copy.ofini");
  assert.equal(conv.code, 0, conv.err);
  const copy = readOfini(readFileSync(join(dir, "copy.ofini")), "copy.ofini").doc;
  assert.deepEqual(loadModel(copy.office.model).model, withBodies());
});
