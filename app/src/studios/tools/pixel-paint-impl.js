// Brush, Pencil, Eraser and the Pixel fill (loaded on demand, see lazy-pixel-tool.js).
import { StrokeEngine } from "../../engine/brush.js";
import { floodFill, Mask } from "../../engine/pixel/index.js";
import { toLayer, layerSpaceMask, filledAll } from "../../core/pixel.js";
import { toolTarget, commitTarget, dropTarget } from "./pixel-target.js";
import { brightness } from "../../core/color.js";
import { ctx2d } from "../../core/doc.js";
import { PixelToolImpl } from "./lazy-pixel-tool.js";

export class PaintImpl extends PixelToolImpl {
  hoverPt = null;
  get erase() {
    return this.shell.erase;
  }
  get hard() {
    return this.shell.hard;
  }

  deactivate() {
    this.hoverPt = null;
  }

  #settings(t) {
    const b = this.app.brush;
    let erase = this.erase;
    let color = this.app.style.primary;
    if (t.isMask) {
      // masks: light colors reveal, dark colors hide
      if (!erase) {
        erase = brightness(color) < 0.5;
        color = "#ffffff";
      }
    }
    return {
      size: Math.max(1, b.size / t.scale),
      hardness: this.hard ? 1 : b.hardness,
      opacity: b.opacity,
      flow: this.hard ? 1 : b.flow,
      spacing: this.hard ? 0.05 : b.spacing,
      smoothing: b.smoothing,
      pressureSize: b.pressureSize && this.shell.pressureAware,
      pressureOpacity: b.pressureOpacity,
      color,
      erase,
    };
  }

  pointerDown(e) {
    const app = this.app;
    const t = toolTarget(app, e, this.erase ? {} : { create: "over" });
    if (!t) return;
    this.t = t;
    const mask = layerSpaceMask(app, t);
    this.engine = new StrokeEngine(t.canvas, { ...this.#settings(t), mask });
    const [lx, ly] = toLayer(t, e.x, e.y);
    this.engine.begin(lx, ly, e.pointerType === "mouse" ? 1 : e.pressure);
    app.doc.touch(t.node);
    app.requestRender();
  }

  pointerMove(e) {
    if (!this.engine) return;
    const app = this.app;
    const raw = e.raw;
    const events = raw.getCoalescedEvents?.() || [];
    const list = events.length ? events : [raw];
    for (const ce of list) {
      const pe = app.cv.makeEvent(ce);
      const [lx, ly] = toLayer(this.t, pe.x, pe.y);
      this.engine.move(lx, ly, pe.pointerType === "mouse" ? 1 : pe.pressure);
    }
    this.hoverPt = [e.x, e.y];
    app.doc.touch(this.t.node);
    app.requestRender();
    app.requestOverlay();
  }

  hover(e) {
    this.hoverPt = [e.x, e.y];
    this.app.requestOverlay();
  }

  pointerUp() {
    if (!this.engine) return;
    const edit = this.engine.end();
    this.engine = null;
    commitTarget(this.app, this.t, edit, this.erase ? "Erase" : "Paint");
    this.app.doc.touch(this.t.node);
    this.app.requestRender();
    this.app.emit("pixels");
  }

  cancel() {
    this.pointerUp(); // what is on the layer already stays, as an undo step
  }

  keyDown(ev) {
    const b = this.app.brush;
    if (ev.key === "[" || ev.key === "]") {
      const f = ev.key === "]" ? 1 : -1;
      b.size = Math.max(1, Math.min(800, Math.round(b.size * (1 + 0.12 * f) + f)));
      this.app.emit("brush");
      this.app.requestOverlay();
      return true;
    }
    return false;
  }

  overlay(ctx) {
    const app = this.app;
    if (!this.hoverPt) return;
    const [x, y] = app.pageToScreen(this.hoverPt[0], this.hoverPt[1]);
    const r = Math.max(1.5, (app.brush.size / 2) * app.view.zoom);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(0,0,0,.7)";
    ctx.beginPath();
    ctx.arc(x, y, r + 1, 0, Math.PI * 2);
    ctx.stroke();
    if (r < 4) {
      ctx.beginPath();
      ctx.moveTo(x - 5, y);
      ctx.lineTo(x + 5, y);
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x, y + 5);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** Flood-fills the active pixel layer at the event position with the foreground color. */
export function pixelFill(app, e, opts) {
  const t = toolTarget(app, e, { create: "new" });
  if (!t) return;
  const [lx, ly] = toLayer(t, e.x, e.y);
  const W = t.canvas.width;
  const H = t.canvas.height;
  if (lx < 0 || ly < 0 || lx >= W || ly >= H) return dropTarget(app, t);
  const img = t.ctx.getImageData(0, 0, W, H);
  const before = new Uint8ClampedArray(img.data);
  const selMask = layerSpaceMask(app, t);
  const mask = selMask ? Mask.fromAlpha(ctx2d(selMask).getImageData(0, 0, W, H)) : undefined;
  const color = t.isMask ? (brightness(app.style.primary) >= 0.5 ? "#ffffff" : "#000000") : app.style.primary;
  const rect = floodFill(img, lx, ly, color, { tolerance: opts.tolerance, contiguous: opts.contiguous, antialias: opts.antialias !== false, grow: opts.grow, mask, opacity: app.brush.opacity });
  if (!rect.width) return dropTarget(app, t);
  t.ctx.putImageData(img, 0, 0);
  const rb = t.ctx.getImageData(rect.x, rect.y, rect.width, rect.height);
  // build the "before" patch from the saved copy
  const bp = new ImageData(new Uint8ClampedArray(rect.width * rect.height * 4), rect.width, rect.height);
  for (let y = 0; y < rect.height; y++) {
    const srcOff = ((rect.y + y) * W + rect.x) * 4;
    bp.data.set(before.subarray(srcOff, srcOff + rect.width * 4), y * rect.width * 4);
  }
  commitTarget(app, t, { x: rect.x, y: rect.y, before: bp, after: rb }, "Fill");
  if (!mask && rect.width === W && rect.height === H && !t.isMask && !before.some((v, i) => i % 4 === 3 && v)) filledAll(app, t.node);
  app.doc.touch(t.node);
  app.requestRender();
}
