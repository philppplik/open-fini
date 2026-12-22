// Gradient handles on the Proto canvas: for the single selected layer, the gradient fill that is edited in the design
// panel (the "Edit on canvas" button) shows its line, stops, center, radius or start angle as DOM handles above the
// stage. Drags preview live and commit as one undo step (docs/proto-studio.md ▸ Gradients). Rotated layers show no
// handles (their measured box is not the gradient's box).
//
//   createGradientHandles(ws, host) → { toggle(id, index), isOn(id, index), refresh(), destroy() }
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { isGradient, linearLine, periodOf, radialRadii } from "../engine/proto/gradient.js";

const DEG = 180 / Math.PI;
const r3 = (v) => Math.round(v * 1000) / 1000;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function createGradientHandles(ws, host) {
  const layer = h("div.of-proto-grad-handles");
  host.append(layer);
  let on = null; // { id, index }
  let drag = null; // { fill } while a handle moves
  let scheduled = false;

  const target = () => {
    if (!on || ws.selection.length !== 1 || ws.selection[0] !== on.id) return null;
    const n = ws.model().nodes[on.id];
    const f = drag?.fill || n?.fills?.[on.index];
    const b = ws.box(on.id);
    return isGradient(f) && f.visible !== false && b?.w > 0 && b?.h > 0 && !n.rot ? { n, f, b } : null;
  };

  /** Points in box pixels. */
  function geometry(f, b) {
    const k = periodOf(f);
    if (f.type === "linear") {
      const [x0, y0, x1, y1] = linearLine(f.angle, b.w, b.h);
      const at = (u) => [x0 + (x1 - x0) * u * k, y0 + (y1 - y0) * u * k];
      return { ends: { start: [x0, y0], end: [x1, y1] }, at, line: [[x0, y0], [x1, y1]] };
    }
    const c = [(f.center?.[0] ?? 0.5) * b.w, (f.center?.[1] ?? 0.5) * b.h];
    if (f.type === "radial") {
      const [rx, ry] = radialRadii(f, b.w, b.h);
      const at = (u) => [c[0] + rx * u * k, c[1]];
      return { ends: { center: c, rx: [c[0] + rx, c[1]], ry: [c[0], c[1] + ry] }, at, line: [c, [c[0] + rx, c[1]]], ring: [rx, ry], c };
    }
    const r = Math.min(b.w, b.h) * 0.35;
    const a0 = ((f.angle ?? 0) - 90) / DEG;
    const at = (u) => [c[0] + Math.cos(a0 + u * k * 2 * Math.PI) * r, c[1] + Math.sin(a0 + u * k * 2 * Math.PI) * r];
    return { ends: { center: c, angle: at(0) }, at, line: [c, at(0)], ring: [r, r], c };
  }

  /** The fill after handle `id` moved to (x, y) in box pixels. */
  function moved(f, b, id, x, y, shift) {
    const k = periodOf(f);
    const snap = (deg) => (((shift ? Math.round(deg / 15) * 15 : Math.round(deg * 10) / 10) % 360) + 360) % 360;
    const cx = (f.center?.[0] ?? 0.5) * b.w;
    const cy = (f.center?.[1] ?? 0.5) * b.h;
    if (id === "end" || id === "start") {
      const s = id === "end" ? 1 : -1;
      return { ...f, angle: snap(Math.atan2(s * (x - b.w / 2), -s * (y - b.h / 2)) * DEG) };
    }
    if (id === "center") return { ...f, center: [r3(x / b.w), r3(y / b.h)] };
    if (id === "angle") return { ...f, angle: snap(Math.atan2(y - cy, x - cx) * DEG + 90) };
    if (id === "rx" || id === "ry") {
      const [rx, ry] = radialRadii(f, b.w, b.h);
      const nx = id === "rx" ? Math.max(1, Math.abs(x - cx)) : shift ? (rx * Math.max(1, Math.abs(y - cy))) / ry : rx;
      const ny = id === "ry" ? Math.max(1, Math.abs(y - cy)) : shift ? (ry * Math.max(1, Math.abs(x - cx))) / rx : ry;
      return { ...f, radius: [r3(nx / b.w), r3(ny / b.h)] };
    }
    // a stop
    const i = +id.slice(1);
    let u;
    if (f.type === "linear") {
      const [x0, y0, x1, y1] = linearLine(f.angle, b.w, b.h);
      u = ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2 || 1);
    } else if (f.type === "radial") {
      const [rx, ry] = radialRadii(f, b.w, b.h);
      u = Math.hypot((x - cx) / rx, (y - cy) / ry);
    } else {
      const a = (Math.atan2(y - cy, x - cx) - ((f.angle ?? 0) - 90) / DEG) / (2 * Math.PI);
      u = a - Math.floor(a);
    }
    return { ...f, stops: f.stops.map((s, j) => (j === i ? { ...s, at: r3(clamp01(u / k)) } : s)) };
  }

  function start(e, id, b) {
    const n = ws.model().nodes[on.id];
    if (e.button !== 0 || !n) return;
    e.preventDefault();
    e.stopPropagation();
    const { index } = on;
    const node = on.id;
    const base = n.fills[index];
    const op = (f) => ({ op: "node.update", id: node, set: { fills: n.fills.map((x, j) => (j === index ? f : x)) } });
    drag = { fill: base };
    const move = (ev) => {
      const r = ws.view.stage.getBoundingClientRect();
      const w = ws.toWorld(ev.clientX - r.left, ev.clientY - r.top);
      drag.fill = moved(base, b, id, w.x - b.x, w.y - b.y, ev.shiftKey);
      ws.preview(op(drag.fill));
      place();
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      const f = drag.fill;
      drag = null;
      if (f === base || ev.type === "pointercancel") ws.preview(null);
      else ws.apply(op(f), t("Gradient"));
      refresh();
    };
    // on the window: the handles are rebuilt while one is dragged
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
  }

  function place() {
    const g = target();
    if (!g) return void layer.replaceChildren();
    const { f, b } = g;
    const geo = geometry(f, b);
    const px = (p) => ws.toStage(b.x + p[0], b.y + p[1]);
    const zoom = ws.view.camera.zoom;
    const kids = [];
    if (geo.ring) {
      const c = px(geo.c);
      const [rx, ry] = geo.ring;
      kids.push(h("div.of-proto-grad-ring", { style: { left: `${c.x - rx * zoom}px`, top: `${c.y - ry * zoom}px`, width: `${rx * 2 * zoom}px`, height: `${ry * 2 * zoom}px` } }));
    }
    const a = px(geo.line[0]);
    const z = px(geo.line[1]);
    kids.push(h("div.of-proto-grad-line", { style: { left: `${a.x}px`, top: `${a.y}px`, width: `${Math.hypot(z.x - a.x, z.y - a.y)}px`, transform: `rotate(${Math.atan2(z.y - a.y, z.x - a.x)}rad)` } }));
    const handle = (id, p, label, cls = "", color = null) => {
      const s = px(p);
      const el = h("div.of-proto-grad-handle", { class: cls, dataset: { handle: id }, role: "button", "aria-label": label, title: label, style: { left: `${s.x}px`, top: `${s.y}px`, ...(color ? { "--c": color } : {}) } });
      el.addEventListener("pointerdown", (e) => start(e, id, b));
      kids.push(el);
    };
    const names = { start: t("Gradient start"), end: t("Gradient end"), center: t("Gradient center"), rx: t("Gradient radius"), ry: t("Gradient radius"), angle: t("Start angle") };
    for (const [id, p] of Object.entries(geo.ends)) handle(id, p, names[id]);
    f.stops.forEach((s, i) => {
      // an end handle already sits on the outermost stops
      if (s.at <= 0.001 || (s.at >= 0.999 && (f.type !== "conic" || !f.spread) && periodOf(f) === 1)) return;
      handle(`s${i}`, geo.at(s.at), t("Color stop {n}", { n: i + 1 }), "of-proto-grad-handle--stop", typeof s.color === "string" ? s.color : "#808080");
    });
    layer.replaceChildren(...kids);
  }

  function refresh() {
    if (scheduled || drag) return;
    if (!on && !layer.childElementCount) return;
    scheduled = true;
    // two frames: the renderer measures in the frame after a change
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        scheduled = false;
        if (!drag) place();
      }),
    );
  }

  const offs = ["camera", "change", "geometry", "page", "selection"].map((ev) => ws.on(ev, refresh));
  return {
    toggle(id, index) {
      on = this.isOn(id, index) ? null : { id, index };
      place();
      return !!on;
    },
    isOn: (id, index) => !!on && on.id === id && on.index === index,
    refresh,
    destroy() {
      for (const off of offs) off?.();
      layer.remove();
    },
  };
}
