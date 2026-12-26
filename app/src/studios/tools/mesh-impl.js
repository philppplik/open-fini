// Mesh gradient editing (loaded on demand by tools/mesh.js and by the Pixel gradient tool in "Mesh" mode).
//
// MeshEditor is the shared interaction: grid lines, points and the handles of the selected point drawn on the overlay;
// dragging points and handles, clicking inside the mesh to add a row and a column through that spot (the new crossing
// point takes the current color), Alt+click or Delete to remove the lines through a point, an eyedropper and a color
// chip for the selected point. A host maps the mesh's unit space to the page and stores the result:
//   VectorMeshImpl  the fill of one selected shape (Vector, Layout): undoable document edits
//   PixelMeshSession a mesh drawn onto the active pixel layer, editable until it is applied (Enter, tool switch)
import { createMesh, insertColumn, insertRow, removeColumn, removeRow, locate, pointIndex, isMesh, meshBounds, rasterizeMesh } from "../../engine/paint/mesh-gradient.js";
import { worldMatrix, shapeGeometry, isShape } from "../../core/nodes.js";
import { apply, invert } from "../../core/math.js";
import { pathBBox } from "../../engine/vector/path.js";
import { pick } from "../../engine/hit.js";
import { h } from "../../core/util.js";
import { toHex6, colorAlpha, parseColor, rgbToHex } from "../../core/color.js";
import { colorField, iconButton, switchField, button } from "../../ui/controls.js";
import { t, N_ } from "../../i18n/index.js";
import { buildPageDL } from "../../engine/dl.js";
import { renderToCanvas } from "../../engine/backends/canvas.js";
import { ctx2d, createCanvas } from "../../core/doc.js";
import { toLayer, layerSpaceMask } from "../../core/pixel.js";
import { toolTarget, commitTarget, dropTarget } from "./pixel-target.js";

const ACCENT = "#8b7cf6";
const DIRS = ["l", "r", "t", "b"];
const OPPOSITE = { l: "r", r: "l", t: "b", b: "t" };
const EDGE = 0.03; // clicks this close to an existing line (patch parameter) add only the other line

const clonePoint = (p) => ({ ...p, l: p.l.slice(), r: p.r.slice(), t: p.t.slice(), b: p.b.slice() });
const cloneMesh = (m) => ({ ...m, points: m.points.map(clonePoint) });
const withAlpha = (color, alpha = 1) => {
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
  return toHex6(color) + (a < 255 ? a.toString(16).padStart(2, "0") : "");
};

/** The color of the rendered page under (x, y), or null outside it. */
export function sampleAt(app, page, x, y) {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (!page || px < 0 || py < 0 || px >= page.w || py >= page.h) return null;
  const c = renderToCanvas(buildPageDL(app.doc, page), { scale: 1, crop: { x: px, y: py, w: 1, h: 1 }, width: 1, height: 1, bg: page.bg });
  const d = ctx2d(c).getImageData(0, 0, 1, 1).data;
  if (!d[3]) return null;
  return { color: rgbToHex(d[0], d[1], d[2]), alpha: d[3] / 255 };
}

export class MeshEditor {
  /** @param {object} host getMesh, toScreen(u, v), toUnit(x, y), pageToScreen(x, y), begin(), update(mesh), commit(label), sample(e), unitPerPx() */
  constructor(host) {
    this.host = host;
    this.sel = -1;
    this.drag = null;
    this.picking = false;
    this.color = { color: "#ffffff", alpha: 1 }; // the color new crossing points take
    this.colorEdit = false;
  }

  get mesh() {
    return this.host.getMesh();
  }

  hitTest(e) {
    const m = this.mesh;
    if (!m) return null;
    const [sx, sy] = this.host.pageToScreen(e.x, e.y);
    const tol = 7;
    const near = (q) => Math.hypot(q[0] - sx, q[1] - sy);
    const p = m.points[this.sel];
    if (p)
      for (const dir of DIRS) {
        const hd = p[dir];
        if (!hd[0] && !hd[1]) continue;
        if (near(this.host.toScreen(p.x + hd[0], p.y + hd[1])) <= tol) return { kind: "handle", k: this.sel, dir };
      }
    let best = null;
    let bd = tol;
    m.points.forEach((q, k) => {
      const d = near(this.host.toScreen(q.x, q.y));
      if (d <= bd) {
        bd = d;
        best = { kind: "point", k };
      }
    });
    return best;
  }

