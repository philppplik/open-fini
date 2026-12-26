// Undo/redo history. An entry is a list of reversible ops: {undo(), redo()} plus an
// approximate byte cost so pixel-heavy histories can be capped on low-memory devices.
import { Emitter } from "./util.js";
import { personActing } from "./person.js";

/** Is this a step of an external agent (src/mcp/runner.js)? */
export const byAgent = (e) => String(e?.tag?.chat || "").startsWith("mcp:");

export class History extends Emitter {
  /** @param {{limitBytes?:number, limitEntries?:number}} [o] */
  constructor({ limitBytes = 96 * 1024 * 1024, limitEntries = 200 } = {}) {
    super();
    this.entries = [];
    this.index = 0; // number of applied entries
    this.limitBytes = limitBytes;
    this.limitEntries = limitEntries;
    this.bytes = 0;
    // Optional ambient tag stamped on every entry pushed while it is set (e.g. { chat, run } of the Vibe chat that
    // holds the document write lock). Entries with different tags never coalesce. See docs/adr/0008-vibe-hub.md.
    this.tag = null;
    /** Runs (tag.run) that lost applied entries to the limits or clear(): they can no longer be undone completely. */
    this.trimmedRuns = new Set();
    /** While an agent's call runs nothing is dropped: the call becomes one step when it ends (`settle`). */
    this.holding = false;
    /** Steps the person made while the agent's call runs. They have no tag and are never joined with the agent's. */
    this.personSteps = 0;
    /** The person's steps are in no version yet: agents may use twice the bytes before the oldest steps go. */
    this.grace = false;
  }

  get canUndo() {
    return this.index > 0;
  }
  get canRedo() {
    return this.index < this.entries.length;
  }

  /** Adds an already-applied entry. A `key` merges consecutive entries (slider drags etc.). */
  push(entry) {
    // drop the redo tail
    for (let i = this.entries.length - 1; i >= this.index; i--) this.bytes -= this.entries[i].bytes || 0;
    this.entries.length = this.index;
    const last = this.entries[this.entries.length - 1];
    const now = Date.now();
    if (this.holding && personActing()) {
      Object.assign(entry, { tag: null, person: true });
      this.personSteps++;
    }
    if (entry.tag === undefined && this.tag) entry.tag = this.tag;
    if (entry.key && last && last.key === entry.key && now - last.time < 1200 && (last.tag || null) === (entry.tag || null)) {
      last.ops.push(...entry.ops);
      if (entry.touched && last.touched) for (const n of entry.touched) last.touched.add(n);
      last.structure = last.structure || entry.structure;
      last.meta = last.meta || entry.meta;
      last.bytes = (last.bytes || 0) + (entry.bytes || 0);
      this.bytes += entry.bytes || 0;
      last.time = now;
    } else {
      entry.time = now;
      this.entries.push(entry);
      this.index = this.entries.length;
      this.bytes += entry.bytes || 0;
    }
    this.#trim();
    this.emit("change", this);
  }

  /** Ends `holding`. */
  settle() {
    this.holding = false;
    this.#trim();
    this.emit("change", this);
  }

  /** Joins neighboring steps of agents, oldest first, so that agents never push out the steps of the person. */
  #joinAgentSteps() {
    for (let i = 0; i + 1 < this.index && this.entries.length > this.limitEntries; ) {
      const [a, b] = [this.entries[i], this.entries[i + 1]];
      if (!byAgent(a) || !byAgent(b)) {
        i++;
        continue;
      }
      for (const e of [a, b]) if (e.tag.run) this.trimmedRuns.add(e.tag.run);
      const same = a.tag.chat === b.tag.chat;
      this.entries.splice(i, 2, {
        label: b.label, ops: [...a.ops, ...b.ops], bytes: (a.bytes || 0) + (b.bytes || 0), key: null, time: b.time,
        tag: { chat: same ? a.tag.chat : "mcp:several", name: same ? b.tag.name : "several agents" },
        touched: new Set([...(a.touched || []), ...(b.touched || [])]), structure: !!(a.structure || b.structure), meta: !!(a.meta || b.meta),
      });
      this.index--;
    }
  }

  #trim() {
    if (this.holding) return;
    if (this.entries.length > this.limitEntries) this.#joinAgentSteps();
    // steps of agents do not count: after the joining there is at most one between two others
    let count = this.entries.length > this.limitEntries ? this.entries.filter((e) => !byAgent(e)).length : 0;
    const limitBytes = this.limitBytes * (this.grace ? 2 : 1);
    while (this.entries.length > 1 && (count > this.limitEntries || this.bytes > limitBytes)) {
      if (!byAgent(this.entries[0])) count--;
      const e = this.entries.shift();
      if (this.index && e.tag?.run) this.trimmedRuns.add(e.tag.run);
      this.bytes -= e.bytes || 0;
      this.index = Math.max(0, this.index - 1);
    }
  }

  undo() {
    if (!this.canUndo) return null;
    const e = this.entries[--this.index];
    for (let i = e.ops.length - 1; i >= 0; i--) e.ops[i].undo();
    this.emit("change", this);
    return e;
  }

  redo() {
    if (!this.canRedo) return null;
    const e = this.entries[this.index++];
    for (const op of e.ops) op.redo();
    this.emit("change", this);
    return e;
  }

  /** Joins the newest step into the one before it; it keeps the name of the newest. */
  joinLast() {
    const b = this.entries[this.index - 1], a = this.entries[this.index - 2];
    if (!a) return;
    a.ops.push(...b.ops);
    for (const n of b.touched || []) a.touched?.add(n);
    Object.assign(a, { label: b.label, bytes: (a.bytes || 0) + (b.bytes || 0), time: b.time, structure: a.structure || b.structure, meta: a.meta || b.meta });
    this.entries.splice(this.index - 1, 1);
    this.index--;
    this.emit("change", this);
  }

  /** Forgets the steps that could be repeated. */
  dropRedo() {
    for (const e of this.entries.splice(this.index)) this.bytes -= e.bytes || 0;
    this.emit("change", this);
  }

  clear() {
    for (const e of this.entries.slice(0, this.index)) if (e.tag?.run) this.trimmedRuns.add(e.tag.run);
    this.entries = [];
    this.index = 0;
    this.bytes = 0;
    this.emit("change", this);
  }

  /** Jumps to a state: `index` entries applied. */
  goto(index) {
    while (this.index > index && this.canUndo) this.undo();
    while (this.index < index && this.canRedo) this.redo();
  }
}
