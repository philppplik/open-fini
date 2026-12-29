// Folders on disk in the Code and Vibe studios (ADR 0040; docs/code-studio.md ▸ "Folders on disk"): opening, saving,
// reconnecting after a restart, "Save to a Folder…", and the few controls for it. The model is core/web-disk.js, the access
// platform/disk-native.js and platform/disk-handle.js. Loaded on demand with the first folder.
//
// Public API
//   openPath(app, path, { allowPrompt })    desktop: true when the folder is open (or the person cancelled), false when it
//                                           has only design files or cannot be used this way: the caller opens it as before
//   openHandle(app, handle)                 browser: the same for a directory handle
//   saveFolder(app, doc)                    File ▸ Save: writes the unsaved files
//   saveFolderCopy(app, doc)                Save As: an .ofini copy, the project stays in its folder
//   reconnect(app, doc)                     a project of the last session finds its folder again
//   saveToFolder(app, doc)                  an embedded copy becomes a folder
//   newFolderProject(app)                   asks for an empty folder and opens it (app builder); null when cancelled
//   mountDisk(ws)                           bar for conflicts above the editor
//   folderMenu(ws)                          menu of the line under the Explorer
//
// Saving is explicit (Ctrl+S) as everywhere in the studio; the switch "Save files automatically" is off. Creating, renaming
// and deleting files in the Explorer happens on disk at once.
import { h, empty, debounce } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { Doc } from "../../core/doc.js";
import { DiskProject } from "../../core/web-disk.js";
import { markUntrusted } from "../../core/security.js";
import { pickDocumentEntry } from "../../core/text-docs.js";
import { saveOfini, OFINI_MIME } from "../../core/ofini.js";
import { addRecent, kvGetRaw, kvSetRaw, kvDelete } from "../../core/storage.js";
import { platform } from "../../platform/index.js";
import { handleDisk, allowed } from "../../platform/disk-handle.js";
import { isTextPath } from "../../engine/web/index.js";
import { beforeGuests, beforeFolder } from "./room-files.js";
import { localSources, OPENABLE } from "../open-folder.js";
import { confirmDialog, openDialog } from "../dialogs.js";

const HANDLE = "disk-folder:"; // directory handles for the next start, by id
const canPick = () => typeof window.showDirectoryPicker === "function";

// ------------------------------------------------------------------ opening

async function nativeFolder(path) {
  const { findWorkspace } = await import("../../platform/programs.js");
  const ws = await findWorkspace(path);
  if (!ws?.id) return null;
  return (await import("../../platform/disk-native.js")).nativeDisk(ws);
}

/** Is it a project? Folders with nothing but pictures and design files open as documents instead. */
function isProject(files) {
  if (files.some(([p]) => /\.(html?|mdx?|markdown|tex|latex)$/i.test(p) || (isTextPath(p) && !/\.(svg|txt|csv|tsv|json|xml)$/i.test(p) && !/(^|\/)\./.test(p)) || /(^|\/)package\.json$/.test(p))) return true;
  return !files.some(([p]) => OPENABLE.test(p));
}

export async function openPath(app, path, { allowPrompt = true } = {}) {
  let disk = await nativeFolder(path);
  if (!disk && allowPrompt) {
    // known only after the person chose it in the system's dialog
    const picked = await platform.pickWorkspace({ defaultPath: path });
    if (!picked) return true;
    disk = await nativeFolder((path = picked));
  }
  if (!disk) return false;
  disk.all = !!app.prefs.codeShowAllFiles;
  const doc = await openDisk(app, disk);
  if (doc) addRecent({ name: disk.name, path: disk.root, isDir: true }).then((r) => app.emit("recents", r)).catch(() => {});
  return !!doc;
}

export async function openHandle(app, handle) {
  const disk = handleDisk(handle, { all: !!app.prefs.codeShowAllFiles });
  return !!(await openDisk(app, disk));
}

export async function newFolderProject(app) {
  const disk = await pickFolder();
  if (!disk) return null;
  if ((await disk.list()).files.length) throw new Error(t("“{folder}” is not empty. Choose an empty folder for the new app.", { folder: disk.name }));
  const home = app.studio;
  const doc = await openDisk(app, disk);
  if (app.studio !== home) app.setStudio(home);
  return doc;
}

