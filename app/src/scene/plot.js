// Scene Studio charts from tables (docs/scene-studio.md ▸ Charts): lines, areas, columns, stacked columns, bars, steps to
// a sum, candles, rankings, heat maps, tile maps, rings, lists and a live number. scene/chart.js hands a chart shape over
// as soon as it holds a table (scene/table.js); the older kinds with one row of values stay there and are not changed.
//
//   drawPlot(ctx, shape, { font })     centered on the origin, shape.w × shape.h; shape.p = 0..1 runs through the data
//   shape.chart: { type, table, run "draw"|"live", fmt, loc, dec, pal, ink, paper, up, down, size, zero, tag, map, ref, refl, top, hi }
// Invariants: columns, bars and areas start at zero; an axis that starts elsewhere shows its numbers; gains and losses
// carry a sign or an arrow besides their color. Pure: the same shape gives the same picture.
import { ease } from "./keyframes.js";
import { formatValue, defaultDec } from "./numfmt.js";
import { axisLevels, niceLabel } from "./table.js";
import { inkOn, mixColor } from "./color.js";
import { TILE_MAPS } from "./tile-maps.js";

export const PLOT_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#9887ef"];
const NB = "\u00a0";
const OUT = [0.16, 1, 0.3, 1];
const IO = [0.65, 0, 0.35, 1];
const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => {
  const t = c01((x - a) / (b - a || 1));
  return t * t * (3 - 2 * t);
};
const niceStep = (x) => {
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  return [1, 2, 2.5, 5, 10].map((k) => k * e).find((s) => s >= x * 0.999) || 10 * e;
};
/** Decimals that show a step exactly (at most 4). */
const stepDec = (s) => [0, 1, 2, 3].find((d) => Math.abs(s * 10 ** d - Math.round(s * 10 ** d)) < 1e-6) ?? 4;

