// The Pixel studio's gradient on a layer (loaded on demand by tools/pixel-paint.js): a drag draws the gradient of the
// tool options (engine/paint/gradient-raster.js) as one undo step, and as long as that step is the newest one its
// handles stay on the canvas: start, end, stops and a radial gradient's focal point, plus every tool option, change
// the same gradient. Each change replaces the undo step, so one undo always removes the whole gradient.
import { frameScheduler } from "../../core/util.js";
import { apply } from "../../core/math.js";
import { createCanvas } from "../../core/doc.js";
import { toLayer, layerSpaceMask } from "../../core/pixel.js";
import { toolTarget, commitTarget, dropTarget, renewTarget } from "./pixel-target.js";
import { renderGradient } from "../../engine/paint/gradient-raster.js";
import { gradientHandles, drawGradientHandles, dragGradientHandle, hitGradientHandle } from "../../ui/gradient-handles.js";

/** Larger layers preview at a lower resolution while a handle moves. */
const DRAFT_PIXELS = 1.2e6;
const UNIT = { w: 1, h: 1 };

export class PixelGradientSession {
  /** @param {{ gradient(): object, stopsEdited(stops: object[]): void }} host the tool options as a gradient */
  constructor(app, opts, host) {
    this.app = app;
    this.opts = opts;
    this.host = host;
    this.end();
    this.schedule = frameScheduler(() => this.g && this.drag && this.paint(true));
  }

  /** Is the drawn gradient still the newest undo step (so that it may be changed)? */
  get live() {
    const h = this.app.doc?.history;
    return !!this.entry && this.doc === this.app.doc && h.entries[h.index - 1] === this.entry;
  }

  end() {
    this.g = null; // { shape, x0, y0, x1, y1, fx?, fy?, stops, steps?, spread?, space?, dither } in layer pixels
    this.t = null;
    this.entry = null;
    this.drag = null;
    this.sel = -1;
    this.before = null;
    this.mask = null;
  }