  /** @returns {boolean} whether the press hit the mesh */
  pointerDown(e) {
    const m = this.mesh;
    if (!m) return false;
    if (this.picking) {
      this.picking = false;
      const c = this.host.sample(e);
      if (c && m.points[this.sel]) this.setColor(withAlpha(c.color, c.alpha), true);
      this.host.changed();
      return true;
    }
    const hit = this.hitTest(e);
    if (hit?.kind === "handle") {
      this.host.begin();
      this.drag = { kind: "handle", k: hit.k, dir: hit.dir, work: cloneMesh(m) };
      return true;
    }
    if (hit?.kind === "point") {
      this.sel = hit.k;
      if (e.alt) {
        this.removeLines(hit.k);
        return true;
      }
      const [u, v] = this.host.toUnit(e.x, e.y);
      const p = m.points[hit.k];
      this.host.begin();
      this.drag = { kind: "point", k: hit.k, du: p.x - u, dv: p.y - v, work: cloneMesh(m) };
      this.host.changed();
      return true;
    }
    const [u, v] = this.host.toUnit(e.x, e.y);
    const loc = locate(m, u, v);
    if (!loc) return false;
    this.host.begin();
    this.host.update(this.addLines(m, loc));
    this.host.commit(t("Add Mesh Point"));
    this.host.changed();
    return true;
  }

  /** A row and a column through the patch location `loc`; selects the new point. */
  addLines(m, loc) {
    let next = m;
    let col = loc.u < 0.5 ? loc.j : loc.j + 1;
    let row = loc.v < 0.5 ? loc.i : loc.i + 1;
    const addCol = loc.u > EDGE && loc.u < 1 - EDGE;
    const addRow = loc.v > EDGE && loc.v < 1 - EDGE;
    if (addCol) {
      const n = insertColumn(next, loc.j, loc.u);
      if (n !== next) col = loc.j + 1;
      next = n;
    }
    if (addRow) {
      const n = insertRow(next, loc.i, loc.v);
      if (n !== next) row = loc.i + 1;
      next = n;
    }
    const k = pointIndex(next, row, col);
    // a fresh crossing point takes the current color; a point on an existing line keeps the surface's color
    if (addCol && addRow && next !== m) {
      next = cloneMesh(next);
      Object.assign(next.points[k], this.color);
    }
    this.sel = k;
    return next;
  }

  removeLines(k) {
    const m = this.mesh;
    if (!m || !m.points[k]) return;
    const row = Math.floor(k / (m.cols + 1));
    const col = k % (m.cols + 1);
    let next = m;
    if (col > 0 && col < m.cols) next = removeColumn(next, col);
    if (row > 0 && row < m.rows) next = removeRow(next, row);
    if (next === m) return;
    this.host.begin();
    this.host.update(next);
    this.host.commit(t("Remove Mesh Lines"));
    this.sel = -1;
    this.host.changed();
  }

  pointerMove(e) {
    const d = this.drag;
    if (!d) return;
    const [u, v] = this.host.toUnit(e.x, e.y);
    const p = d.work.points[d.k];
    if (d.kind === "point") {
      p.x = u + d.du;
      p.y = v + d.dv;
    } else {
      const hd = [u - p.x, v - p.y];
      p[d.dir] = hd;
      // Shift keeps the opposite handle in line (a smooth point)
      const o = OPPOSITE[d.dir];
      const len = Math.hypot(p[o][0], p[o][1]);
      const hl = Math.hypot(hd[0], hd[1]);
      if (e.shift && len > 0 && hl > 0) p[o] = [(-hd[0] / hl) * len, (-hd[1] / hl) * len];
    }
    d.moved = true;
    this.host.update(d.work);
  }

  pointerUp() {
    const d = this.drag;
    this.drag = null;
    if (d?.moved) this.host.commit(d.kind === "point" ? t("Move Mesh Point") : t("Edit Mesh Handle"));
    else if (d) this.host.cancelEdit?.();
  }

