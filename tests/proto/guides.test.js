// Rulers, guides and layout grids of the Proto Studio (engine/proto/guides.js; schema, validation, operations).
import test from "node:test";
import assert from "node:assert/strict";
import { gridRects, gridLines, gridSnap, worldGuides, guideAt, guideOp, rulerStep, rulerTicks, DEFAULT_GRIDS, gridSpec, gridSnapPoint } from "../../app/src/engine/proto/guides.js";
import { emptyDocument } from "../../app/src/engine/proto/schema.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { seededRandom } from "../../app/src/engine/proto/ids.js";
import { stringify, parse } from "../../app/src/engine/proto/serialize.js";
import { GROUPS } from "../../app/src/proto/collab.js";

const box = { x: 100, y: 50, w: 1440, h: 900 };

function design() {
  const random = seededRandom(3);
  let m = emptyDocument({ title: "Guides", created: "2026-01-01T00:00:00Z", random });
  const page = Object.keys(m.pages)[0];
  m = apply(m, { op: "node.create", type: "frame", page, id: "f1", fields: { name: "Desktop", x: 100, y: 50, w: { mode: "fixed", value: 1440 }, h: { mode: "fixed", value: 900 } } }, { random }).model;
  return { m, page };
}

test("stretched columns fill the frame minus margins and gutters", () => {
  const r = gridRects({ type: "columns", count: 12, gutter: 24, margin: 80, align: "stretch" }, box);
  assert.equal(r.length, 12);
  assert.equal(r[0].x, 180);
  const w = (1440 - 160 - 24 * 11) / 12;
  assert.ok(Math.abs(r[0].w - w) < 1e-9);
  assert.ok(Math.abs(r[11].x + r[11].w - (100 + 1440 - 80)) < 1e-9);
  assert.equal(r[0].h, 900);
});

test("fixed columns align start, center and end; rows work the same way", () => {
  const g = { type: "columns", count: 3, gutter: 20, size: 100, margin: 10 };
  assert.equal(gridRects({ ...g, align: "start" }, box)[0].x, 110);
  assert.equal(gridRects({ ...g, align: "end" }, box)[2].x + 100, 100 + 1440 - 10);
  const c = gridRects({ ...g, align: "center" }, box);
  assert.equal(c[0].x - box.x, box.x + box.w - (c[2].x + c[2].w));
  const rows = gridRects({ type: "rows", count: 2, gutter: 0, margin: 0, align: "stretch" }, box);
  assert.deepEqual(rows.map((r) => [r.y, r.h]), [[50, 450], [500, 450]]);
  assert.deepEqual(gridRects({ type: "columns", count: 4, gutter: 1000, margin: 0, align: "stretch" }, box), [], "no room: no bands");
});

test("square grids give lines, and snapping lists band edges and lines", () => {
  const l = gridLines({ type: "grid", size: 100 }, { x: 0, y: 0, w: 350, h: 200 });
  assert.deepEqual(l, { xs: [100, 200, 300], ys: [100] });
  assert.deepEqual(gridLines({ type: "grid", size: 1 }, { x: 0, y: 0, w: 1e6, h: 10 }), { xs: [], ys: [] }, "too dense: nothing");
  const s = gridSnap([{ type: "columns", count: 2, gutter: 20, margin: 0, align: "stretch" }, { type: "grid", size: 300, visible: false }], { x: 0, y: 0, w: 220, h: 100 });
  assert.deepEqual(s, { xs: [0, 100, 120, 220], ys: [] });
});

test("guides: page guides in world units, frame guides relative to the frame", () => {
  let { m, page } = design();
  m = apply(m, guideOp(m, { owner: page, guide: { axis: "x", at: 12.345 } })).model;
  m = apply(m, guideOp(m, { owner: "f1", guide: { axis: "y", at: 64 } })).model;
  assert.deepEqual(m.pages[page].guides, [{ axis: "x", at: 12.35 }]);
  assert.deepEqual(m.nodes.f1.guides, [{ axis: "y", at: 64 }]);
  const all = worldGuides(m, page, (id) => (id === "f1" ? box : null));
  assert.deepEqual(all.map((g) => [g.axis, g.at, g.owner]), [["x", 12.35, page], ["y", 114, "f1"]]);
  assert.equal(guideAt(all, 500, 116, 4).owner, "f1");
  assert.equal(guideAt(all, 2000, 114, 4), null, "frame guides only inside the frame");
  assert.equal(guideAt(all, 14, 9999, 4).owner, page);
  // move and remove, each one operation with an exact inverse (one undo step)
  const moved = apply(m, guideOp(m, { owner: "f1", index: 0, guide: { axis: "y", at: 80 } }));
  assert.deepEqual(moved.model.nodes.f1.guides, [{ axis: "y", at: 80 }]);
  assert.deepEqual(apply(moved.model, moved.inverse).model.nodes.f1.guides, [{ axis: "y", at: 64 }]);
  const gone = apply(m, guideOp(m, { owner: page, index: 0 }));
  assert.deepEqual(gone.model.pages[page].guides, []);
  assert.equal(guideOp(m, { owner: page }), null);
  assert.ok(validate(m).ok);
  assert.equal(stringify(parse(stringify(m))), stringify(m), "guides survive the canonical round trip");
});

