// Spreadsheet app UI (Office Suite ▸ Spreadsheet, docs/office-sheet.md): ribbon, formula bar, a canvas grid with
// virtualized rows/columns (toolkit/virtual.js axes, so a million rows cost nothing), frozen panes, headers,
// selection, in-cell editor, fill handle, column/row resizing, charts drawn into the grid, filter buttons and sheet
// tabs. Every model change goes through commitOffice (one undo step each). The instance returned by mountSheet is
// `app.officeUI` while the document is active; commands (commands/office-sheet.js) call its methods.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { commitOffice } from "../../core/office.js";
import { officeItemAnchor } from "../../collab/anchors.js";
import { moveCellComments } from "../../ui/collab/office-anchors.js";
import { anchorLabel } from "../comment-places.js";
import { ribbon, button, formulaBar, colorPicker, fontControls, numberFormatMenu, zoomControl, officeContextMenu } from "../toolkit/ui.js";
import { createAxis } from "../toolkit/virtual.js";
import { colName, parseRange, formatRange, normRange, parseRef } from "../toolkit/selection.js";
import { toDelimited, parseDelimited, rowsToHtml } from "../toolkit/clipboard.js";
import { fmtToCode } from "./numfmt-code.js";
import * as M from "./model.js";
import * as N from "./notation.js";
import { parseFormula, rcKey, keyRC, compareValues, MAX_ROWS, MAX_COLS } from "./formula.js";
import { cellLook, cfStatsFor, chartItems, sparkItems, FONT } from "./render.js";
import { validationAt, sparklineAt, collapsedIndexes, checkInput, invalidWrites } from "./depth.js";
import { outlineLevels } from "./depth-io.js";
import { calcFor } from "./app.js";
import { registerEditor } from "../../core/open-edit.js";

const HEAD_H = 22; // column header height (the outline gutter adds to it)
const CLIP_MIME = "application/x-openfini-sheet";
/** What keeps the focus when a cell is left for it. */
const TAKES_KEYS = 'sl-dialog, dialog, [role="dialog"], [role="alertdialog"], input, textarea, select, sl-input, sl-textarea, sl-select, [contenteditable="true"]';
let cssLoaded = false;
let commandsReady = null;

function loadCss() {
  if (cssLoaded || typeof document === "undefined") return;
  cssLoaded = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("styles/office-sheet.css", document.baseURI).href }));
}

export async function mountSheet(host, doc, app) {
  loadCss();
  commandsReady ||= import("../../commands/office-sheet.js").then((m) => m.registerSheetCommands(app));
  await commandsReady;
  return new SheetView(host, doc, app);
}

/** "=" and "=sum(": the beginning of a formula, or one with a mistake. */
export function unfinished(text) {
  if (text[0] !== "=") return false;
  try {
    return !text.slice(1).trim() || !parseFormula(text.slice(1).trim());
  } catch {
    return true;
  }
}

let clipboard = null; // { text, block, from, sid, cut, range }

export class SheetView {
  constructor(host, doc, app) {
    this.kind = "sheet";
    this.doc = doc;
    this.app = app;
    this.sid = doc.office.model.active;
    this.sel = { r: 0, c: 0 };
    this.anchor = { r: 0, c: 0 };
    this.range = { r0: 0, c0: 0, r1: 0, c1: 0 };
    this.zoom = 1;
    this.chartSel = null;
    this.editing = null;
    this.charts = new Map();
    this.version = 0;
    this.HH = HEAD_H;
    this.GW = 0;
    this.GH = 0;
    N.setNotationLanguage(app.prefs.sheetLanguage);
    this.shownLoc = this.loc;
    this.build(host);
    const offs = [doc.office.on("change", (info) => this.onModel(info)), app.on("prefs", () => this.readNotation()), app.on("locale", () => this.readNotation())];
    this.off = () => offs.forEach((off) => off?.());
    this.onModel({});
  }

  // ---------------------------------------------------------------------------------------------------- model

  get model() {
    return this.doc.office.model;
  }
  get sheet() {
    return M.sheetById(this.model, this.sid) || M.activeSheet(this.model);
  }
  /** How numbers, dates and functions are written here (Settings ▸ General ▸ Number and function language). */
  get loc() {
    return N.notation();
  }
  /** After a settings change: shows the cells in the notation chosen now. */
  readNotation() {
    N.setNotationLanguage(this.app.prefs.sheetLanguage);
    if (this.loc === this.shownLoc) return;
    this.shownLoc = this.loc;
    this.stopEdit(false);
    this.onModel({});
  }
  /** The text of a cell while it is edited, in the local notation. */
  editText(a1 = this.a1) {
    return N.editTextLocal(this.sheet.cells[a1], this.loc);
  }
  get calc() {
    return calcFor(this.doc);
  }

  commit(label, next, opts = {}) {
    if (!next || next === this.model) return;
    const sel = { sid: this.sid, r: this.sel.r, c: this.sel.c };
    commitOffice(this.doc, t(label), next, { sel, selBefore: sel, ...opts });
  }

  onModel(info) {
    this.version++;
    if (!M.sheetById(this.model, this.sid)) this.sid = this.model.active;
    if (info?.sel?.sid && (info.origin === "undo" || info.origin === "redo") && M.sheetById(this.model, info.sel.sid)) {
      this.sid = info.sel.sid;
      this.select(info.sel.r, info.sel.c, false, false);
    }
    calcFor(this.doc); // bring the engine up to date
    this.layout();
    this.renderTabs();
    this.syncBar();
    this.paint();
    this.app.emit("officestatus");
  }

  /** Axes for the current sheet (sizes, hidden and filtered rows). */
  layout() {
    const s = this.sheet;
    const ext = M.extentOf(s);
    const rowCount = Math.min(MAX_ROWS, Math.max(this.rowsWanted || 0, 1000, ext.rows + 200, this.sel.r + 50));
    const colCount = Math.min(MAX_COLS, Math.max(this.colsWanted || 0, 26, ext.cols + 10, this.sel.c + 10));
    const sizes = { ...s.rows };
    this.hidden = M.filteredRows(s, (r, c) => cellLook(s, this.calc, r, c).text);
    for (const r of this.hidden) sizes[r] = 0;
    // rows and columns of collapsed groups (Data ▸ Group) are hidden too
    for (const r of collapsedIndexes(s, "row")) (sizes[r] = 0), this.hidden.add(r);
    const colSizes = { ...s.cols };
    for (const c of collapsedIndexes(s, "col")) colSizes[c] = 0;
    this.rows = createAxis({ count: rowCount, size: M.DEFAULT_ROW, sizes });
    this.cols = createAxis({ count: colCount, size: M.DEFAULT_COL, sizes: colSizes });
    // outline gutter for row and column groups (levels with +/- buttons) left of and above the headers
    this.outline = { row: outlineLevels(s.groups?.row), col: outlineLevels(s.groups?.col) };
    const depth = (m) => (m.size ? Math.max(...m.values()) : 0);
    this.GW = depth(this.outline.row) ? depth(this.outline.row) * 14 + 14 : 0;
    this.GH = depth(this.outline.col) ? depth(this.outline.col) * 14 + 14 : 0;
    this.HW = this.GW + Math.max(40, 12 + String(rowCount).length * 8);
    this.HH = this.GH + HEAD_H;
    this.fr = Math.min(s.freeze?.r || 0, rowCount - 1);
    this.fc = Math.min(s.freeze?.c || 0, colCount - 1);
    this.sizer.style.width = `${(this.HW + this.cols.total) * this.zoom}px`;
    this.sizer.style.height = `${(this.HH + this.rows.total) * this.zoom}px`;
  }

  // ---------------------------------------------------------------------------------------------------- DOM

