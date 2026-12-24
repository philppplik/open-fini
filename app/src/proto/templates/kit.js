// Small spec helpers shared by the starter templates (proto/templates/*.js): auto layout boxes whose gaps and paddings
// bind to the Space variables, text with text styles and color variables, image placeholders, instances and the
// left-to-right placement of top-level frames. Pure: they only return layer specs (proto/ai-ops.js ▸ SPEC_HELP).
//
// Spacing numbers are token steps: 4 means { $var: "space/4" } (16 px). Pass { px: n } for a literal pixel value.
import { icon } from "./system.js";
import { createResolver } from "../../engine/proto/resolve.js";
import { layout } from "../../engine/proto/layout.js";

export { icon };

const STEPS = new Set([0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24]);
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** A variable binding. */
export const V = (name) => ({ $var: name });

/** A spacing value: a token step, { px } or a binding. */
export function sp(v) {
  if (isObj(v) && typeof v.px === "number") return v.px;
  if (typeof v === "number") {
    if (v === 0) return 0;
    if (!STEPS.has(v)) throw new Error(`No spacing token space/${v}.`);
    return V(`space/${String(v).replace(".", "-")}`);
  }
  return v;
}
const padOf = (p) => (Array.isArray(p) ? p.map(sp) : sp(p));

/** Text with a text style and a color variable. */
export const text = (t, style, color = "color/text", extra = {}) => ({ type: "text", text: t, style: { text: style }, color: V(color), ...extra });
/** Text that fills its parent's width and wraps. */
export const para = (t, style = "Body/Regular", color = "color/text-muted", extra = {}) => text(t, style, color, { w: "fill", ...extra });

function flex(dir, children, o = {}) {
  const { gap, pad, align, justify, wrap, rowGap, ...rest } = o;
  const layout = { type: "flex", dir };
  if (gap !== undefined) layout.gap = sp(gap);
  if (rowGap !== undefined) layout.rowGap = sp(rowGap);
  if (pad !== undefined) layout.pad = padOf(pad);
  if (align) layout.align = align;
  if (justify) layout.justify = justify;
  if (wrap) layout.wrap = true;
  return { type: "frame", layout, children, ...rest };
}
/** A horizontal auto layout box (children centered vertically unless `align` says otherwise). */
export const row = (children, o = {}) => flex("row", children, { align: "center", ...o });
/** A vertical auto layout box. */
export const col = (children, o = {}) => flex("column", children, o);
/** A grid of `cols` equal columns; its items fill their cells. */
export function grid(cols, children, o = {}) {
  const { gap, rowGap, pad, ...rest } = o;
  const layout = { type: "grid", cols, ...(gap !== undefined ? { gap: sp(gap) } : {}), ...(rowGap !== undefined ? { rowGap: sp(rowGap) } : {}), ...(pad !== undefined ? { pad: padOf(pad) } : {}) };
  return { type: "frame", layout, children: children.map((c) => ({ w: "fill", ...c })), ...rest };
}

/** An image placeholder: a frame with a diagonal gradient, named "Image". */
export const image = (w, h, [from, to], extra = {}) => ({
  type: "frame", name: "Image", w, h, radius: V("radius/lg"), clip: true, layout: { type: "flex", dir: "column" }, a11y: { label: extra.label || "Image placeholder", role: "img" },
  fills: [{ type: "linear", angle: 135, stops: [{ at: 0, color: from }, { at: 1, color: to }] }], ...withoutLabel(extra),
});
const withoutLabel = ({ label: _l, ...rest }) => rest;

/** An instance of a component by name. */
export const inst = (of, { variant, props, ...rest } = {}) => ({ type: "instance", of, ...(variant ? { variant } : {}), ...(props ? { props } : {}), ...rest });
/** A Button instance (system.js ▸ Button). */
export const button = (label, variant = "primary", size = "md", extra = {}) => inst("Button", { variant: { variant, size, state: "default" }, props: { label }, ...extra });
export const badge = (label, tone = "neutral", extra = {}) => inst("Badge", { variant: { tone }, props: { label }, ...extra });
export const avatar = (initials, size = "md", extra = {}) => inst("Avatar", { variant: { size }, props: { initials }, ...extra });

/** A horizontal divider line (a 1 px rect bound to the border color). */
export const divider = (extra = {}) => ({ type: "rect", name: "Divider", w: "fill", h: 1, fill: V("color/border"), ...extra });

/** An icon in a tinted square (feature lists, settings rows). */
export const iconTile = (name, { size = 40, tone = "brand" } = {}) => ({
  type: "frame", name: "Icon tile", w: size, h: size, radius: V("radius/md"), fill: V(tone === "brand" ? "color/brand-subtle" : `color/${tone}-subtle`),
  layout: { type: "flex", dir: "row", align: "center", justify: "center" },
  children: [icon(name, { size: Math.round(size * 0.5), color: V(tone === "brand" ? "color/brand-text" : `color/${tone}`) })],
});

/** Left-to-right placement of top-level frames, `gap` px apart. */
export function placer({ x = 0, y = 0, gap = 120 } = {}) {
  let at = x;
  return (w) => {
    const p = { x: at, y };
    at += w + gap;
    return p;
  };
}

/** A top-level screen frame at the next free spot. */
export function screen(place, name, w, h, children, o = {}) {
  const { layout, ...rest } = o;
  return { type: "frame", name, w, h, ...place(w), clip: true, fill: V("color/bg"), layout: layout || { type: "flex", dir: "column" }, children, ...rest };
}

/** The y below every top-level layer of a page (laid out), plus `gap`: where to add more components. */
export function below(model, page, gap = 120) {
  let y = 0;
  for (const n of Object.values(model.nodes)) if (n.page === page && n.parent == null) y = Math.max(y, bottomOf(model, n.id));
  return Math.ceil(y + gap);
}
/** The lower edge of a top-level layer (laid out). */
export function bottomOf(model, id) {
  const r = createResolver(model).tree(id);
  const y = model.nodes[id].y;
  return (typeof y === "number" ? y : 0) + ((r && layout(r, { origin: true }).boxes.get(r.key)?.h) || 0);
}
