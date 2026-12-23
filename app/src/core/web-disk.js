// A website project whose files live in a folder on disk (ADR 0040). It keeps the interface of WebProject, so the editors,
// the preview and the assistant's tools work on it unchanged; loaded on demand with the first folder.
//
// Where the truth is
//   * The folder. `files` lists it; contents are read when something needs them (load), never the whole tree.
//   * Typing changes the text in memory; save() writes it. A file with `text !== base` has unsaved edits.
//   * Creating, renaming, deleting and replacing files happen on disk at once, in order (`queue`).
//
// Public API besides WebProject
//   DiskProject.open(disk, { restore }) -> project          disk: a backend (platform/disk-native.js, platform/disk-handle.js)
//   await load(paths) / loadMatching(test, limit)           reads contents into the project
//   await peekAll(alive)                                  the texts of all files, for a search
//   await peek(path)                                        text of a file without keeping it (search)
//   dirtyPaths(), isDirty(path), isLoaded(path)
//   await save(paths?) -> { saved, conflicts, errors }      writes unsaved edits
//   await sync()                                            takes over what changed on disk
//   conflicts: Map(path → { kind: "changed" | "deleted", text }) ; await resolve(path, "mine" | "theirs")
//   await settle()                                          waits for the disk; throws what went wrong since the last call
//   edits(fn)                                               runs fn (tool call, undo) and writes the clean files it changed
//   await embed()                                         everything into memory, for a copy without the folder
//   live                                                    file source for the preview: missing contents are loaded
// Events besides WebProject: "load" { paths }, "state" (unsaved, conflicts), "diskerror" { message, paths, trash? }
//
// Invariants
//   * Every write and delete names the version it replaces (content hash, or time and size); the backend refuses when the file
//     is another one now. So nothing written outside is ever overwritten without a question.
//   * A change from outside replaces a text only when it has no unsaved edits; else it becomes a conflict.
//   * Events of changes from outside carry `by: "disk"`: they are nobody's edit (vibe/file-journal.js).
import { WebProject } from "./web.js";
import { debounce } from "./util.js";
import { normalizePath, mimeOf, isTextPath } from "../engine/web/paths.js";
import { decodeFile, encodeFile, sniffable, secret } from "./disk-text.js";
import { strToU8 } from "../../vendor/fflate/fflate.js";
import { t } from "../i18n/index.js";

export const LIMITS = { text: 5 * 1048576, file: 50 * 1048576, total: 200 * 1048576 };
const PARALLEL = 6;
const collator = new Intl.Collator("en-US", { numeric: true });
const loaded = (f) => f.text !== undefined || f.bytes !== undefined;

