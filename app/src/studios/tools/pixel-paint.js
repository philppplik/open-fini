// Pixel painting tools: Brush, Pencil, Eraser, plus the pixel-mode Fill and Gradient behaviors. Shells: the painting
// itself is in pixel-paint-impl.js (on demand).
import { h } from "../../core/util.js";
import { LazyPixelTool, pixelToolsNow, loadPixelTools, toolLoadFailed } from "./lazy-pixel-tool.js";
import { toHex6 } from "../../core/color.js";
import { sliderField, switchField } from "../../ui/controls.js";
import { N_, t } from "../../i18n/index.js";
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
  if (flow) row.append(mk("flow", N_("Flow"), 0.01, 1, 0.01, 100, "%").el);
  const press = switchField({ label: t("Pressure"), value: b.pressureSize, onChange: (v) => (b.pressureSize = v) });
  row.append(press.el);
  app.on("brush", () => size.set(b.size));
  return row;
}

class PaintBase extends LazyPixelTool {
  static impl = "PaintImpl";
  static keys = ["[", "]"];
  cursor = "none";
  erase = false;
  hard = false;
  pressureAware = true;
  contextBar() {
    return brushBar(this.app, { hardness: !this.hard });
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

/** Flood-fills the active pixel layer at the event position with the foreground color (pixel-paint-impl.js). */
export function pixelFill(app, e, opts) {
  const now = pixelToolsNow();
  if (now) return now.pixelFill(app, e, opts);
  const { doc, page } = app;
  loadPixelTools().then((m) => app.doc === doc && app.page === page && m.pixelFill(app, e, opts)).catch((err) => toolLoadFailed(app, "fill", err));
}

// ------------------------------------------------------------------ gradient (pixel mode)

export const PIXEL_GRADIENT_OPTIONS = [
  { key: "type", label: "Type", type: "select", default: "linear", options: [{ value: "linear", label: "Linear" }, { value: "radial", label: "Radial" }, { value: "conic", label: N_("Angular") }, { value: "reflected", label: N_("Reflected") }, { value: "diamond", label: N_("Diamond") }, { value: "mesh", label: N_("Mesh") }] },
  { key: "colors", label: "Colors", type: "select", default: "fg-bg", options: [{ value: "fg-bg", label: N_("Foreground → Background") }, { value: "fg-transparent", label: N_("Foreground → Transparent") }, { value: "bg-fg", label: N_("Background → Foreground") }, { value: "custom", label: N_("Custom") }] },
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
