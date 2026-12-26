// Scene Studio path editing in the viewer (docs/scene-studio.md ▸ Paths): draws and edits the points of a path shape,
// a path mask or a motion path on the picture. Loaded on first use.
//
//   createPathTool(ui, { toScreen, toSeq, matrixOf }) → { start(target), stop(), active, draw(ctx, k), down(e, pt), move, key(e) }
//     target: { id, what: "shape" | "mask" | "motion" | "new" }      "new" draws a new path shape
// While drawing: click adds a corner, drag pulls handles, clicking the first point closes the path, Enter or Escape
// ends it. While editing: drag points and handles, double-click a point to switch corner / smooth, Alt-click removes
// it, click on the line adds one. Every change is one undo step.
// Invariant: points are edited in sequence pixels and written back into the clip's own box, so transform, keyframes and
// parents of the clip stay as they are.
import * as M from "./model.js";
import { parsePath, pathBox } from "./paths.js";
import { mul, invert, apply } from "./rig.js";

const r2 = (v) => Math.round(v * 100) / 100;

/** Path data → [{ x, y, i: [dx, dy] | null, o: [dx, dy] | null }] per sub-path, and back. */
export function toNodes(d) {
  return parsePath(d).map((s) => {
    const nodes = [{ x: s.x, y: s.y, i: null, o: null }];
    let px = s.x;
    let py = s.y;
    for (let j = 0; j < s.c.length; j += 6) {
      const [x1, y1, x2, y2, x, y] = s.c.slice(j, j + 6);
      // a straight segment has its handles on the line at a third: no handles
      const straight = Math.hypot(x1 - (px + (x - px) / 3), y1 - (py + (y - py) / 3)) < 1e-3 && Math.hypot(x2 - (px + ((x - px) * 2) / 3), y2 - (py + ((y - py) * 2) / 3)) < 1e-3;
      if (!straight) nodes[nodes.length - 1].o = [x1 - px, y1 - py];
      nodes.push({ x, y, i: straight ? null : [x2 - x, y2 - y], o: null });
      px = x;
      py = y;
    }
    if (s.closed && nodes.length > 1) {
      const last = nodes.pop();
      nodes[0].i = last.i;
    }
    return { nodes, closed: s.closed };
  });
}
export function toPath(subs) {
  return subs
    .map(({ nodes, closed }) => {
      let d = `M${r2(nodes[0].x)} ${r2(nodes[0].y)}`;
      const seg = (a, b) => {
        d += a.o || b.i ? `C${[a.x + (a.o?.[0] || 0), a.y + (a.o?.[1] || 0), b.x + (b.i?.[0] || 0), b.y + (b.i?.[1] || 0), b.x, b.y].map(r2).join(" ")}` : `L${r2(b.x)} ${r2(b.y)}`;
      };
      for (let j = 1; j < nodes.length; j++) seg(nodes[j - 1], nodes[j]);
      if (closed) {
        if (nodes[nodes.length - 1].o || nodes[0].i) seg(nodes[nodes.length - 1], nodes[0]);
        d += "Z";
      }
      return d;
    })
    .join("");
}

