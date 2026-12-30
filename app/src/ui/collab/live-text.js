// Live editing of Code studio projects and one-file text documents (docs/collaboration.md ▸ Files of a Code project).
//
//   new TextBinding(mgr, doc, { owner, site, state })    used by live.js; the interface is that of BaseBinding, and
//     .sharedWeb(keep)   the project as others may have it, for a snapshot: { web, left: [channels without their bytes] }
//     .takeBlob(from, bytes, sha)    a binary file arrived
//     .settle()          after replaceState and the replay of my edits: the project follows
//   learnFiles(web)      await before a binding or replaceState: checksums of the binary files
//   web.stays: Map(path → reason)    files that are not shared: "key" | "name" | "size" | "many" | "total" | "twin" | "kept"
//                                    | "role" | "older"; event "stays" of the project when it changes
//
// Two things are merged: which files there are (collab/file-tree.js) and the text in each (collab/text-crdt.js). The project
// itself is only compared with them: scan() finds what the person or a tool changed, #project() carries out what came from the
// room. So whatever changes the project (Explorer, assistant, undo, a program on disk) is shared the same way.
// Invariants
//   * Nothing from the room is written to a folder on disk here: web.hold keeps it until the person saves (core/web-disk.js).
//   * A path is checked for every op and every state that arrives, and again for every file that goes out.
//   * Bytes are used only when their size and SHA-256 are those of the op. The type somebody sends along is never used.
//   * A member who sends too much is stopped, and the person asked, before memory fills.
import { t } from "../../i18n/index.js";
import { log } from "../../core/log.js";
import { WebProject } from "../../core/web.js";
import { mimeOf } from "../../engine/web/paths.js";
import { markByAgent } from "../../core/security.js";
import { TextCRDT, textDiff, validateTextOp, TEXT_LIMITS } from "../../collab/text-crdt.js";
import { FileTree, FILE_LIMITS, validateFileOp } from "../../collab/file-tree.js";
import { shareable, foldPath, freePath } from "../../collab/shared-path.js";
import { secret } from "../../core/disk-text.js";
import { sameLines } from "../../collab/reconnect.js";
import { sha256B64u } from "../../collab/crypto.js";
import { BaseBinding } from "./live-base.js";

const TEXT_JUMP = 2 * TEXT_LIMITS.docChars; // a character counter further ahead than this is refused
const BURST = { ops: 6000, bytes: 100 * 1048576 }; // per member; then it fills up again by
const REFILL = { ops: 60, bytes: 1048576 }; // this much per second
const HELD_CHARS = 20 * 1048576; // what is kept of a member who was stopped
const INLINE_BYTES = 12 * 1048576; // binary files inside a snapshot; the others follow one by one
const BLOB_WAIT_MS = 10_000;

const checksums = new WeakMap(); // bytes → SHA-256
const checksum = async (bytes) => checksums.get(bytes) || (checksums.set(bytes, await sha256B64u(bytes)), checksums.get(bytes));

/** Await before a binding is made or gets a new state: the checksums of the binary files. */
export async function learnFiles(web) {
  for (const f of web.files.values()) if (f.bytes) await checksum(f.bytes);
}

