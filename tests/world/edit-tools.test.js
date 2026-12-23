// The mesh tools of edit mode: element transforms, snapping, the tool table, separate and join (docs/world-studio.md).
import test from "node:test";
import assert from "node:assert/strict";
import { primitive } from "../../app/src/engine/world/mesh/prims.js";
import { assertValid, faceCount, vertexCount, bounds, withPositions } from "../../app/src/engine/world/mesh/mesh.js";
import { topology, edgeRing } from "../../app/src/engine/world/mesh/halfedge.js";
import { emptyDocument, primDefaults } from "../../app/src/engine/world/schema.js";
import { apply } from "../../app/src/engine/world/ops.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { createSession } from "../../app/src/world/edit/session.js";
import { beginElements, falloff, FALLOFFS, normalAxes } from "../../app/src/world/edit/transform.js";
import { createSnapper } from "../../app/src/world/edit/snap.js";
import { MESH_TOOLS, createContext, defaults, runTool, canRun } from "../../app/src/world/edit/ops.js";
import { separateOps, joinOps } from "../../app/src/world/edit/objects.js";
import { ringSegments } from "../../app/src/world/edit/tools.js";
import { EDIT_KEYMAPS } from "../../app/src/world/keymap.js";
import { WORLD_MENU_ITEMS } from "../../app/src/world/menus.js";
import { registerWorldCommands } from "../../app/src/commands/world.js";
import { nextConstraint, constraintVectors } from "../../app/src/world/transform.js";
import { kernelMesh } from "../../app/src/world/geometry.js";
import { IDENTITY, composeMatrix } from "../../app/src/world/math.js";
import * as C from "../../app/src/world/camera.js";

const box = () => primitive({ kind: "box", size: [2, 2, 2] });
const near = (a, b, eps = 1e-5) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < eps), `${a} ≠ ${b}`);
const at = (m, v) => [...m.positions.subarray(v * 3, v * 3 + 3)];
/** The top face of a box: the one whose normal is +y. */
const topFace = (m) => [...Array(faceCount(m)).keys()].find((f) => [0, 1, 2, 3].every((i) => at(m, m.corners[m.faceStart[f] + i])[1] > 0));

test("moving a face moves its corners and nothing else, in the space of a turned and scaled object", () => {
  const m = box();
  const s = createSession(m, { mode: "f" });
  s.pick(topFace(m));
  const W = composeMatrix([3, 0, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2], [2, 2, 2]);
  const st = beginElements(m, s, { matrix: W });
  const out = withPositions(m, st.positions({ move: [2, 0, 0] })); // world x is local −y here, half as long
  for (let v = 0; v < 8; v++) {
    const [x, y, z] = at(m, v);
    near(at(out, v), y > 0 ? [x, y - 1, z] : [x, y, z]);
  }
});

test("rotate and scale use the pivot; individual origins turn every part around itself", () => {
  const m = box();
  const s = createSession(m, { mode: "f" });
  s.pick(topFace(m));
  const st = beginElements(m, s, { matrix: IDENTITY, mode: "scale" });
  near(st.pivot, [0, 1, 0]);
  const out = withPositions(m, st.positions({ scale: [0.5, 0.5, 0.5] }));
  near(bounds(out)[1], [1, 1, 1]);
  for (const v of s.verts()) near(at(out, v).map(Math.abs), [0.5, 1, 0.5]);
  const around = beginElements(m, s, { matrix: IDENTITY, mode: "rotate", pivot: "cursor", cursor: [0, 0, 0] }).positions({ rotate: { axis: [0, 0, 1], deg: 180 } });
  for (const v of s.verts()) assert.ok(around[v * 3 + 1] < -0.99);

  const two = createSession(m, { mode: "f" });
  two.pick(topFace(m));
  const bottom = [...Array(6).keys()].find((f) => !two.faces().includes(f) && [0, 1, 2, 3].every((i) => at(m, m.corners[m.faceStart[f] + i])[1] < 0));
  two.pick(bottom, { add: true });
  const own = beginElements(m, two, { matrix: IDENTITY, mode: "scale", pivot: "individual" }).positions({ scale: [0, 0, 0] });
  for (let v = 0; v < 8; v++) near([...own.subarray(v * 3, v * 3 + 3)], [0, m.positions[v * 3 + 1], 0]);
});

