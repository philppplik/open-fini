// Vector edit mode of the Proto Studio (docs/proto-studio.md ▸ Vectors): double-click a vector (or press Enter) to
// edit its vector network (engine/vector/network.js) like in Figma. Rectangles, ellipses, lines and shape vectors
// become network vectors on entry (tools/vector.js ▸ toVectorOp).
//
// Tools inside the mode (the toolbar shows them instead of the drawing tools): Move (V), Pen (P), Bend (B), Cut (X),
// Corner radius (K). The mode starts with Move, which does nearly everything:
//   click a point / Shift-click             select points (drag: move them; a drag on empty canvas selects by area)
//   drag a point                             snaps to points, layers, guides and grids (Ctrl/Cmd: free; Shift: 45° steps)
//   drag a handle                            move it; the opposite handle follows the point's mirroring (Alt: break);
//                                            snaps to level, upright and in line with the others (Shift: 15° steps)
//   three or more points                     a transform box: scale (Shift: proportional, Alt: from the center), rotate
//                                            just outside its corners (Shift: 15° steps)
//   double-click a point                     corner ↔ smooth
//   double-click a segment                   add a point there
//   Ctrl/Cmd-drag a segment                  bend it (the Bend tool)
//   Delete / Backspace                       delete the selected points (a point between two segments is healed)
//   arrow keys                               nudge points (Shift: 10 px)
//   Enter / Done / click on empty canvas     leave edit mode
//   Escape                                   one step back: the drag, the pen's path, the tool, then the mode
// Every gesture is ONE undo step (`node.update` of `net`; derive.js fits the box and the path data). The Design panel
// shows the selected points' corner radius, mirroring and arrowheads while the mode is on (`ws.vectorEdit`).
import { t } from "../../i18n/index.js";
import { field } from "../../engine/proto/schema.js";
import { toScreen } from "../camera.js";
import { netToPath, cloneNet, segCubic, nearestSeg, addPoint, connect, incident, movePoints, setHandle, setPointProps, bendSeg, toggleSmooth, splitSeg, breakPoints, deletePoints, degree } from "../../engine/vector/network.js";
import { pointBox, scaleMatrix, rotateMatrix, transformPoints, cutAt, canJoin, joinPoints, handlesOf, snapVec, closedParts, combineParts, flattenNet } from "../../engine/vector/netedit.js";
import { pathToData } from "../../engine/vector/path.js";
import { snapTargets, snapRect } from "./snap.js";
import { isMod, modKey, snapBoxes, snapAngled, drawGuides, badge } from "./common.js";
import { netUpdate } from "./vector.js";

const HIT = 6;

/** Maps between a layer's own coordinates and world coordinates (rotation about the box center). */
export function frameOf(ws, id) {
  const n = ws.model().nodes[id];
  const b = ws.box(id);
  if (!n || !b) return null;
  const w = field(n, "w")?.mode === "fixed" ? field(n, "w").value : (b.rw ?? b.w);
  const h = field(n, "h")?.mode === "fixed" ? field(n, "h").value : (b.rh ?? b.h);
  const rot = ((b.rot ?? (field(n, "rot") || 0)) * Math.PI) / 180;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return {
    toWorld: (x, y) => ({ x: cx + c * (x - w / 2) - s * (y - h / 2), y: cy + s * (x - w / 2) + c * (y - h / 2) }),
    toLocal: (x, y) => ({ x: w / 2 + c * (x - cx) + s * (y - cy), y: h / 2 - s * (x - cx) + c * (y - cy) }),
    vecLocal: (dx, dy) => ({ x: c * dx + s * dy, y: -s * dx + c * dy }),
  };
}

