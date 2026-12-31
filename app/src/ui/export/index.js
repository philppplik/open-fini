// Way into the export dialogs. A studio with a dialog of its own (engine/export/studios/) gets the common frame with its
// goals and pages; the others, and website projects, still get the common dialog (ui/export-dialog.js).
//   openExport(app, { format?, tab? })     `format`: "Export as PNG…"; `tab`: "slices" and the tabs of the common dialog
import { exportStudio } from "../../engine/export/studios/index.js";

const SESSIONS = {
  pixel: () => import("./pixel.js"),
};

export async function openExport(app, preset = {}) {
  const def = app.doc && !app.doc.web && !app.doc.office ? await exportStudio(app.studio) : null;
  if (!def) return (await import("../export-dialog.js")).exportDialog(app, preset);
  const [{ openExportFrame }, { createSession }] = await Promise.all([import("./frame.js"), SESSIONS[app.studio]()]);
  return openExportFrame(app, def, createSession, { format: preset.format, page: preset.tab === "slices" ? "layers" : null });
}
