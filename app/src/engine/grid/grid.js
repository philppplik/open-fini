// The shared grid engine (docs/grids.md): square, rectangular, isometric, dimetric, free axonometric, triangular,
// hexagonal and polar grids plus angled guides, for every studio that draws on a 2D canvas (Vector, Pixel, Layout,
// Proto, Whiteboard) and as the model of World Studio's ground grid. Pure: no DOM, no app state; tests in
// tests/core/grid-engine.test.js.
//
// A grid spec is a plain object (saved in documents):
//   { type, size, sizeY?, subdivisions?, angleA?, angleB?, rotation?, originX?, originY?, spokes? }
//   type       square | rect | isometric | dimetric | axonometric | triangular | hex | polar
//   size       the major cell size in world units (square side, rect width, the vertical step of the axonometric
//              lattices, the edge of a triangle or hexagon, the ring spacing of a polar grid)
//   sizeY      the rect cell height
//   subdivisions  minor lines per major cell (lattices and polar rings; hexagons have none)
//   angleA/B   the axis angles from the horizontal in degrees: dimetric uses angleA for both axes, axonometric both
//   rotation   degrees, counter-clockwise on screen, around (originX, originY)
//   spokes     the number of polar spokes
// Lattice grids are line families { n (unit normal), s (spacing) }: line k is n · p = k s in grid-local coordinates.
// Every intersection of the first two families is a vertex (the third family of the axonometric lattices passes
// through all of them).
//
// Public API
//   GRID_TYPES, GRID_DEFAULTS
//   normalizeGrid(spec) → a copy with every field present and in range (unknown fields kept)
//   compileGrid(spec) → the precomputed form every other function also accepts (cheap; reuse it per frame)
//   snapToGrid(grid, x, y, tol) → null | { x, y, d, kind, feature }
//       kind: vertex | line | center | ring | spoke;  feature: { type: "point" } | { type: "line", x, y, dx, dy }
//       (a point and unit direction, world) | { type: "circle", cx, cy, r }; `tol` in world units (screen px / zoom)
//   gridGeometry(grid, rect, zoom, out?) → { major, minor, majorCircles, minorCircles, majorAlpha, minorAlpha }
//       segments [x1, y1, x2, y2, ...] and circles [cx, cy, r, ...] in world units covering `rect` (world); densities
//       below a few screen pixels are dropped and fade in above; pass the previous result as `out` to reuse arrays
//   isAxisAligned(grid) → true for an unrotated square or rect grid (the classic x/y snap lines)
//   Angled guides { x, y, angle } (a line through x, y at `angle` degrees, counter-clockwise on screen; engine/grid/
//   guides.js, re-exported here): normalizeGuide(g), snapToGuides(guides, x, y, tol) → null | { x, y, d, kind: "guide" | "intersection", feature,
//   index }, guideAt(guides, x, y, tol) → index | -1, guideSegment(g, rect) → [x1, y1, x2, y2],
//   dragAngle(x0, y0, x1, y1, step?) → degrees in [0, 180)
//   snapToFeatures(x, y, { grid, guides, tol }) → the closer of the grid and the angled guide snaps (vertices first)

import { betterSnap, snapToGuides } from "./guides.js";

export { normalizeGuide, guideAt, snapToGuides, guideSegment, dragAngle, betterSnap } from "./guides.js";
// the snap indicator for 2D canvases (core/snap.js ▸ drawSnapMark loads it with the engine)
export { drawSnapMark } from "./mark.js";

export const GRID_TYPES = Object.freeze(["square", "rect", "isometric", "dimetric", "axonometric", "triangular", "hex", "polar"]);
export const GRID_DEFAULTS = Object.freeze({ type: "square", size: 32, sizeY: 32, subdivisions: 4, angleA: 30, angleB: 30, rotation: 0, originX: 0, originY: 0, spokes: 12 });

const D2R = Math.PI / 180;
const SQRT3 = Math.sqrt(3);
const MAX_LINES = 4000;
const MIN_MAJOR_PX = 4;
const MIN_MINOR_PX = 5;
const FADE_PX = 6;

const num = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const int = (v, lo, hi, d) => Math.round(num(v, lo, hi, d));

