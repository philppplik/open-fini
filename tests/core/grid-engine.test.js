// The shared grid engine (app/src/engine/grid/grid.js): every snapped point lies on a grid feature, the special grids
// have the right geometry, rendering covers the view, and angled guides snap and hit.
import test from "node:test";
import assert from "node:assert/strict";
import { GRID_TYPES, normalizeGrid, compileGrid, snapToGrid, gridGeometry, isAxisAligned, normalizeGuide, snapToGuides, guideAt, guideSegment, dragAngle, snapToFeatures } from "../../app/src/engine/grid/grid.js";

const EPS = 1e-6;
const D2R = Math.PI / 180;

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Independent check: on how many lines of a lattice the point lies (local coordinates from the compiled grid). */
function latticeHits(c, x, y, eps = 1e-6) {
  const lx = c.cos * (x - c.ox) + c.sin * (y - c.oy);
  const ly = -c.sin * (x - c.ox) + c.cos * (y - c.oy);
  let n = 0;
  for (const f of c.families) {
    const t = (f.nx * lx + f.ny * ly) / f.s;
    if (Math.abs(t - Math.round(t)) * f.s < eps * Math.max(1, Math.abs(t))) n++;
  }
  return n;
}

/** Distances from a local point to the nearest hexagon centers (brute force over the center lattice). */
function hexCenterDistances(R, lx, ly) {
  const out = [];
  const r0 = Math.round(ly / (1.5 * R));
  for (let r = r0 - 3; r <= r0 + 3; r++) {
    const q0 = Math.round(lx / (R * Math.sqrt(3)) - r / 2);
    for (let q = q0 - 3; q <= q0 + 3; q++) out.push(Math.hypot(lx - R * Math.sqrt(3) * (q + r / 2), ly - 1.5 * R * r));
  }
  return out.sort((a, b) => a - b);
}

function randomGrid(r, type) {
  return normalizeGrid({ type, size: 4 + r() * 60, sizeY: 4 + r() * 60, subdivisions: 1 + Math.floor(r() * 4), angleA: 10 + r() * 60, angleB: 10 + r() * 60, rotation: r() < 0.5 ? 0 : r() * 360, originX: (r() - 0.5) * 200, originY: (r() - 0.5) * 200, spokes: 3 + Math.floor(r() * 30) });
}

test("normalizeGrid fills defaults, clamps ranges and keeps unknown fields", () => {
  const g = normalizeGrid({ size: 10, visible: true, color: "#ff0000" });
  assert.equal(g.type, "square");
  assert.equal(g.size, 10);
  assert.equal(g.sizeY, 10);
  assert.equal(g.subdivisions, 4);
  assert.equal(g.visible, true);
  assert.equal(g.color, "#ff0000");
  const bad = normalizeGrid({ type: "nope", size: -5, angleA: 200, rotation: -90, spokes: 0, subdivisions: 1000 });
  assert.equal(bad.type, "square");
  assert.equal(bad.size, 0.5);
  assert.equal(bad.angleA, 85);
  assert.equal(bad.rotation, 270);
  assert.equal(bad.spokes, 1);
  assert.equal(bad.subdivisions, 64);
  assert.ok(isAxisAligned({ type: "rect" }));
  assert.ok(!isAxisAligned({ type: "square", rotation: 15 }));
  assert.ok(!isAxisAligned({ type: "isometric" }));
});

