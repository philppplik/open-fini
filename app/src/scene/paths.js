// Scene Studio vector paths (docs/scene-studio.md ▸ Shapes): outlines of every shape kind as cubic segments, morphing,
// trimming, lengths and points along a path. Pure (no canvas); tested in tests/scene/paths.test.js.
//
//   parsePath(d) → [Sub]           Sub = { x, y, c: [x1,y1,x2,y2,x,y, …], closed }   cubics only, cached by `d`
//   shapeSubs(shape) → [Sub]       centered on the origin, in the shape's pixels
//   polyline(subs, step) → [{ pts: [x,y,…], len: [0, …], total, closed }]
//   trimmed(lines, s, e, offset, sequential) → [[x,y,…]]   the parts between s and e (0..1) of the length
//   pointAt(d, p) → { x, y, angle }        position at p (0..1; whole turns repeat) of a motion path
import { parseSvgPathData } from "../engine/vector/path.js";

const cache = new Map();
const KAPPA = 0.5522847498;

export function parsePath(d) {
  let subs = cache.get(d);
  if (subs) return subs;
  subs = [];
  let cur = null;
  let x = 0;
  let y = 0;
  const line = (nx, ny) => cur.c.push(x + (nx - x) / 3, y + (ny - y) / 3, x + ((nx - x) * 2) / 3, y + ((ny - y) * 2) / 3, nx, ny);
  const open = () => {
    if (!cur) subs.push((cur = { x, y, c: [], closed: false }));
  };
  for (const s of parseSvgPathData(d)) {
    if (s[0] === "M") {
      cur = null;
      [, x, y] = s;
      open();
    } else if (s[0] === "L") {
      open();
      line(s[1], s[2]);
      [, x, y] = s;
    } else if (s[0] === "Q") {
      open();
      cur.c.push(x + ((s[1] - x) * 2) / 3, y + ((s[2] - y) * 2) / 3, s[3] + ((s[1] - s[3]) * 2) / 3, s[4] + ((s[2] - s[4]) * 2) / 3, s[3], s[4]);
      x = s[3];
      y = s[4];
    } else if (s[0] === "C") {
      open();
      cur.c.push(s[1], s[2], s[3], s[4], s[5], s[6]);
      x = s[5];
      y = s[6];
    } else if (s[0] === "Z" && cur) {
      if (Math.hypot(x - cur.x, y - cur.y) > 1e-6) line(cur.x, cur.y);
      cur.closed = true;
      x = cur.x;
      y = cur.y;
      cur = null;
    }
  }
  subs = subs.filter((s) => s.c.length);
  if (cache.size > 400) cache.clear();
  cache.set(d, subs);
  return subs;
}

const mapSub = (s, fx, fy) => ({ x: fx(s.x), y: fy(s.y), c: s.c.map((v, i) => (i % 2 ? fy(v) : fx(v))), closed: s.closed });

function ellipse(rx, ry, cw = 1) {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA * cw;
  const r = ry * cw;
  return { x: 0, y: -r, closed: true, c: [kx, -r, rx, -ky, rx, 0, rx, ky, kx, r, 0, r, -kx, r, -rx, ky, -rx, 0, -rx, -ky, -kx, -r, 0, -r] };
}

function rect(w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  const a = w / 2;
  const b = h / 2;
  if (!k) return parsePath(`M${-a} ${-b}H${a}V${b}H${-a}Z`)[0];
  const q = k * (1 - KAPPA);
  const s = { x: 0, y: -b, c: [], closed: true };
  let x = 0;
  let y = -b;
  const line = (nx, ny) => {
    s.c.push(x + (nx - x) / 3, y + (ny - y) / 3, x + ((nx - x) * 2) / 3, y + ((ny - y) * 2) / 3, nx, ny);
    x = nx;
    y = ny;
  };
  const curve = (...v) => {
    s.c.push(...v);
    x = v[4];
    y = v[5];
  };
  line(a - k, -b);
  curve(a - q, -b, a, -b + q, a, -b + k);
  line(a, b - k);
  curve(a, b - q, a - q, b, a - k, b);
  line(-a + k, b);
  curve(-a + q, b, -a, b - q, -a, b - k);
  line(-a, -b + k);
  curve(-a, -b + q, -a + q, -b, -a + k, -b);
  line(0, -b);
  return s;
}

// an open elliptical arc from a0 to a1 (degrees, 0 = top, clockwise)
export function arcSub(rx, ry, a0, a1) {
  const sweep = Math.max(-360, Math.min(360, a1 - a0));
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / 45));
  const st = ((sweep / n) * Math.PI) / 180;
  const k = (4 / 3) * Math.tan(st / 4);
  let a = ((a0 - 90) * Math.PI) / 180;
  const s = { x: Math.cos(a) * rx, y: Math.sin(a) * ry, c: [], closed: Math.abs(sweep) >= 360 };
  for (let i = 0; i < n; i++) {
    const b = a + st;
    s.c.push((Math.cos(a) - k * Math.sin(a)) * rx, (Math.sin(a) + k * Math.cos(a)) * ry, (Math.cos(b) + k * Math.sin(b)) * rx, (Math.sin(b) - k * Math.cos(b)) * ry, Math.cos(b) * rx, Math.sin(b) * ry);
    a = b;
  }
  return s;
}

