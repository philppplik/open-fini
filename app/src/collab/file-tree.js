// The files of a shared Code project: which exist, what they are called, which are binary (docs/collaboration.md ▸ Files
// of a Code project). Pure; the text inside a file is collab/text-crdt.js. Tests: tests/collab/file-tree.test.js.
//
// A file keeps one CHANNEL for its whole life: the path it was made with (or that path with a mark when it was used
// before). Text edits name the channel, so they reach a file that somebody renamed meanwhile. Name, existence and binary
// content are registers of their own; of two writes the later one wins (clock, then member id).
//
// Ops (inside `op` messages of kind "text" without a path, which older versions accept and ignore; `c` = clock, the
// member id is the authenticated sender and never part of an op):
//   { o:"add", f, p, c }                       a file exists and is called p          { o:"mv", f, p, c }   another name
//   { o:"bin", f, p, mime, size, sha, c }      a binary file; its bytes travel as a file transfer
//   { o:"del", f, seen, c }                    seen = { member id: clock of their last text edit the sender knew }
//   { o:"dir", p, on, c }                      an empty folder
// A folder that moves or goes is one op per file the sender knew: a file somebody adds there at the same moment is in none
// of them and stays. A deletion holds only while it knows every edit of the file: with one it did not see, the file is there
// again on every side, whatever the order (`contested`: its author is asked; `revive` keeps the file, `del` deletes again).
//
//   new FileTree(site, versions)   versions(ch) → { member id: clock of their last text edit }
//   .add .bin .move .del .dir .revive → op    .apply(op, sender) → { ch, kind } | null   throws when invalid
//   .paths() → Map(channel → path shown)      two files that one system takes for the same get different names
//   .renames(nick) → ops                      makes such a name permanent, for files of this member
//   .implicit(ch, sender)                     a file of an older version, which sends the text only
//   .channelFor(path)  .contested(ch)  .toJSON()  static fromJSON(json, site, versions)
import { checkShared, foldPath, freePath } from "./shared-path.js";

export const FILE_LIMITS = Object.freeze({ files: 2000, entries: 10_000, fileBytes: 25 * 1024 * 1024, totalBytes: 200 * 1024 * 1024, jump: 100_000, clock: 2 ** 48, seen: 256 });

const FIELDS = { add: ["f", "p"], mv: ["f", "p"], bin: ["f", "p", "mime", "size", "sha"], del: ["f", "seen"], dir: ["p", "on"] };
const SITE = /^[A-Za-z0-9_-]{1,64}$/;
const later = (a, b) => !b || a.c > b.c || (a.c === b.c && a.s > b.s);
const fail = (m) => {
  throw new Error(m);
};
const clockOk = (c) => Number.isInteger(c) && c >= 1 && c <= FILE_LIMITS.clock;
function checkSeen(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail("the known edits are invalid");
  const list = Object.entries(v);
  if (list.length > FILE_LIMITS.seen || list.some(([s, n]) => (s !== "" && !SITE.test(s)) || !Number.isInteger(n) || n < 0 || n > FILE_LIMITS.clock)) fail("the known edits are invalid");
  return Object.fromEntries(list);
}

/** A cleaned op from a member, or throws. */
export function validateFileOp(op) {
  const fields = op && typeof op === "object" && !Array.isArray(op) && Object.hasOwn(FIELDS, op.o) && FIELDS[op.o];
  if (!fields) fail("unknown file op");
  for (const k of Object.keys(op)) if (k !== "o" && k !== "c" && !fields.includes(k)) fail(`file op field ${k} is not allowed`);
  if (!clockOk(op.c)) fail("the clock is invalid");
  const out = { o: op.o, c: op.c };
  if (fields.includes("f")) {
    if (typeof op.f !== "string") fail("the channel is invalid");
    const mark = op.f.match(/^(.*)~(\d{1,15}\.[A-Za-z0-9_-]{1,64})$/s);
    out.f = mark ? `${checkShared(mark[1])}~${mark[2]}` : checkShared(op.f);
    if (out.f !== op.f) fail("the channel is invalid");
  }
  if (fields.includes("p")) out.p = checkShared(op.p);
  if (op.o === "dir") out.on = typeof op.on === "boolean" ? op.on : fail("the folder state is invalid");
  if (op.o === "del") out.seen = checkSeen(op.seen);
  if (op.o === "bin") {
    if (!Number.isInteger(op.size) || op.size < 0 || op.size > FILE_LIMITS.fileBytes) fail("the file is too large");
    if (typeof op.sha !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(op.sha)) fail("the checksum is invalid");
    if (typeof op.mime !== "string" || op.mime.length > 100) fail("the type is invalid");
    Object.assign(out, { mime: op.mime, size: op.size, sha: op.sha }); // mime: a hint only, the type follows from the name
  }
  return out;
}

