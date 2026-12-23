// World Studio shell, pure parts next to the controller (task T5): the ground grid and workplanes on the shared grid
// engine (docs/concepts/world-studio.md §6.2), the outliner's rows in large scenes, live modifier stacks
// (world/evaluate.js) and the menus' commands.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument, modDefaults, primDefaults } from "../../app/src/engine/world/schema.js";
import { apply, applyAll } from "../../app/src/engine/world/ops.js";
import { evaluateJob } from "../../app/src/engine/world/mods/job.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";
import * as G from "../../app/src/world/grid.js";
import { dot, sub, norm, cross } from "../../app/src/world/math.js";
import { createEvaluator, stackRefs } from "../../app/src/world/evaluate.js";
import { localBounds, faceCount } from "../../app/src/world/geometry.js";
import { outlinerRows } from "../../app/src/world/panels/outliner.js";
import { WORLD_MENUS } from "../../app/src/studios/world.js";
import { fillWorldMenus } from "../../app/src/world/menus.js";
import { registerWorldCommands } from "../../app/src/commands/world.js";

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("points snapped on a rotated workplane lie on the plane and on a grid feature", () => {
  const normal = norm([0.3, 0.8, -0.5]);
  const plane = { origin: [1, 2, 3], normal, xAxis: norm(cross([0, 0, 1], normal)) };
  const rnd = seededRandom(11);
  for (const type of ["square", "hex", "triangular", "isometric", "polar"].filter((x) => G.GRID_TYPE_IDS.includes(x))) {
    for (let i = 0; i < 40; i++) {
      const p = G.fromPlane(plane, rnd() * 8 - 4, rnd() * 8 - 4);
      const s = G.snapPoint({ type, size: 1, subdivisions: 1 }, plane, p, 10);
      assert.ok(near(dot(sub(s.point, plane.origin), normal), 0, 1e-9), `${type}: on the plane`);
      assert.notEqual(s.kind, "increment", `${type}: a grid feature is within reach`);
      const again = G.snapPoint({ type, size: 1, subdivisions: 1 }, plane, s.point, 1e-3);
      assert.ok(again.point.every((v, k) => near(v, s.point[k], 1e-6)), `${type}: a snapped point stays`);
    }
  }
});

test("the ground plane maps (u, v) to (u, 0, v) and keeps the height when snapping", () => {
  const p = G.fromPlane(G.GROUND, 2, 3);
  assert.deepEqual(G.toPlane(G.GROUND, p).map((v) => v + 0), [2, 3, 0]);
  assert.ok(near(p[1], 0));
  const s = G.snapPoint({ size: 1, subdivisions: 4 }, G.GROUND, [1.02, 0.7, -0.98], 0.2);
  assert.ok(near(s.point[0], 1) && near(s.point[1], 0.7) && near(s.point[2], -1));
});

function bigScene(n) {
  const m = emptyDocument({ title: "Big", created: "2026-01-01T00:00:00Z", random: seededRandom(5), starter: false });
  const scene = Object.keys(m.scenes)[0];
  const nodes = {};
  const ord = (i) => `a${String(i).padStart(6, "0")}`;
  for (let i = 0; i < n; i++) {
    const parent = i % 100 ? `n${i - (i % 100)}` : null;
    nodes[`n${i}`] = { id: `n${i}`, type: i % 100 ? "mesh" : "group", name: `Node ${i}`, scene, parent, ord: ord(i) };
  }
  return { model: { ...m, nodes }, scene };
}

test("the outliner lists 50,000 nodes in tree order, collapsed, open and filtered", () => {
  const { model, scene } = bigScene(50000);
  assert.equal(outlinerRows(model, scene, new Set()).length, 500);
  const open = new Set(Object.keys(model.nodes).filter((id) => model.nodes[id].type === "group"));
  const t0 = performance.now();
  const rows = outlinerRows(model, scene, open);
  assert.ok(performance.now() - t0 < 2000);
  assert.equal(rows.length, 50000);
  assert.deepEqual(rows.slice(0, 2), [{ id: "n0", depth: 0, kids: 99, setsize: 500, pos: 1 }, { id: "n1", depth: 1, kids: 0, setsize: 99, pos: 1 }]);
  assert.deepEqual(outlinerRows(model, scene, new Set(), "node 4999").map((r) => r.id).slice(0, 2), ["n4900", "n4999"]);
});

