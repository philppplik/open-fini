import test from "node:test";
import assert from "node:assert/strict";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { freeSpot } from "../../app/src/engine/place/free-spot.js";
import { setTextMeasurer } from "../../app/src/core/fonts.js";
import { approxMeasurer } from "../../app/src/engine/layout/measurers.js";
import { fakeApp } from "./helpers.js";

setTextMeasurer(approxMeasurer);
const value = (r) => (typeof r === "string" ? JSON.parse(r) : r?.content ? JSON.parse(r.content[0].text) : r);

function setup() {
  const app = fakeApp();
  const ctx = {};
  const by = new Map(createOpenFiniTools(app, ctx).map((t) => [t.name, t]));
  ctx.lookup = (n) => by.get(n);
  ctx.toolNames = () => [...by.keys()];
  return { app, run: async (name, args) => value(await by.get(name).run(args, {})) };
}
const on = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("free spot: the usual place, then beside or below, never off the page; a background is no obstacle", () => {
  const area = { x: 0, y: 0, w: 400, h: 300 };
  const want = { x: 0, y: 0, w: 100, h: 100 };
  assert.deepEqual(freeSpot(want, [], { area }), { x: 0, y: 0, free: true });
  assert.deepEqual(freeSpot(want, [{ x: 0, y: 0, w: 400, h: 300 }], { area }), { x: 0, y: 0, free: true });
  const boxes = [];
  for (let i = 0; i < 6; i++) {
    const s = freeSpot(want, boxes, { area });
    assert.equal(s.free, true);
    const b = { ...want, x: s.x, y: s.y };
    assert.ok(!boxes.some((o) => on(o, b)) && b.x >= 0 && b.y >= 0 && b.x + 100 <= 400 && b.y + 100 <= 300, JSON.stringify(b));
    boxes.push(b);
  }
  assert.deepEqual(freeSpot({ ...want, w: 390, h: 290 }, boxes, { area }), { x: 0, y: 0, free: false });
});

test("new layers without a position do not lie on each other, and the answer says where they are", async () => {
  const { run } = setup();
  const got = [];
  for (const [name, args] of [["add_shape", { type: "rect" }], ["add_shape", { type: "ellipse" }], ["add_text", { text: "One line" }], ["add_text", { text: "Another line" }], ["add_path", { d: "M5 5 L60 5 L30 50 Z" }]]) got.push(await run(name, args));
  for (const g of got) assert.ok(g.w > 0 && g.h > 0, JSON.stringify(g));
  got.forEach((a, i) => got.slice(i + 1).forEach((b) => assert.ok(!on(a, b), JSON.stringify([a, b]))));
  const placed = await run("add_shape", { type: "rect", x: 5, y: 6, w: 20, h: 20 });
  assert.deepEqual([placed.x, placed.y, placed.w, placed.h], [5, 6, 20, 20]);
  const long = await run("add_text", { text: "A headline that is much too long for one line on this page ".repeat(4), x: 0, y: 0, fontSize: 60 });
  assert.match(long.note, /leave the page by \d+ px/);
  assert.equal(placed.note, undefined);
  const path = await run("add_path", { d: "M5 5 L60 5 L30 50 Z", x: 10, y: 10 });
  assert.deepEqual([path.x, path.y], [15, 15]);
});

test("a text has its real size before it is painted, and after a new font size", async () => {
  const { run } = setup();
  const t = await run("add_text", { text: "Summer Night", x: 0, y: 100, fontSize: 60 });
  assert.ok(t.w > 200 && t.h > 50, JSON.stringify(t));
  await run("transform_layers", { ids: [t.id], x: 50 });
  const facts = await run("measure_layers", { ids: [t.id] });
  assert.equal(facts.layers[0].w, t.w);
  await run("set_style", { ids: [t.id], fontSize: 120 });
  const bigger = (await run("measure_layers", { ids: [t.id] })).layers[0];
  assert.ok(Math.abs(bigger.w - t.w * 2) < 2, `${t.w} → ${bigger.w}`);
});

test("one text without a position is one undo step", async () => {
  const { app, run } = setup();
  await run("add_shape", { type: "rect" });
  const before = app.doc.history.index;
  await run("add_text", { text: "Below", name: "Label" });
  assert.equal(app.doc.history.index, before + 1);
});

const office = async (kind, model) => {
  const { OfficeProject } = await import("../../app/src/core/office.js");
  const doc = { office: new OfficeProject(model, kind), tx: (label, fn) => fn(), _do: (op) => op.redo() };
  return { doc, app: { doc, docs: [doc], officeUI: null } };
};

test("slides: shapes without a position do not stack, and words that are too high for the box are named", async () => {
  const { loadOfficeApp } = await import("../../app/src/office/index.js");
  const { slidesTools } = await import("../../app/src/vibe/tools/office-slides.js");
  const { doc, app } = await office("slides", await (await loadOfficeApp("slides")).create({ template: "blank" }));
  const by = Object.fromEntries(slidesTools(app).map((t) => [t.name, t]));
  const got = [];
  for (let i = 0; i < 3; i++) got.push(value(await by.slides_add_shape.run({ slide: 1, shape: "rect" })));
  got.forEach((a, i) => got.slice(i + 1).forEach((b) => assert.ok(!on(a, b), JSON.stringify([a, b]))));
  assert.equal(got[0].tooHigh, undefined);
  const long = value(await by.slides_add_shape.run({ slide: 1, shape: "textbox", x: 0, y: 0, w: 200, h: 60, size: 28, text: "A long sentence that needs many more lines than this small box has room for" }));
  assert.match(long.tooHigh, /need \d+ px/);
  assert.equal(doc.office.model.slides[0].elements.at(-1).h, 60);
});

test("whiteboard: a second diagram goes beside the first, and the answer says where", async () => {
  const M = await import("../../app/src/office/board/model.js");
  const { officeBoardTools } = await import("../../app/src/vibe/tools/office-board.js");
  const { app } = await office("board", M.normalizeBoard(M.emptyModel({ title: "B" })));
  const by = Object.fromEntries(officeBoardTools(app).map((t) => [t.name, t]));
  const args = { kind: "cycle", items: [{ text: "One" }, { text: "Two" }, { text: "Three" }] };
  const a = value(await by.board_add_diagram.run(args));
  const b = value(await by.board_add_diagram.run(args));
  assert.ok(a.w > 0 && !on(a, b), JSON.stringify([a, b]));
});
