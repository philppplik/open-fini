// Placing assets: Proto operations end to end on a model, geometry of canvas nodes, and how license records travel.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { createNode } from "../../app/src/core/nodes.js";
import { keepCredits } from "../../app/src/core/ops.js";
import { pathBBox, svgDToPath } from "../../app/src/engine/vector/path.js";
import { OfficeProject } from "../../app/src/core/office.js";
import * as I from "../../app/src/engine/proto/import/index.js";
import { applyAll } from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { starterModel } from "../../app/src/proto/host.js";
import { protoTarget } from "../../app/src/proto/ai-runtime.js";
import { flattenOp, outlineStrokeOp } from "../../app/src/proto/tools/vector.js";
import { placeAsset, protoIconOps, bakeIcon, freeSpot, defaultSize, textColor } from "../../app/src/assets/place.js";
import { createSources } from "../../app/src/assets/sources.js";
import { createAssetCache } from "../../app/src/assets/cache.js";
import { cleanSvg } from "../../app/src/assets/svg.js";
import { collectCredits } from "../../app/src/assets/credits.js";

const CREDIT = { source: "web", name: "check", set: "Set", author: "Someone", license: "CC-BY-4.0" };
const SVG = '<svg viewBox="0 0 48 24"><g fill="none" stroke="currentColor" stroke-width="4"><path d="M4 4h40"/><path d="M4 20h40"/></g><path fill="currentColor" d="M20 8h8v8h-8z"/></svg>';
const nodes = (m) => Object.values(m.nodes);
const run = (m, op) => {
  const r = applyAll(m, op.op === "batch" ? op.ops : [op]);
  return r.model || m;
};

function protoApp() {
  const doc = new Doc({ name: "D", studio: "proto", width: 800, height: 600, pages: 1 });
  doc.office = new OfficeProject(starterModel({ starter: "blank", title: "D" }), "proto");
  doc.history.clear();
  const app = { doc, studio: "proto", protoUI: null, prefs: {}, emit() {}, on() {}, toast() {} };
  app.assetSources = createSources(app, { builtin: false, cache: createAssetCache({ store: { get: async () => null, set: async () => {}, clear: async () => {} } }) });
  app.assetSources.register({ id: "web", name: "Web", search: async () => ({ items: [] }), load: async () => ({ svg: SVG, mono: true }) });
  return app;
}
const ITEM = { id: "web:check", ref: "check", source: "web", name: "check", credit: CREDIT };

test("Proto: one undo step, editable layers, valid model, credits on the shapes", async () => {
  const app = protoApp();
  const target = protoTarget(app);
  const res = await placeAsset(app, ITEM, { target, at: { x: 100, y: 100 }, size: 48 });
  const m = target.model();
  const frame = m.nodes[res.ids[0]];
  assert.equal(app.doc.history.entries.length, 1);
  assert.deepEqual([frame.name, frame.x, frame.y, frame.w.value, frame.h.value], ["check", 76, 88, 48, 24]);
  const layers = nodes(m).filter((n) => n.parent === frame.id);
  assert.equal(layers.length, 2, "both lines share a layer, the square is its own");
  for (const l of layers) {
    assert.equal(l.type, "vector");
    assert.deepEqual(l.credits, [CREDIT]);
    assert.equal(l.cx, "scale");
  }
  assert.deepEqual(validate(m).errors, []);
  assert.equal(collectCredits(app.doc)[0].count, 2);
  // saving is plain JSON
  assert.deepEqual(JSON.parse(JSON.stringify(m.nodes[layers[0].id])).credits, [CREDIT]);
});

test("Proto: the icon takes the color of the text beside it, also as a variable", () => {
  let m = starterModel({ starter: "blank" });
  const page = m.pages[0]?.id ?? Object.keys(m.pages)[0];
  m = run(m, { op: "collection.create", id: "c1", name: "Color", modes: [{ id: "light", name: "Light" }] });
  m = run(m, { op: "var.create", id: "v1", coll: "c1", name: "ink", type: "color", values: { light: "#4f46e5" } });
  m = run(m, { op: "node.create", type: "frame", id: "nrow", page, fields: { name: "Row", layout: { type: "flex", dir: "row" } } });
  m = run(m, { op: "node.create", type: "text", id: "ntext", parent: "nrow", fields: { name: "Label", text: { runs: [{ t: "Hi", s: {} }], style: { font: "Inter", size: 16, weight: 400, color: { $var: "v1" }, align: "left", tracking: 0, lineHeight: { pct: 120 } }, autoSize: "width", maxLines: null } } });
  const ix = { get: (id) => nodes(m).filter((n) => n.parent === id).map((n) => n.id) };
  const color = textColor(m, null, "nrow", ix);
  assert.deepEqual(color, { $var: "v1" });
  const { ops, id } = protoIconOps(I, m, cleanSvg(SVG, { color: "#fe01fd" }), { page, parent: "nrow", flow: true, index: 1, size: 24, bind: color, name: "check", credit: CREDIT });
  const next = run(m, { op: "batch", ops });
  const parts = nodes(next).filter((n) => n.parent === id);
  assert.deepEqual(parts.map((n) => n.strokes?.[0]?.color || n.fills[0].color), [{ $var: "v1" }, { $var: "v1" }]);
  assert.doesNotMatch(JSON.stringify(next), /fe01fd/i);
  assert.equal(textColor(m, null, null, ix), "#18181b");
});

