// What every Vibe run changed in the files of website projects, so "Undo this run" and restore_checkpoint cover code.
// Project files are not part of the document history (each file has its own editor history, which goes away with its
// tab), so this journal keeps the content a run found. See docs/adr/0008-vibe-hub.md. No DOM.
//
// Public API (one journal per hub: hub.files)
//   const end = journal.begin({ chat, run, task?, step?, undoes? })   // around one mutating tool call, under the hub's write lock; end()
//   journal.count(run, { task, doc })                 // files that still differ from what the run found
//   journal.docs(run, { task })                       // documents with journaled files of the run
//   journal.expired(run)                              // its content was dropped (memory limit)
//   journal.plan(run, { task })                       // { items, conflicts }: what an undo restores, what it must refuse
//   journal.undo(run, plan, { task })                 // applies plan.items, returns a redo record
//   journal.planRedo(rec) / journal.redo(rec)
//   journal.planStep(step, doc) / journal.undoStep(step, plan, tag)   // one step, also with later changes on top (checkpoints.js)
//   journal.checkpoint(doc) / journal.planRestore(cp, chat) / journal.restore(cp, plan)
//   journal.on("expired", runIds)
//
// Invariants
//   - A run is restorable as a whole or not at all: the limits drop complete runs, oldest first, never parts of one.
//   - A file is restored only when its content is one the run itself produced. Content from anybody else (the user,
//     another chat, a room member) is a conflict that names the file; it is never overwritten.
//   - The contents around single steps have a limit of their own; when it is reached, the oldest steps can no longer be
//     undone alone, but their runs still can.
//   - Edits by the user or a room member during a tool call (`by` on the project's events) are not the run's.
//   - Undo writes through the editor when the project is open there: it is one normal, undoable edit per file and syncs
//     in a live room like typing.
import { Emitter } from "../core/util.js";
import { createdProjects } from "../core/web.js";
import { byAgent } from "../core/history.js";
import { personActing } from "../core/person.js";
import { contentRestored } from "../core/security.js";
import { t } from "../i18n/index.js";
import { CONFLICT, mergeText, without } from "./merge.js";

export const LIMIT_BYTES = 64 * 1024 * 1024;
export const LIMIT_STEP_BYTES = 32 * 1024 * 1024;
export const LIMIT_RUNS = 200;
const LIMIT_STEPS = 20000;

// ------------------------------------------------------------------ file states: { text, mime } | { bytes, mime } | null
const lf = (s) => (s.includes("\r") ? s.replace(/\r\n?/g, "\n") : s);
const stateOf = (web, path) => {
  const f = web.files.get(path);
  if (f && f.text === undefined && !f.bytes) return { unread: f.hash || f.stamp || "?", mime: f.mime }; // a folder on disk, not loaded
  return !f ? null : typeof f.text === "string" ? { text: f.text, mime: f.mime } : { bytes: f.bytes, mime: f.mime };
};
const sizeOf = (s) => (!s || s.unread ? 0 : s.bytes ? s.bytes.length : s.text.length * 2);

/** Same content? Line endings do not count: the editor keeps "\n" only. */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.unread || b.unread) return a.unread === b.unread;
  if (a.bytes || b.bytes) return !!a.bytes && !!b.bytes && (a.bytes === b.bytes || (a.bytes.length === b.bytes.length && a.bytes.every((x, i) => x === b.bytes[i])));
  return a.text === b.text || lf(a.text) === lf(b.text);
}

/** `theirs` applied to `ours`, for file states. */
function mergeState(base, ours, theirs) {
  if (same(ours, theirs) || same(base, theirs)) return ours;
  if (same(base, ours)) return theirs;
  if ([base, ours, theirs].some((s) => typeof s?.text !== "string")) throw CONFLICT;
  return { ...theirs, text: mergeText(base.text, ours.text, theirs.text) };
}

