// The WebAssembly libraries load only when boolean, decimate or remesh runs (each test file runs in its own
// process, so nothing else loaded them before), and the files are the pinned, recorded releases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evaluate, vendorStatus } from "../../../app/src/engine/world/mods/index.js";
import { primitive } from "./helpers.js";

const NON_WASM = [
  { id: "1", type: "subsurf", on: true, view: 1 },
  { id: "2", type: "mirror", on: true, axes: [true, false, false] },
  { id: "3", type: "array", on: true, count: 2 },
  { id: "4", type: "solidify", on: true, thickness: 0.01 },
  { id: "5", type: "displace", on: true },
  { id: "6", type: "weld", on: true, distance: 0.0001 },
  { id: "7", type: "smooth", on: true },
  { id: "8", type: "triangulate", on: true },
  { id: "9", type: "wireframe", on: true },
  { id: "10", type: "scatter", on: true, instance: "x", count: 10 },
  { id: "11", type: "decimate", on: true, mode: "planar" },
];

test("vendor files load only when boolean, decimate or remesh runs", async () => {
  await evaluate(primitive({ kind: "box" }), NON_WASM, {});
  assert.deepEqual(vendorStatus(), { manifold: false, meshopt: false });
  await evaluate(primitive({ kind: "sphere", segments: 12, rings: 6 }), [{ id: "d", type: "decimate", on: true, ratio: 0.5 }], {});
  assert.deepEqual(vendorStatus(), { manifold: false, meshopt: true });
  await evaluate(primitive({ kind: "box" }), [{ id: "r", type: "remesh", on: true, voxel: 0.2 }], {});
  assert.deepEqual(vendorStatus(), { manifold: true, meshopt: true });
});

const SHA256 = {
  "app/vendor/manifold/manifold.js": "ca3c8a88df63bb3083013d1eb7f700bf23216594f6e98a2566e34f55d7341ce8",
  "app/vendor/manifold/manifold.wasm": "b172438703ef72dea983481a9a0328d43a9f09e224f6ab093e7bbc99f4372314",
  "app/vendor/meshopt/meshopt_simplifier.js": "c3098ee4cb4fc242b84f064c88898e76e44bf58b0e1f693507f323c08cdbb5ed",
};

test("vendored files match the checksums recorded in THIRD_PARTY_NOTICES.md", () => {
  const notices = readFileSync(new URL("../../../THIRD_PARTY_NOTICES.md", import.meta.url), "utf8");
  for (const [file, sum] of Object.entries(SHA256)) {
    const got = createHash("sha256").update(readFileSync(new URL(`../../../${file}`, import.meta.url))).digest("hex");
    assert.equal(got, sum, file);
    assert.ok(notices.includes(sum), `${file} checksum recorded`);
  }
});

test("the vendor files are on demand: not precached, not in the total budget, external to the bundles", async () => {
  const { groupOf } = await import("../../../scripts/check-size.mjs");
  for (const f of ["vendor/manifold/manifold.js", "vendor/manifold/manifold.wasm", "vendor/meshopt/meshopt_simplifier.js"]) assert.equal(groupOf(f), "on-demand", f);
  const lines = readFileSync(new URL("../../../scripts/build.mjs", import.meta.url), "utf8").split("\n");
  const group = (l) => (l ? l.slice(l.indexOf("(") + 1, l.indexOf(")")).split("|") : []);
  const precache = group(lines.find((l) => l.includes("large and on demand")));
  const external = group(lines.find((l) => l.includes("b.onResolve({ filter: /vendor")));
  for (const name of ["manifold", "meshopt"]) {
    assert.ok(precache.includes(name), `${name} not precached`);
    assert.ok(external.includes(name), `${name} kept external by the bundler`);
  }
});
