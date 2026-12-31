// Scene graph → display list compiler. Display lists (docs/engine-contracts.md §2) are cached per
// node, in document units, independent of zoom — so panning/zooming never rebuilds geometry.
import { shapeGeometry, visualBounds } from "../core/nodes.js";
import { pathToData, pathBBox } from "./vector/path.js";
import { parseColor, rgbToHex } from "../core/color.js";
import { mul, ident, rectUnion } from "../core/math.js";
import { layoutStory } from "./layout/index.js";
import { measurer, fontState, bumpFonts } from "../core/fonts.js";
import { renderTable } from "./layout/table-render.js";
import { normalizeChart, resolveData, describeChart } from "./layout/chart-data.js";
import { renderChart } from "./layout/chart-render.js";
import { createCanvas } from "../core/doc.js";
import { loadPixelEngine } from "./pixel/registry.js";
import { masterItems, skippedItems, masterSync, loadMasterSync } from "./layout/masters.js";
import { fieldsOf, fieldValues } from "./layout/fields.js";

/** Bump when something outside a node changes what it draws (an asset finishes decoding, ...). */
export const dlState = { version: 0 };

// ------------------------------------------------------------------ paints

const stopsOf = (stops) =>
  stops
    .map((s) => {
      const c = parseColor(s.color);
      return withCmyk({ o: s.o, color: rgbToHex(c.r, c.g, c.b), alpha: (s.alpha ?? 1) * c.a }, s);
    })
    .sort((a, b) => a.o - b.o);

/** Native CMYK values (percent) and spot names travel with the paint for print output (docs/color-management.md). */
function withCmyk(p, src) {
  if (Array.isArray(src.cmyk) && src.cmyk.length === 4) p.cmyk = src.cmyk;
  if (src.spot) p.spot = src.spot;
  return p;
}

/**
 * Fill → display-list Paint. Gradient coordinates are unit-bbox relative and resolved against `bbox`; `pad` is how far
 * the painted area reaches past it (strokes), which repeats and conic images must cover too.
 */
export function paintFrom(fill, bbox, pad = 0) {
  if (!fill) return null;
  const b = bbox || { x: 0, y: 0, w: 1, h: 1 };
  const area = pad > 0 ? { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad } : b;
  switch (fill.type) {
    case "solid": {
      const c = parseColor(fill.color);
      return withCmyk({ type: "solid", color: rgbToHex(c.r, c.g, c.b), alpha: (fill.alpha ?? 1) * c.a }, fill);
    }
    case "linear":
      return gradientPaint(fill, area, {
        type: "linear",
        x0: b.x + fill.x0 * b.w, y0: b.y + fill.y0 * b.h,
        x1: b.x + fill.x1 * b.w, y1: b.y + fill.y1 * b.h,
        stops: stopsOf(fill.stops),
      });
    case "radial": {
      const R = Math.max(b.w, b.h);
      return gradientPaint(fill, area, {
        type: "radial",
        cx: b.x + fill.cx * b.w, cy: b.y + fill.cy * b.h, r: Math.max(0.0001, fill.r * R),
        fx: b.x + (fill.fx ?? fill.cx) * b.w, fy: b.y + (fill.fy ?? fill.cy) * b.h,
        stops: stopsOf(fill.stops),
      });
    }
    case "conic":
      // `box`: the area an image fallback must cover (SVG has no conic gradients; the image code loads in advance)
      if (!gradientRaster) loadGradientRaster().catch(() => {});
      return gradientPaint(fill, area, { type: "conic", cx: b.x + fill.cx * b.w, cy: b.y + fill.cy * b.h, angle: fill.angle || 0, stops: stopsOf(fill.stops), box: { x: area.x, y: area.y, w: area.w, h: area.h } });
    case "mesh":
      // mesh fills of shapes are drawn by meshFillItems; elsewhere (text, strokes) they show their mean color
      return meshFallback(fill);
    default:
      return null;
  }
}

// ------------------------------------------------------------------ gradient model

