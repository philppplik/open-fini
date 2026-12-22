// Pen (P) and Pencil (Shift+P) of the Proto Studio (docs/proto-studio.md ▸ Vectors). Both draw vector networks
// (engine/vector/network.js) that land as ONE `vector` layer and ONE undo step.
//
// Pen: click for corner points, drag for smooth points (mirrored handles; Alt while dragging moves only the outgoing
// one); click any earlier point to connect to it (a closed loop becomes a filled region); Ctrl/Cmd-drag a segment
// bends it, Ctrl/Cmd-click a point switches corner and smooth. With one vector or line selected, a click on one of its
// open ends continues that path and a click on one of its segments adds a point. Enter, Escape or a tool change
// finishes the path, Backspace takes the last point back.
// Pencil: drag a freehand line; it is fitted with smooth curves; ending near the start closes it.
import { t } from "../../i18n/index.js";
import { toScreen } from "../camera.js";
import { emptyNet, addPoint, connect, degree, ends, nearestSeg, splitSeg, bendSeg, toggleSmooth, setHandle, cloneNet, netFromPath } from "../../engine/vector/network.js";
import { fitSubpath } from "../../engine/vector/fit.js";
import { placement, layerName } from "./draw.js";
import { isMod } from "./common.js";
import { createVector, editNet, toVectorOp, netUpdate, canEdit } from "./vector.js";
import { frameOf, drawNet, visibleHandles } from "./vedit.js";
import { batch } from "./edit.js";

const HIT = 6;
const FILL = [{ type: "solid", color: "#d4d4d8" }];
const world = { toWorld: (x, y) => ({ x, y }), toLocal: (x, y) => ({ x, y }) };
const r2 = (v) => Math.round(v * 100) / 100;

/** Adds a vector drawn in world units to the frame under `at` and selects it. */
function place(ws, net, at, fields, label) {
  const where = placement(ws, at);
  const pb = where.parent != null ? ws.box(where.parent) : null;
  const op = createVector(where.parent, ws.page, net, { x: pb?.x || 0, y: pb?.y || 0 }, { name: layerName(ws.model(), "vector", ws.page), ...fields }, where.index);
  if (where.flow) {
    delete op.fields.x;
    delete op.fields.y;
  }
  const res = ws.apply(op, label);
  if (res?.ids?.[0]) ws.select([res.ids[0]]);
}

