// World Studio edit mode, pure parts (task T6): the element selection (world/edit/session.js), picking on screen
// (world/edit/screen.js, regions.js), the mesh handed to the renderer, views and keys.
import test from "node:test";
import assert from "node:assert/strict";
import { primitive } from "../../app/src/engine/world/mesh/prims.js";
import { primDefaults } from "../../app/src/engine/world/schema.js";
import { fromPolygons, withPositions, faceNormal } from "../../app/src/engine/world/mesh/mesh.js";
import { topology } from "../../app/src/engine/world/mesh/halfedge.js";
import { toMeshData } from "../../app/src/engine/world/mesh/ofwm.js";
import { drawable, refreshDrawable } from "../../app/src/engine/world/drawable.js";
import { createSession } from "../../app/src/world/edit/session.js";
import { createScreen, triangles } from "../../app/src/world/edit/screen.js";
import { rectRegion, lassoRegion, circleRegion } from "../../app/src/world/edit/regions.js";
import { navPoints, navHit } from "../../app/src/world/nav-gizmo.js";
import { resolveKey, keysFor } from "../../app/src/world/keymap.js";
import { menuVisible } from "../../app/src/ui/menubar-select.js";
import { IDENTITY, dot } from "../../app/src/world/math.js";
import * as C from "../../app/src/world/camera.js";
import * as G from "../../app/src/world/grid.js";

const box = () => primitive(primDefaults("box"));
const grid = (n) => {
  const p = [];
  const f = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) p.push(x - n / 2, 0, y - n / 2);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x;
    f.push([a, a + n + 1, a + n + 2, a + 1]);
  }
  return fromPolygons(p, f);
};
const front = (over = {}) => C.lensOf({ ...C.defaultCamera(), target: [0, 0, 0], yaw: 0, pitch: 0, dist: 6, ...over });
const screenOf = (mesh, lens, w = 800, h = 600) => createScreen({ mesh, matrix: IDENTITY, lens, w, h });

test("clicks select, add, activate and remove elements in every mode", () => {
  const s = createSession(box());
  s.pick(0);
  s.pick(3, { add: true });
  assert.deepEqual([s.verts(), s.active], [[0, 3], { type: "v", id: 3 }]);
  s.pick(0, { add: true }); // selected, not active: becomes active
  assert.deepEqual([s.verts(), s.active.id], [[0, 3], 0]);
  s.pick(0, { add: true }); // active: leaves the selection
  assert.deepEqual([s.verts(), s.active], [[3], null]);
  s.pick(3, { remove: true });
  assert.ok(s.empty);
  s.setMode("f");
  s.pick(2);
  assert.deepEqual([s.counts().v[0], s.counts().e[0], s.counts().f[0]], [4, 4, 1]);
  s.pick(-1, { add: true });
  assert.equal(s.faces().length, 1, "Shift+click beside the mesh keeps the selection");
  s.pick(-1);
  assert.ok(s.empty);
});

test("switching the element mode converts the selection", () => {
  const s = createSession(box(), { mode: "f" });
  s.pick(0);
  s.setMode("e");
  assert.deepEqual([s.edges().length, s.faces().length], [4, 1]);
  s.setMode("v");
  assert.equal(s.verts().length, 4);
  s.pick(s.verts()[0], { remove: true });
  s.setMode("f");
  assert.ok(s.empty, "three corners are no face");
});

test("loops, rings, linked, grow and shrink", () => {
  const m = grid(6);
  const t = topology(m);
  const s = createSession(m, { mode: "e" });
  // an edge in the middle that runs along x
  const p = (v) => m.positions.slice(v * 3, v * 3 + 3);
  let e = -1;
  for (let i = 0; i < t.ne; i++) if (p(t.edgeV[i * 2])[2] === 0 && p(t.edgeV[i * 2 + 1])[2] === 0) e = i;
  s.loop(e);
  assert.equal(s.edges().length, 6, "across the grid");
  s.loop(e, { ring: true });
  assert.equal(s.edges().length, 7, "one edge per row");
  s.setMode("f");
  s.loop(e);
  assert.equal(s.faces().length, 6, "a strip of faces");
  s.run("less");
  assert.equal(s.faces().length, 0);
  s.pick(14);
  s.run("more");
  assert.equal(s.faces().length, 9);
  s.run("less");
  assert.deepEqual(s.faces(), [14]);
  s.run("linked");
  assert.equal(s.faces().length, 36);
  s.run("invert");
  assert.ok(s.empty);
  s.run("boundary");
  assert.equal(s.mode, "e", "edges show in edge mode");
  s.setMode("v");
  assert.equal(s.verts().length, 24);
});

