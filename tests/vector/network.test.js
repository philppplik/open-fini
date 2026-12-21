// Vector networks and parametric shapes (app/src/engine/vector/network.js, shapes.js) and path functions (pathops.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as N from "../../app/src/engine/vector/network.js";
import { SHAPE_KINDS, ARROW_VARIANTS, CORNER_KINDS, shapePath, normShape, isOpenShape } from "../../app/src/engine/vector/shapes.js";
import { rectPath, ellipsePath, svgDToPath, pathToSvgD, pathBBox, linePath, cubicAt } from "../../app/src/engine/vector/path.js";
import { pathToMultiPolygon, booleanPaths } from "../../app/src/engine/vector/boolean.js";
import { fitSubpath } from "../../app/src/engine/vector/fit.js";
import { offsetPath, simplifyPath, smoothPath, reversePath, pixelAlign } from "../../app/src/engine/vector/pathops.js";

const near = (a, b, eps = 0.01, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ""} ${a} ≈ ${b}`);
const ringArea = (r) => Math.abs(r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2);
/** Filled area of a path (holes subtracted). */
const area = (path, rule) => pathToMultiPolygon(path, rule, 0.01).reduce((sum, poly) => sum + poly.reduce((a, r, i) => a + (i ? -1 : 1) * ringArea(r), 0), 0);
const square = () => N.netFromPath(rectPath(100, 100));

test("path → network → path keeps outline, handles and holes", () => {
  for (const p of [rectPath(80, 40), ellipsePath(80, 40), svgDToPath("M0 0C10 30 40 30 50 0L90 60"), { subpaths: [...rectPath(100, 100).subpaths, ...svgDToPath("M20 20L20 60L60 60L60 20Z").subpaths] }]) {
    const net = N.netFromPath(p);
    assert.ok(N.isNet(net));
    const back = N.netToPath(net);
    assert.equal(back.subpaths.length, p.subpaths.length);
    const a = pathBBox(p);
    const b = pathBBox(back);
    for (const k of ["x", "y", "w", "h"]) near(a[k], b[k], 0.01, k);
    near(area(p), area(back), 0.5);
  }
});

test("drawing: points, a closing connection makes a region, open paths have ends", () => {
  let r = N.addPoint(N.emptyNet(), 0, 0);
  r = N.addPoint(r.net, 100, 0, r.index);
  r = N.addPoint(r.net, 100, 100, r.index);
  assert.equal(r.net.segs.length, 2);
  assert.equal(N.ends(r.net).length, 2);
  assert.ok(!r.net.regions?.length);
  const c = N.connect(r.net, 2, 0);
  assert.ok(c.closed);
  assert.equal(c.net.regions.length, 1);
  assert.equal(N.ends(c.net).length, 0);
  near(area(N.netToPath(c.net)), 5000, 0.5);
  // the input is untouched
  assert.equal(r.net.segs.length, 2);
});

test("a point may join three segments", () => {
  const net = N.addPoint(square(), 200, 50, 1).net;
  assert.equal(Math.max(...N.degree(net)), 3);
  assert.ok(N.netToD(net).length > 0);
  near(N.netBBox(net).w, 200);
  near(area(N.netToPath(net)), 10000, 1, "the region stays");
});

test("splitting a curve does not change it", () => {
  const net = N.netFromPath(ellipsePath(100, 60));
  const curve = N.segCubic(net, 0);
  const s = N.splitSeg(net, 0, 0.3);
  assert.equal(s.net.pts.length, net.pts.length + 1);
  const [x, y] = [s.net.pts[s.index].x, s.net.pts[s.index].y];
  const at = cubicAt(...curve, 0.3);
  near(x, at.x ?? at[0]);
  near(y, at.y ?? at[1]);
  near(area(N.netToPath(net)), area(N.netToPath(s.net)), 0.5);
});

test("deleting a point heals the outline; breaking opens it", () => {
  const net = N.deletePoints(square(), [0]);
  assert.equal(net.pts.length, 3);
  assert.equal(net.regions.length, 1);
  near(area(N.netToPath(net)), 5000, 0.5);
  const open = N.breakPoints(square(), [0]);
  assert.equal(open.pts.length, 5);
  assert.ok(!open.regions);
  assert.equal(N.ends(open).length, 2);
});

test("handles: mirroring, bending and corner radius", () => {
  let net = N.toggleSmooth(square(), 0);
  const k = net.segs.findIndex((s) => s.a === 0);
  net = N.setPointProps(net, [0], { m: "mirror" });
  net = N.setHandle(net, k, "a", [30, 10]);
  const j = net.segs.findIndex((s) => s.b === 0);
  assert.deepEqual(net.segs[k].ta, [30, 10]);
  near(net.segs[j].tb[0], -30);
  near(net.segs[j].tb[1], -10);
  // the bent point follows the pointer
  const before = cubicAt(...N.segCubic(square(), 0), 0.4);
  const after = cubicAt(...N.segCubic(N.bendSeg(square(), 0, 0.4, 7, -12), 0), 0.4);
  near((after.x ?? after[0]) - (before.x ?? before[0]), 7);
  near((after.y ?? after[1]) - (before.y ?? before[1]), -12);
  // one rounded corner of radius r removes r²(1 − π/4)
  near(area(N.netToPath(N.setPointProps(square(), [0], { r: 20 }))), 10000 - 400 * (1 - Math.PI / 4), 1);
});

test("nearestSeg finds the segment under a point", () => {
  const n = N.nearestSeg(square(), 50, 3);
  near(n.x, 50, 0.5);
  near(n.y, 0, 0.5);
});

test("every shape fills its box and survives normalizing", () => {
  const list = SHAPE_KINDS.map((kind) => ({ kind }));
  for (const variant of ARROW_VARIANTS) list.push({ kind: "arrow", variant });
  for (const t of CORNER_KINDS) list.push({ kind: "corners", corners: Array.from({ length: 4 }, () => ({ t, r: 12 })) });
  for (const s of list) {
    const shape = normShape(s);
    assert.deepEqual(normShape(shape), shape, "normalizing twice changes nothing");
    const p = shapePath(shape, 120, 80);
    const b = pathBBox(p);
    const label = JSON.stringify(s);
    near(b.x, 0, 0.6, label);
    near(b.y, 0, 0.6, label);
    near(b.w, 120, 0.6, label);
    near(b.h, 80, 0.6, label);
    assert.equal(p.subpaths.every((x) => x.closed), !isOpenShape(shape), label);
    assert.ok(!/NaN|undefined/.test(pathToSvgD(p)));
  }
  assert.equal(normShape({ kind: "nope" }), null);
});

test("shape areas: donut, pie, chamfer", () => {
  const full = Math.PI * 2500;
  near(area(shapePath({ kind: "arc", start: 0, sweep: 360, ratio: 0.5 }, 100, 100)), full * 0.75, 15);
  near(area(shapePath({ kind: "corners", corners: Array.from({ length: 4 }, () => ({ t: "chamfer", r: 10 })) }, 100, 100)), 10000 - 200, 1);
});

test("boolean results have the right areas", () => {
  const a = { path: rectPath(100, 100) };
  const b = { path: svgDToPath("M50 50L150 50L150 150L50 150Z") };
  const sum = (op) => booleanPaths(op, [a, b]).reduce((s, p) => s + area(p), 0);
  near(sum("union"), 17500);
  near(sum("subtract"), 7500);
  near(sum("intersect"), 2500);
  near(sum("xor"), 15000);
});

test("offset grows and shrinks; the input stays", () => {
  const p = rectPath(100, 100);
  const copy = structuredClone(p);
  near(area(offsetPath(p, 10)), 14400, 1);
  near(area(offsetPath(p, -10)), 6400, 1);
  near(area(offsetPath(p, 10, { join: "round" })), 10000 + 4000 + Math.PI * 100, 5);
  assert.equal(offsetPath(p, -60).subpaths.length, 0);
  assert.deepEqual(p, copy);
  near(area(offsetPath(ellipsePath(100, 100), 10)), Math.PI * 3600, 40);
  // a hole shrinks while the outline grows
  const frame = { subpaths: [...p.subpaths, ...svgDToPath("M30 30L30 70L70 70L70 30Z").subpaths] };
  near(area(offsetPath(frame, 5)), 110 * 110 - 30 * 30, 1);
  // an open line becomes the outline around it
  near(area(offsetPath(linePath(0, 0, 100, 0), 5)), 1000, 1);
  assert.equal(offsetPath(linePath(0, 0, 100, 0), -5).subpaths.length, 0);
});

test("simplify removes nodes but keeps the shape", () => {
  let net = N.netFromPath(ellipsePath(200, 120));
  for (let i = 0; i < 12; i++) net = N.splitSeg(net, i, 0.5).net;
  const p = N.netToPath(net);
  const s = simplifyPath(p, 1);
  assert.ok(s.subpaths[0].nodes.length < p.subpaths[0].nodes.length);
  near(area(s), area(p), area(p) * 0.02);
  assert.equal(simplifyPath(rectPath(50, 50)).subpaths[0].nodes.length, 4);
});

test("smooth, reverse and pixel alignment", () => {
  assert.ok(smoothPath(rectPath(50, 50)).subpaths[0].nodes.every((n) => n.ix != null && n.ox != null));
  const open = smoothPath(svgDToPath("M0 0L50 50L100 0")).subpaths[0].nodes;
  assert.ok(open[0].ox == null && open[1].ox != null);
  const p = svgDToPath("M0 0C10 30 40 30 50 0L90 60");
  const r = reversePath(p);
  assert.deepEqual([r.subpaths[0].nodes[0].x, r.subpaths[0].nodes[0].y], [90, 60]);
  assert.equal(pathToSvgD(reversePath(r)), pathToSvgD(p));
  const q = pixelAlign(svgDToPath("M0.2 0.7L10.4 20.6"), 0.25, 0);
  for (const n of q.subpaths[0].nodes) near((n.x + 0.25) % 1, 0, 1e-9);
  assert.deepEqual(q.subpaths[0].nodes.map((n) => n.y), [1, 21]);
});

test("offsets of curved shapes never fail in the clipping library", () => {
  for (const kind of SHAPE_KINDS)
    for (const [w, h] of [[100, 100], [97.3, 61.7], [240, 33]])
      for (const d of [-7, 3, 11.5]) {
        const p = shapePath({ kind }, w, h);
        const a = area(p);
        const b = area(offsetPath(p, d));
        if (!isOpenShape(normShape({ kind }))) assert.ok(d > 0 ? b > a : b < a, `${kind} ${w}×${h} ${d}: ${a} → ${b}`);
      }
});

test("a closed ring with one corner keeps its shape when fitted", () => {
  const drop = [[0, 0], ...Array.from({ length: 41 }, (_, i) => [60 + 30 * Math.cos(Math.PI * 0.7 - (i / 40) * Math.PI * 1.4), 30 * Math.sin(Math.PI * 0.7 - (i / 40) * Math.PI * 1.4)])];
  const out = booleanPaths("union", [{ path: { subpaths: [{ closed: true, nodes: drop.map(([x, y]) => ({ x, y, ix: null, iy: null, ox: null, oy: null })) }] } }], { fit: true })[0];
  near(area(out), ringArea(drop), ringArea(drop) * 0.03);
});

test("fitted curves stay near their points (no spikes from nearly parallel tangents)", () => {
  let s = 3;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 1500; k++) {
    const n = 8 + Math.floor(rnd() * 60);
    const rx = 20 + rnd() * 200;
    const ry = 5 + rnd() * 60;
    // staircase outlines like the ones Image Trace and Text to Outlines fit
    const pts = Array.from({ length: n }, (_, i) => [Math.round(rx * Math.cos((i / n) * Math.PI * 2) + rnd() * 1.2), Math.round(ry * Math.sin((i / n) * Math.PI * 2) + rnd() * 1.2)]);
    const b = pathBBox({ subpaths: [fitSubpath(pts, { closed: true, tolerance: 0.7, cornerAngle: 40 })] });
    assert.ok(Math.max(-rx - b.x, -ry - b.y, b.x + b.w - rx, b.y + b.h - ry) < 6, `run ${k}`);
  }
});
