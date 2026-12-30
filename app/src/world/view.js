// The World Studio viewport: the GPU canvas (world/render/viewport.js, three.js loaded on demand), the 2D overlay
// canvas on top (selection outlines, light and camera glyphs, the 3D cursor, gizmos and the box selection, drawn by
// the tools through `overlay`), shading modes, and the read-only software preview when the device has neither WebGPU
// nor WebGL 2 (engine/world/raster.js). One instance per workspace (world/workspace.js).
//
//   createView(host, { model(), scene(), grid(), panes(size), shading(), xray(), faceOrientation(), moving(), isolated(id),
//                      overlay(ctx, size), preference, onReady, onSynced, onProblems, onEvaluated, onError,
//                      wanted() (the chosen renderer now), onStartFailed(error), onRestart(), onUseWebGL(), onNote(text) }) → view
//     view.size                    { w, h } of the whole viewport in CSS pixels; `panes(size)` of the workspace splits it
//                                  into one or four views: [{ x, y, w, h, lens, cameraView }]
// When the renderer fails, at the start or later, the view first helps itself: a new renderer of the same kind, then
// WebGL 2 instead of WebGPU for this session, and with little graphics memory a coarser picture. Only then it asks
// (`fail`). `onNote` gets a sentence for the person when one of these steps changed something they can notice.
//     view.ready / view.mode       "gpu" | "software" (no WebGPU and no WebGL 2) | "loading" | "error" (the renderer did
//                                  not start; the viewport says so and offers another try, the document stays editable)
//     view.restart(preference)     starts the renderer again on a new canvas
//     view.render()                renders the model (a new revision, a camera change: call it, frames are coalesced)
//     view.drawOverlay()           redraws only the overlay (hover, marquee, gizmo state)
//     view.pick(sx, sy, pane) → { id, point, distance } | null   the object under a point of a pane (raycast on the real
//                                  geometry)
//     view.setEdit(edit | null) / view.editMoved(positions, mesh) / view.editSelected()   edit mode: the mesh being edited
//                                  stands for the stored one, with its cage (render/cage.js); edit = { ids, matrix, mesh,
//                                  data, tris, selection(), through() }
//     view.stats() → { triangles, objects, gpuBytes, backend } | null
//     view.warnings(node)          notes of the modifier evaluation (world/evaluate.js)
//     view.materialProblems(id)    what a material could not show: [{ node, socket?, code, message }]
//     view.bake(options) → Promise   maps of a material as a tile, on the GPU (render/bake.js) | null
//     view.picture({ model, scene, camera, width, height }) → Promise<{ width, height, data } | null>   as it renders
//     view.capture(o) → Promise    a still from the editor camera (world/render/capture.js)
//     view.destroy()
// Shading: "wireframe", "solid", "material" (studio lighting, no scene lights), "rendered"; x-ray draws solid or
// wireframe see-through. Shading is view state: the model is never changed for it.
import { h } from "../core/util.js";
import { t, tm } from "../i18n/index.js";
import * as G from "./grid.js";
import { bakePlan } from "../engine/world/material/bake.js";
import { stackRunner } from "./material/images.js";
import { createEvaluator } from "./evaluate.js";
import { within } from "./render/backend.js";
import { activity } from "../core/activity.js";

const START_LIMIT = 15000; // ms; a start takes well under a second, or a few on a slow device
const FRAME_LIMIT = 45000; // ms for one frame, with all the shaders of a new scene
const CALM = 60000; // ms without a fault until the automatic steps are available again
const TAA_SETTLE = 24; // frames rendered after a change so temporal anti-aliasing converges