  setColor(c, final) {
    const m = this.mesh;
    if (!m || !m.points[this.sel]) return;
    if (!this.colorEdit) {
      this.host.begin();
      this.colorEdit = true;
    }
    const next = cloneMesh(m);
    this.color = { color: toHex6(c), alpha: colorAlpha(c) };
    Object.assign(next.points[this.sel], this.color);
    this.host.update(next);
    if (final) {
      this.colorEdit = false;
      this.host.commit(t("Mesh Point Color"));
    }
  }

  setSmooth(on) {
    const m = this.mesh;
    if (!m || m.smooth === on) return;
    this.host.begin();
    this.host.update({ ...cloneMesh(m), smooth: on });
    this.host.commit(t("Smooth Mesh Colors"));
  }

  keyDown(ev) {
    const m = this.mesh;
    if (ev.key === "Escape" && (this.picking || this.sel >= 0)) {
      this.picking = false;
      this.sel = -1;
      this.host.changed();
      return true;
    }
    if (!m || !m.points[this.sel]) return false;
    if (ev.key === "Delete" || ev.key === "Backspace") {
      this.removeLines(this.sel);
      return true;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (step) {
      const [ku, kv] = this.host.unitPerPx();
      const n = ev.shiftKey ? 10 : 1;
      const next = cloneMesh(m);
      next.points[this.sel].x += step[0] * ku * n;
      next.points[this.sel].y += step[1] * kv * n;
      this.host.begin();
      this.host.update(next);
      this.host.commit(t("Move Mesh Point"));
      return true;
    }
    return false;
  }

  overlay(ctx) {
    const m = this.mesh;
    if (!m) return;
    const S = (x, y) => this.host.toScreen(x, y);
    const P = m.points;
    const at = (r, c) => P[r * (m.cols + 1) + c];
    const edges = new Path2D();
    const curve = (a, ha, b, hb) => {
      const p0 = S(a.x, a.y);
      const p1 = S(a.x + ha[0], a.y + ha[1]);
      const p2 = S(b.x + hb[0], b.y + hb[1]);
      const p3 = S(b.x, b.y);
      edges.moveTo(p0[0], p0[1]);
      edges.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
    };
    for (let r = 0; r <= m.rows; r++) for (let c = 0; c < m.cols; c++) curve(at(r, c), at(r, c).r, at(r, c + 1), at(r, c + 1).l);
    for (let c = 0; c <= m.cols; c++) for (let r = 0; r < m.rows; r++) curve(at(r, c), at(r, c).b, at(r + 1, c), at(r + 1, c).t);
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.85)";
    ctx.lineWidth = 3;
    ctx.stroke(edges);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.2;
    ctx.stroke(edges);
    const sel = P[this.sel];
    if (sel) {
      const c = S(sel.x, sel.y);
      for (const dir of DIRS) {
        const hd = sel[dir];
        if (!hd[0] && !hd[1]) continue;
        const q = S(sel.x + hd[0], sel.y + hd[1]);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(c[0], c[1]);
        ctx.lineTo(q[0], q[1]);
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(q[0], q[1], 3.5, 0, 7);
        ctx.fill();
        ctx.stroke();
      }
    }
    P.forEach((p, k) => {
      const [x, y] = S(p.x, p.y);
      const big = k === this.sel;
      const s = big ? 5.5 : 4;
      ctx.fillStyle = p.color;
      ctx.strokeStyle = big ? ACCENT : "#fff";
      ctx.lineWidth = big ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.rect(x - s, y - s, s * 2, s * 2);
      ctx.fill();
      ctx.stroke();
      if (!big) {
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(x - s - 1, y - s - 1, s * 2 + 2, s * 2 + 2);
      }
    });
    ctx.restore();
  }

