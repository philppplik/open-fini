// Per-run undo for concurrent Vibe chats, based on history entry tags (core/history.js `tag`). Pure.
//
// Every mutating tool call of a chat runs under the hub's write lock with `doc.history.tag = { chat, run }`, so the
// entries a run created carry its run id (sub-agents use their parent's run id). "Undo this run" then means: undo the
// applied entries tagged with that run. Because History is a linear stack, this is only correct while those entries
// are on TOP of the stack. If another chat (or the user) edited the document afterwards, undoing would also revert
// (or reorder) their work, so we refuse and explain instead of guessing. See docs/adr/0008-vibe-hub.md.
//
// Files of website projects are not in the document history: file-journal.js covers them, session.js puts both together.
//
// Public API: runSteps(history, runId), undoRunCheck(history, runId), undoRun(doc, runId), redoRunCheck(history, runId, n),
//             taskSteps(history, runId, taskId), undoTaskCheck(history, runId, taskId), undoTask(doc, runId, taskId)

import { t, t as tr } from "../i18n/index.js";

/** Step ids that count for nothing: undone on their own (checkpoints.js), and the entries that undid them. */
export function deadSteps(history) {
  const dead = new Set();
  for (let i = history.index - 1; i >= 0; i--) {
    const tag = history.entries[i].tag;
    if (tag?.undoes && !dead.has(tag.step)) dead.add(tag.step).add(tag.undoes);
  }
  return dead;
}

/** Number of applied entries of `runId` that are still in the history. */
export function runSteps(history, runId) {
  const dead = deadSteps(history);
  let n = 0;
  for (let i = 0; i < history.index; i++) if (history.entries[i].tag?.run === runId && !dead.has(history.entries[i].tag.step)) n++;
  return n;
}

/**
 * Can `runId` be undone right now?
 * @returns {{ok:boolean, steps:number, reason?:string, blockedBy?:'other'|'user'}}
 */
export function undoRunCheck(history, runId) {
  const steps = runSteps(history, runId);
  if (!steps) return { ok: false, steps: 0, reason: t("This run has no edits left in the document history (already undone, or trimmed by the history limit).") };
  // every applied entry above the run's first entry must belong to the run
  let first = -1;
  for (let i = 0; i < history.index; i++) {
    if (history.entries[i].tag?.run === runId) {
      first = i;
      break;
    }
  }
  for (let i = first; i < history.index; i++) {
    const { tag } = history.entries[i];
    if (tag?.run !== runId) {
      return { ok: false, steps, blockedBy: tag ? "other" : "user", reason: tag ? t("Another chat edited this document after this run. Undo that chat's run first (or use Ctrl+Z step by step).") : t("You edited this document after this run. Undo your own edits first (Ctrl+Z), then undo the run.") };
    }
  }
  return { ok: true, steps };
}

/**
 * Undoes every entry of `runId` when it is on top of the stack.
 * @param {{history:any, undo:()=>boolean}} doc
 * @returns {{undone:number, reason?:string}}
 */
export function undoRun(doc, runId) {
  const c = undoRunCheck(doc.history, runId);
  if (!c.ok) return { undone: 0, reason: c.reason };
  let n = 0;
  while (doc.history.index > 0 && doc.history.entries[doc.history.index - 1].tag?.run === runId) {
    if (!doc.undo()) break;
    n++;
  }
  return { undone: n };
}

/** Can the `n` undone entries of `runId` be redone (nothing was edited since)? */
export function redoRunCheck(history, runId, n) {
  const next = history.entries.slice(history.index, history.index + n);
  return next.length === n && next.every((e) => e.tag?.run === runId);
}

// ------------------------------------------------------------------ per task of a plan_work job
// Task agents tag their entries { run, task } (session.js #wrap). Tasks that share a target are serialized by the
// orchestrator, so in practice each task's entries sit together; the same top-of-stack rule as for runs applies.

const isTask = (tag, runId, taskId) => tag?.run === runId && tag?.task === taskId;

/** Number of applied entries of task `taskId` of run `runId` in the history. */
export function taskSteps(history, runId, taskId) {
  const dead = deadSteps(history);
  let n = 0;
  for (let i = 0; i < history.index; i++) if (isTask(history.entries[i].tag, runId, taskId) && !dead.has(history.entries[i].tag.step)) n++;
  return n;
}

/**
 * Can the edits of one task be undone right now?
 * @returns {{ok:boolean, steps:number, reason?:string, blockedBy?:'task'|'other'|'user'}}
 */
export function undoTaskCheck(history, runId, taskId) {
  const steps = taskSteps(history, runId, taskId);
  if (!steps) return { ok: false, steps: 0, reason: tr("This task has no edits left in the document history (already undone, never edited this document, or trimmed by the history limit).") };
  let first = 0;
  while (!isTask(history.entries[first].tag, runId, taskId)) first++;
  for (let i = first; i < history.index; i++) {
    const t = history.entries[i].tag;
    if (isTask(t, runId, taskId)) continue;
    if (t?.run === runId) return { ok: false, steps, blockedBy: "task", reason: t.task ? tr("Task “{task}” edited this document after this task. Undo it first.", { task: t.task }) : tr("The main chat edited this document after this task. Undo that first.") };
    return { ok: false, steps, blockedBy: t ? "other" : "user", reason: t ? tr("Another chat edited this document after this task. Undo that chat's run first (or use Ctrl+Z step by step).") : tr("You edited this document after this task. Undo your own edits first (Ctrl+Z), then undo the task.") };
  }
  return { ok: true, steps };
}

/**
 * Undoes every entry of one task when they are on top of the stack.
 * @param {{history:any, undo:()=>boolean}} doc
 * @returns {{undone:number, reason?:string}}
 */
export function undoTask(doc, runId, taskId) {
  const c = undoTaskCheck(doc.history, runId, taskId);
  if (!c.ok) return { undone: 0, reason: c.reason };
  let n = 0;
  while (doc.history.index > 0 && isTask(doc.history.entries[doc.history.index - 1].tag, runId, taskId)) {
    if (!doc.undo()) break;
    n++;
  }
  return { undone: n };
}