/** A copy of `spec` with every grid field present and in range. */
export function normalizeGrid(spec) {
  const g = spec && typeof spec === "object" ? spec : {};
  const D = GRID_DEFAULTS;
  let rot = num(g.rotation, -1e6, 1e6, 0) % 360;
  if (rot < 0) rot += 360;
  return {
    ...g,
    type: GRID_TYPES.includes(g.type) ? g.type : D.type,
    size: num(g.size, 0.5, 1e5, D.size),
    sizeY: num(g.sizeY, 0.5, 1e5, num(g.size, 0.5, 1e5, D.sizeY)),
    subdivisions: int(g.subdivisions, 1, 64, D.subdivisions),
    angleA: num(g.angleA, 5, 85, D.angleA),
    angleB: num(g.angleB, 5, 85, D.angleB),
    rotation: rot,
    originX: num(g.originX, -1e7, 1e7, 0),
    originY: num(g.originY, -1e7, 1e7, 0),
    spokes: int(g.spokes, 1, 360, D.spokes),
  };
}

/** True for an unrotated square or rect grid: its lines are plain x and y positions. */
export function isAxisAligned(grid) {
  const g = grid?.compiled ? grid.spec : normalizeGrid(grid);
  return (g.type === "square" || g.type === "rect") && g.rotation === 0;
}

/** The precomputed form of a grid spec. */
export function compileGrid(spec) {
  if (spec?.compiled) return spec;
  const g = normalizeGrid(spec);
  const sub = g.type === "hex" ? 1 : g.subdivisions;
  let base = 0;
  let kind = "lattice";
  let families = null;
  let step = g.size / sub;
  if (g.type === "square") families = [fam(1, 0, step), fam(0, 1, step)];
  else if (g.type === "rect") families = [fam(1, 0, g.size / sub), fam(0, 1, g.sizeY / sub)];
  else if (g.type === "hex") kind = "hex";
  else if (g.type === "polar") kind = "polar";
  else {
    let a = 30;
    let b = 30;
    if (g.type === "dimetric") a = b = g.angleA;
    else if (g.type === "axonometric") (a = g.angleA), (b = g.angleB);
    else if (g.type === "triangular") base = 90;
    const ar = a * D2R;
    const br = b * D2R;
    // axis A rises to the right at angle a, axis B rises to the left at angle b, plus vertical lines through every
    // A ∩ B intersection (they fall on x = k · step / (tan a + tan b))
    families = [fam(Math.sin(ar), Math.cos(ar), step * Math.cos(ar)), fam(-Math.sin(br), Math.cos(br), step * Math.cos(br)), fam(1, 0, step / (Math.tan(ar) + Math.tan(br)))];
  }
  // screen rotation is counter-clockwise (y points down, so a positive angle turns towards -y)
  const th = -(g.rotation + base) * D2R;
  return { compiled: true, spec: g, kind, families, sub, step, size: g.size, spokes: g.spokes, ox: g.originX, oy: g.originY, cos: Math.cos(th), sin: Math.sin(th) };
}

function fam(nx, ny, s) {
  return { nx, ny, s };
}

// world ↔ grid-local
function toLocalX(c, x, y) {
  return c.cos * (x - c.ox) + c.sin * (y - c.oy);
}
function toLocalY(c, x, y) {
  return -c.sin * (x - c.ox) + c.cos * (y - c.oy);
}
const toWorldX = (c, lx, ly) => c.ox + c.cos * lx - c.sin * ly;
const toWorldY = (c, lx, ly) => c.oy + c.sin * lx + c.cos * ly;

function result(c, lx, ly, d, kind, feature) {
  return { x: toWorldX(c, lx, ly), y: toWorldY(c, lx, ly), d, kind, feature };
}
function lineFeature(c, lx, ly, ux, uy) {
  return { type: "line", x: toWorldX(c, lx, ly), y: toWorldY(c, lx, ly), dx: c.cos * ux - c.sin * uy, dy: c.sin * ux + c.cos * uy };
}

