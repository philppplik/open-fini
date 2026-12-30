// Runs an export described by the options schema (engine/export/options.js): renders every planned file and saves it
// (one file directly, several as a ZIP archive) or hands the files to a callback (Send by email). Lazy: loaded by the
// Export dialog, the File ▸ Export as … commands and the Vibe export tools. See docs/export.md.
//
// Public API
//   detectEncoders()                 -> Promise<Set<mime>>  image types the browser can encode (WebP, AVIF vary)
//   exportEnv(app)                   -> env for normalizeExportSettings / visibleOptions (document facts)
//   exportInfo(app, name?)           -> info for planExport (pages, selection, layers); `name` instead of the document's
//   prepareExport(app, settings)     -> { st, info, plan, … }; renderJob(app, prep, job) -> one file of it (the preview)
//   renderExport(app, settings)      -> { files: [{ name, bytes, mime }], warnings, preflight }
//   runExport(app, settings)         -> renders and saves; single flight per document (a double click joins the run)
// Invariants
//   * Settings are normalized first, so partial, legacy and preset settings all work, and nothing outside the schema
//     reaches the encoders.
//   * The document is never changed: layer exports render a temporary page that holds only that layer.
import { zipSync } from "../../vendor/fflate/fflate.js";
import { t } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { formatBytes, uid } from "./util.js";
import { createCanvas, ctx2d } from "./doc.js";
import { pageBoundsOf } from "./transform.js";
import { canvasToBytes } from "./ofini.js";
import { activity } from "./activity.js";
import { singleFlight } from "./single-flight.js";
import { exportRaster } from "./io.js";
import { runJob } from "./workers/index.js";
import { pdfPageLists, writePdf } from "./export-vector.js";
import { prepareVectorDL } from "./vector-dl.js";
import { buildPageDL, ensureHyphenation, ensurePaintEngines, conicImageUrl } from "../engine/dl.js";
import { displayListToSVGResult } from "../engine/backends/svg.js";
import { normalizeExportSettings, planExport, formatInfo, spreadGroups } from "../engine/export/options.js";
import { xmpPacket, keywordList } from "../engine/export/bytes.js";
import { opaque } from "../engine/export/raster-encode.js";
import { combineSpread, imagePlacements, downsampleTarget, replaceImage } from "../engine/export/pdf-prep.js";

let encoders = null;
/** Image types this browser encodes for real (Safari, for example, silently returns PNG for WebP). */
export async function detectEncoders() {
  if (encoders) return encoders;
  const set = new Set(["image/png", "image/jpeg"]);
  try {
    const c = createCanvas(2, 2);
    ctx2d(c).fillRect(0, 0, 1, 1);
    const sig = { "image/webp": (b) => b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50, "image/avif": (b) => String.fromCharCode(...b.subarray(4, 12)) === "ftypavif" };
    for (const [type, ok] of Object.entries(sig)) {
      const b = await canvasToBytes(c, type, 0.8).catch(() => null);
      if (b && b.length > 12 && ok(b)) set.add(type);
    }
  } catch {
    set.add("image/webp"); // no canvas: assume the common case
  }
  return (encoders = set);
}

/** Top-level visible layers of a page with their bounds. */
function topLayers(page) {
  return page.root.children.filter((n) => n.visible !== false).map((n) => ({ node: n, name: n.name || "Layer", bounds: pageBoundsOf([n]) }));
}

/** Document facts the options depend on. */
export function exportEnv(app) {
  const doc = app.doc;
  let hasText = false;
  doc.walkAll((n) => {
    if (n.type === "text") hasText = true;
  }, { masters: true });
  const color = doc.settings?.color || {};
  return {
    pages: doc.pages.length,
    hasSelection: app.selection.length > 0,
    layers: app.page ? topLayers(app.page).filter((l) => l.bounds).length : 0,
    facing: !!doc.settings?.facing,
    page: app.page ? { w: app.page.w, h: app.page.h } : null,
    pageColor: app.page?.bg || null,
    dpi: doc.dpi || 96,
    cmykDoc: color.mode === "cmyk",
    wideGamut: !!color.rgb && color.rgb !== "srgb",
    encoders: encoders || new Set(["image/png", "image/jpeg", "image/webp"]),
    userFonts: (app.fonts?.size || 0) > 0,
    hasText,
    studio: app.studio,
  };
}