/** Draws a network (local coordinates mapped by `map`) with its points; `sel` highlights points. */
export function drawNet(ctx, cam, net, map, { accent = "#0d99ff", sel = new Set(), handles = null, hot = null } = {}) {
  const S = (x, y) => {
    const w = map(x, y);
    return toScreen(cam, w.x, w.y);
  };
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const c of pathToData(netToPath(net))) {
    if (c[0] === "M") {
      const p = S(c[1], c[2]);
      ctx.moveTo(p.x, p.y);
    } else if (c[0] === "L") {
      const p = S(c[1], c[2]);
      ctx.lineTo(p.x, p.y);
    } else if (c[0] === "C") {
      const a = S(c[1], c[2]);
      const b = S(c[3], c[4]);
      const p = S(c[5], c[6]);
      ctx.bezierCurveTo(a.x, a.y, b.x, b.y, p.x, p.y);
    } else if (c[0] === "Z") ctx.closePath();
  }
  ctx.stroke();
  ctx.lineWidth = 1;
  // handles of the selected points (and of the segments next to them)
  for (const hd of handles || []) {
    const a = S(hd.px, hd.py);
    const b = S(hd.x, hd.y);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(b.x, b.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  net.pts.forEach((p, i) => {
    const a = S(p.x, p.y);
    const on = sel.has(i);
    if (on) {
      // a white ring: visible on fills in the accent color too
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(a.x, a.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = on ? accent : "#ffffff";
    ctx.beginPath();
    ctx.arc(a.x, a.y, i === hot ? 5 : 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
  ctx.restore();
}

/** Handles shown for a point selection: [{ seg, end, px, py, x, y }] in local coordinates. */
export function visibleHandles(net, sel) {
  const out = [];
  net.segs.forEach((s, k) => {
    for (const end of ["a", "b"]) {
      const pi = end === "a" ? s.a : s.b;
      const other = end === "a" ? s.b : s.a;
      if (!sel.has(pi) && !sel.has(other)) continue;
      const c = segCubic(net, k);
      const hp = end === "a" ? c[1] : c[2];
      const p = net.pts[pi];
      if (Math.abs(hp[0] - p.x) < 1e-9 && Math.abs(hp[1] - p.y) < 1e-9) continue;
      out.push({ seg: k, end, px: p.x, py: p.y, x: hp[0], y: hp[1] });
    }
  });
  return out;
}

/** The tools inside the edit mode (toolbar and single keys). The mode always starts with Move. */
export const SUB_TOOLS = Object.freeze(["move", "pen", "bend", "cut", "corner"]);
const SUB_KEYS = { v: "move", p: "pen", b: "bend", x: "cut", k: "corner" };
const CURSORS = { move: "default", pen: "crosshair", bend: "default", cut: "crosshair", corner: "default" };
const BOX_PAD = 10; // stage pixels between the points and their transform box
const BOX_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function createVectorEditTool(ws) {
  let id = null;
  let net = null; // the network as stored (local coordinates)
  let sel = new Set();
  let st = null;
  let last = { t: 0, x: 0, y: 0 };
  let hot = null;
  let sub = "move";
  let mod = false; // Ctrl/Cmd held: Move bends segments
  let pen = null; // the pen's next segment: { i, out? } from a point, or { at: [x, y], out? } before the first segment
  let guides = null;

  const node = () => (id ? ws.model().nodes[id] : null);
  const fresh = () => {
    const n = node();
    net = n?.net || null;
    return net;
  };
  const refreshBar = () => ws.tools?.refresh?.();
  const changed = () => {
    ws.requestDraw();
    ws.refreshDesign?.();
    refreshBar();
  };
  const stageOf = (F, x, y) => {
    const w = F.toWorld(x, y);
    return toScreen(ws.view.camera, w.x, w.y);
  };
  const zoom = () => ws.view.camera.zoom;

  function reset() {
    id = null;
    net = null;
    sel = new Set();
    st = null;
    pen = null;
    guides = null;
    sub = "move";
    mod = false;
  }
  function exit() {
    const keep = id;
    reset();
    ws.tools.set("move", { leave: true });
    if (keep && ws.model().nodes[keep]) ws.select([keep]);
  }

  /** The transform box of three or more selected points (local coordinates, with the padding), or null. */
  function boxOf() {
    if (sub !== "move" || sel.size < 3) return null;
    const b = pointBox(net, sel);
    if (!b || (b.w < 1e-6 && b.h < 1e-6)) return null;
    const p = BOX_PAD / zoom();
    return { b, x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p };
  }
  const handleAt = (B, k) => [B.x + (k.includes("w") ? 0 : k.includes("e") ? B.w : B.w / 2), B.y + (k.includes("n") ? 0 : k.includes("s") ? B.h : B.h / 2)];

  function hit(F, p) {
    const far = (x, y) => {
      const s = stageOf(F, x, y);
      return Math.hypot(s.x - p.x, s.y - p.y);
    };
    if (sub === "move" || sub === "bend") for (const hd of visibleHandles(net, sel)) if (far(hd.x, hd.y) <= HIT) return { kind: "handle", ...hd };
    for (let i = net.pts.length - 1; i >= 0; i--) if (far(net.pts[i].x, net.pts[i].y) <= HIT) return { kind: "point", i };
    const B = boxOf();
    if (B) {
      for (const k of BOX_HANDLES) if (far(...handleAt(B, k)) <= HIT) return { kind: "scale", k, box: B.b };
      for (const k of ["nw", "ne", "se", "sw"]) if (far(...handleAt(B, k)) <= HIT * 3) return { kind: "rotate", box: B.b };
    }
    const w = ws.toWorld(p.x, p.y);
    const l = F.toLocal(w.x, w.y);
    const near = nearestSeg(net, l.x, l.y);
    if (near && near.d * zoom() <= HIT) return { kind: "seg", ...near };
    return null;
  }

  /** Snaps a world position to other points of the vector, layers, ruler guides and layout grids (Ctrl/Cmd: free). */
  function snapped(F, w, e, exclude = new Set()) {
    guides = null;
    if (e.ctrlKey || e.metaKey) return w;
    const p = { x: Math.round(w.x), y: Math.round(w.y), w: 0, h: 0 };
    const dots = (st?.base || net).pts.filter((_, i) => !exclude.has(i)).map((q) => ({ ...F.toWorld(q.x, q.y), w: 0, h: 0 }));
    const base = snapTargets([...dots, ...snapBoxes(ws, node()?.parent ?? null, new Set([id]))]);
    const aids = ws.rulers?.snapTargets(p);
    const tol = 5 / zoom();
    // from the exact position, so a point off the pixel grid is reached too
    const raw = { ...w, w: 0, h: 0 };
    const s = snapAngled(ws, raw, snapRect(raw, aids ? { xs: [...base.xs, ...aids.xs], ys: [...base.ys, ...aids.ys] } : base, tol, { x: ["start"], y: ["start"] }), tol, "start");
    guides = s.guides;
    const mark = s.guides?.some((g) => g.mark);
    const on = (axis) => mark || s.guides?.some((g) => g.axis === axis);
    return { x: on("x") ? w.x + s.dx : p.x, y: on("y") ? w.y + s.dy : p.y };
  }

  const commit = (next, label) => {
    if (!next) return;
    if (!next.pts.length || !next.segs.length) {
      const gone = id;
      exit();
      return void ws.apply({ op: "node.delete", ids: [gone] }, t("Delete vector"));
    }
    ws.apply(netUpdate(ws.model(), id, next), label);
    fresh();
    changed();
  };
  const show = (next) => {
    st.next = next;
    ws.preview(netUpdate(ws.model(), id, next));
    net = next;
    ws.requestDraw();
  };
  const drop = () => {
    const was = st;
    st = null;
    guides = null;
    if (was?.mode === "marquee") ws.setMarquee(null);
    if (was?.next) ws.preview(null);
    fresh();
    ws.requestDraw();
  };

  // ---- pen inside the edit mode: continues from the selected point; every click is one undo step
  function penDown(F, p, w, e) {
    const h = hit(F, p);
    const from = pen;
    if (h?.kind === "seg") {
      const res = splitSeg(net, h.seg, h.t);
      sel = new Set([res.index]);
      pen = null;
      commit(res.net, t("Add point"));
      st = { mode: "none" };
      return;
    }
    let base = net;
    const start = () => {
      if (!from) return null;
      if (from.i !== undefined) return from.i;
      const res = addPoint(base, from.at[0], from.at[1]);
      base = res.net;
      return res.index;
    };
    if (h?.kind === "point") {
      if (!from || from.i === h.i) {
        sel = new Set([h.i]);
        pen = { i: h.i };
        st = { mode: "pen-start", F, o: net.pts[h.i] };
        return void changed();
      }
      const a = start();
      const res = connect(base, a, h.i, from.out);
      st = { mode: "pen", F, base: res.net, seg: res.seg, at: h.i, closing: true };
    } else {
      const s = snapped(F, w, e);
      const l = F.toLocal(s.x, s.y);
      if (!from) {
        pen = { at: [l.x, l.y] };
        st = { mode: "pen-start", F, o: l };
        return void ws.requestDraw();
      }
      const a = start();
      const res = addPoint(base, l.x, l.y, a);
      if (from.out) res.net.segs[res.seg].ta = [...from.out];
      st = { mode: "pen", F, base: res.net, seg: res.seg, at: res.index };
    }
    show(st.base);
  }
  function penUp(s) {
    if (s.mode === "pen-start") return;
    sel = new Set([s.at]);
    pen = s.closing ? null : { i: s.at, out: s.out };
    // a closed path is finished: back to Move points
    if (s.closing) {
      sub = "move";
      ws.setCursor(CURSORS.move);
    }
    commit(s.next, s.closing ? t("Join points") : t("Add point"));
  }

  const tool = {
    id: "vector-edit",
    cursor: "default",
    /** Starts editing layer `id` (already a network vector). */
    open(target) {
      reset();
      id = target;
      fresh();
      changed();
    },
    /** The tool inside the mode; holding Ctrl/Cmd shows Bend while Move is active. */
    get sub() {
      return sub === "move" && mod ? "bend" : sub;
    },
    setSub(next) {
      if (!id || !SUB_TOOLS.includes(next)) return;
      drop();
      sub = next;
      // the pen continues from the one selected point
      pen = next === "pen" && sel.size === 1 ? { i: [...sel][0] } : null;
      ws.setCursor(CURSORS[sub]);
      changed();
    },
    /** Leaves the mode (Done). */
    done: exit,
    /** What the toolbar can offer right now. */
    get can() {
      if (!id || !net) return {};
      const idxs = [...sel];
      const deg = idxs.length ? degree(net) : [];
      return { join: canJoin(net, idxs), split: idxs.some((i) => deg[i] > 1), combine: closedParts(net) > 1, flatten: closedParts(net) > 0 };
    },
    join() {
      if (!fresh() || !canJoin(net, [...sel])) return;
      const next = joinPoints(net, [...sel]);
      sel = new Set();
      commit(next, t("Join points"));
    },
    split() {
      if (!fresh() || !sel.size) return;
      commit(breakPoints(net, [...sel]), t("Break path"));
    },
    /** Combines the closed parts of the vector; "flatten" resolves its overlaps. */
    combine(op) {
      if (!fresh()) return;
      const next = op === "flatten" ? flattenNet(net, node().rule) : combineParts(net, op);
      if (!next) return void ws.app.toast(t("Nothing is left of the path."), "warning");
      sel = new Set();
      commit(next, op === "flatten" ? t("Flatten") : t("Boolean operation"));
    },
    /** The design or the selection changed (undo, panels, collaborators): follow it, or leave when the layer is gone. */
    sync() {
      if (!id || st?.next) return;
      const n = node();
      if (!n?.net || n.shape || ws.selection.length !== 1 || ws.selection[0] !== id) {
        reset();
        return ws.tools.set("move", { leave: true });
      }
      net = n.net;
      sel = new Set([...sel].filter((i) => i < net.pts.length));
      if (pen?.i !== undefined && !net.pts[pen.i]) pen = null;
      refreshBar();
    },
    get target() {
      return id;
    },
    get points() {
      return [...sel];
    },
    /** Applies point properties (Design panel); `live` only shows them. */
    setPoints(fn, label, { live = false } = {}) {
      if (!sel.size) return;
      const F = st?.mode === "live" ? st.F : frameOf(ws, id);
      st = null;
      if (!fresh()) return;
      const next = fn(net, [...sel]);
      if (!live) return commit(next, label);
      st = { mode: "live", F };
      show(next);
    },
    down({ e, stage: p, world: w }) {
      if (e.button !== 0) return false;
      st = null;
      if (!fresh()) return false;
      const F = frameOf(ws, id);
      if (!F) return false;
      const now = performance.now();
      const dbl = now - last.t < 400 && Math.hypot(p.x - last.x, p.y - last.y) < 5;
      last = { t: now, x: p.x, y: p.y };
      if (sub === "pen") {
        penDown(F, p, w, e);
        return true;
      }
      const h = hit(F, p);
      const l = F.toLocal(w.x, w.y);
      const base = net;
      if (!h) {
        st = { mode: "marquee", w0: w, rect: null, add: e.shiftKey, F };
        return true;
      }
      if (sub === "cut") {
        if (h.kind === "point" || h.kind === "seg") {
          sel = new Set();
          commit(cutAt(net, h.kind === "point" ? { point: h.i } : h), t("Break path"));
        }
        st = { mode: "none" };
        return true;
      }
      if (h.kind === "handle") {
        st = { mode: "handle", h, base, alt: e.altKey, F };
        return true;
      }
      if (h.kind === "scale" || h.kind === "rotate") {
        st = { mode: h.kind, h, base, l0: l, ids: [...sel], F };
        return true;
      }
      if (h.kind === "point") {
        if (sub === "bend") {
          sel = new Set([h.i]);
          changed();
          st = { mode: "pull", base, i: h.i, F };
          return true;
        }
        if (dbl && sub === "move") {
          commit(toggleSmooth(net, h.i), t("Toggle smooth point"));
          st = { mode: "none" };
          return true;
        }
        if (e.shiftKey) {
          if (sel.has(h.i)) sel.delete(h.i);
          else sel.add(h.i);
        } else if (!sel.has(h.i)) sel = new Set([h.i]);
        changed();
        st = sub === "corner" ? { mode: "corner", base, i: h.i, ids: sel.has(h.i) ? [...sel] : [h.i], F } : { mode: "move", base, l0: l, grab: h.i, ids: [...sel], F };
        return true;
      }
      // a segment
      if (sub === "bend" || (sub === "move" && isMod(e))) {
        st = { mode: "bend", base, seg: h.seg, t: h.t, l0: l, F };
        return true;
      }
      if (dbl && sub === "move") {
        const res = splitSeg(net, h.seg, h.t);
        sel = new Set([res.index]);
        commit(res.net, t("Add point"));
        st = { mode: "none" };
        return true;
      }
      const s = net.segs[h.seg];
      sel = e.shiftKey ? new Set([...sel, s.a, s.b]) : new Set([s.a, s.b]);
      changed();
      st = sub === "corner" ? { mode: "none" } : { mode: "move", base, l0: l, grab: s.a, ids: [...sel], F };
      return true;
    },
    move({ e, world: w }) {
      if (!st?.F || !id) return;
      // the frame of the drag's start: previews refit the layer's box
      const F = st.F;
      const l = F.toLocal(w.x, w.y);
      if (st.mode === "marquee") {
        st.rect = { x: Math.min(st.w0.x, w.x), y: Math.min(st.w0.y, w.y), w: Math.abs(w.x - st.w0.x), h: Math.abs(w.y - st.w0.y) };
        ws.setMarquee(st.rect);
        return;
      }
      if (st.mode === "pen-start") {
        const v = [l.x - st.o.x, l.y - st.o.y];
        if (pen && Math.hypot(...v) * zoom() > 2) pen.out = e.shiftKey ? snapVec(v, { step: 15 }) : v;
        return void ws.requestDraw();
      }
      if (st.mode === "pen") {
        const q = st.base.pts[st.at];
        let v = [l.x - q.x, l.y - q.y];
        if (Math.hypot(...v) * zoom() <= 2) return;
        if (e.shiftKey) v = snapVec(v, { step: 15 });
        st.out = v;
        const next = cloneNet(st.base);
        if (!st.closing) next.pts[st.at].m = e.altKey ? "none" : "mirror";
        return show(e.altKey ? next : setHandle(next, st.seg, "b", [-v[0], -v[1]], { mode: st.closing ? undefined : "none" }));
      }
      if (st.mode === "move") {
        const g = st.base.pts[st.grab];
        let dx = l.x - st.l0.x;
        let dy = l.y - st.l0.y;
        if (Math.hypot(dx, dy) * zoom() < 2 && !st.next) return; // a click, not a drag
        if (e.shiftKey) {
          // horizontal, vertical or diagonal
          const v = snapVec([dx, dy], { step: 45 });
          [dx, dy] = v;
          guides = null;
        } else {
          const q = F.toWorld(g.x + dx, g.y + dy);
          const s = snapped(F, q, e, new Set(st.ids));
          const to = F.toLocal(s.x, s.y);
          dx = to.x - g.x;
          dy = to.y - g.y;
        }
        show(movePoints(st.base, st.ids, dx, dy));
      } else if (st.mode === "scale") {
        const m = scaleMatrix(st.h.box, st.h.k, l.x - st.l0.x, l.y - st.l0.y, { keep: e.shiftKey, center: e.altKey });
        show(transformPoints(st.base, st.ids, m));
      } else if (st.mode === "rotate") {
        const b = st.h.box;
        const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        let a = Math.atan2(l.y - c.y, l.x - c.x) - Math.atan2(st.l0.y - c.y, st.l0.x - c.x);
        if (e.shiftKey) a = (Math.round((a * 12) / Math.PI) * Math.PI) / 12;
        st.label = `${Math.round((((((a * 180) / Math.PI) % 360) + 540) % 360) - 180)}°`;
        show(transformPoints(st.base, st.ids, rotateMatrix(c.x, c.y, a)));
      } else if (st.mode === "handle") {
        const s = st.base.segs[st.h.seg];
        const pi = st.h.end === "a" ? s.a : s.b;
        const p = st.base.pts[pi];
        const free = st.alt || e.altKey;
        // horizontal, vertical, or in line with the point's other handles; Shift: steps of 15°
        const along = [0, 90, 180, 270, ...handlesOf(st.base, pi).filter((x) => x.len && (x.seg !== st.h.seg || x.end !== st.h.end)).map((x) => x.deg + 180)];
        const v = snapVec([l.x - p.x, l.y - p.y], e.shiftKey ? { step: 15 } : e.ctrlKey || e.metaKey ? {} : { along });
        const next = setHandle(st.base, st.h.seg, st.h.end, v, { mode: free ? "none" : undefined });
        if (free) next.pts[pi] = { ...next.pts[pi], m: "none" };
        show(next);
      } else if (st.mode === "pull") {
        // the Bend tool pulls mirrored handles out of a point, towards the neighbor the pointer goes to
        const p = st.base.pts[st.i];
        const v = [l.x - p.x, l.y - p.y];
        if (Math.hypot(...v) * zoom() < 2 && !st.next) return;
        const inc = incident(st.base, st.i);
        if (!inc.length) return;
        const toward = (k) => {
          const s = st.base.segs[k];
          const o = st.base.pts[s.a === st.i ? s.b : s.a];
          return ((o.x - p.x) * v[0] + (o.y - p.y) * v[1]) / (Math.hypot(o.x - p.x, o.y - p.y) || 1);
        };
        st.k ??= inc.reduce((a, b) => (toward(b) > toward(a) ? b : a));
        const next = setHandle(st.base, st.k, st.base.segs[st.k].a === st.i ? "a" : "b", e.shiftKey ? snapVec(v, { step: 15 }) : v, { mode: "mirror" });
        next.pts[st.i] = { ...next.pts[st.i], m: "mirror" };
        show(next);
      } else if (st.mode === "corner") {
        const p = st.base.pts[st.i];
        const d = Math.hypot(l.x - p.x, l.y - p.y);
        if (d * zoom() < 2 && !st.next) return;
        const r = e.ctrlKey || e.metaKey ? Math.round(d * 100) / 100 : Math.round(d);
        st.label = `${r} px`;
        show(setPointProps(st.base, st.ids, { r }));
      } else if (st.mode === "bend") show(bendSeg(st.base, st.seg, st.t, l.x - st.l0.x, l.y - st.l0.y));
    },
    hover({ e, stage: p, world: w }) {
      if (st || !fresh()) return;
      const held = isMod(e);
      if (held !== mod) {
        mod = held;
        refreshBar();
      }
      const F = frameOf(ws, id);
      const h = F ? hit(F, p) : null;
      const nh = h?.kind === "point" ? h.i : null;
      if (sub === "move") ws.setCursor(h?.kind === "seg" ? "copy" : h?.kind === "scale" ? `${h.k}-resize` : h?.kind === "rotate" ? "grab" : h ? "move" : "default");
      else ws.setCursor(sub === "corner" ? (h?.kind === "point" ? "ew-resize" : "default") : CURSORS[sub]);
      if (sub === "pen") {
        const s = h || !F ? w : snapped(F, w, e);
        if (h) guides = null;
        tool.cursorAt = s;
        ws.requestDraw();
      }
      if (nh !== hot) {
        hot = nh;
        ws.requestDraw();
      }
    },
    up() {
      const s = st;
      st = null;
      guides = null;
      if (!s) return;
      if (s.mode === "marquee") {
        ws.setMarquee(null);
        const F = s.F;
        if (!s.rect || s.rect.w * zoom() < 3) {
          if (!s.add && !sel.size && sub === "move") return exit();
          if (!s.add) sel = new Set();
          return changed();
        }
        const inside = new Set(s.add ? sel : []);
        fresh().pts.forEach((pt, i) => {
          const q = F.toWorld(pt.x, pt.y);
          if (q.x >= s.rect.x && q.x <= s.rect.x + s.rect.w && q.y >= s.rect.y && q.y <= s.rect.y + s.rect.h) inside.add(i);
        });
        sel = inside;
        return changed();
      }
      if (s.mode === "pen" || s.mode === "pen-start") return penUp(s);
      if (s.mode === "pull" && !s.next) return commit(toggleSmooth(fresh(), s.i), t("Toggle smooth point"));
      if (s.next) commit(s.next, { bend: t("Bend segment"), pull: t("Move handle"), handle: t("Move handle"), corner: t("Corner radius"), scale: t("Transform points"), rotate: t("Transform points") }[s.mode] || t("Move points"));
    },
    /** Takes a running drag back (Escape, a lost pointer). */
    cancel() {
      if (id && st) drop();
    },
    key(e) {
      if (!id) return false;
      if (e.key === modKey()) {
        const held = e.type === "keydown";
        if (held !== mod) {
          mod = held;
          refreshBar();
        }
        return false;
      }
      if (e.type !== "keydown") return false;
      if (e.key === "Escape") {
        // one step back at a time: the drag, the pen's path, the tool, the mode
        if (st) drop();
        else if (pen) {
          pen = null;
          ws.requestDraw();
        } else if (sub !== "move") tool.setSub("move");
        else exit();
        return true;
      }
      if (st?.F && st.mode !== "live") return true; // no edits in the middle of a drag
      if (e.key === "Enter") {
        exit();
        return true;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && sel.size && fresh()) {
        const next = deletePoints(net, [...sel]);
        sel = new Set();
        pen = null;
        commit(next, t("Delete points"));
        return true;
      }
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (dir && !sel.size) return true; // the layer itself does not move while its points are edited
      if (dir && fresh()) {
        const k = e.shiftKey ? 10 : 1;
        const F = frameOf(ws, id);
        const v = F.vecLocal(dir[0] * k, dir[1] * k);
        commit(movePoints(net, [...sel], v.x, v.y), t("Move points"));
        return true;
      }
      if (e.key.toLowerCase() === "a" && isMod(e) && fresh()) {
        sel = new Set(net.pts.map((_, i) => i));
        changed();
        return true;
      }
      const next = !isMod(e) && !e.altKey && !e.shiftKey ? SUB_KEYS[e.key.toLowerCase()] : null;
      if (next) {
        tool.setSub(next);
        return true;
      }
      return false;
    },
    draw(ctx, s) {
      if (!id || !net) return;
      const F = st?.next ? st.F : frameOf(ws, id);
      if (!F) return;
      const S = (x, y) => {
        const w = F.toWorld(x, y);
        return toScreen(s.cam, w.x, w.y);
      };
      drawGuides(ctx, s.cam, guides);
      drawNet(ctx, s.cam, net, F.toWorld, { accent: s.accent, sel, handles: visibleHandles(net, sel), hot });
      const B = st && st.mode !== "scale" ? null : boxOf();
      if (B) {
        ctx.strokeStyle = s.accent;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ["nw", "ne", "se", "sw"].forEach((k, i) => {
          const q = S(...handleAt(B, k));
          if (i) ctx.lineTo(q.x, q.y);
          else ctx.moveTo(q.x, q.y);
        });
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#ffffff";
        for (const k of BOX_HANDLES) {
          const q = S(...handleAt(B, k));
          ctx.fillRect(q.x - 3, q.y - 3, 6, 6);
          ctx.strokeRect(q.x - 3, q.y - 3, 6, 6);
        }
      }
      if (pen && sub === "pen" && st?.mode !== "pen") {
        const o = pen.i !== undefined ? net.pts[pen.i] : { x: pen.at[0], y: pen.at[1] };
        if (o) {
          const a = S(o.x, o.y);
          const c = pen.out ? S(o.x + pen.out[0], o.y + pen.out[1]) : a;
          const to = !st && tool.cursorAt ? toScreen(s.cam, tool.cursorAt.x, tool.cursorAt.y) : c;
          ctx.strokeStyle = s.accent;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.bezierCurveTo(c.x, c.y, to.x, to.y, to.x, to.y);
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      if (st?.label && st.next) {
        const i = st.i ?? st.ids[0];
        const q = S(net.pts[i].x, net.pts[i].y);
        badge(ctx, q.x, q.y - 20, st.label, s.accent);
      }
    },
    deactivate() {
      if (st?.mode === "marquee") ws.setMarquee(null);
      if (st?.next) ws.preview(null);
      reset();
      ws.refreshDesign?.();
      refreshBar();
    },
  };
  return tool;
}

/** End points (one segment) of the selection, for the Design panel's arrowheads. */
export const endPoints = (net, idxs) => {
  const d = degree(net);
  return idxs.filter((i) => d[i] === 1);
};
