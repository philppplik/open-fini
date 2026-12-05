// Mesh representation, half-edge index, selection, triangulation, normals, shapes and the OFWM adapter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshBuilder, addAttr, compactMesh, concatMeshes, counts, fromPolygons, meshHash, remapMesh, validateMesh, vertexCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { boundaryLoops, checkManifold, edgeLoop, edgeRing, findEdge, topology, vertexFan } from "../../../app/src/engine/world/mesh/halfedge.js";
import * as S from "../../../app/src/engine/world/mesh/select.js";
import { ringArea, triangulatePolygon } from "../../../app/src/engine/world/mesh/triangulate.js";
import { cornerNormals, faceNormals, setCustomNormals, vertexNormals } from "../../../app/src/engine/world/mesh/normals.js";
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";
import { extrudeShape, lathe, shapeMesh, svgToOutlines, sweepShape } from "../../../app/src/engine/world/mesh/shapes.js";
import { canonicalEdges, fromMeshData, meshFromBody, meshToBody, toMeshData } from "../../../app/src/engine/world/mesh/ofwm.js";
import { deriveEdges } from "../../../app/src/engine/world/mesh-body.js";
import { markSeam, setCrease } from "../../../app/src/engine/world/mesh/ops/normals.js";
import { euler } from "../../../app/src/engine/world/mesh/mesh.js";

