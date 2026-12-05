import test from "node:test";
import assert from "node:assert/strict";
import {
  createMesh, normalizeMesh, isMesh, pointIndex, evalPoint, evalColor, locate, insertColumn, insertRow, removeColumn, removeRow,
  meshBounds, meshKey, averageColor, rasterizeMesh, MESH_MAX,
} from "../../app/src/engine/paint/mesh-gradient.js";
import { paintFrom, ensureMeshEngine, buildPageDL } from "../../app/src/engine/dl.js";
import { Doc } from "../../app/src/core/doc.js";
import { createNode } from "../../app/src/core/nodes.js";

const close = (a, b, e = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= e, `${msg} ${a} != ${b}`);
const PALETTE = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff", "#ffffff", "#202020", "#ff8800"];
const hex = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));

/** A 3 × 3 mesh with bent edges and moved points (deterministic). */
function bentMesh(smooth = true) {
  const m = createMesh({ rows: 3, cols: 3, colors: (r, c) => PALETTE[(r * 4 + c) % PALETTE.length], smooth });
  const p = m.points[pointIndex(m, 1, 1)];
  p.x += 0.07;
  p.y -= 0.04;
  p.r = [0.15, 0.06];
  p.b = [-0.03, 0.12];
  const q = m.points[pointIndex(m, 2, 2)];
  q.l = [-0.2, -0.05];
  q.t = [0.04, -0.15];
  m.points[pointIndex(m, 0, 1)].alpha = 0.4;
  return m;
}

test("corner colors are exact in both color models", () => {
  for (const smooth of [true, false]) {
    const m = bentMesh(smooth);
    for (let r = 0; r <= m.rows; r++)
      for (let c = 0; c <= m.cols; c++) {
        const p = m.points[pointIndex(m, r, c)];
        const i = Math.min(r, m.rows - 1);
        const j = Math.min(c, m.cols - 1);
        const col = evalColor(m, i, j, c - j, r - i);
        const want = hex(p.color);
        for (let k = 0; k < 3; k++) close(col[k], want[k], 1e-6, `smooth=${smooth} (${r},${c}) channel ${k}`);
        close(col[3], p.alpha, 1e-9);
        const pos = evalPoint(m, i, j, c - j, r - i);
        close(pos[0], p.x);
        close(pos[1], p.y);
      }
  }
});

test("positions and colors are continuous across patch borders, smooth colors also in slope", () => {
  const m = bentMesh(true);
  for (let i = 0; i < m.rows; i++)
    for (let j = 0; j < m.cols - 1; j++)
      for (const v of [0.1, 0.37, 0.5, 0.81]) {
        const a = evalPoint(m, i, j, 1, v);
        const b = evalPoint(m, i, j + 1, 0, v);
        close(a[0], b[0], 1e-12);
        close(a[1], b[1], 1e-12);
        const ca = evalColor(m, i, j, 1, v);
        const cb = evalColor(m, i, j + 1, 0, v);
        for (let k = 0; k < 4; k++) close(ca[k], cb[k], 1e-6);
      }
  // slope of the color along u matches on both sides of a vertical border (Catmull-Rom is C1)
  const m2 = createMesh({ rows: 1, cols: 3, colors: ["#000000", "#404040", "#c0c0c0", "#ffffff", "#000000", "#404040", "#c0c0c0", "#ffffff"] });
  const h = 1e-5;
  const left = (evalColor(m2, 0, 0, 1, 0.5)[0] - evalColor(m2, 0, 0, 1 - h, 0.5)[0]) / h;
  const right = (evalColor(m2, 0, 1, h, 0.5)[0] - evalColor(m2, 0, 1, 0, 0.5)[0]) / h;
  close(left, right, 1e-2);
});

