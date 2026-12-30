// What the bindings of live documents have in common (live.js, live-text.js): sending in batches, keeping what was sent
// until the others have it, pausing, and roles.
//
//   class BaseBinding(mgr, doc, { owner, site })     see the comments at the methods; subclasses add flush, receive,
//                                                    stateJSON, replaceState, places
import { t } from "../../i18n/index.js";
import { saveOfini } from "../../core/ofini.js";
import { canDo, LIMITS } from "../../collab/protocol.js";
import { stateInReach } from "../../collab/clock.js";

const FLUSH_MS = 60; // local edits are batched for this long (≤ ~16 messages per second)
const PAUSE_GRACE_MS = 3000;
const MAX_BATCH_CHARS = 180 * 1024;
// what I sent in the last minutes is kept: nobody confirms an edit, so after a drop it is sent again (every edit is
// idempotent), and everything made without a connection with it
const KEEP_SENT_MS = 120_000;
const KEEP_SENT_CHARS = 24 * 1024 * 1024; // while connected; without a connection nothing is given up
export const DROP_UNNOTICED_MS = 60_000; // a dead connection may look alive this long: what I wrote then may be missing too

export class BaseBinding {
  constructor(mgr, doc, { owner, site }) {
    this.mgr = mgr;
    this.app = mgr.app;
    this.doc = doc;
    this.owner = owner;
    this.site = site;
    this.paused = false;
    this.pausedAt = 0;
    this.dropped = 0;
    this.conflicts = 0;
    this.applying = false;
    this.timer = null;
    this.offs = [];
    this.sent = []; // { at, base, op, n }: what I sent in the last minutes, or could not send yet
    this.sentChars = 0;
  }
  get session() {
    return this.mgr.session;
  }
  get canEdit() {
    const s = this.session;
    return !!s && canDo(s.myRole, "op") && !this.paused; // also without a connection: it is sent later
  }
  setPaused(on, by, ts = Date.now()) {
    this.paused = !!on;
    this.pausedAt = on ? ts : 0;
    this.mgr.changed();
  }
  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, FLUSH_MS);
  }
  /** Sends ops, or keeps them until there is a connection. */
  send(base, ops) {
    const at = Date.now();
    for (const op of ops) {
      const n = JSON.stringify(op).length;
      this.sent.push({ at, base, op, n });
      this.sentChars += n;
    }
    if (this.session?.state === "open" && !this.mgr.behind.has(this.doc.id)) {
      let i = 0;
      for (; i < this.sent.length && (this.sent[i].at < at - KEEP_SENT_MS || this.sentChars > KEEP_SENT_CHARS); i++) this.sentChars -= this.sent[i].n;
      if (i) this.sent.splice(0, i);
    }
    this.#post(base, ops);
  }
  /** Runs of kept ops that belong to the same file or kind, in the order they were made. */
  #runs() {
    const runs = [];
    for (const { base, op } of this.sent) {
      const last = runs.at(-1);
      if (last && last.base.kind === base.kind && last.base.path === base.path) last.ops.push(op);
      else runs.push({ base, ops: [op] });
    }
    return runs;
  }
  sendAgain() {
    if (this.canEdit) for (const r of this.#runs()) this.#post(r.base, r.ops);
  }
  /** Is this state one that the room can have by now? Overridden: counters(state) → [[theirs, mine]]. */
  follows(state) {
    const ms = this.downAt ? Date.now() - this.downAt : 0;
    return this.counters(state).every(([theirs, mine]) => stateInReach(theirs, mine, ms));
  }
  counters() {
    return [];
  }
  /** What the document holds now: Map(place → Map(field → JSON)), see collab/reconnect.js. */
  places() {
    return new Map();
  }
  /** Names a person knows for some places; places without one are left out. */
  names(ids) {
    return [...new Set(ids.map((id) => this.nameOf(id)).filter(Boolean))];
  }
  nameOf(id) {
    return id;
  }
  placeOf(base, op) {
    return op.id ?? op.k ?? base.path;
  }
  /** Before catching up: { base, mine, touched, bytes }, or null when I changed nothing. */
  async keepMine() {
    this.flush();
    const since = (this.downAt || Date.now()) - DROP_UNNOTICED_MS;
    const touched = new Set(this.sent.filter((e) => e.at >= since).map((e) => this.placeOf(e.base, e.op)));
    const base = this.downPlaces;
    this.downPlaces = null;
    if (!base) return null;
    const bytes = touched.size ? await saveOfini(this.doc) : null;
    this.flush();
    return { base, mine: this.places(), touched, bytes };
  }
  /** The connection is gone: what is written from now on is kept until the others have it. */
  down() {
    this.flush();
    this.downPlaces ||= this.places();
    this.downAt ||= Date.now();
    if (this.recent()) this.recent().keepFrom = this.downAt - DROP_UNNOTICED_MS;
  }
  /** Overridden where the later of two writes wins: what I wrote lately, and putting it on top of a newer state. */
  recent() {
    return null;
  }
  mergeOnto() {}
  /** Edits that went into a merged one: the merged one is sent instead. */
  forgetSent(gone) {
    this.sent = this.sent.filter((e) => !gone(e.op) || void (this.sentChars -= e.n));
  }
  replaySent() {
    if (!this.canEdit) return;
    this.replaying = true;
    try {
      for (const r of this.#runs()) this.receive(this.site, { ...r.base, ops: r.ops, ts: 0 });
    } finally {
      this.replaying = false;
    }
  }
  /** Messages that stay below the frame limit (paced by the manager's queue, in order). */
  #post(base, ops) {
    const s = this.session;
    if (!s || s.state !== "open" || !ops.length) return;
    let batch = [];
    let size = 0;
    const out = () => {
      if (!batch.length) return;
      this.mgr.enqueue({ ...base, ops: batch }, size);
      batch = [];
      size = 0;
    };
    for (const op of ops) {
      const n = JSON.stringify(op).length;
      if (batch.length >= LIMITS.ops || size + n > MAX_BATCH_CHARS) out();
      batch.push(op);
      size += n;
    }
    out();
  }
  dropWhilePaused(msg) {
    if (this.paused && msg.ts > this.pausedAt + PAUSE_GRACE_MS) {
      this.dropped++;
      this.mgr.changed();
      return true;
    }
    return false;
  }
  denied() {
    const now = Date.now();
    if (now - (this.lastDenied || 0) > 4000) {
      this.lastDenied = now;
      this.app.toast(this.paused ? t("Editing of this document is paused by the host. Your change was undone.") : t("Your role in this room is view only for live documents. Your change was undone."), "warning", 4000);
    }
  }
  detach() {
    clearTimeout(this.timer);
    for (const off of this.offs) off?.();
    this.offs = [];
  }
}
