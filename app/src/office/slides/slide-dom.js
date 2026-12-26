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

const SMALL = 480; // px; decoded in the same frame that shows it (browsers put off only larger pictures)

/** A small copy of a picture for thumbnails, and to show until the picture itself is decoded. */
async function shrink(m, blob) {
  if (/svg/.test(m.mime) || (m.w && m.h && m.w * m.h <= SMALL * SMALL)) return null;
  const b = await createImageBitmap(blob, { resizeWidth: SMALL, resizeQuality: "medium" });
  const c = new OffscreenCanvas(b.width, b.height);
  c.getContext("2d").drawImage(b, 0, 0);
  b.close();
  return c.convertToBlob({ type: "image/webp", quality: 0.85 });
}

export class MediaUrls {
  constructor() {
    this.map = new Map(); // id → { bytes, url, small: url of the small copy or null while it is made, image, wait }
    this.queue = Promise.resolve();
  }
  entry(deck, id) {
    const m = deck.media?.[id];
    if (!m?.bytes) return null;
    const hit = this.map.get(id);
    if (hit && hit.bytes === m.bytes) return hit;
    if (hit) this.drop(hit);
    const blob = new Blob([m.bytes], { type: m.mime });
    const c = { bytes: m.bytes, url: URL.createObjectURL(blob), small: null, image: null, wait: [] };
    this.map.set(id, c);
    if (/^image\//.test(m.mime) && typeof Image === "function") {
      // one after the other: a deck full of photos does not take the whole computer
      this.queue = this.queue.then(async () => {
        if (this.map.get(id) !== c) return;
        const small = await shrink(m, blob).catch(() => null);
        if (this.map.get(id) !== c) return;
        const image = new Image();
        image.src = small ? URL.createObjectURL(small) : c.url;
        await image.decode?.().catch(() => {});
        c.image = image; // held, so that the browser keeps it at hand
        c.small = image.src;
        for (const fn of c.wait.splice(0)) fn(c.small);
      });
    }
    return c;
  }
  url(deck, id) {
    return this.entry(deck, id)?.url || null;
  }
  /** Calls `fn(url)` with the small copy of a picture, at once when there is one. */
  small(deck, id, fn) {
    const c = this.entry(deck, id);
    if (c?.small) fn(c.small);
    else c?.wait.push(fn);
  }
  /** The picture for an <img>: the small copy lies below it until it is decoded, so that nothing is empty for a moment. */
  fill(img, deck, id) {
    const c = this.entry(deck, id);
    if (c.small && c.small !== c.url) Object.assign(img.style, { backgroundImage: `url("${c.small}")`, backgroundSize: "100% 100%" });
    img.src = c.url;
    img.decode?.().catch(() => {}).then(() => requestAnimationFrame(() => {
      img.dataset.ready = "";
      img.style.backgroundImage = "";
    }));
  }
  /** The same pictures for thumbnails: only small copies, filled in when they are made. */
  get thumbs() {
    return {
      url: (deck, id) => this.url(deck, id),
      fill: (img, deck, id) => this.small(deck, id, (url) => (img.src = url)),
      back: (el, deck, id) => this.small(deck, id, (url) => el.dataset.back === id && (el.style.backgroundImage = `url("${url}")`)),
    };
  }
  back(el, deck, id) {
    const c = this.entry(deck, id);
    el.style.backgroundImage = `url("${c.url}")${c.small && c.small !== c.url ? `, url("${c.small}")` : ""}`;
  }
  drop(c) {
    URL.revokeObjectURL(c.url);
    if (c.small && c.small !== c.url) URL.revokeObjectURL(c.small);
  }
  dispose() {
    for (const c of this.map.values()) this.drop(c);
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
  if (!urls?.url(deck, e.media)) return [h("div.of-sl-missing", t("Picture not available"))];
  const alt = deck.media[e.media]?.name || "";
  const b = L.cropBox(e);
  const img = h("img.of-sl-img", { alt, draggable: "false" });
  urls.fill(img, deck, e.media);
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

const placement = (e) => ({ left: `${e.x}px`, top: `${e.y}px`, width: `${e.w}px`, height: `${Math.max(e.h, 1)}px`, transform: [`rotate(${e.rot || 0}deg)`, e.flipH || e.flipV ? `scale(${e.flipH ? -1 : 1}, ${e.flipV ? -1 : 1})` : ""].join(" "), ...effects(e) });

/** One element as a positioned node (data-id = element id). */
export function elementNode(deck, e, urls, { hints = false } = {}) {
  const node = h(`div.of-sl-el.is-${e.type}${e.master ? ".is-master" : ""}`, { "data-id": e.master ? null : e.id, style: placement(e) });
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
export const slideNode = (deck, slide, urls, opts) => updateSlideNode(h("div.of-sl-slide"), deck, slide, urls, opts);

const drawn = new WeakMap(); // slide node → { back, els: Map of key → { sig, at, node } }

/**
 * Brings a slide node up to date with the model, or to another slide. Only elements that look different are built
 * again; one that moved is moved, and a picture keeps its <img>, which would have to be decoded again otherwise.
 * `fresh`: builds every element again (after an animation or a cancelled gesture changed the nodes).
 */
export function updateSlideNode(el, deck, slide, urls, { hints = false, fresh = false, live = false } = {}) {
  let d = drawn.get(el);
  if (!d) drawn.set(el, (d = { back: "", els: new Map() }));
  const ground = M.backgroundOf(deck, slide);
  const grad = ground?.gradient;
  const media = !grad && ground?.media && urls?.url(deck, ground.media) ? ground.media : null;
  const back = JSON.stringify([deck.size, ground?.color || deck.theme.bg, grad, media && urls.url(deck, media)]);
  if (back !== d.back) {
    d.back = back;
    Object.assign(el.style, { width: `${deck.size.w}px`, height: `${deck.size.h}px`, backgroundColor: ground?.color || deck.theme.bg, backgroundImage: grad ? L.gradientCss(grad) : "" });
    el.dataset.back = media || "";
    if (media) urls.back(el, deck, media);
  }
  const theme = JSON.stringify(deck.theme);
  const next = new Map();
  for (const [i, e] of M.renderElements(deck, slide).entries()) {
    const key = e.master ? `master ${i}` : e.id;
    const was = d.els.get(key);
    const at = JSON.stringify([e.x, e.y, e.rot, e.flipH, e.flipV]);
    const sig = JSON.stringify([{ ...e, x: 0, y: 0, rot: 0, flipH: 0, flipV: 0, z: 0 }, theme, e.type === "image" && urls?.url(deck, e.media)]);
    if (was && !fresh && was.sig === sig && !touched.has(was.node)) {
      if (was.at !== at) Object.assign(was.node.style, placement(e));
      next.set(key, { sig, at, node: was.node });
      continue;
    }
    const node = elementNode(deck, e, urls, { hints: hints && !e.master });
    if (was) keepPicture(was.node, node);
    next.set(key, { sig, at, node });
  }
  const nodes = [...next.values()].map((x) => x.node);
  const stay = new Set(nodes);
  for (const x of d.els.values()) if (!stay.has(x.node)) x.node.remove();
  let place = el.firstChild;
  for (const n of nodes) {
    if (n === place) place = place.nextSibling;
    else el.insertBefore(n, place);
  }
  d.els = next;
  const film = live && ground?.video && urls?.url(deck, ground.video);
  if (film) el.prepend(h("video.of-sl-film", { src: film, muted: true, loop: true, autoplay: true, playsInline: true, "aria-hidden": "true" }));
  return el;
}

const touched = new WeakSet();
/** Says that the content of an element node was changed by hand, so that the next update builds it again. */
export const touch = (node) => node && touched.add(node);

/** A picture built again keeps its decoded <img>. */
export function keepPicture(from, to) {
  const a = from.querySelector("img.of-sl-img"), b = to.querySelector("img.of-sl-img");
  if (!a || !b || !a.src || a.src !== b.src) return;
  a.style.cssText = b.style.cssText;
  a.alt = b.alt;
  if (a.dataset.ready !== undefined) a.style.backgroundImage = "";
  b.replaceWith(a);
}

/** A slide scaled into a box of `width` px (thumbnails, sorter, presenter preview). */
export function scaledSlide(deck, slide, urls, width) {
  const s = width / deck.size.w;
  const inner = slideNode(deck, slide, (width <= 320 && urls?.thumbs) || urls);
  inner.style.transform = `scale(${s})`;
  inner.style.transformOrigin = "0 0";
  return h("div.of-sl-scaled", { style: { width: `${width}px`, height: `${Math.round(deck.size.h * s)}px` } }, inner);
}
