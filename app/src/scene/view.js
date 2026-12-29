// Scene Studio workspace (docs/scene-studio.md ▸ Workspace): media bin (left), viewer with transport (center),
// inspector (right), tool strip and timeline (bottom): the layout video editors share. One instance per open scene
// document, created by scene/host.js.
//
//   mountScene(host, doc, app) → instance
// The instance is also the API the commands (commands/scene.js) and the assistant's tools (vibe/tools/scene.js) use:
//   model(), commit(label, next, opts), select(ids), seek(t), play(), pause(), toggle(), state, store,
//   importFiles(files), addText(), addShape(kind), addSolid(), addAdjustment(), splitAtPlayhead(), deleteSelection(),
//   setIn() / setOut(), addMarker(), step(frames), goEdit(dir), setTool(id), fit(), frame(t, scale) → canvas
// Clock: while playing, the audio engine's context time is the master; the viewer draws the frame of that time on
// every animation frame and the <video> elements follow it. Paused, the viewer draws state.t.
// Invariants: every edit is ONE commitOffice step (undo / redo, history panel, autosave); view state (playhead,
// zoom, selection, tool) is never saved; the instance releases its media store and audio context in destroy().
import { textOf } from "../core/text-encoding.js";
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { commitOffice } from "../core/office.js";
import { setPanelSlot } from "../ui/panels/slots.js";
import { platform } from "../platform/index.js";
import { promptDialog, confirmDialog } from "../ui/dialogs.js";
import * as M from "./model.js";
import { isTrack, valueAt } from "./keyframes.js";
import { sourceTime } from "./evaluate.js";
import { createCompositor, contentGeom } from "./render.js";
import { resizeSeq } from "./format.js";
import { createMediaStore, probeMedia, mediaKind } from "./media.js";
import { fingerprint, isOffline, isReferenced, resolveMedia, matchFolder, sameFile, baseName, joinPath } from "./media-refs.js";
import { createAudioEngine } from "./audio.js";
import { createTimeline } from "./timeline.js";
import { createInspector } from "./inspector.js";
import { createActions } from "./actions.js";
import { parentMatrix, localMatrix, propAt, mul, invert as invertM, apply as applyM } from "./rig.js";
import { createBrowser } from "./browser.js";
import { installSceneMenus } from "./menus.js";
import { linkBadge } from "../ui/link-badge.js";
import { markContext } from "../ui/context-menu/index.js";

const TOOLS = [
  { id: "select", icon: "cursor", label: "Selection tool (V)", key: "v" },
  { id: "razor", icon: "scissors", label: "Razor tool (C)", key: "c" },
  { id: "slip", icon: "arrows-collapse", label: "Slip tool (Y)", key: "y" },
  { id: "hand", icon: "hand-index", label: "Hand tool (H)", key: "h" },
];
// what a new shape of these kinds starts with
const SHAPE_START = {
  path: { d: "M0 60C40 0 80 0 120 60S200 120 240 60", vw: 240, vh: 120, w: 720, h: 360, fill: null, stroke: "#3b82f6", strokeW: 14 },
  arc: { w: 360, h: 360, a0: 0, a1: 270, inner: 0.78 },
  chart: { w: 1000, h: 560, chart: { type: "bar", data: [["A", 42], ["B", 58], ["C", 71], ["D", 96]] } },
};
const SHUTTLE = [1, 2, 4, 8];
const isMod = (e) => (/Mac|iPhone|iPad/.test(navigator.platform || "") ? e.metaKey : e.ctrlKey);

/** The model of a scene document, normalized once (older files, foreign input). */
export function ensureScene(prj) {
  if (prj.model?._raw || prj.model?.version !== M.SCENE_VERSION || !Array.isArray(prj.model?.tracks)) {
    const { _raw, ...rest } = prj.model || {};
    prj.model = M.normalizeScene(rest);
  }
  return prj.model;
}