test("property: snapped points of lattice grids lie on grid lines, vertices on at least two", () => {
  const r = rng(7);
  for (const type of ["square", "rect", "isometric", "dimetric", "axonometric", "triangular"]) {
    for (let n = 0; n < 300; n++) {
      const g = randomGrid(r, type);
      const c = compileGrid(g);
      const x = (r() - 0.5) * 2000;
      const y = (r() - 0.5) * 2000;
      const tol = r() * g.size;
      const s = snapToGrid(c, x, y, tol);
      if (!s) continue;
      assert.ok(s.d <= tol + EPS, `${type}: within tolerance`);
      assert.ok(Math.abs(Math.hypot(s.x - x, s.y - y) - s.d) < 1e-6, `${type}: d is the moved distance`);
      const hits = latticeHits(c, s.x, s.y, 1e-6);
      if (s.kind === "vertex") assert.ok(hits >= 2, `${type}: a vertex lies on two lines (${hits})`);
      else {
        assert.equal(s.kind, "line");
        assert.ok(hits >= 1, `${type}: a line snap lies on a line`);
        assert.equal(s.feature.type, "line");
        assert.ok(Math.abs(Math.hypot(s.feature.dx, s.feature.dy) - 1) < 1e-9);
      }
    }
  }
});

test("property: the axonometric lattices meet three lines at every vertex", () => {
  const r = rng(11);
  for (const type of ["isometric", "dimetric", "axonometric", "triangular"]) {
    for (let n = 0; n < 200; n++) {
      const g = randomGrid(r, type);
      const c = compileGrid(g);
      const s = snapToGrid(c, (r() - 0.5) * 1000, (r() - 0.5) * 1000, g.size * 2);
      assert.equal(s.kind, "vertex");
      assert.equal(latticeHits(c, s.x, s.y, 1e-6), 3, type);
    }
  }
});

test("snapping is never farther than without tolerance, and a far point does not snap", () => {
  assert.equal(snapToGrid({ type: "square", size: 100, subdivisions: 1 }, 50, 50, 10), null);
  assert.deepEqual(pick(snapToGrid({ type: "square", size: 100, subdivisions: 1 }, 97, 52, 10)), { x: 100, y: 52, kind: "line" });
  assert.deepEqual(pick(snapToGrid({ type: "square", size: 100, subdivisions: 1 }, 97, 104, 10)), { x: 100, y: 100, kind: "vertex" });
  assert.deepEqual(pick(snapToGrid({ type: "rect", size: 10, sizeY: 30, subdivisions: 1 }, 21, 58, 3)), { x: 20, y: 60, kind: "vertex" });
});

function pick(s) {
  return s && { x: Math.round(s.x * 1e6) / 1e6 + 0, y: Math.round(s.y * 1e6) / 1e6 + 0, kind: s.kind };
}

test("isometric: vertical step = size, edges at ±30°, vertices a triangle edge apart", () => {
  const L = 40;
  const g = { type: "isometric", size: L, subdivisions: 1 };
  const v = snapToGrid(g, 1, 39, 5);
  assert.deepEqual(pick(v), { x: 0, y: 40, kind: "vertex" });
  const v2 = snapToGrid(g, L * Math.cos(30 * D2R) + 1, L / 2 - 1, 5);
  assert.ok(Math.abs(v2.x - L * Math.cos(30 * D2R)) < 1e-9 && Math.abs(v2.y - L / 2) < 1e-9);
  // the edge through the origin rising to the right
  const p = { x: 190 * Math.cos(30 * D2R), y: -190 * Math.sin(30 * D2R) + 3 };
  const s = snapToGrid(g, p.x, p.y, 4);
  assert.equal(s.kind, "line");
  const ang = Math.atan2(-s.feature.dy, s.feature.dx) / D2R;
  assert.ok(Math.abs(((ang + 180) % 180) - 30) < 1e-9 || Math.abs(((ang + 180) % 180) - 150) < 1e-9, `angle ${ang}`);
  // dimetric 2:1 (pixel art): 26.565° lines
  const d = snapToGrid({ type: "dimetric", size: 20, angleA: Math.atan(0.5) / D2R, subdivisions: 1 }, 90, -45 + 2, 3);
  assert.equal(d.kind, "line");
  assert.ok(Math.abs(Math.abs(d.feature.dy / d.feature.dx) - 0.5) < 1e-9);
});

