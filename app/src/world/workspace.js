// World Studio workspace: the viewport (world/view.js) of one open World document with its toolbar, input
// (world/tools.js), keymaps (world/keymap.js), the controller (world/controller.js) and the Outliner, Properties,
// Scene and Assets panels (world/panels/). One instance per open World document, created by world/host.js; it is
// `app.worldUI` while its document is active.
//
//   mountWorld(host, doc, app) → ws
// The instance is the API for commands (commands/world.js), the tools, the panels and, later, the assistant and
// collaboration:
//   model() / scene / setScene(id)            the World model as shown: evaluated at the playhead (the document's own
//                                             is project.model) and the scene shown
//   run(op, label) / apply(op, label, o)      one operation (engine/world/ops.js) as one undo step (apply shows a
//                                             notice instead of throwing) / preview(op | null) without recording it;
//                                             values as seen in model(), animated ones become keys (world/keying.js),
//                                             { raw: true }: the operation is about the document's own values
//   selection / active / select(ids, o) / clear() / controller
//   camera / setCamera(cam) / lens(size) / cameraView / lookThrough(id) / frameAll() / frameSelected() / view
//   tool / setTool(id) / space / setSpace(s) / pivot / setPivot(p) / snap / setSnap(o) / setGridSnap(fn) / cursor
//   shading / setShading(m) / xray / toggleXray() / action(name) (keymap and command actions)
//   addPrimitive(kind) / addLight(kind) / addCamera() / addEmpty() / importHdri()
//   mode / setMode(m) / edit / canEdit() / editElements("v" | "e" | "f")    edit mode (world/edit/mode.js, loaded on
//                                             first use); `edit` is null outside of it
//   panes(size?) / pane / setPaneAt(x, y) / quad / viewName(pane)    one view or four (top, free, front, right):
//                                             [{ index, x, y, w, h, lens, cameraView, fixed }]
//   overlays / setOverlay(name) / localView / isolated(id) / shape / setShape(s) / brush / statistics()
//   snapper / prop / setProp(o) / toggleSnapTarget(id) / startTool(o) / menu(items) / joinSelection()
//   animation                                 time, playback, keys and ready-made motion (world/animation.js)
//   describe() → the screen reader summary of the scene and the selection / statusText()
//   on(event, fn) → off   "selection", "change", "camera", "tool", "shading"
//   readOnly / activate() / deactivate() / destroy()
// Invariants: every model change is ONE undo step through the document history (replayed through the operation's
// inverse, controller.js ▸ opStep); camera, selection, tools, the cursor and previews are view state, never saved.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { setPanelSlot } from "../ui/panels/slots.js";
import { openContextMenu } from "../ui/context-menu/service.js";
import { ensureWorld } from "../engine/world/project.js";
import { apply as applyOp } from "../engine/world/ops.js";
import { worldMatrix, summarize, children } from "../engine/world/tree.js";
import { primDefaults, lightDefaults, nodeDefaults } from "../engine/world/schema.js";
import { newId, ID_PREFIX } from "../engine/world/ids.js";
import { sha256 } from "../engine/world/mesh-body.js";
import { evaluateAt, cameraCuts } from "../engine/world/evaluate.js";
import { createController } from "./controller.js";
import { createAnimation } from "./animation.js";
import { keyedOp } from "./keying.js";
import { createView } from "./view.js";
import { createTools } from "./tools.js";
import { resolveKey, keysFor } from "./keymap.js";
import * as C from "./camera.js";
import * as T from "./transform.js";
import * as G from "./grid.js";
import { boxCorners } from "../engine/world/math.js";
import { boundsOf, sceneBounds, faceCount, meshCounts } from "./geometry.js";
import { createOutliner, NODE_TYPES } from "./panels/outliner.js";
import { createProperties, PRIM_NAMES, LIGHT_NAMES } from "./panels/properties.js";
import { applyPreset, PRESET_TYPE } from "./material/panel.js";
import { createScenePanel } from "./panels/scene.js";
import { createAssetsPanel } from "./panels/assets.js";
import { isWorldFile } from "../engine/world/formats/index.js";
import { WORLD_MENU_ITEMS } from "./menus.js";

export { ensureWorld };