/** Snaps a world point to the nearest grid vertex (within `tol`), else the nearest grid line (within `tol`). */
export function snapToGrid(grid, x, y, tol) {
  const c = compileGrid(grid);
  if (!(tol >= 0)) return null;
  const lx = toLocalX(c, x, y);
  const ly = toLocalY(c, x, y);
  if (c.kind === "hex") return snapHex(c, lx, ly, tol);
  if (c.kind === "polar") return snapPolar(c, lx, ly, tol);
  const F = c.families;
  // the nearest vertex: intersections of the first two families around the point
  const f0 = F[0];
  const f1 = F[1];
  const t0 = (f0.nx * lx + f0.ny * ly) / f0.s;
  const t1 = (f1.nx * lx + f1.ny * ly) / f1.s;
  const det = f0.nx * f1.ny - f0.ny * f1.nx;
  let vd = Infinity;
  let vx = 0;
  let vy = 0;
  const i0 = Math.round(t0);
  const j0 = Math.round(t1);
  for (let i = i0 - 1; i <= i0 + 1; i++) {
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      const a = i * f0.s;
      const b = j * f1.s;
      const px = (a * f1.ny - b * f0.ny) / det;
      const py = (f0.nx * b - f1.nx * a) / det;
      const d = Math.hypot(px - lx, py - ly);
      if (d < vd) (vd = d), (vx = px), (vy = py);
    }
  }
  if (vd <= tol) return result(c, vx, vy, vd, "vertex", { type: "point" });
  // the nearest line
  let best = null;
  let bd = Infinity;
  for (const f of F) {
    const t = (f.nx * lx + f.ny * ly) / f.s;
    const d = Math.abs(t - Math.round(t)) * f.s;
    if (d < bd) (bd = d), (best = f);
  }
  if (!best || bd > tol) return null;
  const off = ((best.nx * lx + best.ny * ly) / best.s - Math.round((best.nx * lx + best.ny * ly) / best.s)) * best.s;
  const px = lx - off * best.nx;
  const py = ly - off * best.ny;
  return result(c, px, py, bd, "line", lineFeature(c, px, py, -best.ny, best.nx));
}

// pointy-top hexagons of edge R: axial (q, r) → center (R√3 (q + r/2), 1.5 R r)
function hexRound(c, lx, ly) {
  const R = c.size;
  const qf = ((SQRT3 / 3) * lx - ly / 3) / R;
  const rf = ((2 / 3) * ly) / R;
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { cx: R * SQRT3 * (q + r / 2), cy: 1.5 * R * r };
}
const HEX_CX = [];
const HEX_CY = [];
for (let i = 0; i < 6; i++) HEX_CX.push(Math.cos((60 * i - 30) * D2R)), HEX_CY.push(Math.sin((60 * i - 30) * D2R));

function snapHex(c, lx, ly, tol) {
  const R = c.size;
  const { cx, cy } = hexRound(c, lx, ly);
  let vd = Math.hypot(lx - cx, ly - cy);
  let vx = cx;
  let vy = cy;
  let kind = "center";
  for (let i = 0; i < 6; i++) {
    const px = cx + R * HEX_CX[i];
    const py = cy + R * HEX_CY[i];
    const d = Math.hypot(px - lx, py - ly);
    if (d < vd) (vd = d), (vx = px), (vy = py), (kind = "vertex");
  }
  if (vd <= tol) return result(c, vx, vy, vd, kind, { type: "point" });
  // the nearest edge of the hexagon that contains the point
  let bd = Infinity;
  let bx = 0;
  let by = 0;
  let ux = 0;
  let uy = 0;
  for (let i = 0; i < 6; i++) {
    const ax = cx + R * HEX_CX[i];
    const ay = cy + R * HEX_CY[i];
    const ex = cx + R * HEX_CX[(i + 1) % 6] - ax;
    const ey = cy + R * HEX_CY[(i + 1) % 6] - ay;
    const t = Math.max(0, Math.min(1, ((lx - ax) * ex + (ly - ay) * ey) / (R * R)));
    const px = ax + t * ex;
    const py = ay + t * ey;
    const d = Math.hypot(px - lx, py - ly);
    if (d < bd) (bd = d), (bx = px), (by = py), (ux = ex / R), (uy = ey / R);
  }
  if (bd > tol) return null;
  return result(c, bx, by, bd, "line", lineFeature(c, bx, by, ux, uy));
}