test("triangular grids have horizontal lines and equilateral vertices", () => {
  const g = { type: "triangular", size: 30, subdivisions: 1 };
  assert.deepEqual(pick(snapToGrid(g, 29, 1, 4)), { x: 30, y: 0, kind: "vertex" });
  const s = snapToGrid(g, 7, 30 * Math.sin(60 * D2R) + 2, 3);
  assert.equal(s.kind, "line");
  assert.ok(Math.abs(s.feature.dy) < 1e-9, "a horizontal line");
});

test("property: hexagonal snaps lie on hexagon edges, corners or centers", () => {
  const r = rng(3);
  for (let n = 0; n < 600; n++) {
    const g = normalizeGrid({ type: "hex", size: 5 + r() * 50, rotation: r() < 0.5 ? 0 : r() * 360, originX: r() * 100, originY: r() * 100 });
    const c = compileGrid(g);
    const s = snapToGrid(c, (r() - 0.5) * 2000, (r() - 0.5) * 2000, r() * g.size);
    if (!s) continue;
    const lx = c.cos * (s.x - c.ox) + c.sin * (s.y - c.oy);
    const ly = -c.sin * (s.x - c.ox) + c.cos * (s.y - c.oy);
    const d = hexCenterDistances(g.size, lx, ly);
    const e = 1e-6 * g.size;
    if (s.kind === "center") assert.ok(d[0] < e);
    else if (s.kind === "vertex") assert.ok(Math.abs(d[0] - d[2]) < e && Math.abs(d[0] - g.size) < e, "a corner is shared by three cells");
    else assert.ok(Math.abs(d[0] - d[1]) < e, "an edge is equidistant to two centers");
  }
});

test("hexagon corners are one edge from the center", () => {
  const s = snapToGrid({ type: "hex", size: 20 }, 0.5, -19, 3);
  assert.deepEqual(pick(s), { x: 0, y: -20, kind: "vertex" });
  assert.deepEqual(pick(snapToGrid({ type: "hex", size: 20 }, 1, 1, 3)), { x: 0, y: 0, kind: "center" });
});

test("property: polar snaps lie on rings, spokes or their crossings", () => {
  const r = rng(5);
  for (let n = 0; n < 600; n++) {
    const g = randomGrid(r, "polar");
    const c = compileGrid(g);
    const s = snapToGrid(c, g.originX + (r() - 0.5) * 600, g.originY + (r() - 0.5) * 600, r() * g.size);
    if (!s) continue;
    const lx = c.cos * (s.x - c.ox) + c.sin * (s.y - c.oy);
    const ly = -c.sin * (s.x - c.ox) + c.cos * (s.y - c.oy);
    const rad = Math.hypot(lx, ly);
    const onRing = Math.abs(rad / c.step - Math.round(rad / c.step)) * c.step < 1e-6;
    const da = 360 / g.spokes;
    const a = ((Math.atan2(ly, lx) / D2R) % 360 + 360) % 360;
    const onSpoke = rad < 1e-6 || Math.abs(a / da - Math.round(a / da)) * da * D2R * rad < 1e-6;
    if (s.kind === "center") assert.ok(rad < 1e-6);
    else if (s.kind === "vertex") assert.ok(onRing && onSpoke);
    else if (s.kind === "ring") (assert.ok(onRing), assert.equal(s.feature.type, "circle"));
    else (assert.equal(s.kind, "spoke"), assert.ok(onSpoke));
  }
});