  // ---- handles (the line layout for every shape; the shared overlay draws them)
  get #f() {
    return { ...this.g, type: "linear" };
  }
  get #M() {
    return { toPage: (u, v) => apply(this.t.world, u, v), box: UNIT };
  }
  handles() {
    if (!this.g) return [];
    const hs = gradientHandles(this.#f, this.#M);
    if (this.g.shape === "radial") hs.unshift({ id: "f", p: this.#M.toPage(this.g.fx ?? this.g.x0, this.g.fy ?? this.g.y0), focal: true });
    return hs;
  }

  down(e) {
    if (this.live) {
      const id = hitGradientHandle(this.handles(), e.x, e.y, 8 / this.app.view.zoom, { focal: e.ctrl });
      if (id) {
        if (id[0] === "s") this.sel = +id.slice(1);
        this.g = { ...this.g, stops: this.g.stops.map((s) => ({ ...s })) };
        this.drag = { id, moved: false };
        return;
      }
    }
    this.end();
    const t = toolTarget(this.app, e, { create: "over" });
    if (!t) return;
    this.t = t;
    this.doc = this.app.doc;
    const [x, y] = toLayer(t, e.x, e.y);
    const { dither, ...g } = this.host.gradient();
    this.g = { ...g, shape: this.opts.type, dither, x0: x, y0: y, x1: x, y1: y };
    this.drag = { id: "p1", fresh: true };
  }

  move(e) {
    const d = this.drag;
    if (!d) return;
    const g = this.g;
    const [u, v] = toLayer(this.t, e.x, e.y);
    d.moved = true;
    if (d.id === "f") {
      // the focal point stays inside the circle and snaps back to the center
      const r = Math.hypot(g.x1 - g.x0, g.y1 - g.y0) * 0.98;
      const l = Math.hypot(u - g.x0, v - g.y0);
      const k = l * this.app.view.zoom < 6 ? 0 : l > r ? r / l : 1;
      g.fx = g.x0 + (u - g.x0) * k;
      g.fy = g.y0 + (v - g.y0) * k;
    } else {
      const old = [g.x0, g.y0];
      const f = this.#f;
      // the center of a round shape carries the whole gradient along
      const carry = d.id === "p0" && g.shape !== "linear";
      dragGradientHandle(f, d.id, u, v, this.#M, { shift: e.shift && !carry });
      Object.assign(g, { x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1 });
      const dx = g.x0 - old[0];
      const dy = g.y0 - old[1];
      if (carry) Object.assign(g, { x1: g.x1 + dx, y1: g.y1 + dy });
      if (g.fx !== undefined) Object.assign(g, { fx: g.fx + dx, fy: g.fy + dy });
      if (d.id[0] === "s") {
        const s = g.stops[this.sel];
        g.stops = [...g.stops].sort((a, b) => a.o - b.o);
        this.sel = g.stops.indexOf(s);
        d.id = `s${this.sel}`;
      }
    }
    if (!d.fresh) this.schedule();
    this.app.requestOverlay();
  }

  up() {
    const d = this.drag;
    this.drag = null;
    const g = this.g;
    if (!d || !g) return;
    if (d.fresh) {
      if (Math.hypot(g.x1 - g.x0, g.y1 - g.y0) < 2) {
        dropTarget(this.app, this.t);
        this.end();
        this.app.requestOverlay();
        return;
      }
      const c = this.t.canvas;
      this.before = this.t.ctx.getImageData(0, 0, c.width, c.height);
      this.mask = layerSpaceMask(this.app, this.t);
      this.commit();
      return;
    }
    if (!d.moved) return void this.app.requestOverlay();
    this.replace();
    if (d.id[0] === "s") this.host.stopsEdited(g.stops);
  }

  /** The tool options changed: the live gradient follows. */
  optionsChanged(live = false) {
    if (!this.live || this.drag) return;
    const { x0, y0, x1, y1, fx, fy } = this.g;
    this.g = { ...this.host.gradient(), shape: this.opts.type, x0, y0, x1, y1, ...(fx !== undefined ? { fx, fy } : {}) };
    if (live) this.paint(true);
    else this.replace();
  }

  /** Draws the gradient over the pixels from before it. */
  paint(draft = false) {
    const { ctx, canvas, node } = this.t;
    const g = this.g;
    const W = canvas.width;
    const H = canvas.height;
    const k = draft && W * H > DRAFT_PIXELS ? Math.ceil(Math.sqrt((W * H) / DRAFT_PIXELS)) : 1;
    const w = Math.ceil(W / k);
    const h = Math.ceil(H / k);
    const geo = { p0: [g.x0, g.y0], p1: [g.x1, g.y1], focal: g.fx !== undefined ? [g.fx, g.fy] : undefined };
    const img = renderGradient(g, { width: w, height: h, shape: g.shape, geo, dither: !!g.dither && k === 1, transform: [k, 0, 0, k, 0, 0] });
    const tmp = createCanvas(w, h);
    tmp.getContext("2d").putImageData(new ImageData(img.data, w, h), 0, 0);
    const full = createCanvas(W, H);
    const fctx = full.getContext("2d");
    fctx.drawImage(tmp, 0, 0, w * k, h * k);
    if (this.mask) {
      fctx.globalCompositeOperation = "destination-in";
      fctx.drawImage(this.mask, 0, 0);
    }
    ctx.putImageData(this.before, 0, 0);
    ctx.save();
    ctx.globalAlpha = this.app.brush?.opacity ?? 1;
    ctx.drawImage(full, 0, 0);
    ctx.restore();
    this.app.doc.touch(node);
    this.app.requestRender();
    this.app.requestOverlay();
  }

  commit() {
    this.paint();
    const c = this.t.canvas;
    const after = this.t.ctx.getImageData(0, 0, c.width, c.height);
    commitTarget(this.app, this.t, { x: 0, y: 0, before: this.before, after }, "Gradient");
    const h = this.app.doc.history;
    this.entry = h.entries[h.index - 1];
  }

  /** Swaps the gradient's undo step for one with the changed gradient. */
  replace() {
    if (!this.live) return;
    this.app.doc.undo();
    renewTarget(this.app, this.t);
    this.commit();
  }

  keyDown(e) {
    if (!this.live) return false;
    if (e.key === "Enter" || e.key === "Escape") {
      this.end();
      this.app.requestOverlay();
      return true;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.sel >= 0 && this.g.stops.length > 2) {
      const stops = this.g.stops.filter((_, i) => i !== this.sel);
      this.sel = -1;
      this.g = { ...this.g, stops };
      this.replace();
      this.host.stopsEdited(stops);
      return true;
    }
    return false;
  }

  overlay(ctx) {
    if (!this.g || (!this.drag && !this.live)) return;
    const S = (p) => this.app.pageToScreen(p[0], p[1]);
    const hs = this.drag?.fresh ? this.handles().filter((x) => x.id === "p0" || x.id === "p1") : this.handles();
    drawGradientHandles(ctx, this.#f, hs, S, { sel: this.sel });
  }
}
