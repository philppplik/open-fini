// Fuzzing the readers: mutated and truncated files either import or fail with a FormatError (or the mesh body's
// BodyError), quickly, never with another exception or a hang (concept §16.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sampleModel, mutator } from "./helpers.js";
import { exportModel } from "../../../app/src/engine/world/formats/export.js";
import { importFile } from "../../../app/src/engine/world/formats/import.js";
import { FormatError } from "../../../app/src/engine/world/formats/common.js";
import { BodyError } from "../../../app/src/engine/world/mesh-body.js";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "formats");
const RUNS = 150;

const seeds = () => {
  const m = sampleModel();
  const out = {};
  for (const [format, o] of [["glb", {}], ["glb-q", { format: "glb", quantize: true }], ["stl", { ascii: false }], ["stl-a", { format: "stl", ascii: true }], ["ply", {}], ["ply-a", { format: "ply", ascii: true }], ["obj", {}]]) {
    const f = exportModel(m, { format: o.format || format, ...o }).files[0];
    out[format] = { name: f.name, bytes: f.bytes };
  }
  out.gltf = { name: "triangle.gltf", bytes: new Uint8Array(readFileSync(join(FIX, "triangle.gltf"))) };
  out.mtl = { name: "cube.obj", bytes: new Uint8Array(readFileSync(join(FIX, "cube.obj"))), sidecar: new Uint8Array(readFileSync(join(FIX, "cube.mtl"))) };
  return out;
};

test("mutated files fail with a message or import, within the time limit", async () => {
  const all = seeds();
  let failures = 0;
  let ok = 0;
  for (const [key, s] of Object.entries(all)) {
    const mutate = mutator(key.length * 7919 + 17);
    const mutateSide = mutator(key.length * 104729 + 3);
    for (let i = 0; i < RUNS; i++) {
      const bytes = mutate(s.bytes);
      const side = s.sidecar ? mutateSide(s.sidecar) : null;
      const t0 = Date.now();
      try {
        await importFile(s.name, bytes, { resolve: () => side, timeLimit: 5000, created: "2026-12-01T00:00:00Z" });
        ok++;
      } catch (e) {
        if (!(e instanceof FormatError || e instanceof BodyError)) assert.fail(`${key} run ${i}: ${e?.stack || e}`);
        assert.ok(typeof e.message === "string" && e.message.length > 5);
        failures++;
      }
      assert.ok(Date.now() - t0 < 5000, `${key} run ${i} took too long`);
    }
  }
  assert.ok(failures > 0 && ok > 0, `${ok} imported, ${failures} refused`);
});

test("a time limit stops a long import with a message", async () => {
  const { files } = exportModel(sampleModel(), { format: "stl", ascii: true });
  await assert.rejects(importFile("a.stl", files[0].bytes, { timeLimit: -1 }), (e) => e instanceof FormatError && e.code === "time");
});

test("counts are checked before allocating", async () => {
  // a binary STL header claiming four billion triangles, a PLY claiming a billion vertices, an OBJ face index past the end
  const stl = new Uint8Array(84);
  new DataView(stl.buffer).setUint32(80, 0xffffffff, true);
  await assert.rejects(importFile("a.stl", stl), FormatError);
  const ply = new TextEncoder().encode("ply\nformat binary_little_endian 1.0\nelement vertex 1000000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n");
  await assert.rejects(importFile("a.ply", ply), (e) => e instanceof FormatError && ["limit", "truncated"].includes(e.code));
  const ply2 = new TextEncoder().encode("ply\nformat binary_little_endian 1.0\nelement vertex 1000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n");
  await assert.rejects(importFile("a.ply", ply2), (e) => e instanceof FormatError && e.code === "truncated");
  await assert.rejects(importFile("a.obj", new TextEncoder().encode("v 0 0 0\nf 1 2 3\n")), (e) => e instanceof FormatError && e.code === "index");
});
