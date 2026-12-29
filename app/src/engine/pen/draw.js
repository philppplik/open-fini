// One pen for everything that is not a letter: lines through exact points, dashes, arrows, rings, drawings and formulas,
// with the movement of hand.js. The hand may wobble between two targets, never at them. Pure.
//
//   const pen = createPen({ hand: "clear", seed: 1, size: 22, tempo: 0.45 });
//   pen.line([[0, 0], [100, 0]]) → [{ points: [[x, y, pressure, seconds]], width }]
// Every method returns strokes whose time starts at 0; `inOrder` puts lists of strokes one after the other.
import { HANDS, createMarks, move, press, rng, write, unwritable } from "./hand.js";
import { SYMBOLS } from "./letters.js";

export { SYMBOLS, unwritable };

const endOf = (list) => (list.length ? Math.max(...list.map((s) => s.points[s.points.length - 1][3])) : 0);
export const shift = (list, dx, dy, dt = 0) => list.map((s) => ({ ...s, points: s.points.map(([x, y, p, t]) => [x + dx, y + dy, p, t + dt]) }));
export const duration = endOf;

/** Box of the ink, [x, y, w, h]. */
export function inkBox(list) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of list) for (const [x, y] of s.points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return x0 === Infinity ? [0, 0, 0, 0] : [x0, y0, x1 - x0, y1 - y0];
}

/** Lists of strokes as one list, one after the other with `wait` seconds between them. */
export function inOrder(lists, wait = 0.06) {
  const out = [];
  for (const l of lists) if (l.length) out.push(...shift(l, 0, 0, out.length ? endOf(out) + wait : 0));
  return out;
}