// Steps, midpoints, easing, repeat/reflect and other blend spaces (engine/paint/gradient.js) load on demand: such a
// gradient draws its plain stops until the module lands, then the display lists are rebuilt (meshEngineListeners).
let gradientEngine = null;
let gradientEngineLoad = null;
/** Loads the gradient model; exports await it (with the mesh engine: `ensurePaintEngines`). */
export function ensureGradientEngine() {
  return (gradientEngineLoad ||= import("./paint/gradient.js").then((m) => {
    gradientEngine = m;
    dlState.version++;
    for (const fn of meshEngineListeners) fn();
    return m;
  }));
}
let gradientRaster = null;
let gradientRasterLoad = null;
const loadGradientRaster = () => (gradientRasterLoad ||= import("./paint/gradient-raster.js").then((m) => (gradientRaster = m)));
/** Loads every on-demand paint engine (mesh rasterizer, gradient model, conic images for SVG, pixel effects) before an export renders. */
export function ensurePaintEngines() {
  return Promise.all([ensureMeshEngine(), ensureGradientEngine(), loadGradientRaster(), loadPixelEngine()]);
}
/**
 * A conic paint as a PNG image for the SVG backend's `conicImage` option: { href, x, y, w, h } or null (before
 * `ensurePaintEngines` or without a canvas).
 */
export function conicImageUrl(paint) {
  const img = gradientRaster?.conicImage(paint);
  if (!img) return null;
  try {
    const c = createCanvas(img.width, img.height);
    c.getContext("2d").putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    const href = c.toDataURL ? c.toDataURL("image/png") : null;
    return href ? { href, x: img.x, y: img.y, w: img.w, h: img.h } : null;
  } catch {
    return null;
  }
}
const plainStop = (s) => !s || ((s.mid === undefined || s.mid === 0.5) && (!s.ease || s.ease === "linear"));
/** Does a gradient fill use the model's extras (the same test as gradient.js ▸ isPlainGradient)? */
export const gradientExtras = (f) =>
  !!f && Array.isArray(f.stops) && (f.steps >= 2 || (!!f.spread && f.spread !== "pad") || (!!f.space && f.space !== "srgb") || !f.stops.every(plainStop));

function gradientPaint(fill, b, paint) {
  if (!gradientExtras(fill)) return paint;
  if (!gradientEngine) {
    ensureGradientEngine().catch(() => {});
    return paint;
  }
  // any CSS color the document holds becomes #rrggbb plus alpha for the model
  const stops = fill.stops.map((s) => {
    const c = parseColor(s?.color);
    return { ...s, color: rgbToHex(c.r, c.g, c.b), alpha: (s?.alpha ?? 1) * c.a };
  });
  return gradientEngine.resolvePaint({ ...fill, stops }, paint, b);
}

function strokeFrom(s, bbox, widthMul = 1) {
  if (!s || !(s.width > 0)) return null;
  // sharp corners reach out as far as the miter limit allows
  const reach = ((s.width * widthMul) / 2) * ((s.join || "miter") === "miter" ? s.miterLimit || 4 : 1.5);
  const paint = paintFrom(s.fill || { type: "solid", color: "#000000" }, bbox, reach);
  if (!paint) return null;
  return {
    paint,
    width: s.width * widthMul,
    cap: s.cap || "butt",
    join: s.join || "miter",
    miterLimit: s.miterLimit || 4,
    dash: s.dash && s.dash.length ? s.dash.slice() : null,
    dashOffset: s.dashOffset || 0,
  };
}

const pathItem = (d, rule, fill, stroke) => ({ t: "path", d, rule, fill, stroke, m: ident() });
const groupItem = (items, o = {}) => ({
  t: "group", items, m: o.m || ident(), opacity: o.opacity ?? 1, blend: o.blend || "normal",
  clip: o.clip || null, isolate: !!o.isolate, fx: o.fx || null, mask: o.mask || null, b: o.b || null, alt: o.alt || null,
});

// ------------------------------------------------------------------ mesh gradients