test("the normal orientation points along the face, also with an uneven scale", () => {
  const m = box();
  const s = createSession(m, { mode: "f" });
  s.pick(topFace(m));
  const [x, y, z] = normalAxes(m, s, composeMatrix([0, 0, 0], [0, 0, 0, 1], [3, 1, 1]));
  near(z, [0, 1, 0]);
  for (const [a, b] of [[x, y], [y, z], [x, z]]) assert.ok(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < 1e-9);
  const st = beginElements(m, s, { matrix: IDENTITY });
  const c = { axis: "z", space: "normal", plane: false, start: true };
  near(constraintVectors(st, c).axis, [0, 1, 0]);
  // the constraint a tool starts with gives way to the pressed axis; a second press uses the chosen orientation
  assert.deepEqual(nextConstraint(c, "z"), { axis: "z", space: "global", plane: false });
  assert.equal(nextConstraint({ axis: "z", space: "global", plane: false }, "z", false, "normal").space, "normal");
});

test("proportional editing: neighbors follow less with the distance and stop at the radius", () => {
  for (const f of FALLOFFS) {
    assert.ok(Math.abs(falloff(f, 0) - 1) < 1e-9, f);
    assert.equal(falloff(f, 1), 0, f);
  }
  const m = primitive({ kind: "grid", size: [10, 10], x: 10, y: 10 });
  const s = createSession(m, { mode: "v" });
  const mid = [...Array(vertexCount(m)).keys()].find((v) => Math.hypot(...at(m, v)) < 1e-6);
  s.pick(mid);
  const st = beginElements(m, s, { matrix: IDENTITY, prop: { on: true, radius: 2.5, falloff: "linear", connected: false } });
  const out = st.positions({ move: [0, 1, 0] });
  for (let v = 0; v < vertexCount(m); v++) {
    const d = Math.hypot(m.positions[v * 3], m.positions[v * 3 + 2]);
    assert.ok(Math.abs(out[v * 3 + 1] - Math.max(0, 1 - d / 2.5)) < 1e-5, `distance ${d}`);
  }
  assert.ok(st.moving(mid));
  st.setProp({ on: false });
  assert.equal(st.positions({ move: [0, 1, 0] }).filter((y, i) => i % 3 === 1 && y === 1).length, 1);
});

test("connected only: another part of the mesh next to the selection stays", () => {
  const m = runTool("duplicate", createContext({ mesh: box(), sel: createSession(box(), { mode: "f", sel: null }).sel && allFaces(box()), mode: "f" }), { offset: [2.1, 0, 0] }).mesh;
  const s = createSession(m, { mode: "v" });
  s.pick([...Array(8).keys()].find((v) => at(m, v)[0] > 0));
  const prop = { on: true, radius: 3, falloff: "constant" };
  const moved = (connected) => {
    const out = beginElements(m, s, { matrix: IDENTITY, prop: { ...prop, connected } }).positions({ move: [0, 5, 0] });
    return [...Array(16).keys()].filter((v) => out[v * 3 + 1] !== m.positions[v * 3 + 1]);
  };
  assert.ok(moved(false).some((v) => v >= 8));
  assert.ok(moved(true).every((v) => v < 8));
});
function allFaces(m) {
  const s = createSession(m, { mode: "f" });
  s.run("all");
  return s.sel;
}

test("snapping finds a corner, the middle of an edge, an edge and a face, nearest object first", () => {
  const m = box();
  const cam = { ...C.defaultCamera(), target: [0, 0, 0], dist: 8, yaw: 0, pitch: 0, ortho: false };
  const pane = { lens: C.lensOf(cam), w: 800, h: 600 };
  const targets = [{ id: "a", mesh: m, matrix: IDENTITY }];
  const snapper = createSnapper();
  const px = (p) => C.project(pane.lens, p, 800, 600);
  const kinds = ["vertex", "edge", "face"];
  const find = (p, o = {}) => snapper.find(p, { pane, targets, kinds, ...o });
  const c = px([1, 1, 1]);
  near(find({ x: c.x - 4, y: c.y + 4 }).point, [1, 1, 1]);
  assert.equal(find(px([0.05, 1, 1])).kind, "middle");
  const e = find(px([0.5, 1, 1]));
  assert.equal(e.kind, "edge");
  near(e.point, [0.5, 1, 1], 1e-3);
  const f = find(px([0.3, 0.2, 1]));
  assert.equal(f.kind, "face");
  near(f.point, [0.3, 0.2, 1], 1e-4);
  assert.equal(find({ x: 5, y: 5 }), null);
  // vertices that move along are no targets
  assert.equal(find(c, { targets: [{ ...targets[0], skip: () => true }] }), null);
});

