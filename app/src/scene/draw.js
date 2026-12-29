// Scene Studio drawing helpers (docs/scene-studio.md ▸ Render pipeline): canvases, text measuring and everything of
// format 6 that is drawn with plain canvas calls: rich text (scene/type.js), paths, arcs, charts, picture fills, the
// geometry of pinned, sticking and hugging clips, repeater copies and transition shapes. Used by scene/render.js.
import { layerSize, resolveClip } from "./model.js";
import { ease } from "./keyframes.js";
import { isRich, layoutRich, drawUnits, unitState, legacyAnimators } from "./type.js";
import { shapeSubs, tracePath, polyline, trimmed, parsePath } from "./paths.js";
import { drawChart } from "./chart.js";
import { mixColor } from "./controls.js";

export function makeCanvas(w, h) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export const FALLBACK = '"Inter", "Segoe UI", system-ui, sans-serif';
export const fontOf = (tx) => `${tx.italic ? "italic " : ""}${tx.weight} ${tx.size}px "${String(tx.font).replace(/["\\]/g, "")}", ${FALLBACK}`;

/**
 * Lines of a text block: explicit line breaks, plus word wrap when `boxW` is set. `measure(str)` → width in pixels.
 * @returns {{ lines: { text: string, w: number }[], w: number, h: number, lh: number }}
 */
export function layoutText(measure, tx) {
  const lh = tx.size * tx.lineHeight;
  const lines = [];
  for (const raw of String(tx.text).split("\n")) {
    if (!(tx.boxW > 0)) {
      lines.push(raw);
      continue;
    }
    let cur = "";
    for (const word of raw.split(/(\s+)/)) {
      if (cur && measure(cur + word) > tx.boxW && word.trim()) {
        lines.push(cur.trimEnd());
        cur = word;
      } else cur += word;
    }
    lines.push(cur.trimEnd());
  }
  const out = lines.map((text) => ({ text, w: measure(text) }));
  return { lines: out, w: Math.max(1, ...out.map((l) => l.w)), h: Math.max(lh, lh * out.length), lh };
}

let mctx = null;
/** Size of a text block (shared by the compositor, the viewer's selection box and layerSize). */
export function textSize(tx) {
  if (isRich(tx)) {
    const L = richLayout(tx);
    const pad = tx.bg ? tx.bgPad * 2 : 0;
    return { w: L.w + pad, h: L.h + pad };
  }
  mctx ||= makeCanvas(2, 2).getContext("2d");
  mctx.font = fontOf(tx);
  if ("letterSpacing" in mctx) mctx.letterSpacing = `${tx.tracking}px`;
  const L = layoutText((s) => mctx.measureText(s).width, tx);
  const pad = tx.bg ? tx.bgPad * 2 : 0;
  return { w: L.w + pad, h: L.h + pad };
}

export function roundRect(ctx, x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (k && ctx.roundRect) ctx.roundRect(x, y, w, h, k);
  else ctx.rect(x, y, w, h);
}

// ---------------------------------------------------------------------------------------------- format 6 drawing

const layouts = new Map(); // text and style → layout (scene/type.js)
const LAYOUT_KEYS = ["text", "font", "size", "weight", "italic", "align", "lineHeight", "tracking", "boxW", "fitW", "fitH", "n", "dec", "grp", "pre", "post", "caps", "fmt", "loc", "sign"];
let fontsReady = 0;
if (typeof document !== "undefined")
  document.fonts?.addEventListener?.("loadingdone", () => {
    fontsReady++;
    layouts.clear();
  });
function richLayout(tx) {
  const key = LAYOUT_KEYS.map((k) => tx[k]).join("\u0001") + (tx.accent ? "*" : "") + fontsReady;
  let L = layouts.get(key);
  if (!L) {
    mctx ||= makeCanvas(2, 2).getContext("2d");
    mctx.font = fontOf(tx);
    if ("letterSpacing" in mctx) mctx.letterSpacing = `${tx.tracking}px`;
    L = layoutRich((s) => mctx.measureText(s).width, tx);
    if (layouts.size > 300) layouts.clear();
    layouts.set(key, L);
  }
  return L;
}

// A gradient over a box centered on the origin; angle 0 = left to right, 90 = top to bottom.
function gradient(ctx, c1, c2, ang, w, h, radial) {
  let g;
  if (radial) g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) / 2);
  else {
    const a = (ang * Math.PI) / 180;
    const cx = Math.cos(a);
    const cy = Math.sin(a);
    const r = (Math.abs(cx) * w + Math.abs(cy) * h) / 2;
    g = ctx.createLinearGradient(-cx * r, -cy * r, cx * r, cy * r);
  }
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  return g;
}

