// The World capabilities on a document without a window: every example of every definition, one undo step for each
// change, and what the errors tell a model.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { newModel } from "../../app/src/capabilities/defs/world/new.js";
import defs from "../../app/src/capabilities/defs/world/index.js";
import { CapabilityRegistry } from "../../app/src/capabilities/registry.js";
import { toolDescription, toolSchema } from "../../app/src/capabilities/adapters/tool.js";
import { runCapability } from "../../app/src/capabilities/run.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { storeModel } from "../../app/src/engine/world/format.js";
import { worldMatrix } from "../../app/src/engine/world/tree.js";
import { shapesOf } from "../../app/src/capabilities/defs/world/scene.js";

const registry = new CapabilityRegistry(defs);
const tool = (name) => registry.tools().get(name);
async function scene(objects) {
  const doc = new Doc({ name: "Test", studio: "world", width: 100, height: 100, pages: 1 });
  doc.office = new OfficeProject(await newModel({ title: "Test" }), "world");
  doc.history.clear();
  const call = (name, input = {}, opts) => {
    const caps = tool(name);
    const { action, ...rest } = input;
    return runCapability(caps.length > 1 ? caps.find((c) => c.verb === action) : caps[0], { doc, app: null }, rest, opts);
  };
  if (objects) await call("world_create", { objects });
  const model = () => doc.office.model;
  const node = (n) => Object.values(model().nodes).find((x) => x.name === n);
  const bounds = async (n) => (await shapesOf(model(), Object.keys(model().scenes)[0])).bounds([node(n).id]);
  return { doc, call, model, node, bounds };
}
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const fails = (p, code, re) => assert.rejects(p, (e) => (assert.equal(e.code, code, e.stack), re && assert.match(`${e.message} ${e.hint || ""} ${JSON.stringify(e.candidates || "")}`, re), true));
const TOYS = [
  { type: "box", name: "Cube", on: "ground" },
  { type: "sphere", name: "Ball", radius: 0.3, position: [2, 0, 0], on: "ground" },
  { type: "cylinder", name: "Column", radius: 0.2, height: 2, position: [4, 0, 0], on: "ground" },
  { type: "terrain", name: "Island", size: [30, 30], height: 4, seed: 3, position: [0, 0, 40] },
  { type: "tree", name: "Tree", height: 1.5, position: [-4, 0, 0] },
];

test("every example runs, valid and as one undo step", async () => {
  for (const cap of registry.list()) {
    if (!cap.headless) continue;
    for (const e of cap.examples) {
      const { doc, model } = await scene(TOYS);
      const before = model();
      const steps = doc.history.undoStack?.length;
      const host = { doc, app: null };
      if (cap.access !== "read") {
        const dry = await runCapability(cap, host, e.input, { dryRun: true });
        assert.equal(dry.dryRun, true);
        assert.equal(model(), before, `${cap.id}: a dry run changes nothing`);
      }
      const r = await runCapability(cap, host, e.input);
      assert.ok(r.ok && r.summary, `${cap.id}: ${e.says}`);
      const v = validate(model());
      assert.deepEqual(v.errors, [], `${cap.id}: ${e.says}`);
      if (cap.access === "read") assert.equal(model(), before);
      else {
        assert.notEqual(model(), before, `${cap.id}: ${e.says}`);
        if (steps !== undefined) assert.equal(doc.history.undoStack.length, steps + 1);
        const after = JSON.stringify(storeModel(model()));
        doc.undo();
        assert.equal(JSON.stringify(storeModel(model())), JSON.stringify(storeModel(before)), `${cap.id}: undo`);
        doc.redo();
        assert.equal(JSON.stringify(storeModel(model())), after, `${cap.id}: redo`);
      }
    }
  }
});

