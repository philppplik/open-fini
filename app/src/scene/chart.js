// Scene Studio charts (docs/scene-studio.md ▸ Charts): the shape kind "chart" draws bars, lines, an area or a donut
// from one row of values, with a build-up progress p (0..1). Everything adapts to the number of rows, so the data can change.
//   drawChart(ctx, shape, { font })    centered on the origin, shape.w × shape.h
// shape.chart: { type, data: [{ l, v, c? }], pal, ink (text), hi (color of the largest value), size, gap, r, max, dec,
//   grp, pre, post, lw, noLabels, noValues, grid }; shape.fill = main color. A chart with `table` is drawn by scene/plot.js.
import { ease } from "./keyframes.js";
import { formatNumber } from "./type.js";
import { drawPlot } from "./plot.js";

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const OUT = [0.16, 1, 0.3, 1];
/** Progress of row i of n: rows start one after another and overlap. */
export const rowProgress = (p, i, n) => ease(OUT, clamp01(n > 1 ? (p * 1.8 - (i / (n - 1)) * 0.8) : p));
/** A round upper end of the value axis. */
export function niceMax(v) {
  if (!(v > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((x) => x * e).find((x) => x >= v - 1e-9);
}

const alpha = (hex, a) => {
  const n = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3") : hex.slice(0, 7);
  return n + Math.round(clamp01(a) * 255).toString(16).padStart(2, "0");
};

export function drawChart(ctx, s, { font }) {
  const k = s.chart;
  if (k.table) return drawPlot(ctx, s, { font });
  const data = k.data;
  if (!data.length) return;
  const p = s.p ?? 1;
  const n = data.length;
  const W = s.w;
  const H = s.h;
  const L = -W / 2;
  const T = -H / 2;
  const size = k.size ?? 28;
  const ink = k.ink || "#ffffff";
  const main = s.fill || "#3b82f6";
  const top = data.reduce((a, r) => Math.max(a, r.v), 0);
  const best = data.findIndex((r) => r.v === top);
  const color = (r, i) => r.c || (k.hi && i === best ? k.hi : k.pal?.length ? k.pal[i % k.pal.length] : main);
  const fmt = (v) => formatNumber(v, { dec: k.dec ?? (data.some((r) => r.v % 1) ? 1 : 0), grp: k.grp ?? "", pre: k.pre, post: k.post });
  const max = k.max || niceMax(top);
  const text = (str, x, y, { align = "center", weight = 500, a = 1, sz = size, max: mw = Infinity } = {}) => {
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.fillStyle = ink;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.font = font(weight, sz);
    const w = ctx.measureText(str).width;
    if (w > mw) ctx.font = font(weight, Math.max(6, (sz * mw) / w));
    ctx.fillText(str, x, y);
    ctx.restore();
  };
  const round = (x, y, w, h, r) => {
    ctx.beginPath();
    const q = Math.max(0, Math.min(k.r ?? 8, Math.abs(w) / 2, Math.abs(h)));
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r(q));
    else ctx.rect(x, y, w, h);
    ctx.fill();
  };

  if (k.type === "donut") {
    const sum = data.reduce((a, r) => a + Math.max(0, r.v), 0) || 1;
    const R = Math.min(k.noLabels ? W : W * 0.5, H) / 2;
    const cx = k.noLabels ? 0 : L + R;
    const lw = R * 0.34;
    let a = -Math.PI / 2;
    const sweep = ease([0.65, 0, 0.35, 1], clamp01(p * 1.15)) * Math.PI * 2;
    const gapA = n > 1 ? 0.02 : 0;
    data.forEach((r, i) => {
      const full = (Math.max(0, r.v) / sum) * Math.PI * 2;
      const b = Math.min(a + full, -Math.PI / 2 + sweep);
      if (b - a > gapA) {
        ctx.beginPath();
        ctx.arc(cx, 0, R - lw / 2, a + gapA, b - gapA);
        ctx.strokeStyle = r.c || (k.pal?.length ? k.pal[i % k.pal.length] : alpha(main, 1 - (i / n) * 0.75));
        ctx.lineWidth = lw;
        ctx.lineCap = "butt";
        ctx.stroke();
      }
      a += full;
      if (!k.noLabels) {
        const q = rowProgress(p, i, n);
        const rowH = Math.min(size * 1.9, H / n);
        const y = (i - (n - 1) / 2) * rowH;
        const x = cx + R + size * 1.6;
        ctx.save();
        ctx.globalAlpha *= q;
        ctx.fillStyle = r.c || (k.pal?.length ? k.pal[i % k.pal.length] : alpha(main, 1 - (i / n) * 0.75));
        ctx.beginPath();
        ctx.arc(x, y, size * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        text(r.l, x + size, y + size * 0.35, { align: "left", a: q, max: Math.max(size * 2, W / 2 - x - size * (k.noValues ? 1 : 1.4) - (k.noValues ? 0 : fmt(r.v).length * size * 0.62)) });
        if (!k.noValues) text(fmt(r.v * q), W / 2, y + size * 0.35, { align: "right", weight: 700, a: q });
      }
    });
    return;
  }

  if (k.type === "hbar") {
    const row = H / n;
    ctx.font = font(500, size);
    const lab = k.noLabels ? 0 : Math.min(W * 0.36, Math.max(...data.map((r) => ctx.measureText(r.l).width)) + size);
    ctx.font = font(700, size);
    const val = k.noValues ? 0 : Math.max(...data.map((r) => ctx.measureText(fmt(r.v)).width)) + size * 0.6;
    const bw = W - lab - val;
    data.forEach((r, i) => {
      const q = rowProgress(p, i, n);
      const h = row * (1 - (k.gap ?? 0.35));
      const y = T + row * i + (row - h) / 2;
      const w = Math.max(0, (bw * Math.max(0, r.v)) / max) * q;
      ctx.fillStyle = color(r, i);
      round(L + lab, y, w, h, (z) => [0, z, z, 0]);
      if (lab) text(r.l, L, y + h / 2 + size * 0.35, { align: "left", a: clamp01(q * 2), max: lab - size * 0.6 });
      if (val) text(fmt(r.v * q), L + lab + w + size * 0.45, y + h / 2 + size * 0.35, { align: "left", weight: 700, a: clamp01(q * 3) });
    });
    return;
  }

  const foot = k.noLabels ? 0 : size * 1.7;
  const head = k.noValues ? 0 : size * 1.5;
  const ph = H - foot - head;
  const base = T + head + ph;
  if (k.grid) {
    ctx.save();
    ctx.strokeStyle = alpha(ink, 0.14);
    ctx.lineWidth = Math.max(1, size * 0.05);
    for (let i = 0; i <= 4; i++) {
      const y = base - (ph * i) / 4;
      ctx.beginPath();
      ctx.moveTo(L, y);
      ctx.lineTo(L + W * ease(OUT, clamp01(p * 2.5 - i * 0.12)), y);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (k.type === "bar") {
    const col = W / n;
    const w = col * (1 - (k.gap ?? 0.35));
    data.forEach((r, i) => {
      const q = rowProgress(p, i, n);
      const h = Math.max(0, (ph * Math.max(0, r.v)) / max) * q;
      const x = L + col * i + (col - w) / 2;
      ctx.fillStyle = color(r, i);
      round(x, base - h, w, h, (z) => [z, z, 0, 0]);
      if (foot) text(r.l, x + w / 2, base + size * 1.3, { a: clamp01(q * 2), max: col * 0.96 });
      if (head) text(fmt(r.v * q), x + w / 2, base - h - size * 0.5, { weight: 700, a: clamp01(q * 3), max: col * 0.98 });
    });
    return;
  }

  // line and area: a smooth monotone curve through the points
  const pad = Math.max(size * 0.8, k.lw ?? 6);
  const X = (i) => L + pad + ((W - pad * 2) * i) / Math.max(1, n - 1);
  const low = data.reduce((a, r) => Math.min(a, r.v), Infinity);
  const min = low > 0 && low > max * 0.5 ? low - (max - low) * 0.6 : Math.min(0, low);
  const Y = (v) => base - (ph * (v - min)) / (max - min || 1);
  const pts = data.map((r, i) => [X(i), Y(r.v)]);
  const slope = pts.map((q, i) => {
    if (i === 0 || i === n - 1) return 0;
    const a = (q[1] - pts[i - 1][1]) / (q[0] - pts[i - 1][0]);
    const b = (pts[i + 1][1] - q[1]) / (pts[i + 1][0] - q[0]);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const trace = () => {
    ctx.moveTo(...pts[0]);
    for (let i = 1; i < n; i++) {
      const d = (pts[i][0] - pts[i - 1][0]) / 3;
      ctx.bezierCurveTo(pts[i - 1][0] + d, pts[i - 1][1] + slope[i - 1] * d, pts[i][0] - d, pts[i][1] - slope[i] * d, ...pts[i]);
    }
  };
  const q = ease([0.65, 0, 0.35, 1], clamp01(p * 1.2));
  const edge = L + pad + (W - pad * 2) * q;
  ctx.save();
  ctx.beginPath();
  ctx.rect(L - pad, T - H, edge - L + pad, H * 3);
  ctx.clip();
  if (k.type === "area") {
    const g = ctx.createLinearGradient(0, base - ph, 0, base);
    g.addColorStop(0, alpha(main, 0.55));
    g.addColorStop(1, alpha(main, 0));
    ctx.beginPath();
    trace();
    ctx.lineTo(pts[n - 1][0], base);
    ctx.lineTo(pts[0][0], base);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
  }
  ctx.beginPath();
  trace();
  ctx.strokeStyle = main;
  ctx.lineWidth = k.lw ?? 6;
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
  const col = W / n;
  data.forEach((r, i) => {
    const on = clamp01((q * 1.06 - i / Math.max(1, n - 1)) / 0.06);
    if (foot) text(r.l, pts[i][0], base + size * 1.3, { a: clamp01(p * 3 - i / n), max: col * 0.96 });
    if (on <= 0) return;
    const last = i === n - 1;
    const strong = i === best || last;
    ctx.fillStyle = k.hi && i === best ? k.hi : main;
    ctx.beginPath();
    ctx.arc(...pts[i], (k.lw ?? 6) * (strong ? 1.7 : 1.05) * ease("back", on), 0, Math.PI * 2);
    ctx.fill();
    if (head && (strong || n <= 6)) text(fmt(r.v), pts[i][0], pts[i][1] - size * 0.85, { weight: 700, a: on, max: col * 1.4 });
  });
}
