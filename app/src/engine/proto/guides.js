// Rulers, guides and layout grids of the Proto Studio (docs/proto-studio.md ▸ Rulers, guides and layout grids). Pure:
// no DOM; tests in tests/proto/guides.test.js. Guides and layout grids are editor aids stored in the model (so undo
// and collaboration carry them); they have no CSS meaning and are never exported.
//
//   Guides: page.guides [{ axis, at }] in world units; frame.guides [{ axis, at }] relative to the frame's top-left.
//   axis "x" is a vertical line at x = at, axis "y" a horizontal one.
//   Layout grids: frame.grids [{ type: "columns"|"rows"|"grid", count, size, gutter, margin, align, color, visible }]
//     columns/rows: `count` tracks; align stretch fills the frame minus `margin` on both sides; start/center/end place
//     tracks of width `size` from the start (offset by `margin`), centered, or from the end. grid: squares of `size`.
//
// Public API
//   DEFAULT_GRIDS                                   the starting values of a new layout grid per type
//   gridRects(grid, box) → [{ x, y, w, h }]         the column or row bands (world units); [] for a square grid
//   gridLines(grid, box, max?) → { xs, ys }         the lines of a square grid
//   gridSnap(grids, box) → { xs, ys }               snap positions: band edges and square grid lines
//   worldGuides(model, pageId, boxOf) → [{ axis, at, owner, index, from?, to? }]   page guides and the guides of the
//                                                   page's top-level frames in world units (from/to: the frame's span)
//   guideAt(guides, wx, wy, tol) → guide | null     the guide under a point
//   guideOp(model, { owner, pageId, index?, guide? }) → op   add, move (index + guide) or remove (index, guide null)
//   rulerStep(zoom, minPx?) → world units between labeled ticks;  rulerTicks(from, to, zoom) → { step, minor, ticks }
//   gridSpec(grid, box) → the engine/grid/grid.js spec of a "grid" layout grid (kind: square, isometric, dimetric,
//                         axonometric, triangular, hex or polar; anchored at the frame's top-left, polar at its center)
//   gridSnapPoint(grids, box, x, y, tol) → the nearest vertex or line of the frame's angled grids (null: none in tol)
//   Angled guides { axis: "a", x, y, angle } (a line through x, y; frame guides relative to the frame) come out of
//   worldGuides with x, y in world units; guideAt measures the distance to the line.
import { field } from "./schema.js";
import { snapToGrid } from "../grid/grid.js";

const isAngledGrid = (g) => g?.type === "grid" && g.kind && g.kind !== "square";

/** The grid engine spec of a "grid" layout grid in `box`. */
export function gridSpec(g, box) {
  const polar = g.kind === "polar";
  return { type: g.kind || "square", size: num(g.size, 8), angleA: g.angleA, angleB: g.angleB, spokes: g.spokes, subdivisions: 1, originX: box.x + (polar ? box.w / 2 : 0), originY: box.y + (polar ? box.h / 2 : 0) };
}

/** Snaps a world point to the angled (non-square) visible grids of a frame. */
export function gridSnapPoint(grids, box, x, y, tol) {
  let best = null;
  for (const g of grids || []) {
    if (!isAngledGrid(g) || g.visible === false || !(num(g.size, 0) >= 1)) continue;
    const s = snapToGrid(gridSpec(g, box), x, y, tol);
    const rank = (r) => (r.feature?.type === "point" ? 0 : 1);
    if (s && (!best || rank(s) < rank(best) || (rank(s) === rank(best) && s.d < best.d))) best = s;
  }
  return best;
}

export const DEFAULT_GRIDS = Object.freeze({
  columns: Object.freeze({ type: "columns", count: 12, gutter: 24, margin: 80, align: "stretch", color: "#ff3b3b1a", visible: true }),
  rows: Object.freeze({ type: "rows", count: 6, gutter: 16, margin: 0, align: "stretch", color: "#3b82f61a", visible: true }),
  grid: Object.freeze({ type: "grid", size: 8, color: "#ff3b3b1f", visible: true }),
});

const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** The bands of a columns or rows grid inside `box` (world units). */
export function gridRects(g, box) {
  if (!g || g.type === "grid" || !box) return [];
  const cols = g.type === "columns";
  const len = cols ? box.w : box.h;
  const start = cols ? box.x : box.y;
  const count = Math.max(1, Math.min(128, Math.round(num(g.count, 1))));
  const gutter = Math.max(0, num(g.gutter, 0));
  const margin = Math.max(0, num(g.margin, 0));
  const align = g.align || "stretch";
  let size;
  let first;
  if (align === "stretch") {
    size = (len - 2 * margin - gutter * (count - 1)) / count;
    first = start + margin;
  } else {
    size = Math.max(0, num(g.size, 64));
    const total = size * count + gutter * (count - 1);
    first = align === "start" ? start + margin : align === "end" ? start + len - margin - total : start + (len - total) / 2;
  }
  if (!(size > 0)) return [];
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = first + i * (size + gutter);
    out.push(cols ? { x: a, y: box.y, w: size, h: box.h } : { x: box.x, y: a, w: box.w, h: size });
  }
  return out;
}

