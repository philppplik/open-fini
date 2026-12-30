// Explorer: the project's file tree (create, rename, move, duplicate, delete, upload, import, drag & drop).
import { h, empty, formatBytes } from "../../core/util.js";
import { dirname, basename, sanitizeFileName } from "../../engine/web/index.js";
import { iconButton } from "../controls.js";
import { promptDialog, confirmDialog } from "../dialogs.js";
import { showContextMenu } from "../menus.js";
import { openContextMenu } from "../context-menu/index.js";
import { platform } from "../../platform/index.js";
import { fileIcon } from "./util.js";
import { virtualRows } from "./virtual-rows.js";
import { pickFiles, entriesFromPicked, entriesFromDrop, importInto } from "./import.js";
import { assetMenuItems } from "./asset-edit.js";
import { embedMenuItems } from "./embed-ui.js";
import { stayMark, roomNotes } from "./room-files.js";
import { t } from "../../i18n/index.js";

export function createExplorer(ws) {
  const { app, web } = ws;
  const expanded = new Set(web.settings.expanded || []);
  let selected = null;
  let renaming = null;
  const list = h("div.of-tree", { role: "tree", tabindex: "0", "aria-label": t("Project files") });
  const head = h("div.of-side__head", h("span.of-side__title", t("Explorer")));
  const actions = h(
    "div.of-side__actions",
    iconButton({ icon: "file-earmark-plus", label: "New file…", onClick: () => newFile(currentDir()) }),
    iconButton({ icon: "folder-plus", label: "New folder…", onClick: () => newFolder(currentDir()) }),
    iconButton({ icon: "upload", label: "Upload files…", onClick: () => upload(currentDir()) }),
    iconButton({ icon: "folder2-open", label: "Import folder…", onClick: () => importFolder() }),
    iconButton({ icon: "arrows-collapse", label: "Collapse all", onClick: () => {
      expanded.clear();
      persist();
      render();
    } }),
  );
  head.append(actions);
  const info = h("div.of-side__foot");
  const notes = h("div.of-roomnotes");
  const el = h("div.of-side__pane.of-explorer", head, notes, list, info);
  const drawNotes = () => notes.replaceChildren(...roomNotes(ws));

  const persist = () => (web.settings.expanded = [...expanded]);
  const isDir = (p) => web.folders().includes(p);
  const currentDir = () => (!selected ? "" : web.has(selected) ? dirname(selected) : selected);

  // ------------------------------------------------------------ rendering

  /** Git status badge (A, M, D, U) for a file, or a dot for a folder that contains changes. */
  const gitBadge = (n) => {
    const d = n.type === "file" ? ws.git?.decoration(n.path) : ws.git?.folderDecorated(n.path) ? { letter: "●", kind: "modified", title: t("Contains changes") } : null;
    return d ? h("span.of-git__badge.of-tree__git", { "data-k": d.letter === "●" ? "M" : d.letter, title: d.title }, d.letter) : null;
  };

  // rows stay when only folders open or close; `drawing` counts the redraws that change what is in them (Git, names, home page)
  let drawing = 0;
  const rows = virtualRows(list, { make: ({ n, depth }) => row(n, depth), key: ({ n, depth }) => `${drawing}|${depth}|${n.type === "dir" && expanded.has(n.path)}|${n.path}`, drawn: () => paint() });
  let shown = []; // the lines of the tree with every open folder: [{ n, depth }]

  /** Marks the selected and the open file in the rows that are there. */
  function paint() {
    for (const { item, row: r } of rows.rows) {
      r.classList.toggle("selected", item.n.path === selected);
      r.classList.toggle("active", item.n.type === "file" && item.n.path === ws.editors.active);
    }
  }

  function render() {
    drawNotes();
    drawing++;
    drawTree();
  }
  function drawTree() {
    const tree = web.tree();
    shown = [];
    const add = (nodes, depth) => {
      for (const n of nodes) {
        shown.push({ n, depth });
        if (n.type === "dir" && expanded.has(n.path)) add(n.children, depth + 1);
      }
    };
    add(tree, 0);
    rows.clear();
    rows.set(shown);
    if (!tree.length) list.append(h("div.of-empty", t("This project has no files yet.")));
    const sum = t("{n, plural, one {# file} other {# files}} · {formatBytes}", { n: web.files.size, formatBytes: formatBytes(web.totalBytes()) });
    // where the files are, with what can be done about it (disk-folder.js)
    const home = web.disk ? { icon: "laptop", label: t("On disk"), title: t("You edit the files of “{folder}” itself. Save writes them.", { folder: web.disk.root || web.disk.name }) } : web.settings.disk ? { icon: "exclamation-triangle", label: t("Folder not connected"), title: t("Only your unsaved files are here. Connect the folder to go on.") } : ws.doc.source?.kind === "text" ? null : { icon: "file-earmark-zip", label: t("Copy in this document"), title: t("Changes stay in this document. No folder on disk is changed.") };
    empty(info);
    info.append(h("span", sum));
    if (home) {
      const b = h("button.of-side__home", { type: "button", title: home.title }, h("sl-icon", { name: home.icon, "aria-hidden": "true" }), home.label);
      b.addEventListener("click", async () => {
        const r = b.getBoundingClientRect();
        const items = (await import("./disk-folder.js")).folderMenu(ws);
        showContextMenu(app, r.left, r.top, items);
      });
      info.append(b);
    }
    ws.linked?.render(list);
  }

  function row(n, depth) {
    const isActive = n.type === "file" && n.path === ws.editors.active;
    const nameEl =
      renaming === n.path
        ? renameInput(n)
        : h("span.of-tree__name", n.name, n.type === "file" && n.path === web.entry ? h("sl-icon.of-tree__home", { name: "house-door-fill", "data-tip": t("Home page (entry)") }) : null);
    const r = h(
      "div.of-tree__row",
      {
        role: "treeitem",
        class: `${n.path === selected ? "selected" : ""} ${isActive ? "active" : ""}`.trim(),
        style: { paddingLeft: `${8 + depth * 14}px` },
        draggable: renaming === n.path ? "false" : "true",
        "data-path": n.path,
        "aria-expanded": n.type === "dir" ? String(expanded.has(n.path)) : undefined,
        title: n.path,
      },
      n.type === "dir" ? h("sl-icon.of-tree__chev", { name: expanded.has(n.path) ? "chevron-down" : "chevron-right" }) : h("span.of-tree__chev"),
      n.type === "dir" ? h("sl-icon.of-fileicon", { name: expanded.has(n.path) ? "folder2-open" : "folder" }) : fileIcon(n.path),
      nameEl,
      n.type === "file" ? ws.protoLink?.badge(n.path) : null,
      stayMark(web, n.path),
      gitBadge(n),
    );
    r.addEventListener("click", () => {
      selected = n.path;
      if (n.type === "dir") {
        if (expanded.has(n.path)) expanded.delete(n.path);
        else expanded.add(n.path);
        persist();
        drawTree();
      } else {
        ws.openFile(n.path);
        paint();
      }
    });
    r.addEventListener("dblclick", () => n.type === "file" && ws.openFile(n.path, { focus: true }));
    r.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      selected = n.path;
      paint();
      openContextMenu(app, { kind: n.type === "dir" ? "explorer-folder" : "explorer-file", x: e.clientX, y: e.clientY, event: e, data: { path: n.path, node: n }, base: menuFor(n) });
    });
    r.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/x-of-path", n.path);
      e.dataTransfer.effectAllowed = "copyMove";
    });
    if (n.type === "dir") {
      r.addEventListener("dragover", (e) => {
        e.preventDefault();
        r.classList.add("drop");
      });
      r.addEventListener("dragleave", () => r.classList.remove("drop"));
      r.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        r.classList.remove("drop");
        dropOn(e, n.path);
      });
    }
    return r;
  }

  function renameInput(n) {
    const input = h("input.of-tree__rename", { value: n.name, spellcheck: false, "aria-label": t("New name") });
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      renaming = null;
      const name = sanitizeFileName(input.value);
      if (commit && name && name !== n.name) {
        const dir = dirname(n.path);
        try {
          doRename(n.path, dir ? `${dir}/${name}` : name);
        } catch (err) {
          app.toast(err.message, "warning");
        }
      }
      render();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
    requestAnimationFrame(() => {
      input.focus();
      const dot = n.name.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 && n.type === "file" ? dot : n.name.length);
    });
    return input;
  }

  function menuFor(n) {
    const file = n.type === "file";
    const items = [];
    if (file) items.push({ label: "Open", icon: "file-earmark-code", run: () => ws.openFile(n.path, { focus: true }) });
    if (file) items.push(...assetMenuItems(ws, n.path));
    if (file && /\.(csv|tsv|tab)$/i.test(n.path)) items.push({ label: t("Open in Spreadsheet"), icon: "file-earmark-spreadsheet", run: () => openInSpreadsheet(n.path) });
    if (file) items.push("-", ...embedMenuItems(ws, n.path));
    if (file && /\.html?$/i.test(n.path)) items.push({ label: "Preview this page", icon: "eye", run: () => ws.showPage(n.path) }, { label: "Set as home page", icon: "house-door", run: () => web.setEntry(n.path), disabled: n.path === web.entry });
    items.push("-");
    const dir = file ? dirname(n.path) : n.path;
    items.push({ label: "New file…", icon: "file-earmark-plus", run: () => newFile(dir) }, { label: "New folder…", icon: "folder-plus", run: () => newFolder(dir) }, { label: "Upload here…", icon: "upload", run: () => upload(dir) });
    items.push("-", { label: "Rename", icon: "pencil", run: () => startRename(n.path) });
    if (file) items.push({ label: "Duplicate", icon: "files", run: async () => (await web.load?.([n.path]), ws.openFile(web.duplicate(n.path).path)) }, { label: "Download", icon: "download", run: () => download(n.path) });
    items.push({ label: "Copy path", icon: "link-45deg", run: () => navigator.clipboard?.writeText(n.path) }, "-", { label: "Delete", icon: "trash3", run: () => remove(n) });
    return items;
  }

  // ------------------------------------------------------------ actions

  /** A CSV / TSV file of the project as a spreadsheet document (a copy: File ▸ Save As writes it where you choose). */
  async function openInSpreadsheet(path) {
    await web.load?.([path]);
    const bytes = web.bytes(path);
    if (!bytes) return;
    try {
      await (await import("../office/open.js")).openOfficeFile(app, { name: basename(path).replace(/\.tab$/i, ".tsv"), bytes });
    } catch (err) {
      app.toast(err?.message || t("Could not open “{path}”.", { path }), "danger", 6000);
    }
  }

  function startRename(path) {
    renaming = path;
    render();
  }

  function doRename(from, to) {
    ws.renameFile(from, to);
    if (expanded.has(from)) {
      expanded.delete(from);
      expanded.add(to);
    }
    selected = to;
    persist();
  }

  async function newFile(dir) {
    const value = await promptDialog({ title: t("New file"), label: t("File name (folders allowed, e.g. css/about.css)"), value: dir ? `${dir}/` : "", ok: "Create" });
    if (!value) return;
    try {
      const path = value
        .split("/")
        .map((s) => sanitizeFileName(s))
        .filter(Boolean)
        .join("/");
      const f = web.create(path);
      selected = f.path;
      for (let d = dirname(f.path); d; d = dirname(d)) expanded.add(d);
      persist();
      ws.openFile(f.path, { focus: true });
      render();
    } catch (err) {
      app.toast(err.message, "warning");
    }
  }

  async function newFolder(dir) {
    const value = await promptDialog({ title: t("New folder"), label: t("Folder name"), value: dir ? `${dir}/` : "", ok: "Create" });
    if (!value) return;
    const path = value
      .split("/")
      .map((s) => sanitizeFileName(s))
      .filter(Boolean)
      .join("/");
    if (!path) return;
    try {
      web.addFolder(path);
    } catch (err) {
      return app.toast(err.message, "warning");
    }
    for (let d = path; d; d = dirname(d)) expanded.add(d);
    selected = path;
    persist();
    render();
  }

  async function remove(n) {
    const count = n.type === "dir" ? [...web.files.keys()].filter((p) => p.startsWith(`${n.path}/`)).length : 1;
    const where = !web.disk ? "" : ` ${web.disk.trash ? t("It goes to the trash of this computer.") : t("A browser has no trash: it is deleted from the disk for good.")}`;
    const ok = await confirmDialog({ title: n.type === "dir" ? t("Delete folder") : t("Delete file"), message: n.type === "dir" ? t("Delete “{path}” and the {n, plural, one {# file} other {# files}} inside it?", { path: n.path, n: count }) + where : t("Delete “{path}”?", { path: n.path }) + where, ok: "Delete", danger: true });
    if (!ok) return;
    ws.removeFile(n.path);
    if (selected === n.path) selected = null;
    render();
  }

  async function upload(dir) {
    const files = await pickFiles({});
    if (files.length) await importFiles(entriesFromPicked(files), dir);
  }
  async function importFolder() {
    const files = await pickFiles({ directory: true });
    if (!files.length) return;
    const entries = entriesFromPicked(files, { directory: true });
    if (!entries.length) return app.toast(t("That folder has no importable files."), "warning");
    await importFiles(entries, "");
  }
  async function importFiles(entries, dir) {
    try {
      const res = await importInto(ws, entries, {
        prefix: dir,
        confirmReplace: (paths) => confirmDialog({ title: "Replace files?", message: t("{n, plural, one {# file already exists ({names}). Replace it?} other {# files already exist ({names}). Replace them?}}", { n: paths.length, names: `${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ", …" : ""}` }), ok: "Replace", cancel: t("Keep existing") }),
      });
      app.toast(`${t("Imported {n, plural, one {# file} other {# files}}.", { n: res.added + res.replaced })}${res.skipped ? ` ${t("{n} skipped.", { n: res.skipped })}` : ""}`, "success");
      if (dir) expanded.add(dir);
      ws.afterImport?.(entries);
    } catch (err) {
      app.toast(err.message, "danger", 6000);
    }
  }

  async function download(path) {
    await web.load?.([path]);
    const bytes = web.bytes(path);
    const f = web.get(path);
    if (bytes) await platform.saveFile({ suggestedName: basename(path), bytes, mime: f.mime, filters: [] });
  }

  async function dropOn(e, dir) {
    const from = e.dataTransfer.getData("text/x-of-path");
    if (from) {
      if (from === dir || dirname(from) === dir) return;
      try {
        doRename(from, dir ? `${dir}/${basename(from)}` : basename(from));
        render();
      } catch (err) {
        app.toast(err.message, "warning");
      }
      return;
    }
    if (e.dataTransfer.types.includes("Files")) await importFiles(await entriesFromDrop(e.dataTransfer), dir);
  }

  // dropping on empty space = project root
  list.addEventListener("dragover", (e) => e.preventDefault());
  list.addEventListener("drop", (e) => {
    e.preventDefault();
    dropOn(e, "");
  });
  list.addEventListener("keydown", (e) => {
    if (!selected) return;
    if (e.key === "F2") startRename(selected);
    else if (e.key === "Delete") remove({ path: selected, type: web.has(selected) ? "file" : "dir" });
    else if (e.key === "Enter" && web.has(selected)) ws.openFile(selected, { focus: true });
  });

  web.on("tree", render);
  web.on("stays", render);
  web.on("state", drawNotes);
  ws.git?.on("change", render);
  ws.on("protolink", render); // sync states of files written by a linked Proto design (proto-link.js)
  ws.editors.on("active", paint);
  render();
  return {
    el,
    render,
    reveal(path) {
      const open = expanded.size;
      for (let d = dirname(path); d; d = dirname(d)) expanded.add(d);
      selected = path;
      if (expanded.size !== open) drawTree();
      else paint();
      rows.show(shown.findIndex((x) => x.n.path === path));
    },
    newFile: () => newFile(currentDir()),
    upload: () => upload(currentDir()),
    importFolder,
    importFiles,
  };
}
