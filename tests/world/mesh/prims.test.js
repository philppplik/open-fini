// Golden fixtures for every parametric primitive (counts and content hashes) plus structural checks.
// Regenerate after an intended change with: OFINI_UPDATE_FIXTURES=1 node --test tests/world/mesh/prims.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bounds, counts, euler, faceNormal, meshHash, signedVolume, validateMesh } from "../../../app/src/engine/world/mesh/mesh.js";
import { checkManifold } from "../../../app/src/engine/world/mesh/halfedge.js";
import { PRIMITIVES, primitive, primitiveKinds } from "../../../app/src/engine/world/mesh/prims.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "meshes", "prims.json");
const OPEN = new Set(["plane", "grid", "disc"]);
const TORI = new Set(["torus", "tube", "knot"]);

// a second parameter set per kind, so non-default paths are pinned too
const VARIANTS = {
  box: { size: [2, 1, 0.5], segments: [3, 2, 1], radius: 0.1, radiusSegments: 4 },
  sphere: { radius: 1, segments: 12, rings: 7 },
  icosphere: { subdivisions: 3 },
  cylinder: { vertices: 7, segments: 3, cap: "fan" },
  cone: { radius1: 0.4, radius2: 0.2, cap: "none" },
  torus: { major: 1, minor: 0.25, majorSegments: 20, minorSegments: 9 },
  plane: { size: 3 },
  grid: { size: [2, 1], x: 7, y: 3 },
  capsule: { radius: 0.3, length: 0, segments: 10, rings: 3 },
  disc: { vertices: 9, fill: "fan" },
  tube: { outer: 1, inner: 0.9, depth: 0.2, vertices: 12 },
  pyramid: { sides: 6, height: 2 },
  prism: { sides: 6 },
  stairs: { steps: 9, width: 2 },
  star: { points: 7, inner: 0.1 },
  "rounded-box": { size: [1, 2, 3], radius: 0.3, segments: 2 },
  heart: { segments: 48, bevel: 0 },
  knot: { p: 3, q: 5, segments: 96, sides: 8 },
  mascot: { size: 2, segments: 20 },
};

function cases() {
  const out = [];
  for (const kind of primitiveKinds) {
    out.push([`${kind}`, { kind }]);
    out.push([`${kind}/variant`, { kind, ...VARIANTS[kind] }]);
  }
  return out;
}

test("every primitive kind has defaults and a variant", () => {
  assert.equal(primitiveKinds.length, 19);
  for (const k of primitiveKinds) assert.ok(VARIANTS[k], k);
  assert.deepEqual(Object.keys(PRIMITIVES), primitiveKinds);
});

test("primitives are valid, welded, oriented outward, closed where solid", () => {
  for (const [name, prim] of cases()) {
    const m = primitive(prim);
    assert.deepEqual(validateMesh(m), [], name);
    const r = checkManifold(m);
    if (!(prim.kind === "cone" && prim.cap === "none")) {
      assert.ok(r.manifold && r.oriented, `${name}: manifold and oriented`);
    }
    if (OPEN.has(prim.kind)) {
      assert.equal(euler(m), 1, `${name}: a disc`);
      assert.ok(faceNormal(m, 0)[1] > 0.99, `${name}: faces +Y`);
    } else if (prim.kind === "cone" && prim.cap === "none") {
      assert.ok(!r.closed);
    } else {
      assert.ok(r.closed, `${name}: closed`);
      assert.equal(euler(m), TORI.has(prim.kind) ? 0 : 2, `${name}: Euler characteristic`);
      assert.ok(signedVolume(m) > 0, `${name}: outward`);
    }
    assert.equal(m.attrs[0].name, "UVMap");
  }
});

test("primitives are deterministic and match the golden fixtures", () => {
  const got = {};
  for (const [name, prim] of cases()) {
    const a = primitive(prim);
    const b = primitive(prim);
    assert.equal(meshHash(a), meshHash(b), `${name}: deterministic`);
    const [lo, hi] = bounds(a);
    got[name] = { ...counts(a), hash: meshHash(a), bounds: [lo, hi].map((v) => v.map((x) => Math.round(x * 1e4) / 1e4)) };
  }
  if (process.env.OFINI_UPDATE_FIXTURES) writeFileSync(FIXTURE, `${JSON.stringify(got, null, 1)}\n`);
  const want = JSON.parse(readFileSync(FIXTURE, "utf8"));
  assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort(), "fixture covers every primitive");
  for (const name of Object.keys(want)) assert.deepEqual(got[name], want[name], name);
});

test("primitive parameters are clamped, unknown kinds rejected", () => {
  const m = primitive({ kind: "sphere", segments: 1e9, rings: -5, radius: "x" });
  assert.deepEqual(validateMesh(m), []);
  assert.throws(() => primitive({ kind: "teapot" }), /Unknown primitive/);
  assert.throws(() => primitive({ kind: "cone", radius1: 0, radius2: 0 }), /radius/);
});
