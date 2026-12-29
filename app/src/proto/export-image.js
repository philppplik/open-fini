// Pictures of Proto frames and pages (docs/proto-studio.md ▸ Export pictures): PNG, WebP, JPG, SVG and PDF, drawn by the
// pure layout solver (proto/ai-render.js on a canvas, engine/proto/svg.js as SVG). The canvas background is part of the
// picture where it shows on the canvas: behind a page, and through frames without a fill. A transparent background stays
// transparent in PNG, WebP and SVG; JPG has no transparency (white), a PDF page simply has no background.
//
//   exportImageDialog(ws, format?)                                 what, format and scale, then the file dialog
//   exportImage(model, { ids?, page?, format?, scale? }) → { bytes, mime, ext, w, h, name }
//       ids: layers, one picture around all of them; without ids the whole page
import { activity } from "../core/activity.js";
import { h, downloadName } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { backdrop } from "../engine/proto/page-bg.js";
import { field } from "../engine/proto/schema.js";
import { paintList, paintCanvas } from "./ai-render.js";
import { fontMeasurer, listImages, newCanvas, canvasBytes } from "./ai-runtime.js";

export const IMAGE_FORMATS = Object.freeze({
  png: { label: "PNG", mime: "image/png", note: N_("Transparent parts stay transparent.") },
  webp: { label: "WebP", mime: "image/webp", note: N_("Transparent parts stay transparent.") },
  svg: { label: "SVG", mime: "image/svg+xml", note: N_("Transparent parts stay transparent.") },
  jpg: { label: "JPG", mime: "image/jpeg", note: N_("JPG has no transparency: transparent parts become white.") },
  pdf: { label: "PDF", mime: "application/pdf", note: N_("The PDF gets no background where the design is transparent: viewers and printers show white paper.") },
});
const MAX_SIDE = 16384;

/** What the picture contains: layers with their place in it, its size and the color behind them (null: none). */
export function imagePlan(model, { ids = null, page } = {}, measurer) {
  const whole = !ids?.length;
  const list = whole ? Object.values(model.nodes).filter((n) => n.parent == null && n.page === page).sort((a, b) => (a.ord < b.ord ? -1 : 1)).map((n) => n.id) : ids.filter((id) => model.nodes[id]);
  const parts = list
    .filter((id) => field(model.nodes[id], "visible") !== false)
    .map((id) => {
      const n = model.nodes[id];
      const top = n.parent == null;
      return { id, x: top && Number.isFinite(n.x) ? n.x : 0, y: top && Number.isFinite(n.y) ? n.y : 0, list: paintList(model, id, { measurer }) };
    });
  if (!parts.length) throw new Error(t("There is nothing to export: the page has no visible layers."));
  const x = Math.min(...parts.map((p) => p.x));
  const y = Math.min(...parts.map((p) => p.y));
  const w = Math.ceil(Math.max(...parts.map((p) => p.x + p.list.w)) - x);
  const hgt = Math.ceil(Math.max(...parts.map((p) => p.y + p.list.h)) - y);
  const first = model.nodes[parts[0].id];
  // a page shows its canvas; a single frame only where it has no fill of its own
  const shows = whole || parts.length > 1 || (first.parent == null && !(first.fills || []).some((f) => f && f.visible !== false));
  return { parts: parts.map((p) => ({ ...p, x: p.x - x, y: p.y - y })), w, h: hgt, bg: shows ? backdrop(model, first.page ?? page) : null, name: whole ? model.pages[page]?.name || "page" : first.name || first.type };
}