// The mesh rasterizer (engine/paint/mesh-gradient.js) loads on demand: the first mesh fill starts the import and shows
// its mean color until it lands; then the display lists are rebuilt and the listeners (the canvas) repaint.
let meshEngine = null;
let meshEngineLoad = null;
/** Called when the mesh engine has loaded (the canvas view repaints). */
export const meshEngineListeners = new Set();
/** Loads the mesh gradient engine; exports await it so a mesh never prints as its fallback color. */
export function ensureMeshEngine() {
  return (meshEngineLoad ||= import("./paint/mesh-gradient.js").then((m) => {
    meshEngine = m;
    dlState.version++;
    for (const fn of meshEngineListeners) fn();
    return m;
  }));
}

function meshFallback(fill) {
  const pts = Array.isArray(fill.points) ? fill.points : [];
  if (meshEngine?.isMesh(fill)) return { type: "solid", ...meshEngine.averageColor(fill) };
  const c = parseColor(pts[0]?.color || "#808080");
  return { type: "solid", color: rgbToHex(c.r, c.g, c.b), alpha: (pts[0]?.alpha ?? 1) * c.a };
}

/** Largest side of a mesh raster (pixels) and the oversampling of document units. */
const MESH_MAX_SIDE = 1600;
const MESH_SCALE = 2;
const meshRasters = new Map(); // key → { source, rgba, width, height }, least recently used first

function meshRaster(mesh, bbox, key, W, H, transform) {
  const k = `${key}|${W}x${H}|${transform.join(",")}`;
  let r = meshRasters.get(k);
  if (r) {
    meshRasters.delete(k);
    meshRasters.set(k, r);
    return r;
  }
  const { data } = meshEngine.rasterizeMesh(mesh, { width: W, height: H, transform });
  const source = createCanvas(W, H);
  source.getContext("2d").putImageData(new ImageData(data, W, H), 0, 0);
  r = { source, rgba: data, width: W, height: H };
  meshRasters.set(k, r);
  while (meshRasters.size > 24) meshRasters.delete(meshRasters.keys().next().value);
  return r;
}

let meshIds = 0;
/** Display-list items of a mesh fill: the rendered mesh as an image, clipped to the shape (null: draw a fallback). */
function meshFillItems(fill, d, rule, bbox) {
  if (!meshEngine) {
    ensureMeshEngine().catch(() => {});
    return null;
  }
  if (!meshEngine.isMesh(fill) || !(bbox.w > 0) || !(bbox.h > 0)) return null;
  const ub = meshEngine.meshBounds(fill);
  const L = { x: bbox.x + ub.x * bbox.w, y: bbox.y + ub.y * bbox.h, w: ub.w * bbox.w, h: ub.h * bbox.h };
  if (!(L.w > 0) || !(L.h > 0)) return [];
  const s = Math.min(MESH_SCALE, MESH_MAX_SIDE / Math.max(L.w, L.h));
  const W = Math.max(1, Math.ceil(L.w * s));
  const H = Math.max(1, Math.ceil(L.h * s));
  const transform = [bbox.w * s, 0, 0, bbox.h * s, (bbox.x - L.x) * s, (bbox.y - L.y) * s];
  let r;
  try {
    r = meshRaster(fill, bbox, meshEngine.meshKey(fill), W, H, transform);
  } catch {
    return null; // no canvas here (plain Node): the fallback color
  }
  const img = { id: `mesh${++meshIds}`, width: r.width, height: r.height, source: r.source, rgba: r.rgba, mesh: true };
  return [groupItem([{ t: "image", img, m: [1 / s, 0, 0, 1 / s, L.x, L.y], smooth: true }], { clip: { d, rule, m: ident() } })];
}

// ------------------------------------------------------------------ node compilers

