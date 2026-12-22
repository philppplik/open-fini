// The software preview rasterizer (docs/concepts/world-studio.md §4.7, task T4): renders fixture scenes in Node, with
// the scene camera or the automatic one, culling, near-plane clipping, edges, transparency, textures and determinism.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { rasterize, frameBounds } from "../../app/src/engine/world/raster.js";
import { drawable, triangleCount } from "../../app/src/engine/world/drawable.js";
import { pbrParams } from "../../app/src/engine/world/pbr.js";
import { writeBody } from "../../app/src/engine/world/mesh-body.js";
import { emptyDocument, materialDefaults } from "../../app/src/engine/world/schema.js";
import { CUBE } from "./fixtures/cube.js";

const px = (r, x, y) => [...r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4)];

/** A scene with the unit cube centered at the origin in red, an optional camera and directional light. */
function cubeScene({ camera = null, light = false, color = "#ff0000", material = {} } = {}) {
  const m = emptyDocument({ starter: false, random: () => 0.5, created: "2026-12-01T00:00:00Z" });
  const s = Object.keys(m.scenes)[0];
  m.meshes.m1 = { id: "m1", body: writeBody(CUBE) };
  m.materials.mt1 = { id: "mt1", ...materialDefaults("pbr", { baseColor: color }), ...material };
  m.nodes.n1 = { id: "n1", type: "mesh", scene: s, parent: null, ord: "V", xf: { p: [-0.5, -0.5, -0.5], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, mesh: "m1", mats: ["mt1"] };
  if (camera) {
    m.nodes.c1 = { id: "c1", type: "camera", scene: s, parent: null, ord: "W", xf: { p: [0, 0, 3], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, cam: { kind: "persp", fov: 40, size: 2, near: 0.1, far: 100, sensor: 36, ...camera } };
    m.scenes[s].camera = "c1";
  }
  if (light) m.nodes.l1 = { id: "l1", type: "light", scene: s, parent: null, ord: "X", xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, light: { kind: "dir", color: "#ffffff", power: 3, unit: "lux" } };
  return m;
}

test("drawable triangulates the cube with flat normals and one material group", () => {
  const d = drawable(CUBE);
  assert.equal(d.triangles, 12);
  assert.equal(triangleCount(CUBE), 12);
  assert.equal(d.index.length, 36);
  assert.deepEqual(d.groups, [{ start: 0, count: 36, mat: 0 }]);
  assert.deepEqual(d.bounds, [[0, 0, 0], [1, 1, 1]]);
  // every corner normal is a unit axis pointing out of the cube
  for (let c = 0; c < 24; c++) {
    const n = [...d.normals.subarray(c * 3, c * 3 + 3)];
    assert.equal(Math.round(Math.hypot(...n) * 1000), 1000);
    const p = [...d.positions.subarray(c * 3, c * 3 + 3)];
    const axis = n.findIndex((v) => Math.abs(v) > 0.5);
    assert.equal(p[axis], n[axis] > 0 ? 1 : 0, `corner ${c} normal points outwards`);
  }
});

test("drawable groups triangles by material slot and keeps smooth vertex normals", () => {
  const mesh = { ...CUBE, faceMats: Uint16Array.of(1, 0, 1, 0, 1, 0), faceSmooth: new Uint8Array(6).fill(1) };
  const d = drawable(mesh);
  assert.deepEqual(d.groups.map((g) => [g.mat, g.count]), [[0, 18], [1, 18]]);
  const n0 = [...d.normals.subarray(0, 3)].map((v) => Math.round(v * 1000));
  assert.deepEqual(n0, [-577, -577, -577]); // corner 0 is vertex (0, 0, 0): the average of three faces
});

test("the automatic camera frames the cube: centered, filled, background in the corners", () => {
  const r = rasterize(cubeScene(), { width: 64, height: 64 });
  assert.equal(r.approximate, true);
  assert.equal(r.meshes, 1);
  assert.equal(r.triangles, 6); // three visible quads, back faces culled
  assert.deepEqual(px(r, 0, 0), [32, 32, 36, 255]);
  const c = px(r, 32, 32);
  assert.ok(c[0] > 100 && c[1] < 20 && c[2] < 20, `red at the center, got ${c}`);
});

test("the scene camera looks down −Z; a front light makes the front face brighter than ambient", () => {
  const lit = rasterize(cubeScene({ camera: {}, light: true }), { width: 48, height: 48, ambient: 0.2 });
  const unlit = rasterize(cubeScene({ camera: {}, light: false }), { width: 48, height: 48, ambient: 0.2 });
  assert.equal(lit.triangles, 2); // only the front face
  const front = px(lit, 24, 24);
  assert.equal(front[0], 255); // n · l = 1
  assert.ok(px(unlit, 24, 24)[0] > 0);
  assert.deepEqual(px(lit, 1, 1), [32, 32, 36, 255]);
});

test("orthographic cameras keep the size; a camera inside the cube is clipped at the near plane", () => {
  const ortho = rasterize(cubeScene({ camera: { kind: "ortho", size: 2 } }), { width: 40, height: 40 });
  // the 1 m cube in a 2 m tall view covers the middle half
  assert.ok(px(ortho, 20, 20)[0] > 100);
  assert.deepEqual(px(ortho, 8, 20), [32, 32, 36, 255]);
  assert.ok(px(ortho, 12, 20)[0] > 100);
  const inside = cubeScene({ camera: {}, material: { side: "double" } });
  inside.nodes.c1.xf.p = [0, 0, 0.2];
  const r = rasterize(inside, { width: 32, height: 32 });
  assert.ok(r.triangles > 0);
  assert.ok(px(r, 16, 16)[0] > 50, "the back wall is seen from inside with double-sided faces");
});

test("transparent backgrounds, edges, alpha blending and hidden nodes", () => {
  const t = rasterize(cubeScene({ camera: {} }), { width: 32, height: 32, background: null });
  assert.equal(px(t, 0, 0)[3], 0);
  assert.equal(px(t, 16, 16)[3], 255);
  const e = rasterize(cubeScene({ camera: {} }), { width: 64, height: 64, edges: true, edgeColor: "#00ff00" });
  const greens = [];
  for (let x = 0; x < 64; x++) if (px(e, x, 32)[1] === 255) greens.push(x);
  assert.equal(greens.length >= 2, true, "both vertical edges of the front face are drawn");
  const m = cubeScene({ camera: {} });
  m.materials.mt1.graph.nodes.g1.in.alpha = 0.5;
  m.materials.mt1.blend = "blend";
  const half = px(rasterize(m, { width: 32, height: 32, background: "#000000" }), 16, 16);
  const full = px(rasterize(cubeScene({ camera: {} }), { width: 32, height: 32, background: "#000000" }), 16, 16);
  assert.ok(half[0] < full[0] && half[0] > 0, "half transparent red over black is darker");
  const hidden = rasterize(cubeScene({ camera: {} }), { width: 16, height: 16, hidden: new Set(["n1"]) });
  assert.equal(hidden.meshes, 0);
});

test("base-color textures are sampled through the callback; primitives through the geometry resolver", () => {
  const m = cubeScene({ camera: {}, color: "#ffffff" });
  const C = CUBE.corners.length;
  const uvs = new Float32Array(C * 2);
  for (let f = 0; f < 6; f++) uvs.set([0, 0, 1, 0, 1, 1, 0, 1], f * 8);
  m.meshes.m1.body = writeBody({ ...CUBE, uvs: [{ name: "UVMap", data: uvs }] });
  m.textures.t1 = { id: "t1", media: null, color: "srgb", wrap: ["repeat", "repeat"], filter: "nearest", mip: false };
  m.materials.mt1.graph.nodes.g2 = { id: "g2", type: "texture.image", in: { texture: "t1" } };
  m.materials.mt1.graph.links = [["g2", "color", "g1", "baseColor"]];
  assert.equal(pbrParams(m.materials.mt1).baseColorTexture, "t1");
  const blue = { width: 1, height: 1, data: Uint8Array.of(0, 0, 255, 255) };
  const r = rasterize(m, { width: 32, height: 32, ambient: 1, texture: (entry) => (entry.id === "t1" ? blue : null) });
  const c = px(r, 16, 16);
  assert.ok(c[2] === 255 && c[0] === 0, `textured blue, got ${c}`);

  const p = cubeScene({ camera: {} });
  delete p.nodes.n1.mesh;
  p.nodes.n1.prim = { kind: "box", size: [1, 1, 1], segments: [1, 1, 1] };
  assert.equal(rasterize(p, { width: 16, height: 16 }).meshes, 0, "no kernel, no geometry");
  assert.equal(rasterize(p, { width: 16, height: 16, geometry: (n) => (n.prim ? CUBE : null) }).meshes, 1);
});

test("renders the schema-1 sample fixture deterministically", () => {
  const sample = JSON.parse(readFileSync(new URL("./fixtures/schema-1/sample.json", import.meta.url), "utf8"));
  sample.meshes.m1.body = writeBody(CUBE);
  const a = rasterize(sample, { width: 96, height: 64, edges: true });
  const b = rasterize(sample, { width: 96, height: 64, edges: true });
  assert.equal(a.meshes, 1); // the bottle; the cap (a primitive) and its instance need the kernel
  const hash = (r) => createHash("sha256").update(r.data).digest("hex");
  assert.equal(hash(a), hash(b));
  assert.ok(a.data.some((v, i) => i % 4 === 0 && v > 60), "something is drawn");
});

test("frameBounds puts the camera outside the bounding sphere", () => {
  const f = frameBounds([[-1, -1, -1], [1, 1, 1]], 1, 40);
  assert.deepEqual(f.target, [0, 0, 0]);
  assert.ok(Math.hypot(...f.eye) > Math.sqrt(3));
});
