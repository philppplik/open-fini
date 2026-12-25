// Presentation app: smart guides. Edges and centers snap to other objects and to the slide (the snapping of Proto,
// proto/tools/snap.js), and an object between or beside others snaps to equal spacing. Pure, in slide px; unit tested in
// tests/office/slides-look.test.js.
//
//   snapMove(rect, boxes, slide, tol) → { dx, dy, guides, gaps }
//   snapResize(rect, handle, boxes, slide, tol) → { dx, dy, guides, gaps: [] }   dx, dy: how far the dragged edges move
//       guides: [{ axis, v, from, to }]      gaps: [{ x1, y1, x2, y2, value }] equal distances to show
import { snapTargets, snapRect, edgesFor } from "../../proto/tools/snap.js";

const targets = (boxes, slide) => snapTargets([{ x: 0, y: 0, w: slide.w, h: slide.h }, ...boxes]);

export const snapResize = (rect, handle, boxes, slide, tol) => ({ ...snapRect(rect, targets(boxes, slide), tol, edgesFor(handle)), gaps: [] });

export function snapMove(rect, boxes, slide, tol) {
  const s = snapRect(rect, targets(boxes, slide), tol);
  const has = (axis) => s.guides.some((g) => g.axis === axis);
  const gaps = [];
  for (const [axis, d] of [["x", "dx"], ["y", "dy"]]) {
    const at = { ...rect, x: rect.x + s.dx, y: rect.y + s.dy };
    const e = spacing(at, boxes, axis, has(axis) ? 0.5 : tol);
    if (!e) continue;
    if (!has(axis)) s[d] += e.d;
    gaps.push(...e.gaps);
  }
  return { ...s, gaps };
}

/** The nearest position with equal distances on one axis: beside two neighbors with a gap, or in the middle of two. */
function spacing(r, boxes, axis, tol) {
  const [p, l, q, m] = axis === "x" ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"];
  const row = boxes.filter((b) => Math.min(r[q] + r[m], b[q] + b[m]) - Math.max(r[q], b[q]) > 0).sort((a, b) => a[p] - b[p]);
  let best = null;
  const offer = (v, a, b) => {
    const d = v - r[p];
    if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, pairs: [a, b] };
  };
  const moved = (v) => ({ ...r, [p]: v });
  for (let i = 0; i + 1 < row.length; i++) {
    const a = row[i], b = row[i + 1];
    const g = b[p] - a[p] - a[l];
    if (g <= 0) continue;
    const after = b[p] + b[l] + g, before = a[p] - g - r[l], mid = a[p] + a[l] + (g - r[l]) / 2;
    offer(after, [a, b], [b, moved(after)]);
    offer(before, [moved(before), a], [a, b]);
    if (g > r[l]) offer(mid, [a, moved(mid)], [moved(mid), b]);
  }
  if (!best) return null;
  const gaps = best.pairs.map(([a, b]) => {
    const c = Math.max(a[q], b[q]) + (Math.min(a[q] + a[m], b[q] + b[m]) - Math.max(a[q], b[q])) / 2;
    const from = a[p] + a[l], to = b[p];
    return axis === "x" ? { x1: from, y1: c, x2: to, y2: c, value: Math.round(to - from) } : { x1: c, y1: from, x2: c, y2: to, value: Math.round(to - from) };
  });
  return { d: best.d, gaps };
}
