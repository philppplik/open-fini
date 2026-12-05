// Property tests of the mesh edit operations (concept 5.1): random meshes and seeded random selections keep the
// mesh valid, keep attributes in range, change the Euler characteristic as expected on closed meshes and give the
// same output for the same seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addAttr, counts, euler, faceCount, meshHash, signedVolume, vertexCount } from "../../../app/src/engine/world/mesh/mesh.js";
import { checkManifold, edgeRing, topology } from "../../../app/src/engine/world/mesh/halfedge.js";
import { boundary, random, selectAll, selectEdges, selectFaces, selectVerts } from "../../../app/src/engine/world/mesh/select.js";
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";
import * as ops from "../../../app/src/engine/world/mesh/ops/index.js";
import { assertClosed, checkResult, runTwice, testMeshes } from "./helpers.js";

const SEEDS = [1, 2, 3, 4, 5, 6];

// with a vertex color and a crease so attribute handling is exercised
function decorate(m) {
  let out = addAttr(m, { name: "Col", kind: "color", domain: "corner" });
  const col = out.attrs.find((a) => a.name === "Col");
  for (let i = 0; i < col.data.length; i++) col.data[i] = ((i * 37) % 100) / 100;
  out = addAttr(out, { name: "Weight", kind: "weight" });
  const crease = out.crease.slice();
  for (let i = 0; i < crease.length; i += 7) crease[i] = 0.5;
  const mats = out.faceMat.slice();
  for (let i = 0; i < mats.length; i += 3) mats[i] = 1;
  return { ...out, crease, faceMat: mats };
}

function each(fn) {
  for (const [name, m0, chi] of testMeshes()) {
    const m = decorate(m0);
    for (const seed of SEEDS) fn(name, m, chi, seed);
  }
}

/** Property test for a face operation that keeps closed meshes closed with the same Euler characteristic. */
function closedFaceOp(label, op, params, { ratio = 0.3, chiOf = (c) => c, pinchOk = false } = {}) {
  each((name, m, chi, seed) => {
    const sel = random(m, { seed, ratio, mode: "f" });
    const tag = `${label} ${name} #${seed}`;
    const r = runTwice(op, m, sel, params, tag);
    checkResult(m, r.mesh, tag);
    if (chi !== null) assertClosed(r.mesh, chiOf(chi), tag, { pinchOk });
  });
}

test("extrude region / along normals / individual keep closed meshes closed (chi unchanged)", () => {
  // regions touching only at a corner keep a pinched (non-manifold) vertex there, as in other modelers
  closedFaceOp("extrude", ops.extrudeRegion, { distance: 0.2 }, { pinchOk: true });
  closedFaceOp("extrude-normals", ops.extrudeRegion, { distance: 0.1, alongNormals: true }, { pinchOk: true });
  closedFaceOp("extrude-individual", ops.extrudeIndividual, { distance: 0.1 });
});

test("extrude region moves the region by the offset and adds side quads", () => {
  const cube = primitive({ kind: "box" });
  const top = [...Array(faceCount(cube)).keys()].find((f) => {
    const p = cube.positions;
    let y = 0;
    for (let c = cube.faceStart[f]; c < cube.faceStart[f + 1]; c++) y += p[cube.corners[c] * 3 + 1];
    return y > 1.9;
  });
  const r = ops.extrudeRegion(cube, selectFaces(cube, [top]), { distance: 1 });
  assert.deepEqual(counts(r.mesh), { v: 12, f: 10, c: 40, e: 20 });
  assert.ok(Math.abs(signedVolume(r.mesh) - 2) < 1e-5);
});

test("extrude edges and vertices grow open meshes", () => {
  const g = primitive({ kind: "grid", x: 3, y: 3 });
  const r = runTwice(ops.extrudeEdges, g, boundary(g), { distance: 0.2 }, "extrude-edges");
  checkResult(g, r.mesh, "extrude-edges");
  assert.equal(faceCount(r.mesh), 9 + 12);
  assert.ok(checkManifold(r.mesh).manifold);
  const v = runTwice(ops.extrudeVertices, g, selectVerts(g, [0, 1, 5]), { offset: [0, 0.3, 0] }, "extrude-vertices");
  checkResult(g, v.mesh, "extrude-vertices");
  assert.equal(vertexCount(v.mesh), 16 + 3);
});

test("inset region / individual keep closed meshes closed", () => {
  closedFaceOp("inset", ops.insetRegion, { thickness: 0.05, depth: 0.02 }, { pinchOk: true });
  closedFaceOp("inset-individual", ops.insetIndividual, { thickness: 0.05, depth: -0.02 });
});

