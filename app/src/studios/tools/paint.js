// Vector paint tools: Gradient (interactive on-canvas gradient editing) and Fill (applies the current style).
// The same ids are reused by the Pixel studio, whose tool set overrides behavior when app.studio === "pixel".
import { Tool } from "../../core/tool.js";
import { clone } from "../../core/util.js";
import { linearGradient, radialGradient, conicGradient, solid, worldMatrix, shapeGeometry, hasFillStroke } from "../../core/nodes.js";
import { apply, invert } from "../../core/math.js";
import { pathBBox } from "../../engine/vector/path.js";
import { pick } from "../../engine/hit.js";
import { toHex6 } from "../../core/color.js";
import { segmented } from "../../ui/controls.js";
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { gradientHandles, drawGradientHandles, dragGradientHandle, hitGradientHandle } from "../../ui/gradient-handles.js";
import { gradientChip, withGeometry } from "../../ui/gradient-chip.js";
import { pixelFill, PixelGradientDrag, FILL_OPTIONS, PIXEL_GRADIENT_OPTIONS } from "./pixel-paint.js";

const GRADIENTS = new Set(["linear", "radial", "conic"]);

/** Local bbox the gradient's unit coordinates refer to. */
function geoBox(node) {
  const g = shapeGeometry(node);
  if (g) return pathBBox(g) || { x: 0, y: 0, w: 1, h: 1 };
  if (node.type === "text") return node._bounds || { x: 0, y: 0, w: node.w || 1, h: node.h || 1 };
  return { x: 0, y: 0, w: node.w || 1, h: node.h || 1 };
}

export class GradientTool extends Tool {
  static id = "gradient";
  static label = "Gradient";
  static icon = "of:gradient";
  static shortcut = "G";
  static studios = ["vector", "layout", "pixel"];
  static group = "paint";
  static options = PIXEL_GRADIENT_OPTIONS;
  /** Options shown in the context bar: pixel mode paints with the foreground/background colors or a custom gradient. */
  static getOptions(studio) {
    return studio === "pixel" ? PIXEL_GRADIENT_OPTIONS : [];
  }
  cursor = "crosshair";

  target = null;
  drag = null;
  selStop = -1;

  activate() {
    this.app.cv?.setCursor("crosshair");
    this.#px?.preload();
    this.refresh();
  }

