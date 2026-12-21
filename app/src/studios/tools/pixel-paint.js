// Pixel painting tools: Brush, Pencil, Eraser, plus the pixel-mode Fill and Gradient behaviors.
import { Tool } from "../../core/tool.js";
import { h } from "../../core/util.js";
import { StrokeEngine } from "../../engine/brush.js";
import { paintTarget, toLayer, layerSpaceMask, commitPixelEdit, maskCanvas } from "../../core/pixel.js";
import { floodFill, Mask } from "../../engine/pixel/index.js";
import { brightness, cssColor, toHex6 } from "../../core/color.js";
import { createCanvas, ctx2d } from "../../core/doc.js";
import { sliderField, switchField, selectField } from "../../ui/controls.js";
import { N_ } from "../../i18n/index.js";
import { gradientChip } from "../../ui/gradient-chip.js";

/** Shared brush controls (bound to app.brush) shown in the context bar of every brush-like tool. */
export function brushBar(app, { opacity = true, flow = true, hardness = true } = {}) {
  const b = app.brush;
  const row = h("div.of-row.of-inline", { style: { gap: "14px" } });
  const mk = (key, label, min, max, step, scale = 1, unit = "") => {
    const f = sliderField({ label, value: b[key], min, max, step, unit, scale, onInput: (v) => (b[key] = v), onChange: (v) => {
      b[key] = v;
      app.emit("brush");
    } });
    f.el.style.width = "190px";
    return f;
  };
  const size = mk("size", "Size", 1, 800, 1, 1, "px");
  row.append(size.el);
  if (hardness) row.append(mk("hardness", "Hardness", 0, 1, 0.01, 100, "%").el);
  if (opacity) row.append(mk("opacity", "Opacity", 0.01, 1, 0.01, 100, "%").el);
  if (flow) row.append(mk("flow", "Flow", 0.01, 1, 0.01, 100, "%").el);
  const press = switchField({ label: "Pressure", value: b.pressureSize, onChange: (v) => (b.pressureSize = v) });
  row.append(press.el);
  app.on("brush", () => size.set(b.size));
  return row;
}

class PaintBase extends Tool {
  static studios = ["pixel"];
  erase = false;
  hard = false;
  cursor = "none";
  hoverPt = null;

