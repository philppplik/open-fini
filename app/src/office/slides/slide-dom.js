// Presentation app: DOM rendering of one slide, shared by the editor canvas, the thumbnails, the slide sorter and the
// presenter. Geometry and text metrics match render.js (PDF/PNG export). Pictures are object URLs owned by a MediaUrls
// cache (one per view; revoke with dispose()).
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import * as M from "./model.js";
import * as L from "./look.js";
import { TEXT_PAD, LINE_HEIGHT, BULLETS, chartItems } from "./render.js";
import { measure } from "../../core/fonts.js";
import { displayListToSVG } from "../../engine/backends/svg.js";

export class MediaUrls {
  constructor() {
    this.map = new Map(); // id → { bytes, url }
  }
  url(deck, id) {
    const m = deck.media?.[id];
    if (!m?.bytes) return null;
    const hit = this.map.get(id);
    if (hit && hit.bytes === m.bytes) return hit.url;
    if (hit) URL.revokeObjectURL(hit.url);
    const url = URL.createObjectURL(new Blob([m.bytes], { type: m.mime }));
    this.map.set(id, { bytes: m.bytes, url });
    return url;
  }
  dispose() {
    for (const v of this.map.values()) URL.revokeObjectURL(v.url);
    this.map.clear();
  }
}

const FLEX = { top: "flex-start", middle: "center", bottom: "flex-end" };

/** The text block of an element (paragraph divs inside a flex column). */
export function textNode(deck, e, { hints = false } = {}) {
  const look = M.textLook(deck, e);
  const empty = !e.text;
  const el = h("div.of-sl-txt", {
    style: {
      padding: `${TEXT_PAD.y}px ${TEXT_PAD.x}px`,
      justifyContent: FLEX[look.valign] || "flex-start",
      fontFamily: `"${look.font}", sans-serif`,
      fontSize: `${look.size * M.PT}px`,
      lineHeight: String(LINE_HEIGHT),
      color: look.color,
      fontWeight: look.bold ? "700" : "400",
      fontStyle: look.italic ? "italic" : "normal",
      textDecoration: look.underline ? "underline" : "none",
      textAlign: look.align,
    },
  });
  if (empty && hints && e.ph) el.append(h("div.of-sl-p.of-sl-hint", t(M.placeholderHint(e.ph))));
  else el.append(...paragraphs(e.text, look.bullets, e.spans, e.levels));
  return el;
}

/**
 * Paragraph divs; with spans, formatted pieces become <span>s (offsets count the "\n" between paragraphs). List levels
 * indent a paragraph by render.js ▸ LEVEL_INDENT em each (data-lvl and data-bu in office-slides.css).
 */
export function paragraphs(text, bullets, spans = null, levels = null) {
  let at = 0;
  return String(text || "").split("\n").map((p, i) => {
    const start = at;
    at += p.length + 1;
    const lvl = levels?.[i] || 0;
    const cls = `div.of-sl-p${bullets && p.trim() ? ".is-bullet" : ""}`;
    const attrs = lvl ? { "data-lvl": String(lvl), "data-bu": String(lvl % BULLETS.length) } : {};
    if (!p || !spans?.length) return h(cls, attrs, p || "​");
    return h(cls, attrs, ...M.spanSegments(text, spans, start, start + p.length).map((s) => (Object.keys(s.fmt).length ? h("span", { style: spanCss(s.fmt) }, s.text) : s.text)));
  });
}
const spanCss = (f) => ({ fontWeight: f.bold === undefined ? null : f.bold ? "700" : "400", fontStyle: f.italic === undefined ? null : f.italic ? "italic" : "normal", textDecoration: f.underline === undefined ? null : f.underline ? "underline" : "none", color: f.color || null, fontFamily: f.font ? `"${f.font}", sans-serif` : null, fontSize: f.size ? `${f.size * M.PT}px` : null });

/** A chart element as inline SVG (same display list as the PDF and PNG export). */
function chartNode(deck, e) {
  const box = h("div.of-sl-chart");
  try {
    const svg = displayListToSVG({ width: e.w, height: e.h, items: chartItems(deck, e, measure) });
    const node = document.importNode(new DOMParser().parseFromString(svg, "image/svg+xml").documentElement, true);
    node.setAttribute("aria-hidden", "true");
    box.append(node);

  } catch {
    box.textContent = t("Chart not available");
  }
  return box;
}

const NS = "http://www.w3.org/2000/svg";
const svgEl = (name, attrs, ...kids) => {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
};
let gradients = 0;
function gradientDef(g, w, hh) {
  const l = L.gradientLine(g, w, hh);
  const attrs = g.type === "radial" ? { cx: l.cx, cy: l.cy, r: l.r } : { x1: l.x0, y1: l.y0, x2: l.x1, y2: l.y1 };
  return svgEl(g.type === "radial" ? "radialGradient" : "linearGradient", { id: `of-sl-g${++gradients}`, gradientUnits: "userSpaceOnUse", ...attrs }, ...g.stops.map((s) => svgEl("stop", { offset: s.at, "stop-color": s.color, "stop-opacity": s.alpha ?? null })));
}