function snapPolar(c, lx, ly, tol) {
  const step = c.step;
  const r = Math.hypot(lx, ly);
  const da = (2 * Math.PI) / c.spokes;
  const th = Math.atan2(ly, lx);
  const m = Math.round(th / da);
  const phi = m * da;
  const cs = Math.cos(phi);
  const sn = Math.sin(phi);
  const k = Math.round(r / step);
  // vertices: the center and ring × spoke intersections
  const vx = k * step * cs;
  const vy = k * step * sn;
  const vd = Math.hypot(vx - lx, vy - ly);
  if (vd <= tol) return result(c, vx, vy, vd, k === 0 ? "center" : "vertex", { type: "point" });
  const ringD = k > 0 ? Math.abs(r - k * step) : Infinity;
  const along = lx * cs + ly * sn;
  const spokeD = along >= 0 ? Math.abs(-lx * sn + ly * cs) : r;
  if (ringD <= spokeD && ringD <= tol && r > 0) {
    const px = (lx / r) * k * step;
    const py = (ly / r) * k * step;
    return { ...result(c, px, py, ringD, "ring", null), feature: { type: "circle", cx: c.ox, cy: c.oy, r: k * step } };
  }
  if (spokeD <= tol) {
    const t = Math.max(0, along);
    return result(c, t * cs, t * sn, spokeD, "spoke", lineFeature(c, 0, 0, cs, sn));
  }
  return null;
}

const fade = (px, min) => Math.max(0, Math.min(1, (px - min) / FADE_PX));

/** Lines and circles of the grid covering the world rect `rect` at `zoom` (screen px per world unit). */
export function gridGeometry(grid, rect, zoom, out) {
  const c = compileGrid(grid);
  out ||= { major: [], minor: [], majorCircles: [], minorCircles: [], majorAlpha: 0, minorAlpha: 0 };
  out.major.length = out.minor.length = out.majorCircles.length = out.minorCircles.length = 0;
  out.majorAlpha = out.minorAlpha = 0;
  if (!rect || !(rect.w > 0) || !(rect.h > 0) || !(zoom > 0)) return out;
  // the rect's bounds in grid-local coordinates
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < 4; i++) {
    const wx = rect.x + (i & 1 ? rect.w : 0);
    const wy = rect.y + (i & 2 ? rect.h : 0);
    const lx = toLocalX(c, wx, wy);
    const ly = toLocalY(c, wx, wy);
    if (lx < x0) x0 = lx;
    if (lx > x1) x1 = lx;
    if (ly < y0) y0 = ly;
    if (ly > y1) y1 = ly;
  }
  if (c.kind === "hex") hexGeometry(c, x0, y0, x1, y1, zoom, out);
  else if (c.kind === "polar") polarGeometry(c, x0, y0, x1, y1, zoom, out);
  else latticeGeometry(c, x0, y0, x1, y1, zoom, out);
  return out;
}

function pushSeg(c, arr, ax, ay, bx, by) {
  arr.push(toWorldX(c, ax, ay), toWorldY(c, ax, ay), toWorldX(c, bx, by), toWorldY(c, bx, by));
}

function latticeGeometry(c, x0, y0, x1, y1, zoom, out) {
  const sub = c.sub;
  let minS = Infinity;
  for (const f of c.families) minS = Math.min(minS, f.s);
  const majorPx = minS * sub * zoom;
  const minorPx = minS * zoom;
  if (majorPx < MIN_MAJOR_PX) return;
  out.majorAlpha = fade(majorPx, MIN_MAJOR_PX);
  const withMinor = sub > 1 && minorPx >= MIN_MINOR_PX;
  out.minorAlpha = withMinor ? fade(minorPx, MIN_MINOR_PX) : 0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const R = Math.hypot(x1 - x0, y1 - y0) / 2 + 1;
  let lines = 0;
  for (const f of c.families) {
    // the projections of the rect's corners onto the normal give the visible line indexes
    const pa = f.nx * x0 + f.ny * y0;
    const pb = f.nx * x1 + f.ny * y0;
    const pc = f.nx * x0 + f.ny * y1;
    const pd = f.nx * x1 + f.ny * y1;
    const kmin = Math.ceil(Math.min(pa, pb, pc, pd) / f.s);
    const kmax = Math.floor(Math.max(pa, pb, pc, pd) / f.s);
    const nC = f.nx * cx + f.ny * cy;
    const ux = -f.ny;
    const uy = f.nx;
    for (let k = kmin; k <= kmax; k++) {
      const major = k % sub === 0;
      if (!major && !withMinor) continue;
      if (++lines > MAX_LINES) return;
      const o = k * f.s - nC;
      const px = cx + o * f.nx;
      const py = cy + o * f.ny;
      pushSeg(c, major ? out.major : out.minor, px - R * ux, py - R * uy, px + R * ux, py + R * uy);
    }
  }
}