/** What planExport needs to know about the document. */
export function exportInfo(app, name) {
  const doc = app.doc;
  return {
    name: name || doc.name || "Untitled",
    dpi: doc.dpi || 96,
    current: Math.max(0, doc.pages.indexOf(app.page)),
    pages: doc.pages.map((p) => ({ name: p.name, w: p.w, h: p.h })),
    selection: app.selection.length ? pageBoundsOf(app.selection) : null,
    layers: app.page ? topLayers(app.page) : [],
    facing: !!doc.settings?.facing,
    date: new Date(),
  };
}

/** Metadata of these settings, or null when metadata is off. */
function metaOf(app, st, date) {
  if (!st.metadata) return null;
  return { title: st.metaTitle || app.doc.name || "", author: st.metaAuthor, rights: st.metaCopyright, description: st.metaDescription, keywords: keywordList(st.metaKeywords), creatorTool: "OpenFini", date };
}

const colorDoc = () => import("./color-doc.js");

// ------------------------------------------------------------------ raster

function backgroundOf(st) {
  if (st.background === "transparent") return null;
  if (st.background === "white") return "#ffffff";
  if (st.background === "custom") return st.bgColor;
  return undefined; // page color (white for formats without alpha)
}

const BIG = 20e6; // pixels from which a copy of the picture is worth avoiding

/** The layer or page a job shows. */
const pageOf = (doc, info, job) => {
  const page = doc.pages[job.page];
  return job.layer === null ? page : { ...page, root: { ...page.root, children: [info.layers[job.layer].node] } };
};

/** The picture of a job before it is encoded, as a canvas. */
async function renderPixels(app, { st, info }, job, { width, height } = job.size) {
  const canvasFormat = formatInfo(st.format).alpha ? "png" : "jpeg"; // decides only the fallback background of the render
  return (await exportRaster(app, { page: pageOf(app.doc, info, job), format: canvasFormat, area: job.area, width, height, background: backgroundOf(st), encode: false })).canvas;
}

