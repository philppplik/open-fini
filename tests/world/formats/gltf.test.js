// glTF 2.0 / GLB: round trips, extensions, structural validity of our output, hardened reading (T7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sampleModel, unpackGlb, checkGltf, png } from "./helpers.js";
import { exportModel } from "../../../app/src/engine/world/formats/export.js";
import { importFile, importOps } from "../../../app/src/engine/world/formats/import.js";
import { readGltf, writeGltf, packGlb } from "../../../app/src/engine/world/formats/gltf.js";
import { FormatError, quatToEuler, eulerToQuat } from "../../../app/src/engine/world/formats/common.js";
import { emptyScene, irNode } from "../../../app/src/engine/world/formats/interchange.js";
import { validate } from "../../../app/src/engine/world/validate.js";
import { applyAll } from "../../../app/src/engine/world/ops.js";
import { valueAt } from "../../../app/src/scene/keyframes.js";
import { readBody } from "../../../app/src/engine/world/mesh-body.js";
import { seededRandom } from "../../../app/src/engine/world/ids.js";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "formats");
const opts = () => ({ created: "2026-12-01T00:00:00Z", random: seededRandom(3) });
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const byName = (model) => Object.fromEntries(Object.values(model.nodes).map((n) => [n.name, n]));
const quatOf = (xf) => xf.q || eulerToQuat(xf.r, xf.ro);
const sameRot = (a, b) => Math.abs(quatOf(a).reduce((s, x, i) => s + x * quatOf(b)[i], 0)) > 1 - 1e-6;

async function roundTrip(model, format = "glb", o = {}) {
  const { files, report } = exportModel(model, { format, ...o });
  const map = new Map(files.map((f) => [f.name, f.bytes]));
  const res = await importFile(files[0].name, files[0].bytes, { resolve: (p) => map.get(p) ?? null, ...opts() });
  return { ...res, files, exportReport: report };
}