export class DiskProject extends WebProject {
  constructor(disk, opts) {
    super(opts);
    this.disk = disk;
    this.extraFolders = new Set();
    this.conflicts = new Map();
    this.info = { skipped: [], truncated: false };
    this.queue = Promise.resolve();
    this.pending = 0; // operations that memory has already and the disk not yet
    this.trackers = new Set(); // running edits(): the paths each of them changed
    this.forms = new Map(); // encoding and line endings of deleted files
    this.problems = [];
    this.held = 0; // bytes of the loaded contents
    this.inflight = new Map();
    this.wanted = new Set();
    this.asked = new Set(); // what the preview waits for
    this.dirtySet = new Set();
    this.link = {}; // how the next start finds the folder again (ui/code/disk-folder.js)
    this.session = false; // set by core/ofini.js: what the next manifest() and entries() are for
    this._dirtySoon = debounce(() => this.#state(), 60);
    this._want = debounce(() => {
      const list = [...this.wanted];
      this.wanted.clear();
      this.load(list);
    }, 0);
    const want = (path) => {
      const p = normalizePath(path);
      const f = this.files.get(p);
      if (!f || loaded(f) || f.failed) return;
      this.wanted.add(p);
      this.asked.add(p);
      this._want();
    };
    this.live = {
      list: this.source.list,
      readText: (p) => (want(p), this.source.readText(p)),
      readBytes: (p) => (want(p), this.source.readBytes(p)),
    };
  }

  static async open(disk, { entry, settings } = {}) {
    const web = new DiskProject(disk, { entry, settings });
    await web.#sync();
    if (!web.files.has(web.entry)) web.entry = web.pages()[0] || web.entry;
    web._dirtySoon.cancel?.();
    return web;
  }

  // ------------------------------------------------------------ reading

  /** Sorted once per change of the tree: a folder may have thousands of files. */
  get paths() {
    if (this._paths?.length !== this.files.size) this._paths = [...this.files.keys()].sort((a, b) => b.includes("/") - a.includes("/") || collator.compare(a, b));
    return [...this._paths];
  }
  emit(kind, detail) {
    if (kind === "tree") this._paths = this._tree = null;
    return super.emit(kind, detail);
  }
  totalBytes() {
    let n = 0;
    for (const f of this.files.values()) n += f.size || 0;
    return n;
  }

  /** Reads contents that are not in memory yet. Files that are too large or unreadable stay unloaded (`failed`). */
  async load(paths) {
    const jobs = [];
    const todo = [];
    for (const path of paths) {
      const p = normalizePath(path);
      const f = this.files.get(p);
      if (!f || loaded(f)) continue;
      if (this.inflight.has(p)) jobs.push(this.inflight.get(p));
      else if (!todo.includes(p)) todo.push(p);
    }
    const done = [];
    let next = 0;
    const work = async () => {
      while (next < todo.length) {
        const p = todo[next++];
        if (await this.#read(p)) done.push(p);
      }
    };
    const all = Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, work));
    for (const p of todo) this.inflight.set(p, all);
    jobs.push(all);
    try {
      await Promise.all(jobs);
    } finally {
      for (const p of todo) this.inflight.delete(p);
    }
    if (done.length) {
      this.rev++;
      this.emit("load", { paths: done });
    }
  }

