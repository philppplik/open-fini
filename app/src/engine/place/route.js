// The way of an arrow from one thing to another: level and upright pieces that leave and arrive at the middle of a side
// and go around everything else. Pure, the same for every studio; boxes are { x, y, w, h }.
//   route(from, to, boxes, { gap, air }) → { points: [[x, y], …], sides: ["right", "left"], clear }
//     from, to   a box (with an optional side: "left" | "right" | "top" | "bottom"), or a point [x, y]
//     boxes      what it must not cross; the two ends may be among them, a frame around an end is no obstacle
//     gap        between the outline and the tip      air   between the arrow and what it passes
//     clear      false: there was no way around, so it crosses as little as possible
//   labelSpot(points, size, boxes) → { x, y, free }   center of a free place for words, on the longest free piece
//
// The middle of a side lies on the outline of a rectangle, an ellipse and a diamond alike.
// Method: shortest way over the lines beside the obstacles, a turn costs like a detour. Obstacles join only when a way
// hits them, so a board with a thousand things costs as much as one with five.

const OUT = { right: [1, 0], bottom: [0, 1], left: [-1, 0], top: [0, -1] };
const SIDES = Object.keys(OUT);
const BLOCK = 1e6; // through a thing: only when there is no other way
const r2 = (v) => Math.round(v * 100) / 100;

/** Does the level or upright piece p–q run through the inside of b, or closer to it than `pad`? */
const through = (p, q, b, pad) => Math.min(p[0], q[0]) < b.x + b.w + pad && Math.max(p[0], q[0]) > b.x - pad && Math.min(p[1], q[1]) < b.y + b.h + pad && Math.max(p[1], q[1]) > b.y - pad;
const holds = (a, b) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;
const length = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]);

const asBox = (e) => (Array.isArray(e) ? { x: e[0], y: e[1], w: 0, h: 0, point: true } : e);

/** The places where an arrow can leave a box: the tip, and the point where it may turn for the first time. */
function doors(box, other, boxes, gap, air) {
  if (box.point) return SIDES.map((side) => ({ side, out: OUT[side], tip: [box.x, box.y], turn: [box.x, box.y] }));
  return (box.side ? [box.side] : SIDES).map((side) => {
    const out = OUT[side];
    const level = out[0] !== 0;
    let mid = level ? box.y + box.h / 2 : box.x + box.w / 2;
    // two boxes a few px out of line: one straight arrow, not a tiny step
    const want = level ? other.y + other.h / 2 : other.x + other.w / 2;
    if (Math.abs(want - mid) <= Math.min(8, (level ? box.h : box.w) / 4) && box.first) mid = want;
    const at = (d) => (level ? [out[0] > 0 ? box.x + box.w + d : box.x - d, mid] : [mid, out[1] > 0 ? box.y + box.h + d : box.y - d]);
    // little room in front: turn in the middle of it
    let room = Infinity;
    for (const b of boxes) {
      if (b === box) continue;
      const [lo, hi] = level ? [b.y, b.y + b.h] : [b.x, b.x + b.w];
      const [near, far] = level ? [b.x, b.x + b.w] : [b.y, b.y + b.h];
      const edge = (level ? out[0] : out[1]) > 0 ? at(0)[level ? 0 : 1] : -at(0)[level ? 0 : 1];
      const d = ((level ? out[0] : out[1]) > 0 ? near : -far) - edge;
      if (mid > lo && mid < hi && d >= 0) room = Math.min(room, d);
    }
    const g = Math.min(gap, room / 3);
    return { side, out, tip: at(g), turn: at(Math.max(g, Math.min(air, room / 2))) };
  });
}

class Heap {
  list = [];
  push(x) {
    const l = this.list;
    let i = l.push(x) - 1;
    for (let p; i && l[(p = (i - 1) >> 1)].cost > x.cost; i = p) l[i] = l[p];
    l[i] = x;
  }
  pop() {
    const l = this.list;
    const top = l[0];
    const x = l.pop();
    if (!l.length) return top;
    let i = 0;
    for (let c; (c = 2 * i + 1) < l.length; i = c) {
      if (c + 1 < l.length && l[c + 1].cost < l[c].cost) c++;
      if (l[c].cost >= x.cost) break;
      l[i] = l[c];
    }
    l[i] = x;
    return top;
  }
}

