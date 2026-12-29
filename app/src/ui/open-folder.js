// Opening whole project folders (File ▸ Open Folder…, or dropping a folder anywhere on the window) and the
// window-wide "drop to open" handling for files.
import { textOf } from "../core/text-encoding.js";
import { h } from "../core/util.js";
import { markUntrusted } from "../core/security.js";
import { pickDocumentEntry } from "../core/text-docs.js";
import { Doc } from "../core/doc.js";
import { LARGE_MEDIA } from "../platform/file-types.js";
import { addRecent } from "../core/storage.js";
import { t } from "../i18n/index.js";
import { ensureWeb } from "../core/web.js";
import { confirmDialog } from "./dialogs.js";
import { pickFiles, entriesFromPicked, entriesFromDrop, MAX_IMPORT_BYTES } from "./code/import.js";
import { isTextPath, normalizePath } from "../engine/web/paths.js";

const WEB = /\.(html?|css|m?js|json|svg|webmanifest|txt|md|markdown|mdx|tex|latex|bib|ya?ml|xml|csv|toml|ini|tsx?|jsx)$/i;
/**
 * Where an opened website project lives on disk (never saved in documents): project → { kind: "path", path } (desktop)
 * or { kind: "handle", handle } (web, File System Access). Used by the Code studio's disk watcher and local preview
 * server (ui/code/local-preview.js).
 */
export const localSources = new WeakMap();
function remember(app, source) {
  const web = app.doc?.web;
  if (!web) return;
  localSources.set(web, source);
  if (app.codeUI?.built && app.codeUI.web === web) app.codeUI.local().then((l) => l.attach(source));
}

export const OPENABLE = /\.(ofini|svg|png|jpe?g|gif|webp|avif|bmp|psd|psb|idml|pdf|ai|tiff?|ora|docx|odt|rtf)$/i;

/**
 * Opens a folder given as [{ path, file }] (paths relative to the folder or including its name).
 * A folder with web files becomes a website project in the Code studio; otherwise every design file in it
 * (OpenFini documents, images, SVG, PSD, IDML) opens as its own document.
 */