function shapeItems(node) {
  const geo = shapeGeometry(node);
  if (!geo || !geo.subpaths.length) return [];
  const d = pathToData(geo);
  const bbox = pathBBox(geo) || { x: 0, y: 0, w: 0, h: 0 };
  const rule = node.rule || "nonzero";
  const mesh = node.fill?.type === "mesh" ? meshFillItems(node.fill, d, rule, bbox) : null;
  const fill = mesh ? null : paintFrom(node.fill, bbox);
  const st = node.stroke && node.stroke.width > 0 ? node.stroke : null;
  const align = st?.align || "center";
  const openOnly = geo.subpaths.every((s) => !s.closed);
  if (mesh) {
    // the mesh is drawn clipped to the shape; the stroke follows as its own item
    const stroke = st ? strokeFrom(st, bbox, align === "center" || openOnly ? 1 : 2) : null;
    if (!stroke) return mesh;
    if (align === "center" || openOnly) return mesh.concat([pathItem(d, rule, null, stroke)]);
  }
  if (!st) return fill ? [pathItem(d, rule, fill, null)] : [];
  if (align === "center" || openOnly) {
    const stroke = strokeFrom(st, bbox);
    return fill || stroke ? [pathItem(d, rule, fill, stroke)] : [];
  }
  const items = mesh ? mesh.slice() : [];
  if (fill) items.push(pathItem(d, rule, fill, null));
  const stroke = strokeFrom(st, bbox, 2);
  if (!stroke) return items;
  if (align === "inside") {
    items.push(groupItem([pathItem(d, rule, null, stroke)], { clip: { d, rule, m: ident() } }));
  } else {
    const pad = st.width * 4 + 8;
    const big = [["M", bbox.x - pad, bbox.y - pad], ["L", bbox.x + bbox.w + pad, bbox.y - pad], ["L", bbox.x + bbox.w + pad, bbox.y + bbox.h + pad], ["L", bbox.x - pad, bbox.y + bbox.h + pad], ["Z"]];
    items.push(groupItem([pathItem(d, rule, null, stroke)], { clip: { d: big.concat(d), rule: "evenodd", m: ident() } }));
  }
  return items;
}

function imageItems(node, ctx) {
  const asset = ctx.doc.assets[node.assetId];
  if (!asset) return [];
  const src = asset._bitmap;
  if (!src) {
    ctx.requestAsset?.(asset);
    return [];
  }
  const ref = asset._ref || (asset._ref = { id: asset.id, width: asset.w, height: asset.h, source: src, jpeg: asset.mime === "image/jpeg" ? asset.bytes : undefined });
  return [{ t: "image", img: ref, m: [node.w / asset.w, 0, 0, node.h / asset.h, 0, 0], smooth: node.smooth !== false }];
}

function pixelItems(node, ctx) {
  const canvas = ctx.doc.pixels.get(node.id);
  if (!canvas) return [];
  const ref = { id: node.id, width: canvas.width, height: canvas.height, source: canvas };
  return [{ t: "image", img: ref, m: [node.w / canvas.width, 0, 0, node.h / canvas.height, 0, 0], smooth: node.smooth !== false }];
}

// ------------------------------------------------------------------ text

// US English hyphenation. The pattern tables (about 17 KiB gzip) load on demand: the first paragraph that asks for
// hyphenation starts the import (or ensureHyphenation() does, which the app calls when idle and exports await).
// Until it arrives words are kept whole; when it lands the layout caches are invalidated (main.js repaints).
let hyphenator = null;
let hyphenatorLoad = null;
/** Loads the hyphenation patterns; resolves when hyphenated layout is available. */
export function ensureHyphenation() {
  return (hyphenatorLoad ||= import("./layout/hyphenation.js").then((m) => {
    hyphenator = m.createHyphenator();
    bumpFonts();
  }));
}
const hyphenate = (word) => {
  if (hyphenator) return hyphenator(word);
  ensureHyphenation();
  return [word];
};

const storyIds = new WeakMap();
let storyCounter = 0;
const idOf = (o) => {
  let v = storyIds.get(o);
  if (!v) storyIds.set(o, (v = ++storyCounter));
  return v;
};
const layoutCache = new Map();

/** Frame geometry handed to the layout engine for a text node. */
function frameSpec(node) {
  const artistic = node.w == null;
  return {
    x: 0, y: 0,
    w: artistic ? 1e7 : node.w,
    h: node.h == null ? 1e7 : node.h,
    columns: node.columns || 1,
    gutter: node.gutter ?? 12,
    insets: node.insets || { top: 0, right: 0, bottom: 0, left: 0 },
    verticalAlign: node.vAlign || "top",
    exclusions: node.wrap || undefined,
  };
}