function shapeSvg(e, { paint = true } = {}) {
  const line = e.type === "shape" && e.shape === "line";
  const width = e.stroke && e.strokeWidth ? e.strokeWidth : 0;
  const grad = paint && !line && e.gradient ? gradientDef(e.gradient, Math.max(1, e.w), Math.max(1, e.h)) : null;
  return svgEl("svg", { class: "of-sl-svg", width: Math.max(1, e.w), height: Math.max(1, e.h), "aria-hidden": "true" },
    ...(grad ? [svgEl("defs", {}, grad)] : []),
    svgEl("path", {
      d: M.pathToSvg(M.outline(e)), fill: grad ? `url(#${grad.id})` : (paint && !line && e.fill) || "none", stroke: width ? e.stroke : "none", "stroke-width": width,
      "stroke-dasharray": L.dashArray(e.dash, width)?.join(" ") || null, "vector-effect": "non-scaling-stroke",
    }),
    ...(L.arrowHeads(e) ? [svgEl("path", { d: M.pathToSvg(L.arrowHeads(e)), fill: e.stroke })] : []));
}

/** A picture: the visible part of the crop, cut out in the shape of its mask, with an outline. */
function pictureNodes(deck, e, urls) {
  const src = urls?.url(deck, e.media);
  if (!src) return [h("div.of-sl-missing", t("Picture not available"))];
  const alt = deck.media[e.media]?.name || "";
  const b = L.cropBox(e);
  const img = h("img.of-sl-img", { src, alt, draggable: "false" });
  const cut = e.crop || e.mask;
  if (cut) Object.assign(img.style, { position: "absolute", left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, maxWidth: "none" });
  const pic = cut ? h("div.of-sl-pic", { style: e.mask ? { clipPath: `path("${M.pathToSvg(M.outline(e))}")` } : {} }, img) : img;
  return e.stroke && e.strokeWidth ? [pic, shapeSvg(e, { paint: false })] : [pic];
}

/** CSS of opacity and shadow. The shadow falls in one direction on the slide, however the object is turned. */
function effects(e) {
  if (!e.shadow) return e.opacity === undefined ? {} : { opacity: String(e.opacity) };
  const r = (-(e.rot || 0) * Math.PI) / 180;
  const x = e.shadow.x * Math.cos(r) - e.shadow.y * Math.sin(r), y = e.shadow.x * Math.sin(r) + e.shadow.y * Math.cos(r);
  return { ...(e.opacity === undefined ? {} : { opacity: String(e.opacity) }), filter: `drop-shadow(${((e.flipH ? -x : x)).toFixed(2)}px ${(e.flipV ? -y : y).toFixed(2)}px ${e.shadow.blur / 2}px rgb(0 0 0 / ${e.shadow.alpha}))` };
}

/** One element as a positioned node (data-id = element id). */
export function elementNode(deck, e, urls, { hints = false } = {}) {
  const tf = [`rotate(${e.rot || 0}deg)`, e.flipH || e.flipV ? `scale(${e.flipH ? -1 : 1}, ${e.flipV ? -1 : 1})` : ""].join(" ");
  const node = h(`div.of-sl-el.is-${e.type}${e.master ? ".is-master" : ""}`, { "data-id": e.master ? null : e.id, style: { left: `${e.x}px`, top: `${e.y}px`, width: `${e.w}px`, height: `${Math.max(e.h, 1)}px`, transform: tf, ...effects(e) } });
  if (e.type === "chart") node.append(chartNode(deck, e));
  else if (e.type === "image") node.append(...pictureNodes(deck, e, urls));
  else if (e.type === "table") {
    const look = M.textLook(deck, e);
    const tbl = h(`table.of-sl-table${e.grid ? `.is-${e.grid}` : ""}`, { style: { fontFamily: `"${look.font}", sans-serif`, fontSize: `${look.size * M.PT}px`, color: look.color } },
      ...e.rows.map((r, ri) => h("tr", ...r.map((c, ci) => h(e.header && ri === 0 ? "th" : "td", { "data-r": String(ri), "data-c": String(ci), style: { background: e.header && ri === 0 ? null : e.fill || null } }, ...paragraphs(c, false))))));
    tbl.style.setProperty("--of-sl-grid", e.stroke || "#9ca3af");
    tbl.style.setProperty("--of-sl-head", deck.theme.accent);
    tbl.style.setProperty("--of-sl-head-text", L.inkOn(deck.theme.accent));
    node.append(tbl);
  } else {
    if (e.type === "shape" || e.fill || e.gradient || (e.stroke && e.strokeWidth)) node.append(shapeSvg(e));
    if (e.type !== "shape" || e.shape !== "line") node.append(textNode(deck, e, { hints }));
  }
  return node;
}

/** A whole slide at 1:1 (slide px); scale it with CSS transforms. `live`: a background video plays (slide show). */
export function slideNode(deck, slide, urls, { hints = false, live = false } = {}) {
  const back = M.backgroundOf(deck, slide);
  const bg = back?.media ? urls?.url(deck, back.media) : null;
  const grad = back?.gradient;
  const el = h("div.of-sl-slide", { style: { width: `${deck.size.w}px`, height: `${deck.size.h}px`, background: back?.color || deck.theme.bg, backgroundImage: grad ? L.gradientCss(grad) : bg ? `url("${bg}")` : null } });
  const film = live && back?.video && urls?.url(deck, back.video);
  if (film) el.append(h("video.of-sl-film", { src: film, muted: true, loop: true, autoplay: true, playsInline: true, "aria-hidden": "true" }));
  el.append(...M.renderElements(deck, slide).map((e) => elementNode(deck, e, urls, { hints: hints && !e.master })));

  return el;
}

/** A slide scaled into a box of `width` px (thumbnails, sorter, presenter preview). */
export function scaledSlide(deck, slide, urls, width) {
  const s = width / deck.size.w;
  const inner = slideNode(deck, slide, urls);
  inner.style.transform = `scale(${s})`;
  inner.style.transformOrigin = "0 0";
  return h("div.of-sl-scaled", { style: { width: `${width}px`, height: `${Math.round(deck.size.h * s)}px` } }, inner);
}
