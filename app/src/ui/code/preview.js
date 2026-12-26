// The live preview of the Code studio: a sandboxed iframe (scripts allowed, never same-origin) that shows the
// page being edited at the selected breakpoint width.
//
// Edits never reload the page when they do not have to (docs/code-studio.md ▸ "Live updates"):
//   * stylesheet edits are hot-swapped (bridge "css");
//   * edits of the page's HTML are planned by planPagePatch (engine/web/live-patch.js) and applied as a DOM morph of
//     the changed element (bridge "patch"), so scroll position, text selection, focus and script state survive;
//   * only script changes, inline event handlers, other files the page loads, or edits that cannot be patched rebuild
//     the document. That is double-buffered: the new frame stays hidden until it has restored the scroll position and
//     text selection (bridge "restore"), then it is swapped in, so it never flashes or jumps.
import { Emitter, h } from "../../core/util.js";
import { buildPreview, hotCss, morphKit, planPagePatch, textPointsFor, sanitizeTextPoint, BREAKPOINTS, breakpointForWidth, breakpointMarkers, clampSize, snapWidth, sanitizeBox, sanitizeLayoutMetrics, describeLayout, UNITS } from "../../engine/web/index.js";
import { createViewportBar, createRulers, attachHandles } from "./viewport-ui.js";
import { t } from "../../i18n/index.js";
import { bridgeSource } from "./bridge.js";
import { internetBlocked, scriptsBlocked } from "../../core/security.js";
import { previewFrame, previewSource } from "./preview-frame.js";
import { withOfflinePreviewCsp } from "../../core/network.js";
import { internetBanner, protectedBanner } from "../protected-banner.js";
import { usesData } from "../../appdata/module.js";

const dataUrlCache = new WeakMap();
const morpher = morphKit();

export function toDataUrl(path, bytes, mime) {
  let url = dataUrlCache.get(bytes);
  if (url) return url;
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  url = `data:${mime || "application/octet-stream"};base64,${btoa(bin)}`;
  dataUrlCache.set(bytes, url);
  return url;
}

// Scripts are delivered as data: URLs: srcdoc documents inherit the app's Content-Security-Policy, which forbids
// inline scripts (and blob: scripts cannot be loaded by a sandboxed document).
const scriptUrl = (code) => `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`;

export class PreviewPane extends Emitter {
  constructor(ws) {
    super();
    this.ws = ws;
    this.web = ws.web;
    this.app = ws.app;
    this.page = this.web.settings.page && this.web.has(this.web.settings.page) ? this.web.settings.page : this.web.entry;
    // viewport: width/height in CSS px (height null = fill the available space); the breakpoint always follows the width
    const vp = this.web.settings.viewport;
    const bp0 = BREAKPOINTS.find((b) => b.id === this.web.settings.breakpoint) || BREAKPOINTS[0];
    this.vw = clampSize(vp?.w ?? bp0.width, "w");
    this.vh = vp?.h ? clampSize(vp.h, "h") : null;
    this.lockAspect = !!vp?.lock;
    this.aspect = this.vh ? this.vh / this.vw : 0.625;
    this.vhEff = this.vh || 800; // the height the frame has right now
    this.bp = breakpointForWidth(this.vw);
    this.dragging = null; // { scale } while a handle or the slider is being dragged: the zoom stays put
    this.altHeld = false;
    this.zoomSetting = this.web.settings.zoom ?? "fit";
    this.rulersOn = this.web.settings.rulers !== false;
    this.metrics = null; // last { iw, cw, ... } reported by the frame (see describeLayout)
    this.measure = { on: false, unit: UNITS.includes(this.app.prefs.codeMeasureUnit) ? this.app.prefs.codeMeasureUnit : "px", ppi: this.app.prefs.codeMeasurePpi > 0 ? this.app.prefs.codeMeasurePpi : 96, dprAware: !!this.app.prefs.codeMeasureDpr, details: false, box: null, pins: 0 };
    this.markerCache = { rev: -1, list: [] };
    this.edit = true;
    this.scale = 1;
    this.current = null; // { frame, last }
    this.pending = null;
    this.scroll = { x: 0, y: 0 };
    this.selectedId = null;
    this.reqs = new Map();
    this.reqSeq = 1;
    this.dirtyFiles = new Set();
    this.last = null; // PreviewResult of the document on screen
    this.timer = 0;
    this.shown = null; // { page, src, parsed, rev, mark } the page source the frame on screen shows
    this.docRev = 0; // number of the last source sent to a frame; every message of the frame says which one it is about
    this.sources = new Map(); // rev -> { page, mark } the last few of them, to know which element a number meant
    this.patchSeq = 0;
    this.patching = null; // { seq, timer } a patch the frame has not confirmed yet
    this.textSel = null; // { a, b } last text selection reported by the frame (restored after a rebuild)
    this.mark = null; // { from, to } source range selected in the editor, highlighted in the preview
    this.stats = { patches: 0, rebuilds: 0 }; // counters for tests and the console
    this.label = h("div.of-prev__label");
    this.device = h("div.of-prev__device");
    this.dwrap = h("div.of-prev__dwrap", this.device);
    this.stage = h("div.of-prev__stage", this.dwrap);
    this.empty = h("div.of-prev__empty.hidden", h("sl-icon", { name: "window" }), h("p", t("This project has no pages yet.")), h("p.of-hint", t("Create an HTML file in the Explorer.")));
    this.rulers = createRulers(this);
    this.bar = createViewportBar(this);
    this.body = h("div.of-prev__body", this.rulers.corner, this.rulers.h, this.rulers.v, this.stage);
    this.body.classList.toggle("no-rulers", !this.rulersOn);
    this.el = h("div.of-prev", this.bar.el, this.body, this.empty);
    this.el.prepend(protectedBanner(this)); // protected mode: "Enable scripts"
    this.el.prepend(internetBanner(this)); // changed by an agent: "Allow internet"
    attachHandles(this, this.dwrap);
    this.stage.addEventListener("scroll", () => this.rulers.draw(), { passive: true });
    this.altKeys = (e) => {
      if (e.key === "Alt") this.altHeld = e.type === "keydown";
    };
    window.addEventListener("keydown", this.altKeys);
    window.addEventListener("keyup", this.altKeys);
    this.onBlur = () => (this.altHeld = false);
    window.addEventListener("blur", this.onBlur);

    this.onMessage = (e) => this.#message(e);
    window.addEventListener("message", this.onMessage);
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.stage);

