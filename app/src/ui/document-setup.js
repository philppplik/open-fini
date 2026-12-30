// File ▸ Document Setup: name, page size, bleed, margins and columns of the whole document.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { openDialog, toPx, fromPx, UNITS } from "./dialogs.js";
import { numField, selectField } from "./controls.js";

export function documentSetupDialog(app) {
  const doc = app.doc;
  const page = app.page;
  const st = { name: doc.name, unit: "px", w: page.w, h: page.h, dpi: doc.dpi, bleed: page.bleed || 0, mt: page.margins.top, mr: page.margins.right, mb: page.margins.bottom, ml: page.margins.left, cols: page.columns, gutter: page.gutter };
  const was = { ...st };
  const name = h("sl-input", { value: st.name, label: t("Name"), size: "small" });
  name.addEventListener("sl-input", () => (st.name = name.value));
  const unit = selectField({ label: "Unit", value: "px", options: UNITS, onChange: (u) => { st.unit = u; fw.set(fromPx(st.w, u, st.dpi)); fh.set(fromPx(st.h, u, st.dpi)); } });
  const fw = numField({ label: "Width", value: st.w, min: 1, precision: 2, wide: true, onChange: (v) => (st.w = toPx(v, st.unit, st.dpi)) });
  const fh = numField({ label: "Height", value: st.h, min: 1, precision: 2, wide: true, onChange: (v) => (st.h = toPx(v, st.unit, st.dpi)) });
  const dpi = numField({ label: t("DPI"), value: st.dpi, min: 1, max: 2400, precision: 0, wide: true, onChange: (v) => (st.dpi = v) });
  const bleed = numField({ label: "Bleed", value: st.bleed, min: 0, precision: 1, unit: "px", wide: true, onChange: (v) => (st.bleed = v) });
  const m = (label, key) => numField({ label, value: st[key], min: 0, precision: 1, unit: "px", onChange: (v) => (st[key] = v) });
  const cols = numField({ label: "Columns", value: st.cols, min: 1, max: 24, precision: 0, wide: true, onChange: (v) => (st.cols = Math.round(v)) });
  const gutter = numField({ label: "Gutter", value: st.gutter, min: 0, precision: 1, unit: "px", wide: true, onChange: (v) => (st.gutter = v) });
  const body = h(
    "div.of-form",
    name,
    h("div.of-row", fw.el, fh.el),
    h("div.of-row", unit.el, dpi.el),
    bleed.el,
    h("div.of-form__group", t("Margins (all pages)")),
    h("div.of-row", m("Top", "mt").el, m("Bottom", "mb").el),
    h("div.of-row", m("Left", "ml").el, m("Right", "mr").el),
    h("div.of-row", cols.el, gutter.el),
  );
  openDialog({
    title: t("Document Setup"),
    body,
    width: 480,
    buttons: [
      { label: "Cancel", onClick: (c) => c() },
      {
        label: "Apply",
        variant: "primary",
        onClick: (close) => {
          doc.tx("Document Setup", () => {
            doc.set(doc, { name: st.name, dpi: st.dpi });
            // the fields show the active page: only what was changed here goes to the pages, so renaming a document
            // does not give all its pages the same size
            const next = {
              ...(st.w !== was.w || st.h !== was.h ? { w: Math.round(st.w), h: Math.round(st.h) } : {}),
              ...(st.bleed !== was.bleed ? { bleed: st.bleed } : {}),
              ...(["mt", "mr", "mb", "ml"].some((k) => st[k] !== was[k]) ? { margins: { top: st.mt, right: st.mr, bottom: st.mb, left: st.ml } } : {}),
              ...(st.cols !== was.cols ? { columns: st.cols } : {}),
              ...(st.gutter !== was.gutter ? { gutter: st.gutter } : {}),
            };
            for (const p of doc.pages) doc.set(p, next);
          });
          app.emit("saved");
          app.cv?.fitPage();
          close();
        },
      },
    ],
  });
}
