// OBJ + MTL, STL and PLY: fixtures, round trips, units and axes, print check (T7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sampleModel, png } from "./helpers.js";
import { importFile } from "../../../app/src/engine/world/formats/import.js";
import { exportModel } from "../../../app/src/engine/world/formats/export.js";
import { readStl, writeStl } from "../../../app/src/engine/world/formats/stl.js";
import { readPly } from "../../../app/src/engine/world/formats/ply.js";
import { parseMtl } from "../../../app/src/engine/world/formats/mtl.js";
import { detectFormat, isWorldFile, IMPORT_ACCEPT } from "../../../app/src/engine/world/formats/index.js";
import { emptyScene, irNode } from "../../../app/src/engine/world/formats/interchange.js";
import { FormatError } from "../../../app/src/engine/world/formats/common.js";
import { validate } from "../../../app/src/engine/world/validate.js";
import { readBody } from "../../../app/src/engine/world/mesh-body.js";
import { seededRandom } from "../../../app/src/engine/world/ids.js";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "formats");
const fix = (n) => new Uint8Array(readFileSync(join(FIX, n)));
const opts = (o = {}) => ({ created: "2026-12-01T00:00:00Z", random: seededRandom(5), ...o });
const meshOf = (model) => {
  const n = Object.values(model.nodes).find((x) => x.type === "mesh");
  return { node: n, entry: model.meshes[n.mesh], body: readBody(model.meshes[n.mesh].body) };
};
const resolver = (files) => (p) => files[p] ?? null;

test("OBJ fixture: n-gons, UVs, two materials from the MTL, skipped lines reported", async () => {
  const { model, report } = await importFile("cube.obj", fix("cube.obj"), opts({ resolve: resolver({ "cube.mtl": fix("cube.mtl") }) }));
  assert.deepEqual(validate(model).errors, []);
  const { node, entry, body } = meshOf(model);
  assert.equal(node.name, "Cube");
  assert.deepEqual([entry.counts.v, entry.counts.f], [8, 6]);
  assert.ok(Array.from(body.faceSizes).every((n) => n === 4), "quads are kept");
  assert.equal(body.uvs.length, 1);
  assert.deepEqual(node.mats.map((m) => model.materials[m].name), ["Red", "Glass"]);
  const glass = Object.values(model.materials).find((m) => m.name === "Glass");
  assert.equal(glass.blend, "blend");
  assert.equal(glass.graph.nodes.g1.in.alpha, 0.3);
  assert.equal(glass.graph.nodes.g1.in.ior, 1.45);
  assert.equal(Object.values(model.materials).find((m) => m.name === "Red").graph.nodes.g1.in.roughness, 0.4);
  assert.ok(report.dropped.some((d) => /lines/.test(d)));
});

test("OBJ round trip keeps faces, n-gons and materials; textures are written beside the file", async () => {
  const { files } = exportModel(sampleModel(), { format: "obj", name: "shot" });
  assert.deepEqual(files.map((f) => f.name.replace(/_.*$/, "")), ["shot.obj", "shot.mtl", "shot"]);
  const text = new TextDecoder().decode(files[0].bytes);
  assert.match(text, /^o Box$/m);
  assert.match(text, /^f \d+\/\d+\/\d+ \d+\/\d+\/\d+ \d+\/\d+\/\d+ \d+\/\d+\/\d+$/m, "box faces stay quads");
  const map = Object.fromEntries(files.map((f) => [f.name, f.bytes]));
  const { model } = await importFile("shot.obj", files[0].bytes, opts({ resolve: resolver(map) }));
  assert.deepEqual(validate(model).errors, []);
  const box = Object.values(model.nodes).find((n) => n.name === "Box");
  assert.equal(model.meshes[box.mesh].counts.f, 6);
  assert.deepEqual(box.mats.map((m) => model.materials[m].name).sort(), ["Label", "Red"], "slots follow first use in OBJ");
  assert.equal(Object.keys(model.textures).length, 1);
  // world transforms are baked into the vertices (OBJ has no hierarchy)
  assert.deepEqual(box.xf.p, [0, 0, 0]);
});

test("MTL parsing: Ns to roughness, texture options, PBR keys", () => {
  const [m] = parseMtl("newmtl A\nKd 1 0 0\nNs 0\nmap_Kd -s 2 2 -o 0.5 0 tex file.png\nnorm -bm 0.5 n.png\nPm 1\nPc 0.3\n");
  assert.equal(m.pbr.roughness, 1);
  assert.equal(m.pbr.metallic, 1);
  assert.equal(m.pbr.clearcoat, 0.3);
  assert.equal(m.maps.baseColor.file, "tex file.png");
  assert.deepEqual(m.maps.baseColor.transform.scale, [2, 2]);
  assert.equal(m.pbr.normalScale, 0.5);
});

test("STL ASCII fixture: millimeters and +Z up become meters and +Y up", async () => {
  const { model, report } = await importFile("tetra.stl", fix("tetra.stl"), opts());
  assert.deepEqual(validate(model).errors, []);
  const { entry } = meshOf(model);
  assert.deepEqual([entry.counts.v, entry.counts.f], [4, 4], "welded");
  assert.deepEqual(entry.bounds.map((b) => b.map((x) => +x.toFixed(6))), [[0, 0, -0.01], [0.01, 0.01, 0]]);
  assert.ok(report.notes.some((n) => /mm/.test(n)));
  const asM = await importFile("tetra.stl", fix("tetra.stl"), opts({ units: "m", up: "y" }));
  assert.deepEqual(meshOf(asM.model).entry.bounds[1], [10, 10, 10]);
});

