# ADR 0040: Opened folders are edited on disk

- Status: Accepted (behaviour decided by the project owner, 2026-12-21; details below)
- Date: 2026-12-22
- Builds on: [ADR 0037](0037-project-processes-and-trust.md) (workspaces belong to Rust), [ADR 0008](0008-vibe-hub.md) (undo of runs)

## Context

*Open Folder* copied the files into the document. Edits never reached the folder, so `npm run build` in the terminal built old
files, and a folder and its copy drifted apart. A single `.html` file opened without its styles and images.

## Decision

1. **The folder is the truth.** `DiskProject` (`core/web-disk.js`) extends `WebProject`, so editor, preview, search and
   assistant keep one interface. It holds a list of files (path, size, version) and loads contents when something needs them.
   Embedded projects do not change; *Save to a Folder…* turns one into a folder.
2. **Two backends, one contract.** Desktop: `platform/disk-native.js` over `workspace_files.rs`, by workspace id and relative path.
   Browsers with the File System Access API: `platform/disk-handle.js`, after the browser's own permission. Elsewhere the copy
   stays, and the line under the Explorer says *Copy in this document*.
3. **Saving is explicit.** The studio always kept edits in memory until *Save*; the timed copy for a crash is separate. Writing
   on every keystroke would start watchers and builds with half-typed code. *File ▸ Save* writes all changed files; *Save files
   automatically* is a switch, off by default. Creating, renaming and deleting in the Explorer, and what the assistant changes,
   is written at once, because the next command relies on it.
4. **Every write names the version it replaces** (SHA-256, or time and size). If the file is another one now, nothing is written.
   With unsaved edits this becomes a conflict: *Compare*, *Keep mine*, *Take theirs*. Without them the new text is loaded.
   Undo of a run and checkpoints use the same path and refuse files that were changed outside.
5. **Writes are atomic on the desktop**: a temporary file beside the target, then a rename (`ReplaceFileW` on Windows, which
   keeps permissions and attributes). Line endings, byte order mark and encoding stay; only edited lines change. Deleted files
   go to the trash.
6. **Paths are checked in Rust on every call**: relative, no `..`, no drive or UNC prefix, no device names, streams or trailing dots;
   then the resolved path must be inside the resolved root, so links that leave the folder are refused. `.git` is not listed and cannot be written.
7. **Large folders**: `.gitignore`, `node_modules`, build output and `.git` are left out (*Show all files* lists the first three);
   at most 20,000 files, 100 MB per file, 5 MB as text, 200 MB in memory. Changes are merged before they are read.
8. **A single page loads its linked files** (`ui/code/linked-files.js`). They are read-only and not part of the document.
   Local ones come through `linked.rs`: the reference must stand in the page, or in a linked file already loaded; files
   outside the page's folder need a yes in a native dialog. Web files: https on every hop, no cookies or referrer, limits for size and
   number. Scripts still wait for *Enable scripts* and run only in the sandboxed preview.
9. **The assistant does not read files that usually hold keys** (`.env`, private keys) in opened folders unless a setting allows it.
   Copies that leave the folder (`.ofini`, rooms, websites) never contain them.

## Consequences

- Programs in the terminal see what was saved, and their output appears in the project.
- Copies for publishing, sharing, export or *Save As* read the whole folder and stop at 200 MB.
- Source Control works on repositories inside a document. For folders on disk it points to Git in the terminal (task C3.2).
- What a command changed (`run_command`) is not part of undoing a run.
- A browser has no trash, no atomic rename and no change events: deleting is final and asked first, the folder is looked at every
  few seconds, and renaming copies and deletes.

## Alternatives

- **Copy and sync both ways**: two truths, and every difference needs a decision. Rejected.
- **Autosave by default**: see 3.
- **The Tauri file plugin with a folder scope**: checks by pattern, without versions, atomic writes or trash. Rejected.
