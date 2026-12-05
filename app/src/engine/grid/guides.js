// Angled guides of the shared grid engine (docs/grids.md): a guide { x, y, angle } is a line through x, y at `angle`
// degrees, counter-clockwise on screen. Small and pure so the start-up code (canvas view, snapping) can use it without
// loading the grid types of engine/grid/grid.js, which re-exports everything here. Tests: tests/core/grid-engine.test.js.
//
//   normalizeGuide(g) → { x, y, angle in [0, 180) }
//   guideAt(guides, x, y, tol) → index of the nearest guide within tol, else -1
//   snapToGuides(guides, x, y, tol) → null | { x, y, d, kind: "guide" | "intersection", feature, index }
//   guideSegment(g, rect) → [x1, y1, x2, y2] covering the rect;  dragAngle(x0, y0, x1, y1, step?) → degrees in [0, 180)
//   betterSnap(a, b) → the better of two snap results (points beat lines, then the nearer one)

const D2R = Math.PI / 180;
const num = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** A guide { x, y, angle } with finite numbers and the angle in [0, 180). */
export function normalizeGuide(g) {
  let a = num(g?.angle, -1e6, 1e6, 45) % 180;
  if (a < 0) a += 180;
  return { x: num(g?.x, -1e7, 1e7, 0), y: num(g?.y, -1e7, 1e7, 0), angle: Math.round(a * 1000) / 1000 };
}

const dirX = (g) => Math.cos(g.angle * D2R);
const dirY = (g) => -Math.sin(g.angle * D2R);

/** Signed distance of a point from a guide line. */
function guideDist(g, x, y) {
  return (x - g.x) * -dirY(g) + (y - g.y) * dirX(g);
}

/** Index of the guide within `tol` of the point (the nearest), else -1. */
export function guideAt(guides, x, y, tol) {
  let best = -1;
  let bd = Infinity;
  (guides || []).forEach((g, i) => {
    const d = Math.abs(guideDist(g, x, y));
    if (d <= tol && d < bd) (bd = d), (best = i);
  });
  return best;
}

/** Snaps a point to the nearest angled guide, or to the crossing of two guides when both are within `tol`. */
export function snapToGuides(guides, x, y, tol) {
  if (!guides?.length || !(tol >= 0)) return null;
  let a = -1;
  let b = -1;
  let ad = Infinity;
  let bd = Infinity;
  for (let i = 0; i < guides.length; i++) {
    const d = Math.abs(guideDist(guides[i], x, y));
    if (d > tol) continue;
    if (d < ad) (b = a), (bd = ad), (a = i), (ad = d);
    else if (d < bd) (b = i), (bd = d);
  }
  if (a < 0) return null;
  const ga = guides[a];
  if (b >= 0) {
    const gb = guides[b];
    const ux = dirX(ga);
    const uy = dirY(ga);
    const vx = dirX(gb);
    const vy = dirY(gb);
    const den = ux * vy - uy * vx;
    if (Math.abs(den) > 1e-6) {
      const t = ((gb.x - ga.x) * vy - (gb.y - ga.y) * vx) / den;
      const px = ga.x + t * ux;
      const py = ga.y + t * uy;
      const d = Math.hypot(px - x, py - y);
      if (d <= tol) return { x: px, y: py, d, kind: "intersection", feature: { type: "point" }, index: a };
    }
  }
  const s = guideDist(ga, x, y);
  const px = x + s * dirY(ga);
  const py = y - s * dirX(ga);
  return { x: px, y: py, d: Math.abs(s), kind: "guide", feature: { type: "line", x: ga.x, y: ga.y, dx: dirX(ga), dy: dirY(ga) }, index: a };
}

/** The part of a guide line that crosses the world rect (padded), as [x1, y1, x2, y2]. */
export function guideSegment(g, rect) {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const R = Math.hypot(rect.w, rect.h) / 2 + 1;
  const ux = dirX(g);
  const uy = dirY(g);
  const t = (cx - g.x) * ux + (cy - g.y) * uy;
  const px = g.x + t * ux;
  const py = g.y + t * uy;
  return [px - R * ux, py - R * uy, px + R * ux, py + R * uy];
}

/** The angle (degrees in [0, 180), counter-clockwise on screen) of the line from (x0, y0) to (x1, y1); `step` rounds it. */
export function dragAngle(x0, y0, x1, y1, step = 0) {
  let a = Math.atan2(-(y1 - y0), x1 - x0) / D2R;
  if (step > 0) a = Math.round(a / step) * step;
  a %= 180;
  if (a < 0) a += 180;
  return Math.round(a * 1000) / 1000;
}

const isPoint = (s) => s.feature?.type === "point";

/** The better of two snap results (either may be null): points beat lines, then the nearer one wins. */
export function betterSnap(a, b) {
  if (!a || !b) return a || b;
  if (isPoint(a) !== isPoint(b)) return isPoint(a) ? a : b;
  return a.d <= b.d ? a : b;
}