export function mountScene(host, doc, app) {
  const prj = doc.office;
  ensureScene(prj);
  const state = (prj.view.scene ||= { t: 0, zoom: 80, scrollX: 0, scrollY: 0, snap: true, tool: "select", loop: false });
  state.sel = new Set();
  state.keys = []; // selected keyframes [{ id, path, t }] (scene/keyops.js)
  state.twirl = new Set(); // clips whose keyframe rows are shown
  state.heights ||= {};
  state.guides ||= {};
  // open sequences: tabs (composition ids besides "main"), the breadcrumb of each tab and its playhead
  state.seq ||= "main";
  state.tabs ||= [];
  state.paths ||= {};
  state.times ||= {};
  state.graph = false;
  let playing = false;
  let rate = 1;
  let destroyed = false;
  let active = false;
  let raf = 0;
  let dirty = true;
  let peaks = new Map(); // media id → { rate, data } | "loading"

  // The timeline edits one sequence at a time: the root ("main") or an opened composition (state.seq). `rootModel()` is
  // the whole model (saved, undone, exported); `model()` here is the sequence on the timeline (scene/model.js ▸
  // sequence: the composition's tracks and clips plus the shared fps, media and comps).
  const rootModel = () => prj.model;
  let memo = { r: null, s: null, v: null };
  const model = () => {
    const r = prj.model;
    const s = state.seq || "main";
    if (s === "main") return r;
    if (!r.comps?.[s]) {
      state.seq = "main";
      return r;
    }
    if (memo.r !== r || memo.s !== s) memo = { r, s, v: M.sequence(r, s) };
    return memo.v;
  };
  const requestDraw = () => {
    dirty = true;
    if (!raf && !destroyed) raf = requestAnimationFrame(tick);
  };
  const store = createMediaStore(rootModel, () => requestDraw(), { preference: () => app.prefs.worldRenderer || "auto" });
  const audio = createAudioEngine(store);

  // Referenced media (scene/media-refs.js): on the desktop, imported video and sound files stay where they are and
  // the project stores their paths; their bytes are read when the scene opens. `refs.busy` while that runs,
  // `refs.changed` = items whose file exists but is not the same file any more.
  const refs = { busy: false, changed: new Set() };
  async function referTo(item, f) {
    if (!f.path || !platform.isDesktop || !platform.readFile || item.kind === "image") return item;
    return Object.assign(item, { path: f.path, size: f.bytes.length, hash: await fingerprint(f.bytes) });
  }
  function mediaFound() {
    peaks.clear();
    binKey = "";
    requestDraw();
  }
  const offlineToast = (n) => app.toast(t("{n, plural, one {# media file is} other {# media files are}} offline. Relink them in the Media panel.", { n }), "warning", 6000);
  async function resolveRefs() {
    const offline = Object.values(rootModel().media).filter(isOffline).length;
    if (!offline) return;
    if (!platform.readFile) {
      // the browser cannot read files by path: the media of a desktop project has to be picked again
      offlineToast(offline);
      binKey = "";
      requestDraw();
      return;
    }
    refs.busy = true;
    binKey = "";
    requestDraw();
    try {
      const res = await resolveMedia(rootModel(), { docPath: doc.path, read: (p) => platform.readFile(p) });
      for (const id of res.changed) refs.changed.add(id);
      if (res.moved.length) doc.saved = false; // found next to the project: the new paths are written with the next save
      const left = res.missing.length + res.changed.length;
      if (left && !destroyed) offlineToast(left);
    } finally {
      refs.busy = false;
      if (!destroyed) mediaFound();
    }
  }
  const compositor = createCompositor({ provider: store });

  // ------------------------------------------------------------------------------------------- DOM
  const canvas = h("canvas.of-scene-view__canvas");
  const overlay = h("canvas.of-scene-view__overlay");
  const stage = h("div.of-scene-view__stage", canvas, overlay);
  const tc = h("output.of-scene-tc", { title: t("Current time (hours:minutes:seconds:frames)") }, "00:00:00:00");
  const total = h("span.of-scene-tc__total", "00:00:00:00");
  const meterL = h("i");
  const meterR = h("i");
  const ibtn = (icon, label, fn, extra = {}) => {
    const b = h("button.of-scene-btn", { type: "button", title: t(label), "aria-label": t(label), ...extra }, h("sl-icon", { name: icon }));
    b.addEventListener("click", fn);
    return b;
  };
  const playBtn = ibtn("play-circle", "Play / Pause (Space)", () => api.toggle());
  const loopBtn = ibtn("arrow-repeat", "Loop playback", () => {
    state.loop = !state.loop;
    loopBtn.setAttribute("aria-pressed", String(state.loop));
  }, { "aria-pressed": String(state.loop) });
  const transport = h("div.of-scene-transport", { role: "toolbar", "aria-label": t("Transport") },
    tc,
    h("div.of-scene-transport__mid",
      ibtn("chevron-double-left", "Go to start (Home)", () => api.seek(0)),
      ibtn("arrow-left", "Previous edit (Up)", () => api.goEdit(-1)),
      ibtn("chevron-left", "Step back one frame (Left)", () => api.step(-1)),
      playBtn,
      ibtn("chevron-right", "Step forward one frame (Right)", () => api.step(1)),
      ibtn("arrow-right", "Next edit (Down)", () => api.goEdit(1)),
      ibtn("chevron-double-right", "Go to end (End)", () => api.seek(M.duration(model()))),
      loopBtn),
    h("div.of-scene-transport__right", h("span.of-scene-meter", { title: t("Output level"), "aria-hidden": "true" }, meterL, meterR), total));
  const viewer = h("div.of-scene-view", stage, transport);

  const binList = h("div.of-scene-bin__list", { role: "list" });
  const offlineBar = h("div.of-scene-bin__offline", { role: "status", hidden: true });
  const compBar = h("div.of-scene-bin__comp");
  const addBtn = (icon, label, fn) => {
    const b = h("button.of-scene-bin__add", { type: "button" }, h("sl-icon", { name: icon }), h("span", t(label)));
    b.addEventListener("click", fn);
    return b;
  };
  const mediaPane = h("div.of-scene-bin__pane",
    h("div.of-scene-bin__head", h("h3", t("Media")), ibtn("plus-lg", "Import media…", () => api.importDialog())),
    offlineBar,
    binList,
    h("div.of-scene-bin__adds",
      addBtn("fonts", "Text", () => api.addText()),
      addBtn("square", "Shape", () => api.addShape("rect")),
      addBtn("bezier2", "Path", () => api.editPath({ what: "new" })),
      addBtn("bar-chart", "Chart", () => api.addShape("chart")),
      addBtn("palette", "Solid color", () => api.addSolid()),
      addBtn("layers-half", "Adjustment", () => api.addAdjustment()),
      addBtn("plus-square-dotted", "Null object", () => api.addLayerAt("null")),
      addBtn("collection", "Templates", () => api.showBinTab("templates"))),
    compBar);
  const fxPane = h("div.of-scene-bin__pane");
  // Media and Effects are separate dockable panels (docs/workspaces.md); the effects browser is built when it first shows
  const mediaPanel = h("div.of-scene-bin", { role: "region", "aria-label": t("Media") }, mediaPane);
  const fxPanel = h("div.of-scene-bin", { role: "region", "aria-label": t("Effects") }, fxPane);
  const fontList = h("datalist", { id: "of-scene-fonts" }, ["Inter", "Arial", "Georgia", "Times New Roman", "Courier New", "Impact", "Verdana", "Trebuchet MS", "Segoe UI", "Helvetica"].map((f) => h("option", { value: f })));

  const toolBtns = new Map();
  let graph = null; // the graph editor (scene/graph.js), created on first use
  const graphBtn = ibtn("bezier2", "Graph editor (Shift+F3)", () => api.toggleGraph(), { "aria-pressed": "false" });
  const seqBar = h("div.of-scene-seqbar", { role: "tablist", "aria-label": t("Sequences") });
  const snapBtn = ibtn("magnet", "Snapping (S)", () => api.toggleSnap(), { "aria-pressed": String(state.snap) });
  // zoom slider: logarithmic over the zoom range (2 to 2000 pixels per second)
  const zoomSlider = h("input.of-scene-strip__zoom", { type: "range", min: "0", max: "1000", step: "1", title: t("Timeline zoom"), "aria-label": t("Timeline zoom") });
  const zoomToSlider = (z) => String(Math.round((Math.log(z / 2) / Math.log(1000)) * 1000));
  zoomSlider.addEventListener("input", () => {
    const z = 2 * Math.pow(1000, +zoomSlider.value / 1000);
    api.zoomBy(z / state.zoom);
  });
  const strip = h("div.of-scene-strip", { role: "toolbar", "aria-label": t("Timeline tools") },
    ...TOOLS.map((d) => {
      const b = ibtn(d.icon, d.label, () => api.setTool(d.id), { "aria-pressed": String(state.tool === d.id) });
      toolBtns.set(d.id, b);
      return b;
    }),
    h("span.of-scene-strip__sep"),
    snapBtn,
    ibtn("layout-split", "Split at playhead (Ctrl+K)", () => api.splitAtPlayhead()),
    ibtn("trash", "Delete (Delete; Shift+Delete closes the gap)", () => api.deleteSelection()),
    ibtn("bookmark-plus", "Add marker (M)", () => api.addMarker()),
    h("span.of-scene-strip__sep"),
    ibtn("plus-square", "Add video track", () => api.addTrack("video")),
    ibtn("music-note-beamed", "Add audio track", () => api.addTrack("audio")),
    h("span.of-scene-strip__sep"),
    graphBtn,
    ibtn("diamond", "Show keyframes of the selection (U)", () => api.toggleTwirl()),
    h("span.of-scene-strip__grow"),
    ibtn("zoom-out", "Zoom out (-)", () => api.zoomBy(1 / 1.4)),
    zoomSlider,
    ibtn("zoom-in", "Zoom in (+)", () => api.zoomBy(1.4)),
    ibtn("aspect-ratio", "Fit the sequence (\\)", () => timeline.fit()));
  // the timeline height: drag the bar above the tool strip
  const splitter = h("div.of-scene__split", { role: "separator", "aria-orientation": "horizontal", title: t("Drag to resize the timeline") });
  splitter.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = root.querySelector(".of-scene__bottom")?.getBoundingClientRect().height || 240;
    splitter.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      state.tlH = Math.max(120, Math.min(root.getBoundingClientRect().height - 200, Math.round(h0 - (ev.clientY - y0))));
      root.style.setProperty("--of-scene-tl-h", `${state.tlH}px`);
    };
    const up = () => {
      splitter.removeEventListener("pointermove", mv);
      splitter.removeEventListener("pointerup", up);
      requestDraw();
    };
    splitter.addEventListener("pointermove", mv);
    splitter.addEventListener("pointerup", up);
  });
  splitter.addEventListener("dblclick", () => {
    delete state.tlH;
    root.style.removeProperty("--of-scene-tl-h");
    requestDraw();
  });

  const live = h("div.of-scene__live", { role: "status", "aria-live": "polite" });
  const root = h("div.of-scene", { tabindex: "0", role: "application", "aria-label": t("Scene editor"), "aria-roledescription": t("video editor") });

  // ------------------------------------------------------------------------------------------- API
  const api = {
    kind: "scene",
    doc,
    state,
    store,
    compositor,
    audio,
    /** The whole scene model (what is saved and exported). */
    model: rootModel,
    /** The sequence on the timeline: the root, or the opened composition (scene/model.js ▸ sequence). */
    seqModel: model,
    /** Id of the sequence on the timeline: "main" or a composition id. */
    get seq() {
      return state.seq || "main";
    },
    requestDraw,
    focus: () => {
      if (!root.contains(document.activeElement) || document.activeElement === document.body) root.focus({ preventScroll: true });
    },
    toast: (msg, variant = "warning") => app.toast(msg, variant),
    prompt: (title, value) => promptDialog({ title, value }),
    peaksOf(id) {
      const got = peaks.get(id);
      if (got) return got === "loading" ? null : got;
      peaks.set(id, "loading");
      store.peaks(id).then((p) => {
        if (p) peaks.set(id, p);
        requestDraw();
      });
      return null;
    },

    /** Applies a new model as one undo step. Returns the model. */
    commit(label, next, opts = {}) {
      if (!next || next === prj.model) return prj.model;
      commitOffice(doc, label, next, opts);
      return next;
    },
    /** Where a clip is in the window at the playhead, or null when it is not on screen (marks of the assistant). */
    rectOf(id) {
      const m = model();
      const c = m.clips[id];
      if (!c || c.type === "audio" || state.t < c.start || state.t >= c.start + c.dur) return null;
      const b = boxOf(c, state.t);
      const pm = parentOf(c);
      const r = overlay.getBoundingClientRect();
      const k = r.width / m.width;
      const a = ((b.rot || 0) * Math.PI) / 180;
      const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
        const x = b.ox + (i * b.w) / 2;
        const y = b.oy + (j * b.h) / 2;
        const p = [b.x + x * Math.cos(a) - y * Math.sin(a), b.y + x * Math.sin(a) + y * Math.cos(a)];
        return pm ? applyM(pm, ...p) : p;
      });
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { left: r.left + Math.min(...xs) * k, top: r.top + Math.min(...ys) * k, width: (Math.max(...xs) - Math.min(...xs)) * k, height: (Math.max(...ys) - Math.min(...ys)) * k };
    },
    stage,
    /** Applies an edited sequence (from seqModel()) as one undo step. */
    commitSeq(label, next, opts = {}) {
      if (!next || next === model()) return prj.model;
      const seq = state.seq || "main";
      return api.commit(label, seq === "main" ? next : M.commitSequence(prj.model, seq, next), opts);
    },
    // --------------------------------------------------------------------------- sequences (compositions)
    /**
     * Shows a sequence on the timeline: "main" or a composition id. `from` = { clip } of the parent sequence when
     * a composition is opened from its clip: the breadcrumb extends and the playhead maps into the composition.
     */
    openSequence(seq, { from = null } = {}) {
      const r = rootModel();
      if (seq !== "main" && !r.comps?.[seq]) return;
      api.pause();
      const cur = state.seq || "main";
      state.times[cur] = state.t;
      let path = state.paths[seq];
      if (from) {
        const c = model().clips[from.clip];
        path = [...(state.paths[cur] || ["main"]), seq].filter((x, i, a) => a.indexOf(x) === i);
        if (c) state.times[seq] = c.remap !== undefined || c.in !== undefined ? Math.max(0, sourceTime(c, Math.max(0, Math.min(c.dur, state.t - c.start)))) : 0;
      }
      if (seq !== "main" && !state.tabs.includes(seq)) state.tabs.push(seq);
      state.paths[seq] = path || (seq === "main" ? ["main"] : ["main", seq]);
      state.seq = seq;
      state.sel = new Set();
      state.t = M.snapT(r, state.times[seq] || 0);
      renderSeqBar();
      requestAnimationFrame(() => timeline.fit());
      requestDraw();
      app.emit("scenestatus");
    },
    /** Closes the tab of a composition (the composition stays in the project). */
    closeSequence(seq) {
      state.tabs = state.tabs.filter((x) => x !== seq);
      if ((state.seq || "main") === seq) api.openSequence("main");
      else renderSeqBar();
    },
    /** Opens the composition of a composition clip in its own tab (double-click on the clip). */
    openCompClip(id) {
      const c = model().clips[id];
      if (c?.type === "comp") api.openSequence(c.comp, { from: { clip: id } });
    },
    newComposition() {
      const r = M.addComp(rootModel(), { name: t("Composition {n}", { n: Object.keys(rootModel().comps).length + 1 }) });
      api.commit("New Composition", r.model);
      api.openSequence(r.id);
    },
    /** Places a composition at the playhead of the sequence on the timeline (refused when it would contain itself). */
    placeComp(compId, { start = state.t, track = null } = {}) {
      try {
        const r = M.placeComp(model(), compId, { start, track });
        api.commitSeq("Add Composition", r.model);
        api.select([r.id]);
      } catch (err) {
        api.toast(err.message);
      }
    },
    async renameComp(compId) {
      const k = rootModel().comps[compId];
      const v = k && (await api.prompt(t("Composition name"), k.name));
      if (v) api.commit("Rename Composition", M.updateComp(rootModel(), compId, { name: v }));
    },
    async removeComp(compId) {
      const uses = M.compUsage(rootModel(), compId).length;
      if (uses && !(await confirmDialog({ title: "Delete composition", message: t("This composition is used by {n} clips. Delete it and those clips?", { n: uses }), ok: "Delete", danger: true }))) return;
      api.closeSequence(compId);
      api.commit("Delete Composition", M.removeComp(rootModel(), compId));
    },
    // --------------------------------------------------------------------------- graph editor
    /** Shows or hides the graph editor (loaded on first use) in place of the timeline. */
    async toggleGraph(on = !state.graph) {
      state.graph = !!on;
      graphBtn.setAttribute("aria-pressed", String(state.graph));
      if (state.graph && !graph) {
        const { createGraphEditor } = await import("./graph.js");
        if (destroyed) return;
        graph = createGraphEditor(api);
        timeline.el.after(graph.el);
      }
      timeline.el.hidden = state.graph;
      if (graph) graph.el.hidden = !state.graph;
      if (state.graph) requestAnimationFrame(() => graph?.fit());
      requestDraw();
    },
    select(ids, { add = false, keepKeys = false } = {}) {
      const next = add ? new Set(state.sel) : new Set();
      for (const id of ids) {
        if (add && state.sel.has(id) && ids.length === 1) next.delete(id);
        else next.add(id);
      }
      state.sel = next;
      if (!keepKeys) state.keys = state.keys.filter((k) => next.has(k.id) && add);
      requestDraw();
      app.emit("scenestatus");
    },
    /** Selects keyframes ([{ id, path, t }], clip-local times). */
    selectKeys(keys) {
      state.keys = keys.slice();
      requestDraw();
    },
    /** Shows the keyframe rows of clips (default: the selection, or every animated clip) or hides them (U). */
    toggleTwirl(ids = null) {
      const m = model();
      const list = ids?.length ? ids : api.selection().length ? api.selection() : Object.values(m.clips).filter((c) => M.animatedPaths(c).length).map((c) => c.id);
      timeline.toggleTwirl(list);
    },
    /** Opens the graph editor with one property of a clip. */
    async openGraph(id, path) {
      api.select([id]);
      await api.toggleGraph(true);
      graph?.solo?.(path);
    },
    // ---- templates (scene/template-panel.js, scene/templates/)
    /** Adds a template (its id, or a composition) at the playhead or at `start` as one step. @returns the clip id */
    async addTemplate(what, { start = state.t, track = null, values = null } = {}) {
      try {
        const m = model();
        const [{ insertTemplate, lookOf }, { buildTemplate, TEMPLATE_LIST }, { templateLang }] = await Promise.all([import("./templates/use.js"), import("./templates/index.js"), import("./template-panel.js")]);
        const comp = typeof what === "string" ? await buildTemplate(what, { w: m.width, h: m.height, lang: templateLang(), ...lookOf(rootModel()) }) : what;
        const r = insertTemplate(rootModel(), api.seq, comp, { start, track, values, use: TEMPLATE_LIST.find((x) => x.id === what)?.use });
        api.commit("Add Template", r.model);
        api.select([r.id]);
        return r.id;
      } catch (err) {
        api.toast(err.message);
        return null;
      }
    },
    editData: (clip, control) => import("./data-ui.js").then((m) => m.openDataDialog(api, app, { clip, control })),
    refreshData: (places) => import("./data-ui.js").then((m) => m.refreshData(api, app, places)),
    /** Gives all templates of the film one style and one brand (scene/look.js), as one step. */
    async setLook(look) {
      try {
        const { applyLook, normBrand } = await import("./look.js");
        let m = rootModel();
        const brand = look.brand && normBrand(look.brand);
        // the logo of a saved brand moves into the media of the film
        if (brand?.logo?.startsWith("data:")) {
          const name = `${brand.name} logo`;
          const there = Object.values(m.media).find((x) => x.name === name);
          if (there) brand.logo = there.id;
          else {
            const bytes = new Uint8Array(await (await fetch(brand.logo)).arrayBuffer());
            const r = M.addMedia(m, await probeMedia(bytes, name, /^data:([^;,]+)/.exec(brand.logo)[1]));
            [m, brand.logo] = [r.model, r.id];
          }
        }
        const r = await applyLook(m, "brand" in look ? { ...look, brand } : look);
        api.commit("Look of the Film", r.model);
        if (r.changed + r.recolored) api.toast(r.recolored ? t("{n} templates follow the look. {k} of them were changed by hand and took the colors only.", { n: r.changed + r.recolored, k: r.recolored }) : t("{n, plural, one {# template follows the look.} other {# templates follow the look.}}", { n: r.changed }), "success");
      } catch (err) {
        api.toast(err.message);
      }
    },
    /** The composition the template commands mean: the selected clip's, or the open one. */
    templateComp() {
      const c = model().clips[api.primary()];
      return c?.type === "comp" ? c.comp : api.seq !== "main" ? api.seq : null;
    },
    async saveTemplate(id = api.templateComp()) {
      try {
        const { toTemplateFile } = await import("./templates/use.js");
        const text = toTemplateFile(rootModel(), id);
        await platform.saveFile({ bytes: new TextEncoder().encode(text), suggestedName: `${rootModel().comps[id].name.replace(/[\\/:*?"<>|]+/g, "_")}.scenetemplate.json`, mime: "application/json", filters: [{ name: "Scene template", extensions: ["json"] }] });
      } catch (err) {
        if (err?.name !== "AbortError") api.toast(err.message);
      }
    },
    async openTemplateFile() {
      const [f] = await platform.openFiles({ accept: [{ description: "Scene template", extensions: ["json"] }], multiple: false }).catch(() => []);
      if (!f) return;
      try {
        const { readTemplateFile } = await import("./templates/use.js");
        await api.addTemplate(readTemplateFile(textOf(f.bytes)));
      } catch (err) {
        api.toast(err.message);
      }
    },
    showBinTab(which) {
      if (which === "templates") {
        ensureTemplates().then(() => templates.focusSearch());
        return app.dock?.reveal("scene-templates");
      }
      const fx = which === "effects";
      if (fx) ensureBrowser();
      app.dock?.reveal(fx ? "scene-effects" : "scene-media");
      if (fx) browser.focusSearch();
    },
    revealInspector: () => (app.dock?.reveal("scene-inspector"), inspector.reveal()),
    seek(time, { scrub = false } = {}) {
      const m = model();
      state.t = M.snapT(m, Math.max(0, Number.isFinite(time) ? time : M.duration(m)));
      if (playing && !scrub) startAudio();
      if (playing && scrub) api.pause();
      requestDraw();
    },
    step(frames) {
      api.pause();
      api.seek(state.t + frames / model().fps);
    },
    goEdit(dir) {
      const pts = M.editPoints(model());
      const eps = 0.5 / model().fps;
      const next = dir > 0 ? pts.find((p) => p > state.t + eps) : [...pts].reverse().find((p) => p < state.t - eps);
      if (next !== undefined) api.seek(next);
    },
    play(playRate = 1) {
      const m = model();
      if (state.t >= M.duration(m) - 0.5 / m.fps) state.t = m.range ? m.range.in : 0;
      rate = playRate;
      playing = true;
      store.setPlaying(true, rate);
      startAudio();
      playBtn.firstChild.name = "pause";
      requestDraw();
    },
    pause() {
      if (!playing) return;
      const now = audio.time();
      if (now !== null) state.t = M.snapT(model(), now);
      playing = false;
      rate = 1;
      audio.stop();
      store.setPlaying(false);
      playBtn.firstChild.name = "play-circle";
      requestDraw();
    },
    toggle: () => (playing ? api.pause() : api.play()),
    get playing() {
      return playing;
    },
    /** J / K / L: L plays forward, again = faster; K stops; J steps back one second (reverse playback is not supported). */
    shuttle(dir) {
      if (dir === 0) return api.pause();
      if (dir < 0) {
        api.pause();
        return api.seek(state.t - 1);
      }
      const i = playing ? SHUTTLE.indexOf(rate) : -1;
      api.play(SHUTTLE[Math.min(SHUTTLE.length - 1, i + 1)]);
    },
    setTool(id) {
      state.tool = id;
      for (const [k, b] of toolBtns) b.setAttribute("aria-pressed", String(k === id));
      requestDraw();
    },
    toggleSnap() {
      state.snap = !state.snap;
      snapBtn.setAttribute("aria-pressed", String(state.snap));
    },
    zoomBy(f) {
      timeline.zoomAround(f, state.t);
    },
    fit: () => timeline.fit(),

    // --------------------------------------------------------------------------- editing
    selection: () => [...state.sel].filter((id) => model().clips[id]),
    /** The one clip the panels and the viewer edit: the selected clip, or the picture of a linked pair. */
    primary() {
      const ids = api.selection();
      if (ids.length < 2) return ids[0] || null;
      const m = model();
      const link = m.clips[ids[0]].link;
      if (!link || ids.some((id) => m.clips[id].link !== link)) return null;
      const pics = ids.filter((id) => m.clips[id].type !== "audio");
      return pics.length === 1 ? pics[0] : null;
    },
    splitAtPlayhead() {
      const m = model();
      const ids = api.selection();
      const r = ids.length ? ids.reduce((acc, id) => {
        const s = M.splitClip(acc.model, id, state.t);
        return { model: s.model, ids: s.id ? [...acc.ids, s.id] : acc.ids };
      }, { model: m, ids: [] }) : M.splitAll(m, state.t);
      api.commitSeq("Split Clip", r.model);
    },
    deleteSelection({ ripple = false } = {}) {
      const ids = api.selection();
      if (!ids.length) return;
      api.commitSeq(ripple ? "Ripple Delete" : "Delete Clip", M.deleteClips(model(), ids, { ripple }));
      api.select([]);
    },
    duplicateSelection() {
      const r = M.duplicateClips(model(), api.selection());
      if (r.ids.length) {
        api.commitSeq("Duplicate Clip", r.model);
        api.select(r.ids);
      }
    },
    selectAll: () => api.select(Object.keys(model().clips)),
    /** Trims the clips under the playhead (or the selection) so they start (Q) or end (W) at the playhead, closing the gap. */
    rippleTrimTo(edge) {
      let m = model();
      const ids = api.selection().length ? api.selection() : M.clipList(m).filter((c) => state.t > c.start && state.t < M.clipEnd(c) && !M.trackOf(m, c.track).locked).map((c) => c.id);
      for (const id of ids) m = M.trimClip(m, id, edge, state.t, { ripple: true });
      api.commitSeq("Ripple Trim", m);
      if (edge === "start" && ids.length) api.seek(Math.min(...ids.map((id) => m.clips[id].start)));
    },
    setIn() {
      if (api.seq !== "main") return api.toast(t("In and Out points belong to the main sequence."));
      const m = model();
      api.commitSeq("Set In Point", M.setRange(m, state.t, m.range && m.range.out > state.t ? m.range.out : M.duration(m) || state.t + 1));
    },
    setOut() {
      if (api.seq !== "main") return api.toast(t("In and Out points belong to the main sequence."));
      const m = model();
      api.commitSeq("Set Out Point", M.setRange(m, m.range && m.range.in < state.t ? m.range.in : 0, state.t));
    },
    clearRange: () => api.commitSeq("Clear In and Out", M.setRange(model(), null, null)),
    /** Removes the In / Out range: lift leaves a gap, extract closes it. */
    removeRange(extract) {
      const m = model();
      if (!m.range) return api.toast(t("Set an In and an Out point first (I and O)."));
      const { in: a, out: b } = m.range;
      if (extract) return api.commitSeq("Extract", M.setRange(M.cutRanges(m, [[a, b]]), null, null));
      let next = M.splitAll(M.splitAll(m, a).model, b).model;
      next = M.deleteClips(next, Object.values(next.clips).filter((c) => c.start >= a - 1e-6 && M.clipEnd(c) <= b + 1e-6 && !M.trackOf(next, c.track).locked).map((c) => c.id));
      api.commitSeq("Lift", next);
    },
    addMarker() {
      api.commitSeq("Add Marker", M.addMarker(model(), state.t, "").model);
    },
    addTrack: (kind) => api.commitSeq("Add Track", M.addTrack(model(), kind).model),
    precompose() {
      const ids = api.selection();
      if (!ids.length) return;
      try {
        const r = M.precompose(model(), ids, t("Composition"));
        api.commitSeq("Pre-compose", r.model);
        api.select([r.id]);
      } catch (err) {
        api.toast(err.message);
      }
    },
    addClipAtPlayhead(props, label) {
      const r = M.addClip(model(), { start: state.t, dur: 5, ...props });
      api.commitSeq(label, r.model);
      api.select([r.id]);
      return r.id;
    },
    addText(text = "") {
      const m = model();
      // new text fits the frame: sized to its short side, long text wraps before it leaves the picture
      const size = Math.round(Math.min(m.width, m.height) * 0.09);
      const id = api.addClipAtPlayhead({ type: "text", text: { text: text || t("Your text"), size, boxW: Math.round(m.width * 0.84) } }, "Add Text");
      api.editText(id);
      return id;
    },
    /** Puts the cursor into the text of a clip, everything selected. */
    editText(id) {
      if (!inspector.el.isConnected || !inspector.el.offsetParent) app.dock?.reveal("scene-inspector");
      requestAnimationFrame(() => inspector.focusText(id));
    },
    // ---- 3D scenes (scene/world-ui.js, loaded with the first one)
    /** The helper of the film's 3D scenes, or null while there are none (or it loads). */
    get worldLinks() {
      return worldLinks;
    },
    /** Something about the links or the facts of 3D scenes is known now: show it. */
    linksChanged() {
      inspector.refresh();
      binKey = "";
      requestDraw();
    },
    editWorld(clipId) {
      api.pause();
      const media = model().clips[clipId]?.media;
      return useWorldLinks().then((w) => w.edit(media));
    },
    addShape: (kind = "rect") => api.addClipAtPlayhead({ type: "shape", shape: { kind, ...SHAPE_START[kind] } }, "Add Shape"),
    // ---- paths in the viewer (scene/path-tool.js, loaded on first use)
    /** Draws ({ what: "new" }) or edits ({ id, what: "shape" | "mask" | "motion" }) a path on the picture; null ends it. */
    async editPath(target) {
      if (!target) return pathTool?.stop();
      if (!pathTool) {
        const { createPathTool } = await import("./path-tool.js");
        if (destroyed) return;
        pathTool ||= createPathTool(api, { matrixOf });
      }
      api.pause();
      pathTool.start(target);
      app.status?.(target.what.startsWith("new") || target.what === "motion-new" ? t("Click to add points, drag for curves. Click the first point to close the path; Enter ends it.") : t("Drag points and handles. Click the line to add a point, Alt-click removes one, double-click switches corner and curve."));
      api.focus();
    },
    get pathTarget() {
      return pathTool?.target || null;
    },
    addSolid: () => api.addClipAtPlayhead({ type: "solid" }, "Add Solid"),
    addAdjustment: () => api.addClipAtPlayhead({ type: "adjustment", name: "Adjustment layer" }, "Add Adjustment Layer"),
    editClip(id) {
      if (model().clips[id]?.type === "comp") return api.openCompClip(id);
      if (model().clips[id]?.type === "world") return api.editWorld(id);
      api.select([id]);
      if (model().clips[id]?.type === "text") api.editText(id);
    },
    /** Sets a property: a keyframe at the playhead when the property is animated, else the constant. */
    setProp(id, path, value) {
      api.commitSeq("Change Property", M.setProp(model(), id, path, value, state.t), { coalesce: `scene:${id}:${path}` });
    },
    setProps(id, values) {
      let m = model();
      for (const [k, v] of Object.entries(values)) m = M.setProp(m, id, k, v, state.t);
      api.commitSeq("Change Property", m, { coalesce: `scene:${id}:${Object.keys(values).join()}` });
    },
    fitClip(id, mode) {
      const m = model();
      const c = m.clips[id];
      if (!c) return;
      const size = contentGeom(m, M.resolveClip(c, Math.max(0, Math.min(c.dur, state.t - c.start))), state.t);
      const s = mode === "fill" ? Math.max(m.width / size.w, m.height / size.h) : Math.min(m.width / size.w, m.height / size.h);
      api.setProps(id, { x: m.width / 2, y: m.height / 2, sx: s, sy: s });
    },
    /** Changes the frame size and keeps every layer where it was relative to the frame. */
    resizeSequence(w, hgt) {
      const next = resizeSeq(model(), w, hgt);
      if (api.seq !== "main") return api.commitSeq("Change Composition Size", next);
      api.commitSeq("Change Sequence Size", M.normalizeScene(next));
    },
    async importDialog() {
      const files = await platform.openFiles({ accept: [{ description: "Media", extensions: ["mp4", "m4v", "mov", "webm", "mkv", "mp3", "wav", "m4a", "aac", "ogg", "flac", "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "srt", "vtt"] }], multiple: true }).catch(() => []);
      if (files?.length) await api.importFiles(files);
    },
    /** Imports files into the bin ({ name, bytes, mime }[]). Subtitle files become caption clips. @returns media ids */
    async importFiles(files, { place = false } = {}) {
      const ids = [];
      for (const f of files) {
        try {
          if (/\.(srt|vtt)$/i.test(f.name)) {
            const { parseSubtitles, captionsToClips } = await import("./captions.js");
            const cues = parseSubtitles(textOf(f.bytes));
            api.commitSeq("Import Captions", captionsToClips(model(), cues).model);
            continue;
          }
          if (!mediaKind(f.name, f.mime)) throw new Error(t("“{name}” is not a video, audio or image file.", { name: f.name }));
          const item = await probeMedia(f.bytes, f.name, f.mime);
          await referTo(item, f);
          const r = M.addMedia(model(), item);
          let next = r.model;
          if (place) next = M.placeMedia(next, r.id, { start: M.duration(next) }).model;
          api.commitSeq("Import Media", next);
          ids.push(r.id);
        } catch (err) {
          app.toast(t("“{name}” could not be imported: {message}", { name: f.name, message: err.message }), "danger", 6000);
        }
      }
      if (ids.length) live.textContent = t("{n} media files imported.", { n: ids.length });
      return ids;
    },
    // ---- referenced media (docs/scene-studio.md ▸ Referenced media)
    /** Points one media item at another file (undoable); on the desktop the file stays referenced. */
    async relink(id) {
      const md = rootModel().media[id];
      if (!md) return;
      const ext = md.kind === "video" ? ["mp4", "m4v", "mov", "webm", "mkv", "ogv"] : md.kind === "audio" ? ["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac", "weba"] : ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp"];
      const [f] = await platform.openFiles({ accept: [{ description: md.name, extensions: ext }], multiple: false }).catch(() => []);
      if (!f) return;
      try {
        const item = await probeMedia(f.bytes, f.name, f.mime);
        await referTo(item, f);
        api.commit("Relink Media", M.relinkMedia(rootModel(), id, item));
        refs.changed.delete(id);
        store.forget(id); // the players, pictures and sound of the old file
        peaks.delete(id);
        binKey = "";
        app.toast(t("“{name}” is linked to {file}.", { name: md.name, file: f.name }), "success", 2500);
      } catch (err) {
        app.toast(t("“{name}” could not be relinked: {message}", { name: md.name, message: err.message }), "danger", 6000);
      }
    },
    /** Looks for the offline files in a folder (desktop: by name and size, checked by fingerprint) or among picked files. */
    async findMissing() {
      const offline = Object.values(rootModel().media).filter(isOffline);
      if (!offline.length) return;
      let hits = [];
      if (platform.isDesktop && platform.pickFolder && platform.listFiles) {
        const dir = await platform.pickFolder().catch(() => null);
        if (!dir) return;
        app.status?.(t("Looking for media…"));
        try {
          hits = matchFolder(rootModel(), await platform.listFiles(dir));
        } finally {
          app.status?.("");
        }
        let n = 0;
        for (const { id, path } of hits) {
          const md = rootModel().media[id];
          const bytes = await platform.readFile(path).catch(() => null);
          if (!bytes || !(await sameFile(md, bytes))) continue;
          md.bytes = bytes; // in place, like the automatic lookup when the scene opens (every undo state shares the item)
          md.path = path;
          refs.changed.delete(id);
          n++;
        }
        if (n) doc.saved = false; // the new paths are written with the next save
        mediaFound();
        const left = offline.length - n;
        app.toast(left ? t("Found {n} of {total} offline files. Relink the others one by one.", { n, total: offline.length }) : t("All offline media was found."), left ? "warning" : "success", 5000);
        return;
      }
      // the browser has no paths: pick the files; a match by name is embedded (one undo step)
      const files = await platform.openFiles({ accept: [{ description: "Media", extensions: ["mp4", "m4v", "mov", "webm", "mkv", "ogv", "mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac", "weba"] }], multiple: true }).catch(() => []);
      let next = rootModel();
      for (const f of files) {
        const md = offline.find((x) => baseName(x.path).toLowerCase() === f.name.toLowerCase());
        if (!md || !(await sameFile(md, f.bytes))) continue;
        next = M.relinkMedia(next, md.id, { ...(await probeMedia(f.bytes, f.name, f.mime)) });
      }
      if (next !== rootModel()) {
        api.commit("Relink Media", next);
        mediaFound();
      }
      const left = Object.values(rootModel().media).filter(isOffline).length;
      if (files.length) app.toast(left ? t("{n} media files are still offline.", { n: left }) : t("All offline media was found."), left ? "warning" : "success", 4000);
    },
    /** Collect media: stores the referenced files inside the project (one undo step; the file grows). */
    collectMedia() {
      const m = rootModel();
      const next = M.embedMedia(m);
      if (next === m) return;
      let bytes = 0;
      for (const x of Object.values(m.media)) if (isReferenced(x) && x.bytes) bytes += x.bytes.length;
      api.commit("Embed Media in Project", next);
      app.toast(t("The media is now stored in the project ({size} MB more when saved).", { size: Math.round(bytes / 1048576) }), "success", 4000);
    },
    get canSaveWithMedia() {
      return platform.isDesktop && !!platform.pickFolder && !!platform.listFiles;
    },
    /**
     * Save Project with Media (desktop): copies every referenced file into a folder, saves the project there and
     * points the media at the copies, so the folder can be moved or handed on as a whole.
     */
    async saveWithMedia() {
      if (!api.canSaveWithMedia) return;
      const ok = await confirmDialog({ title: t("Save Project with Media"), message: t("Choose a folder (best an empty one). The project and copies of its referenced media files are saved there; existing files are not overwritten."), ok: t("Choose Folder…"), cancel: t("Cancel") });
      if (!ok) return;
      const dir = await platform.pickFolder().catch(() => null);
      if (!dir) return;
      const taken = new Set((await platform.listFiles(dir, { maxDepth: 0 }).catch(() => [])).map((f) => baseName(f.path).toLowerCase()));
      const free = (name) => {
        const dot = name.lastIndexOf(".");
        const stem = dot > 0 ? name.slice(0, dot) : name;
        const ext = dot > 0 ? name.slice(dot) : "";
        let n = name;
        for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${stem} (${i})${ext}`;
        taken.add(n.toLowerCase());
        return n;
      };
      const projectName = free(`${String(doc.name || "Scene").replace(/[\\/:*?"<>|]+/g, "_")}.ofini`);
      let m = rootModel();
      const media = { ...m.media };
      try {
        app.status?.(t("Copying media…"));
        for (const x of Object.values(m.media)) {
          if (!isReferenced(x) || !x.bytes) continue;
          const target = joinPath(dir, free(baseName(x.path) || `${x.id}`));
          await platform.saveFileTo(target, x.bytes);
          media[x.id] = { ...x, path: target };
        }
        m = { ...m, media };
        api.commit("Save Project with Media", m);
        const { saveOfini } = await import("../core/ofini.js");
        const target = joinPath(dir, projectName);
        await doc.saving(async () => {
          const before = doc.path;
          doc.path = target; // the media links are written relative to it
          try {
            await platform.saveFileTo(target, await saveOfini(doc));
          } catch (err) {
            doc.path = before; // a failed copy must not become the file of the project
            throw err;
          }
          doc.written();
        });
        doc.name = projectName.replace(/\.ofini$/i, "");
        app.emit("saved");
        app.emit("docchange", {});
        app.toast(t("Saved {name} with its media in {folder}.", { name: projectName, folder: baseName(dir) || dir }), "success", 4000);
      } catch (err) {
        app.toast(t("The project could not be saved with its media: {message}", { message: err.message }), "danger", 8000);
      } finally {
        app.status?.("");
      }
    },
    /** A frame of the sequence on a fresh canvas with exactly seeked sources (thumbnails, tools, export preview). */
    async frame(time = state.t, scale = 1, opts = {}) {
      const { renderExact } = await import("./frames.js");
      return renderExact(store, rootModel(), time, { scale, ...opts });
    },
    activate() {
      active = true;
      publishPanels();
      worldLinks?.check();
      if (Object.values(rootModel().clips).some((c) => c.links)) import("./data-ui.js").then((m) => m.lookForNewData(api, app));
      requestDraw();
    },
    deactivate() {
      active = false;
      api.pause();
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      offChange();
      worldLinks?.destroy();
      templates?.destroy();
      timeline.destroy();
      graph?.destroy();
      ro.disconnect();
      audio.destroy();
      store.destroy();
    },
  };

  // context-menu, keyboard and command actions (scene/actions.js); getters such as canPaste stay getters
  Object.defineProperties(api, Object.getOwnPropertyDescriptors(createActions(api)));
  let pathTool = null;
  let browser = null; // the effects browser (scene/browser.js), created when its panel is first shown
  const ensureBrowser = () => {
    if (!browser) {
      browser = createBrowser(api);
      fxPane.append(browser.el);
    }
  };
  const tplPanel = h("div.of-scene-bin", { role: "region", "aria-label": t("Templates") });
  let lookSeen; // the look the Templates panel shows
  let templates = null; // the template library (scene/template-panel.js), created when its panel is first shown
  let templatesReady = null;
  const ensureTemplates = () => (templatesReady ||= import("./template-panel.js").then((m) => {
    templates = m.createTemplateGrid({ format: () => ({ w: model().width, h: model().height }), look: () => rootModel().look, onLook: (look) => api.setLook(look), onPick: (comp, id) => api.addTemplate(id), drag: true, assets: true });
    tplPanel.append(templates.el);
  }));
  let worldLinks = null;
  let worldLinksReady = null;
  const useWorldLinks = () => (worldLinksReady ||= import("./world-ui.js").then((m) => {
    worldLinks = m.createWorldLinks(api, app);
    if (destroyed) worldLinks.destroy();
    else worldLinks.check().then(() => api.linksChanged());
    return worldLinks;
  }));
  const hasWorlds = () => Object.values(rootModel().media).some((x) => x.kind === "world");
  const timeline = createTimeline(api);
  const inspector = createInspector(api);
  installSceneMenus();
  markContext(stage, "scene-viewer", { ui: api });
  markContext(timeline.el, "scene-timeline", { ui: api });
  if (state.tlH) root.style.setProperty("--of-scene-tl-h", `${state.tlH}px`);
  // the bottom area: sequence tabs over the timeline, or over the graph editor when it is on
  root.append(h("div.of-scene__top", viewer), splitter, strip, h("div.of-scene__bottom", seqBar, timeline.el), live, fontList);
  /** Media, Effects and Inspector are dockable panels: this scene gives them its content (ui/panels/slots.js). */
  function publishPanels() {
    setPanelSlot(app, "scene-media", { el: mediaPanel });
    setPanelSlot(app, "scene-templates", { el: tplPanel, show: () => ensureTemplates().then(() => templates.refresh()) });
    setPanelSlot(app, "scene-effects", { el: fxPanel, show: ensureBrowser });
    setPanelSlot(app, "scene-inspector", { el: inspector.el, show: () => inspector.render() });
  }
  host.replaceChildren(root);

  function startAudio() {
    audio.start(rootModel(), state.t, rate, state.seq || "main").catch(() => {});
  }

  // ------------------------------------------------------------------------------------------- sequence tabs
  // One tab per open sequence (Main plus opened compositions); the breadcrumb shows how the active one was reached.
  let seqKey = "";
  function renderSeqBar() {
    const r = rootModel();
    state.tabs = state.tabs.filter((id) => r.comps[id]);
    const cur = state.seq || "main";
    const path = (state.paths[cur] || ["main"]).filter((id) => id === "main" || r.comps[id]);
    const nameOf = (id) => (id === "main" ? t("Main") : r.comps[id].name);
    const key = [cur, ...state.tabs.map((id) => id + nameOf(id)), "|", ...path.map(nameOf)].join("\u0001");
    if (key === seqKey) return;
    seqKey = key;
    seqBar.hidden = !state.tabs.length;
    const tab = (id) => {
      const b = h("button.of-scene-seqbar__tab", { type: "button", role: "tab", "aria-selected": String(id === cur), title: nameOf(id) }, h("sl-icon", { name: id === "main" ? "file-earmark-play" : "collection" }), h("span", nameOf(id)));
      b.addEventListener("click", () => api.openSequence(id));
      if (id === "main") return b;
      const x = h("button.of-scene-seqbar__close", { type: "button", title: t("Close tab"), "aria-label": t("Close tab") }, h("sl-icon", { name: "x-lg" }));
      x.addEventListener("click", () => api.closeSequence(id));
      return h("span.of-scene-seqbar__item", b, x);
    };
    const crumbs = h("nav.of-scene-seqbar__crumbs", { "aria-label": t("Composition path") }, ...path.flatMap((id, i) => {
      const last = i === path.length - 1;
      const c = h(last ? "span" : "button", last ? { "aria-current": "location" } : { type: "button" }, nameOf(id));
      if (!last) c.addEventListener("click", () => api.openSequence(id));
      return i ? [h("i", { "aria-hidden": "true" }, "›"), c] : [c];
    }));
    seqBar.replaceChildren(tab("main"), ...state.tabs.map(tab), h("span.of-scene-seqbar__grow"), path.length > 1 ? crumbs : "");
  }

  // ------------------------------------------------------------------------------------------- bin
  let binKey = "";
  function renderBin() {
    const m = model();
    const key = Object.values(m.media).map((x) => x.id + x.name + (x.kind === "world" ? `${x.duration}${worldLinks?.stateOf(x.id)}${m.links?.[x.id]?.version}` : "") + (isOffline(x) ? "!" : "") + (x.path || "")).join("|") + refs.busy + "#" + Object.values(m.comps).map((k) => `${k.id}${k.name}${M.duration(k)}${k.id === state.seq}`).join("|");
    if (key === binKey) return;
    binKey = key;
    renderComps(m);
    const items = Object.values(m.media);
    const offline = items.filter(isOffline);
    offlineBar.hidden = !offline.length;
    if (offline.length) {
      const find = h("button.of-scene-bin__add", { type: "button" }, h("sl-icon", { name: "search" }), h("span", t("Find Missing Media…")));
      find.addEventListener("click", () => api.findMissing());
      offlineBar.replaceChildren(h("sl-icon", { name: refs.busy ? "hourglass-split" : "exclamation-triangle" }),
        h("span", refs.busy ? t("Reading linked media…") : t("{n, plural, one {# file is} other {# files are}} offline.", { n: offline.length })),
        refs.busy ? "" : find);
    }
    binList.replaceChildren(...(items.length ? items.map((x) => {
      const off = isOffline(x);
      const thumb = h("span.of-scene-bin__thumb", h("sl-icon", { name: off ? "link-45deg" : x.kind === "audio" ? "music-note-beamed" : x.kind === "image" ? "image" : x.kind === "world" ? "box" : "file-earmark-play" }));
      if (x.kind !== "audio" && !off) {
        let first = true; // the row is not in the page yet
        const paint = () => {
          const c = store.thumb(x.id, Math.min(1, x.duration / 2 || 0), 40);
          if (c) thumb.replaceChildren(Object.assign(h("img", { alt: "" }), { src: c.toDataURL("image/jpeg", 0.7) }));
          else if (!destroyed && (first || thumb.isConnected)) setTimeout(paint, 400);
          first = false;
        };
        paint();
      }
      const del = h("button.of-scene-insp__x", { type: "button", title: t("Remove from the project"), "aria-label": t("Remove from the project") }, h("sl-icon", { name: "x-lg" }));
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        api.commit("Remove Media", M.removeMedia(rootModel(), x.id));
      });
      const status = off ? (refs.busy ? t("Reading…") : refs.changed.has(x.id) ? t("Changed") : t("Offline")) : "";
      const relink = h("button.of-scene-bin__relink", { type: "button", title: t("Relink…"), "aria-label": t("Relink “{name}”…", { name: x.name }) }, h("sl-icon", { name: "link-45deg" }), h("span", status));
      relink.addEventListener("click", (e) => {
        e.stopPropagation();
        api.relink(x.id);
      });
      const tip = off
        ? t("{path} is offline (moved, renamed, changed or not readable). Relink it to show its clips again.", { path: x.path })
        : isReferenced(x) ? t("Linked file: {path}. Drag to the timeline, or double-click to add at the playhead.", { path: x.path }) : t("Drag to the timeline, or double-click to add at the playhead");
      const newer = x.kind === "world" ? linkBadge({ link: rootModel().links?.[x.id], state: worldLinks?.stateOf(x.id), compact: true, onUpdate: () => useWorldLinks().then((w) => w.update(x.id)) }) : null;
      const el = h(`div.of-scene-bin__item${off ? ".is-offline" : ""}`, { role: "listitem", draggable: "true", tabindex: "0", title: tip },
        thumb, h("span.of-scene-bin__name", x.name), off && !refs.busy ? relink : newer || h("span.of-scene-bin__dur", off ? status : x.duration ? M.timecode(m, x.duration).slice(3, 8) : ""), del);
      el.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("application/x-ofini-scene-media", x.id);
        e.dataTransfer.effectAllowed = "copy";
      });
      const place = () => {
        try {
          const r = M.placeMedia(model(), x.id, { start: state.t });
          api.commitSeq("Add Clip", r.model);
          api.select(r.ids);
          // the next item goes after this one, not on top of it
          if (x.kind !== "audio") api.seek(M.clipEnd(r.model.clips[r.ids[0]]));
        } catch (err) {
          api.toast(err.message);
        }
      };
      el.addEventListener("dblclick", place);
      el.addEventListener("keydown", (e) => e.key === "Enter" && place());
      return el;
    }) : [h("p.of-scene-bin__empty", t("Drop video, audio and image files here, or use the plus button."))]));
  }

  // the project's compositions: open (double-click), drag to the timeline, rename, delete, new
  function renderComps(m) {
    const list = Object.values(m.comps).sort((a, b) => a.name.localeCompare(b.name));
    const head = h("div.of-scene-bin__head", h("h3", t("Compositions")), ibtn("plus-lg", "New composition", () => api.newComposition()));
    compBar.replaceChildren(head, h("div.of-scene-bin__list", { role: "list", "aria-label": t("Compositions") }, ...list.map((k) => {
      const ren = h("button.of-scene-insp__x", { type: "button", title: t("Rename"), "aria-label": t("Rename") }, h("sl-icon", { name: "pencil" }));
      ren.addEventListener("click", (e) => {
        e.stopPropagation();
        api.renameComp(k.id);
      });
      const del = h("button.of-scene-insp__x", { type: "button", title: t("Delete composition"), "aria-label": t("Delete composition") }, h("sl-icon", { name: "x-lg" }));
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        api.removeComp(k.id);
      });
      const d = M.duration(k);
      const el = h("div.of-scene-bin__item", { role: "listitem", draggable: "true", tabindex: "0", "aria-current": String(k.id === state.seq), title: t("Double-click to open; drag to the timeline to use it") },
        h("span.of-scene-bin__thumb", h("sl-icon", { name: "collection" })), h("span.of-scene-bin__name", k.name), h("span.of-scene-bin__dur", d ? M.timecode(m, d).slice(3, 8) : ""), ren, del);
      el.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("application/x-ofini-scene-comp", k.id);
        e.dataTransfer.effectAllowed = "copy";
      });
      el.addEventListener("dblclick", () => api.openSequence(k.id));
      // Enter opens, Shift+Enter places it at the playhead
      el.addEventListener("keydown", (e) => e.key === "Enter" && (e.shiftKey ? api.placeComp(k.id) : api.openSequence(k.id)));
      return el;
    })));
  }

  mediaPanel.addEventListener("dragover", (e) => {
    if ([...e.dataTransfer.types].includes("Files")) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  const onDropFiles = async (e) => {
    const files = [...(e.dataTransfer?.files || [])].filter((f) => mediaKind(f.name, f.type) || /\.(srt|vtt)$/i.test(f.name));
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    const loaded = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) })));
    api.importFiles(loaded, { place: !timeline.el.contains(e.target) ? false : true });
  };
  root.addEventListener("drop", onDropFiles, true);
  mediaPanel.addEventListener("drop", onDropFiles, true); // the Media panel may be docked outside the editor
  root.addEventListener("dragover", (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // ------------------------------------------------------------------------------------------- viewer
  let vw = 0;
  let vh = 0;
  let vscale = 1;
  function layoutViewer() {
    const m = model();
    const r = stage.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const fit = Math.min((r.width - 16) / m.width, (r.height - 16) / m.height);
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(m.width * fit));
    const ch = Math.max(1, Math.round(m.height * fit));
    // while playing draw at most at the sequence's own resolution; never above 1.5× the on-screen size
    const s = Math.min(1, fit * dpr);
    const pw = Math.max(1, Math.round(m.width * s));
    const ph = Math.max(1, Math.round(m.height * s));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    if (vw !== cw || vh !== ch) {
      vw = cw;
      vh = ch;
      for (const c of [canvas, overlay]) {
        c.style.width = `${cw}px`;
        c.style.height = `${ch}px`;
      }
      overlay.width = Math.round(cw * dpr);
      overlay.height = Math.round(ch * dpr);
    }
    vscale = s;
    return true;
  }

  // selection box of the selected clip in sequence coordinates: center, half size, rotation
  // the box is centered on the layer's content; with an anchor point (format 3) the content sits at -anchor × scale
  function boxOf(c, time) {
    const m = model();
    const local = Math.max(0, Math.min(c.dur, time - c.start));
    const g = contentGeom(m, M.resolveClip(c, local), time);
    const sx = propAt(c, "sx", local);
    const sy = propAt(c, "sy", local);
    const x = propAt(c, "x", local) + g.dx;
    const y = propAt(c, "y", local) + g.dy;
    return { x, y, w: g.w * sx, h: g.h * sy, rot: propAt(c, "rot", local), ox: (g.ox - (propAt(c, "ax", local) || 0)) * sx, oy: (g.oy - (propAt(c, "ay", local) || 0)) * sy };
  }
  // the clip's box space (origin = middle of its content) → sequence pixels, for the path tool
  function matrixOf(c) {
    const m = model();
    const local = Math.max(0, Math.min(c.dur, state.t - c.start));
    const g = contentGeom(m, M.resolveClip(c, local), state.t);
    const parent = parentMatrix(m, c, state.t);
    return { parent, w: g.w, h: g.h, matrix: mul(mul(mul(parent, [1, 0, 0, 1, g.dx, g.dy]), localMatrix(c, local)), [1, 0, 0, 1, g.ox, g.oy]) };
  }

  // a point in sequence pixels seen in the parent space of clip c (scene/rig.js ▸ parentMatrix)
  const parentOf = (c) => (c.parent && model().clips[c.parent] ? parentMatrix(model(), c, state.t) : null);
  const toParent = (c, x, y) => {
    const pm = parentOf(c);
    return pm ? applyM(invertM(pm), x, y) : [x, y];
  };

  // position keyframes of a clip as points of its motion path: [{ local, x, y }]
  function pathKeys(c) {
    const times = new Set([...(isTrack(c.x) ? c.x.kf.map((k) => k.t) : []), ...(isTrack(c.y) ? c.y.kf.map((k) => k.t) : [])]);
    return [...times].sort((a, b) => a - b).map((lt) => ({ local: lt, x: valueAt(c.x, lt), y: valueAt(c.y, lt) }));
  }

  function drawGuides(o, m, k) {
    const g = state.guides || {};
    o.save();
    o.setTransform(k, 0, 0, k, 0, 0);
    o.lineWidth = 1 / k;
    o.strokeStyle = "rgba(255,255,255,0.45)";
    o.setLineDash([6 / k, 4 / k]);
    if (g.safe) {
      for (const f of [0.05, 0.1]) o.strokeRect(m.width * f, m.height * f, m.width * (1 - 2 * f), m.height * (1 - 2 * f));
    }
    if (g.thirds) {
      o.beginPath();
      for (const f of [1 / 3, 2 / 3]) {
        o.moveTo(m.width * f, 0);
        o.lineTo(m.width * f, m.height);
        o.moveTo(0, m.height * f);
        o.lineTo(m.width, m.height * f);
      }
      o.stroke();
    }
    if (g.center) {
      o.setLineDash([]);
      o.beginPath();
      o.moveTo(m.width / 2 - 20 / k, m.height / 2);
      o.lineTo(m.width / 2 + 20 / k, m.height / 2);
      o.moveTo(m.width / 2, m.height / 2 - 20 / k);
      o.lineTo(m.width / 2, m.height / 2 + 20 / k);
      o.stroke();
    }
    o.restore();
  }

  function drawOverlay() {
    const m = model();
    const dpr = overlay.width / Math.max(1, vw);
    const o = overlay.getContext("2d");
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.clearRect(0, 0, overlay.width, overlay.height);
    const k = (vw / m.width) * dpr;
    drawGuides(o, m, k);
    if (playing) return;
    if (pathTool?.active) return pathTool.draw(o, k);
    const c = m.clips[api.primary()];
    if (!c || c.type === "audio") return;
    // motion path: the position over the clip, ticks per frame, keyframes as squares
    const pm = parentOf(c);
    if (state.guides?.path !== false && (isTrack(c.x) || isTrack(c.y) || c.mp)) {
      o.save();
      o.setTransform(k, 0, 0, k, 0, 0);
      if (pm) o.transform(...pm);
      o.lineWidth = 1.5 / k;
      o.strokeStyle = "rgba(77, 163, 255, 0.85)";
      o.beginPath();
      const n = Math.min(600, Math.max(2, Math.round(c.dur * m.fps)));
      for (let i = 0; i <= n; i++) {
        const lt = (c.dur * i) / n;
        const px = propAt(c, "x", lt);
        const py = propAt(c, "y", lt);
        if (i) o.lineTo(px, py);
        else o.moveTo(px, py);
      }
      o.stroke();
      o.fillStyle = "rgba(77, 163, 255, 0.85)";
      for (let i = 0; i <= n; i += Math.max(1, Math.round(n / 120))) {
        const lt = (c.dur * i) / n;
        o.fillRect(propAt(c, "x", lt) - 1.5 / k, propAt(c, "y", lt) - 1.5 / k, 3 / k, 3 / k);
      }
      for (const p of c.mp ? [] : pathKeys(c)) {
        const on = Math.abs(c.start + p.local - state.t) < 0.5 / m.fps;
        o.fillStyle = on ? "#ffd84d" : "#fff";
        o.strokeStyle = "#1e3a8a";
        o.fillRect(p.x - 4 / k, p.y - 4 / k, 8 / k, 8 / k);
        o.strokeRect(p.x - 4 / k, p.y - 4 / k, 8 / k, 8 / k);
      }
      o.restore();
    }
    if (state.t < c.start || state.t >= M.clipEnd(c)) return;
    const b = boxOf(c, state.t);
    o.setTransform(k, 0, 0, k, 0, 0);
    if (pm) o.transform(...pm);
    o.translate(b.x, b.y);
    o.rotate((b.rot * Math.PI) / 180);
    o.lineWidth = 1.5 / k;
    o.strokeStyle = "#4da3ff";
    o.strokeRect(b.ox - b.w / 2, b.oy - b.h / 2, b.w, b.h);
    o.fillStyle = "#fff";
    const hs = 5 / k;
    for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      o.fillRect(b.ox + (hx * b.w) / 2 - hs, b.oy + (hy * b.h) / 2 - hs, hs * 2, hs * 2);
      o.strokeRect(b.ox + (hx * b.w) / 2 - hs, b.oy + (hy * b.h) / 2 - hs, hs * 2, hs * 2);
    }
    o.beginPath();
    o.moveTo(b.ox, b.oy - b.h / 2);
    o.lineTo(b.ox, b.oy - b.h / 2 - 24 / k);
    o.stroke();
    o.beginPath();
    o.arc(b.ox, b.oy - b.h / 2 - 24 / k, hs, 0, Math.PI * 2);
    o.fill();
    o.stroke();
    // the anchor point
    if (b.ox || b.oy) {
      o.beginPath();
      o.arc(0, 0, hs * 1.2, 0, Math.PI * 2);
      o.moveTo(-hs * 2, 0);
      o.lineTo(hs * 2, 0);
      o.moveTo(0, -hs * 2);
      o.lineTo(0, hs * 2);
      o.stroke();
    }
  }

  // direct manipulation in the viewer: move, scale (corners, from the center) and rotate (top handle)
  overlay.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || playing) return;
    api.focus();
    const m = model();
    const r = overlay.getBoundingClientRect();
    const toSeq = (ev) => [((ev.clientX - r.left) / r.width) * m.width, ((ev.clientY - r.top) / r.height) * m.height];
    const [px, py] = toSeq(e);
    const k = m.width / r.width; // sequence pixels per CSS pixel
    if (pathTool?.active) {
      if (!pathTool.down(e, px, py, k)) return pathTool.stop();
      overlay.setPointerCapture(e.pointerId);
      const mv = (ev) => pathTool.move(ev, ...toSeq(ev));
      const end = () => {
        overlay.removeEventListener("pointermove", mv);
        overlay.removeEventListener("pointerup", end);
        overlay.removeEventListener("pointercancel", end);
        pathTool.up();
      };
      overlay.addEventListener("pointermove", mv);
      overlay.addEventListener("pointerup", end);
      overlay.addEventListener("pointercancel", end);
      return;
    }
    const inBox = (c, x0, y0, pad = 0) => {
      const [x, y] = toParent(c, x0, y0);
      const b = boxOf(c, state.t);
      const a = (-b.rot * Math.PI) / 180;
      const dx = x - b.x;
      const dy = y - b.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a) - b.ox;
      const ly = dx * Math.sin(a) + dy * Math.cos(a) - b.oy;
      return { hit: Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad, lx, ly, b };
    };
    let id = api.primary();
    let mode = "move";
    const cur = id && m.clips[id];
    // a keyframe of the motion path: drag it to change the position keyframes at its time
    const pk = cur && !cur.mp && cur.type !== "audio" && state.guides?.path !== false ? pathKeys(cur).find((p) => Math.hypot(p.x - toParent(cur, px, py)[0], p.y - toParent(cur, px, py)[1]) < 8 * k) : null;
    if (pk) {
      overlay.setPointerCapture(e.pointerId);
      const [qx, qy] = toParent(cur, px, py);
      const onMove = (ev) => {
        const [x, y] = toParent(cur, ...toSeq(ev));
        let next = model();
        for (const [path, v] of [["x", Math.round(pk.x + x - qx)], ["y", Math.round(pk.y + y - qy)]]) next = M.setKeyframe(next, cur.id, path, cur.start + pk.local, v);
        api.commitSeq("Move Keyframe", next, { coalesce: `scene:${cur.id}:path:${pk.local}` });
      };
      const up = (ev) => {
        overlay.releasePointerCapture(ev.pointerId);
        overlay.removeEventListener("pointermove", onMove);
        overlay.removeEventListener("pointerup", up);
      };
      overlay.addEventListener("pointermove", onMove);
      overlay.addEventListener("pointerup", up);
      return;
    }
    const probe = cur && cur.type !== "audio" ? inBox(cur, px, py, 8 * k) : null;
    if (probe && Math.hypot(probe.lx, probe.ly + probe.b.h / 2 + 24 * k) < 10 * k) mode = "rotate";
    else if (probe?.hit && Math.abs(Math.abs(probe.lx) - probe.b.w / 2) < 10 * k && Math.abs(Math.abs(probe.ly) - probe.b.h / 2) < 10 * k) mode = "scale";
    else {
      // pick the topmost visible layer under the pointer
      const tracks = M.videoTracks(m);
      const under = M.clipList(m)
        .filter((c) => c.type !== "audio" && c.type !== "adjustment" && !c.off && state.t >= c.start && state.t < M.clipEnd(c) && !M.trackOf(m, c.track).hidden && !M.trackOf(m, c.track).locked && inBox(c, px, py).hit)
        .sort((a, b) => tracks.findIndex((x) => x.id === a.track) - tracks.findIndex((x) => x.id === b.track));
      id = under[0]?.id || null;
      api.select(id ? [id] : []);
      if (!id) return;
    }
    const c0 = model().clips[id];
    const b0 = boxOf(c0, state.t);
    const local = Math.max(0, Math.min(c0.dur, state.t - c0.start));
    const s0 = [valueAt(c0.sx, local), valueAt(c0.sy, local)];
    // the box may sit beside the clip's own position (motion path, behaviors, stuck to another layer)
    const off = [b0.x - valueAt(c0.x, local), b0.y - valueAt(c0.y, local)];
    const [qx, qy] = toParent(c0, px, py); // the pointer in the clip's parent space (sequence pixels without one)
    const d0 = Math.hypot(qx - b0.x, qy - b0.y) || 1;
    const a0 = Math.atan2(qy - b0.y, qx - b0.x);
    overlay.setPointerCapture(e.pointerId);
    const onMove = (ev) => {
      const [x, y] = toParent(c0, ...toSeq(ev));
      if (mode === "move") {
        let nx = b0.x + (x - qx);
        let ny = b0.y + (y - qy);
        if (ev.shiftKey) Math.abs(x - qx) > Math.abs(y - qy) ? (ny = b0.y) : (nx = b0.x);
        if (state.snap && !c0.parent) {
          if (Math.abs(nx - m.width / 2) < 8 * k) nx = m.width / 2;
          if (Math.abs(ny - m.height / 2) < 8 * k) ny = m.height / 2;
        }
        api.setProps(id, { x: Math.round(nx - off[0]), y: Math.round(ny - off[1]) });
      } else if (mode === "scale") {
        const f = Math.max(0.01, Math.hypot(x - b0.x, y - b0.y) / d0);
        api.setProps(id, { sx: s0[0] * f, sy: s0[1] * f });
      } else {
        let deg = b0.rot + ((Math.atan2(y - b0.y, x - b0.x) - a0) * 180) / Math.PI;
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        api.setProps(id, { rot: Math.round((deg - b0.rot + valueAt(c0.rot, local)) * 10) / 10 });
      }
    };
    const up = (ev) => {
      overlay.releasePointerCapture(ev.pointerId);
      overlay.removeEventListener("pointermove", onMove);
      overlay.removeEventListener("pointerup", up);
      overlay.removeEventListener("pointercancel", up);
    };
    overlay.addEventListener("pointermove", onMove);
    overlay.addEventListener("pointerup", up);
    overlay.addEventListener("pointercancel", up);
  });

  // double-click: type into a text, open a composition or a 3D scene, edit the points of a path
  overlay.addEventListener("dblclick", () => {
    if (playing || pathTool?.active) return;
    const c = model().clips[api.primary()];
    if (!c) return;
    if (c.type === "shape" && c.shape.kind === "path") return api.editPath({ id: c.id, what: "shape" });
    if (c.type === "comp" && rootModel().comps[c.comp]?.controls) return api.revealInspector();
    if (c.type !== "audio") api.editClip(c.id);
  });

  // right-click in the viewer selects the topmost layer under the pointer (scene/menus.js shows the viewer menu)
  overlay.addEventListener("contextmenu", (e) => {
    const m = model();
    const r = overlay.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * m.width;
    const py = ((e.clientY - r.top) / r.height) * m.height;
    const tracks = M.videoTracks(m);
    const under = M.clipList(m)
      .filter((c) => c.type !== "audio" && c.type !== "adjustment" && !c.off && state.t >= c.start && state.t < M.clipEnd(c) && !M.trackOf(m, c.track).hidden)
      .filter((c) => {
        const b = boxOf(c, state.t);
        const a = (-b.rot * Math.PI) / 180;
        const [lx, ly] = toParent(c, px, py);
        const dx = lx - b.x;
        const dy = ly - b.y;
        return Math.abs(dx * Math.cos(a) - dy * Math.sin(a) - b.ox) <= b.w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a) - b.oy) <= b.h / 2;
      })
      .sort((a, b) => tracks.findIndex((x) => x.id === a.track) - tracks.findIndex((x) => x.id === b.track));
    if (under[0] && !state.sel.has(under[0].id)) api.select([under[0].id]);
  });

  // ------------------------------------------------------------------------------------------- frame loop
  let lastPrune = 0;
  function tick() {
    raf = 0;
    if (destroyed || !root.isConnected) return;
    const m = model();
    if (playing) {
      const now = audio.time();
      const end = m.range ? m.range.out : M.duration(m);
      if (now !== null) state.t = now;
      if (state.t >= end) {
        if (state.loop && end > 0) {
          state.t = m.range ? m.range.in : 0;
          startAudio();
        } else {
          state.t = end;
          api.pause();
        }
      }
      timeline.reveal(state.t);
      const [l, r] = audio.levels();
      meterL.style.width = `${Math.round(Math.sqrt(l) * 100)}%`;
      meterR.style.width = `${Math.round(Math.sqrt(r) * 100)}%`;
    } else if (meterL.style.width !== "0%") meterL.style.width = meterR.style.width = "0%";
    if (dirty || playing) {
      dirty = false;
      if (layoutViewer()) {
        const ctx = canvas.getContext("2d");
        // compositions have no background: start from a clear canvas (the stage shows through)
        if ((state.seq || "main") !== "main") ctx.clearRect(0, 0, canvas.width, canvas.height);
        compositor.render(ctx, rootModel(), state.t, { seq: state.seq || "main", scale: vscale, frame: Math.round(state.t * m.fps) });
        drawOverlay();
      }
      renderSeqBar();
      if (state.graph) graph?.draw();
      else timeline.draw();
      tc.textContent = M.timecode(m, state.t);
      if (document.activeElement !== zoomSlider) zoomSlider.value = zoomToSlider(state.zoom);
      total.textContent = M.timecode(m, M.duration(m));
      if (!worldLinksReady && hasWorlds()) useWorldLinks();
      if (!playing) {
        if (templates && lookSeen !== rootModel().look) (lookSeen = rootModel().look), templates.refresh();
        inspector.render();
        renderBin();
      }
      const nowMs = performance.now();
      if (nowMs - lastPrune > 5000) {
        lastPrune = nowMs;
        // clips inside compositions keep their players too
        const r = rootModel();
        store.prune(new Set([r, ...Object.values(r.comps)].flatMap((s) => Object.keys(s.clips))));
      }
    }
    if (playing && active) raf = requestAnimationFrame(tick);
  }

  const onChange = () => {
    // keep the selection valid and the playhead inside the sequence
    const m = model();
    for (const id of [...state.sel]) if (!m.clips[id]) state.sel.delete(id);
    if (playing) startAudio();
    requestDraw();
    app.emit("scenestatus");
  };
  const offChange = prj.on("change", onChange);
  const ro = new ResizeObserver(() => requestDraw());
  ro.observe(stage);

  // ------------------------------------------------------------------------------------------- keyboard
  root.addEventListener("keydown", (e) => {
    const el = e.target;
    if (el !== root && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) {
      if (e.key === "Escape") root.focus();
      return;
    }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const mod = isMod(e);
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (pathTool?.active && pathTool.key(e)) return done();
    if (key === "F3" && e.shiftKey) return done(), api.toggleGraph();
    if (key === "F9" && state.keys.length) return done(), api.easeKeys(mod && e.shiftKey ? "easyEaseOut" : e.shiftKey ? "easyEaseIn" : "easyEase");
    if (mod) {
      if (key === "k") return done(), api.splitAtPlayhead();
      if (key === "d") return done(), api.duplicateSelection();
      if (key === "a") return done(), api.selectAll();
      if (key === "c" && !e.shiftKey) return done(), api.copy();
      if (key === "x" && !e.shiftKey) return done(), api.cut();
      if (key === "v" && !e.shiftKey) return done(), api.paste();
      if (key === "l" && !e.shiftKey) return done(), api.link();
      if (key === "r" && !e.shiftKey) return done(), api.speedDialog();
      return; // undo / redo / save and the rest stay with the application
    }
    const fps = model().fps;
    if (e.altKey) {
      if (key === "ArrowLeft") return done(), api.nudge(e.shiftKey ? -5 : -1);
      if (key === "ArrowRight") return done(), api.nudge(e.shiftKey ? 5 : 1);
      if (e.code === "BracketLeft") return done(), api.trimTo("start");
      if (e.code === "BracketRight") return done(), api.trimTo("end");
      return;
    }
    if (e.shiftKey && (key === "j" || key === "k")) return done(), api.goKeyframe(key === "k" ? 1 : -1);
    if (e.shiftKey && key === "e") return done(), api.toggleEnabled();
    switch (key) {
      case "u":
        return done(), api.toggleTwirl();
      case "PageUp":
        return done(), api.goEdit(-1);
      case "PageDown":
        return done(), api.goEdit(1);
      case " ":
        return done(), api.toggle();
      case "k":
        return done(), api.shuttle(0);
      case "l":
        return done(), api.shuttle(1);
      case "j":
        return done(), api.shuttle(-1);
      case "ArrowLeft":
        return done(), api.step(e.shiftKey ? -Math.round(fps / 2) : -1);
      case "ArrowRight":
        return done(), api.step(e.shiftKey ? Math.round(fps / 2) : 1);
      case "ArrowUp":
        return done(), api.goEdit(-1);
      case "ArrowDown":
        return done(), api.goEdit(1);
      case "Home":
        return done(), api.seek(0);
      case "End":
        return done(), api.seek(M.duration(model()));
      case "i":
        return done(), api.setIn();
      case "o":
        return done(), api.setOut();
      case "x":
        return done(), api.clearRange();
      case ";":
        return done(), api.removeRange(false);
      case "'":
        return done(), api.removeRange(true);
      case "m":
        return done(), api.addMarker();
      case "s":
        return done(), api.toggleSnap();
      case "q":
        return done(), api.rippleTrimTo("start");
      case "w":
        return done(), api.rippleTrimTo("end");
      case "t":
        return done(), api.addText();
      case "p":
        return done(), api.editPath({ what: "new" });
      case "Delete":
      case "Backspace":
        if (state.keys.length) return done(), api.deleteKeys();
        return done(), api.deleteSelection({ ripple: e.shiftKey });
      case "+":
      case "=":
        return done(), api.zoomBy(1.4);
      case "-":
        return done(), api.zoomBy(1 / 1.4);
      case "\\":
        return done(), timeline.fit();
      case "Escape":
        if (state.keys.length) return done(), api.selectKeys([]);
        return done(), api.select([]);
      default: {
        const tool = TOOLS.find((d) => d.key === key);
        if (tool) return done(), api.setTool(tool.id);
      }
    }
  });

  import("../commands/scene.js").then((m) => m.registerSceneCommands(app)).catch(() => {});
  import("./ai-menu.js").then((m) => m.installSceneAiMenu(stage, timeline.el)).catch(() => {});
  resolveRefs().catch((err) => app.toast(err.message, "danger", 6000));
  requestAnimationFrame(() => {
    if (M.duration(model()) > 0) timeline.fit();
    // a scene made from a template opens with the template selected, at a moment that shows it
    const only = Object.values(model().clips);
    if (only.length === 1 && rootModel().comps[only[0].comp]?.controls) {
      if (!state.t) state.t = M.snapT(model(), only[0].dur * 0.5);
      api.select([only[0].id]);
    }
    requestDraw();
  });
  return api;
}
