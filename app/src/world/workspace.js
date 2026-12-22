// World Studio workspace: the viewport (world/view.js) of one open World document with its toolbar, input
// (world/tools.js), keymaps (world/keymap.js), the controller (world/controller.js) and the Outliner, Properties,
// Scene and Assets panels (world/panels/). One instance per open World document, created by world/host.js; it is
// `app.worldUI` while its document is active.
//
//   mountWorld(host, doc, app) → ws
// The instance is the API for commands (commands/world.js), the tools, the panels and, later, the assistant and
// collaboration:
//   model() / scene / setScene(id)            the World model (immutable, engine/world/) and the scene shown
//   run(op, label) / apply(op, label)         one operation (engine/world/ops.js) as one undo step (apply shows a
//                                             notice instead of throwing) / preview(op | null) without recording it
//   selection / active / select(ids, o) / clear() / controller
//   camera / setCamera(cam) / lens(size) / cameraView / lookThrough(id) / frameAll() / frameSelected() / view
//   tool / setTool(id) / space / setSpace(s) / pivot / setPivot(p) / snap / setSnap(o) / setGridSnap(fn) / cursor
//   shading / setShading(m) / xray / toggleXray() / action(name) (keymap and command actions)
//   addPrimitive(kind) / addLight(kind) / addCamera() / addEmpty() / importHdri()
//   describe() → the screen reader summary of the scene and the selection / statusText()
//   on(event, fn) → off   "selection", "change", "camera", "tool", "shading"
//   readOnly / activate() / deactivate() / destroy()
// Invariants: every model change is ONE undo step through the document history (replayed through the operation's
// inverse, controller.js ▸ opStep); camera, selection, tools, the cursor and previews are view state, never saved.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { setPanelSlot } from "../ui/panels/slots.js";
import { openContextMenu } from "../ui/context-menu/service.js";
import { OfficeProject } from "../core/office.js";
import { loadModel, storeModel } from "../engine/world/format.js";
import { apply as applyOp } from "../engine/world/ops.js";
import { worldMatrix, summarize } from "../engine/world/tree.js";
import { primDefaults, lightDefaults, nodeDefaults } from "../engine/world/schema.js";
import { newId, ID_PREFIX } from "../engine/world/ids.js";
import { sha256 } from "../engine/world/mesh-body.js";
import { createController } from "./controller.js";
import { createView } from "./view.js";
import { createTools } from "./tools.js";
import { resolveKey } from "./keymap.js";
import * as C from "./camera.js";
import * as T from "./transform.js";
import * as G from "./grid.js";
import { boundsOf, sceneBounds, faceCount } from "./geometry.js";
import { createOutliner, NODE_TYPES } from "./panels/outliner.js";
import { createProperties, PRIM_NAMES, LIGHT_NAMES } from "./panels/properties.js";
import { createScenePanel } from "./panels/scene.js";
import { createAssetsPanel } from "./panels/assets.js";
import { isWorldFile } from "../engine/world/formats/index.js";
import { WORLD_MENUS } from "../studios/world.js";