export class TextBinding extends BaseBinding {
  constructor(mgr, doc, opts) {
    super(mgr, doc, opts);
    this.kind = "text";
    this.web = doc.web;
    this.files = new Map(); // channel → TextCRDT
    this.shown = new Map(); // channel → { path: in this project, name: in the room, bytes: of a binary file as I last knew it }
    this.blobs = new Map(); // SHA-256 → bytes of the binary files
    this.dirty = new Set(); // paths with new text
    this.moved = []; // rename ops that wait for the next flush
    this.budget = new Map(); // member → { ops, bytes, at }
    this.halted = new Map(); // member → { list, chars, lost }
    this.asked = new Set();
    this.web.stays = new Map();
    const versions = (ch) => this.#versions(ch);
    if (opts.state) {
      for (const [ch, st] of Object.entries(opts.state.files || {})) this.files.set(ch, TextCRDT.fromJSON(st, opts.site));
      this.#collectBlobs(this.web);
      const { tree } = opts.state;
      this.tree = tree ? FileTree.fromJSON(tree, opts.site, versions) : FileTree.from([...this.files.keys()].filter(shareable).map((path) => ({ path })), [], opts.site, versions);
      this.web.gitFiles = null; // never part of a shared project
      const names = new Map([...this.tree.paths()].map(([ch, p]) => [p, ch]));
      for (const [path, f] of [...this.web.files]) {
        const ch = names.get(path);
        const bin = ch && this.tree.files.get(ch).bin;
        if (ch && (bin ? f.bytes && checksums.get(f.bytes) === bin.sha : typeof f.text === "string")) this.shown.set(ch, { path, name: path, bytes: f.bytes });
        else if (tree) this.web.files.delete(path);
        else if (typeof f.text !== "string") (this.older ||= new Set()).add(path); // an older version shared it: no list of files
      }
      this.settle();
    } else {
      this.tree = FileTree.from([], [], opts.site, versions);
      this.#start();
    }
    for (const c of this.files.values()) c.site = opts.site;
    this.offs.push(
      this.web.on("text", ({ path, origin }) => {
        if (this.applying || origin === "collab") return;
        this.dirty.add(path);
        this.schedule();
      }),
      this.web.on("tree", (ev) => {
        if (this.applying) return;
        if (ev.kind === "rename") this.#renamed(ev.pairs);
        this.scanDue = true;
        if (ev.by !== "disk") this.dirsDue = true;
        this.schedule();
      }),
      this.web.on("load", () => {
        this.scanDue = true;
        this.schedule();
      }),
    );
  }

  // ------------------------------------------------------------------ what is shared