  /** Context-bar controls: color of the selected point (or of new points), eyedropper, smooth colors. */
  bar(extra = []) {
    const m = this.mesh;
    const p = m?.points[this.sel];
    const cur = p ? { color: p.color, alpha: p.alpha } : this.color;
    const chip = colorField({
      value: withAlpha(cur.color, cur.alpha),
      label: p ? N_("Point color") : N_("New point color"),
      onInput: (c) => (p ? this.setColor(c, false) : (this.color = { color: toHex6(c), alpha: colorAlpha(c) })),
      onChange: (c) => (p ? this.setColor(c, true) : (this.color = { color: toHex6(c), alpha: colorAlpha(c) })),
    });
    const pickBtn = iconButton({
      icon: "eyedropper", label: N_("Pick the point color from the canvas"), active: this.picking, disabled: !p,
      onClick: () => {
        this.picking = !this.picking;
        this.host.changed();
      },
    });
    const items = [chip.el, pickBtn];
    if (m) {
      items.push(switchField({ label: N_("Smooth colors"), value: m.smooth !== false, onChange: (v) => this.setSmooth(v) }).el);
      items.push(h("span.of-hint", t("{rows} × {cols} patches", { rows: m.rows, cols: m.cols })));
    }
    items.push(h("span.of-hint", m ? t("Click inside to add lines · Alt+click a point to remove its lines") : t("Click inside a shape to create a mesh")));
    return h("div.of-row.of-inline", { style: { gap: "10px", alignItems: "center" } }, ...items, ...extra);
  }
}

// ------------------------------------------------------------------------------------------------ Vector / Layout

/** Local bbox a shape's unit paint coordinates refer to. */
function geoBox(node) {
  const g = shapeGeometry(node);
  return (g && pathBBox(g)) || { x: 0, y: 0, w: node.w || 1, h: node.h || 1 };
}

function baseColor(fill) {
  if (fill?.type === "solid") return withAlpha(fill.color, (fill.alpha ?? 1) * parseColor(fill.color).a);
  if (Array.isArray(fill?.stops) && fill.stops[0]) return withAlpha(fill.stops[0].color, fill.stops[0].alpha ?? 1);
  return "#8e8e93";
}

/** The Mesh Gradient tool on the fill of one selected shape. */
export class VectorMeshImpl {
  constructor(app, tool) {
    this.app = app;
    this.tool = tool;
    this.target = null;
    this.before = null;
    this.editor = new MeshEditor(this);
    this.refresh();
  }

  refresh() {
    const sel = this.app.selection.filter(isShape);
    const next = sel.length === 1 ? sel[0] : null;
    if (next !== this.target) this.editor.sel = -1;
    this.target = next;
    this.app.requestOverlay();
  }

  getMesh() {
    const f = this.target?.fill;
    return f && f.type === "mesh" && isMesh(f) ? f : null;
  }
  toPage(u, v) {
    const b = geoBox(this.target);
    return apply(worldMatrix(this.target), b.x + u * b.w, b.y + v * b.h);
  }
  toUnit(x, y) {
    const b = geoBox(this.target);
    const [lx, ly] = apply(invert(worldMatrix(this.target)) || [1, 0, 0, 1, 0, 0], x, y);
    return [(lx - b.x) / (b.w || 1), (ly - b.y) / (b.h || 1)];
  }
  toScreen(u, v) {
    const [x, y] = this.toPage(u, v);
    return this.pageToScreen(x, y);
  }
  pageToScreen(x, y) {
    return this.app.pageToScreen(x, y, this.target?._page);
  }
  unitPerPx() {
    const a = this.toUnit(0, 0);
    const b = this.toUnit(1, 0);
    const c = this.toUnit(0, 1);
    return [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1])];
  }
  sample(e) {
    return sampleAt(this.app, this.target?._page || this.app.page, e.x, e.y);
  }

  begin() {
    if (!this.before && this.target) this.before = this.app.doc.snapshot(this.target, ["fill"]);
  }
  update(mesh) {
    if (!this.target) return;
    this.target.fill = mesh;
    this.app.doc.touch(this.target);
    this.app.requestRender();
    this.app.requestOverlay();
  }
  commit(label) {
    if (this.before && this.target) this.app.doc.recordSet(this.target, this.before, label);
    this.before = null;
    this.app.emit("docchange", {});
  }
  cancelEdit() {
    this.before = null;
  }
  changed() {
    this.app.emit("contextbar");
    this.app.requestOverlay();
  }

  hover() {}

  pointerDown(e) {
    const app = this.app;
    if (this.target && !this.target.locked && this.editor.pointerDown(e)) return;
    // pick (or switch to) the shape under the pointer
    const hit = pick(app.context, e.x, e.y, 5 / app.view.zoom, { deep: true });
    if (hit && isShape(hit) && hit !== this.target) {
      app.select([hit]);
      this.refresh();
      this.changed();
    }
    const tgt = this.target;
    if (!tgt || tgt.locked || hit !== tgt || this.getMesh()) return;
    // first click into a shape: turn its fill into a mesh and add the lines through the click
    const base = baseColor(tgt.fill);
    const mesh = createMesh({ rows: 1, cols: 1, colors: [{ color: toHex6(base), alpha: colorAlpha(base) }] });
    this.begin();
    const [u, v] = this.toUnit(e.x, e.y);
    const loc = locate(mesh, u, v) || { i: 0, j: 0, u: 0.5, v: 0.5 };
    this.update(this.editor.addLines(mesh, loc));
    this.commit(t("Mesh Gradient"));
    this.changed();
  }
  pointerMove(e) {
    this.editor.pointerMove(e);
  }
  pointerUp() {
    this.editor.pointerUp();
  }
  keyDown(e) {
    return this.editor.keyDown(e);
  }
  cancel() {
    if (this.editor.drag) this.editor.pointerUp();
    this.editor.picking = false;
  }
  overlay(ctx) {
    if (this.target && this.target._page) this.editor.overlay(ctx);
  }
  contextBar() {
    return this.editor.bar();
  }
}