export function createPathTool(ui, { matrixOf }) {
  let target = null;
  let subs = []; // in sequence pixels (motion paths: in the parent's space)
  let sel = null; // { s, n }
  let drawing = null; // the sub-path being drawn
  let known = ""; // the path data `subs` came from

  // the clip's path data and the matrix path units → sequence pixels
  function source() {
    const m = ui.seqModel();
    const c = m.clips[target.id];
    if (!c) return null;
    const { matrix, w, h, parent } = matrixOf(c);
    if (target.what === "motion") return { d: c.mp?.d || "", k: mul(parent, [1, 0, 0, 1, startOf(c)[0], startOf(c)[1]]) };
    if (target.what === "mask") {
      const k = c.mask;
      if (k?.shape !== "path") return null;
      const v = (x) => (typeof x === "number" ? x : x?.kf?.[0]?.v ?? 0);
      return { d: k.d, k: mul(matrix, [(v(k.w) * w) / k.vw, 0, 0, (v(k.h) * h) / k.vh, -w / 2 + v(k.x) * w, -h / 2 + v(k.y) * h]) };
    }
    if (c.shape?.kind !== "path") return null;
    return { d: c.shape.d, k: mul(matrix, [w / c.shape.vw, 0, 0, h / c.shape.vh, -w / 2, -h / 2]) };
  }
  // a motion path begins at the clip's position: its own first point is moved there
  function startOf(c) {
    const p = c.mp ? parsePath(c.mp.d)[0] : null;
    const v = (x) => (typeof x === "number" ? x : x.kf[0].v);
    return [v(c.x) - (p?.x || 0), v(c.y) - (p?.y || 0)];
  }

  function load() {
    if (drawing) return true;
    const src = source();
    if (!src) return false;
    const key = src.d + src.k.map(r2).join();
    if (key === known) return true;
    known = key;
    subs = toNodes(src.d).map((s) => ({ ...s, nodes: s.nodes.map((n) => moved(n, src.k)) }));
    return true;
  }
  const moved = (n, k) => {
    const [x, y] = apply(k, n.x, n.y);
    const v = (h) => (h ? [k[0] * h[0] + k[2] * h[1], k[1] * h[0] + k[3] * h[1]] : null);
    return { x, y, i: v(n.i), o: v(n.o) };
  };

  function commit(label = "Edit Path") {
    const m = ui.seqModel();
    const c = m.clips[target.id];
    const src = source();
    if (!c || !src) return;
    const back = invert(src.k);
    const local = subs.filter((s) => s.nodes.length > 1).map((s) => ({ ...s, nodes: s.nodes.map((n) => moved(n, back)) }));
    if (!local.length) return;
    const d = toPath(local);
    let next;
    if (target.what === "motion") {
      const n = local[0].nodes[0];
      const o = parsePath(c.mp.d)[0];
      // the first point carries the clip: when it moves, the clip's position moves along
      next = { ...m, clips: { ...m.clips, [c.id]: M.normalizeClip(m, { ...c, x: shift(c.x, n.x - o.x), y: shift(c.y, n.y - o.y), mp: { ...c.mp, d } }) } };
    } else if (target.what === "mask") next = M.updateClip(m, c.id, { mask: { ...c.mask, d } });
    else next = M.updateClip(m, c.id, { shape: { d } });
    ui.commitSeq(label, next, { coalesce: drag ? `scene:path:${c.id}:${drag}` : undefined });
    known = "";
  }
  const shift = (v, by) => (typeof v === "number" ? v + by : { kf: v.kf.map((k) => ({ ...k, v: k.v + by })) });

  // the finished drawing becomes a shape whose box is the path's bounding box
  function finish() {
    const s = drawing;
    drawing = null;
    if (!s || s.nodes.length < 2) return stop();
    const d0 = toPath([s]);
    const b = pathBox(d0);
    const w = Math.max(1, b.w);
    const h = Math.max(1, b.h);
    const d = toPath([{ ...s, nodes: s.nodes.map((n) => ({ ...n, x: n.x - b.x, y: n.y - b.y })) }]);
    if (target.what === "motion-new") {
      const m = ui.seqModel();
      const c = m.clips[target.id];
      ui.commitSeq("Motion Path", { ...m, clips: { ...m.clips, [c.id]: M.normalizeClip(m, { ...c, x: s.nodes[0].x, y: s.nodes[0].y, mp: { d: d0, p: { kf: [{ t: 0, v: 0, e: "easeInOut" }, { t: c.dur, v: 1 }] } } }) } });
      target = { id: c.id, what: "motion" };
      return ui.requestDraw();
    }
    const id = ui.addClipAtPlayhead({ type: "shape", x: b.x + w / 2, y: b.y + h / 2, shape: { kind: "path", d, vw: w, vh: h, w, h, fill: s.closed ? "#3b82f6" : null, stroke: s.closed ? null : "#ffffff", strokeW: s.closed ? 0 : 8 } }, "Draw Path");
    target = { id, what: "shape" };
    known = "";
    ui.requestDraw();
  }

  function start(t) {
    target = t;
    known = "";
    sel = null;
    drawing = null;
    subs = [];
    if (t.what === "new" || t.what === "motion-new") drawing = { nodes: [], closed: false };
    ui.requestDraw();
  }
  function stop() {
    if (drawing?.nodes.length > 1) return finish();
    target = null;
    drawing = null;
    sel = null;
    ui.requestDraw();
  }

  let drag = null;
  let dragN = 0;

  return {
    start,
    stop,
    get active() {
      return !!target;
    },
    get target() {
      return target;
    },
    get drawing() {
      return !!drawing;
    },
    /** Paints the path with its points; `k` = canvas pixels per sequence pixel. */
    draw(o, k) {
      if (!target || !load()) return;
      const list = drawing ? [drawing] : subs;
      o.save();
      o.setTransform(k, 0, 0, k, 0, 0);
      o.lineWidth = 1.5 / k;
      o.strokeStyle = "#4da3ff";
      for (const s of list) {
        if (!s.nodes.length) continue;
        const pts = parsePath(toPath([s]))[0];
        o.beginPath();
        if (pts) {
          o.moveTo(pts.x, pts.y);
          for (let j = 0; j < pts.c.length; j += 6) o.bezierCurveTo(...pts.c.slice(j, j + 6));
        }
        o.stroke();
      }
      list.forEach((s, si) =>
        s.nodes.forEach((n, ni) => {
          const on = sel && sel.s === si && sel.n === ni;
          o.strokeStyle = "#4da3ff";
          for (const hd of [n.i, n.o]) {
            if (!hd) continue;
            o.beginPath();
            o.moveTo(n.x, n.y);
            o.lineTo(n.x + hd[0], n.y + hd[1]);
            o.stroke();
            o.beginPath();
            o.arc(n.x + hd[0], n.y + hd[1], 4 / k, 0, Math.PI * 2);
            o.fillStyle = "#4da3ff";
            o.fill();
          }
          o.fillStyle = on ? "#ffd84d" : "#fff";
          o.strokeStyle = "#1e3a8a";
          const r = 5 / k;
          o.beginPath();
          if (n.i || n.o) o.arc(n.x, n.y, r, 0, Math.PI * 2);
          else o.rect(n.x - r, n.y - r, r * 2, r * 2);
          o.fill();
          o.stroke();
        }),
      );
      o.restore();
    },
    /** Pointer down at (x, y) in sequence pixels; `z` = sequence pixels per screen pixel. True when it was used. */
    down(e, x, y, z) {
      if (!target || !load()) return false;
      const reach = 9 * z;
      if (drawing) {
        const f = drawing.nodes[0];
        if (f && drawing.nodes.length > 2 && Math.hypot(f.x - x, f.y - y) < reach) {
          drawing.closed = true;
          finish();
          return true;
        }
        drawing.nodes.push({ x, y, i: null, o: null });
        drag = { new: true };
        ui.requestDraw();
        return true;
      }
      for (let s = 0; s < subs.length; s++)
        for (let n = 0; n < subs[s].nodes.length; n++) {
          const q = subs[s].nodes[n];
          for (const side of ["i", "o"])
            if (q[side] && Math.hypot(q.x + q[side][0] - x, q.y + q[side][1] - y) < reach) {
              drag = ++dragN;
              sel = { s, n, side };
              return true;
            }
          if (Math.hypot(q.x - x, q.y - y) < reach) {
            sel = { s, n };
            if (e.altKey) {
              if (subs[s].nodes.length > 2) subs[s].nodes.splice(n, 1);
              sel = null;
              commit("Remove Point");
              return true;
            }
            if (e.detail > 1) {
              // corner ↔ smooth: handles along the line between the neighbors
              if (q.i || q.o) q.i = q.o = null;
              else {
                const a = subs[s].nodes[n - 1] || (subs[s].closed ? subs[s].nodes[subs[s].nodes.length - 1] : q);
                const b = subs[s].nodes[n + 1] || (subs[s].closed ? subs[s].nodes[0] : q);
                const v = [(b.x - a.x) / 6, (b.y - a.y) / 6];
                q.i = [-v[0], -v[1]];
                q.o = v;
              }
              commit("Change Point");
              return true;
            }
            drag = ++dragN;
            sel.from = [x - q.x, y - q.y];
            return true;
          }
        }
      // on the line: a new point
      for (let s = 0; s < subs.length; s++) {
        const { nodes, closed } = subs[s];
        for (let n = 0; n < nodes.length - (closed ? 0 : 1); n++) {
          const a = nodes[n];
          const b = nodes[(n + 1) % nodes.length];
          for (let i = 1; i < 24; i++) {
            const u = i / 24;
            const v = 1 - u;
            const p1 = [a.x + (a.o?.[0] || (b.x - a.x) / 3), a.y + (a.o?.[1] || (b.y - a.y) / 3)];
            const p2 = [b.x + (b.i?.[0] || (a.x - b.x) / 3), b.y + (b.i?.[1] || (a.y - b.y) / 3)];
            const qx = v * v * v * a.x + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * b.x;
            const qy = v * v * v * a.y + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * b.y;
            if (Math.hypot(qx - x, qy - y) > reach) continue;
            const curved = a.o || b.i;
            const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
            const ab = lerp([a.x, a.y], p1, u);
            const bc = lerp(p1, p2, u);
            const cd = lerp(p2, [b.x, b.y], u);
            const l = lerp(ab, bc, u);
            const r = lerp(bc, cd, u);
            const node = { x: qx, y: qy, i: curved ? [l[0] - qx, l[1] - qy] : null, o: curved ? [r[0] - qx, r[1] - qy] : null };
            if (curved) {
              a.o = [ab[0] - a.x, ab[1] - a.y];
              b.i = [cd[0] - b.x, cd[1] - b.y];
            }
            nodes.splice(n + 1, 0, node);
            sel = { s, n: n + 1 };
            commit("Add Point");
            return true;
          }
        }
      }
      return false;
    },
    move(e, x, y) {
      if (!drag) return;
      if (drawing) {
        const n = drawing.nodes[drawing.nodes.length - 1];
        const v = [x - n.x, y - n.y];
        if (Math.hypot(...v) > 3) {
          n.o = v;
          n.i = [-v[0], -v[1]];
        }
        return ui.requestDraw();
      }
      const n = subs[sel.s].nodes[sel.n];
      if (sel.side) {
        n[sel.side] = [x - n.x, y - n.y];
        const other = sel.side === "i" ? "o" : "i";
        if (n[other] && !e.altKey) {
          const len = Math.hypot(...n[other]);
          const l = Math.hypot(...n[sel.side]) || 1;
          n[other] = [(-n[sel.side][0] / l) * len, (-n[sel.side][1] / l) * len];
        }
      } else {
        n.x = x - sel.from[0];
        n.y = y - sel.from[1];
      }
      const keep = subs;
      commit();
      load();
      if (subs.length !== keep.length) sel = null;
    },
    up() {
      drag = null;
    },
    key(e) {
      if (!target) return false;
      if (e.key === "Enter" || e.key === "Escape") {
        stop();
        return true;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && drawing) {
        drawing.nodes.pop();
        ui.requestDraw();
        return true;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && sel && subs[sel.s]?.nodes.length > 2) {
        subs[sel.s].nodes.splice(sel.n, 1);
        sel = null;
        commit("Remove Point");
        return true;
      }
      return false;
    },
  };
}
