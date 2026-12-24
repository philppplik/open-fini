// One checkpoint per change of the assistant: every tool call that changed something is a step that can be taken back on
// its own, also when later steps or edits of the person came after it. One log per hub (hub.steps). No DOM.
// See docs/adr/0043-vibe-steps-and-live-view.md.
//
// Public API
//   const rec = steps.begin({ chat, run, task?, call, name, input })   around one call, under the hub's write lock
//   rec.tag                                   history and journal tag of the call; rec.end() finishes the step
//   steps.on("step", step)                    a call changed something (also undo itself): the canvas marks use it
//   steps.ofRun(run) / steps.byCall(callId)   steps of the assistant, oldest first
//   steps.state(step)                         "done" | "undone" | "gone" (undone by hand, with its run, or too old)
//   await steps.plan(step)                    { parts, blockers }: what an undo writes, and what is in the way
//   await steps.undo(step, { withLater })     → { undone, blockers }; all or nothing; the undo is a step as well, so
//   await steps.bringBack(step)               undoing the undo puts the change back
//
// How a step is taken out of the middle. Nothing is rolled back and played again; the undo is a new edit on top:
//   * design documents (Vector, Pixel, Layout): the inverse of the step's own history ops, when no later op touched the
//     same property or layer (step-ops.js);
//   * models (Office, Scene, Proto, World) and project files: the state before the step plus every later change
//     (merge.js ▸ without). What a later change needs is a conflict.
// Invariants
//   - An edit of the person is never overwritten or lost: it is a later change like any other, and blocks if it must.
//   - An undo happens completely or not at all, in every document the step touched.
//   - Steps live in memory only and end with the document or the app, like the runs they belong to.
import { Emitter, uid } from "../core/util.js";
import { commitOffice } from "../core/office.js";
import { dangling, live, pointsTo, same, without } from "./merge.js";
import { N_ } from "../i18n/index.js";
import { builds, footprint, invert } from "./step-ops.js";

const LIMIT = 400;

/** Problems a model must not get from an undo: how many there are in `model`. */
const PROBLEMS = {
  proto: async (m) => (await import("../engine/proto/validate.js")).validate(m).errors.length,
  world: async (m) => (await import("../engine/world/validate.js")).validate(m).errors.length,
  // clips of one track never overlap
  scene: (m) => [m, ...Object.values(m.comps || {})].reduce((sum, seq) => {
    const ends = new Map();
    let n = 0;
    for (const c of Object.values(seq.clips || {}).sort((a, b) => a.start - b.start)) {
      if (c.start < (ends.get(c.track) ?? -Infinity) - 1e-6) n++;
      ends.set(c.track, Math.max(ends.get(c.track) ?? 0, c.start + c.dur));
    }
    return sum + n;
  }, 0),
  // formulas that name a sheet that is not there
  sheet: (m) => {
    const names = new Set((m.sheets || []).map((s) => s.name.toLowerCase()));
    let n = 0;
    for (const s of m.sheets || []) for (const c of Object.values(s.cells || {})) for (const [, a, b] of (c.f || "").matchAll(/(?:'((?:[^']|'')+)'|([\w.]+))!/g)) if (!names.has((a?.replaceAll("''", "'") || b).toLowerCase())) n++;
    return n;
  },
};
/** What follows from the rest of the model and is computed again. */
const SETTLE = {
  board: async (m) => (await import("../office/board/model.js")).layoutConnectors(m),
  sheet: (m) => (m.sheets.some((s) => s.id === m.active) ? m : { ...m, active: m.sheets[0]?.id }),
};

export class Checkpoints extends Emitter {
  constructor(app, files, { limit = LIMIT } = {}) {
    super();
    this.app = app;
    this.files = files;
    this.limit = limit;
    /** { id, chat, run, task, call, name, input, time, undoes?, undoneBy?, parts: [{ doc, ops, files, office?: { before, after }, created }] } */
    this.steps = [];
  }

  begin({ undoes, ...info }) {
    const id = uid("step");
    const tag = { chat: info.chat, run: info.run, step: id, ...(info.agent ? { agent: info.agent } : {}), ...(info.task ? { task: info.task } : {}), ...(undoes ? { undoes } : {}) };
    const before = new Map((this.app.docs || []).map((d) => [d, d.office?.model]));
    let open = true;
    return {
      tag,
      end: () => {
        if (!open) return null;
        open = false;
        const inFiles = new Set(this.files.stepDocs(id));
        const parts = [];
        for (const doc of this.app.docs || []) {
          const created = !before.has(doc);
          const ops = doc.history.entries.filter((e) => e.tag?.step === id).length;
          const model = doc.office?.model;
          const office = !created && model !== before.get(doc) && before.get(doc) ? { before: before.get(doc), after: model } : null;
          if (ops || office || created || inFiles.has(doc)) parts.push({ doc, ops, office, files: inFiles.has(doc), created });
        }
        if (!parts.length) return null;
        const step = { ...info, id, undoes, time: Date.now(), parts };
        this.steps.push(step);
        if (this.steps.length > this.limit) this.steps.shift();
        this.emit("step", step);
        return step;
      },
    };
  }

  byId(id) {
    return this.steps.find((s) => s.id === id) || null;
  }
  byCall(call) {
    return this.steps.find((s) => s.call === call && !s.undoes) || null;
  }
  /** Steps with something to undo; a call that only opened a document has nothing. */
  ofRun(run) {
    return this.steps.filter((s) => s.run === run && !s.undoes && s.parts.some((p) => p.ops || p.office || p.files));
  }