test("tools: few, described in full, and compact", () => {
  const tools = [...registry.tools()];
  assert.ok(tools.length <= 16, `${tools.length} tools`);
  const size = tools.reduce((n, [name, caps]) => n + JSON.stringify({ name, description: toolDescription(caps), input: toolSchema(caps) }).length, 0);
  assert.ok(size / 4 < 9000, `about ${Math.round(size / 4)} tokens`);
});

test("create: sizes, places, nesting and materials", async () => {
  const s = await scene([
    { type: "group", name: "Table", position: [3, 0, 0], on: "ground", children: [{ type: "box", name: "Top", size: [2, 0.1, 1], position: [0, 0.95, 0] }, { type: "cylinder", name: "Leg", radius: 0.05, height: 0.9, position: [0, 0.45, 0] }] },
    { type: "sphere", name: "Ball", radius: 0.2, position: [3.5, 0, 0], on: "Table", material: "gold" },
  ]);
  const top = await s.bounds("Top");
  near(top[1][1], 1);
  near(top[0][0], 2);
  near((await s.bounds("Ball"))[0][1], 1);
  assert.equal(s.model().materials[s.node("Ball").mats[0]].name, "Gold");
  // the same name again uses the same material
  await s.call("world_create", { objects: [{ type: "box", material: "gold" }] });
  assert.equal(Object.values(s.model().materials).filter((m) => m.name === "Gold").length, 1);
  const pipe = await s.call("world_create", { objects: [{ type: "pipe", name: "Pipe", points: [[0, 0, 0], [0, 1, 0], [1, 1, 0]], radius: 0.05 }, { type: "lathe", name: "Vase", profile: [[0, 0], [0.3, 0.1], [0.15, 0.5], [0.2, 0.7]] }, { type: "extrude", name: "Sign", svg: "M0 0 H20 V10 H0 Z", depth: 0.1 }, { type: "capsule", name: "Pill", radius: 0.2, height: 1 }] });
  assert.equal(pipe.objects.length, 4);
  const pill = await s.bounds("Pill");
  near(pill[1][1] - pill[0][1], 1);
  const sign = await s.bounds("Sign");
  near(sign[1][1] - sign[0][1], 1, 0.03);
});

test("create: generators are deterministic, stand on the ground and have their parts", async () => {
  const list = ["round", "pine", "palm", "bare"].map((style, i) => ({ type: "tree", name: style, style, height: 3, seed: 5, position: [i * 4, 0, 0] }));
  const more = [{ type: "rock", name: "Rock", size: [2, 1, 1.5], seed: 2 }, { type: "bush", name: "Bush" }, { type: "cloud", name: "Cloud", position: [0, 9, 0] }, ...["island", "hills", "mountain", "dunes", "valley"].map((shape) => ({ type: "terrain", name: shape, shape, segments: 32 }))];
  const a = await scene([...list, ...more]);
  const b = await scene([...list, ...more]);
  const hashes = (s) => Object.values(s.model().meshes).map((m) => m.hash).sort();
  assert.deepEqual(hashes(a), hashes(b));
  for (const t of ["round", "pine", "palm", "bare"]) {
    const [lo, hi] = await a.bounds(t);
    assert.ok(hi[1] - lo[1] > 2.2 && hi[1] - lo[1] < 3.6, `${t} is ${hi[1] - lo[1]} m tall`);
    near(lo[1], 0, 0.05);
  }
  const rock = await a.bounds("Rock");
  near(rock[1][0] - rock[0][0], 2);
  assert.equal(a.node("island").mats.length, 3);
});