async function paintPlan(model, plan, scale, paper) {
  const s = Math.min(scale, MAX_SIDE / Math.max(plan.w, plan.h));
  const cv = newCanvas(Math.max(1, Math.round(plan.w * s)), Math.max(1, Math.round(plan.h * s)));
  const ctx = cv.getContext("2d");
  for (const c of [paper, plan.bg]) {
    if (!c) continue;
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
  for (const p of plan.parts) {
    ctx.save();
    ctx.translate(p.x * s, p.y * s);
    paintCanvas(ctx, p.list, { scale: s, images: await listImages(model, p.list) });
    ctx.restore();
  }
  return cv;
}

export async function exportImage(model, { ids = null, page, format = "png", scale = 1 } = {}) {
  const f = IMAGE_FORMATS[format];
  if (!f) throw new Error(`Unknown picture format “${format}”.`);
  const measurer = await fontMeasurer();
  const plan = imagePlan(model, { ids, page }, measurer);
  const out = { mime: f.mime, ext: format, w: plan.w, h: plan.h, name: plan.name };
  if (format === "svg") {
    const { renderSvgSheet } = await import("../engine/proto/svg.js");
    return { ...out, bytes: new TextEncoder().encode(renderSvgSheet(model, plan.parts, { w: plan.w, h: plan.h, background: plan.bg, title: plan.name, measurer, scale }).svg) };
  }
  if (format === "pdf") {
    const cv = await paintPlan(model, plan, Math.max(2, scale), null);
    const { createPDF } = await import("../engine/backends/pdf.js");
    const img = { id: "design", width: cv.width, height: cv.height, rgba: cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data };
    const res = createPDF([{ width: plan.w, height: plan.h, items: [{ t: "image", img, m: [plan.w / cv.width, 0, 0, plan.h / cv.height, 0, 0], smooth: true }] }], { pxPerInch: 96, title: plan.name, creator: "OpenFini", producer: "OpenFini" });
    return { ...out, bytes: res };
  }
  const cv = await paintPlan(model, plan, scale, format === "jpg" ? "#ffffff" : null);
  return { ...out, bytes: await canvasBytes(cv, f.mime, 0.92) };
}

let last = { format: "png", scale: "1" }; // for this session

export async function exportImageDialog(ws, preset) {
  if (IMAGE_FORMATS[preset]) last = { ...last, format: preset };
  const [{ openDialog }, { platform }] = await Promise.all([import("../ui/dialogs.js"), import("../platform/index.js")]);
  const sel = ws.selection.filter((id) => ws.model().nodes[id]);
  const select = (label, options, value) => {
    const s = h("select.of-proto-design__select", { "aria-label": label }, ...options.map(([v, text]) => h("option", { value: v, selected: v === value }, t(text))));
    return { s, row: h("label.of-proto-design__field.is-wide", h("span", label), s) };
  };
  const what = select(t("Content"), [...(sel.length ? [["selection", sel.length === 1 ? ws.model().nodes[sel[0]].name || t("Selection") : t("{n} layers", { n: sel.length })]] : []), ["page", t("Whole page")]], sel.length ? "selection" : "page");
  const format = select(t("Format"), Object.entries(IMAGE_FORMATS).map(([k, f]) => [k, f.label]), last.format);
  const scale = select(t("Scale"), ["0.5", "1", "2", "3", "4"].map((v) => [v, `${v}×`]), last.scale);
  const file = h("input.of-proto-design__select", { type: "text", value: "", spellcheck: "false", placeholder: t("Name of the layer or page"), "aria-label": t("File name") });
  const note = h("p.of-proto-design__note");
  const sync = () => (note.textContent = t(IMAGE_FORMATS[format.s.value].note));
  format.s.addEventListener("change", sync);
  sync();
  const run = async (close) => {
    last = { format: format.s.value, scale: scale.s.value };
    close();
    try {
      const r = await activity.run({ label: t("Exporting…") }, () => exportImage(ws.model(), { ids: what.s.value === "selection" ? sel : null, page: ws.page, format: last.format, scale: Number(last.scale) }));
      await platform.saveFile({ suggestedName: downloadName(file.value.trim() || r.name, r.ext), bytes: r.bytes, mime: r.mime, filters: [{ name: IMAGE_FORMATS[r.ext].label, extensions: [r.ext] }] });
    } catch (e) {
      ws.app?.toast?.(e?.message || String(e), "warning", 6000);
    }
  };
  return openDialog({
    key: "proto-export-image",
    title: t("Export image"),
    width: 380,
    body: h("div.of-proto-exportimg", h("label.of-proto-design__field.is-wide", h("span", t("File name")), file), what.row, format.row, scale.row, note),
    buttons: [{ label: "Cancel", onClick: (close) => close() }, { label: "Export", variant: "primary", onClick: run }],
  });
}
