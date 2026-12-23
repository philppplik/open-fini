// The render adapter without a GPU (docs/concepts/world-studio.md §4, task T4): the vendored three.js imports in Node,
// so the model → scene projection (sync.js), materials, environments, overlays and the pure parts of the backend,
// picking and capture are tested here. GPU output is compared in gpu.test.js where a GPU is available.
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../../../app/vendor/three/three.webgpu.js";
import { createSync, lightIntensity } from "../../../app/src/world/render/sync.js";
import { createMaterialCache } from "../../../app/src/world/render/materials.js";
import { createEnvironment, envImage, skyImage, gradientImage, studioImage } from "../../../app/src/world/render/env.js";
import { chooseBackend, probe, within, tierSettings, toneMappingOf, RENDERER_PREFS } from "../../../app/src/world/render/backend.js";
import { encodeId, decodeId } from "../../../app/src/world/render/pick.js";
import { accumulate, halton, jitterSequence } from "../../../app/src/world/render/capture.js";
import { arrowLines, circlePoints, createOverlay, frustumLines, gridLines } from "../../../app/src/world/render/overlay.js";
import * as ops from "../../../app/src/engine/world/ops.js";
import { writeBody } from "../../../app/src/engine/world/mesh-body.js";
import { emptyDocument, materialDefaults } from "../../../app/src/engine/world/schema.js";
import { writeHdr } from "../../../app/src/engine/world/formats/hdr.js";
import { evaluateAt } from "../../../app/src/engine/world/evaluate.js";
import { presetMaterial } from "../../../app/src/engine/world/material/presets.js";
import { CUBE } from "../fixtures/cube.js";