    this.web.on("text", ({ path, origin }) => {
      this.dirtyFiles.add(path);
      // a style is swapped in the page as it stands; markup and scripts wait for a pause in the typing
      this.#scheduleBuild(origin === "visual" ? 30 : /\.css$/i.test(path) ? 60 : 220);
    });
    // contents of a folder on disk arrive when the page asks for them (core/web-disk.js)
    this.web.on("load", ({ paths }) => paths.some((p) => this.web.asked.delete(p)) && (this.dirtyFiles.add("*"), this.#scheduleBuild(80)));
    this.web.on("tree", () => {
      if (!this.web.has(this.page)) this.page = this.web.entry;
      this.dirtyFiles.add("*");
      this.#scheduleBuild(80);
    });
  }

  // ------------------------------------------------------------ geometry

  get width() {
    return this.vw;
  }

  /** The viewport as the page sees it: { width, height, heightAuto, scale, breakpoint }. */
  viewport() {
    return { width: this.vw, height: this.vh || this.vhEff, heightAuto: !this.vh, scale: this.scale, breakpoint: { id: this.bp.id, label: this.bp.label, media: this.bp.media } };
  }

  /** Widths where the layout changes (editor breakpoints + @media conditions of the project's CSS), cached per revision. */
  markers() {
    if (this.markerCache.rev !== this.web.rev) {
      const css = this.web.paths.filter((p) => /\.css$/i.test(p)).map((p) => this.web.text(p) || "");
      this.markerCache = { rev: this.web.rev, list: breakpointMarkers(css) };
    }
    return this.markerCache.list;
  }

  /** Re-computes the device box for the current viewport, zoom and available space. */
  layout() {
    const sr = this.stage.getBoundingClientRect();
    if (!sr.width || !sr.height) return;
    const pad = 28;
    const availW = Math.max(120, sr.width - pad * 2);
    const availH = Math.max(120, sr.height - pad - 8);
    const w = this.vw;
    let scale;
    if (this.dragging) scale = this.dragging.scale;
    else if (this.zoomSetting === "fit") scale = Math.min(1, availW / w, this.vh ? availH / this.vh : Infinity);
    else scale = Math.max(0.1, Math.min(4, Number(this.zoomSetting) || 1));
    this.scale = scale;
    const hPx = this.vh || Math.floor(availH / scale);
    this.vhEff = hPx;
    // exact (unrounded) box so that the frame and its box never disagree by a pixel; at 100% both are integers anyway
    const dw = w * scale;
    const dh = hPx * scale;
    // the device is centered with an integer offset
    this.dwrap.style.width = `${dw}px`;
    this.dwrap.style.height = `${dh}px`;
    this.dwrap.style.marginLeft = `${Math.max(0, Math.floor((sr.width - pad * 2 - dw) / 2))}px`;
    for (const f of this.#frames()) {
      f.style.width = `${w}px`;
      f.style.height = `${hPx}px`;
      f.style.transform = `scale(${scale})`;
    }
    this.updateLabel();
    // the frame also reports on its own resize events; asking after our own layout keeps the readout exact even when the
    // browser throttles resize events of a background page
    clearTimeout(this.metricsTimer);
    this.metricsTimer = setTimeout(() => this.#post({ type: "metrics" }), 60);
    this.emit("layout", { scale, width: w, height: hPx });
    this.bar.sync();
    this.rulers.draw();
  }

  /** Status text: "Phone · 50% · 390 × 844 · layout 390"; a failed self-check is flagged and explained in the tooltip. */
  updateLabel() {
    const lay = describeLayout(this.vw, this.vh || this.vhEff, this.metrics);
    this.layoutInfo = lay;
    const zoom = this.scale !== 1 ? ` · ${Math.round(this.scale * 100)}%` : "";
    this.label.textContent = `${t(this.bp.label)}${zoom} · ${lay.text}${lay.consistent ? "" : " ⚠"}`;
    this.label.title = lay.consistent
      ? t("CSS pixels, independent of the zoom. Layout width is what 100%-wide boxes and media queries see.")
      : t("The preview frame reports different sizes than configured (self-check failed): {issues}", { issues: lay.issues.join(", ") });
  }

  /**
   * Sets the viewport size in CSS px. `h` null = fill the available height; `undefined` keeps it. The matching breakpoint
   * follows the width (so the style panel edits the right @media block).
   */
  setSize(w, h) {
    this.vw = clampSize(w ?? this.vw, "w");
    if (h !== undefined) this.vh = h === null ? null : clampSize(h, "h");
    this.#syncViewport();
  }
  /** User resize (handles, slider, fields): applies the aspect lock, snaps the width to breakpoint markers unless Alt is held. */
  resizeTo({ w, h }, { from = "w", snap = true } = {}) {
    let nw = w ?? this.vw;
    let nh = h;
    if (snap && w != null && !this.altHeld) nw = snapWidth(nw, this.markers(), 6).width;
    if (this.lockAspect && this.aspect > 0) {
      if (from === "h" && nh != null) nw = Math.round(nh / this.aspect);
      else if (nh !== null) nh = Math.round(nw * this.aspect);
    }
    this.setSize(nw, nh);
  }
  setLockAspect(on) {
    this.lockAspect = !!on;
    if (this.lockAspect) this.aspect = this.vhEff / this.vw;
    this.#persistViewport();
    this.emit("viewport", this.viewport());
  }
  rotate() {
    const h = this.vh || this.vhEff;
    const w = this.vw;
    this.vw = clampSize(h, "w");
    this.vh = clampSize(w, "h");
    if (this.lockAspect) this.aspect = this.vh / this.vw;
    this.#syncViewport();
  }
  #persistViewport() {
    this.web.settings.viewport = { w: this.vw, h: this.vh, lock: this.lockAspect };
    this.web.settings.breakpoint = this.bp.id;
  }
  #syncViewport() {
    const nb = breakpointForWidth(this.vw);
    const changed = nb !== this.bp;
    this.bp = nb;
    if (this.lockAspect && this.vh) this.aspect = this.vh / this.vw;
    this.#persistViewport();
    this.layout();
    this.bar.flashBadge();
    this.emit("viewport", this.viewport());
    if (changed) {
      this.emit("breakpoint", nb);
      this.selectionChanged();
    }
  }
  setRulers(on) {
    this.rulersOn = !!on;
    this.web.settings.rulers = this.rulersOn;
    this.body.classList.toggle("no-rulers", !this.rulersOn);
    this.layout();
    this.emit("viewport", this.viewport());
  }

