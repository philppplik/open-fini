// Shared documents and "Edit together" (beta). Lazy: loaded by the collaboration runtime on the first share, the first
// incoming share/live/op message or the first sharing command. Docs: docs/collaboration.md ▸ Live editing,
// decision record: docs/adr/0011-live-editing-sync.md.
//
// One LiveManager per window (`getLive(controller)`), holding one binding per shared document:
//   TreeBinding  Vector / Pixel / Layout: local history steps are diffed into tree ops (collab/tree-crdt.js);
//                remote ops are applied with collab/tree-apply.js, never through the undo history, so Undo only reverts
//                the user's own steps. Pixel layers' bitmaps travel as 128 px tiles (collab/pixel-sync.js, op kind
//                "pixel"), last writer wins per tile.
//   TextBinding  Code studio projects and one-file text documents: one RGA (collab/text-crdt.js) per text file, bound
//                to the project text and to CodeMirror (remote changes are not added to the editor's history).
//   OfficeBinding  Office Suite apps that declare a `collabAdapter` (office/apps.js: Document, Spreadsheet, Presentation,
//                Whiteboard), Scene Studio documents (scene/collab.js) and Proto designs (proto/collab.js): their model is flattened into keyed records
//                and merged with collab/office-sync.js (last writer wins per record; Undo/Redo rebased on top of
//                remote edits; large media as chunk records). Office kinds without an adapter are shared as copies.
//
// Wire messages (collab/protocol.js): share {doc, docName, kind, a: start|stop|pause|resume}, live {doc, a: req|have|bye,
// to}, op {doc, kind, path?, ops[]}, and a file transfer (purpose "live", addressed `to` the requester) carrying the
// .ofini snapshot plus `collab-live.json` (the CRDT state with every clock) for the initial sync. Ops that arrive while
// the snapshot is on its way are buffered and applied after it (idempotent, so overlap is harmless).
//
// Public API (the runtime, commands, context menus and Vibe tools use these):
//   getLive(c) → mgr   mgr.share(doc, "live"|"copy")  mgr.stop(docId)  mgr.setPaused(docId, on)  mgr.openLive(docId)
//   mgr.openCopy(docId)  mgr.ignore(docId)  mgr.resync(docId)  mgr.status(doc) → { shared, live, kind, people, paused,
//   owner, role }  mgr.list() → shared documents of the room  mgr.handle(event, payload)  (session events)
// Invariants: remote edits never enter the local undo history; nothing is opened without the user's click; viewers'
// and commenters' ops are refused by every receiver (session permission check) and their local edits to a live
// document are rolled back to the shared state; a pre-merge version is saved before a remote edit overwrites a field
// this user changed in the last seconds (never silent data loss).
import { h } from "../../core/util.js";
import { localeTag, t } from "../../i18n/index.js";
import { log } from "../../core/log.js";
import { saveOfini, loadOfini } from "../../core/ofini.js";
import { markByAgent, markUntrusted } from "../../core/security.js";
import { dlState } from "../../engine/dl.js";
import { Doc, createCanvas, ctx2d } from "../../core/doc.js";
import { TreeCRDT, flattenDoc, diffOps, validateTreeOp } from "../../collab/tree-crdt.js";
import { applyView } from "../../collab/tree-apply.js";
import { TextCRDT, textDiff, validateTextOp, TEXT_LIMITS } from "../../collab/text-crdt.js";
import { validateRecordOp } from "../../collab/office-records.js";
import { OfficeSync, MERGE_WINDOW_MS } from "../../collab/office-sync.js";
import { RecentWrites, mapOffset, rebaseValue } from "../../collab/merge3.js";
import { compareBack } from "../../collab/reconnect.js";
import { PixelSync, validatePixelOp, decodeTile } from "../../collab/pixel-sync.js";
import { remapBlockIndex } from "../../collab/doc-records.js";
import { paraText } from "../../engine/office/model.js";
import { plainText } from "../../engine/layout/text-model.js";
import { liveKindOf } from "../../core/live-kinds.js";
import { loadedOfficeApp, officeKindOf } from "../../office/apps.js";
import { canDo, cleanText, LIMITS } from "../../collab/protocol.js";
import { randomB64u } from "../../collab/crypto.js";
import { confirmDialog } from "../dialogs.js";

const FLUSH_MS = 60; // local edits are batched for this long (≤ ~16 messages per second)
const CONFLICT_WINDOW_MS = 6000; // a remote overwrite of a field I changed this recently counts as a conflict
const CONFLICT_SNAPSHOT_EVERY_MS = 120_000; // at most one automatic pre-merge version per document per 2 minutes
const PAUSE_GRACE_MS = 3000;
const MAX_BATCH_CHARS = 180 * 1024;
// outgoing op messages are paced below the receivers' rate limit (session.js: 120 messages/s, burst 300) and the
// relay's (150 messages/s, 4 MiB/s): a big step (a filter on a large pixel layer, a pasted image) used to burst past
// them and the excess was dropped on the way
const PACE_MSGS_PER_S = 40;
const PACE_BYTES_PER_S = 1.5 * 1024 * 1024;
const PACE_BURST = 20;
const SYNC_FILE = "collab-live.json";
// what I sent in the last minutes is kept: nobody confirms an edit, so after a drop it is sent again (every edit is
// idempotent), and everything made without a connection with it
const KEEP_SENT_MS = 120_000;
const KEEP_SENT_CHARS = 24 * 1024 * 1024; // while connected; without a connection nothing is given up
const CATCH_UP_WAIT_MS = 20_000; // then another member is asked
const DROP_UNNOTICED_MS = 60_000; // a dead connection may look alive this long: what I wrote then may be missing too
const ASSET_WAIT_MS = 700; // pictures of one step are fetched together

/** "tree" | "text" | "office" */
export const docKind = (doc) => (doc?.web ? "text" : doc?.office ? "office" : "tree");

/** The collaboration adapter of an Office Suite or Scene document, loaded on demand; null = copy only. */
const adapters = new Map(); // office kind → adapter | null
async function loadAdapter(doc) {
  const kind = officeKindOf(doc);
  if (!kind) return null;
  if (!adapters.has(kind)) {
    let a = null;
    if (kind === "scene") a = (await import("../../scene/collab.js")).sceneCollabAdapter;
    else if (kind === "proto") a = (await import("../../proto/collab.js")).protoCollabAdapter;
    else if (kind === "sound") a = (await import("../../sound/collab.js")).soundCollabAdapter;
    else {
      await import("../../office/index.js").then((m) => m.loadOfficeApp(kind)).catch(() => null);
      a = loadedOfficeApp(kind)?.collabAdapter || null;
    }
    adapters.set(kind, a);
  }
  return adapters.get(kind);
}
const officeAdapter = (doc) => adapters.get(officeKindOf(doc)) || null;

let mgr = null;
export function getLive(c) {
  if (!mgr) mgr = new LiveManager(c);
  return mgr;
}