  #applied(step) {
    return step.parts.some(({ doc, ops, files }) => this.app.docs.includes(doc) && ((ops && doc.history.entries.some((e, i) => i < doc.history.index && e.tag?.step === step.id)) || (files && this.files.stepDocs(step.id).includes(doc))));
  }
  #undone(step) {
    return !!step.undoneBy && !this.#undone(step.undoneBy) && this.#applied(step.undoneBy);
  }
  state(step) {
    return this.#undone(step) ? "undone" : this.#applied(step) ? "done" : "gone";
  }

  // ------------------------------------------------------------ what an undo would do

  /**
   * blockers: { by: "step", step } a later step that builds on this one · { by: "undone", step } an undone step that has to
   * come back first · { by: "chat" } · { by: "user", path? } · { by: "closed", doc } · { by: "lost" } · { by: "last" } (page)
   */
  async plan(step) {
    const parts = [];
    const blockers = [];
    const block = (b) => {
      if (!blockers.some((x) => x.by === b.by && x.step === b.step && x.path === b.path)) blockers.push(b);
    };
    const blame = (later, extra) => {
      const s = later && this.byId(later.step || later.id || later);
      if (!s) return block({ by: later?.chat && later.chat !== step.chat ? "chat" : "user", ...extra });
      if (s.chat !== step.chat) return block({ by: "chat", ...extra });
      const back = s.undoes && this.byId(s.undoes);
      block(back ? { by: "undone", step: back } : { by: "step", step: s });
    };
    for (const part of step.parts) {
      const { doc } = part;
      if (!part.ops && !part.office && !part.files) continue;
      if (!this.app.docs.includes(doc)) {
        block({ by: "closed", doc });
        continue;
      }
      const out = { doc };
      if (part.files) {
        const p = this.files.planStep(step.id, doc);
        for (const b of p.blocked) b.lost || b.taken ? block({ by: b.lost ? "lost" : "user", path: b.path }) : blame(b.by, { path: b.path });
        if (p.items.length) out.files = p;
      }
      if (part.office) await this.#planModel(step, part, out, blame);
      else if (part.ops) this.#planOps(step, part, out, blame, block);
      if (out.files || out.model || out.ops) parts.push(out);
    }
    return { parts, blockers };
  }

  async #planModel(step, { doc, office }, out, blame) {
    const now = doc.office.model;
    const later = this.steps.slice(this.steps.indexOf(step) + 1).flatMap((s) => s.parts.filter((p) => p.doc === doc && p.office).map((p) => ({ id: s.id, undoes: s.undoes, ...p.office })));
    const r = without(office, later, now);
    if ("by" in r) return blame(r.by?.id);
    const { kind } = doc.office;
    const value = (await SETTLE[kind]?.(r.value)) || r.value;
    if (same(value, now)) return;
    const alive = live(later).reverse();
    const orphans = dangling(now, value);
    if (orphans.length) return blame(alive.find((l) => orphans.some((id) => pointsTo(l.after, id) && !pointsTo(l.before, id)))?.id);
    if (PROBLEMS[kind] && (await PROBLEMS[kind](value)) > (await PROBLEMS[kind](now))) return blame(alive[0]?.id);
    out.model = value;
  }

  #planOps(step, { doc, ops }, out, blame, block) {
    const h = doc.history;
    const isMine = (e) => e.tag?.step === step.id;
    const applied = h.entries.slice(0, h.index);
    const mine = applied.filter(isMine);
    if (!mine.length) return;
    if (h.entries.filter(isMine).length < ops) return block({ by: "lost" });
    const base = footprint(mine.flatMap((e) => e.ops));
    for (const e of live(applied.slice(applied.indexOf(mine[0])).filter((x) => !isMine(x)), (x) => x.tag?.step && { id: x.tag.step, undoes: x.tag.undoes })) if (builds(base, footprint(e.ops))) blame(e.tag);
    if (doc.pages.length === 1 && base.some(([x, key]) => key === "new" && x === doc.pages[0])) block({ by: "last" });
    out.ops = mine.flatMap((e) => e.ops).reverse();
  }

  // ------------------------------------------------------------ undo

  /** `withLater`: later steps of the assistant that build on this one are undone first (after asking the person). */
  async undo(step, { withLater = false } = {}) {
    const first = [];
    let plan = await this.plan(step);
    while (withLater && plan.blockers.length && plan.blockers.every((b) => b.by === "step")) {
      const next = plan.blockers.map((b) => b.step).sort((a, b) => this.steps.indexOf(b) - this.steps.indexOf(a))[0];
      const r = await this.undo(next, { withLater });
      if (!r.undone) {
        plan = { parts: [], blockers: r.blockers };
        break;
      }
      first.push(next);
      plan = await this.plan(step);
    }
    if (plan.blockers.length || !plan.parts.length) {
      for (const s of first.reverse()) await this.bringBack(s);
      return { undone: 0, blockers: plan.blockers };
    }
    const rec = this.begin({ chat: step.chat, run: step.run, task: step.task, name: step.name, undoes: step.id });
    try {
      for (const { doc, files } of plan.parts) if (files) this.files.undoStep(step.id, files, rec.tag); // may fail, and then puts its files back
      for (const { doc, model, ops } of plan.parts) {
        doc.history.tag = rec.tag;
        try {
          const label = N_("Undo AI step");
          if (model) commitOffice(doc, label, model);
          else if (ops) doc.tx(label, () => ops.forEach((op) => invert(doc, op)));
        } finally {
          doc.history.tag = null;
        }
      }
    } finally {
      const done = rec.end();
      if (done) step.undoneBy = done;
    }
    this.app.emit("docchange", {});
    return { undone: 1 + first.length, blockers: [] };
  }

  bringBack(step) {
    return this.#undone(step) ? this.undo(step.undoneBy) : Promise.resolve({ undone: 0, blockers: [] });
  }
}
