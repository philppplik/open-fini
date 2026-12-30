// Puts a file that was opened or saved into the list of recent files, and has its small picture made a moment later.
//   noteRecent(app, doc, { name, bytes, path })      never throws, returns at once
import { addRecent } from "./storage.js";
import { recentKind } from "./recents.js";

export async function noteRecent(app, doc, entry) {
  try {
    const list = await addRecent({ ...entry, kind: recentKind(doc) });
    app.emit("recents", list);
    if (list.length && app.prefs.recentPictures !== false && app.prefs.showRecent !== false) import("./recent-pictures.js").then((m) => m.pictureSoon(app, doc, list[0].id)).catch(() => {});
  } catch {
    /* the list is a convenience: opening and saving go on without it */
  }
}