  #frames() {
    return [this.current?.frame, this.pending?.frame].filter(Boolean);
  }

  setBreakpoint(id) {
    const bp = BREAKPOINTS.find((x) => x.id === id);
    if (!bp) return;
    this.setSize(bp.width, undefined);
  }

  setZoom(z) {
    this.zoomSetting = z === "fit" ? "fit" : Math.max(0.25, Math.min(4, Number(z) || 1));
    this.web.settings.zoom = this.zoomSetting;
    this.layout();
    this.emit("zoom", this.zoomSetting);
  }

  setMode(edit) {
    this.edit = !!edit;
    this.#post({ type: "mode", edit: this.edit });
    this.emit("mode", this.edit);
  }

  // ------------------------------------------------------------ building

  /** Where the page's files come from: the project, plus what a single page loads from elsewhere (linked-files.js). */
  get files() {
    return previewSource(this.web, this.ws.linked?.source || this.web.live || this.web.source);
  }

  showPage(path) {
    if (!this.web.has(path)) return;
    this.page = path;
    this.web.settings.page = path;
    this.emit("page", path);
    this.rebuild();
  }

  #scheduleBuild(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#flush(), ms);
  }

  #flush() {
    const files = this.dirtyFiles;
    this.dirtyFiles = new Set();
    if (!files.size) return;
    if (this.locked !== internetBlocked(this.ws.doc)) return this.rebuild(); // the frame on screen may still have the internet
    if (!this.current || this.pending || files.has("*")) return this.rebuild();
    const page = this.page;
    // linked stylesheets the page uses are hot-swapped; HTML of the page is patched; other pages do not matter;
    // anything else the page may load (scripts, images, unused or new CSS …) rebuilds it
    const hot = [];
    let pageEdit = false;
    for (const f of files) {
      if (f === page) pageEdit = true;
      else if (/\.css$/i.test(f) && this.last?.styles.some((st) => st.file === f && !st.inline)) hot.push(f);
      else if (!/\.html?$/i.test(f)) return this.rebuild();
    }
    for (const f of hot) {
      try {
        this.#post({ type: "css", file: f, inline: false, text: hotCss(this.files, f, { makeAssetUrl: toDataUrl }) });
      } catch {
        return this.rebuild();
      }
    }
    if (pageEdit) return this.#patchPage();
    if (hot.length) {
      this.liveClear();
      setTimeout(() => this.emit("hot"), 40);
    }
  }

  // ------------------------------------------------------------ element numbers
  // The frame numbers the elements of the source it shows. The project can be ahead of it (typing, a page that loads
  // slowly), so numbers are translated in both directions and never taken over as they are.

  #remember(src) {
    const rev = ++this.docRev;
    const mark = this.ws.trail.mark(this.page);
    this.sources.set(rev, { page: this.page, mark });
    for (const [r, s] of this.sources) if (r < rev - 8 && r !== this.shown?.rev) this.ws.trail.drop(s.mark), this.sources.delete(r);
    return { page: this.page, src, parsed: this.ws.model?.html(this.page), rev, mark };
  }
  /** The element of the project that the frame called `id` in a message about source `rev`; null when it is gone. */
  #fromFrameId(id, rev) {
    if (id == null) return null;
    const s = this.sources.get(rev);
    return s && s.page === this.page ? this.ws.trail.now(s.mark, Number(id)) : null;
  }
  /** What the frame calls the element `id` of the project; null when it does not show it yet. */
  #toFrameId(id) {
    return id == null || this.shown?.page !== this.page ? null : this.ws.trail.then(this.shown.mark, id);
  }

  /** Applies an edit of the page's HTML to the frame on screen without reloading it, or rebuilds when it cannot. */
  #patchPage() {
    const src = this.web.text(this.page) ?? "";
    if (!this.shown || this.shown.page !== this.page) return this.rebuild();
    let plan;
    try {
      plan = planPagePatch(this.shown.src, src, { oldParsed: this.shown.parsed, newParsed: this.ws.model?.html(this.page) });
    } catch (err) {
      console.warn("OpenFini: live patch", err);
      return this.rebuild();
    }
    if (plan.kind === "none") return;
    if (plan.kind !== "patch") return this.rebuild();
    const res = this.#build();
    if (!res) return;
    // the changed element of the rebuilt page, parsed here (inert: DOMParser runs nothing) and sent as plain JSON
    let tree = null;
    try {
      const doc = new DOMParser().parseFromString(withOfflinePreviewCsp(res.html, this.app.network?.offline || this.locked), "text/html");
      const el = plan.root == null ? doc.documentElement : doc.querySelector(`[data-of="${plan.root}"]`);
      tree = el ? morpher.toTree(el) : null;
    } catch (err) {
      console.warn("OpenFini: live patch", err);
    }
    if (!tree) return this.rebuild();
    this.last = res;
    this.emit("built", res);
    this.shown = this.#remember(src);
    const seq = ++this.patchSeq;
    clearTimeout(this.patching?.timer);
    // a frame that never confirms (a crashed page) is rebuilt
    this.patching = { seq, timer: setTimeout(() => this.patching?.seq === seq && this.rebuild(), 2000) };
    this.liveClear();
    this.#post({ type: "patch", seq, rev: this.shown.rev, tree, root: plan.root, keep: plan.keep, removed: plan.removed, added: plan.added });
  }

  #patched(m) {
    if (!this.patching || m.seq !== this.patching.seq) return;
    clearTimeout(this.patching.timer);
    this.patching = null;
    if (m.ok !== true) return this.rebuild();
    this.stats.patches++;
    this.selectionChanged(); // element ids may have moved
    if (this.matchSel) this.#post({ type: "matchSel", selector: this.matchSel });
    this.#postMark(false);
    this.emit("hot");
    this.emit("patched");
  }

  /** Builds the preview document of the current page, or null (with a toast) when that fails. */
  #build(rev = 0) {
    try {
      return buildPreview(this.files, this.page, {
        bridge: bridgeSource,
        config: { mode: this.edit ? "edit" : "preview", accent: "#4f8cff", spacing: true, host: location.origin, rev },
        // with "Run JavaScript in the preview" off, only the inspector runs: page scripts become empty
        makeScriptUrl: (code, info) => scriptUrl(scriptsBlocked(this.app.prefs, this.ws.doc) && info?.file !== "openfini-bridge.js" ? "" : code),
        makeAssetUrl: toDataUrl,
        annotate: true,
      });
    } catch (err) {
      console.error(err);
      this.app.toast(t("Preview failed: {message}", { message: err.message }), "danger", 5000);
      return null;
    }
  }

  rebuild() {
    if (!this.web.has(this.page) || !/\.html?$/i.test(this.page)) this.page = this.web.pages()[0] || null; // Markdown or LaTeX documents have no canvas page
    const empty = !this.page;
    this.empty.classList.toggle("hidden", !empty);
    this.device.classList.toggle("hidden", empty);
    this.dwrap.classList.toggle("hidden", empty);
    if (empty) return;
    if (this.web.disk && !this.web.isLoaded(this.page) && !this.web.get(this.page).failed) return void this.web.load([this.page]).then(() => this.rebuild());
    clearTimeout(this.timer);
    this.dirtyFiles.clear();
    clearTimeout(this.patching?.timer);
    this.patching = null;
    const src = this.web.text(this.page) ?? "";
    const shown = this.#remember(src);
    const res = this.#build(shown.rev);
    if (!res) return;
    this.stats.rebuilds++;
    this.last = res;
    this.emit("built", res);
    // a stale pending frame is dropped
    this.pending?.frame.remove();
    this.locked = internetBlocked(this.ws.doc);
    // offline mode and a project changed by an agent: no remote scripts, fonts or requests
    const { sandbox, srcdoc: html } = previewFrame(this.app, this.ws.doc, res.html, { sandbox: "allow-scripts allow-forms allow-modals allow-popups allow-downloads" });
    const frame = h("iframe.of-prev__frame", {
      sandbox,
      title: t("Website preview"),
      referrerpolicy: "no-referrer",
    });
    frame.style.visibility = "hidden";
    this.pending = { frame, started: performance.now(), shown };
    this.device.append(frame);
    this.layout();
    // an app with a database (appdata/module.js): the frame gets answers from this project's data, and from nothing else
    if (usesData(this.web)) import("../../appdata/host.js").then((m) => (m.serveFrame(frame, this.web, { scratch: !!this.rehearsal || this.locked }), (frame.srcdoc = html)));
    else frame.srcdoc = html;
    // fall back to swapping anyway if the bridge never reports (scripts blocked, page crashed …)
    this.pending.timer = setTimeout(() => this.#swap(frame), 2500);
  }

  /** Draws the page again when it may use the internet now and could not before, or the other way round. */
  recheck() {
    if (this.current && this.locked !== internetBlocked(this.ws.doc)) this.rebuild();
  }

  /**
   * An external agent tries the page out: a fresh page with a throwaway copy of its data, and afterwards the real one
   * again. Resolves when the page is on screen. (The runner of the agent also takes the internet away meanwhile.)
   */
  async rehearse(on) {
    if (on && usesData(this.web)) await (await import("../../appdata/host.js")).flushData(this.web);
    this.rehearsal = on;
    const shown = new Promise((done) => {
      const timer = setTimeout(done, 4000);
      const off = this.on("swap", () => (clearTimeout(timer), off(), done()));
    });
    this.rebuild();
    if (this.pending) await shown;
    if (on && usesData(this.web)) {
      await (await import("../../appdata/host.js")).frameReady(this.current?.frame)?.catch(() => {});
      await new Promise((r) => setTimeout(r, 300)); // the page draws what it read and connects its buttons
    }
  }

  #swap(frame, restored = false) {
    if (!this.pending || this.pending.frame !== frame) return;
    clearTimeout(this.pending.timer);
    const old = this.current?.frame;
    this.current = { frame };
    this.shown = this.pending.shown;
    this.pending = null;
    frame.style.visibility = "";
    old?.remove();
    this.ws.clearConsole(); // the console shows the output of the document that is on screen
    if (!restored) this.#post({ type: "scroll", x: this.scroll.x, y: this.scroll.y });
    this.#postMark(false);
    this.#post({ type: "mode", edit: this.edit });
    this.#postMeasure();
    this.#post({ type: "metrics" });
    if (this.matchSel) this.#post({ type: "matchSel", selector: this.matchSel });
    this.selectionChanged();
    this.emit("swap");
  }

  // ------------------------------------------------------------ talking to the frame

  #post(msg) {
    const w = this.current?.frame?.contentWindow;
    if (w) w.postMessage({ of: 1, ...msg }, "*");
  }

  /**
   * Highlights in the preview the text of a source range of the page (the selection in the code editor); null clears.
   * The page's own selection is not touched, so this never feeds back into the editor.
   */
  markSource(from, to) {
    const next = from != null && to > from ? { from, to } : null;
    if (!next && !this.mark) return;
    if (next && this.mark && next.from === this.mark.from && next.to === this.mark.to) return;
    this.mark = next;
    this.#postMark(true);
  }
  #postMark(scroll) {
    const parsed = this.mark && this.ws.model?.html(this.page);
    const found = parsed ? textPointsFor(parsed, this.mark.from, this.mark.to) : null;
    const at = (p) => ({ ...p, id: this.#toFrameId(p.id) });
    const pts = found && { a: at(found.a), b: at(found.b) };
    if (!pts && !this.markShown) return;
    this.markShown = !!pts;
    this.#post({ type: "markText", a: pts?.a || null, b: pts?.b || null, scroll });
  }

  /** Selected element id changed (or the breakpoint did): redraw the frame's selection box. */
  selectionChanged() {
    const id = this.ws.selection?.id ?? null;
    this.selectedId = id;
    this.#post({ type: "select", id: this.#toFrameId(id) });
  }
  hover(id) {
    this.#post({ type: "hover", id: this.#toFrameId(id) });
  }
  /** Outlines every element matching `selector` in the frame (null clears); the count arrives as a "matchCount" event. */
  matchSelector(selector) {
    this.matchSel = selector || null;
    if (!selector) this.matchInfo = null;
    this.#post({ type: "matchSel", selector: selector || "" });
  }
  reveal(id) {
    this.#post({ type: "reveal", id: this.#toFrameId(id) });
  }
  scrollTo(x, y) {
    this.#post({ type: "scroll", x, y });
  }
  setSpacingGuides(on) {
    this.#post({ type: "spacing", on });
  }
  live(id, decls) {
    this.#post({ type: "live", id: this.#toFrameId(id), decls });
  }
  liveClear() {
    this.#post({ type: "liveClear" });
  }
  startTextEdit(id) {
    this.#post({ type: "textEditStart", id: this.#toFrameId(id) });
  }

  /** Computed style values of an element in the frame. Resolves to { values, rect, … } or null. */
  computed(id, props) {
    return new Promise((resolve) => {
      if (!this.current || id == null) return resolve(null);
      const reqId = this.reqSeq++;
      const timer = setTimeout(() => {
        this.reqs.delete(reqId);
        resolve(null);
      }, 800);
      this.reqs.set(reqId, (m) => {
        clearTimeout(timer);
        resolve(m.values ? m : null);
      });
      this.#post({ type: "computed", id: this.#toFrameId(id), props, reqId });
    });
  }

  /**
   * Asks the page in the preview frame a question or performs one interaction step (ui/code/probe.js).
   * Resolves with { result } or { error }; the reply is untrusted page data, sanitize it before use.
   * @param {"query"|"state"|"act"} op
   * @param {object} [args]
   */
  probe(op, args = {}, timeoutMs = 3000) {
    return new Promise((resolve) => {
      if (!this.current) return resolve({ error: t("The preview shows no page.") });
      const reqId = this.reqSeq++;
      const timer = setTimeout(() => {
        this.reqs.delete(reqId);
        resolve({ error: t("The preview did not answer (the page may still be loading).") });
      }, timeoutMs);
      this.reqs.set(reqId, (m) => {
        clearTimeout(timer);
        resolve(m.error ? { error: String(m.error).slice(0, 500) } : { result: m.result });
      });
      this.#post({ ...args, type: "probe", op, reqId });
    });
  }

  // ------------------------------------------------------------ measure tool

  get measuring() {
    return this.measure.on;
  }
  /** Turns the measure tool on or off (hover = box model overlay, click = pin, Alt = distance to the reference element). */
  setMeasure(on) {
    on = !!on;
    if (on === this.measure.on) return;
    this.measure.on = on;
    if (!on) {
      this.measure.box = null;
      this.measure.pins = 0;
    }
    this.#postMeasure();
    if (on) {
      this.escOff = (e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.target?.closest?.(".cm-editor, input, textarea, sl-select, sl-input")) return;
        this.setMeasure(false);
      };
      window.addEventListener("keydown", this.escOff);
    } else if (this.escOff) window.removeEventListener("keydown", this.escOff);
    this.emit("measure", this.measure);
  }
  /** Changes unit / ppi basis / flags of the measure tool; unit and basis are remembered as preferences. */
  setMeasureOptions(patch) {
    const m = this.measure;
    if (patch.unit && UNITS.includes(patch.unit)) {
      m.unit = patch.unit;
      this.app.setPref("codeMeasureUnit", m.unit);
    }
    if (patch.ppi > 0) {
      m.ppi = Math.max(20, Math.min(1000, Number(patch.ppi)));
      this.app.setPref("codeMeasurePpi", m.ppi);
    }
    if ("dprAware" in patch) {
      m.dprAware = !!patch.dprAware;
      this.app.setPref("codeMeasureDpr", m.dprAware);
    }
    if ("details" in patch) m.details = !!patch.details;
    this.#postMeasure();
    this.emit("measure", m);
  }
  #postMeasure() {
    const m = this.measure;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--of-accent").trim();
    this.#post({ type: "measure", on: m.on, unit: m.unit, ppi: m.ppi, dprAware: m.dprAware, details: m.details, accent: /^#[0-9a-f]{6}$/i.test(accent) ? accent : "#4f8cff" });
  }
  /** The validated box model of an element (px values of the frame), or null. Used by the Vibe tool measure_element. */
  measureBox(id) {
    return new Promise((resolve) => {
      if (!this.current || id == null) return resolve(null);
      const reqId = this.reqSeq++;
      const timer = setTimeout(() => {
        this.reqs.delete(reqId);
        resolve(null);
      }, 800);
      this.reqs.set(reqId, (m) => {
        clearTimeout(timer);
        resolve(sanitizeBox(m.box));
      });
      this.#post({ type: "measureBox", id: this.#toFrameId(id), reqId });
    });
  }

  /** Converts client coordinates (parent window) to frame coordinates. Returns null when outside the frame. */
  toFrame(clientX, clientY) {
    const f = this.current?.frame;
    if (!f) return null;
    const r = f.getBoundingClientRect();
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    return { x: (clientX - r.left) / this.scale, y: (clientY - r.top) / this.scale };
  }
  fromFrame(x, y) {
    const r = this.current?.frame?.getBoundingClientRect();
    return r ? { x: r.left + x * this.scale, y: r.top + y * this.scale } : { x, y };
  }

  /** Asks the frame where an element dropped at the given client position would be inserted. */
  dropProbe(clientX, clientY, movingId) {
    return new Promise((resolve) => {
      const p = this.toFrame(clientX, clientY);
      if (!p) {
        this.dropEnd();
        return resolve(null);
      }
      const reqId = this.reqSeq++;
      const timer = setTimeout(() => {
        this.reqs.delete(reqId);
        resolve(null);
      }, 500);
      this.reqs.set(reqId, (m) => {
        clearTimeout(timer);
        const parentId = this.#fromFrameId(m.parentId, m.rev);
        resolve(m.parentId != null && parentId == null ? null : { parentId, index: m.index }); // the place is gone
      });
      this.#post({ type: "dropProbe", x: p.x, y: p.y, reqId, movingId: this.#toFrameId(movingId) });
    });
  }
  dropEnd() {
    this.#post({ type: "dropEnd" });
  }

  // ------------------------------------------------------------ messages from the frame

  #message(e) {
    const m = e.data;
    if (!m || m.of !== 1) return;
    const w = e.source;
    const isCurrent = w === this.current?.frame?.contentWindow;
    const isPending = w === this.pending?.frame?.contentWindow;
    if (!isCurrent && !isPending) return;
    if (m.type === "ready") {
      if (isPending) {
        // the new document restores the scroll position (and the text selection) before it is shown; the document on
        // screen is asked for its exact position first (scroll events are throttled, and missing in a hidden window)
        const frame = this.pending.frame;
        const send = () => {
          if (this.pending?.frame !== frame || this.pending.restoring) return;
          this.pending.restoring = true;
          clearTimeout(this.pending.askTimer);
          const sel = this.textSel && !this.edit ? this.textSel : null;
          w.postMessage({ of: 1, type: "restore", x: this.scroll.x, y: this.scroll.y, sel }, "*");
        };
        if (!this.current) send();
        else {
          this.pending.sendRestore = send;
          this.pending.askTimer = setTimeout(send, 250);
          this.#post({ type: "reportScroll" });
        }
      } else {
        // the frame was reloaded by the browser (for example after being moved in the DOM): restore its state
        this.#post({ type: "scroll", x: this.scroll.x, y: this.scroll.y });
        this.#post({ type: "mode", edit: this.edit });
        this.#postMeasure();
        this.selectionChanged();
      }
      return;
    }
    if (m.type === "computed" || m.type === "dropTarget" || m.type === "measureBox" || m.type === "probe") {
      const cb = this.reqs.get(m.reqId);
      this.reqs.delete(m.reqId);
      if (typeof cb === "function") cb(m);
      return;
    }
    if (m.type === "restored") {
      if (isPending) this.#swap(this.pending.frame, true);
      return;
    }
    if (m.type === "scroll") {
      // only the document on screen decides where the page is scrolled
      if (isCurrent && Number.isFinite(m.x) && Number.isFinite(m.y)) this.scroll = { x: m.x, y: m.y };
      if (isCurrent) this.pending?.sendRestore?.();
      return;
    }
    if (!isCurrent) {
      if (m.type === "console") this.ws.log(m.level, m.text);
      return;
    }
    const id = this.#fromFrameId(m.id, m.rev);
    const parentId = this.#fromFrameId(m.parentId, m.rev);
    if (m.id != null && id == null && !m.made && /^(pick|dblclick|textEdit|htmlEdit|moveDrop)$/.test(m.type)) return; // deleted meanwhile
    if (m.parentId != null && parentId == null) return;
    switch (m.type) {
      case "matchCount":
        if (m.selector === (this.matchSel || "") && Number.isInteger(m.count)) {
          this.matchInfo = { selector: m.selector, count: m.count };
          this.emit("matchCount", this.matchInfo);
        }
        break;
      case "layoutMetrics":
        this.metrics = sanitizeLayoutMetrics(m);
        this.updateLabel();
        this.emit("metrics", this.metrics);
        break;
      case "console":
        this.ws.log(m.level, m.text);
        break;
      case "pick":
        this.ws.pickFromPreview(id, { shift: m.shift, alt: m.alt, made: m.made && typeof m.made === "object" ? { copy: m.made.copy === true, hints: Array.isArray(m.made.hints) ? m.made.hints.slice(0, 6) : [] } : null });
        break;
      case "hover":
        this.ws.setHover(id);
        break;
      case "context": {
        const p = this.fromFrame(m.x, m.y);
        this.ws.elementMenu(id, p.x, p.y);
        break;
      }
      case "key":
        this.ws.previewKey(m);
        break;
      case "dblclick":
        this.ws.revealInCode(id);
        break;
      case "textSel": {
        const a = sanitizeTextPoint(m.a);
        const b = sanitizeTextPoint(m.b);
        this.textSel = a && b && a.data != null && b.data != null ? { a, b } : null;
        this.ws.revealTextSelection(a && { ...a, id: this.#fromFrameId(a.id, m.rev) }, b && { ...b, id: this.#fromFrameId(b.id, m.rev) }); // untrusted points: validated by engine/web/text-map.js
        break;
      }
      case "patched":
        this.#patched(m);
        break;
      case "textEdit":
        this.ws.applyTextEdit(id, m.text, false);
        break;
      case "htmlEdit":
        this.ws.applyTextEdit(id, m.html, true);
        break;
      case "moveDrop":
        this.ws.moveElement(id, parentId, m.index);
        break;
      case "dropFiles":
        this.ws.dropFiles(m.files, parentId, m.index);
        break;
      case "navigate":
        this.ws.navigatePreview(m.href);
        break;
      case "external":
        this.ws.openExternal(m.href);
        break;
      case "submit":
        this.app.toast(t("Forms are not submitted in the preview."), "primary", 1800);
        break;
      case "measureInfo":
        // untrusted: the page's own scripts can post to the parent too, so everything is validated
        if (!this.measure.on) break;
        this.measure.box = m.box ? sanitizeBox(m.box) : null;
        this.measure.pins = Number.isInteger(m.pins) && m.pins >= 0 && m.pins <= 99 ? m.pins : 0;
        this.emit("measure", this.measure);
        break;
      case "measureExit":
        this.setMeasure(false);
        break;
      case "measureOpt":
        this.measure.details = !!m.details;
        this.emit("measure", this.measure);
        break;
      case "measureCopied":
        if (typeof m.text === "string" && m.text.length < 80) this.copyMeasure(m.text, m.ok === true);
        break;
      default:
        break;
    }
  }

  /** Copies a measurement ("320×48px") to the clipboard; `done` = the frame already did it. */
  copyMeasure(text, done = false) {
    const toast = () => this.app.toast(t("Copied {value}", { value: text }), "success", 1400);
    if (done) return toast();
    navigator.clipboard?.writeText(text).then(toast, () => this.app.toast(t("Could not copy to the clipboard."), "warning", 2400));
  }

  destroy() {
    window.removeEventListener("keydown", this.altKeys);
    window.removeEventListener("keyup", this.altKeys);
    window.removeEventListener("blur", this.onBlur);
    if (this.escOff) window.removeEventListener("keydown", this.escOff);
    clearTimeout(this.metricsTimer);
    this.bar.destroy?.();
    this.rulers.destroy?.();
    clearTimeout(this.timer);
    window.removeEventListener("message", this.onMessage);
    this.ro.disconnect();
    for (const f of this.#frames()) f.remove();
  }
}
