// Presentation app: moving, resizing, turning and cropping on the slide canvas (view.js owns the view, this file the
// gestures). Each gesture previews in the DOM and changes the deck once, at its end. Alt switches snapping off.
//
//   startMove(view, ev)      startHandle(view, ev, handle)      startCrop(view, id) / endCrop(view)
//   drawGuides(view, snap)   smart guides and equal distances; without `snap` they disappear
import { h } from "../../core/util.js";
import * as M from "./model.js";
import * as L from "./look.js";
import { resizeTo } from "./objects.js";
import { snapMove, snapResize } from "./guides.js";

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const boxesOf = (els) => els.filter((e) => !e.rot && e.w > 0 && e.h > 0).map(({ x, y, w, h: hh }) => ({ x, y, w, h: hh }));
/** What the selection snaps to: single objects, and groups as a whole. */
function neighbors(view) {
  const rest = view.slide.elements.filter((e) => !view.sel.has(e.id));
  const groups = new Map();
  for (const e of rest) if (e.group) groups.set(e.group, [...(groups.get(e.group) || []), e]);
  return [...boxesOf(rest.filter((e) => !e.group)), ...[...groups.values()].map(M.bounds)];
}

export function drawGuides(view, snap = null, tip = null) {
  view.guides?.remove();
  view.guides = null;
  if (!snap && !tip) return;
  const line = (cls, x1, y1, x2, y2) => h(cls, { style: { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${Math.abs(y2 - y1)}px` } });
  view.guides = h("div.of-sl-guides", { "aria-hidden": "true" },
    ...(snap?.guides || []).map((g) => (g.axis === "x" ? line("div.of-sl-guide.is-x", g.v, g.from, g.v, g.to) : line("div.of-sl-guide.is-y", g.from, g.v, g.to, g.v))),
    ...(snap?.gaps || []).map((g) => {
      const el = line(`div.of-sl-gap.${g.x1 === g.x2 ? "is-y" : "is-x"}`, g.x1, g.y1, g.x2, g.y2);
      el.append(h("span", String(g.value)));
      return el;
    }),
    tip ? h("div.of-sl-tip", { style: { left: `${tip.x}px`, top: `${tip.y}px` } }, tip.text) : null);
  view.overlay.append(view.guides);
}

export function startMove(view, ev) {
  const els = view.selected;
  const starts = new Map(els.map((e) => [e.id, { ...e }]));
  const boxes = neighbors(view);
  const b0 = M.bounds(els);
  let last = null;
  view.gesture(ev, (p, s, e) => {
    let dx = p.x - s.x, dy = p.y - s.y;
    if (!last && Math.hypot(dx, dy) * view.scale < 3) return;
    if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
    let snap = null;
    if (!e.altKey) {
      snap = snapMove({ ...b0, x: b0.x + dx, y: b0.y + dy }, boxes, view.deck.size, 6 / view.scale);
      dx += snap.dx;
      dy += snap.dy;
    }
    last = { dx: Math.round(dx), dy: Math.round(dy) };
    view.preview(els.map((el) => [el.id, { ...el, x: el.x + last.dx, y: el.y + last.dy }]));
    drawGuides(view, snap);
  }, () => {
    if (!last) return view.drawSelection();
    if (last.dx || last.dy) return view.commit("Move", M.updateElements(view.deck, view.slide.id, [...starts.keys()], (el) => ({ x: starts.get(el.id).x + last.dx, y: starts.get(el.id).y + last.dy })));
    view.drawSelection();
  });
}

/** A box after dragging a handle by lx, ly in its own frame; `ratio` keeps the proportions. */
function dragSides(w, hh, handle, lx, ly, ratio) {
  let l = 0, t = 0, r = w, b = hh;
  if (handle.includes("w")) l += lx;
  if (handle.includes("e")) r += lx;
  if (handle.includes("n")) t += ly;
  if (handle.includes("s")) b += ly;
  if (ratio && handle.length === 2) {
    const w2 = Math.abs(r - l), h2 = Math.abs(b - t);
    if (w2 / ratio > h2) handle.includes("n") ? (t = b - w2 / ratio) : (b = t + w2 / ratio);
    else handle.includes("w") ? (l = r - h2 * ratio) : (r = l + h2 * ratio);
  }
  return { l, t, r, b };
}

const turned = (a, free) => {
  const near = Math.round(a / 15) * 15;
  return Math.round((((!free && Math.abs(near - a) < 4 ? near : a) % 360) + 360) % 360);
};

export function startHandle(view, ev, handle) {
  ev.stopPropagation();
  const els = view.selected;
  if (els.length > 1) return startGroupHandle(view, ev, handle, els);
  const e = els[0];
  if (!e) return;
  const rad = ((e.rot || 0) * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const boxes = neighbors(view);
  const line = e.type === "shape" && e.shape === "line";
  const media = e.type === "image" ? view.deck.media[e.media] : null;
  const crop = view.cropping === e.id;
  let next = null;
  view.gesture(ev, (p, s, pe) => {
    let snap = null;
    if (handle === "rot") {
      const a = turned((Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90, pe.shiftKey);
      next = { ...e, rot: a };
      view.preview([[e.id, next]]);
      return drawGuides(view, null, { x: cx, y: cy, text: `${a}°` });
    }
    // pointer delta in the element's own (unrotated) frame
    const dx = p.x - s.x, dy = p.y - s.y;
    let lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
    const keep = !crop && pe.shiftKey !== (e.type === "image") && e.h > 0;
    const ratio = keep ? e.w / e.h : 0;
    let box = dragSides(e.w, e.h, handle, lx, ly, ratio);
    if (!e.rot && !pe.altKey && !crop) {
      snap = snapResize({ x: e.x + Math.min(box.l, box.r), y: e.y + Math.min(box.t, box.b), w: Math.abs(box.r - box.l), h: Math.abs(box.b - box.t) }, handle, boxes, view.deck.size, 6 / view.scale);
      if (keep && handle.length === 2 && snap.dx && snap.dy) snap.dy = 0; // one side decides, the other follows the proportions
      box = dragSides(e.w, e.h, handle, lx + snap.dx, ly + snap.dy, 0);
      if (keep && handle.length === 2) {
        const w2 = Math.abs(box.r - box.l), h2 = Math.abs(box.b - box.t);
        const wide = snap.dx ? true : snap.dy ? false : w2 / ratio > h2;
        if (wide) handle.includes("n") ? (box.t = box.b - w2 / ratio) : (box.b = box.t + w2 / ratio);
        else handle.includes("w") ? (box.l = box.r - h2 * ratio) : (box.r = box.l + h2 * ratio);
      }
    }
    let patch = {};
    if (crop) {
      const f = L.cropBox(e);
      const fx = e.flipH ? e.w - f.x - f.w : f.x, fy = e.flipV ? e.h - f.y - f.h : f.y;
      box = { l: Math.max(fx, Math.min(box.l, box.r - 8)), t: Math.max(fy, Math.min(box.t, box.b - 8)), r: Math.min(fx + f.w, Math.max(box.r, box.l + 8)), b: Math.min(fy + f.h, Math.max(box.b, box.t + 8)) };
      patch = { crop: L.cropSides(e, { L: box.l, T: box.t, R: box.r, B: box.b }) };
    }
    const flipH = box.r < box.l, flipV = box.b < box.t && line;
    const w = Math.max(line ? 1 : 8, Math.abs(box.r - box.l)), hh = Math.max(line ? 0 : 8, Math.abs(box.b - box.t));
    const mx = (box.l + box.r) / 2 - e.w / 2, my = (box.t + box.b) / 2 - e.h / 2;
    const ncx = cx + mx * cos - my * sin, ncy = cy + mx * sin + my * cos;
    if (media?.w && !crop && handle.length === 1) patch = { crop: L.refitCrop(e, media.w, media.h, w, hh) }; // a side handle never distorts a picture
    next = { ...e, x: Math.round(ncx - w / 2), y: Math.round(ncy - hh / 2), w: Math.round(w), h: Math.round(hh), ...(flipH ? { flipH: !e.flipH } : {}), ...(flipV ? { flipV: !e.flipV } : {}), ...patch };
    view.preview([[e.id, next]]);
    drawGuides(view, snap, { x: next.x + next.w / 2, y: next.y + next.h, text: `${next.w} × ${next.h}` });
  }, () => {
    if (!next) return view.drawSelection();
    const { x, y, w, h: hh, rot, flipH, flipV } = next;
    view.commit(handle === "rot" ? "Rotate" : crop ? "Crop" : "Resize", M.updateElements(view.deck, view.slide.id, [e.id], { x, y, w, h: hh, rot, flipH, flipV, ...("crop" in next ? { crop: next.crop } : {}) }));
  });
}

function startGroupHandle(view, ev, handle, els) {
  const b = M.bounds(els);
  const ids = els.map((e) => e.id);
  const boxes = neighbors(view);
  let next = null;
  view.gesture(ev, (p, s, pe) => {
    if (handle === "rot") {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const a = turned((Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90, pe.shiftKey);
      const r = (a * Math.PI) / 180;
      next = new Map(els.map((e) => {
        const dx = e.x + e.w / 2 - cx, dy = e.y + e.h / 2 - cy;
        return [e.id, { x: Math.round(cx + dx * Math.cos(r) - dy * Math.sin(r) - e.w / 2), y: Math.round(cy + dx * Math.sin(r) + dy * Math.cos(r) - e.h / 2), rot: ((e.rot || 0) + a) % 360 }];
      }));
      view.preview(els.map((e) => [e.id, { ...e, ...next.get(e.id) }]));
      return drawGuides(view, null, { x: cx, y: cy, text: `${a}°` });
    }
    const lx = p.x - s.x, ly = p.y - s.y;
    const ratio = handle.length === 2 && !pe.shiftKey ? b.w / b.h : 0;
    let c = dragSides(b.w, b.h, handle, lx, ly, ratio);
    let snap = null;
    if (!pe.altKey && !ratio) {
      snap = snapResize({ x: b.x + c.l, y: b.y + c.t, w: c.r - c.l, h: c.b - c.t }, handle, boxes, view.deck.size, 6 / view.scale);
      c = dragSides(b.w, b.h, handle, lx + snap.dx, ly + snap.dy, 0);
    }
    const w = Math.max(8, c.r - c.l), hh = Math.max(8, c.b - c.t);
    const to = { x: handle.includes("w") ? b.x + b.w - w : b.x, y: handle.includes("n") ? b.y + b.h - hh : b.y, w, h: hh };
    next = resizeTo(els, b, to);
    view.preview(els.map((e) => [e.id, { ...e, ...next.get(e.id), style: { ...e.style, ...next.get(e.id).style } }]));
    drawGuides(view, snap, { x: to.x + w / 2, y: to.y + hh, text: `${Math.round(w)} × ${Math.round(hh)}` });
  }, () => {
    if (!next) return view.drawSelection();
    view.commit(handle === "rot" ? "Rotate" : "Resize", M.updateElements(view.deck, view.slide.id, ids, (e) => next.get(e.id)));
  });
}

// ---------------------------------------------------------------- crop mode

/** Shows the whole picture behind its frame: the handles move the frame's sides, dragging inside moves the picture. */
export function startCrop(view, id) {
  const e = view.slide.elements.find((x) => x.id === id);
  if (e?.type !== "image" || !view.deck.media[e.media]?.bytes) return;
  view.cropping = id;
  view.select([id], false, true);
}
export function endCrop(view) {
  if (!view.cropping) return false;
  view.cropping = null;
  view.drawSelection();
  return true;
}
export function moveCrop(view, ev) {
  const e = view.selected[0];
  const rad = ((e.rot || 0) * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  let crop;
  view.gesture(ev, (p, s) => {
    const dx = p.x - s.x, dy = p.y - s.y;
    crop = L.cropShift(e, dx * cos + dy * sin, -dx * sin + dy * cos);
    view.preview([[e.id, { ...e, crop }]]);
  }, () => crop !== undefined && view.commit("Crop", M.updateElements(view.deck, view.slide.id, [e.id], { crop })));
}

// ---------------------------------------------------------------- selection frame

/** The frames and handles of the selection: one set of handles for one object, a group or several objects. */
export function selectionFrames(view) {
  const els = view.selected;
  const frame = (e, cls = "") => h(`div.of-sl-sel${cls}`, { "data-id": e.id || null, style: { left: `${e.x}px`, top: `${e.y}px`, width: `${e.w}px`, height: `${Math.max(e.h, 1)}px`, transform: `rotate(${e.rot || 0}deg)` } });
  const out = els.map((e) => frame(e, els.length > 1 ? ".is-part" : ""));
  if (!els.length || view.editing) return out;
  let host = out[0];
  if (els.length > 1) out.push((host = frame(M.bounds(els), ".is-all")));
  const line = els.length === 1 && els[0].type === "shape" && els[0].shape === "line";
  if (view.cropping === els[0].id) {
    host.classList.add("is-cropping");
    host.append(ghost(view, els[0]), h("div.of-sl-crop-grip"));
  }
  for (const k of line ? (els[0].h ? ["nw", "se"] : ["w", "e"]) : HANDLES) host.append(h(`div.of-sl-handle.is-${k}`, { "data-handle": k, "aria-hidden": "true" }));
  if (!view.cropping) host.append(h("div.of-sl-handle.is-rot", { "data-handle": "rot", "aria-hidden": "true" }));
  return out;
}
export function ghost(view, e) {
  const b = L.cropBox(e);
  const wrap = h("div.of-sl-ghost", { style: { transform: `scale(${e.flipH ? -1 : 1}, ${e.flipV ? -1 : 1})` } });
  wrap.append(h("img", { src: view.urls.url(view.deck, e.media), alt: "", draggable: "false", style: { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` } }));
  return wrap;
}
