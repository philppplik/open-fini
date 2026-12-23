// Pointer and modal input of the World Studio viewport: navigation (orbit, pan, zoom, trackpad gestures, fly mode),
// click and box selection, the 3D cursor, transform gizmos (move, rotate, scale with axis letters), modal G / R / S
// with axis constraints and typed values, and the overlay painter (selection outlines with a dash pattern, light and
// camera glyphs, the cursor, the camera frame). The math is pure (world/transform.js, world/camera.js); this module only
// maps events to it and previews / commits operations through the workspace. In edit mode, clicks, regions and the
// painter work on the elements of one mesh (world/edit/mode.js). Points are pixels of the active pane: the whole
// viewport, or one of the four views.
//
//   createTools(ws, stage) → tools
//     tools.paint(ctx, size)       the overlay (called by the view)
//     tools.key(e) → true          keys while a modal transform or fly mode runs (consumed)
//     tools.startModal(mode)       G / R / S ("move" | "rotate" | "scale")
//     tools.startTool(o)           a modal tool of edit mode: { driver } (edit/tools.js) or { session, mode, … }
//     tools.startFly() / tools.busy / tools.cancel()
import { t } from "../i18n/index.js";
import { walk, worldMatrix } from "../engine/world/tree.js";
import { pathSampler } from "../engine/world/evaluate.js";
import * as C from "./camera.js";
import * as T from "./transform.js";
import { localBounds, kernelMesh } from "./geometry.js";
import * as G from "./grid.js";
import { rectRegion, lassoRegion, circleRegion } from "./edit/regions.js";
import { navHit, paintNav } from "./nav-gizmo.js";
import { add, scale, sub, dot, norm, invert, transformPoint, applyLinear, rayBox, boxCorners, linear } from "./math.js";

const AXIS_COLORS = ["#e5484d", "#30a46c", "#3e8ef7"];
const AXIS_NAMES = ["X", "Y", "Z"];
const SEL = "#f59e0b";
const ACTIVE = "#ffd166";
const GIZMO_PX = 84;
const HIT_PX = 8;
const DRAG_PX = 4;
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

const distSeg = (p, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * k), p.y - (a.y + dy * k));
};
const distPoly = (p, pts) => {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) if (pts[i - 1].visible !== false && pts[i].visible !== false) d = Math.min(d, distSeg(p, pts[i - 1], pts[i]));
  return d;
};
const fmt = (v) => (Math.round(v * 1000) / 1000).toString();