test("bevel edges (segments, profiles) keeps closed meshes closed", () => {
  each((name, m, chi, seed) => {
    const sel = random(m, { seed, ratio: [0.15, 0.4, 1][seed % 3], mode: "e" });
    const tag = `bevel ${name} #${seed}`;
    const r = runTwice(ops.bevelEdges, m, sel, { amount: 0.04, segments: 1 + (seed % 3), profile: [0.5, 0.25, 0.8][seed % 3] }, tag);
    checkResult(m, r.mesh, tag);
    if (chi !== null) assertClosed(r.mesh, chi, tag);
  });
});

test("bevel of one cube edge: a rounded strip, end faces become pentagons", () => {
  const cube = primitive({ kind: "box" });
  const r = ops.bevelEdges(cube, selectEdges(cube, [0]), { amount: 0.1, segments: 1 });
  assert.deepEqual(counts(r.mesh), { v: 10, f: 7, c: 30, e: 15 });
  assertClosed(r.mesh, 2, "cube bevel");
  assert.ok(signedVolume(r.mesh) < 1 && signedVolume(r.mesh) > 0.99);
  const all = ops.bevelEdges(cube, selectAll(cube), { amount: 0.1, segments: 3 });
  assertClosed(all.mesh, 2, "cube bevel all");
});

test("bevel vertices", () => {
  each((name, m, chi, seed) => {
    const sel = random(m, { seed, ratio: 0.2, mode: "v" });
    const tag = `bevel-vertices ${name} #${seed}`;
    const r = runTwice(ops.bevelVertices, m, sel, { amount: 0.03 }, tag);
    checkResult(m, r.mesh, tag);
    if (chi !== null) assertClosed(r.mesh, chi, tag);
  });
});

test("bevel rejects non-manifold edges with a message naming them", () => {
  // two quads sharing an edge plus a third face on the same edge
  const m = {
    ...primitive({ kind: "plane" }),
  };
  const p = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 0, -1, 1, 1, -1]);
  const faces = [[0, 1, 2, 3], [1, 4, 5, 2], [2, 1, 6, 7]];
  const fs = new Uint32Array([0, 4, 8, 12]);
  const mesh = { ...m, positions: p, faceStart: fs, corners: Uint32Array.from(faces.flat()), faceMat: new Uint16Array(3), faceSmooth: new Uint8Array(3), crease: new Float32Array(12), seam: new Uint8Array(12), sharp: new Uint8Array(12), attrs: [] };
  const t = topology(mesh);
  const e = [...Array(t.ne).keys()].find((x) => t.edgeN[x] === 3);
  assert.throws(() => ops.bevelEdges(mesh, selectEdges(mesh, [e]), { amount: 0.1 }), /manifold.*1-2/);
});

test("loop cut and slide, edge slide", () => {
  each((name, m, chi, seed) => {
    const t = topology(m);
    const e = (seed * 7) % t.ne;
    const tag = `loop-cut ${name} #${seed}`;
    const r = runTwice(ops.loopCut, m, null, { edge: e, count: 1 + (seed % 3), slide: (seed % 5) / 5 - 0.4, even: seed % 2 === 0 }, tag);
    checkResult(m, r.mesh, tag);
    if (chi !== null) assertClosed(r.mesh, chi, tag);
    const ring = edgeRing(m, t, e);
    const s = runTwice(ops.edgeSlide, m, selectEdges(m, ring.slice(0, 1)), { factor: seed % 2 ? 0.3 : -0.3 }, `edge-slide ${name}`);
    checkResult(m, s.mesh, `edge-slide ${name}`);
  });
  const cube = primitive({ kind: "box" });
  const r = ops.loopCut(cube, null, { edge: 0, count: 2 });
  assert.deepEqual(counts(r.mesh), { v: 16, f: 14, c: 56, e: 28 });
});

test("knife-lite and bisect", () => {
  each((name, m, chi, seed) => {
    const tag = `bisect ${name} #${seed}`;
    const r = runTwice(ops.bisect, m, null, { point: [0.01 * seed, 0.013, 0], normal: [1, 0.2 * seed, 0.1] }, tag);
    checkResult(m, r.mesh, tag);
    if (chi !== null) assertClosed(r.mesh, chi, tag);
    const k = runTwice(ops.knife, m, null, { points: [[-0.3, -0.2 + seed * 0.05, 2], [0.4, 0.3, 2], [0.5, -0.4, 2]], view: [0, 0, -1] }, `knife ${name}`);
    checkResult(m, k.mesh, `knife ${name}`);
    if (chi !== null) assertClosed(k.mesh, chi, `knife ${name}`);
  });
  const cube = primitive({ kind: "box" });
  const half = ops.bisect(cube, null, { normal: [1, 0, 0], clearInner: true });
  assert.equal(faceCount(half.mesh), 5);
});