// ------------------------------------------------------------------------------------------------ Pixel

/**
 * The Pixel gradient tool in "Mesh" mode: drag a rectangle on the active layer, then edit the mesh; the layer shows
 * the result live (inside the selection, at the brush opacity) and Enter (or switching tools) applies it as one undo
 * step. Escape discards it.
 */
export class PixelMeshSession {
  constructor(app, opts) {
    this.app = app;
    this.opts = opts;
    this.t = null;
    this.rect = null; // the mesh's unit square in layer pixels
    this.mesh = null;
    this.creating = null;
    this.editor = new MeshEditor(this);
  }

  get active() {
    return !!this.mesh;
  }

  getMesh() {
    return this.mesh;
  }
  toLayerPt(u, v) {
    const r = this.rect;
    return [r.x + u * r.w, r.y + v * r.h];
  }
  toPage(u, v) {
    const [x, y] = this.toLayerPt(u, v);
    return apply(this.t.world, x, y);
  }
  toUnit(x, y) {
    const [lx, ly] = toLayer(this.t, x, y);
    return [(lx - this.rect.x) / this.rect.w, (ly - this.rect.y) / this.rect.h];
  }
  toScreen(u, v) {
    const [x, y] = this.toPage(u, v);
    return this.app.pageToScreen(x, y);
  }
  pageToScreen(x, y) {
    return this.app.pageToScreen(x, y);
  }
  unitPerPx() {
    return [1 / this.rect.w, 1 / this.rect.h];
  }
  sample(e) {
    return sampleAt(this.app, this.app.page, e.x, e.y);
  }
  begin() {}
  update(mesh) {
    this.mesh = mesh;
    this.render();
  }
  commit() {}
  changed() {
    this.app.emit("contextbar");
    this.app.requestOverlay();
  }

  down(e) {
    if (this.mesh) {
      this.editor.pointerDown(e);
      return;
    }
    const tg = toolTarget(this.app, e, { create: "over" });
    if (!tg) return;
    this.t = tg;
    const p = toLayer(tg, e.x, e.y);
    this.creating = { p0: p, p1: p, e0: [e.x, e.y], e1: [e.x, e.y] };
  }
  move(e) {
    if (this.creating) {
      this.creating.p1 = toLayer(this.t, e.x, e.y);
      this.creating.e1 = [e.x, e.y];
      this.app.requestOverlay();
      return;
    }
    this.editor.pointerMove(e);
  }
  up() {
    const c = this.creating;
    if (!c) return this.editor.pointerUp();
    this.creating = null;
    const x = Math.min(c.p0[0], c.p1[0]);
    const y = Math.min(c.p0[1], c.p1[1]);
    const w = Math.abs(c.p1[0] - c.p0[0]);
    const hgt = Math.abs(c.p1[1] - c.p0[1]);
    if (w < 4 || hgt < 4) {
      dropTarget(this.app, this.t);
      this.app.requestOverlay();
      return;
    }
    const tg = this.t;
    this.rect = { x, y, w, h: hgt };
    this.before = tg.ctx.getImageData(0, 0, tg.canvas.width, tg.canvas.height);
    this.mask = layerSpaceMask(this.app, tg);
    this.dirty = null;
    const fg = this.app.style.primary || "#000000";
    const bg = this.app.style.secondary || "#ffffff";
    this.mesh = createMesh({ rows: 1, cols: 1, colors: (r, k) => ((r + k) % 2 ? bg : fg) });
    this.render();
    this.changed();
  }

