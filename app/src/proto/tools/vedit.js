// Vector edit mode of the Proto Studio (docs/proto-studio.md ▸ Vectors): double-click a vector (or press Enter) to
// edit its vector network (engine/vector/network.js) like in Figma. Rectangles, ellipses, lines and shape vectors
// become network vectors on entry (tools/vector.js ▸ toVectorOp).
//
//   click a point / Shift-click             select points (drag: move them; a drag on empty canvas selects by area)
//   drag a handle                            move it; the opposite handle follows the point's mirroring (Alt: break)
//   double-click a point                     corner ↔ smooth
//   double-click a segment                   add a point there
//   Ctrl/Cmd-drag a segment                  bend it (the Bend tool)
//   Delete / Backspace                       delete the selected points (a point between two segments is healed)
//   arrow keys                               nudge points (Shift: 10 px)
//   Enter / Escape / click on empty canvas   leave edit mode
// Every gesture is ONE undo step (`node.update` of `net`; derive.js fits the box and the path data). The Design panel
// shows the selected points' corner radius, mirroring and arrowheads while the mode is on (`ws.vectorEdit`).
import { t } from "../../i18n/index.js";
import { field } from "../../engine/proto/schema.js";
import { toScreen } from "../camera.js";
import { netToPath, segCubic, nearestSeg, movePoints, setHandle, bendSeg, toggleSmooth, splitSeg, deletePoints, degree } from "../../engine/vector/network.js";
import { pathToData } from "../../engine/vector/path.js";
import { isMod } from "./common.js";
import { netUpdate } from "./vector.js";

const HIT = 6;