test("bridge, fill and grid fill", () => {
  const tube = primitive({ kind: "cylinder", vertices: 8, cap: "none" });
  // two open tubes, one above the other: bridging the facing loops makes one longer tube
  const upper = { ...tube, positions: tube.positions.map((x, i) => (i % 3 === 1 ? x + 2 : x)) };
  const pair = ops.join(tube, null, { meshes: [upper] }).mesh;
  const pt = topology(pair);
  const facing = [...Array(pt.ne).keys()].filter((e) => {
    const y = pair.positions[pt.edgeV[e * 2] * 3 + 1];
    return pt.edgeN[e] === 1 && y > 0 && y < 2;
  });
  const r = runTwice(ops.bridgeLoops, pair, selectEdges(pair, facing), {}, "bridge");
  checkResult(pair, r.mesh, "bridge");
  const rep = checkManifold(r.mesh);
  assert.ok(rep.manifold && rep.oriented, "bridge: manifold and oriented");
  assert.equal(rep.boundaryEdges, 16);
  assert.equal(euler(r.mesh), 0);
  const f = runTwice(ops.fill, tube, boundary(tube), {}, "fill");
  assertClosed(f.mesh, 2, "fill");
  const g = runTwice(ops.gridFill, primitive({ kind: "cylinder", vertices: 8, cap: "none", depth: 1 }), selectEdges(tube, edgesOfLoop(tube, 0)), {}, "grid-fill");
  checkResult(tube, g.mesh, "grid-fill");
  assert.equal(faceCount(g.mesh), 8 + 4);
  // unequal loops: triangles
  const cone = primitive({ kind: "cylinder", vertices: 8, cap: "none" });
  const sixRing = primitive({ kind: "disc", vertices: 6, radius: 0.3 });
  const joined = ops.join(cone, null, { meshes: [{ ...sixRing, positions: sixRing.positions.map((x, i) => (i % 3 === 1 ? 1.5 : x)) }] }).mesh;
  const loops = boundary(joined);
  const t = topology(joined);
  const lowY = [...Array(t.ne).keys()].filter((e) => t.edgeN[e] === 1 && joined.positions[t.edgeV[e * 2] * 3 + 1] > 0.4);
  const u = ops.bridgeLoops(joined, selectEdges(joined, lowY), {});
  checkResult(joined, u.mesh, "bridge unequal");
  assert.ok(loops);
});

function edgesOfLoop(m, which) {
  const t = topology(m);
  const out = [];
  for (let e = 0; e < t.ne; e++) {
    if (t.edgeN[e] !== 1) continue;
    const y = m.positions[t.edgeV[e * 2] * 3 + 1];
    if ((which === 0) === y < 0) out.push(e);
  }
  return out;
}

test("merge at center / cursor and by distance", () => {
  each((name, m, chi, seed) => {
    const sel = random(m, { seed, ratio: 0.1, mode: "v" });
    const tag = `merge ${name} #${seed}`;
    const r = runTwice(ops.mergeAt, m, sel, { at: seed % 2 ? "center" : "cursor", point: [0, 0, 0] }, tag);
    checkResult(m, r.mesh, tag);
  });
  // a cube split into faces welds back to 8 vertices
  const cube = primitive({ kind: "box" });
  const split = ops.split(cube, selectFaces(cube, [0, 1, 2]));
  assert.equal(vertexCount(split.mesh), 16);
  const w = ops.mergeByDistance(split.mesh, null, { distance: 1e-4 });
  assert.equal(w.removed, 8);
  assert.equal(meshHash(w.mesh), meshHash(cube));
});

test("dissolve vertices, edges, faces and limited dissolve", () => {
  each((name, m, chi, seed) => {
    for (const [op, mode] of [[ops.dissolveFaces, "f"], [ops.dissolveEdges, "e"], [ops.dissolveVertices, "v"]]) {
      const tag = `${op.name} ${name} #${seed}`;
      const r = runTwice(op, m, random(m, { seed, ratio: 0.2, mode }), {}, tag);
      const rep = checkResult(m, r.mesh, tag);
      if (chi !== null) assert.ok(rep.closed, `${tag}: closed`);
    }
    const l = runTwice(ops.limitedDissolve, m, null, { angle: 5 }, `limited ${name}`);
    checkResult(m, l.mesh, `limited ${name}`);
  });
  const g = primitive({ kind: "grid", x: 4, y: 4 });
  assert.equal(faceCount(ops.limitedDissolve(g, null, { angle: 1 }).mesh), 1);
  const cube = primitive({ kind: "box", segments: [3, 3, 3] });
  const d = ops.limitedDissolve(cube, null, { angle: 1 }).mesh;
  assert.deepEqual(counts(d), { v: 8, f: 6, c: 24, e: 12 });
});