test("fromPolygons, validation and the builder", () => {
  const m = fromPolygons([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [[0, 1, 2, 3]], { uv: [0, 0, 1, 0, 1, 1, 0, 1] });
  assert.deepEqual(counts(m), { v: 4, f: 1, c: 4, e: 4 });
  assert.deepEqual(validateMesh(m), []);
  const bad = { ...m, corners: Uint32Array.from([0, 1, 1, 3]) };
  assert.match(validateMesh(bad).join(), /repeats vertex/);
  const nan = { ...m, positions: Float32Array.from([NaN, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]) };
  assert.match(validateMesh(nan).join(), /non-finite/);
  const b = new MeshBuilder(m);
  b.copyVertices();
  const c = b.addVertex(0.5, 0.5, 0, 0);
  b.beginFace(0);
  b.corner(0, 0, 0);
  b.cornerLerp(1, 0, 1, 1, 1);
  b.cornerFace(c, 0, -1, 1);
  b.endFace();
  const out = b.build();
  assert.deepEqual(validateMesh(out), []);
  assert.deepEqual(Array.from(out.attrs[0].data.slice(4)), [0.5, 0.5]);
});

test("remap and compact drop unused vertices and collapsed faces", () => {
  const cube = primitive({ kind: "box" });
  const extra = concatMeshes([cube, fromPolygons([5, 5, 5], [])]);
  assert.equal(vertexCount(extra), 9);
  assert.equal(vertexCount(compactMesh(extra)), 8);
  const vmap = Int32Array.from([0, 0, 2, 3, 4, 5, 6, 7]);
  const r = remapMesh(cube, vmap);
  assert.deepEqual(validateMesh(r), []);
  assert.equal(r.vertexMap[1], r.vertexMap[0]);
});

test("half-edge index: twins, fans, loops, rings, boundaries, manifold checks", () => {
  const g = primitive({ kind: "grid", x: 4, y: 3 });
  const t = topology(g);
  assert.equal(t.ne, 4 * 4 + 5 * 3);
  for (let c = 0; c < t.nc; c++) if (t.twin[c] >= 0) assert.equal(t.twin[t.twin[c]], c);
  const inner = 1 * 4 + 1;
  const fan = vertexFan(t, inner);
  assert.equal(fan.closed, true);
  assert.equal(fan.hes.length, 4);
  assert.equal(vertexFan(t, 0).closed, false);
  const e = findEdge(t, inner, inner + 1);
  assert.equal(edgeLoop(g, t, e).length, 3);
  assert.equal(edgeRing(g, t, e).length, 5);
  assert.equal(boundaryLoops(g, t).length, 1);
  assert.equal(boundaryLoops(g, t)[0].length, 14);
  assert.deepEqual(checkManifold(g).nonManifoldEdges, []);
  const torus = primitive({ kind: "torus", majorSegments: 8, minorSegments: 4 });
  const tt = topology(torus);
  assert.equal(edgeLoop(torus, tt, 0).length === 8 || edgeLoop(torus, tt, 0).length === 4, true);
  assert.ok(checkManifold(torus).closed);
});

test("selection: bitsets, flush, grow, shrink, loop, ring, linked, rules, random", () => {
  const g = primitive({ kind: "grid", x: 4, y: 4 });
  const bs = S.bsFromIndices(70, [0, 31, 32, 69]);
  assert.deepEqual(S.bsIndices(bs, 70), [0, 31, 32, 69]);
  assert.equal(S.bsCount(bs), 4);
  const one = S.selectFaces(g, [5]);
  assert.equal(S.bsCount(one.v), 4);
  assert.equal(S.bsCount(one.e), 4);
  const g6 = primitive({ kind: "grid", x: 6, y: 6 });
  const big = S.grow(g6, S.selectFaces(g6, [14]));
  assert.equal(S.selectedFaces(g6, big).length, 9);
  assert.deepEqual(S.selectedFaces(g6, S.shrink(g6, big)), [14]);
  const t = topology(g);
  const e = findEdge(t, 6, 7);
  assert.equal(S.selectedEdges(g, S.loop(g, S.selectEdges(g, [e]))).length, 4);
  assert.equal(S.selectedEdges(g, S.ring(g, S.selectEdges(g, [e]))).length, 5);
  assert.equal(S.selectedFaces(g, S.linked(g, S.selectVerts(g, [0]))).length, 16);
  assert.equal(S.selectedFaces(g, S.byNormal(g, [0, 1, 0], 10)).length, 16);
  assert.equal(S.selectedFaces(g, S.byMaterial(g, 0)).length, 16);
  assert.equal(S.selectedEdges(g, S.boundary(g)).length, 16);
  assert.equal(S.selectedEdges(primitive({ kind: "box" }), S.sharpEdges(primitive({ kind: "box" }), 30)).length, 12);
  assert.equal(S.selectedEdges(g, S.nonManifold(g)).length, 0);
  const r1 = S.random(g, { seed: 7, ratio: 0.5 });
  const r2 = S.random(g, { seed: 7, ratio: 0.5 });
  assert.deepEqual(S.selectedFaces(g, r1), S.selectedFaces(g, r2));
  assert.equal(S.selectedFaces(g, S.checkerDeselect(g, S.selectAll(g))).length, 8);
  assert.equal(S.selectedFaces(g, S.invert(g, one, "f")).length, 15);
});

test("ear clipping: convex, concave, holes, degenerate", () => {
  const sq = [0, 0, 4, 0, 4, 4, 0, 4];
  assert.equal(triangulatePolygon(sq).length, 6);
  const L = [0, 0, 2, 0, 2, 1, 1, 1, 1, 2, 0, 2];
  const tl = triangulatePolygon(L);
  assert.equal(tl.length, 12);
  const area = (tri, pts) => {
    let a = 0;
    for (let i = 0; i < tri.length; i += 3) a += ringArea([pts[tri[i] * 2], pts[tri[i] * 2 + 1], pts[tri[i + 1] * 2], pts[tri[i + 1] * 2 + 1], pts[tri[i + 2] * 2], pts[tri[i + 2] * 2 + 1]]);
    return a;
  };
  assert.ok(Math.abs(area(tl, L) - 3) < 1e-9);
  const hole = [1, 1, 1, 3, 3, 3, 3, 1];
  const th = triangulatePolygon(sq, [hole]);
  assert.equal(th.length / 3, 4 - 2 + 2 * 1 + 4);
  assert.ok(Math.abs(area(th, [...sq, ...hole]) - 12) < 1e-9);
  const two = triangulatePolygon([0, 0, 10, 0, 10, 10, 0, 10], [[1, 1, 1, 3, 3, 3, 3, 1], [6, 6, 6, 8, 8, 8, 8, 6]]);
  assert.ok(Math.abs(area(two, [0, 0, 10, 0, 10, 10, 0, 10, 1, 1, 1, 3, 3, 3, 3, 1, 6, 6, 6, 8, 8, 8, 8, 6]) - 92) < 1e-9);
  assert.equal(triangulatePolygon([0, 0, 1, 0, 2, 0, 1, 0]).length, 6);
});

test("normals: face, vertex, split by sharp edges and angle, custom", () => {
  const cube = primitive({ kind: "box" });
  const fn = faceNormals(cube);
  assert.ok(Math.abs(Math.hypot(fn[0], fn[1], fn[2]) - 1) < 1e-6);
  const vn = vertexNormals(cube);
  assert.ok(Math.abs(Math.abs(vn[0]) - 1 / Math.sqrt(3)) < 1e-5);
  const smooth = { ...cube, faceSmooth: new Uint8Array(6).fill(1) };
  const cn = cornerNormals(smooth);
  assert.ok(Math.abs(Math.abs(cn[0]) - 1 / Math.sqrt(3)) < 1e-5);
  const auto = cornerNormals(smooth, { autoSmooth: 30 });
  assert.ok(Math.abs(Math.abs(auto[0]) + Math.abs(auto[1]) + Math.abs(auto[2]) - 1) < 1e-5, "flat at 90 degree edges");
  const custom = setCustomNormals(cube, new Float32Array(72).fill(1));
  assert.ok(Math.abs(cornerNormals(custom)[0] - 1 / Math.sqrt(3)) < 1e-5);
});

test("shapes: SVG outlines with holes, extrude with bevel, lathe, sweep", () => {
  const ring = "M0 0 H100 V100 H0 Z M25 25 V75 H75 V25 Z";
  const outlines = svgToOutlines(ring, { scale: 0.01 });
  assert.equal(outlines.length, 1);
  assert.equal(outlines[0].holes.length, 1);
  const solid = extrudeShape(outlines, { depth: 0.2, bevel: 0.02, bevelSegments: 2 });
  assert.deepEqual(validateMesh(solid), []);
  const r = checkManifold(solid);
  assert.ok(r.manifold && r.closed && r.oriented);
  assert.equal(euler(solid), 0, "a square ring is a torus");
  const curvy = shapeMesh({ svg: "M0 0 C 50 -40 100 40 150 0 L150 100 L0 100 Z" }, { kind: "extrude", depth: 0.1, bevel: 0.01, segs: 3 });
  assert.ok(checkManifold(curvy).closed);
  const vase = lathe([0.0, 0, 0.3, 0, 0.4, 0.5, 0.2, 1, 0.25, 1.2], { segments: 16 });
  assert.deepEqual(validateMesh(vase), []);
  assert.ok(checkManifold(vase).closed);
  const pipe = sweepShape("M0 0 C 100 0 100 100 200 100", { radius: 0.05, sides: 8, scale: 0.01 });
  const pr = checkManifold(pipe);
  assert.ok(pr.closed && pr.oriented);
  const loop = shapeMesh({ svg: "M0 0 H100 V100 H0 Z", closed: true }, { kind: "sweep", depth: 0.1, segs: 6 });
  assert.equal(euler(loop), 0);
  const lx = shapeMesh({ svg: "M0 10 L50 30 L100 10" }, { kind: "lathe", segs: 12, axis: "x" });
  assert.deepEqual(validateMesh(lx), []);
});

test("OFWM adapter: canonical edge order and round trip through the T1 reader/writer", () => {
  let m = primitive({ kind: "rounded-box", segments: 2 });
  m = addAttr(m, { name: "Col", kind: "color", domain: "corner" });
  m = markSeam(m, S.random(m, { seed: 3, ratio: 0.2, mode: "e" })).mesh;
  m = setCrease(m, S.random(m, { seed: 4, ratio: 0.2, mode: "e" }), { value: 0.6 }).mesh;
  const mats = m.faceMat.slice();
  mats[3] = 2;
  m = { ...m, faceMat: mats, faceSmooth: m.faceSmooth.map((x, i) => i % 2) };
  const data = toMeshData(m);
  assert.deepEqual(Array.from(canonicalEdges(m.faceStart, m.corners).pairs), Array.from(deriveEdges(data.faceSizes, data.corners)));
  const back = meshFromBody(meshToBody(m));
  // crease is stored as a byte: compare after quantizing
  const q = { ...m, crease: m.crease.map((x) => Math.round(x * 255) / 255) };
  assert.equal(meshHash(back), meshHash(q));
  const direct = fromMeshData(data);
  assert.equal(meshHash(direct), meshHash(q));
});