class LiveManager {
  constructor(c) {
    this.c = c;
    this.app = c.app;
    this.bindings = new Map(); // docId → binding
    this.offers = new Map(); // docId → { from, name, kind, studio, ts } shares of others not opened here
    this.holders = new Map(); // docId → Set(member id) members that have the live document open
    this.pending = new Map(); // docId → { from, mode, buffer:[], timer } sync requests in flight
    this.cards = new Map(); // docId → card element
    this.behind = new Map(); // docId → Set(member id) asked in vain: documents that missed edits during a drop
    this.assetTimers = new Map(); // docId → timer: pictures whose bytes are on another device
    this.events = new EventTarget();
    for (const ev of ["docs", "doc", "prefs", "studio", "saved"]) this.app.on(ev, () => this.decorate());
    window.addEventListener("resize", () => this.decorate());
    this.app.on("docs", () => this.#pruneClosed());
  }

  get session() {
    const s = this.c.session;
    return s && s.state !== "left" ? s : null;
  }
  changed() {
    this.decorate();
    this.c.changed("live");
    this.events.dispatchEvent(new Event("change"));
  }
  name(id) {
    return this.session?.member(id)?.profile?.nick || t("Someone");
  }

  // ------------------------------------------------------------------ outgoing op messages (paced, in order)

  outq = [];
  pace = { msgs: PACE_BURST, bytes: PACE_BYTES_PER_S / 2, at: 0, timer: null };
  enqueue(payload, size) {
    this.outq.push({ payload, size });
    this.#drain();
  }
  #drain() {
    const p = this.pace;
    if (p.timer) return;
    const now = Date.now();
    if (p.at) {
      const dt = (now - p.at) / 1000;
      p.msgs = Math.min(PACE_BURST, p.msgs + dt * PACE_MSGS_PER_S);
      p.bytes = Math.min(PACE_BYTES_PER_S / 2, p.bytes + dt * PACE_BYTES_PER_S);
    }
    p.at = now;
    const s = this.session;
    if (!s || s.state !== "open") {
      this.outq.length = 0;
      return;
    }
    while (this.outq.length && p.msgs >= 1 && (p.bytes >= this.outq[0].size || p.bytes >= PACE_BYTES_PER_S / 2)) {
      const { payload, size } = this.outq.shift();
      p.msgs -= 1;
      p.bytes -= size;
      s.op(payload).catch((e) => log.warn("collab", `Live edit not sent: ${e.message}`));
    }
    if (this.outq.length) {
      p.timer = setTimeout(() => {
        p.timer = null;
        this.#drain();
      }, 30);
    }
  }

  // ------------------------------------------------------------------ sharing (local)

  /** Shares a document: "live" (linked, Edit together beta) or "copy" (snapshot file). */
  async share(doc, mode = "live") {
    const s = this.session;
    if (!s || s.state !== "open") throw new Error(t("Join or create a room first."));
    if (mode !== "copy" && docKind(doc) === "office") await loadAdapter(doc);
    if (mode === "copy" || !liveKindOf(doc) || (docKind(doc) === "office" && !officeAdapter(doc))) {
      if (mode !== "copy") this.app.toast(this.c.notLiveText(doc), "warning", 9000);
      return this.c.shareDoc(doc);
    }
    if (!canDo(s.myRole, "share")) throw new Error(t("Only editors can share a live document. Ask the host for the Editor role, or share a copy."));
    let b = this.bindings.get(doc.id);
    if (!b) await doc.web?.prepare?.(); // a folder on disk: every file has to be read
    if (!b) b = this.#bind(doc, { owner: s.id, fresh: true });
    await s.send("share", { doc: doc.id, docName: cleanText(doc.name, LIMITS.docName), kind: b.kind, a: "start", studio: this.app.studio });
    await s.send("live", { doc: doc.id, a: "have" });
    this.app.toast(t("Sharing “{name}” live. Others get a card to open it.", { name: doc.name }), "success", 3500);
    this.changed();
    return b;
  }

  /** Stops sharing (owner: for everyone) or leaves the live session of a document (others: keeps the copy). */
  async stop(docId, { quiet = false } = {}) {
    const b = this.bindings.get(docId);
    const s = this.session;
    if (b && s?.state === "open") {
      if (b.owner === s.id) await s.send("share", { doc: docId, docName: cleanText(b.doc.name, LIMITS.docName), kind: b.kind, a: "stop" }).catch(() => {});
      else await s.send("live", { doc: docId, a: "bye" }).catch(() => {});
    }
    b?.detach();
    this.bindings.delete(docId);
    if (b && !quiet) this.app.toast(t("“{name}” is no longer edited together. Your copy stays open.", { name: b.doc.name }), "neutral", 3000);
    this.changed();
  }

  /** Host or the document's owner: pause or resume editing for everyone. */
  async setPaused(docId, on) {
    const b = this.bindings.get(docId);
    const s = this.session;
    if (!b || !s) return;
    if (!(s.isHost || b.owner === s.id)) throw new Error(t("Only the host or the person who shared the document can pause editing."));
    await s.send("share", { doc: docId, docName: cleanText(b.doc.name, LIMITS.docName), kind: b.kind, a: on ? "pause" : "resume" });
    b.setPaused(on, s.id);
    this.changed();
  }