function hexGeometry(c, x0, y0, x1, y1, zoom, out) {
  const R = c.size;
  const px = R * zoom;
  if (px < MIN_MAJOR_PX) return;
  out.majorAlpha = fade(px, MIN_MAJOR_PX);
  const rMin = Math.floor(y0 / (1.5 * R)) - 1;
  const rMax = Math.ceil(y1 / (1.5 * R)) + 1;
  let cells = 0;
  for (let r = rMin; r <= rMax; r++) {
    const qMin = Math.floor(x0 / (R * SQRT3) - r / 2) - 1;
    const qMax = Math.ceil(x1 / (R * SQRT3) - r / 2) + 1;
    for (let q = qMin; q <= qMax; q++) {
      if (++cells > MAX_LINES) return;
      const cx = R * SQRT3 * (q + r / 2);
      const cy = 1.5 * R * r;
      // three edges per cell (right, lower right, lower left); the neighbors draw the other three
      for (let i = 0; i < 3; i++) pushSeg(c, out.major, cx + R * HEX_CX[i], cy + R * HEX_CY[i], cx + R * HEX_CX[i + 1], cy + R * HEX_CY[i + 1]);
    }
  }
}

function polarGeometry(c, x0, y0, x1, y1, zoom, out) {
  const sub = c.sub;
  const step = c.step;
  const majorPx = step * sub * zoom;
  if (majorPx < MIN_MAJOR_PX) return;
  out.majorAlpha = fade(majorPx, MIN_MAJOR_PX);
  const withMinor = sub > 1 && step * zoom >= MIN_MINOR_PX;
  out.minorAlpha = withMinor ? fade(step * zoom, MIN_MINOR_PX) : 0;
  const inside = x0 <= 0 && x1 >= 0 && y0 <= 0 && y1 >= 0;
  const nx = Math.max(x0, Math.min(0, x1));
  const ny = Math.max(y0, Math.min(0, y1));
  const rMin = inside ? 0 : Math.hypot(nx, ny);
  const rMax = Math.max(Math.hypot(x0, y0), Math.hypot(x1, y0), Math.hypot(x0, y1), Math.hypot(x1, y1));
  let n = 0;
  for (let k = Math.max(1, Math.ceil(rMin / step)); k * step <= rMax; k++) {
    const major = k % sub === 0;
    if (!major && !withMinor) continue;
    if (++n > MAX_LINES) break;
    (major ? out.majorCircles : out.minorCircles).push(c.ox, c.oy, k * step);
  }
  // spokes from the center (or the visible ring) outwards; skipped where they would crowd under a few pixels
  const da = (2 * Math.PI) / c.spokes;
  if (rMax * da * zoom < MIN_MAJOR_PX * 2) return;
  for (let m = 0; m < c.spokes; m++) {
    const cs = Math.cos(m * da);
    const sn = Math.sin(m * da);
    pushSeg(c, out.major, rMin * cs, rMin * sn, rMax * cs, rMax * sn);
  }
}

/** The better of the grid snap and the angled guide snap: points beat lines, then the nearer one wins. */
export function snapToFeatures(x, y, { grid = null, guides = null, tol = 0 } = {}) {
  return betterSnap(grid ? snapToGrid(grid, x, y, tol) : null, guides?.length ? snapToGuides(guides, x, y, tol) : null);
}