  /** Redraws the layer: the pixels from before the session plus the mesh. */
  render() {
    const tg = this.t;
    if (!tg || !this.mesh) return;
    const W = tg.canvas.width;
    const H = tg.canvas.height;
    const ub = meshBounds(this.mesh);
    const [ax, ay] = this.toLayerPt(ub.x, ub.y);
    const [bx, by] = this.toLayerPt(ub.x + ub.w, ub.y + ub.h);
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by)));
    const x1 = Math.min(W, Math.ceil(Math.max(ax, bx)));
    const y1 = Math.min(H, Math.ceil(Math.max(ay, by)));
    // restore what the previous frame covered
    const d = this.dirty;
    if (d) tg.ctx.putImageData(this.before, 0, 0, d.x, d.y, d.w, d.h);
    this.dirty = null;
    if (x1 > x0 && y1 > y0) {
      const w = x1 - x0;
      const hh = y1 - y0;
      const r = this.rect;
      const { data } = rasterizeMesh(this.mesh, { width: w, height: hh, transform: [r.w, 0, 0, r.h, r.x - x0, r.y - y0] });
      const tmp = createCanvas(w, hh);
      const tctx = tmp.getContext("2d");
      tctx.putImageData(new ImageData(data, w, hh), 0, 0);
      if (this.mask) {
        tctx.globalCompositeOperation = "destination-in";
        tctx.drawImage(this.mask, -x0, -y0);
      }
      tg.ctx.save();
      tg.ctx.globalAlpha = this.app.brush?.opacity ?? 1;
      tg.ctx.drawImage(tmp, x0, y0);
      tg.ctx.restore();
      this.dirty = { x: x0, y: y0, w, h: hh };
    }
    this.app.doc.touch(tg.node);
    this.app.requestRender();
    this.app.requestOverlay();
  }

  /** Keeps the mesh on the layer as one undo step. */
  finish() {
    const tg = this.t;
    if (this.mesh && tg) {
      const after = tg.ctx.getImageData(0, 0, tg.canvas.width, tg.canvas.height);
      commitTarget(this.app, tg, { x: 0, y: 0, before: this.before, after }, t("Mesh Gradient"));
      this.app.doc.touch(tg.node);
      this.app.requestRender();
    }
    this.reset();
  }

  /** Discards the mesh. */
  discard() {
    const tg = this.t;
    if (this.mesh && tg && this.before) {
      tg.ctx.putImageData(this.before, 0, 0);
      this.app.doc.touch(tg.node);
      dropTarget(this.app, tg);
      this.app.requestRender();
    }
    this.reset();
  }

  reset() {
    this.mesh = null;
    this.before = null;
    this.mask = null;
    this.dirty = null;
    this.creating = null;
    this.editor.sel = -1;
    this.editor.drag = null;
    this.changed();
  }

  keyDown(ev) {
    if (!this.mesh) return false;
    if (ev.key === "Enter") {
      this.finish();
      return true;
    }
    if (ev.key === "Escape" && this.editor.sel < 0 && !this.editor.picking) {
      this.discard();
      return true;
    }
    return this.editor.keyDown(ev);
  }

  overlay(ctx) {
    const c = this.creating;
    if (c) {
      const a = this.app.pageToScreen(...c.e0);
      const b = this.app.pageToScreen(...c.e1);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      ctx.restore();
      return;
    }
    if (this.mesh) this.editor.overlay(ctx);
  }

  contextBar() {
    if (!this.mesh) return h("div.of-row.of-inline", h("span.of-hint", t("Drag a rectangle to place a mesh gradient on the layer")));
    return this.editor.bar([button(N_("Apply"), () => this.finish(), { variant: "primary" }), button(N_("Cancel"), () => this.discard())]);
  }
}
