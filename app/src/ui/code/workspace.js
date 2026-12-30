// The Code studio workspace of one document: file explorer, code editor, live preview with a visual designer,
// outline, element palette, search, assets and the console. This module owns the state that the parts share
// (selected element, style target, undo of visual operations) and every operation that changes the project.
import { contentRestored } from "../../core/security.js";
import { Emitter, h, empty, debounce, frameScheduler } from "../../core/util.js";
import { ensureWeb } from "../../core/web.js";
import * as E from "../../engine/web/index.js";
import { t } from "../../i18n/index.js";
import { createModel } from "./model.js";
import { CodeEditors } from "./editor.js";
import { PreviewPane } from "./preview.js";
import { createExplorer } from "./explorer.js";
import { createOutline } from "./outline.js";
import { createElementsPanel } from "./elements-panel.js";
import { createSearchPanel } from "./search.js";
import { createAssetsPanel } from "./assets.js";
import { createBottomPanel } from "./bottom.js";
import { createToolbar } from "./toolbar.js";
import { createStart } from "./start.js";
import { showContextMenu } from "../menus.js";
import { openContextMenu } from "../context-menu/index.js";
import { promptDialog, confirmDialog } from "../dialogs.js";
import { setPanelSlot } from "../panels/slots.js";
import { openCommandPalette } from "./palette.js";
import { updateReferences } from "./refs.js";
import { importInto } from "./import.js";
import { gitServiceFor } from "./git-service.js";
import { gitGutter, refreshGutter } from "./git-gutter.js";
import { embedDropHandlers } from "./embed-ui.js";
import { syncHighlight, SyncController } from "./sync.js";
import { ElementTrail } from "./element-trail.js";
import { platform } from "../../platform/index.js";
import { DocPreview, docKind } from "./docpreview.js";
import { createDocTools } from "./doctools.js";
import { previewPageFor } from "./page-routing.js";
import { sourceRangeFor } from "../../engine/web/text-map.js";
import { localSources } from "../open-folder.js";
import { createProtoLink } from "./proto-link.js";

const workspaces = new WeakMap();

/** The workspace of a document (created on first use; shows the start screen until the document has a project). */
export function workspaceFor(app, doc) {
  let ws = workspaces.get(doc);
  if (!ws) {
    ws = new CodeWorkspace(app, doc);
    workspaces.set(doc, ws);
  }
  return ws;
}
export function disposeWorkspace(doc) {
  const ws = workspaces.get(doc);
  ws?.dispose();
  workspaces.delete(doc);
}

const CONTAINER_TAGS = new Set(["div", "section", "header", "footer", "main", "nav", "article", "aside", "ul", "ol", "form", "body", "figure", "details", "fieldset", "dl", "blockquote", "li", "td", "th", "label", "button", "a", "span"]);
export const SIDE_PANELS = { explorer: "code-explorer", add: "code-add", outline: "code-navigator", search: "code-search", git: "code-git", assets: "code-assets", libs: "code-libs" };
const ALL_CODE_PANELS = [...Object.values(SIDE_PANELS), "code-problems", "code-console", "code-terminal"];

/** Undo of one changed file: puts `other` (null: no file) in its place and keeps what was there for the way back. */
function swap(web, path, other) {
  const turn = () => {
    const f = web.get(path);
    const now = f && { ...f };
    if (!other) web.remove(path);
    else if (!now) web.create(path, other.eol === "crlf" ? other.text.replace(/\n/g, "\r\n") : (other.text ?? other.bytes), { mime: other.mime });
    else if (typeof other.text === "string") web.setText(path, other.text, "api");
    else web.put(path, other.bytes);
    other = now;
  };
  return { undo: turn, redo: turn };
}

export class CodeWorkspace extends Emitter {
  constructor(app, doc) {
    super();
    this.app = app;
    this.doc = doc;
    this.web = doc.web;
    this.selection = null; // { file, id, path }
    this.hoverId = null;
    this.view = "split";
    this.sideTab = "explorer";
    this.consoleLines = [];
    this.opStack = []; // visual and file operations: [{ undo, redo }, …] in the order they happened (see step)
    this.redoStack = [];
    this.clip = null;
    this.styleSelector = null; // chosen selector in the style panel (".hero") or "" for inline
    this.main = h("div.of-codemain");
    this.toolbar = h("div.of-codebar");
    this.built = false;
    if (this.web) this.#build();
    else this.#buildStart();
  }

  // ------------------------------------------------------------ construction

