// Office Suite export service: writes the active Office document in any format its app declares (`formats[].write`)
// and asks where to save it. Used by the office.export command, the Vibe tools and apps that want a one-call export.
//
// Public API
//   exportFormats(kind) → OfficeFormat[]                      writable formats of an app (manifest order)
//   renderOfficeFile(doc, formatId, { source }) → { bytes, mime, ext, notes }   no UI: the app's save(); `source` =
//                                             the traits of the file being saved back (doc.source.traits, .csv)
//   exportOfficeDoc(app, doc, formatId) → platform.saveFile result | null     at once: the way of the assistant
//   officeExportDialog(app, format?)                          asks first: the app's own dialog (inst.exportDialog) or a generic one
// Invariants: never writes over the source file (that is File ▸ Save, commands/save-source.js); the suggested name is
// the document name with the format's first extension.
import { downloadName } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { officeApp, loadOfficeApp, officeKindOf } from "../index.js";

export function exportFormats(kind) {
  return (officeApp(kind)?.formats || []).filter((f) => f.write);
}

export async function renderOfficeFile(doc, formatId, { source = null } = {}) {
  const kind = officeKindOf(doc);
  if (!kind) throw new Error(t("The active document is not an Office document."));
  const format = exportFormats(kind).find((f) => f.id === formatId);
  if (!format) throw new Error(t("{app} documents cannot be exported as “{format}”.", { app: officeApp(kind)?.label || kind, format: formatId }));
  const { commentsForFile } = await import("../../engine/office/comments.js");
  const impl = await loadOfficeApp(kind);
  if (typeof impl.save !== "function") throw new Error(t("This app cannot export files."));
  const out = await impl.save(doc.office.model, formatId, { title: doc.name, doc, source, comments: commentsForFile(doc.comments) });
  return { mime: format.mime || "application/octet-stream", ext: format.ext[0], notes: [], ...out };
}

/** The name of the document without an extension of a file it came from. */
export const baseName = (doc, or = "Document") => String(doc.name || or).replace(/\.[a-z0-9]{2,5}$/i, "");

export async function exportOfficeDoc(app, doc, formatId) {
  const { platform } = await import("../../platform/index.js");
  app.status(t("Exporting {format}…", { format: formatId.toUpperCase() }));
  try {
    const out = await renderOfficeFile(doc, formatId);
    const res = await platform.saveFile({ suggestedName: downloadName(baseName(doc), out.ext), bytes: out.bytes, mime: out.mime, filters: [{ name: formatId.toUpperCase(), extensions: [out.ext] }] });
    if (res) app.toast(out.notes?.length ? `${t("Exported {name}.", { name: res.name })} ${out.notes.join(" ")}` : t("Exported {name}.", { name: res.name }), "success", out.notes?.length ? 6000 : 2200);
    return res;
  } finally {
    app.status("");
  }
}

export async function officeExportDialog(app, format = null) {
  const inst = app.officeUI;
  if (inst?.exportDialog) return inst.exportDialog(format || undefined);
  const doc = app.doc;
  const formats = exportFormats(officeKindOf(doc));
  if (!formats.length) return app.toast(t("This document has no export formats."), "warning");
  const { askExport } = await import("../../ui/export-ask.js");
  askExport(app, {
    name: baseName(doc),
    formats: formats.map((f) => ({ id: f.id, label: `${t(f.label)} (.${f.ext[0]})`, ext: f.ext[0], mime: f.mime, filter: f.id.toUpperCase(), hint: N_("The OpenFini document (.ofini, File ▸ Save) keeps everything; exports are copies in other formats.") })),
    format: formats.some((f) => f.id === format) ? format : formats[0].id,
    make: (st) => renderOfficeFile(doc, st.format),
  });
}
