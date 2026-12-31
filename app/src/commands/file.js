// File and document commands: new, open, save, export, place, paste, close, document setup.
import { confirmDialog, openDialog } from "../ui/dialogs.js";
import { h, downloadName } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { MEDIA_FILE } from "../platform/common.js";
import { saveOfini, loadOfini, OFINI_MIME } from "../core/ofini.js";
import { activity } from "../core/activity.js";
import { PLACE_FILTERS, sniffMime, placeFile, placeSvg, openImageAsDocument } from "../core/io.js";
import { addRecent, getRecents, getRecentBytes, saveSession, loadSession } from "../core/storage.js";
import { noteRecent } from "../core/note-recent.js";
import { pick } from "../engine/hit.js";
import { foreignFormatInfo } from "../core/foreign.js";
import { isTextDocumentName } from "../core/text-docs.js";
import { markUntrusted } from "../core/security.js";
import { log } from "../core/log.js";
import { singleFlight } from "../core/single-flight.js";
import { openEditsTaken, takeOpenEdits, watchOpenEdits } from "../core/open-edit.js";
import { textOf } from "../core/text-encoding.js";
import { describeSource, sourceSnapshot } from "../core/source-format.js";

const SAVE_FILTERS = [{ name: "OpenFini document", extensions: ["ofini"] }];
// keep in sync with OFFICE_ONLY_EXTS in engine/office/index.js (tests/office/routing.test.js checks it)
const OFFICE_FILE = /\.(docx|docm|dotx|dotm|odt|ott|fodt|rtf|doc|dot|wps|wpd|pages|gdoc|gsheet|gslides|xlsx|xlsm|xls|xltx|ods|fods|ots|numbers|pptx|ppt|ppsx|potx|odp|fodp|otp|key|excalidraw|tldraw)$/i;

