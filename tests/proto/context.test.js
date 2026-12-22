// The adaptive toolbar (proto/tools/context.js) and the tools inside the vector edit mode (proto/tools/vedit.js) on a
// real model with a minimal workspace.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument } from "../../app/src/engine/proto/schema.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import { CONTEXTS, VECTOR_TOOLS, contextItems, contextOf } from "../../app/src/proto/tools/context.js";
import { SUB_TOOLS, createVectorEditTool } from "../../app/src/proto/tools/vedit.js";
import { modKey } from "../../app/src/proto/tools/common.js";
import { netFromPath } from "../../app/src/engine/vector/network.js";
import { svgDToPath } from "../../app/src/engine/vector/path.js";

const fx = (value) => ({ mode: "fixed", value });
function setup(d = "M0 0L100 0L100 100L0 100Z") {
  let model = emptyDocument();
  const page = Object.keys(model.pages)[0];
  const add = (type, id, fields) => (model = apply(model, { op: "node.create", type, id, page, parent: null, fields: { name: id, x: 0, y: 0, w: fx(100), h: fx(100), ...fields } }).model);
  add("vector", "v", { net: netFromPath(svgDToPath(d)) });
  const undo = [];
  let shown = null;
  const ws = {
    left: 0,
    undo,
    selection: ["v"],
    page,
    readOnly: false,
    model: () => model,
    view: { camera: { x: 0, y: 0, zoom: 1 }, geo: Object.assign(new Map(), { rootIds: () => [] }) },
    box: (id) => { const n = (shown || model).nodes[id]; return n && { x: n.x, y: n.y, w: n.w.value, h: n.h.value }; },
    toWorld: (x, y) => ({ x, y }),
    apply(op, label) { shown = null; const r = apply(model, op); undo.push([label, model]); model = r.model; tool.sync(); return r; },
    preview(op) { shown = op ? apply(model, op).model : null; },
    select(ids) { ws.selection = ids; },
    app: { toast() {} },
    setMarquee() {}, setCursor() {}, requestDraw() {}, refreshDesign() {},
    tools: { set(id, o) { assert.deepEqual([id, o], ["move", { leave: true }]); ws.left++; }, refresh() {} },
  };
  const tool = createVectorEditTool(ws);
  tool.open("v");
  const ev = (x, y, o = {}) => ({ e: { button: 0, ...o }, stage: { x, y }, world: { x, y } });
  const drag = (a, b, o) => (tool.down(ev(...a, o)), tool.move(ev(...b, o)), tool.up(ev(...b, o)));
  const key = (k, o = {}) => tool.key({ type: "keydown", key: k, ...o });
  return { ws, tool, drag, key, add, net: () => model.nodes.v.net, node: () => model.nodes.v, get model() { return model; } };
}

test("the selection decides what the strip offers", () => {
  const s = setup();
  s.add("text", "t", {}), s.add("frame", "f", {}), s.add("frame", "a", { layout: { type: "flex", dir: "row" } }), s.add("rect", "r", {});
  const of = (...ids) => contextOf(s.model, ids);
  assert.deepEqual([of(), of("gone"), of("t"), of("f"), of("a"), of("r"), of("v"), of("r", "t")], [null, null, "text", "frame", "layout", "shape", "shape", "multi"]);
  for (const c of CONTEXTS) for (const it of contextItems(c).flat()) assert.ok(typeof it === "string" ? it.startsWith("proto.") : it.id && it.icon && it.label && it.op, c);
  const item = (c, id) => contextItems(c).flat().find((x) => x.id === id);
  const col = item("layout", "dir-column");
  const m = apply(s.model, col.op(s.model, ["a"])).model;
  assert.ok(col.on(m.nodes.a) && !col.on(s.model.nodes.a));
  const mid = item("text", "text-center");
  assert.ok(mid.on(apply(s.model, mid.op(s.model, ["t"])).model.nodes.t));
  assert.deepEqual(VECTOR_TOOLS.map((x) => x.id), [...SUB_TOOLS]);
});

test("Escape goes back one step at a time, Enter leaves", () => {
  const { ws, tool, key } = setup();
  assert.equal(tool.sub, "move");
  key("b");
  assert.equal(tool.sub, "bend");
  key("Escape");
  assert.equal(tool.sub, "move");
  assert.equal(ws.left, 0);
  key("Escape");
  assert.equal(ws.left, 1);
  tool.open("v");
  tool.setSub("cut");
  key("Enter");
  assert.equal(ws.left, 2);
  tool.open("v");
  assert.equal(tool.sub, "move", "the mode always starts with Move");
});

// Cmd on a Mac, Ctrl elsewhere
const MOD = modKey() === "Meta" ? { metaKey: true } : { ctrlKey: true };

test("holding Ctrl (Cmd on a Mac) shows Bend and releasing it goes back", () => {
  const { tool } = setup();
  tool.key({ type: "keydown", key: modKey(), ...MOD });
  assert.equal(tool.sub, "bend");
  tool.key({ type: "keyup", key: modKey() });
  assert.equal(tool.sub, "move");
});

test("a dragged point snaps to the other points; Escape takes a drag back", () => {
  const s = setup("M0 0L100 0L100 100L0 80Z");
  s.drag([0, 80], [3, 97]);
  assert.deepEqual([s.net().pts[3].x, s.net().pts[3].y], [0, 100]);
  assert.equal(s.ws.undo.length, 1);
  s.tool.down({ e: { button: 0 }, stage: { x: 100, y: 100 }, world: { x: 100, y: 100 } });
  s.tool.move({ e: {}, stage: { x: 140, y: 150 }, world: { x: 140, y: 150 } });
  s.key("Escape");
  s.tool.up();
  assert.equal(s.ws.undo.length, 1);
  assert.equal(s.ws.left, 0);
  assert.equal(s.net().pts[2].x, 100);
});

test("corner, cut and pen inside the mode", () => {
  const s = setup();
  s.key("k");
  s.drag([100, 100], [100, 80]);
  assert.equal(s.net().pts[2].r, 20);
  s.key("x");
  s.drag([0, 50], [0, 50]);
  assert.equal(s.net().segs.length, 5);
  assert.ok(!s.net().regions?.length, "the shape is open");
  const p = setup("M0 0L100 0");
  p.drag([100, 0], [100, 0]);
  p.key("p");
  p.drag([100, 60], [100, 60]);
  assert.equal(p.net().segs.length, 2, "the pen continues from the selected point");
  p.drag([0, 0], [0, 0]);
  assert.equal(p.net().regions.length, 1, "a click on the first point closes the path");
  assert.equal(p.ws.undo.length, 2, "one undo step per click");
  assert.equal(p.tool.sub, "move", "a closed path is finished");
});

test("three points get a transform box", () => {
  const s = setup();
  s.key("a", MOD);
  assert.equal(s.tool.points.length, 4);
  s.drag([110, 110], [210, 160]);
  assert.deepEqual([s.node().w.value, s.node().h.value], [200, 150]);
  assert.equal(s.ws.undo.length, 1);
});