/** Maps between a layer's own coordinates and world coordinates (rotation about the box center). */
export function frameOf(ws, id) {
  const n = ws.model().nodes[id];
  const b = ws.box(id);
  if (!n || !b) return null;
  const w = field(n, "w")?.mode === "fixed" ? field(n, "w").value : b.w;
  const h = field(n, "h")?.mode === "fixed" ? field(n, "h").value : b.h;
  const rot = ((field(n, "rot") || 0) * Math.PI) / 180;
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

export function createVectorEditTool(ws) {
  let id = null;
  let net = null; // the network as stored (local coordinates)
  let sel = new Set();
  let st = null;
  let last = { t: 0, x: 0, y: 0 };
  let hot = null;

  const node = () => (id ? ws.model().nodes[id] : null);
  const fresh = () => {
    const n = node();
    net = n?.net || null;
    return net;
  };
  const changed = () => {
    ws.requestDraw();
    ws.refreshDesign?.();
  };
  const stageOf = (F, x, y) => {
    const w = F.toWorld(x, y);
    return toScreen(ws.view.camera, w.x, w.y);
  };

  function exit() {
    const keep = id;
    id = null;
    net = null;
    sel = new Set();
    st = null;
    ws.tools.set("move");
    if (keep && ws.model().nodes[keep]) ws.select([keep]);
  }

  function hit(F, p) {
    const hs = visibleHandles(net, sel);
    for (const hd of hs) {
      const s = stageOf(F, hd.x, hd.y);
      if (Math.hypot(s.x - p.x, s.y - p.y) <= HIT) return { kind: "handle", ...hd };
    }
    for (let i = net.pts.length - 1; i >= 0; i--) {
      const s = stageOf(F, net.pts[i].x, net.pts[i].y);
      if (Math.hypot(s.x - p.x, s.y - p.y) <= HIT) return { kind: "point", i };
    }
    const w = ws.toWorld(p.x, p.y);
    const l = F.toLocal(w.x, w.y);
    const near = nearestSeg(net, l.x, l.y);
    if (near && near.d * ws.view.camera.zoom <= HIT) return { kind: "seg", ...near };
    return null;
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

  const tool = {
    id: "vector-edit",
    cursor: "default",
    /** Starts editing layer `id` (already a network vector). */
    open(target) {
      id = target;
      sel = new Set();
      fresh();
      changed();
    },
    /** The design or the selection changed (undo, panels, collaborators): follow it, or leave when the layer is gone. */
    sync() {
      if (!id || st?.next) return;
      const n = node();
      if (!n?.net || n.shape || ws.selection.length !== 1 || ws.selection[0] !== id) {
        id = null;
        return ws.tools.set("move");
      }
      net = n.net;
      sel = new Set([...sel].filter((i) => i < net.pts.length));
    },
    get target() {
      return id;
    },
    get points() {
      return [...sel];
    },
    /** Applies point properties (Design panel). */
    setPoints(fn, label) {
      if (!fresh() || !sel.size) return;
      commit(fn(net, [...sel]), label);
    },
    down({ e, stage: p, world: w }) {
      if (e.button !== 0 || !fresh()) return false;
      const F = frameOf(ws, id);
      if (!F) return false;
      const now = performance.now();
      const dbl = now - last.t < 400 && Math.hypot(p.x - last.x, p.y - last.y) < 5;
      last = { t: now, x: p.x, y: p.y };
      const h = hit(F, p);
      const l = F.toLocal(w.x, w.y);
      if (!h) {
        st = { mode: "marquee", w0: w, rect: null, add: e.shiftKey, F };
        return true;
      }
      if (h.kind === "handle") {
        st = { mode: "handle", h, base: net, alt: e.altKey, F };
        return true;
      }
      if (h.kind === "point") {
        if (dbl) {
          commit(toggleSmooth(net, h.i), t("Toggle smooth point"));
          st = { mode: "none" };
          return true;
        }
        if (e.shiftKey) {
          if (sel.has(h.i)) sel.delete(h.i);
          else sel.add(h.i);
        } else if (!sel.has(h.i)) sel = new Set([h.i]);
        changed();
        st = { mode: "move", base: net, l0: l, ids: [...sel], F };
        return true;
      }
      // a segment
      if (dbl) {
        const res = splitSeg(net, h.seg, h.t);
        sel = new Set([res.index]);
        commit(res.net, t("Add point"));
        st = { mode: "none" };
        return true;
      }
      if (isMod(e)) {
        st = { mode: "bend", base: net, seg: h.seg, t: h.t, l0: l, F };
        return true;
      }
      const s = net.segs[h.seg];
      sel = e.shiftKey ? new Set([...sel, s.a, s.b]) : new Set([s.a, s.b]);
      changed();
      st = { mode: "move", base: net, l0: l, ids: [...sel], F };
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
      let next = null;
      if (st.mode === "move") {
        let dx = l.x - st.l0.x;
        let dy = l.y - st.l0.y;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        next = movePoints(st.base, st.ids, dx, dy);
      } else if (st.mode === "handle") {
        const p = st.base.pts[st.h.end === "a" ? st.base.segs[st.h.seg].a : st.base.segs[st.h.seg].b];
        next = setHandle(st.base, st.h.seg, st.h.end, [l.x - p.x, l.y - p.y], { mode: st.alt || e.altKey ? "none" : undefined });
        if (st.alt || e.altKey) {
          const pi = st.h.end === "a" ? next.segs[st.h.seg].a : next.segs[st.h.seg].b;
          next.pts[pi] = { ...next.pts[pi], m: "none" };
        }
      } else if (st.mode === "bend") next = bendSeg(st.base, st.seg, st.t, l.x - st.l0.x, l.y - st.l0.y);
      if (next) {
        st.next = next;
        ws.preview(netUpdate(ws.model(), id, next));
        net = next;
        ws.requestDraw();
      }
    },
    hover({ stage: p }) {
      if (!fresh()) return;
      const F = frameOf(ws, id);
      const h = F ? hit(F, p) : null;
      const nh = h?.kind === "point" ? h.i : null;
      ws.setCursor(h?.kind === "seg" ? "copy" : h ? "move" : "default");
      if (nh !== hot) {
        hot = nh;
        ws.requestDraw();
      }
    },
    up() {
      const s = st;
      st = null;
      if (!s) return;
      if (s.mode === "marquee") {
        ws.setMarquee(null);
        const F = s.F;
        if (!s.rect || s.rect.w * ws.view.camera.zoom < 3) {
          if (!s.add && !sel.size) return exit();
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
      if (s.next) commit(s.next, s.mode === "bend" ? t("Bend segment") : s.mode === "handle" ? t("Move handle") : t("Move points"));
    },
    key(e) {
      if (e.type !== "keydown" || !id) return false;
      if (e.key === "Escape" || e.key === "Enter") {
        exit();
        return true;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && sel.size && fresh()) {
        const next = deletePoints(net, [...sel]);
        sel = new Set();
        commit(next, t("Delete points"));
        return true;
      }
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (dir && sel.size && fresh()) {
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
      return false;
    },
    draw(ctx, s) {
      if (!id || !net) return;
      const F = st?.next ? st.F : frameOf(ws, id);
      if (!F) return;
      drawNet(ctx, s.cam, net, F.toWorld, { accent: s.accent, sel, handles: visibleHandles(net, sel), hot });
    },
    deactivate() {
      if (st?.mode === "marquee") ws.setMarquee(null);
      st = null;
      id = null;
      net = null;
      sel = new Set();
      ws.refreshDesign?.();
    },
  };
  return tool;
}

/** End points (one segment) of the selection, for the Design panel's arrowheads. */
export const endPoints = (net, idxs) => {
  const d = degree(net);
  return idxs.filter((i) => d[i] === 1);
};