  #bind(doc, { owner, fresh = false, state = null }) {
    const s = this.session;
    const kind = docKind(doc);
    const B = kind === "text" ? TextBinding : kind === "office" ? OfficeBinding : TreeBinding;
    const b = new B(this, doc, { owner, site: s.id, state, fresh });
    this.bindings.set(doc.id, b);
    if (!this.holders.has(doc.id)) this.holders.set(doc.id, new Set());
    this.offers.delete(doc.id);
    this.#removeCard(doc.id);
    return b;
  }

  #pruneClosed() {
    for (const [id, b] of this.bindings) if (!this.app.docs.includes(b.doc)) this.stop(id, { quiet: true });
  }

  // ------------------------------------------------------------------ incoming messages

  /** Session events routed here by the runtime: "share" | "live" | "op" | "file" | "members" | "left". */
  async handle(event, p) {
    try {
      if (event === "share") return this.#onShare(p);
      if (event === "live") return this.#onLive(p);
      if (event === "op") return this.#onOp(p);
      if (event === "file") return this.#onFile(p);
      if (event === "members") return await this.#onMembers();
      if (event === "away") return this.bindings.forEach((b) => b.down());
      if (event === "back") return await this.#onBack();
      if (event === "left") return this.#onLeft();
    } catch (e) {
      log.warn("collab", `Live editing: ${e.message}`);
    }
  }

  /** Someone new joined: tell them about my shared documents (late joiners would not know about them otherwise). */
  async #onMembers() {
    const s = this.session;
    if (s?.state === "open") {
      const online = s.members.map((m) => m.id);
      const fresh = online.some((id) => !this.known.has(id));
      this.known = new Set(online);
      if (fresh) {
        const here = new Set(online);
        for (const b of this.bindings.values()) {
          // the sharer announces; when the sharer has left, the member with the smallest id among those who still
          // have the document open does it, so people who join later still get the card
          const stand = !here.has(b.owner) && [s.id, ...[...(this.holders.get(b.doc.id) || [])].filter((id) => here.has(id))].sort()[0] === s.id;
          if (b.owner === s.id || stand) {
            for (const a of b.paused ? ["start", "pause"] : ["start"]) await s.send("share", { doc: b.doc.id, docName: cleanText(b.doc.name, LIMITS.docName), kind: b.kind, a, studio: this.app.studio }).catch(() => {});
          }
          await s.send("live", { doc: b.doc.id, a: "have" }).catch(() => {});
        }
      }
      if (this.behind.size) this.#catchUp();
    }
    this.changed();
  }
  known = new Set();

  /** The connection is back: my edits go out again, and what the others did meanwhile is fetched. */
  async #onBack() {
    const s = this.session;
    if (s?.state !== "open") return;
    this.known = new Set();
    for (const [docId, p] of this.pending) {
      // a document that was on its way
      if (p.mode === "live" || p.mode === "copy") await s.send("live", { doc: docId, a: "req", to: p.from }).catch(() => {});
    }
    for (const b of this.bindings.values()) {
      b.flush();
      await s.send("live", { doc: b.doc.id, a: "have" }).catch(() => {});
      this.behind.set(b.doc.id, new Set());
    }
    this.#catchUp();
    this.changed();
  }

  /** Asks somebody who has the document for its state; asks again when nobody was there or no answer came. */
  #catchUp() {
    const s = this.session;
    if (s?.state !== "open") return;
    const online = new Set(s.members.map((m) => m.id));
    for (const [docId, vain] of this.behind) {
      const b = this.bindings.get(docId);
      if (!b) {
        this.behind.delete(docId);
        continue;
      }
      if (this.pending.has(docId)) continue;
      const from = [b.owner, ...(this.holders.get(docId) || [])].find((id) => id !== s.id && online.has(id) && !vain.has(id));
      if (!from) {
        vain.clear(); // everybody was asked: once more when somebody comes
        b.sendAgain(); // whoever is here without an answer gets my edits
        continue;
      }
      const timer = setTimeout(() => {
        if (this.pending.get(docId)?.timer !== timer) return;
        const { buffer } = this.pending.get(docId);
        this.pending.delete(docId);
        for (const m of buffer) this.bindings.get(docId)?.receive(m.sender, m.msg);
        vain.add(from);
        this.#catchUp();
      }, CATCH_UP_WAIT_MS);
      this.pending.set(docId, { from, owner: b.owner, mode: "catch-up", buffer: [], timer });
      s.send("live", { doc: docId, a: "req", to: from }).catch(() => {});
    }
  }

  /** The bytes of pictures do not travel with the edit that places them: ask the member who placed them. */
  needAssets(docId, from) {
    if (this.assetTimers.has(docId)) return;
    const timer = setTimeout(() => {
      this.assetTimers.delete(docId);
      const b = this.bindings.get(docId);
      const s = this.session;
      if (!b?.missingAssets?.().length || s?.state !== "open") return;
      if (this.pending.has(docId)) return this.needAssets(docId, from);
      const online = new Set(s.members.map((m) => m.id));
      const tried = (b.assetsAsked ||= new Map());
      const next = [from, b.owner, ...(this.holders.get(docId) || [])].filter((id) => id && id !== s.id && online.has(id)).sort((x, y) => (tried.get(x) || 0) - (tried.get(y) || 0))[0];
      if (!next || (tried.get(next) || 0) >= 3) return;
      tried.set(next, (tried.get(next) || 0) + 1);
      const wait = setTimeout(() => {
        if (this.pending.get(docId)?.timer !== wait) return;
        const { buffer } = this.pending.get(docId);
        this.pending.delete(docId);
        for (const m of buffer) this.bindings.get(docId)?.receive(m.sender, m.msg);
        this.needAssets(docId, null);
      }, 90_000);
      this.pending.set(docId, { from: next, owner: b.owner, mode: "assets", buffer: [], timer: wait });
      s.send("live", { doc: docId, a: "req", to: next }).catch(() => {});
    }, ASSET_WAIT_MS);
    this.assetTimers.set(docId, timer);
  }

  #onShare({ sender, msg, isHost }) {
    const b = this.bindings.get(msg.doc);
    if (msg.a === "start") {
      if (b) return;
      this.offers.set(msg.doc, { from: sender, name: msg.docName || t("Untitled"), kind: msg.kind, studio: msg.studio, ts: Date.now() });
      (this.holders.get(msg.doc) || this.holders.set(msg.doc, new Set()).get(msg.doc)).add(sender);
      this.#showCard(msg.doc);
      this.c.session?.chatStore.addSystem(t("{name} shared “{doc}” to edit together.", { name: this.name(sender), doc: msg.docName || "?" }), Date.now());
      this.c.changed("chat");
    } else if (msg.a === "stop") {
      this.offers.delete(msg.doc);
      this.#removeCard(msg.doc);
      if (b && b.owner === sender) {
        b.detach();
        this.bindings.delete(msg.doc);
        this.app.toast(t("{name} stopped sharing “{doc}”. Your copy stays open.", { name: this.name(sender), doc: b.doc.name }), "neutral", 5000);
      }
    } else if (b && (isHost || sender === b.owner)) {
      b.setPaused(msg.a === "pause", sender, msg.ts);
      this.app.toast(msg.a === "pause" ? t("{name} paused editing of “{doc}”.", { name: this.name(sender), doc: b.doc.name }) : t("{name} resumed editing of “{doc}”.", { name: this.name(sender), doc: b.doc.name }), "primary", 3500);
    }
    this.changed();
  }

  async #onLive({ sender, msg }) {
    const set = this.holders.get(msg.doc) || this.holders.set(msg.doc, new Set()).get(msg.doc);
    if (msg.a === "have") {
      set.add(sender);
      if (this.behind.has(msg.doc)) this.#catchUp();
    }
    else if (msg.a === "bye") set.delete(sender);
    else if (msg.a === "req" && msg.to === this.session?.id) {
      const b = this.bindings.get(msg.doc);
      if (!b) return;
      b.flush();
      const bytes = await packSnapshot(b);
      await this.session.sendFile(bytes, { name: `${(b.doc.name || "Document").replace(/[\\/:*?"<>|]+/g, "_")}.ofini`, purpose: "live", doc: b.doc.id, to: sender, note: b.doc.name });
    }
    this.changed();
  }

  #onOp({ sender, msg }) {
    const pend = this.pending.get(msg.doc);
    if (pend && pend.mode !== "assets") {
      if (pend.buffer.length < 5000) pend.buffer.push({ sender, msg });
      return;
    }
    this.bindings.get(msg.doc)?.receive(sender, msg);
    this.holders.get(msg.doc)?.add(sender);
  }

  async #onFile({ transfer, bytes }) {
    const pend = this.pending.get(transfer.doc);
    if (!pend || transfer.from !== pend.from || transfer.purpose !== "live") return;
    clearTimeout(pend.timer);
    // my version as it is now, in case it cannot all be merged (edits of the others wait in pend.buffer meanwhile)
    const mine = pend.mode === "catch-up" ? await this.bindings.get(transfer.doc)?.keepMine() : null;
    this.pending.delete(transfer.doc);
    const { doc, state } = await unpackSnapshot(bytes);
    if (doc.id !== transfer.doc) throw new Error("the snapshot is for another document");
    if (doc.office && pend.mode !== "copy") await loadAdapter(doc); // the binding needs the app's adapter
    if (pend.mode === "resync") {
      const b = this.bindings.get(doc.id);
      b?.replaceState(doc, state);
    } else if (pend.mode === "assets") {
      const b = this.bindings.get(doc.id);
      b?.takeAssets(doc);
      if (b?.missingAssets().length) this.needAssets(doc.id, null);
    } else if (pend.mode === "catch-up") {
      this.behind.delete(doc.id);
      const b = this.bindings.get(doc.id);
      if (b) {
        b.flush(); // the last keystrokes belong to what is put on top again
        b.replaceState(doc, state);
        const theirs = mine && b.places();
        b.mergeOnto((b.downAt || Date.now()) - DROP_UNNOTICED_MS);
        b.downAt = 0;
        if (b.recent()) b.recent().keepFrom = Infinity;
        b.replaySent();
        if (mine) await this.#tellMerged(b, compareBack({ ...mine, theirs, final: b.places() }), mine.bytes, bytes).catch((e) => log.warn("collab", `Versions after reconnecting: ${e.message}`));
        b.sendAgain();
        for (const m of pend.buffer) b.receive(m.sender, m.msg);
      }
    } else if (pend.mode === "copy") {
      doc.id = `d_${randomB64u(6)}`;
      this.#open(doc);
      this.app.toast(t("Opened a copy of “{name}”.", { name: doc.name }), "success", 2500);
    } else {
      const old = this.app.docs.find((d) => d.id === doc.id);
      if (old) {
        // keep the user's own copy as a separate document
        old.id = `d_${randomB64u(6)}`;
        old.name = t("{name} (my copy)", { name: old.name });
        this.app.emit("docs");
      }
      this.#open(doc);
      let b;
      try {
        b = this.#bind(doc, { owner: pend.owner, state });
      } catch (e) {
        log.warn("collab", `Live editing: ${e.message}`);
        this.app.toast(t("“{name}” is open as a copy: this version of OpenFini cannot edit it together.", { name: doc.name }), "warning", 6000);
        this.changed();
        return;
      }
      await this.session?.send("live", { doc: doc.id, a: "have" }).catch(() => {});
      for (const m of pend.buffer) b.receive(m.sender, m.msg);
      this.app.toast(t("“{name}” is open. You edit it together with the room (beta).", { name: doc.name }), "success", 3500);
    }
    this.changed();
  }

  /** After a reconnection: says what came together, and keeps both versions where only one change could stay. */
  async #tellMerged(b, r, mineBytes, theirBytes) {
    if (!r.mine.length && !r.theirs.length) return;
    const { doc } = b;
    const time = new Date().toLocaleTimeString(localeTag(), { hour: "2-digit", minute: "2-digit" });
    const kept = [];
    for (const [side, bytes, name] of [["mine", mineBytes, t("My version before reconnecting, {time}", { time })], ["theirs", theirBytes, t("The version of the others, {time}", { time })]]) {
      if (!r.dropped[side].length) continue;
      const meta = await this.c.versions.add({ docId: doc.id, docName: doc.name, name, note: b.names(r.dropped[side]).join(", ").slice(0, 300), author: (this.session?.profile || {}).nick || "", auto: false, reason: "merge", bytes });
      kept.push({ name, id: meta.id });
    }
    this.c.changed("versions");
    const sum = t("“{doc}” is connected again. Your changes: {mine}, changes of the others: {theirs}. They are together now.", { doc: doc.name, mine: r.mine.length, theirs: r.theirs.length });
    const both = new Set([...r.dropped.mine, ...r.dropped.theirs]);
    const names = b.names([...both]);
    const text = kept.length ? `${sum} ${t("{n, plural, one {# place was} other {# places were}} changed in two ways, so only one could stay. Both versions are kept in Versions.", { n: both.size })}${names.length ? ` (${names.slice(0, 5).join(", ")})` : ""}` : sum;
    this.app.toast(text, kept.length ? "warning" : "success", kept.length ? 20_000 : 6000, kept.map((k) => ({ label: k.name, run: () => this.c.restoreVersion(k.id).catch((e) => this.app.toast(e.message, "danger", 5000)) })));
    this.session?.chatStore.addSystem(text, Date.now());
    this.c.changed("chat");
  }

  #onLeft() {
    this.outq.length = 0;
    for (const b of this.bindings.values()) b.detach();
    this.bindings.clear();
    this.offers.clear();
    this.holders.clear();
    for (const id of [...this.cards.keys()]) this.#removeCard(id);
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    for (const timer of this.assetTimers.values()) clearTimeout(timer);
    this.assetTimers.clear();
    this.behind.clear();
    this.changed();
  }

  #open(doc) {
    doc.saved = false;
    markUntrusted(this.app.prefs, doc);
    this.app.setStudio(["pixel", "layout", "code", "office", "scene", "proto", "sound"].includes(doc.studio) ? doc.studio : "vector");
    this.app.openDoc(doc);
    requestAnimationFrame(() => this.app.cv?.fitPage?.());
  }

  // ------------------------------------------------------------------ opening a shared document

  #holderFor(docId) {
    const s = this.session;
    const offer = this.offers.get(docId);
    const online = new Set(s ? s.members.map((m) => m.id) : []);
    const owner = offer?.from || this.bindings.get(docId)?.owner;
    if (owner && online.has(owner)) return owner;
    for (const id of this.holders.get(docId) || []) if (online.has(id)) return id;
    return null;
  }

  async #request(docId, mode) {
    const s = this.session;
    if (!s || s.state !== "open") throw new Error(t("Join or create a room first."));
    const from = this.#holderFor(docId);
    if (!from) throw new Error(t("Nobody who has this document open is online."));
    const owner = this.offers.get(docId)?.from || this.bindings.get(docId)?.owner || from;
    const timer = setTimeout(() => {
      if (this.pending.get(docId)?.timer !== timer) return;
      this.pending.delete(docId);
      this.app.toast("The shared document did not arrive. Try again, or ask for a copy.", "warning", 6000);
      this.changed();
    }, 90_000);
    this.pending.set(docId, { from, owner, mode, buffer: [], timer });
    await s.send("live", { doc: docId, a: "req", to: from });
    this.changed();
  }

  /** Opens a document someone shared, linked and edited together (asks first). */
  async openLive(docId) {
    const offer = this.offers.get(docId);
    const role = this.session?.myRole;
    const msg = canDo(role, "op")
      ? t("Open “{name}” from {who} and edit it together? Your edits are sent to the room as you make them (end-to-end encrypted). Only open documents from people you trust. Edit together is a beta.", { name: offer?.name || "?", who: offer ? this.name(offer.from) : "?" })
      : t("Open “{name}” from {who}? Your role in this room lets you watch the live document, not change it.", { name: offer?.name || "?", who: offer ? this.name(offer.from) : "?" });
    if (!(await confirmDialog({ title: "Open shared document", message: msg, ok: "Open live" }))) return false;
    await this.#request(docId, "live");
    this.#removeCard(docId);
    this.app.toast(t("Getting “{name}”…", { name: offer?.name || "" }), "primary", 2500);
    return true;
  }

  /** Opens an unlinked copy of a shared document. */
  async openCopy(docId) {
    const offer = this.offers.get(docId);
    if (!(await confirmDialog({ title: "Open shared document", message: t("Open a copy of “{name}” from {who}? The copy is yours and does not change with the room. Only open documents from people you trust.", { name: offer?.name || "?", who: offer ? this.name(offer.from) : "?" }), ok: "Open copy" }))) return false;
    await this.#request(docId, "copy");
    this.#removeCard(docId);
    return true;
  }

  ignore(docId) {
    this.#removeCard(docId);
    const o = this.offers.get(docId);
    if (o) o.ignored = true;
    this.changed();
  }

  /** Asks the owner for the current state again (repairs a document that drifted, brings pixel content). */
  async resync(docId) {
    const b = this.bindings.get(docId);
    if (!b) return;
    if (b.owner === this.session?.id) throw new Error(t("You shared this document: the others resync from you."));
    await this.#request(docId, "resync");
    this.app.toast("Asking for the current state…", "primary", 2000);
  }

  // ------------------------------------------------------------------ status for the UI and the Vibe tools

  status(doc) {
    const s = this.session;
    if (!doc) return { shared: false };
    const b = this.bindings.get(doc.id);
    const online = new Set(s ? s.members.map((m) => m.id) : []);
    const people = b ? 1 + [...(this.holders.get(doc.id) || [])].filter((id) => online.has(id)).length : 0;
    return {
      shared: !!b,
      live: !!b,
      kind: docKind(doc),
      people,
      paused: !!b?.paused,
      owner: b ? (b.owner === s?.id ? "me" : this.name(b.owner)) : null,
      ownedByMe: !!b && b.owner === s?.id,
      canEdit: !!b && canDo(s?.myRole, "op") && !b.paused,
      dropped: b?.dropped || 0,
      conflicts: b?.conflicts || 0,
      pending: this.pending.has(doc.id),
    };
  }

  list() {
    const out = [];
    for (const [id, b] of this.bindings) out.push({ doc: id, name: b.doc.name, kind: b.kind, open: true, ...this.status(b.doc) });
    for (const [id, o] of this.offers) if (!this.bindings.has(id)) out.push({ doc: id, name: o.name, kind: o.kind, open: false, from: this.name(o.from), ignored: !!o.ignored });
    return out;
  }

  // ------------------------------------------------------------------ UI: share cards, tab badges, the together bar

  #showCard(docId) {
    const o = this.offers.get(docId);
    if (!o || this.cards.has(docId)) return;
    let stack = document.querySelector(".of-live-cards");
    if (!stack) document.body.append((stack = h("div.of-live-cards", { role: "region", "aria-label": t("Shared documents") })));
    const kindLabel = o.kind === "text" ? t("code project") : o.kind === "office" ? t("document") : t("design");
    const b = (label, run, variant) => {
      const el = h("button.of-collab-btn", { type: "button", class: variant ? `of-collab-btn--${variant}` : "" }, label);
      el.addEventListener("click", () => run().catch?.((e) => this.app.toast(e.message, "danger", 5000)));
      return el;
    };
    const card = h(
      "div.of-live-card",
      { role: "group", "aria-label": t("{who} shared {name}", { who: this.name(o.from), name: o.name }) },
      h("sl-icon", { name: "people", "aria-hidden": "true" }),
      h("div.of-live-card__text", h("strong", t("{who} shared “{name}”", { who: this.name(o.from), name: o.name })), h("span", t("Live {kind} · Edit together (beta)", { kind: kindLabel }))),
      h("div.of-live-card__acts", b(t("Open live"), () => this.openLive(docId), "primary"), b(t("Open copy"), () => this.openCopy(docId)), b(t("Ignore"), async () => this.ignore(docId))),
    );
    stack.append(card);
    this.cards.set(docId, card);
  }

  #removeCard(docId) {
    this.cards.get(docId)?.remove();
    this.cards.delete(docId);
  }

  /** Shared badge with the member count on document tabs, and the "Editing together" bar for the active document. */
  decorate() {
    const tabs = document.querySelectorAll(".of-doctabs .of-doctab");
    this.app.docs.forEach((d, i) => {
      const tab = tabs[i];
      if (!tab) return;
      const st = this.status(d);
      let badge = tab.querySelector(".of-doctab__live");
      if (!st.shared) return badge?.remove();
      if (!badge) {
        badge = h("span.of-doctab__live", h("sl-icon", { name: "people", "aria-hidden": "true" }), h("span"));
        tab.insertBefore(badge, tab.querySelector(".of-doctab__close"));
      }
      badge.lastChild.textContent = String(st.people);
      badge.title = st.paused ? t("Shared · editing paused") : t("Shared · editing together with {n, plural, one {# person} other {# people}}", { n: st.people });
      badge.setAttribute("aria-label", badge.title);
      badge.classList.toggle("is-paused", st.paused);
    });
    this.#bar();
  }

  #bar() {
    let bar = document.querySelector(".of-live-bar");
    const doc = this.app.doc;
    const st = this.status(doc);
    if (!st.shared) return bar?.remove();
    if (!bar) {
      bar = h("div.of-live-bar", { role: "status" });
      document.body.append(bar);
    }
    const s = this.session;
    const b = this.bindings.get(doc.id);
    const btn = (label, icon, run, title) => {
      const el = h("button.of-collab-btn", { type: "button", title: title || undefined }, h("sl-icon", { name: icon, "aria-hidden": "true" }), h("span", label));
      el.addEventListener("click", () => Promise.resolve(run()).catch((e) => this.app.toast(e.message, "danger", 5000)));
      return el;
    };
    const parts = [h("sl-icon", { name: "people", "aria-hidden": "true" }), h("span.of-live-bar__text", st.paused ? t("Editing paused · {n, plural, one {# person} other {# people}}", { n: st.people }) : t("Editing together · {n, plural, one {# person} other {# people}}", { n: st.people })), h("span.of-live-bar__beta", t("beta"))];
    if (s && s.state !== "open") parts.push(h("span.of-live-bar__note", t("Not connected: your changes are kept and sent later")));
    else if (!st.canEdit && !st.paused) parts.push(h("span.of-live-bar__note", t("view only")));
    if (st.dropped) parts.push(btn(t("Resync"), "arrow-repeat", () => this.resync(doc.id), t("{n} remote edits were dropped while editing was paused", { n: st.dropped })));
    if (s && (s.isHost || b.owner === s.id)) parts.push(btn(st.paused ? t("Resume") : t("Pause"), st.paused ? "play-circle" : "pause", () => this.setPaused(doc.id, !st.paused)));
    if (s && b.owner !== s.id && !st.dropped) parts.push(btn(t("Resync"), "arrow-repeat", () => this.resync(doc.id), t("Get the current state (also brings pixel content and images)")));
    parts.push(btn(st.ownedByMe ? t("Stop sharing") : t("Leave"), "x-circle", () => this.stop(doc.id)));
    bar.replaceChildren(...parts);
    bar.setAttribute("aria-label", t("Edit together (beta)"));
  }
}