/** A structural summary: what a lossless round trip must keep. */
function summary(model) {
  const mats = (ids) => (ids || []).map((m) => model.materials[m]?.name ?? null);
  const nodes = Object.values(model.nodes)
    .map((n) => {
      const parent = n.parent ? model.nodes[n.parent].name : null;
      const out = { name: n.name, type: n.type, parent, p: n.xf.p.map((x) => +x.toFixed(4)), s: n.xf.s.map((x) => +x.toFixed(4)) };
      if (n.type === "mesh") {
        const e = model.meshes[n.mesh];
        out.faces = e.counts.f;
        out.bounds = e.bounds.flat().map((x) => +x.toFixed(4));
        out.mats = mats(n.mats);
      }
      if (n.cam) out.cam = { kind: n.cam.kind, fov: +n.cam.fov.toFixed(3), near: n.cam.near, far: n.cam.far };
      if (n.light) out.light = { kind: n.light.kind, color: n.light.color, power: +n.light.power.toFixed(3), cone: n.light.cone, penumbra: n.light.penumbra && +n.light.penumbra.toFixed(4) };
      return out;
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const materials = Object.values(model.materials)
    .map((m) => ({ name: m.name, side: m.side, blend: m.blend, graph: Object.values(m.graph.nodes).map((g) => ({ type: g.type, in: JSON.stringify(g.in, (k, v) => (k === "tex" ? model.textures[v].name : v)) })), links: m.graph.links.length }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return { nodes, materials };
}

test("GLB round trip keeps hierarchy, transforms, meshes, materials, textures, camera, light and animation", async () => {
  const src = sampleModel();
  const { model, files, exportReport } = await roundTrip(src);
  assert.deepEqual(validate(model).errors, []);
  assert.deepEqual(exportReport.warnings, []);
  const { json, bin } = unpackGlb(files[0].bytes);
  assert.deepEqual(checkGltf(json, bin, files[0].bytes), []);
  const a = byName(src);
  const b = byName(model);
  for (const name of ["Rig", "Box", "Ball", "Cam", "Spot"]) {
    assert.ok(b[name], name);
    assert.ok(a[name].xf.p.every((x, i) => near(x, b[name].xf.p[i])), `${name} position`);
    assert.ok(sameRot(a[name].xf, b[name].xf), `${name} rotation`);
  }
  assert.equal(model.nodes[b.Box.parent].name, "Rig");
  assert.equal(b.Box.type, "mesh");
  assert.equal(model.meshes[b.Box.mesh].counts.f, 12, "box quads are triangulated on export");
  assert.deepEqual(b.Box.mats.map((m) => model.materials[m].name), ["Red", "Label"]);
  assert.equal(b.Cam.cam.fov.toFixed(3), "40.000");
  assert.equal(b.Spot.light.kind, "spot");
  assert.ok(near(b.Spot.light.power, 800, 1e-3));
  assert.ok(near(b.Spot.light.cone, 30) && near(b.Spot.light.penumbra, 0.25));
  // material: constants, the texture node with its transform, double-sided
  const label = Object.values(model.materials).find((m) => m.name === "Label");
  assert.equal(label.side, "double");
  const img = Object.values(label.graph.nodes).find((g) => g.type === "texture.image");
  assert.deepEqual(img.in.offset, [0.25, 0]);
  assert.deepEqual(img.in.scale, [2, 2]);
  const tex = model.textures[img.in.image.tex];
  assert.deepEqual(tex.wrap, ["repeat", "clamp"]);
  assert.equal(tex.color, "srgb");
  assert.equal(model.media[tex.media].w, 4);
  const red = Object.values(model.materials).find((m) => m.name === "Red").graph.nodes.g1.in;
  assert.equal(red.baseColor, "#ff0000");
  assert.equal(red.roughness, 0.25);
  assert.equal(red.clearcoat, 0.5);
  // animation: same values over time (rotation sampled, translation exact)
  for (const t of [0, 0.5, 1, 1.5, 2]) {
    assert.ok(near(valueAt(a.Box.anim["xf.p.1"], t), valueAt(b.Box.anim["xf.p.1"], t)), `translation at ${t}`);
    const qa = eulerToQuat([0, valueAt(a.Box.anim["xf.r.1"], t), 0], "XYZ");
    const qb = eulerToQuat([0, 1, 2].map((c) => valueAt(b.Box.anim[`xf.r.${c}`], t)), "XYZ");
    assert.ok(Math.abs(qa.reduce((s, x, i) => s + x * qb[i], 0)) > 1 - 1e-4, `rotation at ${t}`);
  }
  assert.equal(b.Box.xf.q, undefined, "an animated rotation is kept as Euler angles");
});

test("a second round trip is stable (lossless for supported features)", async () => {
  const first = await roundTrip(sampleModel());
  const second = await roundTrip(first.model);
  assert.deepEqual(summary(second.model), summary(first.model));
  const third = await roundTrip(second.model, "gltf");
  assert.deepEqual(summary(third.model), summary(first.model));
});

test("glTF with sidecar files: .bin and images are resolved inside the folder only", async () => {
  const { files } = exportModel(sampleModel(), { format: "gltf", name: "shot" });
  assert.deepEqual(files.map((f) => f.name.split("_")[0].split(".").pop()), ["gltf", "bin", "shot"]);
  const asked = [];
  const map = new Map(files.map((f) => [`models/${f.name}`, f.bytes]));
  const { model } = await importFile(`models/${files[0].name}`, files[0].bytes, { resolve: (p) => (asked.push(p), map.get(p)), ...opts() });
  assert.ok(asked.every((p) => p.startsWith("models/")));
  assert.equal(Object.keys(model.media).length, 1);
  await assert.rejects(importFile("x.gltf", files[0].bytes, { resolve: () => null }), (e) => e instanceof FormatError && e.code === "missing");
});

test("the hand-written fixture: data URI, light units, emissive strength, extras", async () => {
  const bytes = readFileSync(join(FIX, "triangle.gltf"));
  const { model, report } = await importFile("triangle.gltf", bytes, opts());
  assert.deepEqual(validate(model).errors, []);
  const n = byName(model);
  assert.equal(n.Triangle.type, "mesh");
  assert.equal(n.Sun.type, "light");
  assert.equal(n.Sun.light.kind, "dir");
  assert.equal(n.Sun.light.power, 3);
  assert.equal(model.nodes[n.Sun.parent].name, "Triangle");
  const mat = Object.values(model.materials)[0];
  assert.equal(mat.graph.nodes.g1.in.emissiveStrength, 2);
  assert.equal(mat.graph.nodes.g1.in.metallic, 0);
  assert.deepEqual(mat.extras, { note: "kept" });
  assert.deepEqual(report.extensions.unsupported, []);
  const back = exportModel(model, { format: "glb" });
  const { json } = unpackGlb(back.files[0].bytes);
  assert.equal(json.materials[0].extensions.KHR_materials_emissive_strength.emissiveStrength, 2);
  assert.deepEqual(json.materials[0].extras, { note: "kept" });
  assert.equal(json.extensions.KHR_lights_punctual.lights[0].intensity, 3);
});

/** A one-triangle interchange scene with a material. */
function triScene(mat = {}) {
  const ir = emptyScene();
  ir.meshes.push({ name: "T", data: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), faceSizes: new Uint32Array([3]), corners: new Uint32Array([0, 1, 2]), uvs: [{ name: "UVMap", data: new Float32Array([0, 0, 1, 0, 0, 1]) }], colors: [], faceMats: null, faceSmooth: null, edgeCrease: null, edgeSeam: null, edgeSharp: null, normals: null, extra: [] } });
  ir.materials.push({ name: "M", pbr: { baseColor: [0.5, 0.25, 1, 1], metallic: 0.1, roughness: 0.2 }, maps: {}, side: "front", blend: "opaque", alphaCutoff: 0.5, ...mat });
  ir.nodes.push(irNode("T", { mesh: 0, mats: [0] }));
  ir.scenes.push({ name: "S", nodes: [0] });
  return ir;
}

test("every KHR_materials_* extension round trips through the material graph", async () => {
  const pbr = { baseColor: [0.5, 0.25, 1, 0.75], metallic: 0.1, roughness: 0.2, emissive: [0.2, 0.3, 0.4], emissiveStrength: 4, ior: 1.33, transmission: 0.6, thickness: 0.02, attenuationColor: [0.9, 0.8, 0.7], attenuationDistance: 3, clearcoat: 0.7, clearcoatRoughness: 0.15, sheenColor: [0.3, 0.2, 0.1], sheenRoughness: 0.4, specular: 0.5, specularColor: [0.9, 1, 0.8], iridescence: 0.9, iridescenceIor: 1.4, iridescenceThicknessMin: 120, iridescenceThicknessMax: 380, anisotropy: 0.3, anisotropyRotation: 0.5, dispersion: 0.1 };
  const ir = triScene({ pbr, blend: "mask", alphaCutoff: 0.3, side: "double", extensions: { VENDOR_opaque: { level: 3 } } });
  const glb = writeGltf(ir).files[0].bytes;
  const { json } = unpackGlb(glb);
  for (const k of ["emissive_strength", "ior", "transmission", "volume", "clearcoat", "sheen", "specular", "iridescence", "anisotropy", "dispersion"]) assert.ok(json.materials[0].extensions[`KHR_materials_${k}`], k);
  const { model } = await importFile("m.glb", glb, opts());
  const back = unpackGlb(exportModel(model).files[0].bytes).json.materials[0];
  const orig = json.materials[0];
  assert.deepEqual(back.extensions, orig.extensions);
  assert.deepEqual(back.pbrMetallicRoughness, orig.pbrMetallicRoughness);
  assert.deepEqual([back.alphaMode, back.alphaCutoff, back.doubleSided, back.emissiveFactor], [orig.alphaMode, orig.alphaCutoff, orig.doubleSided, orig.emissiveFactor]);
  assert.deepEqual(back.extensions.VENDOR_opaque, { level: 3 }, "opaque unknown extensions are carried along");
});

test("unlit materials, texture slots with factors, KHR_texture_transform texCoord", async () => {
  const ir = triScene();
  ir.images.push({ name: "a.png", mime: "image/png", bytes: png(2, 2), w: 2, h: 2 });
  ir.textures.push({ name: "a", image: 0, wrap: ["mirror", "repeat"], filter: "nearest", mip: false });
  ir.materials[0].maps = { baseColor: { texture: 0, uv: 0 }, metallicRoughness: { texture: 0, uv: 0, transform: { offset: [0.5, 0.5], rotation: 0.3, scale: [1, 1] } }, normal: { texture: 0, uv: 0 }, occlusion: { texture: 0, uv: 0 }, emissive: { texture: 0, uv: 0 } };
  ir.materials[0].pbr = { ...ir.materials[0].pbr, normalScale: 0.5, occlusionStrength: 0.8, emissive: [1, 1, 1] };
  ir.materials.push({ name: "U", unlit: true, pbr: { baseColor: [1, 0, 0, 1] }, maps: { baseColor: { texture: 0, uv: 0 } } });
  ir.nodes[0].mats = [0];
  ir.nodes.push(irNode("U", { mesh: 0, mats: [1] }));
  ir.scenes[0].nodes.push(1);
  const a = unpackGlb(writeGltf(ir).files[0].bytes).json;
  const { model } = await importFile("m.glb", writeGltf(ir).files[0].bytes, opts());
  const m = Object.values(model.materials).find((x) => x.name === "M");
  assert.ok(Object.values(m.graph.nodes).some((g) => g.type === "texture.normal" && g.in.strength === 0.5));
  const mr = m.graph.links.find((l) => l[3] === "roughness");
  assert.equal(mr[1], "g");
  assert.deepEqual(m.graph.nodes[mr[0]].in.factor, [1, 0.2, 0.1, 1]);
  assert.equal(Object.values(model.materials).find((x) => x.name === "U").model, "unlit");
  const b = unpackGlb(exportModel(model).files[0].bytes).json;
  assert.deepEqual(JSON.parse(JSON.stringify(b.materials)), JSON.parse(JSON.stringify(a.materials)), JSON.stringify([b.materials, a.materials]));
  assert.deepEqual(b.samplers, a.samplers);
});

test("quantized export (KHR_mesh_quantization) is valid and reads back", async () => {
  const { files } = exportModel(sampleModel(), { quantize: true });
  const { json, bin } = unpackGlb(files[0].bytes);
  assert.deepEqual(checkGltf(json, bin, files[0].bytes), []);
  assert.ok(json.extensionsRequired.includes("KHR_mesh_quantization"));
  const nrm = json.accessors[json.meshes[0].primitives[0].attributes.NORMAL];
  assert.equal(nrm.componentType, 5120);
  const { model } = await importFile("q.glb", files[0].bytes, opts());
  assert.deepEqual(validate(model).errors, []);
  const plain = exportModel(sampleModel()).files[0].bytes.length;
  assert.ok(files[0].bytes.length < plain, `${files[0].bytes.length} < ${plain}`);
});

test("animation clips: several glTF animations become markers; export per marker range", async () => {
  const ir = triScene();
  ir.animations.push({ name: "Up", channels: [{ node: 0, path: "translation", interp: "LINEAR", times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 0, 1, 0]) }] });
  ir.animations.push({ name: "Spin", channels: [{ node: 0, path: "rotation", interp: "LINEAR", times: new Float32Array([0, 2]), values: new Float32Array([0, 0, 0, 1, 0, 1, 0, 0]) }] });
  ir.animations.push({ name: "Steps", channels: [{ node: 0, path: "scale", interp: "STEP", times: new Float32Array([0, 0.5]), values: new Float32Array([1, 1, 1, 2, 2, 2]) }] });
  const { model } = await importFile("a.glb", writeGltf(ir).files[0].bytes, opts());
  assert.deepEqual(model.timeline.markers.map((m) => m.name), ["Up", "Spin", "Steps"]);
  const n = Object.values(model.nodes)[0];
  assert.ok(n.anim["xf.r.1"].kf.length > 2, "a 180° slerp gets intermediate Euler keys");
  assert.equal(n.anim["xf.s.0"].kf[0].e, "hold");
  const { json } = unpackGlb(exportModel(model, { clips: "markers" }).files[0].bytes);
  assert.deepEqual(json.animations.map((a) => a.name), ["Up", "Spin", "Steps"]);
  assert.ok(json.animations.find((a) => a.name === "Steps").samplers.every((s) => s.interpolation === "STEP"));
});

