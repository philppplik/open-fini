// The interactive mesh tools of edit mode (docs/world-studio.md ▸ Edit mode): a tool from edit/ops.js whose main option
// follows the pointer with a live preview, the loop cut with its line before the first click, and the knife. The
// viewport (world/tools.js) runs them as modal tools: it feeds the pointer, typed numbers, the wheel and keys.
//
//   createDriver(ws, edit, id) → driver | throws MeshError
//     update({ p, start, fresh, typed, e })     follow the pointer (fresh: no pointer yet, show the default value)
//     wheel(dir) / key(e) → true                options changed by the wheel, Page Up / Page Down and single keys
//     down(p, e) → "stay" | "done"              a click while the tool runs
//     finish(commit)                            one undo step, or everything back
//     enter?() → "done" | "restart" / rightKeeps?      Enter in a tool with two parts; a right click confirms
//     text(typed) / paint(ctx, pane)            the line in the viewport's corner; drawing over the pane
//   ringSegments(mesh, edge) → [[a, b, c, d], …]     the quads a loop cut crosses, with a → b and c → d side by side
import { t } from "../../i18n/index.js";
import { topology, edgeRing, edgeFaces } from "../../engine/world/mesh/halfedge.js";
import { faceCount } from "../../engine/world/mesh/mesh.js";
import { planeCut } from "../../engine/world/mesh/ops/knife.js";
import { selectVerts } from "../../engine/world/mesh/select.js";
import * as C from "../camera.js";
import * as T from "../transform.js";
import { sub, cross, lerp, dot, invert, transformPoint, applyLinear } from "../math.js";
import { MESH_TOOLS, defaults, runTool } from "./ops.js";
import { createSnapper } from "./snap.js";
import { normalAxes } from "./transform.js";

const fmt = (v) => (Math.round(v * 1000) / 1000).toString();
const LINE = "#ffd166";

export function ringSegments(mesh, edge) {
  const topo = topology(mesh);
  const flip = new Map([[edge, false]]);
  const queue = [edge];
  const out = [];
  const seen = new Set();
  while (queue.length) {
    const e = queue.pop();
    const [a, b] = flip.get(e) ? [topo.edgeV[e * 2 + 1], topo.edgeV[e * 2]] : [topo.edgeV[e * 2], topo.edgeV[e * 2 + 1]];
    for (const f of edgeFaces(topo, e)) {
      const s = mesh.faceStart[f];
      if (seen.has(f) || mesh.faceStart[f + 1] - s !== 4) continue;
      seen.add(f);
      let i = 0;
      while (topo.cEdge[s + i] !== e) i++;
      const next = topo.cEdge[s + ((i + 2) % 4)];
      const forward = mesh.corners[s + i] === a;
      const c = mesh.corners[s + ((i + (forward ? 3 : 2)) % 4)];
      const d = mesh.corners[s + ((i + (forward ? 2 : 3)) % 4)];
      out.push([a, b, c, d]);
      if (!flip.has(next)) {
        flip.set(next, topo.edgeV[next * 2] !== c);
        queue.push(next);
      }
    }
  }
  return out;
}

export function createDriver(ws, edit, id) {
  return id === "knife" ? knife(ws, edit) : id === "loopCut" ? loopCut(ws, edit) : optionTool(ws, edit, id);
}