// ==================================================================== snapshot packing

async function packSnapshot(b) {
  const bytes = await saveOfini(b.doc, { embedMedia: true }); // the others cannot read files on this computer
  const { unzipSync, zipSync, strToU8 } = await import("../../../vendor/fflate/fflate.js");
  const files = unzipSync(bytes);
  files[SYNC_FILE] = strToU8(JSON.stringify({ v: 1, kind: b.kind, state: b.stateJSON() }));
  return zipSync(files, { level: 6 });
}

async function unpackSnapshot(bytes) {
  const { unzipSync, strFromU8 } = await import("../../../vendor/fflate/fflate.js");
  const entry = unzipSync(bytes, { filter: (f) => f.name === SYNC_FILE })[SYNC_FILE];
  if (!entry) throw new Error("the shared document has no live state");
  const json = JSON.parse(strFromU8(entry));
  if (!json || json.v !== 1) throw new Error("unsupported live state");
  const doc = await loadOfini(bytes);
  return { doc, state: json.state };
}

// ==================================================================== bindings

class BaseBinding {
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

class TreeBinding extends BaseBinding {
  constructor(mgr, doc, opts) {
    super(mgr, doc, opts);
    this.kind = "tree";
    this.cache = new WeakMap();
    this.graveyard = new Map();
    this.stories = new RecentWrites(); // what was typed lately (collab/merge3.js)
    this.localWrites = new Map(); // `${id}|${field}` → time of my last write
    this.lastSnapshot = 0;
    const rebase = (cur, from, to) => rebaseValue(cur, from, to); // Undo takes back my words, not those of the others
    doc.rebaseStory = rebase;
    this.offs.push(() => doc.rebaseStory === rebase && delete doc.rebaseStory);
    const flat = flattenDoc(doc, this.cache);
    this.crdt = opts.state ? TreeCRDT.fromJSON(opts.state, opts.site) : TreeCRDT.fromFlat(flat, opts.site);
    this.crdt.site = opts.site;
    if (opts.state) this.#apply(null, true); // the received document and the state must agree exactly
    this.prev = new Set(flattenDoc(doc, this.cache).keys());
    // pixel layers' bitmaps (collab/pixel-sync.js): changed 128 px tiles are sent after each local step
    this.px = new PixelSync(opts.site);
    this.dirtyPx = new Set();
    this.waitingPx = new Map(); // layer id → tiles that arrived before the layer itself
    for (const [id, canvas] of doc.pixels) this.#baseline(id, canvas);
    this.offs.push(
      doc.on("change", (ev) => {
        if (this.applying || ev?.remote) return;
        for (const n of ev?.nodes || []) if (n && (n.type === "pixel" || doc.pixels.has(n.id))) this.dirtyPx.add(n.id);
        this.schedule();
      }),
    );
  }