function search(starts, ends, boxes, air) {
  const xs = new Set();
  const ys = new Set();
  for (const d of [...starts, ...ends]) xs.add(d.turn[0]), ys.add(d.turn[1]);
  for (const b of boxes) {
    xs.add(b.x - air), xs.add(b.x + b.w + air);
    ys.add(b.y - air), ys.add(b.y + b.h + air);
  }
  // in the middle between two things
  for (const [set, lo, size] of [[xs, "x", "w"], [ys, "y", "h"]]) {
    const edges = boxes.flatMap((b) => [b[lo], b[lo] + b[size]]).sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) if (edges[i] - edges[i - 1] > 1) set.add((edges[i] + edges[i - 1]) / 2);
  }
  const X = [...xs].sort((a, b) => a - b);
  const Y = [...ys].sort((a, b) => a - b);
  const dirs = SIDES.map((s) => OUT[s]);
  const turn = air * 4;
  const price = new Map();
  const step = (i, j, d) => {
    const key = d < 2 ? (j * X.length + i) * 2 + d : ((j + dirs[d][1]) * X.length + i + dirs[d][0]) * 2 + (d - 2);
    if (!price.has(key)) {
      const [p, q] = [[X[i], Y[j]], [X[i + dirs[d][0]], Y[j + dirs[d][1]]]];
      const len = length(p, q);
      let cost = len;
      for (const b of boxes) {
        if (through(p, q, b, -0.5)) cost += BLOCK + len * 100;
        else if (through(p, q, b, air - 0.5)) cost += len * 2; // too close, but possible
      }
      price.set(key, cost);
    }
    return price.get(key);
  };
  const id = (i, j, d) => (j * X.length + i) * 4 + d;
  const best = new Map();
  const heap = new Heap();
  const add = (cost, i, j, d, from, start) => {
    const k = id(i, j, d);
    if (cost < (best.get(k) ?? Infinity) - 1e-9) best.set(k, cost), heap.push({ cost, i, j, d, from, start });
  };
  const goals = new Map();
  for (const e of ends) {
    const k = `${X.indexOf(e.turn[0])},${Y.indexOf(e.turn[1])}`;
    goals.set(k, [...(goals.get(k) || []), e]);
  }
  for (const s of starts) add(length(s.tip, s.turn), X.indexOf(s.turn[0]), Y.indexOf(s.turn[1]), SIDES.indexOf(s.side), null, s);
  let found = null;
  while (heap.list.length) {
    const n = heap.pop();
    if (found && n.cost >= found.cost) break;
    if (n.cost > best.get(id(n.i, n.j, n.d)) + 1e-9) continue;
    for (const e of goals.get(`${n.i},${n.j}`) || []) {
      const into = (SIDES.indexOf(e.side) + 2) % 4; // arriving goes against the side
      if ((n.d + 2) % 4 === into) continue;
      const cost = n.cost + (n.d === into ? 0 : turn) + length(e.tip, e.turn);
      if (!found || cost < found.cost) found = { cost, node: n, end: e };
    }
    for (let d = 0; d < 4; d++) {
      if ((d + 2) % 4 === n.d) continue;
      const [i, j] = [n.i + dirs[d][0], n.j + dirs[d][1]];
      if (i < 0 || j < 0 || i >= X.length || j >= Y.length) continue;
      add(n.cost + step(n.i, n.j, d) + (d === n.d ? 0 : turn), i, j, d, n, n.start);
    }
  }
  if (!found) return null;
  const way = [found.end.tip];
  for (let n = found.node; n; n = n.from) way.unshift([X[n.i], Y[n.j]]);
  way.unshift(found.node.start.tip);
  return { points: straight(way), sides: [found.node.start.side, found.end.side] };
}

/** Without points that lie on the way anyway. */
function straight(points) {
  const out = [];
  for (const p of points) {
    const [a, b] = [out.at(-2), out.at(-1)];
    if (b && length(b, p) < 0.01) continue;
    if (a && ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - p[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - p[1]) < 0.01))) out.pop();
    out.push(p);
  }
  return out;
}

export function route(from, to, boxes = [], { gap = 6, air = 20 } = {}) {
  const a = { ...asBox(from), first: true };
  const b = asBox(to);
  const same = (x, y) => x.x === y.x && x.y === y.y && x.w === y.w && x.h === y.h;
  const others = boxes.filter((o) => o && Number.isFinite(o.x + o.y + o.w + o.h) && o.w > 0 && o.h > 0 && !same(o, a) && !same(o, b) && !holds(o, a) && !holds(o, b));
  const ends = [a, b].filter((e) => !e.point);
  const starts = doors(a, b, [...others, ...ends], gap, air);
  const goals = doors(b, a, [...others, ...ends], gap, air);
  const known = new Set(ends);
  for (;;) {
    const way = search(starts, goals, [...known], air);
    if (!way) return { points: [[a.x, a.y], [b.x, b.y]], sides: [], clear: false };
    const pieces = way.points.slice(1).map((q, i) => [way.points[i], q]);
    const fresh = others.filter((o) => !known.has(o) && pieces.some(([p, q]) => through(p, q, o, air - 1)));
    if (!fresh.length) {
      const clear = ![...others, ...ends].some((o) => pieces.some(([p, q]) => through(p, q, o, -0.5)));
      return { points: way.points.map((p) => p.map(r2)), sides: way.sides, clear };
    }
    for (const o of fresh) known.add(o);
  }
}

export function labelSpot(points, size, boxes = []) {
  const pieces = points.slice(1).map((q, i) => [points[i], q]).sort((p, q) => length(...q) - length(...p));
  const at = (x, y) => ({ x: x - size.w / 2, y: y - size.h / 2, ...size });
  for (const [p, q] of pieces)
    for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const [x, y] = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      const s = at(x, y);
      if (!boxes.some((b) => s.x < b.x + b.w && b.x < s.x + s.w && s.y < b.y + b.h && b.y < s.y + s.h)) return { x: r2(x), y: r2(y), free: true };
    }
  const [p, q] = pieces[0] || [points[0], points[0]];
  return { x: r2((p[0] + q[0]) / 2), y: r2((p[1] + q[1]) / 2), free: false };
}