/** A tool whose main option follows the pointer. `preset` fixes options (the edge of a loop cut). */
function optionTool(ws, edit, id, preset = {}) {
  const tool = MESH_TOOLS[id];
  const ctx = edit.context();
  const params = { ...defaults(id), ...preset };
  const { how, param, alt } = tool.drag;
  const spec = tool.params[param];
  const W = edit.matrix();
  const pivot = edit.center();
  const normal = how === "normal" ? normalAxes(edit.session.mesh, edit.session, W)[2] : null;
  let result = null;
  let cur = param; // the option being changed: the alternative one while Ctrl is held
  let from = null; // { p, value } where the pointer started changing it
  let rail = null; // slide: the screen vector of one unit

  const run = () => {
    result = runTool(id, ctx, params);
    edit.preview(result.mesh, result.selection);
  };

  /** Slides follow the vertex next to the pointer: the way it takes from −½ to +½ is one unit. */
  function railAt(p) {
    const q = ws.pane;
    const a = runTool(id, ctx, { ...params, [param]: -0.5 }).mesh.positions;
    const b = runTool(id, ctx, { ...params, [param]: 0.5 }).mesh.positions;
    let best = { d: Infinity, x: 1, y: 0, len: 100 };
    for (let v = 0; v < a.length; v += 3) {
      if (a[v] === b[v] && a[v + 1] === b[v + 1] && a[v + 2] === b[v + 2]) continue;
      const pa = C.project(q.lens, transformPoint(W, [a[v], a[v + 1], a[v + 2]]), q.w, q.h);
      const pb = C.project(q.lens, transformPoint(W, [b[v], b[v + 1], b[v + 2]]), q.w, q.h);
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      const d = Math.hypot((pa.x + pb.x) / 2 - p.x, (pa.y + pb.y) / 2 - p.y);
      if (pa.visible && pb.visible && len > 2 && d < best.d) best = { d, x: (pb.x - pa.x) / len, y: (pb.y - pa.y) / len, len };
    }
    return best;
  }

  function valueAt(p) {
    const q = ws.pane;
    if (how === "slide") {
      rail ||= railAt(from.p);
      return from.value + ((p.x - from.p.x) * rail.x + (p.y - from.p.y) * rail.y) / rail.len;
    }
    if (how === "normal") return from.value + dot(T.moveDelta(q.lens, q.w, q.h, pivot, from.p, p, { axis: normal }).move, normal);
    const c = C.project(q.lens, pivot, q.w, q.h);
    const d = Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(from.p.x - c.x, from.p.y - c.y);
    return from.value + (how === "in" && cur === param ? -d : d) * C.worldPerPixel(q.lens, pivot, q.h);
  }
  const clamp = (v, s) => Math.max(s.min ?? -Infinity, Math.min(s.max ?? Infinity, v));

  return {
    update({ p, start, fresh, typed, e }) {
      const s = () => tool.params[cur];
      const next = alt && (e?.ctrlKey || e?.metaKey) ? alt : param;
      if (next !== cur) {
        cur = next;
        from = null;
      }
      if (typed != null) params[cur] = clamp(typed, s());
      else if (!fresh) {
        from ||= { p: result ? p : start, value: result ? params[cur] : how === "slide" ? params[cur] : 0 };
        const v = valueAt(p);
        const step = ws.snap.on && s().kind === "length" ? ws.snap.move : how === "slide" && (ws.snap.on || e?.ctrlKey) ? 0.1 : 0;
        params[cur] = clamp(T.snapValue(v, step), s());
      }
      run();
    },
    wheel(dir) {
      if (!tool.wheel) return false;
      params[tool.wheel] = clamp(params[tool.wheel] + dir, tool.params[tool.wheel]);
      rail = null;
      return true;
    },
    key(e) {
      if (tool.toggle && e.key.toLowerCase() === tool.toggle.key) return (params[tool.toggle.param] = !params[tool.toggle.param]), true;
      return false;
    },
    down: () => "done",
    finish(commit) {
      // nothing was changed: no step and no hidden double faces
      const idle = spec.kind === "length" && !params[param] && !(alt && params[alt]);
      if (commit && result && !idle) edit.commitTool(id, ctx, params, result);
      else edit.restore();
    },
    text(typed) {
      const show = (k) => {
        const s = tool.params[k];
        const v = params[k];
        if (s.kind === "bool") return v ? t(s.label) : "";
        return `${t(s.label)} ${k === cur && typed != null ? `[${typed || "…"}] ` : ""}${s.kind === "length" ? `${fmt(v)} m` : s.kind === "factor" ? fmt(v) : v}`;
      };
      const keys = [param, alt, tool.wheel, tool.toggle?.param].filter(Boolean).map(show).filter(Boolean);
      const hints = [alt && t("Ctrl: depth"), tool.wheel && t("Wheel or Page Up / Down: {option}", { option: t(tool.params[tool.wheel].label) }), tool.toggle && t("{key}: {option}", { key: tool.toggle.key.toUpperCase(), option: t(tool.params[tool.toggle.param].label) }), t("Click or Enter: done"), t("Escape: cancel")].filter(Boolean);
      return `${t(tool.label)}: ${keys.join(", ")} · ${hints.join(" · ")}`;
    },
    paint() {},
  };
}