test("every tool runs from its defaults on a selection that fits and leaves a valid mesh", () => {
  const open = primitive({ kind: "grid", size: [2, 2], x: 4, y: 4 });
  const input = { fill: "ring", gridFill: "hole", bridge: "two" };
  for (const id of Object.keys(MESH_TOOLS)) {
    const s = createSession(input[id] ? open : box(), { mode: "f" });
    let params = {};
    if (input[id]) {
      const inner = [5, 6, 9, 10];
      const r = runTool("deleteOnlyFaces", ctxOf(open, inner), {});
      const holes = createSession(r.mesh, { mode: "e" });
      holes.run("boundary");
      const topo = topology(r.mesh);
      if (id !== "bridge") holes.region(holes.edges().filter((e) => [0, 1].every((k) => Math.abs(at(r.mesh, topo.edgeV[e * 2 + k])[0]) < 0.9 && Math.abs(at(r.mesh, topo.edgeV[e * 2 + k])[2]) < 0.9)));
      s.setMode("e");
      s.setMesh(r.mesh, holes.sel);
      if (id === "bridge") {
        // two separate boxes without the faces that look at each other
        s.setMesh(tunnel());
        s.run("boundary");
      }
    } else if (!["hull", "symmetrize", "recalcNormals"].includes(id)) s.pick(topFace(s.mesh));
    if (id === "loopCut") params = { edge: 0 };
    if (id === "mergeDistance") params = { distance: 3 };
    assert.ok(canRun(id, s), `${id} can run`);
    const ctx = createContext({ mesh: s.mesh, sel: s.sel, mode: s.mode });
    const r = runTool(id, ctx, params);
    assertValid(r.mesh);
    assert.ok(r.selection?.v, id);
  }
});
function ctxOf(m, faces) {
  const s = createSession(m, { mode: "f" });
  s.region(faces);
  return createContext({ mesh: m, sel: s.sel, mode: "f" });
}
function tunnel() {
  const m = runTool("duplicate", createContext({ mesh: box(), sel: allFaces(box()), mode: "f" }), { offset: [4, 0, 0] }).mesh;
  const faces = [...Array(faceCount(m)).keys()].filter((f) => [0, 1, 2, 3].every((i) => Math.abs(at(m, m.corners[m.faceStart[f] + i])[0] - (f < 6 ? 1 : 3)) < 1e-6));
  assert.equal(faces.length, 2);
  return runTool("deleteOnlyFaces", ctxOf(m, faces), {}).mesh;
}

test("fill never closes a closed mesh twice; bridging two faces opens them first", () => {
  assert.throws(() => runTool("fill", ctxOf(box(), [0]), {}), /closed loop/);
  const two = runTool("duplicate", createContext({ mesh: box(), sel: allFaces(box()), mode: "f" }), { offset: [4, 0, 0] }).mesh;
  const facing = [...Array(12).keys()].filter((f) => [0, 1, 2, 3].every((i) => Math.abs(at(two, two.corners[two.faceStart[f] + i])[0] - (f < 6 ? 1 : 3)) < 1e-6));
  const m = runTool("bridge", ctxOf(two, facing), {}).mesh;
  assertValid(m);
  assert.equal(faceCount(m), 14);
  assert.ok(topology(m).edgeN.every((n) => n === 2), "closed");
});

test("a loop cut selects its loops only; edges with branches do not slide", () => {
  const m = box();
  const cut = runTool("loopCut", createContext({ mesh: m, sel: allFaces(m) }), { edge: 0, count: 2 });
  const s = createSession(cut.mesh, { mode: "e", sel: cut.selection });
  assert.equal(s.edges().length, 8);
  assertValid(runTool("edgeSlide", createContext({ mesh: s.mesh, sel: s.sel, mode: "e" }), { factor: 0.5 }).mesh);
  assert.throws(() => runTool("edgeSlide", createContext({ mesh: m, sel: allFaces(m), mode: "e" }), { factor: 0.5 }), /branches/);
});

test("lengths are meters in the world, whatever the scale of the object", () => {
  const m = box();
  const s = createSession(m, { mode: "f" });
  s.pick(topFace(m));
  const ctx = createContext({ mesh: m, sel: s.sel, mode: "f", matrix: composeMatrix([0, 0, 0], [0, 0, 0, 1], [2, 2, 2]) });
  assert.ok(Math.abs(bounds(runTool("extrudeIndividual", ctx, { distance: 1 }).mesh)[1][1] - 1.5) < 1e-6);
  assert.ok(Math.abs(bounds(runTool("extrude", ctx, { offset: [0, 1, 0] }).mesh)[1][1] - 1.5) < 1e-6);
});