export function createPenTool(ws) {
  /** the path being drawn: { id (continued layer or null), F, net, last, out (handle of the next segment), steps } */
  let s = null;
  let drag = null;
  let cursor = null;

  const near = (F, net, p) => {
    const at = (q) => {
      const w = F.toWorld(q.x, q.y);
      const c = toScreen(ws.view.camera, w.x, w.y);
      return Math.hypot(c.x - p.x, c.y - p.y) <= HIT;
    };
    for (let i = net.pts.length - 1; i >= 0; i--) if (at(net.pts[i])) return { point: i };
    const w = ws.toWorld(p.x, p.y);
    const l = F.toLocal(w.x, w.y);
    const n = nearestSeg(net, l.x, l.y);
    return n && at(n) ? { seg: n.seg, t: n.t } : null;
  };
  const push = (next) => {
    s.steps.push({ net: s.net, last: s.last, out: s.out });
    Object.assign(s, next);
  };

  function finish(back = true) {
    const c = s;
    s = null;
    drag = null;
    ws.requestDraw();
    if (c && c.net.segs.length && c.steps.length) {
      if (c.id) {
        const m = ws.model();
        if (m.nodes[c.id]) {
          ws.apply(batch([toVectorOp(m, c.id), netUpdate(m, c.id, c.net)]), t("Edit path"));
          ws.select([c.id]);
        }
      } else place(ws, c.net, c.net.pts[0], { fills: c.net.regions?.length ? FILL : [] }, t("Draw path"));
    }
    if (back) ws.tools.set("move");
  }

  /** A press without a path: continue the selected one at an open end, or add a point to it. */
  function resume(p) {
    const id = ws.selection.length === 1 ? ws.selection[0] : null;
    const n = id && ws.model().nodes[id];
    if (!canEdit(n) || (n.type !== "vector" && n.type !== "line")) return false;
    const F = frameOf(ws, id);
    const net = F && editNet(ws.model(), id);
    const h = net && near(F, net, p);
    if (!h) return false;
    if (h.point !== undefined) {
      if (degree(net)[h.point] !== 1) return false;
      s = { id, F, net, last: h.point, out: null, steps: [] };
    } else ws.apply(batch([toVectorOp(ws.model(), id), netUpdate(ws.model(), id, splitSeg(net, h.seg, h.t).net)]), t("Add point"));
    return true;
  }

  return {
    id: "pen",
    cursor: "crosshair",
    down({ e, stage: p, world: w }) {
      if (ws.readOnly || e.button !== 0) return false;
      if (!s) {
        if (resume(p)) return void ws.requestDraw();
        s = { id: null, F: world, net: emptyNet(), last: null, out: null, steps: [] };
      }
      const l = s.F.toLocal(w.x, w.y);
      const h = s.net.pts.length ? near(s.F, s.net, p) : null;
      if (isMod(e)) {
        if (h?.point !== undefined) push({ net: toggleSmooth(s.net, h.point) });
        else if (h) {
          drag = { bend: h, base: s.net, l };
          push({});
        }
        return void ws.requestDraw();
      }
      if (h?.point !== undefined) {
        if (h.point === s.last || s.last == null) return;
        const res = connect(s.net, s.last, h.point, s.out);
        push({ net: res.net, last: h.point, out: null });
        drag = { seg: res.seg, point: h.point, closing: true };
        return void ws.requestDraw();
      }
      const res = addPoint(s.net, r2(l.x), r2(l.y), s.last);
      if (res.seg != null && s.out) res.net.segs[res.seg].ta = [...s.out];
      push({ net: res.net, last: res.index, out: null });
      drag = { seg: res.seg, point: res.index };
      ws.requestDraw();
    },
    move({ e, world: w }) {
      cursor = w;
      if (s && drag) {
        const l = s.F.toLocal(w.x, w.y);
        if (drag.bend) s.net = bendSeg(drag.base, drag.bend.seg, drag.bend.t, l.x - drag.l.x, l.y - drag.l.y);
        else {
          const q = s.net.pts[drag.point];
          const v = [l.x - q.x, l.y - q.y];
          if (Math.hypot(...v) * ws.view.camera.zoom > 2) {
            const net = cloneNet(s.net);
            net.pts[drag.point].m = e.altKey ? "none" : "mirror";
            s.net = drag.seg != null && !e.altKey ? setHandle(net, drag.seg, "b", [-v[0], -v[1]], { mode: drag.closing ? undefined : "none" }) : net;
            s.out = v;
          }
        }
      }
      ws.requestDraw();
    },
    hover({ stage: p, world: w }) {
      cursor = w;
      ws.setHover(null);
      if (!s) return;
      const h = near(s.F, s.net, p);
      s.hot = h?.point ?? null;
      ws.requestDraw();
    },
    up() {
      const closing = drag?.closing;
      drag = null;
      if (closing) finish();
    },
    key(e) {
      if (!s || e.type === "keyup") return false;
      if (e.key === "Enter" || e.key === "Escape") {
        finish();
        return true;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        const prev = s.steps.pop();
        if (!prev || !prev.net.pts.length) s = null;
        else Object.assign(s, prev);
        ws.requestDraw();
        return true;
      }
      return false;
    },
    draw(ctx, o) {
      const accent = o.accent || "#0d99ff";
      if (!s) {
        // the open ends a click would continue
        const n = ws.selection.length === 1 ? ws.model().nodes[ws.selection[0]] : null;
        if (!canEdit(n) || (n.type !== "vector" && n.type !== "line")) return;
        const F = frameOf(ws, n.id);
        const net = F && editNet(ws.model(), n.id);
        if (net) for (const q of ends(net)) dot(ctx, o.cam, F.toWorld(q.x, q.y), accent);
        return;
      }
      const last = s.last != null ? s.net.pts[s.last] : null;
      if (last && cursor && !drag) {
        const a = s.F.toWorld(last.x, last.y);
        const p0 = toScreen(o.cam, a.x, a.y);
        const p3 = toScreen(o.cam, cursor.x, cursor.y);
        const c = s.out ? s.F.toWorld(last.x + s.out[0], last.y + s.out[1]) : a;
        const p1 = toScreen(o.cam, c.x, c.y);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.bezierCurveTo(p1.x, p1.y, p3.x, p3.y, p3.x, p3.y);
        ctx.stroke();
      }
      const sel = new Set(s.last != null ? [s.last] : []);
      const handles = visibleHandles(s.net, sel);
      if (last && s.out) handles.push({ px: last.x, py: last.y, x: last.x + s.out[0], y: last.y + s.out[1] });
      drawNet(ctx, o.cam, s.net, s.F.toWorld, { accent, sel, handles, hot: s.hot });
    },
    deactivate() {
      finish(false);
      cursor = null;
    },
  };
}

function dot(ctx, cam, w, accent) {
  const a = toScreen(cam, w.x, w.y);
  ctx.strokeStyle = accent;
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/** A freehand stroke (world points) as a network: smooth curves within `tolerance`. */
export function pencilNet(points, closed, tolerance) {
  return netFromPath({ subpaths: [fitSubpath(points, { closed, tolerance })] });
}

export function createPencilTool(ws) {
  let pts = null;
  return {
    id: "pencil",
    cursor: "crosshair",
    down({ e, world: w }) {
      if (ws.readOnly || e.button !== 0) return false;
      pts = [[w.x, w.y]];
    },
    move({ world: w }) {
      if (!pts) return;
      const q = pts[pts.length - 1];
      if (Math.hypot(w.x - q[0], w.y - q[1]) * ws.view.camera.zoom >= 1.5) pts.push([w.x, w.y]);
      ws.requestDraw();
    },
    hover() {
      ws.setHover(null);
    },
    up() {
      const list = pts;
      pts = null;
      ws.requestDraw();
      if (!list || list.length < 2) return;
      const zoom = ws.view.camera.zoom;
      const a = list[0];
      const b = list[list.length - 1];
      const closed = list.length > 8 && Math.hypot(a[0] - b[0], a[1] - b[1]) * zoom <= 8;
      const net = pencilNet(list, closed, 2 / zoom);
      // the tool stays active for the next stroke
      if (net.segs.length) place(ws, net, { x: a[0], y: a[1] }, { fills: [], strokes: [{ color: "#18181b", w: 2, align: "center", cap: "round", join: "round" }] }, t("Draw freehand line"));
    },
    draw(ctx, o) {
      if (!pts) return;
      ctx.strokeStyle = o.accent || "#0d99ff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      pts.forEach(([x, y], i) => {
        const p = toScreen(o.cam, x, y);
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.stroke();
    },
    deactivate() {
      pts = null;
    },
  };
}
