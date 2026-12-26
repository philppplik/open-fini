// Office Studio workspace: formatting toolbar, outline / styles sidebar, find & replace bar and the page editor.
// Mounted by the Office Suite host (office/host.js) through the Document app (office/document/app.js), one per document.
import { setPanelSlot } from "../panels/slots.js";
import { h } from "../../core/util.js";
import * as M from "../../engine/office/model.js";
import { iconButton } from "../controls.js";
import { t, N_, formatNumber } from "../../i18n/index.js";
import { ribbon } from "../../office/toolkit/ui.js";
import { OfficeEditor } from "./editor.js";
import { THEMES, applyTheme } from "../../engine/office/design.js";

const FONTS = ["Calibri", "Arial", "Helvetica", "Verdana", "Segoe UI", "Inter", "Georgia", "Times New Roman", "Cambria", "Garamond", "Palatino Linotype", "Courier New", "Consolas"];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
const SPACING = () => [["1", t("Single")], ["1.15", "1.15"], ["1.5", t("1.5 lines")], ["2", t("Double")], ["2.5", "2.5"], ["3", t("Triple")]];

N_("Normal"), N_("Title"), N_("Subtitle"), N_("Heading 1"), N_("Heading 2"), N_("Heading 3"), N_("Heading 4"), N_("Heading 5"), N_("Heading 6"), N_("Quote"), N_("Code"), N_("List Paragraph");
/** The name of a style for people: built-in names are translated, names from the file stay. */
const styleName = (m, id) => (M.BUILTIN_STYLE_IDS.includes(id) ? t(m.styles[id].name || id) : m.styles[id].name || id);

/** The word processor's workspace; mounted by the Office Suite host (office/document/app.js ▸ mount). */
export class OfficeWorkspace {
  constructor(app, doc) {
    this.app = app;
    this.doc = doc;
    this.prj = doc.office;
    // validate the stored model once (files from disk, older versions, Vibe edits)
    if (this.prj.model._raw || this.prj.model.version !== M.OFFICE_VERSION || !Array.isArray(this.prj.model.blocks)) this.prj.model = M.normalizeDoc(this.prj.model);
    this.editor = new OfficeEditor(app, doc);
    this.prj.on("change", (info) => {
      this.editor.modelChanged(info);
      this.#refreshPanels();
    });
    this.editor.on((kind) => {
      if (kind === "selection" || kind === "model") this.#scheduleToolbar();
      if (kind === "layout" || kind === "model") app.emit("officestatus");
      if (kind === "escape") this.find.close();
    });
    this.#build();
    this.#refreshPanels();
    import("./table-tools.js").then((m) => m.attachTableTools(this));
  }

  /** Shows a comment: selects its text (ui/collab/comments-host.js ▸ reveal). */
  revealAnchor(a) {
    if (a?.kind !== "text") return;
    let path;
    try {
      path = JSON.parse(a.path);
    } catch {
      return;
    }
    const p = M.getBlock(this.prj.model, path);
    if (!p?.runs) return;
    const max = M.paraLength(p);
    const at = (offset) => ({ path, offset: Math.min(offset || 0, max) });
    this.editor.setSelection({ anchor: at(a.from), focus: at(a.to ?? a.from) });
    const pt = this.editor.posToDom(at(a.from));
    (pt?.[0].nodeType === 1 ? pt[0] : pt?.[0].parentElement)?.scrollIntoView({ block: "center" });
  }