/** Opens a folder as a project. Null when it is not one. `from`: a document whose settings and unsaved texts it takes over. */
async function openDisk(app, disk, from = null) {
  const open = !from && app.docs.find((d) => d.web?.disk && (disk.root ? d.web.disk.root === disk.root : false));
  if (open) return app.activateDoc(open), app.setStudio("code"), open;
  app.status(t("Reading folder {name}…", { name: disk.name }));
  try {
    const doc = new Doc({ name: from?.name || disk.name, width: 1280, height: 800, studio: "code" });
    const web = await DiskProject.open(disk, { entry: from?.web.entry, settings: from?.web.settings });
    if (!from && !isProject([...web.files.values()].map((f) => [f.path]))) return null;
    if (!web.pages().length && !web.settings.openFiles.length) {
      const entry = pickDocumentEntry(web.paths);
      if (entry) Object.assign(web.settings, { openFiles: [entry], activeFile: entry }), (web.entry = entry);
    }
    doc.web = web;
    await ready(app, doc);
    if (!from) markUntrusted(app.prefs, doc); // protected mode: preview scripts stay off until the person enables them
    else Object.assign(doc, { untrusted: from.untrusted, scriptsOk: from.scriptsOk });
    doc.history.clear();
    app.openDoc(doc);
    app.setStudio("code");
    if (web.info.truncated) app.toast(t("“{name}” has very many files. Only the first {n} are listed.", { name: disk.name, n: web.files.size }), "warning", 7000);
    return doc;
  } finally {
    app.status("");
  }
}