  #baseline(id, canvas) {
    try {
      if (canvas?.width && canvas.height) this.px.baseline(id, ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height));
    } catch (e) {
      log.warn("collab", `Pixel layer not readable for live editing: ${e.message}`);
    }
  }

  stateJSON() {
    return this.crdt.toJSON();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const flat = flattenDoc(this.doc, this.cache);
    const ops = diffOps(this.crdt, flat, this.prev);
    if (ops.length) {
      if (!this.canEdit) {
        this.denied();
        this.#apply(null, true); // roll the document back to the shared state (no history entry)
      } else {
        this.prev = new Set(flat.keys());
        const stamped = this.#write(ops);
        const now = Date.now();
        for (const op of stamped) this.localWrites.set(`${op.id}|${op.f || "#"}`, now);
        if (this.localWrites.size > 5000) this.localWrites.clear();
        this.send({ doc: this.doc.id, kind: "tree" }, stamped);
      }
    }
    this.#flushPixels();
  }

  recent() {
    return this.stories;
  }

  places() {
    const out = new Map();
    for (const [id, pos, live, props] of this.crdt.toJSON().e) out.set(id, new Map([["#live", live && !live[0] ? "0" : "1"], ["#in", pos ? pos[0] : ""], ...props.map(([f, v]) => [f, v])]));
    for (const [id, l] of this.px.layers) for (const [tile, hash] of l.hashes) out.get(id)?.set(`#px ${tile}`, String(hash));
    return out;
  }
  nameOf(id) {
    const n = this.doc.find(id);
    if (n) return n.name || n.type;
    const name = this.crdt.propsOf(id)?.get?.("name");
    return name ? JSON.parse(name) : "";
  }

  #story(id) {
    const v = this.crdt.entry(id).props.get("story")?.v;
    return v ? JSON.parse(v) : null;
  }

  /** Applies my own ops and remembers what I typed. */
  #write(ops) {
    for (const op of ops) if (op.o === "set" && op.f === "story") this.stories.note(op.id, this.#story(op.id), op.v, true);
    return this.crdt.applyLocal(ops);
  }

  /** What I typed goes on top of a story that replaced it without knowing it: ops to send. */
  #mergeStory(id, since, site) {
    const v = this.stories.resolve(id, this.#story(id), { since, mineFirst: this.site < site });
    if (v === undefined || !this.canEdit) return [];
    const ops = this.#write([{ o: "set", id, f: "story", v }]);
    this.send({ doc: this.doc.id, kind: "tree" }, ops);
    return ops;
  }

  mergeOnto(since) {
    if (!this.canEdit) return;
    const ids = this.stories.own(since);
    const ops = ids.map((id) => [id, this.#mergeStory(id, since, "")]).filter(([, l]) => l.length);
    const done = new Map(ops.map(([id, l]) => [id, l[0]]));
    if (!done.size) return;
    this.forgetSent((op) => op.f === "story" && done.has(op.id) && op !== done.get(op.id));
    this.#apply(new Set(done.keys()), false);
  }

  /** Changed tiles of the pixel layers touched since the last flush (after the tree ops, so new layers exist first). */
  #flushPixels() {
    if (!this.dirtyPx.size) return;
    const ids = [...this.dirtyPx];
    this.dirtyPx.clear();
    if (!this.canEdit) {
      // a bitmap cannot be rolled back tile by tile here: fetch the shared state instead (not for the sharer)
      this.denied();
      if (this.owner !== this.site && Date.now() - (this.lastPxResync || 0) > 10_000) {
        this.lastPxResync = Date.now();
        this.mgr.resync(this.doc.id).catch(() => {});
      }
      return;
    }
    const ops = [];
    for (const id of ids) {
      const canvas = this.doc.pixels.get(id);
      if (!canvas || !this.doc.find(id)) {
        this.px.forget(id);
        continue;
      }
      try {
        ops.push(...this.px.local(id, ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height)));
      } catch (e) {
        log.warn("collab", `Pixel layer not sent: ${e.message}`);
      }
    }
    this.send({ doc: this.doc.id, kind: "pixel" }, ops);
  }

  #receivePixels(sender, msg) {
    if (this.dropWhilePaused(msg)) return;
    const ops = [];
    for (const op of msg.ops) {
      try {
        ops.push(validatePixelOp(op));
      } catch (e) {
        log.warn("collab", `Rejected a live pixel edit: ${e.message}`);
      }
    }
    if (!ops.length) return;
    this.flush(); // my own pending tiles first, so their hashes are current
    const touched = new Set();
    for (const op of ops) this.#applyTile(op, touched);
    if (touched.size) this.#pixelsChanged(touched);
  }

  #applyTile(op, touched) {
    const doc = this.doc;
    const node = doc.find(op.id);
    if (!node) {
      // the layer is still on its way (tree ops and pixel tiles travel in separate messages)
      const list = this.waitingPx.get(op.id) || [];
      if (list.length < 4096 && this.waitingPx.size < 256) this.waitingPx.set(op.id, [...list, op]);
      return;
    }
    const r = this.px.remote(op);
    if (!r.apply) return;
    let canvas = doc.pixels.get(op.id);
    if (!canvas || canvas.width !== op.W || canvas.height !== op.H) {
      const next = createCanvas(op.W, op.H);
      if (canvas) ctx2d(next).drawImage(canvas, 0, 0); // tiles of the new size arrive one by one
      doc.pixels.set(op.id, (canvas = next));
    }
    try {
      const ctx = ctx2d(canvas);
      ctx.putImageData(new ImageData(decodeTile(op), op.w, op.h), op.x, op.y);
      this.px.applied(op, ctx.getImageData(op.x, op.y, op.w, op.h).data);
      touched.add(node);
    } catch (e) {
      log.warn("collab", `A live pixel edit could not be applied: ${e.message}`);
    }
  }

  /** Tiles that waited for their layer, once tree ops created it. */
  #drainWaitingPixels() {
    if (!this.waitingPx.size) return;
    const touched = new Set();
    for (const [id, ops] of [...this.waitingPx]) {
      if (!this.doc.find(id)) continue;
      this.waitingPx.delete(id);
      for (const op of ops) this.#applyTile(op, touched);
    }
    if (touched.size) this.#pixelsChanged(touched);
  }

  #pixelsChanged(nodes) {
    const doc = this.doc;
    this.applying = true;
    this.mgr.c.applyingRemote = true;
    try {
      for (const n of nodes) doc.touch(n);
      doc.rev++;
      doc.modifiedAt = Date.now();
      doc.saved = false;
      doc.emit("change", { nodes: [...nodes], structure: false, meta: false, label: "Edit together", remote: true });
    } finally {
      this.applying = false;
      this.mgr.c.applyingRemote = false;
    }
    this.app.emit("docchange", { remote: true });
  }

  receive(sender, msg) {
    if (msg.kind === "pixel") return this.#receivePixels(sender, msg);
    if (msg.kind !== "tree" || this.dropWhilePaused(msg)) return;
    let ops;
    try {
      ops = msg.ops.map(validateTreeOp);
    } catch (e) {
      log.warn("collab", `Rejected a live edit: ${e.message}`);
      return;
    }
    this.flush(); // my pending edits first, so the diff base stays exact
    const changed = new Set();
    const lost = [];
    const now = Date.now();
    for (const op of ops) {
      const text = op.f === "story" && op.o === "set";
      const before = text ? this.#story(op.id) : null;
      const r = this.crdt.apply(op, sender);
      if (text && r.fields.length && !this.replaying) {
        const mine = this.#mergeStory(op.id, now - MERGE_WINDOW_MS, sender);
        this.stories.note(op.id, before, this.#story(op.id), false);
        if (mine.length) r.overwrote.length = 0; // both changes are there
      }
      for (const f of r.fields) changed.add(op.id);
      if (r.structural) changed.add(op.id);
      for (const o of r.overwrote) {
        // my recent value of this very field (or my recent restore/move of this entry) was replaced by theirs
        const when = this.localWrites.get(`${op.id}|${o.field === "#live" ? "#" : o.field}`);
        if (when && now - when < CONFLICT_WINDOW_MS && o.site === this.site) lost.push({ id: op.id, field: o.field });
      }
    }
    if (lost.length && !this.replaying) this.#conflict(sender, lost);
    this.#apply(changed, false);
    this.#drainWaitingPixels();
    if (this.missingAssets().length) this.mgr.needAssets(this.doc.id, sender);
  }

  /** Pictures that are in the document without their bytes. */
  missingAssets() {
    return Object.keys(this.doc.assets || {}).filter((id) => !this.doc.assets[id]?.bytes);
  }

  /** Takes only the bytes that are missing here from somebody's document. */
  takeAssets(fresh) {
    let some = false;
    for (const id of this.missingAssets()) {
      const a = fresh.assets?.[id];
      if (!a?.bytes) continue;
      this.doc.assets[id] = a;
      some = true;
    }
    if (some) this.#apply(null, true);
  }

  #apply(changed, full) {
    const doc = this.doc;
    const typing = this.app.doc === doc ? this.app.textEditor : null; // the caret of the text tool
    const story = () => (typing ? doc.stories[typing.node.storyId]?.story : null);
    const was = story();
    const textBefore = was ? plainText(was) : "";
    this.applying = true;
    this.mgr.c.applyingRemote = true;
    try {
      const r = applyView(doc, this.crdt, { graveyard: this.graveyard, changed: full ? null : changed });
      const now = story();
      if (was && now && now !== was) {
        const text = plainText(now);
        for (const k of ["caret", "anchor"]) typing[k] = mapOffset(textBefore, text, typing[k]);
      }
      this.prev = new Set(flattenDoc(doc, this.cache).keys());
      if (r.structure) dlState.version++;
      doc.rev++;
      doc.modifiedAt = Date.now();
      doc.saved = false;
      const sel = this.app.doc === doc ? this.app.selection.filter((n) => doc.find(n.id) === n) : null;
      if (sel && sel.length !== this.app.selection.length) this.app.select(sel);
      if (this.app.page && this.app.doc === doc && !doc.pages.includes(this.app.page) && !doc.masters.includes(this.app.page)) this.app.setActivePage(doc.pages[0]);
      doc.emit("change", { nodes: r.nodes, structure: r.structure, meta: r.meta, label: "Edit together", remote: true });
    } finally {
      this.applying = false;
      this.mgr.c.applyingRemote = false;
    }
  }

  /** A remote edit replaced something I just changed: keep my version as an automatic version, tell me. */
  #conflict(sender, lost) {
    this.conflicts += lost.length;
    const now = Date.now();
    const node = this.doc.find(lost[0].id);
    const what = node ? node.name || node.type : t("the document");
    this.app.toast(t("{name} changed “{what}” right after you; their change is shown. Your version is kept in Versions.", { name: this.mgr.name(sender), what }), "warning", 6000, { label: t("Versions"), run: () => this.app.run("collab.versions") });
    if (now - this.lastSnapshot < CONFLICT_SNAPSHOT_EVERY_MS) return;
    this.lastSnapshot = now;
    // capture synchronously (before the remote edit is applied), save asynchronously
    const json = this.doc.toJSON();
    const pixels = new Map(this.doc.pixels);
    const assets = { ...this.doc.assets };
    Promise.resolve().then(async () => {
      const copy = Doc.fromJSON(json);
      copy.pixels = pixels;
      for (const [id, a] of Object.entries(assets)) if (copy.assets[id]) copy.assets[id] = a;
      await this.mgr.c.saveVersion(copy, { auto: true, reason: "merge", name: t("Before merging an edit from {name}", { name: this.mgr.name(sender) }) });
    }).catch((e) => log.warn("collab", `Pre-merge version failed: ${e.message}`));
  }

  /** Resync: adopt a fresh state from the owner (also brings pixel bitmaps and image data). */
  replaceState(fresh, state) {
    this.crdt = TreeCRDT.fromJSON(state, this.site);
    for (const [id, c] of fresh.pixels) {
      this.doc.pixels.set(id, c);
      this.#baseline(id, c);
    }
    for (const [id, a] of Object.entries(fresh.assets)) if (a.bytes) this.doc.assets[id] = a;
    this.dropped = 0;
    this.#apply(null, true);
    this.#drainWaitingPixels();
    this.mgr.changed();
  }
}

