// Presentation app UI (Office Suite kind "slides"): ribbon, thumbnails panel, edit canvas with selection handles
// (move, resize, rotate), in-place text editing, speaker notes, slide sorter and the export dialog. Mounted by
// app.js ▸ mount(); the instance becomes app.officeUI. Every change goes through commitOffice (undo, collaboration);
// ribbon buttons and keys run the slides.* commands (commands/office-slides.js), which call the methods below.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { commitOffice } from "../../core/office.js";
import { anchorLabel } from "../comment-places.js";
import * as A from "./anim.js";
import { createPlayer } from "./anim-player.js";
import { createAnimPanel, drawAnimMarks, EFFECT_LABELS, KIND_LABELS, PATH_LABELS } from "./anim-panel.js";
import { officeItemAnchor } from "../../collab/anchors.js";
import { setPanelSlot } from "../../ui/panels/slots.js";
import { ribbon, button, colorPicker, fontControls, dragGesture, officeContextMenu, openDialog } from "../toolkit/ui.js";
import * as M from "./model.js";
import * as L from "./look.js";
import * as O from "./objects.js";
import * as G from "./gestures.js";
import { TRANSITION_LABELS, createSelectionBar, createLookPanel, shapeMenu, themeColors } from "./look-panel.js";
import { MediaUrls, slideNode, scaledSlide, elementNode, updateSlideNode, keepPicture, touch } from "./slide-dom.js";

let stylesLoaded = false;
function ensureStyles() {
  if (stylesLoaded || typeof document === "undefined") return;
  stylesLoaded = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("styles/office-slides.css", document.baseURI).href }));
}

const ALIGN_ITEMS = [
  { value: "left", label: "Align left edges", icon: "align-start" },
  { value: "center", label: "Align centers", icon: "align-center" },
  { value: "right", label: "Align right edges", icon: "align-end" },
  "-",
  { value: "top", label: "Align tops", icon: "align-top" },
  { value: "middle", label: "Align middles", icon: "align-middle" },
  { value: "bottom", label: "Align bottoms", icon: "align-bottom" },
  "-",
  { value: "distributeH", label: "Distribute horizontally", icon: "distribute-horizontal" },
  { value: "distributeV", label: "Distribute vertically", icon: "distribute-vertical" },
];
const EXPORT_ITEMS = [
  { value: "pptx", label: "PowerPoint presentation (.pptx)" },
  { value: "odp", label: "OpenDocument presentation (.odp)" },
  { value: "pdf", label: "PDF (.pdf)" },
  { value: "png", label: "PNG images, one per slide (.zip)" },
  { value: "png1", label: "This slide as PNG (.png)" },
];
const CHART_ITEMS = [{ value: "column", label: "Column" }, { value: "bar", label: "Bar" }, { value: "line", label: "Line" }, { value: "area", label: "Area" }, { value: "pie", label: "Pie" }, { value: "donut", label: "Donut" }, { value: "stacked-column", label: "Stacked column" }, { value: "scatter", label: "Scatter" }];
const DESIGN_ITEMS = [{ value: "pitch", label: "Midnight bar" }, { value: "report", label: "Slate band" }, { value: "lesson", label: "Sunrise circles" }, { value: "project", label: "Aurora stripe" }, { value: "roadmap", label: "Forest band" }, { value: "portfolio", label: "Paper frame" }];
let clipboard = null; // { elements, media } copied elements (shared between decks of this window)

function menuButton({ icon, label, items, onPick }) {
  const menu = h("sl-menu", ...items.map((it) => (it === "-" ? h("sl-divider") : it.heading ? h("div.of-sl-menu-head", { role: "presentation" }, t(it.heading)) : h("sl-menu-item", { value: it.value }, it.icon ? h("sl-icon", { slot: "prefix", name: it.icon }) : null, t(it.label)))));
  menu.addEventListener("sl-select", (e) => onPick(e.detail.item.value));
  return h("sl-dropdown", { hoist: true }, h("button.of-tk-btn", { slot: "trigger", type: "button", "aria-label": t(label), "data-tip": t(label) }, h("sl-icon", { name: icon, "aria-hidden": "true" }), h("sl-icon.of-sl-caret", { name: "chevron-down", "aria-hidden": "true" })), menu);
}

const ANIM_ITEMS = [{ value: "none", label: "No animation" }, ...["in", "emphasis", "out"].flatMap((kind) => ["-", { heading: KIND_LABELS[kind] }, ...Object.entries(EFFECT_LABELS[kind]).map(([id, label]) => ({ value: `${kind}:${id}`, label }))]), "-", { heading: KIND_LABELS.path }, ...Object.entries(PATH_LABELS).map(([id, label]) => ({ value: `path:${id}`, label }))];

export class SlidesView {
  constructor(host, doc, app) {
    ensureStyles();
    this.kind = "slides";
    this.host = host;
    this.doc = doc;
    this.app = app;
    this.urls = new MediaUrls();
    this.cur = this.deck.slides[0]?.id;
    this.sel = new Set();
    this.mode = "normal";
    this.scale = 1;
    this.zoom = 1;
    this.picked = new Set(); // more than one slide chosen in the list or the sorter
    this.folded = new Set(); // sections closed in the list (their first slide)
    this.thumbCache = new Map(); // "slide id|width" → { id, width, item, head, box, node, seen, stale, visible }
    this.editing = null;
    this.build();
    this.offChange = doc.office.on("change", () => this.refresh());
    this.refresh();
  }

  get deck() {
    return this.doc.office.model;
  }
  get slide() {
    return M.slideById(this.deck, this.cur) || this.deck.slides[0];
  }
  get selected() {
    return this.slide.elements.filter((e) => this.sel.has(e.id));
  }
  commit(label, next, opts) {
    commitOffice(this.doc, t(label), next, opts);
  }
  run(id, args) {
    return this.app.run(id, args);
  }

  // ------------------------------------------------------------------ building