export class FileTree {
  constructor(site, versions = () => ({})) {
    this.site = String(site || "");
    this.versions = versions;
    this.clock = 0;
    this.files = new Map(); // channel → { ch, name: {v,c,s}, live: {v,c,s,seen}, bin: {mime,size,sha,c,s} | null }
    this.dirs = new Map(); // path → { v, c, s }
  }

  /** The state of a project that is shared for the first time: [{ path, bin? }], and its empty folders. */
  static from(list, dirs, site, versions) {
    const t = new FileTree(site, versions);
    for (const { path, bin } of list) t.files.set(path, { ch: path, name: { v: path, c: 0, s: "" }, live: { v: true, c: 0, s: "" }, bin: bin ? { ...bin, c: 0, s: "" } : null });
    for (const d of dirs) t.dirs.set(d, { v: true, c: 0, s: "" });
    return t;
  }

  #own(op) {
    const out = { ...op, c: ++this.clock };
    this.#write(out, this.site);
    return out;
  }
  /** A new file. A path that had a file before gets a channel of its own, so late edits of the old file stay away. */
  add(path) {
    return this.#own({ o: "add", f: this.files.has(path) ? this.#mark(path) : path, p: path });
  }
  /** `ch`: new content of a binary file that exists. */
  bin(path, { mime, size, sha }, ch) {
    return this.#own({ o: "bin", f: ch ?? this.#mark(path), p: path, mime: String(mime || "").slice(0, 100), size, sha });
  }
  move(ch, path) {
    return this.#own({ o: "mv", f: ch, p: path });
  }
  del(ch) {
    return this.#own({ o: "del", f: ch, seen: this.#newest(ch) });
  }
  #newest(ch) {
    const bin = this.files.get(ch)?.bin;
    return bin ? { [bin.s]: bin.c } : { ...this.versions(ch) };
  }
  implicit(ch, sender) {
    const path = checkShared(ch);
    if (!this.files.has(ch) && this.count() < FILE_LIMITS.files) this.files.set(ch, { ch, name: { v: path, c: 0, s: sender }, live: { v: true, c: 0, s: sender }, bin: null });
  }
  dir(path, on) {
    return this.#own({ o: "dir", p: path, on });
  }
  revive(ch) {
    const e = this.files.get(ch);
    return e.bin ? this.#own({ o: "bin", f: ch, p: e.name.v, mime: e.bin.mime, size: e.bin.size, sha: e.bin.sha }) : this.#own({ o: "add", f: ch, p: e.name.v });
  }
  #mark(path) {
    return `${path}~${this.clock + 1}.${this.site}`;
  }

  /** Applies a validated op of `sender`. Null when it was known or older than what is there. */
  apply(op, sender) {
    // a counter far ahead of ours would win for good; honest members never jump, because every op they see moves theirs
    if (op.c > this.clock + FILE_LIMITS.jump) fail("the clock is far ahead");
    if (op.f && !this.files.has(op.f)) {
      if (this.files.size >= FILE_LIMITS.entries) fail("too many files");
      if ((op.o === "add" || op.o === "bin") && this.count() >= FILE_LIMITS.files) fail("too many files");
    }
    if (op.o === "dir" && !this.dirs.has(op.p) && this.dirs.size >= FILE_LIMITS.entries) fail("too many folders");
    this.clock = Math.max(this.clock, op.c);
    return this.#write(op, sender);
  }

  #write(op, s) {
    const at = { c: op.c, s };
    if (op.o === "dir") {
      if (!later(at, this.dirs.get(op.p))) return null;
      this.dirs.set(op.p, { v: op.on, ...at });
      return { kind: "dir", path: op.p, on: op.on };
    }
    let e = this.files.get(op.f);
    // a rename or deletion can arrive before the file itself
    if (!e) this.files.set(op.f, (e = { ch: op.f, name: null, live: null, bin: null }));
    let changed = false;
    if (op.p && later(at, e.name)) (e.name = { v: op.p, ...at }), (changed = true);
    if (op.o === "bin" && later(at, e.bin)) (e.bin = { mime: op.mime, size: op.size, sha: op.sha, ...at }), (changed = true);
    if (op.o !== "mv" && later(at, e.live)) (e.live = { v: op.o !== "del", ...at, ...(op.seen ? { seen: op.seen } : {}) }), (changed = true);
    return changed ? { kind: op.o, ch: op.f } : null;
  }

  isLive(ch) {
    const e = this.files.get(ch);
    return !!e?.name && !!e.live && (e.live.v || this.contested(ch));
  }
  /** Deleted by somebody who did not know every edit. */
  contested(ch) {
    const e = this.files.get(ch);
    if (!e?.live || e.live.v) return false;
    const { seen } = e.live;
    return Object.entries(this.#newest(ch)).some(([s, c]) => c > (Object.hasOwn(seen, s) ? seen[s] : 0));
  }
  count() {
    let n = 0;
    for (const ch of this.files.keys()) if (this.isLive(ch)) n++;
    return n;
  }
  totalBytes() {
    let n = 0;
    for (const [ch, e] of this.files) if (e.bin && this.isLive(ch)) n += e.bin.size;
    return n;
  }

  /** Live files with the name each one has here. The earlier of two equal names keeps it. */
  #resolve() {
    const list = [...this.files.values()].filter((e) => this.isLive(e.ch)).sort((a, b) => a.name.c - b.name.c || (a.name.s < b.name.s ? -1 : a.name.s > b.name.s ? 1 : a.ch < b.ch ? -1 : 1));
    const folders = new Set();
    for (const e of list) {
      const parts = foldPath(e.name.v).split("/");
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
    }
    const used = new Set();
    const wanted = new Set(list.map((e) => foldPath(e.name.v)));
    const out = new Map();
    const moved = [];
    for (const e of list) {
      const key = foldPath(e.name.v);
      let path = e.name.v;
      if (used.has(key) || folders.has(key)) {
        path = freePath(path, (k) => used.has(k) || folders.has(k) || wanted.has(k), "2");
        moved.push(e);
      }
      used.add(foldPath(path));
      out.set(e.ch, path);
    }
    return { out, moved, taken: (k) => used.has(k) || folders.has(k) || wanted.has(k) };
  }
  paths() {
    return this.#resolve().out;
  }
  renames(nick) {
    const { moved, taken } = this.#resolve();
    return moved.filter((e) => e.name.s === this.site).map((e) => this.move(e.ch, freePath(e.name.v, taken, nick)));
  }
  channelFor(path) {
    for (const [ch, p] of this.paths()) if (p === path) return ch;
    return null;
  }

  toJSON() {
    const r = (x) => x && [x.v, x.c, x.s];
    return {
      v: 1,
      c: this.clock,
      f: [...this.files.values()].map((e) => [e.ch, r(e.name), e.live && [...r(e.live), ...(e.live.seen ? [e.live.seen] : [])], e.bin && [e.bin.mime, e.bin.size, e.bin.sha, e.bin.c, e.bin.s]]),
      d: [...this.dirs].map(([p, x]) => [p, ...r(x)]),
    };
  }
  /** From another member, so everything is checked like an op. */
  static fromJSON(json, site, versions) {
    const t = new FileTree(site, versions);
    if (json?.v !== 1 || !Array.isArray(json.f) || !Array.isArray(json.d) || json.f.length > FILE_LIMITS.entries || json.d.length > FILE_LIMITS.entries || !Number.isInteger(json.c) || json.c < 0 || json.c > FILE_LIMITS.clock) fail("the list of files is invalid");
    const stamp = (c, s) => (Number.isInteger(c) && c >= 0 && c <= json.c && typeof s === "string" && (s === "" || SITE.test(s)) ? { c, s } : fail("the list of files is invalid"));
    for (const [f, name, live, bin] of json.f) {
      const at = 1; // only the shape is checked here, the clocks below
      if (name) validateFileOp({ o: "add", f, p: name[0], c: at });
      else validateFileOp({ o: "del", f, seen: {}, c: at });
      if (bin) validateFileOp({ o: "bin", f, p: name ? name[0] : "x", mime: bin[0], size: bin[1], sha: bin[2], c: at });
      t.files.set(f, { ch: f, name: name ? { v: checkShared(name[0]), ...stamp(name[1], name[2]) } : null, live: live ? { v: live[0] === true, ...stamp(live[1], live[2]), ...(live[0] === true ? {} : { seen: checkSeen(live[3]) }) } : null, bin: bin ? { mime: bin[0], size: bin[1], sha: bin[2], ...stamp(bin[3], bin[4]) } : null });
    }
    for (const [p, v, c, s] of json.d) t.dirs.set(checkShared(p), { v: v === true, ...stamp(c, s) });
    if (t.count() > FILE_LIMITS.files) fail("too many files");
    t.clock = json.c;
    return t;
  }
}