test("cubic spline animation is sampled; sparse accessors, strips, instancing and matrices are read", async () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
  const times = new Float32Array([0, 1]);
  const cubic = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0]);
  const sparseIdx = new Uint16Array([3, 0]);
  const sparseVal = new Float32Array([1, 2, 0]);
  const inst = new Float32Array([0, 0, 0, 5, 0, 0]);
  const parts = [pos, times, cubic, sparseIdx, sparseVal, inst].map((a) => new Uint8Array(a.buffer));
  const offs = [];
  let o = 0;
  for (const p of parts) (offs.push(o), (o += p.length));
  const bin = new Uint8Array(o);
  parts.forEach((p, i) => bin.set(p, offs[i]));
  const json = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_mesh_gpu_instancing"],
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Strip", mesh: 0, matrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1], extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 3 } } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 5 }] }],
    buffers: [{ byteLength: o }],
    bufferViews: parts.map((p, i) => ({ buffer: 0, byteOffset: offs[i], byteLength: p.length })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0], sparse: { count: 1, indices: { bufferView: 3, componentType: 5123 }, values: { bufferView: 4 } } },
      { bufferView: 1, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
      { bufferView: 2, componentType: 5126, count: 6, type: "VEC3" },
      { bufferView: 5, componentType: 5126, count: 2, type: "VEC3" },
    ],
    animations: [{ samplers: [{ input: 1, output: 2, interpolation: "CUBICSPLINE" }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] }],
  };
  const { model } = await importFile("s.glb", packGlb(json, bin), opts());
  assert.deepEqual(validate(model).errors, []);
  const group = Object.values(model.nodes).find((n) => n.name === "Strip");
  assert.equal(group.type, "group");
  assert.deepEqual(group.xf.s, [2, 2, 2]);
  const kids = Object.values(model.nodes).filter((n) => n.parent === group.id);
  assert.equal(kids.length, 2);
  assert.equal(kids[0].mesh, kids[1].mesh, "instances share one mesh");
  const body = readBody(model.meshes[kids[0].mesh].body);
  assert.equal(body.faceSizes.length, 2);
  assert.ok(Math.max(...body.positions) === 2, "the sparse value replaced vertex 3");
  assert.ok(group.anim["xf.p.0"].kf.length >= 30, "a cubic spline is sampled on the frame grid");
});