export function createPen({ hand = "clear", seed = 1, size = 22, tempo = 1 } = {}) {
  const base = HANDS[hand] || HANDS.clear;
  const H = { ...base, tempo: base.tempo * tempo };
  const r = rng(seed * 7919 + 77);
  let count = 0;

  /** One stroke through exact points. Long straight ways get two free points which the hand misses a little. */
  const stroke = (points, { smooth = false, thin = 1, free = 0.004 } = {}) => {
    const path = [];
    points.forEach((p, i) => {
      const q = points[i - 1];
      const len = q ? Math.hypot(p[0] - q[0], p[1] - q[1]) : 0;
      if (q && len < 1e-6) return;
      if (!smooth && len > size * 3) for (const k of [0.33, 0.7]) {
        const off = r.normal() * len * free;
        path.push({ x: q[0] + (p[0] - q[0]) * k - ((p[1] - q[1]) / len) * off, y: q[1] + (p[1] - q[1]) * k + ((p[0] - q[0]) / len) * off });
      }
      path.push({ x: p[0], y: p[1], corner: p[2] ?? !smooth });
    });
    if (path.length < 2) path.push({ x: path[0].x + 0.6, y: path[0].y + 0.6, corner: true });
    const samples = move(path.map((p) => ({ x: p.x / size, y: -p.y / size, corner: p.corner })), { ...H, overlap: smooth ? H.overlap : 0.12 }, H.tempo * 1.1);
    const pressure = press(samples, H.pen, 0, H.tempo);
    // the ends are targets as well: what the overlapping movements missed is taken back along the way
    const [a, b] = [path[0], path[path.length - 1]];
    const last = samples[samples.length - 1];
    const [ex, ey] = [b.x - last.x * size, b.y + last.y * size];
    const n = samples.length - 1;
    return { points: samples.map((s, i) => [i ? s.x * size + (ex * i) / n : a.x, i ? -s.y * size + (ey * i) / n : a.y, pressure[i], s.t]), width: H.pen.width * size * 1.35 * thin };
  };

  const line = (points, o) => [stroke(points, o)];

  /**
   * Dashes from a to b: a dash at each end and one over the middle. `cross` = distance from both ends at which the line
   * meets an outline: the count is chosen so that a dash, not a gap, lies there.
   */
  const dashed = (a, b, { dash = size * 0.62, gap = size * 0.42, thin = 0.85, cross = 0 } = {}) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const usual = (len + gap) / (dash + gap);
    const share = dash / (dash + gap);
    let n = 3;
    let best = Infinity;
    for (let k = 3; k < usual * 1.4 + 3; k += 2) {
      const at = ((cross * k) / len) % 1;
      const cost = Math.abs(k / usual - 1) * 2 + (cross ? Math.max(0, Math.abs(at - share / 2) - share / 4) * 3 : 0);
      if (cost < best) [n, best] = [k, cost];
    }
    const step = len / (n - 1 + share);
    const at = (d) => [a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len];
    const lists = Array.from({ length: n }, (_, i) => {
      const s = stroke([at(i * step), at(i * step + step * share)], { thin });
      return [{ ...s, points: s.points.map(([x, y, p, t]) => [x, y, p, t * 0.6]) }];
    });
    return inOrder(lists, 0.05 * tempo);
  };

  /** An arrow from a to b, bent by `bow` (share of its length, 0 = straight). */
  const arrow = (a, b, { bow = 0.12, thin = 0.85, head = true } = {}) => {
    const via = [(a[0] + b[0]) / 2 + (b[1] - a[1]) * bow, (a[1] + b[1]) / 2 - (b[0] - a[0]) * bow];
    const shaft = bow ? stroke([a, via, b], { smooth: true, thin }) : stroke([a, b], { thin });
    if (!head) return [shaft];
    const back = shaft.points[Math.max(0, shaft.points.length - 9)];
    const q = Math.atan2(b[1] - back[1], b[0] - back[0]);
    const wing = Math.min(size * 0.62, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.4);
    const tip = (d) => [b[0] - Math.cos(q + d) * wing, b[1] - Math.sin(q + d) * wing];
    return inOrder([[shaft], [stroke([tip(0.55), b, tip(-0.55)], { thin })]], 0.1 * tempo);
  };

  /** A drawing of letters.js ▸ SYMBOLS in a box of `height` px, its top left at [x, y]. */
  const symbol = (name, [x, y], height) => {
    const k = height / 3;
    return inOrder(SYMBOLS[name].map((s) => {
      const samples = move(s.map((p) => ({ x: (x + (p.x + r.normal() * 0.03) * k) / size, y: -(y + (3 - p.y + r.normal() * 0.03) * k) / size, corner: p.corner })), { ...H, overlap: 0.3 }, H.tempo * 0.95);
      const pressure = press(samples, H.pen, 0, H.tempo);
      return [{ points: samples.map((q, i) => [q.x * size, -q.y * size, pressure[i], q.t]), width: H.pen.width * size * 1.35 }];
    }), 0.1 * tempo);
  };

  /** Lines of text; the ink starts at [0, 0]. → { strokes, box, words: [{ text, box, line }], base } (base: of the first line) */
  const text = (value, { px = size, width = Infinity, air } = {}) => {
    const raw = write(value, { hand: H, seed: seed + 13 * ++count, size: px, width, air });
    if (!raw.strokes.length) return { strokes: [], box: [0, 0, 0, 0], words: [], base: 0 };
    const [bx, by, bw, bh] = inkBox(raw.strokes);
    const strokes = shift(raw.strokes, -bx, -by);
    return { strokes, box: [0, 0, bw, bh], words: raw.words.map((w, i) => ({ text: w.text, line: w.line, box: inkBox(strokes.filter((s) => s.word === i)) })), base: 2.4 * px - by };
  };

  const marks = createMarks({ hand: H, seed, size });
  return {
    hand: H, size, random: r, line, stroke, dashed, arrow, symbol, text,
    underline: (box) => marks.underline(box),
    ring: (box) => marks.circle(box),
    tick: ([x, y]) => line([[x, y], [x + size * 0.45, y + size * 0.5], [x + size * 1.3, y - size * 0.8]]),
    cross: ([x, y, w, h]) => inOrder([line([[x, y], [x + w, y + h]]), line([[x + w, y], [x, y + h]])], 0.1 * tempo),
  };
}