const PANELS = ["world-outliner", "world-properties", "world-scene", "world-assets"];
export const clearWorldPanels = (app) => PANELS.forEach((id) => setPanelSlot(app, id, null));
const PIVOT_MENU = ["world.pivot.median", "world.pivot.individual", "world.pivot.active", "world.pivot.cursor", "world.pivot.bounds"];
const SNAP_MENU = ["world.snap.grid", "world.snap.vertex", "world.snap.edge", "world.snap.face"];
const VIEW_MENU = ["world.view.front", "world.view.back", "world.view.right", "world.view.left", "world.view.top", "world.view.bottom", "-", "world.view.ortho", "world.view.camera", "world.view.lookThrough", "world.view.alignCamera", "-", "world.view.frameAll", "world.view.frameSelected", "world.view.local", "world.view.quad"];
/** What an undo step keeps alive beside the model: the mesh bodies it brings in. */
const bodyBytes = (op) => (op?.ops || [op]).reduce((n, x) => n + (x?.fields?.body?.length || 0), 0);
const reducedMotion = () => document.documentElement.classList.contains("of-reduce-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmt = (v) => (Math.round(v * 100) / 100).toString();

export function mountWorld(host, doc, app) {
  const prj = doc.office;
  const info = ensureWorld(prj);
  const finished = !prj.view.world && C.readyToShow(prj.model); // a finished scene opens as its picture, not as gray shapes
  // an opener may have chosen only a part of the view (host.js), such as the shading
  const state = (prj.view.world = Object.assign({ cam: null, shading: finished ? "rendered" : "solid", tool: "select", cursor: [0, 0, 0], space: "global", pivot: "median", snap: { ...T.SNAP_DEFAULTS }, xray: false, cameraView: finished }, prj.view.world));
  state.grid ||= { spec: { ...G.WORLD_GRID }, plane: G.GROUND, visible: true };
  state.overlays ||= { stats: false, orientation: false, normals: false, marks: true };
  state.shape ||= "box";
  state.brush ||= 32;
  state.elements ||= "v";
  state.prop ||= { on: false, radius: 1, falloff: "smooth", connected: false };
  state.pane = 1; // the active view of four: the free one
  const listeners = new Map();
  const emit = (ev, d) => listeners.get(ev)?.forEach((fn) => fn(d));
  let active = false;
  let destroyed = false;
  let preview = null; // a model shown instead of the document's while a tool drags
  let snapPoint = null; // grid snapping provider (T.gridSnapper by default; the angled-grid engine replaces it)
  let anim = 0;
  let local = null; // local view: { ids: Set of the shown nodes, cam }
  let edit = null; // edit mode while it runs
  let snapper = null; // world/edit/snap.js, once snapping to elements is on
  let editor = null; // world/edit/mode.js, once loaded
  let nodes = null; // the node editor (world/material/editor.js) while it is open
  let shown = null; // the shading the assistant turned on (showLook)
  let byPointer = false; // the last input was the pointer: Tab switches edit mode instead of the focus

  // ------------------------------------------------------------------------------------------- time
  state.time ??= prj.model.timeline?.start ?? 0;
  /** The document at the playhead. */
  const seen = () => evaluateAt(prj.model, state.time);
  const rewrite = (op) => keyedOp(prj.model, seen(), op, { t: state.time, auto: !!state.autoKey, start: prj.model.timeline?.start ?? 0 });
  /** The camera of the camera view: the one looked through, else the active one (cuts included). */
  const cameraId = (m = api.model()) => {
    const id = state.through && m.nodes[state.through] ? state.through : m.scenes[ctl.scene]?.camera;
    return id && m.nodes[id] ? id : null;
  };

  // ------------------------------------------------------------------------------------------- controller
  const ctl = createController({
    model: seen,
    source: () => prj.model,
    rewrite,
    scene: state.scene || null,
    emit: (ev, d) => {
      if (ev === "scene") state.scene = d;
      if (ev === "selection") onSelection();
      emit(ev, d);
    },
    commit(step, label) {
      if (info.readOnly) throw new Error(t("This scene is read-only."));
      const name = label || t("Edit scene");
      doc.tx(name, () =>
        doc._do({
          redo: () => prj.set(step.redo(prj.model), { origin: "redo", label: name }),
          undo: () => prj.set(step.undo(prj.model), { origin: "undo", label: name }),
          meta: true,
          bytes: 256 + bodyBytes(step.op),
        }),
      );
    },
  });

  // ------------------------------------------------------------------------------------------- DOM
  const banner = info.readOnly
    ? h("div.of-world__banner", { role: "status" }, h("sl-icon", { name: "lock" }), info.newer ? t("This scene was saved by a newer version of OpenFini and opens read-only.") : t("This scene has problems and opens read-only. Help ▸ Doctor lists them."))
    : null;
  const hud = h("div.of-world__hud", { "aria-hidden": "true" });
  const wayBack = h("div.of-world__chips", { hidden: true });
  const describeEl = h("div.of-sr-only", { id: `of-world-desc-${doc.id || Math.random().toString(36).slice(2)}` });
  const live = h("div.of-sr-only", { "aria-live": "polite", role: "status" });
  const stage = h("div.of-world__stage", { tabIndex: 0, role: "application", "aria-roledescription": t("3D viewport"), "aria-label": t("3D viewport"), "aria-describedby": describeEl.id }, hud, wayBack);
  const bar = h("div.of-world__bar", { role: "toolbar", "aria-label": t("Viewport tools") });
  const strip = h("div.of-world__timeline", { hidden: true });
  const root = h("div.of-world", banner, bar, stage, strip, describeEl, live);
  host.replaceChildren(root);

  const view = createView(stage, {
    model: () => preview || seen(),
    moving: () => !!animation?.moving,
    scene: () => ctl.scene,
    grid: () => state.grid,
    panes: (size) => api.panes(size),
    shading: () => state.shading,
    xray: () => state.xray,
    faceOrientation: () => state.overlays.orientation,
    isolated: Object.assign((id) => api.isolated(id), { key: () => (local ? [...local.ids].join() : "") }),
    overlay: (ctx, size) => tools?.paint(ctx, size),
    preference: app.prefs.worldRenderer || "auto",
    wanted: () => app.prefs.worldRenderer || "auto",
    onReady: (v) => {
      v.setBadge("");
      updateStatus();
    },
    // the counts of the status bar and the statistics come from the renderer, so they follow the frame that drew a change
    onSynced: () => updateStatus(),
    onProblems: () => (active && properties.render(true), nodes?.render()),
    onEvaluated: () => {
      if (active) properties.render(true);
      updateStatus();
    },
    onStartFailed: () => {
      view.setBadge("");
      updateStatus();
    },
    onRestart: () => view.setBadge(t("Loading the 3D renderer…")),
    onNote: (text, action) => app.toast(text, "warning", 8000, action || undefined),
    onUseWebGL: () => {
      app.setPref("worldRenderer", "webgl2"); // Settings ▸ Labs ▸ Renderer
      view.setBadge(t("Loading the 3D renderer…"));
    },
    onError: (err) => {
      view.setBadge(t("Software preview (approximate): this device has no WebGPU or WebGL 2, so the scene is read-only."));
      info.readOnly = true;
      info.noGpu = true;
      state.cameraView = true;
      console.warn("World Studio:", err?.message || err);
      renderBar();
      panels(true);
      updateStatus();
    },
  });
  if (view.mode === "loading") view.setBadge(t("Loading the 3D renderer…"));
  let tools = null;
  let animation = null;

  function render() {
    if (destroyed) return;
    view.render();
    panels();
  }
  let panelRaf = 0;
  function panels(force = false) {
    if (!active) return;
    if (force) {
      cancelAnimationFrame(panelRaf);
      panelRaf = 0;
      return paintPanels(true);
    }
    if (!panelRaf) panelRaf = requestAnimationFrame(() => ((panelRaf = 0), paintPanels(false)));
  }
  function paintPanels(force) {
    outliner.render(force);
    properties.render(force);
    scenePanel.render(force);
  }
  function onElements(what) {
    if (!edit) return;
    view.drawOverlay();
    if (what === "mode") renderBar();
    if (what !== "mode") panels(); // the material of the selected faces
    if (what !== "mesh") announce(what === "mode" ? `${{ v: t("Vertices"), e: t("Edges"), f: t("Faces") }[edit.session.mode]}. ${edit.announceSelection()}` : edit.announceSelection());
    describeEl.textContent = api.describe();
    updateStatus();
    app.emit("commands");
  }
  function modeChanged(text) {
    renderBar();
    render();
    describeEl.textContent = api.describe();
    announce(text);
    updateStatus();
    emit("mode", ctl.mode);
    app.emit("commands");
    app.emit("menuschanged");
  }
  const fixedCam = (name) => ({ ...C.viewPreset(state.cam, name), ...state.quad, ortho: true, auto: false });
  function frameBounds(b) {
    const q = api.pane;
    setCam(C.frame(api.camera, b, q.w / q.h), { animate: true });
  }

  function onSelection() {
    renderBar();
    view.drawOverlay();
    panels();
    if (active) outliner.revealSelection();
    describeEl.textContent = api.describe();
    const n = ctl.selection.length;
    const m = seen();
    animation?.selectionChanged();
    announce(n === 1 ? describeNode(m, ctl.selection[0]) : n ? t("{n} objects selected", { n }) : t("Nothing selected"));
    app.emit("commands");
    updateStatus();
  }

  const offChange = prj.on("change", () => {
    preview = null;
    edit?.changed();
    ctl.prune();
    if (local && ![...local.ids].some((id) => prj.model.nodes[id])) setLocal(null);
    render();
    animation.changed();
    describeEl.textContent = api.describe();
    emit("change", prj.model);
    updateStatus();
    app.emit("commands");
  });

  function announce(text) {
    live.textContent = "";
    requestAnimationFrame(() => (live.textContent = text));
  }

  // ------------------------------------------------------------------------------------------- toolbar
  const iconBtn = (icon, label, on, run, extra = {}) => {
    const b = h("button.of-world__btn", { type: "button", title: label, "aria-label": label, "aria-pressed": on == null ? null : String(!!on), onclick: run, ...extra }, h("sl-icon", { name: icon }));
    if (on) b.classList.add("is-on");
    return b;
  };
  const menuBtn = (icon, label, items) => {
    const b = h("button.of-world__btn", { type: "button", title: label, "aria-label": label, "aria-haspopup": "menu", onclick: () => menuAt(items(), b) }, h("sl-icon", { name: icon }), h("sl-icon.of-world__caret", { name: "chevron-down" }));
    return b;
  };
  const group = (label, ...kids) => h("div.of-world__group", { role: "group", "aria-label": label }, ...kids);
  const key = (action) => keysFor(app.prefs.worldKeymap, action, ctl.mode)[0];
  const named = (label, action) => (key(action) ? `${label} (${key(action)})` : label);

  function renderBar() {
    const ro = info.readOnly;
    const simple = app.prefs.worldKeymap === "simple";
    const tool = (id, icon, label, action) => iconBtn(icon, named(label, action), state.tool === id, () => api.setTool(id), { disabled: ro && id !== "select" });
    const shade = (id, icon, label) => iconBtn(icon, label, state.shading === id, () => api.setShading(id), { disabled: info.noGpu && id !== "solid" && id !== "wireframe" });
    const focused = bar.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
    bar.replaceChildren(...[modeGroup(), group(t("Tools"), tool("select", "cursor", t("Select"), simple ? "tool.select" : ""), tool("move", "crosshair", t("Move"), simple ? "tool.move" : "transform.move"), tool("rotate", "arrow-repeat", t("Rotate"), simple ? "tool.rotate" : "transform.rotate"), tool("scale", "arrows-expand", t("Scale"), simple ? "tool.scale" : "transform.scale")), edit ? meshTools() : null, state.tool === "select" ? selectOptions() : transformOptions(), h("div.of-world__spacer"),
      group(t("Shading"), shade("wireframe", "globe2", t("Wireframe")), shade("solid", "circle", t("Solid")), shade("material", "circle-half", t("Material preview")), shade("rendered", "sun", t("Rendered")), iconBtn("transparency", t("X-ray (Alt+Z)"), state.xray, () => api.toggleXray())),
      sendGroup(), group(t("View"), menuBtn("layers-half", t("Overlays"), () => ["world.grid.toggle", "world.overlay.stats", "world.overlay.orientation", "world.overlay.normals", "world.overlay.marks"]), menuBtn("camera-reels", t("Views"), () => VIEW_MENU), edit ? null : iconBtn("plus-square", t("Add (Shift+A)"), null, (e) => api.addMenu(e.currentTarget), { disabled: ro }))].filter(Boolean));
    if (focused) [...bar.querySelectorAll("button, select, input")].find((x) => x.getAttribute("aria-label") === focused)?.focus();
    renderWayBack();
  }

  /** The way out: one button into a film, everything else in the menu beside it. */
  function sendGroup() {
    const b = h("button.of-world__btn.is-text.of-world__send", { type: "button", title: t("Put this scene on the timeline of a film (linked: later changes can be taken over)"), onclick: () => app.run("world.send.scene") }, h("sl-icon", { name: "scene", library: "of" }), h("span", t("Send to Scene")));
    return group(t("Render and send"), b, menuBtn("camera", t("Render and send"), () => ["world.render.video", "world.render.still", "-", "world.send.new", "world.send.copy", "world.send.pixel"]));
  }

  /** The button into edit mode; in edit mode the way back and vertex, edge and face mode. */
  function modeGroup() {
    if (!edit) return api.canEdit() ? group(t("Mode"), h("button.of-world__btn.is-text", { type: "button", title: named(t("Edit the points, edges and faces of this mesh"), "mode.edit"), onclick: () => api.setMode("edit") }, h("sl-icon", { name: "mesh-vertex", library: "of" }), t("Edit mesh"))) : null;
    const el = (m, icon, label, digit) => {
      const b = iconBtn(icon, `${label} (${digit})`, edit.session.mode === m, () => api.editElements(m));
      b.firstChild.setAttribute("library", "of");
      return b;
    };
    return group(t("Mode"), h("button.of-world__btn.is-text.is-primary", { type: "button", title: named(t("Back to whole objects"), "mode.edit"), onclick: () => api.setMode("object") }, h("sl-icon", { name: "check-lg" }), t("Done")), el("v", "mesh-vertex", t("Vertices"), 1), el("e", "mesh-edge", t("Edges"), 2), el("f", "mesh-face", t("Faces"), 3));
  }

  /** The most used mesh tools of the element mode; the menu beside them has the rest. */
  function meshTools() {
    const b = (id, icon, label, action = `edit.tool.${id}`) => {
      const el = iconBtn(icon, named(label, key(action) ? action : `edit.${id}`), null, () => edit.start(id));
      el.firstChild.setAttribute("library", "of");
      return el;
    };
    const m = edit.session.mode;
    const extrude = b("extrude", "mesh-extrude", t("Extrude"));
    const cut = [b("loopCut", "mesh-loopcut", t("Loop cut")), b("knife", "mesh-knife", t("Knife"))];
    const bevel = m === "v" ? b("bevelVertices", "mesh-bevel", t("Bevel vertices")) : b("bevel", "mesh-bevel", t("Bevel edges"), "edit.bevel");
    const more = { v: ["edit.vertexMenu", t("More vertex tools")], e: ["edit.edgeMenu", t("More edge tools")], f: ["edit.faceMenu", t("More face tools")] }[m];
    return group(t("Mesh tools"), extrude, m === "f" ? b("inset", "mesh-inset", t("Inset faces")) : null, bevel, ...cut, menuBtn("three-dots", more[1], () => edit.toolMenu(more[0])));
  }

  function selectOptions() {
    const s = (id, icon, label, lib) => {
      const b = iconBtn(icon, label, state.shape === id, () => api.setShape(id));
      if (lib) b.firstChild.setAttribute("library", lib);
      return b;
    };
    const size = h("input.of-world__step", { type: "number", min: "4", max: "300", step: "4", value: String(state.brush), "aria-label": t("Circle radius (pixels)"), title: t("Circle radius (pixels)"), onchange: (e) => (state.brush = Math.max(4, Math.min(300, Number(e.target.value) || 32))) });
    size.addEventListener("keydown", (e) => e.stopPropagation());
    return group(t("Selection shape"), s("box", "bounding-box", named(t("Box select"), "select.box")), s("lasso", "lasso", t("Lasso select"), "of"), s("circle", "circle", named(t("Circle select"), "select.circle")), state.shape === "circle" ? size : null);
  }

  function transformOptions() {
    const ro = info.readOnly;
    const pivot = h(
      "select.of-world__select",
      { "aria-label": t("Pivot point"), title: t("Pivot point"), disabled: ro, onchange: (e) => api.setPivot(e.target.value) },
      ...[
        ["median", t("Median point")],
        ["individual", t("Individual origins")],
        ["active", edit ? t("Active element") : t("Active object")],
        ["cursor", t("3D cursor")],
        ["bounds", t("Bounding box center")],
      ].map(([v, l]) => h("option", { value: v, selected: state.pivot === v }, l)),
    );
    const step = h("input.of-world__step", { type: "number", min: "0.001", step: "0.05", value: String(state.snap.move), "aria-label": t("Snap increment (meters)"), title: t("Snap increment (meters)"), disabled: ro, onchange: (e) => Number(e.target.value) > 0 && api.setSnap({ move: Number(e.target.value) }) });
    step.addEventListener("keydown", (e) => e.stopPropagation());
    // the axes of the selection's normal exist only in edit mode
    const spaces = [["global", t("Global")], ["local", t("Local")], ...(edit ? [["normal", t("Normal")]] : [])];
    const at = Math.max(0, spaces.findIndex(([id]) => id === state.space));
    return group(
      t("Transform options"),
      edit ? menuBtn("sliders2", t("Orientation and pivot: {space}, {pivot}", { space: spaces[at][1], pivot: pivot.selectedOptions[0]?.textContent || "" }), () => ["world.localSpace", "world.normalSpace", "-", ...PIVOT_MENU]) : h("button.of-world__btn.is-text", { type: "button", title: t("Transform orientation"), "aria-label": t("Transform orientation: {space}", { space: spaces[at][1] }), disabled: ro, onclick: () => api.setSpace(spaces[(at + 1) % spaces.length][0]) }, spaces[at][1]),
      edit ? null : pivot,
      iconBtn("magnet", t("Snap (Ctrl inverts while dragging)"), state.snap.on, () => api.setSnap({ on: !state.snap.on }), { disabled: ro }),
      state.snap.on ? menuBtn("chevron-expand", t("What to snap to"), () => SNAP_MENU) : null,
      state.snap.on && state.snap.to.includes("grid") ? step : null,
      edit ? iconBtn("radar", named(t("Proportional editing: neighbors follow"), "edit.proportional"), state.prop.on, () => api.setProp({ on: !state.prop.on })) : null,
      edit && state.prop.on ? menuBtn("bezier2", t("Falloff of proportional editing"), () => edit.toolMenu("edit.falloffMenu")) : null,
    );
  }

  /** Views that hide something or split the viewport always show the way out of them. */
  function renderWayBack() {
    const chip = (label, run) => h("button.of-world__chip", { type: "button", onclick: () => (run(), stage.focus({ preventScroll: true })) }, label, h("sl-icon", { name: "x-lg" }));
    const list = [local && chip(t("Local view: show everything"), () => setLocal(null)), state.quad && chip(t("Four views: back to one"), () => setQuad(false)), state.overlays.orientation && chip(t("Face orientation: hide"), () => api.setOverlay("orientation"))].filter(Boolean);
    wayBack.replaceChildren(...list);
    wayBack.hidden = !list.length;
  }

  // ------------------------------------------------------------------------------------------- keyboard
  stage.addEventListener("keydown", onKey);
  stage.addEventListener("keyup", (e) => tools?.key(e) && (e.preventDefault(), e.stopPropagation()));
  function onKey(e) {
    if (tools?.key(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || "") ? e.metaKey : e.ctrlKey;
    if (e.target !== stage) return; // the buttons of the way back
    const simple = app.prefs.worldKeymap === "simple";
    let action = resolveKey(simple ? "simple" : "blender", { key: e.key, code: e.code, shift: e.shiftKey, mod, alt: e.altKey }, ctl.mode);
    if (!action) return;
    if (e.key === "Tab" && !e.shiftKey && !simple && byPointer && (edit || api.canEdit())) action = "mode.edit";
    else if (e.key === "Tab" && edit) return; // the focus moves on
    // Tab at the ends of the outliner order lets the focus leave the viewport
    if ((action === "select.next" || action === "select.previous") && !ctl.cycle(action === "select.next" ? 1 : -1)) return;
    e.preventDefault();
    e.stopPropagation();
    if (action !== "select.next" && action !== "select.previous") api.action(action);
  }

  // ------------------------------------------------------------------------------------------- node editor
  /** The material the panel shows, or the first of the selection. */
  const selectedMaterial = () => ctl.selection.map((id) => prj.model.nodes[id]?.mats?.[properties.materialSlot] || prj.model.nodes[id]?.mats?.find(Boolean)).find(Boolean);
  function closeNodes() {
    if (!nodes) return;
    api.preview(null);
    nodes.splitter.remove();
    nodes.destroy();
    nodes = null;
    stage.focus({ preventScroll: true });
  }
  function splitter(el) {
    const set = (part) => {
      state.nodesPart = Math.min(0.85, Math.max(0.2, part));
      el.style.flexBasis = `${Math.round(state.nodesPart * 100)}%`;
      line.setAttribute("aria-valuenow", String(Math.round(state.nodesPart * 100)));
    };
    const line = h("div.of-world__split", { role: "separator", tabIndex: 0, "aria-orientation": "horizontal", "aria-label": t("Height of the node editor"), "aria-valuemin": "20", "aria-valuemax": "85" });
    line.addEventListener("pointerdown", (e) => {
      line.setPointerCapture(e.pointerId);
      const r = root.getBoundingClientRect();
      const move = (m) => set((r.bottom - m.clientY) / r.height);
      line.addEventListener("pointermove", move);
      line.addEventListener("lostpointercapture", () => line.removeEventListener("pointermove", move), { once: true });
    });
    line.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      e.stopPropagation();
      set(state.nodesPart + (e.key === "ArrowUp" ? 0.05 : -0.05));
    });
    set(state.nodesPart || 0.5);
    return line;
  }

  const onPointer = () => (byPointer = true);
  const onTab = (e) => e.key === "Tab" && e.target !== stage && (byPointer = false);
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onTab, true);

  // ------------------------------------------------------------------------------------------- dropped model files
  stage.addEventListener("dragover", (e) => {
    const types = [...(e.dataTransfer?.types || [])];
    if (types.includes("Files") || (types.includes(PRESET_TYPE) && !info.readOnly)) e.preventDefault();
  });
  stage.addEventListener("drop", (e) => {
    const preset = e.dataTransfer?.getData(PRESET_TYPE);
    if (preset) {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      const [x, y] = [e.clientX - r.left, e.clientY - r.top];
      api.setPaneAt(x, y);
      const hit = view.pick(x - api.pane.x, y - api.pane.y, api.pane);
      if (hit?.id && applyPreset(api, preset, [hit.id])) ctl.select([hit.id]);
      return;
    }
    const files = [...(e.dataTransfer?.files || [])];
    if (info.readOnly || !files.some((f) => isWorldFile(f.name))) return; // other files open as documents (ui/open-folder.js)
    e.preventDefault();
    Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
      .then(async (list) => (await import("./files.js")).importFiles(app, api, list))
      .catch((err) => app.toast(err.message, "danger", 6000));
  });

  const offPrefs = app.on("prefs", (key) => (key === "worldKeymap" || key === "*") && renderBar());

  // ------------------------------------------------------------------------------------------- workspaces
  // the built-in workspaces also pick the shading or the camera view they are made for (customize/toolbox-model.js)
  let lastWorkspace = app.customize?.baseWorkspace?.("world") || "";
  const offLayout = app.on("layout", () => {
    const name = app.customize?.baseWorkspace?.("world") || "";
    if (!active || name === lastWorkspace) return;
    lastWorkspace = name;
    if (name === "Shading" || name === "Render") api.setShading("rendered");
    if (name === "Modeling" || name === "Sculpting" || name === "UV") api.setShading("solid");
    if ((name === "Render" || name === "Animation") && !api.cameraView && cameraId()) api.toggleCameraView();
    animation.changed();
  });

  // ------------------------------------------------------------------------------------------- camera
  function setCam(next, { animate = false } = {}) {
    cancelAnimationFrame(anim);
    // the top, front and right views of four share a place and a zoom and never turn
    if (api.pane.fixed) {
      state.quad = { target: next.target.slice(), dist: next.dist };
      view.render();
      return;
    }
    if (state.cameraView && !info.noGpu) {
      state.cameraView = false;
      renderBar();
    }
    if (!animate || reducedMotion() || !state.cam) {
      state.cam = next;
      view.render();
      emit("camera", next);
      return;
    }
    const from = state.cam;
    const t0 = performance.now();
    const lerpAngle = (a, b, k) => a + ((((b - a + 540) % 360) - 180) * k);
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 220);
      const e = 1 - Math.pow(1 - k, 3);
      state.cam = k >= 1 ? next : { ...next, target: from.target.map((v, i) => v + (next.target[i] - v) * e), dist: from.dist + (next.dist - from.dist) * e, yaw: lerpAngle(from.yaw, next.yaw, e), pitch: from.pitch + (next.pitch - from.pitch) * e };
      view.render();
      if (k < 1) anim = requestAnimationFrame(step);
      else emit("camera", next);
    };
    anim = requestAnimationFrame(step);
  }
  if (!state.cam) {
    // start where the scene camera looks from; without one, frame everything
    // (posed as the viewport shows it: keys, paths and targets of the camera count)
    const now = seen();
    const cid = now.scenes[ctl.scene]?.camera;
    const b = sceneBounds(now, ctl.scene);
    state.cam = now.nodes[cid]?.cam ? C.camFromLens(C.lensFromMatrix(worldMatrix(now, cid), now.nodes[cid].cam), b) : C.frame(C.defaultCamera(), b, 1.6);
  }

  // ------------------------------------------------------------------------------------------- helpers
  const guard = (fn) => {
    try {
      return fn();
    } catch (err) {
      app.toast(err?.message || String(err), "warning", 5000);
      return null;
    }
  };
  const editable = () => !info.readOnly;
  async function loadSnapper() {
    if (snapper || !state.snap.on || state.snap.to.every((x) => x === "grid")) return;
    const { createSnapper } = await import("./edit/snap.js");
    snapper ||= createSnapper();
  }
  const cursorAt = () => state.cursor.slice();
  const cursorAtSelection = () => {
    if (edit) return edit.center();
    const pts = ctl.selection.map((id) => worldMatrix(seen(), id)).map((m) => [m[12], m[13], m[14]]);
    return pts.reduce((s, p) => s.map((v, i) => v + p[i] / pts.length), [0, 0, 0]);
  };

  /** View presets turn the free view, also while the pointer is over a fixed one. */
  function look(next) {
    state.pane = 1;
    setCam(next(state.cam), { animate: true });
  }

  function setLocal(ids) {
    if (!ids) {
      const cam = local?.cam;
      local = null;
      if (cam) setCam(cam, { animate: true });
    } else {
      const all = new Set();
      const visit = (id) => (all.add(id), children(prj.model, id).forEach(visit));
      ids.forEach(visit);
      local = { ids: all, cam: state.cam };
      look((c) => C.frame(c, boundsOf(seen(), ids), view.size.w / view.size.h));
    }
    announce(local ? t("Local view: only the selection shows") : t("All objects show"));
    renderWayBack();
    view.render();
    app.emit("commands");
  }

  function setQuad(on) {
    state.quad = on ? { target: state.cam.target.slice(), dist: state.cam.dist } : null;
    state.pane = 1;
    announce(on ? t("Four views: top, free, front and right") : t("One view"));
    renderWayBack();
    view.render();
    app.emit("commands");
  }

  function describeNode(m, id) {
    const n = m.nodes[id];
    if (!n) return "";
    const W = worldMatrix(m, id);
    const parts = [n.name || t(NODE_TYPES[n.type] || "Object"), t(NODE_TYPES[n.type] || "Object")];
    if (n.type === "mesh" || n.type === "instance") parts.push(t("{n, plural, one {# face} other {# faces}}", { n: faceCount(m, id) }));
    parts.push(t("at {x}, {y}, {z}", { x: fmt(W[12]), y: fmt(W[13]), z: fmt(W[14]) }));
    const mat = n.mats?.[0] && m.materials[n.mats[0]];
    if (mat) parts.push(t("{name} material", { name: mat.name || mat.id }));
    if (n.visible === false) parts.push(t("hidden"));
    if (n.locked) parts.push(t("locked"));
    if (ctl.selection.includes(id)) parts.push(t("selected"));
    return parts.join(", ");
  }

  const ACTIONS = {
    "transform.move": () => tools.startModal("move"),
    "transform.rotate": () => tools.startModal("rotate"),
    "transform.scale": () => tools.startModal("scale"),
    "select.box": () => api.setShape("box"),
    "select.lasso": () => api.setShape("lasso"),
    "select.circle": () => api.setShape("circle"),
    "select.shape": () => api.setShape({ box: "lasso", lasso: "circle", circle: "box" }[state.shape]),
    "tool.select": () => api.setTool("select"),
    "tool.move": () => api.setTool("move"),
    "tool.rotate": () => api.setTool("rotate"),
    "tool.scale": () => api.setTool("scale"),
    "select.all": () => ctl.selectAll(),
    "select.none": () => ctl.selectNone(),
    "select.invert": () => ctl.invert(),
    "select.parent": () => ctl.selectParent(),
    "select.children": () => ctl.selectChildren(),
    "object.delete": () => api.deleteSelection(),
    "object.duplicate": () => api.duplicate(false),
    "object.duplicateLinked": () => api.duplicate(true),
    "object.hide": () => api.setHidden(ctl.selection, true),
    "object.unhideAll": () => guard(() => ctl.unhideAll(t("Show all"))),
    "object.parent": () => editable() && guard(() => ctl.parentTo(ctl.active, t("Set parent"))),
    "object.clearParent": () => editable() && guard(() => ctl.clearParent(t("Clear parent"))),
    "object.group": () => editable() && guard(() => ctl.group(t("Group"), t("Group"))),
    "object.join": () => api.joinSelection(),
    "object.rename": () => ctl.active && outliner.rename(ctl.active),
    "object.applyMenu": () => menuAt(["world.apply.location", "world.apply.rotation", "world.apply.scale", "world.apply.all"]),
    "add.menu": () => api.addMenu(),
    "pivot.menu": () => menuAt(PIVOT_MENU),
    "shading.menu": () => menuAt(["world.shading.wireframe", "world.shading.solid", "world.shading.material", "world.shading.rendered", "-", "world.shading.xray"]),
    "shading.xray": () => api.toggleXray(),
    "view.menu": () => menuAt(VIEW_MENU),
    "view.front": () => look((c) => C.viewPreset(c, "front")),
    "view.back": () => look((c) => C.viewPreset(c, "back")),
    "view.right": () => look((c) => C.viewPreset(c, "right")),
    "view.left": () => look((c) => C.viewPreset(c, "left")),
    "view.top": () => look((c) => C.viewPreset(c, "top")),
    "view.bottom": () => look((c) => C.viewPreset(c, "bottom")),
    "view.opposite": () => look(C.opposite),
    "view.ortho": () => ((state.pane = 1), setCam({ ...state.cam, ortho: !state.cam.ortho, auto: false })),
    "view.local": () => setLocal(local || !ctl.selection.length ? null : ctl.selection),
    "view.quad": () => !info.noGpu && setQuad(!state.quad),
    "view.lookThrough": () => api.lookThrough(prj.model.nodes[ctl.active]?.type === "camera" ? ctl.active : cameraId()),
    "view.camera": () => api.toggleCameraView(),
    "view.alignCamera": () => api.alignCamera(),
    "view.fly": () => tools.startFly(),
    "view.frameAll": () => api.frameAll(),
    "view.frameSelected": () => api.frameSelected(),
    "view.orbitLeft": () => turn(-15, 0),
    "view.orbitRight": () => turn(15, 0),
    "view.orbitUp": () => turn(0, 15),
    "view.orbitDown": () => turn(0, -15),
    "view.panLeft": () => setCam(C.pan(api.camera, 40, 0, api.pane.h)),
    "view.panRight": () => setCam(C.pan(api.camera, -40, 0, api.pane.h)),
    "view.panUp": () => setCam(C.pan(api.camera, 0, 40, api.pane.h)),
    "view.panDown": () => setCam(C.pan(api.camera, 0, -40, api.pane.h)),
    "view.zoomIn": () => setCam(C.zoom(api.camera, -1)),
    "view.zoomOut": () => setCam(C.zoom(api.camera, 1)),
    "mode.edit": () => api.setMode(edit ? "object" : "edit"),
    "mode.object": () => api.setMode("object"),
    "snap.toggle": () => api.setSnap({ on: !state.snap.on }),
    "cursor.reset": () => api.setCursor([0, 0, 0]),
    "anim.play": () => animation.toggle(),
    "anim.key": () => animation.keySelection(),
    "anim.prevKey": () => animation.goKey(-1),
    "anim.nextKey": () => animation.goKey(1),
  };

  const turn = (yaw, pitch) => ((state.pane = 1), setCam(C.orbit(state.cam, yaw, pitch)));

  function menuAt(items, anchor) {
    const r = (anchor || stage).getBoundingClientRect();
    const q = tools?.pointer;
    const p = q && { x: q.x + api.pane.x, y: q.y + api.pane.y };
    const x = anchor ? r.left : p ? r.left + p.x : r.left + r.width / 2;
    const y = anchor ? r.bottom : p ? r.top + p.y : r.top + r.height / 2;
    openContextMenu(app, { kind: "world-menu", x, y, base: items });
  }

  // ------------------------------------------------------------------------------------------- API
  const api = {
    doc,
    app,
    project: prj,
    view,
    controller: ctl,
    get readOnly() {
      return info.readOnly;
    },
    model: () => preview || seen(),
    get animation() {
      return animation;
    },
    boundsOf: (ids) => boundsOf(preview || seen(), ids),
    get scene() {
      return ctl.scene;
    },
    setScene(id) {
      if (id !== ctl.scene) api.setMode("object");
      local = null;
      if (ctl.setScene(id)) {
        state.cam = C.frame(state.cam, sceneBounds(prj.model, id), view.size.w / view.size.h);
        render();
      }
    },
    get selection() {
      return ctl.selection;
    },
    get active() {
      return ctl.active;
    },
    select: (ids, o) => ctl.select(ids, o),
    clear: () => ctl.clear(),
    selectAll: () => ctl.selectAll(),
    run: (op, label) => ctl.run(op, label),
    apply(op, label, o) {
      if (!op) {
        if (preview) api.preview(null);
        return null;
      }
      if (info.readOnly) return null;
      const res = guard(() => ctl.run(op, label, o));
      if (!res && preview) api.preview(null);
      if (!res && !o?.raw && ctl.selection.some((id) => prj.model.nodes[id]?.track)) announceBound(op);
      return res;
    },
    preview(op) {
      if (!op) {
        if (preview) {
          preview = null;
          view.render();
        }
        return null;
      }
      try {
        const moving = seen() !== prj.model;
        const res = applyOp(prj.model, moving ? rewrite(op) : op);
        preview = moving ? evaluateAt(res.model, state.time) : res.model;
        view.render();
        return res;
      } catch {
        return null;
      }
    },
    // camera
    get camera() {
      const q = api.pane;
      return q.fixed ? fixedCam(q.fixed) : state.cam;
    },
    panes(size = view.size) {
      const free = { index: 0, x: 0, y: 0, w: size.w, h: size.h, cameraView: api.cameraView, fixed: null };
      if (!state.quad) return [{ ...free, lens: api.lens() }];
      const w = Math.max(1, Math.floor(size.w / 2));
      const hh = Math.max(1, Math.floor(size.h / 2));
      return ["top", null, "front", "right"].map((fixed, index) => ({ index, x: index % 2 ? w : 0, y: index > 1 ? hh : 0, w: index % 2 ? Math.max(1, size.w - w) : w, h: index > 1 ? Math.max(1, size.h - hh) : hh, cameraView: !fixed && api.cameraView, fixed, lens: fixed ? C.lensOf(fixedCam(fixed)) : api.lens() }));
    },
    /** The view that input and keys work on: the one under the pointer. */
    get pane() {
      const list = api.panes();
      return list[state.quad ? state.pane : 0];
    },
    setPaneAt(x, y) {
      if (!state.quad) return;
      const q = api.panes().find((r) => x < r.x + r.w && y < r.y + r.h);
      if (q) state.pane = q.index;
    },
    get quad() {
      return !!state.quad;
    },
    viewName(q) {
      if (q.cameraView) return t("Camera view");
      const cam = q.fixed ? fixedCam(q.fixed) : state.cam;
      const side = C.VIEW_PRESETS.find((n) => {
        const v = C.viewPreset(cam, n);
        return Math.abs(v.pitch - cam.pitch) < 0.01 && Math.abs(((v.yaw - cam.yaw + 540) % 360) - 180) < 0.01;
      });
      const name = side ? { front: t("Front"), back: t("Back"), right: t("Right"), left: t("Left"), top: t("Top"), bottom: t("Bottom") }[side] : t("Free view");
      return `${name} · ${cam.ortho ? t("Orthographic") : t("Perspective")}`;
    },
    get localView() {
      return !!local;
    },
    /** True for objects the local view hides. */
    isolated: (id) => !!local && !local.ids.has(id),
    get overlays() {
      return state.overlays;
    },
    setOverlay(name, on = !state.overlays[name]) {
      state.overlays = { ...state.overlays, [name]: on };
      renderWayBack();
      if (edit) view.editSelected();
      view.render();
      app.emit("commands");
    },
    /** Lines of the statistics overlay. */
    statistics() {
      const m = prj.model;
      const n = (v) => Number(v || 0).toLocaleString();
      if (edit) {
        const c = edit.session.counts();
        const line = (label, [some, all]) => `${label} ${n(some)} / ${n(all)}`;
        return [line(t("Vertices"), c.v), line(t("Edges"), c.e), line(t("Faces"), c.f), `${t("Triangles")} ${n(c.tris)}`];
      }
      const ids = ctl.selection.length ? ctl.selection : ctl.order().filter((id) => m.nodes[id].visible !== false && !api.isolated(id));
      const sum = ids.map((id) => meshCounts(m, id)).reduce((a, b) => ({ v: a.v + b.v, f: a.f + b.f, t: a.t + b.t }), { v: 0, f: 0, t: 0 });
      return [`${ctl.selection.length ? t("Selected objects") : t("Objects")} ${n(ids.length)}`, `${t("Vertices")} ${n(sum.v)}`, `${t("Faces")} ${n(sum.f)}`, `${t("Triangles")} ${n(sum.t)}`];
    },
    get shape() {
      return state.shape;
    },
    setShape(s) {
      state.shape = s;
      if (state.tool !== "select") return api.setTool("select");
      renderBar();
      view.drawOverlay();
      announce({ box: t("Box select"), lasso: t("Lasso select"), circle: t("Circle select") }[s]);
      app.emit("commands");
    },
    get brush() {
      return state.brush;
    },
    setCamera: (cam) => setCam(cam),
    get cameraView() {
      return !!state.cameraView && !!cameraId();
    },
    lens() {
      const m = api.model();
      if (api.cameraView) {
        const id = cameraId(m);
        return C.lensFromMatrix(worldMatrix(m, id), m.nodes[id].cam);
      }
      return C.lensOf(state.cam);
    },
    toggleCameraView() {
      if (info.noGpu) return;
      state.pane = 1;
      state.through = null;
      if (!cameraId()) return app.toast(t("The scene has no active camera. Select a camera and choose Make Active Camera in its properties."), "warning", 5000);
      state.cameraView = !state.cameraView;
      renderBar();
      view.render();
      announce(state.cameraView ? t("Camera view") : t("Editor view"));
    },
    lookThrough(id) {
      const m = seen();
      if (!id) return api.toggleCameraView(); // says what is missing
      state.pane = 1;
      // with cuts the timeline decides which camera is active: only the view changes
      if (cameraCuts(prj.model, ctl.scene).length) state.through = id;
      else if (m.scenes[ctl.scene]?.camera !== id && editable()) api.apply({ op: "scene.update", id: ctl.scene, set: { camera: id } }, t("Active camera"));
      state.cameraView = true;
      renderBar();
      view.render();
    },
    /** Moves the active scene camera to the editor view (Ctrl+Alt+Numpad 0); a scene without one gets a camera. */
    alignCamera() {
      const m = seen();
      if (!editable()) return;
      state.pane = 1;
      let id = cameraId(m);
      if (!id) {
        id = newId(ID_PREFIX.node, new Set(Object.keys(m.nodes)));
        const fields = { ...nodeDefaults("camera"), name: t("Camera"), xf: C.cameraXf(C.lensOf(state.cam)) };
        api.apply({ op: "batch", ops: [{ op: "node.create", id, type: "camera", scene: ctl.scene, fields }, { op: "scene.update", id: ctl.scene, set: { camera: id } }] }, t("Align camera to view"));
        state.cameraView = true;
        return renderBar();
      }
      const n = m.nodes[id];
      const W = C.cameraXf(C.lensOf(state.cam), n.xf?.ro || "XYZ");
      const P = n.parent ? worldMatrix(m, n.parent) : null;
      const xf = P ? T.keepWorldXf({ ...m, nodes: { ...m.nodes, [id]: { ...n, parent: null, xf: W } } }, id, n.parent) : W;
      api.apply({ op: "node.update", id, set: { xf }, unset: ["xf.q"] }, t("Align camera to view"));
      state.cameraView = true;
      renderBar();
    },
    /** Exports for the assistant: the file name, or null when the person chose none. */
    exportAs: async (format) => (await import("./files.js")).exportScene(app, api, format, { strict: true }),
    /** Puts this scene into a film as a linked clip (render-out.js ▸ sendToScene). */
    toScene: async ({ view, ...o } = {}) => (await import("./render-out.js")).sendToScene(app, { doc, model: prj.model, view: { scene: ctl.scene, ...view }, ...o }),
    /** A rendered picture for the assistant (view.js ▸ picture). */
    picture: (o) => view.picture(o),
    /** Shows what changed when it lies outside the view (the assistant builds while a person watches). */
    bringIntoView(ids) {
      if (state.cameraView || ctl.mode === "edit") return;
      const all = sceneBounds(seen(), ctl.scene);
      const b = ids?.length ? boundsOf(seen(), ids) : all;
      if (!b || !all) return;
      const { w, h } = api.pane;
      const l = C.lensOf(state.cam);
      const p = boxCorners(b).map((q) => C.project(l, q, w, h));
      if (p.every((q) => q.depth > 0 && q.x >= 0 && q.y >= 0 && q.x <= w && q.y <= h)) return;
      frameBounds(all);
    },
    frameAll() {
      const b = sceneBounds(seen(), ctl.scene);
      frameBounds(b || [[-1, -1, -1], [1, 1, 1]]);
    },
    frameSelected() {
      if (!ctl.selection.length) return api.frameAll();
      frameBounds(edit?.bounds() || boundsOf(seen(), ctl.selection));
    },
    // tools and options
    get tool() {
      return state.tool;
    },
    setTool(id) {
      state.tool = ["select", "move", "rotate", "scale"].includes(id) ? id : "select";
      renderBar();
      view.drawOverlay();
      emit("tool", state.tool);
      app.emit("commands");
    },
    get space() {
      return state.space;
    },
    setSpace(s) {
      state.space = ["local", "normal"].includes(s) ? s : "global";
      renderBar();
      view.drawOverlay();
      app.emit("commands");
    },
    get pivot() {
      return state.pivot;
    },
    setPivot(p) {
      state.pivot = T.PIVOTS.includes(p) ? p : "median";
      renderBar();
      view.drawOverlay();
      app.emit("commands");
    },
    get snap() {
      return state.snap;
    },
    setSnap(o) {
      state.snap = { ...state.snap, ...o };
      loadSnapper();
      renderBar();
      app.emit("commands");
    },
    /** Turns one of T.SNAP_TARGETS on or off; the last one stays. */
    toggleSnapTarget(id) {
      const to = state.snap.to.includes(id) ? state.snap.to.filter((x) => x !== id) : [...state.snap.to, id];
      api.setSnap({ to: to.length ? to : [id], on: true });
    },
    /** Finds vertices, edges and faces to snap to (edit/snap.js), or null while it is not needed or loading. */
    get snapper() {
      return snapper;
    },
    /** Proportional editing in edit mode: { on, radius, falloff, connected }. */
    get prop() {
      return state.prop;
    },
    setProp(o) {
      state.prop = { ...state.prop, ...o };
      if ("on" in o) announce(o.on ? t("Proportional editing on") : t("Proportional editing off"));
      renderBar();
      view.drawOverlay();
      app.emit("commands");
    },
    stage,
    startTool: (o) => tools.startTool(o),
    menu: (items) => menuAt(items),
    /** Ctrl+J: the selected meshes become one, in place of the active object. */
    async joinSelection() {
      if (!editable() || ctl.selection.length < 2) return;
      const { joinOps } = await import("./edit/objects.js");
      const n = ctl.selection.length;
      const { op, skipped } = guard(() => joinOps(seen(), ctl.selection, ctl.active, ctl.scene)) || {};
      if (!op) return app.toast(t("Select two or more meshes to join them into the active one."), "primary", 4000);
      if (!api.apply(op, t("Join"))) return;
      announce(t("Joined {n} objects", { n }));
      if (skipped) app.toast(t("Modifiers of the joined objects were dropped: {n, plural, one {# object} other {# objects}}.", { n: skipped }), "warning", 5000);
    },
    /** Grid snapping for moves: `fn(point) → point` (the angled-grid engine), or null for the uniform grid. */
    setGridSnap(fn) {
      snapPoint = typeof fn === "function" ? fn : null;
    },
    /** Move snapping: a custom provider, else the grid engine on the active workplane (tolerance: 12 screen pixels). */
    get snapPoint() {
      if (snapPoint) return snapPoint;
      return (p) => {
        const wpp = C.worldPerPixel(api.pane.lens, p, api.pane.h);
        return G.snapPoint({ ...state.grid.spec, size: state.snap.move * Math.max(1, state.grid.spec.subdivisions || 1) }, state.grid.plane, p, 12 * wpp, state.snap.move).point;
      };
    },
    get grid() {
      return state.grid;
    },
    /** The ground (workplane) grid: { type?, size?, subdivisions?, … } of the grid engine, visible, plane }. */
    setGrid(o) {
      const { visible, plane, ...spec } = o;
      state.grid = { spec: { ...state.grid.spec, ...spec }, plane: plane || state.grid.plane, visible: visible ?? state.grid.visible };
      view.render();
      app.emit("commands");
    },
    workplaneFromView() {
      const l = api.pane.lens;
      api.setGrid({ plane: G.planeFromView(l, ctl.selection.length ? cursorAtSelection() : state.cursor) });
      announce(t("Workplane facing the view"));
    },
    workplaneAligned(axes) {
      api.setGrid({ plane: G.alignedPlane(axes, state.cursor) });
    },
    get cursor() {
      return state.cursor;
    },
    setCursor(p) {
      state.cursor = p.slice();
      view.drawOverlay();
    },
    get shading() {
      return state.shading;
    },
    setShading(m) {
      if (info.noGpu && m !== "solid" && m !== "wireframe") return;
      state.shading = ["wireframe", "solid", "material", "rendered"].includes(m) ? m : "solid";
      renderBar();
      view.render();
      emit("shading", state.shading);
      app.emit("commands");
    },
    /** The assistant gave the scene materials or light: a plain gray view would hide them. The person's choice stays. */
    showLook(m) {
      if (state.shading !== "solid" && state.shading !== shown) return;
      if (state.shading === "solid" && shown) return;
      if (state.shading === m || (shown === "rendered" && m === "material")) return;
      api.setShading(m);
      shown = state.shading === m ? m : null;
    },
    get xray() {
      return state.xray;
    },
    toggleXray() {
      state.xray = !state.xray;
      renderBar();
      view.render();
      app.emit("commands");
    },
    get mode() {
      return ctl.mode;
    },
    get edit() {
      return edit;
    },
    /** True when the active object is a mesh that edit mode can change. */
    canEdit() {
      const n = prj.model.nodes[ctl.active];
      return !info.readOnly && n?.type === "mesh" && !n.locked && n.visible !== false;
    },
    async setMode(m) {
      if (m === "object") {
        if (!edit) return true;
        tools.cancel();
        const done = edit;
        edit = null;
        ctl.setMode("object");
        state.elements = done.session?.mode || state.elements;
        done.exit();
        modeChanged(t("Object mode"));
        return true;
      }
      if (m !== "edit" || edit) return m === "edit";
      if (!api.canEdit()) {
        app.toast(t("Select a mesh to edit its points, edges and faces."), "primary", 4000);
        return false;
      }
      const id = ctl.active;
      const { createEditMode } = await import("./edit/mode.js");
      if (edit || destroyed || !active || ctl.active !== id || !api.canEdit()) return !!edit;
      editor ||= createEditMode(api, { elements: state.elements, onChange: onElements, onExit: () => api.setMode("object") });
      if (!editor.enter(id)) {
        app.toast(t("This object has no mesh that can be edited."), "warning", 4000);
        return false;
      }
      ctl.select([id]);
      ctl.setMode("edit");
      edit = editor;
      modeChanged(edit.describe());
      return true;
    },
    async editElements(m) {
      state.elements = m;
      if (!edit && !(await api.setMode("edit"))) return;
      edit.session.setMode(m);
    },
    get pointer() {
      return tools?.pointer || null;
    },
    action(name) {
      if (edit) {
        if (edit.action(name)) return true;
        if (/^(object|add)\.|^select\.(parent|children|next|previous)/.test(name)) return false;
      }
      const fn = ACTIONS[name];
      return fn ? fn() : false;
    },
    setHud(text) {
      hud.textContent = text || "";
      hud.hidden = !text;
      app.status(text || "");
    },
    announce,
    /** Properties ▸ Material in front, for the selected objects or faces. */
    showMaterial() {
      app.dock?.showPanel("world-properties");
      properties.show("material");
      properties.el.querySelector('[data-tab="material"]')?.focus({ preventScroll: true });
    },
    /** The node editor below the viewport, for a material: at a node, or adding one that feeds `input`. */
    async openNodes(materialId, node = null, input = null) {
      materialId ||= selectedMaterial();
      if (!prj.model.materials[materialId]) return app.toast(t("Give the object a material first."), "primary", 3000);
      if (!nodes) {
        const { createMaterialEditor } = await import("./material/editor.js");
        if (nodes || destroyed) return;
        nodes = createMaterialEditor(api, { onClose: closeNodes });
        nodes.splitter = splitter(nodes.el);
        stage.after(nodes.splitter, nodes.el);
        if (state.shading === "solid" || state.shading === "wireframe") api.setShading("material");
      }
      nodes.open(materialId, { node, input });
    },
    closeNodes,
    async bakeMaterial(id = nodes?.material || selectedMaterial()) {
      if (!prj.model.materials[id]) return app.toast(t("Give the object a material first."), "primary", 3000);
      (await import("./material/bake-dialog.js")).openBake(api, id);
    },
    async editTexture(id) {
      (await import("./material/pixel.js")).editTexture(api, id);
    },
    get nodes() {
      return nodes;
    },
    contextMenu(x, y) {
      if (edit) return openContextMenu(app, { kind: "world-edit", x, y, base: edit.menu() });
      const items = ctl.selection.length
        ? ["world.transform.move", "world.transform.rotate", "world.transform.scale", "-", "world.duplicate", "world.duplicateLinked", "world.delete", "-", "world.group", "world.join", "world.parent", "world.clearParent", "-", "world.material.show", "-", "world.hide", "world.toggleLock", "world.rename", "-", "world.edit.toggle", "world.view.frameSelected", "world.view.local", "world.cursorToSelected", "world.origin.geometry"]
        : ["world.addMenu", "-", "world.selectAll", "world.view.frameAll", "world.cursorReset", "world.unhideAll"];
      openContextMenu(app, { kind: "world-viewport", x, y, base: items });
    },
    addMenu(anchor) {
      if (!editable()) return;
      const add = WORLD_MENU_ITEMS.find((m) => m.label === "Add");
      menuAt(add.items.filter((x) => x !== "world.addMenu" && x !== "-"), anchor);
    },
    // edits
    deleteSelection() {
      if (!editable() || !ctl.selection.length) return null;
      const n = ctl.selection.length;
      const res = guard(() => ctl.deleteSelection(t("Delete")));
      if (res) announce(t("Deleted {n, plural, one {# object} other {# objects}}", { n }));
      return res;
    },
    duplicate(linked) {
      if (!editable() || !ctl.selection.length) return null;
      const res = guard(() => ctl.duplicateSelection({ linked, label: linked ? t("Linked duplicate") : t("Duplicate") }));
      // like Blender: the copies follow the pointer until a click
      if (res && app.prefs.worldKeymap !== "simple") tools.startModal("move");
      return res;
    },
    setHidden(ids, hidden) {
      if (!editable()) return null;
      return guard(() => ctl.setHidden(ids, hidden, hidden ? t("Hide") : t("Show")));
    },
    setLocked(ids, locked) {
      if (!editable()) return null;
      const m = prj.model;
      const list = ids.filter((id) => m.nodes[id] && !!m.nodes[id].locked !== locked);
      if (!list.length) return null;
      return api.apply({ op: "batch", ops: list.map((id) => ({ op: "node.update", id, set: { locked } })) }, locked ? t("Lock") : t("Unlock"));
    },
    rename(id, name) {
      if (!editable()) return null;
      return guard(() => ctl.rename(id, name, t("Rename")));
    },
    parentNodes(ids, parentId) {
      if (!editable()) return null;
      const m = prj.model;
      const list = ids.filter((id) => m.nodes[id] && id !== parentId && (m.nodes[id].parent || null) !== (parentId || null));
      if (!list.length) return null;
      return guard(() => ctl.run(T.reparentOps(seen(), list, parentId || null, ctl.scene), parentId ? t("Set parent") : t("Clear parent")));
    },
    applyTransform(what) {
      if (!editable() || !ctl.selection.length) return;
      const { op, skipped } = T.applyTransformOps(prj.model, unmoved(ctl.selection), what);
      if (op) api.apply(op, t("Apply transform"));
      if (skipped.length) app.toast(t("Apply Transform works on meshes without children; {n, plural, one {# object was} other {# objects were}} left as they are.", { n: skipped.length }), "warning", 5000);
    },
    setOrigin(to) {
      if (!editable() || !ctl.selection.length) return;
      const { op, skipped } = T.originOps(prj.model, unmoved(ctl.selection), to, state.cursor);
      if (op) api.apply(op, t("Set origin"));
      if (skipped.some((s) => s.why !== "none")) app.toast(t("Set Origin works on meshes; other objects were left as they are."), "warning", 4000);
    },
    cursorToSelected() {
      if (edit ? !edit.session.empty : ctl.selection.length) api.setCursor(cursorAtSelection());
    },
    addPrimitive(kind) {
      if (!editable()) return null;
      const prim = primDefaults(kind);
      const at = cursorAt();
      return guard(() => ctl.add("mesh", { name: t(PRIM_NAMES[kind] || "Mesh"), prim, mods: [], mats: [] }, { at, label: t("Add {name}", { name: t(PRIM_NAMES[kind] || "Mesh") }) }));
    },
    addLight(kind) {
      if (!editable()) return null;
      const at = cursorAt();
      at[1] += 2;
      const xf = kind === "dir" || kind === "spot" || kind === "area" ? { p: at, r: [-60, 30, 0], s: [1, 1, 1], ro: "YXZ" } : { p: at, r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" };
      return guard(() => ctl.add("light", { name: t("{kind} light", { kind: t(LIGHT_NAMES[kind] || "Light") }), xf, light: lightDefaults(kind) }, { label: t("Add light") }));
    },
    addCamera() {
      if (!editable()) return null;
      const l = C.lensOf(state.cam);
      return guard(() => ctl.add("camera", { ...nodeDefaults("camera"), name: t("Camera"), xf: C.cameraXf(l) }, { label: t("Add camera") }));
    },
    /** Adds an imported model under one group as one undo step; `ops(model, scene, parent)` gives its operations. */
    addImported(ops, name, at = null) {
      if (!editable()) return null;
      const m = prj.model;
      const id = newId(ID_PREFIX.node, new Set(Object.keys(m.nodes)));
      const group = { op: "node.create", id, type: "group", scene: ctl.scene, fields: { name, xf: { p: at || cursorAt(), r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } };
      ctl.run({ op: "batch", ops: [group, ...ops(applyOp(m, group).model, ctl.scene, id)] }, t("Import {name}", { name }));
      ctl.select([id]);
      announce(t("Imported {name}", { name }));
      return id;
    },
    addEmpty() {
      if (!editable()) return null;
      return guard(() => ctl.add("group", { name: t("Empty") }, { at: cursorAt(), label: t("Add empty") }));
    },
    /** Scene panel ▸ Import HDRI: a Radiance .hdr or OpenEXR file becomes the scene's environment image. */
    async importHdri() {
      if (!editable()) return;
      const file = await pickFile(".hdr,.exr,image/vnd.radiance,image/x-exr");
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const exr = /\.exr$/i.test(file.name);
      try {
        const { readHdr } = await import("../engine/world/formats/hdr.js");
        const { readExr } = await import("../engine/world/formats/exr.js");
        const img = exr ? readExr(bytes) : readHdr(bytes);
        const hash = `sha256-${await sha256(bytes)}`;
        const m = prj.model;
        const envId = m.scenes[ctl.scene].env;
        const mediaId = `md${hash.slice(7, 15)}`;
        const ops = [];
        if (!m.media[mediaId]) ops.push({ op: "media.create", id: mediaId, fields: { mime: exr ? "image/x-exr" : "image/vnd.radiance", name: file.name, size: bytes.length, hash, w: img.width, h: img.height, bytes } });
        if (envId) ops.push({ op: "env.update", id: envId, set: { type: "hdri", media: mediaId } });
        else {
          const eid = `e${hash.slice(7, 15)}`;
          ops.push({ op: "env.create", id: eid, fields: { name: file.name, type: "hdri", media: mediaId, intensity: 1, rot: 0, bg: "env", blur: 0 } }, { op: "scene.update", id: ctl.scene, set: { env: eid } });
        }
        if (api.apply({ op: "batch", ops }, t("Import HDRI"))) announce(t("Environment image imported"));
      } catch (err) {
        app.toast(t("“{name}” could not be read as an HDRI: {message}", { name: file.name, message: err.message }), "danger", 6000);
      }
    },
    describe() {
      if (edit) return edit.describe();
      const m = seen();
      const s = summarize(m);
      const scene = m.scenes[ctl.scene];
      const sel = ctl.selection;
      const head = t("{scene}: {n, plural, one {# object} other {# objects}}, {lights, plural, one {# light} other {# lights}}, {cameras, plural, one {# camera} other {# cameras}}.", { scene: scene?.name || t("Scene"), n: s.nodes, lights: s.lights, cameras: s.cameras });
      if (!sel.length) return `${head} ${t("Nothing selected.")}`;
      if (sel.length === 1) return `${head} ${describeNode(m, sel[0])}.`;
      return `${head} ${t("{n} objects selected; active: {name}.", { n: sel.length, name: describeNode(m, ctl.active) })}`;
    },
    statusText() {
      const m = prj.model;
      const st = view.stats();
      const s = summarize(m);
      const be = st?.backend?.backend === "webgpu" ? "WebGPU" : st?.backend?.backend === "webgl2" ? "WebGL 2" : info.noGpu ? t("Software preview") : "…";
      const parts = [t("{n, plural, one {# object} other {# objects}}", { n: s.nodes })];
      if (st) parts.push(t("{n} triangles", { n: Number(st.triangles || 0).toLocaleString() }));
      if (edit) parts[0] = edit.statusText();
      else if (ctl.selection.length) parts.push(t("{n} selected", { n: ctl.selection.length }));
      parts.push(be);
      return parts.join(" · ");
    },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return () => listeners.get(ev)?.delete(fn);
    },
    activate() {
      active = true;
      publishPanels();
      animation.changed();
      renderBar();
      render();
      panels(true);
      describeEl.textContent = api.describe();
      updateStatus();
    },
    deactivate() {
      active = false;
      animation.pause();
      tools?.cancel();
      app.statusItems?.delete("world-stats");
      app.emit("statusitems");
    },
    destroy() {
      destroyed = true;
      nodes?.destroy();
      cancelAnimationFrame(anim);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onTab, true);
      tools?.cancel();
      animation.destroy();
      offChange();
      offLayout?.();
      offPrefs?.();
      view.destroy();
    },
  };

  let statusTimer = 0;
  function updateStatus() {
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      if (!active || destroyed) return;
      app.statusItems ||= new Map();
      app.statusItems.set("world-stats", { parts: [{ icon: "box" }, { text: ` ${api.statusText()}` }], tooltip: t("Scene statistics"), side: "left", studios: ["world"], priority: 10 });
      app.emit("statusitems");
    }, 120);
  }

  /** Moving something that a path or a look-at target holds changes nothing: say why. */
  function announceBound(op) {
    if (/"xf/.test(JSON.stringify(op))) app.toast(t("The path or the look-at target of this object decides its position or rotation. Change them under Object ▸ Relations."), "primary", 5000);
  }
  /** Objects whose keys would no longer fit after their transform is baked into the mesh stay as they are. */
  function unmoved(ids) {
    const free = ids.filter((id) => !prj.model.nodes[id]?.track && !Object.keys(prj.model.nodes[id]?.anim || {}).some((p) => p.startsWith("xf.")));
    if (free.length < ids.length) app.toast(t("Animated objects were left as they are."), "warning", 4000);
    return free;
  }

  tools = createTools(api, stage);
  animation = createAnimation(api, {
    state,
    strip,
    showing: () => app.customize?.baseWorkspace?.("world") === "Animation",
    /** The playhead moved: "play" draws only, "scrub" also the fields, "rest" everything. */
    moved(how) {
      preview = null;
      view.render();
      if (how === "rest") panels(), (describeEl.textContent = api.describe());
      else if (how === "scrub") properties.render(false);
    },
  });
  const outliner = createOutliner(api);
  const properties = createProperties(api);
  const scenePanel = createScenePanel(api);
  const assets = createAssetsPanel(api);
  function publishPanels() {
    setPanelSlot(app, "world-outliner", { el: outliner.el, show: () => outliner.render(true) });
    setPanelSlot(app, "world-properties", { el: properties.el, show: () => properties.render(true) });
    setPanelSlot(app, "world-scene", { el: scenePanel.el, show: () => scenePanel.render(true) });
    setPanelSlot(app, "world-assets", { el: assets.el, show: () => assets.render() });
  }
  hud.hidden = true;
  renderBar();
  return api;
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, style: { display: "none" } });
    input.addEventListener("change", () => {
      resolve(input.files?.[0] || null);
      input.remove();
    });
    input.addEventListener("cancel", () => {
      resolve(null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}