/** Connects document, project and folder: the unsaved mark, messages, watching. Loads what is on screen first. */
async function ready(app, doc) {
  const { web } = doc;
  const { disk } = web;
  doc.source = { name: disk.name, kind: "folder", format: "folder", path: disk.root || null };
  doc.path = null;
  if (disk.root) {
    localSources.set(web, { kind: "path", path: disk.root });
    (app.openedFolders ||= new Set()).add(disk.root); // run_command and rag_add_source may only use opened folders
    web.link = { path: disk.root };
  } else {
    localSources.set(web, { kind: "handle", handle: disk.handle });
    const id = `${HANDLE}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    web.link = { handle: id };
    kvSetRaw(id, disk.handle);
  }
  const s = web.settings;
  await web.load([web.entry, s.page, s.activeFile, ...s.openFiles.slice(0, 20)].filter(Boolean));

  web.onState = () => {
    const saved = web.clean;
    if (saved && doc.saved) return;
    doc.saved = saved;
    doc.modifiedAt = Date.now();
    app.emit(saved ? "saved" : "docs");
    if (!saved) doc.emit("change", { web: true }); // the copy for the next start (autosave) follows
    else if (app.doc === doc) app.emit("docchange", {});
  };
  web.onState();
  web.beforeGuests = beforeGuests(app, web);
  web.on("conflict", ({ path, kind }) => {
    if (app.doc === doc && app.studio === "code" && app.codeUI?.editors?.active === path) return; // the bar shows it
    app.toast(kind === "deleted" ? t("“{path}” was deleted on disk. Your unsaved edits are still here.", { path }) : t("“{path}” changed on disk. Your unsaved edits are still here.", { path }), "warning", 8000, { label: t("Show"), run: () => show(app, doc, path) });
  });
  web.on("diskerror", async ({ message, paths, trash, lost }) => {
    if (trash) {
      const ok = await confirmDialog({ title: t("Delete permanently?"), message: `${message}\n\n${t("Delete “{path}” without the trash? This cannot be undone.", { path: paths[0] })}`, ok: t("Delete permanently"), danger: true });
      if (ok) web.remove(paths[0], { forever: true });
    } else app.toast(lost ? t("The folder “{name}” cannot be reached: {message} Unsaved edits are kept.", { name: disk.name, message }) : message, "danger", 7000);
  });
  const auto = debounce(() => app.prefs.codeAutoSave && web.disk && web.save(web.dirtyPaths().filter((p) => !web.conflicts.has(p) && !web.guests.has(p)), { own: true }), 1000);
  web.on("text", auto);
  if (web.dirtySet.size) auto();

  const stop = disk.watch(() => web.sync());
  let seen = false;
  const off = app.on("docs", () => {
    if (app.docs.includes(doc)) return void (seen = true);
    if (!seen) return;
    off?.();
    stop();
    if (web.link.handle) kvDelete(web.link.handle);
  });
}

function show(app, doc, path) {
  if (!app.docs.includes(doc)) return;
  app.activateDoc(doc);
  app.setStudio("code");
  setTimeout(() => app.codeUI?.doc === doc && app.codeUI.openFile(path, { focus: true }), 50);
}

/**
 * A project of the last session (its unsaved files came along, core/web-disk.js): finds the folder again. Without it the
 * unsaved files stay, and the line under the Explorer offers to connect. `ask`: a click allows the browser's question.
 */
export async function reconnect(app, doc, { ask = false } = {}) {
  const old = doc.web;
  const link = old.settings.disk;
  if (!link) return false;
  try {
    let disk = null;
    if (link.path && platform.isDesktop) disk = await nativeFolder(link.path);
    else if (link.handle) {
      const handle = await kvGetRaw(link.handle);
      if (handle && (await allowed(handle, ask))) disk = handleDisk(handle);
    }
    if (!disk && ask) disk = await pickFolder();
    if (!disk) return false;
    disk.all = !!app.prefs.codeShowAllFiles;
    const texts = Object.fromEntries([...old.files].map(([p, f]) => [p, f.text ?? f.bytes]).filter(([, x]) => x !== undefined));
    const { disk: _, ...settings } = old.settings;
    const web = await DiskProject.open(disk, { entry: link.entry, settings });
    await web.restore(texts, link.versions || {}, link.room);
    if (app.docs.includes(doc)) {
      // on screen already: a new tab takes its place, because every panel holds the old project
      const next = new Doc({ name: doc.name, width: 1280, height: 800, studio: "code" });
      Object.assign(next, { web, untrusted: doc.untrusted, scriptsOk: doc.scriptsOk });
      await ready(app, next);
      app.openDoc(next);
      app.closeDoc(doc);
      app.setStudio("code");
    } else {
      doc.web = web;
      await ready(app, doc);
    }
    if (link.handle) kvDelete(link.handle);
    return true;
  } catch (err) {
    console.warn("OpenFini: folder", err);
    if (ask) app.toast(String(err?.message || err), "danger", 6000);
    return false;
  }
}

async function pickFolder() {
  if (platform.isDesktop) {
    const path = await platform.pickWorkspace();
    if (!path) return null;
    const disk = await nativeFolder(path);
    if (!disk) throw new Error(t("This folder cannot be used. Choose a folder that is not a whole drive."));
    return disk;
  }
  if (!canPick()) throw new Error(t("This browser cannot write to folders. The desktop app and browsers such as Chrome or Edge can."));
  try {
    return handleDisk(await window.showDirectoryPicker({ mode: "readwrite" }));
  } catch (err) {
    if (err?.name === "AbortError") return null;
    throw err;
  }
}

// ------------------------------------------------------------------ saving

export async function saveFolder(app, doc) {
  const { web } = doc;
  if (!web?.disk) {
    if (!(await reconnect(app, doc, { ask: true }))) return;
    doc = app.doc;
    if (doc.web?.disk) return saveFolder(app, doc);
    return;
  }
  let r = await web.save();
  const odd = r.errors.filter((e) => e.code === "encoding");
  if (odd.length) {
    const ok = await confirmDialog({ title: t("Save as UTF-8?"), message: t("“{path}” is stored in an old encoding that has no “{char}”. Save it as UTF-8 instead?", { path: odd[0].path, char: [...odd[0].message][1] }), ok: t("Save as UTF-8") });
    if (ok) {
      for (const e of odd) web.useUtf8(e.path);
      const again = await web.save(odd.map((e) => e.path));
      r = { saved: [...r.saved, ...again.saved], conflicts: [...r.conflicts, ...again.conflicts], errors: [...r.errors.filter((e) => e.code !== "encoding"), ...again.errors] };
    } else r.errors = r.errors.filter((e) => e.code !== "encoding");
  }
  if (r.errors.length) app.toast([...new Set(r.errors.map((e) => e.message))].slice(0, 4).join("\n"), "danger", 7000);
  if (r.conflicts.length) {
    app.toast(t("{n, plural, one {# file was not saved because it changed on disk.} other {# files were not saved because they changed on disk.}} Decide above the editor which text to keep.", { n: r.conflicts.length }), "warning", 7000);
    show(app, doc, r.conflicts[0]);
  } else if (r.saved.length && !r.errors.length) app.toast(r.saved.length === 1 ? t("Saved {name}", { name: r.saved[0] }) : t("{n, plural, one {Saved # file} other {Saved # files}}", { n: r.saved.length }), "success", 1500);
}

export async function saveFolderCopy(app, doc) {
  const bytes = await saveOfini(doc); // reads every file; tells when the folder is too large for that
  const res = await platform.saveFile({ suggestedName: `${doc.name}.ofini`, bytes, mime: OFINI_MIME, filters: [{ name: "OpenFini", extensions: ["ofini"] }] });
  if (!res) return;
  const out = doc.web.secrets;
  app.toast([t("Saved a copy as {name}. You keep working in the folder.", { name: res.name }), out.length && t("Left out because they usually hold keys: {files}", { files: out.slice(0, 5).join(", ") })].filter(Boolean).join(" "), "success", out.length ? 7000 : 3500);
}

export async function saveToFolder(app, doc) {
  const old = doc.web;
  try {
    const disk = await pickFolder();
    if (!disk) return;
    disk.all = true;
    const there = new Map((await disk.list()).files.map(([p]) => [p.toLowerCase(), p]));
    const clash = old.paths.filter((p) => there.has(p.toLowerCase()));
    if (clash.length) {
      const ok = await confirmDialog({
        title: t("Replace files?"),
        message: t("“{folder}” already has {n, plural, one {# file} other {# files}} of this project ({files}). Replace them with the versions of the document?", { folder: disk.name, n: clash.length, files: clash.slice(0, 3).join(", ") + (clash.length > 3 ? ", …" : "") }),
        ok: t("Replace"),
        danger: true,
      });
      if (!ok) return;
    }
    await beforeFolder(app, doc, disk);
    app.status(t("Saving…"));
    for (const p of old.paths) {
      const known = there.get(p.toLowerCase());
      const now = known ? (await disk.read(known)).hash : "new";
      const r = await disk.write(known || p, old.bytes(p), now);
      if (r.conflict) throw new Error(t("“{path}” was changed or deleted on disk.", { path: p }));
    }
    for (const d of old.extraFolders || []) await disk.mkdir(d);
    disk.all = !!app.prefs.codeShowAllFiles;
    const next = await openDisk(app, disk, doc);
    // the history of Source Control lives in the document and cannot go along: that document stays open
    if (old.gitFiles) app.toast(t("Saved to “{name}”. The Git history stays in the document, which is still open in its own tab.", { name: disk.name }), "success", 7000);
    else {
      app.closeDoc(doc);
      app.toast(t("Saved to “{name}”. From now on you edit the files in this folder.", { name: disk.name }), "success", 4000);
    }
    return next;
  } catch (err) {
    app.toast(String(err?.message || err), "danger", 7000);
  } finally {
    app.status("");
  }
}

// ------------------------------------------------------------------ controls

/** The bar above the editor while the open file differs from the disk: Compare, Keep mine, Take theirs. */
export function mountDisk(ws) {
  const { web, editors } = ws;
  const bar = h("div.of-diskbar.hidden", { role: "status" });
  editors.host.before(bar);
  const button = (label, run) => h("button.of-btn.of-btn--sm", { type: "button", onclick: run }, label);
  const answer = async (choice) => {
    const path = editors.active;
    const r = await web.resolve(path, choice);
    if (r?.errors.length) ws.app.toast(r.errors[0].message, "danger", 6000);
  };
  const draw = () => {
    const c = web.conflicts.get(editors.active);
    bar.classList.toggle("hidden", !c);
    empty(bar);
    if (!c) return;
    const gone = c.kind === "deleted";
    bar.append(
      h("sl-icon", { name: "exclamation-triangle", "aria-hidden": "true" }),
      h("span", gone ? t("This file was deleted on disk. You have unsaved edits.") : t("This file changed on disk. You have unsaved edits.")),
      ...(c.text != null ? [button(t("Compare"), () => compare(ws, editors.active, c, answer))] : []),
      button(gone ? t("Save it again") : t("Keep mine"), () => answer("mine")),
      button(gone ? t("Close it") : t("Take theirs"), () => answer("theirs")),
    );
  };
  editors.on("active", draw);
  web.on("state", draw);
  draw();
}

async function compare(ws, path, c, answer) {
  const { renderDiff } = await import("./git-diff.js");
  const pick = (choice) => (close) => (close(), answer(choice));
  openDialog({
    title: t("{path}: on disk and yours", { path }),
    body: h("div", h("p.of-hint", t("Red lines are only on disk, green lines are only in your version.")), h("div", { style: { maxHeight: "60vh", overflow: "auto" } }, renderDiff({ oldText: c.text, newText: ws.web.text(path) }))),
    width: 900,
    buttons: [{ label: t("Decide later"), onClick: (close) => close() }, { label: t("Take theirs"), onClick: pick("theirs") }, { label: t("Keep mine"), variant: "primary", onClick: pick("mine") }],
  });
}

/** What the line under the Explorer offers. */
export function folderMenu(ws) {
  const { app, web, doc } = ws;
  if (!web.disk) {
    if (web.settings.disk) return [{ label: t("Connect the folder…"), icon: "folder-symlink", run: () => reconnect(app, doc, { ask: true }) }];
    return [{ label: t("Save to a Folder…"), icon: "folder-plus", run: () => saveToFolder(app, doc) }];
  }
  const { skipped } = web.info;
  return [
    {
      label: t("Show all files"),
      icon: "eye",
      checked: web.disk.all,
      title: skipped.length ? t("Hidden: {folders} and what .gitignore lists", { folders: skipped.slice(0, 6).join(", ") }) : undefined,
      run: () => {
        web.disk.all = !web.disk.all;
        return web.sync();
      },
    },
    { label: t("Read again from disk"), icon: "arrow-clockwise", run: () => web.sync() },
    { label: t("Save files automatically"), icon: "save", checked: !!app.prefs.codeAutoSave, run: () => app.setPref("codeAutoSave", !app.prefs.codeAutoSave) },
  ];
}