test("hardened reading: limits, remote URIs, paths, required extensions, malformed data", async () => {
  const base = { asset: { version: "2.0" } };
  const glb = (j, bin = new Uint8Array(0)) => packGlb({ ...base, ...j }, bin);
  const fails = async (bytes, code, o = {}) => assert.rejects(readGltf(bytes, o), (e) => e instanceof FormatError && (!code || e.code === code), code);
  await fails(new TextEncoder().encode('{"asset":{"version":"1.0"}}'), "version");
  await fails(glb({ extensionsRequired: ["VENDOR_magic"], extensionsUsed: ["VENDOR_magic"] }), "extension");
  await fails(glb({ extensionsRequired: ["EXT_meshopt_compression"], extensionsUsed: ["EXT_meshopt_compression"] }), "codec");
  await fails(glb({ extensionsRequired: ["KHR_draco_mesh_compression"], extensionsUsed: ["KHR_draco_mesh_compression"] }), "codec");
  const remote = new TextEncoder().encode(JSON.stringify({ ...base, buffers: [{ byteLength: 10, uri: "https://example.com/a.bin" }] }));
  let asked = 0;
  await fails(remote, "external", { resolve: () => (asked++, null) });
  assert.equal(asked, 0, "remote URIs are never resolved");
  await fails(new TextEncoder().encode(JSON.stringify({ ...base, buffers: [{ byteLength: 4, uri: "../../secret.bin" }] })), "path", { resolve: () => new Uint8Array(4) });
  // an accessor that claims more than its view holds, and one without data larger than the file
  const bin = new Uint8Array(36).fill(0x7f);
  await fails(glb({ buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 1e6, type: "VEC3" }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, bin), "bounds");
  await fails(glb({ accessors: [{ componentType: 5126, count: 4e7, type: "VEC3" }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }), "limit");
  await fails(glb({ buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }, { bufferView: 0, componentType: 5125, count: 3, type: "SCALAR" }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] }, bin), null);
  await fails(glb({ nodes: [{ children: [1] }, { children: [0] }] }), "json");
  await fails(glb({ nodes: [{ children: [0] }] }), "json");
  await fails(glb({ nodes: Array.from({ length: 10 }, () => ({})) }), "limit", { limits: { nodes: 5 } });
  // a cut-off GLB
  const good = exportModel(sampleModel()).files[0].bytes;
  await fails(good.subarray(0, good.length - 100), "truncated");
  // a corrupt image is dropped with a message, the rest imports
  const ir = triScene();
  ir.images.push({ name: "bad.png", mime: "image/png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x7f, 0xff, 0, 0, 0x7f, 0xff]) });
  ir.textures.push({ name: "bad", image: 0 });
  ir.materials[0].maps = { baseColor: { texture: 0, uv: 0 } };
  const { report } = await readGltf(writeGltf(ir).files[0].bytes);
  assert.ok(report.dropped.some((d) => /pixels/.test(d)), report.dropped.join(" | "));
});

test("codec hooks: a Draco decoder and a meshopt decoder are used when passed in", async () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_draco_mesh_compression", "EXT_meshopt_compression"],
    extensionsRequired: ["KHR_draco_mesh_compression", "EXT_meshopt_compression"],
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } } }] }, { primitives: [{ attributes: { POSITION: 1 } }] }],
    buffers: [{ byteLength: 4 }, { byteLength: 36, extensions: { EXT_meshopt_compression: { fallback: true } } }],
    bufferViews: [{ buffer: 0, byteLength: 4 }, { buffer: 1, byteLength: 36, byteStride: 12, extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 4, byteStride: 12, count: 3, mode: "ATTRIBUTES" } } }],
    accessors: [{ componentType: 5126, count: 3, type: "VEC3" }, { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" }],
  };
  const codecs = {
    draco: { decode: () => ({ attributes: { POSITION: pos } }) },
    meshopt: { decodeGltfBuffer: (target) => target.set(new Uint8Array(pos.buffer)) },
  };
  const { scene } = await readGltf(packGlb(json, new Uint8Array(4)), { codecs });
  assert.equal(scene.meshes.length, 2);
  assert.deepEqual(Array.from(scene.meshes[1].data.positions), Array.from(pos));
});

test("importOps adds an import to an open document as one batch with fresh ids", async () => {
  const doc = sampleModel();
  const { model: imported } = await importFile("t.gltf", readFileSync(join(FIX, "triangle.gltf")), opts());
  const ops = importOps(doc, imported, { parent: "n1", random: seededRandom(9) });
  const { model } = applyAll(doc, ops);
  assert.deepEqual(validate(model).errors, []);
  const tri = Object.values(model.nodes).find((n) => n.name === "Triangle");
  assert.equal(tri.parent, "n1");
  assert.ok(model.nodes[tri.id] && !doc.nodes[tri.id]);
  assert.equal(Object.keys(model.materials).length, 3);
});

test("rotation helpers agree with tree.js", () => {
  for (const r of [[10, 20, 30], [-80, 45, 170], [0, 90, 0], [45, -89, 12]]) {
    const back = eulerToQuat(quatToEuler(eulerToQuat(r, "XYZ")), "XYZ");
    const q = eulerToQuat(r, "XYZ");
    assert.ok(Math.abs(q.reduce((s, x, i) => s + x * back[i], 0)) > 1 - 1e-9, r.join(","));
  }
});