/**
 * Lays out (and caches) the whole story a text node belongs to. Returns
 * `{result, frames:[nodes], index}` so editors and the DL builder share one layout.
 */
export function getStoryLayout(doc, node, pageNo = 1) {
  let entry = doc.stories[node.storyId];
  if (!entry) return null;
  if (doc.mergeView) entry = { ...entry, story: doc.mergeView.story(entry.story) }; // layout/merge-source.js
  const frames = node.linked ? doc.framesOfStory(node.storyId) : [node];
  const used = fieldsOf(entry.story);
  const fields = used.size ? fieldValues(doc, pageNo, used, getStoryLayout) : null;
  const key = `${fields ? JSON.stringify(fields) : ""}|${idOf(entry.story)}|${fontState.version}|${pageNo}|${frames.map((f) => `${f.id}:${f._rev | 0}:${f.w}x${f.h}:${f.fill?.color}`).join(",")}|${JSON.stringify(entry.defaults || null)}|${idOf(doc.styles)}`;
  const cacheKey = `${node.storyId}|${pageNo}`;
  const hit = layoutCache.get(cacheKey);
  if (hit && hit.key === key) return { ...hit, index: frames.indexOf(node) };
  const defaults = entry.defaults || { char: {}, para: {} };
  const nodeColor = frames[0].fill?.type === "solid" ? frames[0].fill.color : "#000000";
  const baseChar = { fontFamily: "Inter", fontSize: 24, fontWeight: 400, fontStyle: "normal", color: nodeColor, ...(defaults.char || {}) };
  const opts = {
    measure: measurer.measure,
    metrics: measurer.metrics,
    styles: doc.styles,
    defaults: { char: baseChar, para: { align: "left", lineHeight: 1.25, ...(defaults.para || {}) } },
    hyphenate,
    fields: fields || {},
  };
  const specs = frames.map(frameSpec);
  let result = layoutStory(entry.story, specs, opts);
  const artistic = frames.length === 1 && frames[0].w == null;
  if (artistic) {
    let maxW = 0;
    for (const l of result.frames[0].lines) maxW = Math.max(maxW, l.x + l.width);
    const needsAlign = entry.story.paragraphs.some((p) => (p.attrs?.align || defaults.para?.align || "left") !== "left");
    if (needsAlign && maxW > 0) {
      specs[0].w = maxW;
      result = layoutStory(entry.story, specs, opts);
    }
    result.artisticWidth = maxW;
  }
  const out = { key, result, frames, specs };
  if (layoutCache.size > 400) layoutCache.delete(layoutCache.keys().next().value);
  layoutCache.set(cacheKey, out);
  return { ...out, index: frames.indexOf(node) };
}

/** Lays a text out and keeps its real size on the node; whoever asked for the size before the layout asks again. */
function placeText(doc, node, pageNo) {
  const lay = getStoryLayout(doc, node, pageNo);
  const fr = lay && lay.index >= 0 ? lay.result.frames[lay.index] : null;
  if (!fr) return null;
  const w = node.w == null ? lay.result.artisticWidth || 0 : node.w;
  const h = node.w == null || node.h == null ? fr.usedHeight : node.h;
  const old = node._bounds;
  if (!old || old.w !== w || old.h !== h) {
    node._bounds = { x: 0, y: 0, w, h };
    invalidateBounds(node);
  }
  node._overflow = !!fr.overflow && lay.index === lay.frames.length - 1; // between linked frames the text just runs on
  return fr;
}

/**
 * Gives every text in `nodes` (and inside them) its real size without painting. Texts get their size when they are
 * painted; tools that place things ask earlier, often in the same step that made the text.
 */
export function measureTexts(doc, nodes) {
  for (const n of nodes) {
    if (n.type === "text") {
      try {
        placeText(doc, n, 1);
      } catch {
        /* a host without fonts: the size stays unknown */
      }
    }
    if (n.children?.length) measureTexts(doc, n.children);
  }
}