/** The outline of a shape (all kinds but "chart") around the origin, in its own pixels. */
export function shapeSubs(s) {
  const { w, h } = s;
  if (s.kind === "path") {
    let subs = parsePath(s.d);
    if (s.d2 && s.morph > 0) subs = morph(subs, parsePath(s.d2), s.morph);
    const kx = w / s.vw;
    const ky = h / s.vh;
    return subs.map((x) => mapSub(x, (v) => v * kx - w / 2, (v) => v * ky - h / 2));
  }
  if (s.kind === "ellipse") return [ellipse(w / 2, h / 2)];
  if (s.kind === "line") return parsePath(`M${-w / 2} 0L${w / 2} 0`);
  if (s.kind === "arc") {
    const a0 = s.a0 ?? 0;
    const a1 = s.a1 ?? 360;
    if (Math.abs(a1 - a0) < 1e-3) return [];
    if (s.inner > 0) return [arcSub((w / 2) * (0.5 + s.inner / 2), (h / 2) * (0.5 + s.inner / 2), a0, a1)]; // drawn as a wide stroke
    const a = arcSub(w / 2, h / 2, a0, a1);
    if (a.closed) return [a];
    const t = (v0, v1, k) => v0 + (v1 - v0) * k;
    const [ex, ey] = a.c.slice(-2);
    return [{ x: 0, y: 0, closed: true, c: [t(0, a.x, 1 / 3), t(0, a.y, 1 / 3), t(0, a.x, 2 / 3), t(0, a.y, 2 / 3), a.x, a.y, ...a.c, t(ex, 0, 1 / 3), t(ey, 0, 1 / 3), t(ex, 0, 2 / 3), t(ey, 0, 2 / 3), 0, 0] }];
  }
  if (s.kind === "polygon" || s.kind === "star") {
    const n = s.points * (s.kind === "star" ? 2 : 1);
    let d = "";
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const k = s.kind === "star" && i % 2 ? 0.45 : 1;
      d += `${i ? "L" : "M"}${(Math.cos(a) * (w / 2) * k).toFixed(3)} ${(Math.sin(a) * (h / 2) * k).toFixed(3)}`;
    }
    return parsePath(`${d}Z`);
  }
  return [rect(w, h, s.radius || 0)];
}

/** Adds the outline to a canvas context or Path2D. */
export function tracePath(ctx, subs) {
  for (const s of subs) {
    ctx.moveTo(s.x, s.y);
    for (let i = 0; i < s.c.length; i += 6) ctx.bezierCurveTo(s.c[i], s.c[i + 1], s.c[i + 2], s.c[i + 3], s.c[i + 4], s.c[i + 5]);
    if (s.closed) ctx.closePath();
  }
}

/** Points and running lengths of every sub-path; `step` is the wanted distance between points. */
export function polyline(subs, step = 3) {
  return subs.map((s) => {
    const pts = [s.x, s.y];
    const len = [0];
    let x = s.x;
    let y = s.y;
    let total = 0;
    for (let i = 0; i < s.c.length; i += 6) {
      const [x1, y1, x2, y2, x3, y3] = s.c.slice(i, i + 6);
      const est = Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
      const n = Math.max(1, Math.min(120, Math.ceil(est / step)));
      const [px, py] = [x, y];
      for (let j = 1; j <= n; j++) {
        const t = j / n;
        const u = 1 - t;
        const a = u * u * u;
        const b = 3 * u * u * t;
        const c = 3 * u * t * t;
        const d = t * t * t;
        const nx = a * px + b * x1 + c * x2 + d * x3;
        const ny = a * py + b * y1 + c * y2 + d * y3;
        total += Math.hypot(nx - x, ny - y);
        pts.push(nx, ny);
        len.push(total);
        x = nx;
        y = ny;
      }
    }
    return { pts, len, total, closed: s.closed };
  });
}