function doc() {
  let k = 0;
  const m = emptyDocument({ random: () => ((++k * 0.6180339887) % 1), created: "2026-12-01T00:00:00Z" });
  const s = Object.keys(m.scenes)[0];
  m.meshes.m1 = { id: "m1", hash: "sha256-" + "1".repeat(64), body: writeBody(CUBE) };
  m.materials.mt1 = { id: "mt1", ...materialDefaults("pbr", { baseColor: "#ff0000" }) };
  m.materials.mt2 = { id: "mt2", ...materialDefaults("pbr", { baseColor: "#00ff00" }) };
  m.nodes.g1 = { id: "g1", type: "group", scene: s, parent: null, ord: "a", xf: { p: [1, 0, 0], r: [0, 90, 0], s: [1, 1, 1], ro: "XYZ" } };
  m.nodes.n1 = { id: "n1", type: "mesh", scene: s, parent: "g1", ord: "V", xf: { p: [0, 2, 0], r: [0, 0, 0], s: [2, 2, 2], ro: "XYZ" }, mesh: "m1", mats: ["mt1"] };
  m.nodes.i1 = { id: "i1", type: "instance", scene: s, parent: null, ord: "W", xf: { p: [-3, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, of: "n1", mats: ["mt2"] };
  return { m, s };
}

test("sync projects nodes with hierarchy, transforms, lights and the scene camera", () => {
  const { m, s } = doc();
  const sync = createSync(THREE);
  sync.apply(m, s);
  const n1 = sync.objectFor("n1");
  assert.equal(n1.parent, sync.objectFor("g1"));
  assert.equal(sync.idOf(n1), "n1");
  n1.updateWorldMatrix(true, false);
  const p = new THREE.Vector3().setFromMatrixPosition(n1.matrixWorld);
  assert.deepEqual(p.toArray().map((v) => Math.round(v * 1e6) / 1e6), [1, 2, 0]);
  assert.equal(n1.geometry.getAttribute("position").count, 24);
  assert.equal(n1.material.color.getHexString(), "ff0000");
  const inst = sync.objectFor("i1");
  assert.equal(inst.geometry, n1.geometry, "instances share the geometry");
  assert.equal(inst.material.color.getHexString(), "00ff00", "instance material override");
  const st = sync.stats();
  assert.equal(st.geometries, 1);
  assert.equal(st.materials, 2);
  assert.equal(st.triangles, 24);
  assert.ok(st.geometryBytes > 0);
  const light = Object.values(m.nodes).find((n) => n.type === "light");
  assert.ok(sync.objectFor(light.id).isPointLight);
  assert.equal(sync.objectFor(light.id).intensity, lightIntensity(light.light));
  const cam = sync.camera(2);
  assert.ok(cam.isPerspectiveCamera);
  assert.equal(cam.aspect, 2);
});

test("sync updates incrementally: unchanged nodes keep their objects, removed ones release resources", () => {
  const { m, s } = doc();
  const sync = createSync(THREE);
  sync.apply(m, s);
  const g1 = sync.objectFor("g1");
  const n1 = sync.objectFor("n1");
  const geometry = n1.geometry;
  let disposed = 0;
  geometry.addEventListener("dispose", () => disposed++);
  const m2 = ops.updateNode(m, "n1", { xf: { p: [0, 3, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } }).model;
  assert.equal(m2.nodes.g1, m.nodes.g1, "ops share unchanged nodes");
  sync.apply(m2, s);
  assert.equal(sync.objectFor("g1"), g1);
  assert.equal(sync.objectFor("n1"), n1, "updated in place");
  assert.equal(n1.position.y, 3);
  assert.equal(n1.geometry, geometry);
  const m3 = ops.deleteNodes(m2, ["i1"]).model;
  sync.apply(m3, s);
  assert.equal(sync.objectFor("i1"), null);
  assert.equal(disposed, 0, "the geometry is still used by n1");
  assert.equal(sync.stats().materials, 1, "the instance's material was released");
  const m4 = ops.deleteNodes(m3, ["n1"]).model;
  sync.apply(m4, s);
  assert.equal(disposed, 1, "the last user disposed the geometry");
  assert.equal(sync.stats().geometries, 0);
  // a material edit reaches nodes whose own entry did not change
  const m5 = { ...m, materials: { ...m.materials, mt1: { ...m.materials.mt1, graph: { ...m.materials.mt1.graph, nodes: { g1: { ...m.materials.mt1.graph.nodes.g1, in: { baseColor: "#0000ff", metallic: 1, roughness: 0.2 } } } } } } };
  const sync2 = createSync(THREE);
  sync2.apply(m, s);
  sync2.apply(m5, s);
  assert.equal(sync2.objectFor("n1").material.color.getHexString(), "0000ff");
  assert.equal(sync2.objectFor("n1").material.metalness, 1);
  // rebuild after a loss: new objects, same structure
  const before = sync2.objectFor("n1");
  sync2.rebuild(m5, s);
  assert.notEqual(sync2.objectFor("n1"), before);
  assert.equal(sync2.stats().objects, Object.keys(m5.nodes).length);
  sync2.dispose();
  assert.equal(sync2.stats().objects, 0);
});

test("sync: primitives use the geometry resolver; type changes recreate; lights follow physical units", () => {
  const { m, s } = doc();
  m.nodes.p1 = { id: "p1", type: "mesh", scene: s, parent: null, ord: "X", prim: { kind: "box", size: [1, 1, 1], segments: [1, 1, 1] }, mats: [] };
  const sync = createSync(THREE, { geometry: (n) => (n.prim ? CUBE : null) });
  sync.apply(m, s);
  assert.equal(sync.objectFor("p1").visible, true);
  const noKernel = createSync(THREE);
  noKernel.apply(m, s);
  assert.equal(noKernel.objectFor("p1").visible, false, "no geometry until the kernel evaluates it");
  assert.equal(lightIntensity({ kind: "point", power: 4 * Math.PI, unit: "lm" }), 1);
  assert.equal(lightIntensity({ kind: "dir", power: 3, unit: "lux" }), 3);
  assert.ok(Math.abs(lightIntensity({ kind: "area", power: 1, unit: "W", size: [1, 1] }) - 683 / Math.PI) < 1e-9);
  const spot = { ...m.nodes.g1, id: "g1", type: "light", light: { kind: "spot", color: "#ffffff", power: 800, unit: "lm", cone: 30, penumbra: 0.2, shadow: { on: true, res: 4096 } } };
  sync.apply({ ...m, nodes: { ...m.nodes, g1: spot } }, s);
  const obj = sync.objectFor("g1");
  assert.ok(obj.isSpotLight, "recreated as a light");
  assert.equal(obj.castShadow, true);
  assert.equal(obj.shadow.mapSize.x, 2048, "capped by the tier");
  assert.ok(Math.abs(obj.angle - Math.PI / 6) < 1e-9);
  assert.equal(sync.objectFor("n1").parent, obj, "children follow the recreated parent");
});

test("materials: equal parameters share one material; release disposes", () => {
  const cache = createMaterialCache(THREE);
  const a = cache.acquire(materialDefaults("pbr", { baseColor: "#123456" }));
  const b = cache.acquire(materialDefaults("pbr", { baseColor: "#123456" }));
  assert.equal(a, b);
  assert.ok(a.isMeshStandardNodeMaterial);
  const glass = cache.acquire({ ...materialDefaults("pbr"), graph: { nodes: { g1: { id: "g1", type: "output.pbr", in: { transmission: 1, ior: 1.45 } } }, links: [] }, side: "double", blend: "blend" });
  assert.ok(glass.isMeshPhysicalNodeMaterial);
  assert.equal(glass.side, THREE.DoubleSide);
  assert.equal(glass.transparent, true);
  let disposed = 0;
  a.addEventListener("dispose", () => disposed++);
  cache.release(a);
  assert.equal(disposed, 0);
  cache.release(b);
  assert.equal(disposed, 1);
  assert.equal(cache.size, 1);
});

test("environments: generators, HDRI decoding, background modes", () => {
  const sky = skyImage({ sun: [45, 0], turbidity: 3 }, 64, 32);
  const top = sky.data[(2 * 64 + 10) * 4 + 2];
  const below = sky.data[(30 * 64 + 10) * 4 + 2];
  assert.ok(top > below, "sky is brighter than the ground");
  const g = gradientImage([{ at: 0, color: "#000000" }, { at: 1, color: "#ffffff" }], 8, 8);
  assert.ok(g.data[0] > 0.8 && g.data[(7 * 8) * 4] < 0.2, "white top, black bottom");
  // the texture starts with the bottom row, and the sun stands where the light of the same angles comes from
  const up = createEnvironment(THREE).apply(new THREE.Scene(), { type: "gradient", stops: [{ at: 0, color: "#000000" }, { at: 1, color: "#ffffff" }] }, {}).image;
  assert.ok(up.data[0] < 0.2 && up.data[(up.height - 1) * up.width * 4] > 0.8, "ground first, sky last");
  for (const [azimuth, u] of [[0, 0.25], [90, 0.5], [180, 0.75]]) {
    const s = skyImage({ sun: [20, azimuth], turbidity: 2 }, 64, 32);
    let best = 0;
    for (let i = 0; i < s.data.length; i += 4) if (s.data[i] > s.data[best]) best = i;
    assert.ok(Math.abs((((best / 4) % 64) + 0.5) / 64 - u) < 0.03, `sun at ${azimuth}°`);
  }
  assert.ok(studioImage(32, 16).data.some((v) => v > 1), "the studio has bright softboxes");
  const hdr = writeHdr({ width: 8, height: 4, data: new Float32Array(8 * 4 * 4).fill(3) });
  const model = { media: { md1: { mime: "image/vnd.radiance", bytes: hdr } } };
  assert.ok(Math.abs(envImage({ type: "hdri", media: "md1" }, model).data[0] - 3) < 0.05);
  const env = createEnvironment(THREE);
  const scene = new THREE.Scene();
  const t1 = env.apply(scene, { type: "hdri", media: "md1", intensity: 2, rot: 90, bg: "blur", blur: 0.4 }, model);
  assert.equal(scene.environment, t1);
  assert.equal(scene.environmentIntensity, 2);
  assert.equal(scene.backgroundBlurriness, 0.4);
  assert.equal(t1.mapping, THREE.EquirectangularReflectionMapping);
  assert.equal(env.apply(scene, { type: "hdri", media: "md1", intensity: 1, bg: "env" }, model), t1, "same image, same texture");
  env.apply(scene, { type: "color", color: "#ff0000", intensity: 1, bg: "transparent" }, model);
  assert.equal(scene.background, null);
  const broken = env.apply(scene, { type: "hdri", media: "missing", intensity: 1, bg: "color", color: "#00ff00" }, model);
  assert.ok(broken, "a broken HDRI falls back to the studio");
  assert.equal(scene.background.getHexString(), "00ff00");
  env.dispose();
});

test("backend: tiers, choice and probing without a GPU", async () => {
  assert.deepEqual(RENDERER_PREFS, ["auto", "webgpu", "webgl2"]);
  const gpu = { webgpu: { fallback: false }, webgl2: { renderer: "x" } };
  assert.equal(chooseBackend("auto", gpu), "webgpu");
  assert.equal(chooseBackend("webgl2", gpu), "webgl2");
  assert.equal(chooseBackend("auto", { webgpu: null, webgl2: {} }), "webgl2");
  assert.equal(chooseBackend("auto", { webgpu: { fallback: true }, webgl2: {} }), "webgl2", "a software WebGPU adapter loses to WebGL 2");
  assert.equal(chooseBackend("webgpu", { webgpu: null, webgl2: null }), "none");
  const b = tierSettings({ tier: "balanced", shadows: { kind: "pcf", res: 4096, cascades: 4 } }, "webgl2");
  assert.equal(b.aa, "msaa");
  assert.equal(b.msaa, 4);
  assert.equal(b.shadows.res, 2048);
  assert.equal(b.shadows.cascades, 3);
  assert.equal(tierSettings({ tier: "balanced" }, "webgpu").aa, "taa");
  const d = tierSettings({ tier: "draft", tone: "neutral", exposure: 1 }, "webgpu");
  assert.equal(d.aa, "fxaa");
  assert.equal(d.tone, "neutral");
  assert.equal(d.ao, false);
  assert.equal(tierSettings(null, "webgpu", { mobile: true }).pixelRatioCap, 1.5);
  assert.equal(toneMappingOf(THREE, "agx"), THREE.AgXToneMapping);
  assert.equal(toneMappingOf(THREE, "neutral"), THREE.NeutralToneMapping);
  assert.equal(toneMappingOf(THREE, "aces"), THREE.ACESFilmicToneMapping);
  // probing with injected environments
  const fakeGl = { RENDERER: 1, VENDOR: 2, MAX_TEXTURE_SIZE: 3, getExtension: (n) => (n === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 4, UNMASKED_VENDOR_WEBGL: 5 } : n === "EXT_color_buffer_float" ? {} : null), getParameter: (k) => ({ 3: 8192, 4: "ANGLE (SwiftShader)", 5: "Google" })[k] };
  const env = {
    navigator: { gpu: { requestAdapter: async () => ({ info: { vendor: "acme", architecture: "rdna" }, limits: { maxTextureDimension2D: 16384 }, features: new Set(["timestamp-query"]) }) } },
    document: { createElement: () => ({ getContext: () => fakeGl }) },
  };
  const caps = await probe(env);
  assert.equal(caps.webgpu.vendor, "acme");
  assert.deepEqual(caps.webgpu.features, ["timestamp-query"]);
  assert.equal(caps.webgpu.limits.maxTextureDimension2D, 16384);
  assert.equal(caps.webgl2.software, true);
  assert.equal(caps.webgl2.maxTextureSize, 8192);
  assert.deepEqual(await probe({}), { webgpu: null, webgl2: null });
});

test("picking ids, capture jitter and accumulation, overlay primitives", () => {
  for (const n of [0, 1, 255, 256, 65535, 16777215]) assert.equal(decodeId(...encodeId(n)), n);
  assert.equal(halton(1, 2), 0.5);
  assert.equal(halton(2, 3), 2 / 3);
  const seq = jitterSequence(16);
  assert.deepEqual(seq[0], [0, 0]);
  assert.ok(seq.every(([x, y]) => Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5));
  assert.equal(new Set(seq.map(String)).size, 16);
  const sum = new Float32Array(8);
  accumulate(sum, Float32Array.of(1, 1, 1, 1, 2, 2, 2, 2), true, 1, 2);
  assert.deepEqual([...sum], [2, 2, 2, 2, 1, 1, 1, 1], "bottom-up rows are flipped");
  assert.equal(gridLines(2, 1).length, 4 * 2 * 6);
  assert.equal(circlePoints(1, 8).length, 8 * 6);
  assert.equal(arrowLines().length, 5 * 6);
  assert.equal(frustumLines().length, 10 * 6);
  const ov = createOverlay(THREE);
  assert.ok(ov.grid.userData.overlay);
  assert.ok(ov.glyphFor({ type: "camera", cam: { fov: 40 } }).isLineSegments);
  assert.equal(ov.glyphFor({ type: "mesh" }), null);
  ov.addGizmo("ring", 0xff0000);
  ov.dispose();
  assert.equal(ov.scene.children.length, 1, "only the axes group remains");
});

test("animation changes uniforms: no frame of a moving or animated material makes a new one", () => {
  const { m, s } = doc();
  const track = (a, b) => ({ kf: [{ t: 0, v: a }, { t: 1, v: b }, { t: 2, v: a }] });
  const out = (x) => Object.values(x.graph.nodes).find((n) => n.type.startsWith("output.")).id;
  // a coat, a sheen and an anisotropy that leave 0, a color, a noise that starts to warp, and time
  const plain = { id: "mt1", ...materialDefaults("pbr", { baseColor: "#ff0000" }) };
  const o = out(plain);
  plain.anim = { [`${o}.in.clearcoat`]: track(0, 1), [`${o}.in.roughness`]: track(1, 0), [`${o}.in.baseColor.1`]: track(0, 1), [`${o}.in.sheenColor.0`]: track(0, 1), [`${o}.in.anisotropy`]: track(0, 1), [`${o}.in.transmission`]: track(0, 0.5) };
  const waves = { id: "mt2", ...presetMaterial("waves", "Waves") };
  waves.anim = { "g2.in.warp": track(0.5, 0), "g2.in.scale": track(3, 6) };
  const model = { ...m, materials: { mt1: plain, mt2: waves } };
  const sync = createSync(THREE);
  sync.apply(evaluateAt(model, 0), s);
  const [a, b] = [sync.objectFor("n1").material, sync.objectFor("i1").material];
  assert.ok(a.isMeshPhysicalNodeMaterial, "the coat is part of the shader before it shows");
  const compiled = sync.stats().compiled;
  const versions = [a.version, b.version];
  const looks = new Set();
  for (let f = 0; f <= 60; f++) {
    const now = evaluateAt(model, (f / 60) * 2);
    sync.apply(now, s);
    looks.add(JSON.stringify([a.clearcoatNode.value, a.roughness, a.color.getHex(), a.sheenNode.value]));
  }
  assert.equal(sync.stats().compiled, compiled, "nothing is built again");
  assert.deepEqual([sync.objectFor("n1").material, sync.objectFor("i1").material], [a, b]);
  assert.deepEqual([a.version, b.version], versions, "and three.js is not asked to look at the shader again");
  assert.ok(looks.size > 25, `the values move, ${looks.size}`);
});

test("a graphics driver that never answers does not hold up the start: WebGL 2 is used", async () => {
  const gl = { getExtension: () => null, getParameter: () => "x" };
  const env = { navigator: { gpu: { requestAdapter: () => new Promise(() => {}) } }, document: { createElement: () => ({ getContext: () => gl }) } };
  const caps = await probe(env, { adapterLimit: 20 });
  assert.equal(caps.webgpu, null);
  assert.equal(chooseBackend("auto", caps), "webgl2");
  await assert.rejects(within(new Promise(() => {}), 10), { code: "timeout" });
  await assert.rejects(within(Promise.reject(new Error("lost")), 1000), /lost/);
  assert.equal(await within(Promise.resolve(3), 1000), 3);
});