/**
 * Office Suite apps and Scene documents: keyed records through the app's collabAdapter, merged by
 * collab/office-sync.js (last writer wins per record; local edits are diffed against the last model seen, Undo/Redo
 * revert only the user's own records, media bytes travel as chunk records).
 */
class OfficeBinding extends BaseBinding {
  constructor(mgr, doc, opts) {
    super(mgr, doc, opts);
    this.kind = "office";
    this.adapter = officeAdapter(doc);
    if (!this.adapter) throw new Error(t("This document cannot be edited together."));
    const prj = doc.office;
    if (prj.model?._raw && typeof this.adapter.prepare === "function") this.adapter.prepare(prj);
    this.sync = new OfficeSync(this.adapter, prj.model, { site: opts.site, state: opts.state || null });
    this.warnedSkipped = 0;
    if (opts.state) this.#set(this.sync.replaceState(opts.state, prj.model));
    // Undo/Redo of the user's own steps apply on top of the current model (core/office.js ▸ commitOffice)
    const hook = (cur, from, to) => this.sync.rebase(cur, from, to);
    prj.rebase = hook;
    this.offs.push(() => {
      if (prj.rebase === hook) prj.rebase = null;
    });
    this.offs.push(prj.on("change", (info) => !this.applying && info?.origin !== "collab" && this.schedule()));
  }

