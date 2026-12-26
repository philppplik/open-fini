// The page editor of the Office Studio: a contenteditable surface rendered from the document model. The model is the
// single source of truth: every edit is intercepted (beforeinput, keyboard, clipboard, drag and drop, IME composition
// end), applied to the model as one undoable transaction of the document history, and the changed blocks re-render.
// Pages are an approximation: block heights are measured and blocks that do not fit are pushed to the next page.
import { addFields, fieldMark, splitFields } from "../../engine/office/merge.js";
import * as M from "../../engine/office/model.js";
import * as D from "../../engine/office/design.js";
import * as R from "../../engine/office/refs.js";
import { addMedia, fitSize, sniffImage } from "../../engine/office/media.js";
import { commitOffice } from "../../core/office.js";
import { h } from "../../core/util.js";
import { t, localeTag } from "../../i18n/index.js";

const PX = 96 / 72; // CSS px per point
const GAP = 28; // px between pages in print layout
const atom = (n) => n.nodeType === 1 && (n.dataset.obj !== undefined || n.dataset.br !== undefined);
const cssId = (id) => String(id).replace(/[^\w-]/g, "_");
const pt = (v) => `${Math.round(v * 100) / 100}pt`;

export function fontStack(f) {
  const fam = String(f || "Calibri").replace(/["\\<>{};]/g, "");
  const generic = /mono|courier|consol/i.test(fam) ? "monospace" : /times|georgia|serif|cambria|garamond|palatino|baskerville/i.test(fam) && !/sans/i.test(fam) ? "serif" : "sans-serif";
  const alias = /^calibri$/i.test(fam) ? ', "Carlito"' : /^cambria$/i.test(fam) ? ', "Caladea"' : /^arial$/i.test(fam) ? ', "Liberation Sans", "Arimo"' : /^times new roman$/i.test(fam) ? ', "Liberation Serif", "Tinos"' : "";
  return `"${fam}"${alias}, ${generic}`;
}

export function runCss(m) {
  const a = [];
  if (m.font) a.push(`font-family:${fontStack(m.font)}`);
  if (m.size) a.push(`font-size:${pt(m.size)}`);
  if (m.b !== undefined) a.push(`font-weight:${m.b ? 700 : 400}`);
  if (m.i !== undefined) a.push(`font-style:${m.i ? "italic" : "normal"}`);
  const deco = [m.u ? "underline" : "", m.s ? "line-through" : ""].filter(Boolean).join(" ");
  if (deco) a.push(`text-decoration:${deco}`);
  if (m.color) a.push(`color:${m.color}`);
  if (m.highlight) a.push(`background-color:${m.highlight}`);
  if (m.va) a.push(`vertical-align:${m.va === "sub" ? "sub" : "super"};font-size:0.7em`);
  return a.join(";");
}

export function paraCss(p) {
  const a = [];
  if (!p) return "";
  if (p.align) a.push(`text-align:${p.align}`);
  if (p.spaceBefore !== undefined) a.push(`margin-top:${pt(p.spaceBefore)}`);
  if (p.spaceAfter !== undefined) a.push(`margin-bottom:${pt(p.spaceAfter)}`);
  if (p.indentLeft !== undefined) a.push(`margin-left:${pt(p.indentLeft)}`);
  if (p.indentRight !== undefined) a.push(`margin-right:${pt(p.indentRight)}`);
  if (p.indentFirst !== undefined) a.push(`text-indent:${pt(p.indentFirst)}`);
  if (p.lineHeight !== undefined) a.push(`line-height:${Math.round(p.lineHeight * 1.17 * 1000) / 1000}`);
  return a.join(";");
}

/** CSS of the named styles (class .of-st-<id>), with inheritance resolved. */
export function stylesCss(doc, scope) {
  let css = "";
  for (const id of Object.keys(doc.styles)) {
    const st = M.resolveStyle(doc, id);
    css += `${scope} .of-st-${cssId(id)}{${runCss(st.run)};${paraCss({ lineHeight: 1.15, spaceAfter: 0, ...st.para })}}\n`;
  }
  return css;
}

function segmenter() {
  try {
    return new Intl.Segmenter(undefined, { granularity: "grapheme" });
  } catch {
    return null;
  }
}
const graphemes = segmenter();
/** Length of the grapheme before / after `offset` in `text`. */
function clusterLen(text, offset, back) {
  if (graphemes) {
    let prev = 0;
    for (const s of graphemes.segment(text)) {
      const end = s.index + s.segment.length;
      if (back && end >= offset) return offset - s.index;
      if (!back && s.index >= offset) return s.segment.length;
      prev = end;
    }
    return back ? offset - prev : 1;
  }
  const c = back ? text.charCodeAt(offset - 1) : text.charCodeAt(offset + 1);
  return c >= 0xdc00 && c < 0xe000 ? 2 : 1;
}

const widthOf = (table) => table.cols.reduce((a, w) => a + w, 0);
const cellsInTheWay = () => t("Merged cells are in the way. Split them first.");

export class OfficeEditor {
  constructor(app, doc) {
    this.app = app;
    this.doc = doc;
    this.prj = doc.office;
    this.cache = new WeakMap();
    this.mediaUrls = new Map();
    this.pending = null;
    this.composing = false;
    this.pages = 1;
    const start = M.firstPos(this.model);
    this.sel = { anchor: start, focus: start };
    this.listeners = new Set();

    this.styleEl = h("style");
    this.sheets = h("div.of-oed__sheets", { "aria-hidden": "true" });
    this.flow = h("div.of-oed__flow", { contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": t("Document"), spellcheck: app.prefs.officeSpellcheck === false ? "false" : "true", translate: "no" });
    this.notes = h("div.of-oed__notes", { contenteditable: "false" });
    this.pagesEl = h("div.of-oed__pages", this.sheets, this.flow, this.notes);
    this.zoomBox = h("div.of-oed__zoom", this.pagesEl);
    this.el = h("div.of-oed", { tabindex: "-1" }, this.styleEl, this.zoomBox);
    this.#wire();
    this.render();
  }

  /** What is shown: the document, or one letter of a mail merge while its preview is on. */
  get model() {
    return this.preview || this.prj.model;
  }

  /** Shows `fn(model)` instead of the document until called with null. A preview cannot be edited. */
  setPreview(fn) {
    if (!fn && !this.previewFn) return;
    this.previewFn = fn;
    this.#updatePreview();
    this.flow.contentEditable = String(!fn);
    this.sel = this.#clampSel(this.sel);
    this.render();
    this.#notify("model");
  }
  #updatePreview() {
    this.preview = this.previewFn ? { ...this.previewFn(this.prj.model), preview: true } : null;
  }
  get view() {
    return this.prj.view;
  }

  dispose() {
    for (const u of this.mediaUrls.values()) URL.revokeObjectURL(u);
    this.mediaUrls.clear();
    document.removeEventListener("selectionchange", this.onSelChange);
    this.resizeObs?.disconnect();
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  #notify(kind) {
    for (const fn of this.listeners) fn(kind);
  }

  // ------------------------------------------------------------------------------------------ model updates

  /** Applies a new model as one history step and puts the caret at `sel`. */
  commit(next, { label = "Edit", sel = null, coalesce = null } = {}) {
    const s = sel ? (sel.anchor ? sel : { anchor: sel, focus: sel }) : null;
    if (next === this.model) {
      if (s) this.setSelection(s);
      return;
    }
    if (next.preview) return this.app.toast(t("This is a preview. Turn it off to edit the document."), "warning");
    this.pending = null;
    commitOffice(this.doc, label, next, { coalesce, sel: s, selBefore: this.sel });
  }

  /** Called by the workspace for every model change (edit, undo, redo, Vibe). */
  modelChanged(info = {}) {
    this.#updatePreview();
    if (info.sel) this.sel = this.#clampSel(info.sel);
    else this.sel = this.#clampSel(this.sel);
    this.render();
    this.#restoreSelection(false); // only when the editor has focus (find bar, dialogs and Vibe keep theirs)
    this.#notify("model");
  }

  #clampSel(sel) {
    const fix = (p) => {
      let b = p && M.getBlock(this.model, p.path);
      if (!b || b.type !== "paragraph") {
        // nearest paragraph at or before the path
        const all = [...M.paragraphs(this.model)];
        const cand = all.filter((x) => M.comparePos({ path: x.path, offset: 0 }, { path: p?.path || [0], offset: 0 }) <= 0).pop() || all[0];
        return { path: cand.path, offset: 0 };
      }
      return { path: p.path, offset: Math.max(0, Math.min(M.paraLength(b), p.offset)) };
    };
    return { anchor: fix(sel.anchor), focus: fix(sel.focus) };
  }

  get range() {
    const a = this.sel.anchor;
    const f = this.sel.focus;
    return M.comparePos(a, f) <= 0 ? [a, f] : [f, a];
  }
  get collapsed() {
    return M.comparePos(this.sel.anchor, this.sel.focus) === 0;
  }
  currentPara() {
    return M.getBlock(this.model, this.sel.focus.path);
  }

  // ------------------------------------------------------------------------------------------ rendering

  render() {
    const m = this.model;
    if (this.stylesFor !== m.styles || this.fieldsFor !== m.mergeFields) {
      this.stylesFor = m.styles;
      this.fieldsFor = m.mergeFields;
      this.styleEl.textContent = stylesCss(m, ".of-oed__pages");
      this.cache = new WeakMap(); // style changes can turn paragraphs into headings
    }
    const els = [];
    const counters = new Map();
    const blockEl = (b, i) => {
      let el = b.type === "toc" ? null : this.cache.get(b); // a table of contents follows every heading change
      if (!el) {
        el = this.#renderBlock(b);
        if (b.type !== "toc") this.cache.set(b, el);
      }
      el.dataset.bi = String(i);
      if (b.type === "paragraph") this.#label(el, b, counters);
      return el;
    };
    // sections with several columns flow inside one CSS multi-column box (design.js ▸ sectionsOf)
    const wraps = new Map();
    for (const sec of D.sectionsOf(m)) {
      let i = sec.from;
      if (m.blocks[i]?.type === "sectionBreak") els.push(blockEl(m.blocks[i], i++));
      const kids = [];
      for (; i < sec.to; i++) kids.push(blockEl(m.blocks[i], i));
      if (sec.columns < 2 || !kids.length) {
        els.push(...kids);
        continue;
      }
      let w = this.colWraps?.get(sec.from);
      if (!w) w = h("div.of-oed__cols");
      w.style.cssText = `column-count:${sec.columns};column-gap:${Math.round(sec.columnGap * PX)}px`;
      if (w.children.length !== kids.length || kids.some((k, j) => w.children[j] !== k)) w.replaceChildren(...kids);
      wraps.set(sec.from, w);
      els.push(w);
    }
    this.colWraps = wraps;
    const cur = [...this.flow.children].filter((c) => !c.classList.contains("of-oed__gap"));
    if (cur.length !== els.length || cur.some((c, k) => c !== els[k])) this.flow.replaceChildren(...els);
    // footnote numbers in reading order
    let n = 0;
    const order = [];
    for (const fn of this.flow.querySelectorAll("[data-fn]")) {
      fn.textContent = String(++n);
      order.push(fn.dataset.fn);
    }
    this.#fillRefs();
    this.#renderNotes(order);
    this.#applyLayout();
  }

  /** Caption numbers and cross-references: computed for the whole document, so they follow every edit. */
  #fillRefs() {
    const seqs = this.flow.querySelectorAll("[data-seq]");
    const refs = this.flow.querySelectorAll("[data-ref]");
    const notes = Object.values(this.model.footnotes).some((l) => l.some((p) => p.runs.some((r) => r.field === "ref")));
    this.refs = seqs.length || refs.length || notes ? R.refIndex(this.model) : null;
    if (!this.refs) return;
    const nums = [...this.refs.seqs.values()].flat();
    seqs.forEach((el, k) => (el.textContent = String(nums[k] ?? "")));
    for (const el of refs) {
      const target = this.refs.byId.get(el.dataset.ref);
      el.classList.toggle("is-missing", !target);
      el.title = target ? t("Cross-reference to “{text}” (Ctrl+click to go there, double-click to change)", { text: target.full.slice(0, 80) }) : "";
      if (el.dataset.show !== "page" || !target) el.textContent = R.refText({ to: el.dataset.ref, show: el.dataset.show }, this.refs);
    }
  }

  /** The page of a paragraph in the current layout. */
  pageOf(path) {
    const el = this.paraEl(path);
    if (!el || this.view.layout === "web") return 0;
    const P = this.model.page.height * PX + GAP;
    return Math.floor((el.getBoundingClientRect().top - this.pagesEl.getBoundingClientRect().top) / (this.view.zoom || 1) / P) + 1;
  }

  #label(el, p, counters) {
    if (!p.list) {
      delete el.dataset.label;
      return;
    }
    const key = p.list.id || p.list.kind;
    const arr = counters.get(key) || [];
    const L = p.list.level || 0;
    arr.length = L + 1;
    arr[L] = (arr[L] || 0) + 1;
    counters.set(key, arr);
    el.dataset.label = M.listLabel(p.list.kind, L, arr[L]);
  }

  #renderBlock(b) {
    if (b.type === "paragraph") return this.#renderPara(b);
    if (b.type === "pageBreak") return h("div.of-oed__pb", { contenteditable: "false", role: "separator", "aria-label": t("Page break") }, h("span", t("Page break")));
    if (b.type === "rule") return h("div.of-oed__hr", { contenteditable: "false", role: "separator" }, h("hr"));
    if (b.type === "table") return this.#renderTable(b);
    if (b.type === "sectionBreak") return h("div.of-oed__pb.of-oed__sb", { contenteditable: "false", role: "separator", "aria-label": t("Section break") }, h("span", `${t("Section break")} · ${b.start === "page" ? t("Next page") : t("Continuous")}${b.columns > 1 ? ` · ${t("{n, plural, one {# column} other {# columns}}", { n: b.columns })}` : ""}`));
    if (b.type === "toc") return this.#renderToc(b);
    return h("div");
  }

  #renderToc(b) {
    const entries = D.tocEntries(this.model, b.levels);
    return h("div.of-oed__toc", { contenteditable: "false", role: "navigation", "aria-label": t("Table of contents") },
      b.title ? h("div.of-oed__toc-title", b.title) : null,
      entries.length
        ? entries.map((e) => h("button.of-oed__toc-item", { type: "button", "data-target": String(e.path[0]), style: `padding-left:${pt((e.level - 1) * 18)}` }, h("span.of-oed__toc-text", e.text), h("span.of-oed__toc-pg")))
        : h("div.of-oed__toc-empty", t("Apply heading styles (Heading 1, Heading 2 …) to fill the table of contents.")));
  }

  #renderPara(p) {
    const lvl = M.headingLevel(this.model, p);
    const el = document.createElement(lvl ? `h${Math.min(6, lvl)}` : "p");
    el.dataset.p = "";
    el.className = `of-st-${cssId(p.style || "Normal")}${p.list ? ` is-list is-${p.list.kind}` : ""}`;
    let css = paraCss(p.props);
    if (p.list) css += `;margin-left:${pt(36 * ((p.list.level || 0) + 1))};text-indent:0`;
    if (css) el.style.cssText = css;
    // tracked paragraph changes: a change bar, and the paragraph mark shown as an inserted or deleted pilcrow
    if (p.pchg) el.classList.add("is-pchg");
    if (p.pins) el.classList.add("is-pins");
    if (p.pdel) el.classList.add("is-pdel");
    if (p.pchg || p.pins || p.pdel) el.title = [p.pchg && t("Paragraph formatted by {author}", { author: p.pchg.author }), p.pins && t("Paragraph split by {pins}", { pins: p.pins }), p.pdel && t("Paragraphs joined by {pdel}", { pdel: p.pdel })].filter(Boolean).join(" · ");
    for (const r of p.runs) el.append(this.#renderRun(r));
    if (!p.runs.length || p.runs[p.runs.length - 1].type === "break") el.append(h("br", { "data-ph": "" }));
    return el;
  }

  #renderRun(r) {
    if (M.isText(r)) {
      const s = document.createElement(r.link ? "a" : "span");
      s.dataset.r = "";
      if (r.link) {
        s.href = r.link;
        s.className = "of-oed__link";
        s.title = t("{link} (Ctrl+click to open)", { link: r.link });
      }
      const css = runCss(r);
      if (css) s.style.cssText = css;
      if (r.ins || r.del) {
        s.classList.add(r.del ? "of-oed__del" : "of-oed__ins");
        s.title = r.del ? t("Deleted by {del}", { del: r.del }) : t("Inserted by {ins}", { ins: r.ins });
      } else if (r.fmt) {
        s.classList.add("of-oed__fmt");
        s.title = t("Formatted by {author}", { author: r.fmt.author });
      }
      for (const x of splitFields(r.text, this.model.mergeFields)) s.append(x.field ? h("span.of-oed__merge", { title: t("Mail merge field") }, x.text) : x.text);
      return s;
    }
    if (r.type === "break") return h("br", { "data-br": "" });
    if (r.type === "image") {
      const media = this.model.media[r.media];
      return h("img.of-oed__img", { "data-obj": "", "data-media": r.media, "data-chart": r.chart ? "" : undefined, "data-wrap": r.wrap, contenteditable: "false", draggable: "false", alt: r.alt || "", src: this.#mediaUrl(r.media, media), style: `width:${pt(r.width)};height:${pt(r.height)}` });
    }
    if (r.type === "textbox") {
      const box = h("span.of-oed__tbox", { "data-obj": "", "data-wrap": r.wrap, contenteditable: "false", title: t("Text box (double-click to edit)"), style: `width:${pt(r.width)};${r.fill ? `background:${r.fill};` : ""}${r.border ? `border:1px solid ${r.border};` : "border:0;"}` });
      for (const p of r.paras) {
        const line = h("span.of-oed__tbox-p", p.align ? { style: `text-align:${p.align}` } : {});
        for (const x of p.runs) line.append(h("span", { style: runCss(x) }, x.text));
        if (!p.runs.length) line.append("\u00a0");
        box.append(line);
      }
      return box;
    }
    if (r.type === "footnote") return h("sup.of-oed__fn", { "data-obj": "", "data-fn": r.id, contenteditable: "false", title: t("Footnote (double-click to edit)") }, "#");
    if (r.field === "seq") return h("span.of-oed__field.of-oed__seq", { "data-obj": "", "data-seq": r.seq, contenteditable: "false", title: t("Caption number (updates itself)") }, "#");
    if (r.field === "ref") return h("span.of-oed__field.of-oed__ref", { "data-obj": "", "data-ref": r.to, "data-show": r.show, contenteditable: "false" }, "#");
    if (r.type === "field") return h("span.of-oed__field", { "data-obj": "", "data-field": r.field, contenteditable: "false", title: r.field === "page" ? t("Page number") : r.field === "pages" ? t("Number of pages") : t("Date") }, r.field === "date" ? new Date().toLocaleDateString(localeTag()) : "#");
    return h("span");
  }

  #mediaUrl(id, media) {
    if (!media?.bytes) return "";
    let u = this.mediaUrls.get(id);
    if (!u || this.mediaUrls.get(`${id}:bytes`) !== media.bytes) {
      if (u) URL.revokeObjectURL(u);
      u = URL.createObjectURL(new Blob([media.bytes], { type: media.mime }));
      this.mediaUrls.set(id, u);
      this.mediaUrls.set(`${id}:bytes`, media.bytes);
    }
    return u;
  }

  #renderTable(t) {
    const grid = M.tableGrid(t);
    const headText = D.tableHeaderText(t, this.model.theme);
    const border = t.borders.style === "none" ? "" : `${pt(t.borders.width)} solid ${t.borders.color}`;
    const table = h("table.of-oed__table", { "data-borders": t.borders.style });
    table.append(h("colgroup", t.cols.map((w) => h("col", { style: `width:${pt(w)}` }))));
    const body = h("tbody");
    t.rows.forEach((row, r) => {
      const tr = h("tr", row.header ? { class: "is-header" } : {});
      if (row.height) tr.style.height = pt(row.height);
      for (let c = 0; c < t.cols.length; c++) {
        const g = grid[r][c];
        if (!g || !g.origin) continue;
        const cell = row.cells[g.ci];
        const td = h(row.header ? "th" : "td", { "data-r": String(r), "data-c": String(g.ci) });
        if (g.colspan > 1) td.colSpan = g.colspan;
        if (g.rowspan > 1) td.rowSpan = g.rowspan;
        td.style.cssText = `${border ? `border:${border};` : ""}${cell.shading ? `background:${cell.shading};` : ""}${cell.vAlign ? `vertical-align:${cell.vAlign};` : ""}${headText && row.header ? `--of-head:${headText};` : ""}`;
        if (headText && row.header) td.classList.add("is-styled-head");
        const counters = new Map();
        for (const p of cell.blocks) {
          const pe = this.#renderPara(p);
          this.#label(pe, p, counters);
          td.append(pe);
        }
        tr.append(td);
      }
      body.append(tr);
    });
    table.append(body);
    table.style.width = pt(t.cols.reduce((a, c) => a + c, 0));
    const wrap = h("div.of-oed__tablewrap", table);
    return wrap;
  }

  #renderNotes(order) {
    const fns = this.model.footnotes;
    if (!order.length) {
      this.notes.replaceChildren();
      this.notes.hidden = true;
      return;
    }
    this.notes.hidden = false;
    const list = h("ol");
    order.forEach((id) => {
      const text = (fns[id] || []).map((p) => this.#fieldText([p])).join(" ");
      const li = h("li", h("button.of-oed__noteedit", { type: "button", title: t("Edit footnote"), onclick: () => this.editFootnote(id) }, text || t("(empty footnote)")));
      list.append(li);
    });
    this.notes.replaceChildren(h("h2.of-oed__notes-title", t("Footnotes")), list);
  }

  // ------------------------------------------------------------------------------------------ pages

  #applyLayout() {
    const pg = this.model.page;
    const W = pg.width * PX;
    const Hh = pg.height * PX;
    const m = pg.margins;
    const print = this.view.layout !== "web";
    const z = this.view.zoom || 1;
    this.el.classList.toggle("is-web", !print);
    this.el.classList.toggle("is-darkpage", !!this.app.prefs.officeDarkPage);
    for (const g of this.flow.querySelectorAll(":scope > .of-oed__gap")) g.remove();
    this.#joinColumns();
    if (!print) {
      this.sheets.replaceChildren();
      this.pagesEl.style.cssText = `width:${Math.round((pg.width - m.left - m.right) * PX + 64)}px;transform:scale(${z})`;
      this.flow.style.cssText = `width:auto;margin:0;padding:32px`;
      this.notes.style.cssText = "margin:0 32px 32px";
      requestAnimationFrame(() => {
        this.zoomBox.style.cssText = `width:${this.pagesEl.offsetWidth * z}px;height:${this.pagesEl.offsetHeight * z}px`;
      });
      this.pages = 1;
      this.#notify("layout");
      return;
    }
    const cw = (pg.width - m.left - m.right) * PX;
    const ch = Math.max(40, (pg.height - m.top - m.bottom) * PX);
    const P = Hh + GAP;
    this.flow.style.cssText = `width:${cw}px;margin:0 0 0 ${m.left * PX}px;padding:0;position:relative;top:${m.top * PX}px`;
    this.notes.style.cssText = `width:${cw}px;margin-left:${m.left * PX}px;position:relative;top:${m.top * PX}px`;
    // measure blocks without spacers, then push blocks that do not fit to the next page
    const kids = [...this.flow.children];
    const blockOf = (k) => this.model.blocks[Number(k.dataset.bi ?? k.firstElementChild?.dataset.bi)];
    let tops;
    let bottoms;
    let shift = 0;
    const measure = () => {
      tops = kids.map((k) => k.offsetTop);
      bottoms = kids.map((k) => k.offsetTop + k.offsetHeight);
      shift = 0;
    };
    measure();
    let forceNext = false;
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      const T = tops[i] + shift;
      const B = bottoms[i] + shift;
      const page = Math.max(0, Math.floor(T / P));
      const start = page * P;
      const block = blockOf(k);
      let s = 0;
      const brk = forceNext || (block?.type === "paragraph" && block.props?.pageBreakBefore && i > 0);
      // a multi-column section that runs past the page bottom fills its columns to the bottom and continues on the
      // next page in a continuation box (the last part balances its columns)
      if (!brk && k.classList.contains("of-oed__cols") && T <= start + ch - 36 && B > start + ch) {
        const cont = this.#splitColumns(k, start + ch - T, z);
        if (cont) {
          k.after(h("div.of-oed__gap", { contenteditable: "false", "aria-hidden": "true", style: `height:${(page + 1) * P - (start + ch)}px` }));
          k.nextSibling.after(cont);
          kids.splice(i + 1, 0, cont);
          measure();
          forceNext = false;
          continue;
        }
      }
      if (brk) s = (page + 1) * P - T;
      else if (T > start + ch) s = (page + 1) * P - T; // starts in the gap between pages
      else if (B > start + ch && T > start + 2 && B - T <= ch) s = (page + 1) * P - T; // does not fit: next page
      forceNext = block?.type === "pageBreak" || (block?.type === "sectionBreak" && block.start === "page");
      if (s > 0) {
        k.before(h("div.of-oed__gap", { contenteditable: "false", "aria-hidden": "true", style: `height:${s}px` }));
        shift += s;
      }
    }
    const end = (bottoms.length ? bottoms[bottoms.length - 1] : 0) + shift + (this.notes.hidden ? 0 : this.notes.offsetHeight + 24);
    const pages = Math.max(1, Math.floor(Math.max(0, end - 1) / P) + 1);
    this.pages = pages;
    // page sheets with header and footer
    const sheets = [];
    for (let i = 0; i < pages; i++) {
      const sheet = h("div.of-oed__sheet", { style: `top:${i * P}px;width:${W}px;height:${Hh}px` });
      for (const kind of ["header", "footer"]) if (M.headerFor(this.model, kind, i + 1).length) sheet.append(this.#hf(kind, i + 1, pages));
      sheets.push(sheet);
    }
    this.sheets.replaceChildren(...sheets);
    // page numbers of the table of contents
    for (const item of this.flow.querySelectorAll(".of-oed__toc-item")) {
      const el = this.paraEl([Number(item.dataset.target)]);
      item.lastElementChild.textContent = el ? String(Math.floor(el.offsetTop / P) + 1) : "";
    }
    const totalH = pages * P - GAP;
    this.pagesEl.style.cssText = `width:${W}px;height:${totalH}px;transform:scale(${z})`;
    for (const el of this.flow.querySelectorAll('[data-ref][data-show="page"]')) {
      const target = this.refs?.byId.get(el.dataset.ref);
      if (target) el.textContent = String(this.pageOf(target.path));
    }
    this.zoomBox.style.cssText = `width:${W * z}px;height:${totalH * z}px`;
    this.#notify("layout");
  }

  /**
   * Fills a multi-column box to `height` (columns filled in order) and moves the blocks that land beyond its last
   * column into a new continuation box, which is returned (null when even the first block does not fit).
   */
  #splitColumns(w, height, z) {
    w.style.height = `${Math.floor(height)}px`;
    w.style.columnFill = "auto";
    const left = w.getBoundingClientRect().left;
    const limit = w.clientWidth + 1;
    const kids = [...w.children];
    // blocks never break inside a column (office.css), so a block beyond the last column starts there
    const j = kids.findIndex((c) => [...c.getClientRects()].some((r) => (r.right - left) / z > limit));
    if (j <= 0) {
      w.style.height = "";
      w.style.columnFill = "";
      return null;
    }
    const cont = h("div.of-oed__cols.of-oed__cols-cont", { style: `column-count:${w.style.columnCount};column-gap:${w.style.columnGap}` });
    cont.append(...kids.slice(j));
    return cont;
  }

  /** Undoes #splitColumns before a new layout: continuation boxes go back into their section's box. */
  #joinColumns() {
    let main = null;
    for (const el of [...this.flow.children]) {
      if (!el.classList.contains("of-oed__cols")) continue;
      if (el.classList.contains("of-oed__cols-cont") && main) {
        main.append(...el.children);
        el.remove();
      } else {
        main = el;
        el.style.height = "";
        el.style.columnFill = "";
      }
    }
  }

  #hf(kind, page, pages) {
    const pg = this.model.page;
    const m = pg.margins;
    const el = h(`div.of-oed__hf.of-oed__${kind}`, { title: kind === "header" ? t("Double-click to edit the header") : t("Double-click to edit the footer"), style: `left:${m.left * PX}px;right:${m.right * PX}px;${kind === "header" ? `top:${m.header * PX}px` : `bottom:${m.footer * PX}px`}` });
    for (const p of M.headerFor(this.model, kind, page)) {
      const pe = this.#renderPara(p);
      for (const f of pe.querySelectorAll(".of-oed__field")) f.textContent = f.dataset.field === "page" ? String(page) : f.dataset.field === "pages" ? String(pages) : f.textContent;
      el.append(pe);
    }
    el.addEventListener("dblclick", () => this.app.run("office.headerFooter", { page }));
    return el;
  }

  setZoom(z) {
    this.view.zoom = Math.max(0.25, Math.min(4, Math.round(z * 100) / 100));
    this.#applyLayout();
  }
  zoomToWidth() {
    const avail = this.el.clientWidth - 48;
    const w = this.view.layout === "web" ? this.pagesEl.offsetWidth : this.model.page.width * PX;
    if (avail > 100 && w > 0) this.setZoom(avail / w);
  }
  setLayout(mode) {
    this.view.layout = mode === "web" ? "web" : "print";
    this.#applyLayout();
  }
  relayout() {
    this.flow.spellcheck = this.app.prefs.officeSpellcheck !== false;
    this.#applyLayout();
  }

  // ------------------------------------------------------------------------------------------ DOM <-> model positions

  paraEl(path) {
    const top = this.flow.querySelector(`[data-bi="${path[0]}"]`);
    if (!top || path.length === 1) return top;
    const td = top.querySelector(`[data-r="${path[1]}"][data-c="${path[2]}"]`);
    return td ? [...td.children].filter((x) => x.dataset.p !== undefined)[path[3]] || null : null;
  }

  pathOf(pEl) {
    if (pEl.dataset.bi !== undefined) return [Number(pEl.dataset.bi)];
    const td = pEl.closest("[data-r]");
    const top = td?.closest("[data-bi]");
    if (!td || !top) return null;
    return [Number(top.dataset.bi), Number(td.dataset.r), Number(td.dataset.c), [...td.children].filter((x) => x.dataset.p !== undefined).indexOf(pEl)];
  }

  /** Model position of a DOM point, or null outside the document. */
  domToPos(node, off) {
    if (!node || !this.flow.contains(node)) return null;
    const base = node.nodeType === 3 ? node.parentNode : node;
    let pEl = base.closest?.("[data-p]");
    if (pEl && !this.flow.contains(pEl)) pEl = null;
    if (!pEl) {
      // a point between blocks or inside a table / separator: use the closest paragraph
      const child = node.childNodes?.[off] || node.childNodes?.[off - 1] || base;
      const el = child.nodeType === 1 ? child : child.parentNode;
      pEl = el.closest?.("[data-p]") || el.querySelector?.("[data-p]");
      if (!pEl) {
        let n = el.closest?.(".of-oed__flow > *") || el;
        while (n && !(n.dataset?.p !== undefined || n.querySelector?.("[data-p]"))) n = n.nextElementSibling;
        pEl = n ? (n.dataset.p !== undefined ? n : n.querySelector("[data-p]")) : this.flow.querySelector("[data-p]");
      }
      const path = pEl && this.pathOf(pEl);
      return path ? { path, offset: 0 } : null;
    }
    const path = this.pathOf(pEl);
    if (!path) return null;
    return { path, offset: this.#offsetIn(pEl, node, off) };
  }

  #offsetIn(pEl, node, off) {
    const lenOf = (n) => {
      if (n.nodeType === 3) return n.data.length;
      if (n.nodeType !== 1) return 0;
      if (atom(n)) return 1;
      if (n.dataset.ph !== undefined) return 0;
      let s = 0;
      for (const c of n.childNodes) s += lenOf(c);
      return s;
    };
    const inAtom = (node.nodeType === 1 ? node : node.parentNode)?.closest?.("[data-obj]");
    if (inAtom && pEl.contains(inAtom) && inAtom !== node) {
      node = inAtom.parentNode;
      off = [...node.childNodes].indexOf(inAtom) + 1;
    }
    let count = 0;
    if (node === pEl) {
      for (let i = 0; i < off && i < pEl.childNodes.length; i++) count += lenOf(pEl.childNodes[i]);
      return count;
    }
    const walk = (n) => {
      if (n === node) {
        if (n.nodeType === 3) count += Math.min(off, n.data.length);
        else for (let i = 0; i < off && i < n.childNodes.length; i++) count += lenOf(n.childNodes[i]);
        return true;
      }
      if (n.nodeType === 3) {
        count += n.data.length;
        return false;
      }
      if (n.nodeType !== 1) return false;
      if (atom(n)) {
        count += 1;
        return false;
      }
      for (const c of n.childNodes) if (walk(c)) return true;
      return false;
    };
    for (const c of pEl.childNodes) if (walk(c)) return count;
    return count;
  }

  /** DOM point for a model position. */
  posToDom(pos) {
    const pEl = this.paraEl(pos.path);
    if (!pEl) return null;
    let left = pos.offset;
    const find = (n) => {
      const kids = n.childNodes;
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i];
        if (c.nodeType === 3) {
          if (left <= c.data.length) return [c, left];
          left -= c.data.length;
        } else if (c.nodeType === 1) {
          if (atom(c)) {
            if (left === 0) return [n, i];
            left -= 1;
            if (left === 0 && !(kids[i + 1]?.nodeType === 3)) return [n, i + 1];
          } else if (c.dataset.ph === undefined) {
            const r = find(c);
            if (r) return r;
          }
        }
      }
      return null;
    };
    return find(pEl) || [pEl, 0];
  }

  setSelection(sel, { scroll = true } = {}) {
    this.sel = this.#clampSel(sel);
    this.#restoreSelection(true, scroll);
    this.#notify("selection");
  }

  #restoreSelection(force = true, scroll = true) {
    const s = document.getSelection();
    if (!s) return;
    const focused = this.flow.contains(document.activeElement) || document.activeElement === this.flow;
    if (!focused && !force) return;
    const a = this.posToDom(this.sel.anchor);
    const f = this.posToDom(this.sel.focus);
    if (!a || !f) return;
    this.ignoreSel = true;
    try {
      if (!focused) this.flow.focus({ preventScroll: true });
      s.setBaseAndExtent(a[0], a[1], f[0], f[1]);
    } catch {
      /* the node went away */
    }
    this.ignoreSel = false;
    if (scroll) {
      const el = (f[0].nodeType === 3 ? f[0].parentElement : f[0])?.closest?.("[data-p]");
      el?.scrollIntoView?.({ block: "nearest" });
    }
    for (const img of this.flow.querySelectorAll(".of-oed__img.is-selected")) img.classList.remove("is-selected");
    const [from, to] = this.range;
    if (M.samePath(from.path, to.path) && to.offset - from.offset === 1) {
      const r = M.sliceRuns(this.currentPara()?.runs || [], from.offset, to.offset)[0];
      if (r?.type === "image") {
        const imgs = [...(this.paraEl(from.path)?.querySelectorAll("img") || [])];
        const before = M.sliceRuns(this.currentPara().runs, 0, from.offset).filter((x) => x.type === "image").length;
        imgs[before]?.classList.add("is-selected");
      }
    }
  }

  #syncFromDom() {
    if (this.ignoreSel) return;
    const s = document.getSelection();
    if (!s || !s.anchorNode || !this.flow.contains(s.anchorNode)) return;
    const a = this.domToPos(s.anchorNode, s.anchorOffset);
    const f = this.domToPos(s.focusNode, s.focusOffset);
    if (!a || !f) return;
    const moved = M.comparePos(a, this.sel.anchor) || M.comparePos(f, this.sel.focus);
    this.sel = { anchor: a, focus: f };
    if (moved && this.pending && !(this.pending.at && M.comparePos(this.pending.at, f) === 0)) this.pending = null;
    this.#notify("selection");
  }

  // ------------------------------------------------------------------------------------------ input

  #wire() {
    this.onSelChange = () => this.#syncFromDom();
    document.addEventListener("selectionchange", this.onSelChange);
    const f = this.flow;
    f.addEventListener("beforeinput", (e) => this.#beforeInput(e));
    f.addEventListener("keydown", (e) => this.#keydown(e));
    f.addEventListener("compositionstart", () => {
      this.composing = true;
      this.#syncFromDom();
      if (!this.collapsed) {
        // replace the selection first so the composition starts in a clean place
        const [a, b] = this.range;
        const r = M.deleteRange(this.model, a, b);
        this.commit(r.doc, { label: "Typing", sel: r.pos, coalesce: "office-typing" });
      }
      this.composePath = this.sel.focus.path;
    });
    f.addEventListener("compositionend", () => {
      this.composing = false;
      this.#syncComposed();
    });
    f.addEventListener("copy", (e) => this.#copy(e, false));
    f.addEventListener("cut", (e) => this.#copy(e, true));
    f.addEventListener("paste", (e) => this.#paste(e));
    f.addEventListener("dragstart", (e) => e.preventDefault());
    f.addEventListener("dragover", (e) => {
      if (e.dataTransfer && [...e.dataTransfer.types].some((t) => t === "Files" || t === "text/plain" || t === "text/html")) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
      }
    });
    f.addEventListener("drop", (e) => this.#drop(e));
    f.addEventListener("click", (e) => {
      const toc = e.target.closest?.(".of-oed__toc-item");
      if (toc) {
        const path = [Number(toc.dataset.target)];
        return this.setSelection({ anchor: { path, offset: 0 }, focus: { path, offset: 0 } });
      }
      const ref = e.target.closest?.(".of-oed__ref");
      if (ref && (e.ctrlKey || e.metaKey)) {
        const target = this.refs?.byId.get(ref.dataset.ref);
        if (target) this.setSelection({ anchor: { path: target.path, offset: 0 }, focus: { path: target.path, offset: 0 } });
        return;
      }
      const a = e.target.closest?.("a.of-oed__link");
      if (a && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        import("../links.js").then((m) => m.openLink(a.getAttribute("href"), { app: this.app }));
      } else if (a) e.preventDefault();
    });
    f.addEventListener("mousedown", (e) => {
      const img = e.target.closest?.(".of-oed__img, .of-oed__tbox, .of-oed__ref");
      if (img && !(img.classList.contains("of-oed__ref") && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        this.#selectAtom(img);
      }
    });
    f.addEventListener("dblclick", (e) => {
      const fn = e.target.closest?.("[data-fn]");
      if (fn) return this.editFootnote(fn.dataset.fn);
      const ref = e.target.closest?.(".of-oed__ref");
      if (ref) {
        this.#selectAtom(ref);
        return this.app.run("office.insertCrossReference");
      }
      const box = e.target.closest?.(".of-oed__tbox");
      if (box) {
        this.#selectAtom(box);
        return this.app.run("office.editTextBox");
      }
      const img = e.target.closest?.(".of-oed__img");
      if (img) this.app.run(img.dataset.chart === undefined ? "office.imageProperties" : "office.editChart");
    });
    f.addEventListener("contextmenu", (e) => {
      if (e.shiftKey) return; // Shift + right-click: the browser's own menu (spelling suggestions)
      e.preventDefault();
      e.stopPropagation();
      const img = e.target.closest?.(".of-oed__img");
      if (img) this.#selectAtom(img);
      else {
        // move the caret to the click unless it lands inside the current selection
        const pos = this.#posFromPoint(e.clientX, e.clientY);
        const [a, b] = this.range;
        if (pos && (this.collapsed || M.comparePos(pos, a) < 0 || M.comparePos(pos, b) > 0)) this.setSelection({ anchor: pos, focus: pos }, { scroll: false });
      }
      this.#notify("contextmenu");
      import("./context-menu.js").then((m) => m.showOfficeContextMenu(this.app, this, e.clientX, e.clientY, e));
    });
    f.addEventListener("focus", () => this.#notify("focus"));
    this.resizeObs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this.view.layout === "web" && this.#applyLayout()) : null;
    window.addEventListener("openfini:fonts", () => this.el.isConnected && this.#applyLayout());
  }

  #selectAtom(el) {
    const pEl = el.closest("[data-p]");
    const path = pEl && this.pathOf(pEl);
    if (!path) return;
    const parent = el.parentNode;
    const idx = [...parent.childNodes].indexOf(el);
    const offset = this.#offsetIn(pEl, parent, idx);
    this.setSelection({ anchor: { path, offset }, focus: { path, offset: offset + 1 } }, { scroll: false });
  }

  #syncComposed() {
    // read back what the input method wrote into the paragraph and apply it to the model
    const path = this.composePath || this.sel.focus.path;
    const pEl = this.paraEl(path);
    const p = M.getBlock(this.model, path);
    if (!pEl || !p || p.type !== "paragraph") return this.render();
    const domText = this.#domText(pEl);
    const modelText = M.paraText(p);
    if (domText === modelText) return;
    let a = 0;
    while (a < domText.length && a < modelText.length && domText[a] === modelText[a]) a++;
    let b = 0;
    while (b < domText.length - a && b < modelText.length - a && domText[domText.length - 1 - b] === modelText[modelText.length - 1 - b]) b++;
    const inserted = domText.slice(a, domText.length - b).replace(/[\n\uFFFC]/g, "");
    let m = this.model;
    const from = { path, offset: a };
    m = M.deleteRange(m, from, { path, offset: modelText.length - b }).doc;
    const marks = this.#trackMarks(this.pending?.marks || M.marksAt(M.getBlock(m, path).runs, a));
    const r = M.insertText(m, from, inserted, marks);
    this.cache.delete(p); // the DOM of the old paragraph was changed by the IME
    this.commit(r.doc, { label: "Typing", sel: r.pos, coalesce: "office-typing" });
  }

  #domText(pEl) {
    let s = "";
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) s += c.data;
        else if (c.nodeType === 1) {
          if (c.dataset.br !== undefined) s += "\n";
          else if (c.dataset.obj !== undefined) s += "\uFFFC";
          else if (c.dataset.ph === undefined) walk(c);
        }
      }
    };
    walk(pEl);
    return s;
  }

  #beforeInput(e) {
    if (this.composing || e.isComposing || e.inputType === "insertCompositionText") return; // applied at compositionend
    this.#syncFromDom();
    const t = e.inputType;
    e.preventDefault();
    switch (t) {
      case "insertText":
        return this.insertText(e.data ?? "");
      case "insertReplacementText": {
        const text = e.dataTransfer?.getData("text/plain") ?? e.data ?? "";
        const r = e.getTargetRanges?.()[0];
        if (r) {
          const a = this.domToPos(r.startContainer, r.startOffset);
          const b = this.domToPos(r.endContainer, r.endOffset);
          if (a && b) this.sel = { anchor: a, focus: b };
        }
        return this.insertText(text, "Replace Word");
      }
      case "insertParagraph":
        return this.splitParagraph();
      case "insertLineBreak":
        return this.insertInline([{ type: "break" }], "Line Break");
      case "deleteContentBackward":
      case "deleteContentForward":
      case "deleteWordBackward":
      case "deleteWordForward":
      case "deleteSoftLineBackward":
      case "deleteSoftLineForward":
      case "deleteHardLineBackward":
      case "deleteHardLineForward":
      case "deleteContent":
      case "deleteByCut":
        return this.deleteBy(t);
      case "historyUndo":
        return this.app.run("edit.undo");
      case "historyRedo":
        return this.app.run("edit.redo");
      case "formatBold":
        return this.toggleMark("b");
      case "formatItalic":
        return this.toggleMark("i");
      case "formatUnderline":
        return this.toggleMark("u");
      case "formatStrikeThrough":
        return this.toggleMark("s");
      case "formatSuperscript":
        return this.toggleMark("va", "super");
      case "formatSubscript":
        return this.toggleMark("va", "sub");
      case "insertFromPaste":
      case "insertFromDrop":
        return; // handled by the paste / drop events
      default:
        return; // anything else would bypass the model
    }
  }

  #keydown(e) {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
    if (e.isComposing || this.composing) return;
    if (e.key === "Tab" && !mod && !e.altKey) {
      e.preventDefault();
      this.#syncFromDom();
      const path = this.sel.focus.path;
      if (path.length === 4) return this.moveCell(e.shiftKey ? -1 : 1);
      if (this.currentPara()?.list) return this.indent(e.shiftKey ? -1 : 1);
      if (e.shiftKey) return;
      return this.insertText("\t");
    }
    if (e.key === "Escape") {
      this.#notify("escape");
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !mod && !e.altKey && !e.shiftKey) {
      this.#syncFromDom();
      const at = this.collapsed ? this.#paragraphGap(e.key === "ArrowUp") : -1;
      if (at >= 0) return e.preventDefault(), this.insertParagraphAt(at);
    }
    if (mod && !e.altKey && e.key === "Enter") {
      e.preventDefault();
      return this.insertPageBreak();
    }
    if ((mod || e.altKey) && !["Control", "Meta", "Alt", "Shift"].includes(e.key)) {
      // app shortcuts (save, open, studio switching, office.* formatting commands); copy/cut/paste/select all stay native
      if (mod && !e.altKey && !e.shiftKey && ["c", "x", "v", "a"].includes(e.key.toLowerCase())) return;
      this.#syncFromDom();
      this.app.handleShortcut?.(e);
    }
  }

  // ------------------------------------------------------------------------------------------ editing operations

  /** Author name of tracked changes, or null when Track changes is off (design.js ▸ trackDelete). */
  trackAuthor() {
    return this.model.trackChanges ? this.app.prefs.collabNick || this.model.meta.author || "Author" : null;
  }

  /** While tracking, a formatting result becomes format and paragraph changes of the current author (track.js ▸ trackDiff). */
  #tracked(next) {
    const author = this.trackAuthor();
    return author ? D.trackDiff(this.model, next, author) : next;
  }

  /** An edit made outside the editor (dialogs), as tracked changes while tracking is on. */
  trackedEdit(next) {
    return this.#tracked(next);
  }

  /** Typed text is an insertion of the current author while tracking, and never inherits a neighbor's revision. */
  #trackMarks(marks) {
    const { ins: _i, del: _d, ...rest } = marks || {};
    const author = this.trackAuthor();
    return author ? { ...rest, ins: author } : rest;
  }

  insertText(text, label = "Typing") {
    if (!text) return;
    let m = this.model;
    let pos = this.sel.focus;
    const author = this.trackAuthor();
    if (!this.collapsed) {
      const [a, b] = this.range;
      ({ doc: m, pos } = author && (M.samePath(a.path, b.path) || M.cellRange(m, a.path, b.path)) ? D.trackDelete(m, a, b, author) : M.deleteRange(m, a, b));
    }
    const p = M.getBlock(m, pos.path);
    if (!p || p.type !== "paragraph") return;
    const marks = this.#trackMarks(this.pending && (!this.pending.at || M.comparePos(this.pending.at, pos) === 0) ? this.pending.marks : M.marksAt(p.runs, pos.offset));
    const r = M.insertText(m, pos, text, marks);
    this.commit(r.doc, { label, sel: r.pos, coalesce: label === "Typing" ? "office-typing" : null });
  }

  insertInline(items, label = "Insert") {
    let m = this.model;
    let pos = this.sel.focus;
    if (!this.collapsed) {
      const [a, b] = this.range;
      ({ doc: m, pos } = M.deleteRange(m, a, b));
    }
    const r = M.insertInline(m, pos, items);
    this.commit(r.doc, { label, sel: r.pos });
  }

  /** Inserts a cross-reference to the paragraph at `path` (it gets a bookmark), replacing the selection. */
  insertReference(path, show) {
    let { doc: m, bm } = R.ensureBookmark(this.model, path);
    let pos = this.sel.focus;
    if (!this.collapsed) ({ doc: m, pos } = M.deleteRange(m, ...this.range));
    const r = M.insertInline(m, pos, [{ type: "field", field: "ref", to: bm, show }]);
    this.commit(r.doc, { label: "Cross-Reference", sel: r.pos });
  }

  /** Inserts a mail merge field at the caret (engine/office/merge.js), replacing the selection. */
  insertMergeField(name) {
    let m = this.model;
    let pos = this.sel.focus;
    if (!this.collapsed) ({ doc: m, pos } = M.deleteRange(m, ...this.range));
    const marks = this.#trackMarks(M.marksAt(M.getBlock(m, pos.path)?.runs || [], pos.offset));
    const r = M.insertText(m, pos, fieldMark(name), marks);
    this.commit(addFields(r.doc, [name]), { label: "Insert Field", sel: r.pos });
  }

  splitParagraph() {
    let m = this.model;
    let pos = this.sel.focus;
    // Enter at the very start of a table that nothing can be written above, like in Word
    if (this.collapsed && pos.path.length === 4 && !pos.offset && pos.path.slice(1).every((v) => !v) && this.model.blocks[pos.path[0] - 1]?.type !== "paragraph") return this.insertParagraphAt(pos.path[0]);
    if (!this.collapsed) {
      const [a, b] = this.range;
      ({ doc: m, pos } = M.deleteRange(m, a, b));
    }
    const author = this.trackAuthor();
    const r = author ? D.trackSplit(m, pos, author) : M.splitParagraph(m, pos);
    this.commit(r.doc, { label: "New Paragraph", sel: r.pos });
  }

  deleteBy(type) {
    const m = this.model;
    const author = this.trackAuthor();
    if (!this.collapsed) {
      const [a, b] = this.range;
      const rect = M.cellRange(m, a.path, b.path);
      const all = rect && m.blocks[rect.ti];
      // Backspace on a whole table removes it, Delete empties its cells (as in Word)
      if (/Backward/.test(type) && all && !author && rect.r1 - rect.r0 + 1 === all.rows.length && rect.c1 - rect.c0 + 1 === all.cols.length) return this.tableOp("deleteTable");
      const r = author ? D.trackDelete(m, a, b, author) : M.deleteRange(m, a, b);
      return this.commit(r.doc, { label: "Delete", sel: r.pos });
    }
    const pos = this.sel.focus;
    const p = M.getBlock(m, pos.path);
    if (!p || p.type !== "paragraph") return;
    const text = M.paraText(p);
    const back = /Backward/.test(type);
    if (back && pos.offset === 0) {
      const r = (author && D.trackJoin(m, pos.path, author, false)) || M.joinBackward(m, pos.path);
      return this.commit(author ? this.#tracked(r.doc) : r.doc, { label: "Delete", sel: r.pos });
    }
    if (!back && pos.offset >= text.length) {
      const r = (author && D.trackJoin(m, pos.path, author, true)) || M.joinForward(m, pos.path);
      return this.commit(author ? this.#tracked(r.doc) : r.doc, { label: "Delete", sel: r.pos });
    }
    let len;
    if (/Word/.test(type)) {
      if (back) len = pos.offset - (/(\S+\s*|\s+)$/u.exec(text.slice(0, pos.offset))?.index ?? 0);
      else len = /^(\s*\S+|\s+)/u.exec(text.slice(pos.offset))?.[0].length || 1;
    } else if (/Line/.test(type)) len = back ? pos.offset : text.length - pos.offset;
    else len = clusterLen(text, pos.offset, back);
    const a = back ? { path: pos.path, offset: pos.offset - len } : pos;
    const b = back ? pos : { path: pos.path, offset: pos.offset + len };
    if (author) {
      // tracked: the text stays, struck through; the caret moves before it (backward) or past it (forward)
      const gone = D.removedLength(p, a.offset, b.offset, author);
      const r = D.trackDelete(m, a, b, author);
      return this.commit(r.doc, { label: "Delete", sel: back ? a : { path: pos.path, offset: b.offset - gone }, coalesce: "office-delete" });
    }
    const r = M.deleteRange(m, a, b);
    this.commit(r.doc, { label: "Delete", sel: r.pos, coalesce: /Word|Line/.test(type) ? null : "office-delete" });
  }

  /** Marks of the selection start (for toolbar state). */
  activeMarks() {
    const [a] = this.range;
    const p = M.getBlock(this.model, a.path);
    if (!p || p.type !== "paragraph") return {};
    const own = this.pending?.marks || (this.collapsed ? M.marksAt(p.runs, a.offset) : M.marksOf(M.sliceRuns(p.runs, a.offset, a.offset + 1).find(M.isText) || {}));
    return { ...M.effectiveRun(this.model, p, {}), ...own, _own: own };
  }

  toggleMark(key, value = true) {
    const [a, b] = this.range;
    if (this.collapsed) {
      const cur = this.pending?.marks || M.marksAt(this.currentPara()?.runs || [], a.offset);
      const next = { ...cur };
      if (next[key] === value) delete next[key];
      else next[key] = value;
      this.pending = { marks: next, at: a };
      this.#notify("selection");
      return;
    }
    let all = true;
    for (const path of M.pathsBetween(this.model, a.path, b.path)) {
      const p = M.getBlock(this.model, path);
      if (p?.type !== "paragraph") continue;
      const [s, e] = M.selectedPart(this.model, a, b, path);
      if (!M.rangeHasMark(p.runs, s, e, key, value === true ? undefined : value) && M.paraLength(p) && s < Math.min(e, M.paraLength(p))) all = false;
    }
    this.commit(this.#tracked(M.formatRange(this.model, a, b, { [key]: all ? null : value })), { label: "Format", sel: this.sel });
  }

  /** Sets marks (null removes) on the selection, or on the next typed text at a caret. */
  setMarks(marks, label = "Format") {
    const [a, b] = this.range;
    if (this.collapsed) {
      const cur = this.pending?.marks || M.marksAt(this.currentPara()?.runs || [], a.offset);
      const next = { ...cur };
      for (const [k, v] of Object.entries(marks)) if (v === null || v === undefined || v === false) delete next[k];
      else next[k] = v;
      this.pending = { marks: next, at: a };
      this.#notify("selection");
      return;
    }
    this.commit(this.#tracked(M.formatRange(this.model, a, b, marks)), { label, sel: this.sel });
  }

  setParagraph(props, label = "Paragraph") {
    const [a, b] = this.range;
    this.commit(this.#tracked(M.setParagraphProps(this.model, a, b, props)), { label, sel: this.sel });
  }
  setStyle(style) {
    const [a, b] = this.range;
    this.commit(this.#tracked(M.setParagraphStyle(this.model, a, b, style)), { label: "Apply Style", sel: this.sel });
  }
  toggleList(kind) {
    const [a, b] = this.range;
    this.commit(this.#tracked(M.toggleList(this.model, a, b, kind)), { label: kind === "bullet" ? "Bullets" : "Numbering", sel: this.sel });
  }
  indent(delta) {
    const [a, b] = this.range;
    this.commit(this.#tracked(M.indentParagraphs(this.model, a, b, delta)), { label: delta > 0 ? "Indent" : "Outdent", sel: this.sel });
  }
  clearFormatting() {
    const [a, b] = this.range;
    this.pending = null;
    if (this.collapsed) {
      const p = this.currentPara();
      return this.commit(this.#tracked(M.clearFormatting(this.model, { path: a.path, offset: 0 }, { path: a.path, offset: M.paraLength(p) })), { label: "Clear Formatting", sel: this.sel });
    }
    this.commit(this.#tracked(M.clearFormatting(this.model, a, b)), { label: "Clear Formatting", sel: this.sel });
  }

  /** Inserts top-level blocks (tables, page breaks, rules) at the caret. */
  insertBlocks(blocks, label) {
    const pos = this.sel.focus;
    if (pos.path.length > 1 && blocks.some((b) => b.type !== "paragraph")) {
      this.app.toast("Tables, page breaks and lines cannot be placed inside a table cell. The caret moved after the table.", "warning", 3500);
      return this.commit(M.insertBlocksAt(this.model, { path: [pos.path[0]], offset: Infinity }, blocks).doc, { label });
    }
    const r = M.insertBlocksAt(this.model, pos, blocks);
    this.commit(r.doc, { label, sel: r.pos });
  }
  insertPageBreak() {
    this.insertBlocks([{ type: "pageBreak" }], "Page Break");
  }
  insertRule() {
    this.insertBlocks([{ type: "rule" }], "Horizontal Line");
  }
  insertTable(rows, cols) {
    const pg = this.model.page;
    const t = M.createTable(rows, cols, pg.width - pg.margins.left - pg.margins.right, { header: rows > 1 });
    const pos = this.sel.focus;
    if (pos.path.length > 1) return this.app.toast("A table cannot be placed inside another table.", "warning");
    const r = M.insertBlocksAt(this.model, pos, [t]);
    // caret into the first cell
    const ti = r.doc.blocks.indexOf(t);
    this.commit(r.doc, { label: "Insert Table", sel: { path: [ti, 0, 0, 0], offset: 0 } });
  }

  /** Inserts image bytes at the caret (scaled to the column width). */
  insertImage(bytes, name = "image", alt = "") {
    const mime = sniffImage(bytes, name);
    if (!mime) return this.app.toast("That file is not a PNG, JPEG, GIF, WebP or SVG image.", "warning");
    if (bytes.length > 40 * 1024 * 1024) return this.app.toast("That image is larger than 40 MB.", "warning");
    const m = { ...this.model, media: { ...this.model.media } };
    const id = addMedia(m, { bytes, mime, name });
    const pg = m.page;
    const { width, height } = fitSize(m.media[id], pg.width - pg.margins.left - pg.margins.right);
    let pos = this.sel.focus;
    let doc = m;
    if (!this.collapsed) {
      const [a, b] = this.range;
      ({ doc, pos } = M.deleteRange(doc, a, b));
    }
    const r = M.insertInline(doc, pos, [{ type: "image", media: id, width, height, ...(alt ? { alt } : {}) }]);
    this.commit(r.doc, { label: "Insert Image", sel: r.pos });
  }

  insertFootnote(text) {
    const id = M.uid("fn");
    const m = { ...this.model, footnotes: { ...this.model.footnotes, [id]: [M.para(text || "")] } };
    const pos = this.collapsed ? this.sel.focus : this.range[1];
    const r = M.insertInline(m, pos, [{ type: "footnote", id }]);
    this.commit(r.doc, { label: "Insert Footnote", sel: r.pos });
  }

  async editFootnote(id) {
    const { promptDialog } = await import("../dialogs.js");
    const cur = (this.model.footnotes[id] || []).map((p) => M.paraText(p)).join("\n");
    const v = await promptDialog({ title: t("Edit footnote"), label: t("Footnote text"), value: cur, ok: "Save" });
    if (v === null) return;
    this.commit({ ...this.model, footnotes: { ...this.model.footnotes, [id]: v.split("\n").map((l) => M.para(l)) } }, { label: "Edit Footnote" });
  }

  setLink(href) {
    const [a, b] = this.range;
    if (this.collapsed) {
      // no selection: insert the address as linked text
      if (!href) return;
      const p = this.currentPara();
      const marks = { ...M.marksAt(p.runs, a.offset), link: href };
      const r = M.insertText(this.model, a, href, marks);
      return this.commit(r.doc, { label: "Insert Link", sel: r.pos });
    }
    this.commit(M.formatRange(this.model, a, b, { link: href || null, u: null }), { label: href ? "Link" : "Remove Link", sel: this.sel });
  }

  /** The link at the caret, or null. */
  linkAt() {
    const [a] = this.range;
    const p = M.getBlock(this.model, a.path);
    return p?.type === "paragraph" ? M.marksAt(p.runs, Math.max(a.offset, this.collapsed ? a.offset : a.offset + 1)).link || null : null;
  }

  // ---- tables

  tableContext() {
    const path = this.sel.focus.path;
    if (path.length !== 4) return null;
    const t = this.model.blocks[path[0]];
    if (t?.type !== "table") return null;
    return { ti: path[0], t, r: path[1], ci: path[2], col: M.cellColumn(t, path[1], path[2]) };
  }

  /** The selected cells of the table at the caret as a grid rectangle (one cell when nothing is selected). */
  tableRect(ctx = this.tableContext()) {
    if (!ctx) return null;
    const [a, b] = this.range;
    const rect = M.cellRange(this.model, a.path, b.path);
    if (rect) return rect;
    const g = M.tableGrid(ctx.t)[ctx.r].find((x) => x?.origin && x.ci === ctx.ci);
    return { ti: ctx.ti, r0: ctx.r, c0: ctx.col, r1: ctx.r + (g?.rowspan || 1) - 1, c1: ctx.col + (g?.colspan || 1) - 1 };
  }

  /** Selects a rectangle of grid slots of the table at block `ti`. */
  selectCells(ti, r0, c0, r1, c1, opts) {
    const t = this.model.blocks[ti];
    const g = M.tableGrid(t);
    const at = (r, c, end) => {
      const x = g[r][c];
      const list = t.rows[x.r].cells[x.ci].blocks;
      const j = end ? list.length - 1 : 0;
      return { path: [ti, x.r, x.ci, j], offset: end ? M.paraLength(list[j]) : 0 };
    };
    this.setSelection({ anchor: at(r0, c0), focus: at(r1, c1, true) }, opts);
  }

  textWidth() {
    const pg = this.model.page;
    return pg.width - pg.margins.left - pg.margins.right;
  }

  tableOp(op, arg) {
    const ctx = this.tableContext();
    if (!ctx) return this.app.toast("Put the caret in a table first.", "warning");
    const { ti, t, r, col } = ctx;
    const rect = this.tableRect(ctx);
    const rows = rect.r1 - rect.r0 + 1;
    const cols = rect.c1 - rect.c0 + 1;
    let next = t;
    let caret = null; // grid slot [r, c] of the caret afterwards
    let label = "Edit Table";
    switch (op) {
      case "rowAbove":
      case "rowBelow": {
        const below = op === "rowBelow";
        next = M.tableInsertRow(t, below ? rect.r1 : rect.r0, below);
        caret = [below ? rect.r1 + 1 : rect.r0, col];
        label = "Insert Row";
        break;
      }
      case "colLeft":
      case "colRight": {
        const right = op === "colRight";
        next = M.tableInsertCol(t, right ? rect.c1 : rect.c0, right, this.textWidth());
        caret = [r, right ? rect.c1 + 1 : rect.c0];
        label = "Insert Column";
        break;
      }
      case "deleteRow":
        for (let k = rows; k && next; k--) next = M.tableDeleteRow(next, rect.r0);
        if (!next) return this.tableOp("deleteTable");
        caret = [Math.min(rect.r0, next.rows.length - 1), col];
        label = "Delete Row";
        break;
      case "deleteCol":
        for (let k = cols; k && next; k--) next = M.tableDeleteCol(next, rect.c0);
        if (!next) return this.tableOp("deleteTable");
        // a table as wide as the page stays as wide
        if (widthOf(t) >= this.textWidth() - 1) next = { ...next, cols: next.cols.map((w) => Math.round((w * widthOf(t) * 100) / widthOf(next)) / 100) };
        caret = [Math.min(r, next.rows.length - 1), Math.min(rect.c0, next.cols.length - 1)];
        label = "Delete Column";
        break;
      case "moveRow":
      case "moveCol": {
        const row = op === "moveRow";
        const [a, b] = row ? [rect.r0, rect.r1] : [rect.c0, rect.c1];
        // the line beside the selected ones moves to their other side
        for (let k = arg < 0 ? a - 1 : b + 1, n = b - a + 1; n && next; n--, k -= arg) next = M.tableMove(next, row ? "row" : "col", k, -arg);
        if (!next) {
          const edge = arg < 0 ? a === 0 : b === (row ? t.rows.length : t.cols.length) - 1;
          return edge ? undefined : this.app.toast(cellsInTheWay(), "warning");
        }
        this.commit(M.replaceTop(this.model, ti, D.tableRestyle(t, next, this.model.theme)), { label: row ? "Move Row" : "Move Column" });
        const d = (v) => v + arg;
        return row ? this.selectCells(ti, d(rect.r0), rect.c0, d(rect.r1), rect.c1) : this.selectCells(ti, rect.r0, d(rect.c0), rect.r1, d(rect.c1));
      }
      case "deleteTable": {
        const blocks = this.model.blocks.slice();
        blocks.splice(ti, 1);
        if (!blocks.length || blocks[Math.min(ti, blocks.length - 1)]?.type !== "paragraph") blocks.splice(ti, 0, M.para(""));
        return this.commit({ ...this.model, blocks }, { label: "Delete Table", sel: { path: [Math.min(ti, blocks.length - 1)], offset: 0 } });
      }
      case "merge":
        if (this.range[0].path[0] !== this.range[1].path[0]) return this.app.toast("Select two or more cells of one table to merge them.", "warning");
        if (rows * cols < 2 || !M.cellRange(this.model, this.range[0].path, this.range[1].path)) return this.app.toast("Select two or more cells (drag across them) to merge.", "warning");
        next = M.tableMerge(t, rect.r0, rect.c0, rect.r1, rect.c1);
        caret = [rect.r0, rect.c0];
        label = "Merge Cells";
        break;
      case "split":
        next = M.tableSplit(t, r, ctx.ci);
        caret = [r, col];
        label = "Split Cell";
        break;
      case "header":
        next = { ...t, rows: t.rows.map((row, k) => (k === 0 ? { ...row, header: !row.header } : row)) };
        break;
      case "shading": {
        const list = t.rows.map((row) => ({ ...row, cells: row.cells.slice() }));
        for (const x of M.cellsIn(this.model, rect)) {
          const { shading: _s, ...cell } = x.cell;
          list[x.r].cells[x.ci] = arg ? { ...cell, shading: arg } : cell;
        }
        next = { ...t, rows: list };
        break;
      }
      case "borders":
        next = { ...t, borders: { ...t.borders, ...arg } };
        break;
      case "colWidths":
        next = { ...t, cols: arg };
        label = "Column Width";
        break;
      case "rowHeight":
        for (let k = rect.r0; k <= rect.r1; k++) next = M.tableRowHeight(next, k, arg);
        label = "Row Height";
        break;
      default:
        return;
    }
    if (caret) next = D.tableRestyle(t, next, this.model.theme);
    const m = M.replaceTop(this.model, ti, next);
    const g = caret && M.tableGrid(next)[caret[0]]?.[caret[1]];
    this.commit(m, { label, sel: g ? { path: [ti, g.r, g.ci, 0], offset: 0 } : this.sel });
  }

  /** A new empty paragraph above (or below) the block at `i`, with the caret in it. */
  insertParagraphAt(i) {
    const blocks = this.model.blocks.slice();
    blocks.splice(i, 0, M.para(""));
    this.commit({ ...this.model, blocks }, { label: "New Paragraph", sel: { path: [i], offset: 0 } });
    this.flow.focus({ preventScroll: true });
  }

  /**
   * Where the arrow keys cannot go: above a table, page break or table of contents that starts the document, and between
   * two such blocks. Returns the block index a new paragraph is needed at, or -1.
   */
  #paragraphGap(up) {
    const { path } = this.sel.focus;
    const at = path[0];
    const inTable = path.length === 4;
    const list = this.model.blocks;
    if (inTable) {
      const t = list[at];
      const g = M.tableGrid(t);
      const x = g[path[1]].find((c) => c?.origin && c.ci === path[2]);
      if (up ? path[1] || path[3] : x.r + x.rowspan < t.rows.length || path[3] < t.rows[path[1]].cells[path[2]].blocks.length - 1) return -1;
    }
    const el = this.paraEl(path);
    const s = document.getSelection();
    if (!el || !s?.rangeCount) return -1;
    // only from the first (last) line of the paragraph
    const range = s.getRangeAt(0).cloneRange();
    range.collapse(up);
    const c = range.getClientRects()[0] || el.getBoundingClientRect();
    const p = el.getBoundingClientRect();
    if (M.paraLength(M.getBlock(this.model, path)) && (up ? c.top - p.top > c.height * 0.8 : p.bottom - c.bottom > c.height * 0.8)) return -1;
    const stop = (b) => b && b.type !== "paragraph" && b.type !== "table";
    if (up) {
      if (inTable) return !at || stop(list[at - 1]) ? at : -1;
      let k = at;
      while (k && stop(list[k - 1])) k--;
      return k < at && k === 0 ? 0 : -1;
    }
    return inTable && (!list[at + 1] || stop(list[at + 1])) ? at + 1 : -1;
  }

  moveCell(dir) {
    const ctx = this.tableContext();
    if (!ctx) return;
    const { ti, t, r, ci } = ctx;
    let nr = r;
    let nc = ci + dir;
    if (nc >= t.rows[r].cells.length) {
      nr++;
      nc = 0;
    } else if (nc < 0) {
      nr--;
      nc = nr >= 0 ? t.rows[nr].cells.length - 1 : 0;
    }
    if (nr >= t.rows.length) return this.tableOp("rowBelow");
    if (nr < 0) return;
    const p = t.rows[nr].cells[nc].blocks[0];
    this.setSelection({ anchor: { path: [ti, nr, nc, 0], offset: 0 }, focus: { path: [ti, nr, nc, 0], offset: M.paraLength(p) } });
  }

  // ---- clipboard

  /** The selection as a small document (paragraphs; table cells are flattened). */
  selectionDoc() {
    const [a, b] = this.range;
    const blocks = [];
    for (const path of M.pathsBetween(this.model, a.path, b.path)) {
      const p = M.getBlock(this.model, path);
      if (p?.type !== "paragraph") continue;
      const [s, e] = M.selectedPart(this.model, a, b, path);
      blocks.push({ ...p, runs: M.sliceRuns(p.runs, s, e) });
    }
    return { ...this.model, blocks: blocks.length ? blocks : [M.para("")] };
  }

  /** Paragraphs as text, with caption numbers and references as they are shown. */
  #fieldText(paras) {
    const x = this.refs;
    const runs = (p) => p.runs.map((r) => (x && r.field === "seq" ? { text: String(x.byRun.get(r) ?? "") } : x && r.field === "ref" ? { text: R.refText(r, x, (t) => this.pageOf(t.path)) } : r));
    return paras.map((p) => M.paraText({ runs: runs(p) }).replace(/\uFFFC/g, "")).join("\n");
  }

  selectedText() {
    return this.#fieldText(this.selectionDoc().blocks);
  }

  async #copy(e, cut) {
    this.#syncFromDom();
    if (this.collapsed) return;
    e.preventDefault();
    let sd = this.selectionDoc();
    const { writeHtml } = await import("../../engine/office/html.js").catch(() => ({}));
    let text = this.#fieldText(sd.blocks);
    const rect = M.cellRange(this.model, ...this.range.map((x) => x.path));
    if (rect) {
      // cells stay cells: as a table for documents, separated by tabs for spreadsheets
      const cut = M.subTable(this.model.blocks[rect.ti], rect);
      text = cut.rows.map((row) => row.cells.map((c) => this.#fieldText(c.blocks).replace(/\s+/g, " ")).join("\t")).join("\n");
      sd = { ...sd, blocks: [cut] };
    }
    const seqs = [...M.paragraphs(sd)].flatMap(({ para: p }) => p.runs.filter((r) => r.field === "seq").map((r) => this.refs?.byRun.get(r)));
    const refText = (r) => (this.refs ? R.refText(r, this.refs, (x) => this.pageOf(x.path)) : "");
    try {
      e.clipboardData?.setData("text/plain", text);
      if (writeHtml) e.clipboardData?.setData("text/html", writeHtml(sd, { fragment: true, seqs, refText }));
    } catch {
      /* clipboard not available */
    }
    if (cut) {
      const [a, b] = this.range;
      const r = M.deleteRange(this.model, a, b);
      this.commit(r.doc, { label: "Cut", sel: r.pos });
    }
  }

  async #paste(e) {
    e.preventDefault();
    this.#syncFromDom();
    const dt = e.clipboardData;
    if (!dt) return;
    const file = [...(dt.files || [])].find((f) => f.type.startsWith("image/"));
    if (file) return this.insertImage(new Uint8Array(await file.arrayBuffer()), file.name || "Pasted image");
    const html = dt.getData("text/html");
    const text = dt.getData("text/plain");
    if (html && !this.plainPaste) return this.pasteHtml(html);
    if (text) {
      const sel = this.sel;
      this.insertText(text.replace(/\r\n?/g, "\n"), "Paste");
      if (!this.plainPaste) this.#offerMarkdown(text, sel);
    }
    this.plainPaste = false;
  }

  /** Pasted text that is clearly Markdown stays as it is; a message offers to turn the marks into formatting. */
  async #offerMarkdown(text, sel) {
    const pasted = this.model;
    const { looksLikeMarkdown, aiDocument } = await import("../../engine/office/ai-text.js");
    if (!looksLikeMarkdown(text) || this.model !== pasted) return;
    this.app.toast(t("The pasted text contains Markdown."), "primary", 9000, {
      label: t("Format it"),
      run: async () => {
        if (this.model !== pasted) return this.app.toast(t("The document has changed since. Undo the paste and paste again."), "warning", 5000);
        await this.app.run("edit.undo");
        this.setSelection(sel);
        this.insertFragment(aiDocument(text), "Paste", { own: true });
      },
    });
  }

  /** Pastes sanitized HTML (formatting, lists, tables and embedded images are kept). */
  async pasteHtml(html) {
    const { readHtml } = await import("../../engine/office/html.js");
    const frag = readHtml(html).doc;
    this.insertFragment(frag, "Paste");
  }

  /** Inserts another document's blocks at the caret. `own`: headings, lists and several paragraphs start on their own line. */
  insertFragment(frag, label = "Insert", { own = false } = {}) {
    let m = { ...this.model, media: { ...this.model.media }, footnotes: { ...this.model.footnotes } };
    // bring media and footnotes along under fresh ids
    const mediaMap = new Map();
    for (const [id, med] of Object.entries(frag.media || {})) mediaMap.set(id, addMedia(m, med, "img"));
    const fnMap = new Map();
    for (const [id, f] of Object.entries(frag.footnotes || {})) {
      const nid = M.uid("fn");
      fnMap.set(id, nid);
      m.footnotes[nid] = f;
    }
    const fixRuns = (runs) => runs.map((r) => (r.type === "image" ? { ...r, media: mediaMap.get(r.media) || r.media } : r.type === "footnote" ? { ...r, id: fnMap.get(r.id) || r.id } : r));
    let blocks = frag.blocks.map((b) => (b.type === "paragraph" ? { ...b, runs: fixRuns(b.runs) } : b.type === "table" ? { ...b, rows: b.rows.map((row) => ({ ...row, cells: row.cells.map((c) => ({ ...c, blocks: c.blocks.map((p) => ({ ...p, runs: fixRuns(p.runs) })) })) })) } : b));
    while (blocks.length > 1 && blocks[blocks.length - 1].type === "paragraph" && !blocks[blocks.length - 1].runs.length) blocks.pop();
    let pos = this.sel.focus;
    if (!this.collapsed) {
      const [a, b] = this.range;
      ({ doc: m, pos } = M.deleteRange(m, a, b));
    }
    ({ doc: m, blocks } = R.pasteMarks(m, blocks));
    const inCell = pos.path.length > 1;
    if (blocks.every((b) => b.type === "paragraph") || inCell) {
      const paras = blocks.flatMap((b) => (b.type === "paragraph" ? [b] : b.type === "table" ? b.rows.flatMap((r) => r.cells.flatMap((c) => c.blocks)) : []));
      const empty = !M.getBlock(m, pos.path).runs.length;
      const special = (q) => (q.style && q.style !== "Normal") || !!q.list;
      const styled = (q) => (empty || (pos.offset === 0 && paras.length > 1)) && special(q); // at the start of a line a heading stays a heading
      if (paras.length === 1 && !styled(paras[0]) && !(own && special(paras[0]))) {
        const r = M.insertInline(m, pos, paras[0].runs);
        // cut text pasted on an empty line brings its bookmark along
        if (empty && paras[0].bm) r.doc = M.setBlock(r.doc, pos.path, { ...M.getBlock(r.doc, pos.path), bm: paras[0].bm });
        return this.commit(r.doc, { label, sel: r.pos });
      }
      // first paragraph joins the caret paragraph, the rest follow with their own style
      const p = M.getBlock(m, pos.path);
      const head = M.sliceRuns(p.runs, 0, pos.offset);
      const tail = M.sliceRuns(p.runs, pos.offset, Infinity);
      const list = paras.map((q, k) => (k === 0 ? { ...(styled(q) ? q : p), runs: M.mergeRuns([...head, ...q.runs]), ...(!p.runs.length && q.bm ? { bm: q.bm } : {}) } : q));
      if (own && !inCell && (paras.length > 1 || special(paras[0]))) {
        if (head.length) list.splice(0, 1, { ...p, runs: head }, paras[0]);
        if (tail.length) {
          const at = pos.path[0];
          m = M.updateContainer(m, pos.path, (l) => [...l.slice(0, at), ...list, { ...p, runs: tail }, ...l.slice(at + 1)]);
          return this.commit(m, { label, sel: { path: [at + list.length - 1], offset: M.paraLength(list.at(-1)) } });
        }
      }
      const last = list[list.length - 1];
      const lastLen = M.paraLength(last);
      list[list.length - 1] = { ...last, runs: M.mergeRuns([...last.runs, ...tail]) };
      const i = pos.path[pos.path.length - 1];
      m = M.updateContainer(m, pos.path, (l) => [...l.slice(0, i), ...list, ...l.slice(i + 1)]);
      return this.commit(m, { label, sel: { path: pos.path.slice(0, -1).concat(i + list.length - 1), offset: lastLen } });
    }
    const r = M.insertBlocksAt(m, pos, blocks);
    this.commit(r.doc, { label, sel: r.pos });
  }

  #posFromPoint(x, y) {
    const caret = document.caretPositionFromPoint?.(x, y) || null;
    const range = caret ? null : document.caretRangeFromPoint?.(x, y);
    const node = caret ? caret.offsetNode : range?.startContainer;
    const off = caret ? caret.offset : range?.startOffset;
    return node ? this.domToPos(node, off) : null;
  }

  async #drop(e) {
    const dt = e.dataTransfer;
    if (!dt) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = this.#posFromPoint(e.clientX, e.clientY);
    if (pos) this.sel = { anchor: pos, focus: pos };
    const files = [...(dt.files || [])];
    for (const f of files) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (sniffImage(bytes, f.name)) this.insertImage(bytes, f.name);
      else if (/\.(docx|odt|rtf|md|markdown|txt|html?)$/i.test(f.name)) {
        const { importOffice } = await import("../../engine/office/index.js");
        try {
          this.insertFragment(importOffice(f.name, bytes).doc, "Insert File");
        } catch (err) {
          this.app.toast(err.message, "danger", 5000);
        }
      } else this.app.toast(t("“{name}” cannot be inserted into a document.", { name: f.name }), "warning");
    }
    if (files.length) return;
    const html = dt.getData("text/html");
    if (html) return this.pasteHtml(html);
    const text = dt.getData("text/plain");
    if (text) this.insertText(text, "Drop Text");
  }

  selectAll() {
    const all = [...M.paragraphs(this.model)];
    const last = all[all.length - 1];
    this.setSelection({ anchor: { path: all[0].path, offset: 0 }, focus: { path: last.path, offset: M.paraLength(last.para) } });
  }

  focus() {
    this.flow.focus({ preventScroll: true });
    this.#restoreSelection(true, false);
  }

  /** Selects a found range and scrolls it into view. */
  reveal(path, from, to) {
    this.setSelection({ anchor: { path, offset: from }, focus: { path, offset: to } });
  }
}