  #versions(ch) {
    const out = {};
    for (const it of this.files.get(ch)?.items || []) if (!(out[it.s] >= it.l)) out[it.s] = it.l;
    return out;
  }
  /** Why a file of this project stays on this computer, or "". */
  #reason(path, f, folds) {
    if (this.web.keptHere?.has(path)) return "kept";
    if (this.older?.has(path)) return "older";
    if (secret(path)) return "key";
    if (!shareable(path)) return "name";
    if (typeof f.text === "string" ? f.text.length > TEXT_LIMITS.docChars : (f.bytes?.length ?? f.size ?? 0) > FILE_LIMITS.fileBytes) return "size";
    if (folds.has(foldPath(path))) return "twin";
    if (this.tree.count() >= FILE_LIMITS.files) return "many";
    if (this.#total() + (f.bytes?.length ?? f.text?.length ?? f.size ?? 0) > FILE_LIMITS.totalBytes) return "total";
    return "";
  }
  #total() {
    let n = this.tree.totalBytes();
    for (const c of this.files.values()) n += c.items.length;
    return n;
  }
  #byPath() {
    return new Map([...this.shown].map(([ch, x]) => [x.path, ch]));
  }

  /** The first state of a project that is shared: everything has clock 0, so every member starts from the same. */
  #start() {
    const list = [];
    const folds = new Set();
    let bytes = 0;
    for (const [path, f] of this.web.files) {
      const n = f.bytes?.length ?? f.text?.length ?? 0;
      const why = this.#reason(path, f, folds) || (list.length >= FILE_LIMITS.files ? "many" : bytes + n > FILE_LIMITS.totalBytes ? "total" : "");
      if (why) {
        this.web.stays.set(path, why);
        continue;
      }
      const sha = f.bytes && checksums.get(f.bytes);
      if (typeof f.text !== "string" && !sha) {
        this.scanDue = true; // not read yet: it follows as a new file
        continue;
      }
      folds.add(foldPath(path));
      bytes += n;
      list.push({ path, ...(sha ? { bin: { mime: f.mime || "", size: n, sha } } : {}) });
      if (sha) this.blobs.set(sha, f.bytes);
      else this.files.set(path, TextCRDT.fromText(f.text, this.site));
      this.shown.set(path, { path, name: path, bytes: f.bytes });
    }
    this.tree = FileTree.from(list, [...(this.web.extraFolders || [])].filter(shareable), this.site, (ch) => this.#versions(ch));
    if (this.scanDue) this.schedule();
  }

  sharedWeb(whole = false) {
    const { web } = this;
    const out = new WebProject({ settings: { ...web.settings, openFiles: [], activeFile: null, disk: undefined } });
    const left = [];
    let n = 0;
    for (const [ch, name] of this.tree.paths()) {
      const e = this.tree.files.get(ch);
      if (!e.bin) out.files.set(name, { path: name, mime: mimeOf(name), text: this.files.get(ch)?.text() ?? "" });
      else {
        const bytes = this.blobs.get(e.bin.sha);
        if (!bytes || (!whole && n + bytes.length > INLINE_BYTES)) left.push(ch);
        else out.files.set(name, { path: name, mime: mimeOf(name), bytes }), (n += bytes.length);
      }
      if (this.shown.get(ch)?.path === web.entry) out.entry = name;
    }
    return { web: out, left };
  }

  // ------------------------------------------------------------------ my changes

  /** A rename keeps the channel, so what others write meanwhile reaches the file under its new name. */
  #renamed(pairs) {
    const by = this.#byPath();
    for (const [from, to] of pairs) {
      const ch = by.get(from);
      if (this.dirty.delete(from)) this.dirty.add(to);
      if (!ch) continue;
      const x = this.shown.get(ch);
      if (!this.canEdit) {
        x.path = to;
        x.name = null; // #project puts it back
      } else if (shareable(to)) {
        x.path = x.name = to;
        this.moved.push(this.tree.move(ch, to));
      } // else: for the others it is gone, and it stays here
    }
  }

  /** Compares the project with what the room has: new, deleted and replaced files, empty folders. */
  #scan(texts) {
    this.scanDue = false;
    const { web } = this;
    const may = this.canEdit;
    const ops = this.moved.splice(0);
    const push = [];
    const stays = new Map();
    let undo = false;
    for (const [ch, x] of [...this.shown]) {
      const f = web.get(x.path);
      const e = this.tree.files.get(ch);
      if (f && (e.bin ? f.text === undefined : f.bytes === undefined)) continue;
      this.shown.delete(ch); // deleted, or a text that became binary: the new one is another file
      if (may) ops.push(this.tree.del(ch));
      else undo = true;
    }
    const by = this.#byPath();
    const folds = new Set([...this.shown.values()].map((x) => foldPath(x.path)));
    const unread = [];
    const unhashed = [];
    for (const [path, f] of [...web.files]) {
      const ch = by.get(path);
      if (ch) {
        const { bin } = this.tree.files.get(ch);
        const x = this.shown.get(ch);
        if (!bin || !f.bytes || x.bytes === f.bytes) continue;
        const sha = checksums.get(f.bytes);
        if (!sha) unhashed.push(f.bytes);
        else if (sha === bin.sha) this.blobs.set(sha, (x.bytes = f.bytes));
        else if (!may) undo = true;
        else if (f.bytes.length > FILE_LIMITS.fileBytes || this.#total() + f.bytes.length - bin.size > FILE_LIMITS.totalBytes) stays.set(path, "size");
        else {
          x.bytes = f.bytes;
          ops.push(this.tree.bin(x.name, { mime: f.mime, size: f.bytes.length, sha }, ch));
          push.push([sha, f.bytes]);
        }
        continue;
      }
      const why = this.#reason(path, f, folds) || (may ? "" : "role");
      if (why) stays.set(path, why);
      else if (f.text === undefined && f.bytes === undefined) f.failed ? stays.set(path, "size") : unread.push(path);
      else if (typeof f.text === "string") {
        const op = this.tree.add(path);
        ops.push(op);
        this.files.set(op.f, new TextCRDT(this.site));
        this.shown.set(op.f, { path, name: path });
        folds.add(foldPath(path));
        texts.add(path);
      } else {
        const sha = checksums.get(f.bytes);
        if (!sha) {
          unhashed.push(f.bytes);
          continue;
        }
        const op = this.tree.bin(path, { mime: f.mime, size: f.bytes.length, sha });
        ops.push(op);
        this.shown.set(op.f, { path, name: path, bytes: f.bytes });
        folds.add(foldPath(path));
        push.push([sha, f.bytes]);
      }
    }
    if (this.dirsDue && may) {
      this.dirsDue = false;
      const now = new Set([...(web.extraFolders || [])].filter(shareable));
      for (const d of now) if (!this.tree.dirs.get(d)?.v) ops.push(this.tree.dir(d, true));
      for (const [d, x] of this.tree.dirs) if (x.v && !now.has(d)) ops.push(this.tree.dir(d, false));
    }
    if (unread.length) web.load(unread);
    if (unhashed.length) {
      Promise.all(unhashed.map(checksum)).then(() => {
        this.scanDue = true;
        this.schedule();
      });
    }
    this.#setStays(stays);
    if (ops.length) this.send({ doc: this.doc.id, kind: "text" }, ops);
    for (const [sha, bytes] of push) {
      this.blobs.set(sha, bytes);
      this.#pushBlob(sha);
    }
    if (undo) {
      this.denied();
      this.settle();
    }
  }
  #setStays(next) {
    const old = this.web.stays;
    if (next.size === old.size && [...next].every(([p, w]) => old.get(p) === w)) return;
    this.web.stays = next;
    this.web.emit("stays");
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.stale) return;
    const texts = new Set(this.dirty);
    this.dirty.clear();
    if (this.scanDue || this.moved.length) this.#scan(texts);
    if (!texts.size) return;
    const by = this.#byPath();
    for (const path of texts) {
      const ch = by.get(path);
      const cur = this.web.isText(path) ? this.web.text(path) : null;
      if (!ch || typeof cur !== "string") continue;
      if (cur.length > TEXT_LIMITS.docChars) {
        this.#setStays(new Map(this.web.stays).set(path, "size"));
        continue;
      }
      const crdt = this.files.get(ch) || this.files.set(ch, new TextCRDT(this.site)).get(ch);
      const d = textDiff(crdt.text(), cur);
      if (!d) continue;
      if (!this.canEdit) {
        this.denied();
        this.#write(ch, [{ from: d.from, to: d.from + d.insert.length, insert: crdt.text().slice(d.from, d.to) }], null);
        continue;
      }
      const ops = [];
      if (d.to > d.from) ops.push(crdt.remove(d.from, d.to - d.from));
      for (let i = 0; i < d.insert.length; i += TEXT_LIMITS.insertChars) ops.push(crdt.insert(d.from + i, d.insert.slice(i, i + TEXT_LIMITS.insertChars)));
      this.send({ doc: this.doc.id, kind: "text", path: ch }, ops.filter(Boolean));
    }
  }

  // ------------------------------------------------------------------ binary files

  #collectBlobs(web) {
    for (const f of web.files.values()) if (f.bytes && checksums.has(f.bytes)) this.blobs.set(checksums.get(f.bytes), f.bytes);
  }
  #out = Promise.resolve();
  /** `to`: one member who asked; else everybody who understands it. One file at a time. */
  #pushBlob(sha, to) {
    this.#out = this.#out.then(async () => {
      const s = this.session;
      const bytes = this.blobs.get(sha);
      if (s?.state !== "open" || !bytes) return;
      const people = s.members;
      const old = people.filter((m) => !this.mgr.knowsFiles(m.id));
      const send = (id) => s.sendFile(bytes, { name: `${sha}.zip`, purpose: "live", doc: this.doc.id, ...(id ? { to: id } : {}) }); // the name only passes the list of types; nothing is unpacked
      if (to) await send(to);
      else if (!old.length) people.length && (await send());
      else for (const m of people) if (!old.includes(m)) await send(m.id);
    }).catch((e) => log.warn("collab", `A file was not sent: ${e.message}`));
    return this.#out;
  }
  pushLeft(left, to) {
    for (const ch of left) this.#pushBlob(this.tree.files.get(ch).bin.sha, to);
  }
  sendAgain() {
    super.sendAgain();
    if (this.canEdit) for (const sha of new Set(this.sent.filter((e) => e.op.o === "bin").map((e) => e.op.sha))) this.#pushBlob(sha);
  }

  missingAssets() {
    const out = [];
    for (const [ch, e] of this.tree.files) if (e.bin && !this.blobs.has(e.bin.sha) && this.tree.isLive(ch)) out.push(ch);
    return out;
  }
  async takeAssets(doc) {
    await learnFiles(doc.web);
    const wanted = new Set(this.missingAssets().map((ch) => this.tree.files.get(ch).bin.sha));
    for (const f of doc.web.files.values()) if (f.bytes && wanted.has(checksums.get(f.bytes))) this.blobs.set(checksums.get(f.bytes), f.bytes);
    this.#project(null);
  }
  async takeBlob(from, bytes, sha) {
    if ((await checksum(bytes)) !== sha) return;
    const wanted = this.missingAssets().find((ch) => this.tree.files.get(ch).bin.sha === sha);
    if (!wanted) {
      // it can be faster than the message that names it; two at most wait for theirs
      this.early = [...(this.early || []).slice(-1), [sha, bytes]];
      return;
    }
    if (this.tree.files.get(wanted).bin.size !== bytes.length) return;
    this.blobs.set(sha, bytes);
    this.#project(from);
  }
  /** Bytes that do not come by themselves are asked for (live.js ▸ needAssets). */
  #expect(from) {
    const missing = this.missingAssets();
    if (!missing.length || this.expecting) return;
    const bytes = missing.reduce((n, ch) => n + this.tree.files.get(ch).bin.size, 0);
    this.expecting = setTimeout(() => {
      this.expecting = null;
      const now = this.missingAssets();
      if (!now.length) return;
      if (now.length < missing.length) return this.#expect(from); // they are coming
      this.mgr.needAssets(this.doc.id, from);
    }, BLOB_WAIT_MS + bytes / 1000);
  }

  // ------------------------------------------------------------------ changes of others

  /** False: this member is stopped, and the message is kept or counted as lost. */
  #admit(sender, msg) {
    const now = Date.now();
    const b = this.budget.get(sender) || { ...BURST, at: now };
    for (const k of ["ops", "bytes"]) b[k] = Math.min(BURST[k], b[k] + ((now - b.at) / 1000) * REFILL[k]);
    b.at = now;
    this.budget.set(sender, b);
    const chars = JSON.stringify(msg.ops).length;
    const held = this.halted.get(sender);
    if (!held) {
      b.ops -= msg.path ? 1 : msg.ops.length;
      let grow = 0;
      for (const op of msg.ops) if (Number.isInteger(op?.size)) grow += Math.max(0, op.size);
      b.bytes -= grow + chars;
      const full = this.#total() + grow + chars > FILE_LIMITS.totalBytes * 1.05;
      if (b.ops >= 0 && b.bytes >= 0 && !full) return true;
      this.#halt(sender, full);
    }
    const h = this.halted.get(sender);
    if (h.chars + chars > HELD_CHARS) h.lost = true;
    else h.list.push(msg), (h.chars += chars);
    return false;
  }
  #halt(sender, full) {
    this.halted.set(sender, { list: [], chars: 0, lost: false });
    const who = this.mgr.name(sender);
    const text = full
      ? t("The project has reached {n} MB. Further changes of {who} wait.", { n: FILE_LIMITS.totalBytes / 1048576, who })
      : t("{who} sends an unusual number of changes. They wait, so that they do not fill this computer.", { who });
    this.app.toast(text, "warning", 60_000, { label: t("Continue"), run: () => this.goOn(sender) });
  }
  /** The person lets a stopped member continue. */
  goOn(sender) {
    const h = this.halted.get(sender);
    if (!h) return;
    this.halted.delete(sender);
    this.budget.delete(sender);
    if (h.lost) return this.mgr.fetchAgain(this.doc.id); // too much was left out: the current state instead
    h.list.forEach((msg) => this.receive(sender, msg));
  }

  receive(sender, msg) {
    if (msg.kind !== "text" || this.dropWhilePaused(msg)) return;
    if (sender !== this.site && !this.#admit(sender, msg)) return;
    this.flush(); // mine first
    try {
      if (msg.path) this.#receiveText(sender, msg);
      else this.#receiveFiles(sender, msg);
    } catch (e) {
      log.warn("collab", `Rejected a live edit: ${e.message}`);
    }
  }
  #receiveFiles(sender, msg) {
    const ops = msg.ops.map(validateFileOp);
    let changed = false;
    for (const op of ops) {
      const r = this.tree.apply(op, sender);
      changed ||= !!r;
      if (r?.kind === "bin") for (const [sha, bytes] of this.early || []) if (sha === op.sha && bytes.length === op.size) this.blobs.set(sha, bytes);
    }
    if (!changed || this.stale) return;
    this.#project(sender);
    const mine = this.canEdit ? this.tree.renames(this.session.profile.nick) : [];
    if (mine.length) {
      this.send({ doc: this.doc.id, kind: "text" }, mine);
      this.#project(null);
    }
    this.#expect(sender);
  }
  #receiveText(sender, msg) {
    const ops = msg.ops.map(validateTextOp);
    const ch = msg.path;
    if (!this.tree.files.has(ch)) {
      validateFileOp({ o: "del", f: ch, seen: {}, c: 1 });
      if (!this.mgr.knowsFiles(sender) && shareable(ch)) this.tree.implicit(ch, sender);
    }
    let crdt = this.files.get(ch);
    if (!crdt) {
      if (this.files.size >= FILE_LIMITS.entries) throw new Error("too many files");
      this.files.set(ch, (crdt = new TextCRDT(this.site)));
    }
    const changes = [];
    for (const op of ops) {
      if (op.l > crdt.lamport + TEXT_JUMP) throw new Error("the counter is far ahead");
      if (op.t && crdt.items.length + op.t.length > TEXT_LIMITS.docChars * 4) throw new Error("the file is too long");
      changes.push(...crdt.apply(op, sender).changes);
    }
    if (this.stale) return;
    if (this.shown.has(ch) && this.tree.isLive(ch)) this.#write(ch, changes, sender);
    else if (this.tree.isLive(ch)) this.#project(sender);
    if (this.tree.contested(ch)) this.#ask(ch, sender);
  }

  /** I deleted a file while somebody wrote in it: it is back, and I decide. */
  async #ask(ch, sender) {
    const e = this.tree.files.get(ch);
    if (e.live.s !== this.site || this.asked.has(ch) || !this.canEdit) return;
    this.asked.add(ch);
    const ok = await this.mgr.confirm({ title: t("Delete anyway?"), message: t("{who} changed “{path}” while you deleted it. The file is kept until you decide.", { who: this.mgr.name(sender), path: e.name.v }), ok: t("Delete anyway"), cancel: t("Keep the file"), danger: true });
    this.asked.delete(ch);
    if (!this.session || !this.tree.contested(ch)) return;
    this.flush();
    this.send({ doc: this.doc.id, kind: "text" }, [ok ? this.tree.del(ch) : this.tree.revive(ch)]);
    this.#project(null);
  }

  /** Carries out in the project what the room has: files that are new, renamed, deleted or replaced. */
  #project(sender) {
    const { web } = this;
    const who = sender && sender !== this.site ? this.mgr.name(sender) : t("Someone");
    const want = this.tree.paths();
    const before = web.rev;
    this.#guard(() => {
      const work = () => {
        const attempt = (fn) => {
          try {
            fn();
            return true;
          } catch (e) {
            log.warn("collab", `A shared file could not be changed here: ${e.message}`);
            return false;
          }
        };
        for (const [ch, x] of [...this.shown]) {
          if (want.has(ch)) continue;
          this.shown.delete(ch);
          if (web.has(x.path)) attempt(() => web.remove(x.path));
        }
        const taken = (fold) => [...web.files.keys()].some((p) => foldPath(p) === fold || foldPath(p).startsWith(`${fold}/`));
        const place = (path, own) => (taken(foldPath(path)) && foldPath(own || "") !== foldPath(path) ? freePath(path, taken, "2") : path);
        const moves = [...this.shown].filter(([ch, x]) => want.get(ch) !== x.name).map(([ch, x]) => ({ x, to: want.get(ch) }));
        // names that others of these still have become free first
        for (const m of moves) {
          if (!moves.some((o) => o !== m && foldPath(o.x.path) === foldPath(m.to))) continue;
          const aside = freePath(m.x.path, taken, "moving");
          if (attempt(() => web.rename(m.x.path, aside))) m.x.path = aside;
        }
        for (const { x, to } of moves) {
          const path = place(to, x.path);
          if (attempt(() => web.rename(x.path, path))) x.path = path;
          x.name = to;
        }
        for (const [ch, name] of want) {
          const { bin } = this.tree.files.get(ch);
          const bytes = bin && this.blobs.get(bin.sha);
          if (bin && !bytes) continue;
          const x = this.shown.get(ch);
          if (x) {
            if (bin && x.bytes !== bytes && web.get(x.path)?.bytes === x.bytes) // else mine is newer and on its way
              attempt(() => (web.put(x.path, bytes), (x.bytes = bytes)));
            continue;
          }
          const path = place(name);
          attempt(() => {
            const text = this.files.get(ch)?.text() ?? "";
            const f = web.create(path, bin ? bytes : text, { by: "collab" });
            // the room says whether it is text, not the ending of the name
            if (bin && f.text !== undefined) delete f.text, delete f.base, delete f.enc, (f.bytes = bytes);
            else if (!bin && f.text === undefined) delete f.bytes, (f.text = text);
            this.shown.set(ch, { path, name, bytes });
          });
        }
        for (const [d, x] of this.tree.dirs) {
          if (x.v && !web.extraFolders?.has(d) && !web.has(d) && !web.paths.some((p) => p.startsWith(`${d}/`))) attempt(() => web.addFolder(d));
          else if (!x.v && web.extraFolders?.has(d) && !web.paths.some((p) => p.startsWith(`${d}/`))) attempt(() => web.remove(d));
        }
      };
      if (web.disk) web.hold(who, work);
      else work();
    }, sender !== null);
    if (web.rev !== before) this.#changed();
    const live = new Set([...this.tree.files].filter(([ch, e]) => e.bin && this.tree.isLive(ch)).map(([, e]) => e.bin.sha));
    for (const sha of this.blobs.keys()) if (!live.has(sha)) this.blobs.delete(sha);
    if (sender) for (const ch of this.shown.keys()) if (this.tree.contested(ch)) this.#ask(ch, sender);
  }
  #guard(fn, fromRoom) {
    // the room does not say whether a person or their AI agent wrote it. Once: what the person allows then stays allowed.
    if (fromRoom && !this.web.settings.agentChanged) markByAgent(this.web);
    const was = this.applying;
    this.applying = true;
    try {
      fn();
    } finally {
      this.applying = was;
    }
  }
  #changed() {
    this.doc.saved = false;
    this.app.emit("docchange", { remote: true });
  }

  /** Writes changes into a file and the editor without adding them to the editor's undo history. */
  #write(ch, changes, sender, names = sender && sender !== this.site ? [this.mgr.name(sender)] : []) {
    const { path } = this.shown.get(ch);
    if (!changes.length || !this.web.isText(path)) return;
    this.#guard(() => {
      if (names.length) this.web.byGuest?.(path, ...names);
      const ed = this.app.codeUI?.doc === this.doc ? this.app.codeUI.editors : null;
      if (!(ed?.applyRemote && ed.applyRemote(path, changes))) this.web.setText(path, this.files.get(ch).text(), "collab", "collab");
    }, !!names.length);
    this.#changed();
  }

  // ------------------------------------------------------------------ states and reconnecting

  places() {
    const out = new Map();
    for (const [ch, e] of this.tree.files) {
      if (!e.name) continue;
      const fields = [["#live", this.tree.isLive(ch) ? "1" : "0"], ["name", JSON.stringify(e.name.v)]];
      fields.push(e.bin ? ["file", JSON.stringify(e.bin.sha)] : ["text", JSON.stringify(this.files.get(ch)?.text() ?? "")]);
      out.set(ch, new Map(fields));
    }
    return out;
  }
  /** Files where both replaced the same line: both texts are in the file now. */
  mixed({ base, mine }, theirs) {
    const text = (m, ch) => JSON.parse(m.get(ch)?.get("text") ?? "null");
    return [...mine.keys()].filter((ch) => {
      const [b, m, th] = [base, mine, theirs].map((x) => text(x, ch));
      return b !== null && m !== null && th !== null && sameLines(b, m, th);
    });
  }
  nameOf(ch) {
    return this.shown.get(ch)?.path || this.tree.files.get(ch)?.name?.v || ch;
  }
  placeOf(base, op) {
    return base.path ?? op.f ?? op.p;
  }

  counters(state) {
    return [[state?.tree?.c ?? 0, this.tree.clock]];
  }
  stateJSON() {
    const files = {};
    for (const [ch, c] of this.files) files[ch] = c.toJSON();
    return { files, tree: this.tree.toJSON() };
  }

  /** The state of the others. The project follows with settle(), after my own edits were put on top. */
  replaceState(fresh, state) {
    const files = new Map(Object.entries(state.files || {}).map(([ch, st]) => [ch, TextCRDT.fromJSON(st, this.site)]));
    // an older version sends no list of files: ours stays
    const tree = state.tree ? FileTree.fromJSON(state.tree, this.site, (ch) => this.#versions(ch)) : this.tree;
    this.#collectBlobs(this.web);
    if (fresh?.web) this.#collectBlobs(fresh.web);
    if (!state.tree) for (const [ch, c] of this.files) if (!files.has(ch)) files.set(ch, c);
    this.files = files;
    this.tree = tree;
    this.stale = true;
    this.dropped = 0;
    this.halted.clear();
    this.#guard(() => {}, true);
    this.mgr.changed();
  }
  /**
   * Who wrote what a state brings: always at least one name, so it waits for the person like every change of others. The
   * member who sent the state says who wrote what, so a name here is a hint and no proof.
   */
  #authors(ch, { from, insert }) {
    const ids = new Set();
    let at = 0;
    for (const it of this.files.get(ch).items) {
      if (it.del) continue;
      if (at >= from && at < from + insert.length) ids.add(it.s);
      at += it.ch.length;
    }
    ids.delete(this.site);
    return ids.size ? [...new Set([...ids].map((s) => this.mgr.name(s)))] : [t("Someone")];
  }
  settle() {
    this.stale = false;
    this.#project(null);
    for (const [ch, { path }] of this.shown) {
      const text = this.files.get(ch)?.text();
      if (text === undefined || !this.web.isText(path)) continue;
      const d = textDiff(this.web.text(path), text);
      if (d) this.#write(ch, [d], "", this.#authors(ch, d));
    }
    this.#expect(null);
    this.scanDue = true; // files that are only here
    this.schedule();
  }

  detach() {
    super.detach();
    clearTimeout(this.expecting);
    this.web.stays = new Map();
    this.web.roomNote = "";
    this.web.emit("stays");
  }
}