test("delete vertices, edges, faces, only faces", () => {
  each((name, m, chi, seed) => {
    const tag = `delete ${name} #${seed}`;
    for (const mode of ["vertices", "edges", "faces", "only-faces"]) {
      const sel = random(m, { seed, ratio: 0.2, mode: mode === "vertices" ? "v" : mode === "edges" ? "e" : "f" });
      const r = runTwice(ops.deleteGeometry, m, sel, { mode }, `${tag} ${mode}`);
      checkResult(m, r.mesh, `${tag} ${mode}`);
      assert.ok(faceCount(r.mesh) <= faceCount(m));
    }
  });
});

test("separate, join, split and rip", () => {
  each((name, m, chi, seed) => {
    const sel = random(m, { seed, ratio: 0.3, mode: "f" });
    const s = runTwice(ops.separate, m, sel, {}, `separate ${name}`);
    assert.equal(faceCount(s.mesh) + faceCount(s.parts[0]), faceCount(m));
    const j = ops.join(s.mesh, null, { meshes: s.parts });
    checkResult(m, j.mesh, `join ${name}`);
    assert.equal(faceCount(j.mesh), faceCount(m));
    const sp = runTwice(ops.split, m, sel, {}, `split ${name}`);
    checkResult(m, sp.mesh, `split ${name}`);
    assert.equal(faceCount(sp.mesh), faceCount(m));
    const rp = runTwice(ops.rip, m, random(m, { seed, ratio: 0.2, mode: "e" }), {}, `rip ${name}`);
    checkResult(m, rp.mesh, `rip ${name}`);
    assert.equal(faceCount(rp.mesh), faceCount(m));
  });
  const two = ops.join(primitive({ kind: "box" }), null, { meshes: [primitive({ kind: "sphere", segments: 6, rings: 4 })] }).mesh;
  const loose = ops.separate(two, null, { by: "loose" });
  assert.equal(loose.parts.length, 1);
  assert.equal(faceCount(loose.mesh), 6);
});

test("spin and screw", () => {
  const g = primitive({ kind: "grid", x: 1, y: 2, size: 1 });
  const t = topology(g);
  // the boundary edge chain on x = +0.5
  const edges = [...Array(t.ne).keys()].filter((e) => t.edgeN[e] === 1 && g.positions[t.edgeV[e * 2] * 3] > 0.4 && g.positions[t.edgeV[e * 2 + 1] * 3] > 0.4);
  const r = runTwice(ops.spin, g, selectEdges(g, edges), { axis: [0, 0, 1], center: [1.5, 0, 0], angle: 360, steps: 8 }, "spin");
  checkResult(g, r.mesh, "spin");
  assert.equal(faceCount(r.mesh), 2 + 2 * 8);
  const s = runTwice(ops.screw, g, selectEdges(g, edges), { axis: [0, 0, 1], center: [1.5, 0, 0], steps: 6, turns: 2, offset: 1 }, "screw");
  checkResult(g, s.mesh, "screw");
  assert.equal(faceCount(s.mesh), 2 + 2 * 12);
  const f = runTwice(ops.spin, g, selectFaces(g, [0]), { axis: [0, 1, 0], center: [2, 0, 0], angle: 90, steps: 3 }, "spin faces");
  checkResult(g, f.mesh, "spin faces");
});

test("subdivide simple (cuts) and smooth", () => {
  closedFaceOp("subdivide", ops.subdivide, { cuts: 1 });
  closedFaceOp("subdivide-2", ops.subdivide, { cuts: 2 });
  closedFaceOp("subdivide-smooth", ops.subdivide, { smooth: true });
  const cube = primitive({ kind: "box" });
  const s = ops.subdivide(cube, null, { smooth: true });
  assert.deepEqual(counts(s.mesh), { v: 26, f: 24, c: 96, e: 48 });
  assert.ok(signedVolume(s.mesh) < 0.9);
  const tri = ops.subdivide(primitive({ kind: "icosphere", subdivisions: 0 }), null, { cuts: 3 });
  assert.equal(faceCount(tri.mesh), 20 * 16);
});