  build() {
    const cmd = (icon, label, id, args) => button({ icon, label, onClick: () => this.run(id, args) });
    const theme = () => themeColors(this.deck);
    this.fonts = fontControls({ onFamily: (font) => this.run("slides.format", { style: { font } }), onSize: (size) => this.run("slides.format", { style: { size } }) });
    this.textColor = colorPicker({ label: "Text color", icon: "fonts", value: "#000000", theme, onPick: (color) => this.run("slides.format", { style: { color } }) });
    this.fillColor = colorPicker({ label: "Fill color", icon: "paint-bucket", value: null, allowNone: true, theme, onPick: (fill) => this.run("slides.format", { fill, gradient: null }) });
    this.lineColor = colorPicker({ label: "Outline color", icon: "border-style", value: null, allowNone: true, theme, onPick: (stroke) => this.run("slides.format", { stroke, ...(stroke ? { strokeWidth: Math.max(1, this.selected[0]?.strokeWidth || 0) } : {}) }) });
    this.bgColor = colorPicker({ label: "Slide background", icon: "image-alt", value: null, allowNone: true, theme, onPick: (color) => this.run("slides.background", { color }) });
    this.toggles = {
      bold: button({ icon: "type", label: "Bold", toggle: true, onClick: () => this.run("slides.bold") }),
      italic: button({ icon: "type-italic", label: "Italic", toggle: true, onClick: () => this.run("slides.italic") }),
      underline: button({ icon: "type-underline", label: "Underline", toggle: true, onClick: () => this.run("slides.underline") }),
      bullets: button({ icon: "list-ul", label: "Bullets", toggle: true, onClick: () => this.run("slides.bullets") }),
      look: button({ icon: "sliders", label: "Format panel", toggle: true, onClick: () => this.run("slides.formatPanel") }),
      anims: button({ icon: "list-ol", label: "Animations panel", toggle: true, onClick: () => this.run("slides.animations") }),
      sorter: button({ icon: "grid-3x3-gap", label: "Slide sorter", toggle: true, onClick: () => this.run("slides.sorter") }),
    };
    this.toggles.bold.querySelector("sl-icon")?.replaceWith(h("b", { "aria-hidden": "true" }, "B"));
    const layouts = M.LAYOUTS.map((l) => ({ value: l.id, label: l.name }));
    this.ribbon = ribbon([
      { id: "slide", label: "Slide", items: [
        menuButton({ icon: "plus-lg", label: "New slide", items: layouts, onPick: (layout) => this.run("slides.newSlide", { layout }) }),
        cmd("files", "Duplicate slide", "slides.duplicateSlide"),
        cmd("trash", "Delete slide", "slides.deleteSlide"),
        menuButton({ icon: "layout-split", label: "Layout", items: layouts, onPick: (layout) => this.run("slides.layout", { layout }) }),
        cmd("eye-slash", "Hide slide in the show", "slides.hideSlide"),
      ] },
      { id: "insert", label: "Insert", items: [
        cmd("fonts", "Text box", "slides.insertText"),
        shapeMenu({ icon: "square", label: "Shape", shapes: L.SHAPES.filter((s) => s !== "path"), onPick: (shape) => this.run("slides.insertShape", { shape }) }),
        cmd("star", "Icon…", "slides.insertIcon"),
        cmd("image", "Picture…", "slides.insertImage"),
        cmd("table", "Table", "slides.insertTable"),
        cmd("bar-chart", "Chart from spreadsheet…", "slides.insertChart"),
      ] },
      { id: "text", label: "Text", items: [this.fonts.el, this.toggles.bold, this.toggles.italic, this.toggles.underline, this.textColor.el, cmd("text-left", "Align left", "slides.alignLeft"), cmd("text-center", "Center", "slides.alignCenter"), cmd("text-right", "Align right", "slides.alignRight"), this.toggles.bullets, cmd("text-indent-right", "Decrease list level", "slides.levelDown"), cmd("text-indent-left", "Increase list level", "slides.levelUp")] },
      { id: "shape", label: "Shape", items: [this.fillColor.el, this.lineColor.el, this.toggles.look] },
      { id: "arrange", label: "Arrange", items: [
        cmd("front", "Bring to front", "slides.front"),
        cmd("back", "Send to back", "slides.back"),
        cmd("layer-forward", "Bring forward", "slides.forward"),
        cmd("layer-backward", "Send backward", "slides.backward"),
        menuButton({ icon: "align-center", label: "Align", items: ALIGN_ITEMS, onPick: (how) => (how.startsWith("distribute") ? this.run(`slides.${how}`) : this.run("slides.align", { how })) }),
        cmd("intersect", "Group", "slides.group"),
        cmd("union", "Ungroup", "slides.ungroup"),
        cmd("arrow-clockwise", "Rotate 90°", "slides.rotate"),
      ] },
      { id: "design", label: "Design", items: [
        cmd("palette", "Themes…", "slides.themeDialog"),
        menuButton({ icon: "stars", label: "Design", items: DESIGN_ITEMS, onPick: (design) => this.run("slides.design", { design }) }),
        this.bgColor.el,
        cmd("layout-text-window-reverse", "Header and footer…", "slides.footer"),
        menuButton({ icon: "layout-wtf", label: "Edit master", items: [{ value: M.MASTER_ID, label: "Slide master" }, "-", ...M.LAYOUTS.map((l) => ({ value: M.LAYOUT_PREFIX + l.id, label: l.name }))], onPick: (target) => this.run("slides.editMaster", { target }) }),
        menuButton({ icon: "collection", label: "Transition", items: Object.entries(TRANSITION_LABELS).map(([value, label]) => ({ value, label })), onPick: (type) => this.run("slides.transition", { type }) }),
      ] },
      { id: "animate", label: "Animations", items: [
        menuButton({ icon: "stars", label: "Animate", items: ANIM_ITEMS, onPick: (what) => this.run("slides.animate", { what }) }),
        this.toggles.anims,
      ] },
      { id: "show", label: "Slide show", items: [cmd("play-btn", "Present from the beginning", "slides.present"), cmd("play-circle", "Present from this slide", "slides.presentCurrent"), cmd("display", "Presenter view", "slides.presenterView"), this.toggles.sorter] },
    ]);

    this.thumbs = h("div.of-sl-thumbs", { role: "listbox", "aria-label": t("Slides"), tabindex: "0" });
    this.stage = h("div.of-sl-stage", { tabindex: "0", role: "application", "aria-label": t("Slide canvas") });
    this.notes = h("textarea.of-sl-notes", { "aria-label": t("Speaker notes"), placeholder: t("Click to add speaker notes"), spellcheck: "true" });
    this.bannerText = h("span");
    this.banner = h("div.of-sl-banner", { hidden: true, role: "status" }, h("sl-icon", { name: "layout-wtf", "aria-hidden": "true" }), this.bannerText, h("sl-button", { size: "small", onclick: () => this.run("slides.closeMaster") }, t("Close master view")));
    this.bar = createSelectionBar(this);
    this.main = h("div.of-sl-main", this.banner, this.stage, this.notes, this.bar.el);
    this.row = h("div.of-sl-row", this.main); // the Animations panel opens beside the canvas
    this.split = { el: this.row }; // the slide thumbnails are a dockable panel (slides-thumbs, docs/workspaces.md)
    this.sorter = h("div.of-sl-sorter", { role: "listbox", "aria-label": t("Slide sorter"), hidden: true, tabindex: "0" });
    this.live = h("div.of-sl-sr", { "aria-live": "polite" });
    this.el = h("div.of-sl", this.ribbon, this.split.el, this.sorter, this.live);
    this.host.replaceChildren(this.el);

    this.notes.addEventListener("input", () => {
      const id = this.slide.id;
      this.commit("Speaker Notes", M.updateSlide(this.deck, id, { notes: this.notes.value }), { coalesce: `notes:${id}` });
    });
    this.wireThumbs(this.thumbs);
    this.wireThumbs(this.sorter);
    this.wireStage();
    this.ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => this.fit()) : null;
    this.ro?.observe(this.stage);
  }

  // ------------------------------------------------------------------ rendering

  refresh() {
    const played = !!this.animPlayer;
    this.animPlayer?.destroy();
    this.animPlayer = null;
    const deck = this.deck;
    if (!M.slideById(deck, this.cur)) this.cur = deck.slides[Math.min(deck.slides.length - 1, Math.max(0, this.lastIndex || 0))]?.id;
    this.lastIndex = M.slideIndex(deck, this.cur);
    for (const id of [...this.sel]) if (!this.slide.elements.some((e) => e.id === id)) this.sel.delete(id);
    this.watchSources();
    if (this.editing) return; // the text being typed is the source of truth until it is committed
    this.renderThumbs();
    this.renderStage(played);
    if (document.activeElement !== this.notes) this.notes.value = this.slide.notes;
    const pseudo = M.isPseudo(this.cur);
    this.notes.disabled = pseudo;
    this.banner.hidden = !pseudo;
    if (pseudo) this.bannerText.textContent = this.cur === M.MASTER_ID ? t("Editing the slide master: shapes, pictures and text here appear on every slide.") : t("Editing the layout “{name}”: move or resize its placeholders; slides with this layout follow.", { name: t(M.layoutOf(this.cur.slice(M.LAYOUT_PREFIX.length)).name) });
    this.syncControls();
    this.anims?.refresh();
    if (this.anims) this.drawSelection();
    this.look?.refresh();
    this.app.emit("officestatus");
  }

  renderThumbs() {
    const deck = this.deck;
    const list = this.mode === "sorter" ? this.sorter : this.thumbs;
    const width = this.mode === "sorter" ? 220 : 160;
    const keep = new Set();
    for (const id of [...this.picked]) if (M.slideIndex(deck, id) < 0) this.picked.delete(id);
    const chosen = this.slideIds();
    let fold = false;
    const items = deck.slides.flatMap((s, i) => {
      const key = `${s.id}|${width}`;
      keep.add(key);
      let c = this.thumbCache.get(key);
      if (!c) this.thumbCache.set(key, (c = { id: s.id, width, box: h("div.of-sl-scaled"), seen: null }));
      const seen = [s, deck.theme, deck.size, deck.media, deck.master, i];
      c.stale ||= !c.seen || seen.some((x, k) => x !== c.seen[k]);
      c.seen = seen;
      const size = `${deck.size.w} ${deck.size.h}`;
      if (c.size !== size) Object.assign(c.box.style, { width: `${width}px`, height: `${Math.round((deck.size.h * width) / deck.size.w)}px`, background: deck.theme.bg });
      c.size = size;
      const title = M.slideTitle(s);
      if (s.section) fold = this.folded.has(s.id);
      const head = s.section ? [this.sectionHead(s, fold, c)] : [];
      if (fold && s.id !== this.cur) return head;
      const pick = chosen.length > 1 && chosen.includes(s.id), tr = s.transition.type;
      const sig = JSON.stringify([i, title, s.id === this.cur, !!s.hidden, pick, chosen.includes(s.id), tr]);
      if (c.sig !== sig) {
        c.sig = sig;
        c.item = h(`div.of-sl-thumb${s.id === this.cur ? ".is-current" : ""}${pick ? ".is-picked" : ""}${s.hidden ? ".is-hidden" : ""}`, { role: "option", "aria-selected": String(chosen.includes(s.id)), "data-id": s.id, draggable: "true", title: title || t("Slide {n}", { n: i + 1 }), "aria-label": `${t("Slide {n}", { n: i + 1 })}${title ? `: ${title}` : ""}` },
          h("span.of-sl-thumb__num", String(i + 1)), c.box, s.hidden ? h("sl-icon.of-sl-thumb__hidden", { name: "eye-slash", "aria-label": t("Hidden in the show") }) : null,
          tr !== "none" ? h("sl-icon.of-sl-thumb__tr", { name: "collection", "aria-label": t("Transition: {name}", { name: t(TRANSITION_LABELS[tr]) }) }) : null);
      }
      return [...head, c.item];
    });
    for (const [k, c] of this.thumbCache) {
      if (keep.has(k) || (c.width !== width && M.slideIndex(deck, c.id) >= 0)) continue;
      this.thumbWatch?.unobserve(c.box);
      this.thumbCache.delete(k);
    }
    const stay = new Set(items);
    for (const n of [...list.children]) if (!stay.has(n)) n.remove();
    let place = list.firstChild;
    for (const n of items) {
      if (n === place) place = place.nextSibling;
      else list.insertBefore(n, place);
    }
    this.watchThumbs();
    if (this.shownThumb !== `${this.cur} ${this.mode}`) {
      this.shownThumb = `${this.cur} ${this.mode}`;
      list.querySelector(".is-current")?.scrollIntoView?.({ block: "nearest" });
    }
  }

  sectionHead(s, fold, cache) {
    const n = M.sectionsOf(this.deck).find((x) => x.slides[0].id === s.id)?.slides.length || 0;
    const sig = JSON.stringify([s.section, fold, n]);
    if (cache.headSig === sig) return cache.head;
    const b = h("button.of-sl-section", { type: "button", "aria-expanded": String(!fold), "data-section": s.id, title: s.section }, h("sl-icon", { name: fold ? "chevron-right" : "chevron-down", "aria-hidden": "true" }), h("span", s.section), h("small", String(n)));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.folded.delete(s.id)) this.folded.add(s.id);
      this.renderThumbs();
    });
    b.addEventListener("dblclick", () => (this.goTo(s.id), this.run("slides.section")));
    cache.headSig = sig;
    return (cache.head = b);
  }
  /** The slides a command works on: the ones chosen in the list, or the current one. */
  slideIds() {
    return this.picked.size > 1 && this.picked.has(this.cur) ? this.deck.slides.filter((s) => this.picked.has(s.id)).map((s) => s.id) : [this.cur];
  }
  pickSlides(id, { range = false, toggle = false } = {}) {
    if (range) {
      const a = M.slideIndex(this.deck, this.cur), b = M.slideIndex(this.deck, id);
      this.picked = new Set(this.deck.slides.slice(Math.min(a, b), Math.max(a, b) + 1).map((s) => s.id));
    } else if (toggle) {
      if (!this.picked.size) this.picked.add(this.cur);
      if (id !== this.cur && this.picked.has(id)) this.picked.delete(id);
      else this.picked.add(id);
    }
    this.renderThumbs();
    this.app.emit("officestatus");
  }

  /** The small pictures of the slides are drawn after the slide itself, and only those that can be seen. */
  watchThumbs() {
    if (!this.thumbWatch && typeof IntersectionObserver === "function") {
      this.thumbWatch = new IntersectionObserver((list) => {
        for (const x of list) {
          const c = [...this.thumbCache.values()].find((y) => y.box === x.target);
          if (c) c.visible = x.isIntersecting;
        }
        this.drawThumbs();
      }, { rootMargin: "300px 0px" });
    }
    for (const c of this.thumbCache.values()) {
      if (c.watched) continue;
      c.watched = true;
      if (this.thumbWatch) this.thumbWatch.observe(c.box);
      else c.visible = true;
    }
    this.thumbTimer ||= setTimeout(() => this.drawThumbs(), 100);
  }
  drawThumbs() {
    clearTimeout(this.thumbTimer);
    this.thumbTimer = null;
    const deck = this.deck;
    const until = performance.now() + 8;
    for (const c of this.thumbCache.values()) {
      if (!c.stale || !c.visible) continue;
      const s = M.slideById(deck, c.id);
      if (!s) continue;
      if (performance.now() > until) {
        this.thumbTimer = setTimeout(() => this.drawThumbs(), 16);
        return;
      }
      c.stale = false;
      if (!c.node) c.box.append((c.node = h("div.of-sl-slide")));
      updateSlideNode(c.node, deck, s, this.urls.thumbs);
      c.node.style.transform = `scale(${c.width / deck.size.w})`;
      c.node.style.transformOrigin = "0 0";
    }
  }

  /** Shows the slide. `fresh`: also builds again what an animation or a gesture changed in the nodes. */
  renderStage(fresh = false) {
    const deck = this.deck;
    const first = !this.canvas;
    if (first) {
      this.canvas = h("div.of-sl-slide.of-sl-canvas");
      this.overlay = h("div.of-sl-overlay");
      this.canvas.append(this.overlay);
      this.frame = h("div.of-sl-frame", this.canvas);
      this.stage.replaceChildren(this.frame);
    }
    updateSlideNode(this.canvas, deck, this.slide, this.urls, { hints: true, fresh });
    this.canvas.classList.remove("is-playing");
    const size = `${deck.size.w} ${deck.size.h}`;
    if (first || size !== this.stageSize) this.fit();
    this.stageSize = size;
    this.drawSelection();
  }

  fit() {
    if (!this.canvas) return;
    const { w, h: hh } = this.deck.size;
    const pad = 32;
    const s = Math.max(0.05, Math.min((this.stage.clientWidth - pad) / w, (this.stage.clientHeight - pad) / hh)) * this.zoom;
    this.scale = Number.isFinite(s) && s > 0 ? s : 1;
    this.canvas.style.transform = `scale(${this.scale})`;
    this.frame.style.width = `${w * this.scale}px`;
    this.frame.style.height = `${hh * this.scale}px`;
    this.canvas.style.setProperty("--of-sl-inv", String(1 / this.scale));
    this.stage.classList.toggle("is-zoomed", this.zoom > 1);
    this.bar.update();
  }

  /** Zooms the canvas; 1 fits the slide into the window. `at`: the point (client px) that stays in place. */
  setZoom(z, at = null) {
    const p = at && this.toSlide(at);
    this.zoom = Math.max(1, Math.min(8, z));
    this.fit();
    if (!p) return;
    const r = this.canvas.getBoundingClientRect();
    this.stage.scrollLeft += r.left + p.x * this.scale - at.clientX;
    this.stage.scrollTop += r.top + p.y * this.scale - at.clientY;
    this.bar.update();
  }

  drawSelection() {
    if (!this.overlay) return;
    if (this.cropping && !this.sel.has(this.cropping)) this.cropping = null;
    this.guides = null;
    this.overlay.replaceChildren(...G.selectionFrames(this));
    if (this.anims && !this.editing) drawAnimMarks(this, this.overlay, this.anims.current);
    for (const n of this.canvas.querySelectorAll(".of-sl-el")) n.classList.toggle("is-selected", this.sel.has(n.dataset.id));
    this.bar.update();
  }

  syncControls() {
    const e = this.selected.find((x) => x.style) || null;
    const look = e ? M.textLook(this.deck, e) : null;
    // without a text the fields show the font of the presentation, grayed out
    this.fonts.set(look ? { family: look.font, size: look.size } : { family: this.deck.theme.body, off: true });
    for (const k of ["bold", "italic", "underline", "bullets"]) this.toggles[k].setAttribute("aria-pressed", String(!!look?.[k]));
    this.toggles.sorter.setAttribute("aria-pressed", String(this.mode === "sorter"));
    if (look) this.textColor.set(look.color);
    const f = this.selected[0];
    this.fillColor.set(f?.fill || null);
    this.lineColor.set(f?.stroke || null);
    this.bgColor.set(this.slide.background?.color || null);
  }

  statusText() {
    const i = M.slideIndex(this.deck, this.cur) + 1;
    const n = this.sel.size;
    const where = M.isPseudo(this.cur) ? (this.cur === M.MASTER_ID ? t("Slide master") : t(M.layoutOf(this.cur.slice(M.LAYOUT_PREFIX.length)).name)) : t("Slide {n} of {total}", { n: i, total: this.deck.slides.length });
    return `${where}${n ? ` · ${t("{n} selected", { n })}` : ""}`;
  }

  // ------------------------------------------------------------------ navigation and selection

  goTo(id, { focus = false } = {}) {
    if (!M.slideById(this.deck, id)) return;
    this.finishEditing();
    if (this.cur !== id) this.sel.clear();
    if (!this.picked.has(id)) this.picked.clear();
    if (!M.isPseudo(this.cur)) this.lastSlideIndex = M.slideIndex(this.deck, this.cur);
    this.cur = id;
    this.refresh();
    const i = M.slideIndex(this.deck, id);
    this.live.textContent = t("Slide {n} of {total}", { n: i + 1, total: this.deck.slides.length });
    if (focus) (this.mode === "sorter" ? this.sorter : this.thumbs).focus();
  }
  step(d) {
    const i = M.slideIndex(this.deck, this.cur) + d;
    if (i >= 0 && i < this.deck.slides.length) this.goTo(this.deck.slides[i].id);
  }
  /** `deep`: exactly these objects; otherwise the other members of their groups come along. */
  select(ids, add = false, deep = false) {
    this.lastTextSel = null;
    if (!add) this.sel.clear();
    for (const id of deep ? ids : O.withGroups(this.slide, ids)) this.sel.add(id);
    this.stopPreview();
    this.anims?.follow();
    this.drawSelection();
    this.syncControls();
    this.look?.follow();
    this.app.emit("officestatus");
  }

  wireThumbs(list) {
    list.addEventListener("click", (e) => {
      const th = e.target.closest(".of-sl-thumb");
      if (!th) return;
      if (e.shiftKey) return this.pickSlides(th.dataset.id, { range: true });
      if (e.ctrlKey || e.metaKey) return this.pickSlides(th.dataset.id, { toggle: true });
      this.picked.clear();
      this.goTo(th.dataset.id);
    });
    list.addEventListener("dblclick", (e) => {
      if (this.mode === "sorter" && e.target.closest(".of-sl-thumb")) this.run("slides.sorter");
    });
    list.addEventListener("contextmenu", (e) => {
      const th = e.target.closest(".of-sl-thumb");
      const head = e.target.closest(".of-sl-section");
      if (th || head) this.goTo(th?.dataset.id || head.dataset.section);
      officeContextMenu(this.app, e, "office-slides", { view: this, target: "thumb" });
    });
    list.addEventListener("keydown", (e) => {
      if (e.target.closest(".of-sl-section") && (e.key === "Enter" || e.key === " ")) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key;
      const grid = this.mode === "sorter" ? Math.max(1, Math.floor(this.sorter.clientWidth / 236)) : 1;
      let handled = true;
      if (e.altKey && (k === "ArrowUp" || k === "ArrowLeft")) this.run("slides.moveUp");
      else if (e.altKey && (k === "ArrowDown" || k === "ArrowRight")) this.run("slides.moveDown");
      else if (k === "ArrowUp" || (k === "ArrowLeft" && grid > 1)) this.step(k === "ArrowLeft" ? -1 : -grid);
      else if (k === "ArrowDown" || (k === "ArrowRight" && grid > 1)) this.step(k === "ArrowRight" ? 1 : grid);
      else if (k === "Home") this.goTo(this.deck.slides[0].id);
      else if (k === "End") this.goTo(this.deck.slides.at(-1).id);
      else if (k === "Delete" || k === "Backspace") this.run("slides.deleteSlide");
      else if (mod && k.toLowerCase() === "d") this.run("slides.duplicateSlide");
      else if (mod && k.toLowerCase() === "a") {
        this.picked = new Set(this.deck.slides.map((s) => s.id));
        this.renderThumbs();
      } else if (k === "Enter" && !mod) this.run(this.mode === "sorter" ? "slides.sorter" : "slides.newSlide");
      else handled = false;
      if (handled) e.preventDefault();
      if (handled) list.focus();
    });
    let dragId = null;
    list.addEventListener("dragstart", (e) => {
      const th = e.target.closest(".of-sl-thumb");
      if (!th) return;
      dragId = th.dataset.id;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", t("Slide {n}", { n: M.slideIndex(this.deck, dragId) + 1 }));
    });
    const thumbs = () => [...list.querySelectorAll(".of-sl-thumb")];
    /** The thumbnail before which a slide would land; past the last one, -1. */
    const dropIndex = (e) => {
      const items = thumbs();
      for (let i = 0; i < items.length; i++) {
        const r = items[i].getBoundingClientRect();
        const before = this.mode === "sorter" ? e.clientY < r.bottom && (e.clientY < r.top || e.clientX < r.left + r.width / 2) : e.clientY < r.top + r.height / 2;
        if (before) return i;
      }
      return -1;
    };
    list.addEventListener("dragover", (e) => {
      if (!dragId) return;
      e.preventDefault();
      const i = dropIndex(e);
      list.querySelectorAll(".is-drop").forEach((n) => n.classList.remove("is-drop"));
      thumbs()[i]?.classList.add("is-drop");
    });
    list.addEventListener("drop", (e) => {
      if (!dragId) return;
      e.preventDefault();
      const at = dropIndex(e);
      const ids = this.picked.has(dragId) && this.picked.size > 1 ? [...this.picked] : [dragId];
      const before = at < 0 ? null : thumbs()[at].dataset.id;
      const rest = this.deck.slides.filter((s) => !ids.includes(s.id));
      // the place in front of the slide under the pointer, or of the next one that stays
      const next = before && this.deck.slides.slice(M.slideIndex(this.deck, before)).find((s) => !ids.includes(s.id));
      const moved = M.moveSlides(this.deck, ids, next ? rest.indexOf(next) : rest.length);
      if (moved.slides.some((s, i) => s.id !== this.deck.slides[i].id)) this.commit("Move Slide", moved);
      dragId = null;
    });
    list.addEventListener("dragend", () => {
      dragId = null;
      list.querySelectorAll(".is-drop").forEach((n) => n.classList.remove("is-drop"));
    });
  }

  // ------------------------------------------------------------------ canvas interaction

  toSlide(ev) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / this.scale, y: (ev.clientY - r.top) / this.scale };
  }

  wireStage() {
    const st = this.stage;
    st.addEventListener("pointerdown", (ev) => {
      if (this.animPlayer) return this.stopPreview(); // a click ends the preview
      if (ev.button !== 0 || this.editing?.node.contains(ev.target)) return;
      if (this.editing) this.finishEditing();
      const handle = ev.target.closest?.(".of-sl-handle");
      if (handle) return G.startHandle(this, ev, handle.dataset.handle);
      if (ev.target.closest?.(".of-sl-crop-grip")) return G.moveCrop(this, ev);
      const elNode = ev.target.closest?.(".of-sl-el");
      if (!elNode || !this.canvas.contains(elNode)) {
        if (this.canvas?.contains(ev.target) || ev.target === st || ev.target === this.frame) this.startMarquee(ev);
        return;
      }
      const id = elNode.dataset.id;
      if (this.painter) return this.paintFormat(id);
      if (this.cropping === id) return G.moveCrop(this, ev);
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        const own = O.withGroups(this.slide, [id]);
        if (this.sel.has(id)) this.select([...this.sel].filter((x) => !own.includes(x)), false, true);
        else this.select([id], true);
      } else if (!this.sel.has(id)) this.select([id]);
      st.focus({ preventScroll: true });
      G.startMove(this, ev);
    });
    st.addEventListener("wheel", (ev) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      this.setZoom(this.zoom * Math.exp(-ev.deltaY / 300), ev);
    }, { passive: false });
    st.addEventListener("scroll", () => this.bar.update(), { passive: true });
    st.addEventListener("dblclick", (ev) => {
      // pointer capture during the first click retargets the event to the stage: hit-test the point instead
      const hit = document.elementFromPoint(ev.clientX, ev.clientY) || ev.target;
      const elNode = hit.closest?.(".of-sl-el");
      if (!elNode || this.cropping) return void G.endCrop(this);
      const e = this.slide.elements.find((x) => x.id === elNode.dataset.id);
      if (e?.type === "image") return G.startCrop(this, e.id);
      if (e?.group && (e.type === "chart" || (e.type === "shape" && e.shape === "line"))) return this.select([e.id], false, true);
      this.editText(elNode.dataset.id, hit.closest("td, th"));
    });
    st.addEventListener("contextmenu", (ev) => {
      const elNode = ev.target.closest?.(".of-sl-el");
      if (elNode && !this.sel.has(elNode.dataset.id)) this.select([elNode.dataset.id]);
      if (!elNode && !ev.target.closest(".of-sl-sel")) this.select([]);
      officeContextMenu(this.app, ev, "office-slides", { view: this, target: this.sel.size ? "element" : "slide" });
    });
    st.addEventListener("keydown", (ev) => this.onKey(ev));
    // the frame shows where the keyboard is after Tab, not after a shortcut during work with the mouse
    st.addEventListener("keyup", (ev) => ev.key === "Tab" && ev.target === st && !this.sel.size && (st.dataset.ring = "1"));
    st.addEventListener("blur", () => delete st.dataset.ring);
    st.addEventListener("pointerdown", () => delete st.dataset.ring, true);
    st.addEventListener("paste", (ev) => this.onPaste(ev));
    st.addEventListener("dragover", (ev) => ev.dataTransfer?.types?.includes("Files") && ev.preventDefault());
    st.addEventListener("drop", async (ev) => {
      const files = [...(ev.dataTransfer?.files || [])].filter((f) => /^image\//.test(f.type));
      if (!files.length) return;
      ev.preventDefault();
      const p = this.toSlide(ev);
      for (const f of files) await this.insertImageBytes(new Uint8Array(await f.arrayBuffer()), f.name, p);
    });
  }

  /** Live preview of element boxes during a gesture (DOM only); the model changes once at the end. */
  preview(boxes) {
    const all = this.overlay.querySelector(".of-sl-sel.is-all");
    if (all && boxes.length > 1) {
      const b = M.bounds(boxes.map((x) => x[1]));
      Object.assign(all.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    }
    for (const [id, b] of boxes) {
      for (const n of [this.canvas.querySelector(`.of-sl-el[data-id="${CSS.escape(id)}"]`), this.overlay.querySelector(`.of-sl-sel[data-id="${CSS.escape(id)}"]`)]) {
        if (!n) continue;
        if (n.classList.contains("of-sl-el")) touch(n); // the model may stay as it was
        n.style.left = `${b.x}px`;
        n.style.top = `${b.y}px`;
        n.style.width = `${b.w}px`;
        n.style.height = `${Math.max(1, b.h)}px`;
        n.style.transform = `rotate(${b.rot || 0}deg)${n.classList.contains("of-sl-el") && (b.flipH || b.flipV) ? ` scale(${b.flipH ? -1 : 1}, ${b.flipV ? -1 : 1})` : ""}`;
        const e = this.slide.elements.find((x) => x.id === id);
        if (n.classList.contains("of-sl-sel")) {
          if (this.cropping === id) n.querySelector(".of-sl-ghost")?.replaceWith(G.ghost(this, { ...e, ...b }));
        } else if (e && (b.w !== e.w || b.h !== e.h || b.crop !== e.crop || n.dataset.resized)) {
          n.dataset.resized = "1"; // outlines, crops and lettering follow the new size
          const next = elementNode(this.deck, { ...e, ...b }, this.urls, { hints: true });
          keepPicture(n, next);
          n.replaceChildren(...next.childNodes);
        }
      }
    }
  }

  gesture(ev, onMove, onEnd) {
    const st = this.stage;
    st.setPointerCapture?.(ev.pointerId);
    const start = this.toSlide(ev);
    const move = (e) => {
      this.busy = true;
      this.bar.el.hidden = true;
      onMove(this.toSlide(e), start, e);
    };
    const up = (e) => {
      this.busy = false;
      this.cancelGesture = null;
      st.removeEventListener("pointermove", move);
      st.removeEventListener("pointerup", up);
      st.removeEventListener("pointercancel", up);
      if (e.type === "cancel") return this.renderStage(true);
      onEnd(this.toSlide(e), start, e);
    };
    this.cancelGesture = () => up({ type: "cancel" });
    st.addEventListener("pointermove", move);
    st.addEventListener("pointerup", up);
    st.addEventListener("pointercancel", up);
  }

  startMarquee(ev) {
    const add = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    if (!add) this.select([]);
    this.stage.focus({ preventScroll: true });
    const rect = h("div.of-sl-marquee");
    let moved = false;
    this.gesture(ev, (p, s) => {
      moved = true;
      if (!rect.isConnected) this.overlay.append(rect);
      Object.assign(rect.style, { left: `${Math.min(p.x, s.x)}px`, top: `${Math.min(p.y, s.y)}px`, width: `${Math.abs(p.x - s.x)}px`, height: `${Math.abs(p.y - s.y)}px` });
    }, (p, s) => {
      rect.remove();
      if (!moved) return;
      const x0 = Math.min(p.x, s.x), x1 = Math.max(p.x, s.x), y0 = Math.min(p.y, s.y), y1 = Math.max(p.y, s.y);
      this.select(this.slide.elements.filter((e) => e.x >= x0 && e.y >= y0 && e.x + e.w <= x1 && e.y + e.h <= y1).map((e) => e.id), add);
    });
  }

  // ------------------------------------------------------------------ text editing

  editText(id, cell = null) {
    const e = this.slide.elements.find((x) => x.id === id);
    if (!e || e.type === "image" || e.type === "chart" || (e.type === "shape" && e.shape === "line")) return;
    this.finishEditing();
    this.select([id], false, true);
    const node = this.canvas.querySelector(`.of-sl-el[data-id="${CSS.escape(id)}"]`);
    let target;
    if (e.type === "table") {
      target = cell || node.querySelector("td, th");
      if (!target) return;
    } else {
      target = node.querySelector(".of-sl-txt");
      if (!e.text) target.replaceChildren(h("div.of-sl-p", "​"));
    }
    target.contentEditable = "plaintext-only";
    if (target.contentEditable !== "plaintext-only") target.contentEditable = "true";
    target.classList.add("is-editing");
    target.spellcheck = true;
    this.editing = { id, node: target, cell: e.type === "table" ? [+target.dataset.r, +target.dataset.c] : null };
    this.drawSelection();
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    target.addEventListener("blur", () => {
      // remember the selected characters: a ribbon click (bold, color …) formats them after the box lost focus
      const r = this.editing?.node === target && !this.editing.cell ? SlidesView.selectionOffsets(target) : null;
      this.finishEditing();
      this.lastTextSel = r && r.end > r.start ? { id, slide: this.slide.id, ...r } : null;
    }, { once: true });
    target.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.altKey) return; // app shortcuts such as comments
      ev.stopPropagation();
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.finishEditing();
        this.stage.focus();
      } else if (ev.key === "Tab" && this.editing?.cell) {
        ev.preventDefault();
        const [r, c] = this.editing.cell;
        const rows = e.rows;
        const nc = ev.shiftKey ? c - 1 : c + 1;
        const pos = nc >= rows[0].length ? [r + 1, 0] : nc < 0 ? [r - 1, rows[0].length - 1] : [r, nc];
        this.finishEditing();
        const next = this.canvas.querySelector(`.of-sl-el[data-id="${CSS.escape(id)}"] [data-r="${pos[0]}"][data-c="${pos[1]}"]`);
        if (next) this.editText(id, next);
      } else if (ev.key === "Tab" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        // Tab / Shift+Tab: list level of the paragraphs in the selection
        ev.preventDefault();
        const r = SlidesView.selectionOffsets(target) || { start: 0, end: 0 };
        this.finishEditing();
        this.changeLevel(id, r, ev.shiftKey ? -1 : 1);
      } else if ((ev.ctrlKey || ev.metaKey) && ["b", "i", "u"].includes(ev.key.toLowerCase())) {
        ev.preventDefault();
        const r = this.editing?.cell ? null : SlidesView.selectionOffsets(target);
        if (r && r.end > r.start) {
          const key = { b: "bold", i: "italic", u: "underline" }[ev.key.toLowerCase()];
          this.finishEditing();
          this.formatRange(id, r, key);
        } else this.run({ b: "slides.bold", i: "slides.italic", u: "slides.underline" }[ev.key.toLowerCase()]);
      }
    });
  }

  /** Character offsets { start, end } of the DOM selection inside an edited text block (paragraph divs + "\n"). */
  static selectionOffsets(node) {
    const sel = getSelection();
    if (!sel?.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (!node.contains(r.startContainer) || !node.contains(r.endContainer)) return null;
    const at = (container, offset) => {
      let base = 0;
      const kids = [...node.childNodes];
      for (const p of kids) {
        if (p === container || p.contains(container)) {
          const pre = document.createRange();
          pre.selectNodeContents(p);
          pre.setEnd(container, offset);
          return base + pre.toString().replace(/​/g, "").length;
        }
        base += (p.textContent || "").replace(/​/g, "").length + 1;
      }
      return container === node ? kids.slice(0, offset).reduce((n, p) => n + (p.textContent || "").replace(/​/g, "").length + 1, 0) : 0;
    };
    const a = at(r.startContainer, r.startOffset), b = at(r.endContainer, r.endOffset);
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }

  /** Selects characters [start, end) of an edited text block. */
  static selectOffsets(node, start, end) {
    const find = (pos) => {
      let base = 0;
      for (const p of node.childNodes) {
        const len = (p.textContent || "").replace(/​/g, "").length;
        if (pos <= base + len) {
          const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          let left = pos - base;
          for (let tn = walker.nextNode(); tn; tn = walker.nextNode()) {
            if (left <= tn.length) return [tn, left];
            left -= tn.length;
          }
          return [p, p.childNodes.length];
        }
        base += len + 1;
      }
      return [node, node.childNodes.length];
    };
    const range = document.createRange();
    range.setStart(...find(start));
    range.setEnd(...find(end));
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /**
   * Formats characters of a text box: `key` toggles bold/italic/underline (from the first character's look) or
   * `patch` sets values ({ color }). Then editing resumes with the same characters selected.
   */
  formatRange(id, r, key, patch = null) {
    const e = this.slide.elements.find((x) => x.id === id);
    if (!e || typeof e.text !== "string") return;
    if (key) {
      const cur = M.spanFormatAt(e, r.start)[key] ?? M.textLook(this.deck, e)[key];
      patch = { [key]: !cur };
    }
    this.commit("Format Text", M.formatText(this.deck, this.slide.id, id, r.start, r.end, patch));
    this.editText(id);
    if (this.editing) SlidesView.selectOffsets(this.editing.node, r.start, r.end);
  }

  /** Raises (+1) or lowers (-1) the list level of the paragraphs in characters r of a text box, then resumes editing. */
  changeLevel(id, r, delta) {
    const e = this.slide.elements.find((x) => x.id === id);
    if (!e || typeof e.text !== "string") return;
    this.commit(delta > 0 ? "Increase List Level" : "Decrease List Level", M.setLevels(this.deck, this.slide.id, id, r.start, r.end, { delta }));
    this.editText(id);
    if (this.editing) SlidesView.selectOffsets(this.editing.node, r.start, r.end);
  }

  /** Text of a contenteditable block: one paragraph per child div (the browser adds divs/brs while typing). */
  static readText(node) {
    const parts = [];
    for (const c of node.childNodes) parts.push((c.innerText ?? c.textContent ?? "").replace(/\n$/, ""));
    return parts.join("\n").replace(/​/g, "").replace(/\r/g, "");
  }

  finishEditing() {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    ed.node.contentEditable = "false";
    touch(ed.node.closest(".of-sl-el"));
    const text = ed.node.querySelector("div") ? SlidesView.readText(ed.node) : (ed.node.innerText || "").replace(/​/g, "");
    const e = this.slide.elements.find((x) => x.id === ed.id);
    if (!e) return this.refresh();
    if (ed.cell) {
      const rows = e.rows.map((r) => r.slice());
      rows[ed.cell[0]][ed.cell[1]] = text;
      if (JSON.stringify(rows) !== JSON.stringify(e.rows)) return this.commit("Edit Table", M.updateElements(this.deck, this.slide.id, [e.id], { rows }));
    } else if (text !== e.text) return this.commit("Edit Text", M.updateElements(this.deck, this.slide.id, [e.id], { text }));
    this.refresh();
  }

  // ------------------------------------------------------------------ keyboard and clipboard

  onKey(ev) {
    if (this.editing) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.altKey) return; // app shortcuts such as comments
    const k = ev.key;
    const nudge = ev.shiftKey ? 10 : 1;
    const arrows = { ArrowLeft: [-nudge, 0], ArrowRight: [nudge, 0], ArrowUp: [0, -nudge], ArrowDown: [0, nudge] };
    let handled = true;
    if (arrows[k] && this.sel.size && !mod) {
      const [dx, dy] = arrows[k];
      this.commit("Move", M.updateElements(this.deck, this.slide.id, [...this.sel], (e) => ({ x: e.x + dx, y: e.y + dy })), { coalesce: `nudge:${[...this.sel].join(",")}` });
    } else if ((k === "Delete" || k === "Backspace") && this.sel.size) this.run("slides.delete");
    else if (k === "Escape") {
      if (this.cancelGesture) this.cancelGesture();
      else if (this.painter) this.setPainter(null);
      else if (!G.endCrop(this)) this.select([]);
    } else if (k === "Enter" && this.cropping) G.endCrop(this);
    else if (k === "Enter" && this.sel.size === 1) this.editText([...this.sel][0]);
    else if (k === "Tab" && this.slide.elements.length) {
      const els = this.slide.elements;
      const step = ev.shiftKey ? -1 : 1;
      const mine = els.map((e, i) => (this.sel.has(e.id) ? i : -1)).filter((i) => i >= 0);
      let i = mine.length ? mine.at(step) + step : step > 0 ? 0 : els.length - 1;
      if (step > 0 && mine.length) i = mine.at(-1) + 1;
      else if (mine.length) i = mine[0] - 1;
      this.select([els[(i + els.length) % els.length].id]);
    } else if (k === "PageDown" || (!this.sel.size && (k === "ArrowDown" || k === "ArrowRight"))) this.step(1);
    else if (k === "PageUp" || (!this.sel.size && (k === "ArrowUp" || k === "ArrowLeft"))) this.step(-1);
    else if (mod && k.toLowerCase() === "a") this.select(this.slide.elements.map((e) => e.id));
    else if (mod && k.toLowerCase() === "d") this.run("slides.duplicate");
    else if (mod && k.toLowerCase() === "g") this.run(ev.shiftKey ? "slides.ungroup" : "slides.group");
    else if (mod && ev.shiftKey && k.toLowerCase() === "c") this.run("slides.copyFormat");
    else if (mod && ev.shiftKey && k.toLowerCase() === "v") this.run("slides.pasteFormat");
    else if (mod && (k === "+" || k === "=")) this.setZoom(this.zoom * 1.25);
    else if (mod && k === "-") this.setZoom(this.zoom / 1.25);
    else if (mod && k === "0") this.setZoom(1);
    else if (mod && k.toLowerCase() === "c") this.run("slides.copy");
    else if (mod && k.toLowerCase() === "x") this.run("slides.cut");
    else if (mod && ["b", "i", "u"].includes(k.toLowerCase())) this.run({ b: "slides.bold", i: "slides.italic", u: "slides.underline" }[k.toLowerCase()]);
    else if (mod && ev.shiftKey && k === "]") this.run("slides.front");
    else if (mod && ev.shiftKey && k === "[") this.run("slides.back");
    else if (mod && k === "]") this.run("slides.forward");
    else if (mod && k === "[") this.run("slides.backward");
    else if (mod && k.toLowerCase() === "m") this.run("slides.newSlide");
    else if (k === "F5") this.run(ev.altKey ? "slides.presenterView" : ev.shiftKey ? "slides.presentCurrent" : "slides.present");
    else handled = false;
    if (handled) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  }

  copy(cut = false) {
    const els = this.selected;
    if (!els.length) return;
    const media = {};
    for (const e of els) if (e.media && this.deck.media[e.media]) media[e.media] = this.deck.media[e.media];
    clipboard = { elements: els.map((e) => ({ ...e })), media };
    const text = els.map((e) => e.text || (e.rows ? e.rows.map((r) => r.join("\t")).join("\n") : "")).filter(Boolean).join("\n");
    import("../toolkit/clipboard.js").then((m) => m.writeClipboard({ text: text || " ", json: { openfini: "slides", count: els.length } })).catch(() => {});
    if (cut) this.commit("Cut", M.deleteElements(this.deck, this.slide.id, els.map((e) => e.id)));
  }

  async onPaste(ev) {
    if (this.editing) return;
    const items = [...(ev.clipboardData?.items || [])];
    const img = items.find((i) => i.type.startsWith("image/"));
    if (img) {
      ev.preventDefault();
      const f = img.getAsFile();
      return this.insertImageBytes(new Uint8Array(await f.arrayBuffer()), f.name || "Pasted image");
    }
    const text = ev.clipboardData?.getData("text/plain") || "";
    ev.preventDefault();
    if (clipboard && (!text.trim() || clipboard.elements.some((e) => (e.text || "").trim() && text.includes(e.text.trim())) || text === " ")) return this.paste();
    if (text.trim()) this.insertElement("Paste", { type: "text", x: 80, y: 80, w: Math.min(this.deck.size.w - 160, 600), h: 120, text: text.replace(/\r\n?/g, "\n") });
  }

  paste() {
    if (!clipboard) return;
    let deck = { ...this.deck, media: { ...this.deck.media, ...clipboard.media } };
    const ids = [];
    for (const e of M.regroup(clipboard.elements)) {
      const r = M.addElement(deck, this.slide.id, { ...e, id: M.newId(), twin: undefined, x: e.x + 16, y: e.y + 16 });
      deck = r.deck;
      ids.push(r.id);
    }
    clipboard = { ...clipboard, elements: clipboard.elements.map((e) => ({ ...e, x: e.x + 16, y: e.y + 16 })) };
    this.commit("Paste", deck);
    this.select(ids);
  }

  // ------------------------------------------------------------------ inserting

  insertElement(label, el) {
    const r = M.addElement(this.deck, this.slide.id, el);
    this.commit(label, r.deck);
    this.select([r.id]);
    this.stage.focus({ preventScroll: true });
    return r.id;
  }

  insertText() {
    const { w, h: hh } = this.deck.size;
    const id = this.insertElement("Insert Text Box", { type: "text", x: Math.round(w / 2 - 200), y: Math.round(hh / 2 - 40), w: 400, h: 80, text: "" });
    this.editText(id);
  }

  /** The middle of the slide, or beside it when something was just put there. */
  freeSpot(w, hh) {
    const at = { x: Math.round((this.deck.size.w - w) / 2), y: Math.round((this.deck.size.h - hh) / 2) };
    while (at.x + w < this.deck.size.w && this.slide.elements.some((e) => Math.abs(e.x - at.x) < 4 && Math.abs(e.y - at.y) < 4)) {
      at.x += 24;
      at.y += 24;
    }
    return at;
  }

  insertShape(shape = "rect") {
    const line = shape === "line";
    const square = ["ellipse", "star", "heart", "ring", "plus", "pentagon", "octagon", "diamond"].includes(shape);
    const w = square ? 160 : 200, hh = line ? 0 : square ? 160 : shape === "pill" ? 64 : 130;
    this.insertElement("Insert Shape", { type: "shape", shape, ...this.freeSpot(w, hh), w, h: hh, fill: line ? null : this.deck.theme.accent, stroke: line ? this.deck.theme.text : null, strokeWidth: line ? 3 : 0, style: { size: 28, align: "center", valign: "middle", color: line ? null : L.inkOn(this.deck.theme.accent) } });
  }

  insertTable(rows = 3, cols = 3) {
    const { w } = this.deck.size;
    this.insertElement("Insert Table", { type: "table", x: 60, y: 140, w: w - 120, h: rows * 44, grid: "rows", rows: Array.from({ length: rows }, () => Array(cols).fill("")), style: { size: 18 } });
  }

  async insertImageBytes(bytes, name = "image", at = null) {
    const { sniffImage, imageSize } = await import("../../engine/office/media.js");
    const mime = sniffImage(bytes, name);
    if (!mime) return this.app.toast(t("“{name}” is not a picture OpenFini can place.", { name }), "warning");
    const sz = imageSize(bytes, mime) || { w: 400, h: 300 };
    const { w: W, h: H } = this.deck.size;
    const k = Math.min(1, (W * 0.6) / (sz.w || 1), (H * 0.6) / (sz.h || 1));
    const w = Math.round((sz.w || 400) * k), hh = Math.round((sz.h || 300) * k);
    const m = M.addMedia(this.deck, { bytes, mime, name, w: sz.w, h: sz.h });
    const r = M.addElement(m.deck, this.slide.id, { type: "image", media: m.id, x: Math.round(at ? at.x - w / 2 : (W - w) / 2), y: Math.round(at ? at.y - hh / 2 : (H - hh) / 2), w, h: hh });
    this.commit("Insert Picture", r.deck);
    this.select([r.id]);
  }

  // ------------------------------------------------------------------ formatting helpers used by commands

  /** Applies a patch to the selection, or to every text element of the slide when nothing is selected. */
  format(patch, label = "Format", opts) {
    const ts = this.lastTextSel;
    if (ts && ts.slide === this.slide.id && patch.style && !patch.fill && !patch.stroke && Object.keys(patch.style).every((k) => M.SPAN_KEYS.includes(k))) {
      this.lastTextSel = null;
      return this.formatRange(ts.id, ts, null, patch.style);
    }
    const ids = this.sel.size ? [...this.sel] : patch.style ? this.slide.elements.filter((e) => e.style).map((e) => e.id) : [];
    if (!ids.length) return;
    if (this.editing) this.finishEditing();
    this.commit(label, M.updateElements(this.deck, this.slide.id, ids, (e) => this.fitPatch(e, patch)), opts);
  }
  /** Leaves out what an object cannot have: a fill for lines and pictures, a mask for anything but pictures. */
  fitPatch(e, patch) {
    const p = { ...patch };
    if (e.type === "image" || e.type === "chart" || (e.type === "shape" && e.shape === "line")) (delete p.fill, delete p.gradient);
    if (e.type !== "image") (delete p.mask, delete p.crop);
    if (e.type === "image" && e.w !== undefined && "mask" in p && ["ellipse", "ring", "star", "heart", "pentagon", "octagon", "plus"].includes(p.mask) && !e.mask) {
      // round and star shapes start from a square part of the picture
      const m = this.deck.media[e.media], side = Math.min(e.w, e.h);
      if (m?.w) Object.assign(p, { crop: L.refitCrop(e, m.w, m.h, side, side), x: Math.round(e.x + (e.w - side) / 2), y: Math.round(e.y + (e.h - side) / 2), w: side, h: side });
    }
    if (p.style && !e.style) delete p.style;
    return p;
  }

  // ------------------------------------------------------------------ format painter, crop, picture backgrounds

  /** With a format in hand the next click on an object applies it; Escape puts it down. */
  setPainter(f) {
    this.painter = f;
    this.stage.classList.toggle("is-painting", !!f);
    if (f) this.app.toast(t("Click an object to give it this look."), "primary", 3000);
    this.bar.update();
  }
  paintFormat(id) {
    const f = this.painter;
    this.setPainter(null);
    this.select([id]);
    this.commit("Paste Format", O.applyFormat(this.deck, this.slide.id, [...this.sel], f));
  }
  toggleCrop() {
    if (this.cropping) G.endCrop(this);
    else G.startCrop(this, this.selected.find((e) => e.type === "image")?.id);
  }
  setCrop(crop) {
    const e = this.selected[0];
    const f = L.cropBox(e);
    this.commit("Crop", M.updateElements(this.deck, this.slide.id, [e.id], crop ? { crop } : { crop: null, x: Math.round(e.x + f.x), y: Math.round(e.y + f.y), w: Math.round(f.w), h: Math.round(f.h) }));
  }
  /** Makes a picture fill the whole slide, behind everything else. */
  fillSlide() {
    const e = this.selected.find((x) => x.type === "image");
    const m = e && this.deck.media[e.media];
    if (!e) return;
    const { w, h: hh } = this.deck.size;
    const d = M.updateElements(this.deck, this.slide.id, [e.id], { x: 0, y: 0, w, h: hh, rot: 0, mask: null, crop: m?.w ? L.coverCrop(m.w, m.h, w, hh) : null });
    this.commit("Fill the Slide", M.arrange(d, this.slide.id, [e.id], "back"));
  }
  async replaceImage(bytes, name) {
    const { sniffImage, imageSize } = await import("../../engine/office/media.js");
    const e = this.selected.find((x) => x.type === "image");
    const mime = sniffImage(bytes, name);
    if (!e || !mime) return this.app.toast(t("“{name}” is not a picture OpenFini can place.", { name }), "warning");
    const sz = imageSize(bytes, mime) || { w: 0, h: 0 };
    const m = M.addMedia(this.deck, { bytes, mime, name, w: sz.w, h: sz.h });
    this.commit("Replace Picture", M.updateElements(m.deck, this.slide.id, [e.id], { media: m.id, crop: L.coverCrop(sz.w, sz.h, e.w, e.h) }));
  }

  toggleStyle(key, label) {
    const ts = this.lastTextSel;
    if (ts && ts.slide === this.slide.id && M.SPAN_KEYS.includes(key)) {
      this.lastTextSel = null;
      return this.formatRange(ts.id, ts, key);
    }
    const first = this.selected.find((e) => e.style);
    if (!first) return;
    this.format({ style: { [key]: !first.style[key] } }, label);
  }

  /** Opens the master ("@master") or a layout ("@layout:<id>") for editing, or a slide id to leave. */
  editMaster(target = M.MASTER_ID) {
    if (this.mode === "sorter") this.setSorter(false);
    this.goTo(target);
  }
  closeMaster() {
    if (M.isPseudo(this.cur)) this.goTo(this.deck.slides[Math.max(0, Math.min(this.deck.slides.length - 1, this.lastSlideIndex || 0))].id);
  }

  /** Theme gallery: preview cards of every theme, then colors and fonts to fine-tune; applies to the whole deck. */
  themeDialog() {
    const cur = this.deck.theme;
    const state = { id: cur.id, bg: cur.bg, text: cur.text, accent: cur.accent, accent2: cur.accent2, heading: cur.heading, body: cur.body };
    const inputs = {};
    const card = (th) => h("button.of-sl-theme", { type: "button", "data-id": th.id, "aria-pressed": String(th.id === state.id), style: { background: th.bg, color: th.text, fontFamily: `"${th.heading}", sans-serif` }, onclick: () => pickTheme(th) },
      h("span.of-sl-theme__title", "Aa"), h("span.of-sl-theme__bars", h("i", { style: { background: th.accent } }), h("i", { style: { background: th.accent2 } })), h("span.of-sl-theme__name", t(th.name)));
    const gallery = h("div.of-sl-themes", { role: "group", "aria-label": t("Themes") }, ...M.THEMES.map(card));
    const preview = h("div.of-sl-theme-preview");
    const draw = () => {
      const deck = { ...this.deck, theme: { ...cur, ...state } };
      preview.replaceChildren(scaledSlide(deck, this.deck.slides.find((s) => !s.hidden) || this.deck.slides[0], this.urls, 280));
      for (const b of gallery.children) b.setAttribute("aria-pressed", String(b.dataset.id === state.id));
    };
    const pickTheme = (th) => {
      Object.assign(state, { id: th.id, bg: th.bg, text: th.text, accent: th.accent, accent2: th.accent2, heading: th.heading, body: th.body });
      for (const [k, el] of Object.entries(inputs)) el.value = state[k];
      draw();
    };
    const colorField = (k, label) => h("label.of-ofield", h("span", t(label)), (inputs[k] = h("input", { type: "color", value: state[k], oninput: (e) => ((state[k] = e.target.value), draw()) })));
    const fontField = (k, label) => h("label.of-ofield", h("span", t(label)), (inputs[k] = h("input.of-oinput", { value: state[k], maxlength: 80, onchange: (e) => ((state[k] = e.target.value.trim() || state[k]), draw()) })));
    const fields = h("div.of-sl-theme-fields", colorField("bg", "Background"), colorField("text", "Text"), colorField("accent", "Accent"), colorField("accent2", "Second accent"), fontField("heading", "Heading font"), fontField("body", "Body font"));
    draw();
    openDialog({
      title: t("Themes"),
      body: h("div.of-oform", gallery, h("div.of-sl-theme-row", preview, fields)),
      width: 640,
      buttons: [
        { label: t("Cancel"), onClick: (c) => c() },
        { label: t("Apply to all slides"), variant: "primary", onClick: (c) => {
          c();
          const { id, ...over } = state;
          this.commit("Apply Theme", M.applyTheme(this.deck, id, over));
        } },
      ],
    });
  }

  footerDialog() {
    const f = this.deck.master.footer;
    const text = h("sl-input", { label: t("Footer text"), value: f.text, maxlength: 300 });
    const auto = h("sl-checkbox", { checked: f.autoDate }, t("Date that updates automatically"));
    const now = new Date();
    const fmt = h("select.of-oinput", { "aria-label": t("Date format") }, M.DATE_FORMATS.map((k) => h("option", { value: k }, M.footerDate({ dateFormat: k }, now))));
    fmt.value = f.dateFormat || "long";
    const date = h("sl-input", { label: t("Fixed date"), value: f.date, placeholder: t("Any text, for example 5 November 2026"), maxlength: 80 });
    const sync = () => {
      fmt.disabled = !auto.checked;
      date.disabled = auto.checked;
    };
    auto.addEventListener("sl-change", sync);
    sync();
    const number = h("sl-checkbox", { checked: f.number }, t("Slide number"));
    const skip = h("sl-checkbox", { checked: f.skipTitle }, t("Don’t show on title slides"));
    openDialog({
      title: t("Header and footer"),
      body: h("div.of-oform", text, auto, h("label.of-ofield", h("span", t("Date format")), fmt), date, number, skip),
      width: 440,
      buttons: [
        { label: t("Cancel"), onClick: (c) => c() },
        { label: t("Apply to all"), variant: "primary", onClick: (c) => (c(), this.commit("Header and Footer", M.setFooter(this.deck, { text: text.value, date: date.value, autoDate: auto.checked, dateFormat: fmt.value, number: number.checked, skipTitle: skip.checked }))) },
      ],
    });
  }

  async chartDialog() {
    const sheets = this.app.docs.filter((d) => d.office?.kind === "sheet");
    if (!sheets.length) return this.app.toast(t("Open the spreadsheet with the data first, then insert the chart."), "warning", 6000);
    const docSel = h("select.of-oinput", { "aria-label": t("Spreadsheet") }, sheets.map((d) => h("option", { value: d.name }, d.name)));
    const range = h("input.of-oinput", { "aria-label": t("Range"), placeholder: "A1:D5" });
    const type = h("select.of-oinput", { "aria-label": t("Chart type") }, CHART_ITEMS.map((k) => h("option", { value: k.value }, t(k.label))));

    const title = h("input.of-oinput", { "aria-label": t("Chart title") });
    const field = (label, el) => h("label.of-ofield", h("span", t(label)), el);
    openDialog({
      title: t("Chart from spreadsheet"),
      body: h("div.of-oform", field("Spreadsheet", docSel), field("Range", range), field("Chart type", type), field("Chart title", title), h("p.of-hint", t("First row: series names; first column: categories. Leave the range empty for the used range. The chart keeps a copy of the data; Refresh chart data updates it."))),
      width: 480,
      buttons: [
        { label: t("Cancel"), onClick: (c) => c() },
        { label: t("Insert"), variant: "primary", onClick: (c) => (c(), this.insertChartFrom({ spreadsheet: docSel.value, range: range.value.trim(), type: type.value, title: title.value.trim() }).catch((e) => this.app.toast(e.message, "danger", 6000))) },
      ],
    });
  }

  async insertChartFrom(opts) {
    const { chartFromSheet } = await import("./sheet-link.js");
    const r = await chartFromSheet(this.app, opts);
    const { w, h: hh } = this.deck.size;
    this.insertElement("Insert Chart", { type: "chart", x: Math.round(w * 0.1), y: Math.round(hh * 0.22), w: Math.round(w * 0.8), h: Math.round(hh * 0.66), chart: r.chart, source: r.source });
  }

  async refreshCharts() {
    const { refreshDeckCharts } = await import("./sheet-link.js");
    const r = await refreshDeckCharts(this.app, this.deck, { byName: true });
    if (r.updated) this.commit("Refresh Chart Data", r.deck);
    this.app.toast(r.updated ? t("Updated {n} charts.", { n: r.updated }) : t("No chart could be updated: open the spreadsheets they come from."), r.updated ? "success" : "warning", 5000);
  }

  setSorter(on = this.mode !== "sorter") {

    this.finishEditing();
    this.mode = on ? "sorter" : "normal";
    this.split.el.hidden = on;
    this.sorter.hidden = !on;
    this.refresh();
    (on ? this.sorter : this.stage).focus();
  }

  // ------------------------------------------------------------------ animations (anim.js, anim-panel.js)

  setAnims(label, anims, opts) {
    this.commit(label, M.updateSlide(this.deck, this.slide.id, { anims }), opts);
  }

  /** `what`: "in:fade", "path:arc" … for every selected object, or "none". The first object starts on click. */
  animate(what) {
    const ids = this.slide.elements.filter((e) => this.sel.has(e.id)).map((e) => e.id);
    if (!ids.length || M.isPseudo(this.cur)) return this.app.toast(t("Select an object first."), "primary", 2500);
    const old = this.slide.anims || [];
    if (what === "none") return this.setAnims(N_("Remove Animation"), old.filter((a) => !ids.includes(a.el)));
    const [kind, name] = what.split(":");
    const add = ids.map((el, i) => A.makeAnim(kind, kind === "path" ? "path" : name, el, { ...(i ? { start: "with" } : {}), ...(kind === "path" ? { path: A.PATHS[name] } : {}) }));
    const known = new Set(old.map((a) => a.id));
    this.setAnims(N_("Add Animation"), [...old, ...add]);
    const fresh = (this.slide.anims || []).filter((a) => !known.has(a.id));
    this.previewAnims(fresh.map((a) => a.id));
  }

  toggleAnimations(on = !this.anims) {
    if (on === !!this.anims) return;
    if (on) {
      this.toggleLook(false);
      if (this.host.parentElement?.classList.contains("has-comments")) this.showComments?.(null, { toggle: true }); // one panel at a time
      this.anims = createAnimPanel(this);
      this.row.append(this.anims.el);
      this.anims.refresh();
      this.anims.focus();
    } else {
      this.anims.el.remove();
      this.anims = null;
      this.stage.focus();
    }
    this.toggles.anims.setAttribute("aria-pressed", String(on));
    this.fit();
    this.drawSelection();
  }

  /** The Format panel: the look of the selection, or of the slide. */
  toggleLook(on = !this.look) {
    if (on === !!this.look) return;
    if (on) {
      this.toggleAnimations(false);
      if (this.host.parentElement?.classList.contains("has-comments")) this.showComments?.(null, { toggle: true });
      this.look = createLookPanel(this);
      this.row.append(this.look.el);
      this.look.refresh();
    } else {
      this.look.el.remove();
      this.look = null;
      this.stage.focus();
    }
    this.toggles.look.setAttribute("aria-pressed", String(on));
    this.fit();
    this.drawSelection();
  }

  /** Shows the transition into this slide on the canvas. */
  async previewTransition() {
    const i = M.slideIndex(this.deck, this.cur);
    if (i < 0 || this.slide.transition.type === "none" || matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const { runTransition } = await import("./transitions.js");
    this.tryout?.remove();
    const before = this.deck.slides[i - 1] || M.normSlide({ layout: "blank" });
    const box = (this.tryout = h("div.of-sl-tryout"));
    const node = (s) => {
      const n = slideNode(this.deck, s, this.urls);
      n.classList.add("of-sl-show__slide");
      n.style.transform = `scale(${this.scale})`;
      box.append(n);
      return n;
    };
    const from = node(before), to = node(this.slide);
    this.frame.append(box);
    await runTransition({ screen: box, from, to, deck: this.deck, oldSlide: before, newSlide: this.slide, dir: 1 });
    box.remove();
  }

  /** Plays the animations of the slide on the canvas, step after step (`ids`: only these). */
  previewAnims(ids = null) {
    this.finishEditing();
    this.renderStage();
    const anims = A.animsOf(this.slide).filter((a) => !ids || ids.includes(a.id));
    if (!anims.length) return;
    this.canvas.classList.add("is-playing");
    const reduce = !!matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const player = createPlayer(this.canvas, { ...this.slide, anims }, this.deck.size, { reduce, onDone: () => (this.previewTimer = setTimeout(() => this.animPlayer === player && (player.next() || this.stopPreview()), 400)) });
    this.animPlayer = player;
    if (!player.start() && !player.next()) this.stopPreview();
  }
  stopPreview() {
    if (!this.animPlayer) return;
    clearTimeout(this.previewTimer);
    this.animPlayer.destroy();
    this.animPlayer = null;
    this.renderStage(true);
  }

  // ------------------------------------------------------------------ suite contract

  activate() {
    setPanelSlot(this.app, "slides-thumbs", { el: this.thumbs });
    this.refresh();
    requestAnimationFrame(() => this.fit());
  }
  deactivate() {
    this.finishEditing();
  }
  /**
   * Linked charts follow their spreadsheet: while a chart's source document is open, every change there re-reads the
   * chart data (debounced, one coalesced undo step; skipped while text is being edited). Called on every refresh.
   */
  watchSources() {
    this.watched ||= new Map(); // spreadsheet document → unsubscribe
    const names = new Set(this.deck.slides.flatMap((s) => s.elements.filter((e) => e.type === "chart" && e.source).map((e) => e.source.doc)));
    const docs = new Set((this.app.docs || []).filter((d) => d.office?.kind === "sheet" && names.has(d.name)));
    for (const [d, off] of this.watched) if (!docs.has(d)) {
      off?.();
      this.watched.delete(d);
    }
    for (const d of docs) if (!this.watched.has(d)) this.watched.set(d, d.office.on?.("change", () => this.scheduleChartRefresh()));
  }
  scheduleChartRefresh() {
    clearTimeout(this.chartTimer);
    this.chartTimer = setTimeout(async () => {
      if (this.editing) return this.scheduleChartRefresh();
      const { refreshDeckCharts } = await import("./sheet-link.js");
      const r = await refreshDeckCharts(this.app, this.deck);
      const data = (d) => JSON.stringify(d.slides.map((s) => s.elements.filter((e) => e.type === "chart").map((e) => e.chart.data)));
      if (r.updated && data(r.deck) !== data(this.deck)) this.commit("Refresh Chart Data", r.deck, { coalesce: "slides-chart-refresh" });
    }, 400);
  }

  destroy() {
    clearTimeout(this.chartTimer);
    for (const off of this.watched?.values() || []) off?.();
    this.offChange?.();
    this.ro?.disconnect();
    this.ribbon.destroy?.();
    this.thumbWatch?.disconnect();
    clearTimeout(this.thumbTimer);
    this.urls.dispose();
    this.el.remove();
  }

  commentAnchor() {
    const s = this.slide;
    const e = this.selected[0];
    if (e) return officeItemAnchor({ item: `obj:${s.id}/${e.id}`, label: (e.text || (e.type === "image" ? t("Picture") : e.type)).slice(0, 80) });
    return officeItemAnchor({ item: `slide:${s.id}`, label: M.slideTitle(s) || t("Slide {n}", { n: M.slideIndex(this.deck, s.id) + 1 }) });
  }

  anchorLabel(a) {
    return anchorLabel(a, this.deck, { slide: (n) => t("Slide {n}", { n }) });
  }

  /** Where a comment is on screen: the corner of its object, or of the slide (ui/collab/overlay.js). */
  anchorRects(a) {
    const m = /^(?:slide:|obj:)([^/]+)(?:\/(.+))?$/.exec(a?.item || "");
    if (!m || m[1] !== this.slide?.id || this.mode === "sorter" || !this.frame?.isConnected) return null;
    const f = this.frame.getBoundingClientRect();
    if (!f.width) return null;
    const e = m[2] && this.slide.elements.find((x) => x.id === m[2]);
    return { rects: [], pin: e ? { x: f.left + (e.x + e.w) * this.scale, y: f.top + Math.max(24, e.y * this.scale + 8) } : { x: f.left + 12, y: f.top + 24 } };
  }

  revealAnchor(a) {
    const m = /^(?:slide:|obj:)([^/]+)(?:\/(.+))?$/.exec(a?.item || "");
    if (!m || !M.slideById(this.deck, m[1])) return;
    if (this.mode === "sorter") this.setSorter(false);
    this.goTo(m[1]);
    if (m[2] && this.slide.elements.some((e) => e.id === m[2])) this.select([m[2]]);
  }

  exportDialog() {
    const sel = h("select.of-oinput", { "aria-label": t("Format") }, EXPORT_ITEMS.map((f) => h("option", { value: f.value }, t(f.label))));
    const hint = h("p.of-hint", t("The OpenFini document (.ofini, File ▸ Save) keeps everything; exports are copies in other formats. Hidden slides are left out of PDF and PNG."));
    openDialog({
      title: t("Export presentation"),
      body: h("div.of-oform", h("label.of-ofield", h("span", t("Format")), sel), hint),
      width: 480,
      buttons: [
        { label: t("Cancel"), onClick: (c) => c() },
        { label: t("Export…"), variant: "primary", onClick: (c) => (c(), this.exportAs(sel.value).catch((e) => this.app.toast(e.message, "danger", 6000))) },
      ],
    });
  }

  async exportAs(format) {
    if (format !== "png1") return (await import("../services/export.js")).exportOfficeDoc(this.app, this.doc, format);
    const [{ slideToPng }, { platform }] = await Promise.all([import("./render.js"), import("../../platform/index.js")]);
    const bytes = await slideToPng(M.pruneMedia(this.deck), this.slide);
    const n = M.slideIndex(this.deck, this.slide.id) + 1;
    const base = String(this.doc.name || "Presentation").replace(/\.[a-z0-9]{2,5}$/i, "");
    const res = await platform.saveFile({ suggestedName: `${base}-${n}.png`, bytes, mime: "image/png", filters: [{ name: "PNG", extensions: ["png"] }] });
    if (res) this.app.toast(t("Exported {name}.", { name: res.name }), "success");
  }

  async present({ fromCurrent = false, presenter = false } = {}) {
    this.finishEditing();
    const { startShow } = await import("./present.js");
    const visible = this.deck.slides.filter((s) => !s.hidden);
    if (!visible.length) return this.app.toast(t("Every slide is hidden; show at least one slide to present."), "warning");
    const start = fromCurrent && !this.slide.hidden ? this.slide.id : visible[0].id;
    startShow(this, { start, presenter });
  }
}
