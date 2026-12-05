// Grid types and angled guides in the Vector, Pixel and Layout snapping (core/snap.js) and the document migration of
// the grid settings (core/doc.js).
import test from "node:test";
import assert from "node:assert/strict";
import { Doc, defaultGrid } from "../../app/src/core/doc.js";
import { collectTargets, snapPoint, snapRect, loadGridEngine, isPlainGrid } from "../../app/src/core/snap.js";

const AREA = { x: 0, y: 0, w: 400, h: 300 };

function docWith(grid, extra = {}) {
  const doc = new Doc({ name: "G", width: 400, height: 300 });
  doc.settings.snapObjects = false;
  doc.settings.snapGrid = true;
  doc.settings.grid = { ...defaultGrid(), ...grid };
  Object.assign(doc.pages[0], extra);
  return doc;
}

test("documents from before grid types load as a square grid with every field", () => {
  const doc = new Doc({ name: "Old", width: 100, height: 100 });
  const json = JSON.parse(JSON.stringify(doc.toJSON()));
  json.settings.grid = { size: 10, subdivisions: 2, visible: true };
  const back = Doc.fromJSON(json);
  assert.deepEqual(back.settings.grid, { ...defaultGrid(), size: 10, subdivisions: 2, visible: true });
  delete json.settings.grid;
  assert.deepEqual(Doc.fromJSON(json).settings.grid, defaultGrid());
  // a new grid type round-trips
  const iso = docWith({ type: "isometric", size: 24, visible: true });
  const again = Doc.fromJSON(JSON.parse(JSON.stringify(iso.toJSON())));
  assert.equal(again.settings.grid.type, "isometric");
  assert.equal(again.settings.grid.size, 24);
});

test("an unrotated square grid still snaps as x/y lines (unchanged)", () => {
  const doc = docWith({ size: 32, subdivisions: 4 });
  const t = collectTargets(doc, doc.pages[0], { area: AREA });
  assert.equal(t.grid, null);
  assert.ok(t.xs.some((l) => l.k === "grid" && l.v === 8));
  const s = snapPoint(9, 150.5, t, 2);
  assert.equal(s.x, 8);
  assert.equal(s.mark, null);
  assert.ok(isPlainGrid({ size: 3 }) && isPlainGrid({ type: "rect", rotation: 360 }));
  assert.ok(!isPlainGrid({ type: "square", rotation: 10 }) && !isPlainGrid({ type: "hex" }));
});

test("an isometric grid snaps points to triangle corners and reports the mark", async () => {
  await loadGridEngine(); // the grid types load on demand (start-up carries only the square grid)
  const doc = docWith({ type: "isometric", size: 40, subdivisions: 1 });
  const t = collectTargets(doc, doc.pages[0], { area: AREA });
  assert.ok(t.grid?.compiled);
  assert.ok(!t.xs.some((l) => l.k === "grid"), "no x/y grid lines");
  // (40 cos 30°, 20) is a corner of the isometric lattice
  const cx = 40 * Math.cos(Math.PI / 6);
  const s = snapPoint(cx + 2, 21, t, 4);
  assert.ok(Math.abs(s.x - cx) < 1e-9 && Math.abs(s.y - 20) < 1e-9);
  assert.equal(s.mark.kind, "vertex");
  // a rect's corner lands on a corner
  const r = snapRect({ x: cx + 1, y: 19, w: 50, h: 30 }, t, 4);
  assert.ok(Math.abs(r.dx + 1) < 1e-9 && Math.abs(r.dy - 1) < 1e-9);
  assert.ok(r.mark);
});

test("angled guides snap points and are kept with the page", async () => {
  await loadGridEngine();
  const doc = docWith({}, { guides: { h: [], v: [], a: [{ x: 0, y: 300, angle: 45 }] } });
  doc.settings.snapGrid = false;
  const t = collectTargets(doc, doc.pages[0], { area: AREA });
  assert.equal(t.guides.length, 1);
  const s = snapPoint(100, 202, t, 4); // the guide passes (100, 200)
  assert.ok(Math.abs(s.x + s.y - 300) < 1e-9, "on the 45° line through (0, 300)");
  assert.equal(s.mark.kind, "guide");
  const back = Doc.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())));
  assert.deepEqual(back.pages[0].guides.a, [{ x: 0, y: 300, angle: 45 }]);
  doc.settings.snap = false;
  assert.equal(collectTargets(doc, doc.pages[0], { area: AREA }).guides, null);
});
