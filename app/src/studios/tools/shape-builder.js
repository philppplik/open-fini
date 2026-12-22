// Shape Builder (Vector, Layout): drag across overlapping areas of the selected shapes to merge them, Alt-drag to
// remove them. Registration and pointer handling only; the geometry is loaded with the first activation
// (core/path-ops.js).
import { Tool } from "../../core/tool.js";
import { t } from "../../i18n/index.js";

export class ShapeBuilderTool extends Tool {
  static id = "shape-builder";
  static label = "Shape Builder";
  static icon = "intersect";
  static studios = ["vector", "layout"];
  static group = "shapes";
  cursor = "crosshair";
  mod = null;
  set = null; // { nodes, pieces } in page space
  key = "";
  hit = new Set();
  last = null;

  activate() {
    this.app.cv?.setCursor(this.cursor);
    this.app.status(t("Drag across areas of the selected shapes to merge them; Alt-drag removes them."));
    Promise.all([import("../../core/path-ops.js"), import("../../engine/vector/path.js")]).then(([m, p]) => {
      this.mod = m;
      this.path = p;
      if (this.app.tool === this) this.refresh();
    });
  }
  deactivate() {
    this.cancel();
    this.set = null;
    this.key = "";
    this.app.status("");
  }
  cancel() {
    this.hit = new Set();
    this.last = null;
    this.app.requestOverlay();
  }
  /** The areas follow the selection and the shapes; they are only recomputed when one of them changed. */
  refresh() {
    if (!this.mod) return;
    const key = this.app.selection.map((n) => `${n.id}:${n._rev | 0}`).join();
    if (key === this.key) return;
    this.key = key;
    this.hit = new Set();
    this.last = null;
    this.set = this.mod.builderPieces(this.app);
    this.app.requestOverlay();
  }
  at(x, y) {
    return this.set ? this.set.pieces.findIndex((p) => this.mod.insidePath(p.path, x, y)) : -1;
  }
  hover(e) {
    this.refresh();
    const i = this.at(e.x, e.y);
    if (i < 0 ? this.hit.size : !this.hit.has(i) || this.hit.size > 1) {
      this.hit = new Set(i < 0 ? [] : [i]);
      this.app.requestOverlay();
    }
  }
  pointerDown(e) {
    this.refresh();
    if (!this.set) return void (this.mod && this.app.toast(t("Select at least two overlapping shapes first."), "warning"));
    this.hit = new Set();
    this.last = [e.x, e.y];
    this.pointerMove(e);
  }
  pointerMove(e) {
    if (!this.last) return;
    this.remove = !!e.alt;
    const [x0, y0] = this.last;
    const steps = Math.max(1, Math.min(200, Math.ceil((Math.hypot(e.x - x0, e.y - y0) * this.app.view.zoom) / 4)));
    for (let k = 1; k <= steps; k++) {
      const i = this.at(x0 + ((e.x - x0) * k) / steps, y0 + ((e.y - y0) * k) / steps);
      if (i >= 0) this.hit.add(i);
    }
    this.last = [e.x, e.y];
    this.app.requestOverlay();
  }
  pointerUp(e) {
    if (!this.last) return;
    this.last = null;
    const hit = this.hit;
    this.hit = new Set();
    this.mod.buildShapes(this.app, this.set, hit, { remove: !!e.alt });
    this.refresh();
    this.app.requestOverlay();
  }
  keyDown(ev) {
    if (ev.key !== "Escape" || !this.last) return false;
    this.cancel();
    return true;
  }
  overlay(ctx) {
    if (!this.set) return;
    const [ox, oy] = this.app.pageToScreen(0, 0);
    const z = this.app.view.zoom;
    const { dataToPath2D, pathToData } = this.path;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(z, z);
    ctx.lineWidth = 1 / z;
    ctx.strokeStyle = "#8b7cf6";
    this.set.pieces.forEach((p, i) => {
      p.p2d ||= dataToPath2D(pathToData(p.path));
      if (this.hit.has(i)) {
        ctx.fillStyle = this.last && this.remove ? "rgba(239, 68, 68, 0.45)" : "rgba(139, 124, 246, 0.45)";
        ctx.fill(p.p2d, "evenodd");
      }
      ctx.stroke(p.p2d);
    });
    ctx.restore();
  }
}