const ORDER = { char: 3, word: 2, line: 1, all: 0 };
const INDEX = { char: "ci", word: "wi", line: "li" };

/** Text with a format 6 feature, centered on the origin, at clip-local time `local` of a clip of `dur` seconds. */
export function drawRichText(ctx, tx, local, dur) {
  const L = richLayout(tx);
  const anis = [...(tx.ani || []), ...legacyAnimators(tx.anim)];
  ctx.save();
  ctx.font = fontOf({ ...tx, size: L.size });
  ctx.textBaseline = "alphabetic";
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${tx.tracking * L.k}px`;
  if (tx.bg) {
    ctx.fillStyle = tx.bg;
    roundRect(ctx, -L.w / 2 - tx.bgPad, -L.h / 2 - tx.bgPad, L.w + tx.bgPad * 2, L.h + tx.bgPad * 2, tx.bgRadius);
    ctx.fill();
  }
  const base = tx.color2 ? gradient(ctx, tx.color, tx.color2, tx.ang ?? 90, L.w, L.h) : tx.color;
  const stateOf = (a, u) => unitState(a, a.by === "all" ? 0 : u[INDEX[a.by]], L.n[a.by], local, dur);
  // animators at rest cost nothing: the text is drawn in the largest pieces the moving ones allow
  const finest = anis.reduce((n, a) => (ORDER[a.by] > n && L.units.some((u) => stateOf(a, u)) ? ORDER[a.by] : n), 0);
  const filter0 = ctx.filter && ctx.filter !== "none" ? `${ctx.filter} ` : "";
  for (const u of drawUnits(L, finest === 3 ? "char" : finest === 2 ? "word" : "line", tx.n !== undefined)) {
    let o = 1;
    let blur = 0;
    let gone = false;
    let color = u.acc && tx.accent ? tx.accent : base;
    ctx.save();
    for (const a of anis) {
      const s = stateOf(a, u);
      if (!s) continue;
      const ln = L.lines[u.li];
      if (a.clip) {
        const box = a.by === "char" ? u : a.by === "word" ? u.word : ln;
        const wide = a.x ? 0 : L.size * 4;
        ctx.beginPath();
        ctx.rect(box.x - wide - L.size * 0.04, ln.top, box.w + wide * 2 + L.size * 0.08, ln.bottom - ln.top);
        ctx.clip();
      }
      const px = a.by === "char" ? u.x + u.w / 2 : a.by === "word" ? u.word.x + u.word.w / 2 : a.by === "line" ? ln.x + ln.w / 2 : 0;
      const py = a.by === "all" ? 0 : u.y - L.size * 0.36;
      ctx.translate(px + s.x * L.size, py + s.y * L.size);
      if (s.rot) ctx.rotate((s.rot * Math.PI) / 180);
      if (s.s !== 1) ctx.scale(s.s, s.s);
      ctx.translate(-px, -py);
      o *= s.o;
      blur += s.blur;
      if (s.s <= 0.001) gone = true;
      if (s.mix > 0 && s.color) color = typeof color === "string" ? mixColor(color, s.color, s.mix) : s.mix > 0.5 ? s.color : color;
    }
    if (o > 0.002 && !gone) {
      if (o < 1) ctx.globalAlpha *= o;
      if (blur > 0.004) {
        const z = ctx.getTransform();
        ctx.filter = `${filter0}blur(${blur * L.size * Math.hypot(z.a, z.b)}px)`;
      }
      if (tx.shadow) {
        ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
        ctx.shadowBlur = tx.size * 0.12;
        ctx.shadowOffsetY = tx.size * 0.04;
      }
      if (tx.stroke && tx.strokeW > 0) {
        ctx.strokeStyle = tx.stroke;
        ctx.lineWidth = tx.strokeW;
        ctx.lineJoin = "round";
        ctx.strokeText(u.s, u.x, u.y);
      }
      ctx.fillStyle = color;
      ctx.fillText(u.s, u.x, u.y);
    }
    ctx.restore();
  }
  ctx.restore();
}

/** True when a shape uses a format 6 feature; the others keep their original drawing code. */
export const isRichShape = (s) => !!(s.kind === "path" || s.kind === "arc" || s.kind === "chart" || s.fill2 || s.pic || s.dash || s.trimS || s.trimO || (s.trimE !== undefined && s.trimE < 1) || s.cap);

/** A shape of any kind centered on the origin. `picture` fills it (s.pic). */
export function drawRichShape(ctx, s, picture) {
  if (s.kind === "chart") return drawChart(ctx, s, { font: (weight, size) => `${weight} ${size}px ${s.chart.font ? `"${String(s.chart.font).replace(/["\\]/g, "")}", ` : ""}${FALLBACK}` });
  const subs = shapeSubs(s);
  const paint = s.fill && s.fill2 ? gradient(ctx, s.fill, s.fill2, s.ang ?? 90, s.w, s.h, s.grad === "radial") : s.fill;
  ctx.lineJoin = s.cap ? "miter" : "round";
  ctx.lineCap = s.cap || "round";
  if (s.kind === "arc" && s.inner > 0) {
    if (!subs.length || !paint) return;
    ctx.beginPath();
    tracePath(ctx, subs);
    ctx.strokeStyle = paint;
    ctx.lineWidth = (Math.min(s.w, s.h) / 2) * (1 - s.inner);
    ctx.stroke();
    return;
  }
  const rule = s.evenodd ? "evenodd" : "nonzero";
  if ((paint || picture) && s.kind !== "line") {
    ctx.beginPath();
    tracePath(ctx, subs);
    if (paint && !(picture && s.picFit === "contain")) {
      ctx.fillStyle = paint;
      ctx.fill(rule);
    }
    if (picture) {
      const pw = picture.videoWidth || picture.naturalWidth || picture.width;
      const ph = picture.videoHeight || picture.naturalHeight || picture.height;
      const k = Math[s.picFit === "contain" ? "min" : "max"](s.w / pw, s.h / ph);
      ctx.save();
      if (s.picFit !== "contain") ctx.clip(rule);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(picture, (-pw * k) / 2, (-ph * k) / 2, pw * k, ph * k);
      ctx.restore();
    }
  }
  const stroke = s.stroke || (s.kind === "line" ? paint : null);
  const sw = s.strokeW || (s.kind === "line" ? Math.max(1, s.h) : 0);
  if (!stroke || !(sw > 0)) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = sw;
  if (s.dash > 0) {
    ctx.setLineDash([s.dash, s.gap ?? s.dash]);
    ctx.lineDashOffset = -(s.dashO || 0);
  }
  const a = s.trimS ?? 0;
  const b = s.trimE ?? 1;
  ctx.beginPath();
  if (a > 0 || b < 1) {
    // the drawn part of the outline as a fine polyline (about two device pixels between points)
    const z = ctx.getTransform();
    const zoom = Math.hypot(z.a, z.b) || 1;
    for (const pts of trimmed(polyline(subs, Math.max(0.5, Math.min(6, 2 / zoom))), a, b, s.trimO ?? 0, !!s.trimSeq)) {
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    }
  } else tracePath(ctx, subs);
  ctx.stroke();
  if (s.dash > 0) ctx.setLineDash([]);
}

/** Source time of the picture that fills a shape: a video plays from the start of the clip and repeats. */
export function picTime(model, id, local) {
  const md = model.media[id];
  return md?.kind === "video" && md.duration > 0 ? Math.max(0, local) % md.duration : 0;
}

/** Outline of a path mask in the box [x, y, w, h]. */
export function traceMask(ctx, k, x, y, w, h) {
  const kx = w / k.vw;
  const ky = h / k.vh;
  tracePath(ctx, parsePath(k.d).map((s) => ({ x: x + s.x * kx, y: y + s.y * ky, c: s.c.map((v, i) => (i % 2 ? y + v * ky : x + v * kx)), closed: s.closed })));
}

/**
 * Where a layer's content sits: its natural size, the offset of its center from the layer's position (pin), and the
 * shift of a clip that sticks to a point of another clip's box. `c` is resolved (model.js ▸ resolveClip), `t` is the
 * sequence time. Shared by the compositor and the viewer's selection box.
 */
export function contentGeom(m, c, t) {
  const sizeOf = (id) => {
    const o = m.clips[id];
    if (!o || o.off || (o.type === "text" && !String(o.text.text).trim())) return null;
    const z = layerSize(m, resolveClip(o, Math.max(0, Math.min(o.dur, t - o.start))), textSize);
    const k = typeof o.sx === "number" ? o.sx : 1;
    return { w: z.w * k, h: z.h * k, pin: o.pin };
  };
  let { w, h } = layerSize(m, c, textSize);
  if (c.hug) {
    const list = c.hug.to.map(sizeOf).filter(Boolean);
    if (c.hug.w !== null) w = list.length ? Math.max(1, Math.max(...list.map((z) => z.w)) + c.hug.w) : 0;
    if (c.hug.h !== null) h = list.length ? Math.max(1, Math.max(...list.map((z) => z.h)) + c.hug.h) : 0;
  }
  let dx = 0;
  let dy = 0;
  const z = c.stick && sizeOf(c.stick.to);
  if (z) {
    dx = (c.stick.x - (z.pin?.x ?? 0.5)) * z.w;
    dy = (c.stick.y - (z.pin?.y ?? 0.5)) * z.h;
  }
  return { w, h, ox: c.pin ? (0.5 - c.pin.x) * w : 0, oy: c.pin ? (0.5 - c.pin.y) * h : 0, dx, dy };
}

// deterministic random number in -1..1 of copy i, channel n
const jitter = (seed, i, n) => {
  const s = Math.sin((i + 1) * 127.1 + n * 269.5 + seed * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
};

/** Copy i of a repeater: { x, y, rot, s, o, delay, fill } relative to the original. */
export function repeatCopy(r, i) {
  const out = { x: 0, y: 0, rot: (r.rot || 0) * i, s: Math.pow(r.s ?? 1, i), o: r.n > 1 ? 1 + ((r.o ?? 1) - 1) * (i / (r.n - 1)) : 1, delay: (r.dt || 0) * i, fill: r.pal ? r.pal[i % r.pal.length] : null };
  if (r.mode === "radial") {
    const a = (i / r.n) * 360 + (r.rot || 0);
    const k = ((a - 90) * Math.PI) / 180;
    out.x = Math.cos(k) * (r.r ?? 200);
    out.y = Math.sin(k) * (r.r ?? 200);
    out.rot = r.upright ? 0 : a;
  } else if (r.mode === "grid") {
    const cols = r.cols ?? 4;
    const rows = Math.ceil(r.n / cols);
    out.x = ((i % cols) - (cols - 1) / 2) * (r.x || 0);
    out.y = (Math.floor(i / cols) - (rows - 1) / 2) * (r.y || 0);
    out.rot = r.rot || 0;
  } else {
    out.x = (r.x || 0) * i;
    out.y = (r.y || 0) * i;
  }
  const sd = r.seed ?? 1;
  if (r.jx) out.x += r.jx * jitter(sd, i, 1);
  if (r.jy) out.y += r.jy * jitter(sd, i, 2);
  if (r.jr) out.rot += r.jr * jitter(sd, i, 3);
  if (r.js) out.s *= 1 + r.js * jitter(sd, i, 4);
  if (r.jt) out.delay += r.jt * (jitter(sd, i, 5) / 2 + 0.5);
  return out;
}

const Q = (ctx, fn) => {
  ctx.beginPath();
  fn();
  ctx.fill();
};
/** The visible area of a transition (evaluate.js ▸ fx.clip) at q (0..1), filled in frame coordinates. */
export function fillReveal(ctx, { kind, q }, W, H) {
  const R = Math.hypot(W, H) / 2;
  if (kind === "iris") Q(ctx, () => ctx.arc(W / 2, H / 2, Math.max(0, R * q), 0, Math.PI * 2));
  else if (kind === "clock")
    Q(ctx, () => {
      ctx.moveTo(W / 2, H / 2);
      ctx.arc(W / 2, H / 2, R * 1.05, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * q);
      ctx.closePath();
    });
  else if (kind === "barn-h") ctx.fillRect((W / 2) * (1 - q), 0, W * q, H);
  else if (kind === "barn-v") ctx.fillRect(0, (H / 2) * (1 - q), W, H * q);
  else if (kind === "blinds") {
    const n = 8;
    for (let i = 0; i < n; i++) {
      const k = Math.max(0, Math.min(1, q * 1.7 - (i / (n - 1)) * 0.7));
      if (k > 0) ctx.fillRect(0, (H / n) * i, W, (H / n) * k + (k >= 1 ? 0.6 : 0));
    }
  } else if (kind === "diagonal")
    Q(ctx, () => {
      const s = H * 0.5;
      const x = -s + (W + s * 2) * q;
      ctx.moveTo(-s * 2, 0);
      ctx.lineTo(x + s / 2, 0);
      ctx.lineTo(x - s / 2, H);
      ctx.lineTo(-s * 2, H);
      ctx.closePath();
    });
}

/** Edges of the color panels transition at p: x positions (fractions) of the content edge and the three panels. */
export const panelEdges = (p) => [0.3, 0.2, 0.1, 0].map((d) => ease([0.76, 0, 0.24, 1], Math.max(0, Math.min(1, (p - d) / 0.7))));
export function drawPanels(ctx, { p, color }, W, H) {
  const e = panelEdges(p);
  const c = [color, mixColor(color, "#ffffff", 0.45), mixColor(color, "#000000", 0.35)];
  for (let i = 0; i < 3; i++) {
    if (e[i + 1] <= e[i]) continue;
    ctx.fillStyle = c[i];
    ctx.fillRect(e[i] * W, 0, (e[i + 1] - e[i]) * W + 0.5, H);
  }
}
