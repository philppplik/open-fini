// Vibe Studio side panel "Canvas": a live preview of the active document with zoom and pan, a page switcher, a layers
// outline (select, show/hide, lock, drag onto the composer), rings around the layers the AI just touched, a before /
// after slider for the chat's last run, "Open in studio" and "Export…" shortcuts and document info. Website projects
// show their live preview frame with device presets. Office, Proto, Scene, World and Sound documents have a view each in
// canvas-views.js: the page menu lists their pages, screens, cameras or patterns, and what moves can be played.
//
// Public API: createCanvasPanel(vs) → { el, show, compare(runId) } (vs.canvas is set to it)
// Performance invariants: the page is rendered only when the panel is visible, debounced (350 ms) after a change,
// at a bounded resolution (longest side ≤ MAX_RENDER px); nothing runs while idle (no animation loops).
import { h, empty, debounce } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { showContextMenu } from "../menus.js";
import { scriptsBlocked } from "../../core/security.js";
import { exportRaster } from "../../core/io.js";
import { activity } from "../../core/activity.js";
import { editableStudios, naturalStudio } from "../../core/tab-studio.js";
import { getStudio, listStudios, studioIconSpec } from "../../studios/registry.js";
import { canvasView } from "./canvas-views.js";
import { layerIcon } from "./layer-icons.js";
import { layerBounds } from "./composer-mentions.js";
import { appMeta } from "../../appdata/module.js";

const MAX_RENDER = 1800;
const MAX_OUTLINE = 600;
const ZOOMS = [["fit", "Fit"], [0.5, "50%"], [1, "100%"], [2, "200%"]];
const DEVICES = [["desktop", "Desktop", 1280, "display"], ["tablet", "Tablet", 768, "tablet"], ["phone", "Phone", 390, "phone"]];
const LAYER_DRAG = "application/x-openfini-layer";