const PANELS = ["world-outliner", "world-properties", "world-scene", "world-assets"];
export const clearWorldPanels = (app) => PANELS.forEach((id) => setPanelSlot(app, id, null));
const reducedMotion = () => document.documentElement.classList.contains("of-reduce-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmt = (v) => (Math.round(v * 100) / 100).toString();

/**
 * Reads the World model of a document once (older schemas migrate; a newer or invalid model opens read-only) and makes
 * saving canonical. Returns the load result ({ readOnly, newer, errors, notes }).
 */
export function ensureWorld(prj) {
  if (prj.worldInfo && !prj.model?._raw) return prj.worldInfo;
  const res = loadModel(prj.model);
  prj.model = res.model;
  prj.worldInfo = { readOnly: res.readOnly, newer: res.newer, errors: res.errors, notes: res.notes };
  prj.manifest = function manifest() {
    const live = this.model;
    this.model = storeModel(live);
    try {
      return OfficeProject.prototype.manifest.call(this);
    } finally {
      this.model = live;
    }
  };
  return prj.worldInfo;
}

export function mountWorld(host, doc, app) {
  const prj = doc.office;
  const info = ensureWorld(prj);
  const state = (prj.view.world ||= { cam: null, shading: "solid", tool: "select", cursor: [0, 0, 0], space: "global", pivot: "median", snap: { ...T.SNAP_DEFAULTS }, xray: false, cameraView: false });
  state.grid ||= { spec: { ...G.WORLD_GRID }, plane: G.GROUND, visible: true };
  const listeners = new Map();
  const emit = (ev, d) => listeners.get(ev)?.forEach((fn) => fn(d));
  let active = false;
  let destroyed = false;
  let preview = null; // a model shown instead of the document's while a tool drags
  let snapPoint = null; // grid snapping provider (T.gridSnapper by default; the angled-grid engine replaces it)
  let anim = 0;

  // ------------------------------------------------------------------------------------------- controller
  const ctl = createController({
    model: () => prj.model,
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
          bytes: 256,
        }),
      );
    },
  });

  // ------------------------------------------------------------------------------------------- DOM
  const banner = info.readOnly
    ? h("div.of-world__banner", { role: "status" }, h("sl-icon", { name: "lock" }), info.newer ? t("This scene was saved by a newer version of OpenFini and opens read-only.") : t("This scene has problems and opens read-only. Help ▸ Doctor lists them."))
    : null;
  const hud = h("div.of-world__hud", { "aria-hidden": "true" });
  const describeEl = h("div.of-sr-only", { id: `of-world-desc-${doc.id || Math.random().toString(36).slice(2)}` });
  const live = h("div.of-sr-only", { "aria-live": "polite", role: "status" });
  const stage = h("div.of-world__stage", { tabIndex: 0, role: "application", "aria-roledescription": t("3D viewport"), "aria-label": t("3D viewport"), "aria-describedby": describeEl.id }, hud);
  const bar = h("div.of-world__bar", { role: "toolbar", "aria-label": t("Viewport tools") });
  const root = h("div.of-world", banner, bar, stage, describeEl, live);
  host.replaceChildren(root);

  const view = createView(stage, {
    model: () => preview || prj.model,
    scene: () => ctl.scene,
    grid: () => state.grid,
    lens: (size) => api.lens(size),
    cameraView: () => api.cameraView,
    shading: () => state.shading,
    xray: () => state.xray,
    overlay: (ctx, size) => tools?.paint(ctx, size),
    preference: app.prefs.worldRenderer || "auto",
    onReady: (v) => {
      v.setBadge("");
      updateStatus();
    },
    onEvaluated: () => {
      if (active) properties.render(true);
      updateStatus();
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
  function onSelection() {
    view.drawOverlay();
    panels();
    if (active) outliner.revealSelection();
    describeEl.textContent = api.describe();
    const n = ctl.selection.length;
    const m = prj.model;
    announce(n === 1 ? describeNode(m, ctl.selection[0]) : n ? t("{n} objects selected", { n }) : t("Nothing selected"));
    app.emit("commands");
    updateStatus();
  }

  const offChange = prj.on("change", () => {
    preview = null;
    ctl.prune();
    render();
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
  function renderBar() {
    const ro = info.readOnly;
    const tool = (id, icon, label, key) => iconBtn(icon, `${label} (${key})`, state.tool === id, () => api.setTool(id), { disabled: ro && id !== "select" });
    const shade = (id, icon, label) => iconBtn(icon, label, state.shading === id, () => api.setShading(id), { disabled: info.noGpu && id !== "solid" && id !== "wireframe" });
    const simple = app.prefs.worldKeymap === "simple";
    const pivot = h(
      "select.of-world__select",
      { "aria-label": t("Pivot point"), title: t("Pivot point"), disabled: ro, onchange: (e) => api.setPivot(e.target.value) },
      ...[
        ["median", t("Median point")],
        ["individual", t("Individual origins")],
        ["active", t("Active object")],
        ["cursor", t("3D cursor")],
        ["bounds", t("Bounding box center")],
      ].map(([v, l]) => h("option", { value: v, selected: state.pivot === v }, l)),
    );
    const step = h("input.of-world__step", { type: "number", min: "0.001", step: "0.05", value: String(state.snap.move), "aria-label": t("Snap increment (meters)"), title: t("Snap increment (meters)"), disabled: ro, onchange: (e) => Number(e.target.value) > 0 && api.setSnap({ move: Number(e.target.value) }) });
    step.addEventListener("keydown", (e) => e.stopPropagation());
    bar.replaceChildren(
      h("div.of-world__group", { role: "group", "aria-label": t("Tools") }, tool("select", "cursor", t("Select"), simple ? "Q" : "B"), tool("move", "crosshair", t("Move"), simple ? "W" : "G"), tool("rotate", "arrow-repeat", t("Rotate"), simple ? "E" : "R"), tool("scale", "arrows-expand", t("Scale"), simple ? "R" : "S")),
      h(
        "div.of-world__group",
        { role: "group", "aria-label": t("Transform options") },
        h("button.of-world__btn.is-text", { type: "button", title: t("Transform orientation"), "aria-label": t("Transform orientation: {space}", { space: state.space === "local" ? t("Local") : t("Global") }), disabled: ro, onclick: () => api.setSpace(state.space === "local" ? "global" : "local") }, state.space === "local" ? t("Local") : t("Global")),
        pivot,
        iconBtn("magnet", t("Snap (Ctrl inverts while dragging)"), state.snap.on, () => api.setSnap({ on: !state.snap.on }), { disabled: ro }),
        step,
      ),
      h("div.of-world__spacer"),
      h("div.of-world__group", { role: "group", "aria-label": t("Shading") }, shade("wireframe", "globe2", t("Wireframe")), shade("solid", "circle", t("Solid")), shade("material", "circle-half", t("Material preview")), shade("rendered", "sun", t("Rendered")), iconBtn("transparency", t("X-ray (Alt+Z)"), state.xray, () => api.toggleXray())),
      h("div.of-world__group", { role: "group", "aria-label": t("View") }, iconBtn("camera-reels", t("Camera view (Numpad 0)"), api.cameraView, () => api.action("view.camera"), { disabled: info.noGpu }), iconBtn("aspect-ratio", t("Frame all (Home)"), null, () => api.frameAll()), iconBtn("plus-square", t("Add (Shift+A)"), null, (e) => api.addMenu(e.currentTarget), { disabled: ro })),
    );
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
    const action = resolveKey(app.prefs.worldKeymap === "simple" ? "simple" : "blender", { key: e.key, code: e.code, shift: e.shiftKey, mod, alt: e.altKey });
    if (!action) return;
    // Tab at the ends of the outliner order lets the focus leave the viewport
    if ((action === "select.next" || action === "select.previous") && !ctl.cycle(action === "select.next" ? 1 : -1)) return;
    e.preventDefault();
    e.stopPropagation();
    if (action !== "select.next" && action !== "select.previous") api.action(action);
  }

  // ------------------------------------------------------------------------------------------- dropped model files
  stage.addEventListener("dragover", (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault();
  });
  stage.addEventListener("drop", (e) => {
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
    if ((name === "Render" || name === "Animation") && !api.cameraView && prj.model.scenes[ctl.scene]?.camera) api.toggleCameraView();
  });

  // ------------------------------------------------------------------------------------------- camera
  function setCam(next, { animate = false } = {}) {
    cancelAnimationFrame(anim);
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
    const cid = prj.model.scenes[ctl.scene]?.camera;
    const b = sceneBounds(prj.model, ctl.scene);
    if (cid && prj.model.nodes[cid]) state.cam = C.camFromLens(C.lensFromMatrix(worldMatrix(prj.model, cid), prj.model.nodes[cid].cam), b);
    else state.cam = C.frame(C.defaultCamera(), b, 1.6);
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
  const cursorAt = () => state.cursor.slice();
  const cursorAtSelection = () => {
    const pts = ctl.selection.map((id) => worldMatrix(prj.model, id)).map((m) => [m[12], m[13], m[14]]);
    return pts.reduce((s, p) => s.map((v, i) => v + p[i] / pts.length), [0, 0, 0]);
  };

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
    "object.rename": () => ctl.active && outliner.rename(ctl.active),
    "object.applyMenu": () => menuAt(["world.apply.location", "world.apply.rotation", "world.apply.scale", "world.apply.all"]),
    "add.menu": () => api.addMenu(),
    "pivot.menu": () => menuAt(["world.pivot.median", "world.pivot.individual", "world.pivot.active", "world.pivot.cursor", "world.pivot.bounds"]),
    "shading.menu": () => menuAt(["world.shading.wireframe", "world.shading.solid", "world.shading.material", "world.shading.rendered", "-", "world.shading.xray"]),
    "shading.xray": () => api.toggleXray(),
    "view.menu": () => menuAt(["world.view.front", "world.view.back", "world.view.right", "world.view.left", "world.view.top", "world.view.bottom", "-", "world.view.camera", "world.view.frameAll", "world.view.frameSelected"]),
    "view.front": () => setCam(C.viewPreset(state.cam, "front"), { animate: true }),
    "view.back": () => setCam(C.viewPreset(state.cam, "back"), { animate: true }),
    "view.right": () => setCam(C.viewPreset(state.cam, "right"), { animate: true }),
    "view.left": () => setCam(C.viewPreset(state.cam, "left"), { animate: true }),
    "view.top": () => setCam(C.viewPreset(state.cam, "top"), { animate: true }),
    "view.bottom": () => setCam(C.viewPreset(state.cam, "bottom"), { animate: true }),
    "view.opposite": () => setCam(C.opposite(state.cam), { animate: true }),
    "view.ortho": () => setCam({ ...state.cam, ortho: !state.cam.ortho, auto: false }),
    "view.camera": () => api.toggleCameraView(),
    "view.alignCamera": () => api.alignCamera(),
    "view.fly": () => tools.startFly(),
    "view.frameAll": () => api.frameAll(),
    "view.frameSelected": () => api.frameSelected(),
    "view.orbitLeft": () => setCam(C.orbit(state.cam, -15, 0)),
    "view.orbitRight": () => setCam(C.orbit(state.cam, 15, 0)),
    "view.orbitUp": () => setCam(C.orbit(state.cam, 0, 15)),
    "view.orbitDown": () => setCam(C.orbit(state.cam, 0, -15)),
    "view.panLeft": () => setCam(C.pan(state.cam, 40, 0, view.size.h)),
    "view.panRight": () => setCam(C.pan(state.cam, -40, 0, view.size.h)),
    "view.panUp": () => setCam(C.pan(state.cam, 0, 40, view.size.h)),
    "view.panDown": () => setCam(C.pan(state.cam, 0, -40, view.size.h)),
    "view.zoomIn": () => setCam(C.zoom(state.cam, -1)),
    "view.zoomOut": () => setCam(C.zoom(state.cam, 1)),
    "mode.edit": () => api.setMode("edit"),
    "snap.toggle": () => api.setSnap({ on: !state.snap.on }),
    "cursor.reset": () => api.setCursor([0, 0, 0]),
  };

  function menuAt(items, anchor) {
    const r = (anchor || stage).getBoundingClientRect();
    const p = tools?.pointer;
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
    model: () => preview || prj.model,
    get scene() {
      return ctl.scene;
    },
    setScene(id) {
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
    apply(op, label) {
      if (!op) {
        if (preview) api.preview(null);
        return null;
      }
      if (info.readOnly) return null;
      const res = guard(() => ctl.run(op, label));
      if (!res && preview) api.preview(null);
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
        const res = applyOp(prj.model, op);
        preview = res.model;
        view.render();
        return res;
      } catch {
        return null;
      }
    },
    // camera
    get camera() {
      return state.cam;
    },
    setCamera: (cam) => setCam(cam),
    get cameraView() {
      return !!state.cameraView && !!prj.model.scenes[ctl.scene]?.camera && !!prj.model.nodes[prj.model.scenes[ctl.scene].camera];
    },
    lens(size = view.size) {
      const m = api.model();
      if (api.cameraView) {
        const id = m.scenes[ctl.scene].camera;
        return C.lensFromMatrix(worldMatrix(m, id), m.nodes[id].cam);
      }
      return C.lensOf(state.cam);
    },
    toggleCameraView() {
      if (info.noGpu) return;
      if (!prj.model.scenes[ctl.scene]?.camera) return app.toast(t("The scene has no active camera. Select a camera and choose Make Active Camera in its properties."), "warning", 5000);
      state.cameraView = !state.cameraView;
      renderBar();
      view.render();
      announce(state.cameraView ? t("Camera view") : t("Editor view"));
    },
    lookThrough(id) {
      const m = prj.model;
      if (m.scenes[ctl.scene]?.camera !== id && editable()) api.apply({ op: "scene.update", id: ctl.scene, set: { camera: id } }, t("Active camera"));
      state.cameraView = true;
      renderBar();
      view.render();
    },
    /** Moves the active scene camera to the editor view (Ctrl+Alt+Numpad 0). */
    alignCamera() {
      const m = prj.model;
      const id = m.scenes[ctl.scene]?.camera;
      if (!id || !editable()) return;
      const n = m.nodes[id];
      const W = C.cameraXf(C.lensOf(state.cam), n.xf?.ro || "XYZ");
      const P = n.parent ? worldMatrix(m, n.parent) : null;
      const xf = P ? T.keepWorldXf({ ...m, nodes: { ...m.nodes, [id]: { ...n, parent: null, xf: W } } }, id, n.parent) : W;
      api.apply({ op: "node.update", id, set: { xf }, unset: ["xf.q"] }, t("Align camera to view"));
      state.cameraView = true;
      renderBar();
    },
    frameAll() {
      const b = sceneBounds(prj.model, ctl.scene);
      setCam(C.frame(state.cam, b || [[-1, -1, -1], [1, 1, 1]], view.size.w / view.size.h), { animate: true });
    },
    frameSelected() {
      if (!ctl.selection.length) return api.frameAll();
      setCam(C.frame(state.cam, boundsOf(prj.model, ctl.selection), view.size.w / view.size.h), { animate: true });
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
      state.space = s === "local" ? "local" : "global";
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
      renderBar();
      app.emit("commands");
    },
    /** Grid snapping for moves: `fn(point) → point` (the angled-grid engine), or null for the uniform grid. */
    setGridSnap(fn) {
      snapPoint = typeof fn === "function" ? fn : null;
    },
    /** Move snapping: a custom provider, else the grid engine on the active workplane (tolerance: 12 screen pixels). */
    get snapPoint() {
      if (snapPoint) return snapPoint;
      return (p) => {
        const wpp = C.worldPerPixel(api.lens(view.size), p, view.size.h);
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
      const l = api.lens(view.size);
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
    setMode(m) {
      if (!ctl.setMode(m)) app.toast(t("Edit mode comes with a later World Studio preview. Object mode edits whole objects."), "primary", 4000);
    },
    action(name) {
      const fn = ACTIONS[name];
      return fn ? fn() : false;
    },
    setHud(text) {
      hud.textContent = text || "";
      hud.hidden = !text;
      app.status(text || "");
    },
    announce,
    contextMenu(x, y) {
      const items = ctl.selection.length
        ? ["world.transform.move", "world.transform.rotate", "world.transform.scale", "-", "world.duplicate", "world.duplicateLinked", "world.delete", "-", "world.group", "world.parent", "world.clearParent", "-", "world.hide", "world.toggleLock", "world.rename", "-", "world.view.frameSelected", "world.cursorToSelected", "world.origin.geometry"]
        : ["world.addMenu", "-", "world.selectAll", "world.view.frameAll", "world.cursorReset", "world.unhideAll"];
      openContextMenu(app, { kind: "world-viewport", x, y, base: items });
    },
    addMenu(anchor) {
      if (!editable()) return;
      const add = WORLD_MENUS.find((m) => m.label === "Add");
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
      return guard(() => ctl.run(T.reparentOps(m, list, parentId || null, ctl.scene), parentId ? t("Set parent") : t("Clear parent")));
    },
    applyTransform(what) {
      if (!editable() || !ctl.selection.length) return;
      const { op, skipped } = T.applyTransformOps(prj.model, ctl.selection, what);
      if (op) api.apply(op, t("Apply transform"));
      if (skipped.length) app.toast(t("Apply Transform works on meshes without children; {n, plural, one {# object was} other {# objects were}} left as they are.", { n: skipped.length }), "warning", 5000);
    },
    setOrigin(to) {
      if (!editable() || !ctl.selection.length) return;
      const { op, skipped } = T.originOps(prj.model, ctl.selection, to, state.cursor);
      if (op) api.apply(op, t("Set origin"));
      if (skipped.some((s) => s.why !== "none")) app.toast(t("Set Origin works on meshes; other objects were left as they are."), "warning", 4000);
    },
    cursorToSelected() {
      if (ctl.selection.length) api.setCursor(cursorAtSelection());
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
      const m = prj.model;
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
      if (ctl.selection.length) parts.push(t("{n} selected", { n: ctl.selection.length }));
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
      renderBar();
      render();
      panels(true);
      describeEl.textContent = api.describe();
      updateStatus();
    },
    deactivate() {
      active = false;
      tools?.cancel();
      app.statusItems?.delete("world-stats");
      app.emit("statusitems");
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(anim);
      tools?.cancel();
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

  tools = createTools(api, stage);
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