/** Loop cut: a line shows where the cut will run; the first click cuts, then the cut slides until the second. */
function loopCut(ws, edit) {
  const mesh = edit.session.mesh;
  let slide = null; // the option tool of the second part
  let edge = edit.session.active?.type === "e" ? edit.session.active.id : (edit.session.edges()[0] ?? -1);
  let segs = null;
  let count = 1;
  const pick = (e) => {
    if (e === edge && segs) return;
    edge = e;
    segs = e < 0 ? [] : ringSegments(mesh, e);
  };
  if (edge >= 0) pick(edge);
  const begin = () => {
    slide = optionTool(ws, edit, "loopCut", { edge, count });
    slide.update({ p: null, fresh: true });
  };
  return {
    update(o) {
      if (slide) return slide.update(o);
      if (o.typed != null) count = Math.max(1, Math.min(100, Math.round(o.typed)));
      if (!o.fresh && (!o.e || o.e.type.startsWith("pointer"))) {
        const at = edit.at(o.p, "e", 40);
        if (at >= 0 || o.e) pick(at); // without a pointer event the selected edge stays
      }
      ws.view.drawOverlay();
    },
    wheel(dir) {
      if (slide) return slide.wheel(dir);
      count = Math.max(1, Math.min(100, count + dir));
      return true;
    },
    key: () => false,
    down() {
      if (slide) return "done";
      if (edge < 0 || !segs?.length) return "stay";
      begin();
      return "restart"; // the slide counts from this click
    },
    /** Enter: cut, then keep. */
    enter() {
      if (slide || edge < 0 || !segs?.length) return "done";
      begin();
      return "restart";
    },
    finish(commit) {
      if (slide) slide.finish(commit);
      else edit.restore();
    },
    text(typed) {
      if (slide) return slide.text(typed);
      return `${t("Loop cut")}: ${t("Number of cuts")} ${typed != null ? `[${typed}]` : count} · ${segs?.length ? t("Click or Enter: cut, then slide") : t("Point at an edge between four-sided faces")} · ${t("Wheel or Page Up / Down: {option}", { option: t("Number of cuts") })} · ${t("Escape: cancel")}`;
    },
    paint(ctx, q) {
      if (slide || !segs?.length) return;
      const W = edit.matrix();
      const p = mesh.positions;
      const at = (v) => transformPoint(W, [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [a, b, c, d] of segs) {
        const [pa, pb, pc, pd] = [at(a), at(b), at(c), at(d)];
        for (let i = 1; i <= count; i++) {
          const x = C.project(q.lens, lerp(pa, pb, i / (count + 1)), q.w, q.h);
          const y = C.project(q.lens, lerp(pc, pd, i / (count + 1)), q.w, q.h);
          if (!x.visible || !y.visible) continue;
          ctx.moveTo(x.x, x.y);
          ctx.lineTo(y.x, y.y);
        }
      }
      ctx.stroke();
    },
  };
}

/** Knife: clicks place a line that snaps to corners and edges; it cuts the faces that show under it (X-ray: all). */
function knife(ws, edit) {
  const mesh = edit.session.mesh;
  const W = edit.matrix();
  const Winv = invert(W);
  const snapper = createSnapper();
  const pane = ws.pane;
  const pts = []; // { x, y, point (world), kind }
  let hover = null;

  function pointAt(p) {
    const hit = snapper.find(p, { pane, targets: [{ id: edit.id, mesh, matrix: W }], kinds: ["vertex", "edge", "face"], through: edit.through() });
    if (hit) return hit;
    const r = C.ray(pane.lens, p.x, p.y, pane.w, pane.h);
    const far = dot(sub(edit.center(), r.origin), r.dir) || 1;
    return { x: p.x, y: p.y, point: r.origin.map((v, k) => v + r.dir[k] * far), kind: "" };
  }

  function cut() {
    const l = pane.lens;
    const screen = edit.screen(pane);
    const all = edit.through();
    const mask = new Uint8Array(faceCount(mesh)).fill(all ? 1 : 0);
    const cutters = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1) continue;
      if (!all)
        for (let k = 0; k <= len; k += 0.75) {
          const f = screen.faceAt(a.x + ((b.x - a.x) * k) / len, a.y + ((b.y - a.y) * k) / len);
          if (f >= 0) mask[f] = 1;
        }
      const A = transformPoint(Winv, a.point);
      const B = transformPoint(Winv, b.point);
      const n = l.ortho ? cross(applyLinear(Winv, l.back), sub(B, A)) : cross(sub(A, transformPoint(Winv, l.eye)), sub(B, transformPoint(Winv, l.eye)));
      if (Math.hypot(...n) < 1e-15) continue;
      cutters.push({
        point: A,
        normal: n,
        accept(x, y, z) {
          const s = C.project(l, transformPoint(W, [x, y, z]), pane.w, pane.h);
          const k = ((s.x - a.x) * (b.x - a.x) + (s.y - a.y) * (b.y - a.y)) / (len * len);
          return s.visible && k > -1e-3 && k < 1 + 1e-3;
        },
      });
    }
    return planeCut(mesh, mask, cutters);
  }

  return {
    update({ p, fresh }) {
      if (!fresh) hover = pointAt(p);
      ws.view.drawOverlay();
    },
    rightKeeps: true,
    wheel: () => true, // the line belongs to this view: no zoom while it is drawn
    key(e) {
      if (e.key !== "Backspace") return false;
      pts.pop();
      return true;
    },
    down(p) {
      const q = pointAt(p);
      const last = pts[pts.length - 1];
      if (last && Math.hypot(last.x - q.x, last.y - q.y) < 3) return "done"; // a double click
      pts.push(q);
      ws.announce(t("Knife point {n}", { n: pts.length }));
      return "stay";
    },
    finish(commit) {
      if (!commit || pts.length < 2) return edit.restore();
      const r = cut();
      if (r.mesh.faceStart.length === mesh.faceStart.length) {
        edit.restore();
        return ws.app.toast(t("The line crosses no face completely. Start and end it on edges or corners."), "warning", 5000);
      }
      edit.commitMesh(r.mesh, selectVerts(r.mesh, r.cutVerts), t("Knife"));
    },
    text: () => `${t("Knife")}: ${t("click along edges and corners")} · ${t("Backspace: last point")} · ${t("Enter or right click: cut")} · ${t("Escape: cancel")}`,
    paint(ctx, q) {
      if (q.index !== pane.index) return;
      const line = hover ? [...pts, hover] : pts;
      ctx.strokeStyle = LINE;
      ctx.fillStyle = LINE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      line.forEach((s, i) => (i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)));
      ctx.stroke();
      for (const s of line) {
        ctx.beginPath();
        // corners are squares, places on an edge circles, places on a face small dots
        if (s.kind === "vertex") ctx.rect(s.x - 4, s.y - 4, 8, 8);
        else ctx.arc(s.x, s.y, s.kind === "edge" || s.kind === "middle" ? 4 : 2, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  };
}