  async #read(path) {
    const f = this.files.get(path);
    if (!f || !this.disk) return false;
    if (f.size > (isTextPath(path) ? LIMITS.text : LIMITS.file) || this.held + f.size > LIMITS.total) {
      f.failed = f.size > LIMITS.file || this.held + f.size <= LIMITS.total ? "size" : "total";
      if (f.failed === "total" && !this.full) {
        this.full = true;
        this.emit("diskerror", { message: t("The open files of this folder use {n} MB. Further large files are not loaded.", { n: LIMITS.total / 1048576 }), paths: [path] });
      }
      return false;
    }
    let r;
    try {
      r = await this.disk.read(path, LIMITS.file);
    } catch (err) {
      f.failed = String(err?.message || err);
      return false;
    }
    if (this.files.get(path) !== f || loaded(f)) return false; // renamed, deleted or loaded meanwhile
    this.#fill(f, r);
    return true;
  }

  #fill(f, { bytes, hash, stamp }) {
    this.held += bytes.length - (loaded(f) ? f.size || 0 : 0);
    const d = decodeFile(f.path, bytes);
    delete f.bytes;
    delete f.text;
    delete f.base;
    if (d) Object.assign(f, { text: d.text, base: d.text, enc: d.enc });
    else f.bytes = bytes;
    Object.assign(f, { hash, stamp, size: bytes.length, failed: undefined });
  }

  /** Loads the files `test(path)` accepts, smallest effort first come: stops at `limit` bytes. */
  async loadMatching(test, limit = 16 * 1048576) {
    const list = [];
    let n = 0;
    for (const p of this.paths) {
      const f = this.files.get(p);
      if (loaded(f) || !test(p) || f.size > LIMITS.text) continue;
      if ((n += f.size) > limit) break;
      list.push(p);
    }
    await this.load(list);
  }

  /** The text of a file, read without keeping it. Null when it is not text, too large or gone. */
  async peek(path) {
    const f = this.get(path);
    if (!f) return null;
    if (loaded(f)) return f.text ?? null;
    if (!sniffable(f.path) || f.size > LIMITS.text) return null;
    return this.disk.read(f.path, LIMITS.text).then((r) => decodeFile(f.path, r.bytes)?.text ?? null, () => null);
  }

  /** The texts of all files for a search: Map(path → text), without keeping them. `alive` stops it early. */
  async peekAll(alive = () => true, limit = 64 * 1048576) {
    const out = new Map();
    const todo = [];
    let n = 0;
    for (const [p, f] of this.files) {
      if (f.text !== undefined) out.set(p, f.text);
      else if (!loaded(f) && sniffable(p) && f.size <= LIMITS.text && (n += f.size) <= limit) todo.push(p);
    }
    const work = async () => {
      while (todo.length && alive()) {
        const p = todo.pop();
        const text = await this.peek(p);
        if (text != null) out.set(p, text);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    return out;
  }

  // ------------------------------------------------------------ unsaved edits

  isDirty(path) {
    const f = this.disk && this.get(path);
    return !!f && f.text !== undefined && f.text !== f.base;
  }
  dirtyPaths() {
    const out = [];
    if (this.disk) for (const [p, f] of this.files) if (f.text !== undefined && f.text !== f.base) out.push(p);
    return out.sort(collator.compare);
  }
  /** Tells about unsaved files and conflicts (`onState`: the document's own flag). */
  #state() {
    if (!this.disk) return this.onDirty?.();
    this.dirtySet = new Set(this.dirtyPaths());
    this.onState?.();
    this.emit("state");
  }

  setText(path, text, origin, by) {
    const done = super.setText(path, text, origin, by);
    const f = this.get(path);
    if (done && this.disk) {
      if (this.dirtySet.has(f.path) !== this.isDirty(f.path)) this.#state(); // the dot on the tab follows the first key
      if (by !== "disk" && by !== "user" && by !== "collab") this.#track(f.path);
    }
    return done;
  }

  #track(path) {
    for (const set of this.trackers) set.add(path);
  }

  // ------------------------------------------------------------ changes on disk, in order

  /** Puts a disk operation in the queue. A failure is told, and the folder is read again so the list is right. */
  #op(paths, run) {
    this.pending++;
    this.queue = this.queue.then(async () => {
      try {
        const r = this.disk && (await run());
        if (r?.conflict) throw new Error(r.conflict === "exists" ? t("“{path}” exists on disk already.", { path: paths.at(-1) }) : t("“{path}” was changed or deleted on disk.", { path: paths[0] }));
      } catch (err) {
        const message = String(err?.message || err);
        this.problems.push(message.replace(/^trash: /, ""));
        this.emit("diskerror", { message: message.replace(/^trash: /, ""), paths, trash: /^trash: /.test(message) });
        this.again = true;
      }
      if (--this.pending === 0 && this.again) this.sync();
      this.#state();
    });
  }

  /** Waits until the disk has everything. Throws what went wrong since the last call. */
  async settle() {
    for (let q; q !== this.queue; ) await (q = this.queue);
    const p = this.problems.splice(0);
    if (p.length) throw new Error([...new Set(p)].join(" "));
  }

  create(path, content, opts = {}) {
    const f = super.create(path, content, opts);
    if (f.text !== undefined && this.forms.has(f.path)) f.enc = this.forms.get(f.path); // deleted before, and back by an undo
    else if (f.eol === "crlf") f.enc = { encoding: "utf-8", bom: false, eol: "\r\n" };
    if (this.disk) this.#put(f);
    return f;
  }

  put(path, bytes, opts) {
    if (!this.disk) return super.put(path, bytes, opts);
    let f = this.get(path);
    const d = decodeFile(normalizePath(path), bytes);
    if (!f) {
      f = super.create(path, d ? d.text : bytes, opts);
      if (d) f.enc = d.enc;
      this.#put(f);
      return f;
    }
    if (!loaded(f) || (f.text !== undefined) !== !!d) {
      // the old content is not needed, only its version
      delete f.text;
      delete f.base;
      delete f.bytes;
      if (d) f.text = "";
      else f.bytes = new Uint8Array();
    }
    if (d) {
      f.enc = d.enc;
      super.setText(f.path, d.text, "api");
    } else super.put(f.path, bytes, opts);
    this.#track(f.path);
    this.#put(f);
    return f;
  }

  setData(path, bytes) {
    const f = super.setData(path, bytes);
    if (this.disk) this.#put(f);
    return f;
  }

  /** Writes a file as it is then, over the version we know. */
  #put(f) {
    const path = f.path;
    this.#op([path], () => this.#write(f, path));
  }
  async #write(f, path) {
    const text = f.text;
    const bytes = f.bytes ?? encodeFile(text, f.enc);
    const r = await this.disk.write(path, bytes, f.hash || f.stamp || "new");
    if (r.conflict) return r;
    if (text !== undefined) {
      f.base = text;
      if (f.enc?.mixed) f.enc = decodeFile(path, bytes)?.enc || f.enc;
    }
    Object.assign(f, { hash: r.hash, stamp: r.stamp, size: bytes.length });
    return r;
  }

  remove(path, { forever = false } = {}) {
    const p = normalizePath(path);
    const one = this.files.get(p);
    const folder = !one && (this.extraFolders.has(p) || this.paths.some((x) => x.startsWith(`${p}/`)));
    for (const f of this.files.values()) if (f.enc && (f.path === p || f.path.startsWith(`${p}/`))) this.forms.set(f.path, f.enc);
    const gone = super.remove(p);
    for (const x of gone) this.conflicts.delete(x);
    if (!this.disk || (!one && !folder)) return gone;
    for (const d of [...this.extraFolders]) if (d === p || d.startsWith(`${p}/`)) this.extraFolders.delete(d);
    if (!gone.length) this.#folders();
    // the version is read when its turn comes: an earlier operation may still be writing the file
    this.#op([p], () => (one && !one.hash && !one.stamp ? null : this.disk.remove(p, one ? one.hash || one.stamp : null, forever)));
    return gone;
  }

  rename(from, to) {
    const a = normalizePath(from);
    const b = normalizePath(to);
    if (this.disk && !this.files.has(a) && this.extraFolders.has(a) && !this.paths.some((p) => p.startsWith(`${a}/`))) {
      this.extraFolders.delete(a);
      this.extraFolders.add(b);
      this.#folders();
      this.#op([a, b], () => this.disk.rename(a, b));
      return [];
    }
    const old = new Map(this.files);
    const pairs = super.rename(a, b);
    if (pairs.length && this.disk) {
      for (const [x, y] of pairs) {
        // the same object goes on: an operation in the queue may still give it its new version
        this.files.set(y, Object.assign(old.get(x), { path: y, mime: this.files.get(y).mime }));
        const c = this.conflicts.get(x);
        if (c) this.conflicts.delete(x), this.conflicts.set(y, c);
      }
      this.#op([a, b], () => this.disk.rename(a, b));
    }
    return pairs;
  }

  duplicate(path) {
    if (this.disk && this.get(path) && !loaded(this.get(path))) throw new Error(t("“{path}” is not loaded yet. Try again.", { path }));
    const enc = this.get(path)?.enc;
    const f = super.duplicate(path);
    if (enc) f.enc = { ...enc };
    return f;
  }

  addFolder(path) {
    const p = normalizePath(path);
    if (!p) throw new Error("Enter a folder name.");
    if (this.files.has(p)) throw new Error(`“${p}” is a file.`);
    this.mkdir(p);
  }
  mkdir(path) {
    const p = normalizePath(path);
    this.extraFolders.add(p);
    this.#folders();
    if (this.disk) this.#op([p], () => this.disk.mkdir(p));
  }

  // ------------------------------------------------------------ saving

  save(paths) {
    const out = { saved: [], conflicts: [], errors: [] };
    // the paths of now: a rename that comes later is behind us in the queue
    const list = (paths || this.dirtyPaths()).map((p) => [p, this.get(p)]);
    const job = this.queue.then(async () => {
      for (const [p, f] of list) {
        if (!f || f.text === undefined || f.text === f.base) continue;
        if (this.conflicts.has(f.path)) {
          out.conflicts.push(p);
          continue;
        }
        try {
          const r = await this.#write(f, p);
          if (r.conflict) {
            await this.#look(f);
            // the same text was written from outside: nothing is left to save
            if (this.conflicts.has(f.path)) out.conflicts.push(p);
            else if (this.isDirty(f.path)) out.errors.push({ path: p, message: t("“{path}” was changed or deleted on disk.", { path: p }) });
          } else out.saved.push(p);
        } catch (err) {
          out.errors.push({ path: p, code: err?.code, message: String(err?.message || err) });
        }
      }
      this.#state();
    });
    this.queue = job.catch(() => {});
    return job.then(() => out);
  }

  /** The text cannot be written in the encoding the file has: from now on it is UTF-8. */
  useUtf8(path) {
    const f = this.get(path);
    if (f?.enc) f.enc = { ...f.enc, encoding: "utf-8", bom: false };
  }

  /**
   * Runs `fn` (a tool call of the assistant, an undo) and then writes the files it changed, except those that had unsaved
   * edits of the person before. Resolves with { result, kept: files that stay unsaved }.
   */
  async edits(fn) {
    const before = new Set(this.dirtyPaths());
    const touched = new Set();
    this.trackers.add(touched);
    try {
      const result = await fn();
      const mine = [...touched].filter((p) => this.isDirty(p));
      const { conflicts, errors } = await this.save(mine.filter((p) => !before.has(p)));
      const kept = [...mine.filter((p) => before.has(p)), ...conflicts];
      if (errors.length) throw new Error(errors.map((e) => e.message).join(" "));
      await this.settle();
      return { result, kept };
    } finally {
      this.trackers.delete(touched);
    }
  }

  // ------------------------------------------------------------ changes from outside

  sync() {
    if (this.syncing) return this.syncing; // it has not started, so it sees everything up to now
    this.syncing = this.queue.then(async () => {
      this.syncing = null;
      if (!this.disk) return;
      try {
        await this.#sync();
        this.lost = false;
      } catch (err) {
        if (!this.lost) this.emit("diskerror", { message: String(err?.message || err), paths: [], lost: true });
        this.lost = true;
      }
    });
    this.queue = this.syncing;
    return this.syncing;
  }

  async #sync() {
    const l = await this.disk.list();
    // memory is ahead of the disk (a file was just renamed): this list is old, look again when the disk has caught up
    const ahead = () => this.pending > 0 && (this.again = true);
    if (ahead()) return;
    this.again = false;
    const listed = new Set();
    const again = [];
    const added = [];
    for (const [path, size, stamp] of l.files) {
      listed.add(path);
      const f = this.files.get(path);
      if (!f) {
        this.files.set(path, { path, mime: mimeOf(path), size, stamp });
        added.push(path);
      } else if (f.stamp !== stamp) {
        if (loaded(f)) again.push(f);
        else Object.assign(f, { size, stamp, failed: undefined });
      }
    }
    // not listed any more: deleted, or now left out by a rule
    const missing = [...this.files.values()].filter((f) => !listed.has(f.path) && f.stamp);
    const stamps = missing.length ? await this.disk.stat(missing.map((f) => f.path)) : [];
    if (ahead()) return;
    const gone = [];
    missing.forEach((f, i) => {
      if (stamps[i] == null) gone.push(f);
      else if (stamps[i] !== f.stamp && loaded(f)) again.push(f);
    });
    const folders = new Set(l.empty);
    const same = folders.size === this.extraFolders.size && l.empty.every((d) => this.extraFolders.has(d));
    this.extraFolders = folders;
    this.info = { skipped: l.skipped, truncated: l.truncated };
    if (added.length || !same) this.#tree({ kind: "add", path: added[0] || "", paths: added });
    for (const f of again) await this.#look(f);
    if (ahead()) return;
    const drop = [];
    for (const f of gone) {
      if (this.files.get(f.path) !== f) continue;
      if (this.isDirty(f.path)) this.#clash(f, { kind: "deleted" });
      else drop.push(f.path);
    }
    if (drop.length) this.#drop(drop);
    this.#state();
  }

  /** Reads a file again that may have changed. True when the project changed. */
  async #look(f) {
    let r;
    try {
      r = await this.disk.read(f.path, LIMITS.file);
    } catch (err) {
      const [stamp] = await this.disk.stat([f.path]).catch(() => [f.stamp]);
      if (stamp != null) return void console.warn("OpenFini:", err); // locked or too large now: the next look
      if (this.isDirty(f.path)) this.#clash(f, { kind: "deleted" });
      else this.#drop([f.path]);
      return true;
    }
    if (this.files.get(f.path) !== f || this.pending) return false;
    if (r.hash === f.hash) {
      f.stamp = r.stamp;
      // changed outside and changed back: no conflict any more
      if (this.conflicts.delete(f.path)) this.#state();
      return false;
    }
    const d = decodeFile(f.path, r.bytes);
    if (f.text !== undefined && d) {
      if (f.text !== d.text && this.isDirty(f.path)) {
        f.stamp = r.stamp;
        this.#clash(f, { kind: "changed", text: d.text, enc: d.enc, hash: r.hash });
        return true;
      }
      this.conflicts.delete(f.path);
      this.#take(f, { ...d, hash: r.hash, stamp: r.stamp, size: r.bytes.length });
      return true;
    }
    if (this.isDirty(f.path)) {
      f.stamp = r.stamp;
      this.#clash(f, { kind: "changed", text: null, hash: r.hash });
      return true;
    }
    this.#fill(f, r);
    this.#tree({ kind: "replace", path: f.path });
    return true;
  }

  #take(f, { text, enc, hash, stamp, size }) {
    Object.assign(f, { base: text, enc, hash, stamp, size });
    super.setText(f.path, text, "disk", "disk");
  }
  #clash(f, c) {
    if (c.kind === "deleted") f.stamp = null;
    const old = this.conflicts.get(f.path);
    this.conflicts.set(f.path, c);
    if (old?.hash !== c.hash || old?.kind !== c.kind) this.emit("conflict", { path: f.path, ...c });
    this.#state();
  }
  #drop(paths) {
    for (const p of paths) {
      const f = this.files.get(p);
      if (loaded(f)) this.held -= f.size || 0;
      this.files.delete(p);
      this.conflicts.delete(p);
    }
    if (paths.includes(this.entry)) this.entry = this.pages()[0] || this.entry;
    this.#tree({ kind: "remove", path: paths[0], paths });
  }
  /** Only folders without files changed. */
  #folders() {
    this.emit("tree", { kind: "entry", path: this.entry });
  }
  isLoaded(path) {
    const f = this.get(path);
    return !!f && loaded(f);
  }
  /** Built once per change: the Explorer asks for it with every click. */
  tree() {
    return (this._tree ||= super.tree());
  }
  #tree(detail) {
    this.rev++;
    this.emit("tree", { ...detail, by: "disk" });
    this.emit("change", { kind: "tree", ...detail, by: "disk" });
  }

  /** The answer to a conflict: "mine" writes the text of the editor over the file, "theirs" takes the file. */
  async resolve(path, choice) {
    const f = this.get(path);
    const c = f && this.conflicts.get(f.path);
    if (!c) return null;
    this.conflicts.delete(f.path);
    if (choice === "mine") {
      f.hash = c.kind === "deleted" ? null : c.hash;
      f.stamp = c.kind === "deleted" ? null : f.stamp;
      return this.save([f.path]);
    }
    if (c.kind === "deleted") this.#drop([f.path]);
    else if (c.text == null) {
      delete f.text;
      delete f.base;
      this.#tree({ kind: "replace", path: f.path });
      await this.load([f.path]);
    } else this.#take(f, { text: c.text, enc: c.enc, hash: c.hash, stamp: f.stamp, size: f.size });
    this.#state();
    return null;
  }

  // ------------------------------------------------------------ copies: .ofini files, the restore session

  /** Called by core/ofini.js before it serializes: `session` keeps only unsaved files, a copy needs all of them. */
  async prepare(session) {
    if (this.disk && !session) await this.embed();
  }
  /** Loads every listed file. Throws when the folder is too large for a copy. */
  async embed() {
    await this.settle();
    if (this.info.truncated || this.totalBytes() > LIMITS.total) throw new Error(t("This folder is too large for a copy in one document (limit {n} MB). Its files stay in the folder.", { n: LIMITS.total / 1048576 }));
    for (const f of this.files.values()) if (f.failed) f.failed = undefined;
    await this.load(this.paths);
    const left = this.paths.filter((p) => !loaded(this.files.get(p)));
    if (left.length) throw new Error(t("“{path}” could not be read, so no complete copy was made.", { path: left[0] }));
  }
  /** Files with keys: never part of a copy that leaves the folder (.ofini, room, website). */
  get secrets() {
    return this.disk ? this.paths.filter(secret) : [];
  }
  /** The file source for a website: everything but those. */
  get publicSource() {
    const out = new Set(this.secrets);
    return { ...this.source, list: () => this.source.list().filter((p) => !out.has(p)) };
  }
  #kept() {
    const session = this.disk && this.session;
    return [...this.files].filter(([p, f]) => loaded(f) && (session ? this.isDirty(p) : !this.disk || !secret(p)));
  }
  manifest() {
    const { openFiles, activeFile, disk, ...rest } = this.settings;
    const list = this.#kept();
    return {
      entry: this.entry,
      files: list.map(([path, f]) => ({ path, mime: f.mime, binary: f.text === undefined })),
      settings: { ...rest, openFiles: openFiles.filter((p) => this.files.has(p)), activeFile: this.files.has(activeFile) ? activeFile : null, ...(this.disk && this.session ? { disk: { ...this.link, entry: this.entry, versions: Object.fromEntries(list.map(([p, f]) => [p, f.hash || ""])) } } : {}) },
    };
  }
  entries() {
    const out = {};
    for (const [p, f] of this.#kept()) out[`web/files/${p}`] = f.bytes ?? strToU8(f.text);
    return out;
  }

  /** Puts unsaved texts of an earlier session back: { path: text }, with the versions they were based on. */
  async restore(texts, versions = {}) {
    await this.load(Object.keys(texts));
    for (const [p, text] of Object.entries(texts)) {
      const f = this.files.get(p);
      const base = versions[p] || null;
      if (!f) {
        const n = { path: p, mime: mimeOf(p), text, base: undefined, size: text.length };
        this.files.set(p, n);
        if (base) this.conflicts.set(p, { kind: "deleted" });
      } else if (f.text !== text) {
        const theirs = f.text ?? null;
        f.text = text;
        delete f.bytes;
        if (f.hash !== base) {
          this.conflicts.set(p, { kind: "changed", text: theirs, enc: f.enc, hash: f.hash });
          f.hash = base;
        }
      }
    }
    this.#state();
  }
}