test("STL binary and ASCII round trips; the print check reports open meshes", async () => {
  const src = sampleModel();
  for (const ascii of [false, true]) {
    const { files, report } = exportModel(src, { format: "stl", ascii });
    assert.equal(report.stats.triangles, 332);
    assert.equal(report.stats.watertight, true);
    const { model } = await importFile("a.stl", files[0].bytes, opts());
    const { entry } = meshOf(model);
    assert.equal(entry.counts.f, 332);
    const rig = src.nodes.n1.xf.p;
    assert.ok(Math.abs(entry.bounds[1][0] - (rig[0] + 0.5 + 0.0)) < 2, "geometry is in world space");
  }
  const ir = emptyScene();
  ir.meshes.push({ name: "open", data: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), faceSizes: new Uint32Array([3]), corners: new Uint32Array([0, 1, 2]), uvs: [], colors: [], faceMats: null, faceSmooth: null, normals: null, extra: [] } });
  ir.nodes.push(irNode("open", { mesh: 0 }));
  ir.scenes.push({ name: "S", nodes: [0] });
  const res = writeStl(ir);
  assert.equal(res.report.stats.watertight, false);
  assert.ok(res.report.warnings.some((w) => /3 open edges/.test(w)));
  assert.throws(() => readStl(new TextEncoder().encode("solid x\nendsolid x\n")), FormatError);
});

test("PLY fixture with vertex colors; binary and ASCII round trips; point clouds", async () => {
  const { model } = await importFile("quad.ply", fix("quad.ply"), opts());
  const { body } = meshOf(model);
  assert.equal(body.faceSizes.length, 2);
  assert.equal(body.colors.length, 1);
  assert.deepEqual(Array.from(body.colors[0].data.slice(0, 4)), [1, 0, 0, 1]);
  for (const ascii of [false, true]) {
    const { files } = exportModel(sampleModel(), { format: "ply", ascii });
    const back = await importFile("b.ply", files[0].bytes, opts());
    assert.equal(meshOf(back.model).entry.counts.f, 198, "n-gons are kept");
  }
  const cloud = new TextEncoder().encode("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n0 0 0 255 0 0\n1 0 0 0 255 0\n0 1 0 0 0 255\n");
  const pc = await importFile("c.ply", cloud, opts());
  const { body: pb, entry } = meshOf(pc.model);
  assert.deepEqual([entry.counts.v, entry.counts.f], [3, 0]);
  assert.equal(pb.extra[0].tag, "PCOL");
  const out = exportModel(pc.model, { format: "ply" });
  const again = readPly(out.files[0].bytes).scene.meshes[0].data;
  assert.deepEqual(Array.from(again.extra[0].bytes), Array.from(pb.extra[0].bytes));
  const glb = exportModel(pc.model, { format: "glb" });
  const g = await importFile("c.glb", glb.files[0].bytes, opts());
  assert.equal(meshOf(g.model).entry.counts.v, 3, "point clouds survive glTF (POINTS)");
});

test("PLY big-endian binary is read", () => {
  const head = "ply\nformat binary_big_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n";
  const h = new TextEncoder().encode(head);
  const body = new DataView(new ArrayBuffer(36 + 13));
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => body.setFloat32(i * 4, v, false));
  body.setUint8(36, 3);
  [0, 1, 2].forEach((v, i) => body.setInt32(37 + i * 4, v, false));
  const bytes = new Uint8Array(h.length + 49);
  bytes.set(h);
  bytes.set(new Uint8Array(body.buffer), h.length);
  const { scene } = readPly(bytes);
  assert.deepEqual(Array.from(scene.meshes[0].data.positions), [0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test("format detection and the file-picker list", () => {
  assert.equal(detectFormat("a.GLB"), "glb");
  assert.equal(detectFormat("noext", fix("tetra.stl")), "stl");
  assert.equal(detectFormat("noext", fix("quad.ply")), "ply");
  assert.equal(detectFormat("noext", fix("triangle.gltf")), "gltf");
  assert.equal(detectFormat("noext", fix("cube.obj")), "obj");
  assert.equal(detectFormat("noext", png()), null);
  assert.ok(isWorldFile("model.obj") && !isWorldFile("model.fbx"));
  assert.equal(IMPORT_ACCEPT, ".glb,.gltf,.obj,.stl,.ply");
});

test("OBJ textures resolve only inside the imported folder", async () => {
  const obj = new TextEncoder().encode("mtllib a.mtl\nusemtl T\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  const mtl = new TextEncoder().encode("newmtl T\nmap_Kd ../../etc/secret.png\n");
  const asked = [];
  const { report } = await importFile("dir/a.obj", obj, opts({ resolve: (p) => (asked.push(p), p === "dir/a.mtl" ? mtl : null) }));
  assert.deepEqual(asked, ["dir/a.mtl"]);
  assert.ok(report.dropped.some((d) => /outside/.test(d)));
});
