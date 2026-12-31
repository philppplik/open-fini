// The Pixel studio's side of the export dialog: facts about the picture, checks, preview and the work itself. The goals and
// pages are data in engine/export/studios/pixel.js; the contract is described in docs/export.md.
import { h } from "../../core/util.js";
import { t, formatNumber } from "../../i18n/index.js";
import { button } from "../controls.js";
import { detectEncoders, exportEnv, exportInfo, runExport } from "../../core/export-run.js";
import { planExport, formatInfo } from "../../engine/export/options.js";
import { SCHEMA } from "../../engine/export/choice.js";
import { createSlicesTab } from "../export-slices.js";
import { createPicturePreview } from "./picture-preview.js";
import { errorText } from "./text.js";

/** Pictures between these shapes are shown whole in the feed (docs/export.md, "Limits behind the goals"). */
const INSTAGRAM = { tall: 4 / 5, wide: 1.91 };

export async function createSession(app, { onState }) {
  await detectEncoders(); // WebP and AVIF depend on the browser
  const { doc, page } = app;
  const env = exportEnv(app);
  const date = new Date(); // written into the files: the preview and the export must use the same one
  const preview = createPicturePreview(app, { date, onState });
  let credits = 0;
  try {
    const m = await import("../../assets/credits.js");
    credits = m.creditProblems(m.collectCredits(doc)).length;
  } catch {
    /* credits are a hint, not a condition */
  }

  const plan = (st, fileName) => planExport(st, { ...exportInfo(app, fileName), date });
  const px = (n) => formatNumber(Math.round(n));

  /** A line below a field that says what the value means for this picture. */
  function fact(key, st, fileName) {
    let job;
    try {
      [job] = plan(st, fileName).jobs;
    } catch {
      return "";
    }
    if (key === "width" && job.area) return t("The original has {n} px.", { n: px(job.area.w) });
    if (key === "height" && job.area) return t("The original has {n} px.", { n: px(job.area.h) });
    if ((key === "scale" || key === "ppi") && job.size) return `${px(job.size.width)} × ${px(job.size.height)} px`;
    if (key === "density" && job.size) {
      const ppi = st.density || env.dpi;
      const cm = (n) => formatNumber((n / ppi) * 2.54, { maximumFractionDigits: 1 });
      return t("Prints {w} × {h} cm.", { w: cm(job.size.width), h: cm(job.size.height) });
    }
    if (key === "standard") return t("PDF/X output converts colors with the document's Color Settings and is checked by OpenFini's preflight, not by a certified validator.");
    if (key === "format" && st.format === "psd") return t("Every top-level layer becomes a Photoshop layer (groups are merged into one). Live effects are baked in.");
    if (key === "format" && st.format === "ora") return t("Pixel layers stay layers. Text, shapes and turned layers are only in the merged picture.");
    if (key === "naming") return `${job.name}.${formatInfo(st.format).ext}`;
    return "";
  }

  /** What the person should know before the export: [{ id, level, text, page?, key?, fix?: { label, settings }, act?: { label, run } }]. */
  function check(st, { goal, state, fileName }) {
    const out = [];
    let p;
    try {
      p = plan(st, fileName);
    } catch (err) {
      return [{ id: "plan", level: "stop", text: errorText(err), page: "layers", key: st.scope === "range" ? "range" : "scope" }];
    }
    if (p.warningKeys.length) return p.warningKeys.map(([k, v], i) => ({ id: `large-${i}`, level: "stop", text: t(k, v), page: "size", key: st.sizes ? "sizes" : st.sizeMode }));
    const f = formatInfo(st.format);
    const [job] = p.jobs;
    const area = job.area || { w: page.w, h: page.h };
    const whitens = !f.alpha || (st.format === "tiff" && st.colorMode !== "rgb");
    if (state.holes && whitens) {
      const other = SCHEMA.formats(env).find((x) => ["webp", "png"].includes(x.id) && (!goal || goal.formats.includes(x.id))) || formatInfo("png");
      out.push({ id: "holes", level: "warn", text: t("Transparent parts turn white in {format}. {other} keeps them.", { format: f.name, other: other.name }), page: "color", key: "background", fix: { label: t("Use {format}", { format: other.name }), settings: { format: other.id } } });
    }
    if (job.size && !st.sizes && job.size.scale > 1.001) {
      out.push({ id: "enlarged", level: "warn", text: t("The picture is made larger than the original ({n} px wide) and gets softer.", { n: px(area.w) }), page: "size", key: st.sizeMode, fix: { label: t("Original size"), settings: { sizeMode: "scale", scale: 1 } } });
    }
    const ratio = area.w / area.h;
    if (goal?.id === "instagram") {
      if (ratio < INSTAGRAM.tall - 0.002) out.push({ id: "shape", level: "warn", text: t("Instagram may cut off the top and bottom: the picture is taller than 4:5.") });
      else if (ratio > INSTAGRAM.wide + 0.005) out.push({ id: "shape", level: "warn", text: t("Instagram may cut off the sides: the picture is wider than 1.91:1.") });
    }
    if ((goal?.id === "icon" || st.format === "ico") && Math.abs(ratio - 1) > 0.01) {
      out.push({ id: "square", level: "warn", text: st.format === "ico" ? t("The picture is not square. It stands in the middle of a transparent square.") : t("The picture is not square. App stores want square icons.") });
    }
    if (st.format === "psd" && page.bg) out.push({ id: "psd-color", level: "info", text: t("The page color is not part of a PSD: the page is transparent there.") });
    if (credits) out.push({ id: "credits", level: "info", text: t("{n, plural, one {# placed asset needs} other {# placed assets need}} a credit or a look at the license: File ▸ Credits.", { n: credits }) });
    return out;
  }

  /** Slices keep their own format and size per slice, so they have a button of their own. */
  function slices({ close }) {
    const tab = createSlicesTab(app);
    const go = button(t("Export slices"), () => {
      if (!tab.count()) return app.toast(t("Add a slice first."), "warning");
      close();
      tab.run();
    });
    return { el: h("section.of-exp__custom", h("h3", t("Slices")), tab.el, h("div.of-row", go)), dispose: () => tab.dispose() };
  }

  const job = (st, fileName) => ({ ...st, fileName, date, made: preview.madeBy({ st, fileName }) });
  return {
    env,
    schema: SCHEMA,
    file: doc.name || t("Untitled"),
    name: doc.name || t("Untitled"),
    doc,
    preview,
    fact,
    check,
    custom: { slices },
    /** "Page color" says nothing for a picture without one. */
    labelOf: (def, value) => (def.key === "background" && value === "page" && !page.bg ? t("As in the picture") : null),
    ext: (st) => formatInfo(st.format).ext,
    formatName: (st) => formatInfo(st.format).name,
    run: (st, fileName) => runExport(app, job(st, fileName)),
    async email(st, fileName) {
      const { sendByEmailDialog } = await import("../send-email.js");
      const o = job(st, fileName);
      await runExport(app, { ...o, deliver: (files) => sendByEmailDialog(app, files, { fallbackSave: () => runExport(app, o) }) });
    },
    dispose: () => preview.dispose(),
  };
}
