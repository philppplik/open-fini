// SVG and PDF export of design pages. Not start-up code: load it with import() where a person exports.
import { createCanvas, ctx2d } from "./doc.js";
import { uid } from "./util.js";
import { buildPageDL, ensureHyphenation, ensurePaintEngines, conicImageUrl } from "../engine/dl.js";
import { renderToCanvas, CanvasPool } from "../engine/backends/canvas.js";
import { displayListToSVGResult } from "../engine/backends/svg.js";
import { prepareVectorDL, ensureRgba } from "./vector-dl.js";
import { MAX_SIDE } from "./export-limits.js";

const imageDataUrlCache = new WeakMap();
function encodeImage(ref) {
  if (imageDataUrlCache.has(ref)) return imageDataUrlCache.get(ref);
  let url = null;
  if (ref.source) {
    const c = createCanvas(ref.width, ref.height);
    ctx2d(c).drawImage(ref.source, 0, 0);
    url = c.toDataURL ? c.toDataURL("image/png") : null;
  }
  imageDataUrlCache.set(ref, url);
  return url;
}

export function exportSvg(app, page = app.page, { background = true } = {}) {
  const bg = background ? page.bg : null;
  const dl = prepareVectorDL(buildPageDL(app.doc, page), { rasterScale: 2, bg });
  const r = displayListToSVGResult(dl, { background: bg, encodeImage, conicImage: conicImageUrl, title: app.doc.name });
  return { ...r, warnings: [...dl.warnings, ...r.warnings] };
}

/** Display lists of pages prepared for PDF (effects flattened, page color painted behind content; `warnings` per list). */
export function pdfPageLists(app, pages, { rasterDpi = 200, bleed = 0 } = {}) {
  const doc = app.doc;
  const rasterScale = Math.max(1, rasterDpi / doc.dpi);
  return pages.map((p) => {
    const dl = prepareVectorDL(buildPageDL(doc, p), { rasterScale, bg: p.bg ? p.bg.slice(0, 7) : null, bleed });
    if (p.bg) dl.items.unshift({ t: "path", d: [["M", 0, 0], ["L", p.w, 0], ["L", p.w, p.h], ["L", 0, p.h], ["Z"]], rule: "nonzero", fill: { type: "solid", color: p.bg.slice(0, 7), alpha: 1 }, stroke: null, m: [1, 0, 0, 1, 0, 0], pageBg: true });
    return dl;
  });
}

/** Rasterizes a whole display list into one opaque image item (PDF/X-1a transparency flattening). */
export function rasterizeList(dl, scale, bg = "#ffffff") {
  const w = Math.min(MAX_SIDE, Math.ceil(dl.width * scale));
  const h = Math.min(MAX_SIDE, Math.ceil(dl.height * scale));
  const c = renderToCanvas(dl, { crop: { x: 0, y: 0, w: dl.width, h: dl.height }, width: w, height: h, bg, pool: new CanvasPool({ cpu: true }) });
  const ref = { id: uid("r"), width: w, height: h, source: c, flat: true };
  ensureRgba(ref);
  return { width: dl.width, height: dl.height, items: [{ t: "image", img: ref, m: [dl.width / w, 0, 0, dl.height / h, 0, 0], smooth: true }] };
}

/** Writes PDF bytes from prepared page display lists (`extra`: color, pdfx and report options of createPDF). */
export async function writePdf(app, lists, { bleed = 0, cropMarks = false, ...extra } = {}) {
  const { createPDF } = await import("../engine/backends/pdf.js");
  return createPDF(lists, {
    pxPerInch: app.doc.dpi,
    title: app.doc.name,
    creator: "OpenFini",
    producer: "OpenFini",
    bleed,
    cropMarks,
    fontProvider: (font) => app.fontBytes?.(font) || null,
    ...extra,
  });
}

export async function exportPdf(app, pages = app.doc.pages, { bleed = false, cropMarks = false, rasterDpi = 200 } = {}) {
  await ensureHyphenation();
  await ensurePaintEngines();
  const around = bleed ? Math.max(...pages.map((p) => p.bleed || 0)) : 0;
  const lists = pdfPageLists(app, pages, { rasterDpi, bleed: around });
  return writePdf(app, lists, { bleed: around, cropMarks });
}
