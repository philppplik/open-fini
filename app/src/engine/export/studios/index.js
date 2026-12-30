// The studios that have an export dialog of their own: their goals and pages as data. A studio that is missing here still
// uses the common dialog (ui/export-dialog.js).
//   exportStudio(id) -> Promise<definition | null>
const STUDIOS = {
  pixel: () => import("./pixel.js").then((m) => m.PIXEL),
};

export const EXPORT_STUDIOS = Object.keys(STUDIOS);
export const exportStudio = async (id) => (Object.hasOwn(STUDIOS, id) ? STUDIOS[id]() : null);