test("validation: guides and layout grids are checked, and only frames and components have them", () => {
  let { m } = design();
  m = apply(m, { op: "node.update", id: "f1", set: { grids: [{ ...DEFAULT_GRIDS.columns }, { ...DEFAULT_GRIDS.rows }, { ...DEFAULT_GRIDS.grid }] } }).model;
  assert.ok(validate(m).ok, JSON.stringify(validate(m).errors));
  const bad = structuredClone(m);
  bad.nodes.f1.grids = [{ type: "dots", count: 0 }];
  bad.nodes.f1.guides = [{ axis: "z", at: "1" }];
  const codes = validate(bad).errors.map((e) => e.path);
  for (const p of ["nodes.f1.grids[0].type", "nodes.f1.guides[0].axis", "nodes.f1.guides[0].at"]) assert.ok(codes.includes(p), p);
  const rect = apply(m, { op: "node.create", type: "rect", page: m.nodes.f1.page, parent: "f1", id: "r1", fields: {} }).model;
  const wrong = structuredClone(rect);
  wrong.nodes.r1.guides = [];
  assert.ok(validate(wrong).errors.some((e) => e.code === "guides"));
});

test("angled guides: add, move and validate; worldGuides and guideAt place them in world units", () => {
  let { m, page } = design();
  m = apply(m, guideOp(m, { owner: page, guide: { axis: "a", x: 10.123, y: 20, angle: -45 } })).model;
  assert.deepEqual(m.pages[page].guides, [{ axis: "a", x: 10.12, y: 20, angle: 135 }]);
  m = apply(m, guideOp(m, { owner: "f1", guide: { axis: "a", x: 0, y: 0, angle: 30 } })).model;
  assert.ok(validate(m).ok, JSON.stringify(validate(m).errors));
  const g = worldGuides(m, page, (id) => (id === "f1" ? box : null));
  const fg = g.find((x) => x.owner === "f1");
  assert.deepEqual([fg.x, fg.y, fg.angle], [100, 50, 30]);
  // a point next to the 30° line through the frame's corner
  const at = guideAt(g, 100 + 200 * Math.cos(Math.PI / 6), 50 - 200 * Math.sin(Math.PI / 6) + 2, 3);
  assert.equal(at.owner, "f1");
  const bad = structuredClone(m);
  bad.pages[page].guides = [{ axis: "a", x: "no", y: 0, angle: 0 }];
  assert.ok(!validate(bad).ok);
});

test("angled layout grids: no x/y lines, 2D snapping and validated kinds", () => {
  const iso = { type: "grid", kind: "isometric", size: 40, color: "#ff3b3b1f", visible: true };
  assert.deepEqual(gridLines(iso, box), { xs: [], ys: [] });
  assert.deepEqual(gridSnap([iso], box), { xs: [], ys: [] });
  assert.equal(gridSpec(iso, box).type, "isometric");
  assert.equal(gridSpec({ ...iso, kind: "polar" }, box).originX, box.x + box.w / 2);
  const s = gridSnapPoint([iso], box, box.x + 1, box.y + 41, 4);
  assert.equal(s.kind, "vertex");
  assert.ok(Math.abs(s.x - box.x) < 1e-9 && Math.abs(s.y - (box.y + 40)) < 1e-9);
  assert.equal(gridSnapPoint([{ ...iso, visible: false }], box, box.x + 1, box.y + 41, 4), null);
  let { m } = design();
  m = apply(m, { op: "node.update", id: "f1", set: { grids: [{ ...iso, kind: "hex" }, { type: "grid", size: 10, kind: "polar", spokes: 8 }] } }).model;
  assert.ok(validate(m).ok, JSON.stringify(validate(m).errors));
  const bad = structuredClone(m);
  bad.nodes.f1.grids = [{ type: "grid", size: 10, kind: "spiral" }];
  assert.ok(!validate(bad).ok);
});

test("collaboration carries guides and grids with the layout record", () => {
  assert.ok(GROUPS.lay.includes("guides") && GROUPS.lay.includes("grids"));
});

test("ruler steps keep labels apart at every zoom", () => {
  for (const z of [0.02, 0.1, 0.5, 1, 2, 8, 64, 256]) {
    const s = rulerStep(z);
    assert.ok(s * z >= 56, `zoom ${z}`);
  }
  assert.equal(rulerStep(1), 100);
  const t = rulerTicks(-30, 420, 1);
  assert.deepEqual(t.ticks, [0, 100, 200, 300, 400]);
  assert.equal(t.minor, 10);
  assert.equal(rulerTicks(0, 10, 8).step, 10);
});