test("errors name the place, the problem and the way out", async () => {
  const s = await scene(TOYS);
  await fails(s.call("world_create", { objects: [{ type: "cone", radius: 1 }, { name: "Something" }] }), "invalid_input", /objects\[1\]\.type.*missing/);
  await fails(s.call("world_create", { objects: [{ type: "tower" }] }), "invalid_input", /Types: .*pyramid/);
  await fails(s.call("world_create", { objects: [{ type: "text", text: "Hi" }] }), "invalid_input", /extrude/);
  await fails(s.call("world_edit", { action: "update", objects: "Kube", set: { move: [0, 1, 0] } }), "not_found", /Cube/);
  await fails(s.call("world_edit", { action: "update", objects: "Cube", set: { colour: "#fff" } }), "invalid_input", /colour/);
  await fails(s.call("world_edit", { action: "update", objects: "selection", set: { grow: 2 } }), "needs_window");
  await fails(s.call("world_create", { objects: [{ type: "box", on: "Cube", position: [9, 0, 0] }] }), "invalid_input", /not above/);
  await fails(s.call("world_mesh", { object: "Cube", steps: [{ op: "extrude" }] }), "invalid_input", /top/);
  await fails(s.call("world_mesh", { object: "Cube", steps: [{ op: "delete", faces: "all", above: 5 }] }), "invalid_input", /no face fits.*goes from/);
  await fails(s.call("world_animate", { motion: "bounce" }), "invalid_input", /objects/);
  await fails(s.call("world_animate", { objects: "Cube", motion: "keys", keys: [{ t: 0, fov: 40 }] }), "invalid_input", /cannot be animated.*xf\.p/);
  await fails(s.call("world_arrange", { objects: "Tree", layout: "scatter", on: "Island", height: [50, 60] }), "invalid_input", /surface goes from/);
  await fails(s.call("world_material", { material: "Nothing" }), "not_found");
  const plain = new Doc({ name: "Poster" });
  await fails(runCapability(registry.get("world.scene.get"), { doc: plain, app: null }, {}), "not_found", /ofini new world/);
  // nothing happened, although some objects of a call were fine
  assert.equal(Object.values(s.model().nodes).filter((n) => n.prim?.kind === "cone").length, 0);
});

test("create: specs that nearly fit are understood, and the result says what was changed", async () => {
  const s = await scene(TOYS);
  const r = await s.call("world_create", { objects: [
    { kind: "cube", name: "Crate", rotation: 30 },
    { name: "Pine tree 2" },
    { type: "plane", name: "Meadow", size: [20, 0.1, 12], style: "wild", material: "nosuchgrass" },
    { type: "light", name: "Lamp", intensity: 3, position: [0, 2, 0] },
  ] });
  const n = Object.fromEntries(Object.values(s.model().nodes).map((x) => [x.name, x]));
  assert.equal(n.Crate.prim.kind, "box");
  assert.deepEqual(n.Crate.xf.r, [0, 30, 0]);
  assert.deepEqual(n.Meadow.prim.size, [20, 12]);
  assert.ok(n["Pine tree 2"].mesh);
  assert.equal(n.Lamp.type, "light");
  const said = JSON.stringify(r);
  for (const re of [/made a box/, /made a tree/, /used \[20,12\]/, /no style; left out/, /no material “nosuchgrass”/, /Brightness is power/]) assert.match(said, re);
});

test("edit: the same words as create, real sizes, groups and copies", async () => {
  const s = await scene(TOYS);
  await s.call("world_edit", { action: "update", objects: "Column", set: { height: 3, on: "ground", name: "Pillar" } });
  let b = await s.bounds("Pillar");
  near(b[0][1], 0);
  near(b[1][1], 3);
  await s.call("world_edit", { action: "update", objects: "Tree", set: { size: [2, 4, 2] } });
  b = await s.bounds("Tree");
  near(b[1][1] - b[0][1], 4);
  await s.call("world_edit", { action: "update", objects: "Cube", set: { size: [1, 2, 1], turn: 90, addModifier: { type: "bevel", amount: 0.05 } } });
  assert.deepEqual(s.node("Cube").prim.size, [1, 2, 1]);
  near(s.node("Cube").xf.r[1], 90);
  assert.equal(s.node("Cube").mods[0].type, "bevel");
  const where = worldMatrix(s.model(), s.node("Ball").id).slice(12, 15);
  await s.call("world_edit", { action: "move", objects: ["Ball", "Cube"], group: "Toys" });
  worldMatrix(s.model(), s.node("Ball").id).slice(12, 15).forEach((v, i) => near(v, where[i]));
  assert.equal(s.node("Ball").parent, s.node("Toys").id);
  const r = await s.call("world_edit", { action: "duplicate", objects: "Toys", count: 2, offset: [0, 0, 3] });
  assert.equal(r.ids.length, 2);
  await s.call("world_edit", { action: "duplicate", objects: "Pillar", linked: true });
  await fails(s.call("world_edit", { action: "delete", objects: s.model().nodes[Object.values(s.model().nodes).find((n) => n.type === "instance").of].id }), "conflict", /copies/);
  assert.equal((await s.call("world_edit", { action: "delete", objects: r.ids })).deleted, 6);
});

