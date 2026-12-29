// Strokes as they are stored in a document: few points, small whole numbers.
//
//   packInk(strokes) → { ink: [[width, x, y, p, t, dx, dy, p, dt, …]], x, y, w, h, start, end }
//   unpackInk(ink, sx, sy) → [{ width, points: [[x, y, pressure, seconds]] }]
//
// x and y in tenths of a pixel from the top left corner of the ink, pressure 0..100, time in hundredths of a second from
// the first stroke. The first point of a stroke is absolute, the others are differences. A stroke keeps the points that
// its curve needs; unpackInk puts a smooth curve through them again (docs/office-board.md ▸ Handwriting).
const MAX_POINTS = 20000;

/** Indexes of the points needed to stay within `tol` px (position) and 0.06 (pressure). */
function needed(pts, width, tol) {
  const keep = new Set([0, pts.length - 1]);
  const walk = (a, b) => {
    if (b - a < 2) return;
    const [A, B] = [pts[a], pts[b]];
    const len2 = (B[0] - A[0]) ** 2 + (B[1] - A[1]) ** 2;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const p = pts[i];
      const k = len2 ? Math.max(0, Math.min(1, ((p[0] - A[0]) * (B[0] - A[0]) + (p[1] - A[1]) * (B[1] - A[1])) / len2)) : 0;
      const off = Math.hypot(p[0] - A[0] - (B[0] - A[0]) * k, p[1] - A[1] - (B[1] - A[1]) * k) / tol;
      const heavy = Math.abs(p[2] - A[2] - (B[2] - A[2]) * k) / 0.06;
      const d = Math.max(off, heavy);
      if (d > worst) [worst, at] = [d, i];
    }
    if (worst <= 1) return;
    keep.add(at);
    walk(a, at);
    walk(at, b);
  };
  walk(0, pts.length - 1);
  return [...keep].sort((a, b) => a - b);
}

/** @param {{ points: number[][], width: number }[]} strokes absolute points [x, y, pressure, seconds] */
export function packInk(strokes, { tolerance = 0.25 } = {}) {
  const all = strokes.flatMap((s) => s.points);
  const x = Math.min(...all.map((p) => p[0]));
  const y = Math.min(...all.map((p) => p[1]));
  const start = Math.min(...strokes.map((s) => s.points[0][3]));
  const end = Math.max(...strokes.map((s) => s.points[s.points.length - 1][3]));
  const ink = strokes.map((s) => {
    const out = [Math.round(s.width * 100) / 100];
    let last = [0, 0, 0];
    for (const i of needed(s.points, s.width, tolerance)) {
      const p = s.points[i];
      const now = [Math.round((p[0] - x) * 10), Math.round((p[1] - y) * 10), Math.round((p[3] - start) * 100)];
      out.push(now[0] - last[0], now[1] - last[1], Math.round(p[2] * 100), now[2] - last[2]);
      last = now;
    }
    return out;
  });
  return { ink, x, y, w: Math.max(...all.map((p) => p[0])) - x, h: Math.max(...all.map((p) => p[1])) - y, start, end };
}

/** Ink from a file or another person: whole numbers in range, or [] when nothing can be read. */
export function cleanInk(raw) {
  const ok = (v) => Number.isFinite(v) && Math.abs(v) < 1e6;
  let points = 0;
  return (Array.isArray(raw) ? raw : []).filter((s) => Array.isArray(s) && s.length >= 5 && s.length % 4 === 1 && s.every(ok) && (points += (s.length - 1) / 4) <= MAX_POINTS);
}

/** Reads stored ink, scaled by (sx, sy). Damaged strokes are left out, never thrown about. */
export function unpackInk(ink, sx = 1, sy = 1) {
  const out = [];
  let budget = MAX_POINTS;
  for (const s of Array.isArray(ink) ? ink : []) {
    if (!Array.isArray(s) || s.length < 5 || !s.every(Number.isFinite)) continue;
    const raw = [];
    let [x, y, t] = [0, 0, 0];
    for (let i = 1; i + 3 < s.length && budget > 0; i += 4, budget--) {
      x += s[i];
      y += s[i + 1];
      t += s[i + 3];
      raw.push([(x / 10) * sx, (y / 10) * sy, Math.max(0, Math.min(1, s[i + 2] / 100)), t / 100]);
    }
    out.push({ width: Math.max(0, Math.min(400, s[0])) * Math.sqrt(Math.abs(sx * sy)), points: smooth(raw) });
  }
  return out;
}

/** A centripetal curve through the kept points (Catmull-Rom), about every 2 px. Sharp turns stay sharp. */
function smooth(P) {
  if (P.length < 3) return P;
  const out = [P[0]];
  const gap = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-3;
  for (let i = 0; i + 1 < P.length; i++) {
    const [b, c] = [P[i], P[i + 1]];
    const a = P[i - 1] || [2 * b[0] - c[0], 2 * b[1] - c[1]];
    const d = P[i + 2] || [2 * c[0] - b[0], 2 * c[1] - b[1]];
    const [t1, t2, t3] = [gap(a, b), gap(b, c), gap(c, d)];
    const n = Math.min(40, Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 2)));
    const tangent = (k) => [
      t2 * ((b[k] - a[k]) / t1 - (c[k] - a[k]) / (t1 + t2) + (c[k] - b[k]) / t2),
      t2 * ((c[k] - b[k]) / t2 - (d[k] - b[k]) / (t2 + t3) + (d[k] - c[k]) / t3),
    ];
    const [[mx0, mx1], [my0, my1]] = [tangent(0), tangent(1)];
    // the more the line turns at a point, the less the curve swings there: corners stay corners, without a bulge
    const calm = (p, q, r) => {
      const [u, v] = [[q[0] - p[0], q[1] - p[1]], [r[0] - q[0], r[1] - q[1]]];
      const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
      return 0.9 * Math.max(0, Math.min(1, (1.25 - turn) / 0.6));
    };
    const [k0, k1] = [calm(a, b, c), calm(b, c, d)];
    for (let j = 1; j <= n; j++) {
      const u = j / n;
      const [h1, h2, h3, h4] = [2 * u ** 3 - 3 * u * u + 1, u ** 3 - 2 * u * u + u, -2 * u ** 3 + 3 * u * u, u ** 3 - u * u];
      out.push([h1 * b[0] + h2 * k0 * mx0 + h3 * c[0] + h4 * k1 * mx1, h1 * b[1] + h2 * k0 * my0 + h3 * c[1] + h4 * k1 * my1, b[2] + (c[2] - b[2]) * u, b[3] + (c[3] - b[3]) * u]);
    }
  }
  return out;
}

/** The part of a stroke that is written `seconds` after the start, or null when it has not begun. */
export function strokeUntil(stroke, seconds) {
  const P = stroke.points;
  if (!P.length || P[0][3] > seconds) return null;
  if (P[P.length - 1][3] <= seconds) return stroke;
  let n = 1;
  while (n < P.length && P[n][3] <= seconds) n++;
  return { ...stroke, points: P.slice(0, n) };
}
