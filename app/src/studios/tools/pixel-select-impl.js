// Pixel selection tools: marquees, lassos, Magic Wand, Color Range (loaded on demand, see lazy-pixel-tool.js).
import { t, localeTag } from "../../i18n/index.js";
import { Mask, magicWand, colorRange } from "../../engine/pixel/index.js";
import { combineMask, opFrom, getMask, setMask } from "../../core/pixel.js";
import { createCanvas, ctx2d } from "../../core/doc.js";
import { buildPageDL } from "../../engine/dl.js";
import { renderToCanvas } from "../../engine/backends/canvas.js";
import { worldMatrix } from "../../core/nodes.js";
import { toolTarget } from "./pixel-target.js";
import { PixelToolImpl } from "./lazy-pixel-tool.js";

/** Page-sized RGBA image: the merged composite or only the active layer. */
function pageImage(app, { merged = true } = {}) {
  const page = app.page;
  const w = Math.round(page.w);
  const h = Math.round(page.h);
  if (merged) {
    const c = renderToCanvas(buildPageDL(app.doc, page), { scale: 1, width: w, height: h, bg: page.bg });
    return ctx2d(c).getImageData(0, 0, w, h);
  }
  const node = app.activeNode;
  const c = createCanvas(w, h);
  const ctx = ctx2d(c);
  const src = node && app.doc.pixels.get(node.id);
  if (src) {
    const W = worldMatrix(node);
    ctx.setTransform(W[0], W[1], W[2], W[3], W[4], W[5]);
    ctx.drawImage(src, 0, 0);
  }
  return ctx.getImageData(0, 0, w, h);
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Moves the outline without the pixels. Quick presses of the arrow keys (`key`) are one undo step. */
function shiftOutline(app, dx, dy, key) {
  const mask = getMask(app).clone();
  mask.translate(Math.round(dx), Math.round(dy));
  app.doc.tx("Move Selection", () => setMask(app, mask), key ? { coalesce: "outline" } : {});
}

class SelectImpl extends PixelToolImpl {
  grab = null; // the outline is being dragged

  #inside(e) {
    const m = getMask(this.app);
    return !!m && this.opts.mode === "replace" && !e.shift && !e.alt && m.get(Math.floor(e.x), Math.floor(e.y)) >= 128;
  }
  /** A drag that starts inside the selection moves its outline. */
  grabOutline(e) {
    this.grab = this.#inside(e) ? { x: e.x, y: e.y, sx: e.sx, sy: e.sy, moved: false } : null;
    return !!this.grab;
  }
  dragOutline(e) {
    const g = this.grab;
    if (!g) return false;
    if (Math.hypot(e.sx - g.sx, e.sy - g.sy) > 3) g.moved = true;
    if (g.moved) this.app.state.maskShift = [Math.round(e.x - g.x), Math.round(e.y - g.y)];
    this.app.requestOverlay();
    return true;
  }
  dropOutline() {
    const g = this.grab;
    const by = this.app.state.maskShift;
    if (!g) return false;
    this.grab = this.app.state.maskShift = null;
    if (g.moved) shiftOutline(this.app, ...by);
    else setMask(this.app, null, "Deselect"); // a plain click
    this.app.requestOverlay();
    return true;
  }
  hover(e) {
    this.app.cv?.setCursor(this.grabs && this.#inside(e) ? "move" : "crosshair");
  }
  keyDown(ev) {
    const d = ARROWS[ev.key];
    if (!d || !getMask(this.app)) return false;
    const k = ev.shiftKey ? 10 : 1;
    shiftOutline(this.app, d[0] * k, d[1] * k, true);
    return true;
  }
  finish(app, e, mask) {
    if (this.opts.feather > 0) mask.feather(this.opts.feather);
    combineMask(app, mask, opFrom(e, this.opts.mode), "Selection");
    const m = getMask(app);
    if (m && (this.id === "wand" || this.id === "color-range")) {
      let n = 0;
      for (let i = 0; i < m.data.length; i++) if (m.data[i] > 127) n++;
      app.status(t("{n} px selected ({percent}%)", { n: n.toLocaleString(localeTag()), percent: ((n / m.data.length) * 100).toFixed(1) }));
    }
  }
}

export class ShapeSelectImpl extends SelectImpl {
  grabs = true;
  get ellipse() {
    return this.shell.ellipse;
  }
  pointerDown(e) {
    if (this.grabOutline(e)) return;
    this.start = [e.x, e.y];
    this.cur = [e.x, e.y];
    this.sx = e.sx;
    this.sy = e.sy;
    this.moved = false;
  }
  rect(e) {
    let [x0, y0] = this.start;
    let dx = e.x - x0;
    let dy = e.y - y0;
    if (e.shift && !e.alt && this.opts.mode === "replace") {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * m;
      dy = Math.sign(dy || 1) * m;
    }
    if (e.alt && this.opts.mode === "replace") {
      x0 -= dx;
      y0 -= dy;
      dx *= 2;
      dy *= 2;
    }
    return { x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), w: Math.abs(dx), h: Math.abs(dy) };
  }
  pointerMove(e) {
    if (this.dragOutline(e) || !this.start) return;
    if (Math.hypot(e.sx - this.sx, e.sy - this.sy) > 3) this.moved = true;
    this.last = e;
    this.app.status(`W ${this.rect(e).w.toFixed(0)}  H ${this.rect(e).h.toFixed(0)}`);
    this.app.requestOverlay();
  }
  pointerUp(e) {
    const app = this.app;
    if (this.dropOutline() || !this.start) return;
    const r = this.rect(e);
    this.start = null;
    app.status("");
    if (!this.moved || r.w < 1 || r.h < 1) {
      if (this.opts.mode === "replace") setMask(app, null, "Deselect");
      return app.requestOverlay();
    }
    const W = Math.round(app.page.w);
    const H = Math.round(app.page.h);
    const mask = this.ellipse ? Mask.ellipse(W, H, r.x, r.y, r.w, r.h) : Mask.rect(W, H, r.x, r.y, r.w, r.h);
    this.finish(app, e, mask);
    app.requestOverlay();
  }
  cancel() {
    this.start = this.grab = this.app.state.maskShift = null;
    this.app.requestOverlay();
  }
  overlay(ctx) {
    if (!this.start || !this.moved || !this.last) return;
    const r = this.rect(this.last);
    const [x0, y0] = this.app.pageToScreen(r.x, r.y);
    const [x1, y1] = this.app.pageToScreen(r.x + r.w, r.y + r.h);
    ctx.save();
    ctx.lineWidth = 1;
    for (const [col, off] of [["#fff", 0], ["#000", 4]]) {
      ctx.strokeStyle = col;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = off;
      ctx.beginPath();
      if (this.ellipse) ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
      else ctx.rect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export class LassoImpl extends SelectImpl {
  grabs = true;
  pts = null;
  pointerDown(e) {
    if (this.grabOutline(e)) return;
    this.pts = [e.x, e.y];
  }
  pointerMove(e) {
    if (this.dragOutline(e) || !this.pts) return;
    const n = this.pts.length;
    if (Math.hypot(e.x - this.pts[n - 2], e.y - this.pts[n - 1]) * this.app.view.zoom < 2) return;
    this.pts.push(e.x, e.y);
    this.app.requestOverlay();
  }
  pointerUp(e) {
    if (this.dropOutline()) return;
    const pts = this.pts;
    this.pts = null;
    const app = this.app;
    if (!pts || pts.length < 6) {
      if (this.opts.mode === "replace") setMask(app, null, "Deselect");
      return app.requestOverlay();
    }
    const mask = Mask.polygon(Math.round(app.page.w), Math.round(app.page.h), pts, { antialias: true });
    this.finish(app, e, mask);
    app.requestOverlay();
  }
  cancel() {
    this.pts = this.grab = this.app.state.maskShift = null;
    this.app.requestOverlay();
  }
  overlay(ctx) {
    if (!this.pts) return;
    drawPolyline(ctx, this.app, this.pts, false);
  }
}

function drawPolyline(ctx, app, pts, closeHint, page = app.page) {
  ctx.save();
  ctx.lineWidth = 1;
  for (const [col, off] of [["#fff", 0], ["#000", 4]]) {
    ctx.strokeStyle = col;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = off;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      const [x, y] = app.pageToScreen(pts[i], pts[i + 1], page);
      ctx[i ? "lineTo" : "moveTo"](x, y);
    }
    if (closeHint) ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

export class PolyLassoImpl extends SelectImpl {
  pts = [];
  hoverPt = null;
  pointerDown(e) {
    const app = this.app;
    this.lastE = e;
    if (this.pts.length >= 6) {
      const d = Math.hypot(e.x - this.pts[0], e.y - this.pts[1]) * app.view.zoom;
      if (d < 8) return this.close(e);
    }
    this.pts.push(e.x, e.y);
    app.requestOverlay();
  }
  hover(e) {
    this.hoverPt = [e.x, e.y];
    this.app.requestOverlay();
  }
  pointerMove() {}
  pointerUp() {}
  doubleClick(e) {
    if (this.pts.length >= 6) this.close(e);
  }
  close(e) {
    const pts = this.pts;
    this.pts = [];
    const app = this.app;
    const mask = Mask.polygon(Math.round(app.page.w), Math.round(app.page.h), pts, { antialias: true });
    this.finish(app, e, mask);
    app.requestOverlay();
  }
  keyDown(ev) {
    if (ev.key === "Enter" && this.pts.length >= 6) {
      this.close(this.lastE || { shift: false, alt: false });
      return true;
    }
    if (ev.key === "Escape" && this.pts.length) {
      this.cancel();
      return true;
    }
    if (ev.key === "Backspace" && this.pts.length) {
      this.pts.length -= 2;
      this.app.requestOverlay();
      return true;
    }
    return !this.pts.length && super.keyDown(ev);
  }
  cancel() {
    this.pts = [];
    this.app.requestOverlay();
  }
  deactivate() {
    this.pts = [];
  }
  overlay(ctx) {
    if (!this.pts.length) return;
    const pts = this.hoverPt ? [...this.pts, ...this.hoverPt] : this.pts;
    drawPolyline(ctx, this.app, pts, false);
  }
}

export class WandImpl extends SelectImpl {
  pointerDown(e) {
    const app = this.app;
    if (this.opts.sample !== "merged" && !toolTarget(app, e, { read: true })) return;
    const img = pageImage(app, { merged: this.opts.sample === "merged" });
    const mask = magicWand(img, e.x, e.y, { tolerance: this.opts.tolerance, contiguous: this.opts.contiguous, antialias: true });
    if (mask.isEmpty() && this.opts.mode === "replace") return setMask(app, null, "Deselect");
    this.finish(app, e, mask);
  }
}

export class ColorRangeImpl extends SelectImpl {
  pointerDown(e) {
    const app = this.app;
    if (this.opts.sample === "layer" && !toolTarget(app, e, { read: true })) return;
    const img = pageImage(app, { merged: this.opts.sample !== "layer" });
    const x = Math.max(0, Math.min(img.width - 1, Math.floor(e.x)));
    const y = Math.max(0, Math.min(img.height - 1, Math.floor(e.y)));
    const half = Math.floor((parseInt(this.opts.size, 10) || 1) / 2);
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = Math.max(0, y - half); yy <= Math.min(img.height - 1, y + half); yy++) {
      for (let xx = Math.max(0, x - half); xx <= Math.min(img.width - 1, x + half); xx++) {
        const i = (yy * img.width + xx) * 4;
        r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
      }
    }
    const color = `#${[r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, "0")).join("")}`;
    // the engine takes tolerance and softness in color-distance units (0-255); the slider is a percentage
    const mask = colorRange(img, color, { tolerance: this.opts.tolerance, fuzziness: (this.opts.fuzziness / 100) * 255 });
    if (this.opts.invert) mask.invert();
    this.finish(app, e, mask);
  }
}
