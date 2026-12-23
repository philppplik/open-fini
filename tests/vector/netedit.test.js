// Precise edits of vector networks (app/src/engine/vector/netedit.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../../app/src/engine/vector/netedit.js";
import { netFromPath, netToD, degree, addPoint, emptyNet } from "../../app/src/engine/vector/network.js";
import { svgDToPath } from "../../app/src/engine/vector/path.js";

const net = (d) => netFromPath(svgDToPath(d));
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const line = (...p) => p.reduce((n, [x, y], i) => addPoint(n, x, y, i ? i - 1 : null).net, emptyNet());

test("transforming points: scale from the opposite side, center, proportional, rotate and back", () => {
  const n = line([0, 0], [100, 0], [100, 50]);
  const all = [0, 1, 2];
  const box = E.pointBox(n, all);
  assert.deepEqual(box, { x: 0, y: 0, w: 100, h: 50 });
  assert.deepEqual(E.pointBox(E.transformPoints(n, all, E.scaleMatrix(box, "se", 100, 50)), all), { x: 0, y: 0, w: 200, h: 100 });
  assert.deepEqual(E.pointBox(E.transformPoints(n, all, E.scaleMatrix(box, "w", -100, 9)), all), { x: -100, y: 0, w: 200, h: 50 });
  assert.deepEqual(E.pointBox(E.transformPoints(n, all, E.scaleMatrix(box, "e", 50, 0, { center: true })), all), { x: -50, y: 0, w: 200, h: 50 });
  assert.deepEqual(E.pointBox(E.transformPoints(n, all, E.scaleMatrix(box, "se", 100, 0, { keep: true })), all), { x: 0, y: 0, w: 200, h: 100 });
  // a box without height stays finite
  assert.ok(E.scaleMatrix({ x: 0, y: 0, w: 10, h: 0 }, "se", 5, 5).every(Number.isFinite));
  const c = net("M0 0C30 0 60 30 60 60C60 90 30 90 0 60Z");
  const ids = c.pts.map((_, i) => i);
  const back = E.transformPoints(E.transformPoints(c, ids, E.rotateMatrix(10, 20, 1)), ids, E.rotateMatrix(10, 20, -1));
  back.pts.forEach((p, i) => (near(p.x, c.pts[i].x), near(p.y, c.pts[i].y)));
  back.segs.forEach((s, k) => ["ta", "tb"].forEach((h) => c.segs[k][h] && s[h].forEach((v, i) => near(v, c.segs[k][h][i]))));
  assert.equal(n.pts[1].x, 100, "the input is untouched");
});

test("cut and join are opposites, a closed shape gets its region back", () => {
  const sq = net("M0 0L10 0L10 10L0 10Z");
  assert.equal(E.closedParts(sq), 1);
  const open = E.cutAt(sq, { point: 0 });
  assert.equal(E.closedParts(open), 0);
  const ends = degree(open).flatMap((d, i) => (d === 1 ? [i] : []));
  assert.equal(ends.length, 2);
  assert.ok(E.canJoin(open, ends));
  const again = E.joinPoints(open, ends);
  assert.equal(E.closedParts(again), 1);
  assert.equal(again.pts.length, 4);
  assert.equal(again.regions.length, 1);
  // in the middle of a segment
  const mid = E.cutAt(sq, { seg: 0, t: 0.5 });
  assert.equal(mid.pts.length, 6);
  assert.equal(mid.segs.length, 5);
});

test("joining: apart by a segment, two paths into one, nothing for inner points", () => {
  const l = line([0, 0], [10, 0], [10, 10]);
  assert.ok(!E.canJoin(l, [0, 1]) && !E.canJoin(l, [0]));
  const tri = E.joinPoints(l, [0, 2]);
  assert.equal(tri.segs.length, 3);
  assert.equal(E.closedParts(tri), 1);
  const two = E.cutAt(l, { point: 1 });
  const ends = two.pts.flatMap((p, i) => (p.x === 10 && p.y === 0 ? [i] : []));
  const one = E.joinPoints(two, ends);
  assert.equal(netToD(one), "M0 0L10 0L10 10");
  assert.ok(!E.canJoin(line([0, 0], [10, 0]), [0, 1]), "the ends of one straight segment");
});

test("handles as length and angle; mirroring follows", () => {
  let n = line([0, 0], [50, 0], [100, 0]);
  n.pts[1].m = "mirror";
  const [a, b] = E.handlesOf(n, 1);
  assert.deepEqual([a.len, a.deg], [0, 0]);
  n = E.setPolar(n, b.seg, b.end, 20, 90);
  const h = E.handlesOf(n, 1);
  near(h[1].len, 20), near(h[1].deg, 90), near(h[0].len, 20), near(h[0].deg, -90);
});

test("snapping vectors to angles", () => {
  const deg = ([x, y]) => (Math.atan2(y, x) * 180) / Math.PI;
  near(deg(E.snapVec([10, 1], { step: 15 })), 0);
  near(Math.hypot(...E.snapVec([10, 1], { step: 15 })), Math.hypot(10, 1), 1e-3);
  near(deg(E.snapVec([10, 0.4], { along: [0, 90] })), 0);
  near(deg(E.snapVec([10, 0.4], { along: [360] })), 0);
  assert.deepEqual(E.snapVec([10, 3], { along: [0, 90] }), [10, 3]);
  assert.deepEqual(E.snapVec([0, 0], { step: 45 }), [0, 0]);
});

test("combining the closed parts of one vector; open paths stay", () => {
  const box = (n) => E.pointBox(n, n.pts.map((_, i) => i));
  const n = net("M0 0L100 0L100 100L0 100Z M50 50L150 50L150 150L50 150Z M300 0L310 10");
  assert.equal(E.closedParts(n), 2);
  assert.equal(E.closedParts(E.combineParts(n, "union")), 1);
  assert.equal(box(E.combineParts(n, "union")).w, 310, "the open path is kept");
  const i = E.combineParts(net("M0 0L100 0L100 100L0 100Z M50 50L150 50L150 150L50 150Z"), "intersect");
  assert.deepEqual(box(i), { x: 50, y: 50, w: 50, h: 50 });
  // the smaller part is cut out of the larger one, whatever their order
  const sub = E.combineParts(net("M10 10L20 10L20 20L10 20Z M0 0L100 0L100 100L0 100Z"), "subtract");
  assert.deepEqual(box(sub), { x: 0, y: 0, w: 100, h: 100 });
  assert.equal(E.closedParts(sub), 2);
  assert.equal(E.combineParts(net("M0 0L1 0L1 1Z"), "union"), null);
  assert.equal(E.closedParts(E.flattenNet(n)), 1);
});