  activate() {
    this.app.cv?.setCursor("none");
  }
  deactivate() {
    this.hoverPt = null;
  }
  contextBar() {
    return brushBar(this.app, { hardness: !this.hard });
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
      pressureSize: b.pressureSize && this.pressureAware !== false,
      pressureOpacity: b.pressureOpacity,
      color,
      erase,
    };
  }

  pointerDown(e) {
    const app = this.app;
    const t = paintTarget(app);
    if (!t) return;
    if (t.locked) return app.toast("This layer is locked.", "warning");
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
    commitPixelEdit(this.app, this.t, edit, this.erase ? "Erase" : "Paint");
    this.app.doc.touch(this.t.node);
    this.app.requestRender();
    this.app.emit("pixels");
  }

  cancel() {
    this.engine = null;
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

export class BrushTool extends PaintBase {
  static id = "brush";
  static label = "Paint Brush";
  static icon = "of:brush";
  static shortcut = "B";
  static group = "paint-brush";
}

export class PixelPencilTool extends PaintBase {
  static id = "pixel-pencil";
  static label = "Pixel Pencil";
  static icon = "of:pixel-pencil";
  static shortcut = "B";
  static group = "paint-brush";
  hard = true;
  pressureAware = false;
}

export class EraserTool extends PaintBase {
  static id = "eraser";
  static label = "Eraser";
  static icon = "eraser";
  static shortcut = "E";
  erase = true;
}

// ------------------------------------------------------------------ fill (paint bucket)

export const FILL_OPTIONS = [
  { key: "tolerance", label: "Tolerance", type: "int", min: 0, max: 255, step: 1, default: 32 },
  { key: "contiguous", label: "Contiguous", type: "bool", default: true },
  { key: "grow", label: "Grow", type: "int", min: 0, max: 10, step: 1, unit: "px", default: 0 },
  { key: "antialias", label: N_("Anti-alias"), type: "bool", default: true },
];

/** Flood-fills the active pixel layer at the event position with the foreground color. */
export function pixelFill(app, e, opts) {
  const t = paintTarget(app);
  if (!t) return;
  if (t.locked) return app.toast("This layer is locked.", "warning");
  const [lx, ly] = toLayer(t, e.x, e.y);
  const W = t.canvas.width;
  const H = t.canvas.height;
  if (lx < 0 || ly < 0 || lx >= W || ly >= H) return;
  const img = t.ctx.getImageData(0, 0, W, H);
  const before = new Uint8ClampedArray(img.data);
  const selMask = layerSpaceMask(app, t);
  const mask = selMask ? Mask.fromAlpha(ctx2d(selMask).getImageData(0, 0, W, H)) : undefined;
  const color = t.isMask ? (brightness(app.style.primary) >= 0.5 ? "#ffffff" : "#000000") : app.style.primary;
  const rect = floodFill(img, lx, ly, color, { tolerance: opts.tolerance, contiguous: opts.contiguous, antialias: opts.antialias !== false, grow: opts.grow, mask, opacity: app.brush.opacity });
  if (!rect.width) return;
  t.ctx.putImageData(img, 0, 0);
  const rb = t.ctx.getImageData(rect.x, rect.y, rect.width, rect.height);
  // build the "before" patch from the saved copy
  const bp = new ImageData(new Uint8ClampedArray(rect.width * rect.height * 4), rect.width, rect.height);
  for (let y = 0; y < rect.height; y++) {
    const srcOff = ((rect.y + y) * W + rect.x) * 4;
    bp.data.set(before.subarray(srcOff, srcOff + rect.width * 4), y * rect.width * 4);
  }
  commitPixelEdit(app, t, { x: rect.x, y: rect.y, before: bp, after: rb }, "Fill");
  app.doc.touch(t.node);
  app.requestRender();
}

// ------------------------------------------------------------------ gradient (pixel mode)

export const PIXEL_GRADIENT_OPTIONS = [
  { key: "type", label: "Type", type: "select", default: "linear", options: [{ value: "linear", label: "Linear" }, { value: "radial", label: "Radial" }, { value: "conic", label: N_("Angular") }, { value: "reflected", label: N_("Reflected") }, { value: "diamond", label: N_("Diamond") }, { value: "mesh", label: N_("Mesh") }] },
  { key: "colors", label: "Colors", type: "select", default: "fg-bg", options: [{ value: "fg-bg", label: "Foreground → Background" }, { value: "fg-transparent", label: "Foreground → Transparent" }, { value: "bg-fg", label: "Background → Foreground" }, { value: "custom", label: N_("Custom") }] },
  { key: "dither", label: N_("Dither"), type: "bool", default: true },
];

/**
 * The Gradient tool in Pixel: tool options, the gradient chip, and the two on-demand sessions that draw on the layer
 * (tools/pixel-gradient.js for lines and round shapes, tools/mesh-impl.js for the mesh type).
 */
export class PixelGradientDrag {
  constructor(app, opts) {
    this.app = app;
    this.opts = opts;
    this.mesh = null; // PixelMeshSession
    this.grad = null; // PixelGradientSession
    this.key = this.#key();
    this.loads = {};
    this.queued = []; // events that arrive while a session loads, replayed in order
  }
  get #kind() {
    return this.mesh?.active || this.opts.type === "mesh" ? "mesh" : "grad";
  }
  preload(kind = this.#kind) {
    return (this.loads[kind] ||= (kind === "mesh" ? import("./mesh-impl.js") : import("./pixel-gradient.js")).then((m) => {
      this[kind] = kind === "mesh" ? new m.PixelMeshSession(this.app, this.opts) : new m.PixelGradientSession(this.app, this.opts, this);
      for (const [k, ev] of this.queued.splice(0)) this[kind][k](ev);
      this.app.emit("contextbar");
    }));
  }
  #send(name, e) {
    const s = this[this.#kind];
    if (s) return s[name](e);
    this.queued.push([name, e]);
    this.preload();
  }
  down(e) {
    this.#send("down", e);
  }
  move(e) {
    this.#send("move", e);
  }
  up(e) {
    this.#send("up", e);
  }
  keyDown(e) {
    return this[this.#kind]?.keyDown(e) || false;
  }
  overlay(ctx) {
    this[this.#kind]?.overlay(ctx);
  }
  finish() {
    if (this.mesh?.active) this.mesh.finish();
    this.grad?.end();
  }

  /** The gradient the options describe: foreground/background stops or the custom ones, with the model's options. */
  gradient() {
    const { stops, steps, spread, space } = this.opts.gradient || {};
    const fg = this.app.style.primary;
    const bg = this.app.style.secondary;
    const two = { "fg-bg": [fg, bg, 1], "fg-transparent": [fg, fg, 0], "bg-fg": [bg, fg, 1] }[this.opts.colors] || [fg, bg, 1];
    const own = this.opts.colors === "custom" && stops;
    return {
      stops: own ? stops.map((s) => ({ ...s })) : [{ o: 0, color: toHex6(two[0]), alpha: 1 }, { o: 1, color: toHex6(two[1]), alpha: two[2] }],
      ...(steps ? { steps } : {}),
      ...(spread ? { spread } : {}),
      ...(space ? { space } : {}),
      dither: this.opts.dither !== false,
    };
  }
  /** Stops moved on the canvas become the custom gradient. */
  stopsEdited(stops) {
    this.#store({ ...this.opts.gradient, stops });
    this.app.emit("contextbar");
  }
  #store(g) {
    const { stops, steps, spread, space } = g;
    if (JSON.stringify(stops) !== JSON.stringify(this.gradient().stops)) this.opts.colors = "custom";
    this.opts.gradient = { stops: stops.map((s) => ({ ...s })), steps, spread, space };
    this.key = this.#key();
  }
  #key() {
    const { type, colors, dither, gradient } = this.opts;
    return JSON.stringify([type, colors, dither, gradient]);
  }
  /** Called when a tool option changes: the gradient on the canvas follows while it can still be edited. */
  refresh() {
    const key = this.#key();
    if (key === this.key) return;
    this.key = key;
    if (this.opts.type === "mesh") this.grad?.end();
    else this.grad?.optionsChanged();
    // after the select that changed has settled: the chip and the mesh hint belong to the new option
    setTimeout(() => this.app.emit("contextbar"));
  }
  contextBar() {
    if (this.#kind === "mesh") return this.mesh?.contextBar() || null;
    const colors = this.opts.colors;
    return h("div.of-row.of-inline", gradientChip({
      get: () => this.gradient(),
      set: (g, final) => {
        this.#store(g);
        this.grad?.optionsChanged(!final);
      },
      // the Colors option shows "Custom" once the editor is closed
      onClose: () => this.opts.colors !== colors && this.app.emit("contextbar"),
    }));
  }
}

export const PIXEL_PAINT_TOOLS = [BrushTool, PixelPencilTool, EraserTool];
export { maskCanvas, selectField };
