// How the pointer of the assistant travels and where its words go. Pure (no DOM).
//   path(from, to, k?) → { ms, points: [[x, y], …] }      a gentle curve, slow at both ends; `k` < 1: in a hurry
//   pointAt(path, ms) → [x, y]                          where it is after `ms`
//   labelAt([x, y], [w, h], area, win) → [dx, dy]       offset of the words from the tip, inside of the area
const STEPS = 24;
const ease = (t) => t * t * t * (10 + t * (6 * t - 15)); // smooth start and stop

export function path([x0, y0], [x1, y1], k = 1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.hypot(dx, dy);
  const ms = Math.round(Math.min(720, 150 + 20 * Math.sqrt(d)) * k);
  const bend = Math.min(70, d * 0.14) * (dx < 0 ? -1 : 1); // always over the top, as a hand does
  const cx = (x0 + x1) / 2 + (d ? (dy / d) * bend : 0);
  const cy = (y0 + y1) / 2 - (d ? (dx / d) * bend : 0);
  const points = Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = ease(i / STEPS);
    const u = 1 - t;
    return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
  });
  return { ms, points };
}

export function pointAt({ ms, points }, at) {
  const f = Math.max(0, Math.min(1, ms ? at / ms : 1)) * (points.length - 1);
  const i = Math.min(points.length - 2, Math.floor(f));
  return [0, 1].map((a) => points[i][a] + (points[i + 1][a] - points[i][a]) * (f - i));
}

const EDGE = 6;
const REACH = 72; // a control this near to the area keeps its words inside of it, a farther one inside of the window

export function labelAt([x, y], [w, h], area, win) {
  const near = area && x > area.left - REACH && x < area.right + REACH && w + 2 * EDGE < area.right - area.left;
  const lo = (near ? Math.max(area.left, 0) : 0) + EDGE;
  const hi = (near ? Math.min(area.right, win[0]) : win[0]) - EDGE - w;
  const floor = Math.min(near && y > area.top ? area.bottom : win[1], win[1]) - EDGE;
  let left = x + 16;
  if (left > hi) left = x - 14 - w; // the other side
  left = Math.max(lo, Math.min(hi, left));
  let top = y + 18;
  if (top + h > floor) top = y - h - 6;
  return [Math.round(left - x), Math.round(Math.max(EDGE, top) - y)];
}