test("arrange: rows, circles, stacks, mirrored copies and scattering", async () => {
  const s = await scene(TOYS);
  await s.call("world_arrange", { objects: "Column", layout: "circle", count: 8, radius: 5, center: [0, 0, 0] });
  const cols = Object.values(s.model().nodes).filter((n) => n.name?.startsWith("Column"));
  assert.equal(cols.length, 8);
  for (const c of cols) near(Math.hypot(c.xf.p[0], c.xf.p[2]), 5);
  await s.call("world_arrange", { objects: ["Cube", "Ball"], layout: "stack" });
  near((await s.bounds("Ball"))[0][1], 1);
  await s.call("world_create", { objects: [{ type: "stairs", name: "Steps", position: [3, 0, 1], rotation: [0, 30, 0] }] });
  const before = await s.bounds("Steps");
  const m = await s.call("world_arrange", { objects: "Steps", layout: "mirror", axis: "x" });
  const b = (await shapesOf(s.model(), Object.keys(s.model().scenes)[0])).bounds(m.ids);
  near(b[0][0], -before[1][0]);
  near(b[1][0], -before[0][0]);
  near(b[1][2], before[1][2]);
  assert.ok(s.model().nodes[m.ids[0]].xf.s.every((v) => v > 0));
  const r = await s.call("world_arrange", { objects: "Tree", layout: "scatter", on: "Island", count: 25, height: [0.6, 9], seed: 4, name: "Forest" });
  assert.ok(r.count > 15);
  const S = await shapesOf(s.model(), Object.keys(s.model().scenes)[0]);
  const ground = S.surface([s.node("Island").id]);
  for (const n of Object.values(s.model().nodes).filter((x) => x.parent === s.node("Forest").id)) {
    const w = worldMatrix(s.model(), n.id);
    const hit = ground.at(w[12], w[14]);
    assert.ok(hit && Math.abs(hit.y - w[13]) < 0.3 && hit.y > 0.6, `tree at ${w.slice(12, 15)}`);
  }
});

test("mesh: steps, rules for faces, boolean, join and parts with a material", async () => {
  const s = await scene(TOYS);
  await s.call("world_mesh", { object: "Cube", steps: [{ op: "extrude", faces: "top", amount: 1 }, { op: "taper", factor: 0.5 }, { op: "bevel", amount: 0.02 }, { op: "material", faces: "top", above: 1, material: "#ff0000" }] });
  let b = await s.bounds("Cube");
  near(b[1][1], 2);
  assert.equal(s.node("Cube").mats.length, 2);
  await s.call("world_create", { objects: [{ type: "box", name: "Wall", size: [4, 3, 0.2], position: [0, 1.5, -5] }, { type: "box", name: "Window", size: [1, 1, 1], position: [0, 1.5, -5] }] });
  const r = await s.call("world_mesh", { object: "Wall", steps: [{ op: "boolean", with: "Window" }] });
  assert.ok(r.faces > 6);
  assert.equal(s.node("Window"), undefined);
  await s.call("world_mesh", { object: "Wall", steps: [{ op: "cut", axis: "y", at: 0 }] });
  b = await s.bounds("Wall");
  near(b[1][1], 1.5);
  await s.call("world_mesh", { object: "Ball", steps: [{ op: "join", with: "Column" }] });
  assert.equal(s.node("Column"), undefined);
  for (const step of [{ op: "subdivide", count: 2 }, { op: "smooth" }, { op: "twist", angle: 90 }, { op: "bend", angle: 30 }, { op: "roughen", amount: 0.01 }, { op: "rotate", angle: 45 }, { op: "scale", factor: 1.2 }, { op: "move", offset: [0, 0.1, 0] }, { op: "inset", faces: "top", amount: 0.05, depth: 0.02 }, { op: "poke", faces: "top" }, { op: "triangulate" }, { op: "weld" }, { op: "symmetrize" }, { op: "shade", smooth: false }, { op: "solidify", amount: 0.02 }]) {
    const t = await scene([{ type: "box", name: "Box" }]);
    await t.call("world_mesh", { object: "Box", steps: [step] });
    assert.deepEqual(validate(t.model()).errors, [], step.op);
  }
});

