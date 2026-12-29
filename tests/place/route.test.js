import test from "node:test";
import assert from "node:assert/strict";
import { labelSpot, route } from "../../app/src/engine/place/route.js";

const box = (x, y, w = 100, h = 50, more = {}) => ({ x, y, w, h, ...more });
const crosses = (points, b) => points.slice(1).some((q, i) => ((p) => Math.min(p[0], q[0]) < b.x + b.w && Math.max(p[0], q[0]) > b.x && Math.min(p[1], q[1]) < b.y + b.h && Math.max(p[1], q[1]) > b.y)(points[i]));
const square = (points) => points.slice(1).every((q, i) => q[0] === points[i][0] || q[1] === points[i][1]);

test("one straight arrow between neighbors, also a few px out of line", () => {
  assert.deepEqual(route(box(0, 0), box(200, 0)), { points: [[106, 25], [194, 25]], sides: ["right", "left"], clear: true });
  assert.deepEqual(route(box(0, 0), box(4, 200)).points, [[54, 56], [54, 194]]);
});

test("around a thing in the way, with air, whether or not the ends are in the list", () => {
  const [a, wall, c] = [box(0, 0), box(0, 100), box(0, 200)];
  for (const boxes of [[wall], [a, wall, c]]) {
    const r = route(a, c, boxes);
    assert.ok(r.clear && square(r.points) && !crosses(r.points, box(-15, 85, 130, 80)), JSON.stringify(r));
  }
});

test("a side that was asked for is kept", () => {
  const r = route(box(0, 0, 100, 50, { side: "top" }), box(300, 0, 100, 50, { side: "bottom" }));
  assert.deepEqual(r.sides, ["top", "bottom"]);
  assert.deepEqual([r.points[0], r.points.at(-1)], [[50, -6], [350, 56]]);
  assert.ok(square(r.points) && r.clear);
});

test("free ends, frames around an end, narrow gaps and overlapping ends", () => {
  assert.deepEqual(route([0, 0], [100, 0]).points, [[0, 0], [100, 0]]);
  assert.equal(route([0, 0], [100, 80]).points.length, 3);
  assert.deepEqual(route(box(20, 20), box(400, 20), [box(0, 0, 200, 100)]).points, [[126, 45], [394, 45]], "out of its frame");
  assert.deepEqual(route(box(0, 0), box(109, 0)).points, [[103, 25], [106, 25]], "9 px apart");
  assert.ok(route(box(0, 0), box(50, 20)).points.length >= 2);
  assert.ok(route(box(0, 0), box(0, 0)).points.length >= 2);
});

test("no way out: it still arrives and says so", () => {
  const ring = [box(-40, -60, 180, 20), box(-40, 90, 180, 20), box(-60, -60, 20, 170), box(140, -60, 20, 170)];
  const r = route(box(0, 0), box(400, 0), ring);
  assert.equal(r.clear, false);
  assert.deepEqual(r.points.at(-1), [394, 25]);
});

test("a full board: never through a box, and fast", () => {
  const grid = Array.from({ length: 400 }, (_, i) => box((i % 20) * 160, Math.floor(i / 20) * 110));
  const t0 = performance.now();
  let n = 0;
  for (let i = 0; i < 400; i += 13)
    for (const j of [(i * 7 + 45) % 400, (i + 21) % 400]) {
      if (i === j) continue;
      const r = route(grid[i], grid[j], grid);
      n++;
      assert.ok(r.clear && square(r.points), `${i} to ${j}`);
      assert.ok(!grid.some((b) => crosses(r.points, b)), `${i} to ${j}`);
    }
  assert.ok((performance.now() - t0) / n < 60, `${(performance.now() - t0) / n} ms`);
});

test("words on the longest free piece", () => {
  const points = [[0, 0], [200, 0], [200, 60]];
  assert.deepEqual(labelSpot(points, { w: 40, h: 20 }), { x: 100, y: 0, free: true });
  assert.deepEqual(labelSpot(points, { w: 40, h: 20 }, [box(70, -10, 60, 40)]), { x: 40, y: 0, free: true });
  assert.equal(labelSpot(points, { w: 40, h: 20 }, [box(-20, -20, 400, 15), box(-20, 5, 400, 100)]).free, false);
});

test("on the whiteboard: attached, around the others, and new when something moves", async () => {
  const M = await import("../../app/src/office/board/model.js");
  let m = M.addElements(M.emptyModel(), [
    { type: "rect", id: "a1", x: 0, y: 0, w: 100, h: 50 }, { type: "rect", id: "b1", x: 400, y: 0, w: 100, h: 50 }, { type: "sticky", id: "wall", x: 200, y: 300, w: 60, h: 60 },
    { type: "arrow", id: "ar", points: [[0, 0], [1, 1]], start: { id: "a1" }, end: { id: "b1" }, route: "elbow" },
  ]);
  assert.deepEqual(M.absPoints(m.elements.ar), [[106, 25], [394, 25]]);
  m = M.moveElements(m, ["wall"], 0, -300);
  const points = M.absPoints(m.elements.ar);
  assert.ok(points.length > 2 && !crosses(points, box(200, 0, 60, 60)), JSON.stringify(points));
  m = M.moveElements(m, ["wall"], 0, 300);
  assert.equal(M.absPoints(m.elements.ar).length, 2, "straight again");
  m = M.updateElements(m, { ar: { start: { id: "a1", side: "bottom" } } });
  assert.deepEqual(M.absPoints(m.elements.ar)[0], [50, 56]);
});