export function drawPlot(ctx, s, { font }) {
  const k = s.chart;
  const tb = k.table;
  if (!tb?.rows.length) return;
  const { rows, cols } = tb;
  const n = rows.length;
  const p = c01(s.p ?? 1);
  const W = s.w;
  const H = s.h;
  const L = -W / 2;
  const T = -H / 2;
  const size = k.size ?? 28;
  // nothing is smaller than `least`: the template sets it from the height of the picture
  const least = k.least || 0;
  const small = Math.max(size * 0.84, least);
  const ink = k.ink || "#ffffff";
  const main = s.fill || PLOT_COLORS[0];
  const loc = k.loc || "en";
  const paper = k.paper || (inkOn(ink) === "#ffffff" ? "#ffffff" : "#101418");
  // whether a rise is good news decides the colors; the sign and the arrow always tell the direction
  const [good, bad] = [k.up || "#19b37d", k.down || "#f0596a"];
  const [up, down] = k.rise === "bad" ? [bad, good] : k.rise === "neutral" ? [mixColor(paper, ink, 0.7), mixColor(paper, ink, 0.42)] : [good, bad];
  const ser = cols.slice(1).map((_, i) => i + 1);
  const color = (i) => k.pal?.[i % k.pal.length] || (i === 0 ? main : PLOT_COLORS[i % PLOT_COLORS.length]);
  const biggest = rows.reduce((a, r) => r.slice(1).reduce((b, v) => Math.max(b, Math.abs(v ?? 0)), a), 0);
  const fmt = (v, o = {}) => formatValue(v, { fmt: k.fmt, loc, dec: k.dec, scale: biggest, ...o });
  // the line above the chart says what is measured, so numbers at an axis do without “points”
  const tick = (v, dec) => fmt(v, { dec, ...(k.fmt === "pts" ? { fmt: "" } : {}) });
  const unit = /short$/.test(k.fmt || "") ? [1e12, 1e9, 1e6, 1e3].find((u) => biggest >= u) || 1 : 1;
  const width = (str, weight, sz) => {
    ctx.font = font(weight, sz);
    return ctx.measureText(str).width;
  };
  const text = (str, x, y, { align = "center", weight = 500, a = 1, sz = size, max = Infinity, fill = ink, halo = false } = {}) => {
    if (a <= 0.01 || str === "") return 0;
    const w = width(str, weight, sz);
    const f = w > max ? Math.max(Math.min(1, (least || sz * 0.3) / sz), max / w) : 1;
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.font = font(weight, sz * f);
    if (halo) {
      ctx.fillStyle = paper;
      ctx.fillRect(x - (w * f) / 2 - sz * 0.22, y - sz * 0.92, w * f + sz * 0.44, sz * 1.2);
      ctx.fillStyle = ink;
    }
    ctx.fillText(str, x, y);
    ctx.restore();
    return w * f;
  };
  // a name on one line, cut with an ellipsis when it would have to become too small to read
  const name = (str, x, y, o) => {
    const { max = Infinity, weight = 500, sz = size } = o;
    const low = Math.max(o.least ?? 0.78, least / sz);
    if (width(str, weight, sz) * low > max) {
      let cut = str;
      while (cut.length > 1 && width(`${cut}…`, weight, sz * low) > max) cut = cut.slice(0, -1);
      str = `${cut.trimEnd()}…`;
    }
    return text(str, x, y, o);
  };
  // the two halves of a name, parted at the space or hyphen nearest to its middle
  const halve = (q) => {
    const at = [...q.matchAll(/[ -]/g)].map((z) => z.index + (z[0] === "-" ? 1 : 0)).sort((x, y) => Math.abs(x - q.length / 2) - Math.abs(y - q.length / 2))[0];
    return at === undefined ? [q] : [q.slice(0, at).trim(), q.slice(at).trim()];
  };
  // a name that goes on two lines before it is cut; y is the baseline of one line
  const name2 = (str, x, y, o) => {
    const { max = Infinity, weight = 500, sz = size } = o;
    const parts = width(str, weight, sz) * Math.max(0.86, least / sz) > max ? halve(str) : [str];
    parts.forEach((q, i) => name(q, x, y + (i - (parts.length - 1) / 2) * sz * 1.06, o));
  };
  const box = (x, y, w, h, r, fill, a = 1) => {
    if (!(Math.abs(w) > 0.01) || !(Math.abs(h) > 0.01) || a <= 0) return;
    if (w < 0) [x, w] = [x + w, -w];
    if (h < 0) [y, h] = [y + h, -h];
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.fillStyle = fill;
    ctx.beginPath();
    const q = (Array.isArray(r) ? r : [r, r, r, r]).map((v) => Math.min(v, w / 2, h));
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, q);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.restore();
  };
  const hair = (x0, y0, x1, y1, a, lw = Math.max(1, size * 0.045), dash = null, c = ink) => {
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.strokeStyle = c;
    ctx.lineWidth = lw;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  };
  // an up or down arrow besides the color
  const arrow = (x, y, d, dir, c) => {
    ctx.save();
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(x, y - (dir * d) / 2);
    ctx.lineTo(x + d * 0.55, y + (dir * d) / 2);
    ctx.lineTo(x - d * 0.55, y + (dir * d) / 2);
    ctx.fill();
    ctx.restore();
  };
  const dot = (x, y, r, c, a = 1) => {
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  /** Value of column c at the fractional row h; a gap keeps the last value. */
  const at = (h, c) => {
    const i = Math.min(n - 1, Math.floor(h));
    let a = null;
    for (let j = i; j >= 0 && a === null; j--) a = rows[j][c];
    if (a === null) return null;
    const b = i + 1 < n ? rows[i + 1][c] : null;
    return b === null ? a : a + (b - a) * (h - i);
  };
  const r = k.r ?? size * 0.14;

  /** The value axis: grid lines with their numbers on the left. */
  function yAxis(lo, hi, top, base, x0, x1, a = 1) {
    const span = hi - lo || 1;
    const st = niceStep((span * Math.max(size * 2.4, (base - top) / 6)) / (base - top));
    const Y = (v) => base - ((v - lo) / span) * (base - top);
    const dec = stepDec(st / unit);
    for (let i = Math.ceil(lo / st - 1e-9); i * st <= hi + st * 1e-6; i++) {
      const y = Y(i * st);
      hair(x0, y, x1, y, a * (i === 0 ? 0.5 : 0.15));
      text(tick(i * st, dec), L, y + small * 0.35, { align: "left", sz: small, a: a * 0.66 });
    }
    return Y;
  }
  const axisRoom = (lo, hi) => {
    const st = niceStep((hi - lo || 1) / 5);
    const dec = stepDec(st / unit);
    return Math.max(...[lo, hi, 0].map((v) => width(tick(Math.round(v / st) * st, dec), 500, small))) + size * 0.7;
  };
  /** Names under the plot: the finest level that has room; its names fade softly while the room shrinks. */
  function xAxis(X, x0, x1, y, last, a = 1, plot = x1 - x0) {
    const levels = axisLevels(rows, loc);
    // when no level has room for two names in the finished chart, the first and the current row are named instead
    const room = (all) => (plot * (all[all.length - 1].i - all[0].i)) / Math.max(1, n - 1) / (all.length - 1);
    const fits = (all) => all.length > 1 && room(all) >= (Math.max(...all.slice(0, 60).map((q) => width(q.s, 500, small))) + size * 0.9) * 1.08;
    if (n > 1 && !levels.some(fits)) {
      const say = (i) => niceLabel(/^\d{4}-\d\d-\d\d$/.test(rows[i][0]) && n > 20 ? rows[i][0].slice(0, 7) : rows[i][0], loc);
      const i = Math.min(n - 1, Math.floor(last + 1e-6));
      const o = { sz: small, a: a * 0.72 };
      const w0 = text(say(0), x0, y, { ...o, align: "left" });
      const w1 = width(say(i), 500, small);
      const x = Math.min(x1, X(i) + w1 / 2);
      if (say(i) !== say(0)) text(say(i), x, y, { ...o, align: "right", a: o.a * smooth(0, size, x - w1 - x0 - w0 - size * 0.4) });
      return;
    }
    for (let j = 0; j < levels.length; j++) {
      const all = levels[j];
      const next = levels[j + 1];
      const need = Math.max(...all.slice(0, 60).map((q) => width(q.s, 500, small))) + size * 0.9;
      const gap = all.length > 1 ? (X(all[all.length - 1].i) - X(all[0].i)) / (all.length - 1) : Infinity;
      const vis = smooth(need, need * 1.15, gap);
      if (vis <= 0 && next) continue;
      for (const q of all) {
        if (q.i > last + 0.001) break;
        const w = width(q.s, 500, small) / 2;
        const x = Math.max(x0 + w, Math.min(x1 - w, X(q.i)));
        text(q.s, x, y, { sz: small, a: a * 0.72 * (!next || next.some((z) => z.i === q.i) ? 1 : vis) * smooth(0, 0.6, last - q.i + 0.2) });
      }
      return;
    }
  }

  // ------------------------------------------------------------------------------------------ lines, areas, candles
  if (k.type === "line" || k.type === "area" || k.type === "candles") {
    const candles = k.type === "candles";
    const live = k.run === "live";
    const h = (n - 1) * p;
    const X1 = live ? Math.max(h, Math.min(n - 1, Math.max(3, (n - 1) * 0.16))) : n - 1;
    const [cO, cH, cL, cC] = [1, 2, 3, 4].map((c) => Math.min(c, cols.length - 1));
    const used = candles ? [cH, cL] : ser;
    const range = (last) => {
      let [a, b] = [Infinity, -Infinity];
      const add = (v) => v !== null && ([a, b] = [Math.min(a, v), Math.max(b, v)]);
      for (let i = 0; i <= Math.min(n - 1, Math.floor(last + 1e-9)); i++) for (const c of used) add(rows[i][c]);
      for (const c of used) add(at(last, c));
      return [a, b];
    };
    const [allLo, allHi] = range(n - 1);
    const zero = k.zero || k.type === "area" || (allLo >= 0 && allLo < allHi * 0.25);
    let [lo, hi] = live ? range(X1) : [allLo, allHi];
    if (k.ref !== undefined && !live) [lo, hi] = [Math.min(lo, k.ref), Math.max(hi, k.ref)];
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.1;
    if (zero) [lo, hi] = [lo < 0 ? lo - pad : 0, Math.max(0, hi) + pad];
    else [lo, hi] = [lo - pad, hi + pad];
    const intro = ease(OUT, c01(p * (live ? 14 : 6)));
    const left = axisRoom(allLo, allHi);
    const label = (c) => (ser.length > 1 && !candles ? cols[c] : "");
    const dTag = k.dec ?? defaultDec(k.fmt);
    const tagText = (v) => fmt(v, { dec: dTag });
    const wideTag = Math.max(width(tagText(allHi), 700, size), width(tagText(allLo), 700, size));
    const tagRoom = k.noTag ? size * 0.5 : wideTag + (candles ? 0 : Math.max(...ser.map((c) => (label(c) ? Math.min(W * 0.22, width(label(c), 500, small)) + size * 0.4 : 0)))) + size * 1.6;
    const x0 = L + left;
    const x1 = W / 2 - tagRoom;
    const top = T + size * 0.6;
    const base = T + H - size * 1.9;
    const bw = candles ? (x1 - x0) / (X1 + 1) : 0;
    const X = (i) => x0 + bw / 2 + ((x1 - x0 - bw) * i) / Math.max(1e-6, X1);
    const Y = yAxis(lo, hi, top, base, x0, x1 + size * 0.2, intro);
    xAxis(X, L, W / 2, T + H - size * 0.35, live ? h : n, intro, X(X1) - X(0));
    if (k.ref !== undefined && k.ref >= lo && k.ref <= hi) {
      // it runs along with the course, so it never crosses the names at the heads
      hair(x0, Y(k.ref), Math.min(X(h), x0 + (x1 - x0) * intro), Y(k.ref), 0.75, Math.max(1.5, size * 0.07), [size * 0.3, size * 0.25]);
      if (k.refl) text(k.refl, x0 + size * 0.2, Y(k.ref) - size * 0.4, { align: "left", sz: small, a: intro });
    }
    const tags = [];
    if (candles) {
      const w = Math.max(1.5, Math.min(bw * 0.68, size * 1.6));
      for (let i = 0; i <= Math.min(n - 1, Math.floor(h + 1e-9) + 1); i++) {
        const q = c01(h - i + 1);
        const [o, hh, ll, cl] = [rows[i][cO], rows[i][cH], rows[i][cL], rows[i][cC]];
        if (q <= 0 || [o, hh, ll, cl].includes(null)) continue;
        // the newest candle moves: open, one extreme, the other, close
        const way = cl >= o ? [o, ll, hh, cl] : [o, hh, ll, cl];
        const j = Math.min(2, Math.floor(q * 3));
        const now = way[j] + (way[j + 1] - way[j]) * (q * 3 - j);
        const seen = [...way.slice(0, j + 1), now];
        const rise = now >= o;
        const c = rise ? up : down;
        const x = X(i);
        const wick = Math.max(1.5, w * 0.13);
        const [y0, y1] = [Y(Math.max(...seen)), Y(Math.min(...seen))];
        box(x - wick / 2, y0, wick, y1 - y0, 0, c);
        const yt = Y(Math.max(o, now));
        const bh = Math.max(wick, Math.abs(Y(o) - Y(now)));
        box(x - w / 2, yt, w, bh, w * 0.12, c);
        // rising candles are hollow, so they differ without color
        const e = Math.max(1.5, w * 0.15);
        if (rise && w > size * 0.3 && bh > e * 2.6) box(x - w / 2 + e, yt + e, w - e * 2, bh - e * 2, w * 0.05, paper);
        tags[0] = { v: now, y: Y(now), x, c };
      }
    } else {
      const lw = Math.max(3, size * (ser.length > 1 ? 0.15 : 0.19)) * (k.lw ?? 1);
      // the first column is the subject and lies on top
      for (const c of [...ser].reverse()) {
        const hv = at(h, c);
        if (hv === null) continue;
        const col = color(c - 1);
        const last = Math.floor(h + 1e-9);
        const pts = [];
        for (let i = 0; i <= last; i++) if (rows[i][c] !== null) pts.push([X(i), Y(rows[i][c])]);
        const head = [X(h), Y(hv)];
        if (h > last) pts.push(head);
        const trace = () => pts.forEach((q, i) => (i ? ctx.lineTo(...q) : ctx.moveTo(...q)));
        if (k.type === "area" && pts.length > 1) {
          const foot = Y(Math.max(lo, 0));
          const g = ctx.createLinearGradient(0, top, 0, base);
          g.addColorStop(0, `${col.slice(0, 7)}${ser.length > 1 ? "38" : "88"}`);
          g.addColorStop(1, `${col.slice(0, 7)}0a`);
          ctx.beginPath();
          trace();
          ctx.lineTo(pts[pts.length - 1][0], foot);
          ctx.lineTo(pts[0][0], foot);
          ctx.closePath();
          ctx.fillStyle = g;
          ctx.fill();
        }
        ctx.beginPath();
        trace();
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.lineJoin = ctx.lineCap = "round";
        ctx.stroke();
        tags.push({ v: hv, y: head[1], x: head[0], c: col, name: label(c), dot: lw });
      }
    }
    if (!tags.length || intro <= 0) return;
    // the tags at the heads keep apart from each other
    tags.sort((a, b) => a.y - b.y);
    for (const q of tags) q.ty = q.y;
    const line = size * 1.5;
    for (let it = 0; it < 16; it++)
      for (let i = 1; i < tags.length; i++) {
        const m = (line - (tags[i].ty - tags[i - 1].ty)) / 2;
        if (m > 0) [tags[i - 1].ty, tags[i].ty] = [tags[i - 1].ty - m, tags[i].ty + m];
      }
    const over = Math.max(0, tags[tags.length - 1].ty - base) || Math.min(0, tags[0].ty - top);
    for (const q of tags) {
      q.ty -= over;
      if (q.dot) {
        dot(q.x, q.y, q.dot * 2.4, q.c, 0.24);
        dot(q.x, q.y, q.dot * 1.25, q.c);
      }
      if (k.noTag) continue;
      const str = tagText(q.v);
      const w = width(str, 700, size);
      const tx = q.x + bw / 2 + size * 0.8;
      if (tags.length > 1) {
        text(str, tx, q.ty + size * 0.355, { align: "left", weight: 700, a: intro });
        name(q.name, tx + w + size * 0.4, q.ty + size * 0.355, { align: "left", sz: small, a: intro * 0.85, max: W / 2 - tx - w - size * 0.4 });
        continue;
      }
      hair(x0, q.y, q.x, q.y, 0.55 * intro, Math.max(1, size * 0.05), [size * 0.12, size * 0.2], q.c);
      const hh = size * 1.6;
      ctx.save();
      ctx.globalAlpha *= intro;
      ctx.fillStyle = q.c;
      ctx.beginPath();
      ctx.moveTo(tx - size * 0.36, q.ty);
      ctx.lineTo(tx + size * 0.1, q.ty - size * 0.36);
      ctx.lineTo(tx + size * 0.1, q.ty + size * 0.36);
      ctx.fill();
      ctx.restore();
      box(tx, q.ty - hh / 2, w + size * 0.8, hh, size * 0.28, q.c, intro);
      text(str, tx + size * 0.4 + w / 2, q.ty + size * 0.355, { weight: 700, fill: inkOn(q.c), a: intro });
    }
    return;
  }

  // the part of the time that belongs to row i of m; they start one after another
  const rowP = (i, m = n, spread = 0.55) => c01((p - (m > 1 ? (i / (m - 1)) * spread : 0)) / (1 - spread));

  // ------------------------------------------------------------------------------------------ columns
  if (k.type === "bar" || k.type === "stack" || k.type === "waterfall") {
    const steps = k.type === "waterfall";
    const stack = k.type === "stack";
    const falls = [];
    const near = (i) => k.ref !== undefined && Math.abs(Y(Math.max(0, rows[i].slice(1).reduce((x, v) => (stack ? x + Math.max(0, v ?? 0) : Math.max(x, v ?? 0)), 0))) - size * 0.8 - Y(k.ref)) < size * 0.8;
    const later = []; // drawn over the columns: first the reference line, then the values
    if (steps) {
      let sum = 0;
      rows.forEach((q, i) => {
        const total = q[1] === null || i === 0;
        const a = total ? 0 : sum;
        sum += q[1] ?? 0;
        falls.push({ a, b: sum, total, v: total ? sum : q[1] });
      });
    }
    const sums = (sg) => rows.map((q) => q.slice(1).reduce((x, v) => x + (v !== null && Math.sign(v) === sg ? v : 0), 0));
    const flat = steps ? falls.flatMap((f) => [f.a, f.b]) : stack ? [...sums(1), ...sums(-1)] : rows.flatMap((q) => q.slice(1).filter((v) => v !== null));
    if (k.ref !== undefined) flat.push(k.ref);
    let lo = Math.min(0, ...flat);
    let hi = Math.max(0, ...flat);
    const legend = ser.length > 1 && !steps;
    const labels = !k.noValues && (steps || ((ser.length === 1 || stack) && n <= 14));
    const axis = !labels || !!k.grid;
    const x0 = L + (axis ? axisRoom(lo, hi) : 0);
    const xe = W / 2 - (k.ref !== undefined && k.refl ? Math.max(size * 3, Math.min(W * 0.17, width(k.refl, 600, small) + size * 0.6)) : 0);
    const slot = (xe - x0) / n;
    // narrow columns: the numbers go without their unit, which then stands once above the chart
    const cur = { eur: "€", usd: "$", gbp: "£", chf: "CHF", pct: "%" }[(k.fmt || "").replace("short", "")] || "";
    const word = unit > 1 ? formatValue(unit, { fmt: "short", loc, dec: 0 }).replace(/^[\d.,]+\s*/, "") : "";
    const seen = steps ? falls.map((f) => f.v) : rows.map((q) => q.slice(1).reduce((x, v) => x + (v ?? 0), 0));
    const tight = labels && (cur || word) && Math.max(...seen.map((v) => width(fmt(v, { sign: steps || !!k.sign }), 700, size))) > slot * 1.05;
    const val = (v, o) => (tight ? formatValue(v / unit, { loc, dec: k.dec ?? defaultDec(k.fmt), ...o }) : fmt(v, o));
    // names under the columns: on one line, on two, or slanted, but never cut while there is room
    const names = rows.map((q) => niceLabel(q[0], loc, { year: false }));
    const fitsIn = (q, w) => width(q, 600, small) * 0.95 <= w;
    const halves = names.map(halve);
    const dates = rows.every((q) => /^\d{4}-\d\d/.test(q[0]));
    const way = dates ? "axis" : names.every((q) => fitsIn(q, slot * 0.96)) ? "one" : halves.every((q) => q.every((z) => fitsIn(z, slot * 0.96))) ? "two" : n <= 24 ? "slant" : "axis";
    const longest = Math.min(H * 0.34, Math.max(...names.map((q) => width(q, 600, small))) * 0.66);
    const foot = way === "two" ? small * 2.9 : way === "slant" ? longest + small * 1.4 : size * 1.9;
    const top = T + (legend ? size * 2 : 0) + (tight ? size * 1.2 : 0) + (labels ? size * 1.6 : size * 0.4);
    const base = T + H - foot - (lo < 0 && labels ? size * 1.2 : 0);
    // columns start at zero; when somebody lets them start higher, the picture says so
    const cut = !steps && !stack && k.from > 0 && k.from < Math.min(...flat) ? k.from : 0;
    if (cut) lo = cut;
    const a0 = ease(OUT, c01(p * 5));
    if (axis) {
      const st = niceStep((hi - lo) / 5);
      [lo, hi] = [cut || Math.floor(lo / st + 1e-9) * st, Math.ceil(hi / st - 1e-9) * st];
    }
    const Y = axis ? yAxis(lo, hi, top, base, x0, xe, a0) : (v) => base - ((v - lo) / (hi - lo || 1)) * (base - top);
    const col = (xe - x0) / n;
    if (tight) text(loc === "de" || !cur || cur === "%" ? [word, cur].filter(Boolean).join(NB) : cur + word, L, T + small * 0.75 + (legend ? size * 1.6 : 0), { align: "left", sz: small, a: a0 * 0.7 });
    const X = (i) => x0 + col * (i + 0.5);
    const zero = Y(cut);
    if (!axis) hair(x0, zero, x0 + (xe - x0) * a0, zero, 0.5);
    if (cut) {
      text(`${loc === "de" ? "Achse beginnt bei" : "Axis starts at"} ${fmt(cut)}`, xe, T + small * 0.75, { align: "right", sz: small, weight: 700, a: a0 });
      later.push(() => {
        // a break through every column shows that a part is missing
        const y = base - size * 0.8;
        ctx.save();
        ctx.globalAlpha *= a0;
        ctx.strokeStyle = paper;
        ctx.lineWidth = size * 0.22;
        ctx.beginPath();
        for (let x = x0, i = 0; x <= xe; x += size * 0.5, i++) i ? ctx.lineTo(x, y + (i % 2 ? -1 : 1) * size * 0.16) : ctx.moveTo(x, y);
        ctx.stroke();
        ctx.restore();
      });
    }
    if (way === "axis") xAxis(X, L, W / 2, T + H - size * 0.35, n, a0);
    else
      names.forEach((q, i) => {
        const o = { sz: small, a: 0.85 * smooth(0, 0.3, rowP(i)), max: col * 0.96, least: 0.8, weight: falls[i]?.total ? 700 : 500 };
        const y = T + H - foot + size * 0.7;
        if (way === "one") name(q, X(i), T + H - size * 0.35, o);
        else if (way === "two") halves[i].forEach((z, j) => name(z, X(i), y + small * (0.45 + j * 1.12), o));
        else {
          ctx.save();
          ctx.translate(X(i) + small * 0.35, y);
          ctx.rotate(-0.7);
          name(q, 0, 0, { ...o, align: "right", max: longest / 0.64 });
          ctx.restore();
        }
      });
    if (legend) {
      let x = x0;
      for (const c of ser) {
        const w = Math.min(W / ser.length - size * 2, width(cols[c], 500, small));
        box(x, T + size * 0.22, size * 0.62, size * 0.62, size * 0.14, color(c - 1), a0);
        name(cols[c], x + size * 0.9, T + size * 0.8, { align: "left", sz: small, a: a0 * 0.9, max: w + 1 });
        x += w + size * 1.9;
      }
    }
    if (k.ref !== undefined) {
      const under = () => hair(x0, Y(k.ref), x0 + (xe - x0) * a0, Y(k.ref), 0.85, Math.max(1.5, size * 0.07), [size * 0.3, size * 0.25]);
      later.push(under);
      if (k.refl) name(k.refl, xe + size * 0.5, Y(k.ref) + small * 0.35, { align: "left", sz: small, a: a0, weight: 600, max: W / 2 - xe - size * 0.5 });
    }
    const best = rows.reduce((b, q, i) => ((q[1] ?? -Infinity) > (rows[b][1] ?? -Infinity) ? i : b), 0);
    rows.forEach((q, i) => {
      const e = ease(OUT, rowP(i));
      if (steps) {
        const f = falls[i];
        const w = col * 0.66;
        const now = f.a + (f.b - f.a) * e;
        const [y0, y1] = [Y(f.a), Y(now)];
        box(X(i) - w / 2, Math.min(y0, y1), w, Math.max(e > 0 ? 2 : 0, Math.abs(y1 - y0)), r, f.total ? main : f.v < 0 ? down : up);
        if (i < n - 1) hair(X(i) + w / 2, Y(f.b), X(i + 1) - w / 2, Y(f.b), 0.45 * smooth(0.6, 1, rowP(i)), Math.max(1, size * 0.05));
        const below = f.v < 0 && !f.total;
        later.push(() => text(val(f.total ? now : f.v * e, { sign: !f.total }), X(i), below ? Math.max(y0, y1) + size * 1.15 : Math.min(y0, y1) - size * 0.45, { weight: 700, a: smooth(0, 0.35, e), max: col * 0.98 }));
        return;
      }
      const w = Math.min(col * 0.74, size * 5);
      const gap = Math.max(1.5, size * 0.07);
      if (stack) {
        let [pos, neg] = [0, 0];
        for (const c of ser) {
          const v = (q[c] ?? 0) * e;
          if (!v) continue;
          box(X(i) - w / 2, v > 0 ? Y(pos + v) : Y(neg), w, Math.max(0, Math.abs(Y(v) - Y(0)) - gap), 0, color(c - 1));
          if (v > 0) pos += v;
          else neg += v;
        }
        if (labels) later.push(() => text(val(pos + neg), X(i), Y(pos) - size * 0.45, { weight: 700, a: smooth(0, 0.35, e), max: col * 0.98, halo: near(i) }));
        return;
      }
      const one = w / ser.length;
      ser.forEach((c, j) => {
        if (q[c] === null) return;
        const v = q[c] * e;
        const g = ser.length > 1 ? gap : 0;
        const x = X(i) - w / 2 + one * j;
        const fill = ser.length > 1 ? color(j) : k.sign ? (v < 0 ? down : up) : k.hi && i === (k.mark === "last" ? n - 1 : best) ? k.hi : main;
        const y = Y(Math.max(0, v));
        box(x + g / 2, y, one - g, Math.max(0, Math.abs(Y(v) - zero)), v < 0 ? [0, 0, r, r] : [r, r, 0, 0], fill);
        if (labels && Y(v) <= zero + (v < 0 ? H : 0)) later.push(() => text(val(v, { sign: !!k.sign }), x + one / 2, v < 0 ? Y(v) + size * 1.15 : y - size * 0.45, { weight: 700, a: smooth(0, 0.35, e), max: col * 0.98, halo: near(i) }));
      });
    });
    for (const f of later) f();
    return;
  }

  // ------------------------------------------------------------------------------------------ bars and rankings
  if (k.type === "hbar" || k.type === "race") {
    const race = k.type === "race";
    const h = (n - 1) * p;
    const best = rows.reduce((b, z, j) => ((z[1] ?? -Infinity) > (rows[b][1] ?? -Infinity) ? j : b), 0);
    const items = race
      ? ser.map((c, i) => ({ name: cols[c], v: Math.max(0, at(h, c) ?? 0), c: color(i), i }))
      : rows.map((q, i) => ({ name: niceLabel(q[0], loc), v: q[1] ?? 0, c: k.sign ? ((q[1] ?? 0) < 0 ? down : up) : k.hi && i === best ? k.hi : main, i }));
    const show = Math.min(k.top || (race ? 8 : 60), items.length);
    // places change softly: the mean of the places a little before and after now
    const place = (it) => {
      if (!race) return it.i;
      const N = 9;
      let sum = 0;
      for (let j = 0; j < N; j++) {
        const t = Math.max(0, Math.min(n - 1, h + (j / (N - 1) - 0.5) * 0.5));
        const mine = at(t, it.i + 1) ?? 0;
        for (const o of items) {
          const v = at(t, o.i + 1) ?? 0;
          if (o !== it && (v > mine || (v === mine && o.i < it.i))) sum++;
        }
      }
      return sum / N;
    };
    // in a tall frame the year stands below the bars, in a wide one in the corner they leave free
    const big = Math.min(H * 0.2, W * (W < H ? 0.17 : 0.13));
    const Hb = race && W < H ? H - big * 1.05 : H;
    const row = Hb / show;
    const fs = Math.min(size, row * 0.44);
    const lo = race ? 0 : Math.min(0, ...items.map((it) => it.v));
    const top = Math.max(race ? 1e-9 : 0, ...items.map((it) => it.v));
    // with losses the names stand at the zero line, each opposite to its bar
    const names = Math.min(W * 0.32, Math.max(...items.map((it) => width(it.name, 600, fs)))) + fs * 0.8;
    const lab = lo < 0 ? 0 : names;
    const val = Math.max(...items.map((it) => width(fmt(it.v, { sign: !!k.sign }), 700, fs)), race ? width(fmt(biggest), 700, fs) : 0) + fs * 0.9;
    // on each side there is room for the longest bar with its number, or for the names
    let room = W - lab - val;
    let zx = L + lab;
    if (lo < 0) {
      const a = Math.min((W - names - val) / Math.max(top, 1e-9), (W - names - val) / -lo, (W - val * 2) / (top - lo));
      room = a * (top - lo);
      zx = L + Math.max(names, -lo * a + val) + Math.max(0, W - Math.max(names, -lo * a + val) - Math.max(names, top * a + val)) / 2;
    }
    const X = (v) => (v / (top - lo || 1)) * room;
    const intro = ease(OUT, c01(p * (race ? 10 : 4)));
    if (race) {
      const st = niceStep(top / 4);
      for (let v = st; v <= top; v += st) hair(zx + X(v), T, zx + X(v), T + Hb, 0.13 * intro * smooth(0, st * 0.12, top - v));
      text(niceLabel(rows[Math.min(n - 1, Math.round(h))][0], loc), W / 2, T + H - big * 0.12, { align: "right", weight: 800, sz: big, a: 0.22 * intro, max: W * 0.5 });
    }
    const placed = items.map((q) => ({ ...q, at: place(q) })).sort((a, b) => (race ? a.v - b.v : b.at - a.at));
    placed.forEach((it, z) => {
      if (it.at > show - 0.02) return;
      const e = race ? intro : ease(OUT, rowP(it.i));
      const y = T + row * it.at;
      const hh = row * 0.7;
      const v = it.v * e;
      // two that overtake each other: the smaller one passes behind, and its words step back until there is room again
      const clear = race ? placed.slice(z + 1).reduce((a, o) => Math.min(a, smooth(0.5, 0.86, Math.abs(o.at - it.at))), 1) : 1;
      ctx.save();
      ctx.globalAlpha *= race ? smooth(show - 0.05, show - 0.75, it.at) : smooth(0, 0.25, e);
      if (race && z > 0) box(zx, y + (row - hh) / 2 - size * 0.12, X(v) + size * 0.12, hh + size * 0.24, r, paper, 1);
      box(zx, y + (row - hh) / 2, X(v), hh, v < 0 ? [r, 0, 0, r] : [0, r, r, 0], it.c);
      name2(it.name, zx + (v < 0 ? 1 : -1) * fs * 0.6, y + row / 2 + fs * 0.35, { align: v < 0 ? "left" : "right", weight: 600, sz: fs, a: clear, max: names - fs * 0.6 });
      text(fmt(v, { sign: !!k.sign }), zx + X(v) + (v < 0 ? -1 : 1) * fs * 0.45, y + row / 2 + fs * 0.35, { align: v < 0 ? "right" : "left", weight: 700, sz: fs, a: clear });
      ctx.restore();
    });
    hair(zx, T, zx, T + Hb * intro, 0.5);
    return;
  }

  // ------------------------------------------------------------------------------------------ heat map and tile map
  if (k.type === "heat" || k.type === "tiles") {
    const seen = rows.flatMap((q) => q.slice(1)).filter((v) => v !== null);
    const lim = seen.map(Math.abs).sort((a, b) => a - b);
    // one outlier does not make everything else pale
    const limit = lim[Math.floor((lim.length - 1) * 0.94)] || 1;
    const none = mixColor(paper, ink, 0.12);
    const heat = (v) => mixColor(none, v < 0 ? down : v > 0 ? up : none, Math.pow(c01(Math.abs(v) / limit), 0.75));
    if (k.type === "heat") {
      const m = cols.length - 1;
      const names = cols.slice(1).some(Boolean);
      const lab = Math.min(W * 0.24, Math.max(...rows.map((q) => width(niceLabel(q[0], loc), 600, small)))) + size * 0.7;
      const head = names ? size * 1.5 : 0;
      const cw = (W - lab) / m;
      const ch = (H - head) / n;
      const g = Math.max(2, Math.min(cw, ch) * 0.05);
      const fs = Math.min(small * 1.1, ch * 0.62);
      // the numbers share one size, so none looks more important than the others
      const wide = Math.max(...seen.map((v) => width(fmt(v, { sign: true }), 600, fs)));
      const fit = Math.min(fs, (fs * (cw - g * 2.4)) / wide);
      // twelve narrow columns are months: their first letters are enough
      const heads = m === 12 && cols.slice(1).some((c) => width(c, 500, small) > cw * 0.88) ? cols.map((c) => c.slice(0, 1)) : cols;
      rows.forEach((q, i) => {
        name(niceLabel(q[0], loc), L + lab - size * 0.6, T + head + ch * (i + 0.5) + small * 0.35, { align: "right", weight: 600, sz: small, a: c01(rowP(i) * 3), max: lab - size * 0.6 });
        for (let j = 0; j < m; j++) {
          if (i === 0 && names) name(heads[j + 1], L + lab + cw * (j + 0.5), T + size * 0.85, { sz: small, a: 0.75 * c01(rowP(j, m) * 3), max: cw * 0.96 });
          const v = q[j + 1];
          const e = ease(OUT, c01((p - ((i + j) / Math.max(1, n + m - 2)) * 0.6) / 0.4));
          if (e <= 0 || v === null) continue;
          const [w, hh] = [(cw - g) * (0.6 + 0.4 * e), (ch - g) * (0.6 + 0.4 * e)];
          const [x, y] = [L + lab + cw * (j + 0.5), T + head + ch * (i + 0.5)];
          const c = heat(v);
          box(x - w / 2, y - hh / 2, w, hh, Math.min(r, hh * 0.2), c, e);
          if (fit > size * 0.3) text(fmt(v, { sign: true }), x, y + fit * 0.35, { sz: fit, weight: 600, fill: inkOn(c), a: smooth(0.5, 1, e) });
        }
      });
      return;
    }
    const map = TILE_MAPS[k.map] || TILE_MAPS.de;
    const list = Object.entries(map).map(([id, [x, y, ...more]]) => ({ id, x, y, names: [id, ...more].map((z) => z.toLowerCase()) }));
    const nx = Math.max(...list.map((q) => q.x)) + 1;
    const ny = Math.max(...list.map((q) => q.y)) + 1;
    const d = Math.min(W / nx, H / ny);
    const [a, b] = [Math.min(...seen), Math.max(...seen)];
    // beside a map in a wide frame there is room for the highest and the lowest values
    const side = k.refl && k.since && W > nx * d * 1.7;
    const mx = side ? W / 2 - (nx * d) / 2 - (W * 0.45 - nx * d) * 0.35 : 0;
    if (side) {
      const order = list.map((q) => ({ q, v: rows.find((z) => q.names.includes(z[0].trim().toLowerCase()))?.[1] ?? null })).filter((q) => q.v !== null).sort((q, z) => z.v - q.v);
      const m = Math.min(3, Math.floor(order.length / 2));
      const rh = Math.min(size * 2.1, H / 9.5);
      const w = Math.min(W * 0.42, size * 17);
      [[k.refl, order.slice(0, m)], [k.since, order.slice(-m).reverse()]].forEach(([head, part], g) => {
        const y0 = T + g * (m + 1.7) * rh + rh * 0.6;
        text(head, L, y0, { align: "left", sz: small, a: 0.7 * c01(p * 4 - g) });
        part.forEach(({ q, v }, i) => {
          const e = ease(OUT, c01((p - 0.2 - g * 0.2 - i * 0.07) / 0.35));
          const y = y0 + rh * (i + 1);
          ctx.save();
          ctx.globalAlpha *= e;
          hair(L, y - rh * 0.68, L + w * e, y - rh * 0.68, 0.18);
          const vw = text(fmt(v), L + w, y, { align: "right", weight: 700 });
          const long = map[q.id][2 + (loc === "de" && k.map === "eu" ? 1 : 0)] || map[q.id][2];
          const said = loc === "en" && k.map !== "eu" ? map[q.id][3] || long : long;
          // a name that has no room gives way to the short form on its tile
          const room = w - vw - size * 0.6;
          text(width(said, 500, size) * Math.max(0.8, least / size) > room ? q.id : said, L, y, { align: "left", weight: 500, max: room });
          ctx.restore();
        });
      });
    }
    list.sort((q, z) => q.x + q.y - z.x - z.y);
    list.forEach((q, i) => {
      const e = ease([0.34, 1.4, 0.64, 1], c01((p - (i / list.length) * 0.6) / 0.4));
      if (e <= 0) return;
      const v = rows.find((z) => q.names.includes(z[0].trim().toLowerCase()))?.[1] ?? null;
      const c = v === null ? mixColor(paper, ink, 0.1) : a < 0 ? heat(v) : mixColor(mixColor(paper, main, 0.22), main, c01((v - a) / (b - a || 1)));
      const [x, y, w] = [mx + (q.x - (nx - 1) / 2) * d, (q.y - (ny - 1) / 2) * d, d * 0.94 * e];
      box(x - w / 2, y - w / 2, w, w, d * 0.12, c);
      const on = v === null ? mixColor(ink, paper, 0.45) : inkOn(c);
      // small tiles carry the name only; the lists beside the map have the values that stand out
      const both = v !== null && d * 0.29 >= least;
      text(q.id, x, y + d * (both ? -0.06 : 0.13), { sz: d * (both ? 0.27 : 0.36), weight: 600, fill: on, a: c01(e) });
      if (both) text(fmt(v), x, y + d * 0.29, { sz: d * 0.29, weight: 800, fill: on, a: c01(e), max: d * 0.84 });
    });
    return;
  }

  // ------------------------------------------------------------------------------------------ ring
  if (k.type === "donut") {
    const list = rows.map((q, i) => ({ name: q[0], v: Math.max(0, q[1] ?? 0), c: color(i) }));
    const m = list.length;
    const sum = list.reduce((a, q) => a + q.v, 0) || 1;
    const side = W > H * 1.3;
    const R = Math.min(side ? W * 0.44 : W, side ? H : H - m * size * 1.75 - size) / 2;
    const [cx, cy] = side ? [L + R, 0] : [0, T + R];
    const lw = R * 0.3;
    const sweep = ease(IO, c01(p * 1.2)) * Math.PI * 2;
    const g = Math.max(2, size * 0.1) / (R - lw / 2) / 2;
    const row = side ? Math.min(size * 1.95, H / m) : size * 1.75;
    let a = 0;
    list.forEach((q, i) => {
      const [f, t] = [(a / sum) * sweep + g, ((a + q.v) / sum) * sweep - g].map((z) => z - Math.PI / 2);
      a += q.v;
      if (t > f) {
        ctx.beginPath();
        ctx.arc(cx, cy, R - lw / 2, f, t);
        ctx.strokeStyle = q.c;
        ctx.lineWidth = lw;
        ctx.lineCap = "butt";
        ctx.stroke();
      }
      const x0 = side ? cx + R + size * 2 : L;
      const x1 = side ? Math.min(W / 2, x0 + size * 17) : W / 2;
      const y = side ? (i - (m - 1) / 2) * row : cy + R + size * 1.7 + i * row;
      const e = ease(OUT, rowP(i, m));
      ctx.save();
      ctx.globalAlpha *= e;
      box(x0, y - size * 0.32, size * 0.64, size * 0.64, size * 0.15, q.c);
      const vw = text(fmt((k.fmt === "pct" ? (q.v / sum) * 100 : q.v) * e), x1, y + size * 0.35, { align: "right", weight: 700 });
      name(q.name, x0 + size * 1.05, y + size * 0.35, { align: "left", max: x1 - x0 - vw - size * 1.6 });
      hair(x0, y + row * 0.5, x1, y + row * 0.5, i < m - 1 ? 0.14 : 0);
      ctx.restore();
    });
    return;
  }

  // ------------------------------------------------------------------------------------------ list
  if (k.type === "list") {
    const names = cols.some(Boolean);
    const rh = H / (n + (names ? 1 : 0));
    const long = Math.max(...rows.map((q) => width(niceLabel(q[0], loc), 600, 1)));
    const fs = Math.min(size, rh * 0.42, Math.max(size * 0.74, (W * 0.34) / long));
    // a column whose name holds % shows changes: with sign, arrow and color
    const pct = cols.map((c) => /%/.test(c));
    const cell = (v, j) => (v === null ? "–" : pct[j] ? formatValue(v, { fmt: "pct", loc, sign: true }) : fmt(v));
    const ws = cols.map((c, j) => (j ? Math.max(width(c, 500, fs * 0.82), ...rows.map((q) => width(cell(q[j], j), 600, fs) + (pct[j] ? fs * 0.95 : 0))) : 0));
    // in a tall frame each row has two lines: the name, and below it the numbers, larger and across the whole width
    if (W < H * 1.1 && cols.length > 2 && rh > size * 2.3) {
      const need = ws.slice(1).reduce((x, w) => x + w, 0) + fs * 0.9 * (cols.length - 2);
      const big = Math.min((fs * W) / need, rh * 0.36, size * 1.45);
      const wide = ws.map((w) => (w * big) / fs);
      const gap = (W - wide.slice(1).reduce((x, w) => x + w, 0)) / (cols.length - 2);
      const at = [];
      for (let j = 1, x = L; j < cols.length; j++) [at[j], x] = [x + wide[j], x + wide[j] + gap];
      const sz = Math.max(least, Math.min(size * 0.9, big * 0.8));
      const hh = names ? size * 1.5 : 0;
      const rr = (H - hh) / n;
      if (names) cols.forEach((c, j) => j && name(c, at[j], T + small, { align: "right", sz: small, a: 0.66 * c01(p * 6), max: wide[j] + gap * 0.8 }));
      rows.forEach((q, i) => {
        const e = ease(OUT, rowP(i, n, 0.65));
        if (e <= 0) return;
        const y = T + hh + rr * i;
        const mid = y + rr / 2;
        ctx.save();
        ctx.globalAlpha *= e;
        ctx.translate(0, (1 - e) * rr * 0.4);
        if (k.hi && k.mark === "last" && i === n - 1) box(L - size * 0.5, y, W + size, rr, r, k.hi, 0.18);
        hair(L, y, L + W * e, y, 0.2);
        name(niceLabel(q[0], loc), L, mid - big * 0.24, { align: "left", weight: 500, sz, a: 0.85, max: W });
        for (let j = 1; j < cols.length; j++) {
          const v = q[j];
          const w = text(cell(v === null ? null : pct[j] ? v : v * e, j), at[j], mid + big * 0.88, { align: "right", weight: 700, sz: big, max: wide[j] });
          if (pct[j] && v) arrow(at[j] - w - big * 0.55, mid + big * 0.53, big * 0.5, v < 0 ? -1 : 1, v < 0 ? down : up);
        }
        ctx.restore();
      });
      return;
    }
    const f = Math.min(1, (W * 0.72) / ws.slice(1).reduce((x, w) => x + w + fs * 1.5, 0));
    const right = [];
    let x = W / 2;
    for (let j = cols.length - 1; j > 0; j--) {
      right[j] = x;
      x -= (ws[j] + fs * 1.5) * f;
    }
    if (names) cols.forEach((c, j) => name2(c, j ? right[j] : L, T + rh * 0.62, { align: j ? "right" : "left", sz: fs * 0.82, a: 0.66 * c01(p * 6), max: j ? ws[j] * f + 1 : x - L }));
    rows.forEach((q, i) => {
      const e = ease(OUT, rowP(i, n, 0.65));
      if (e <= 0) return;
      const y = T + rh * (i + (names ? 1 : 0));
      const mid = y + rh / 2;
      ctx.save();
      ctx.globalAlpha *= e;
      ctx.translate(0, (1 - e) * rh * 0.5);
      if (k.hi && k.mark === "last" && i === n - 1) box(L - fs * 0.6, y, W + fs * 1.2, rh, r, k.hi, 0.18);
      hair(L, y, L + W * e, y, 0.2);
      name2(niceLabel(q[0], loc), L, mid + fs * 0.35, { align: "left", weight: 600, sz: fs, max: x - L });
      for (let j = 1; j < cols.length; j++) {
        const v = q[j];
        const w = text(cell(v === null ? null : pct[j] ? v : v * e, j), right[j], mid + fs * 0.35, { align: "right", weight: 600, sz: fs, max: ws[j] * f });
        if (pct[j] && v) arrow(right[j] - w - fs * 0.6, mid, fs * 0.52, v < 0 ? -1 : 1, v < 0 ? down : up);
      }
      ctx.restore();
    });
    return;
  }

  // ------------------------------------------------------------------------------------------ small course without axis
  if (k.type === "spark") {
    const h = (n - 1) * p;
    const v = rows.map((q) => q[1]).filter((x) => x !== null);
    const [lo, hi] = [Math.min(...v), Math.max(...v)];
    const lw = Math.max(2, size * 0.2);
    const X = (i) => L + (W * i) / Math.max(1, n - 1);
    const Y = (x) => H / 2 - lw * 2 - ((x - lo) / (hi - lo || 1)) * (H - lw * 5);
    const pts = [];
    for (let i = 0; i <= Math.floor(h + 1e-9); i++) if (rows[i][1] !== null) pts.push([X(i), Y(rows[i][1])]);
    const now = at(h, 1);
    if (now === null) return;
    pts.push([X(h), Y(now)]);
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(...q) : ctx.moveTo(...q)));
    if (k.zero) {
      // as a silhouette: everything under the line is filled
      ctx.lineTo(X(h), H / 2);
      ctx.lineTo(L, H / 2);
      ctx.fillStyle = main;
      ctx.fill();
      return;
    }
    ctx.strokeStyle = main;
    ctx.lineWidth = lw;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.stroke();
    if (p < 1) dot(X(h), Y(now), lw * 1.5, main);
    return;
  }

  // ------------------------------------------------------------------------------------------ key figures
  if (k.type === "cards") {
    // name, value, change in percent: beside each other in a wide frame, below each other in a tall one
    const list = rows.slice(0, 6);
    const m = list.length;
    const nx = W / Math.min(m, 4) > size * 9 && W > H * 0.8 ? (m > 4 ? 3 : m) : m > 4 ? 2 : 1;
    const ny = Math.ceil(m / nx);
    const [cw, ch] = [W / nx, H / ny];
    const pad = size * 1.1;
    const one = Math.max(...list.map((q) => width(q[1] === null ? "" : fmt(q[1], { scale: q[1] }), 800, 100))) / 100;
    // in a low row the change stands at the right end instead of below the number
    const flatRow = nx === 1 && ch < size * 5;
    const sz = Math.min((cw - pad * 1.6) / one, ch * (flatRow ? 0.5 : 0.42));
    list.forEach((q, i) => {
      const e = ease(OUT, rowP(i, m, 0.5));
      if (e <= 0) return;
      const row = Math.floor(i / nx);
      const x = L + (i % nx) * cw + (i % nx ? pad : 0);
      const mid = T + (row + 0.5) * ch;
      const change = cols.length > 2 && q[2] !== null;
      if (i % nx) hair(x - pad, mid - ch * 0.4 * e, x - pad, mid + ch * 0.4 * e, 0.25);
      if (row) hair(L + (i % nx) * cw, T + row * ch, L + (i % nx) * cw + (cw - pad * 0.4) * e, T + row * ch, 0.25);
      const y = mid + sz * 0.36 - (change && !flatRow ? size * 0.4 : -size * 0.3);
      name(q[0], x, y - sz * 0.86 - size * 0.25, { align: "left", weight: 600, a: e, max: cw - pad * 1.4 });
      if (q[1] !== null) text(fmt(q[1] * e, { scale: q[1] }), x, y, { align: "left", weight: 800, sz, a: c01(e * 1.5), fill: i === 0 ? main : ink });
      if (!change) return;
      if (flatRow) {
        const w = text(formatValue(q[2], { fmt: "pct", loc, sign: true }), W / 2, y, { align: "right", weight: 700, a: e });
        if (q[2]) arrow(W / 2 - w - size * 0.6, y - size * 0.36, size * 0.6, q[2] < 0 ? -1 : 1, q[2] < 0 ? down : up);
        if (cols[2]) text(cols[2], W / 2, y - size * 1.25, { align: "right", sz: small, a: e * 0.7 });
        return;
      }
      const yy = y + size * 1.55;
      const dx = q[2] ? size : 0;
      if (q[2]) arrow(x + size * 0.36, yy - size * 0.36, size * 0.6, q[2] < 0 ? -1 : 1, q[2] < 0 ? down : up);
      const w = text(formatValue(q[2], { fmt: "pct", loc, sign: true }), x + dx, yy, { align: "left", weight: 700, a: e });
      if (cols[2] && width(cols[2], 500, small) < cw - pad * 1.2 - size * 0.45 - dx - w) text(cols[2], x + dx + w + size * 0.45, yy, { align: "left", sz: small, a: e * 0.7 });
    });
    return;
  }

  // ------------------------------------------------------------------------------------------ circles, areas in proportion
  if (k.type === "circles") {
    const list = rows.slice(0, 4).map((q) => ({ name: q[0], v: Math.max(0, q[1] ?? 0) }));
    const m = list.length;
    const wide = W >= H;
    const root = list.map((q) => Math.sqrt(q.v));
    const [most, all] = [Math.max(...root) || 1, root.reduce((a, b) => a + b, 0) || 1];
    const foot = size * 1.9;
    const gap = size * 1.2;
    // the areas, not the diameters, are in proportion
    const f = wide ? Math.min((H - foot) / most, (W - gap * (m - 1)) / all) : Math.min((W * 0.62) / most, (H - gap * (m - 1)) / all);
    let pos = -(all * f + gap * (m - 1)) / 2;
    list.forEach((q, i) => {
      const d = root[i] * f;
      const e = ease([0.34, 1.25, 0.64, 1], rowP(i, m, 0.4));
      const [x, y] = wide ? [pos + d / 2, H / 2 - foot - d / 2] : [L + (W * 0.62) / 2, pos + d / 2];
      pos += d + gap;
      if (e <= 0) return;
      const c = i === m - 1 ? main : mixColor(paper, ink, 0.2 + i * 0.06);
      dot(x, y, Math.max(0, (d / 2) * e), c);
      const str = fmt(q.v * c01(e));
      const fits = Math.min(d * 0.34, ((d * 0.8) / width(fmt(q.v), 800, 100)) * 100);
      const inside = fits > Math.max(size * 0.7, least);
      const a = c01(rowP(i, m, 0.4) * 2);
      if (inside) text(str, x, y + fits * 0.36, { weight: 800, sz: fits, fill: inkOn(c), a });
      const label = inside ? q.name : `${q.name} ${str}`;
      if (wide) name(label, x, H / 2 - size * 0.35, { weight: 600, a, max: Math.max(d, W / m - gap) });
      else name(label, L + W * 0.67, y + size * 0.35, { align: "left", weight: 600, a, max: W * 0.33 });
    });
    return;
  }

  // ------------------------------------------------------------------------------------------ ticker
  if (k.type === "ticker") {
    // name, value, change in percent; the row runs once through its whole length while p goes from 0 to 1
    const gap = size * 1.9;
    const items = rows.map((q) => {
      const ch = q[2] ?? null;
      const v = q[1] === null ? "" : fmt(q[1]);
      const d = ch === null ? "" : formatValue(ch, { fmt: "pct", loc, sign: true, dec: 2 });
      const w = [width(q[0], 700, size), width(v, 500, size), width(d, 700, size)];
      return { name: q[0], v, d, ch, w, all: w[0] + (v ? w[1] + size * 0.5 : 0) + (d ? w[2] + size * 1.2 : 0) + gap };
    });
    const len = items.reduce((a, q) => a + q.all, 0);
    let x = L - ((p * len * Math.max(1, k.top || 1)) % len);
    for (let i = 0; x < W / 2; i++) {
      const q = items[i % items.length];
      if (x + q.all > L) {
        const y = size * 0.355;
        text(q.name, x, y, { align: "left", weight: 700 });
        let z = x + q.w[0] + size * 0.5;
        if (q.v) {
          text(q.v, z, y, { align: "left", a: 0.85 });
          z += q.w[1] + size * 0.5;
        }
        if (q.d) {
          const c = q.ch < 0 ? down : up;
          if (q.ch) arrow(z + size * 0.3, 0, size * 0.5, q.ch < 0 ? -1 : 1, c);
          text(q.d, z + size * 0.75, y, { align: "left", weight: 700, fill: mixColor(c, ink, 0.25) });
        }
      }
      x += q.all;
    }
    return;
  }

  // ------------------------------------------------------------------------------------------ live number
  if (k.type === "value") {
    const v = at((n - 1) * p, 1) ?? 0;
    const first = at(0, 1) ?? 0;
    const a = ease(OUT, c01(p * 12 + 0.001));
    // the widest state decides the size, so the number does not breathe while it runs
    const wide = Math.max(...rows.map((q) => (q[1] === null ? 0 : width(fmt(q[1]), 800, 100)))) / 100;
    const big = H * (k.noDelta ? 0.95 : 0.62);
    const sz = Math.min(big, W / wide);
    text(fmt(v), L, k.noDelta ? sz * 0.36 : T + big * 0.86, { align: "left", weight: 800, sz, a });
    if (k.noDelta) return;
    const d = first ? ((v - first) / Math.abs(first)) * 100 : 0;
    const str = formatValue(d, { fmt: "pct", loc, sign: true });
    const still = !/[1-9]/.test(str);
    const c = still ? mixColor(paper, ink, 0.2) : d < 0 ? down : up;
    const on = inkOn(c);
    const fs = Math.max(H * 0.17, least);
    const w = width(str, 700, fs) + fs * (still ? 1 : 1.8);
    const y = T + H - fs * 0.8;
    box(L, y - fs * 0.8, w, fs * 1.6, fs * 0.3, c, a);
    if (!still) arrow(L + fs * 0.85, y, fs * 0.56, d < 0 ? -1 : 1, on);
    text(str, L + w - fs * 0.5, y + fs * 0.355, { align: "right", weight: 700, sz: fs, fill: on, a });
    if (k.since) name(k.since.replace("{from}", niceLabel(rows[0][0], loc)), L + w + fs * 0.6, y + fs * 0.355, { align: "left", sz: fs * 0.9, a: a * 0.75, max: W - w - fs * 0.6 });
  }
}