test("the keyboard steps through elements and describes counts", () => {
  const s = createSession(box(), { mode: "f" });
  assert.equal(s.step(1), 0);
  assert.equal(s.step(1), 1);
  assert.equal(s.step(-1), 0);
  assert.equal(s.step(-1), 5, "wraps");
  s.step(1, { add: true });
  assert.deepEqual(s.faces(), [0, 5]);
});

test("picking takes what is visible, X-ray also what is behind", () => {
  const m = box();
  const sc = screenOf(m, front());
  const f = sc.faceAt(400, 300);
  assert.ok(faceNormal(m, f)[2] > 0.99, "the front face");
  assert.equal(sc.faceAt(5, 5), -1);
  const zs = (list) => list.map((v) => m.positions[v * 3 + 2]);
  const all = rectRegion(0, 0, 800, 600);
  const seen = sc.region(all, "v");
  assert.equal(seen.length, 4);
  assert.ok(zs(seen).every((z) => z > 0));
  assert.equal(sc.region(all, "v", { through: true }).length, 8);
  assert.equal(sc.region(all, "e").length, 4);
  assert.equal(sc.region(all, "e", { through: true }).length, 12);
  assert.deepEqual(sc.region(all, "f"), [f]);
  assert.equal(sc.region(all, "f", { through: true }).length, 6);
  const v = seen[0];
  assert.equal(sc.vertexAt(sc.x[v] + 3, sc.y[v] - 2), v);
  assert.equal(sc.vertexAt(400, 300), -1);
  const back = [...Array(8).keys()].find((i) => !seen.includes(i));
  assert.equal(sc.vertexAt(sc.x[back], sc.y[back], { radius: 4 }), -1, "hidden behind the front face");
  assert.equal(sc.vertexAt(sc.x[back], sc.y[back], { radius: 4, through: true }), back);
  const mid = [(sc.x[seen[0]] + sc.x[seen[1]]) / 2, (sc.y[seen[0]] + sc.y[seen[1]]) / 2];
  assert.ok(sc.edgeAt(mid[0], mid[1]) >= 0);
});

test("projection matches the viewport's camera, also orthographic and with an object transform", () => {
  const m = box();
  const W = [0, 2, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0.5, -0.25, 1, 1];
  for (const l of [front({ yaw: 30, pitch: 20 }), front({ yaw: -50, pitch: 60, ortho: true })]) {
    const sc = createScreen({ mesh: m, matrix: W, lens: l, w: 640, h: 480 });
    for (let v = 0; v < 8; v++) {
      const [x, y, z] = m.positions.slice(v * 3, v * 3 + 3);
      const q = C.project(l, [0, 1, 2].map((k) => W[k] * x + W[4 + k] * y + W[8 + k] * z + W[12 + k]), 640, 480);
      assert.ok(Math.abs(q.x - sc.x[v]) < 0.01 && Math.abs(q.y - sc.y[v]) < 0.01);
    }
  }
});

test("geometry behind the camera is cut at the near plane", () => {
  const m = fromPolygons([-50, -1, 50, 50, -1, 50, 50, -1, -50, -50, -1, -50], [[0, 1, 2, 3]]);
  const sc = screenOf(m, front({ pitch: 5 }));
  assert.equal(sc.faceAt(400, 590), 0, "the floor below the eye");
  assert.ok(sc.edgeAt(...[400, sc.y[2]], { radius: 20 }) >= 0);
  assert.ok(sc.region(rectRegion(0, 500, 800, 600), "f").includes(0));
});

test("lasso and circle regions", () => {
  const u = lassoRegion([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 20, y: 30 }, { x: 20, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 30 }, { x: 0, y: 30 }]);
  assert.deepEqual([u.has(5, 20), u.has(15, 20), u.has(25, 20), u.has(15, 5)], [true, false, true, true]);
  assert.deepEqual(u.box, [0, 0, 30, 30]);
  const c = circleRegion(10, 10, 5);
  assert.deepEqual([c.has(13, 13), c.has(15, 14)], [true, false]);
});