  activate() {
    setPanelSlot(this.app, "doc-outline", { el: this.outlinePanel, show: () => this.#refreshPanels() });
    setPanelSlot(this.app, "doc-styles", { el: this.stylesPanel, show: () => this.#refreshPanels() });
    this.editor.relayout();
    this.#refreshPanels();
    this.#updateToolbar();
    this.app.emit("officestatus");
    this.app.emit("contextbar");
    requestAnimationFrame(() => this.editor.el.isConnected && !document.querySelector("sl-dialog[open]") && this.editor.focus());
  }
  deactivate() {}

  statusText() {
    const s = M.stats(this.prj.model);
    const pages = this.editor.pages;
    const parts = [t("{n, plural, one {# page} other {# pages}}", { n: pages }), t("{n, plural, one {# word} other {# words}}", { n: s.words })];
    if (!this.editor.collapsed) parts.push(t("{n} selected", { n: formatNumber((this.editor.selectedText().match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length) }));
    parts.push(t("{n, plural, one {# character} other {# characters}}", { n: s.chars }), this.prj.view.layout === "web" ? t("Web layout") : t("Print layout"), `${Math.round((this.prj.view.zoom || 1) * 100)}%`);
    return parts.join(" · ");
  }

  // ------------------------------------------------------------------------------------------ layout

  #build() {
    const ed = this.editor;
    const keep = (b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret in the document
      return b;
    };
    const btn = (icon, label, run, shortcut) => keep(iconButton({ icon, label, shortcut, onClick: () => { run(); ed.focus(); } }));
    const glyph = (text, label, run, shortcut, cls = "") => {
      const b = keep(h("button.of-ibtn.of-otb__glyph", { type: "button", "aria-label": label, "data-tip": label, "data-shortcut": shortcut, class: cls }, text));
      b.addEventListener("click", () => {
        run();
        ed.focus();
      });
      return b;
    };
    const select = (label, options, onChange, cls = "") => {
      const s = h("select.of-otb__select", { "aria-label": label, "data-tip": label, class: cls }, options.map(([v, text]) => h("option", { value: v }, t(text))));
      s.addEventListener("change", () => {
        onChange(s.value);
        ed.focus();
      });
      return s;
    };

    this.styleSel = select(t("Paragraph style"), [], (v) => ed.setStyle(v), "of-otb__style");
    this.fontSel = h("input.of-otb__font", { "aria-label": t("Font"), "data-tip": t("Font"), list: "of-office-fonts", spellcheck: "false" });
    this.fontSel.addEventListener("change", () => {
      const v = this.fontSel.value.trim();
      if (v) ed.setMarks({ font: v }, "Font");
      ed.focus();
    });
    this.fontSel.addEventListener("keydown", (e) => e.key === "Enter" && this.fontSel.dispatchEvent(new Event("change")));
    const fontList = h("datalist", { id: "of-office-fonts" }, FONTS.map((f) => h("option", { value: f })));
    this.sizeSel = h("input.of-otb__size", { "aria-label": t("Font size (points)"), "data-tip": t("Font size (points)"), list: "of-office-sizes", inputmode: "decimal" });
    this.sizeSel.addEventListener("change", () => {
      const v = parseFloat(this.sizeSel.value);
      if (v > 0 && v < 1639) ed.setMarks({ size: Math.round(v * 2) / 2 }, "Font Size");
      ed.focus();
    });
    this.sizeSel.addEventListener("keydown", (e) => e.key === "Enter" && this.sizeSel.dispatchEvent(new Event("change")));
    const sizeList = h("datalist", { id: "of-office-sizes" }, SIZES.map((s) => h("option", { value: String(s) })));

    this.b = glyph("B", t("Bold"), () => ed.toggleMark("b"), "Mod+B", "is-bold");
    this.i = glyph("I", t("Italic"), () => ed.toggleMark("i"), "Mod+I", "is-italic");
    this.u = glyph("U", t("Underline"), () => ed.toggleMark("u"), "Mod+U", "is-underline");
    this.s = glyph("S", t("Strikethrough"), () => ed.toggleMark("s"), "Mod+Shift+X", "is-strike");
    this.sup = glyph("x²", t("Superscript"), () => ed.toggleMark("va", "super"), "Mod+.");
    this.sub = glyph("x₂", t("Subscript"), () => ed.toggleMark("va", "sub"), "Mod+,");
    const colorIn = (label, onPick, swatch) => {
      const input = h("input", { type: "color", value: swatch, "aria-label": label, class: "of-otb__colorin" });
      const bar = h("span.of-otb__swatch", { style: `background:${swatch}` });
      const wrap = h("label.of-ibtn.of-otb__color", { "data-tip": label }, h("span.of-otb__colorglyph", label === t("Text color") ? "A" : "ab"), bar, input);
      input.addEventListener("input", () => (bar.style.background = input.value));
      input.addEventListener("change", () => {
        onPick(input.value);
        ed.focus();
      });
      return wrap;
    };
    const color = colorIn(t("Text color"), (v) => ed.setMarks({ color: v }, "Text Color"), "#c00000");
    const hl = colorIn(t("Highlight color"), (v) => ed.setMarks({ highlight: v }, "Highlight"), "#ffff00");
    this.align = {
      left: btn("text-left", t("Align left"), () => ed.setParagraph({ align: "left" }), t("Mod+L")),
      center: btn("text-center", t("Center"), () => ed.setParagraph({ align: "center" }), t("Mod+E")),
      right: btn("text-right", t("Align right"), () => ed.setParagraph({ align: "right" }), t("Mod+R")),
      justify: btn("justify", t("Justify"), () => ed.setParagraph({ align: "justify" }), t("Mod+J")),
    };
    this.bul = btn("list-ul", t("Bulleted list"), () => ed.toggleList("bullet"), t("Mod+Shift+L"));
    this.num = btn("list-ol", t("Numbered list"), () => ed.toggleList("number"), t("Mod+Shift+N"));
    const out = glyph("⇤", t("Decrease indent"), () => ed.indent(-1), "Shift+Tab");
    const inn = glyph("⇥", t("Increase indent"), () => ed.indent(1), "Tab");
    this.spacing = select(t("Line spacing"), SPACING(), (v) => ed.setParagraph({ lineHeight: Number(v) }, "Line Spacing"));
    const clear = btn("eraser", t("Clear formatting"), () => ed.clearFormatting(), t("Mod+Space"));
    const link = btn("link-45deg", t("Link…"), () => this.app.run("office.insertLink"), t("Mod+K"));
    const img = btn("image", t("Insert image…"), () => this.app.run("office.insertImage"));
    const table = keep(iconButton({ icon: "table", label: "Insert table", onClick: (e, b) => import("./dialogs.js").then((m) => m.tablePicker(this.app, b, (r, c) => ed.insertTable(r, c))) }));
    const pb = glyph("⤓", t("Page break"), () => ed.insertPageBreak(), "Mod+Enter");
    const fn = glyph("¹", t("Footnote…"), () => this.app.run("office.insertFootnote"));
    const design = btn("palette", t("Design: themes and style sets"), () => this.app.run("office.design"));
    this.themeSel = select(t("Theme"), [["", t("Theme…")], ...THEMES.map((th) => [th.id, th.label]), ["custom", t("Custom")]], (v) => {
      if (v && v !== "custom") ed.commit(applyTheme(this.prj.model, v), { label: "Theme", sel: ed.sel });
      else if (v === "custom") this.app.run("office.design");
    });
    this.trackBtn = btn("pencil-square", t("Track changes"), () => this.app.run("office.trackChanges"));
    this.layoutBtn = h("div.of-otb__seg", { role: "group", "aria-label": t("Layout") },
      (this.printBtn = keep(h("button.of-otb__segbtn", { type: "button", "aria-pressed": "true", onclick: () => this.app.run("office.printLayout") }, t("office.printTab", "Print")))),
      (this.webBtn = keep(h("button.of-otb__segbtn", { type: "button", "aria-pressed": "false", onclick: () => this.app.run("office.webLayout") }, t("Web")))));
    this.zoomSel = select(t("Zoom"), [["0.5", "50%"], ["0.75", "75%"], ["1", "100%"], ["1.25", "125%"], ["1.5", "150%"], ["2", "200%"], ["width", t("Page width")]], (v) => (v === "width" ? ed.zoomToWidth() : ed.setZoom(Number(v))));
    const sideBtn = btn("layout-sidebar-inset", t("Show / hide outline and styles"), () => this.toggleSidebar());
    const findBtn = btn("search", t("Find and replace"), () => this.find.open(false), t("Mod+F"));
    this.tableBtn = table;
    // like the other Office apps: one row, and what does not fit is behind "…" (the last groups first)
    this.toolbar = ribbon([
      { id: "text", label: "Font", items: [sideBtn, this.styleSel, this.fontSel, fontList, this.sizeSel, sizeList] },
      { id: "marks", label: "Character", items: [this.b, this.i, this.u, this.s, this.sup, this.sub, color, hl] },
      { id: "align", label: "Alignment", items: Object.values(this.align) },
      { id: "para", label: "Paragraph", items: [this.bul, this.num, out, inn, this.spacing, clear] },
      { id: "insert", label: "Insert", items: [link, img, table, pb, fn] },
      { id: "view", label: "View", items: [findBtn, this.layoutBtn, this.zoomSel] },
      { id: "design", label: "Design", items: [design, this.themeSel, this.trackBtn] },
    ]);
    this.toolbar.classList.add("of-otb");
    this.toolbar.setAttribute("aria-label", t("Formatting"));

    // sidebar
    this.outlineList = h("ol.of-oside__outline", { "aria-label": t("Document outline") });
    this.stylesList = h("ul.of-oside__styles", { "aria-label": t("Styles") });
    // Outline and Styles are separate dockable panels (doc-outline, doc-styles; docs/workspaces.md)
    this.outlinePanel = h("div.of-oside__panel", { "aria-label": t("Outline") }, this.outlineList);
    const newStyle = h("button.of-btn.of-btn--default", { type: "button", onclick: () => import("./dialogs.js").then((m) => m.styleDialog(this.app, this, null)) }, t("New style…"));
    const updStyle = h("button.of-btn.of-btn--default", { type: "button", onclick: () => this.app.run("office.updateStyle") }, t("Update from selection"));
    this.stylesPanel = h("div.of-oside__panel", { "aria-label": t("Styles") }, this.stylesList, h("div.of-oside__actions", newStyle, updStyle));

    this.find = createFindBar(this);
    this.scroller = h("div.of-office__scroll", this.editor.el);
    this.scroller.addEventListener("mousedown", (e) => {
      // clicks on the gray area beside the pages put the caret at the end
      if (e.target === this.scroller || e.target === this.editor.el) {
        e.preventDefault();
        const last = [...M.paragraphs(this.prj.model)].pop();
        this.editor.setSelection({ anchor: { path: last.path, offset: M.paraLength(last.para) }, focus: { path: last.path, offset: M.paraLength(last.para) } });
      }
    });
    this.main = h("div.of-office__main", this.find.el, this.scroller);
    this.el = h("div.of-office", this.toolbar, h("div.of-office__body", this.main));
  }

  /** Collapses or expands the left dock (the outline and styles panels) to its icon strip. */
  toggleSidebar(force) {
    this.app.dock?.toggleRegion("left", force === undefined ? undefined : !force);
  }

  /** Brings the "outline" or "styles" panel to the front, opening it if needed. */
  showPanel(id) {
    this.prj.view.panel = id;
    this.app.dock?.reveal(id === "styles" ? "doc-styles" : "doc-outline");
  }

  #refreshPanels() {
    const m = this.prj.model;
    // outline
    const items = M.outline(m);
    this.outlineList.replaceChildren(
      ...(items.length
        ? items.map((o) => h("li", { style: `--lvl:${o.level - 1}` }, h("button.of-oside__item", { type: "button", onclick: () => this.editor.setSelection({ anchor: { path: o.path, offset: 0 }, focus: { path: o.path, offset: 0 } }) }, o.text)))
        : [h("li.of-oside__empty", t("Headings appear here. Use the style list (Heading 1, Heading 2 …) to structure the document."))]),
    );
    // styles
    const ids = Object.keys(m.styles).filter((id) => m.styles[id].type !== "character");
    const ordered = [...M.BUILTIN_STYLE_IDS.filter((id) => ids.includes(id)), ...ids.filter((id) => !M.BUILTIN_STYLE_IDS.includes(id)).sort()];
    this.stylesList.replaceChildren(
      ...ordered.map((id) => {
        const st = M.resolveStyle(m, id);
        const sample = h("span.of-oside__sample", { style: `font-weight:${st.run.b ? 700 : 400};font-style:${st.run.i ? "italic" : "normal"}` }, styleName(m, id));
        const apply = h("button.of-oside__item", { type: "button", "data-tip": t("Apply {name}", { name: styleName(m, id) }), onclick: () => (this.editor.setStyle(id), this.editor.focus()) }, sample, h("small", `${st.run.size || 11} pt`));
        const edit = iconButton({ icon: "pencil", label: t("Modify {name}…", { name: styleName(m, id) }), onClick: () => import("./dialogs.js").then((d) => d.styleDialog(this.app, this, id)) });
        return h("li.of-oside__style", apply, edit);
      }),
    );
    // style select
    const cur = this.styleSel.value;
    this.styleSel.replaceChildren(...ordered.map((id) => h("option", { value: id }, styleName(m, id))));
    this.styleSel.value = cur;
    this.#updateToolbar();
  }

  #scheduleToolbar() {
    if (this.tbTimer) return;
    this.tbTimer = requestAnimationFrame(() => {
      this.tbTimer = 0;
      this.#updateToolbar();
      this.app.emit("officestatus");
    });
  }

  #updateToolbar() {
    const ed = this.editor;
    const p = ed.currentPara();
    if (!p) return;
    const marks = ed.activeMarks();
    const set = (b, on) => {
      b.classList.toggle("active", !!on);
      b.setAttribute("aria-pressed", String(!!on));
    };
    set(this.b, marks.b);
    set(this.i, marks.i);
    set(this.u, marks.u);
    set(this.s, marks.s);
    set(this.sup, marks.va === "super");
    set(this.sub, marks.va === "sub");
    const pp = M.effectivePara(this.prj.model, p);
    for (const [k, b] of Object.entries(this.align)) set(b, (pp.align || "left") === k);
    set(this.bul, p.list?.kind === "bullet");
    set(this.num, p.list?.kind === "number");
    set(this.trackBtn, this.prj.model.trackChanges);
    this.themeSel.value = this.prj.model.theme?.id || "";
    if (document.activeElement !== this.fontSel) this.fontSel.value = marks.font || "";
    if (document.activeElement !== this.sizeSel) this.sizeSel.value = marks.size ? String(marks.size) : "";
    this.styleSel.value = p.style || "Normal";
    const lh = pp.lineHeight || 1.15;
    this.spacing.value = SPACING().find(([v]) => Math.abs(Number(v) - lh) < 0.01)?.[0] || "";
    const web = this.prj.view.layout === "web";
    this.printBtn.setAttribute("aria-pressed", String(!web));
    this.webBtn.setAttribute("aria-pressed", String(web));
    const z = String(this.prj.view.zoom || 1);
    this.zoomSel.value = [...this.zoomSel.options].some((o) => o.value === z) ? z : "";
  }

  refreshToolbar() {
    this.#updateToolbar();
    this.app.emit("officestatus");
  }
}

// -------------------------------------------------------------------------------------------- find & replace

function createFindBar(ws) {
  const ed = ws.editor;
  const q = h("input.of-ofind__q", { type: "search", "aria-label": t("Find"), placeholder: t("Find"), spellcheck: "false" });
  const r = h("input.of-ofind__r", { type: "text", "aria-label": t("Replace with"), placeholder: t("Replace with"), spellcheck: "false" });
  const cs = h("input", { type: "checkbox", "aria-label": t("Match case") });
  const ww = h("input", { type: "checkbox", "aria-label": t("Whole words") });
  const rx = h("input", { type: "checkbox", "aria-label": t("Regular expression") });
  const count = h("span.of-ofind__count", { role: "status", "aria-live": "polite" });
  let matches = [];
  let idx = -1;
  const opts = () => ({ caseSensitive: cs.checked, wholeWord: ww.checked, regex: rx.checked });
  const search = () => {
    matches = M.findMatches(ws.prj.model, q.value, opts());
    if (rx.checked && q.value) {
      try {
        new RegExp(q.value, "u");
      } catch {
        count.textContent = t("Invalid expression");
        return;
      }
    }
    if (idx >= matches.length) idx = matches.length - 1;
    count.textContent = q.value ? (matches.length ? t("{n} of {total}", { n: Math.max(0, idx) + 1, total: matches.length }) : t("No results")) : "";
  };
  const go = (dir) => {
    search();
    if (!matches.length) return;
    const caret = ed.range[1];
    if (idx < 0) {
      idx = matches.findIndex((m) => M.comparePos({ path: m.path, offset: m.from }, caret) >= 0);
      if (idx < 0) idx = 0;
      if (dir < 0) idx = (idx - 1 + matches.length) % matches.length;
    } else idx = (idx + dir + matches.length) % matches.length;
    const m = matches[idx];
    ed.setSelection({ anchor: { path: m.path, offset: m.from }, focus: { path: m.path, offset: m.to } });
    count.textContent = t("{n} of {total}", { n: idx + 1, total: matches.length });
    q.focus();
  };
  const replaceOne = () => {
    search();
    const [a, b] = ed.range;
    const cur = matches.find((m) => M.samePath(m.path, a.path) && m.from === a.offset && M.samePath(m.path, b.path) && m.to === b.offset);
    if (!cur) return go(1);
    const next = M.replaceMatches(ws.prj.model, [cur], r.value, { query: q.value, ...opts() });
    ed.commit(next, { label: "Replace", sel: { path: cur.path, offset: cur.from } });
    idx = -1;
    go(1);
  };
  const replaceAll = () => {
    search();
    if (!matches.length) return;
    const n = matches.length;
    ed.commit(M.replaceMatches(ws.prj.model, matches, r.value, { query: q.value, ...opts() }), { label: "Replace All" });
    ws.app.toast(t("{n, plural, one {# occurrence replaced.} other {# occurrences replaced.}}", { n }), "success", 1800);
    idx = -1;
    search();
  };
  q.addEventListener("input", () => {
    idx = -1;
    search();
  });
  q.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    }
    if (e.key === "Escape") close();
  });
  r.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      replaceOne();
    }
    if (e.key === "Escape") close();
  });
  for (const c of [cs, ww, rx]) c.addEventListener("change", () => ((idx = -1), search()));
  const opt = (input, label) => h("label.of-ofind__opt", input, label);
  const btn = (label, fn, icon) => iconButton({ icon, label, onClick: fn });
  const replaceRow = h("div.of-ofind__row.of-ofind__replace", r, h("button.of-btn.of-btn--default", { type: "button", onclick: replaceOne }, t("Replace")), h("button.of-btn.of-btn--default", { type: "button", onclick: replaceAll }, t("Replace all")));
  const el = h("div.of-ofind", { role: "search", "aria-label": t("Find and replace"), hidden: true },
    h("div.of-ofind__row", q, count, btn(t("Previous match (Shift+Enter)"), () => go(-1), "chevron-up"), btn(t("Next match (Enter)"), () => go(1), "chevron-down"), opt(cs, "Aa"), opt(ww, t("Whole words")), opt(rx, ".*"), btn(t("Close (Esc)"), () => close(), "x-lg")),
    replaceRow);
  function close() {
    el.hidden = true;
    ed.focus();
  }
  return {
    el,
    open(replace) {
      el.hidden = false;
      replaceRow.hidden = !replace;
      const s = ed.collapsed ? "" : ed.selectedText();
      if (s && !s.includes("\n") && s.length < 200) q.value = s;
      idx = -1;
      search();
      q.focus();
      q.select();
    },
    close,
  };
}
