// Presentation app: operations on several objects of a slide. Pure, every function returns a new deck (or plain data);
// unit tested in tests/office/slides-look.test.js.
//
//   withGroups(slide, ids) → ids plus the members of their groups
//   group(deck, slideId, ids) → { deck, group }      ungroup(deck, slideId, ids) → deck
//   align(deck, slideId, ids, how, to?) → deck        to: "selection" | "slide" (default: the slide for a single object)
//   distribute(deck, slideId, ids, axis) → deck       equal gaps; axis "horizontal" | "vertical"
//   resizeTo(els, from, to) → Map id → patch          scales objects from one box to another (text and lines too)
//   takeFormat(e) → Format      applyFormat(deck, slideId, ids, Format) → deck      the format painter
import { bounds, newId, slideById, updateElements, updateSlide } from "./model.js";

/** Groups are picked, moved, aligned and deleted as one. */
export function withGroups(slide, ids) {
  const groups = new Set(slide.elements.filter((e) => e.group && ids.includes(e.id)).map((e) => e.group));
  return slide.elements.filter((e) => ids.includes(e.id) || groups.has(e.group)).map((e) => e.id);
}

/** Puts objects into one group (groups among them dissolve into it) and next to each other in the stacking order. */
export function group(deck, slideId, ids) {
  const all = withGroups(slideById(deck, slideId), ids);
  if (all.length < 2) return { deck, group: null };
  const g = newId("g");
  const next = updateSlide(deck, slideId, (s) => {
    const mine = s.elements.filter((e) => all.includes(e.id)).map((e) => ({ ...e, group: g, z: undefined }));
    const last = Math.max(...s.elements.map((e, i) => (all.includes(e.id) ? i : -1)));
    const rest = s.elements.filter((e) => !all.includes(e.id));
    const at = s.elements.slice(0, last + 1).filter((e) => !all.includes(e.id)).length;
    return { elements: [...rest.slice(0, at), ...mine, ...rest.slice(at)] };
  });
  return { deck: next, group: g };
}

export const ungroup = (deck, slideId, ids) => updateElements(deck, slideId, withGroups(slideById(deck, slideId), ids), { group: null });

/** What moves as one: groups, or single objects. */
function units(deck, slideId, ids) {
  const s = slideById(deck, slideId);
  const out = new Map();
  for (const e of s.elements.filter((x) => withGroups(s, ids).includes(x.id))) {
    const k = e.group || e.id;
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(e);
  }
  return [...out.values()].map((els) => ({ ids: els.map((e) => e.id), b: bounds(els) }));
}
const shift = (deck, slideId, moves) => {
  const by = new Map(moves.flatMap(({ ids, dx = 0, dy = 0 }) => ids.map((id) => [id, [Math.round(dx), Math.round(dy)]])));
  return updateElements(deck, slideId, [...by.keys()], (e) => ({ x: e.x + by.get(e.id)[0], y: e.y + by.get(e.id)[1] }));
};

export function align(deck, slideId, ids, how, to = null) {
  const us = units(deck, slideId, ids);
  if (!us.length) return deck;
  const slide = to === "slide" || (to !== "selection" && us.length === 1);
  const box = slide ? { x: 0, y: 0, w: deck.size.w, h: deck.size.h } : bounds(us.map((u) => u.b));
  return shift(deck, slideId, us.map(({ ids: own, b }) => {
    switch (how) {
      case "left": return { ids: own, dx: box.x - b.x };
      case "center": return { ids: own, dx: box.x + (box.w - b.w) / 2 - b.x };
      case "right": return { ids: own, dx: box.x + box.w - b.w - b.x };
      case "top": return { ids: own, dy: box.y - b.y };
      case "middle": return { ids: own, dy: box.y + (box.h - b.h) / 2 - b.y };
      case "bottom": return { ids: own, dy: box.y + box.h - b.h - b.y };
      default: return { ids: own };
    }
  }));
}

export function distribute(deck, slideId, ids, axis = "horizontal") {
  const us = units(deck, slideId, ids);
  if (us.length < 3) return deck;
  const [p, l, d] = axis === "vertical" ? ["y", "h", "dy"] : ["x", "w", "dx"];
  us.sort((a, b) => a.b[p] - b.b[p] || a.b[l] - b.b[l]);
  const all = bounds(us.map((u) => u.b));
  const gap = (all[l] - us.reduce((n, u) => n + u.b[l], 0)) / (us.length - 1);
  let at = all[p];
  return shift(deck, slideId, us.map((u) => {
    const m = { ids: u.ids, [d]: at - u.b[p] };
    at += u.b[l] + gap;
    return m;
  }));
}

export function resizeTo(els, from, to) {
  const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
  // letters grow with the objects only when both directions change alike (a corner handle)
  const k = Math.abs(sx - sy) < 0.02 ? sx : 1;
  const pt = (v) => Math.max(4, Math.round(v * k * 2) / 2);
  return new Map(els.map((e) => [e.id, {
    x: Math.round(to.x + (e.x - from.x) * sx), y: Math.round(to.y + (e.y - from.y) * sy), w: Math.max(1, Math.round(e.w * sx)), h: Math.round(e.h * sy),
    ...(k !== 1 && e.style ? { style: { size: pt(e.style.size) } } : {}),
    ...(k !== 1 && e.spans ? { spans: e.spans.map((s) => (s.size ? { ...s, size: pt(s.size) } : s)) } : {}),
  }]));
}

const BOX_KEYS = ["fill", "gradient", "stroke", "strokeWidth", "dash", "opacity", "shadow"];
/** The look of an object without its content, place and size. */
export function takeFormat(e) {
  const f = { box: Object.fromEntries(BOX_KEYS.map((k) => [k, e[k] ?? (k === "opacity" ? 1 : null)])) };
  if (e.style) {
    const { bullets, valign, ...text } = e.style;
    f.style = text;
  }
  if (e.type === "image") f.mask = e.mask || null;
  return f;
}
export function applyFormat(deck, slideId, ids, f) {
  return updateElements(deck, slideId, ids, (e) => {
    const box = { ...f.box };
    if (e.type === "image") {
      delete box.fill; // a picture has no fill of its own
      delete box.gradient;
      if ("mask" in f) box.mask = f.mask;
    } else if ("mask" in f) {
      delete box.fill; // from a picture: only outline and effects
      delete box.gradient;
    }
    if (e.type === "table" || e.type === "chart" || (e.type === "shape" && e.shape === "line")) {
      delete box.gradient;
      if (e.type !== "table") delete box.fill;
      if (e.type === "table" && !box.stroke) delete box.stroke;
    }
    return { ...box, ...(f.style && e.style ? { style: f.style } : {}) };
  });
}
