// Explaining board (prototype): a script of steps says what is meant, this module computes every coordinate and hands
// the pen exact targets. The hand may wobble between two targets, never at them: an axis goes through the true middle,
// an arrow ends at its object. Pure, no DOM.
//
//   const board = createBoard({ width: 1130, height: 520, hand: "clear" });
//   board.run([
//     { draw: "rect", id: "r", size: [380, 210], at: [90, 150] },
//     { label: "a", side: "below", of: "r" },
//     { pen: "red" },
//     { axis: "vertical", of: "r" },            // through the middle of r, checked: is it an axis of symmetry?
//   ]);
//   board.strokes → [{ points: [[x, y, pressure, seconds]], width, ink }], in the order of writing
import { createMarks, createWriter, press, move, write, HANDS } from "../../../app/src/engine/pen/hand.js";
import { SYMBOLS } from "../../../app/src/engine/pen/letters.js";

export const INKS = { black: "#1d2433", red: "#c2352b", blue: "#2b57b8", green: "#2f8a4a", orange: "#d9771f" };

// ------------------------------------------------------------------------------------------------ facts, by code

/** Corners of the figures the board knows, as [x, y]. A circle is a polygon with many corners. */
const FIGURES = {
  rect: ([w, h]) => [[0, 0], [w, 0], [w, h], [0, h]],
  triangle: ([w, h], { apex = 0.5 } = {}) => [[0, h], [w * apex, 0], [w, h]],
  circle: ([d]) => Array.from({ length: 48 }, (_, i) => [d / 2 + (Math.cos((i / 24) * Math.PI) * d) / 2, d / 2 + (Math.sin((i / 24) * Math.PI) * d) / 2]),
};

/**
 * Axes of symmetry of a polygon: [{ through: [x, y], angle }] with the angle in degrees (0 = horizontal, 90 = vertical).
 * Every axis goes through the center and through a corner or the middle of a side, so those are the ones to try.
 */