test("adding a row and a column keeps the surface", () => {
  for (const smooth of [false, true]) {
    const m = bentMesh(smooth);
    const s = insertColumn(insertRow(m, 1, 0.3), 2, 0.6);
    assert.equal(s.rows, 4);
    assert.equal(s.cols, 4);
    // old patch (1, 2) became patches (1..2, 2..3): sample both parameterizations
    for (const [u, v] of [[0.2, 0.1], [0.6, 0.3], [0.9, 0.2], [0.3, 0.65], [0.75, 0.95]]) {
      const old = evalPoint(m, 1, 2, u, v);
      const i = v < 0.3 ? 1 : 2;
      const j = u < 0.6 ? 2 : 3;
      const lu = u < 0.6 ? u / 0.6 : (u - 0.6) / 0.4;
      const lv = v < 0.3 ? v / 0.3 : (v - 0.3) / 0.7;
      const now = evalPoint(s, i, j, lu, lv);
      close(now[0], old[0], 1e-12, "x");
      close(now[1], old[1], 1e-12, "y");
      const co = evalColor(m, 1, 2, u, v);
      const cn = evalColor(s, i, j, lu, lv);
      // bilinear colors split exactly (up to the 8-bit colors of the new points); the bicubic model samples the old surface at the new points
      for (let k = 0; k < 3; k++) close(cn[k], co[k], smooth ? 20 : 0.6, `smooth=${smooth} channel ${k}`);
    }
    // the new crossing point carries the color the old surface had there
    const p = s.points[pointIndex(s, 2, 3)];
    const want = evalColor(m, 1, 2, 0.6, 0.3);
    hex(p.color).forEach((c, k) => close(c, want[k], smooth ? 20 : 0.51));
  }
});

test("removing a line restores the grid it came from", () => {
  const m = createMesh({ rows: 2, cols: 2, colors: PALETTE });
  const s = removeRow(removeColumn(insertColumn(insertRow(m, 0, 0.5), 1, 0.5), 2), 1);
  assert.equal(s.rows, 2);
  assert.equal(s.cols, 2);
  for (const [i, j, u, v] of [[0, 0, 0.3, 0.3], [1, 1, 0.7, 0.2], [0, 1, 0.5, 0.9]]) {
    const a = evalPoint(m, i, j, u, v);
    const b = evalPoint(s, i, j, u, v);
    close(a[0], b[0], 1e-9);
    close(a[1], b[1], 1e-9);
  }
  assert.equal(removeColumn(m, 0), m, "border lines stay");
  let big = createMesh({ rows: 1, cols: MESH_MAX });
  assert.equal(insertColumn(big, 0, 0.5), big, "the grid does not grow past MESH_MAX");
});

test("locate inverts the surface", () => {
  const m = bentMesh();
  for (const [i, j, u, v] of [[0, 0, 0.5, 0.5], [1, 1, 0.2, 0.8], [2, 2, 0.9, 0.1], [1, 2, 0.33, 0.66]]) {
    const [x, y] = evalPoint(m, i, j, u, v);
    const r = locate(m, x, y);
    assert.ok(r, "found");
    const [x2, y2] = evalPoint(m, r.i, r.j, r.u, r.v);
    close(x2, x, 1e-6);
    close(y2, y, 1e-6);
  }
  assert.equal(locate(m, 5, 5), null);
});

test("serialization: JSON round trip, sanitizing and stable keys", () => {
  const m = bentMesh();
  const back = normalizeMesh(JSON.parse(JSON.stringify(m)));
  assert.deepEqual(back, m);
  assert.equal(meshKey(back), meshKey(m));
  assert.ok(isMesh(back));
  const bad = JSON.parse(JSON.stringify(m));
  bad.points[3].x = "evil";
  bad.points[4].color = "url(javascript:alert(1))";
  bad.points[5].l = [NaN, 1e9];
  const s = normalizeMesh(bad);
  assert.equal(s.points[3].x, 0);
  assert.equal(s.points[4].color, "#000000");
  assert.deepEqual(s.points[5].l, [0, 64]);
  assert.equal(normalizeMesh({ type: "mesh", rows: 2, cols: 2, points: [] }), null);
  assert.equal(normalizeMesh({ type: "mesh", rows: 999, cols: 1, points: [] }), null);
  assert.notEqual(meshKey(insertRow(m, 0, 0.5)), meshKey(m));
  const avg = averageColor(createMesh({ colors: ["#ff0000", "#0000ff"] }));
  assert.equal(avg.color, "#800080");
});

