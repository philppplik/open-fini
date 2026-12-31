// Mouse tools for tables in the Document app: bars to select rows and columns, buttons to add them, a small toolbar for
// what is selected, and borders that can be dragged. Shown only at the table with the caret. Everything here is also in
// the Table menu (commands/office.js), so the overlay stays out of the Tab order and away from screen readers.
//
// Public API
//   attachTableTools(ws)
//   selectPart(ed, "row" | "col" | "table")
//   fitToContent(ed, col?)           column widths from the text (all columns, or grid column `col`)
//   tableSizeDialog(app, ws)         exact row height and column width
import { t, N_ } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import * as M from "../../engine/office/model.js";
import { iconButton } from "../controls.js";
import { openDialog } from "../dialogs.js";

const PX = 96 / 72;
const MM = 72 / 25.4;
const mm = (pt) => Math.round((pt / MM) * 10) / 10;
const NEAR = 4; // how close to a border the pointer has to be, in screen pixels
const sum = (l) => l.reduce((a, b) => a + b, 0);

export function selectPart(ed, what) {
  const rect = ed.tableRect();
  if (!rect) return;
  const T = ed.model.blocks[rect.ti];
  const [R, C] = [T.rows.length - 1, T.cols.length - 1];
  if (what === "row") ed.selectCells(rect.ti, rect.r0, 0, rect.r1, C);
  else if (what === "col") ed.selectCells(rect.ti, 0, rect.c0, R, rect.c1);
  else ed.selectCells(rect.ti, 0, 0, R, C);
}

const tableEl = (ed, ti) => ed.flow.querySelector(`[data-bi="${ti}"] table`);

/** The widths the browser would give the columns, in points: as wide as the text, at most the page. */
export function fitToContent(ed, col = null) {
  const ctx = ed.tableContext();
  const el = ctx && tableEl(ed, ctx.ti);
  if (!el) return;
  const T = ctx.t;
  // a copy next to the table, one cell per grid slot of a single column, so merged cells do not stretch anything
  const copy = h("table.of-oed__table", { style: "position:absolute;visibility:hidden;table-layout:auto;width:auto" });
  M.tableGrid(T).forEach((row, r) => copy.append(h("tr", row.map((g) => {
    const td = h("td", { style: `border:${T.borders.style === "none" ? 0 : T.borders.width}pt solid` });
    if (g?.origin && g.colspan === 1) for (const p of el.querySelector(`[data-r="${r}"][data-c="${g.ci}"]`).children) td.append(p.cloneNode(true));
    return td;
  }))));
  el.parentNode.append(copy);
  const z = ed.view.zoom || 1;
  // rounded up: a width that is a hair too small would break the last word
  const want = [...copy.rows[0].cells].map((c) => Math.max(18, Math.ceil(c.getBoundingClientRect().width / z / PX + 1)));
  copy.remove();
  let cols = col === null ? want : T.cols.map((w, c) => (c === col ? want[c] : w));
  const max = Math.max(ed.textWidth(), col === null ? 0 : sum(T.cols));
  if (sum(cols) > max) cols = cols.map((w) => Math.round((w * max * 100) / sum(cols)) / 100);
  ed.tableOp("colWidths", cols);
}

/** Column widths with the grid columns c0..c1 at `pt` points; the table never grows past the page. */
function withWidth(ed, rect, pt) {
  const T = ed.model.blocks[rect.ti];
  const n = rect.c1 - rect.c0 + 1;
  const rest = sum(T.cols) - sum(T.cols.slice(rect.c0, rect.c1 + 1));
  const w = Math.max(12, Math.min(pt, Math.max(12, (Math.max(ed.textWidth(), sum(T.cols)) - rest) / n)));
  return T.cols.map((v, c) => (c >= rect.c0 && c <= rect.c1 ? Math.round(w * 100) / 100 : v));
}