test("the loop cut line crosses the ring with its sides matched", () => {
  const m = box();
  const segs = ringSegments(m, 0);
  assert.equal(segs.length, 4);
  const d = (a, b) => Math.hypot(...at(m, a).map((v, i) => v - at(m, b)[i]));
  for (const [a, b, c, e] of segs) assert.ok(d(a, b) === 2 && d(c, e) === 2 && d(a, c) === 2 && d(b, e) === 2);
  assert.equal(edgeRing(m, topology(m), 0).length, 4);
});

// ------------------------------------------------------------------------------------------- objects
function twoBoxes() {
  let model = emptyDocument();
  const scene = Object.keys(model.scenes)[0];
  model = apply(model, { op: "batch", ops: [
    { op: "node.create", id: "na", type: "mesh", scene, fields: { name: "A", prim: { ...primDefaults("box"), size: [2, 2, 2] } } },
    { op: "node.create", id: "nb", type: "mesh", scene, fields: { name: "B", prim: { ...primDefaults("box"), size: [2, 2, 2] }, xf: { p: [5, 0, 0], r: [0, 0, 0], s: [-1, 1, 1], ro: "XYZ" } } },
    { op: "node.create", id: "nc", type: "mesh", parent: "nb", fields: { name: "C", prim: { ...primDefaults("box"), size: [1, 1, 1] } } },
  ] }).model;
  return { model, scene };
}

test("join: one mesh in place of the active object; children stay; separate by loose parts takes it apart", () => {
  const { model, scene } = twoBoxes();
  const { op, skipped } = joinOps(model, ["na", "nb"], "na", scene);
  assert.equal(skipped, 0);
  const res = apply(model, op);
  assert.deepEqual(validate(res.model).errors || [], []);
  assert.ok(!res.model.nodes.nb);
  assert.equal(res.model.nodes.nc.parent, "na");
  const m = kernelMesh(res.model.nodes.na, res.model);
  assertValid(m);
  assert.equal(faceCount(m), 12);
  near(bounds(m)[1], [6, 1, 1]);
  // a mirrored object keeps its faces turned outward
  const s = createSession(m, { mode: "f" });
  const f = [...Array(12).keys()].find((i) => [0, 1, 2, 3].every((k) => at(m, m.corners[m.faceStart[i] + k])[0] > 5.99));
  s.pick(f);
  near(normalAxes(m, s, IDENTITY)[2], [1, 0, 0]);
  const back = apply(res.model, res.inverse).model;
  assert.deepEqual(Object.keys(back.nodes).sort(), Object.keys(model.nodes).sort());

  const parts = runSeparate(m);
  const sep = apply(res.model, separateOps(res.model, "na", parts.mesh, parts.parts, scene).op);
  assert.deepEqual(validate(sep.model).errors || [], []);
  const meshes = Object.values(sep.model.nodes).filter((n) => n.mesh);
  assert.deepEqual(meshes.map((n) => faceCount(kernelMesh(n, sep.model))), [6, 6]);
  assert.equal(Object.keys(sep.model.meshes).length, 2);
});
import { runOp } from "../../app/src/engine/world/mesh/ops/index.js";
const runSeparate = (m) => runOp("separate", m, null, { by: "loose" });

// ------------------------------------------------------------------------------------------- reach
test("every mesh tool is a command in the Mesh menu, and every edit key has an action", () => {
  const cmds = new Set();
  registerWorldCommands({ registerCommand: (id) => cmds.add(id), prefs: {} });
  const flat = (items) => items.flatMap((x) => (typeof x === "string" ? [x] : flat(x.items)));
  for (const m of WORLD_MENU_ITEMS) for (const id of flat(m.items)) if (id.startsWith("world.")) assert.ok(cmds.has(id), `${m.label}: ${id}`);
  const mesh = new Set(flat(WORLD_MENU_ITEMS.find((m) => m.label === "Mesh").items));
  for (const id of [...Object.keys(MESH_TOOLS), "knife"]) assert.ok(mesh.has(`world.mesh.${id}`), id);
  for (const [k, map] of Object.entries(EDIT_KEYMAPS)) {
    for (const b of map) if (b.action.startsWith("edit.tool.") && b.action !== "edit.tool.knife") assert.ok(MESH_TOOLS[b.action.slice(10)], `${k}: ${b.action}`);
    const seen = map.map((b) => [b.key?.toLowerCase(), b.code, !!b.shift, !!b.mod, !!b.alt].join());
    assert.equal(new Set(seen).size, seen.length, `${k}: a key is used twice`);
  }
  for (const [id, tool] of Object.entries(MESH_TOOLS)) {
    if (tool.drag) assert.ok(tool.params[tool.drag.param], id);
    assert.deepEqual(Object.keys(defaults(id)), Object.keys(tool.params));
  }
});