function textItems(node, ctx) {
  const fr = placeText(ctx.doc, node, ctx.pageNo || 1);
  if (!fr) return [];
  const boundsForPaint = node._bounds;
  const nodePaint = paintFrom(node.fill, boundsForPaint);
  const strokeSpec = node.stroke && node.stroke.width > 0 ? strokeFrom(node.stroke, boundsForPaint) : null;
  const runs = [];
  for (const line of fr.lines) {
    for (const r of line.runs) {
      if (!r.text) continue;
      const own = r.color ? paintFrom({ type: "solid", color: r.color, alpha: node.fill?.alpha ?? 1 }, boundsForPaint) : null;
      const paint = nodePaint && nodePaint.type !== "solid" ? nodePaint : own || nodePaint;
      runs.push({
        text: r.text,
        x: r.x,
        y: line.baseline - (r.baselineShift || 0),
        width: r.width,
        font: { family: r.font.family, size: r.font.size, weight: r.font.weight, style: r.font.style },
        fill: paint,
        stroke: strokeSpec,
        letterSpacing: r.tracking ? (r.tracking / 1000) * r.font.size : 0,
        underline: !!r.underline,
        strike: !!r.strike,
      });
    }
    if (line.bullet && line.bullet.text) {
      const b = line.bullet;
      runs.push({
        text: b.text, x: b.x, y: line.baseline, width: b.width || 0,
        font: b.font, fill: paintFrom({ type: "solid", color: b.color || "#000000" }, boundsForPaint), stroke: null,
        letterSpacing: 0, underline: false, strike: false,
      });
    }
  }
  return runs.length ? [{ t: "text", runs, m: ident(), node: node.id }] : [];
}

// ------------------------------------------------------------------ tables and charts

function invalidateBounds(node) {
  for (let n = node; n; n = n._parent) n._lbk = -1;
}

function tableNodeItems(node, ctx) {
  let res;
  try {
    res = renderTable(ctx.doc.mergeView?.table(node) || node, measurer, { fields: { pageNumber: String(ctx.pageNo || 1), pageCount: String(ctx.doc.pages.length) } });
  } catch {
    return [];
  }
  const b = node._bounds;
  node._tl = res.layout;
  node._bounds = { x: 0, y: 0, w: res.layout.w, h: res.layout.h };
  if (!b || b.w !== node._bounds.w || b.h !== node._bounds.h) invalidateBounds(node);
  const alt = node.alt ? { title: node.name, desc: node.alt } : null;
  return alt ? [groupItem(res.items, { alt })] : res.items;
}