function twoBoxes(mods) {
  let m = emptyDocument({ title: "T", created: "2026-01-01T00:00:00Z", random: seededRandom(3), starter: false });
  const scene = Object.keys(m.scenes)[0];
  m = applyAll(m, [
    { op: "node.create", id: "cut", type: "mesh", scene, fields: { name: "Cutter", prim: primDefaults("box"), xf: { p: [0.5, 0.5, 0.5], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } },
    { op: "node.create", id: "box", type: "mesh", scene, fields: { name: "Box", prim: primDefaults("box"), mods } },
  ]).model;
  return m;
}

test("a modifier stack resolves to the base first, then to the evaluated mesh, and bounds follow", async () => {
  const m = twoBoxes([{ id: "md1", ...modDefaults("array") }]);
  const ready = [];
  const ev = createEvaluator({ run: async (a) => (await evaluateJob(a)).r, onReady: (id) => ready.push(id) });
  assert.equal(ev.resolve(m.nodes.box, m).faceSizes.length, 6);
  await ev.idle();
  assert.deepEqual(ready, ["box"]);
  assert.equal(ev.resolve(m.nodes.box, m).faceSizes.length, 12);
  assert.equal(faceCount(m, "box"), 12);
  const b = localBounds(m, "box");
  assert.ok(near(b[1][0] - b[0][0], 2));
});

test("a boolean cutter is hidden, and moving it re-evaluates only the stack that uses it", async () => {
  const m = twoBoxes([{ id: "md1", ...modDefaults("boolean"), with: "cut" }]);
  let runs = 0;
  const ev = createEvaluator({ run: async (a) => (runs++, (await evaluateJob(a)).r) });
  ev.resolve(m.nodes.cut, m);
  ev.resolve(m.nodes.box, m);
  await ev.idle();
  assert.deepEqual([...ev.cutters(m)], ["cut"]);
  assert.deepEqual(ev.warnings(m.nodes.box), []);
  assert.ok(ev.resolve(m.nodes.box, m).faceSizes.length > 6);
  assert.deepEqual(ev.changed(m), []);
  assert.equal(runs, 1);
  const moved = apply(m, { op: "node.update", id: "cut", set: { "xf.p": [5, 5, 5] } }).model;
  assert.deepEqual(ev.changed(moved), ["box"]);
  ev.resolve(moved.nodes.box, moved);
  await ev.idle();
  assert.equal(runs, 2);
  assert.deepEqual([...stackRefs(moved.nodes.box, moved).keys()], ["cut"]);
});

test("a failing evaluation shows the base mesh and says why", async () => {
  const m = twoBoxes([{ id: "md1", ...modDefaults("weld") }]);
  const ev = createEvaluator({ run: async () => { throw new Error("worker lost"); } });
  ev.resolve(m.nodes.box, m);
  await ev.idle();
  assert.equal(ev.resolve(m.nodes.box, m).faceSizes.length, 6);
  assert.equal(ev.warnings(m.nodes.box)[0].message, "worker lost");
});

test("every command of the World menus is registered", () => {
  const ids = new Set();
  registerWorldCommands({ registerCommand: (id, c) => (assert.ok(c.label && typeof c.run === "function", id), assert.deepEqual(c.studios, ["world"]), ids.add(id)), prefs: {} });
  const visit = (items) => items.forEach((x) => (typeof x === "string" ? x.startsWith("world.") && assert.ok(ids.has(x), x) : x.items && visit(x.items)));
  fillWorldMenus(WORLD_MENUS);
  assert.ok(WORLD_MENUS.every((m) => m.items.length > 0));
  WORLD_MENUS.forEach((m) => visit(m.items));
  for (const id of ["world.import", "world.export.glb", "world.export.obj"]) assert.ok(ids.has(id), id);
});