/** The lines of a square grid inside `box` (at most `max` per axis; none when they would be denser). */
export function gridLines(g, box, max = 2000) {
  const size = num(g?.size, 0);
  if (!g || g.type !== "grid" || isAngledGrid(g) || !(size >= 1) || !box) return { xs: [], ys: [] };
  if (box.w / size > max || box.h / size > max) return { xs: [], ys: [] };
  const xs = [];
  const ys = [];
  for (let v = size; v < box.w; v += size) xs.push(box.x + v);
  for (let v = size; v < box.h; v += size) ys.push(box.y + v);
  return { xs, ys };
}

/** Snap positions of a frame's visible layout grids. */
export function gridSnap(grids, box) {
  const xs = [];
  const ys = [];
  for (const g of grids || []) {
    if (!g || g.visible === false) continue;
    if (g.type === "grid") {
      const l = gridLines(g, box, 400);
      xs.push(...l.xs);
      ys.push(...l.ys);
      continue;
    }
    for (const r of gridRects(g, box)) {
      if (g.type === "columns") xs.push(r.x, r.x + r.w);
      else ys.push(r.y, r.y + r.h);
    }
  }
  return { xs, ys };
}

/**
 * Guides of a page in world units: the page's own (owner = page id) and those of its top-level frames (owner = the
 * frame id, positioned by `boxOf(id)` → world box or null).
 */
export function worldGuides(model, pageId, boxOf) {
  const out = [];
  const page = model?.pages?.[pageId];
  (Array.isArray(page?.guides) ? page.guides : []).forEach((g, index) => out.push(g.axis === "a" ? { axis: "a", x: g.x, y: g.y, angle: g.angle, owner: pageId, index, page: true } : { axis: g.axis, at: g.at, owner: pageId, index, page: true }));
  for (const n of Object.values(model?.nodes || {})) {
    if (n.page !== pageId || n.parent != null) continue;
    const list = field(n, "guides");
    if (!Array.isArray(list) || !list.length) continue;
    const b = boxOf(n.id);
    if (!b) continue;
    list.forEach((g, index) => {
      if (g.axis === "a") out.push({ axis: "a", x: b.x + g.x, y: b.y + g.y, angle: g.angle, owner: n.id, index });
      else if (g.axis === "x") out.push({ axis: "x", at: b.x + g.at, owner: n.id, index, from: b.y, to: b.y + b.h });
      else out.push({ axis: "y", at: b.y + g.at, owner: n.id, index, from: b.x, to: b.x + b.w });
    });
  }
  return out;
}

/** The guide nearest to a world point within `tol` world units (frame guides only inside their frame's span). */
export function guideAt(guides, wx, wy, tol) {
  let best = null;
  let bd = Infinity;
  for (const g of guides) {
    if (g.axis === "a") {
      const r = (g.angle * Math.PI) / 180;
      const d = Math.abs((wx - g.x) * Math.sin(r) + (wy - g.y) * Math.cos(r));
      if (d <= tol && d < bd) (bd = d), (best = g);
      continue;
    }
    const d = Math.abs((g.axis === "x" ? wx : wy) - g.at);
    const along = g.axis === "x" ? wy : wx;
    if (g.from !== undefined && (along < g.from - tol || along > g.to + tol)) continue;
    if (d <= tol && d < bd) {
      bd = d;
      best = g;
    }
  }
  return best;
}

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * The operation that adds (no index), moves (index and guide) or removes (index, guide null) a guide of a page or a
 * frame. `guide.at` is in the owner's coordinates (world for a page, relative for a frame).
 */
export function guideOp(model, { owner, index = null, guide = null }) {
  const isPage = !!model.pages[owner];
  const list = (isPage ? model.pages[owner].guides : model.nodes[owner]?.guides) || [];
  const next = list.slice();
  const make = (g) => (g.axis === "a" ? { axis: "a", x: r2(g.x), y: r2(g.y), angle: ((r2(g.angle) % 180) + 180) % 180 } : { axis: g.axis, at: r2(g.at) });
  if (index == null) {
    if (!guide) return null;
    next.push(make(guide));
  } else if (!guide) next.splice(index, 1);
  else next[index] = make(guide);
  return isPage ? { op: "page.update", id: owner, set: { guides: next } } : { op: "node.update", id: owner, set: { guides: next } };
}

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000];

/** World units between labeled ruler ticks so that labels are at least `minPx` stage pixels apart. */
export function rulerStep(zoom, minPx = 56) {
  for (const s of STEPS) if (s * zoom >= minPx) return s;
  return STEPS[STEPS.length - 1];
}

/** Labeled ticks of a ruler between world positions `from` and `to` (and minor ticks: a tenth or a fifth of a step). */
export function rulerTicks(from, to, zoom, minPx = 56) {
  const step = rulerStep(zoom, minPx);
  const minor = step * zoom >= 100 ? step / 10 : step / 5;
  const ticks = [];
  const first = Math.ceil(from / step) * step || 0; // never -0
  for (let v = first; v <= to && ticks.length < 1000; v += step) ticks.push(v);
  return { step, minor: minor * zoom >= 4 ? minor : null, ticks };
}
