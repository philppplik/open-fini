// The pixel engine and the Pixel tools load on demand: nothing may get lost or drawn wrongly before they are there.
import test from "node:test";
import assert from "node:assert/strict";
import { getEffect, effectsReady, pixelEngineNow, loadPixelEngine } from "../../app/src/engine/pixel/registry.js";
import { effectMenu } from "../../app/src/engine/pixel/effects-catalog.js";
import { addEffectLayer } from "../../app/src/core/raster.js";
import { Doc } from "../../app/src/core/doc.js";
import { loadOfini } from "../../app/src/core/ofini.js";
import { createNode } from "../../app/src/core/nodes.js";
import { PIXEL_SELECT_TOOLS, MarqueeTool, PolyLassoTool, LassoTool } from "../../app/src/studios/tools/pixel-select.js";
import { PIXEL_PAINT_TOOLS, BrushTool } from "../../app/src/studios/tools/pixel-paint.js";
import { PIXEL_RETOUCH_TOOLS } from "../../app/src/studios/tools/pixel-retouch.js";
import { LiquifyTool } from "../../app/src/studios/tools/pixel-misc.js";
import { PIXEL_ERASE_TOOLS } from "../../app/src/studios/tools/pixel-erase.js";
import { LazyPixelTool, loadPixelTools, pixelToolsNow } from "../../app/src/studios/tools/lazy-pixel-tool.js";

const makeDoc = () => ({ steps: [], tx(_l, fn) { fn(); }, _do(o, { label }) { o.redo(); this.steps.push(label); } });

function fakeApp() {
  const doc = makeDoc();
  const app = {
    doc, page: { w: 40, h: 30 }, state: { pixelMask: null, maskRev: 0 }, view: { zoom: 1 }, opts: {}, log: [],
    toolOptions(id) { return (this.opts[id] ||= { mode: "replace", feather: 0 }); },
    emit(ev) { this.log.push(ev); }, requestOverlay() {}, requestRender() {}, status() {}, toast(m) { this.log.push(m); },
    toolClasses: new Map(),
  };
  return app;
}
const at = (x, y) => ({ x, y, sx: x, sy: y, shift: false, alt: false });

// The order matters: the first tests run while the engine is not loaded yet (one process per test file).

test("before the engine is loaded the renderer sees no effects", () => {
  assert.equal(effectsReady(), false);
  assert.equal(pixelEngineNow(), null);
  assert.equal(getEffect("adjustment", "levels"), null);
});

test("opening a document without adjustment layers does not load the engine; with one it is ready before the document opens", async () => {
  const doc = new Doc({ name: "a", width: 20, height: 20 });
  const plain = JSON.parse(JSON.stringify(doc.toJSON()));
  const { zipSync, strToU8 } = await import("../../app/vendor/fflate/fflate.js");
  const pack = (json) => zipSync({ "document.json": strToU8(JSON.stringify(json)) });
  await loadOfini(pack(plain));
  assert.equal(effectsReady(), false);
  // nested in a group: a child counts too
  const node = createNode("adjust", { name: "Levels", effect: { group: "adjustment", id: "levels" }, params: {} });
  doc.insert(createNode("group", { name: "g", children: [node] }), doc.pages[0].root, 0);
  const docBytes = pack(JSON.parse(JSON.stringify(doc.toJSON())));
  const opened = await loadOfini(docBytes);
  assert.equal(opened.pages[0].root.children[0].children[0].type, "adjust");
  assert.equal(effectsReady(), true);
  assert.ok(getEffect("adjustment", "levels"));
});

test("input that arrives while a tool loads is replayed in order", async () => {
  assert.equal(pixelToolsNow(), null);
  const app = fakeApp();
  const tool = new MarqueeTool(app);
  tool.activate();
  tool.hover(at(1, 1));
  tool.pointerDown(at(5, 5));
  tool.pointerMove(at(15, 12));
  tool.pointerUp(at(25, 15));
  assert.equal(app.state.pixelMask, null);
  assert.equal(tool.keyDown({ key: "Enter" }), false); // not a key of this tool

  const poly = new PolyLassoTool(app); // a click, then a key that belongs to the outline
  assert.equal(poly.keyDown({ key: "Backspace" }), false, "without points the key goes to the commands");
  poly.pointerDown(at(1, 1));
  assert.equal(poly.keyDown({ key: "Backspace" }), true);

  const brush = new BrushTool(app);
  app.brush = { size: 32 };
  assert.equal(brush.keyDown({ key: "]" }), true);

  // finished before the user changed the tool: the selection still happens; a hover alone does not
  const left = new LassoTool(app);
  left.hover(at(3, 3));
  left.cancel();
  left.deactivate();

  const gone = fakeApp(); // the document was switched before the tool was there
  const dropped = new MarqueeTool(gone);
  dropped.pointerDown(at(5, 5));
  dropped.pointerMove(at(15, 12));
  dropped.pointerUp(at(25, 15));
  const old = gone.doc;
  gone.doc = makeDoc();

  await loadPixelTools();
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(app.doc.steps, ["Selection"]);
  assert.deepEqual({ ...app.state.pixelMask.bounds(1) }, { x: 5, y: 5, width: 20, height: 10 });
  assert.deepEqual(poly.impl.pts, []);
  assert.equal(app.brush.size, 37);
  assert.deepEqual([...old.steps, ...gone.doc.steps], []);
  assert.ok(pixelEngineNow(), "the engine comes with the tools");
  assert.equal(new MarqueeTool(app).impl, null);
});

test("once loaded a tool starts synchronously", () => {
  const app = fakeApp();
  const tool = new MarqueeTool(app);
  tool.activate();
  assert.ok(tool.impl);
  assert.equal(tool.impl.opts, app.toolOptions("marquee"));
  tool.pointerDown(at(0, 0));
  tool.pointerMove(at(9, 9));
  tool.pointerUp(at(10, 10));
  assert.deepEqual(app.doc.steps, ["Selection"]);
});

test("every Pixel tool shell names an implementation that exists", async () => {
  const m = await loadPixelTools();
  const app = fakeApp();
  for (const T of [...PIXEL_SELECT_TOOLS, ...PIXEL_PAINT_TOOLS, ...PIXEL_RETOUCH_TOOLS, ...PIXEL_ERASE_TOOLS, LiquifyTool]) {
    assert.ok(new T(app) instanceof LazyPixelTool, T.id);
    assert.equal(typeof m[T.impl], "function", T.id);
    assert.deepEqual(T.studios, ["pixel"], T.id);
    const impl = new m[T.impl](app, new T(app));
    assert.equal(impl.id, T.id);
    assert.equal(impl.label, T.label);
  }
});

test("the effect menu lists exactly the effects of the engine, in its order", async () => {
  const { listEffects } = await loadPixelEngine();
  for (const kind of ["adjustment", "filter", "develop"]) {
    const want = new Map();
    for (const e of listEffects().filter((x) => x.kind === kind)) want.set(e.category, [...(want.get(e.category) || []), { kind, id: e.id, label: e.label }]);
    assert.deepEqual([...effectMenu(kind)], [...want], kind);
  }
});

test("addEffectLayer rejects unknown effects", () => {
  assert.equal(addEffectLayer({ activeNode: null }, "filter", "nope"), null);
});