  get #px() {
    if (this.app.studio !== "pixel") return null;
    return this._px || (this._px = new PixelGradientDrag(this.app, this.opts));
  }

  refresh() {
    this.#px?.refresh();
    this.#sync();
    this.app.requestOverlay();
  }

  /** Follows the selection, which can also change outside the canvas (Layers panel, undo). */
  #sync(bar = true) {
    if (this.drag) return;
    const sel = this.app.selection.filter(hasFillStroke);
    const target = sel.length === 1 ? sel[0] : null;
    if (target === this.target) return;
    this.selStop = -1;
    this.target = target;
    if (bar) queueMicrotask(() => this.app.emit("contextbar"));
  }

  /** Which paint of the shape the tool edits: "fill" (default) or "stroke" (a stroke's gradient). */
  get paintKey() {
    return this.opts.paint === "stroke" && this.target?.stroke ? "stroke" : "fill";
  }

  /** The edited gradient (mesh fills belong to the Mesh Gradient tool). */
  get fill() {
    const f = this.paintKey === "stroke" ? this.target?.stroke?.fill : this.target?.fill;
    return f && GRADIENTS.has(f.type) ? f : null;
  }

  /** Stores a new gradient object on the target (no undo record). */
  #put(g) {
    if (this.paintKey === "stroke") this.target.stroke = { ...this.target.stroke, fill: g };
    else this.target.fill = g;
    this.app.doc.touch(this.target);
    this.app.requestRender();
    this.app.requestOverlay();
  }

  /** Unit → page. */
  toPage(u, v) {
    const b = geoBox(this.target);
    const [x, y] = apply(worldMatrix(this.target), b.x + u * b.w, b.y + v * b.h);
    return [x, y];
  }
  toUnit(px, py) {
    const b = geoBox(this.target);
    const inv = invert(worldMatrix(this.target));
    const [x, y] = apply(inv, px, py);
    return [(x - b.x) / (b.w || 1), (y - b.y) / (b.h || 1)];
  }
  get #M() {
    const b = geoBox(this.target);
    return { toPage: (u, v) => this.toPage(u, v), box: { w: b.w || 1, h: b.h || 1 } };
  }

  handles() {
    this.#sync();
    return this.fill ? gradientHandles(this.fill, this.#M) : [];
  }

  pointerDown(e) {
    const app = this.app;
    const doc = app.doc;
    if (this.#px) return this.#px.down(e);
    this.#sync();
    if (!this.target) {
      const hit = pick(app.context, e.x, e.y, 5 / app.view.zoom, { deep: true });
      if (hit && hasFillStroke(hit)) {
        app.select([hit]);
        this.refresh();
      }
      if (!this.target) return;
    }
    this.before = doc.snapshot(this.target, ["fill", "stroke"]);
    // grab an existing handle or stop
    const id = hitGradientHandle(this.handles(), e.x, e.y, 8 / app.view.zoom, { focal: e.ctrl });
    if (id) {
      const g = clone(this.fill);
      this.#put(g);
      if (id[0] === "s") this.selStop = +id.slice(1);
      this.drag = { kind: "handle", id };
      return;
    }
    if (this.paintKey === "stroke" && !this.target.stroke) return;
    // otherwise start a new gradient from this drag (an existing gradient keeps its stops and options)
    const base = this.paintKey === "stroke" ? this.target.stroke?.fill : this.target.fill;
    const t = this.fill?.type || this.opts.type || "linear";
    const c0 = base?.type === "solid" ? toHex6(base.color) : toHex6(app.style.fill?.type === "solid" ? app.style.fill.color : "#7c6df2");
    const g = this.fill ? clone(this.fill) : t === "radial" ? radialGradient(c0, "#ffffff") : t === "conic" ? conicGradient(c0, "#22d3ee") : linearGradient(c0, "#22d3ee");
    const [u, v] = this.toUnit(e.x, e.y);
    if (g.type === "linear") Object.assign(g, { x0: u, y0: v, x1: u, y1: v });
    else if (g.type === "radial") Object.assign(g, { cx: u, cy: v, fx: u, fy: v });
    else Object.assign(g, { cx: u, cy: v });
    const prev = { fill: this.target.fill, stroke: this.target.stroke };
    this.#put(g);
    this.drag = { kind: "new", x: e.x, y: e.y, prev };
  }

  pointerMove(e) {
    if (this.#px) return this.#px.move(e);
    if (!this.drag || !this.target) return;
    const f = this.fill;
    if (!f) return;
    const [u, v] = this.toUnit(e.x, e.y);
    // a new drag pulls the end, radius or angle handle
    const id = this.drag.kind === "new" ? (f.type === "linear" ? "p1" : f.type === "radial" ? "r" : "a") : this.drag.id;
    dragGradientHandle(f, id, u, v, this.#M, { shift: e.shift });
    if (id[0] === "s") {
      // keep the stops sorted; the selection follows the dragged stop
      const s = f.stops[+id.slice(1)];
      f.stops.sort((a, b) => a.o - b.o);
      this.selStop = f.stops.indexOf(s);
      this.drag.id = `s${this.selStop}`;
    }
    this.app.doc.touch(this.target);
    this.app.requestRender();
    this.app.requestOverlay();
  }

  keyDown(e) {
    if (this.#px) return this.#px.keyDown?.(e) || false;
    const f = this.fill;
    if (f && this.selStop >= 0 && (e.key === "Delete" || e.key === "Backspace") && f.stops.length > 2) {
      const before = this.app.doc.snapshot(this.target, ["fill", "stroke"]);
      const g = clone(f);
      g.stops.splice(this.selStop, 1);
      this.selStop = -1;
      this.#put(g);
      this.app.doc.recordSet(this.target, before, "Delete Gradient Stop");
      this.app.emit("docchange", {});
      return true;
    }
    return false;
  }

  deactivate() {
    this._px?.finish?.(); // a pending pixel gradient or mesh is applied when the tool changes
  }

  pointerUp(e) {
    if (this.#px) return this.#px.up(e);
    if (this.drag?.kind === "new" && this.target && this.before && Math.hypot(e.x - this.drag.x, e.y - this.drag.y) * this.app.view.zoom < 3) {
      // a click without a drag is no gradient: put the old paint back
      Object.assign(this.target, this.drag.prev);
      this.app.doc.touch(this.target);
      this.app.requestRender();
    } else if (this.drag && this.target && this.before) this.app.doc.recordSet(this.target, this.before, "Gradient");
    this.drag = null;
    this.before = null;
    this.app.emit("docchange", {});
    this.app.emit("contextbar");
    this.app.requestOverlay();
  }

  async doubleClick(e) {
    if (this.#px) return;
    // add a color stop where the line (or ring) is double-clicked
    const f = this.fill;
    if (!f) return;
    const [u, v] = this.toUnit(e.x, e.y);
    const probe = { ...f, stops: [{ o: 0 }] };
    dragGradientHandle(probe, "s0", u, v, this.#M);
    const { addStop } = await import("../../engine/paint/gradient.js");
    if (this.fill !== f) return;
    const before = this.app.doc.snapshot(this.target, ["fill", "stroke"]);
    const { stops, index } = addStop(f, probe.stops[0].o); // the new stop takes the color of the ramp there
    const g = { ...clone(f), stops };
    this.selStop = index;
    this.#put(g);
    this.app.doc.recordSet(this.target, before, "Add Gradient Stop");
    this.app.emit("contextbar");
  }

  contextBar() {
    if (this.app.studio === "pixel") return this.#px?.contextBar?.() || null;
    this.#sync(false);
    const f = this.fill;
    const type = f?.type || this.opts.type || "linear";
    const seg = segmented(
      [
        { value: "linear", label: "Linear", icon: "grad-linear", lib: "of" },
        { value: "radial", label: "Radial", icon: "grad-radial", lib: "of" },
        { value: "conic", label: t("Conical"), icon: "grad-conic", lib: "of" },
      ],
      type,
      (t) => {
        this.opts.type = t;
        if (this.target && f) {
          // the stops and the model's options stay; only the geometry changes
          const g = t === "radial" ? radialGradient() : t === "conic" ? conicGradient() : linearGradient();
          for (const k of ["steps", "spread", "space"]) if (f[k] !== undefined) g[k] = f[k];
          g.stops = f.stops.map((s) => ({ ...s }));
          const before = this.app.doc.snapshot(this.target, ["fill", "stroke"]);
          this.#put(g);
          this.app.doc.recordSet(this.target, before, "Gradient Type");
          this.refresh();
        }
      },
    );
    const which = segmented(
      [
        { value: "fill", label: N_("Fill"), text: N_("Fill") },
        { value: "stroke", label: N_("Stroke"), text: N_("Stroke") },
      ],
      this.opts.paint === "stroke" ? "stroke" : "fill",
      (v) => {
        this.opts.paint = v;
        this.selStop = -1;
        this.app.emit("contextbar");
        this.app.requestOverlay();
      },
    );
    const chip = f
      ? gradientChip({
          get: () => this.fill,
          set: (g, final) => {
            if (!this.target || !this.fill) return;
            // the state before the first live change of an edit is what undo returns to
            if (this._chip?.target !== this.target) this._chip = { target: this.target, before: this.app.doc.snapshot(this.target, ["fill", "stroke"]) };
            this.#put(withGeometry(this.fill, g));
            if (!final) return;
            this.app.doc.recordSet(this.target, this._chip.before, "Gradient");
            this._chip = null;
            this.app.emit("docchange", {});
          },
        })
      : h("span.of-hint", t("Drag across a shape to place a gradient"));
    return h("div.of-row.of-inline", seg.el, which.el, chip);
  }

  overlay(ctx) {
    if (this.#px) return this.#px.overlay(ctx);
    this.#sync();
    if (!this.target || !this.fill) return;
    const page = this.target._page;
    drawGradientHandles(ctx, this.fill, this.handles(), (p) => this.app.pageToScreen(p[0], p[1], page), { sel: this.selStop });
  }
}

/** Fill tool. Vector/layout: applies the current fill style to the clicked object. Pixel: see pixel tool set. */
export class FillTool extends Tool {
  static id = "fill";
  static label = "Fill";
  static icon = "paint-bucket";
  static shortcut = "F";
  static studios = ["vector", "layout", "pixel"];
  static group = "paint";
  static options = FILL_OPTIONS;
  static getOptions(studio) {
    return studio === "pixel" ? FILL_OPTIONS : [];
  }
  cursor = "copy";
  pointerDown(e) {
    const app = this.app;
    if (app.studio === "pixel") return pixelFill(app, e, this.opts);
    const hit = pick(app.context, e.x, e.y, 5 / app.view.zoom, { deep: !e.ctrl });
    if (!hit || !hasFillStroke(hit)) return;
    const f = e.alt ? null : app.style.fill ? clone(app.style.fill) : solid("#7c6df2");
    app.select([hit]);
    app.doc.set(hit, { fill: f }, "Fill");
  }
}