test("triangulate and tris to quads", () => {
  closedFaceOp("triangulate", ops.triangulate, {});
  closedFaceOp("tris-to-quads", ops.trisToQuads, {}, { ratio: 1 });
  const cube = primitive({ kind: "box", segments: [2, 2, 2] });
  const t = ops.triangulate(cube, null);
  assert.equal(faceCount(t.mesh), 48);
  const q = ops.trisToQuads(t.mesh, null);
  assert.equal(faceCount(q.mesh), 24);
  assertClosed(q.mesh, 2, "tris-to-quads cube");
});

test("poke and solidify", () => {
  closedFaceOp("poke", ops.poke, { offset: 0.05 });
  each((name, m, chi, seed) => {
    if (seed > 2) return;
    const r = runTwice(ops.solidify, m, null, { thickness: 0.02 }, `solidify ${name}`);
    checkResult(m, r.mesh, `solidify ${name}`);
    if (chi !== null) assertClosed(r.mesh, chi * 2, `solidify ${name}`);
    else assertClosed(r.mesh, 2, `solidify ${name} (an open sheet becomes a closed slab)`);
  });
});

test("normals: flip, recalculate, shading, marks", () => {
  each((name, m, chi, seed) => {
    const sel = random(m, { seed, ratio: 0.4, mode: "f" });
    const f = runTwice(ops.flipNormals, m, sel, {}, `flip ${name}`);
    checkResult(m, f.mesh, `flip ${name}`);
    const r = runTwice(ops.recalcNormals, f.mesh, null, {}, `recalc ${name}`);
    checkResult(m, r.mesh, `recalc ${name}`);
    if (chi !== null) {
      assertClosed(r.mesh, chi, `recalc ${name}`);
      assert.ok(signedVolume(r.mesh) > 0, `recalc ${name}: outward`);
    }
    const sh = ops.setShading(m, sel, { smooth: false });
    assert.equal(faceCount(sh.mesh), faceCount(m));
    const es = random(m, { seed, ratio: 0.3, mode: "e" });
    const mk = ops.setCrease(ops.markSharp(ops.markSeam(m, es).mesh, es).mesh, es, { value: 0.75 });
    checkResult(m, mk.mesh, `marks ${name}`);
  });
});

test("mirror and symmetrize", () => {
  each((name, m, chi, seed) => {
    if (seed > 3) return;
    const sel = random(m, { seed, ratio: 0.5, mode: "f" });
    const r = runTwice(ops.mirror, m, sel, { axis: seed % 3 }, `mirror ${name}`);
    checkResult(m, r.mesh, `mirror ${name}`);
    const all = selectAll(m);
    const whole = ops.mirror(m, all, { axis: 0 });
    if (chi !== null) assertClosed(whole.mesh, chi, `mirror all ${name}`);
    const s = runTwice(ops.symmetrize, m, null, { axis: seed % 3, direction: seed % 2 ? 1 : -1 }, `symmetrize ${name}`);
    checkResult(m, s.mesh, `symmetrize ${name}`);
    if (chi !== null) assert.ok(checkManifold(s.mesh).closed, `symmetrize ${name}: closed`);
  });
});

test("convex hull", () => {
  each((name, m, chi, seed) => {
    if (seed > 2 || chi === null) return;
    const r = runTwice(ops.convexHull, m, null, {}, `hull ${name}`);
    checkResult(m, r.mesh, `hull ${name}`);
    if (chi !== null) assertClosed(r.mesh, 2, `hull ${name}`);
  });
  const cube = primitive({ kind: "box", segments: [3, 3, 3] });
  const h = ops.convexHull(cube, null);
  assert.equal(vertexCount(h.mesh), 8);
  assert.ok(Math.abs(signedVolume(h.mesh) - 1) < 1e-5);
  assert.throws(() => ops.convexHull(primitive({ kind: "grid" }), null), /one plane/);
});

test("every registered operation runs", () => {
  const m = primitive({ kind: "box", segments: [2, 2, 2] });
  const sel = random(m, { seed: 9, ratio: 0.3, mode: "f" });
  for (const [name, op] of Object.entries(ops.OPS)) {
    let r;
    try {
      r = op(m, sel, name === "loop-cut" ? { edge: 0 } : name === "knife" ? { points: [[-1, 0, 2], [1, 0.1, 2]] } : {});
    } catch (err) {
      if (/needs|branch|Spin a face/.test(err.message)) continue;
      throw new Error(`${name}: ${err.message}`);
    }
    checkResult(m, r.mesh, name);
  }
  assert.ok(euler(m) === 2);
});