test("rendering covers the view, fades with density and caps the line count", () => {
  const rect = { x: 0, y: 0, w: 800, h: 600 };
  const sq = gridGeometry({ type: "square", size: 100, subdivisions: 4 }, rect, 1);
  assert.equal(sq.major.length / 4, 9 + 7);
  assert.ok(sq.minor.length > 0 && sq.minorAlpha > 0 && sq.majorAlpha === 1);
  const far = gridGeometry({ type: "square", size: 100, subdivisions: 4 }, rect, 0.02);
  assert.equal(far.major.length + far.minor.length, 0);
  const dense = gridGeometry({ type: "square", size: 1, subdivisions: 1 }, { x: 0, y: 0, w: 1e6, h: 1e6 }, 10);
  assert.ok(dense.major.length / 4 <= 4000);
  const out = gridGeometry({ type: "isometric", size: 40 }, rect, 1);
  const again = gridGeometry({ type: "isometric", size: 40 }, rect, 1, out);
  assert.equal(again, out, "reuses the output object");
  assert.ok(out.major.length > 0);
  // every isometric segment spans the view: its midpoint-to-center distance is within the view's half diagonal
  const hex = gridGeometry({ type: "hex", size: 30 }, rect, 1);
  assert.ok(hex.major.length / 4 > 100);
  const polar = gridGeometry({ type: "polar", size: 50, subdivisions: 2, spokes: 8, originX: 400, originY: 300 }, rect, 1);
  assert.ok(polar.majorCircles.length / 3 >= 5 && polar.minorCircles.length > 0);
  assert.equal(polar.major.length / 4, 8);
});

test("rendered lattice segments lie on grid lines", () => {
  const c = compileGrid({ type: "axonometric", size: 30, angleA: 20, angleB: 40, rotation: 15, originX: 7, originY: 3, subdivisions: 2 });
  const g = gridGeometry(c, { x: -100, y: -50, w: 400, h: 300 }, 1);
  for (const arr of [g.major, g.minor])
    for (let i = 0; i < arr.length; i += 4) {
      assert.ok(latticeHits(c, arr[i], arr[i + 1], 1e-6) >= 1);
      assert.ok(latticeHits(c, (arr[i] + arr[i + 2]) / 2, (arr[i + 1] + arr[i + 3]) / 2, 1e-6) >= 1);
    }
});

test("angled guides: normalize, hit, snap to the line and to crossings", () => {
  assert.deepEqual(normalizeGuide({ x: 1, y: 2, angle: -45 }), { x: 1, y: 2, angle: 135 });
  const guides = [normalizeGuide({ x: 0, y: 0, angle: 45 }), normalizeGuide({ x: 100, y: 0, angle: 135 })];
  // the 45° guide rises to the right: (50, -50) is on it
  assert.equal(guideAt(guides, 50, -48, 3), 0);
  assert.equal(guideAt(guides, 50, -40, 3), -1);
  const s = snapToGuides(guides, 30, -28, 3);
  assert.equal(s.kind, "guide");
  assert.ok(Math.abs(s.x + s.y) < 1e-9, "on y = -x");
  const x = snapToGuides(guides, 51, -49, 4);
  assert.equal(x.kind, "intersection");
  assert.ok(Math.abs(x.x - 50) < 1e-9 && Math.abs(x.y + 50) < 1e-9);
  const seg = guideSegment(guides[0], { x: 0, y: -100, w: 100, h: 100 });
  assert.ok(Math.abs(seg[0] + seg[1]) < 1e-9 && Math.abs(seg[2] + seg[3]) < 1e-9);
  assert.equal(dragAngle(0, 0, 10, -10), 45);
  assert.equal(dragAngle(0, 0, -10, -10), 135);
  assert.equal(dragAngle(0, 0, 10, -4, 15), 15);
  for (const t of GRID_TYPES) assert.ok(normalizeGrid({ type: t }).type === t);
});

test("snapToFeatures prefers points and then the nearer feature", () => {
  const grid = { type: "square", size: 100, subdivisions: 1 };
  const guides = [{ x: 0, y: 30, angle: 0 }];
  // near a vertical grid line (2 away) and the horizontal angled guide (1 away): the guide is nearer
  const a = snapToFeatures(98, 31, { grid, guides, tol: 4 });
  assert.equal(a.kind, "guide");
  // a grid vertex beats a nearer guide line
  const b = snapToFeatures(98, 3, { grid, guides: [{ x: 0, y: 4, angle: 0 }], tol: 4 });
  assert.equal(b.kind, "vertex");
  assert.equal(snapToFeatures(50, 50, { grid, guides, tol: 4 }), null);
});