test("light and camera fit the subject", async () => {
  for (const look of ["studio", "product", "dramatic", "day", "overcast", "golden-hour", "sunset", "night", "moonlight", "neon", "clay"]) {
    const s = await scene([{ type: "box", name: "Ring", size: [0.02, 0.02, 0.02], on: "ground" }]);
    await s.call("world_light", { look: "day" });
    await s.call("world_light", { look, exposure: 0.5 });
    assert.deepEqual(validate(s.model()).errors, [], look);
    const lights = Object.values(s.model().nodes).filter((n) => n.type === "light");
    assert.ok(lights.length >= 1 && lights.length <= 3, look);
  }
  const s = await scene(TOYS.slice(0, 1));
  for (const view of ["hero", "front", "back", "left", "right", "top", "low", "high", "isometric"]) {
    await s.call("world_camera", { view, fit: "Cube" });
    assert.deepEqual((await s.call("world_lint", { notes: true })).findings.filter((f) => f.rule.startsWith("camera")), [], view);
  }
  await s.call("world_light", { sun: [20, 90] });
  assert.ok(Object.values(s.model().nodes).find((n) => n.light?.kind === "dir").xf.p[0] > 0);
});

test("animate: every motion, loops close", async () => {
  const { evaluateAt } = await import("../../app/src/engine/world/evaluate.js");
  const more = { orbit: { target: "Cube" }, dolly: {}, cut: { start: 1 }, marker: { name: "Jump" }, keys: { keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0], scale: 2 }] }, path: { path: [[0, 0, 0], [1, 0, 0], [1, 0, 2]] }, "look-at": { target: "Ball" } };
  for (const motion of ["keys", "turntable", "spin", "orbit", "dolly", "path", "look-at", "bounce", "float", "sway", "pulse", "reveal", "cut", "marker"]) {
    const s = await scene(TOYS.slice(0, 2));
    const own = ["orbit", "dolly", "cut", "marker"].includes(motion);
    const r = await s.call("world_animate", { ...(own ? {} : { objects: "Cube" }), motion, ...more[motion] });
    assert.deepEqual(validate(s.model()).errors, [], motion);
    if (r.seamless && !own) {
      const [a, b] = [0, 4].map((t) => worldMatrix(evaluateAt(s.model(), t), s.node("Cube").id));
      a.forEach((v, i) => near(v, b[i], 1e-3));
    }
    if (own) continue;
    await s.call("world_animate", { objects: "Cube", motion: "clear" });
    assert.equal(Object.keys(s.node("Cube").anim || {}).length, 0);
  }
});