export function tableSizeDialog(app, ws) {
  const ed = ws.editor;
  const rect = ed.tableRect();
  if (!rect) return;
  const T = ed.model.blocks[rect.ti];
  const input = (v) => h("input.of-oinput", { type: "number", min: 0, step: 1, value: v });
  const w = input(mm(T.cols[rect.c0]));
  const hgt = input(T.rows[rect.r0].height ? mm(T.rows[rect.r0].height) : "");
  const field = (label, el) => h("label.of-ofield", h("span", label), el);
  const before = [w.value, hgt.value];
  const apply = (close) => {
    // one undo step for both
    let next = T;
    if (w.value !== before[0] && Number(w.value) > 0) next = { ...next, cols: withWidth(ed, rect, Number(w.value) * MM) };
    if (hgt.value !== before[1]) for (let r = rect.r0; r <= rect.r1; r++) next = M.tableRowHeight(next, r, Number(hgt.value) * MM);
    if (next !== T) ed.commit(M.replaceTop(ed.model, rect.ti, next), { label: "Table Size", sel: ed.sel });
    close();
    ed.focus();
  };
  let d;
  for (const el of [w, hgt]) el.addEventListener("focus", () => el.select());
  for (const el of [w, hgt]) el.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), apply(d.close)));
  d = openDialog({
    title: t("Row Height and Column Width"),
    body: h("div.of-oform", h("div.of-orow", field(t("Column width (mm)"), w), field(t("Row height, at least (mm)"), hgt)), h("p.of-hint", t("Applies to the selected rows and columns. An empty height makes a row as high as its text."))),
    width: 460,
    buttons: [{ label: t("Cancel"), onClick: (c) => c() }, { label: t("Apply"), variant: "primary", onClick: apply }],
  });
  d.dlg.addEventListener("sl-initial-focus", (e) => (e.preventDefault(), w.focus(), w.select()));
}