  stateJSON() {
    return this.sync.stateJSON();
  }

  places() {
    const { map } = this.sync.stateJSON();
    return new Map(Object.entries(map).filter(([, e]) => e.v !== null && e.v !== undefined).map(([k, e]) => [k, new Map([["v", JSON.stringify(e.v)]])]));
  }
  nameOf(key) {
    const v = this.sync.crdt.map.get(key)?.v;
    const text = v && typeof v === "object" ? v.name || v.title || (typeof v.text === "string" ? v.text : "") || (Array.isArray(v.runs) ? v.runs.map((r) => r.text || "").join("") : "") : "";
    return typeof text === "string" ? cleanText(text.replace(/<[^>]*>/g, " "), 40) : "";
  }
  recent() {
    return this.sync.recent;
  }
  mergeOnto(since) {
    if (!this.canEdit) return;
    const r = this.sync.mergeOnto(since, this.doc.office.model);
    if (!r.ops.length) return;
    this.forgetSent((op) => r.keys.has(op.k));
    this.send({ doc: this.doc.id, kind: "office" }, r.ops);
    this.#set(r.model);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const prj = this.doc.office;
    if (!this.canEdit) {
      if (!this.sync.dirty(prj.model)) return;
      this.denied();
      this.#set(this.sync.rollback(prj.model)); // roll back to the shared state (no history entry)
      return;
    }
    const ops = this.sync.local(prj.model);
    if (this.sync.skipped > this.warnedSkipped) {
      this.warnedSkipped = this.sync.skipped;
      this.app.toast("A change is too large to send live (for example a very long drawing). Others get it with Resync.", "warning", 6000);
    }
    this.send({ doc: this.doc.id, kind: "office" }, ops);
    // something others made may fit again now (a clip on a track whose deletion was undone)
    if (this.adapter.retryAfterLocal && ops.length && this.sync.unapplied.size) this.#set(this.sync.remote([], prj.model).model);
  }