  #buildStart() {
    empty(this.main);
    empty(this.toolbar);
    this.startPane = { el: h("div.of-side__pane", h("div.of-side__head", h("span.of-side__title", t("Code studio"))), h("div.of-empty", t("No website project in this document yet."))) };
    this.main.append(createStart(this));
    this.toolbar.append(h("span.of-codebar__hint", t("Website projects live inside your document next to the design.")));
    this.emit("built");
  }

  /** Creates the project in this document from { path: text } files and builds the workbench. */
  createProject(files, { name } = {}) {
    ensureWeb(this.doc, files);
    this.web = this.doc.web;
    this.doc.saved = false;
    if (name && /^untitled/i.test(this.doc.name)) this.doc.name = name;
    this.#build();
    this.app.emit("docchange", {});
    this.app.emit("contextbar");
    const entry = this.web.entry;
    this.editors.openFile(entry);
    this.preview.showPage(entry);
    this.app.emit("codeui", this);
  }

  #build() {
    const web = this.web;
    this.built = true;
    this.model = createModel(web);
    this.view = web.settings.view || "split";
    this.editors = new CodeEditors({ app: this.app, web, model: this.model, keys: this.#editorKeys() });
    // Source Control: the service is cheap; the engine and the panel load when a repository exists or the pane opens
    this.editors.onApply = (path) => this.#op && !this.#added.has(path) && this.#op.push(this.#textEdit(path));
    this.git = gitServiceFor(this.app, web);
    this.protoLink = createProtoLink(this); // linked Proto designs: region badges, Explorer states, Open in Proto
    this.editors.extraExtensions = (path) => [gitGutter(path, (p) => this.git.baseText(p)), syncHighlight, this.protoLink.marks];
    const drop = embedDropHandlers(this); // Explorer files dropped into the editor are embedded (embed-ui.js)
    this.editors.onDragOver = drop.dragover;
    this.editors.onDrop = drop.drop;
    this.git.on("change", () => this.editors.view?.dispatch({ effects: refreshGutter.of(null) }));
    if (this.git.exists) this.git.refresh();
    const gitEl = h("div.of-side__pane.of-gitpane");
    let gitMounted = false;
    this.gitPane = { el: gitEl, show: () => !gitMounted && ((gitMounted = true), import("./git-panel.js").then((m) => m.mountGit(this, gitEl))) };
    this.trail = new ElementTrail(this); // first listener after the editors: element numbers follow every edit
    this.preview = new PreviewPane(this);
    this.sync = new SyncController(this); // selection/hover/CSS-rule sync + breadcrumb bar (ui/code/sync.js)
    // Markdown / LaTeX / BibTeX files get a document preview instead of the canvas (docpreview.js)
    this.docPreview = new DocPreview(this);
    if (localSources.has(web)) this.local(); // a folder opened from disk: watch it for changes
    const libsEl = h("div.of-side__pane.of-libspane");
    let libsMounted = false;
    this.libsPane = { el: libsEl, show: () => !libsMounted && ((libsMounted = true), import("./libraries-ui.js").then((m) => m.mountLibraries(this, libsEl))) };
    if (web.settings.kind === "site" && this.doc.source?.kind === "text") import("./linked-files.js").then((m) => m.linkFiles(this)).catch((err) => console.warn("OpenFini: linked files", err));
    if (web.disk) import("./disk-folder.js").then((m) => m.mountDisk(this));
    this.explorer = createExplorer(this);
    this.outline = createOutline(this);
    this.elementsPanel = createElementsPanel(this);
    this.searchPanel = createSearchPanel(this);
    this.assetsPanel = createAssetsPanel(this);
    this.bottom = createBottomPanel(this);
    this.toolbarApi = createToolbar(this);

    // ---- sidebar and bottom panes: separate dockable panels (docs/workspaces.md), published through panel slots
    this.panes = { explorer: this.explorer, add: this.elementsPanel, outline: this.outline, search: this.searchPanel, git: this.gitPane, assets: this.assetsPanel, libs: this.libsPane };

    // ---- workbench: editor | preview, bottom panel
    this.splitEl = h(
      "div.of-split",
      h("div.of-split__code", this.editors.el),
      h("div.of-split__bar", { role: "separator", tabIndex: 0, "aria-orientation": "vertical", title: t("Drag to resize, double-click to reset, arrow keys to adjust"), "aria-label": t("Resize code and preview"), "aria-valuemin": "10", "aria-valuemax": "90" }),
      h("div.of-split__preview", this.preview.el, this.docPreview.el),
    );
    this.#wireSplitter();
    empty(this.main);
    this.main.append(this.splitEl);
    empty(this.toolbar);
    this.toolbar.append(this.toolbarApi.el);
    this.setView(this.view, { silent: true });

    // ---- reactions
    this.web.on("text", () => this.#onText());
    // Markdown sites (content/ + layouts/): regenerate the HTML pages when a source file changes
    this.web.on("text", ({ path, origin }) => origin !== "api" && /^(content|layouts)\/|^site\.json$/.test(path) && import("./mdsite.js").then((m) => m.scheduleBuild(this)));
    this.web.on("tree", () => this.#onText());
    this.editors.on("cursor", (c) => this.#onCursor(c));
    this.on("cursor", () => this.app.emit("codestatus"));
    this.preview.on("breakpoint", () => this.app.emit("codestatus"));
    this.preview.on("viewport", () => this.app.emit("codestatus"));
    this.editors.on("active", (path) => {
      this.#syncDocMode();
      this.#followActive(path);
      this.emit("active");
    });
    createDocTools(this);
    this.model.web.on("tree", () => this.emit("files"));
    this.preview.on("swap", () => this.emit("swap"));

    this.editors.restore();
    if (!this.editors.active) {
      const entry = web.entry;
      if (web.has(entry)) this.editors.openFile(entry);
    }
    this.preview.rebuild();
    this.preview.layout();
    this.#syncDocMode();
    this.preview.on("built", () => this.problemsSoon());
    this.problemsSoon();
    this.emit("built");
  }

  /** Shows the document preview (Markdown, LaTeX, BibTeX) instead of the canvas while such a file is active. */
  #syncDocMode() {
    const path = this.editors.active;
    const kind = docKind(path);
    const doc = !!kind;
    this.main.toggleAttribute("data-doc", doc);
    this.toolbar.toggleAttribute("data-doc", doc);
    // a one-file text project without a preview (JSON, YAML …): the editor takes the whole width
    this.main.toggleAttribute("data-solo", !doc && this.web.settings.kind === "document");
    this.preview.el.classList.toggle("hidden", doc);
    if (doc) this.docPreview.show(path);
    else this.docPreview.hide();
    if (!doc) requestAnimationFrame(() => this.preview.layout());
    this.emit("docmode", { path, kind });
  }
  get documentKind() {
    return docKind(this.editors?.active);
  }

  /** Gives the dockable Code panels (Explorer ... Terminal) the content of this workspace (ui/panels/slots.js). */
  publishPanels() {
    const slots = this.built ? { ...Object.fromEntries(Object.entries(this.panes).map(([k, p]) => [SIDE_PANELS[k], p])), ...this.bottom.slots } : { "code-explorer": this.startPane };
    for (const id of ALL_CODE_PANELS) setPanelSlot(this.app, id, slots[id] || null);
  }

  /** Editor settings menu (word wrap, tab size, spacing guides, command palette) next to the given point. */
  editorSettingsMenu(x, y) {
    showContextMenu(this.app, x, y, [
      { label: t("Word wrap"), icon: "text-wrap", checked: !!this.web.settings.wordWrap, run: () => this.editors.setWordWrap(!this.web.settings.wordWrap) },
      { label: t("Tab size: {web}", { web: this.web.settings.tabSize || 2 }), icon: "indent", run: () => this.cycleTabSize() },
      { label: t("Spacing guides on canvas"), icon: "bounding-box-circles", checked: this.spacingGuides !== false, run: () => this.toggleSpacingGuides() },
      "-",
      { label: "Command palette", icon: "terminal", run: () => this.palette() },
    ]);
  }

  /** Brings a sidebar panel (explorer, add, outline, search, git, assets, libs) to the front, opening it if needed. */
  showSide(tab) {
    if (!this.built || !SIDE_PANELS[tab]) return;
    this.sideTab = tab;
    this.app.dock?.reveal(SIDE_PANELS[tab]);
    this.emit("side", tab);
    if (tab === "search") this.searchPanel.focus?.();
  }
  /** Ctrl+B: collapses or expands the left dock (to its icon strip). */
  toggleSidebar(force) {
    this.app.dock?.toggleRegion("left", force === undefined ? undefined : !force);
  }

  /**
   * Split arrangement. The code pane is always the first DOM child; CSS reverses the flex direction for "codeRight" and
   * "codeBottom". The choice is "auto" (code left, stacked on top below 760 px) or one of E.LAYOUTS, stored per project
   * (web.settings.layout) and as the default for new projects (pref codeLayout). The ratio is the share of the code pane,
   * remembered separately for side-by-side (splitH) and stacked (splitV) arrangements.
   */
  get layoutChoice() {
    const c = this.web.settings.layout || this.app.prefs.codeLayout;
    return E.LAYOUTS.includes(c) ? c : "auto";
  }
  /** The arrangement currently shown (auto resolved against the available width). */
  get layout() {
    return this.splitEl?.dataset.layout || "codeLeft";
  }
  setLayout(choice) {
    const c = E.LAYOUTS.includes(choice) ? choice : "auto";
    this.web.settings.layout = c === "auto" ? null : c;
    this.app.setPref("codeLayout", c);
    if (this.view !== "split") this.setView("split");
    this.#applyLayout();
    this.emit("layout", this.layout);
  }
  #splitKey(layout = this.layout) {
    return E.isStacked(layout) ? "splitV" : "splitH";
  }
  #splitTotal() {
    return E.isStacked(this.layout) ? this.splitEl.clientHeight : this.splitEl.clientWidth;
  }
  splitRatio() {
    const st = this.web.settings;
    const key = this.#splitKey();
    return E.clampRatio(st[key] ?? (key === "splitH" ? st.split : undefined) ?? 0.5, this.#splitTotal(), 240);
  }
  /**
   * The least height of each pane: its bars as they are now plus something to work with (page 200 px, code 160 px).
   * 0 for a pane that is not shown.
   */
  #paneNeeds() {
    const need = (el, least) => {
      if (!el?.offsetHeight) return 0;
      let bars = 0;
      for (const c of el.children) {
        const { position, flexGrow } = getComputedStyle(c);
        if (position !== "absolute" && flexGrow === "0") bars += c.offsetHeight; // what grows is the content
      }
      return bars + least;
    };
    const pv = this.preview;
    return {
      code: need(this.editors.el, 160),
      page: need(pv.el, pv.rulersOn ? 220 : 200) || (this.docPreview.el.offsetHeight ? 240 : 0),
    };
  }
  /** The height the workbench needs so that neither the page nor the code vanishes (ui/docking keeps it free). */
  minHeight() {
    if (!this.splitEl?.offsetHeight) return 0;
    this.#applyLayout(); // the arrangement for the window as it is now, not the one before the last resize
    const { code, page } = this.#paneNeeds();
    return E.isStacked(this.layout) ? code + page + 4 : Math.max(code, page);
  }
  /** Shares the height again after the window, a bar or a notice changed. */
  fit() {
    this.#applyLayout();
    if (this.app.codeUI === this) this.app.dock?.fit();
  }
  #applyLayout() {
    if (!this.splitEl) return;
    const l = E.resolveLayout(this.layoutChoice, this.splitEl.clientWidth, window.innerHeight);
    const changed = this.splitEl.dataset.layout !== l;
    this.splitEl.dataset.layout = l;
    this.splitEl.classList.toggle("vertical", E.isStacked(l));
    const bar = this.splitEl.querySelector(".of-split__bar");
    bar.setAttribute("aria-orientation", E.isStacked(l) ? "horizontal" : "vertical");
    let r = this.splitRatio();
    if (E.isStacked(l)) {
      // drawn so that both keep their least height; the ratio a person has set is kept for a taller window
      const { code, page } = this.#paneNeeds();
      const total = this.#splitTotal();
      if (code && page) r = total < code + page ? code / (code + page) : Math.max(code / total, Math.min(1 - page / total, r));
    }
    this.splitEl.style.setProperty("--split", String(r));
    bar.setAttribute("aria-valuenow", String(Math.round(r * 100)));
    if (changed) {
      this.emit("layout", l);
      requestAnimationFrame(() => {
        this.preview?.layout();
        this.editors?.view?.requestMeasure();
      });
    }
  }
  #setRatio(r) {
    this.web.settings[this.#splitKey()] = +E.clampRatio(r, this.#splitTotal(), 240).toFixed(4);
    this.#applyLayout();
  }
  #wireSplitter() {
    const bar = this.splitEl.querySelector(".of-split__bar");
    const relayout = () => {
      this.preview.layout();
      this.editors.view?.requestMeasure();
    };
    bar.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      const mv = (ev) => {
        const r = this.splitEl.getBoundingClientRect();
        const stacked = E.isStacked(this.layout);
        const total = stacked ? r.height : r.width;
        this.#setRatio(E.ratioFromPointer(this.layout, stacked ? ev.clientY - r.top : ev.clientX - r.left, total));
      };
      const up = () => {
        bar.removeEventListener("pointermove", mv);
        bar.removeEventListener("pointerup", up);
        bar.removeEventListener("pointercancel", up);
        relayout();
      };
      bar.addEventListener("pointermove", mv);
      bar.addEventListener("pointerup", up);
      bar.addEventListener("pointercancel", up);
    });
    bar.addEventListener("dblclick", () => {
      this.#setRatio(0.5);
      relayout();
    });
    bar.addEventListener("keydown", (e) => {
      const next = E.stepRatio(this.splitRatio(), e.key, this.layout, e.shiftKey);
      if (next == null) return;
      e.preventDefault();
      this.#setRatio(next);
      relayout();
    });
    const ro = new ResizeObserver(frameScheduler(() => this.fit())); // in the next frame: fit() changes what is observed
    for (const el of [this.splitEl, this.preview.body, this.editors.host]) ro.observe(el); // a bar or notice that comes or goes changes the last two
    this.#applyLayout();
  }

  // ------------------------------------------------------------ view / layout

  setView(view, { silent = false } = {}) {
    this.view = view;
    this.web.settings.view = view;
    this.splitEl?.setAttribute("data-view", view);
    this.main.setAttribute("data-view", view);
    this.preview?.layout();
    if (!silent) {
      this.emit("view", view);
      if (view !== "design") this.#revealSelection();
    }
  }

  toggleSpacingGuides() {
    this.spacingGuides = this.spacingGuides === false;
    this.preview.setSpacingGuides(this.spacingGuides);
  }
  cycleTabSize() {
    const next = { 2: 4, 4: 8, 8: 2 }[this.web.settings.tabSize || 2] || 2;
    this.web.settings.tabSize = next;
    this.app.setPref("codeTabSize", next);
    this.app.toast(t("Tab size is now {next} for new editor tabs.", { next }), "primary", 1800);
  }

  // ------------------------------------------------------------ files

  /**
   * The one way to activate a file. Opens it in the editor and, for an HTML page, shows it in the preview (unless
   * `keepPage`). Tab clicks, keyboard tab switching and closing a tab reach the same code through the editors'
   * "active" event (#followActive), so every path behaves like clicking the file in the explorer.
   */
  activateFile(path, opts = {}) {
    if (!this.web.has(path)) return;
    if (this.web.disk && !this.web.isLoaded(path) && !this.web.get(path).failed) {
      const ticket = (this.opening = {});
      return void this.web.load([path]).then(() => this.opening === ticket && this.activateFile(path, opts));
    }
    this.opening = null;
    if (this.view === "design") this.setView("split");
    this.#keepPage = !!opts.keepPage;
    this.#followed = null;
    try {
      this.editors.openFile(path, opts);
      if (this.#followed !== path) this.#followActive(path); // the file was already active: no event
    } finally {
      this.#keepPage = false;
    }
  }
  openFile(path, opts = {}) {
    return this.activateFile(path, opts);
  }
  #keepPage = false;
  #followed = null; // the file #followActive ran for last
  #followActive(path) {
    if (!path || !this.web || !this.explorer) return;
    this.#followed = path;
    this.explorer.reveal(path);
    const page = previewPageFor(path, { pages: this.web.pages(), current: this.preview.page, keepPage: this.#keepPage });
    if (page) this.showPage(page, { follow: false });
  }
  /** Shows an HTML page in the preview; the editor follows (opens that file) unless `follow: false`. */
  showPage(path, { follow = true } = {}) {
    this.preview.showPage(path);
    this.#setSelection(null);
    this.emit("selection", null);
    this.emit("page", path);
    if (follow && this.editors.active !== path && this.web.has(path)) this.activateFile(path, { keepPage: true });
  }
  get page() {
    return this.preview.page;
  }
  navigatePreview(href) {
    const ref = E.resolveRef(this.page, href);
    if (!ref) return;
    const target = this.web.has(ref.path) ? ref.path : this.web.has(`${ref.path}.html`) ? `${ref.path}.html` : null;
    if (target && /\.html?$/i.test(target)) this.showPage(target);
    else this.app.toast(t("“{href}” is not a page in this project.", { href }), "warning", 2400);
  }
  openExternal(href) {
    // only web links, mail and phone links leave the app; anything else is ignored
    if (!/^(https?:|mailto:|tel:)/i.test(href) && !href.startsWith("//")) return;
    import("../links.js").then((m) => m.openLink(href, { app: this.app })); // honors "ask before opening links"
  }
  afterRename(pairs) {
    // a folder on disk: pages and styles are read first, and the files this changes are written like the rename itself
    if (this.web.disk && !this.web.trackers.size) return this.web.loadMatching((p) => /\.(html?|css)$/i.test(p)).then(() => this.web.edits(() => this.step(() => this.#updateReferences(pairs)))).catch((err) => this.app.toast(err.message, "danger", 6000));
    this.#updateReferences(pairs);
  }
  #updateReferences(pairs) {
    try {
      const n = updateReferences(this, pairs);
      if (n) this.app.toast(t("Updated {n, plural, one {# reference} other {# references}} to the renamed file.", { n }), "success", 2400);
    } catch (err) {
      console.error(err);
    }
  }
  afterImport() {
    this.preview.rebuild();
  }

  // ------------------------------------------------------------ selection

  /** The selected element in the latest parse: { parsed, el, file } or null. */
  current() {
    const sel = this.selection;
    if (!sel) return null;
    const parsed = this.model.html(sel.file);
    if (!parsed) return null;
    if (sel.mark?.parsed !== parsed) {
      // the page changed: the same element, wherever the edit moved it
      const id = this.trail.now(sel.mark, sel.id);
      this.trail.drop(sel.mark);
      if (id == null) {
        this.selection = null;
        return null;
      }
      Object.assign(sel, { id, path: E.elementPath(parsed.elements[id]), mark: this.trail.mark(sel.file) });
    }
    return { parsed, el: parsed.elements[sel.id], file: sel.file };
  }
  #setSelection(file, el) {
    if (this.selection?.mark) this.trail.drop(this.selection.mark);
    this.selection = el ? { file, id: el.id, path: E.elementPath(el), mark: this.trail.mark(file) } : null;
  }

  selectElement(id, { reveal = true, scroll = false, source = "ui" } = {}) {
    clearTimeout(this.#caretTimer); // a choice made meanwhile counts, not the caret of the last edit
    const file = this.page;
    const parsed = file ? this.model.html(file) : null;
    const el = id != null ? parsed?.elements[id] : null;
    this.#setSelection(file, el);
    this.styleSelector = null; // re-derived by the style panel
    this.preview.selectionChanged();
    if (scroll && el) this.preview.reveal(el.id);
    this.emit("selection", this.selection);
    if (el && reveal && this.view !== "design" && source !== "code") this.#revealSelection();
  }
  #revealSelection() {
    const cur = this.current();
    if (!cur) return;
    const a = this.editors.active;
    if (a === cur.file || !a || /\.html?$/i.test(a)) this.editors.openFile(cur.file, { from: cur.el.open.start, to: cur.el.open.end });
  }
  revealInCode(id) {
    this.selectElement(id, { reveal: false });
    if (this.view === "design") this.setView("split");
    const cur = this.current();
    if (cur) this.editors.openFile(cur.file, { focus: true, from: cur.el.open.start, to: cur.el.open.end });
  }
  /** Selects in the editor exactly the source text of a text selection made in the preview (bridge "textSel"). */
  revealTextSelection(a, b) {
    const file = this.page;
    const parsed = file ? this.model.html(file) : null;
    const r = parsed ? sourceRangeFor(parsed, a, b) : null;
    if (!r || this.view === "design") return;
    this.editors.openFile(file, { from: r.from, to: r.to });
  }
  /**
   * A click in the preview. `made`: a script of the page made the clicked element, so it has no code of its own in the
   * page: { copy } = a copy of the element `id`, { hints } = what it and its parents look like (bridge ▸ madeInfo).
   */
  pickFromPreview(id, { alt, made } = {}) {
    if (made) return this.#pickMade(id, made);
    if (alt) {
      // Alt+click selects the parent
      const parsed = this.model.html(this.page);
      const parent = parsed?.elements[id]?.parent;
      if (parent) id = parent.id;
    }
    this.selectElement(id, { reveal: true });
  }
  #pickMade(id, made) {
    const parsed = this.model.html(this.page);
    let el = id != null ? parsed?.elements[id] : null;
    const inTemplate = (e) => !!e && (e.tag === "template" || inTemplate(e.parent));
    if (made.copy && el) {
      this.selectElement(id);
      // a copy of a <template> is written there, and nowhere else
      if (!inTemplate(el)) this.app.toast(t("This element was made by a script. The code shows the element it was copied from."), "primary", 3000);
      return;
    }
    const code = /\.(html?|[cm]?[jt]sx?|vue|svelte|astro|php|liquid|njk|hbs|ejs)$/i;
    const files = this.web.paths.filter((p) => code.test(p) && this.web.isText(p) && this.web.text(p) != null).map((path) => ({ path, text: this.web.text(path) }));
    const pages = files.filter((f) => /\.html?$/i.test(f.path));
    // in the page itself only its scripts and templates can have made it; other whole pages are not the source of anything here
    for (const f of pages) f.skip = f.path === this.page ? (at) => !["script", "template"].includes(E.elementAtOffset(parsed, at)?.tag) && !inTemplate(E.elementAtOffset(parsed, at)) : /<(!doctype|html|body)\b/i.test(f.text) ? () => true : null;
    const hit = E.findMadeSource(files, made.hints);
    if (hit) {
      this.selectElement(null);
      if (this.view === "design") return;
      this.activateFile(hit.file, { from: hit.from, to: hit.to, keepPage: true });
      return;
    }
    if (!el || el.tag === "body" || el.tag === "html") el = null;
    this.selectElement(el?.id ?? null);
    this.app.toast(el ? t("This element was made by a script. The code shows the element it is in.") : t("This element was made by a script. It has no place in the code of the page."), "primary", 3000);
  }
  setHover(id) {
    this.hoverId = id;
    this.emit("hover", id);
  }
  selectParent() {
    const cur = this.current();
    if (cur?.el.parent) this.selectElement(cur.el.parent.id, { scroll: true });
  }
  selectChild() {
    const cur = this.current();
    const kid = cur?.el.children.find((c) => c.type === "element");
    if (kid) this.selectElement(kid.id, { scroll: true });
  }
  selectSibling(dir) {
    const cur = this.current();
    if (!cur) return;
    const sibs = (cur.el.parent ? cur.el.parent.children : cur.parsed.children).filter((c) => c.type === "element");
    const i = sibs.indexOf(cur.el);
    const next = sibs[i + dir];
    if (next) this.selectElement(next.id, { scroll: true });
  }

  #onCursor(c) {
    this.emit("cursor", c);
    // moving the caret in the page's HTML selects the element under it; while typing, when the typing pauses. A caret
    // that the app placed (a click in the preview shows its code) selects nothing: the click already did
    clearTimeout(this.#caretTimer);
    if (!c || c.placed) return;
    if (c.edited) this.#caretTimer = setTimeout(() => this.#selectAtCaret(), 350);
    else this.#selectAtCaret();
  }
  #caretTimer = 0;
  #selectAtCaret() {
    const c = this.editors.cursorInfo();
    if (!c || c.path !== this.page || !this.editors.hasFocus()) return;
    const parsed = this.model.html(c.path);
    const el = parsed ? E.elementAtOffset(parsed, c.head) : null;
    if (el && el.id !== this.current()?.el.id) this.selectElement(el.id, { reveal: false, scroll: true, source: "code" });
  }

  #onText() {
    // the selection stays on its element through its mark (element-trail.js), looked up when somebody asks
    this.problemsSoon();
    this.emit("project");
  }
  /** After a pause in the edits, in pieces: a project can have thousands of files. */
  problemsSoon = debounce(async () => {
    const run = (this.#checking = {});
    if (await this.editors.checkInPieces(() => this.#checking === run)) this.computeProblems();
  }, 600);
  #checking = null;
  _problems = [];

  /** At once: re-collects parser/syntax problems of every file and missing references found while building the preview. */
  computeProblems() {
    const out = this.editors.allProblems();
    for (const d of this.preview.last?.diagnostics || []) if (this.web.has(d.file)) out.push({ ...d, path: d.file });
    const rank = { error: 0, warning: 1, info: 2 };
    out.sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3) || a.path.localeCompare(b.path) || a.start - b.start);
    this._problems = out;
    this.emit("problems");
  }
  problemCount() {
    return this._problems.filter((p) => p.severity !== "info").length;
  }

  // ------------------------------------------------------------ visual edits

  #record(op) {
    this.opStack.push(op);
    if (this.opStack.length > 200) this.opStack.shift();
    this.redoStack.length = 0;
  }
  #textEdit(path) {
    return { undo: () => this.editors.undo(path), redo: () => this.editors.redo(path) };
  }

  /** Text edits made elsewhere (Vibe's undo of a run): one Ctrl+Z outside the editor takes them back together. */
  recordEdit(files) {
    this.#record([...new Set(files)].map((f) => this.#textEdit(f)));
  }

  /**
   * Runs `fn` and makes everything it changes in the project one undo step: edits through the editors and files that
   * were added, replaced, renamed or removed. Steps inside a step join it.
   */
  step(fn) {
    if (this.#op) return fn();
    const { web } = this;
    const op = (this.#op = []);
    // a folder on disk: files change there at once and deleted ones are in the trash; only edits of texts are undone here
    if (web.disk) {
      try {
        return fn();
      } finally {
        this.#op = null;
        if (op.length) this.#record(op);
      }
    }
    const was = new Map([...web.files].map(([p, f]) => [p, { ...f }]));
    const { entry } = web;
    const off = web.on("tree", (e) => {
      if (e.kind === "add") op.push(swap(web, e.path, null)), this.#added.add(e.path);
      else if (e.kind === "replace") op.push(swap(web, e.path, was.get(e.path)));
      else if (e.kind === "remove") {
        for (const p of e.paths) op.push(swap(web, p, was.get(p)));
        if (e.dirs.length) op.push({ undo: () => e.dirs.forEach((d) => web.addFolder(d)), redo: () => e.dirs.forEach((d) => web.remove(d)) });
      }
      else if (e.kind === "rename") op.push({ undo: () => web.rename(e.to, e.from), redo: () => web.rename(e.from, e.to) });
    });
    const offText = web.on("text", (e) => e.origin === "api" && !this.#added.has(e.path) && op.push(swap(web, e.path, was.get(e.path))));
    try {
      return fn();
    } finally {
      off();
      offText();
      this.#op = null;
      this.#added.clear();
      if (entry !== web.entry) op.unshift({ undo: () => web.setEntry(entry), redo() {} });
      if (op.length) this.#record(op);
    }
  }
  #op = null;
  #added = new Set(); // files the running step created: taking the file away takes its text along

  /** Deletes a file or folder and offers to take that back. */
  removeFile(path) {
    if (this.web.disk) return void this.web.remove(path);
    const open = this.editors.open.filter((p) => p === path || p.startsWith(`${path}/`));
    const { active } = this.editors;
    const last = this.opStack.at(-1);
    this.step(() => this.web.remove(path));
    const op = this.opStack.at(-1);
    if (op === last) return;
    // first in the list: undo runs backwards, and the tabs can only open when the files are there again
    op.unshift({
      undo: () => {
        for (const p of open) if (p !== active) this.editors.openFile(p);
        if (active) this.editors.openFile(active);
      },
      redo() {},
    });
    this.app.toast(t("“{name}” was deleted.", { name: path }), "neutral", 8000, { label: t("Undo"), run: () => this.#undoOp(op) });
  }

  /** Renames or moves a file or folder and updates the links to it. */
  renameFile(from, to) {
    this.step(() => this.afterRename(this.web.rename(from, to)));
  }

  /**
   * Runs an edit on the selected element (or the element `id`). `fn(parsed, el)` returns Change[] or { changes, at }.
   * `select`: "keep" (default), "new" (select the element at `at`), "none".
   */
  editElement(fn, { id = null, select = "keep", label } = {}) {
    const file = this.page;
    const parsed = this.model.html(file);
    if (!parsed) return false;
    const el = id != null ? parsed.elements[id] : this.current()?.el;
    if (!el && id != null) return false;
    let out;
    try {
      out = fn(parsed, el);
    } catch (err) {
      this.app.toast(err.message, "warning", 3200); // e.g. an edit that would produce invalid HTML
      return false;
    }
    const changes = Array.isArray(out) ? out : out?.changes;
    if (!changes?.length) return false;
    this.step(() => this.editors.applyChanges(file, changes));
    const at = Array.isArray(out) ? null : out?.at;
    if (select === "new" && at != null) {
      const np = this.model.html(file);
      const ne = np ? E.elementAtOffset(np, at) : null;
      if (ne) this.selectElement(ne.id, { reveal: true, scroll: true });
    } else if (select === "none") this.selectElement(null);
    return true;
  }

  setAttribute(name, value) {
    return this.editElement((p, el) => E.setAttribute(p, el.id, name, value));
  }
  setClasses(classes) {
    return this.editElement((p, el) => E.setClasses(p, el.id, classes));
  }
  setTag(tag) {
    return this.editElement((p, el) => E.setTag(p, el.id, tag));
  }

  /** Page-level settings of the page shown in the preview: title, description and language. */
  pageMeta() {
    const parsed = this.page ? this.model.html(this.page) : null;
    if (!parsed) return null;
    const title = E.findByTag(parsed, "title");
    const html = E.findByTag(parsed, "html");
    const desc = parsed.elements.find((e) => e.tag === "meta" && (E.getAttr(e, "name") || "").toLowerCase() === "description");
    return { title: title ? E.elementText(parsed, title) : "", description: desc ? E.getAttr(desc, "content") || "" : "", lang: html ? E.getAttr(html, "lang") || "" : "" };
  }
  setPageMeta(patch) {
    if ("title" in patch) {
      this.editElement((p) => {
        const t = E.findByTag(p, "title");
        if (t) return E.setText(p, t.id, patch.title);
        const head = E.findByTag(p, "head");
        return head ? E.insertHtml(p, head.id, 0, `<title>${E.escapeText(patch.title)}</title>`) : null;
      });
    }
    if ("description" in patch) {
      this.editElement((p) => {
        const m = p.elements.find((e) => e.tag === "meta" && (E.getAttr(e, "name") || "").toLowerCase() === "description");
        if (m) return E.setAttribute(p, m.id, "content", patch.description || null);
        const head = E.findByTag(p, "head");
        return head && patch.description ? E.insertHtml(p, head.id, Number.MAX_SAFE_INTEGER, `<meta name="description" content="${E.escapeAttr(patch.description)}">`) : null;
      });
    }
    if ("lang" in patch) {
      this.editElement((p) => {
        const html = E.findByTag(p, "html");
        return html ? E.setAttribute(p, html.id, "lang", patch.lang || null) : null;
      });
    }
  }
  applyTextEdit(id, text, isHtml) {
    this.selectElement(id, { reveal: false });
    this.editElement((p, el) => (isHtml ? E.setInnerHtml(p, el.id, text) : E.setText(p, el.id, text)), { id });
  }

  insertElement(def, parentId, index) {
    return this.step(() => this.#insertElement(def, parentId, index));
  }
  #insertElement(def, parentId, index) {
    const file = this.page;
    if (!file) return false;
    const parsed = this.model.html(file);
    if (parentId === undefined) {
      const t = this.#insertionPoint(parsed);
      parentId = t.parentId;
      index = t.index;
    }
    const cssFile = def.css ? this.ensureStylesheet(file) : null;
    const cssSource = cssFile ? this.web.text(cssFile) : null;
    let plan;
    try {
      plan = E.planInsert(parsed, cssSource, parentId, index ?? Number.MAX_SAFE_INTEGER, def);
    } catch (err) {
      this.app.toast(err.message, "warning", 3200);
      return false;
    }
    this.editors.applyChanges(file, plan.html.changes);
    if (cssFile && plan.css?.length) this.editors.applyChanges(cssFile, plan.css);
    const np = this.model.html(file);
    const ne = np ? E.elementAtOffset(np, plan.html.at) : null;
    if (ne) this.selectElement(ne.id, { reveal: true, scroll: true });
    return true;
  }
  #insertionPoint(parsed) {
    const cur = this.current();
    if (!cur) return { parentId: null, index: Number.MAX_SAFE_INTEGER };
    const { el } = cur;
    if (CONTAINER_TAGS.has(el.tag) && !el.void) return { parentId: el.id, index: Number.MAX_SAFE_INTEGER };
    const sibs = (el.parent ? el.parent.children : parsed.children).filter((c) => c.type === "element");
    return { parentId: el.parent ? el.parent.id : null, index: sibs.indexOf(el) + 1 };
  }

  moveElement(id, parentId, index) {
    this.editElement((p) => {
      try {
        return E.moveElement(p, id, parentId, index);
      } catch (err) {
        this.app.toast(err.message, "warning", 2400);
        return null;
      }
    }, { select: "new" });
  }
  /** Files dropped onto the canvas: copied to assets/, images are inserted where they were dropped. */
  async dropFiles(files, parentId, index) {
    try {
      const list = [...files].filter((f) => f && typeof f.name === "string");
      if (!list.length) return;
      const entries = list.map((file) => ({ path: E.sanitizeFileName(file.name) || "file", file }));
      const res = await importInto(this, entries, { prefix: "assets" });
      for (const [i, e] of entries.entries()) {
        const path = res.paths[i];
        if (!path || !/^image\//.test(e.file.type || E.mimeOf(path))) continue;
        const alt = e.path.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
        this.insertElement({ id: "asset-image", label: "Image", icon: "image", description: "", html: `<img src="${E.relativeRef(this.page, path)}" alt="${alt}" loading="lazy">` }, parentId, index);
        index = parentId === undefined ? index : index + 1;
      }
      this.app.toast(t("Added {n, plural, one {# file} other {# files}} to assets/.", { n: res.added + res.replaced }), "success", 1800);
    } catch (err) {
      this.app.toast(err.message, "danger", 5000);
    }
  }
  deleteSelected() {
    const cur = this.current();
    if (!cur || cur.el.tag === "body" || cur.el.tag === "html") return;
    const parent = cur.el.parent;
    const ppath = parent ? E.elementPath(parent) : null;
    this.editElement((p, el) => E.deleteElement(p, el.id));
    if (ppath) {
      const np = this.model.html(this.page);
      const pe = np && E.elementAtPath(np, ppath);
      this.selectElement(pe ? pe.id : null, { reveal: false });
    } else this.selectElement(null);
  }
  duplicateSelected() {
    this.editElement((p, el) => E.duplicateElement(p, el.id), { select: "new" });
  }
  wrapSelected(tag = "div", attrs) {
    this.editElement((p, el) => E.wrapElement(p, el.id, tag, attrs), { select: "new" });
  }
  unwrapSelected() {
    this.editElement((p, el) => E.unwrapElement(p, el.id));
    this.selectElement(null);
  }
  copySelected() {
    const cur = this.current();
    if (!cur) return false;
    this.clip = E.elementSource(cur.parsed, cur.el.id);
    navigator.clipboard?.writeText(this.clip).catch(() => {});
    this.app.toast(t("Element copied."), "primary", 1200);
    return true;
  }
  cutSelected() {
    if (this.copySelected()) this.deleteSelected();
  }
  async pasteElement() {
    let html = this.clip;
    if (!html) {
      try {
        html = await navigator.clipboard.readText();
      } catch {
        return;
      }
    }
    if (!html || !/^\s*</.test(html)) return;
    const parsed = this.model.html(this.page);
    const t = this.#insertionPoint(parsed);
    this.editElement((p) => E.insertHtml(p, t.parentId, t.index, html), { select: "new" });
  }

  // ------------------------------------------------------------ styles

  /** The stylesheet that should receive new rules for `page`; creates and links one when the page has none. */
  ensureStylesheet(page = this.page) {
    let css = this.model.primaryStylesheet(page);
    if (css) return css;
    css = this.web.has("css/style.css") ? "css/style.css" : (this.web.create("css/style.css", "").path);
    const parsed = this.model.html(page);
    const head = parsed && E.findByTag(parsed, "head");
    if (head) {
      const rel = E.relativeRef(page, css);
      const r = E.insertHtml(parsed, head.id, Number.MAX_SAFE_INTEGER, `<link rel="stylesheet" href="${rel}">`);
      this.editors.applyChanges(page, r.changes);
    }
    return css;
  }

  /** Current style target: { selector, media, file } — selector "" means the element's inline style. */
  styleTarget() {
    const cur = this.current();
    if (!cur) return null;
    const classes = E.classList(cur.el);
    let selector = this.styleSelector;
    if (selector == null) selector = classes.length ? `.${classes[classes.length - 1]}` : "";
    if (selector && !classes.includes(selector.slice(1)) && !/^[.#]/.test(selector)) selector = "";
    const bp = this.preview.bp;
    return { selector, media: bp.media || null, bp, el: cur.el, classes, file: selector ? this.cssFileFor(selector, bp.media) : null };
  }
  /** The CSS file that already holds `selector` (any media), else the page's stylesheet. */
  cssFileFor(selector, media) {
    for (const p of this.model.cssFiles()) {
      if (E.findRule(this.model.css(p), { selector, media })) return p;
    }
    for (const p of this.model.cssFiles()) {
      if (E.findRule(this.model.css(p), { selector, media: null })) return p;
    }
    return this.model.primaryStylesheet(this.page) || null;
  }

  /** Declarations of the current style target at the current breakpoint: { prop: Decl } */
  targetDeclarations(t = this.styleTarget()) {
    if (!t) return {};
    if (!t.selector) {
      const cur = this.current();
      const styleAttr = cur && E.getAttr(cur.el, "style");
      if (!styleAttr) return {};
      const out = {};
      for (const d of E.parseCss(`x{${styleAttr}}`).rules[0]?.decls || []) out[d.prop] = d;
      return out;
    }
    if (!t.file) return {};
    return E.getDeclarations(this.model.css(t.file), { selector: t.selector, media: t.media });
  }

  /**
   * Writes style declarations to the current target ({ prop: value|null }). Creates a class when the element has none.
   * `live` = true only previews the change in the frame (used while scrubbing).
   */
  setStyle(props, { live = false } = {}) {
    const cur = this.current();
    if (!cur) return false;
    if (live) {
      this.preview.live(cur.el.id, props);
      return true;
    }
    return this.step(() => this.#setStyle(cur, props));
  }
  #setStyle(cur, props) {
    let t = this.styleTarget();
    if (!t.selector && (t.bp.media || t.classes.length === 0) && this.styleSelector !== "") {
      // style through a class: create `tag-N` when the element has none
      const name = this.#autoClass(cur.el);
      this.setClasses([...t.classes, name]);
      this.styleSelector = `.${name}`;
      t = this.styleTarget();
    }
    if (!t) return false;
    if (!t.selector) {
      this.editElement((p, el) => E.setInlineStyle(p, el.id, props));
      return true;
    }
    const file = t.file || this.ensureStylesheet(this.page);
    const parsed = this.model.css(file);
    const changes = E.setDeclarations(parsed, { selector: t.selector, media: t.media }, props);
    if (!changes.length) return false;
    this.editors.applyChanges(file, changes);
    return true;
  }
  #autoClass(el) {
    const used = new Set(this.model.classNames());
    const parsed = this.model.html(this.page);
    for (const e of parsed.elements) for (const c of E.classList(e)) used.add(c);
    const base = { div: "div-block", section: "section", a: "link", p: "paragraph", img: "image", ul: "list", li: "list-item", button: "button", h1: "heading", h2: "heading", h3: "heading", span: "text-span" }[el.tag] || el.tag;
    for (let i = 1; ; i++) {
      const name = i === 1 && !used.has(base) ? base : `${base}-${i}`;
      if (!used.has(name)) return name;
    }
  }
  setStyleSelector(sel) {
    this.styleSelector = sel;
    this.emit("style");
  }

  /**
   * Declarations of the same selector at larger breakpoints (desktop-first cascade): { prop: { value, from } }.
   * Used by the style panel to show which values a breakpoint inherits.
   */
  inheritedDeclarations(t = this.styleTarget()) {
    if (!t || !t.selector || !t.bp.media) {
      if (!t || !t.selector) return {};
    }
    const chain = { desktop: [], "desktop-xl": ["desktop"], "desktop-2xl": ["desktop", "desktop-xl"], tablet: ["desktop"], "mobile-landscape": ["desktop", "tablet"], "mobile-portrait": ["desktop", "tablet", "mobile-landscape"] }[t.bp.id] || [];
    const out = {};
    for (const id of chain) {
      const bp = E.BREAKPOINTS.find((b) => b.id === id);
      for (const p of this.model.cssFiles()) {
        const decls = E.getDeclarations(this.model.css(p), { selector: t.selector, media: bp.media || null });
        for (const [prop, d] of Object.entries(decls)) out[prop] = { value: d.value, from: bp.label };
      }
    }
    return out;
  }

  elementCategories() {
    return E.ELEMENT_CATEGORIES;
  }

  // ------------------------------------------------------------ undo / redo

  /** Undo for the studio: the editor's own history when it has focus, else the last visual operation. */
  undo() {
    if (this.editors.hasFocus()) return this.editors.undo();
    const op = this.opStack.at(-1);
    return op ? this.#undoOp(op) : this.editors.undo();
  }
  #undoOp(op) {
    const i = this.opStack.indexOf(op);
    if (i < 0) return false; // already taken back
    this.opStack.splice(i, 1);
    contentRestored(this.web); // whole files come back too, perhaps pages of an agent
    for (const part of [...op].reverse()) part.undo();
    this.redoStack.push(op);
    this.#after();
    return true;
  }
  redo() {
    if (this.editors.hasFocus()) return this.editors.redo();
    const op = this.redoStack.pop();
    if (!op) return this.editors.redo();
    contentRestored(this.web);
    for (const part of op) part.redo();
    this.opStack.push(op);
    this.#after();
    return true;
  }
  canUndo() {
    return this.opStack.length > 0 || this.editors.canUndo();
  }
  canRedo() {
    return this.redoStack.length > 0 || this.editors.canRedo();
  }
  #after() {
    this.current();
    this.emit("project");
    this.app.emit("docchange", { web: true });
  }

  // ------------------------------------------------------------ element menu & keys

  elementMenu(id, x, y) {
    if (id != null) this.selectElement(id, { reveal: false });
    const cur = this.current();
    const items = [];
    if (cur) {
      items.push(
        { label: "Edit text", icon: "cursor-text", run: () => this.preview.startTextEdit(cur.el.id), disabled: cur.el.void },
        { label: "Show in code", icon: "code-slash", run: () => this.revealInCode(cur.el.id) },
        "-",
        { label: "Copy", icon: "clipboard", run: () => this.copySelected() },
        { label: "Cut", icon: "scissors", run: () => this.cutSelected() },
        { label: "Paste", icon: "clipboard-plus", run: () => this.pasteElement() },
        { label: "Duplicate", icon: "files", run: () => this.duplicateSelected() },
        "-",
        { label: "Select parent", icon: "arrow-up-short", run: () => this.selectParent(), disabled: !cur.el.parent },
        { label: "Wrap in div", icon: "box", run: () => this.wrapSelected("div") },
        { label: "Unwrap", icon: "box-arrow-up", run: () => this.unwrapSelected(), disabled: !cur.el.children.some((c) => c.type === "element") && !cur.el.children.length },
        "-",
        { label: "Delete", icon: "trash3", run: () => this.deleteSelected(), disabled: cur.el.tag === "body" || cur.el.tag === "html" },
      );
    } else items.push({ label: "Paste", icon: "clipboard-plus", run: () => this.pasteElement() });
    // the AI submenu comes from a provider (code/context.js), gated by prefs.aiEnabled
    openContextMenu(this.app, { kind: "web-element", x, y, data: { ws: this, element: cur?.el }, base: items });
  }

  /** Keys forwarded from the preview frame (the frame cannot reach the app's shortcut handler). */
  previewKey(m) {
    const mod = m.ctrl || m.meta;
    const k = m.key;
    const ev = { key: k, code: m.code, ctrlKey: !!m.ctrl, metaKey: !!m.meta, shiftKey: !!m.shift, altKey: !!m.alt, defaultPrevented: false, preventDefault() {}, target: document.body };
    if (!mod && !m.alt) {
      if (k === "Delete" || k === "Backspace") return this.deleteSelected();
      if (k === "Escape") return this.selectElement(null);
      if (k === "Enter") {
        const cur = this.current();
        if (cur) return this.preview.startTextEdit(cur.el.id);
      }
      if (k === "F2") return this.openPalette("");
    }
    if (mod && !m.shift && !m.alt) {
      const l = k.toLowerCase();
      if (l === "c") return this.copySelected();
      if (l === "x") return this.cutSelected();
      if (l === "v") return this.pasteElement();
      if (l === "d") return this.duplicateSelected();
      if (l === "z") return this.undo();
      if (l === "y") return this.redo();
    }
    if (mod && m.shift && k.toLowerCase() === "z") return this.redo();
    this.app.handleShortcut?.(ev);
  }

  // ------------------------------------------------------------ console

  log(level, text) {
    text = String(text).replace(/data:text\/javascript[^\s)"']*/g, "<script>");
    this.consoleLines.push({ level, text, time: Date.now() });
    if (this.consoleLines.length > 500) this.consoleLines.shift();
    this.emit("console", { level, text });
  }
  clearConsole() {
    this.consoleLines = [];
    this.emit("console", null);
  }

  // ------------------------------------------------------------ palette / commands

  palette() {
    openCommandPalette(this, ">");
  }
  quickOpen() {
    openCommandPalette(this, "");
  }
  openPalette(prefix) {
    openCommandPalette(this, prefix);
  }
  #editorKeys() {
    const app = this.app;
    const run = (id) => () => (app.run(id), true);
    return [
      { key: "Mod-s", run: run("file.save"), preventDefault: true },
      { key: "Mod-Shift-s", run: run("file.saveAs"), preventDefault: true },
      { key: "Mod-Shift-e", run: run("file.export"), preventDefault: true },
      { key: "Mod-p", run: () => (this.quickOpen(), true), preventDefault: true },
      { key: "Mod-Shift-p", run: () => (this.palette(), true), preventDefault: true },
      { key: "F1", run: () => (this.palette(), true), preventDefault: true },
      { key: "Mod-b", run: () => (this.toggleSidebar(), true), preventDefault: true },
      { key: "Mod-j", run: () => (this.bottom.toggle(), true), preventDefault: true },
      { key: "Mod-Shift-f", run: () => (this.showSide("search"), true), preventDefault: true },
      // Alt+1..5 follow the visible studio order of the header
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ key: `Alt-${n}`, run: () => (app.visibleStudios[n - 1] ? (app.setStudio(app.visibleStudios[n - 1], { user: true }), true) : false), preventDefault: true })),
      { key: "Alt-z", run: () => (this.editors.setWordWrap(!this.web.settings.wordWrap), true), preventDefault: true },
    ];
  }

  // ------------------------------------------------------------ status

  statusText() {
    if (!this.built) return t("Code studio");
    const c = this.editors.cursorInfo();
    const parts = [];
    if (c) parts.push(t("Ln {line}, Col {col}", { line: c.line, col: c.col }) + (c.selected ? ` (${t("{n} selected", { n: c.selected })})` : ""));
    if (c) parts.push(E.codeLanguageOf(c.path)?.name || t("Plain text"));
    parts.push(t("Spaces: {n}", { n: this.web.settings.tabSize || 2 }), this.doc?.source?.encoding?.toUpperCase().replace("WINDOWS", "Windows") || "UTF-8");
    parts.push(`${t(this.preview.bp.label)} ${this.preview.vw}px`);
    return parts.join("   ·   ");
  }

  activate() {
    if (!this.built) return;
    requestAnimationFrame(() => {
      this.preview.layout();
      this.editors.view?.requestMeasure();
    });
  }

  /** The local preview helper (disk watcher, Open in Browser), loaded on first use (local-preview.js). */
  local() {
    this.localPromise ||= import("./local-preview.js").then((m) => (this.localPreview = new m.LocalPreview(this)));
    return this.localPromise;
  }

  dispose() {
    if (!this.built) return;
    clearTimeout(this.#caretTimer);
    this.trail.destroy();
    this.localPreview?.destroy();
    this.linked?.dispose();
    this.preview.destroy();
    this.docPreview?.destroy();
    this.sync?.destroy();
    this.protoLink?.dispose();
    this.editors.destroy();
  }
}