export function symmetryAxes(corners) {
  const n = corners.length;
  const c = corners.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  const size = Math.max(...corners.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
  const found = [];
  const candidates = corners.flatMap((p, i) => [p, [(p[0] + corners[(i + 1) % n][0]) / 2, (p[1] + corners[(i + 1) % n][1]) / 2]]);
  for (const q of candidates) {
    const a = Math.atan2(q[1] - c[1], q[0] - c[0]);
    const mirror = ([x, y]) => {
      const [dx, dy] = [x - c[0], y - c[1]];
      return [c[0] + dx * Math.cos(2 * a) + dy * Math.sin(2 * a), c[1] + dx * Math.sin(2 * a) - dy * Math.cos(2 * a)];
    };
    const same = corners.every((p) => {
      const m = mirror(p);
      return corners.some((o) => Math.hypot(o[0] - m[0], o[1] - m[1]) < size * 1e-6);
    });
    const angle = Math.round((((a * 180) / Math.PI + 360) % 180) * 1e4) / 1e4;
    if (same && !found.some((f) => Math.abs(f.angle - angle) < 0.01)) found.push({ through: c, angle });
  }
  return found.sort((x, y) => x.angle - y.angle);
}

// ------------------------------------------------------------------------------------------------ the board

export function createBoard({ width = 1130, height = 520, hand = "clear", seed = 1, size = 24, tempo = 1 } = {}) {
  const strokes = [];
  const things = {}; // id → { box: [x, y, w, h], corners?, words? }
  const log = []; // what was checked
  let coming = []; // the steps after the current one
  let ink = INKS.black;
  let t = 0;
  let count = 0;
  const H = { ...HANDS[hand], tempo: HANDS[hand].tempo * tempo };
  const marks = createMarks({ hand: H, seed, size });
  const r = createWriter({ hand: H, seed: seed + 77 }).random;

  const put = (list, wait = 0.18) => {
    if (!list.length) return [];
    t += strokes.length ? wait * tempo : 0;
    const moved = list.map((s) => ({ ...s, ink, points: s.points.map(([x, y, p, q]) => [x, y, p, q + t]) }));
    strokes.push(...moved);
    t = Math.max(...moved.map((s) => s.points[s.points.length - 1][3]));
    return moved;
  };

  /**
   * One stroke through exact points. Long straight ways get two free points between them which a hand misses by about
   * half a percent of the way; the given points themselves are hit.
   */
  const pen = (points, { smooth = false, thin = 1, start = 0, free = 0.004 } = {}) => {
    const path = [];
    points.forEach((p, i) => {
      const q = points[i - 1];
      if (q && !smooth) {
        const len = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (len > size * 3) for (const k of [0.33, 0.7]) {
          const off = r.normal() * len * free;
          path.push({ x: q[0] + (p[0] - q[0]) * k - ((p[1] - q[1]) / len) * off, y: q[1] + (p[1] - q[1]) * k + ((p[0] - q[0]) / len) * off });
        }
      }
      path.push({ x: p[0], y: p[1], corner: !smooth });
    });
    const samples = move(path.map((p) => ({ x: p.x / size, y: -p.y / size, corner: p.corner })), { ...H, overlap: smooth ? H.overlap : 0.12 }, H.tempo * 1.1);
    const pressure = press(samples, H.pen, 0, H.tempo);
    return { points: samples.map((s, i) => [s.x * size, -s.y * size, pressure[i], start + s.t]), width: H.pen.width * size * 1.35 * thin };
  };
  const after = (list) => (list.length ? list[list.length - 1].points.at(-1)[3] + 0.13 * tempo : 0);
  /**
   * Dashes from a to b: a dash at each end and one over the middle. `cross` = distance from both ends at which the line
   * meets an outline: the count is chosen so that a dash, not a gap, lies there.
   */
  const dashes = (a, b, { dash = size * 0.62, gap = size * 0.42, thin = 0.85, cross = 0 } = {}) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const usual = (len + gap) / (dash + gap);
    const share = dash / (dash + gap);
    let n = 0;
    let best = Infinity;
    for (let k = 3; k < usual * 1.4 + 3; k += 2) {
      const at = ((cross * k) / len) % 1; // where in its step the outline is met: the middle of the dash is best
      const cost = Math.abs(k / usual - 1) * 2 + (cross ? Math.max(0, Math.abs(at - share / 2) - share / 4) * 3 : 0);
      if (cost < best) [n, best] = [k, cost];
    }
    const step = len / (n - 1 + share);
    gap = step * (1 - share);
    const at = (d) => [a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len];
    const list = [];
    for (let i = 0; i < n; i++) {
      const s = pen([at(i * step), at(i * step + step - gap)], { thin });
      const dt = list.length ? list[list.length - 1].points.at(-1)[3] + 0.05 * tempo : 0;
      list.push({ ...s, points: s.points.map(([x, y, p, q]) => [x, y, p, dt + q * 0.6]) });
    }
    return list;
  };
  /** A bent arrow through three exact points; the head follows the end of the shaft. */
  const bentArrow = (a, via, b, thin = 0.85) => {
    const shaft = pen([a, via, b], { smooth: true, thin });
    const back = shaft.points[Math.max(0, shaft.points.length - 9)];
    const q = Math.atan2(b[1] - back[1], b[0] - back[0]);
    const tip = (d) => [b[0] - Math.cos(q + d) * size * 0.62, b[1] - Math.sin(q + d) * size * 0.62];
    return [shaft, pen([tip(0.55), b, tip(-0.55)], { thin, start: after([shaft]) })];
  };

  const inkBox = (list) => {
    const p = list.flatMap((s) => s.points);
    const [x0, y0] = [Math.min(...p.map((v) => v[0])), Math.min(...p.map((v) => v[1]))];
    return [x0, y0, Math.max(...p.map((v) => v[0])) - x0, Math.max(...p.map((v) => v[1])) - y0];
  };
  /** Writes text so that its ink (not its line box) sits where it is wanted. align: 0 left/top, .5 middle, 1 right/bottom. */
  const text = (value, [x, y], { px = size, h = H, ax = 0, ay = 0, width: w = Infinity } = {}) => {
    const raw = write(value, { hand: h, seed: seed + 13 * ++count, size: px, width: w });
    const [bx, by, bw, bh] = inkBox(raw.strokes);
    const [dx, dy] = [x - bx - bw * ax, y - by - bh * ay];
    const go = raw.strokes.map((s) => ({ ...s, points: s.points.map(([a, b, p, q]) => [a + dx, b + dy, p, q]) }));
    const words = raw.words.map((q, i) => ({ text: q.text, box: inkBox(go.filter((s) => s.word === i)) }));
    return { strokes: go, words, box: [x - bw * ax, y - bh * ay, bw, bh] };
  };
  const thing = (id) => {
    if (!things[id]) throw new Error(`Nothing on the board is called "${id}".`);
    return things[id];
  };
  const center = ([x, y, w, h]) => [x + w / 2, y + h / 2];

  const steps = {
    pen: ({ pen: color }) => {
      ink = INKS[color] || color;
      t += 0.35 * tempo; // changing the pen takes a moment
    },
    wait: ({ wait }) => (t += wait * tempo),
    write: ({ write: value, id, at, below, gap = size * 0.8, px = size, width: w, hand: other }) => {
      const b = below && thing(below).box;
      const spot = at || [b[0], b[1] + b[3] + gap];
      const res = text(value, spot, { px, width: w, h: other ? { ...HANDS[other], tempo: HANDS[other].tempo * tempo } : H });
      put(res.strokes);
      if (id) things[id] = res;
    },
    draw: ({ draw: kind, id, at, size: dims, ...rest }) => {
      if (SYMBOLS[kind]) {
        const k = dims / 3;
        const list = [];
        for (const s of SYMBOLS[kind]) list.push(symbolStroke(s, at, k, after(list)));
        put(list);
        things[id || kind] = { box: inkBox(list) };
        return;
      }
      const corners = FIGURES[kind](dims, rest).map(([x, y]) => [x + at[0], y + at[1]]);
      put([kind === "circle" ? pen([...corners.filter((_, i) => i % 4 === 0), corners[0], corners[3]], { smooth: true }) : pen([...corners, corners[0]])]);
      things[id] = { box: [at[0], at[1], dims[0], dims[1] ?? dims[0]], corners, kind };
    },
    /** A name for a side; it stands outside, at the true middle of the side. */
    label: ({ label, side, of, px = size, gap = size * 0.55 }) => {
      const [x, y, w, h] = thing(of).box;
      // the script is known in advance: where an axis will leave the figure, the name stands behind its end
      const across = side === "above" || side === "below" ? "vertical" : "horizontal";
      if (coming.some((q) => q.axis === across && q.of === of)) gap += size * 1.1;
      const [spot, ax, ay] = { below: [[x + w / 2, y + h + gap], 0.5, 0], above: [[x + w / 2, y - gap], 0.5, 1], left: [[x - gap, y + h / 2], 1, 0.5], right: [[x + w + gap, y + h / 2], 0, 0.5] }[side];
      put(text(label, spot, { px, ax, ay }).strokes);
    },
    /** An axis of symmetry. It is computed and checked first; a line that is none is refused. */
    axis: ({ axis, of, over = size * 1.1 }) => {
      const it = thing(of);
      const angle = { vertical: 90, horizontal: 0 }[axis] ?? axis;
      const hit = symmetryAxes(it.corners).find((a) => Math.abs(a.angle - angle) < 0.01);
      if (!hit) throw new Error(`A ${axis} line through the middle of "${of}" is not an axis of symmetry.`);
      log.push(`${axis} axis of ${of}: mirrored corners match`);
      const [x, y, w, h] = it.box;
      const c = hit.through;
      const q = (angle * Math.PI) / 180;
      const [dx, dy] = [Math.cos(q), Math.sin(q)];
      const reach = Math.min(Math.abs(dx) > 1e-9 ? w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? h / 2 / Math.abs(dy) : Infinity) + over;
      put(dashes([c[0] - dx * reach, c[1] - dy * reach], [c[0] + dx * reach, c[1] + dy * reach], { cross: over }));
    },
    /** Shows folding over an axis: a bent arrow from one half to the mirrored point of the other. */
    fold: ({ fold, of }) => {
      const [x, y, w, h] = thing(of).box;
      const c = center([x, y, w, h]);
      if (fold === "vertical") put(bentArrow([c[0] - w * 0.3, y + h * 0.36], [c[0], y + h * 0.36 - size * 1.5], [c[0] + w * 0.3, y + h * 0.36]));
      else put(bentArrow([x + w * 0.86, c[1] - h * 0.28], [x + w * 0.86 + size * 1.1, c[1]], [x + w * 0.86, c[1] + h * 0.28]));
    },
    /** Small strokes that say "equally long": on both halves of the upper side, or on the given sides. */
    equal: ({ equal, of, n = 1 }) => {
      const [x, y, w, h] = thing(of).box;
      const spots = { top: [[x + w / 4, y, 0], [x + (3 * w) / 4, y, 0]], sides: [[x, y + h / 2, 1], [x + w, y + h / 2, 1]], left: [[x, y + h / 4, 1], [x, y + (3 * h) / 4, 1]] }[equal];
      const list = [];
      for (const [px, py, across] of spots) for (let i = 0; i < n; i++) {
        const o = (i - (n - 1) / 2) * size * 0.34;
        const l = size * 0.36;
        list.push(pen(across ? [[px - l, py + o + 2], [px + l, py + o - 2]] : [[px + o + 2, py - l], [px + o - 2, py + l]], { start: after(list), thin: 0.85 }));
      }
      put(list);
    },
    /** A right angle mark in a corner (index), or in all corners. */
    square: ({ square, of }) => {
      const c = thing(of).corners;
      const list = [];
      for (const i of square === "all" ? c.map((_, k) => k) : [square]) {
        const p = c[i];
        const unit = (q) => [((q[0] - p[0]) * size * 0.7) / Math.hypot(q[0] - p[0], q[1] - p[1]), ((q[1] - p[1]) * size * 0.7) / Math.hypot(q[0] - p[0], q[1] - p[1])];
        const [a, b] = [unit(c[(i + 1) % c.length]), unit(c[(i + c.length - 1) % c.length])];
        list.push(pen([[p[0] + a[0], p[1] + a[1]], [p[0] + a[0] + b[0], p[1] + a[1] + b[1]], [p[0] + b[0], p[1] + b[1]]], { start: after(list), thin: 0.8 }));
      }
      put(list);
    },
    /** An arc in a corner with a name inside the angle. */
    angle: ({ angle, of, name }) => {
      const c = thing(of).corners;
      const p = c[angle];
      const dir = (q) => Math.atan2(q[1] - p[1], q[0] - p[0]);
      const a = dir(c[(angle + 1) % c.length]);
      const d = Math.atan2(Math.sin(dir(c[(angle + c.length - 1) % c.length]) - a), Math.cos(dir(c[(angle + c.length - 1) % c.length]) - a));
      const R = size * 2.3;
      put([pen([0, 0.25, 0.5, 0.75, 1].map((k) => [p[0] + Math.cos(a + d * k) * R, p[1] + Math.sin(a + d * k) * R]), { smooth: true, thin: 0.85 })]);
      const far = R * (Math.abs(d) > 0.75 ? 0.62 : 1.4); // no room inside a narrow angle
      if (name) put(text(name, [p[0] + Math.cos(a + d / 2) * far, p[1] + Math.sin(a + d / 2) * far], { px: size * 0.62, ax: 0.5, ay: 0.5 }).strokes);
    },
    /** A dimension line with its value; the value is measured, not given. */
    measure: ({ measure, of, scale = 1, unit = "" }) => {
      const [x, y, w, h] = thing(of).box;
      const Y = y + h + size * 1.1;
      const l = size * 0.3;
      const list = [pen([[x, Y], [x + w, Y]], { thin: 0.7 })];
      for (const px of [x, x + w]) list.push(pen([[px, Y - l], [px, Y + l]], { thin: 0.7, start: after(list) }));
      put(list);
      const value = Math.round((measure === "width" ? w : h) * scale * 100) / 100;
      put(text(`${value} ${unit}`.trim(), [x + w / 2, Y + size * 0.45], { px: size * 0.8, ax: 0.5 }).strokes);
    },
    /** Hatching inside a figure's box, clipped at its edges. part: left, right, top, bottom or all. */
    hatch: ({ hatch, of, gap = size * 0.75 }) => {
      let [x, y, w, h] = thing(of).box;
      if (hatch === "left" || hatch === "right") [x, w] = [hatch === "right" ? x + w / 2 : x, w / 2];
      if (hatch === "top" || hatch === "bottom") [y, h] = [hatch === "bottom" ? y + h / 2 : y, h / 2];
      const m = size * 0.3;
      [x, y, w, h] = [x + m, y + m, w - 2 * m, h - 2 * m];
      const list = [];
      for (let s = gap; s < w + h; s += gap) {
        const a = [x + Math.max(0, s - h), y + Math.min(h, s)];
        const b = [x + Math.min(w, s), y + Math.max(0, s - w)];
        const line = pen([a, b], { thin: 0.5 });
        const dt = list.length ? list[list.length - 1].points.at(-1)[3] + 0.03 : 0;
        list.push({ ...line, points: line.points.map(([p, q, pr, u]) => [p, q, pr, dt + u * 0.5]) });
      }
      put(list);
    },
    underline: ({ underline, word }) => put(marks.underline(wordBox(underline, word))),
    circle: ({ circle, word }) => {
      const ring = put(marks.circle(wordBox(circle, word)));
      if (!word) thing(circle).box = inkBox(ring); // arrows now end at the ring
    },
    /** An arrow between two things. It starts and ends at their edges, on the straight way between their centers. */
    connect: ({ connect: [from, to], gap = size * 0.35, bow = 0.12 }) => {
      const [A, B] = [thing(from).box, thing(to).box];
      const [a, b] = [center(A), center(B)];
      const edge = ([, , w, h], c, toward) => {
        const [dx, dy] = [toward[0] - c[0], toward[1] - c[1]];
        const len = Math.hypot(dx, dy);
        const k = Math.min(w / 2 / Math.max(1e-6, Math.abs(dx)), h / 2 / Math.max(1e-6, Math.abs(dy))) + gap / len;
        return [c[0] + dx * k, c[1] + dy * k];
      };
      const [p, q] = [edge(A, a, b), edge(B, b, a)];
      put(bentArrow(p, [(p[0] + q[0]) / 2 + (q[1] - p[1]) * bow, (p[1] + q[1]) / 2 - (q[0] - p[0]) * bow], q));
    },
    /** A formula: strings, { frac: [above, below] }, { root: x }, { sup: x }, { sum: [from, to] }, { int: [from, to] }. */
    math: ({ math, id, at, px = size }) => {
      const res = formula(math, at, px);
      if (id) things[id] = { box: res.box };
    },
  };
  const wordBox = (id, word) => {
    const it = thing(id);
    if (!word) return it.box;
    const hit = it.words?.find((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === word.toLowerCase());
    if (!hit) throw new Error(`"${id}" has no word "${word}".`);
    return hit.box;
  };
  function symbolStroke(s, at, k, start) {
    const samples = move(s.map((p) => ({ x: (at[0] + (p.x + r.normal() * 0.03) * k) / size, y: -(at[1] + (3 - p.y + r.normal() * 0.03) * k) / size, corner: p.corner })), { ...H, overlap: 0.3 }, H.tempo * 0.95);
    const pressure = press(samples, H.pen, 0, H.tempo);
    return { points: samples.map((q, i) => [q.x * size, -q.y * size, pressure[i], start + q.t]), width: H.pen.width * size * 1.35 };
  }
  /** Writes a formula from left to right; [x, y] is its left end on the middle line (the line of + and =). */
  function formula(parts, [x, y], px) {
    let cx = x;
    const box = [x, y, 0, 0];
    const grow = ([bx, by, bw, bh]) => {
      const [x1, y1] = [Math.max(box[0] + box[2], bx + bw), Math.max(box[1] + box[3], by + bh)];
      box[0] = Math.min(box[0], bx);
      box[1] = Math.min(box[1], by);
      box[2] = x1 - box[0];
      box[3] = y1 - box[1];
    };
    const letters = (value, at, s) => {
      const raw = write(value, { hand: H, seed: seed + 13 * ++count, size: s }); // baseline of the first line: 2.4 sizes down
      const [bx, , bw] = inkBox(raw.strokes);
      const go = raw.strokes.map((q) => ({ ...q, points: q.points.map(([a, b, p, u]) => [a - bx + at[0], b - 2.4 * s + at[1], p, u]) }));
      put(go);
      grow(inkBox(go));
      return bw;
    };
    const base = y + px * 0.8; // the middle line runs 0.8 above the baseline
    for (const part of parts) {
      if (typeof part === "string") cx += letters(part, [cx, base], px) + px * 0.5;
      else if (part.sup) cx += letters(part.sup, [cx - px * 0.38, base - px * 1.25], px * 0.62) + px * 0.15;
      else if (part.frac) {
        const w = Math.max(...part.frac.map((v) => widthOf(v, px * 0.85))) + px * 0.7;
        letters(part.frac[0], [cx + (w - widthOf(part.frac[0], px * 0.85)) / 2, y - px * 0.55], px * 0.85);
        put([pen([[cx, y], [cx + w, y]])]);
        letters(part.frac[1], [cx + (w - widthOf(part.frac[1], px * 0.85)) / 2, y + px * 2.25], px * 0.85);
        cx += w + px * 0.6;
      } else if (part.root) {
        const w = widthOf(part.root, px) + px * 1.5;
        put([pen([[cx, y - px * 0.05], [cx + px * 0.28, y - px * 0.2], [cx + px * 0.62, base + px * 0.15], [cx + px * 1.1, base - px * 2.5], [cx + px * 0.9 + w, base - px * 2.5]])]);
        letters(part.root, [cx + px * 1.5, base], px);
        cx += w + px * 1.5;
      } else if (part.sum || part.int) {
        const [from, to] = part.sum || part.int;
        const w = letters(part.sum ? "Σ" : "∫", [cx, base + px * 0.25], px * 1.3);
        const small = px * 0.55;
        if (part.sum) {
          letters(from, [cx + w / 2 - widthOf(from, small) / 2, base + px * 1.75], small);
          letters(to, [cx + w / 2 - widthOf(to, small) / 2, base - px * 2.85], small);
        } else {
          letters(from, [cx + w * 0.75, base + px * 0.95], small);
          letters(to, [cx + w * 1.05, base - px * 2.05], small);
        }
        cx += w + px * (part.sum ? 0.7 : 0.95);
      }
    }
    return { box };
  }
  const widthOf = (value, px) => inkBox(write(value, { hand: H, seed: seed + 13 * (count + 1), size: px }).strokes)[2];

  const api = {
    strokes, things, log, width, height,
    get time() {
      return t;
    },
    step(s) {
      const kind = Object.keys(s).find((k) => steps[k]);
      if (!kind) throw new Error(`Unknown step ${JSON.stringify(s)}`);
      steps[kind](s);
      return api;
    },
    run(list) {
      list.forEach((s, i) => {
        coming = list.slice(i + 1);
        api.step(s);
      });
      return api;
    },
  };
  return api;
}