export function createView(host, o) {
  let gl = h("canvas.of-world__gl", { "aria-hidden": "true" });
  const ov = h("canvas.of-world__overlay", { "aria-hidden": "true" });
  const badge = h("div.of-world__badge", { hidden: true });
  host.append(gl, ov, badge);
  const size = { w: 1, h: 1, dpr: 1 };
  let vp = null;
  let THREE = null;
  let cams = []; // per pane: { persp, ortho }
  let frames = 0;
  let raf = 0;
  let destroyed = false;
  let attempt = 0;
  let failure = null;
  let worked = false; // a renderer has drawn here before
  let helped = []; // automatic steps since the last calm time: "again", "webgl2"
  let faultAt = -Infinity;
  let faults = 0; // frames in a row that failed
  let coarse = 0; // the picture at 1, 1/2, 1/4 of its resolution
  let began = 0; // when the frame being drawn began
  let overrides = null;
  let lastShading = null;
  let lastModel = null;
  let lastScene = null;
  let rendering = false;
  let serial = 0; // counts the renderers, so a late frame of an old one changes nothing
  let hiddenCutters = new Set();
  const stale = new Set();
  const evaluator = createEvaluator({
    run: stackRunner(o.model),
    onReady(id) {
      if (destroyed) return;
      stale.add(id);
      rasterKey = null;
      render();
      o.onEvaluated?.(id);
    },
  });
  const view = { warnings: evaluator.warnings, hiddenCutters: () => hiddenCutters, size, mode: "loading", render, drawOverlay, setEdit, editMoved, editSelected, pick, materialProblems: (id) => vp?.problems()[id] || [], stats, bake, picture, capture, destroy, setBadge, restart: start };

  // the way to the first picture and every longer wait after it, for the status bar
  let work = null;
  function busy(label, more = {}) {
    if (!label) return void (work = work?.end());
    if (work) work.update({ label, ...more });
    else work = activity.begin({ label, ...more });
  }

  function setBadge(text) {
    badge.textContent = text || "";
    badge.hidden = !text;
  }

  // ------------------------------------------------------------------------------------------- sizing
  const ro = new ResizeObserver(() => resize());
  ro.observe(host);
  function resize() {
    const r = host.getBoundingClientRect();
    size.w = Math.max(1, Math.round(r.width));
    size.h = Math.max(1, Math.round(r.height));
    size.dpr = Math.min(2, window.devicePixelRatio || 1);
    ov.width = Math.round(size.w * size.dpr);
    ov.height = Math.round(size.h * size.dpr);
    vp?.resize(size.w, size.h, size.dpr / 2 ** coarse);
    if (view.mode === "software") gl.width = gl.height = 0;
    render();
  }

  // ------------------------------------------------------------------------------------------- start
  start(o.preference || "auto");

  async function start(preference) {
    const mine = ++attempt;
    const current = () => mine === attempt && !destroyed;
    if (mine > 1) reset();
    view.mode = "loading";
    busy(t("Starting the 3D view…"));
    try {
      const { createViewport } = await import("./render/viewport.js");
      const { loadThree } = await import("./render/three.js");
      THREE = await loadThree();
      if (!current()) return;
      const made = createViewport({ canvas: gl, preference, geometry: evaluator.resolve, live: evaluator.live, onChange: () => (tellProblems(), render()), onRestored: () => ((gl.style.visibility = ""), dropCage(), render()), onCompile: () => busy(t("Preparing the materials…")), onLost: () => current() && lost(), onTrouble: (e) => current() && trouble(e), onFailed: (err) => current() && help(err, preference) });
      running = preference;
      // an answer after the limit still counts, unless another try has started
      made.then((late) => (current() ? view.mode === "error" && use(late) : late.dispose())).catch(() => {});
      const next = await within(made, START_LIMIT);
      if (current()) use(next);
    } catch (err) {
      if (!current()) return;
      if (err?.code !== "no-gpu") return help(err, preference);
      view.mode = "software";
      busy(null);
      gl.hidden = true;
      view.error = err;
      o.onError?.(err);
      resize();
    }
  }

  let running = "auto"; // the preference of the renderer in use
  const wanted = () => o.wanted?.() || o.preference || "auto"; // what the person chose

  /** Takes the next automatic step after a failure, or asks. */
  function help(err, preference) {
    const now = performance.now();
    if (now - faultAt > CALM) helped = [];
    faultAt = now;
    faults = 0;
    if (!helped.includes("again") && !["timeout", "webgpu"].includes(err?.code)) {
      console.warn("World Studio, starting the renderer again:", err?.message || err);
      helped.push("again");
      o.onRestart?.();
      return void start(preference);
    }
    if (preference !== "webgl2" && !helped.includes("webgl2")) {
      console.warn("World Studio, going on with WebGL 2:", err?.message || err);
      helped.push("again", "webgl2");
      o.onRestart?.();
      return void start("webgl2").then(() => view.mode === "gpu" && err?.code !== "webgpu" && o.onNote?.(t("The 3D view had a problem and goes on in the compatible graphics mode. Your scene is unchanged.")));
    }
    fail(err, preference);
  }

  /** The device was lost and comes back by itself (backend.js). A second time soon after: less work for it. */
  function lost() {
    if (performance.now() - faultAt < CALM) coarser();
    faultAt = performance.now();
    gl.style.visibility = "hidden"; // browsers show a lost canvas white
  }

  let refused = false;
  function trouble(e) {
    if (e.kind === "memory") return coarser();
    if (refused) return;
    refused = true;
    o.onNote?.(t("A part of the scene could not be drawn. Your scene is unchanged."), running === "webgl2" ? null : { label: t("Use WebGL 2"), run: () => (o.onUseWebGL?.(), start("webgl2")) });
  }

  function coarser() {
    if (coarse >= 2) return;
    const told = coarse++ > 0;
    vp?.resize(size.w, size.h, size.dpr / 2 ** coarse);
    render();
    if (!told) o.onNote?.(t("The graphics card is at its limit, so the 3D view is drawn less sharp. Renders keep their full quality."));
  }

  function use(next) {
    failure?.remove();
    failure = null;
    worked = true;
    vp = next;
    // the grid and axes of the render core ignore depth, the grid type and the workplane; this view draws its own
    vp.overlay.scene.visible = false;
    overrides = {
      solid: new THREE.MeshStandardNodeMaterial({ color: 0xbdbdc2, roughness: 0.75, metalness: 0, side: THREE.DoubleSide }),
      wire: new THREE.MeshBasicNodeMaterial({ color: 0xd0d0d8, wireframe: true }),
      xray: new THREE.MeshStandardNodeMaterial({ color: 0xbdbdc2, roughness: 0.8, transparent: true, opacity: 0.35, depthWrite: false }),
      xrayWire: new THREE.MeshBasicNodeMaterial({ color: 0xd0d0d8, wireframe: true, transparent: true, opacity: 0.5, depthTest: false }),
    };
    // front faces blue, back faces red (View ▸ Overlays ▸ Face Orientation)
    overrides.orientation = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    overrides.orientation.colorNode = THREE.TSL.select(THREE.TSL.frontFacing, THREE.TSL.color(0x4a7dff), THREE.TSL.color(0xe5484d));
    makeSolidLights();
    view.mode = "gpu";
    resize();
    o.onReady?.(view);
  }

  /** Releases what belongs to a renderer and takes a new canvas: the old one may be bound to a dead context. */
  function reset() {
    failure?.remove();
    failure = null;
    release();
    rendering = false; // a frame of a dead renderer may never finish
    serial++;
    refused = false;
    grids.length = 0;
    cams = [];
    lastModel = lastScene = lastShading = null;
    const fresh = h("canvas.of-world__gl", { "aria-hidden": "true" });
    gl.replaceWith(fresh);
    gl = fresh;
  }

  /** The renderer did not start or could not come back. The document is untouched and the panels keep working. */
  function fail(err, preference) {
    console.warn("World Studio:", err?.message || err);
    view.mode = "error";
    view.error = err;
    busy(null);
    const button = (label, primary, run) => h(`button.of-world__chip${primary ? ".is-primary" : ""}`, { type: "button", onclick: run }, label);
    failure?.remove();
    failure = h(
      "div.of-world__fail",
      { role: "alert", onpointerdown: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
      h("b", worked ? t("The 3D view stopped") : t("The 3D view did not start")),
      h("p", err?.code === "timeout" ? t("The graphics driver does not answer. Your scene is safe and can be saved.") : t("The renderer reported a problem. Your scene is safe and can be saved.")),
      err?.code === "timeout" ? null : h("p.of-world__fail-detail", tm(err?.message || String(err))),
      h("div", button(t("Try again"), true, () => ((helped = []), (coarse = 0), o.onRestart?.(), start(wanted()))), preference === "webgl2" ? null : button(t("Use WebGL 2"), false, () => (o.onUseWebGL?.(), start("webgl2")))),
    );
    host.append(failure);
    o.onStartFailed?.(err);
  }

  // ------------------------------------------------------------------------------------------- camera

  const panes = () => o.panes(size);

  function applyLens(l, pane, i) {
    const aspect = pane.w / pane.h;
    const c = (cams[i] ||= { persp: new THREE.PerspectiveCamera(40, 1, 0.05, 1000), ortho: new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000) });
    const cam = l.ortho ? c.ortho : c.persp;
    if (l.ortho) Object.assign(cam, { left: -l.size * aspect, right: l.size * aspect, top: l.size, bottom: -l.size, near: -1000, far: 1000 });
    else Object.assign(cam, { fov: l.fov, aspect, near: l.near, far: l.far });
    cam.position.set(l.eye[0], l.eye[1], l.eye[2]);
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...l.right), new THREE.Vector3(...l.up), new THREE.Vector3(...l.back));
    cam.quaternion.setFromRotationMatrix(m);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    return cam;
  }

  /** The three.js camera of a pane: the scene camera in camera view, else the editor camera. */
  function frameCamera(pane, i) {
    if (pane.cameraView) {
      const c = vp.camera();
      if (c) {
        if (c.isPerspectiveCamera) c.aspect = pane.w / pane.h;
        c.updateProjectionMatrix();
        c.updateMatrixWorld(true);
        return c;
      }
    }
    return applyLens(pane.lens, pane, i);
  }

  // ------------------------------------------------------------------------------------------- ground grid

  // The grid is part of the scene pass, so objects cover it; it is outside `sync.root`, so it is never picked, and
  // marked as an overlay, so captures skip it. It fades out with the distance from the view target.
  const grids = []; // one per pane
  function makeGrid() {
    const { TSL } = THREE;
    const target = TSL.uniform(new THREE.Vector3());
    const radius = TSL.uniform(10);
    const lines = (opacity, color = 0x6c6c78) => {
      const o2 = TSL.uniform(0);
      const m = new THREE.LineBasicNodeMaterial({ color, transparent: true, depthWrite: false });
      m.opacityNode = o2.mul(opacity).mul(TSL.float(1).sub(TSL.positionWorld.distance(target).div(radius).clamp(0, 1)).pow(1.5));
      m.allowOverride = false; // solid and wireframe shading override every other material
      const obj = new THREE.LineSegments(new THREE.BufferGeometry(), m);
      obj.userData.overlay = true;
      obj.frustumCulled = false;
      obj.renderOrder = -1;
      return { obj, alpha: o2, m };
    };
    const axes = [lines(1), lines(1)];
    for (const x of axes) x.obj.renderOrder = -0.5; // over the grid lines they coincide with
    const grid = { major: lines(1), minor: lines(0.55), axes, target, radius, key: null, group: new THREE.Group() };
    grid.group.userData.overlay = true;
    grid.group.add(grid.major.obj, grid.minor.obj, axes[0].obj, axes[1].obj);
    vp.scene.add(grid.group);
    return grid;
  }

  function updateGrid(pane, i) {
    const state = o.grid();
    const grid = (grids[i] ||= makeGrid());
    for (const x of grids) if (x) x.group.visible = false;
    grid.group.visible = state.visible && !pane.cameraView;
    if (!grid.group.visible) return;
    const l = pane.lens;
    const g = { ...state, plane: G.viewPlane(state.plane, l) };
    const v = G.gridView(g.spec, g.plane, l, pane.h);
    grid.target.value.set(...l.target);
    grid.radius.value = v.extent / 2;
    // a hair in front of its plane, so a ground object at the same height does not flicker; behind it when rendered
    const { n } = G.planeAxes(g.plane);
    const side = G.toPlane(g.plane, l.eye)[2] >= 0 ? 1 : -1;
    const lift = side * (o.shading() === "rendered" ? -1 : 1) * v.extent * 2e-4;
    grid.group.position.set(n[0] * lift, n[1] * lift, n[2] * lift);
    if (v.key === grid.key) return;
    grid.key = v.key;
    // the two axes of the plane, in the color of the world axis they run along
    const { u, v: across } = G.planeAxes(g.plane);
    [u, across].forEach((dir, i) => {
      const world = dir.findIndex((c) => Math.abs(c) > 0.9999);
      const { obj, alpha, m } = grid.axes[i];
      const at = (s) => dir.map((c, k) => g.plane.origin[k] + c * s);
      obj.geometry.dispose();
      obj.geometry = new THREE.BufferGeometry();
      obj.geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from([...at(-1000), ...at(1000)]), 3));
      m.color.set([0xd04a4a, 0x30a46c, 0x4a7ad0][world] ?? 0xc8c8d0);
      alpha.value = 1;
    });
    const lines = G.gridLines(v.spec, g.plane, v.center, v.extent, v.ppm);
    for (const [part, segs, alpha] of [[grid.major, lines.major, lines.majorAlpha], [grid.minor, lines.minor, lines.minorAlpha]]) {
      part.obj.geometry.dispose();
      part.obj.geometry = new THREE.BufferGeometry();
      part.obj.geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(segs.flat(2)), 3));
      part.obj.visible = segs.length > 0 && alpha > 0;
      part.alpha.value = alpha;
    }
  }

  // Solid and wireframe shading ignore the scene's lights: a sky light and a light from behind the camera.
  let solidLights = null;
  function makeSolidLights() {
    const key = new THREE.DirectionalLight(0xffffff, 2);
    const sky = new THREE.HemisphereLight(0xffffff, 0x6a6a72, 1.4);
    solidLights = { group: new THREE.Group(), key };
    solidLights.group.add(sky, key, key.target);
    solidLights.group.visible = false;
    vp.scene.add(solidLights.group);
  }

  function aimSolidLight(l) {
    const at = l.back.map((v, i) => v + l.up[i] * 0.8 - l.right[i] * 0.5);
    solidLights.key.position.set(...at);
  }

  // ------------------------------------------------------------------------------------------- shading

  /** The model as the shading mode shows it (material preview: the studio environment instead of the scene's). */
  function shownModel(model, sid) {
    if (o.shading() !== "material") return model;
    const s = model.scenes?.[sid];
    return s ? { ...model, scenes: { ...model.scenes, [sid]: { ...s, env: null } } } : model;
  }

  function applyShading() {
    const mode = o.shading();
    const xray = o.xray?.();
    const scene = vp.scene;
    if (o.faceOrientation?.()) scene.overrideMaterial = overrides.orientation;
    else if (mode === "solid") scene.overrideMaterial = xray ? overrides.xray : overrides.solid;
    else if (mode === "wireframe") scene.overrideMaterial = xray ? overrides.xrayWire : overrides.wire;
    else scene.overrideMaterial = null;
    if (mode === "solid" || mode === "wireframe") {
      scene.background = new THREE.Color(getComputedStyle(host).getPropertyValue("--of-world-bg").trim() || "#2b2b30");
      scene.backgroundBlurriness = 0;
      scene.environmentIntensity = 0; // the next vp.update restores it
    }
    solidLights.group.visible = mode === "solid" || mode === "wireframe";
    vp.sync.root.traverse((obj) => {
      if (obj.isLight && obj.userData.worldId) obj.visible = mode === "rendered" && o.model()?.nodes?.[obj.userData.worldId]?.visible !== false;
    });
  }

  /**
   * Boolean cutters are not drawn (the tools outline them), nor objects outside the local view; an edited object in
   * wireframe shading shows its cage instead of triangles. A layer hides an object without its children.
   */
  function applyLayers(model) {
    hiddenCutters = evaluator.cutters(model);
    const caged = o.shading() === "wireframe" && edit ? new Set(edit.ids) : null;
    vp.sync.root.traverse((obj) => {
      const id = obj.userData.worldId;
      if (!id || obj.isLight || obj.isCamera) return;
      hiddenCutters.has(id) || o.isolated?.(id) || caged?.has(id) ? obj.layers.disable(0) : obj.layers.enable(0);
    });
  }

  // ------------------------------------------------------------------------------------------- edit mode

  let edit = null;
  let cage = null;
  let cageMesh = null;
  function dropCage() {
    try {
      cage?.dispose();
    } catch {
      /* a lost device may fail to release */
    }
    cage = cageMesh = null;
  }

  function setEdit(next) {
    if (edit) evaluator.setLive(edit.ids, null);
    for (const id of edit?.ids || []) stale.add(id);
    edit = next;
    if (edit) evaluator.setLive(edit.ids, edit.mesh, edit.data);
    for (const id of edit?.ids || []) stale.add(id);
    if (!edit) dropCage();
    lastShading = null; // the edited object's layer depends on the shading
    render();
  }

  /** The same topology at new places. `mesh` is the kernel mesh with these positions (for its modifiers). */
  function editMoved(positions, mesh) {
    if (!edit) return;
    edit.mesh = mesh;
    edit.data.positions = positions; // for a mesh the renderer has not drawn yet
    evaluator.setLive(edit.ids, mesh, edit.data);
    vp?.sync.moveGeometry(edit.data, positions);
    if (cageMesh === edit.data) cage?.setPositions(positions);
    if (edit.modified) for (const id of edit.ids) stale.add(id);
    render();
  }

  function editSelected() {
    if (cage && edit) cage.setSelection(edit.selection());
    render();
  }

  let cageMod = null;
  async function updateCage() {
    if (!edit) return;
    cageMod ||= await import("./render/cage.js");
    if (!edit) return;
    cage ||= cageMod.createCage(THREE, vp.scene);
    if (cageMesh !== edit.data) {
      cageMesh = edit.data;
      cage.setMesh(edit.mesh, edit.tris);
      cage.setSelection(edit.selection());
    }
    cage.setMatrix(edit.matrix());
    cage.setThrough(edit.through());
  }

  // ------------------------------------------------------------------------------------------- frames

  function render() {
    frames = Math.max(frames, vp?.backend?.settings?.aa === "taa" ? TAA_SETTLE : 1);
    if (!raf && !destroyed) raf = requestAnimationFrame(tick);
  }

  let pictures = 0; // images on their way when the wait for them began
  async function tick() {
    raf = 0;
    if (destroyed) return;
    if (rendering) {
      if (began && performance.now() - began > FRAME_LIMIT) {
        began = 0;
        return void help(Object.assign(new Error("The renderer does not finish its frame."), { code: "timeout" }), running);
      }
      raf = requestAnimationFrame(tick);
      return;
    }
    const model = o.model();
    const sid = o.scene();
    if (view.mode === "gpu" && vp && model) {
      rendering = true;
      began = performance.now();
      const mine = serial;
      try {
        const shading = [o.shading(), !!o.xray?.(), !!o.faceOrientation?.(), o.isolated?.key?.()].join();
        if (model !== lastModel) for (const id of evaluator.changed(model)) stale.add(id);
        if (sid !== lastScene) {
          busy(t("Preparing the objects…"));
          await vp.prepare(model, sid, (done, all) => busy(t("Preparing the objects…"), { progress: done / all }));
          if (mine !== serial || destroyed) return;
        }
        if (model !== lastModel || sid !== lastScene || shading !== lastShading || stale.size) {
          if (stale.size) vp.sync.invalidate(stale);
          stale.clear();
          vp.update(shownModel(model, sid), sid, { moving: !!o.moving?.() });
          lastModel = model;
          lastScene = sid;
          lastShading = shading;
          applyShading();
          applyLayers(model);
          o.onSynced?.();
          tellProblems();
        }
        await updateCage();
        const list = panes();
        const prepare = (p, i) => {
          updateGrid(p, i);
          if (solidLights.group.visible) aimSolidLight(p.lens);
          cage?.frame({ ortho: p.lens.ortho, size: p.lens.size, w: p.w, h: p.h });
        };
        if (list.length > 1) await vp.frameViews(list.map((p, i) => ({ ...p, camera: frameCamera(p, i), before: () => prepare(p, i) })));
        else {
          prepare(list[0], 0);
          await vp.frame(frameCamera(list[0], 0));
        }
        if (!vp) return; // closed while the picture was drawn
        faults = 0;
        const left = vp.loading();
        pictures = left ? Math.max(pictures, left) : 0;
        left ? busy(t("Loading the pictures of the scene…"), { progress: 1 - left / pictures }) : busy(null);
      } catch (err) {
        if (mine !== serial) return; // a renderer that is gone
        console.error(err);
        if (++faults >= 3) return void help(err, running);
        frames = Math.max(frames, 2);
      } finally {
        if (mine === serial) {
          rendering = false;
          began = 0;
        }
      }
      if (mine !== serial) return;
    } else if (view.mode === "software" && model) softwareFrame(model, sid);
    drawOverlay();
    frames--;
    if (frames > 0) raf = requestAnimationFrame(tick);
  }

  let rasterMod = null;
  let rasterKey = null;
  function softwareFrame(model, sid) {
    const key = `${size.w}x${size.h}`;
    if (rasterKey === model && softwareFrame.key === key) return;
    if (!rasterMod) {
      import("../engine/world/raster.js").then((m) => ((rasterMod = m), render())).catch((e) => console.error(e));
      return;
    }
    const scale = Math.min(1, 640 / Math.max(size.w, size.h));
    const w = Math.max(1, Math.round(size.w * scale));
    const hh = Math.max(1, Math.round(size.h * scale));
    try {
      const img = rasterMod.rasterize(model, { width: w, height: hh, scene: sid, geometry: evaluator.resolve, edges: o.shading() === "wireframe" });
      softwareFrame.image = new ImageData(img.data, img.width, img.height);
    } catch (err) {
      console.error(err);
      softwareFrame.image = null;
    }
    rasterKey = model;
    softwareFrame.key = key;
  }

  function drawOverlay() {
    const ctx = ov.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ov.width, ov.height);
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    if (view.mode === "software" && softwareFrame.image) {
      const img = softwareFrame.image;
      const tmp = drawOverlay.tmp || (drawOverlay.tmp = document.createElement("canvas"));
      tmp.width = img.width;
      tmp.height = img.height;
      tmp.getContext("2d").putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tmp, 0, 0, size.w, size.h);
    }
    o.overlay(ctx, size);
  }

  // ------------------------------------------------------------------------------------------- picking

  function pick(sx, sy, pane = panes()[0]) {
    if (view.mode !== "gpu" || !vp) return null;
    const cam = frameCamera(pane, 4); // a camera of its own: the drawn ones may be in use
    const hit = vp.picker.raycast(vp.sync.root, cam, (sx / pane.w) * 2 - 1, 1 - (sy / pane.h) * 2);
    return hit ? { id: vp.sync.idOf(hit.object), point: hit.point, distance: hit.distance } : null;
  }

  let told = "";
  /** The Properties panel shows what a material could not do. */
  function tellProblems() {
    const key = JSON.stringify(vp?.problems() || {});
    if (key === told) return;
    told = key;
    o.onProblems?.();
  }

  function stats() {
    if (!vp) return null;
    try {
      return vp.stats();
    } catch {
      return null;
    }
  }

  function capture(opts = {}) {
    if (!vp) return Promise.reject(new Error(t("The viewport is not ready.")));
    return vp.capture({ camera: frameCamera(panes()[0], 4), ...opts });
  }

  /**
   * A picture of any state of the scene through one of its cameras, as it renders (not as the editor shades it); null
   * without a GPU. `model` is evaluated and may hold a camera of its own. The editor keeps its view and selection.
   */
  async function picture({ model, scene: sid, camera, width, height, samples = 8 }) {
    // a scene that was just opened: the renderer needs a moment
    for (let i = 0; i < 160 && !vp && view.mode === "loading" && !destroyed; i++) await new Promise((r) => setTimeout(r, 50));
    if (!vp || view.mode !== "gpu") return null;
    while (rendering) await new Promise((r) => setTimeout(r, 8));
    if (destroyed) return null;
    rendering = true;
    try {
      const shown = model.scenes[sid].camera === camera ? model : { ...model, scenes: { ...model.scenes, [sid]: { ...model.scenes[sid], camera } } };
      // modifiers and images may still be on their way
      for (let i = 0; i < 40; i++) {
        vp.sync.invalidate(evaluator.changed(shown));
        vp.update(shown, sid, {});
        await evaluator.idle();
        if (!stale.size && !vp.loading?.()) break;
        vp.sync.invalidate(stale);
        stale.clear();
        await new Promise((r) => setTimeout(r, 25));
      }
      vp.scene.overrideMaterial = null;
      if (solidLights) solidLights.group.visible = false;
      hiddenCutters = evaluator.cutters(shown);
      const hide = [];
      vp.scene.traverse((obj) => {
        const id = obj.userData.worldId;
        if (id && !obj.isLight && !obj.isCamera) hiddenCutters.has(id) ? obj.layers.disable(0) : obj.layers.enable(0);
        if (id && obj.isLight) obj.visible = shown.nodes[id]?.visible !== false;
        const guide = id && shown.nodes[id]?.render === false && !obj.isCamera;
        if (((obj.userData.overlay && obj !== solidLights?.group) || guide) && obj.visible) hide.push(obj);
      });
      hide.forEach((obj) => (obj.visible = false));
      try {
        const r = await vp.capture({ camera: vp.camera(), width, height, samples });
        return { width: r.width, height: r.height, data: r.beauty };
      } finally {
        hide.forEach((obj) => (obj.visible = true));
      }
    } finally {
      rendering = false;
      lastModel = null; // the next frame shows the editor's state again
      render();
    }
  }

  /** Tiles of baked maps on the GPU, one after the other; null: not possible here. */
  function bake({ material, ...options }) {
    return vp && view.mode === "gpu" && !bakePlan(material).notes.some((n) => n.code !== "time") ? vp.bake(material, options) : Promise.resolve(null);
  }

  function release() {
    try {
      for (const m of Object.values(overrides || {})) m.dispose();
      dropCage();
      for (const g of grids) for (const part of [g?.major, g?.minor]) (part?.obj.geometry.dispose(), part?.m.dispose());
      vp?.dispose();
    } catch {
      /* a lost device may fail to release */
    }
    vp = null;
    overrides = null;
  }

  function destroy() {
    destroyed = true;
    busy(null);
    cancelAnimationFrame(raf);
    ro.disconnect();
    release();
  }

  return view;
}