test("lint says what floats, is buried or out of the picture", async () => {
  const s = await scene([{ type: "box", name: "Floor", size: [10, 0.2, 10], position: [0, -0.1, 0] }, { type: "box", name: "Chair", position: [0, 2, 0] }, { type: "sphere", name: "Lost", radius: 0.02, position: [1, -0.1, 0] }]);
  const r = await s.call("world_lint");
  const rules = Object.fromEntries(r.findings.map((f) => [f.rule, f]));
  assert.match(rules.floating.message, /Chair.*1\.5 m/);
  assert.match(rules.floating.fix, /world_edit/);
  assert.match(rules.buried.message, /Lost/);
  await s.call("world_edit", { action: "update", objects: ["Chair", "Lost"], set: { on: "Floor" } });
  assert.equal((await s.call("world_lint")).findings.filter((f) => ["floating", "buried"].includes(f.rule)).length, 0);
});

test("pictures without a window say that they are approximate", async () => {
  const s = await scene(TOYS);
  const r = await s.call("world_screenshot", { view: "sheet", width: 200 });
  assert.equal(r.engine, "software preview");
  assert.match(r.note, /Approximate/);
  assert.equal(r.images[0].mime, "image/png");
  assert.equal(Buffer.from(r.images[0].data, "base64").subarray(1, 4).toString(), "PNG");
});

test("MCP: the same tools, pictures as images, writes only with a grant", async () => {
  const { callMcpTool, mcpTools } = await import("../../app/src/capabilities/adapters/mcp.js");
  const { CapabilityRegistry } = await import("../../app/src/capabilities/registry.js");
  const { default: world } = await import("../../app/src/capabilities/defs/world/index.js");
  const { newModel } = await import("../../app/src/capabilities/defs/world/new.js");
  const { Doc: D } = await import("../../app/src/core/doc.js");
  const { OfficeProject: P } = await import("../../app/src/core/office.js");
  const registry = new CapabilityRegistry(world);
  assert.ok(mcpTools(registry).some((t) => t.name === "world_create" && !t.annotations.readOnlyHint));
  const doc = new D({ name: "S", studio: "world", width: 10, height: 10, pages: 1 });
  doc.office = new P(await newModel({ title: "S" }), "world");
  const objects = [{ type: "box", name: "Box" }];
  assert.equal((await callMcpTool(registry, { doc }, "world_create", { objects })).structuredContent.code, "not_allowed");
  assert.equal((await callMcpTool(registry, { doc }, "world_create", { objects }, { allow: ["read", "write"] })).isError, undefined);
  const shot = await callMcpTool(registry, { doc }, "world_screenshot", { width: 256 });
  assert.equal(shot.content[1]?.type, "image");
});

test("what is clear in meaning is accepted: sizes as objects or text, a missing type, intensity", async () => {
  const s = await scene();
  await s.call("world_create", { objects: [
    { name: "Floor", type: "plane", size: { width: 8, depth: 6 } },
    { name: "Mat", type: "plane", size: ["2", "3"] },
    { name: "Slab", type: "plane", size: [4, 0.1, 3] },
    { name: "Block", size: { x: 1, y: 2, z: 3 }, position: { x: 0, y: 1, z: 0 } },
    { name: "Marble", radius: 0.3 },
    { name: "Glow", color: "#ffeecc", intensity: 2 },
    { name: "Beam", type: "spot", intensity: "1.5" },
    { name: "Day", type: "sun", intensity: 4 },
    { name: "Bulb", type: "light", brightness: 1200 },
    { name: "Eye", fov: 40 },
  ] });
  assert.deepEqual([s.node("Floor").prim.size, s.node("Mat").prim.size, s.node("Slab").prim.size], [[8, 6], [2, 3], [4, 3]]);
  assert.equal(s.node("Block").prim.kind, "box");
  assert.deepEqual([s.node("Block").prim.size, s.node("Block").xf.p], [[1, 2, 3], [0, 1, 0]]);
  assert.equal(s.node("Marble").prim.kind, "sphere");
  assert.deepEqual(["Glow", "Beam", "Day", "Bulb"].map((n) => s.node(n).light.power), [1600, 1200, 4, 1200]);
  assert.equal(s.node("Eye").type, "camera");
  await fails(s.call("world_create", { objects: [{ type: "plane", size: "large" }] }), "invalid_input", /size/);
});
