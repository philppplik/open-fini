// Path commands and the Shape Builder of the Vector studio (app/src/core/path-ops.js) on a real document: one undo
// step each, page-space distances, and areas that add up.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { createNode, solid, shapeGeometry, worldMatrix } from "../../app/src/core/nodes.js";
import { pathCommand, builderPieces, buildShapes, insidePath, uniformColor } from "../../app/src/core/path-ops.js";
import { SHAPE_PRESETS, loadShapes } from "../../app/src/engine/vector/presets.js";
import { pathBBox, transformPath, flattenPath } from "../../app/src/engine/vector/path.js";

const near = (a, b, eps = 0.05) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const area = (path) => Math.abs(flattenPath(path, 0.05).reduce((s, { pts }) => {
  for (let i = 0, n = pts.length; i < n; i += 2) s += (pts[i] * pts[(i + 3) % n] - pts[(i + 2) % n] * pts[i + 1]) / 2;
  return s;
}, 0));
const pageBox = (n) => pathBBox(transformPath(shapeGeometry(n), worldMatrix(n)));

function setup(...nodes) {
  const doc = new Doc({ name: "Paths", studio: "vector", width: 600, height: 400, pages: 1 });
  const page = doc.pages[0];
  const root = page.root;
  doc.tx("Setup", () => nodes.forEach((n) => doc.insert(n, root, root.children.length)));
  doc.history.clear();
  const app = { doc, page, context: root, selection: nodes, toasts: [], select(n) { this.selection = n; }, toast(m) { this.toasts.push(m); } };
  return { app, doc, root };
}
const rect = (x, y, w, h, color, m) => createNode("rect", { name: "Rectangle", w, h, r: [0, 0, 0, 0], fill: solid(color), m: m || [1, 0, 0, 1, x, y] });

test("offset works in page pixels, also for scaled objects, as one undo step", () => {
  const n = rect(0, 0, 100, 100, "#ff0000", [2, 0, 0, 0.5, 10, 20]);
  const { app, doc } = setup(n);
  assert.ok(pathCommand(app, "offset", { distance: 5 }));
  assert.equal(n.type, "path");
  assert.equal(n.name, "Curve");
  assert.equal(n.w, undefined);
  const b = pageBox(n);
  for (const [k, v] of [["x", 5], ["y", 15], ["w", 210], ["h", 60]]) near(b[k], v);
  assert.equal(doc.history.entries.length, 1);
  doc.undo();
  assert.equal(n.type, "rect");
  assert.equal(n.w, 100);
  // shrinking away: a message, no change
  assert.equal(pathCommand(app, "offset", { distance: -40 }), false);
  assert.equal(app.toasts.length, 1);
  assert.equal(n.type, "rect");
});

test("pixel grid, smooth, reverse and simplify", () => {
  const n = rect(10.4, 20.6, 30.3, 40, "#00ff00");
  const { app } = setup(n);
  pathCommand(app, "pixel");
  const b = pageBox(n);
  for (const k of ["x", "y", "w", "h"]) near(b[k], Math.round(b[k]), 1e-6);
  for (const fn of ["reverse", "simplify", "smooth"]) assert.ok(pathCommand(app, fn), fn);
  assert.ok(n.path.subpaths[0].nodes.every((p) => p.ix != null));
  app.selection = [];
  assert.equal(pathCommand(app, "smooth"), false);
});

test("shape builder: areas, styles, merge, remove and undo", () => {
  const a = rect(0, 0, 100, 100, "#ff0000");
  const c = rect(50, 50, 100, 100, "#0000ff");
  const { app, doc, root } = setup(a, c);
  const s = builderPieces(app);
  assert.equal(s.pieces.length, 3);
  near(s.pieces.reduce((t, p) => t + area(p.path), 0), 17500, 1);
  const at = (x, y) => s.pieces.findIndex((p) => insidePath(p.path, x, y));
  const [left, mid, right] = [at(20, 20), at(75, 75), at(130, 130)];
  assert.equal(new Set([left, mid, right]).size, 3);
  assert.equal(at(300, 300), -1);
  assert.deepEqual([left, mid, right].map((i) => s.pieces[i].source), [0, 1, 1], "an overlap takes the upper shape's style");
  assert.ok(buildShapes(app, s, new Set([left, mid])));
  assert.equal(root.children.length, 2);
  const merged = root.children.find((n) => insidePath(n.path, 20, 20));
  near(area(merged.path), 10000, 1);
  assert.equal(merged.fill.color, "#0000ff");
  doc.undo();
  assert.deepEqual(root.children, [a, c]);
  app.selection = [a, c];
  buildShapes(app, builderPieces(app), new Set([mid]), { remove: true });
  near(root.children.reduce((t, n) => t + area(n.path), 0), 15000, 1);
  app.selection = [root.children[0]];
  assert.equal(builderPieces(app), null);
});

test("every preset fills its box once the shapes are loaded", async () => {
  await loadShapes();
  assert.equal(new Set(SHAPE_PRESETS.map((p) => p.id)).size, SHAPE_PRESETS.length);
  for (const p of SHAPE_PRESETS) {
    assert.ok(area(p.build(120, 80)) > 500, `${p.id} has an area`);
    const b = pathBBox(p.build(120, 80));
    if (["gear", "lightning"].includes(p.id)) continue; // narrower by design
    near(b.w, 120, 0.7);
    near(b.h, 80, 0.7);
  }
});

test("one text color is recognized, anti-aliased edges are ignored", () => {
  assert.equal(uniformColor([255, 0, 0, 255, 250, 3, 0, 40, 255, 0, 0, 255]), "#ff0000");
  assert.equal(uniformColor([255, 0, 0, 255, 0, 0, 255, 255]), null);
  assert.equal(uniformColor([0, 0, 0, 0]), null);
});