/** The studios that can open the document, the one it belongs to first. From the registry, so a new studio is there by itself. */
const studiosFor = (doc) => [...new Set([naturalStudio(doc), ...editableStudios(doc)])].map(getStudio).filter(Boolean);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function createCanvasPanel(vs) {
  const { app, session } = vs;
  const btn = (icon, label, onClick, extra = {}) => {
    const b = h("button.of-vcv__btn", { type: "button", "aria-label": t(label), "data-tip": t(label), ...extra }, iconEl(icon));
    b.addEventListener("click", (e) => onClick(b, e));
    return b;
  };

  // ---- toolbar
  const pageSel = h("select.of-vcv__pages", { "aria-label": t("Page") });
  const zoomLabel = h("span.of-vcv__zoomlabel", { "aria-live": "polite" });
  const zoomOut = btn("zoom-out", "Zoom out", () => zoomBy(1 / 1.25));
  const zoomIn = btn("zoom-in", "Zoom in", () => zoomBy(1.25));
  const zoomMenu = h("button.of-vcv__zoom", { type: "button", "aria-haspopup": "menu", "aria-label": t("Zoom level") }, zoomLabel, iconEl("chevron-down"));
  const compareBtn = btn("layout-split", t("Before / after the last AI run"), () => (comparing ? stopCompare() : compare()), { "aria-pressed": "false" });
  const outlineBtn = btn("layers", t("Show the layers outline"), () => toggleOutline(), { "aria-pressed": "true" });
  const openMain = h("button.of-btn.of-btn--sm.of-vcv__open", { type: "button" });
  const openMore = h("button.of-btn.of-btn--sm.of-vcv__openmore", { type: "button", "aria-haspopup": "menu", "aria-label": t("More") }, iconEl("chevron-down"));
  const reloadBtn = btn("arrow-clockwise", N_("Reload the app"), () => { apps?.reload(); scheduleRender(); }, { hidden: "" });
  const exportBtn = btn("download", "Export…", () => app.run("file.export"), { class: "of-vcv__btn of-vcv__export" });
  const deviceBar = h("div.of-vcv__devices", { role: "group", "aria-label": t("Preview size") });
  const toolbar = h("div.of-vcv__bar", { role: "toolbar", "aria-label": t("Canvas") }, pageSel, h("span.of-vcv__group", zoomOut, zoomMenu, zoomIn), deviceBar, reloadBtn, compareBtn, outlineBtn, h("span.of-vcv__spacer"), h("span.of-vcv__split", openMain, openMore), exportBtn);

  // ---- stage
  const img = h("img.of-vcv__img", { alt: "", draggable: "false" });
  const drawn = h("canvas.of-vcv__img.hidden", { "aria-hidden": "true" }); // pictures of the studios (canvas-views.js)
  const beforeImg = h("img.of-vcv__before", { alt: "", draggable: "false" });
  const rings = h("div.of-vcv__rings", { "aria-hidden": "true" });
  const playhead = h("div.of-vcv__playhead", { hidden: "", "aria-hidden": "true" });
  const paper = h("div.of-vcv__paper", img, drawn, beforeImg, rings, playhead);
  const slider = h("input.of-vcv__slider.hidden", { type: "range", min: "0", max: "100", value: "50", "aria-label": t("Before / after position") });
  const site = h("iframe.of-vcv__site", { sandbox: "allow-scripts", title: t("Website preview"), referrerpolicy: "no-referrer" });
  const siteWrap = h("div.of-vcv__sitewrap.hidden", site);
  const stage = h("div.of-vcv__stage", { tabindex: "0", role: "img", "aria-label": t("Page preview. Use + and − to zoom, arrow keys to pan, 0 to fit.") }, paper, siteWrap);
  const message = h("div.of-vcv__message", { hidden: "", role: "status" });
  stage.append(message);
  // what moves: play, and a slider over its time
  const playBtn = btn("of:anim-play", N_("Play"), () => (playing ? stopPlay() : play()));
  const scrub = h("input.of-vcv__scrub", { type: "range", min: "0", max: "1000", value: "0", "aria-label": t("Time") });
  const clockEl = h("span.of-vcv__clock");
  const timeBar = h("div.of-vcv__time", { hidden: "" }, playBtn, scrub, clockEl);
  const touched = h("div.of-vcv__touched", { role: "list", "aria-label": t("Touched by AI") });
  const info = h("div.of-vcv__info");
  const outline = h("div.of-vcv__outline", { role: "tree", "aria-label": t("Layers") });
  const outlineWrap = h("section.of-vcv__outwrap", h("h3", t("Layers")), outline);
  const emptyEl = h("div.of-vcv__empty");
  const el = h("div.of-vcv", toolbar, stage, slider, timeBar, touched, info, outlineWrap, emptyEl);

  let apps = null; // the app builder's part (app-stage.js), once an app was shown
  let url = null;
  let busy = false;
  let again = false;
  let zoom = "fit"; // "fit" or a factor (screen px per page px)
  let pan = { x: 0, y: 0 };
  let device = null; // chosen preview size
  let comparing = null; // runId
  let showOutline = true;
  let shown = null; // { w, h, labels, … } of the studio's picture on screen (canvas-views.js)
  let shownIdx = canvasView(app.doc)?.first ?? 0; // −1: the one the document itself puts first
  let span = null; // { from, to } of what moves
  let time = 0;
  let playing = null; // { stop, frames }
  const pg = () => (shown && app.doc?.office ? shown : app.page);
  const collapsed = new Set();
  const isApp = () => !!appMeta(app.doc?.web);
  const visible = () => el.isConnected && el.offsetParent !== null;

  // ---- geometry
  function fitScale() {
    const p = pg();
    if (!p) return 1;
    const r = stage.getBoundingClientRect();
    return Math.max(0.02, Math.min((r.width - 16) / p.w, (r.height - 16) / p.h));
  }
  const scaleNow = () => (zoom === "fit" ? fitScale() : zoom);
  function applyView() {
    const p = pg();
    if (!p) return;
    const k = scaleNow();
    const r = stage.getBoundingClientRect();
    if (zoom === "fit") pan = { x: (r.width - p.w * k) / 2, y: (r.height - p.h * k) / 2 };
    paper.style.width = `${p.w}px`;
    paper.style.height = `${p.h}px`;
    paper.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${k})`;
    paper.style.setProperty("--inv", String(1 / k));
    zoomLabel.textContent = zoom === "fit" ? `${t("Fit")} · ${Math.round(k * 100)}%` : `${Math.round(k * 100)}%`;
  }
  function setZoom(z, at = null) {
    const p = pg();
    if (!p) return;
    const old = scaleNow();
    const next = z === "fit" ? "fit" : Math.max(0.05, Math.min(8, z));
    if (next !== "fit") {
      const r = stage.getBoundingClientRect();
      const c = at || { x: r.width / 2, y: r.height / 2 };
      if (zoom === "fit") pan = { x: (r.width - p.w * old) / 2, y: (r.height - p.h * old) / 2 };
      pan = { x: c.x - ((c.x - pan.x) * next) / old, y: c.y - ((c.y - pan.y) * next) / old };
    }
    zoom = next;
    applyView();
    scheduleRender(); // a sharper render when zooming in (bounded by MAX_RENDER)
  }
  const zoomBy = (f, at) => setZoom(scaleNow() * f, at);
  zoomMenu.addEventListener("click", () => {
    const r = zoomMenu.getBoundingClientRect();
    showContextMenu(app, r.left, r.bottom + 4, ZOOMS.map(([z, label]) => ({ label: t(label), checked: zoom === z, run: () => setZoom(z) })));
  });
  stage.addEventListener("wheel", (e) => {
    if (siteWrap.classList.contains("hidden") === false) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomBy(Math.exp(-e.deltaY * 0.0015), { x: e.clientX - r.left, y: e.clientY - r.top });
  }, { passive: false });
  // pan: drag with the mouse (any button; Space + drag works the same way)
  let drag = null;
  stage.addEventListener("pointerdown", (e) => {
    if (e.target === slider || !app.page || !siteWrap.classList.contains("hidden")) return;
    drag = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return;
      drag.moved = true;
      stage.classList.add("panning");
      if (zoom === "fit") zoom = fitScale(); // pan keeps the current scale; the label switches from Fit to a percentage
    }
    pan = { x: drag.px + e.clientX - drag.x, y: drag.py + e.clientY - drag.y };
    applyView();
  });
  const endDrag = () => {
    drag = null;
    stage.classList.remove("panning");
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  stage.addEventListener("keydown", (e) => {
    const step = 40;
    const k = { "+": () => zoomBy(1.25), "=": () => zoomBy(1.25), "-": () => zoomBy(0.8), 0: () => setZoom("fit"), 1: () => setZoom(1), ArrowLeft: () => panBy(step, 0), ArrowRight: () => panBy(-step, 0), ArrowUp: () => panBy(0, step), ArrowDown: () => panBy(0, -step) }[e.key];
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    k();
  });
  function panBy(dx, dy) {
    if (zoom === "fit") zoom = fitScale();
    pan = { x: pan.x + dx, y: pan.y + dy };
    applyView();
  }
  // a render skipped while the panel was hidden or not laid out yet runs as soon as the stage gets its size
  let stale = false;
  const loads = new WeakSet(); // folders on disk whose contents we wait for
  if (typeof ResizeObserver === "function")
    new ResizeObserver(() => {
      if (!visible()) return;
      if (zoom === "fit") applyView();
      if (isApp()) sizeSite();
      if (stale) (stale = false), scheduleRender();
    }).observe(stage);

  // ---- render (debounced, bounded, only while visible)
  async function render() {
    const doc = app.doc;
    paintChrome();
    if (doc && !visible()) stale = true;
    if (!doc || !visible()) return;
    if (busy) {
      again = true;
      return;
    }
    if (playing?.frames) return; // every frame shows the newest state
    busy = true;
    try {
      const page = app.page;
      if (doc.web && !page.root.children.length) {
        paper.classList.add("hidden");
        siteWrap.classList.remove("hidden");
        if (appMeta(doc.web)) {
          await doc.web.load?.([...doc.web.files.keys()].filter((p) => !p.startsWith("data/")));
          if (!apps) {
            apps = (await import("./app-stage.js")).createAppStage(vs, siteWrap, sizeSite);
            stage.before(apps.strip);
            stage.append(apps.card);
          }
          if (app.doc !== doc) return void (again = true);
          site.classList.add("hidden");
          siteWrap.classList.toggle("hidden", (await apps.render(doc)) === "card");
          sizeSite();
          return;
        }
        apps?.leave();
        site.classList.remove("hidden");
        const [{ buildPreview }, { toDataUrl }, { previewFrame }] = await Promise.all([import("../../engine/web/index.js"), import("../code/preview.js"), import("../code/preview-frame.js")]);
        const entry = doc.web.settings?.page && doc.web.has(doc.web.settings.page) ? doc.web.settings.page : doc.web.entry;
        // a folder on disk: contents arrive when the page asks for them, then this is drawn again
        if (doc.web.disk) {
          await doc.web.load([entry]);
          if (!loads.has(doc.web)) loads.add(doc.web), doc.web.on("load", () => app.doc === doc && scheduleRender());
        }
        const res = buildPreview(doc.web.live || doc.web.source, entry, {
          config: { mode: "preview" },
          makeScriptUrl: (code) => `data:text/javascript;charset=utf-8,${encodeURIComponent(scriptsBlocked(app.prefs, doc) ? "" : code)}`,
          makeAssetUrl: toDataUrl,
        });
        site.srcdoc = previewFrame(app, doc, res.html, { sandbox: "" }).srcdoc;
        sizeSite();
        return;
      }
      apps?.leave();
      siteWrap.classList.add("hidden");
      if (!doc.office) say(""), (timeBar.hidden = playhead.hidden = true);
      if (doc.office && !page.root.children.length) {
        await drawView(doc);
        return;
      }
      shown = null;
      const want = Math.min(2, scaleNow() * (devicePixelRatio || 1));
      const k = Math.min(want, MAX_RENDER / Math.max(page.w, page.h));
      const r = await exportRaster(app, { page, format: "png", scale: Math.max(0.02, k) });
      showImage(r.bytes);
      paintRings();
    } catch {
      /* the page may be empty or mid-edit */
    } finally {
      busy = false;
      if (again) {
        again = false;
        scheduleRender();
      }
    }
  }
  const scheduleRender = debounce(render, 350);
  /** Draws the picture of the document's studio. `moving`: a frame while it plays, coarser and without the rest of the panel. */
  async function drawView(doc, moving = false) {
    const view = canvasView(doc);
    const model = doc.office.model;
    if (!view) return say(t("This studio has no picture for the canvas yet."));
    const job = moving ? null : activity.begin({ label: t("Drawing the preview") });
    // the first picture of a 3D scene takes seconds without a fast graphics chip: say so instead of showing empty paper
    const slow = shown ? 0 : setTimeout(() => shown || app.doc !== doc || say(t("Drawing the preview")), 400);
    try {
      if (!moving) {
        const s = (await view.span?.(app, doc, model)) || null;
        if (s && !span) time = s.at;
        span = s;
        if (s) time = Math.max(s.from, Math.min(s.to, time));
      }
      const asked = shownIdx;
      const r = await view.picture(app, doc, model, { index: asked, time, maxPx: MAX_RENDER, moving });
      if (app.doc !== doc) return void (again = true);
      if (!r) {
        shown = null;
        return say(t("There is nothing to see here yet."));
      }
      say("");
      const first = !shown || shown.w !== r.width || shown.h !== r.height;
      shown = { w: r.width, h: r.height, labels: r.labels || [], what: r.what, note: r.note, marks: r.marks, xOf: r.xOf };
      // while it was drawn the person or the assistant may have gone on to another page: that one is drawn next
      if (shownIdx === asked) shownIdx = r.index;
      if (r.source instanceof Uint8Array) showImage(r.source);
      else {
        // the studio may draw into the same canvas again: keep a copy
        drawn.width = r.source.width;
        drawn.height = r.source.height;
        drawn.getContext("2d").drawImage(r.source, 0, 0);
        img.classList.add("hidden");
        drawn.classList.remove("hidden");
        if (!moving || first) applyView();
      }
      if (moving) return paintTime();
      paintPages();
      paintInfo();
      paintTime();
      paintRings();
    } catch (err) {
      console.warn("Canvas preview:", err);
      say(t("The preview could not be drawn. Open the document in its studio to see it."));
    } finally {
      clearTimeout(slow);
      job?.end();
    }
  }
  function say(text) {
    message.textContent = text;
    message.hidden = !text;
    paper.classList.toggle("hidden", !!text);
  }

  // ---- what moves
  function paintTime() {
    const view = canvasView(app.doc);
    timeBar.hidden = !(view && shown && (span || view.play));
    if (timeBar.hidden) return;
    const label = playing ? t("Stop") : t(view.playTip || "Play");
    // only when it changes: a new icon under the pointer between press and release would swallow the click
    if (playBtn.dataset.tip !== label) {
      playBtn.replaceChildren(iconEl(playing ? "stop-fill" : "of:anim-play"));
      playBtn.setAttribute("aria-label", label);
      playBtn.dataset.tip = label;
    }
    scrub.hidden = clockEl.hidden = !span;
    playhead.hidden = !(span && shown.xOf);
    if (!span) return;
    scrub.value = String(Math.round(((time - span.from) / Math.max(0.001, span.to - span.from)) * 1000));
    clockEl.textContent = `${clock(time - span.from)} / ${clock(span.to - span.from)}`;
    scrub.setAttribute("aria-valuetext", clockEl.textContent);
    if (shown.xOf) playhead.style.transform = `translateX(${shown.xOf(time)}px)`;
  }
  async function play() {
    const doc = app.doc;
    const view = canvasView(doc);
    if (!view || !shown) return;
    stopCompare();
    const me = (playing = { stop() {}, frames: !view.play });
    if (span && time >= span.to - 0.05) time = span.from;
    paintTime();
    try {
      if (view.play) {
        const r = await view.play(app, doc, {
          at: time, index: shownIdx,
          onTime: (s) => (visible() && app.doc === doc ? ((time = s), paintTime()) : stopPlay()),
          onEnd: () => ((time = span?.from ?? 0), playing === me && stopPlay()),
        });
        if (playing !== me) return void r?.stop();
        if (!r) return stopPlay(); // it has a player of its own
        me.stop = r.stop;
        return;
      }
      while (busy) await new Promise(requestAnimationFrame);
      const from = time;
      const t0 = performance.now();
      while (playing === me && visible() && app.doc === doc) {
        time = Math.min(span.to, from + (performance.now() - t0) / 1000);
        await drawView(doc, true);
        if (time >= span.to) break;
        await new Promise(requestAnimationFrame);
      }
    } catch (err) {
      app.toast(err.message, "danger", 5000);
    }
    if (playing === me) stopPlay();
  }
  function stopPlay() {
    const p = playing;
    if (!p) return;
    playing = null;
    p.stop();
    paintTime();
    if (p.frames) scheduleRender(); // the sharp picture of where it stopped
  }
  scrub.addEventListener("input", () => {
    if (!span) return;
    vs.hub.live?.release();
    stopPlay();
    time = span.from + (Number(scrub.value) / 1000) * (span.to - span.from);
    paintTime();
    if (!shown?.xOf) scheduleRender(); // a song shows its place with the line
  });

  function showImage(bytes) {
    img.classList.remove("hidden");
    drawn.classList.add("hidden");
    const next = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
    img.src = next;
    if (url) URL.revokeObjectURL(url);
    url = next;
    applyView();
  }
  function sizeSite() {
    const r = stage.getBoundingClientRect();
    // an app fills the panel in its real size until a device is chosen
    const w = device ? DEVICES.find((d) => d[0] === device)[2] : isApp() ? Math.max(320, Math.round(r.width - 8)) : 1280;
    const k = Math.min(1, (r.width - 8) / w);
    for (const f of siteWrap.children) Object.assign(f.style, { width: `${w}px`, height: `${Math.max(200, (r.height - 8) / k)}px`, transform: `scale(${k})` });
  }

  // ---- chrome: page list, studio buttons, info, outline, empty state
  function paintChrome() {
    const doc = app.doc;
    el.classList.toggle("is-empty", !doc);
    outlineBtn.hidden = !!doc?.office; // their layers are in their studio
    el.classList.toggle("is-web", !!(doc?.web && !app.page?.root.children.length));
    if (!doc) return paintEmpty();
    const page = app.page;
    paintPages();
    const [main, ...others] = studiosFor(doc);
    openMain.hidden = !main; // its studio is switched off in Settings ▸ Labs
    // in a narrow panel this menu has Export, too
    openMore.classList.toggle("only-export", !others.length);
    if (main) {
      openMain.replaceChildren(iconEl(studioIconSpec(main)), h("span", t("Open in {studio}", { studio: t(main.label) })));
      openMain.onclick = () => app.setStudio(main.id, { user: true });
    }
    empty(deviceBar);
    const kind = appMeta(doc.web)?.kind;
    el.classList.toggle("is-app", !!kind);
    reloadBtn.hidden = kind !== "simple";
    if (el.classList.contains("is-web") && kind !== "node") for (const [id, label, , icon] of DEVICES) deviceBar.append(btn(icon, label, () => { device = device === id ? null : id; paintChrome(); sizeSite(); }, { "aria-pressed": String(device === id || (!device && !kind && id === "desktop")) }));
    paintInfo();
    paintOutline();
    paintTouched();
  }
  function paintInfo() {
    const doc = app.doc;
    const page = app.page;
    let layers = 0;
    for (const p of doc.pages) (function count(n) { for (const c of n.children || []) { layers++; count(c); } })(p.root);
    if (doc.office && !page.root.children.length)
      info.replaceChildren(...[h("strong", doc.name),
        shown && doc.office.kind !== "sound" ? h("span", `${Math.round(shown.w)} × ${Math.round(shown.h)} px`) : null,
        shown?.labels.length > 1 && !shown.what ? h("span", t("{n} page(s)", { n: String(shown.labels.length) })) : null,
        span ? h("span", clock(span.to - span.from)) : null, shown?.note ? h("span", shown.note) : null].filter(Boolean));
    else info.replaceChildren(...[h("strong", doc.name), h("span", `${Math.round(page.w)} × ${Math.round(page.h)} px`), h("span", t("{n} page(s)", { n: String(doc.pages.length) })), h("span", t("{n} layer(s)", { n: String(layers) })), doc.web ? h("span", t("{n} website file(s)", { n: String(doc.web.files.size) })) : null].filter(Boolean));
  }
  function paintPages() {
    const doc = app.doc;
    if (!doc) return;
    empty(pageSel);
    if (doc.office) {
      const { labels = [], what } = shown || {};
      labels.forEach((label, i) => pageSel.append(h("option", { value: String(i), selected: i === shownIdx }, `${i + 1}. ${label}`)));
      pageSel.setAttribute("aria-label", what || t("Page"));
      pageSel.classList.toggle("hidden", labels.length < 2);
      return;
    }
    pageSel.setAttribute("aria-label", t("Page"));
    doc.pages.forEach((p, i) => pageSel.append(h("option", { value: String(i), selected: p === app.page }, `${i + 1}. ${p.name || t("Page")}`)));
    pageSel.classList.toggle("hidden", doc.pages.length < 2);
  }
  pageSel.addEventListener("change", () => {
    vs.hub.live?.release(); // the person chose where to look
    if (app.doc?.office && shown) {
      stopCompare();
      shownIdx = Number(pageSel.value);
      return scheduleRender();
    }
    const p = app.doc?.pages[Number(pageSel.value)];
    if (p) app.setActivePage(p);
  });
  openMore.addEventListener("click", () => {
    const r = openMore.getBoundingClientRect();
    const doc = app.doc;
    showContextMenu(app, r.left, r.bottom + 4, studiosFor(doc).map((x) => ({ label: t("Open in {studio}", { studio: t(x.label) }), icon: studioIconSpec(x), run: () => app.setStudio(x.id, { user: true }) })).concat("-", { label: t("Export…"), icon: "download", run: () => app.run("file.export") }));
  });

  function paintEmpty() {
    if (session.running) return emptyEl.replaceChildren(iconEl("easel"), h("p", t("What Vibe builds appears here.")));
    const ideas = [
      ["Build a to-do app", "Build a to-do app with due dates: overdue tasks on top, tick them off, filter by open and done."],
      ["Design a logo", t("Design a clean logo for a coffee roaster called “Ember & Oak” with three color variations.")],
      ["Build a landing page", t("Create a landing page for a note-taking app called Fieldnote.")],
    ];
    emptyEl.replaceChildren(
      iconEl("easel"),
      h("p", t("Open or create a document: Vibe's changes appear here live.")),
      h("div.of-vcv__ideas", ideas.map(([label, prompt]) => h("button.of-btn.of-btn--sm", { type: "button", onclick: () => vs.chat?.setInput(prompt) }, t(label)))),
      h("p.of-vcv__newhead", t("Or start with an empty one:")),
      h("div.of-vcv__new", listStudios().filter((s) => s.document || s.newDocument).map((s) => h("button.of-btn.of-btn--sm", { type: "button", title: t(s.blurb), "aria-label": t("New in {studio}", { studio: t(s.label) }), onclick: () => app.emit("dialog", { id: "new", studio: s.id }) }, iconEl(studioIconSpec(s)), t(s.label)))),
    );
  }

  // outline: a tree of the active page (newest on top like the Layers panel)
  function paintOutline() {
    outlineWrap.classList.toggle("hidden", !showOutline || !app.page?.root.children.length);
    if (!showOutline || !visible()) return;
    const page = app.page;
    const sel = new Set(app.selection);
    const touchedIds = new Set(lastTouched().map((c) => c.id));
    const focusId = outline.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    empty(outline);
    let n = 0;
    const row = (node, depth, group) => {
      if (++n > MAX_OUTLINE) return;
      const kids = node.children || [];
      const open = !collapsed.has(node.id);
      const item = h("div.of-vcv__node", { role: "treeitem", tabindex: "-1", "data-id": node.id, "aria-level": String(depth + 1), "aria-selected": String(sel.has(node)), "aria-expanded": kids.length ? String(open) : null, draggable: "true", class: `${sel.has(node) ? "selected" : ""} ${touchedIds.has(node.id) ? "touched" : ""} ${node.visible === false ? "hidden-layer" : ""}`, style: { paddingLeft: `${4 + depth * 14}px` } },
        kids.length ? h("button.of-vcv__twisty", { type: "button", tabindex: "-1", "aria-label": open ? t("Collapse") : t("Expand"), onclick: (e) => { e.stopPropagation(); toggleNode(node); } }, iconEl(open ? "chevron-down" : "chevron-right")) : h("span.of-vcv__twisty"),
        iconEl(layerIcon(node.type)),
        h("span.of-vcv__name", node.name || node.type),
        touchedIds.has(node.id) ? h("span.of-vcv__ai", { title: t("Touched by AI in the last run") }, "AI") : null,
        h("button.of-vcv__eye", { type: "button", tabindex: "-1", "aria-label": node.visible === false ? t("Show layer") : t("Hide layer"), "aria-pressed": String(node.visible === false), onclick: (e) => { e.stopPropagation(); setFlag(node, "visible", node.visible === false); } }, iconEl(node.visible === false ? "eye-slash" : "eye")),
        h("button.of-vcv__lock", { type: "button", tabindex: "-1", "aria-label": node.locked ? t("Unlock layer") : t("Lock layer"), "aria-pressed": String(!!node.locked), onclick: (e) => { e.stopPropagation(); setFlag(node, "locked", !node.locked); } }, iconEl(node.locked ? "lock" : "unlock")),
      );
      item.addEventListener("click", (e) => selectNode(node, e.shiftKey || e.ctrlKey || e.metaKey));
      item.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData(LAYER_DRAG, node.id);
        e.dataTransfer.setData("text/plain", `@${node.name || node.type}`);
        e.dataTransfer.effectAllowed = "copy";
      });
      group.append(item);
      if (kids.length && open) {
        const g = h("div", { role: "group" });
        group.append(g);
        for (const c of [...kids].reverse()) row(c, depth + 1, g);
      }
    };
    for (const c of [...page.root.children].reverse()) row(c, 0, outline);
    if (n > MAX_OUTLINE) outline.append(h("div.of-vcv__more", t("Showing the first {n} layers.", { n: String(MAX_OUTLINE) })));
    const first = (focusId && outline.querySelector(`[data-id="${CSS.escape(focusId)}"]`)) || outline.querySelector(".selected") || outline.querySelector(".of-vcv__node");
    if (first) first.tabIndex = 0;
    if (focusId) first?.focus();
  }
  function toggleNode(node) {
    if (collapsed.has(node.id)) collapsed.delete(node.id);
    else collapsed.add(node.id);
    paintOutline();
  }
  function setFlag(node, key, value) {
    app.doc?.set(node, { [key]: value }, key === "visible" ? (value ? "Show Layer" : "Hide Layer") : value ? "Lock Layer" : "Unlock Layer");
  }
  function selectNode(node, add = false) {
    if (node._page && node._page !== app.page) app.setActivePage(node._page);
    app.select([node], { toggle: add });
  }
  outline.addEventListener("keydown", (e) => {
    const items = [...outline.querySelectorAll(".of-vcv__node")];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    const node = app.doc?.find(items[i].dataset.id);
    const go = (j) => {
      const x = items[Math.max(0, Math.min(items.length - 1, j))];
      items.forEach((it) => (it.tabIndex = -1));
      x.tabIndex = 0;
      x.focus();
    };
    const act = {
      ArrowDown: () => go(i + 1),
      ArrowUp: () => go(i - 1),
      Home: () => go(0),
      End: () => go(items.length - 1),
      ArrowRight: () => node?.children?.length && collapsed.has(node.id) && toggleNode(node),
      ArrowLeft: () => node?.children?.length && !collapsed.has(node.id) && toggleNode(node),
      Enter: () => node && selectNode(node),
      " ": () => node && selectNode(node, true),
      h: () => node && setFlag(node, "visible", node.visible === false),
      l: () => node && setFlag(node, "locked", !node.locked),
      a: () => node && vs.chat?.addLayer?.(node),
    }[e.key];
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  });
  function toggleOutline() {
    showOutline = !showOutline;
    outlineBtn.setAttribute("aria-pressed", String(showOutline));
    paintOutline();
  }

  // ---- AI rings and "Touched by AI" chips (from the chat's last run with changes)
  function lastTouched() {
    const r = vs.changes?.lastRun(vs.hub.active?.id);
    if (!r || r.doc !== app.doc) return [];
    return r.set.layers.filter((c) => c.kind !== "removed");
  }
  /** The document of a studio as it was before the chat's last run that changed it. */
  function lastModel(runId = null) {
    const r = vs.changes?.modelRun?.(vs.hub.active?.id, runId);
    return r?.doc === app.doc ? r : null;
  }
  let ringsFresh = false;
  function paintRings() {
    empty(rings);
    const box = (b, title = "") => rings.append(h("div.of-vcv__ring", { class: ringsFresh ? "fresh" : "", title, style: { left: `${b.x}px`, top: `${b.y}px`, width: `${Math.max(1, b.w)}px`, height: `${Math.max(1, b.h)}px` } }));
    if (app.doc?.office) {
      const r = lastModel();
      const view = canvasView(app.doc);
      const ids = r && shown?.marks && view?.changed ? view.changed(r.model, app.doc.office.model) : [];
      for (const b of ids.length ? shown.marks(ids).slice(0, 80) : []) box(b);
      compareBtn.disabled = !r;
      return;
    }
    const list = lastTouched().slice(0, 80);
    for (const c of list) {
      const n = app.doc?.find(c.id);
      if (!n || n._page !== app.page) continue;
      const b = layerBounds(n);
      if (!b) continue;
      rings.append(h("div.of-vcv__ring", { class: ringsFresh ? "fresh" : "", title: c.name || c.type, style: { left: `${b.x}px`, top: `${b.y}px`, width: `${Math.max(1, b.w)}px`, height: `${Math.max(1, b.h)}px` } }));
    }
    for (const n of app.selection) {
      if (n._page !== app.page) continue;
      const b = layerBounds(n);
      if (b) rings.append(h("div.of-vcv__sel", { style: { left: `${b.x}px`, top: `${b.y}px`, width: `${Math.max(1, b.w)}px`, height: `${Math.max(1, b.h)}px` } }));
    }
    ringsFresh = false;
  }
  function paintTouched() {
    const list = lastTouched();
    empty(touched);
    touched.classList.toggle("hidden", !list.length);
    if (!list.length) return;
    touched.append(h("span.of-vcv__tlabel", iconEl("stars"), t("Touched by AI")));
    for (const c of list.slice(0, 12)) {
      touched.append(h("button.of-mchip.of-mchip--layer", { type: "button", role: "listitem", title: t("Select {name}", { name: c.name || c.type }), onclick: () => { const n = app.doc?.find(c.id); if (n) selectNode(n); } }, iconEl(layerIcon(c.type)), h("span", c.name || c.type)));
    }
    if (list.length > 12) touched.append(h("span.of-vcv__more", t("+{n} more", { n: String(list.length - 12) })));
    const r = vs.changes?.lastRun(vs.hub.active?.id);
    compareBtn.disabled = !r?.beforeThumb;
  }

  // ---- before / after slider
  async function compare(runId) {
    const view = canvasView(app.doc);
    if (view) {
      const m = lastModel(runId) || (runId ? null : lastModel());
      const doc = app.doc;
      if (!m || !shown) return app.toast(t("Vibe has not changed this document in this chat."), "warning", 2600);
      stopPlay();
      while (busy) await new Promise(requestAnimationFrame);
      busy = true;
      let was = null;
      try {
        was = await view.picture(app, doc, m.model, { index: shownIdx, time, maxPx: MAX_RENDER });
        if (was && !(was.source instanceof Uint8Array)) {
          const copy = Object.assign(document.createElement("canvas"), { width: was.source.width, height: was.source.height });
          copy.getContext("2d").drawImage(was.source, 0, 0);
          was.url = copy.toDataURL();
        } else if (was) was.url = URL.createObjectURL(new Blob([was.source], { type: "image/png" }));
      } catch {
        /* said below */
      }
      busy = false;
      if (again) (again = false), scheduleRender();
      if (app.doc !== doc) return;
      if (!was) return app.toast(t("There was nothing here before the last run."), "warning", 2600);
      startCompare(m.id, was.url);
      return;
    }
    const r = runId ? vs.changes?.run(runId) : vs.changes?.lastRun(vs.hub.active?.id);
    if (!r?.beforeThumb) return app.toast(t("No before picture for this run (it did not change a design page)."), "warning", 2600);
    if (r.doc !== app.doc) app.activateDoc(r.doc);
    startCompare(r.id, r.beforeThumb);
  }
  function startCompare(id, src) {
    comparing = id;
    beforeImg.src = src;
    paper.classList.add("comparing");
    slider.classList.remove("hidden");
    compareBtn.setAttribute("aria-pressed", "true");
    setClip();
  }
  function stopCompare() {
    comparing = null;
    paper.classList.remove("comparing");
    slider.classList.add("hidden");
    compareBtn.setAttribute("aria-pressed", "false");
  }
  const setClip = () => beforeImg.style.setProperty("clip-path", `inset(0 ${100 - Number(slider.value)}% 0 0)`);
  slider.addEventListener("input", setClip);
  slider.addEventListener("pointerdown", (e) => e.stopPropagation());

  // ---- wiring
  for (const ev of ["docchange", "doc", "page"]) app.on(ev, () => (visible() ? scheduleRender() : (stale = true)));
  app.on("studio", () => (visible() ? scheduleRender() : stopPlay()));
  app.on("selection", () => {
    if (!visible()) return;
    paintRings();
    paintOutlineSoon();
  });
  const paintOutlineSoon = debounce(() => visible() && paintChrome(), 200);
  app.on("doc", () => {
    stopCompare();
    stopPlay();
    shown = span = null;
    time = 0;
    drawn.width = 0; // never the picture of another document
    if (app.doc?.office) img.removeAttribute("src");
    empty(rings);
    paintTime();
    playhead.hidden = true;
    shownIdx = canvasView(app.doc)?.first ?? 0;
  });
  app.on("officestatus", () => visible() && app.doc?.office && scheduleRender());
  vs.changes?.on("change", () => {
    ringsFresh = true;
    if (visible()) paintOutlineSoon();
  });
  session.on("status", () => !app.doc && visible() && paintChrome());
  session.on("event", (e) => e.type === "tool_end" && visible() && scheduleRender());

  const api = {
    el,
    show: () => {
      paintChrome();
      applyView();
      render();
    },
    compare,
    // the live view (live-view.js): this panel as the canvas, when no studio is open
    live: {
      el: stage,
      visible,
      /** Shows page `i` of an Office document or design. */
      showIndex(i) {
        if (i < 0 || i === shownIdx) return;
        shownIdx = i;
        scheduleRender();
      },
      /** The page, screen or moment that shows these objects. */
      async showObjects(ids) {
        const doc = app.doc;
        const to = (await canvasView(doc)?.find?.(doc.office.model, ids)) || {};
        if (app.doc !== doc || playing) return;
        if (to.time !== undefined && Math.abs(to.time - time) > 0.01) (time = to.time), scheduleRender();
        if (to.index !== undefined) api.live.showIndex(to.index);
      },
      /** Where they are on the picture, in its own pixels. */
      marks: (ids) => (app.doc?.office && !stale && shown?.marks ? shown.marks(ids) : []),
      /** A rectangle of the shown page in window coordinates. */
      toWindow(b) {
        const r = paper.getBoundingClientRect();
        const k = scaleNow();
        return { left: r.left + b.x * k, top: r.top + b.y * k, width: b.w * k, height: b.h * k };
      },
    },
  };
  vs.canvas = api;
  vs.hub.canvas = api.live;
  return api;
}