export function registerFileCommands(app) {
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, ...extra });
  const hasDoc = (a) => !!a.doc;
  watchOpenEdits(app);

  def("file.new", "New…", (a) => a.emit("dialog", { id: "new" }), { shortcut: "Mod+N", icon: "file-earmark-plus" });

  const ofiniDocs = new WeakSet(); // documents loaded from an .ofini file (any extension): they never get a source
  // Opens a file (router below) and records where it came from, so File ▸ Save can write it back in the same format.
  async function openFile(file) {
    const before = new Set(app.docs);
    // PDFs, archives and extensions ask something first and show their own progress
    const asks = /\.(pdf|ai|eps|zip|ofext|vsix)$/i.test(file.name);
    const res = await (asks ? openFileRoute(file) : activity.run({ label: t("Opening “{name}”…", { name: file.name }) }, async (a) => {
      if (file.bytes?.length > 4e6) await a.painted(); // reading a large file can block the page
      return openFileRoute(file);
    }));
    const doc = res?.pages ? res : app.docs.find((d) => !before.has(d));
    if (doc && !doc.source && !/\.ofini$/i.test(file.name) && !doc.path && !ofiniDocs.has(doc)) {
      doc.source = describeSource(file, doc);
      if (doc.source) app.emit("docs"); // tab name and the save-target badge pick the source up
    }
    return res;
  }
  async function openFileRoute(file) {
    if (await app.importWithExtension?.(file)) return null; // a file type an installed extension imports
    // extension packages (OpenFini .ofext, VS Code .vsix) dropped on the window or picked in File ▸ Open: install flow
    if (/\.(ofext|vsix)$/i.test(file.name) && typeof app.installExtensionFile === "function") return void (await app.installExtensionFile(file));
    // videos become a film in the Scene Studio, music and recordings a song in the Sound Studio
    if (MEDIA_FILE.test(file.name)) return (await import("../ui/open-media.js")).openMedia(app, file);
    // Office files (documents, spreadsheets, presentations, whiteboards, Google shortcuts, iWork, legacy binaries) go to
    // the Office Suite, whose registry picks the app (office/apps.js); in that studio HTML, Markdown, text, CSV and TSV
    // open there too (ui/office/open.js)
    if (OFFICE_FILE.test(file.name) || (app.studio === "office" && /\.(html?|xhtml|md|markdown|txt|text|csv|tsv)$/i.test(file.name))) return (await import("../ui/office/open.js")).openOfficeFile(app, file);
    // Photoshop and InDesign files have public specifications: PSD / PSB and IDML open as documents
    if (/.(psd|psb|idml)$/i.test(file.name) || (file.bytes[0] === 0x38 && file.bytes[1] === 0x42 && file.bytes[2] === 0x50 && file.bytes[3] === 0x53)) {
      const { sniffFormat } = await import("../engine/formats/index.js");
      const kind = sniffFormat(file.bytes, file.name);
      const imp = await import("../core/import-formats.js");
      if (kind === "psd" || kind === "psb") return imp.openPsd(app, file);
      if (kind === "idml") return imp.openIdml(app, file);
    }
    // TIFF, animated GIF, OpenRaster, Krita, ICO / CUR, TGA and GPL / ASE / ACO palettes (core/import-raster.js)
    const rb = file.bytes;
    if (/\.(tiff?|gif|ora|kra|ico|cur|tga|icb|vda|vst|tpic|gpl|ase|aco)$/i.test(file.name) || (rb[0] === 0x47 && rb[1] === 0x49 && rb[2] === 0x46) || (rb[0] === 0x49 && rb[1] === 0x49 && rb[2] === 0x2a && rb[3] === 0) || (rb[0] === 0x4d && rb[1] === 0x4d && rb[2] === 0 && rb[3] === 0x2a)) {
      const r = await (await import("../core/import-raster.js")).openRasterFormat(app, file);
      if (r !== undefined) return r;
    }
    // PDF, Illustrator, Sketch and the "convert this first" guidance for Affinity, InDesign, Figma, XD ... (core/open-foreign.js)
    const fb = file.bytes;
    if (/\.(pdf|ai|eps|sketch|afdesign|afphoto|afpub|aftemplate|afpackage|indd|indt|fig|xd|cdr|pxd|kra|xcf)$/i.test(file.name) || (fb[0] === 0x25 && fb[1] === 0x50 && fb[2] === 0x44 && fb[3] === 0x46)) {
      const r = await (await import("../core/open-foreign.js")).openForeign(app, file);
      if (r !== undefined) return r;
    }
    // 3D models open as World scenes (Labs)
    if (app.prefs.labsWorld && /\.(glb|gltf|obj|stl|ply)$/i.test(file.name)) return (await import("../world/host.js")).openModelFile(app, file);
    // a .zip opens like a dropped folder (unpacked with zip-slip and size protection, ui/open-drop.js)
    if (/\.zip$/i.test(file.name)) return void (await (await import("../ui/open-drop.js")).openZip(app, file));
    const foreign = foreignFormatInfo(file.name);
    if (foreign) {
      openDialog({ title: foreign.title, body: h("p.of-dialog__text", foreign.message), width: 480, buttons: [{ label: "OK", variant: "primary", onClick: (c) => c() }] });
      return null;
    }
    // Markdown, LaTeX, JSON, YAML, TypeScript … open as a one-file project in the Code studio
    if (!/\.ofini$/i.test(file.name) && isTextDocumentName(file.name)) return (await import("../ui/code/open-document.js")).openTextDocument(app, file);
    const mime = sniffMime(file.bytes, file.name);
    if (mime === OFINI_MIME || /\.ofini$/i.test(file.name)) {
      let doc;
      try {
        doc = await loadOfini(file.bytes);
      } catch (err) {
        // a damaged project: explain it and offer "Repair with Doctor" (opens a repaired copy; docs/doctor.md)
        return (await import("../ui/doctor-dialog.js")).damagedFileDialog(app, file, err);
      }
      if (doc.formatNotes?.length) app.toast(doc.formatNotes.join(" "), doc.formatNewer ? "warning" : "primary", doc.formatNewer ? 12000 : 6000);
      if (!doc.name || ["Untitled", t("Untitled")].includes(doc.name)) doc.name = file.name.replace(/\.ofini$/i, "");
      doc.path = file.path || null;
      if (file.handle) doc.handle = file.handle; // File System Access: Save writes back to this file
      doc.saved = true;
      ofiniDocs.add(doc);
      markUntrusted(app.prefs, doc); // protected mode: website scripts stay off in the preview until enabled
      app.setStudio(["pixel", "layout", "code", "office", "scene", "proto", "world", "sound"].includes(doc.studio) ? doc.studio : "vector");
      app.openDoc(doc);
      requestAnimationFrame(() => app.cv?.fitPage());
      noteRecent(app, doc, { name: file.name, bytes: file.bytes, path: file.path });
      return doc;
    }
    if (mime === "image/svg+xml") {
      app.setStudio("vector");
      return placeSvg(app, textOf(file.bytes), file.name, { asNewDoc: true });
    }
    if (mime.startsWith("image/")) return openImageAsDocument(app, file);
    throw new Error(`“${file.name}” is not a file OpenFini can open.`);
  }
  app.openFile = openFile;
  // a World scene, Proto design or Sound file while its Labs switch is off: a card says how to open it
  app.on("doc", (d) => ((d?.office?.kind === "world" && !app.prefs.labsWorld) || (d?.office?.kind === "proto" && !app.prefs.labsProto) || (d?.office?.kind === "sound" && !app.prefs.labsSound)) && import("../ui/labs-card.js").then((m) => m.showLabsCard(app)));

  def("file.open", "Open…", async (a) => {
    const { OPEN_FILTERS } = await import("../core/open-filters.js");
    const files = await platform.openFiles({ accept: OPEN_FILTERS, multiple: true, limit: true });
    for (const f of files) {
      try {
        await openFile(f);
      } catch (err) {
        a.toast(err.message, "danger", 6000);
      }
    }
  }, { shortcut: "Mod+O", icon: "folder2-open" });

  // opened by hand; at start boot.js decides (ui/welcome/when.js)
  def("file.welcome", "Welcome Window", async (a, o) => (await import("../ui/welcome/index.js")).openWelcome(a, o || {}), { shortcut: "Mod+Alt+Home", icon: "house-door" });

  def("file.openRecent", "Open Recent", async (a, rec) => {
    if (!rec) return;
    try {
      // A recent folder is read again by path (it falls back to the folder dialog when access was not kept).
      if (rec.isDir && rec.path) return (await import("../ui/open-folder.js")).openFolderPath(a, rec.path);
      if (rec.path) {
        // read again by its path; a place the app may not read without being asked opens the file dialog instead
        let file = null;
        try {
          file = { name: rec.name, path: rec.path, bytes: await platform.readFile(rec.path) };
        } catch {
          if ((await platform.fileExists?.(rec.path)) === false) return a.toast(t("“{name}” is not in its folder any more. It was moved, renamed or deleted.", { name: rec.name }), "warning", 8000, { label: t("Find…"), run: () => a.run("file.open") });
          return a.run("file.open");
        }
        return await openFile(file);
      }
      const bytes = await getRecentBytes(rec.id);
      if (!bytes) return a.toast("That recent file is no longer stored on this device.", "warning");
      await openFile({ name: rec.name, bytes, mime: OFINI_MIME });
    } catch (err) {
      a.toast(err.message, "danger");
    }
  });

  // One save per document at a time: a second trigger while the first is still waiting for its file dialog
  // (key auto-repeat, shortcut plus click) joins it instead of opening another dialog.
  const save = singleFlight(async (a, forceDialog) => a.doc && savingAll(a.doc, (doc) => saveDoc(a, doc, forceDialog)), (a) => a.doc);
  /** Saves with what is still being typed. Text that its field refused is not in the file: the document stays unsaved. */
  async function savingAll(doc, write) {
    const all = await openEditsTaken(doc, { saving: true }); // before `saving`: a change made during it counts as not in the file
    try {
      return await doc.saving(() => write(doc));
    } finally {
      if (!all) doc.markTyped();
    }
  }
  async function saveDoc(a, doc, forceDialog) {
    if (doc.formatNewer && !doc.formatNewerAck) {
      // the file came from a newer OpenFini: saving with this version can drop what it does not understand
      const ok = await confirmDialog({ title: "Saved by a newer version", message: t("“{name}” was saved by a newer version of OpenFini. Saving it here may remove features this version cannot show. Use Save As to keep the original untouched, or continue.", { name: doc.name }), ok: "Save anyway", cancel: "Cancel" });
      if (!ok) return;
      doc.formatNewerAck = true;
    }
    if (a.studio === "code" && a.prefs.codeFormatOnSave && a.codeUI?.built) a.codeUI.editors.format();
    a.status(t("Saving…"));
    try {
      // an image opened from a Code studio project is written back into that project (ui/code/asset-edit.js)
      if (doc.assetLink && !forceDialog) return void (await (await import("../ui/code/asset-edit.js")).saveAssetBack(a, doc));
      // a document opened from a file is written back in that format while it still fits (core/source-format.js)
      if (doc.source && (await (await import("./save-source.js")).saveBySource(a, doc, forceDialog)) === "done") return;
      await writeOfini(a, doc, forceDialog);
    } finally {
      a.status("");
    }
  }
  async function writeOfini(a, doc, forceDialog) {
    // the file holds the name it is saved under, so the content is made once the name is known
    let bytes = null;
    const bytesFor = async (name) => (bytes = await activity.run({ label: t("Saving “{name}”…", { name }) }, () => saveOfini(doc, { fileName: name })));
    let res;
    if (doc.path && platform.isDesktop && !forceDialog) res = await platform.saveFileTo(doc.path, await bytesFor(doc.path.split(/[\\/]/).pop()));
    // browser: write to the file it was opened from or last saved to; ask again when that is not allowed any more
    else if (doc.handle && !forceDialog) {
      await bytesFor(doc.handle.name);
      res = await platform.saveFileTo(doc.handle, bytes).catch(() => null);
    }
    if (!res) res = await platform.saveFile({ suggestedName: downloadName(doc.name, "ofini"), bytesFor, mime: OFINI_MIME, filters: SAVE_FILTERS });
    if (!res) return;
    if (res.path) doc.path = res.path;
    if (res.handle) doc.handle = res.handle;
    doc.name = res.name.replace(/\.ofini$/i, "") || doc.name;
    doc.written();
    if (doc.source && doc.source.kind !== "image" && doc.source.kind !== "foreign") doc.source = null; // it is an .ofini document now
    a.emit("saved");
    a.emit("docchange", {});
    noteRecent(a, doc, { name: res.name, bytes, path: res.path });
    a.toast(t("Saved as {name}", { name: res.name }), "success", 1800);
  }
  def("file.saveAsOfini", "Save as .ofini…", async (a) => {
    const doc = a.doc;
    if (doc) await (doc.web?.disk ? save(a, true) : savingAll(doc, () => writeOfini(a, doc, true)));
  }, { enabled: (a) => !!a.doc?.source });
  def("file.save", "Save", (a) => save(a, false), { shortcut: "Mod+S", enabled: hasDoc, icon: "save" });
  def("file.saveAll", "Save All", async (a) => {
    const keep = a.doc;
    await openEditsTaken(keep, { saving: true });
    let n = 0;
    for (const d of [...a.docs]) {
      if (d.saved) continue;
      a.activateDoc(d, { followStudio: false }); // a short visit to save it: the studio stays
      await save(a, false);
      if (d.saved) n++;
    }
    if (keep && a.docs.includes(keep)) a.activateDoc(keep, { followStudio: false });
    a.toast(n ? t("Saved {n, plural, one {# document} other {# documents}}.", { n }) : t("Everything is already saved."), n ? "success" : "primary", 1800);
  }, { shortcut: "Mod+Alt+S", enabled: (a) => a.docs.length > 0, icon: "save2" });
  def("file.saveAs", "Save As…", (a) => save(a, true), { shortcut: "Mod+Shift+S", enabled: hasDoc });

  // The export dialog (and its zip, slices, website and publish tabs) loads on first use, not at start-up.
  const exportUI = () => import("../ui/export-dialog.js");
  def("file.export", "Export…", (a, format) => (a.studio === "scene" && a.sceneUI ? a.run("scene.export") : a.studio === "world" && a.worldUI ? a.run("world.export") : a.studio === "sound" && a.soundUI ? a.run("sound.export") : a.studio === "proto" && a.protoUI ? a.run("proto.exportImage", format === "jpeg" ? "jpg" : format) : a.studio === "office" && a.doc?.office ? a.run("office.export", format) : exportUI().then((m) => m.exportDialog(a, format ? { format, tab: "image" } : {}))), { shortcut: "Mod+Shift+E", enabled: hasDoc, icon: "box-arrow-up" });
  for (const [fmt, label] of [["png", N_("Export as PNG…")], ["jpeg", N_("Export as JPEG…")], ["webp", N_("Export as WebP…")], ["svg", N_("Export as SVG…")], ["pdf", N_("Export as PDF…")]]) {
    def(`file.export${fmt === "jpeg" ? "JPG" : fmt.toUpperCase()}`, label, (a) => a.run("file.export", fmt), { enabled: hasDoc });
  }

  def("file.openFolder", "Open Folder…", async (a) => (await import("../ui/open-folder.js")).openFolderDialog(a), { shortcut: "Mod+Shift+O", icon: "folder-symlink" });

  def("file.place", "Place Image…", async (a) => {
    const files = await platform.openFiles({ accept: PLACE_FILTERS, multiple: true });
    for (const f of files) {
      try {
        await placeFile(a, f);
      } catch (err) {
        a.toast(err.message, "danger", 6000);
      }
    }
  }, { shortcut: "Mod+Shift+P", enabled: hasDoc, icon: "image" });

  def("file.placeFiles", "Place Files", async (a, { files, x, y }) => {
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const named = { name: f.name, bytes, mime: f.type };
        if (!a.doc) await openFile(named);
        else if (/\.(ofini|pdf|ai|psd|psb|idml|sketch|afdesign|afphoto|afpub|indd|fig|xd|docx|odt|rtf|doc|pages|gdoc|zip)$/i.test(f.name)) await openFile(named); // documents of other apps open as documents; they are not placed
        else {
          // dropping onto an image frame fills that frame
          const hit = x != null ? pick(a.context, x, y, 4 / a.view.zoom, { deep: true }) : null;
          if (hit?.imageFrame) a.select([hit]);
          await placeFile(a, named, { x, y });
        }
      } catch (err) {
        a.toast(err.message, "danger", 6000);
      }
    }
  });
  app.on("dropfiles", (d) => app.run("file.placeFiles", d));

  def("file.pasteSystem", "Paste from Clipboard", async (a) => {
    try {
      const blob = await platform.clipboardReadImage?.();
      if (blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return placeFile(a, { name: "Pasted image", bytes, mime: blob.type });
      }
      const text = await navigator.clipboard?.readText?.();
      if (text && text.trim().startsWith("<svg")) return placeSvg(a, text, "Pasted SVG");
      if (text && a.doc && a.studio === "layout") {
        const { pasteTextAsTable } = await import("./data.js");
        if (pasteTextAsTable(a, text)) return;
      }
      if (text && a.doc) {
        const { addTextNode } = await import("../core/text-ops.js");
        return addTextNode(a, { text, x: a.page.w / 2 - 100, y: a.page.h / 2 - 20, w: 400 });
      }
    } catch {
      a.toast("Nothing to paste.", "warning");
    }
  });
  // images pasted with the browser's own paste event
  window.addEventListener("paste", async (e) => {
    if (!app.doc || e.defaultPrevented) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (item && !app.clip) {
      e.preventDefault();
      const f = item.getAsFile();
      placeFile(app, { name: "Pasted image", bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type }).catch((err) => app.toast(err.message, "danger"));
    }
  });

  const closeDoc = singleFlight(async (a, doc) => {
    const d = doc && doc.pages ? doc : a.doc;
    if (!d) return;
    await keepTyped(d);
    if (!d.saved && app.prefs.confirmClose !== false) {
      const r = await confirmDialog({ title: "Close document", message: t("“{name}” has unsaved changes.", { name: d.name }), ok: "Save", extra: "Don’t Save", cancel: "Cancel" });
      if (r === false) return;
      if (r === true) {
        a.activateDoc(d, { followStudio: false });
        await save(a, false);
        if (!d.saved) return;
      }
    }
    a.closeDoc(d);
  }, (a, doc) => (doc && doc.pages ? doc : a.doc));
  // Quitting (desktop window close, Alt+F4, Cmd+Q): every unsaved document goes through the same
  // "Save / Don't Save / Cancel" confirmation as closing its tab. Resolves false when the user cancels.
  app.confirmQuit = () => saveOrDiscard((names) => t("{name} has unsaved changes. Save it before quitting?", { name: names[0] }), (names, n) => t("{n} documents have unsaved changes: {names}. Save them before quitting?", { n, names }));
  /** Before the question about unsaved changes: takes what is being typed; what cannot be taken counts as unsaved. */
  const keepTyped = async (d) => (await openEditsTaken(d)) || d.markTyped();
  async function saveOrDiscard(one, many) {
    for (const d of [...app.docs]) await keepTyped(d);
    if (app.prefs.confirmClose === false) return true;
    const unsaved = app.docs.filter((d) => !d.saved);
    if (!unsaved.length) return true;
    // ONE dialog for all documents: Save All / Discard / Cancel
    const names = unsaved.map((d) => `“${d.name}”`);
    const listed = names.length > 6 ? t("{names}, and {n} more", { names: names.slice(0, 6).join(", "), n: names.length - 6 }) : names.join(", ");
    const message = unsaved.length === 1 ? one(names) : many(listed, unsaved.length);
    const r = await confirmDialog({ title: "Unsaved changes", message, ok: unsaved.length === 1 ? "Save" : "Save All", extra: "Discard", cancel: "Cancel" });
    if (r === false) return false;
    if (r === "extra") return true; // discard: the autosaved copies on this device are not touched
    for (const d of unsaved) {
      app.activateDoc(d, { followStudio: false });
      await save(app, false);
      if (!d.saved) return false; // a save was cancelled or failed: stay open
    }
    return true;
  }
  // Browser/PWA: the page cannot show its own dialog while unloading, so the browser's generic warning is armed.
  window.addEventListener("beforeunload", (e) => {
    if (platform.isDesktop || app.prefs.confirmClose === false || app.safeMode) return;
    takeOpenEdits(app.doc);
    if (app.docs.some((d) => !d.saved)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  def("file.close", "Close", (a, doc) => closeDoc(a, doc), { shortcut: "Mod+W", enabled: hasDoc });
  def("file.closeAll", "Close All", singleFlight(async (a) => {
    const list = [...a.docs]; // what opens while the question is on screen stays
    if (!(await saveOrDiscard((names) => t("{name} has unsaved changes. Save it before closing?", { name: names[0] }), (names, n) => t("{n} documents have unsaved changes: {names}. Save them before closing?", { n, names })))) return;
    for (const d of list) if (a.docs.includes(d)) a.closeDoc(d);
  }, () => app), { enabled: (a) => a.docs.length > 0, icon: "x-lg" });

  def("file.docSetup", "Document Setup…", (a) => import("../ui/document-setup.js").then((m) => m.documentSetupDialog(a)), { enabled: hasDoc });

  // ---- help
  def("help.shortcuts", "Keyboard Shortcuts", (a) => a.emit("dialog", { id: "shortcuts" }), { shortcut: "Mod+/" });
  def("help.about", "About OpenFini", (a) => a.emit("dialog", { id: "about" }));
  def("help.checkUpdates", "Check for Updates…", async (a) => (await import("../ui/update-check.js")).checkForUpdatesCommand(a));
  def("help.askOpenFini", "Ask about OpenFini…", async (a) => (await import("../vibe/quick-actions.js")).askAboutOpenFini(a));
  def("help.issues", "Report an Issue…", async (a) => (await import("../ui/diagnostics-dialog.js")).reportIssueDialog(a));
  def("help.website", "OpenFini Website", async (a) => (await import("../ui/links.js")).openLink("https://philppplik.github.io/open-fini/", { app: a }), { icon: "globe2" });
  def("help.docs", "Documentation", async (a) => (await import("../ui/links.js")).openLink("https://github.com/philppplik/open-fini#readme", { app: a }));
  // troubleshooting and security (docs/troubleshooting.md, docs/security.md)
  def("help.troubleshoot", "Troubleshooting…", async (a, o) => (await import("../ui/diagnostics-dialog.js")).troubleshootingDialog(a, o?.tab), { shortcut: "Mod+Shift+F1", icon: "bug" });
  def("help.doctor", "Doctor…", async (a) => (await import("../ui/doctor-dialog.js")).doctorDialog(a), { icon: "activity" });
  def("help.commandLine", "Command Line Tool…", (a) => a.run("settings.open", { section: "commandline" }), { icon: "terminal", enabled: () => platform.isDesktop, desktopOnly: true });
  def("help.copyReport", "Copy Diagnostic Report", async (a) => (await import("../ui/diagnostics-dialog.js")).copyReport(a));
  def("help.saveBundle", "Save Diagnostic Bundle…", async (a) => (await import("../ui/diagnostics-dialog.js")).saveBundle(a));
  def("help.safeMode", "Restart in Safe Mode…", async (a) => {
    if (a.docs.some((d) => !d.saved) && !(await confirmDialog({ title: "Restart in safe mode", message: "Unsaved changes stay in the autosaved copy on this device but will not be restored in safe mode. Restart now?", ok: "Restart" }))) return;
    if (a.prefs.autosave) await a.autosaveNow?.();
    (await import("../ui/diagnostics-dialog.js")).restartInSafeMode();
  });
  def("help.resetData", "Reset App Data…", async (a) => (await import("../ui/diagnostics-dialog.js")).resetAppDataDialog(a));
  def("help.security", "Security Check…", (a) => a.emit("dialog", { id: "preferences", section: "security" }), { icon: "shield-lock" });
  def("file.lock", "Lock OpenFini", async (a) => (await import("../ui/app-lock.js")).lockNow(a), { shortcut: "Mod+Alt+L", icon: "lock" });
  def("security.offline", "Offline Mode", (a) => a.setPref("offlineMode", !a.prefs.offlineMode), { checked: (a) => !!a.prefs.offlineMode, icon: "wifi-off" });

  // ---- recent files menu
  let recents = [];
  getRecents().then((r) => {
    recents = r;
    app.emit("recents", r);
  });
  app.on("recents", (r) => (recents = r));
  app.menuProviders = app.menuProviders || {};
  app.menuProviders.recent = () => (recents.length ? [...recents.slice(0, 8).map((r) => ({ label: r.name, icon: r.isDir ? "folder2-open" : undefined, run: () => app.run("file.openRecent", r) })), "-", { label: t("Clear Recent"), run: () => app.run("file.clearRecent") }] : [{ label: t("No recent files"), disabled: true, run() {} }]);

  // ---- autosave + restore
  let saveTimer = 0;
  let hadDocs = false; // closing the last document empties the stored session too
  const schedule = () => {
    if (!app.prefs.autosave) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(autosave, Math.max(1, Number(app.prefs.autosaveSeconds) || 4) * 1000);
  };
  async function autosave() {
    if (!app.docs.length && !hadDocs) return; // nothing was open yet: keep the session of the last start
    try {
      const entries = [];
      let last = null;
      for (const d of app.docs) entries.push(await sessionEntry(d).catch(async (err) => {
        // one document that cannot be written must not cost the others their backup: keep its last good copy
        log.warn("storage", "Autosave of one document failed", err);
        last ??= (await loadSession(app.sessionKey))?.docs || [];
        return last.find((e) => e.id === d.id);
      }));
      await saveSession(entries.filter(Boolean), Math.max(0, app.docs.indexOf(app.doc)), app.sessionKey); // pop-out windows use their own key
    } catch (err) {
      log.warn("storage", "Autosave failed", err);
    }
  }
  const sessionEntry = async (d) => ({ id: d.id, name: d.name, studio: d.studio, tabStudio: d.tabStudio || null, saved: !!d.saved, path: d.path || null, source: sourceSnapshot(d.source), untrusted: !!d.untrusted && !d.scriptsOk, bytes: await saveOfini(d, { session: true }) });
  // The timer leaves an open edit alone (the document counts as unsaved already); before a restart, a lock or an update it is taken.
  app.autosaveNow = async () => {
    for (const d of app.docs) await openEditsTaken(d, { leaving: true });
    return autosave();
  };
  app.on("docchange", schedule);
  app.on("docs", () => ((hadDocs ||= app.docs.length > 0), schedule()));
  app.on("tabstudio", schedule); // a tab remembers another studio: keep it for session restore
  app.restoreSession = async () => {
    if (app.popout) return false; // a pop-out gets its document by handoff, never the main session
    const s = await loadSession();
    if (!s?.docs?.length) return false;
    await app.tabStudioReady;
    let n = 0;
    for (const [i, e] of s.docs.entries()) {
      app.launch?.progress("documents", i / s.docs.length);
      try {
        const doc = await loadOfini(e.bytes, { session: true });
        doc.path = e.path;
        doc.saved = e.saved;
        if (e.source && typeof e.source.name === "string" && typeof e.source.kind === "string") doc.source = { ...e.source }; // the file location survives a restart; bytes and handles do not
        if (e.untrusted) doc.untrusted = true; // still protected: the user has not enabled its scripts
        if (doc.web?.settings.disk) await (await import("./save-source.js")).reconnectFolder(app, doc);
        app.restoreTabStudio(doc, e.tabStudio); // the studio this tab was last used in (core/tab-studio.js)
        app.openDoc(doc, { activate: false });
        n++;
      } catch (err) {
        // the next autosave replaces the session: keep the damaged copy where Doctor can repair it
        log.warn("storage", "A document of the last session could not be restored", err);
        if (!e?.bytes) continue;
        app.emit("recents", await addRecent({ name: `${e.name || "Untitled"}.ofini`, bytes: e.bytes }));
        app.toast(t("“{name}” could not be restored. A copy is in File ▸ Open Recent; opening it offers a repair.", { name: e.name || "Untitled" }), "warning", 12000);
      }
    }
    if (n) {
      app.activateDoc(app.docs[Math.min(s.active ?? 0, app.docs.length - 1)] || app.docs[0]);
      app.setStudio(app.docStudio(app.doc)); // the remembered studio of the active tab, else its natural one
      requestAnimationFrame(() => app.cv?.fitPage());
      app.toast("Restored your previous session.", "success", 2200);
    }
    return n > 0;
  };
}