test("the rasterizer is watertight, deterministic and hits the corner colors", () => {
  const m = bentMesh(false);
  for (const p of m.points) p.alpha = 1;
  // pull the border points out so the surface covers the whole canvas
  const a = rasterizeMesh(m, { width: 97, height: 61 });
  const b = rasterizeMesh(m, { width: 97, height: 61 });
  assert.deepEqual(a.data, b.data);
  const full = createMesh({ rows: 3, cols: 4, colors: PALETTE });
  full.points[pointIndex(full, 1, 2)].x += 0.05;
  full.points[pointIndex(full, 2, 1)].r = [0.2, 0.1];
  const { data } = rasterizeMesh(full, { width: 211, height: 157 });
  let holes = 0;
  for (let k = 3; k < data.length; k += 4) if (data[k] !== 255) holes++;
  assert.equal(holes, 0, "no gaps between triangles or patches");
  const corner = createMesh({ colors: ["#ff0000", "#00ff00", "#0000ff", "#ffffff"] });
  const r = rasterizeMesh(corner, { width: 64, height: 64 }).data;
  const px = (x, y) => Array.from(r.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
  assert.ok(px(0, 0)[0] > 245 && px(0, 0)[1] < 10, `top-left is red: ${px(0, 0)}`);
  assert.ok(px(63, 0)[1] > 245, `top-right is green: ${px(63, 0)}`);
  assert.ok(px(0, 63)[2] > 245 && px(0, 63)[0] < 10, `bottom-left is blue: ${px(0, 63)}`);
  assert.ok(px(63, 63).every((v) => v > 245), `bottom-right is white: ${px(63, 63)}`);
  // transform + drawing into an existing buffer leaves pixels outside the surface alone
  const buf = new Uint8ClampedArray(10 * 10 * 4).fill(7);
  rasterizeMesh(corner, { width: 10, height: 10, transform: [4, 0, 0, 4, 3, 3], data: buf });
  assert.equal(buf[0], 7);
  assert.notEqual(buf[(5 * 10 + 5) * 4 + 3], 7);
  const bounds = meshBounds(full);
  close(bounds.x, 0);
  close(bounds.w, 1, 0.06);
});

test("the rasterizer is fast enough to edit a 4 × 4 mesh at 1000 × 1000", () => {
  const m = createMesh({ rows: 4, cols: 4, colors: PALETTE });
  m.points[pointIndex(m, 2, 2)].r = [0.2, 0.1];
  const data = new Uint8ClampedArray(1000 * 1000 * 4);
  rasterizeMesh(m, { width: 1000, height: 1000, data });
  const t0 = performance.now();
  const n = 5;
  for (let k = 0; k < n; k++) {
    m.points[pointIndex(m, 2, 2)].x += 0.001;
    rasterizeMesh(m, { width: 1000, height: 1000, data });
  }
  const ms = (performance.now() - t0) / n;
  // the budget is 33 ms (30 fps) on a laptop; CI machines are slower, so only a gross regression fails
  assert.ok(ms < 150, `${ms.toFixed(1)} ms per frame`);
});

test("display lists: a mesh fill falls back to its mean color until it can be rasterized", async () => {
  const m = createMesh({ colors: ["#ff0000", "#0000ff"] });
  const p = paintFrom(m, { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(p.type, "solid");
  await ensureMeshEngine();
  const doc = new Doc({ name: "m", width: 100, height: 100 });
  const rect = createNode("rect", { w: 50, h: 40, fill: m });
  doc.pages[0].root.children.push(rect);
  rect._parent = doc.pages[0].root;
  const dl = buildPageDL(doc, doc.pages[0]);
  assert.equal(dl.items.length, 1);
  // Node has no canvas: the shape is painted with the mean color instead of disappearing
  const it = dl.items[0];
  assert.ok(it.t === "path" ? it.fill.color === "#800080" : it.t === "group");
  assert.equal(doc.toJSON().version, 3);
});