test("credits survive copies into components, detaching, flattening and outlining", () => {
  let m = starterModel({ starter: "blank" });
  const page = m.pages[0]?.id ?? Object.keys(m.pages)[0];
  const { ops, id } = protoIconOps(I, m, cleanSvg(SVG), { page, at: { x: 0, y: 0 }, size: 48, name: "check", credit: CREDIT });
  m = run(m, { op: "batch", ops });
  const withCredit = (x) => nodes(x).filter((n) => n.credits?.[0]?.name === "check").length;
  const made = applyAll(m, [{ op: "component.create", ids: [id] }]);
  const comp = nodes(made.model).find((n) => n.type === "component");
  let c = run(made.model, { op: "instance.create", of: comp.id, page, id: "ninst" });
  assert.equal(withCredit(c), 2);
  c = run(c, { op: "instance.detach", id: "ninst", ids: ["ninst"] });
  assert.equal(withCredit(c), 4);
  assert.throws(() => run(run(made.model, { op: "instance.create", of: comp.id, page, id: "nx" }), { op: "instance.override", id: "nx", path: "a", set: { credits: [] } }));
  const parts = nodes(m).filter((n) => n.parent === id).map((n) => n.id);
  assert.deepEqual(flattenOp(m, parts).ops[0].fields.credits, [CREDIT]);
  const line = parts.find((p) => m.nodes[p].strokes?.length);
  const out = outlineStrokeOp(m, [line]);
  assert.deepEqual((out.ops || [out])[0].fields.credits, [CREDIT]);
});

test("damaged credits in a file are an error of the check, not a crash", () => {
  const m = starterModel({ starter: "phone" });
  const id = Object.keys(m.nodes)[0];
  m.nodes[id].credits = [{ name: 5 }];
  assert.ok(validate(m).errors.some((e) => e.path.endsWith("credits")));
});

test("canvas: scale goes into points and strokes; combined shapes keep every origin", () => {
  const icon = createNode("path", { path: svgDToPath("M2 2h20v20H2z"), m: [1, 0, 0, 1, 0, 0] });
  icon.stroke = { fill: { type: "solid", color: "#000000" }, width: 2, dash: [2, 1] };
  const [n] = bakeIcon({ m: [1, 0, 0, 1, 0, 0], children: [icon] }, 2);
  assert.deepEqual(n.m, [1, 0, 0, 1, 0, 0]);
  assert.deepEqual(pathBBox(n.path), { x: 4, y: 4, w: 40, h: 40 });
  assert.equal(n.stroke.width, 4);
  assert.deepEqual(n.stroke.dash, [4, 2]);
  const out = {};
  keepCredits(out, [{ credits: [CREDIT] }, {}, { credits: [CREDIT, { ...CREDIT, name: "x" }] }]);
  assert.deepEqual(out.credits.map((c) => c.name), ["check", "x"]);
  const plain = {};
  keepCredits(plain, [{}, {}]);
  assert.ok(!("credits" in plain));
});

test("a second icon lands beside the first; sizes fit the page", () => {
  assert.deepEqual(freeSpot({ x: 50, y: 50 }, 24, [{ x: 38, y: 38, w: 24, h: 24 }, null]), { x: 80, y: 50 });
  assert.deepEqual(freeSpot({ x: 50, y: 50 }, 24, [{ x: 0, y: 0, w: 500, h: 500 }]), { x: 50, y: 50 });
  assert.deepEqual(freeSpot({ x: 50, y: 50 }, 24, [{ x: 38, y: 38, w: 24, h: 24 }], 80), { x: 50, y: 80 });
  assert.equal(defaultSize({ w: 1080, h: 1080 }), 56);
  assert.equal(defaultSize({ w: 100, h: 2000 }), 24);
});

test("a page that changed while the server answered is left alone", async () => {
  const app = protoApp();
  const target = protoTarget(app);
  const p = placeAsset(app, ITEM, { target });
  app.doc = {};
  await assert.rejects(p, (e) => e.code === "moved");
});