/** 53-bit content fingerprint (cyrb53) with the length; steps keep it instead of the content. */
function sig(s) {
  if (!s) return "-";
  if (s.unread) return `u${s.unread}`;
  const src = s.bytes || lf(s.text);
  const at = s.bytes ? (i) => src[i] : (i) => src.charCodeAt(i);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < src.length; i++) {
    const c = at(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${s.bytes ? "b" : "t"}${src.length}:${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`;
}

/** The smallest single replacement that turns `a` into `b`. */
function replacement(a, b) {
  let from = 0;
  const max = Math.min(a.length, b.length);
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let to = a.length;
  let end = b.length;
  while (to > from && end > from && a.charCodeAt(to - 1) === b.charCodeAt(end - 1)) {
    to--;
    end--;
  }
  return { from, to, insert: b.slice(from, end) };
}

const REASONS = {
  user: (p) => t("“{path}” was changed by you or someone else after this run.", p),
  other: (p) => t("Another chat changed “{path}” after this run. Undo that chat's run first.", p),
  newer: (p) => t("A newer run of this chat changed “{path}”. Undo it first.", p),
  task: (p) => t("Task “{task}” changed “{path}” after this task. Undo it first.", p),
  unread: (p) => t("The content of “{path}” was not loaded before this run changed it, so it cannot be restored here. A deleted file is in the trash of this computer.", p),
  blocked: (p) => t("“{path}” cannot be restored: another file or folder uses that name now.", p),
  closed: (p) => t("“{doc}” was closed. The changes of this run in it can no longer be undone.", p),
  expired: () => t("The file contents from before this run are no longer kept (too old, or more than {n} MB).", { n: Math.round(LIMIT_BYTES / 1048576) }),
};

export class FileJournal extends Emitter {
  constructor(app, { limitBytes = LIMIT_BYTES, limitRuns = LIMIT_RUNS, limitStepBytes = LIMIT_STEP_BYTES } = {}) {
    super();
    this.app = app;
    this.limitBytes = limitBytes;
    this.limitRuns = limitRuns;
    this.limitStepBytes = limitStepBytes;
    /** One entry per file and tool call, oldest first: { seq, doc, path, chat, run, task, before, after (fingerprints), content?, step?, undoes?, was?, now? } */
    this.steps = [];
    /** run id → { bytes, expired, entries: [{ doc, task, before, after }], renames: [{ doc, from, to }] } */
    this.runs = new Map();
    this.redos = []; // redo records that still hold content, oldest first
    this.bytes = 0;
    this.held = []; // steps that still have `was` and `now`, oldest first
    this.stepBytes = 0;
    this.seq = 0;
    this.quiet = false; // our own undo and redo writes are not edits of the call that may be running
  }

  // ------------------------------------------------------------ recording

  /** Watches every open project while one tool call runs. Returns the function that ends the recording. */
  begin(tag) {
    const known = new Set(this.app.docs || []);
    const watches = new Map();
    const watch = (doc) => {
      if (doc.web && !watches.has(doc)) watches.set(doc, this.#watch(doc, tag));
    };
    known.forEach(watch);
    const before = new Set(watches.keys());
    // projects that open during the call are watched from then on
    const off = this.app.on?.("docs", () => this.app.docs.forEach(watch));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      off?.();
      for (const doc of this.app.docs || []) watch(doc);
      for (const [doc, w] of watches) {
        // a project the call created (in a new document, or in one that had none) starts from nothing
        if (!before.has(doc) && (known.has(doc) || createdProjects.has(doc.web))) w.fromNothing();
        w.end();
      }
      this.#trim();
    };
  }

  #watch(doc, tag) {
    const { web } = doc;
    // the person types while an external agent works
    const byPerson = () => {
      if (!byAgent({ tag }) || !personActing()) return false;
      if (doc.history) doc.history.personSteps++;
      return true;
    };
    const shadow = new Map();
    for (const path of web.files.keys()) shadow.set(path, stateOf(web, path));
    let entry = web.entry;
    const pending = new Map();
    const flush = (path) => {
      const p = pending.get(path);
      pending.delete(path);
      if (p && !same(p.before, p.after)) this.#push(doc, path, tag, p.before, p.after);
    };
    const touch = (path, foreign) => {
      const prev = shadow.get(path) ?? null;
      const next = stateOf(web, path);
      if (next) shadow.set(path, next);
      else shadow.delete(path);
      if (foreign) flush(path); // what the run did so far ends here; its next edit starts from the other person's text
      else if (pending.has(path)) pending.get(path).after = next;
      else pending.set(path, { before: prev, after: next });
    };
    const offs = [
      // contents that arrive from the disk are what was there before, not a change
      web.on("load", ({ paths }) => {
        for (const p of paths) if (!pending.has(p)) shadow.set(p, stateOf(web, p));
      }),
      web.on("text", (e) => touch(e.path, this.quiet || !!e.by || byPerson())),
      web.on("tree", (e) => {
        const foreign = this.quiet || !!e.by || byPerson();
        for (const p of e.kind === "rename" ? e.pairs.flat() : e.paths || (e.kind === "entry" ? [] : [e.path])) touch(p, foreign);
        if (e.kind === "rename" && !foreign) for (const [from, to] of e.pairs) this.#run(tag.run).renames.push({ doc, from, to, step: tag.step });
      }),
    ];
    return {
      fromNothing() {
        pending.clear();
        for (const path of web.files.keys()) pending.set(path, { before: null, after: stateOf(web, path) });
        entry = web.entry;
      },
      end: () => {
        offs.forEach((f) => f());
        for (const path of [...pending.keys()]) flush(path);
        if (web.entry !== entry) this.#run(tag.run).entries.push({ doc, task: tag.task, step: tag.step, before: entry, after: web.entry });
      },
    };
  }

  #run(id) {
    if (!this.runs.has(id)) this.runs.set(id, { bytes: 0, expired: false, entries: [], renames: [] });
    return this.runs.get(id);
  }

  #push(doc, path, { chat, run, task, step: id, undoes }, before, after) {
    const r = this.#run(run);
    const step = { seq: ++this.seq, doc, path, chat, run, task, before: sig(before), after: sig(after), step: id, undoes, was: before, now: after };
    this.held.push(step);
    this.stepBytes += sizeOf(before) + sizeOf(after);
    // the content is needed once per file: where the run (or one of its tasks) first touched it
    if (!r.expired && !this.steps.some((s) => s.run === run && s.doc === doc && s.path === path && s.task === task)) {
      step.content = before;
      r.bytes += sizeOf(before);
      this.bytes += sizeOf(before);
    }
    this.steps.push(step);
  }

  #trim() {
    while (this.held.length && this.stepBytes > this.limitStepBytes) {
      const s = this.held.shift();
      this.stepBytes -= sizeOf(s.was) + sizeOf(s.now);
      delete s.was;
      delete s.now;
    }
    while (this.redos.length && this.bytes > this.limitBytes) this.dropRedo(this.redos[0]);
    const live = [...this.runs].filter(([, r]) => !r.expired);
    const gone = [];
    while (live.length && (this.bytes > this.limitBytes || live.length > this.limitRuns)) {
      const [id, r] = live.shift();
      for (const s of this.steps) if (s.run === id) delete s.content;
      this.bytes -= r.bytes;
      Object.assign(r, { bytes: 0, expired: true, entries: [], renames: [] });
      gone.push(id);
    }
    // fingerprints of old runs stay (they tell who changed a file), up to a limit
    if (this.steps.length > LIMIT_STEPS) {
      const cut = this.steps.splice(0, this.steps.length - LIMIT_STEPS);
      for (const s of cut) {
        const r = this.runs.get(s.run);
        if (!r || r.expired) continue;
        for (const x of this.steps) if (x.run === s.run) delete x.content;
        this.bytes -= r.bytes;
        Object.assign(r, { bytes: 0, expired: true, entries: [], renames: [] });
        gone.push(s.run);
      }
    }
    if (gone.length) this.emit("expired", gone);
  }

  // ------------------------------------------------------------ undo of a run or of one plan_work task

  expired(run) {
    return !!this.runs.get(run)?.expired;
  }

  /** The run's (or task's) steps per file: [{ doc, path, all (every step on that file), first }] */
  #touched(run, { task, doc } = {}) {
    const mine = (s) => s.run === run && (task === undefined || s.task === task);
    const out = new Map();
    for (const s of this.steps) {
      if (!mine(s) || (doc && s.doc !== doc)) continue;
      if (!out.has(s.doc)) out.set(s.doc, new Map());
      if (!out.get(s.doc).has(s.path)) out.get(s.doc).set(s.path, s);
    }
    return [...out].flatMap(([d, files]) => [...files].map(([path, first]) => ({ doc: d, path, first, steps: this.steps.filter((s) => s.doc === d && s.path === path && s.seq >= first.seq), mine })));
  }

  #isOpen(doc) {
    return !this.app.docs || this.app.docs.includes(doc);
  }

  count(run, o) {
    return this.#touched(run, o).filter((f) => sig(stateOf(f.doc.web, f.path)) !== f.first.before).length;
  }

  docs(run, o) {
    return [...new Set(this.#touched(run, o).map((f) => f.doc))];
  }

  plan(run, { task, doc } = {}) {
    const items = [];
    const conflicts = [];
    const refuse = (by, f, p = {}) => conflicts.push({ by, doc: f.doc, path: f.path, reason: REASONS[by]({ path: f.path, doc: f.doc.name, ...p }) });
    const closed = new Set();
    let expired = false;
    for (const f of this.#touched(run, { task, doc })) {
      if (!this.#isOpen(f.doc)) {
        if (!closed.has(f.doc)) conflicts.push({ by: "closed", doc: f.doc, reason: REASONS.closed({ doc: f.doc.name }) });
        closed.add(f.doc);
        continue;
      }
      const cur = stateOf(f.doc.web, f.path);
      const now = sig(cur);
      if (now === f.first.before) continue; // nothing left of the run here (undone by hand)
      if (this.expired(run)) {
        if (!expired) conflicts.push({ by: "expired", doc: f.doc, reason: REASONS.expired() });
        expired = true;
        continue;
      }
      const later = f.steps.find((s) => !f.mine(s));
      if (later) {
        if (later.run === run) refuse("task", f, { task: later.task || t("the main chat") });
        else refuse(later.chat === f.first.chat ? "newer" : "other", f);
        continue;
      }
      // every edit must start where the previous one ended, and the file must hold something the run wrote (its last
      // text, or an earlier one after Ctrl+Z); otherwise somebody else's text is in it
      const gap = f.steps.some((s, i) => i && s.before !== f.steps[i - 1].after);
      if (gap || !f.steps.some((s) => s.after === now)) refuse("user", f);
      else if (f.first.content?.unread) refuse("unread", f);
      else items.push({ doc: f.doc, path: f.path, cur, to: f.first.content ?? null });
    }
    return { items: this.#clear(items, conflicts), conflicts };
  }

  /** Moves files that cannot be created (a folder has the name, or a file is where its folder was) to the conflicts. */
  #clear(items, conflicts) {
    const out = items.filter((it) => {
      if (!it.to || it.cur) return true;
      const leaving = new Set(items.filter((x) => x.doc === it.doc && !x.to).map((x) => x.path));
      const hit = [...it.doc.web.files.keys()].some((p) => !leaving.has(p) && (p.startsWith(`${it.path}/`) || it.path.startsWith(`${p}/`)));
      if (hit) conflicts.push({ by: "blocked", doc: it.doc, path: it.path, reason: REASONS.blocked({ path: it.path }) });
      return !hit;
    });
    // a file that stays because of this may be in the way of others
    return out.length === items.length ? out : this.#clear(out, conflicts);
  }

  /** Restores the files of `plan`; the steps leave the journal and come back with redo(). */
  undo(run, plan, { task } = {}) {
    const r = this.#run(run);
    const has = (x) => plan.items.some((i) => i.doc === x.doc && i.path === x.path);
    const mine = (s) => s.run === run && (task === undefined || s.task === task);
    const entries = r.entries.filter((e) => (task === undefined || e.task === task) && plan.items.some((i) => i.doc === e.doc));
    const items = plan.items.map((i) => ({ ...i }));
    this.quiet = true;
    try {
      this.#write(items, r.renames, entries.map((e) => ({ doc: e.doc, from: e.after, to: e.before })).reverse());
    } finally {
      this.quiet = false;
    }
    const steps = this.steps.filter((s) => mine(s) && has(s));
    this.steps = this.steps.filter((s) => !steps.includes(s));
    r.entries = r.entries.filter((e) => !entries.includes(e));
    const held = steps.reduce((n, s) => n + sizeOf(s.content), 0);
    r.bytes -= held;
    const rec = { run, task, items, steps, entries, bytes: held + items.reduce((n, i) => n + sizeOf(i.cur), 0), expired: false };
    this.bytes += rec.bytes - held;
    this.redos.push(rec);
    this.#trim();
    return rec;
  }

  planRedo(rec) {
    const conflicts = [];
    if (rec.expired) return { items: [], conflicts: rec.items.length ? [{ by: "expired", doc: rec.items[0].doc, reason: REASONS.expired() }] : [] };
    const items = [];
    for (const i of rec.items) {
      if (!this.#isOpen(i.doc)) conflicts.push({ by: "closed", doc: i.doc, reason: REASONS.closed({ doc: i.doc.name }) });
      else if (!same(stateOf(i.doc.web, i.path), i.to)) conflicts.push({ by: "user", doc: i.doc, path: i.path, reason: t("“{path}” was changed after the undo.", { path: i.path }) });
      else items.push({ doc: i.doc, path: i.path, cur: i.to, to: i.cur });
    }
    return { items: this.#clear(items, conflicts), conflicts };
  }

  /** Puts an undone run back. Call only when planRedo(rec) has no conflicts. */
  redo(rec) {
    const r = this.#run(rec.run);
    const back = r.renames.map(({ doc, from, to }) => ({ doc, from: to, to: from })).reverse();
    this.quiet = true;
    try {
      this.#write(this.planRedo(rec).items, back, rec.entries.map((e) => ({ doc: e.doc, from: e.before, to: e.after })));
    } finally {
      this.quiet = false;
    }
    const held = rec.steps.reduce((n, s) => n + sizeOf(s.content), 0);
    for (const s of rec.steps) this.steps.push(Object.assign(s, { seq: ++this.seq }));
    r.entries.push(...rec.entries);
    r.bytes += held;
    this.bytes += held;
    this.dropRedo(rec);
    this.#trim();
  }

  /** Forgets the content of a redo record (a new run started, or memory is needed). */
  dropRedo(rec) {
    const i = this.redos.indexOf(rec);
    if (i < 0) return;
    this.redos.splice(i, 1);
    this.bytes -= rec.bytes;
    Object.assign(rec, { expired: true, bytes: 0, steps: [], items: rec.items.map(({ doc, path }) => ({ doc, path })) });
  }

  // ------------------------------------------------------------ undo of one step

  /** Documents with journaled files of a step. */
  stepDocs(step) {
    return [...new Set(this.steps.filter((s) => s.step === step).map((s) => s.doc))];
  }

  /**
   * What the files look like without this step, later changes kept. `blocked` names what is in the way:
   * { by: a journal step, or null for an edit of the person, path } | { lost: true, path } (contents no longer kept).
   */
  planStep(step, doc) {
    const items = [];
    const blocked = [];
    for (const path of new Set(this.steps.filter((s) => s.step === step && s.doc === doc).map((s) => s.path))) {
      const all = this.steps.filter((s) => s.doc === doc && s.path === path);
      const mine = all.filter((s) => s.step === step);
      const later = all.filter((s) => s.seq > mine[0].seq);
      if (mine.length > 1) {
        blocked.push({ by: null, path }); // somebody edited the file while the step was working on it
        continue;
      }
      if (mine[0].was === undefined || mine[0].was?.unread) {
        blocked.push({ lost: true, path });
        continue;
      }
      const cur = stateOf(doc.web, path);
      const r = without({ before: mine[0].was, after: mine[0].now }, later.map((s) => ({ id: s.step || `#${s.seq}`, undoes: s.undoes, before: s.was, after: s.now, step: s })), cur, mergeState, same);
      if ("by" in r) blocked.push({ by: r.by?.step || null, path });
      else if (!same(r.value, cur)) items.push({ doc, path, cur, to: r.value ?? null });
    }
    // a file that goes away again may be used by something a later step wrote
    const since = this.steps.find((s) => s.step === step)?.seq || 0;
    for (const { path } of items.filter((i) => !i.to)) {
      const name = path.split("/").pop();
      const user = this.steps.find((s) => s.doc === doc && s.seq > since && s.path !== path && s.step !== step && s.now?.text?.includes(name) && !s.was?.text?.includes(name) && stateOf(doc.web, s.path)?.text?.includes(name));
      if (user) blocked.push({ by: user, path });
    }
    const conflicts = [];
    const clear = this.#clear(items, conflicts);
    return { items: clear, blocked: [...blocked, ...conflicts.map((c) => ({ taken: true, path: c.path }))] };
  }

  /** Writes a plan of planStep. The writes are a step of their own (`tag`), so they can be taken back the same way. */
  undoStep(step, plan, tag) {
    const { doc } = plan.items[0];
    const runs = [...this.runs.values()];
    const renames = runs.flatMap((r) => r.renames).filter((x) => x.step === step && x.doc === doc);
    const entries = runs.flatMap((r) => r.entries).filter((x) => x.step === step && x.doc === doc);
    const end = this.begin(tag);
    try {
      this.#write(plan.items, renames, entries.map((e) => ({ doc, from: e.after, to: e.before })).reverse());
    } finally {
      end();
    }
  }

  // ------------------------------------------------------------ checkpoints

  /** The files of a project now (references, not copies: memory grows only with what changes later). */
  checkpoint(doc) {
    if (!doc.web) return null;
    return { doc, seq: this.seq, entry: doc.web.entry, files: new Map([...doc.web.files.keys()].map((p) => [p, stateOf(doc.web, p)])) };
  }

  /** A file of a checkpoint. When it was not loaded then, the first call that changed it since has its content. */
  #was(cp, path) {
    const was = cp.files.get(path) ?? null;
    if (!was?.unread) return was;
    const first = this.steps.find((s) => s.doc === cp.doc && s.path === path && s.seq > cp.seq);
    if (!first) return cp.doc.web ? stateOf(cp.doc.web, path) : null; // no run touched it: nothing to restore
    return first.content ?? was;
  }

  /** Changed files since `cp`: [{ path, kind: "added"|"removed"|"changed" }] */
  diff(cp) {
    const { web } = cp.doc;
    const paths = [...new Set([...cp.files.keys(), ...(web?.files.keys() || [])])].sort();
    return paths.flatMap((path) => {
      const was = this.#was(cp, path);
      const cur = web ? stateOf(web, path) : null;
      return same(was, cur) ? [] : [{ path, kind: !was ? "added" : !cur ? "removed" : "changed" }];
    });
  }

  /** What restoring `cp` for `chat` writes, and the files other people changed since. */
  planRestore(cp, chat) {
    const items = [];
    const conflicts = [];
    for (const { path } of this.diff(cp)) {
      const { doc } = cp;
      const cur = stateOf(doc.web, path);
      const to = this.#was(cp, path);
      const steps = this.steps.filter((s) => s.doc === doc && s.path === path && s.seq > cp.seq);
      const other = steps.find((s) => s.chat !== chat);
      const chain = steps.every((s, i) => s.before === (i ? steps[i - 1].after : sig(to))) && steps.some((s) => s.after === sig(cur));
      if (other) conflicts.push({ by: "other", doc, path, reason: t("Another chat changed “{path}” after the checkpoint.", { path }) });
      else if (!chain) conflicts.push({ by: "user", doc, path, reason: t("“{path}” was changed by you or someone else after the checkpoint.", { path }) });
      else if (to?.unread) conflicts.push({ by: "unread", doc, path, reason: REASONS.unread({ path }) });
      else items.push({ doc, path, cur, to });
    }
    return { items: this.#clear(items, conflicts), conflicts };
  }

  /** Writes the checkpoint's files. Runs inside a tool call, so it is part of that run and undone with it. */
  restore(cp, plan) {
    const renames = [...this.runs.values()].flatMap((r) => r.renames).filter((x) => x.doc === cp.doc);
    this.#write(plan.items, renames, [{ doc: cp.doc, from: cp.doc.web.entry, to: cp.entry }]);
    return plan.items.length;
  }

  // ------------------------------------------------------------ writing

  /**
   * items: [{ doc, path, cur, to }]. A file that was renamed moves back (its tab stays open) instead of being deleted and
   * created. entries: start pages to put back, applied in order when the current one is `from` or no longer exists.
   * When a write fails, the files already written go back and the error is thrown.
   */
  #write(items, renames, entries) {
    const done = [];
    const run = (fn, back) => {
      fn();
      done.push(back);
    };
    for (const web of new Set([...items, ...entries].map((x) => x.doc.web))) contentRestored(web); // before the preview draws it
    try {
      const rest = new Set(items);
      const origin = new Map(); // doc → Map(current path → path before the renames)
      for (const { doc, from, to } of renames) {
        if (!origin.has(doc)) origin.set(doc, new Map());
        const m = origin.get(doc);
        m.set(to, m.get(from) ?? from);
      }
      for (const gone of items) {
        if (gone.to || !gone.cur) continue;
        const was = origin.get(gone.doc)?.get(gone.path);
        const back = was && [...rest].find((i) => i.doc === gone.doc && i.path === was && !i.cur && i.to && !!i.to.bytes === !!gone.cur.bytes);
        if (!back) continue;
        const { web } = gone.doc;
        run(() => web.rename(gone.path, was), () => web.rename(was, gone.path));
        rest.delete(gone);
        rest.delete(back);
        const moved = stateOf(web, was);
        if (!same(moved, back.to)) run(() => this.#set(gone.doc, was, back.to), () => this.#set(gone.doc, was, moved));
      }
      const order = (i) => (!i.to ? 0 : !i.cur ? 1 : 2); // make room, then create, then edit
      for (const i of [...rest].sort((a, b) => order(a) - order(b))) run(() => this.#set(i.doc, i.path, i.to), () => this.#set(i.doc, i.path, i.cur));
    } catch (err) {
      for (const back of done.reverse()) back();
      throw err;
    }
    for (const { doc, from, to } of entries) if (doc.web.has(to) && doc.web.entry !== to && (doc.web.entry === from || !doc.web.has(from))) doc.web.setEntry(to);
    this.#oneStep(items);
  }

  #set(doc, path, state) {
    const { web } = doc;
    if (!state) return void web.remove(path);
    if (!web.has(path)) return void web.create(path, state.text ?? state.bytes, { mime: state.mime });
    if (state.bytes) return void web.put(path, state.bytes);
    const ws = this.app.codeUI;
    // an open project changes through its editor, so Ctrl+Z works on the result and the preview follows
    if (ws?.doc === doc && ws.editors?.applyChanges) ws.editors.applyChanges(path, [replacement(web.text(path), state.text)], { userEvent: "input.revert" });
    // no editor, or the editor turned CRLF line ends into LF
    if (web.text(path) !== state.text) web.setText(path, state.text, ws?.doc === doc && lf(web.text(path)) === lf(state.text) ? "visual" : "api");
  }

  /** In the Code studio one Ctrl+Z outside the editor takes back the text edits of all files together. */
  #oneStep(items) {
    const ws = this.app.codeUI;
    const files = items.filter((i) => i.doc === ws?.doc && i.cur?.text != null && i.to?.text != null).map((i) => i.path);
    if (files.length) ws.recordEdit?.(files);
  }
}