export async function openFolderEntries(app, entries, hintName = "") {
  entries = entries.filter((e) => e.path && !/(^|\/)\./.test(e.path));
  if (!entries.length) return app.toast(t("That folder has no files OpenFini can use."), "warning");
  // a single common top-level folder is the project root
  const tops = new Set(entries.map((e) => e.path.split("/")[0]));
  let name = hintName;
  if (tops.size === 1 && entries.every((e) => e.path.includes("/"))) {
    name = name || [...tops][0];
    entries = entries.map((e) => ({ ...e, path: e.path.split("/").slice(1).join("/") }));
  }
  name = name || "Website";
  const html = entries.filter((e) => /\.html?$/i.test(e.path));
  const design = entries.filter((e) => OPENABLE.test(e.path) && !/\.svg$/i.test(e.path) && !/^(assets|images|img|static|public)\//i.test(e.path));
  if (html.length) return openAsWebsite(app, entries, name);
  // a folder of Markdown or LaTeX documents (with images, bibliographies …) is a project, not a pile of images
  if (entries.some((e) => /\.(md|markdown|mdx|tex|latex)$/i.test(e.path))) return openAsWebsite(app, entries, name);
  const open = entries.filter((e) => OPENABLE.test(e.path));
  if (!open.length) {
    if (entries.some((e) => WEB.test(e.path))) return openAsWebsite(app, entries, name);
    return app.toast(t("That folder has no files OpenFini can open (OpenFini documents, images, SVG, PSD, IDML or a website)."), "warning", 5000);
  }
  void design;
  if (open.length > 3) {
    const ok = await confirmDialog({ title: "Open folder", message: open.length > 12 ? t("Open the first 12 of {n} documents from “{name}”?", { n: open.length, name }) : t("Open {n, plural, one {# document} other {# documents}} from “{name}”?", { n: open.length, name }), ok: "Open" });
    if (!ok) return;
  }
  let n = 0;
  for (const e of open.slice(0, 12)) {
    try {
      const bytes = new Uint8Array(await e.file.arrayBuffer());
      await app.openFile({ name: e.path.split("/").pop(), bytes, mime: e.file.type });
      n++;
    } catch (err) {
      app.toast(`${e.path}: ${err.message}`, "danger", 6000);
    }
  }
  if (n) app.toast(t("Opened {n, plural, one {# document} other {# documents}} from “{name}”.", { n, name }), "success", 2200);
}

async function openAsWebsite(app, entries, name) {
  let total = 0;
  for (const e of entries) total += e.file.size;
  if (total > MAX_IMPORT_BYTES) return app.toast(t("That folder is too large ({total} MB, limit {limit} MB).", { total: (total / 1048576).toFixed(0), limit: MAX_IMPORT_BYTES / 1048576 }), "danger", 6000);
  app.status(t("Reading folder…"));
  try {
    const files = {};
    for (const e of entries) {
      const path = normalizePath(e.path);
      if (!path) continue;
      const bytes = new Uint8Array(await e.file.arrayBuffer());
      files[path] = isTextPath(path) ? textOf(bytes) : bytes;
    }
    const doc = new Doc({ name, width: 1280, height: 800, studio: "code" });
    ensureWeb(doc, files);
    if (!doc.web.pages().length) {
      // a folder of Markdown, LaTeX or other text files: open the main document first
      const entry = pickDocumentEntry(Object.keys(files));
      if (entry) Object.assign(doc.web.settings, { openFiles: [entry], activeFile: entry }), (doc.web.entry = entry);
    }
    markUntrusted(app.prefs, doc); // protected mode: preview scripts stay off until the user enables them
    doc.history.clear();
    doc.saved = false;
    app.openDoc(doc);
    app.setStudio("code");
    app.toast(t("Opened “{name}” as a copy ({n, plural, one {# file} other {# files}}). Changes stay in this document until you save it to a folder.", { name, n: Object.keys(files).length }), "success", 5000);
  } finally {
    app.status("");
  }
}

/**
 * Desktop: opens a folder by path (OS "Open folder with OpenFini", File > Open Folder, Open Recent). The folder is read
 * through the fs plugin with ignore rules and caps (platform/folder-scan.js), then handled like a dropped folder.
 * When the path is not readable (a recent folder outside the allowed scope after a restart) the native folder dialog opens
 * on it once, because choosing it there grants access. Never throws: problems become toasts.
 */
export async function openFolderPath(app, path, { allowPrompt = true } = {}) {
  const { platform } = await import("../platform/index.js");
  if (platform.isDesktop && app.prefs.codeDiskFolders !== false) {
    // projects are edited in the folder itself (ui/code/disk-folder.js); folders with only design files go on below
    try {
      if (await (await import("./code/disk-folder.js")).openPath(app, path, { allowPrompt })) return;
      allowPrompt = false;
    } catch (err) {
      return app.toast(String(err?.message || err), "danger", 6000);
    }
  }
  if (!platform.readFolder) return app.toast(t("Opening a folder by path needs the desktop app."), "warning");
  const { pathName } = await import("../platform/open-paths.js");
  const name = pathName(path);
  app.status(t("Reading folder {name}…", { name }));
  try {
    const result = await platform.readFolder(path, {
      onProgress: ({ files, bytes }) => app.status(t("Reading folder {name}: {files} files, {mb} MB…", { name, files, mb: (bytes / 1048576).toFixed(1) })),
    });
    if (!result.files.length && result.stats.unreadable && allowPrompt && platform.pickWorkspace) {
      app.status("");
      const picked = await platform.pickWorkspace({ defaultPath: path });
      return picked ? openFolderPath(app, picked, { allowPrompt: false }) : undefined;
    }
    if (!result.files.length && result.stats.unreadable) return app.toast(t("Could not read the folder “{name}”.", { name }), "danger", 6000);
    const { truncated, tooLarge, unreadable } = result.stats;
    const notes = [];
    if (truncated) notes.push(t("the folder is larger than the size or file-count limit, so only the first part was read"));
    if (tooLarge) notes.push(t("{n, plural, one {# very large file was skipped} other {# very large files were skipped}}", { n: tooLarge }));
    if (unreadable) notes.push(t("{n, plural, one {# item could not be read} other {# items could not be read}}", { n: unreadable }));
    if (notes.length) app.toast(t("“{name}”: {notes}.", { name, notes: notes.join("; ") }), "warning", 7000);
    const entries = result.files.map((f) => ({ path: f.path, file: new File([f.bytes], f.path.split("/").pop()) }));
    const before = app.doc;
    await openFolderEntries(app, entries, result.name);
    if (app.doc !== before) remember(app, { kind: "path", path });
    (app.openedFolders ||= new Set()).add(path); // run_command and rag_add_source may only use opened folders
    addRecent({ name: result.name, path, isDir: true }).then((r) => app.emit("recents", r)).catch(() => {});
  } catch (err) {
    app.toast(err?.message || t("Could not open the folder “{name}”.", { name }), "danger", 6000);
  } finally {
    app.status("");
  }
}

/** File ▸ Open Folder… (desktop: the native dialog and a read by path; web: the directory picker). */
export async function openFolderDialog(app) {
  const { platform } = await import("../platform/index.js");
  if (platform.isDesktop && platform.pickWorkspace && platform.readFolder) {
    const folder = await platform.pickWorkspace();
    return folder ? openFolderPath(app, folder, { allowPrompt: false }) : undefined;
  }
  if (typeof window.showDirectoryPicker === "function") {
    // File System Access: keep the handle so the Code studio reloads files that change on disk
    let handle;
    try {
      handle = await window.showDirectoryPicker({ mode: app.prefs.codeDiskFolders !== false ? "readwrite" : "read" });
    } catch {
      return; // cancelled
    }
    if (await onDisk(app, handle)) return;
    const { walkHandle } = await import("./code/local-preview.js");
    const files = await walkHandle(handle);
    const before = app.doc;
    await openFolderEntries(app, Object.entries(files).map(([path, file]) => ({ path, file })), handle.name);
    if (app.doc !== before) remember(app, { kind: "handle", handle });
    return;
  }
  const picked = await pickFiles({ directory: true });
  if (!picked.length) return;
  const first = picked[0].webkitRelativePath?.split("/")[0] || "";
  await openFolderEntries(app, entriesFromPicked(picked, { directory: true }), first);
}

/** Browser: edits the folder of a directory handle itself once the person allows writing. False: open it as a copy. */
async function onDisk(app, handle) {
  if (app.prefs.codeDiskFolders === false) return false;
  try {
    const { allowed } = await import("../platform/disk-handle.js");
    return (await allowed(handle, true)) && (await (await import("./code/disk-folder.js")).openHandle(app, handle));
  } catch (err) {
    console.warn("OpenFini: folder", err);
    return false;
  }
}

/** Window-wide drop: files open as documents, folders open as projects. */
export function installDropToOpen(app) {
  let depth = 0;
  const veil = h("div.of-dropveil.hidden", h("div", h("strong", t("Drop to open")), h("span", t("Files open as documents. A folder or a .zip opens as a project."))));
  document.body.append(veil);
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  const hide = () => {
    depth = 0;
    veil.classList.add("hidden");
  };
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    depth++;
    veil.classList.remove("hidden");
  });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) veil.classList.add("hidden");
  });
  window.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener("drop", (e) => {
    hide();
    if (e.defaultPrevented || !hasFiles(e)) return; // the canvas, explorer and assets handle their own drops
    e.preventDefault();
    const dt = e.dataTransfer;
    const isFolder = [...(dt.items || [])].some((i) => i.webkitGetAsEntry?.()?.isDirectory);
    const items = [...(dt.items || [])].filter((i) => i.kind === "file");
    const handle = isFolder && items.length === 1 ? items[0].getAsFileSystemHandle?.() : null;
    const entries = entriesFromDrop(dt); // must start synchronously: the drop data is only valid during the event
    entries.then(async (list) => {
      try {
        if (handle && (await onDisk(app, await handle))) return;
        if (isFolder) return await openFolderEntries(app, list);
        // .zip archives, and HTML pages with the files they load, get a smarter treatment (ui/open-drop.js)
        if (list.some((e) => /\.(zip|html?)$/i.test(e.path))) return await (await import("./open-drop.js")).openDroppedFiles(app, list);
        for (const { file } of list) {
          const picked = file.size >= LARGE_MEDIA ? await (await import("./open-media.js")).pickInstead(app, file) : null;
          if (picked) {
            for (const f of picked) await app.openFile({ ...f, dropped: true });
            continue;
          }
          const bytes = new Uint8Array(await file.arrayBuffer());
          await app.openFile({ name: file.name, bytes, mime: file.type, dropped: true });
        }
      } catch (err) {
        app.toast(err.message, "danger", 6000);
      }
    });
  });
  window.addEventListener("dragend", hide);
}