  build(host) {
    const doCmd = (id) => () => this.app.run(id);
    const fmt = (patch) => () => this.setStyle(patch);
    this.fonts = fontControls({ onFamily: (font) => this.setStyle({ font }), onSize: (size) => this.setStyle({ size }) });
    this.textColor = colorPicker({ label: "Text color", icon: "fonts", value: "#000000", onPick: (color) => this.setStyle({ color }) });
    this.fillColor = colorPicker({ label: "Fill color", icon: "paint-bucket", value: null, allowNone: true, onPick: (fill) => this.setStyle({ fill }) });
    this.zoomCtl = zoomControl({ value: 1, min: 0.5, max: 3, onChange: (z) => this.setZoom(z) });
    const toggles = {
      b: button({ text: "B", label: "Bold", onClick: () => this.toggle("b"), toggle: true, shortcut: "Ctrl+B" }),
      i: button({ icon: "type-italic", label: "Italic", onClick: () => this.toggle("i"), toggle: true, shortcut: "Ctrl+I" }),
      u: button({ icon: "type-underline", label: "Underline", onClick: () => this.toggle("u"), toggle: true, shortcut: "Ctrl+U" }),
      st: button({ icon: "type-strikethrough", label: "Strikethrough", onClick: () => this.toggle("st"), toggle: true }),
    };
    this.toggles = toggles;
    toggles.b.style.fontWeight = "700";
    this.ribbon = ribbon([
      { id: "clipboard", label: "Clipboard", items: [button({ icon: "scissors", label: "Cut", onClick: doCmd("sheet.cut") }), button({ icon: "files", label: "Copy", onClick: doCmd("sheet.copy") }), button({ icon: "clipboard", label: "Paste", onClick: doCmd("sheet.paste") })] },
      { id: "font", label: "Font", items: [this.fonts.el, toggles.b, toggles.i, toggles.u, toggles.st, this.textColor.el, this.fillColor.el, button({ icon: "border", label: "Borders", onClick: doCmd("sheet.bordersAll") })] },
      { id: "align", label: "Alignment", items: [button({ icon: "text-left", label: "Align left", onClick: fmt({ ha: "left" }) }), button({ icon: "text-center", label: "Center", onClick: fmt({ ha: "center" }) }), button({ icon: "text-right", label: "Align right", onClick: fmt({ ha: "right" }) }), button({ icon: "text-wrap", label: "Wrap text", onClick: () => this.toggle("wrap") }), button({ icon: "arrows-angle-contract", label: "Merge cells", onClick: doCmd("sheet.merge") })] },
      { id: "number", label: "Number", items: [numberFormatMenu({ onPick: (f) => this.setStyle({ nf: f.type === "general" ? null : ["date", "datetime"].includes(f.type) ? fmtToCode(f).replace("yyyy-mm-dd", this.loc.date) : fmtToCode(f) }) }), button({ icon: "percent", label: "Percent", onClick: fmt({ nf: "0%" }) }), button({ ...(this.loc.currency ? { text: "€" } : { icon: "currency-dollar" }), label: "Currency", onClick: () => this.setStyle({ nf: fmtToCode({ type: "currency", currency: this.loc.currency || "USD" }) }) }), button({ text: ".0", label: "More decimals", onClick: () => this.decimals(1) }), button({ text: ".00→.0", label: "Fewer decimals", onClick: () => this.decimals(-1) })] },
      { id: "cells", label: "Cells", items: [button({ icon: "plus-square", label: "Insert row above", onClick: doCmd("sheet.insertRowAbove") }), button({ icon: "trash", label: "Delete rows", onClick: doCmd("sheet.deleteRows") }), button({ icon: "plus-square-dotted", label: "Insert column left", onClick: doCmd("sheet.insertColLeft") }), button({ icon: "trash3", label: "Delete columns", onClick: doCmd("sheet.deleteCols") })] },
      { id: "data", label: "Data", items: [button({ icon: "arrow-down-up", label: "Sort ascending", onClick: doCmd("sheet.sortAsc") }), button({ icon: "filter", label: "Filter", onClick: doCmd("sheet.filter") }), button({ icon: "pin-angle", label: "Freeze panes", onClick: doCmd("sheet.freeze") }), button({ icon: "hash", label: "Insert function", onClick: () => this.insertFunction() })] },
      { id: "tables", label: "Tables", items: [button({ icon: "table", label: "Format as table", onClick: doCmd("sheet.formatTable") }), button({ icon: "ui-checks", label: "Data validation", onClick: doCmd("sheet.validation") }), button({ icon: "bookmark", label: "Named ranges", onClick: doCmd("sheet.names") }), button({ icon: "diagram-3", label: "Pivot table", onClick: doCmd("sheet.pivot") }), button({ icon: "chevron-bar-contract", label: "Group", onClick: doCmd("sheet.groupRows") })] },
      { id: "insert", label: "Insert", items: [button({ icon: "bar-chart", label: "Insert chart", onClick: doCmd("sheet.insertChart") }), button({ icon: "graph-up", label: "Sparkline", onClick: doCmd("sheet.sparkline") }), button({ icon: "droplet-half", label: "Conditional formatting", onClick: doCmd("sheet.conditional") })] },
      { id: "zoom", label: "Zoom", items: [this.zoomCtl.el] },
    ]);
    this.bar = formulaBar({ onCommit: (text, { move }) => this.commitInput(text, move), onCancel: () => this.cancelBar(), onRefCommit: (ref) => this.goTo(ref) });
    this.canvas = h("canvas.of-sheet__canvas", { "aria-hidden": "true" });
    this.sizer = h("div.of-sheet__sizer");
    this.scroller = h("div.of-sheet__scroller", { tabindex: "0", role: "grid", "aria-label": t("Spreadsheet grid"), "aria-roledescription": t("spreadsheet") }, this.sizer);
    this.editor = h("textarea.of-sheet__editor", { "data-open-edit": "", spellcheck: "false", "aria-label": t("Cell editor"), rows: "1" });
    this.live = h("div.of-sheet__live", { "aria-live": "polite", role: "status" });
    this.gridEl = h("div.of-sheet__grid", this.canvas, this.scroller, this.editor, this.live);
    this.tabs = h("div.of-sheet__tabs", { role: "tablist", "aria-label": t("Sheets") });
    this.el = h("div.of-sheet", this.ribbon, this.bar.el, this.gridEl, this.tabs);
    host.replaceChildren(this.el);
    this.bindEvents();
    this.ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => this.paint()) : null;
    this.ro?.observe(this.gridEl);
  }

  renderTabs() {
    const sheets = this.model.sheets;
    // The buttons stay the same elements as long as the sheets do. A click on a tab first takes over what is typed in a cell
    // or the formula bar, which comes here between press and release: a new button there would swallow the click.
    const known = this.tabsOf || [];
    if (known.length !== sheets.length || known.some((id, i) => id !== sheets[i].id)) {
      this.tabsOf = sheets.map((s) => s.id);
      const add = h("button.of-sheet__tab-add", { type: "button", "data-control": "sheet.add", "aria-label": t("Add sheet"), title: t("Add sheet") }, h("sl-icon", { name: "plus-lg" }));
      add.addEventListener("click", () => this.addSheet());
      this.tabs.replaceChildren(add, ...sheets.map((s, i) => this.sheetTab(s.id, i)));
    }
    this.tabs.querySelectorAll(".of-sheet__tab").forEach((b, i) => {
      if (b.textContent !== sheets[i].name) b.textContent = sheets[i].name;
      b.setAttribute("aria-selected", String(sheets[i].id === this.sid));
    });
  }

  sheetTab(id, i) {
    const b = h("button.of-sheet__tab", { type: "button", role: "tab", draggable: "true", title: t("Double-click to rename") });
    b.addEventListener("click", () => this.showSheet(id));
    b.addEventListener("dblclick", () => this.renameSheet(id));
    b.addEventListener("contextmenu", (e) => (this.showSheet(id), officeContextMenu(this.app, e, "office-sheet", { doc: this.doc, view: this, tab: true })));
    b.addEventListener("dragstart", (e) => e.dataTransfer?.setData("text/x-sheet", id));
    b.addEventListener("dragover", (e) => e.preventDefault());
    b.addEventListener("drop", (e) => {
      const from = e.dataTransfer?.getData("text/x-sheet");
      if (from && from !== id) this.commit("Move Sheet", M.moveSheet(this.model, from, i));
    });
    return b;
  }

  // ---------------------------------------------------------------------------------------------------- geometry

  get vw() {
    return this.gridEl.clientWidth / this.zoom;
  }
  get vh() {
    return this.gridEl.clientHeight / this.zoom;
  }
  get sx() {
    return this.scroller.scrollLeft / this.zoom;
  }
  get sy() {
    return this.scroller.scrollTop / this.zoom;
  }
  colX(c) {
    const fw = this.cols.offsetOf(this.fc);
    return c < this.fc ? this.HW + this.cols.offsetOf(c) : this.HW + fw + this.cols.offsetOf(c) - fw - this.sx;
  }
  rowY(r) {
    const fh = this.rows.offsetOf(this.fr);
    return r < this.fr ? this.HH + this.rows.offsetOf(r) : this.HH + fh + this.rows.offsetOf(r) - fh - this.sy;
  }
  colAt(x) {
    const fw = this.cols.offsetOf(this.fc);
    const px = x - this.HW;
    return px < fw ? this.cols.indexAt(px) : this.cols.indexAt(px + this.sx);
  }
  rowAt(y) {
    const fh = this.rows.offsetOf(this.fr);
    const py = y - this.HH;
    return py < fh ? this.rows.indexAt(py) : this.rows.indexAt(py + this.sy);
  }
  /** Visible index ranges: frozen part [0, f) and the scrolled part from `start`. */
  visible(axis, f, scroll, view, header) {
    const fsize = axis.offsetOf(f);
    const start = axis.indexAt(fsize + scroll);
    const end = Math.min(axis.count, axis.indexAt(fsize + scroll + Math.max(0, view - header - fsize)) + 1);
    return { frozen: [0, f], scroll: [Math.max(f, start), end] };
  }
  cellRect(r, c) {
    const g = M.mergeAt(this.sheet, r, c);
    const r0 = g ? g.r0 : r;
    const c0 = g ? g.c0 : c;
    const r1 = g ? g.r1 : r;
    const c1 = g ? g.c1 : c;
    return { x: this.colX(c0), y: this.rowY(r0), w: this.cols.offsetOf(c1 + 1) - this.cols.offsetOf(c0), h: this.rows.offsetOf(r1 + 1) - this.rows.offsetOf(r0) };
  }
  chartRect(ch) {
    return { x: this.colX(ch.c), y: this.rowY(ch.r), w: ch.w, h: ch.h };
  }

  // collaboration presence (ui/collab/runtime.js and overlay.js): the active cell as a record key, and where another
  // member's active cell is on screen
  presenceCaret() {
    return { path: `cell:${this.sheet.id}!${rcKey(this.sel.r, this.sel.c)}` };
  }
  presenceRect(path) {
    const m = /^cell:(.+)!([A-Z]{1,3}\d+)$/.exec(String(path || ""));
    if (!m || m[1] !== this.sheet.id || !this.gridEl.isConnected) return null;
    const { r, c } = keyRC(m[2]);
    if (r < 0) return null;
    const b = this.cellRect(r, c);
    const g = this.gridEl.getBoundingClientRect();
    const left = g.left + b.x * this.zoom;
    const top = g.top + b.y * this.zoom;
    if (left < g.left || top < g.top || left > g.right || top > g.bottom) return null;
    return { left, top, height: b.h * this.zoom, width: b.w * this.zoom };
  }

  // ---------------------------------------------------------------------------------------------------- painting

  paint() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      try {
        this.draw();
      } catch (err) {
        console.error(err);
      }
    });
  }

  draw() {
    const cv = this.canvas;
    const W = this.gridEl.clientWidth;
    const H = this.gridEl.clientHeight;
    if (!W || !H) return;
    const dpr = globalThis.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
    }
    const ctx = cv.getContext("2d");
    const z = this.zoom;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, 0, 0);
    const css = getComputedStyle(this.el);
    const C = {
      bg: css.getPropertyValue("--of-sheet-bg").trim() || "#ffffff",
      grid: css.getPropertyValue("--of-sheet-grid").trim() || "#e2e3e6",
      head: css.getPropertyValue("--of-sheet-head").trim() || "#f3f4f6",
      headText: css.getPropertyValue("--of-sheet-head-text").trim() || "#4b5563",
      text: css.getPropertyValue("--of-sheet-text").trim() || "#111827",
      accent: css.getPropertyValue("--of-accent").trim() || "#2563eb",
    };
    const vw = W / z;
    const vh = H / z;
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, vw, vh);
    const s = this.sheet;
    const calc = this.calc;
    const stats = cfStatsFor(s, calc);
    const R = this.visible(this.rows, this.fr, this.sy, vh, this.HH);
    const Cc = this.visible(this.cols, this.fc, this.sx, vw, this.HW);
    const fw = this.cols.offsetOf(this.fc);
    const fh = this.rows.offsetOf(this.fr);
    const quads = [
      [R.frozen, Cc.frozen, this.HW, this.HH, fw, fh],
      [R.frozen, Cc.scroll, this.HW + fw, this.HH, vw, fh],
      [R.scroll, Cc.frozen, this.HW, this.HH + fh, fw, vh],
      [R.scroll, Cc.scroll, this.HW + fw, this.HH + fh, vw, vh],
    ];
    for (const [[ra, rb], [ca, cb], x0, y0, w0, h0] of quads) {
      if (ra >= rb || ca >= cb) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, w0 === vw ? vw - x0 : w0, h0 === vh ? vh - y0 : h0);
      ctx.clip();
      this.drawCells(ctx, s, calc, stats, ra, rb, ca, cb, C);
      this.drawCharts(ctx, s, calc);
      this.drawSelection(ctx, C);
      ctx.restore();
    }
    // freeze lines
    ctx.fillStyle = "#9aa3ae";
    if (this.fr) ctx.fillRect(0, this.HH + fh - 1, vw, 1.5);
    if (this.fc) ctx.fillRect(this.HW + fw - 1, 0, 1.5, vh);
    this.drawHeaders(ctx, R, Cc, C, vw, vh);
    this.placeEditor();
  }

  drawCells(ctx, s, calc, stats, ra, rb, ca, cb, C) {
    const merges = s.merges.map(parseRange).filter(Boolean);
    const covered = (r, c) => merges.find((g) => r >= g.r0 && r <= g.r1 && c >= g.c0 && c <= g.c1);
    const cols = [];
    for (let c = ca; c < cb; c++) if (this.cols.sizeOf(c)) cols.push(c);
    // fills and grid lines
    ctx.lineWidth = 1;
    const loc = this.loc;
    for (let r = ra; r < rb; r++) {
      const rh = this.rows.sizeOf(r);
      if (!rh) continue;
      const y = this.rowY(r);
      for (const c of cols) {
        const mg = merges.length ? covered(r, c) : null;
        if (mg && !(r === Math.max(ra, mg.r0) && c === Math.max(ca, mg.c0))) continue; // drawn once, from its first visible cell
        const rc = mg ? { r: mg.r0, c: mg.c0 } : { r, c };
        const box = mg ? this.cellRect(rc.r, rc.c) : { x: this.colX(c), y, w: this.cols.sizeOf(c), h: rh };
        const look = cellLook(s, calc, rc.r, rc.c, stats, loc);
        if (look.fill) {
          ctx.fillStyle = look.fill;
          ctx.fillRect(box.x, box.y, box.w, box.h);
        }
        ctx.strokeStyle = C.grid;
        ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h);
        if (look.fill) {
          ctx.fillStyle = look.fill;
          ctx.fillRect(box.x + 1, box.y + 1, box.w - 1, box.h - 1);
        }
        if (look.bar) {
          ctx.fillStyle = look.bar.color;
          ctx.globalAlpha = 0.75;
          ctx.fillRect(box.x + 2 + look.bar.from * (box.w - 4), box.y + 3, Math.max(1, (look.bar.to - look.bar.from) * (box.w - 4)), box.h - 6);
          ctx.globalAlpha = 1;
        }
        const bd = look.style?.bd;
        if (bd) {
          const line = (col, x, y2, w, hh) => ((ctx.fillStyle = col), ctx.fillRect(x, y2, w, hh));
          if (bd.t) line(bd.t, box.x, box.y, box.w + 1, 1);
          if (bd.b) line(bd.b, box.x, box.y + box.h, box.w + 1, 1);
          if (bd.l) line(bd.l, box.x, box.y, 1, box.h + 1);
          if (bd.r) line(bd.r, box.x + box.w, box.y, 1, box.h + 1);
        }
        if (look.text) this.drawText(ctx, s, look, rc.r, rc.c, box, C, cb);
        const sp = s.sparks?.length ? sparklineAt(s, rc.r, rc.c) : null;
        if (sp) this.drawSpark(ctx, s, calc, sp, box);
      }
    }
    // drop-down button of a list-validated selected cell
    const rule = s.validation?.length ? validationAt(s, this.sel.r, this.sel.c) : null;
    if (rule?.type === "list" && this.sel.r >= ra && this.sel.r < rb && this.sel.c >= ca && this.sel.c < cb && !this.editing) {
      const b = this.cellRect(this.sel.r, this.sel.c);
      const x = b.x + b.w - 15;
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#8b93a0";
      ctx.fillRect(x, b.y + b.h - 17, 14, 16);
      ctx.strokeRect(x + 0.5, b.y + b.h - 16.5, 13, 15);
      ctx.fillStyle = "#4b5563";
      ctx.beginPath();
      ctx.moveTo(x + 3.5, b.y + b.h - 11);
      ctx.lineTo(x + 10.5, b.y + b.h - 11);
      ctx.lineTo(x + 7, b.y + b.h - 6);
      ctx.fill();
    }
    // filter buttons
    if (s.filter) {
      const g = parseRange(s.filter.range);
      if (g && g.r0 >= ra && g.r0 < rb) {
        for (let c = Math.max(g.c0, ca); c <= Math.min(g.c1, cb - 1); c++) {
          const x = this.colX(c) + this.cols.sizeOf(c) - 16;
          const y = this.rowY(g.r0) + this.rows.sizeOf(g.r0) - 17;
          const on = s.filter.hide?.[c - g.c0]?.length;
          ctx.fillStyle = on ? C.accent : "#ffffff";
          ctx.strokeStyle = "#8b93a0";
          ctx.fillRect(x, y, 14, 14);
          ctx.strokeRect(x + 0.5, y + 0.5, 13, 13);
          ctx.fillStyle = on ? "#ffffff" : "#4b5563";
          ctx.beginPath();
          ctx.moveTo(x + 3.5, y + 5);
          ctx.lineTo(x + 10.5, y + 5);
          ctx.lineTo(x + 7, y + 10);
          ctx.fill();
        }
      }
    }
  }

  /** A sparkline from the shared display items (render.js ▸ sparkItems), drawn with the canvas API. */
  drawSpark(ctx, s, calc, sp, box) {
    const items = sparkItems(this.model, s, calc, sp, box);
    ctx.save();
    for (const it of items) {
      const p = new Path2D(it.d);
      if (it.fill) {
        ctx.fillStyle = it.fill.color;
        ctx.fill(p);
      }
      if (it.stroke) {
        ctx.strokeStyle = it.stroke.paint.color;
        ctx.lineWidth = it.stroke.width;
        ctx.lineJoin = "round";
        ctx.stroke(p);
      }
    }
    ctx.restore();
  }

  drawText(ctx, s, look, r, c, box, C, cb) {
    const st = look.style || {};
    const size = ((st.size || 11) * 96) / 72;
    ctx.font = `${st.i ? "italic " : ""}${st.b ? "700 " : ""}${size}px ${st.font ? `"${st.font}", ` : ""}${FONT}`;
    ctx.fillStyle = look.color || C.text;
    let room = box.w - 6;
    let text = look.text;
    let tw = ctx.measureText(text).width;
    if (look.align === "left" && !st.wrap && tw > room) {
      for (let k = c + 1; k < Math.min(cb + 20, c + 30) && tw > room; k++) {
        const n = s.cells[rcKey(r, k)];
        if (n?.v !== undefined || n?.f !== undefined) break;
        room += this.cols.sizeOf(k);
      }
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x + 1, box.y, Math.max(box.w, room + 6) - 2, box.h);
    ctx.clip();
    if (st.wrap) {
      const lines = [];
      let cur = "";
      for (const word of String(text).split(/(\s+)/)) {
        if (ctx.measureText(cur + word).width > room && cur.trim()) {
          lines.push(cur.trim());
          cur = word.trimStart();
        } else cur += word;
      }
      if (cur.trim()) lines.push(cur.trim());
      const lh = size * 1.2;
      let y = st.va === "top" ? box.y + size + 2 : st.va === "middle" ? box.y + (box.h - lh * lines.length) / 2 + size : box.y + box.h - 5 - lh * (lines.length - 1);
      for (const ln of lines) {
        const w = ctx.measureText(ln).width;
        ctx.fillText(ln, look.align === "right" ? box.x + box.w - 3 - w : look.align === "center" ? box.x + (box.w - w) / 2 : box.x + 3, y);
        y += lh;
      }
    } else {
      if (typeof look.value === "number" && !look.error && tw > room) {
        text = "#".repeat(Math.max(1, Math.floor(room / ctx.measureText("#").width)));
        tw = ctx.measureText(text).width;
      }
      const x = look.align === "right" ? box.x + box.w - 3 - tw : look.align === "center" ? box.x + (box.w - tw) / 2 : box.x + 3;
      const y = st.va === "top" ? box.y + size + 2 : st.va === "middle" ? box.y + box.h / 2 + size * 0.35 : box.y + box.h - 5;
      ctx.fillText(text, x, y);
      if (st.u || st.st) {
        ctx.fillRect(x, st.u ? y + 2 : y - size * 0.3, tw, 1);
        if (st.u && st.st) ctx.fillRect(x, y - size * 0.3, tw, 1);
      }
    }
    ctx.restore();
  }

  drawCharts(ctx, s, calc) {
    for (const ch of s.charts) {
      const b = this.chartRect(ch);
      if (b.x > this.vw || b.y > this.vh || b.x + b.w < 0 || b.y + b.h < 0) continue;
      const img = this.chartImage(s, ch, calc);
      if (img) ctx.drawImage(img, b.x, b.y, ch.w, ch.h);
      if (this.chartSel === ch.id) {
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 2;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = "#2563eb";
        ctx.fillRect(b.x + b.w - 6, b.y + b.h - 6, 10, 10);
        ctx.lineWidth = 1;
      }
    }
  }

  chartImage(s, ch, calc) {
    const key = `${this.version}|${JSON.stringify(ch)}|${this.zoom}`;
    const hit = this.charts.get(ch.id);
    if (hit?.key === key) return hit.canvas;
    if (!this.chartLib) {
      this.chartLib = Promise.all([import("../../core/fonts.js"), import("../../engine/backends/canvas.js")]).then(([f, c]) => {
        this.chartLib = { measurer: f.measurer, renderToCanvas: c.renderToCanvas };
        this.paint();
      });
      return hit?.canvas || null;
    }
    if (this.chartLib instanceof Promise) return hit?.canvas || null;
    try {
      const items = chartItems(this.model, s, ch, calc, this.chartLib.measurer, 0, 0, this.loc);
      const scale = (globalThis.devicePixelRatio || 1) * this.zoom;
      const canvas = this.chartLib.renderToCanvas({ width: ch.w, height: ch.h, items }, { scale, width: Math.round(ch.w * scale), height: Math.round(ch.h * scale), bg: "#ffffff" });
      this.charts.set(ch.id, { key, canvas });
      return canvas;
    } catch {
      return null;
    }
  }

  drawSelection(ctx, C) {
    const g = this.range;
    const x0 = this.colX(g.c0);
    const y0 = this.rowY(g.r0);
    const x1 = this.colX(g.c1) + this.cols.sizeOf(g.c1);
    const y1 = this.rowY(g.r1) + this.rows.sizeOf(g.r1);
    const multi = g.r0 !== g.r1 || g.c0 !== g.c1;
    if (multi) {
      ctx.fillStyle = "rgba(37, 99, 235, 0.10)";
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    const a = this.cellRect(this.sel.r, this.sel.c);
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(multi ? x0 : a.x, multi ? y0 : a.y, multi ? x1 - x0 : a.w, multi ? y1 - y0 : a.h);
    if (multi) {
      ctx.lineWidth = 1;
      ctx.strokeRect(a.x + 1.5, a.y + 1.5, a.w - 3, a.h - 3);
    }
    ctx.lineWidth = 1;
    // fill handle
    const hx = multi ? x1 : a.x + a.w;
    const hy = multi ? y1 : a.y + a.h;
    ctx.fillStyle = C.accent;
    ctx.fillRect(hx - 3, hy - 3, 6, 6);
    if (this.fillPreview) {
      const p = this.fillPreview;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(this.colX(p.c0), this.rowY(p.r0), this.colX(p.c1) + this.cols.sizeOf(p.c1) - this.colX(p.c0), this.rowY(p.r1) + this.rows.sizeOf(p.r1) - this.rowY(p.r0));
      ctx.setLineDash([]);
    }
    if (clipboard?.sid === this.sid && clipboard.range && clipboard.doc === this.doc) {
      const p = clipboard.range;
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = C.accent;
      ctx.strokeRect(this.colX(p.c0) + 1, this.rowY(p.r0) + 1, this.colX(p.c1) + this.cols.sizeOf(p.c1) - this.colX(p.c0) - 2, this.rowY(p.r1) + this.rows.sizeOf(p.r1) - this.rowY(p.r0) - 2);
      ctx.setLineDash([]);
    }
  }

  drawHeaders(ctx, R, Cc, C, vw, vh) {
    const g = this.range;
    ctx.font = `12px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = C.head;
    ctx.fillRect(0, 0, vw, this.HH);
    ctx.fillRect(0, 0, this.HW, vh);
    const fw = this.cols.offsetOf(this.fc);
    const fh = this.rows.offsetOf(this.fr);
    for (const [[a, b], clipX] of [[Cc.frozen, this.HW], [Cc.scroll, this.HW + fw]]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipX, 0, vw - clipX, this.HH);
      ctx.clip();
      for (let c = a; c < b; c++) {
        const w = this.cols.sizeOf(c);
        if (!w) continue;
        const x = this.colX(c);
        const on = c >= g.c0 && c <= g.c1;
        if (on) {
          ctx.fillStyle = "rgba(37, 99, 235, 0.16)";
          ctx.fillRect(x, this.GH, w, HEAD_H);
        }
        ctx.fillStyle = C.grid;
        ctx.fillRect(x + w - 0.5, this.GH, 1, HEAD_H);
        ctx.fillStyle = on ? C.accent : C.headText;
        ctx.textAlign = "center";
        ctx.fillText(colName(c), x + w / 2, this.GH + HEAD_H / 2 + 1);
      }
      ctx.restore();
    }
    for (const [[a, b], clipY] of [[R.frozen, this.HH], [R.scroll, this.HH + fh]]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, clipY, this.HW, vh - clipY);
      ctx.clip();
      for (let r = a; r < b; r++) {
        const hgt = this.rows.sizeOf(r);
        if (!hgt) continue;
        const y = this.rowY(r);
        const on = r >= g.r0 && r <= g.r1;
        if (on) {
          ctx.fillStyle = "rgba(37, 99, 235, 0.16)";
          ctx.fillRect(this.GW, y, this.HW - this.GW, hgt);
        }
        ctx.fillStyle = C.grid;
        ctx.fillRect(this.GW, y + hgt - 0.5, this.HW - this.GW, 1);
        ctx.fillStyle = on ? C.accent : C.headText;
        ctx.textAlign = "center";
        ctx.fillText(String(r + 1), this.GW + (this.HW - this.GW) / 2, y + hgt / 2 + 1);
      }
      ctx.restore();
    }
    ctx.fillStyle = C.grid;
    ctx.fillRect(0, this.HH - 1, vw, 1);
    ctx.fillRect(this.HW - 1, 0, 1, vh);
    if (this.GW || this.GH) this.drawOutline(ctx, R, Cc, C, vw, vh);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }

  /** Groups of an axis with their outline level (1 = outermost). */
  outlineGroups(axis) {
    const list = this.sheet.groups?.[axis] || [];
    return list.map((g) => ({ g, level: list.filter((o) => o.from <= g.from && o.to >= g.to).length }));
  }

  /** The outline gutter: level buttons, a bar per expanded group and a +/- button on the row or column after it. */
  drawOutline(ctx, R, Cc, C, vw, vh) {
    const box = (x, y, label, on = false) => {
      ctx.fillStyle = on ? C.accent : C.bg;
      ctx.fillRect(x, y, 12, 12);
      ctx.strokeStyle = C.headText;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, 11, 11);
      ctx.fillStyle = on ? C.bg : C.headText;
      ctx.font = `10px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + 6, y + 6.5);
    };
    ctx.fillStyle = C.head;
    if (this.GW) ctx.fillRect(0, this.HH, this.GW, vh - this.HH);
    if (this.GH) ctx.fillRect(this.HW, 0, vw - this.HW, this.GH);
    const depth = (m) => (m.size ? Math.max(...m.values()) : 0);
    for (let L = 1; L <= depth(this.outline.row) + 1 && this.GW; L++) box(1 + (L - 1) * 14, this.GH + 5, String(L));
    for (let L = 1; L <= depth(this.outline.col) + 1 && this.GH; L++) box(this.GW + (this.HW - this.GW) / 2 - 6, 1 + (L - 1) * 14, String(L));
    ctx.strokeStyle = C.headText;
    for (const [axis, size, pos] of [["row", (i) => this.rows.sizeOf(i), (i) => this.rowY(i)], ["col", (i) => this.cols.sizeOf(i), (i) => this.colX(i)]]) {
      if (axis === "row" ? !this.GW : !this.GH) continue;
      ctx.save();
      ctx.beginPath();
      if (axis === "row") ctx.rect(0, this.HH, this.GW, vh - this.HH);
      else ctx.rect(this.HW, 0, vw - this.HW, this.GH);
      ctx.clip();
      for (const { g, level } of this.outlineGroups(axis)) {
        const lane = (level - 1) * 14 + 7;
        if (!g.collapsed) {
          const a = pos(g.from);
          const b = pos(g.to) + size(g.to);
          ctx.beginPath();
          if (axis === "row") (ctx.moveTo(lane + 0.5, a + 2), ctx.lineTo(lane + 0.5, b), ctx.lineTo(lane + 4, b));
          else (ctx.moveTo(a + 2, lane + 0.5), ctx.lineTo(b, lane + 0.5), ctx.lineTo(b, lane + 4));
          ctx.stroke();
        }
        const k = g.to + 1;
        if (!size(k)) continue;
        const mid = pos(k) + size(k) / 2;
        if (axis === "row") box(lane - 6, mid - 6, g.collapsed ? "+" : "−");
        else box(mid - 6, lane - 6, g.collapsed ? "+" : "−");
      }
      ctx.restore();
    }
  }

  /** Collapses or expands one group (the gutter's +/- button). */
  toggleGroup(axis, group) {
    this.commit(group.collapsed ? "Expand Group" : "Collapse Group", M.updateSheet(this.model, this.sid, (s) => ({ ...s, groups: { ...s.groups, [axis]: s.groups[axis].map((g) => (g.from === group.from && g.to === group.to ? { ...g, collapsed: !g.collapsed } : g)) } })));
  }

  /** Shows outline levels up to `level` (the gutter's 1, 2, 3 … buttons): deeper groups collapse, the others expand. */
  showLevel(axis, level) {
    const lv = new Map(this.outlineGroups(axis).map(({ g, level: l }) => [g, l]));
    this.commit("Show Outline Level", M.updateSheet(this.model, this.sid, (s) => ({ ...s, groups: { ...s.groups, [axis]: s.groups[axis].map((g) => ({ ...g, collapsed: lv.get(g) >= level })) } })));
  }

  /** What the outline gutter has at a point, or null. */
  outlineHit(p) {
    if (this.GW && p.x < this.GW) {
      if (p.y < this.HH) return p.y > this.GH ? { kind: "outlineLevel", axis: "row", level: Math.floor((p.x - 1) / 14) + 1 } : null;
      const r = this.rowAt(p.y);
      const lane = Math.floor(p.x / 14) + 1;
      const hit = this.outlineGroups("row").find(({ g, level }) => level === lane && (r === g.to + 1 || (!g.collapsed && r >= g.from && r <= g.to)));
      return hit ? { kind: "outline", axis: "row", group: hit.g } : { kind: "gutter" };
    }
    if (this.GH && p.y < this.GH) {
      if (p.x < this.HW) return p.x > this.GW ? { kind: "outlineLevel", axis: "col", level: Math.floor((p.y - 1) / 14) + 1 } : null;
      const c = this.colAt(p.x);
      const lane = Math.floor(p.y / 14) + 1;
      const hit = this.outlineGroups("col").find(({ g, level }) => level === lane && (c === g.to + 1 || (!g.collapsed && c >= g.from && c <= g.to)));
      return hit ? { kind: "outline", axis: "col", group: hit.g } : { kind: "gutter" };
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------------- selection

  select(r, c, extend = false, scroll = true) {
    r = Math.max(0, Math.min(MAX_ROWS - 1, r));
    c = Math.max(0, Math.min(MAX_COLS - 1, c));
    if (!extend) this.anchor = { r, c };
    this.sel = { r, c };
    let g = normRange({ r0: this.anchor.r, c0: this.anchor.c, r1: r, c1: c });
    // grow the range over merged cells it touches
    for (let pass = 0; pass < 3; pass++)
      for (const m of this.sheet.merges) {
        const x = parseRange(m);
        if (x && M.overlaps(x, g)) g = { r0: Math.min(g.r0, x.r0), c0: Math.min(g.c0, x.c0), r1: Math.max(g.r1, x.r1), c1: Math.max(g.c1, x.c1) };
      }
    this.range = g;
    this.chartSel = null;
    if (r + 50 > this.rows.count || c + 10 > this.cols.count) {
      this.rowsWanted = r + 200;
      this.colsWanted = c + 20;
      this.layout();
    }
    if (scroll) this.scrollIntoView(r, c);
    this.syncBar();
    this.paint();
    this.app.emit("officestatus");
  }

  scrollIntoView(r, c) {
    const el = this.scroller;
    const z = this.zoom;
    if (r >= this.fr) {
      const top = this.rows.offsetOf(r) - this.rows.offsetOf(this.fr);
      const room = this.vh - this.HH - this.rows.offsetOf(this.fr);
      if (top < this.sy) el.scrollTop = top * z;
      else if (top + this.rows.sizeOf(r) > this.sy + room) el.scrollTop = (top + this.rows.sizeOf(r) - room) * z;
    }
    if (c >= this.fc) {
      const left = this.cols.offsetOf(c) - this.cols.offsetOf(this.fc);
      const room = this.vw - this.HW - this.cols.offsetOf(this.fc);
      if (left < this.sx) el.scrollLeft = left * z;
      else if (left + this.cols.sizeOf(c) > this.sx + room) el.scrollLeft = (left + this.cols.sizeOf(c) - room) * z;
    }
  }

  get a1() {
    return rcKey(this.sel.r, this.sel.c);
  }

  syncBar() {
    if (!this.bar) return;
    const g = this.range;
    this.bar.setRef(g.r0 === g.r1 && g.c0 === g.c1 ? this.a1 : formatRange(g));
    const cell = this.sheet.cells[this.a1];
    if (document.activeElement !== this.bar.input) this.bar.setValue(this.editText());
    const s = cell?.s || {};
    for (const [k, b] of Object.entries(this.toggles)) b.setAttribute("aria-pressed", String(!!s[k]));
    this.fonts.set({ family: s.font || "Calibri", size: s.size || 11 });
    const look = cellLook(this.sheet, this.calc, this.sel.r, this.sel.c, null, this.loc);
    this.live.textContent = `${this.a1}: ${look.text || t("empty")}${cell?.f ? ` (${this.editText()})` : ""}`;
  }

  goTo(ref) {
    const m = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(ref);
    if (m) {
      const s = M.sheetByName(this.model, (m[1] ?? m[2]).replace(/''/g, "'"));
      if (s) this.showSheet(s.id);
      ref = m[3];
    }
    const g = parseRange(ref.replace(/\$/g, "").toUpperCase());
    if (!g) return this.app.toast(t("“{ref}” is not a cell reference.", { ref }), "warning");
    this.anchor = { r: g.r0, c: g.c0 };
    this.select(g.r1, g.c1, true);
    this.focus();
  }

  showSheet(sid) {
    if (!M.sheetById(this.model, sid)) return;
    if (this.stopEdit(true) === false) return;
    this.sid = sid;
    this.doc.office.model = { ...this.model, active: sid }; // the active tab is view state: no undo step
    this.scroller.scrollTop = 0;
    this.scroller.scrollLeft = 0;
    this.rowsWanted = 0;
    this.colsWanted = 0;
    this.layout();
    this.renderTabs();
    this.select(0, 0, false, false);
  }

  focus() {
    this.scroller.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------------------------------------- editing

  startEdit(initial = null) {
    this.editing = { r: this.sel.r, c: this.sel.c, sid: this.sid };
    this.editor.value = initial ?? this.editText();
    if (initial) this.doc.markTyped();
    this.editor.classList.add("is-on");
    this.placeEditor();
    this.editor.focus();
    const n = this.editor.value.length;
    this.editor.setSelectionRange(n, n);
  }

  placeEditor() {
    if (!this.editing) return;
    const b = this.cellRect(this.editing.r, this.editing.c);
    const z = this.zoom;
    const st = this.sheet.cells[rcKey(this.editing.r, this.editing.c)]?.s || {};
    Object.assign(this.editor.style, { left: `${b.x * z}px`, top: `${b.y * z}px`, minWidth: `${b.w * z}px`, height: `${Math.max(b.h, 22) * z}px`, fontSize: `${(((st.size || 11) * 96) / 72) * z}px`, fontWeight: st.b ? "700" : "400" });
  }

  /** `left`: the editor lost the focus. False when the text was rejected: then the editor stays open. */
  stopEdit(commit, move = null, { left = false } = {}) {
    if (!this.editing) return;
    if (commit && !this.takeCell({ again: !!move })) {
      // the text stays in its field; the caret only comes back when nothing else took it (a question, another field)
      if (!left) this.editor.focus();
      return false;
    }
    this.editing = null;
    this.editor.classList.remove("is-on");
    this.doc.unmarkTyped(); // nothing changed
    if (!left || !document.activeElement?.closest?.(TAKES_KEYS)) this.focus();
    if (move) this.move(move);
    return true;
  }

  /**
   * Puts what is typed in the cell into the model; the editor stays open. False when it stays only in the editor: the cell's
   * rule rejects it, or it is half a formula and the document is only being saved or read (core/open-edit.js).
   */
  takeCell({ again = false, waits = false, saving = false } = {}) {
    const ed = this.editing;
    if (!ed || ed.sid !== this.sid) return true;
    const shown = this.editor.value;
    const a1 = rcKey(ed.r, ed.c);
    if (shown === ed.taken || shown === this.editText(a1)) return true;
    const text = N.inputToCanonical(shown, this.loc);
    if (waits && unfinished(text)) return this.stillTyping(a1, saving);
    if (!this.validInput(ed.r, ed.c, text, again)) return false;
    this.commit("Edit Cell", M.inputCell(this.model, this.sid, a1, text));
    ed.taken = shown; // the model may write it differently (=SUM instead of =sum)
    return true;
  }

  /** The same for the formula bar: the text belongs to the cell that was selected when typing began. */
  takeBar({ waits = false, saving = false } = {}) {
    const b = this.barEdit;
    if (!b) return true;
    const a1 = rcKey(b.r, b.c);
    const shown = this.bar.input.value;
    if (b.sid === this.sid && shown !== this.editText(a1)) {
      const text = N.inputToCanonical(shown, this.loc);
      if (waits && unfinished(text)) return this.stillTyping(a1, saving);
      if (!this.validInput(b.r, b.c, text)) return false;
      this.commit("Edit Cell", M.inputCell(this.model, this.sid, a1, text));
    }
    this.barEdit = null;
    return true;
  }

  /** Half a formula stays where it is typed: no error in the cell, no undo step. Saving says so. */
  stillTyping(a1, saving) {
    if (saving) this.app.toast(t("The formula in {cell} is not finished, so it is not in the file yet. Finish it and save again.", { cell: a1 }), "warning", 6000);
    return false;
  }

  cancelBar() {
    this.barEdit = null;
    this.bar.setValue(this.editText());
    this.doc.unmarkTyped();
  }

  /**
   * Data validation of typed input: a warning toast and false when the cell's rule rejects it. Leaving the cell and the
   * question that follows ask about the same text within moments: one notice, except when the person tries `again`.
   */
  validInput(r, c, text, again = true) {
    if (!this.sheet.validation?.length) return true;
    const res = checkInput(this.model, this.sheet, r, c, text, (sid, rr, cc) => this.calc.get(sid, rr, cc));
    const what = `${this.sid} ${r} ${c} ${text}`;
    const now = Date.now();
    const said = !again && this.refused?.what === what && now - this.refused.at < 3000;
    if (!res.ok && !said) this.refused = { what, at: now };
    if (!res.ok && !said) this.app.toast(`${t("Invalid entry")}: ${res.message}`, "warning", 5000);
    return res.ok;
  }

  commitInput(input, move) {
    if (input !== this.editText()) {
      const text = N.inputToCanonical(input, this.loc);
      if (!this.validInput(this.sel.r, this.sel.c, text)) return;
      this.barEdit = null;
      this.commit("Edit Cell", M.inputCell(this.model, this.sid, this.a1, text));
    }
    this.barEdit = null;
    this.focus();
    this.move(move);
  }

  move(dir, extend = false, jump = false) {
    if (!dir) return;
    const d = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[dir];
    let { r, c } = this.sel;
    const g = M.mergeAt(this.sheet, r, c);
    if (g && !extend) {
      if (dir === "down") r = g.r1;
      if (dir === "right") c = g.c1;
    }
    if (jump) {
      const filled = (rr, cc) => {
        const x = this.sheet.cells[rcKey(rr, cc)];
        return x && (x.v !== undefined || x.f !== undefined);
      };
      const lim = dir === "down" ? Math.max(M.extentOf(this.sheet).rows, r + 1) : dir === "right" ? Math.max(M.extentOf(this.sheet).cols, c + 1) : 0;
      let nr = r + d[0];
      let nc = c + d[1];
      const inside = () => nr >= 0 && nc >= 0 && (dir === "down" ? nr < lim : dir === "right" ? nc < lim : true);
      if (filled(r, c) && inside() && filled(nr, nc)) {
        while (inside() && filled(nr + d[0], nc + d[1])) (nr += d[0]), (nc += d[1]);
      } else while (inside() && !filled(nr, nc)) (nr += d[0]), (nc += d[1]);
      r = Math.max(0, Math.min(nr, dir === "down" ? lim - 1 : nr));
      c = Math.max(0, Math.min(nc, dir === "right" ? lim - 1 : nc));
    } else {
      do {
        r += d[0];
        c += d[1];
      } while (r > 0 && d[0] && this.rows.sizeOf(r) === 0 && r < this.rows.count - 1);
    }
    this.select(r, c, extend);
  }

  // ---------------------------------------------------------------------------------------------------- events

  bindEvents() {
    const sc = this.scroller;
    sc.addEventListener("scroll", () => {
      const nearEnd = sc.scrollTop + sc.clientHeight > sc.scrollHeight - 400;
      const nearRight = sc.scrollLeft + sc.clientWidth > sc.scrollWidth - 300;
      if ((nearEnd && this.rows.count < MAX_ROWS) || (nearRight && this.cols.count < MAX_COLS)) {
        if (nearEnd) this.rowsWanted = this.rows.count + 500;
        if (nearRight) this.colsWanted = this.cols.count + 10;
        this.layout();
      }
      this.paint();
    }, { passive: true });
    sc.addEventListener("pointerdown", (e) => this.pointerDown(e));
    sc.addEventListener("pointermove", (e) => this.pointerMove(e));
    sc.addEventListener("pointerup", (e) => this.pointerUp(e));
    sc.addEventListener("dblclick", (e) => this.dblClick(e));
    sc.addEventListener("keydown", (e) => this.keyDown(e));
    sc.addEventListener("contextmenu", (e) => {
      const p = this.point(e);
      if (p.y > this.HH && p.x > this.HW) {
        const r = this.rowAt(p.y);
        const c = this.colAt(p.x);
        if (r < this.range.r0 || r > this.range.r1 || c < this.range.c0 || c > this.range.c1) this.select(r, c, false, false);
      }
      officeContextMenu(this.app, e, "office-sheet", { doc: this.doc, view: this });
    });
    sc.addEventListener("copy", (e) => this.onCopy(e, false));
    sc.addEventListener("cut", (e) => this.onCopy(e, true));
    sc.addEventListener("paste", (e) => this.onPaste(e));
    sc.addEventListener("wheel", (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
    const ed = this.editor;
    ed.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.altKey) (e.preventDefault(), this.stopEdit(true, e.shiftKey ? "up" : "down"));
      else if (e.key === "Enter" && e.altKey) {
        e.preventDefault();
        const p = ed.selectionStart;
        ed.setRangeText("\n", p, ed.selectionEnd, "end");
      } else if (e.key === "Tab") (e.preventDefault(), this.stopEdit(true, e.shiftKey ? "left" : "right"));
      else if (e.key === "Escape") (e.preventDefault(), this.stopEdit(false));
    });
    ed.addEventListener("input", () => this.bar.setValue(ed.value));
    const bar = this.bar.input;
    bar.dataset.openEdit = "";
    bar.addEventListener("input", () => (this.barEdit ??= { r: this.sel.r, c: this.sel.c, sid: this.sid }));
    bar.addEventListener("blur", () => {
      this.takeBar();
      this.barEdit = null;
      this.syncBar();
    });
    this.offEdit = registerEditor(this.doc, ({ leaving = false, saving = false } = {}) => this.takeCell({ waits: !leaving, saving }) && this.takeBar({ waits: !leaving, saving }));
    ed.addEventListener("blur", () => setTimeout(() => this.editing && document.activeElement !== ed && !this.pointing && this.stopEdit(true, null, { left: true }), 0));
  }

  point(e) {
    const b = this.gridEl.getBoundingClientRect();
    return { x: (e.clientX - b.left) / this.zoom, y: (e.clientY - b.top) / this.zoom };
  }

  hit(p) {
    const s = this.sheet;
    for (let i = s.charts.length - 1; i >= 0; i--) {
      const ch = s.charts[i];
      const b = this.chartRect(ch);
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && p.x > this.HW && p.y > this.HH) return { kind: "chart", ch, resize: p.x > b.x + b.w - 12 && p.y > b.y + b.h - 12 };
    }
    const og = this.outlineHit(p);
    if (og) return og;
    if (this.GW && p.x < this.GW) return { kind: "gutter" };
    if (this.GH && p.y < this.GH) return { kind: "gutter" };
    if (p.y < this.HH && p.x < this.HW) return { kind: "corner" };
    if (p.y < this.HH) {
      const c = this.colAt(p.x);
      const right = this.colX(c) + this.cols.sizeOf(c);
      const left = this.colX(c);
      if (Math.abs(p.x - right) < 5) return { kind: "colEdge", c };
      if (Math.abs(p.x - left) < 5 && c > 0) return { kind: "colEdge", c: c - 1 };
      return { kind: "colHead", c };
    }
    if (p.x < this.HW) {
      const r = this.rowAt(p.y);
      const bottom = this.rowY(r) + this.rows.sizeOf(r);
      if (Math.abs(p.y - bottom) < 4) return { kind: "rowEdge", r };
      if (Math.abs(p.y - this.rowY(r)) < 4 && r > 0) return { kind: "rowEdge", r: r - 1 };
      return { kind: "rowHead", r };
    }
    const g = this.range;
    const hx = this.colX(g.c1) + this.cols.sizeOf(g.c1);
    const hy = this.rowY(g.r1) + this.rows.sizeOf(g.r1);
    if (Math.abs(p.x - hx) < 5 && Math.abs(p.y - hy) < 5) return { kind: "fill" };
    const r = this.rowAt(p.y);
    const c = this.colAt(p.x);
    if (s.filter) {
      const f = parseRange(s.filter.range);
      if (f && r === f.r0 && c >= f.c0 && c <= f.c1 && p.x > this.colX(c) + this.cols.sizeOf(c) - 17 && p.y > this.rowY(r) + this.rows.sizeOf(r) - 18) return { kind: "filter", c, r };
    }
    return { kind: "cell", r, c };
  }

  pointerDown(e) {
    if (e.button !== 0) return;
    const p = this.point(e);
    if (p.x > this.gridEl.clientWidth / this.zoom - 16 || p.y > this.gridEl.clientHeight / this.zoom - 16) return; // scrollbars
    const hit = this.hit(p);
    // formula point mode: clicking a cell while typing a formula inserts its reference
    if (this.editing && hit.kind === "cell" && /^=.*[(,+\-*/^&=<>:]\s*$|^=$/.test(this.editor.value)) {
      e.preventDefault();
      const ref = hit.r === this.editing.r && hit.c === this.editing.c ? "" : rcKey(hit.r, hit.c);
      this.editor.setRangeText(ref, this.editor.selectionStart, this.editor.selectionEnd, "end");
      this.bar.setValue(this.editor.value);
      this.pointing = true;
      setTimeout(() => ((this.pointing = false), this.editor.focus()), 0);
      return;
    }
    if (this.editing && this.stopEdit(true) === false) return e.preventDefault(); // rejected: the text and the caret stay
    this.focus();
    e.preventDefault();
    if (hit.kind === "cell" && hit.r === this.sel.r && hit.c === this.sel.c && validationAt(this.sheet, hit.r, hit.c)?.type === "list") {
      const b = this.cellRect(hit.r, hit.c);
      if (p.x >= b.x + b.w - 16) return this.listPicker();
    }
    this.scroller.setPointerCapture?.(e.pointerId);
    this.drag = { hit, start: p, moved: false };
    switch (hit.kind) {
      case "outline":
        this.drag = null;
        this.toggleGroup(hit.axis, hit.group);
        break;
      case "outlineLevel":
        this.drag = null;
        this.showLevel(hit.axis, hit.level);
        break;
      case "gutter":
        this.drag = null;
        break;
      case "corner":
        this.anchor = { r: 0, c: 0 };
        this.select(this.rows.count - 1, this.cols.count - 1, true, false);
        this.range = { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 };
        this.sel = { r: 0, c: 0 };
        this.syncBar();
        break;
      case "colHead":
        if (e.shiftKey) this.selectCols(this.anchor.c, hit.c);
        else this.selectCols(hit.c, hit.c);
        break;
      case "rowHead":
        if (e.shiftKey) this.selectRows(this.anchor.r, hit.r);
        else this.selectRows(hit.r, hit.r);
        break;
      case "colEdge":
        this.drag.size = this.cols.sizeOf(hit.c);
        break;
      case "rowEdge":
        this.drag.size = this.rows.sizeOf(hit.r);
        break;
      case "chart":
        this.chartSel = hit.ch.id;
        this.drag.orig = { ...hit.ch };
        this.paint();
        break;
      case "filter":
        this.drag = null;
        this.filterMenu(hit.c);
        break;
      case "cell":
        this.select(hit.r, hit.c, e.shiftKey);
        break;
    }
  }

  selectCols(a, b) {
    this.anchor = { r: 0, c: a };
    this.sel = { r: 0, c: b };
    this.range = { r0: 0, c0: Math.min(a, b), r1: MAX_ROWS - 1, c1: Math.max(a, b) };
    this.chartSel = null;
    this.syncBar();
    this.paint();
  }

  selectRows(a, b) {
    this.anchor = { r: a, c: 0 };
    this.sel = { r: b, c: 0 };
    this.range = { r0: Math.min(a, b), c0: 0, r1: Math.max(a, b), c1: MAX_COLS - 1 };
    this.chartSel = null;
    this.syncBar();
    this.paint();
  }

  pointerMove(e) {
    const p = this.point(e);
    if (!this.drag) {
      const hit = this.hit(p);
      this.scroller.style.cursor = hit.kind === "colEdge" ? "col-resize" : hit.kind === "rowEdge" ? "row-resize" : hit.kind === "fill" ? "crosshair" : hit.kind === "chart" ? (hit.resize ? "nwse-resize" : "move") : hit.kind === "filter" ? "pointer" : "cell";
      return;
    }
    const d = this.drag;
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    const k = d.hit.kind;
    if (k === "cell") this.select(this.rowAt(Math.max(this.HH + 1, p.y)), this.colAt(Math.max(this.HW + 1, p.x)), true);
    else if (k === "colHead") this.selectCols(this.anchor.c, this.colAt(Math.max(this.HW + 1, p.x)));
    else if (k === "rowHead") this.selectRows(this.anchor.r, this.rowAt(Math.max(this.HH + 1, p.y)));
    else if (k === "colEdge") {
      this.cols.setSize(d.hit.c, Math.max(4, d.size + dx));
      this.paint();
    } else if (k === "rowEdge") {
      this.rows.setSize(d.hit.r, Math.max(4, d.size + dy));
      this.paint();
    } else if (k === "fill") {
      const r = this.rowAt(p.y);
      const c = this.colAt(p.x);
      const g = this.range;
      const vertical = Math.abs(r - (r > g.r1 ? g.r1 : g.r0)) * 20 >= Math.abs(c - (c > g.c1 ? g.c1 : g.c0)) * 60;
      this.fillPreview = vertical ? { r0: Math.min(g.r0, r), r1: Math.max(g.r1, r), c0: g.c0, c1: g.c1 } : { r0: g.r0, r1: g.r1, c0: Math.min(g.c0, c), c1: Math.max(g.c1, c) };
      this.paint();
    } else if (k === "chart") {
      const s = this.sheet;
      const ch = s.charts.find((x) => x.id === d.orig.id);
      if (!ch) return;
      if (d.hit.resize) d.next = { ...d.orig, w: Math.max(160, d.orig.w + dx), h: Math.max(120, d.orig.h + dy) };
      else {
        const x = this.colX(d.orig.c) + dx;
        const y = this.rowY(d.orig.r) + dy;
        d.next = { ...d.orig, c: Math.max(0, this.colAt(Math.max(this.HW + 1, x + 4))), r: Math.max(0, this.rowAt(Math.max(this.HH + 1, y + 4))) };
      }
      this.previewChart = d.next;
      this.doc.office.model = M.updateSheet(this.model, this.sid, (sh) => ({ ...sh, charts: sh.charts.map((x) => (x.id === ch.id ? d.next : x)) })); // preview; committed on release
      this.paint();
    }
  }

  pointerUp(e) {
    const d = this.drag;
    this.drag = null;
    this.scroller.releasePointerCapture?.(e.pointerId);
    if (!d) return;
    const k = d.hit.kind;
    if (k === "colEdge" && d.moved) {
      const c = d.hit.c;
      const cols = c >= this.range.c0 && c <= this.range.c1 && this.range.r1 >= MAX_ROWS - 1 ? range(this.range.c0, this.range.c1) : [c];
      this.commit("Column Width", M.setSize(this.model, this.sid, "col", cols, this.cols.sizeOf(c)));
    } else if (k === "rowEdge" && d.moved) {
      const r = d.hit.r;
      const rows = r >= this.range.r0 && r <= this.range.r1 && this.range.c1 >= MAX_COLS - 1 ? range(this.range.r0, this.range.r1) : [r];
      this.commit("Row Height", M.setSize(this.model, this.sid, "row", rows, this.rows.sizeOf(r)));
    } else if (k === "fill" && this.fillPreview) {
      const target = this.fillPreview;
      this.fillPreview = null;
      const src = this.range;
      this.commit("Fill", M.fillRange(this.model, this.sid, src, target));
      this.anchor = { r: target.r0, c: target.c0 };
      this.select(target.r1, target.c1, true, false);
    } else if (k === "chart" && d.next) {
      const before = M.updateSheet(this.model, this.sid, (sh) => ({ ...sh, charts: sh.charts.map((x) => (x.id === d.orig.id ? d.orig : x)) }));
      const after = this.model;
      this.doc.office.model = before;
      this.commit(d.hit.resize ? "Resize Chart" : "Move Chart", after);
    }
    this.paint();
  }

  dblClick(e) {
    const hit = this.hit(this.point(e));
    if (hit.kind === "colEdge") this.autofit("col", hit.c);
    else if (hit.kind === "rowEdge") this.commit("Row Height", M.setSize(this.model, this.sid, "row", [hit.r], null));
    else if (hit.kind === "chart") this.chartDialog(hit.ch);
    else if (hit.kind === "cell") this.startEdit();
  }

  keyDown(e) {
    if (e.target !== this.scroller) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const arrows = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (this.chartSel && (key === "Delete" || key === "Backspace")) {
      e.preventDefault();
      return this.deleteChart(this.chartSel);
    }
    if (key === "ArrowDown" && e.altKey && validationAt(this.sheet, this.sel.r, this.sel.c)?.type === "list") {
      e.preventDefault();
      return this.listPicker();
    }
    if (arrows[key] && e.altKey && e.shiftKey) {
      // Alt+Shift+Right groups the selected rows (or columns when whole columns are selected), Alt+Shift+Left ungroups
      if (key === "ArrowRight" || key === "ArrowLeft") {
        e.preventDefault();
        return this.groupSelection(this.range.r0 === 0 && this.range.r1 >= MAX_ROWS - 1 ? "col" : "row", key === "ArrowRight");
      }
    }
    if (arrows[key]) {
      e.preventDefault();
      return this.move(arrows[key], e.shiftKey, mod);
    }
    if (mod && (key === "c" || key === "x" || key === "v" || key === "C" || key === "X" || key === "V")) {
      e.stopPropagation(); // the copy / cut / paste events do the work (no clipboard permission needed)
      return;
    }
    const handled = () => (e.preventDefault(), e.stopPropagation());
    if (mod && !e.altKey) {
      const k = key.toLowerCase();
      if (k === "b" || k === "i" || k === "u") return handled(), this.toggle(k);
      if (k === "5") return handled(), this.toggle("st");
      if (k === "a") return handled(), this.selectAll();
      if (k === "d") return handled(), this.fill("down");
      if (k === "r") return handled(), this.fill("right");
      if (k === "f") return handled(), this.findDialog();
      if (k === "h") return handled(), this.findDialog(true);
      if (key === "Home") return handled(), this.select(0, 0, e.shiftKey);
      if (key === "End") {
        const ext = M.extentOf(this.sheet);
        return handled(), this.select(Math.max(0, ext.rows - 1), Math.max(0, ext.cols - 1), e.shiftKey);
      }
      if (key === ";") return handled(), this.commit("Insert Date", M.inputCell(this.model, this.sid, this.a1, N.todayText(this.loc)));
      return;
    }
    switch (key) {
      case "Enter":
        handled();
        return this.move(e.shiftKey ? "up" : "down");
      case "Tab":
        handled();
        return this.move(e.shiftKey ? "left" : "right");
      case "F2":
        handled();
        return this.startEdit();
      case "Delete":
      case "Backspace":
        handled();
        return this.clear();
      case "Escape":
        if (clipboard) {
          clipboard.range = null;
          this.paint();
        }
        return;
      case "Home":
        handled();
        return this.select(this.sel.r, 0, e.shiftKey);
      case "PageDown":
      case "PageUp": {
        if (e.altKey && (e.ctrlKey || e.metaKey)) return; // next and previous comment
        handled();
        const n = Math.max(1, Math.floor((this.vh - this.HH) / M.DEFAULT_ROW) - 1);
        return this.select(Math.max(0, this.sel.r + (key === "PageDown" ? n : -n)), this.sel.c, e.shiftKey);
      }
    }
    if (key.length === 1 && !e.altKey) {
      handled();
      this.startEdit(key);
    }
  }

  // ---------------------------------------------------------------------------------------------------- clipboard

  /** Cells of the selection as a block (formulas and styles) plus TSV of the displayed values. */
  selectionBlock() {
    const g = this.clampRange(this.range);
    const block = [];
    const vals = [];
    const text = [];
    const s = this.sheet;
    for (let r = g.r0; r <= g.r1; r++) {
      if (this.hidden.has(r)) continue;
      const row = [];
      const vrow = [];
      const trow = [];
      for (let c = g.c0; c <= g.c1; c++) {
        row.push(s.cells[rcKey(r, c)] || null);
        const look = cellLook(s, this.calc, r, c, null, this.loc);
        vrow.push(look.error ? null : look.value);
        trow.push(look.text);
      }
      block.push(row);
      vals.push(vrow);
      text.push(trow);
    }
    return { block, vals, text: toDelimited(text, "\t"), html: rowsToHtml(text), g };
  }

  clampRange(g) {
    const ext = M.extentOf(this.sheet);
    return { r0: g.r0, c0: g.c0, r1: g.r1 >= MAX_ROWS - 1 ? Math.max(g.r0, ext.rows - 1) : g.r1, c1: g.c1 >= MAX_COLS - 1 ? Math.max(g.c0, ext.cols - 1) : g.c1 };
  }

  onCopy(e, cut) {
    const { block, vals, text, html, g } = this.selectionBlock();
    e.preventDefault();
    e.clipboardData?.setData("text/plain", text);
    e.clipboardData?.setData("text/html", html);
    clipboard = { text, block, vals, from: { r: g.r0, c: g.c0 }, sid: this.sid, doc: this.doc, cut, range: g };
    this.paint();
  }

  async copy(cut = false) {
    const { block, vals, text, html, g } = this.selectionBlock();
    clipboard = { text, block, vals, from: { r: g.r0, c: g.c0 }, sid: this.sid, doc: this.doc, cut, range: g };
    const { writeClipboard } = await import("../toolkit/clipboard.js");
    await writeClipboard({ text, html });
    this.paint();
  }

  onPaste(e) {
    e.preventDefault();
    this.pasteText(e.clipboardData?.getData("text/plain") ?? "");
  }

  async paste(values = false) {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (!clipboard) return this.app.toast(t("Use Ctrl+V to paste (the browser blocked clipboard access)."), "warning", 3500);
      text = clipboard.text;
    }
    this.pasteText(text, values);
  }

  pasteText(text, values = false) {
    const at = { r: this.range.r0, c: this.range.c0 };
    let next = this.model;
    const internal = clipboard && clipboard.text.replace(/\r\n/g, "\n") === String(text).replace(/\r\n/g, "\n");
    let h0;
    let w0;
    let moved = null;
    if (internal) {
      const cb = clipboard;
      h0 = cb.block.length;
      w0 = cb.block[0]?.length || 0;
      if (cb.cut && cb.doc === this.doc && M.sheetById(next, cb.sid)) {
        next = M.clearRange(next, cb.sid, cb.range, { all: true });
        moved = { sid: cb.sid, range: cb.range, to: { sid: this.sid, r: at.r, c: at.c } };
      }
      next = M.pasteBlock(next, this.sid, at.r, at.c, cb.block, { from: cb.from, values });
      if (cb.cut) clipboard = null;
    } else {
      const rows = parseDelimited(String(text).replace(/\r?\n$/, ""), "\t");
      h0 = rows.length;
      w0 = Math.max(0, ...rows.map((r) => r.length));
      const updates = {};
      rows.forEach((row, i) =>
        row.forEach((val, j) => {
          const k = rcKey(at.r + i, at.c + j);
          const p = M.parseInput(N.inputToCanonical(val, this.loc));
          updates[k] = p ? { ...(p.f !== undefined ? { f: p.f } : { v: p.v }), ...(p.nf ? { s: { ...(this.sheet.cells[k]?.s || {}), nf: p.nf } } : {}) } : null;
        }));
      next = M.setCells(next, this.sid, updates);
    }
    if (this.sheet.validation?.length) {
      const bad = invalidWrites(this.model, next, this.sid, (sid, r, c) => this.calc.get(sid, r, c), 6);
      if (bad.length) return this.app.toast(t("Nothing was pasted: {cells} break data validation. {message}", { cells: bad.map((b) => b.cell).join(", "), message: bad[0].message }), "warning", 6000);
    }
    this.commit(values ? "Paste Values" : "Paste", next);
    if (moved) moveCellComments(this.app, this.doc, moved);
    if (h0 && w0) {
      this.anchor = { r: at.r, c: at.c };
      this.select(at.r + h0 - 1, at.c + w0 - 1, true, false);
    }
  }

  // ---------------------------------------------------------------------------------------------------- actions (commands call these)

  selectAll() {
    const ext = M.extentOf(this.sheet);
    this.anchor = { r: 0, c: 0 };
    this.select(Math.max(0, ext.rows - 1), Math.max(0, ext.cols - 1), true, false);
  }

  clear(all = false) {
    this.commit(all ? "Clear All" : "Clear Contents", M.clearRange(this.model, this.sid, this.range, { all }));
  }

  clearFormats() {
    this.commit("Clear Formats", M.updateSheet(this.model, this.sid, (s) => {
      const cells = { ...s.cells };
      for (const [, , k] of M.rangeCells(s, this.range)) {
        const c = cells[k];
        if (!c?.s) continue;
        const { s: _s, ...rest } = c;
        if (rest.v === undefined && rest.f === undefined) delete cells[k];
        else cells[k] = rest;
      }
      return { ...s, cells };
    }));
  }

  setStyle(patch, label = "Format Cells") {
    this.commit(label, M.applyStyle(this.model, this.sid, this.range, patch));
    this.focus();
  }

  toggle(prop) {
    const on = !!this.sheet.cells[this.a1]?.s?.[prop];
    this.setStyle({ [prop]: on ? null : true });
  }

  decimals(delta) {
    const look = cellLook(this.sheet, this.calc, this.sel.r, this.sel.c);
    const code = look.style?.nf || "General";
    const base = code === "General" ? (typeof look.value === "number" ? `0${String(look.value).includes(".") ? `.${"0".repeat(Math.min(10, String(look.value).split(".")[1].length))}` : ""}` : "0") : code;
    const m = /0(?:\.(0+))?/.exec(base);
    if (!m) return;
    const want = Math.max(0, Math.min(10, (m[1] || "").length + delta));
    this.setStyle({ nf: base.replace(/0(?:\.0+)?/g, `0${want ? `.${"0".repeat(want)}` : ""}`) });
  }

  borders(kind) {
    const g = this.clampRange(this.range);
    const col = "#000000";
    let next = this.model;
    if (kind === "none") next = M.applyStyle(next, this.sid, g, { bd: null });
    else if (kind === "all") next = M.applyStyle(next, this.sid, g, { bd: { t: col, r: col, b: col, l: col } });
    else {
      next = M.updateSheet(next, this.sid, (s) => {
        const cells = { ...s.cells };
        for (let r = g.r0; r <= g.r1; r++)
          for (let c = g.c0; c <= g.c1; c++) {
            const k = rcKey(r, c);
            const bd = { ...(cells[k]?.s?.bd || {}) };
            if (kind === "outer" || kind === "top") if (r === g.r0) bd.t = col;
            if (kind === "outer" || kind === "bottom") if (r === g.r1) bd.b = col;
            if (kind === "outer") {
              if (c === g.c0) bd.l = col;
              if (c === g.c1) bd.r = col;
            }
            if (Object.keys(bd).length) cells[k] = { ...(cells[k] || {}), s: { ...(cells[k]?.s || {}), bd } };
          }
        return { ...s, cells };
      });
    }
    this.commit("Borders", next);
  }

  merge(on = true) {
    this.commit(on ? "Merge Cells" : "Unmerge Cells", on ? M.mergeRange(this.model, this.sid, this.range) : M.unmergeRange(this.model, this.sid, this.range));
  }

  insert(axis, after = false) {
    const g = this.range;
    const n = axis === "row" ? Math.min(1000, g.r1 >= MAX_ROWS - 1 ? 1 : g.r1 - g.r0 + 1) : Math.min(100, g.c1 >= MAX_COLS - 1 ? 1 : g.c1 - g.c0 + 1);
    const at = axis === "row" ? (after ? g.r1 + 1 : g.r0) : after ? g.c1 + 1 : g.c0;
    this.commit(axis === "row" ? "Insert Rows" : "Insert Columns", M.shiftAxis(this.model, this.sid, axis, at, n));
    moveCellComments(this.app, this.doc, { sid: this.sid, axis, at, n });
  }

  remove(axis) {
    const g = this.clampRange(this.range);
    const at = axis === "row" ? g.r0 : g.c0;
    const n = axis === "row" ? g.r1 - g.r0 + 1 : g.c1 - g.c0 + 1;
    this.commit(axis === "row" ? "Delete Rows" : "Delete Columns", M.shiftAxis(this.model, this.sid, axis, at, -n));
    moveCellComments(this.app, this.doc, { sid: this.sid, axis, at, n: -n });
    this.select(this.range.r0, this.range.c0, false, false);
  }

  fill(dir) {
    const g = this.clampRange(this.range);
    if (dir === "down" && g.r1 > g.r0) this.commit("Fill Down", M.fillRange(this.model, this.sid, { ...g, r1: g.r0 }, g));
    else if (dir === "right" && g.c1 > g.c0) this.commit("Fill Right", M.fillRange(this.model, this.sid, { ...g, c1: g.c0 }, g));
  }

  autofit(axis, c) {
    const s = this.sheet;
    const ctx = this.canvas.getContext("2d");
    let w = 24;
    const ext = Math.min(M.extentOf(s).rows, 5000);
    for (let r = 0; r < ext; r++) {
      const look = cellLook(s, this.calc, r, c, null, this.loc);
      if (!look.text) continue;
      const st = look.style || {};
      ctx.font = `${st.i ? "italic " : ""}${st.b ? "700 " : ""}${((st.size || 11) * 96) / 72}px ${FONT}`;
      w = Math.max(w, ctx.measureText(look.text).width + 12);
    }
    this.commit("Column Width", M.setSize(this.model, this.sid, "col", [c], Math.min(600, Math.ceil(w))));
  }

  async sizePrompt(axis) {
    const { promptDialog } = await import("../toolkit/ui.js");
    const cur = axis === "col" ? this.cols.sizeOf(this.sel.c) : this.rows.sizeOf(this.sel.r);
    const v = await promptDialog({ title: axis === "col" ? t("Column width") : t("Row height"), label: "Size in pixels", value: String(cur), type: "number" });
    const px = Number(v);
    if (!v || !Number.isFinite(px) || px < 0) return;
    const g = this.clampRange(this.range);
    this.commit(axis === "col" ? "Column Width" : "Row Height", M.setSize(this.model, this.sid, axis, axis === "col" ? range(g.c0, g.c1) : range(g.r0, g.r1), px));
  }

  sort(asc) {
    let g = this.clampRange(this.range);
    const s = this.sheet;
    let header = false;
    if (s.filter && (g.r0 === g.r1 || g.r1 - g.r0 < 1)) {
      const f = parseRange(s.filter.range);
      if (f && this.sel.c >= f.c0 && this.sel.c <= f.c1) (g = f), (header = true);
    } else if (g.r0 === g.r1 && g.c0 === g.c1) {
      // a single cell sorts its current region (the used block around it, first row as header when it is text)
      g = M.currentRegion(s, this.sel.r, this.sel.c);
      header = typeof this.calc.get(this.sid, g.r0, this.sel.c) === "string" && typeof this.calc.get(this.sid, g.r0 + 1, this.sel.c) !== "string";
    }
    const calc = this.calc;
    this.commit(asc ? "Sort Ascending" : "Sort Descending", M.sortRange(this.model, this.sid, g, this.sel.c, { asc, header, valueOf: (r, c) => calc.get(this.sid, r, c), compare: compareValues }));
  }

  toggleFilter() {
    const s = this.sheet;
    if (s.filter) return this.commit("Remove Filter", M.updateSheet(this.model, this.sid, (x) => ({ ...x, filter: null })));
    let g = this.clampRange(this.range);
    if (g.r0 === g.r1) {
      g = M.currentRegion(s, this.sel.r, this.sel.c);
      if (g.r0 === g.r1) return this.app.toast(t("Select a table with a header row first."), "warning");
    }
    this.commit("Filter", M.updateSheet(this.model, this.sid, (x) => ({ ...x, filter: { range: formatRange(g), hide: {} } })));
  }

  freeze(kind = "selection") {
    const fr = kind === "none" ? null : kind === "row" ? { r: 1, c: 0 } : kind === "col" ? { r: 0, c: 1 } : { r: this.sel.r, c: this.sel.c };
    const cur = this.sheet.freeze;
    const next = kind === "selection" && cur ? null : fr && (fr.r || fr.c) ? fr : null;
    this.commit(next ? "Freeze Panes" : "Unfreeze Panes", M.updateSheet(this.model, this.sid, (s) => ({ ...s, freeze: next })));
  }

  setZoom(z) {
    const zz = Math.max(0.5, Math.min(3, Math.round(z * 20) / 20));
    if (zz === this.zoom) return;
    const sx = this.sx;
    const sy = this.sy;
    this.zoom = zz;
    this.zoomCtl.set(zz);
    this.layout();
    this.scroller.scrollLeft = sx * zz;
    this.scroller.scrollTop = sy * zz;
    this.paint();
  }

  // ---------------------------------------------------------------------------------------------------- sheets

  addSheet() {
    this.commit("Add Sheet", M.addSheet(this.model, { after: this.sid }));
    this.showSheet(this.model.active);
  }

  async renameSheet(sid = this.sid) {
    const { promptDialog } = await import("../toolkit/ui.js");
    const s = M.sheetById(this.model, sid);
    const name = await promptDialog({ title: t("Rename sheet"), label: "Sheet name", value: s.name });
    if (!name || name === s.name) return;
    try {
      this.commit("Rename Sheet", M.renameSheet(this.model, sid, name.trim()));
    } catch (err) {
      this.app.toast(t(err.message), "warning", 4000);
    }
  }

  async deleteSheet(sid = this.sid) {
    if (this.model.sheets.length <= 1) return this.app.toast(t("A workbook needs at least one sheet."), "warning");
    const { confirmDialog } = await import("../toolkit/ui.js");
    const s = M.sheetById(this.model, sid);
    if (Object.keys(s.cells).length && !(await confirmDialog({ title: t("Delete sheet"), message: t("Delete “{name}”? Formulas that use it will show #REF!.", { name: s.name }), ok: t("Delete"), danger: true }))) return;
    this.commit("Delete Sheet", M.deleteSheet(this.model, sid));
    this.showSheet(this.model.active);
  }

  duplicateSheet() {
    this.commit("Duplicate Sheet", M.duplicateSheet(this.model, this.sid));
    this.showSheet(this.model.active);
  }

  // ---------------------------------------------------------------------------------------------------- dialogs (sheet/dialogs.js)

  insertFunction() {
    return import("./dialogs.js").then((m) => m.functionDialog(this));
  }
  chartDialog(chart = null) {
    return import("./dialogs.js").then((m) => m.chartDialog(this, chart));
  }
  conditionalDialog() {
    return import("./dialogs.js").then((m) => m.conditionalDialog(this));
  }
  filterMenu(c) {
    return import("./dialogs.js").then((m) => m.filterDialog(this, c));
  }
  findDialog(replace = false) {
    return import("./dialogs.js").then((m) => m.findDialog(this, replace));
  }
  numberFormatDialog() {
    return import("./dialogs.js").then((m) => m.numberFormatDialog(this));
  }

  // ---------------------------------------------------------------------------------------------------- depth (sheet/depth-dialogs.js)

  /** The internal clipboard (copied cells with their computed values) for Paste Special, or null. */
  get clip() {
    return clipboard ? { block: clipboard.block, values: clipboard.vals, from: clipboard.from } : null;
  }
  depth(name, ...args) {
    return import("./depth-dialogs.js").then((m) => m[name](this, ...args)).catch((err) => this.app.toast(err.message, "danger", 6000));
  }
  pasteSpecialDialog() {
    return this.depth("pasteSpecialDialog");
  }
  tableDialog() {
    return this.depth("tableDialog");
  }
  validationDialog() {
    return this.depth("validationDialog");
  }
  namesDialog() {
    return this.depth("namesDialog");
  }
  pageSetupDialog() {
    return this.depth("pageSetupDialog");
  }
  pivotDialog() {
    return this.depth("pivotDialog");
  }
  sparklineDialog() {
    return this.depth("sparklineDialog");
  }
  listPicker() {
    return this.depth("listPicker");
  }
  printSheet() {
    return this.depth("printSheet");
  }
  groupSelection(axis, on) {
    return this.depth("groupSelection", axis, on);
  }
  collapseGroups(collapsed, all = false) {
    return this.depth("collapseGroups", collapsed, all);
  }
  refreshPivots() {
    return this.depth("refreshPivots");
  }

  deleteChart(id) {
    this.chartSel = null;
    this.commit("Delete Chart", M.updateSheet(this.model, this.sid, (s) => ({ ...s, charts: s.charts.filter((c) => c.id !== id) })));
  }

  // ---------------------------------------------------------------------------------------------------- suite instance contract

  activate() {
    this.layout();
    this.paint();
    requestAnimationFrame(() => this.focus());
  }

  deactivate() {
    this.stopEdit(true);
  }

  destroy() {
    this.off?.();
    this.offEdit?.();
    this.ro?.disconnect();
    this.ribbon.destroy?.();
    cancelAnimationFrame(this.frame);
    this.el.remove();
  }

  statusText() {
    const g = this.clampRange(this.range);
    const cells = (g.r1 - g.r0 + 1) * (g.c1 - g.c0 + 1);
    if (cells < 2 || cells > 200000) return `${this.sheet.name} · ${this.a1}`;
    let sum = 0;
    let n = 0;
    let count = 0;
    for (let r = g.r0; r <= g.r1; r++)
      for (let c = g.c0; c <= g.c1; c++) {
        const v = this.calc.get(this.sid, r, c);
        if (v != null && v !== "") count++;
        if (typeof v === "number") (sum += v), n++;
      }
    const f = (x) => N.numberText(Number(x.toPrecision(12)), this.loc);
    return n ? t("Sum: {sum} · Average: {avg} · Count: {count}", { sum: f(sum), avg: f(sum / n), count }) : t("Count: {count}", { count });
  }

  commentAnchor() {
    return officeItemAnchor({ item: `cell:${this.sid}!${this.a1}`, label: `${this.sheet.name}!${this.a1}` });
  }

  anchorLabel(a) {
    return anchorLabel(a, this.model);
  }

  /** Where a comment is on screen: the corner of its cell (ui/collab/overlay.js). */
  anchorRects(a) {
    const m = /^cell:(.+)!([A-Z]{1,3}\d+)$/.exec(a?.item || "");
    if (!m || m[1] !== this.sheet.id) return null;
    const { r, c } = keyRC(m[2]);
    const b = this.cellRect(r, c);
    const g = this.gridEl.getBoundingClientRect();
    if (!g.width || !b.w || !b.h) return null;
    const frozenW = this.HW + (c < this.fc ? 0 : this.cols.offsetOf(this.fc));
    const frozenH = this.HH + (r < this.fr ? 0 : this.rows.offsetOf(this.fr));
    if (b.x + b.w <= frozenW + 1 || b.y < frozenH - 1) return null;
    const x = g.left + (b.x + b.w) * this.zoom;
    const y = g.top + b.y * this.zoom;
    return x > g.left + this.scroller.clientWidth + 1 || y > g.top + this.scroller.clientHeight - 8 ? null : { rects: [], pin: { x, y }, corner: true };
  }

  revealAnchor(anchor) {
    const m = /^cell:(.+)!([A-Z]{1,3}\d+)$/.exec(anchor?.item || "");
    if (!m) return;
    if (m[1] !== this.sid) this.showSheet(m[1]);
    const ref = parseRef(m[2]);
    if (ref) this.select(ref.r, ref.c);
  }
}

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
export { keyRC };