test("concave faces are drawn and picked as they are", () => {
  // an L in the XY plane
  const m = fromPolygons([0, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0, 1, 2, 0, 0, 2, 0], [[3, 4, 5, 0, 1, 2]]);
  const area = (pos, idx) => {
    let a = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const [p, q, r] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
      const s = ((pos[q] - pos[p]) * (pos[r + 1] - pos[p + 1]) - (pos[q + 1] - pos[p + 1]) * (pos[r] - pos[p])) / 2;
      assert.ok(s > 0, "every triangle faces the front");
      a += s;
    }
    return a;
  };
  const d = drawable(toMeshData(m));
  assert.equal(d.triangles, 4);
  assert.ok(Math.abs(area(d.positions, d.index) - 3) < 1e-6);
  assert.ok(Math.abs(area(m.positions, triangles(m).index) - 3) < 1e-6);
});

test("a dragged mesh refreshes positions, normals and bounds in place", () => {
  const m = box();
  const data = toMeshData(m);
  const d = drawable(data);
  const { index } = d;
  const moved = m.positions.map((v, i) => (i % 3 === 1 ? v * 3 : v));
  refreshDrawable(d, data, moved);
  const fresh = drawable(toMeshData(withPositions(m, moved)));
  assert.deepEqual([...d.positions], [...fresh.positions]);
  assert.deepEqual([...d.normals], [...fresh.normals]);
  assert.deepEqual(d.bounds, fresh.bounds);
  assert.equal(d.index, index);
});

test("the navigation gizmo finds the axes of the view", () => {
  const l = front();
  const right = navPoints(l, 800).find((q) => q.view === "right");
  assert.equal(navHit(l, 800, right).view, "right");
  assert.equal(navHit(l, 800, navPoints(l, 800).at(-1)).view, "front", "the end facing the eye wins");
  assert.equal(navHit(l, 800, { x: 100, y: 300 }), null);
});

test("the ground grid turns to face straight front and side views", () => {
  const facing = (v) => {
    const l = C.lensOf(C.viewPreset(C.defaultCamera(), v));
    const p = G.viewPlane(G.GROUND, l);
    return Math.abs(dot(p.normal || G.planeAxes(p).n, l.back));
  };
  for (const v of ["front", "back", "left", "right", "top"]) assert.ok(facing(v) > 0.999, v);
  assert.equal(G.viewPlane(G.GROUND, C.lensOf(C.defaultCamera())), G.GROUND);
});

test("edit mode has its own keys on top of both keymaps", () => {
  for (const k of ["blender", "simple"]) {
    assert.equal(resolveKey(k, { key: "2" }, "edit"), "edit.mode.e");
    assert.equal(resolveKey(k, { key: "2" }), null);
    assert.equal(resolveKey(k, { key: "Escape" }, "edit"), "edit.escape");
    assert.equal(resolveKey(k, { key: "Enter" }, "edit"), "mode.edit", "Enter goes in and out");
    assert.equal(resolveKey(k, { key: "/" }), "view.local");
    assert.equal(resolveKey(k, { key: "1", code: "Numpad1" }, "edit"), "view.front", "the numpad stays with the views");
  }
  assert.deepEqual(keysFor("blender", "edit.next", "edit"), ["Page Down"]);
});

test("menus can belong to a mode", () => {
  const st = { doc: {}, studio: "world" };
  const m = { label: "Object", studios: ["world"], mode: "object" };
  assert.equal(menuVisible(m, st), true);
  assert.equal(menuVisible(m, { ...st, worldMode: "edit" }), false);
});

test("a mesh of 100,000 triangles is projected and picked quickly", () => {
  const m = grid(224);
  const l = front({ pitch: 45, dist: 420 });
  topology(m);
  triangles(m);
  const t0 = performance.now();
  const sc = screenOf(m, l, 1200, 800);
  const n = sc.region(rectRegion(0, 0, 1200, 800), "v").length;
  const ms = performance.now() - t0;
  assert.ok(n > 45000);
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`); // generous: shared CI machines
});