  receive(sender, msg) {
    if (msg.kind !== "office" || this.dropWhilePaused(msg)) return;
    // validate op by op: one malformed or oversized record no longer throws away the whole message
    const ops = [];
    for (const op of msg.ops) {
      try {
        ops.push(validateRecordOp(op));
      } catch (e) {
        log.warn("collab", `Rejected a live edit: ${e.message}`);
      }
    }
    if (!ops.length) return;
    this.flush();
    const r = this.sync.remote(ops, this.doc.office.model, { site: sender, merge: this.canEdit && !this.replaying });
    this.send({ doc: this.doc.id, kind: "office" }, r.ops);
    if (r.lost && !this.replaying) this.app.toast(t("{name} changed something you just edited; their change is shown.", { name: this.mgr.name(sender) }), "warning", 5000);
    this.#set(r.model);
  }

  /** Shows a model produced from the shared view (outside the history; views keep their caret through `prev`). */
  #set(model) {
    const prj = this.doc.office;
    if (!model || model === prj.model) return;
    const prev = prj.model;
    this.applying = true;
    try {
      prj.set(model, { origin: "collab", label: "Edit together", remote: true, prev, sel: remoteSel(this.app, this.doc, prev, model) });
    } catch (e) {
      log.warn("collab", `A live edit could not be applied: ${e.message}`);
    } finally {
      this.applying = false;
    }
    this.doc.saved = false;
    this.app.emit("docchange", { remote: true });
  }

  replaceState(fresh, state) {
    this.dropped = 0;
    // media bytes the snapshot brings (images above the inline size that had not arrived yet)
    const media = fresh?.office?.model?.media;
    const prj = this.doc.office;
    if (media && prj.model?.media) {
      let patched = null;
      for (const [id, m] of Object.entries(prj.model.media)) if (m && !(m.bytes instanceof Uint8Array) && media[id]?.bytes instanceof Uint8Array) (patched ||= { ...prj.model.media })[id] = { ...m, bytes: media[id].bytes, missing: undefined };
      if (patched) this.#set({ ...prj.model, media: patched });
    }
    this.#set(this.sync.replaceState(state, prj.model));
    this.mgr.changed();
  }
}

/** The word processor's caret follows its paragraph when other people insert or delete paragraphs above it. */
function remoteSel(app, doc, prev, next) {
  const ed = officeKindOf(doc) === "document" && app.officeUI?.doc === doc ? app.officeUI.editor : null;
  const sel = ed?.sel;
  if (!sel?.anchor?.path || !Array.isArray(prev?.blocks) || !Array.isArray(next?.blocks)) return null;
  const map = (p) => {
    const path = [...p.path];
    const was = prev.blocks[path[0]];
    path[0] = remapBlockIndex(prev.blocks, next.blocks, path[0]);
    const now = next.blocks[path[0]];
    // somebody wrote in the same paragraph: the caret stays behind its character
    if (path.length === 1 && was !== now && was?.runs && now?.runs) return { path, offset: mapOffset(paraText(was), paraText(now), p.offset) };
    return { ...p, path };
  };
  return { anchor: map(sel.anchor), focus: map(sel.focus) };
}

export class TextBinding extends BaseBinding {
  constructor(mgr, doc, opts) {
    super(mgr, doc, opts);
    this.kind = "text";
    this.web = doc.web;
    this.files = new Map(); // path → TextCRDT
    this.dirty = new Set();
    if (opts.state) {
      for (const [path, st] of Object.entries(opts.state.files || {})) this.files.set(path, TextCRDT.fromJSON(st, opts.site));
    } else {
      const hidden = new Set(this.web.secrets); // files with keys of a folder on disk are not shared
      for (const [path, f] of this.web.files) if (!hidden.has(path) && typeof f.text === "string" && f.text.length <= TEXT_LIMITS.docChars) this.files.set(path, TextCRDT.fromText(f.text, opts.site));
    }
    for (const c of this.files.values()) c.site = opts.site;
    this.offs.push(
      this.web.on("text", ({ path, origin }) => {
        if (this.applying || origin === "collab" || this.web.secrets?.includes(path)) return;
        this.dirty.add(path);
        this.schedule();
      }),
    );
  }

  places() {
    return new Map([...this.files].map(([path, c]) => [path, new Map([["text", JSON.stringify(c.text())]])]));
  }

  stateJSON() {
    const files = {};
    for (const [p, c] of this.files) files[p] = c.toJSON();
    return { files };
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const paths = [...this.dirty];
    this.dirty.clear();
    for (const path of paths) {
      const cur = this.web.has(path) && this.web.isText(path) ? this.web.text(path) : null;
      if (typeof cur !== "string" || cur.length > TEXT_LIMITS.docChars) continue;
      let crdt = this.files.get(path);
      if (!crdt) this.files.set(path, (crdt = new TextCRDT(this.site)));
      const d = textDiff(crdt.text(), cur);
      if (!d) continue;
      if (!this.canEdit) {
        this.denied();
        this.#write(path, [{ from: d.from, to: d.from + d.insert.length, insert: crdt.text().slice(d.from, d.to) }], false);
        continue;
      }
      const ops = [];
      if (d.to > d.from) ops.push(crdt.remove(d.from, d.to - d.from));
      for (let i = 0; i < d.insert.length; i += TEXT_LIMITS.insertChars) ops.push(crdt.insert(d.from + i, d.insert.slice(i, i + TEXT_LIMITS.insertChars)));
      this.send({ doc: this.doc.id, kind: "text", path }, ops.filter(Boolean));
    }
  }

  receive(sender, msg) {
    if (msg.kind !== "text" || !msg.path || this.dropWhilePaused(msg)) return;
    let ops;
    try {
      ops = msg.ops.map(validateTextOp);
    } catch (e) {
      log.warn("collab", `Rejected a live edit: ${e.message}`);
      return;
    }
    this.flush();
    const path = msg.path;
    let crdt = this.files.get(path);
    if (!crdt) {
      if (this.files.size >= 2000) return;
      this.files.set(path, (crdt = new TextCRDT(this.site)));
    }
    const changes = [];
    try {
      for (const op of ops) changes.push(...crdt.apply(op, sender).changes);
    } catch (e) {
      log.warn("collab", `Rejected a live edit: ${e.message}`);
      return;
    }
    if (crdt.length > TEXT_LIMITS.docChars) return log.warn("collab", "A shared file grew past the live-editing limit.");
    this.#write(path, changes);
  }

  /** Writes changes into the project and the editor without adding them to the editor's undo history. */
  #write(path, changes, fromRoom = true) {
    if (!changes.length) return;
    const web = this.web;
    // the room does not say whether a person or their AI agent wrote it. Once: what the person allows then stays allowed.
    if (fromRoom && !web.settings.agentChanged) markByAgent(web);
    this.applying = true;
    try {
      if (!web.has(path)) {
        try {
          web.create(path, "", { by: "collab" });
        } catch (e) {
          log.warn("collab", `A shared file could not be created: ${e.message}`);
          return;
        }
        if (!web.isText(path)) {
          web.remove(path); // only text files are live; others travel as snapshots
          return;
        }
      }
      const ed = this.app.codeUI?.doc === this.doc ? this.app.codeUI.editors : null;
      if (!(ed?.applyRemote && ed.applyRemote(path, changes))) web.setText(path, this.files.get(path).text(), "collab", "collab");
    } finally {
      this.applying = false;
    }
    this.doc.saved = false;
    this.app.emit("docchange", { remote: true });
  }

  replaceState(fresh, state) {
    this.files.clear();
    for (const [path, st] of Object.entries(state.files || {})) {
      const c = TextCRDT.fromJSON(st, this.site);
      this.files.set(path, c);
      const cur = this.web.has(path) ? this.web.text(path) : null;
      const d = textDiff(cur ?? "", c.text());
      if (d) this.#write(path, [d]);
    }
    this.dropped = 0;
    this.mgr.changed();
  }
}