// index of the last point whose running length is <= l
function indexAt(len, l) {
  let lo = 0;
  let hi = len.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (len[mid] <= l) lo = mid;
    else hi = mid;
  }
  return lo;
}
function at(line, l) {
  const { pts, len } = line;
  if (len.length < 2) return { x: pts[0], y: pts[1], i: 0, dx: 1, dy: 0 };
  const i = indexAt(len, l);
  const span = len[i + 1] - len[i] || 1e-9;
  const k = Math.max(0, Math.min(1, (l - len[i]) / span));
  const dx = pts[i * 2 + 2] - pts[i * 2];
  const dy = pts[i * 2 + 3] - pts[i * 2 + 1];
  return { x: pts[i * 2] + dx * k, y: pts[i * 2 + 1] + dy * k, i, dx, dy };
}
function slice(line, a, b) {
  const p = at(line, a);
  const q = at(line, b);
  const out = [p.x, p.y];
  for (let i = p.i + 1; i <= q.i; i++) out.push(line.pts[i * 2], line.pts[i * 2 + 1]);
  out.push(q.x, q.y);
  return out;
}

export function trimmed(lines, s, e, offset = 0, sequential = false) {
  const lo = Math.min(s, e);
  const hi = Math.max(s, e);
  const out = [];
  if (hi - lo <= 1e-6) return out;
  // pieces [a, b] of 0..1 after the offset (a piece may wrap around the end)
  const pieces = [];
  if (hi - lo >= 1 - 1e-9) pieces.push([0, 1]);
  else {
    const o = (((lo + offset) % 1) + 1) % 1;
    const end = o + (hi - lo);
    if (end <= 1) pieces.push([o, end]);
    else pieces.push([o, 1], [0, end - 1]);
  }
  const sum = sequential ? lines.reduce((n, l) => n + l.total, 0) : 0;
  let pos = 0;
  for (const l of lines) {
    const part = [];
    for (const [a, b] of pieces) {
      const x = sequential ? a * sum - pos : a * l.total;
      const y = sequential ? b * sum - pos : b * l.total;
      if (y <= 0 || x >= l.total || y - x < 1e-6) continue;
      part.push(slice(l, Math.max(0, x), Math.min(l.total, y)));
    }
    // a wrapped piece of a closed path is one line, not two that meet at the start
    if (part.length === 2 && l.closed && pieces.length === 2) out.push([...part[0], ...part[1].slice(2)]);
    else out.push(...part);
    pos += l.total;
  }
  return out;
}

const POINTS = 96;
function resample(line) {
  const out = [];
  for (let i = 0; i <= POINTS; i++) {
    const p = at(line, (line.total * i) / POINTS);
    out.push(p.x, p.y);
  }
  return out;
}

const morphs = new Map();
/** In-between of two outlines at k (0..1): curve by curve when they match, else over evenly spaced points. */
export function morph(a, b, k) {
  if (k >= 1) return b;
  const same = a.length === b.length && a.every((s, i) => s.c.length === b[i].c.length);
  const mix = (p, q) => p + (q - p) * k;
  if (same) return a.map((s, i) => ({ x: mix(s.x, b[i].x), y: mix(s.y, b[i].y), c: s.c.map((v, j) => mix(v, b[i].c[j])), closed: s.closed }));
  let memo = morphs.get(a);
  if (!memo || memo.b !== b) {
    const la = polyline(a, 2);
    const lb = polyline(b, 2);
    const pairs = [];
    for (let i = 0; i < Math.max(la.length, lb.length); i++) pairs.push([la[Math.min(i, la.length - 1)], lb[Math.min(i, lb.length - 1)]]);
    memo = { b, pairs: pairs.filter(([x, y]) => x && y).map(([x, y]) => [resample(x), resample(y), x.closed]) };
    if (morphs.size > 60) morphs.clear();
    morphs.set(a, memo);
  }
  return memo.pairs.map(([p, q, closed]) => {
    const s = { x: mix(p[0], q[0]), y: mix(p[1], q[1]), c: [], closed };
    for (let i = 2; i < p.length; i += 2) {
      const x = mix(p[i], q[i]);
      const y = mix(p[i + 1], q[i + 1]);
      s.c.push(x, y, x, y, x, y);
    }
    return s;
  });
}

const lengths = new Map();
export function pathLine(d) {
  let l = lengths.get(d);
  if (!l) {
    l = polyline(parsePath(d), 2)[0] || { pts: [0, 0], len: [0], total: 0 };
    if (lengths.size > 200) lengths.clear();
    lengths.set(d, l);
  }
  return l;
}
export function pointAt(d, p) {
  const l = pathLine(d);
  const f = p > 1 || p < 0 ? ((p % 1) + 1) % 1 || (p > 0 ? 1 : 0) : p;
  const q = at(l, f * l.total);
  return { x: q.x, y: q.y, angle: (Math.atan2(q.dy, q.dx) * 180) / Math.PI };
}

/** Bounding box of path data: { x, y, w, h }. */
export function pathBox(d) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const l of polyline(parsePath(d), 2))
    for (let i = 0; i < l.pts.length; i += 2) {
      x0 = Math.min(x0, l.pts[i]);
      x1 = Math.max(x1, l.pts[i]);
      y0 = Math.min(y0, l.pts[i + 1]);
      y1 = Math.max(y1, l.pts[i + 1]);
    }
  return x1 >= x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}
