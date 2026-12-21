// Catmull-Clark: topology per level, the classic cube result, creases, boundaries, UV modes, attributes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { catmullClark } from "../../../app/src/engine/world/mods/subsurf.js";
import { bounds, counts, euler, fromPolygons, validateMesh, vertexCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { primitive } from "./helpers.js";

const cube = () => primitive({ kind: "box" });

test("each level makes one quad per corner and keeps the Euler characteristic", () => {
  let m = cube();
  for (let level = 1; level <= 3; level++) {
    const before = counts(m);
    m = catmullClark(m, 1);
    const after = counts(m);
    assert.equal(after.f, before.c);
    assert.equal(after.v, before.v + before.e + before.f);
    assert.equal(euler(m), 2);
    assert.deepEqual(validateMesh(m), []);
  }
});

test("the cube's first level matches the textbook positions", () => {
  const m = catmullClark(cube(), 1);
  // corner vertex (old vertex): (Q + 2R + V) / 3 with n = 3 -> 5/18 for a unit cube of half size 0.5
  const p = m.positions;
  let maxCorner = 0;
  for (let v = 0; v < 8; v++) maxCorner = Math.max(maxCorner, Math.abs(p[v * 3]));
  assert.ok(Math.abs(maxCorner - 5 / 18) < 1e-6, `corner ${maxCorner}`);
  // face points stay at the face centers (0.5), edge points at 0.375 from the axis
  const [lo, hi] = bounds(m);
  assert.ok(Math.abs(hi[0] - 0.5) < 1e-6 && Math.abs(lo[1] + 0.5) < 1e-6);
});

test("full creases keep the cube sharp; semi-sharp creases soften over the levels", () => {
  const c = cube();
  const sharp = catmullClark({ ...c, crease: new Float32Array(c.crease.length).fill(1) }, 3);
  assert.ok(Math.abs(bounds(sharp)[1][0] - 0.5) < 1e-6);
  // every original corner stays put
  for (let v = 0; v < 8; v++) for (let k = 0; k < 3; k++) assert.ok(Math.abs(Math.abs(sharp.positions[v * 3 + k]) - 0.5) < 1e-6);
  const semi = catmullClark({ ...c, crease: new Float32Array(c.crease.length).fill(0.25) }, 3);
  const smooth = catmullClark(c, 3);
  const corner = (m) => Math.abs(m.positions[0]);
  assert.ok(corner(smooth) < corner(semi) && corner(semi) < corner(sharp), `${corner(smooth)} < ${corner(semi)} < ${corner(sharp)}`);
  // crease values propagate to the child edges
  assert.ok(sharp.crease.some((x) => x === 1));
  const noCreases = catmullClark({ ...c, crease: new Float32Array(c.crease.length).fill(1) }, 1, { creases: false });
  assert.ok(Math.abs(noCreases.positions[0]) < 0.3);
});

test("open meshes: boundaries are creases and boundary corners stay", () => {
  const quad = fromPolygons([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [[0, 1, 2, 3]]);
  const m = catmullClark(quad, 2);
  assert.deepEqual(Array.from(m.positions.slice(0, 12)), [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const grid = primitive({ kind: "grid", x: 4, y: 4 });
  const g = catmullClark(grid, 1);
  const [lo, hi] = bounds(g);
  assert.ok(Math.abs(hi[0] - 0.5) < 1e-6 && Math.abs(lo[2] + 0.5) < 1e-6, "the border stays on the outline");
});

test("UV modes: sharp is linear, smooth modes keep values inside the islands", () => {
  const s = primitive({ kind: "sphere", segments: 12, rings: 6 });
  for (const uv of ["sharp", "smooth-boundary", "smooth-all"]) {
    const m = catmullClark(s, 2, { uv });
    const a = m.attrs.find((x) => x.kind === "uv");
    assert.equal(a.data.length, m.corners.length * 2);
    for (const x of a.data) assert.ok(x >= -1e-6 && x <= 1 + 1e-6, `${uv}: ${x}`);
  }
  const lin = catmullClark(s, 1, { uv: "sharp" }).attrs.find((x) => x.kind === "uv").data;
  const sm = catmullClark(s, 1).attrs.find((x) => x.kind === "uv").data;
  assert.notDeepEqual(Array.from(lin), Array.from(sm));
});

test("vertex attributes follow the vertex rules; custom normals are dropped; materials follow faces", () => {
  const c = cube();
  const w = new Float32Array(vertexCount(c)).fill(0.5);
  const mats = new Uint16Array(6).map((_, i) => i);
  const m = catmullClark({ ...c, faceMat: mats, attrs: [...c.attrs, { name: "w", kind: "weight", domain: "vertex", size: 1, data: w }, { name: "normal", kind: "normal", domain: "corner", size: 3, data: new Float32Array(c.corners.length * 3) }] }, 1);
  const wa = m.attrs.find((a) => a.name === "w");
  assert.equal(wa.data.length, vertexCount(m));
  for (const x of wa.data) assert.ok(Math.abs(x - 0.5) < 1e-6);
  assert.ok(!m.attrs.some((a) => a.kind === "normal"));
  for (let f = 0; f < 24; f++) assert.equal(m.faceMat[f], Math.floor(f / 4));
});