export function createTools(ws, stage) {
  let pointer = null; // last pointer position over the stage
  let drag = null; // { kind: "orbit" | "pan" | "zoom" | "marquee" | "gizmo" | "click" | "object", ... }
  let modal = null; // { session, mode, start, typed, constraint, angle, last, snapFlip }
  let fly = null;
  let hoverHandle = null;
  let hoverNav = null; // the part of the navigation gizmo under the pointer
  let marquee = null; // the region being drawn: { shape: "box" | "lasso", pts }
  let painting = null; // the pane being painted

  const pane = () => painting || ws.pane;
  const size = pane;
  const lens = () => pane().lens;
  /** The pointer in the active pane; without a drag or a modal tool the pane under the pointer becomes active. */
  const stagePoint = (e) => {
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (!drag && !modal && !fly) ws.setPaneAt(x, y);
    const q = ws.pane;
    return { x: x - q.x, y: y - q.y };
  };
  const editing = () => (ws.mode === "edit" ? ws.edit : null);
  const snapOn = (e) => (ws.snap.on ? !(e?.ctrlKey || e?.metaKey) : !!(e?.ctrlKey || e?.metaKey));
  const editable = () => !ws.readOnly;

  // ------------------------------------------------------------------------------------------- gizmo geometry

  /** A transform of the selected objects, or null. */
  function sessionOf(mode) {
    const s = T.beginTransform(ws.model(), ws.selection, { mode, pivot: ws.pivot, cursor: ws.cursor, active: ws.active });
    return s.items.length ? s : null;
  }
  const begin = (mode) => (editing() ? ws.edit.elements(mode) : sessionOf(mode));

  function gizmo() {
    const tool = ws.tool;
    if (!["move", "rotate", "scale"].includes(tool) || !ws.selection.length || modal || ws.readOnly) return null;
    let session = editing() ? ws.edit.handles(tool) : sessionOf(tool);
    if (!session) return null;
    // elements keep their session while they move: the handles follow
    const moved = session.elements && drag?.st?.delta?.move;
    if (moved) session = { ...session, pivot: add(session.pivot, moved) };
    const { w, h } = size();
    const l = lens();
    const ps = C.project(l, session.pivot, w, h);
    if (!ps.visible) return null;
    const wpp = C.worldPerPixel(l, session.pivot, h);
    const axes = T.axesOf(session, ws.space);
    const handles = [];
    if (tool === "rotate") {
      axes.forEach((a, i) => {
        const u = norm(Math.abs(a[1]) < 0.9 ? [a[2], 0, -a[0]] : [0, -a[2], a[1]]);
        const v = norm([a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]]);
        const pts = [];
        for (let k = 0; k <= 64; k++) {
          const ang = (k / 64) * Math.PI * 2;
          pts.push(C.project(l, add(session.pivot, scale(add(scale(u, Math.cos(ang)), scale(v, Math.sin(ang))), wpp * GIZMO_PX * 0.8)), w, h));
        }
        handles.push({ mode: "rotate", axis: i, pts, color: AXIS_COLORS[i], label: AXIS_NAMES[i], at: pts[8] });
      });
      const ring = [];
      for (let k = 0; k <= 64; k++) ring.push({ x: ps.x + Math.cos((k / 64) * Math.PI * 2) * GIZMO_PX, y: ps.y + Math.sin((k / 64) * Math.PI * 2) * GIZMO_PX });
      handles.push({ mode: "rotate", axis: -1, pts: ring, color: "#c8c8d0" });
    } else {
      axes.forEach((a, i) => {
        const tip = C.project(l, add(session.pivot, scale(a, wpp * GIZMO_PX)), w, h);
        handles.push({ mode: tool, axis: i, pts: [ps, tip], color: AXIS_COLORS[i], label: AXIS_NAMES[i], at: tip, end: tool === "scale" ? "box" : "arrow" });
      });
      handles.push({ mode: tool, axis: -1, center: true, pts: [ps, ps], color: "#e8e8ee" });
    }
    return { session, ps, handles, axes };
  }

  function hitGizmo(p) {
    const g = gizmo();
    if (!g) return null;
    let best = null;
    for (const hd of g.handles) {
      const d = hd.center ? Math.hypot(p.x - g.ps.x, p.y - g.ps.y) - 4 : distPoly(p, hd.pts);
      if (d < HIT_PX && (!best || d < best.d)) best = { d, hd, g };
    }
    return best;
  }

  /** Paths that only guide (render off: Animate ▸ Orbit Camera, Follow Path) have no surface: their screen points. */
  function guide(model, n) {
    const s = n.type === "shape3d" && n.render === false ? pathSampler(n) : null;
    if (!s) return null;
    const m = worldMatrix(model, n.id);
    const { w, h } = size();
    const count = Math.min(96, Math.max(2, s.points.length));
    return Array.from({ length: count }, (_, i) => C.project(lens(), transformPoint(m, s.points[Math.round((i * (s.points.length - 1)) / (count - 1))]), w, h));
  }

  // ------------------------------------------------------------------------------------------- picking

  /** Lights, cameras and empties have no surface: they are picked at their screen position. */
  function pickGlyph(p) {
    const model = ws.model();
    const { w, h } = size();
    const l = lens();
    let best = null;
    walk(model, ws.scene, (n) => {
      if (n.visible === false) return false;
      if (ws.isolated(n.id)) return;
      const rail = guide(model, n);
      if (rail) {
        const d = distPoly(p, rail);
        if (d < HIT_PX && (!best || d < best.d)) best = { d, id: n.id };
        return;
      }
      if (n.type !== "light" && n.type !== "camera" && n.type !== "group" && !ws.view.hiddenCutters().has(n.id)) return;
      if (n.type === "camera" && pane().cameraView && model.scenes[ws.scene]?.camera === n.id) return;
      const m = worldMatrix(model, n.id);
      const s = C.project(l, [m[12], m[13], m[14]], w, h);
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (s.visible && d < 14 && (!best || d < best.d)) best = { d, id: n.id };
    });
    return best?.id || null;
  }

  /** Without a GPU: the nearest node whose bounds the ray hits. */
  function pickBounds(p) {
    const model = ws.model();
    const { w, h } = size();
    const r = C.ray(lens(), p.x, p.y, w, h);
    let best = null;
    walk(model, ws.scene, (n) => {
      if (n.visible === false) return false;
      if (ws.isolated(n.id)) return;
      if (n.type !== "mesh" && n.type !== "instance") return;
      const inv = invert(worldMatrix(model, n.id));
      const b = localBounds(model, n.id);
      if (!inv || !b) return;
      const o = transformPoint(inv, r.origin);
      const d = applyLinear(inv, r.dir);
      const pad = b.map((c, k) => c.map((v) => v + (k ? 1e-3 : -1e-3)));
      const hit = rayBox(o, d, pad);
      if (hit != null) {
        const wp = transformPoint(worldMatrix(model, n.id), add(o, scale(d, hit)));
        const dist = Math.hypot(...sub(wp, r.origin));
        if (!best || dist < best.dist) best = { id: n.id, dist, point: wp };
      }
    });
    return best;
  }

  function pickAt(p) {
    const g = pickGlyph(p);
    if (g) return { id: g, point: null };
    const hit = ws.view.mode === "gpu" ? ws.view.pick(p.x, p.y, ws.pane) : pickBounds(p);
    return hit?.id ? hit : null;
  }

  /** Where a click lands in the world: the surface under it, else the ground plane, else a point in front. */
  function surfacePoint(p) {
    const hit = ws.view.mode === "gpu" ? ws.view.pick(p.x, p.y, ws.pane) : pickBounds(p);
    if (hit?.point) return hit.point.slice();
    const { w, h } = size();
    const r = C.ray(lens(), p.x, p.y, w, h);
    if (Math.abs(r.dir[1]) > 1e-6) {
      const k = -r.origin[1] / r.dir[1];
      if (k > 0) return add(r.origin, scale(r.dir, k));
    }
    return add(r.origin, scale(r.dir, 5));
  }

  /** Objects whose bounds on screen touch the region. */
  function objectsIn(region) {
    const model = ws.model();
    const { w, h } = size();
    const l = lens();
    const [x0, y0, x1, y1] = region.box;
    const hits = [];
    walk(model, ws.scene, (n) => {
      if (n.visible === false) return false;
      if (n.locked || ws.isolated(n.id)) return;
      const b = localBounds(model, n.id);
      if (!b) return;
      const m = worldMatrix(model, n.id);
      const all = boxCorners(b).map((c) => C.project(l, transformPoint(m, c), w, h));
      const pts = all.filter((s) => s.visible);
      if (!pts.length) return;
      const bx0 = Math.min(...pts.map((s) => s.x));
      const bx1 = Math.max(...pts.map((s) => s.x));
      const by0 = Math.min(...pts.map((s) => s.y));
      const by1 = Math.max(...pts.map((s) => s.y));
      if (bx1 < x0 || bx0 > x1 || by1 < y0 || by0 > y1) return;
      // a box takes what its bounds touch; a lasso or circle needs a corner, the middle or the outline's middles inside
      const probe = [...pts, { x: (bx0 + bx1) / 2, y: (by0 + by1) / 2 }, ...EDGES.map(([a, c]) => ({ x: (all[a].x + all[c].x) / 2, y: (all[a].y + all[c].y) / 2 }))];
      if (region.kind === "box" || probe.some((s) => region.has(s.x, s.y))) hits.push(n.id);
    });
    return hits;
  }

  function selectRegion(region, o) {
    if (editing()) return ws.edit.region(region, o);
    const hits = objectsIn(region);
    if (o.remove) ws.select(ws.selection.filter((id) => !hits.includes(id)));
    else ws.select(hits, { add: o.add });
  }
  const mods = (e) => ({ add: e.shiftKey, remove: e.ctrlKey || e.metaKey });
  const brush = (p, e) => selectRegion(circleRegion(p.x, p.y, ws.brush), { add: !(e.ctrlKey || e.metaKey), remove: e.ctrlKey || e.metaKey });

  // ------------------------------------------------------------------------------------------- transform sessions

  function deltaFor(st, p, e) {
    const { w, h } = size();
    const l = lens();
    const vec = T.constraintVectors(st.session, st.constraint);
    const snap = snapOn(e) && (st.mode !== "move" || ws.snap.to.includes("grid")) ? { step: ws.snap[st.mode], snapPoint: ws.snapPoint } : null;
    st.hit = null;
    if (st.typed != null && T.parseTyped(st.typed) != null) return T.typedDelta(st.session, st.mode, T.parseTyped(st.typed), st.constraint, l);
    const ps = C.project(l, st.session.pivot, w, h);
    if (st.mode === "move" && snapOn(e)) {
      st.hit = snapTarget(st, p);
      if (st.hit) {
        const d = sub(st.hit.point, st.anchor);
        return { move: vec.axis ? scale(vec.axis, dot(d, vec.axis)) : vec.plane ? sub(d, scale(vec.plane, dot(d, vec.plane))) : d };
      }
    }
    if (st.mode === "move") return T.moveDelta(l, w, h, st.session.pivot, st.start, p, { ...vec, snap });
    if (st.mode === "rotate") {
      st.angle += T.screenAngle(ps, st.last || st.start, p);
      st.last = p;
      return T.rotateDelta(l, st.angle, { axis: vec.axis || vec.plane, snap });
    }
    return T.scaleDelta(ps, st.start, p, { ...vec, snap });
  }

  /**
   * A vertex, edge or face under the pointer to move to (edit/snap.js). The point that lands on it is the corner the
   * move was started at, else the pivot.
   */
  function snapTarget(st, p) {
    const kinds = ["vertex", "edge", "face"].filter((k) => ws.snap.to.includes(k));
    if (!kinds.length || !ws.snapper) return null;
    const q = ws.pane;
    if (!st.targets) {
      const model = ws.model();
      const own = st.session.elements ? [{ id: st.session.id, mesh: st.session.mesh, matrix: worldMatrix(model, st.session.id) }] : [];
      const moving = new Set(st.session.elements ? [st.session.id] : []);
      const others = [];
      const carried = new Set(st.session.elements ? [] : st.session.items.map((it) => it.id));
      walk(model, ws.scene, (n) => {
        if (n.visible === false) return false;
        if (carried.has(n.parent)) carried.add(n.id);
        if (n.type !== "mesh" || moving.has(n.id) || ws.isolated(n.id)) return;
        const mesh = kernelMesh(n, model);
        if (mesh) (carried.has(n.id) ? own : others).push({ id: n.id, mesh, matrix: worldMatrix(model, n.id) });
      });
      const grab = own.map((x) => (st.session.elements ? { ...x, skip: (v) => !st.session.selected(v) } : x));
      st.anchor = ws.snapper.find(st.start, { pane: q, targets: grab, kinds: ["vertex"], through: true })?.point || st.session.pivot;
      st.targets = st.session.elements ? [...own.map((x) => ({ ...x, skip: st.session.moving })), ...others] : others;
    }
    return ws.snapper.find(p, { pane: q, targets: st.targets, kinds });
  }

  function describeDelta(st, d) {
    const space = { local: t("local"), normal: t("normal") }[st.constraint?.space];
    const axis = st.constraint ? `${st.constraint.plane ? t("plane without {axis}", { axis: st.constraint.axis.toUpperCase() }) : st.constraint.axis.toUpperCase()}${space ? ` (${space})` : ""}` : "";
    const prop = st.session.elements && ws.prop.on ? ` · ${t("Proportional: radius {r} m (wheel or Page Up / Down)", { r: fmt(ws.prop.radius) })}` : "";
    const hit = st.hit ? ` · ${{ vertex: t("to a corner"), edge: t("to an edge"), middle: t("to the middle of an edge"), face: t("to a face") }[st.hit.kind]}` : "";
    const more = prop + hit;
    const typed = st.typed != null ? ` [${st.typed || "…"}]` : "";
    if (d.move) return `${st.label || t("Move")} ${axis} ${d.move.map(fmt).join(", ")} m${typed}${more}`;
    if (d.rotate) return `${t("Rotate")} ${axis} ${fmt(d.rotate.deg)}°${typed}${more}`;
    return `${t("Scale")} ${axis} ${d.scale.map(fmt).join(", ")}${typed}${more}`;
  }

  function updateSession(st, p, e) {
    const d = deltaFor(st, p, e);
    st.delta = d;
    if (st.session.elements) st.session.preview(d);
    else ws.preview(T.transformOps(st.session, d));
    ws.setHud(describeDelta(st, d));
  }

  function finishSession(st, commit) {
    ws.setHud("");
    const label = st.mode === "move" ? t("Move") : st.mode === "rotate" ? t("Rotate") : t("Scale");
    if (st.session.elements) {
      if (commit && st.delta) st.session.commit(st.delta, label);
      else st.session.cancel();
    } else if (commit && st.delta) {
      const res = ws.apply(T.transformOps(st.session, st.delta), label);
      if (res) ws.announce(t("{action}: {n, plural, one {# object} other {# objects}}", { action: label, n: st.session.items.length }));
    } else ws.preview(null);
  }

  /** A mode started from a menu or the palette: its keys must reach the viewport, also after the menu gave focus back. */
  function takeFocus() {
    stage.focus({ preventScroll: true });
    setTimeout(() => (modal || fly) && stage.focus({ preventScroll: true }), 60);
  }

  /** G / R / S: a modal transform that follows the pointer until a click, Enter, Escape or a right click. */
  function startModal(mode) {
    if (!editable() || modal || fly || !ws.selection.length) return false;
    const session = begin(mode);
    return !!session && startTool({ session, mode });
  }

  /**
   * Runs a modal tool: { session, mode, constraint?, label? } (a transform) or { driver } (edit/tools.js). One that
   * was started from a menu or a button has no pointer yet: it counts from where the pointer enters the viewport.
   */
  function startTool(o) {
    if (!editable() || modal || fly) return false;
    const { w, h } = size();
    const start = pointer || { x: w / 2 + 60, y: h / 2 };
    takeFocus();
    modal = { mode: null, start, fresh: !pointer, last: start, angle: 0, typed: null, constraint: null, delta: null, ...o };
    stage.classList.add("is-modal");
    follow(start, null);
    if (modal.driver) ws.announce(modal.driver.text(null)); // the line in the corner is for the eye only
    else ws.announce(t("{tool}: move the pointer or type a value. Enter keeps, Escape cancels.", { tool: modal.label || { move: t("Move"), rotate: t("Rotate"), scale: t("Scale") }[modal.mode] }));
    return true;
  }

  /** Brings the modal tool to a pointer position, a typed value or a changed option. */
  function follow(p, e) {
    const d = modal.driver;
    if (!d) return updateSession(modal, p, e);
    d.update({ p, start: modal.start, fresh: modal.fresh, typed: modal.typed != null ? T.parseTyped(modal.typed) : null, e });
    ws.setHud(d.text(modal.typed));
  }
  const refresh = (e) => follow(pointer || modal.start, e);

  function arrive(p) {
    if (!modal.fresh) return;
    Object.assign(modal, { fresh: false, start: p, last: p });
  }

  /** The wheel, Page Up and Page Down: the second option of a tool or the radius of proportional editing. */
  function turnOption(dir, e) {
    if (modal.driver?.wheel(dir)) refresh(e);
    else if (modal.session?.elements && ws.prop.on) {
      ws.setProp({ radius: Math.max(0.01, Math.round(ws.prop.radius * (dir > 0 ? 1.1 : 1 / 1.1) * 1000) / 1000) });
      modal.session.setProp(ws.prop);
      refresh(e);
    } else return false;
    return true;
  }

  function endModal(commit) {
    if (!modal) return;
    const st = modal;
    modal = null;
    stage.classList.remove("is-modal");
    if (st.driver) {
      ws.setHud("");
      st.driver.finish(commit);
    } else finishSession(st, commit);
    ws.view.drawOverlay();
  }

  /** What a click or Enter does in a tool with more than one part. */
  function advance(what, p) {
    if (what === "done") return endModal(true);
    if (what === "restart") Object.assign(modal, { start: p, last: p, typed: null });
    refresh(null);
  }

  // ------------------------------------------------------------------------------------------- fly mode

  function startFly() {
    if (fly || modal) return false;
    fly = { cam0: ws.camera, keys: new Set(), speed: Math.max(0.5, ws.camera.dist / 3), last: performance.now(), raf: 0 };
    stage.classList.add("is-flying");
    ws.setHud(t("Fly: W A S D move, Q E down and up, the pointer looks around, wheel changes speed; click or Enter to keep, Escape to cancel"));
    takeFocus();
    stage.requestPointerLock?.()?.catch?.(() => {}); // refused without a user gesture; the pointer still looks around
    const step = (now) => {
      if (!fly) return;
      const dt = Math.min(0.1, (now - fly.last) / 1000);
      fly.last = now;
      const k = fly.keys;
      const f = (k.has("w") || k.has("ArrowUp") ? 1 : 0) - (k.has("s") || k.has("ArrowDown") ? 1 : 0);
      const r = (k.has("d") || k.has("ArrowRight") ? 1 : 0) - (k.has("a") || k.has("ArrowLeft") ? 1 : 0);
      const u = (k.has("e") ? 1 : 0) - (k.has("q") ? 1 : 0);
      if (f || r || u) ws.setCamera(C.flyMove(ws.camera, [f * fly.speed * dt, r * fly.speed * dt, u * fly.speed * dt]));
      fly.raf = requestAnimationFrame(step);
    };
    fly.raf = requestAnimationFrame(step);
    return true;
  }

  function endFly(keep) {
    if (!fly) return;
    cancelAnimationFrame(fly.raf);
    if (!keep) ws.setCamera(fly.cam0);
    fly = null;
    stage.classList.remove("is-flying");
    ws.setHud("");
    if (document.pointerLockElement === stage) document.exitPointerLock?.();
  }

  // ------------------------------------------------------------------------------------------- pointer events

  stage.addEventListener("pointerdown", (e) => {
    if (e.target.closest?.("button")) return; // the way back out of local view and four views
    const p = stagePoint(e);
    pointer = p;
    stage.focus({ preventScroll: true });
    if (fly) {
      e.preventDefault();
      return endFly(e.button === 0);
    }
    if (modal) {
      e.preventDefault();
      const touch = modal.fresh || e.pointerType === "touch";
      arrive(p);
      if (e.button !== 0) return endModal(e.button === 2 && !!modal.driver?.rightKeeps);
      const what = modal.driver?.down(p, e) || "done";
      if (what !== "done") return advance(what, p);
      // started from a button and pressed right away, or a finger: the press drags and its end confirms
      if (touch) {
        modal.pressed = true;
        stage.setPointerCapture(e.pointerId);
        return follow(p, e);
      }
      return endModal(true);
    }
    const orbitBtn = e.button === 1 || (e.button === 0 && e.altKey);
    if (orbitBtn) {
      const kind = e.shiftKey ? "pan" : e.ctrlKey || e.metaKey ? "zoom" : "orbit";
      drag = { kind: ws.pane.fixed && kind === "orbit" ? "pan" : kind, last: p, start: p, left: e.button === 0 };
    } else if (e.button === 0 && hoverNavAt(p)) {
      drag = { kind: "nav", last: p, start: p, hit: hoverNavAt(p) };
    } else if (e.button === 2) {
      drag = { kind: "right", start: p, shift: e.shiftKey };
    } else if (e.button === 0) {
      const at = editable() ? hitGizmo(p) : null;
      if (at) {
        const { hd, g } = at;
        const axes = g.axes;
        let constraint = null;
        if (hd.axis >= 0) constraint = { axis: "xyz"[hd.axis], space: ws.space, plane: false };
        const session = g.session;
        session.mode = hd.mode;
        drag = { kind: "gizmo", st: { session, mode: hd.mode, start: p, last: p, angle: 0, typed: null, constraint, delta: null, axes } };
      } else {
        if (ws.shape === "circle" && ws.tool === "select") {
          drag = { kind: "brush", start: p };
          brush(p, e);
          stage.setPointerCapture(e.pointerId);
          return e.preventDefault();
        }
        const hit = editing() ? null : pickAt(p);
        const el = editing() && ws.tool === "move" && editable() && !e.shiftKey && !(e.ctrlKey || e.metaKey) ? ws.edit.at(p) : -1;
        if (el >= 0) drag = { kind: "element", start: p, el };
        else if (hit && ws.tool === "move" && editable() && !e.shiftKey && !(e.ctrlKey || e.metaKey)) drag = { kind: "object", start: p, hit };
        else drag = { kind: "click", start: p, hit, e };
      }
    } else return;
    stage.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  stage.addEventListener("pointermove", (e) => {
    const p = stagePoint(e);
    if (fly) {
      if (e.movementX || e.movementY) ws.setCamera(C.flyLook(ws.camera, -e.movementX * 0.15, -e.movementY * 0.15));
      return;
    }
    pointer = p;
    if (modal) {
      arrive(p);
      return follow(p, e);
    }
    if (!drag) {
      const nav = hoverNavAt(p);
      if (nav?.view !== hoverNav?.view || !nav !== !hoverNav || (ws.shape === "circle" && ws.tool === "select")) {
        hoverNav = nav;
        ws.view.drawOverlay();
      }
      const g = editable() ? hitGizmo(p) : null;
      const next = g ? g.hd : null;
      if (next !== hoverHandle && (next?.axis !== hoverHandle?.axis || next?.mode !== hoverHandle?.mode)) {
        hoverHandle = next;
        ws.view.drawOverlay();
      }
      return;
    }
    const dx = p.x - drag.last?.x;
    const dy = p.y - drag.last?.y;
    if (drag.kind === "nav" && (drag.moved ||= Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > DRAG_PX)) ws.setCamera(C.orbit(ws.camera, -dx * 0.4, dy * 0.4));
    else if (drag.kind === "brush") brush(p, e);
    else if (drag.kind === "orbit") ws.setCamera(C.orbit(ws.camera, -dx * 0.4, dy * 0.4));
    else if (drag.kind === "pan") ws.setCamera(C.pan(ws.camera, dx, dy, size().h));
    else if (drag.kind === "zoom") ws.setCamera(C.zoom(ws.camera, dy * 0.05));
    else if (drag.kind === "gizmo") updateSession(drag.st, p, e);
    else if (drag.kind === "object" && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > DRAG_PX) {
      if (!ws.selection.includes(drag.hit.id)) ws.select([drag.hit.id]);
      const session = T.beginTransform(ws.model(), ws.selection, { mode: "move", pivot: ws.pivot, cursor: ws.cursor, active: ws.active });
      drag = { kind: "gizmo", st: { session, mode: "move", start: drag.start, last: drag.start, angle: 0, typed: null, constraint: null, delta: null } };
      updateSession(drag.st, p, e);
    } else if (drag.kind === "element" && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > DRAG_PX) {
      if (!ws.edit.isSelected(drag.el)) ws.edit.session.pick(drag.el);
      drag = { kind: "gizmo", st: { session: begin("move"), mode: "move", start: drag.start, last: drag.start, angle: 0, typed: null, constraint: null, delta: null } };
      updateSession(drag.st, p, e);
    } else if (drag.kind === "click" && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > DRAG_PX) {
      drag = { kind: "marquee", start: drag.start };
    }
    if (drag?.kind === "marquee") {
      if (ws.shape === "lasso") marquee = { shape: "lasso", pts: [...(marquee?.pts || [drag.start]), p] };
      else marquee = { shape: "box", pts: [drag.start, p] };
      ws.view.drawOverlay();
    }
    if (drag) drag.last = p;
  });

  const endDrag = (e) => {
    if (modal?.pressed) {
      if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
      return endModal(true);
    }
    if (!drag) return;
    const d = drag;
    drag = null;
    if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    const p = stagePoint(e);
    if (d.kind === "gizmo") finishSession(d.st, true);
    else if (d.kind === "marquee") {
      const pts = marquee?.pts || [];
      marquee = null;
      if (pts.length > 1) selectRegion(ws.shape === "lasso" ? lassoRegion(pts) : rectRegion(pts[0].x, pts[0].y, pts[1].x, pts[1].y), mods(e));
      ws.view.drawOverlay();
    } else if (d.kind === "nav") {
      if (!d.moved && d.hit.view) ws.action(`view.${d.hit.view}`);
    } else if (d.left && editing()) {
      // Alt+click (without a drag): an edge loop, with Ctrl a ring
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) <= DRAG_PX) ws.edit.loopAt(p, { add: e.shiftKey, ring: e.ctrlKey || e.metaKey });
    } else if ((d.kind === "click" || d.kind === "element") && editing()) {
      ws.edit.click(p, mods(e));
    } else if (d.kind === "click" || d.kind === "object") {
      const id = d.hit?.id || null;
      if (e.ctrlKey || e.metaKey) id && ws.select(ws.selection.filter((x) => x !== id));
      else if (e.shiftKey) id && ws.select([id], { toggle: ws.selection.includes(id) && ws.active === id, add: !(ws.selection.includes(id) && ws.active === id) });
      else ws.select(id ? [id] : []);
    } else if (d.kind === "right") {
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > DRAG_PX) return;
      if (d.shift) {
        ws.setCursor(surfacePoint(p));
        ws.announce(t("3D cursor placed"));
      } else {
        if (editing()) {
          if (ws.edit.session.empty) ws.edit.click(p);
        } else {
          const hit = pickAt(p);
          if (hit && !ws.selection.includes(hit.id)) ws.select([hit.id]);
        }
        ws.contextMenu(e.clientX, e.clientY);
      }
    }
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", (e) => {
    if (modal?.pressed) endModal(false);
    if (drag?.kind === "gizmo") finishSession(drag.st, false);
    marquee = null;
    drag = null;
    if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  });
  stage.addEventListener("contextmenu", (e) => e.preventDefault());
  stage.addEventListener("dblclick", (e) => {
    if (e.altKey || !editing() || ws.shape === "circle" || modal) return;
    ws.edit.double(stagePoint(e), { add: e.shiftKey });
  });
  stage.addEventListener("pointerleave", () => {
    if (drag || modal) return;
    pointer = null;
    ws.view.drawOverlay();
  });

  /** The navigation gizmo of the free view (not in the camera view, not in tiny viewports). */
  const navShown = (q) => !q.fixed && !q.cameraView && q.w > 320 && q.h > 220;
  const hoverNavAt = (p) => (navShown(ws.pane) ? navHit(ws.pane.lens, ws.pane.w, p) : null);
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (fly) {
        fly.speed = Math.max(0.05, fly.speed * (e.deltaY > 0 ? 0.8 : 1.25));
        return;
      }
      if (!drag && !modal) stagePoint(e); // zoom the view under the pointer
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * k;
      const dy = e.deltaY * k;
      if (modal && dy && !(e.ctrlKey || e.metaKey) && turnOption(dy < 0 ? 1 : -1, e)) return;
      if (e.ctrlKey || e.metaKey) ws.setCamera(C.zoom(ws.camera, dy * 0.01)); // pinch
      else if (e.shiftKey) ws.setCamera(C.pan(ws.camera, -dx || -dy, dx ? -dy : 0, size().h));
      else if (dx || (e.deltaMode === 0 && !Number.isInteger(dy))) ws.setCamera(ws.pane.fixed ? C.pan(ws.camera, -dx, -dy, size().h) : C.orbit(ws.camera, dx * 0.25, -dy * 0.25)); // two-finger scroll
      else ws.setCamera(C.zoom(ws.camera, Math.sign(dy) * Math.min(3, Math.abs(dy) / 100)));
    },
    { passive: false },
  );

  // ------------------------------------------------------------------------------------------- keys (modal, fly)

  function key(e) {
    if (fly) {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.type === "keyup") fly.keys.delete(k);
      else if (k === "Escape") endFly(false);
      else if (k === "Enter" || k === " ") endFly(true);
      else fly.keys.add(k);
      return true;
    }
    if (!modal || e.type !== "keydown") return false;
    const k = e.key;
    if (k === "Escape" || ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z")) endModal(false);
    else if (k === "Enter" || k === "NumpadEnter") advance(modal.driver?.enter?.() || "done", pointer || modal.start);
    else if (k === "PageUp" || k === "PageDown") turnOption(k === "PageUp" ? 1 : -1, e);
    else if (modal.driver && !/^[0-9.-]$/.test(k) && modal.driver.key(e)) refresh(e);
    else if (modal.driver && /^[a-z]$/i.test(k)) return true;
    else if (k === "o" && modal.session.elements) {
      ws.setProp({ on: !ws.prop.on });
      modal.session.setProp(ws.prop);
      refresh(e);
    }
    else if (/^[xyz]$/i.test(k)) {
      modal.constraint = T.nextConstraint(modal.constraint, k, e.shiftKey, ws.space === "normal" ? "normal" : "local");
      refresh(e);
    } else if (/^[0-9.]$/.test(k)) {
      modal.typed = (modal.typed || "") + k;
      refresh(e);
    } else if (k === "-") {
      modal.typed = modal.typed?.startsWith("-") ? modal.typed.slice(1) : `-${modal.typed || ""}`;
      refresh(e);
    } else if (k === "Backspace") {
      modal.typed = modal.typed ? modal.typed.slice(0, -1) : null;
      if (modal.typed === "") modal.typed = null;
      refresh(e);
    } else if ((k === "g" || k === "r" || k === "s") && !e.ctrlKey && !e.metaKey) {
      // switch the mode in place, like Blender
      const mode = k === "g" ? "move" : k === "r" ? "rotate" : "scale";
      if (mode === "move" && modal.mode === "move" && editing() && !modal.label && ws.edit.can("edgeSlide")) {
        endModal(false); // G G slides edges
        ws.edit.start("edgeSlide");
      } else if (mode !== modal.mode) {
        if (!modal.session.elements) ws.preview(null);
        modal = { ...modal, session: modal.session.elements ? modal.session.again(mode) : begin(mode), mode, constraint: modal.constraint?.start ? null : modal.constraint, targets: null, angle: 0, last: pointer || modal.start, start: pointer || modal.start, typed: null };
        updateSession(modal, pointer || modal.start, e);
      }
    } else if (k === "Control" || k === "Meta") refresh(e);
    return true;
  }

  // ------------------------------------------------------------------------------------------- overlay painter

  function line(ctx, a, b) {
    if (!a.visible || !b.visible) return;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }

  function paint(ctx, sz) {
    const list = ws.panes(sz);
    for (const q of list) {
      painting = q;
      ctx.save();
      if (list.length > 1) {
        ctx.beginPath();
        ctx.rect(q.x, q.y, q.w, q.h);
        ctx.clip();
        ctx.translate(q.x, q.y);
      }
      try {
        paintPane(ctx, q);
      } finally {
        painting = null;
        ctx.restore();
      }
    }
    if (list.length > 1) {
      ctx.fillStyle = "rgba(10, 10, 12, 0.9)";
      ctx.fillRect(list[0].w - 1, 0, 2, sz.h);
      ctx.fillRect(0, list[0].h - 1, sz.w, 2);
    }
  }

  /** Name of the view and, with the statistics overlay, the counts. */
  function paintLabel(ctx, q) {
    const lines = [ws.viewName(q), ...(ws.overlays.stats && q.index === ws.panes().findIndex((x) => !x.fixed) ? ws.statistics() : [])];
    ctx.font = "500 12px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((text, i) => {
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(20, 20, 24, 0.7)";
      ctx.strokeText(text, 10, 10 + i * 16);
      ctx.fillStyle = "rgba(240, 240, 244, 0.9)";
      ctx.fillText(text, 10, 10 + i * 16);
    });
  }

  function paintPane(ctx, q) {
    const model = ws.model();
    if (!model) return;
    const { w, h, cameraView } = q;
    const l = lens();
    const sel = new Set(ws.selection);
    const proj = (p) => C.project(l, p, w, h);
    const sceneCam = model.scenes[ws.scene]?.camera;

    // the ground (or workplane) grid is part of the GPU scene, so objects cover it; the software preview draws it here
    if (ws.view.mode === "software" && ws.grid.visible && !cameraView) paintGrid(ctx, l, w, h);

    // light, camera and empty glyphs
    ctx.lineWidth = 1.25;
    walk(model, ws.scene, (n) => {
      if (n.visible === false) return false;
      const rail = cameraView ? null : guide(model, n);
      if (rail) {
        ctx.strokeStyle = sel.has(n.id) ? (ws.active === n.id ? ACTIVE : SEL) : "rgba(124, 196, 255, 0.9)";
        ctx.setLineDash(sel.has(n.id) ? [] : [6, 4]);
        ctx.beginPath();
        for (let i = 1; i < rail.length; i++) line(ctx, rail[i - 1], rail[i]);
        ctx.stroke();
        return;
      }
      if (n.type !== "light" && n.type !== "camera" && n.type !== "group") return;
      if (n.type === "camera" && cameraView && sceneCam === n.id) return;
      const m = worldMatrix(model, n.id);
      const o = proj([m[12], m[13], m[14]]);
      if (!o.visible) return;
      const chosen = sel.has(n.id);
      ctx.strokeStyle = chosen ? (ws.active === n.id ? ACTIVE : SEL) : n.type === "light" ? "rgba(255, 214, 120, 0.9)" : "rgba(200, 204, 214, 0.85)";
      ctx.setLineDash(chosen && ws.active !== n.id ? [5, 3] : []);
      ctx.beginPath();
      if (n.type === "camera") {
        const c = n.cam || {};
        const d = 0.5;
        const y = Math.tan(((c.fov || 40) * Math.PI) / 360) * d;
        const x = y * 1.5;
        const corners = [[-x, -y, -d], [x, -y, -d], [x, y, -d], [-x, y, -d]].map((q) => proj(transformPoint(m, q)));
        for (let i = 0; i < 4; i++) {
          line(ctx, o, corners[i]);
          line(ctx, corners[i], corners[(i + 1) % 4]);
        }
        const tip = proj(transformPoint(m, [0, y * 1.6, -d]));
        line(ctx, corners[3], tip);
        line(ctx, tip, corners[2]);
      } else if (n.type === "light") {
        ctx.arc(o.x, o.y, 6, 0, Math.PI * 2);
        const kind = n.light?.kind;
        if (kind === "spot" || kind === "dir" || kind === "area") {
          const tip = proj(transformPoint(m, [0, 0, -0.8]));
          line(ctx, o, tip);
        } else
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            ctx.moveTo(o.x + Math.cos(a) * 9, o.y + Math.sin(a) * 9);
            ctx.lineTo(o.x + Math.cos(a) * 13, o.y + Math.sin(a) * 13);
          }
      } else {
        for (let i = 0; i < 3; i++) {
          const a = linear(m)[i];
          line(ctx, proj(sub([m[12], m[13], m[14]], scale(norm(a), 0.2))), proj(add([m[12], m[13], m[14]], scale(norm(a), 0.2))));
        }
      }
      ctx.stroke();
    });

    // boolean cutters are not drawn by the renderer: a dotted box shows where they are
    for (const id of ws.view.hiddenCutters()) {
      const n = model.nodes[id];
      const b = n && n.visible !== false && !sel.has(id) ? localBounds(model, id) : null;
      if (!b) continue;
      const m = worldMatrix(model, id);
      const pts = boxCorners(b).map((c) => proj(transformPoint(m, c)));
      ctx.strokeStyle = "rgba(200, 204, 214, 0.85)";
      ctx.lineWidth = 1;
      ctx.setLineDash([1, 3]);
      ctx.beginPath();
      for (const [a, c] of EDGES) line(ctx, pts[a], pts[c]);
      ctx.stroke();
    }

    // selection: oriented bounds, solid for the active object, dashed for the rest (not color alone)
    for (const id of editing() ? [] : ws.selection) {
      const n = model.nodes[id];
      if (!n || n.visible === false || ws.isolated(id) || n.type === "light" || n.type === "camera" || n.type === "group" || guide(model, n)) continue;
      const b = localBounds(model, id);
      if (!b) continue;
      const m = worldMatrix(model, id);
      const pts = boxCorners(b).map((c) => proj(transformPoint(m, c)));
      const isActive = ws.active === id;
      ctx.strokeStyle = isActive ? ACTIVE : SEL;
      ctx.lineWidth = isActive ? 2 : 1.5;
      ctx.setLineDash(isActive ? [] : [6, 4]);
      ctx.beginPath();
      for (const [a, c] of EDGES) line(ctx, pts[a], pts[c]);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3D cursor
    const cur = proj(ws.cursor);
    if (cur.visible) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cur.x, cur.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#e5484d";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(cur.x, cur.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(cur.x - 14, cur.y);
      ctx.lineTo(cur.x - 4, cur.y);
      ctx.moveTo(cur.x + 4, cur.y);
      ctx.lineTo(cur.x + 14, cur.y);
      ctx.moveTo(cur.x, cur.y - 14);
      ctx.lineTo(cur.x, cur.y - 4);
      ctx.moveTo(cur.x, cur.y + 4);
      ctx.lineTo(cur.x, cur.y + 14);
      ctx.strokeStyle = "#202024";
      ctx.stroke();
    }

    // gizmo with axis letters
    const g = gizmo();
    if (g) {
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const hd of g.handles) {
        const hot = hoverHandle && hoverHandle.mode === hd.mode && hoverHandle.axis === hd.axis;
        ctx.strokeStyle = hd.color;
        ctx.fillStyle = hd.color;
        ctx.lineWidth = hot ? 4 : 2.25;
        if (hd.center) {
          ctx.beginPath();
          if (hd.mode === "scale") ctx.arc(g.ps.x, g.ps.y, 6, 0, Math.PI * 2);
          else ctx.rect(g.ps.x - 5, g.ps.y - 5, 10, 10);
          ctx.stroke();
          continue;
        }
        ctx.beginPath();
        let first = true;
        for (const q of hd.pts) {
          if (!q.visible && q.visible !== undefined) {
            first = true;
            continue;
          }
          if (first) ctx.moveTo(q.x, q.y);
          else ctx.lineTo(q.x, q.y);
          first = false;
        }
        ctx.stroke();
        if (hd.end && hd.at?.visible) {
          const a = hd.pts[0];
          const b = hd.at;
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          ctx.beginPath();
          if (hd.end === "box") ctx.rect(b.x - 4, b.y - 4, 8, 8);
          else {
            ctx.moveTo(b.x + Math.cos(ang) * 8, b.y + Math.sin(ang) * 8);
            ctx.lineTo(b.x + Math.cos(ang + 2.5) * 7, b.y + Math.sin(ang + 2.5) * 7);
            ctx.lineTo(b.x + Math.cos(ang - 2.5) * 7, b.y + Math.sin(ang - 2.5) * 7);
            ctx.closePath();
          }
          ctx.fill();
        }
        if (hd.label && hd.at?.visible) {
          const a = hd.pts[0];
          const b = hd.at;
          const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const lx = hd.mode === "rotate" ? b.x : b.x + ((b.x - a.x) / len) * 14;
          const ly = hd.mode === "rotate" ? b.y - 10 : b.y + ((b.y - a.y) / len) * 14;
          ctx.fillStyle = "rgba(20, 20, 24, 0.8)";
          ctx.beginPath();
          ctx.arc(lx, ly, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = hd.color;
          ctx.fillText(hd.label, lx, ly + 0.5);
        }
      }
    }

    const st = modal || drag?.st;
    if (modal?.driver) modal.driver.paint(ctx, q);
    if (st?.session?.elements && ws.prop.on) {
      // proportional editing: how far it reaches
      const c = st.session.pivot;
      const o = proj(st.delta?.move ? add(c, st.delta.move) : c);
      if (o.visible) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(o.x, o.y, ws.prop.radius / C.worldPerPixel(l, c, h), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (st?.hit && q.index === ws.pane.index) {
      const { x, y, kind } = st.hit;
      ctx.strokeStyle = ACTIVE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (kind === "vertex") ctx.rect(x - 7, y - 7, 14, 14);
      else if (kind === "middle") (ctx.moveTo(x, y - 9), ctx.lineTo(x + 8, y + 6), ctx.lineTo(x - 8, y + 6), ctx.closePath());
      else ctx.arc(x, y, 7, 0, Math.PI * 2);
      if (kind === "face") (ctx.moveTo(x + 2, y), ctx.arc(x, y, 2, 0, Math.PI * 2));
      ctx.stroke();
    }

    // box selection
    if (marquee && q.index === ws.pane.index) {
      ctx.fillStyle = "rgba(62, 142, 247, 0.12)";
      ctx.strokeStyle = "rgba(62, 142, 247, 0.9)";
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      const [a, b] = marquee.pts;
      ctx.beginPath();
      if (marquee.shape === "box") ctx.rect(Math.min(a.x, b.x) + 0.5, Math.min(a.y, b.y) + 0.5, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      else for (const s of marquee.pts) ctx.lineTo(s.x, s.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (ws.shape === "circle" && ws.tool === "select" && pointer && !modal && q.index === ws.pane.index) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, ws.brush, 0, Math.PI * 2);
      ctx.stroke();
    }

    // camera view: darken outside the render frame
    if (cameraView && sceneCam) {
      const r = model.renders?.[model.scenes[ws.scene].render];
      const ra = Array.isArray(r?.size) && r.size[1] ? r.size[0] / r.size[1] : 16 / 9;
      const fw = Math.min(w, h * ra);
      const x = (w - fw) / 2;
      ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
      if (x > 0) {
        ctx.fillRect(0, 0, x, h);
        ctx.fillRect(w - x, 0, x, h);
      }
      ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, 0.5, fw - 1, h - 1);
    }
    if (navShown(q)) paintNav(ctx, l, w, q.index === ws.pane.index ? hoverNav : null);
    if (ws.view.mode === "gpu") paintLabel(ctx, q);
  }

  function paintGrid(ctx, l, w, h) {
    const plane = ws.grid.plane;
    const { spec, center, extent, ppm } = G.gridView(ws.grid.spec, plane, l, h);
    const lines = G.gridLines(spec, plane, center, extent, ppm);
    const near = l.ortho ? -Infinity : Math.max(l.near, 1e-3);
    const depth = (p) => -dot(sub(p, l.eye), l.back);
    const draw = (segs, alpha, width) => {
      if (!segs.length || alpha <= 0) return;
      ctx.strokeStyle = `rgba(150, 150, 160, ${0.45 * alpha})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let [a, b] of segs) {
        const da = depth(a);
        const db = depth(b);
        if (da < near && db < near) continue;
        if (da < near) a = add(a, scale(sub(b, a), (near - da) / (db - da)));
        else if (db < near) b = add(b, scale(sub(a, b), (near - db) / (da - db)));
        const pa = C.project(l, a, w, h);
        const pb = C.project(l, b, w, h);
        if (!Number.isFinite(pa.x) || !Number.isFinite(pb.x)) continue;
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
      }
      ctx.stroke();
    };
    draw(lines.minor, lines.minorAlpha, 1);
    draw(lines.major, lines.majorAlpha, 1.25);
  }

  return {
    paint,
    key,
    startModal,
    startTool,
    startFly,
    get busy() {
      return !!(modal || fly || drag);
    },
    /** The pointer in the active pane, or null outside the viewport. */
    get pointer() {
      return pointer;
    },
    cancel() {
      endModal(false);
      endFly(false);
      if (drag?.kind === "gizmo") finishSession(drag.st, false);
      drag = null;
      marquee = null;
    },
  };
}