async function rasterFile(app, prep, job, { signal, warnings }) {
  const { st, meta } = prep;
  const doc = app.doc;
  const f = formatInfo(st.format);
  const canvas = await renderPixels(app, prep, job);
  const { width, height } = canvas;
  signal?.throwIfAborted();
  const own = f.kind === "raster" && !f.encoder && f.id !== "jpeg"; // our encoders; the others are the browser's
  const gray = st.colorMode === "gray";
  const ppi = st.density && st.sizeMode !== "ppi" && !st.sizes ? st.density : job.size.ppi;
  const cd = (st.embedProfile && !gray) || st.colorMode === "cmyk" ? await colorDoc() : null;
  const icc = st.embedProfile && !gray ? { name: doc.settings.color?.rgb || "sRGB", bytes: cd.getColorContext(doc).rgbIcc() } : null;
  if (own || gray || st.sharpen !== "none") {
    const big = width * height > BIG;
    if (big) await runJob("export.ready", null, { signal });
    const img = ctx2d(canvas).getImageData(0, 0, width, height);
    if (own) canvas.width = canvas.height = 0; // its memory is needed for the encoder
    const settings = cd?.colorSettings(doc);
    const options = { format: f.id, st, pageTransparent: !doc.pages[job.page].bg, ppi, icc, meta, cmyk: st.colorMode === "cmyk" ? { settings, profile: settings.cmyk ? doc.assets?.[settings.cmyk]?.bytes || null : null } : null };
    const r = await runJob("export.encode", { img: { width, height, data: img.data }, options }, { signal, transfer: [img.data.buffer] });
    if (r.bytes) return r.bytes;
    ctx2d(canvas).putImageData(new ImageData(r.img.data, width, height), 0, 0);
  }
  // canvas encoders: JPEG, WebP, AVIF
  const encode = async (quality) => {
    signal?.throwIfAborted();
    let bytes = await canvasToBytes(canvas, f.mime, quality / 100);
    if (f.mime === "image/webp" && !(bytes[8] === 0x57 && bytes[9] === 0x45)) throw new Error(t("This browser cannot write WebP files."));
    if (f.mime === "image/avif" && String.fromCharCode(...bytes.subarray(4, 12)) !== "ftypavif") throw new Error(t("This browser cannot write AVIF files."));
    if (st.format === "jpeg") {
      const { jpegSetDensity, jpegAddXmp } = await import("../engine/export/jpeg-meta.js");
      bytes = jpegSetDensity(bytes, ppi);
      if (meta) bytes = jpegAddXmp(bytes, xmpPacket(meta));
      if (icc) bytes = (await import("../engine/color/embed.js")).embedIccJpeg(bytes, icc.bytes);
    }
    return bytes;
  };
  try {
    const first = await encode(st.quality);
    const limit = job.limit ?? (st.maxKB ? st.maxKB * 1000 : 0);
    if (!limit || first.length <= limit) return first;
    // the best quality whose file still fits
    let best = null;
    let smallest = first;
    for (let lo = 1, hi = st.quality - 1; lo <= hi; ) {
      const mid = (lo + hi) >> 1;
      const bytes = await encode(mid);
      if (bytes.length <= limit) {
        best = bytes;
        lo = mid + 1;
      } else {
        hi = mid - 1;
        if (bytes.length < smallest.length) smallest = bytes;
      }
    }
    if (!best) warnings.push(t("Even the lowest quality is larger than {size}. Choose a smaller width.", { size: formatBytes(limit) }));
    return best || smallest;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// ------------------------------------------------------------------ SVG

const FONT_MIME = (b) => (b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x32 ? "font/woff2" : b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x46 ? "font/woff" : b[0] === 0x4f && b[1] === 0x54 ? "font/otf" : "font/ttf");
function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function svgFile(app, { st, info, meta }, job) {
  const doc = app.doc;
  const page = doc.pages[job.page];
  const renderPage = pageOf(doc, info, job);
  const bg = st.svgBackground && job.layer === null ? page.bg : null;
  const dl = prepareVectorDL(buildPageDL(doc, renderPage), { rasterScale: Math.max(1, st.rasterDpi / (doc.dpi || 96)), bg });
  const cache = new Map();
  const encodeImage = (ref) => {
    if (cache.has(ref)) return cache.get(ref);
    let url = null;
    if (ref.source) {
      const c = createCanvas(ref.width, ref.height);
      ctx2d(c).drawImage(ref.source, 0, 0);
      let opaque = st.svgImages === "jpeg";
      if (opaque && ref.rgba) for (let i = 3; i < ref.rgba.length; i += 4) if (ref.rgba[i] !== 255) { opaque = false; break; }
      url = c.toDataURL ? c.toDataURL(opaque ? "image/jpeg" : "image/png", st.quality / 100) : null;
    }
    cache.set(ref, url);
    return url;
  };
  const fontFace = st.svgFonts === "embed" ? (font) => {
    const bytes = app.fontBytes?.(font);
    return bytes ? `data:${FONT_MIME(bytes)};base64,${base64(bytes)}` : null;
  } : null;
  const unitK = { px: 1, pt: 72, mm: 25.4, cm: 2.54, in: 1 }[st.svgUnit] / (st.svgUnit === "px" ? 1 : doc.dpi || 96);
  const whole = job.area.x === 0 && job.area.y === 0 && job.area.w === page.w && job.area.h === page.h;
  const r = displayListToSVGResult(dl, {
    background: bg,
    encodeImage,
    conicImage: conicImageUrl,
    title: meta?.title || "",
    description: meta?.description || "",
    metadata: meta && (meta.author || meta.rights || meta.keywords.length) ? xmpPacket(meta, { wrapper: false }) : "",
    precision: st.svgPrecision,
    responsive: st.svgResponsive,
    unit: st.svgUnit === "px" ? "" : st.svgUnit,
    pxPerUnit: unitK,
    viewBox: whole ? undefined : job.area,
    fontFace,
  });
  return { bytes: new TextEncoder().encode(r.svg), warnings: [...dl.warnings, ...r.warnings] };
}

// ------------------------------------------------------------------ PDF

async function resampled(ref, width, height) {
  const c = createCanvas(width, height);
  const g = ctx2d(c);
  g.imageSmoothingQuality = "high";
  if (ref.source) g.drawImage(ref.source, 0, 0, width, height);
  else {
    const src = createCanvas(ref.width, ref.height);
    ctx2d(src).putImageData(new ImageData(new Uint8ClampedArray(ref.rgba), ref.width, ref.height), 0, 0);
    g.drawImage(src, 0, 0, width, height);
  }
  return { id: uid("r"), width, height, source: c, rgba: g.getImageData(0, 0, width, height).data, flat: true };
}

/** Downsampling and image compression on prepared lists (new image references; the document's stay untouched). */
async function optimizeImages(lists, st, dpi, cmyk) {
  const cache = new Map();
  const target = st.downsample ? st.downsamplePpi : 0;
  for (const dl of lists) {
    for (const pl of imagePlacements(dl, dpi)) {
      const img = pl.item.img;
      const size = downsampleTarget(img, pl.ppi, target);
      const mode = st.imageCompression === "jpeg" && !cmyk ? "jpeg" : st.imageCompression;
      if (!size && mode === "auto") continue;
      if (!size && mode === "jpeg" && img.jpeg) continue; // already JPEG: re-encoding would only lose quality
      const key = `${img.id}|${size ? `${size.width}x${size.height}` : "-"}|${mode}`;
      let ref = cache.get(key);
      if (!ref) {
        ref = size ? await resampled(img, size.width, size.height) : { ...img, id: uid("r"), jpeg: undefined };
        if (!ref.rgba && img.rgba) ref.rgba = img.rgba;
        const wantJpeg = mode === "jpeg" || (mode === "auto" && !!img.jpeg); // auto keeps photos (JPEG) as JPEG
        if (wantJpeg && ref.rgba && opaque(ref.rgba) && ref.source) ref.jpeg = await canvasToBytes(ref.source, "image/jpeg", mode === "jpeg" ? st.imageQuality / 100 : 0.9);
        else ref.jpeg = undefined;
        cache.set(key, ref);
      }
      pl.parent.items[pl.index] = replaceImage(pl.item, ref);
    }
  }
}

/** Copies the item tree down to the image items, so replacing images never touches shared display-list objects. */
function cloneTree(dl) {
  const walk = (items) => items.map((it) => (it.t === "group" && Array.isArray(it.items) ? { ...it, items: walk(it.items) } : it));
  return { ...dl, items: walk(dl.items) };
}

async function pdfFile(app, { st, meta, date }, job) {
  const doc = app.doc;
  const dpi = doc.dpi || 96;
  await ensureHyphenation();
  await ensurePaintEngines();
  const pageObjs = job.pages.map((i) => doc.pages[i]);
  const bleedPx = st.bleed === "custom" ? (st.bleedMm / 25.4) * dpi : st.bleed === "document" ? undefined : 0;
  // spreads: a picture must not reach into the page beside it
  const around = st.spreads ? 0 : (bleedPx ?? Math.max(...pageObjs.map((p) => p.bleed || 0)));
  let lists = pdfPageLists(app, pageObjs, { rasterDpi: st.rasterDpi, bleed: around }).map(cloneTree);
  const warnings = lists.flatMap((l) => l.warnings);
  let groups = job.groups || pageObjs.map((_, k) => [job.pages[k]]);
  if (st.spreads) {
    const byIndex = new Map(job.pages.map((p, k) => [p, lists[k]]));
    groups = spreadGroups(job.pages, !!doc.settings?.facing);
    lists = groups.map((g) => combineSpread(g.map((p) => byIndex.get(p))));
  }
  const groupPages = groups.map((g) => doc.pages[g[0]]);
  const std = st.standard !== "none" ? st.standard : null;
  const cmyk = !!std || st.pdfColor === "cmyk" || doc.settings.color?.mode === "cmyk";
  if (st.downsample || st.imageCompression !== "auto") await optimizeImages(lists, st, dpi, cmyk);
  const fileName = `${job.name}.pdf`;
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const pdf = {
    title: meta ? meta.title : "",
    creationDate: date,
    author: meta?.author || undefined,
    subject: meta?.description || undefined,
    keywords: meta?.keywords.length ? meta.keywords : undefined,
    rights: meta?.rights || undefined,
    compress: st.compress,
    registrationMarks: st.registrationMarks,
    colorBars: st.colorBars,
    pageInfo: st.pageInfo && !std ? groups.map((g) => `${fileName}   ${g.length > 1 ? t("Pages {a}–{b}", { a: g[0] + 1, b: g[g.length - 1] + 1 }) : t("Page {n}", { n: g[0] + 1 })}   ${stamp}`) : undefined,
    pageLayout: st.pageLayout === "default" ? undefined : st.pageLayout,
    ...(st.embedFonts || std ? {} : { fontProvider: null }),
  };
  if (cmyk) {
    const r = await (await colorDoc()).printPdf(app, groupPages, { standard: std, convert: true, bleed: st.bleed === "document", bleedPx, cropMarks: st.cropMarks, rasterDpi: st.rasterDpi, lists, pdf });
    return { bytes: r.bytes, preflight: r.preflight, warnings };
  }
  const bleed = bleedPx !== undefined ? bleedPx : Math.max(...groupPages.map((p) => p.bleed || 0));
  return { bytes: await writePdf(app, lists, { ...pdf, bleed, cropMarks: st.cropMarks }), preflight: null, warnings };
}

// ------------------------------------------------------------------ run

/**
 * What an export will do: normalized settings, facts of the document, one job per file. The dialog prepares once and
 * renders single jobs for its preview, so the preview is the file. Throws when the settings cannot be exported.
 * @param {object} settings `fileName`: the name to use instead of the document's
 * @param {{date?: Date}} [o] the time written into the files
 */
export async function prepareExport(app, settings, { date = new Date() } = {}) {
  if (!app.doc?.pages?.length) throw new Error(t("There is nothing to export."));
  await detectEncoders();
  await ensurePaintEngines(); // mesh gradients and gradient extras render through on-demand engines
  const st = normalizeExportSettings(settings, exportEnv(app));
  const info = { ...exportInfo(app, settings.fileName), date };
  const plan = planExport(st, info);
  if (plan.warningKeys.length) throw new Error(plan.warningKeys.map(([k, p]) => t(k, p)).join(" "));
  return { st, info, plan, date, format: formatInfo(st.format), meta: metaOf(app, st, date) };
}

/**
 * Renders one file of a prepared export.
 * @returns {Promise<{name:string, bytes:Uint8Array, mime:string, warnings:string[], preflight:object|null}>}
 */
export async function renderJob(app, prep, job, { signal } = {}) {
  const { st, format: f } = prep;
  const doc = app.doc;
  const warnings = [];
  let preflight = null;
  let bytes;
  if (f.kind === "pdf") {
    const r = await pdfFile(app, prep, job);
    ({ bytes, preflight } = r);
    warnings.push(...r.warnings);
  } else if (f.kind === "svg") {
    const r = svgFile(app, prep, job);
    bytes = r.bytes;
    warnings.push(...r.warnings);
  } else if (f.kind === "psd") {
    const r = await (await import("./export-psd.js")).exportPsd(app, doc.pages[job.page]);
    bytes = r.bytes;
    warnings.push(...r.warnings);
  } else if (f.kind === "ora") {
    const r = await (await import("./import-raster.js")).exportOraFile(app, doc.pages[job.page], prep.date);
    bytes = r.bytes;
    if (r.skipped) warnings.push(t("{n, plural, one {# non-pixel or transformed layer is} other {# non-pixel or transformed layers are}} only in the merged image.", { n: r.skipped }));
  } else bytes = await rasterFile(app, prep, job, { signal, warnings });
  signal?.throwIfAborted();
  return { name: `${job.name}.${f.ext}`, bytes, mime: f.mime, warnings: [...new Set(warnings)], preflight };
}

/** The picture of a job as a canvas, before any loss: what the preview compares with. */
export const renderOriginal = (app, prep, job, size) => renderPixels(app, { ...prep, st: { ...prep.st, format: "png" } }, job, size);

/**
 * Renders every file of an export. `made(name)` may return a file that the preview has already made.
 * @returns {Promise<{files:{name:string, bytes:Uint8Array, mime:string}[], warnings:string[], preflight:object|null, ext:string, mime:string}>}
 */
export async function renderExport(app, settings, { signal, task, date, made } = {}) {
  const prep = await prepareExport(app, settings, { date });
  const { plan, format: f } = prep;
  const files = [];
  const warnings = [];
  let preflight = null;
  for (const [i, job] of plan.jobs.entries()) {
    if (task && plan.jobs.length > 1) {
      task.update({ progress: i / plan.jobs.length });
      await task.painted(); // so that the bar moves and Cancel is heard between two files
    }
    signal?.throwIfAborted();
    const r = made?.(`${job.name}.${f.ext}`) || (await renderJob(app, prep, job, { signal }));
    preflight = r.preflight || preflight;
    warnings.push(...r.warnings);
    files.push({ name: r.name, bytes: r.bytes, mime: r.mime });
  }
  signal?.throwIfAborted();
  return { files, warnings: [...new Set(warnings)], preflight, ext: f.ext, mime: f.mime, label: f.id.toUpperCase() };
}

/**
 * Renders and saves an export. `settings.deliver(files)` replaces saving (Send by email); `settings.date` and
 * `settings.made`: see renderExport. One run per document at a
 * time: a double click on Export or a repeated shortcut joins the running export instead of opening a second dialog.
 * @returns {Promise<{saved:string|null, files:number, bytes:number}>}
 */
export const runExport = singleFlight((app, settings) => runExportNow(app, settings), (app) => app.doc);

async function runExportNow(app, settings) {
  const docName = settings.fileName || app.doc.name;
  const stop = new AbortController();
  app.status?.(t("Exporting…"));
  try {
    const out = await activity.run({ label: t("Exporting “{name}”…", { name: docName }), cancel: () => stop.abort() }, (task) => renderExport(app, settings, { signal: stop.signal, task, date: settings.date, made: settings.made }));
    if (out.warnings.length) app.toast(out.warnings.join(" "), "warning", 6000);
    if (settings.deliver) {
      await settings.deliver(out.files);
      return { saved: null, files: out.files.length, bytes: out.files.reduce((a, f) => a + f.bytes.length, 0) };
    }
    let r;
    let size;
    if (out.files.length === 1) {
      const file = out.files[0];
      size = file.bytes.length;
      r = await platform.saveFile({ suggestedName: file.name, bytes: file.bytes, mime: file.mime, filters: [{ name: out.label, extensions: [out.ext] }] });
      if (r) app.toast(t("Exported {name} ({size})", { name: r.name, size: formatBytes(size) }), "success");
    } else {
      const zip = {};
      for (const file of out.files) zip[file.name] = [file.bytes, { level: 0 }];
      const bytes = zipSync(zip);
      size = bytes.length;
      r = await platform.saveFile({ suggestedName: `${(docName || "Untitled").replace(/[\\/:*?"<>|]+/g, "_")}.zip`, bytes, mime: "application/zip", filters: [{ name: t("ZIP archive"), extensions: ["zip"] }] });
      if (r) app.toast(t("Exported {n} files to {name}", { n: out.files.length, name: r.name }), "success");
    }
    if (r && out.preflight?.issues.some((i) => i.severity !== "info")) (await import("../ui/color-settings.js")).showPreflightReport(out.preflight);
    return { saved: r ? r.name : null, files: out.files.length, bytes: size };
  } catch (err) {
    if (!stop.signal.aborted) throw err;
    app.toast(t("Export cancelled."), "neutral", 2500);
    return { saved: null, files: 0, bytes: 0 };
  } finally {
    app.status?.("");
  }
}