function chartNodeItems(node, ctx) {
  if (!node.chart || !(node.w > 0) || !(node.h > 0)) return [];
  try {
    const chart = normalizeChart(node.chart);
    const { data } = resolveData(chart, (id) => {
      const t = ctx.doc.find(id);
      return t && t.type === "table" ? t : null;
    });
    const r = renderChart(chart, data, node.w, node.h, measurer);
    node._plot = r.plot;
    return [groupItem(r.items, { alt: { title: chart.title || node.name, desc: node.alt || describeChart(chart, data) } })];
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ main compiler

function place(items, m) {
  if (!items.length) return items;
  if (items.length === 1 && items[0].t !== "group") {
    items[0].m = mul(m, items[0].m);
    return items;
  }
  return [groupItem(items, { m: m.slice() })];
}

function clipPathFor(node) {
  if (node.type === "rect" || node.type === "ellipse" || node.type === "polygon" || node.type === "star" || node.type === "path") {
    const geo = shapeGeometry(node);
    return geo ? { d: pathToData(geo), rule: node.rule || "nonzero", m: ident() } : null;
  }
  const w = node.w ?? node._bounds?.w;
  const h = node.h ?? node._bounds?.h;
  if (w == null || h == null) return null;
  return { d: [["M", 0, 0], ["L", w, 0], ["L", w, h], ["L", 0, h], ["Z"]], rule: "nonzero", m: ident() };
}

/** Compiles one node to display-list items expressed in the node's PARENT space. */
export function nodeItems(node, ctx) {
  if (!node.visible) return [];
  // master-page content depends on the page it is drawn on (page-number fields): never cached
  if (ctx.nocache || (node.type === "text" && fieldsOf(ctx.doc.stories[node.storyId]?.story).size)) return compileNode(node, ctx);
  let key = `${node._rev | 0}|${dlState.version}|${fontState.version}`;
  // a chart linked to a table redraws when that table changes
  if (node.type === "chart" && node.chart?.source) key += `|${ctx.doc.find(node.chart.source.tableId)?._rev | 0}`;
  if (node._dl && node._dl.key === key) return node._dl.items;
  const items = compileNode(node, ctx);
  node._dl = { key, items };
  return items;
}

function childItems(node, ctx) {
  const out = [];
  for (const c of node.children || []) {
    if (ctx.skip?.has(c.id)) continue;
    const it = nodeItems(c, ctx);
    for (let i = 0; i < it.length; i++) out.push(it[i]);
  }
  return out;
}

function compileNode(node, ctx) {
  const hasFx = node.fx && node.fx.some((f) => f.enabled !== false);
  const maskItems = node.mask && node.mask.visible !== false ? nodeItems(node.mask, ctx) : null;

  if (node.type === "adjust") {
    return [{ t: "adjust", effect: node.effect, params: node.params || {}, opacity: node.opacity, blend: node.blend, mask: maskItems, m: node.m.slice() }];
  }

  let own = [];
  switch (node.type) {
    case "rect":
    case "ellipse":
    case "polygon":
    case "star":
    case "path":
      own = shapeItems(node);
      if (own[0]) own[0].node = node.id; // text and shapes say whose they are (engine/color/text-contrast.js)
      break;
    case "text":
      own = textItems(node, ctx);
      break;
    case "image":
      own = imageItems(node, ctx);
      break;
    case "pixel":
      own = pixelItems(node, ctx);
      break;
    case "table":
      own = tableNodeItems(node, ctx);
      break;
    case "chart":
      own = chartNodeItems(node, ctx);
      break;
  }

  const kids = node.children && node.children.length ? childItems(node, ctx) : [];
  const isGroup = node.type === "group";
  // adjustments nested under a layer apply to that layer only: render layer + effects in isolation
  const adjustKid = !isGroup && !!node.children?.some((c) => c.type === "adjust" && c.visible);
  const complex = node.opacity < 1 || node.blend !== "normal" || hasFx || !!maskItems || adjustKid;

  let inner;
  if (isGroup) inner = kids;
  else if (kids.length) {
    if (adjustKid) inner = own.concat(kids);
    else {
      const clip = clipPathFor(node);
      inner = own.concat(clip ? [groupItem(kids, { clip })] : kids);
    }
  } else inner = own;

  if (!inner.length) return [];
  if (!complex) {
    if (isGroup) return [groupItem(inner, { m: node.m.slice(), b: visualBounds(node) })];
    return place(inner, node.m);
  }
  return [
    groupItem(inner, {
      m: node.m.slice(),
      opacity: node.opacity,
      blend: node.blend,
      isolate: true,
      fx: hasFx ? node.fx.filter((f) => f.enabled !== false) : null,
      mask: maskItems,
      b: visualBounds(node),
    }),
  ];
}

/** Display list of a page's content (without its background). Master page items render underneath. */
export function buildPageDL(doc, page, { master = true } = {}) {
  const pageNo = Math.max(1, doc.pages.findIndex((p) => p.id === page.id) + 1);
  const ctx = { doc, page, pageNo, requestAsset: doc.requestAsset };
  const items = [];
  if (master && page.masterId) {
    const skip = skippedItems(doc, page);
    if (skip.size && !masterSync.run) loadMasterSync();
    for (const { node, dx, master: m } of masterItems(doc, page)) {
      const drawn = nodeItems(node, { ...ctx, page: m, nocache: true, skip });
      if (dx && drawn.length) items.push(groupItem(drawn, { m: [1, 0, 0, 1, dx, 0] }));
      else items.push(...drawn);
    }
  }
  for (const c of page.root.children) for (const it of nodeItems(c, ctx)) items.push(it);
  return { width: page.w, height: page.h, items };
}

/** Union of visual bounds of all visible top-level content — used for "zoom to content" and export. */
export function contentBounds(root) {
  let b = null;
  for (const c of root.children) if (c.visible) b = rectUnion(b, visualBounds(c));
  return b;
}