export function attachTableTools(ws) {
  const { app, editor: ed } = ws;
  const host = h("div.of-tt", { "aria-hidden": "true", contenteditable: "false", hidden: true });
  ed.pagesEl.append(host);
  let picked = null; // { ti, axis, a, b }: chosen with a bar; the toolbar belongs to it
  let frame = 0;
  let drag = null;
  let drawn = null; // what the overlay shows
  let pressed = false;

  const zoom = () => ed.view.zoom || 1;
  /** Position of the table in the unscaled page area: column edges and row edges in pixels. */
  const measure = (ti) => {
    const el = tableEl(ed, ti);
    if (!el) return null;
    const o = ed.pagesEl.getBoundingClientRect();
    const z = zoom();
    const r = el.getBoundingClientRect();
    const T = ed.model.blocks[ti];
    const k = r.width / z / sum(T.cols);
    const xs = [(r.left - o.left) / z];
    for (const c of T.cols) xs.push(xs[xs.length - 1] + c * k);
    const ys = [...el.rows].map((tr) => (tr.getBoundingClientRect().top - o.top) / z);
    ys.push((r.bottom - o.top) / z);
    return { el, T, xs, ys };
  };

  const mark = (rect) => {
    for (const c of ed.flow.querySelectorAll(".is-cell")) c.classList.remove("is-cell");
    ed.flow.classList.toggle("has-cells", !!rect);
    const el = rect && tableEl(ed, rect.ti);
    if (el) for (const { r, ci } of M.cellsIn(ed.model, rect)) el.querySelector(`[data-r="${r}"][data-c="${ci}"]`)?.classList.add("is-cell");
  };

  const pick = (axis, a, b = a) => {
    const ti = ed.tableContext().ti;
    const T = ed.model.blocks[ti];
    const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
    const [R, C] = [T.rows.length - 1, T.cols.length - 1];
    picked = { ti, axis, a: lo, b: hi };
    if (axis === "row") ed.selectCells(ti, lo, 0, hi, C, { scroll: false });
    else if (axis === "col") ed.selectCells(ti, 0, lo, R, hi, { scroll: false });
    else ed.selectCells(ti, 0, 0, R, C, { scroll: false });
    render();
  };
  /** The picked rows or columns, as long as the selection still covers exactly them. */
  const current = (rect, T) => {
    if (!picked || !rect || picked.ti !== rect.ti) return null;
    const rows = rect.r0 === 0 && rect.r1 === T.rows.length - 1;
    const cols = rect.c0 === 0 && rect.c1 === T.cols.length - 1;
    if (picked.axis === "table") return rows && cols ? picked : null;
    if (picked.axis === "row") return cols ? { ...picked, a: rect.r0, b: rect.r1 } : null;
    return rows ? { ...picked, a: rect.c0, b: rect.c1 } : null;
  };

  const act = (icon, label, run, disabled = false) => iconButton({ icon, label, disabled, onClick: run });
  const word = (label, run) => h("button.of-tt__text", { type: "button", onclick: run }, label);
  const sep = () => h("span.of-tt__sep");
  const size = (label, value, set) => {
    const input = h("input.of-oinput", { type: "number", min: 0, step: 1, value, "aria-label": label });
    input.addEventListener("change", () => set(Number(input.value) * MM));
    input.addEventListener("keydown", (e) => e.key === "Escape" && ed.focus());
    return h("label", label, input);
  };
  const bar = (p, rect, T) => {
    const op = (name, arg) => () => {
      ed.tableOp(name, arg);
      ed.focus();
    };
    const cmd = (id) => () => app.run(id);
    let items;
    if (p.axis === "col")
      items = [word(t("Insert left"), op("colLeft")), word(t("Insert right"), op("colRight")), sep(),
        act("arrow-left", N_("Move column left"), op("moveCol", -1), !p.a), act("arrow-right", N_("Move column right"), op("moveCol", 1), p.b === T.cols.length - 1), sep(),
        size(t("Width (mm)"), mm(T.cols[p.a]), (pt) => pt > 0 && ed.tableOp("colWidths", withWidth(ed, rect, pt))), sep(), act("trash", N_("Delete column"), op("deleteCol"))];
    else if (p.axis === "row")
      items = [word(t("Insert above"), op("rowAbove")), word(t("Insert below"), op("rowBelow")), sep(),
        act("arrow-up", N_("Move row up"), op("moveRow", -1), !p.a), act("arrow-down", N_("Move row down"), op("moveRow", 1), p.b === T.rows.length - 1), sep(),
        size(t("Height (mm)"), T.rows[p.a].height ? mm(T.rows[p.a].height) : "", (pt) => ed.tableOp("rowHeight", pt)), sep(), act("trash", N_("Delete row"), op("deleteRow"))];
    else
      items = [word(t("Equal widths"), cmd("office.distributeColumns")), word(t("Fit to content"), () => fitToContent(ed)), word(t("Fit to page"), cmd("office.fitTable")), sep(),
        act("palette", N_("Table styles"), cmd("office.tableStyles")), act("trash", N_("Delete table"), op("deleteTable"))];
    const el = h("div.of-tt__bar", items);
    el.addEventListener("mousedown", (e) => e.target.tagName !== "INPUT" && e.preventDefault());
    return el;
  };

  function render() {
    if (drag) return;
    const ctx = ed.preview ? null : ed.tableContext();
    const range = ctx && M.cellRange(ed.model, ...ed.range.map((x) => x.path));
    mark(range);
    const m = ctx && measure(ctx.ti);
    host.hidden = !m;
    if (!m) return (drawn = picked = null);
    const rect = ed.tableRect(ctx);
    const p = current(rect, m.T);
    if (!p) picked = null;
    const { xs, ys, T } = m;
    // unchanged: keep the elements, so a button does not vanish between press and click
    const key = JSON.stringify([ctx.ti, xs, ys, p, zoom(), p && ws.scroller.scrollTop]);
    if (drawn?.key === key && drawn.T === T && host.childElementCount > 1) return;
    drawn = { key, T };
    const [x0, x1, y0, y1] = [xs[0], xs[xs.length - 1], ys[0], ys[ys.length - 1]];
    const box = (el, x, y, w, hh) => ((el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${hh}px`), el);
    const seg = (axis, i, on, title) => h(`button.of-tt__seg.is-${axis}`, { type: "button", tabindex: "-1", class: on ? "is-on" : "", title, "data-axis": axis, "data-i": String(i) });
    const nodes = [box(h("button.of-tt__all", { type: "button", tabindex: "-1", class: p?.axis === "table" ? "is-on" : "", title: t("Select table"), "data-axis": "table", "data-i": "0" }), x0 - 15, y0 - 15, 14, 14)];
    T.cols.forEach((_, c) => nodes.push(box(seg("col", c, p?.axis === "col" && c >= p.a && c <= p.b, t("Select column")), xs[c], y0 - 13, xs[c + 1] - xs[c], 12)));
    T.rows.forEach((_, r) => nodes.push(box(seg("row", r, p?.axis === "row" && r >= p.a && r <= p.b, t("Select row")), x0 - 13, ys[r], 12, ys[r + 1] - ys[r])));
    const add = (title, x, y, run) => {
      const b = h("button.of-tt__add", { type: "button", tabindex: "-1", title }, "+");
      b.style.left = `${x}px`;
      b.style.top = `${y}px`;
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", run);
      return b;
    };
    // at the end of the table: one more row or column with one click
    const last = (op, r, c) => () => {
      ed.selectCells(ctx.ti, r, c, r, c, { scroll: false });
      ed.tableOp(op);
      ed.focus();
    };
    nodes.push(add(t("Add column"), x1 + 5, (y0 + y1) / 2 - 9, last("colRight", 0, T.cols.length - 1)), add(t("Add row"), (x0 + x1) / 2 - 9, y1 + 5, last("rowBelow", T.rows.length - 1, 0)));
    if (p) {
      const b = bar(p, rect, T);
      nodes.push(b);
      host.replaceChildren(...nodes);
      // the page is zoomed, the toolbar keeps its size
      const u = 1 / zoom();
      b.style.transform = `scale(${u})`;
      const w = b.offsetWidth * u;
      const want = p.axis === "col" ? (xs[p.a] + xs[p.b + 1]) / 2 - w / 2 : x0;
      const view = ws.scroller.getBoundingClientRect();
      const visible = (view.top - ed.pagesEl.getBoundingClientRect().top) * u;
      b.style.left = `${Math.max(0, Math.min(ed.pagesEl.offsetWidth - w, want))}px`;
      // above the table, where it covers no cell; with the top of the table scrolled away, at the top of the view
      const free = Math.max(y0 - 14 - 40 * u, visible + 8 * u);
      b.style.top = `${p.axis === "row" && ys[p.a] < free + 40 * u && free + 40 * u > y0 ? ys[p.b + 1] + 6 : free}px`;
    } else host.replaceChildren(...nodes);
  }
  const later = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), ed.el.isConnected && !pressed && !host.contains(document.activeElement) ? render() : null));
  };
  host.addEventListener("pointerdown", () => {
    pressed = true;
    const free = () => {
      for (const type of ["pointerup", "pointercancel"]) window.removeEventListener(type, free);
      pressed = false;
      later();
    };
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, free);
  });

  // ---- select with the bars: click, drag across, Shift+click
  let from = null;
  host.addEventListener("pointerdown", (e) => {
    const b = e.target.closest("[data-axis]");
    if (!b || e.button) return;
    e.preventDefault();
    const i = Number(b.dataset.i);
    from = { axis: b.dataset.axis, i: e.shiftKey && picked?.axis === b.dataset.axis ? picked.a : i };
    pick(from.axis, from.i, i);
    const move = (ev) => {
      const o = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.("[data-axis]");
      if (o && from && o.dataset.axis === from.axis && from.axis !== "table") {
        const to = Number(o.dataset.i);
        if (Math.min(from.i, to) !== picked?.a || Math.max(from.i, to) !== picked?.b) pick(from.axis, from.i, to);
      }
    };
    const up = () => {
      from = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
  host.addEventListener("mousedown", (e) => e.target.closest("[data-axis]") && e.preventDefault());

  // ---- drag borders
  /** The border under the pointer: { ti, axis, i } (the edge after column or row i), or null. */
  const borderAt = (e) => {
    if (ed.preview) return null;
    const top = e.target.closest?.(".of-oed__tablewrap");
    if (!top) return null;
    const ti = Number(top.dataset.bi);
    const m = measure(ti);
    const o = ed.pagesEl.getBoundingClientRect();
    const z = zoom();
    const [x, y] = [(e.clientX - o.left) / z, (e.clientY - o.top) / z];
    const near = NEAR / z;
    const r = Math.max(0, m.ys.findIndex((v, k) => y >= v && y <= m.ys[k + 1]));
    const c = Math.max(0, m.xs.findIndex((v, k) => x >= v && x <= m.xs[k + 1]));
    const g = M.tableGrid(m.T);
    const same = (a, b) => a && b && a.r === b.r && a.ci === b.ci;
    for (let i = 0; i < m.T.cols.length; i++) if (Math.abs(x - m.xs[i + 1]) <= near && !same(g[r][i], g[r][i + 1])) return { ti, axis: "col", i, m };
    for (let i = 0; i < m.T.rows.length; i++) if (Math.abs(y - m.ys[i + 1]) <= near && !same(g[i][c], g[i + 1]?.[c])) return { ti, axis: "row", i, m };
    return null;
  };
  const cursor = (axis) => {
    ed.flow.classList.toggle("is-colresize", axis === "col");
    ed.flow.classList.toggle("is-rowresize", axis === "row");
  };
  ed.flow.addEventListener("pointermove", (e) => !drag && !e.buttons && cursor(borderAt(e)?.axis));
  ed.flow.addEventListener("pointerleave", () => !drag && cursor(null));
  // capture: before the browser starts a text selection
  ed.flow.addEventListener("mousedown", (e) => {
    const hit = !e.button && borderAt(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.detail === 2 && hit.axis === "col") {
      // double-click: as wide as the text
      ed.selectCells(hit.ti, 0, hit.i, 0, hit.i, { scroll: false });
      return fitToContent(ed, hit.i);
    }
    const { m } = hit;
    const start = hit.axis === "col" ? e.clientX : e.clientY;
    const rows = m.ys[hit.i + 1] - m.ys[hit.i];
    const line = h("div.of-tt__line");
    host.hidden = false;
    host.replaceChildren(line);
    const k = (m.xs[m.xs.length - 1] - m.xs[0]) / sum(m.T.cols); // drawn pixels per point
    drag = { next: m.T };
    cursor(hit.axis);
    const place = () => {
      const [x0, y0] = [m.xs[0], m.ys[0]];
      if (hit.axis === "col") line.style.cssText = `left:${x0 + sum(drag.next.cols.slice(0, hit.i + 1)) * k - 1}px;top:${y0}px;width:2px;height:${m.ys[m.ys.length - 1] - y0}px`;
      else line.style.cssText = `left:${x0}px;top:${m.ys[hit.i] + Math.max(drag.height ?? rows, 8) - 1}px;width:${m.xs[m.xs.length - 1] - x0}px;height:2px`;
    };
    const move = (ev) => {
      const d = ((hit.axis === "col" ? ev.clientX : ev.clientY) - start) / zoom();
      if (hit.axis === "col") {
        drag.next = M.tableMoveBorder(m.T, hit.i, d / k, Math.max(ed.textWidth(), sum(m.T.cols)));
        m.el.querySelectorAll("col").forEach((c, i) => (c.style.width = `${drag.next.cols[i]}pt`));
        m.el.style.width = `${sum(drag.next.cols)}pt`;
      } else {
        drag.height = rows + d;
        drag.next = M.tableRowHeight(m.T, hit.i, Math.max(0, drag.height) / PX);
        m.el.rows[hit.i].style.height = `${Math.max(0, drag.height)}px`;
      }
      place();
    };
    const end = (save) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("keydown", key, true);
      const { next, height } = drag;
      drag = null;
      cursor(null);
      let table = next;
      if (hit.axis === "row" && height !== undefined) {
        // a height the text already needs is no height
        const tr = m.el.rows[hit.i];
        tr.style.height = "";
        if (height <= tr.getBoundingClientRect().height / zoom() + 1) table = M.tableRowHeight(m.T, hit.i, 0);
      }
      const changed = save && JSON.stringify([table.cols, table.rows.map((r) => r.height)]) !== JSON.stringify([m.T.cols, m.T.rows.map((r) => r.height)]);
      if (changed) ed.commit(M.replaceTop(ed.model, hit.ti, table), { label: hit.axis === "col" ? "Column Width" : "Row Height", sel: ed.sel });
      else {
        ed.cache.delete(m.T); // drawn sizes back to the document's
        ed.render();
      }
      render();
    };
    const up = () => end(true);
    const key = (ev) => ev.key === "Escape" && (ev.preventDefault(), ev.stopPropagation(), end(false));
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("keydown", key, true);
    place();
  }, true);

  // a click in the empty area above a table (page break, table of contents) that starts the document
  ed.pagesEl.addEventListener("mousedown", (e) => {
    if (e.button || ed.preview || host.contains(e.target) || e.target.closest(".of-oed__hf")) return;
    const first = ed.flow.firstElementChild;
    const type = ed.model.blocks[0]?.type;
    if (type === "paragraph" || !first || e.clientY >= first.getBoundingClientRect().top - 18 * zoom() || e.clientY < ed.pagesEl.getBoundingClientRect().top) return;
    e.preventDefault();
    ed.insertParagraphAt(0);
  });

  ed.on((kind) => (kind === "selection" || kind === "model" || kind === "layout") && later());
  later();
}
