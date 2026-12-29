// Undo and redo of Vibe runs as the user sees it: the same questions and messages from the Activity panel, the chat,
// the diff dialog, /undo, the menu command and the bar after a quick action. The work is in vibe/session.js.
import { t } from "../../i18n/index.js";
import { confirmDialog } from "../dialogs.js";

/** Undo and redo in folders on disk: looks at the disk first, and writes the restored files after. */
async function onDisk(app, run) {
  const docs = app.docs.filter((d) => d.web?.disk);
  if (!docs.length) return run();
  const { withDisk } = await import("../../vibe/disk-files.js");
  await Promise.all(docs.map((d) => d.web.sync()));
  let n = 0;
  try {
    await withDisk(docs, null, () => (n = run()));
  } catch (err) {
    app.toast(err.message, "danger", 7000);
  }
  return n;
}

/**
 * Undoes the newest `count` runs of a chat, newest first. When something was changed after a run, the user decides
 * whether the rest is undone; nothing is ever undone partly without asking. Returns the number of changes undone.
 */
export async function undoRuns(app, session, count = 1) {
  let n = 0;
  let runs = 0;
  let alone = false; // the last run went step by step: the reason why it did not go as a whole does not matter
  for (let k = 0; k < count; k++) {
    const rec = session.runs.at(-1);
    let d = await onDisk(app, () => session.undoLastRun());
    let u = session.lastUndo;
    // something came after the run: its steps can still go one by one, and the later work stays
    alone = false;
    if (!d && rec && session.runs.at(-1) === rec && !session.running) {
      d = (await session.undoRunAlone()).undone;
      if (d) {
        n += d;
        runs++;
        alone = true;
        continue;
      }
    }
    if (!d && u?.partial) {
      const go = await confirmDialog({ title: t("Undo the rest of this run?"), message: `${session.lastUndoError}\n\n${t("Nothing has been undone yet. You can undo everything else and keep these as they are.")}`, ok: t("Undo the rest") });
      if (!go) break;
      d = await onDisk(app, () => session.undoLastRun({ partial: true }));
      u = session.lastUndo;
    }
    if (!d && u?.reason && !u.already) break;
    if (d) runs++;
    n += d;
  }
  const why = alone ? "" : session.lastUndoError;
  if (n) app.toast(`${t("{n, plural, one {Undid # change} other {Undid # changes}}", { n })} (${t("{n, plural, one {# run} other {# runs}}", { n: runs })}).${why ? `\n${why}` : ""}`, why ? "warning" : "success", why ? 6000 : 1800);
  else app.toast(why || t("Nothing to undo."), "warning", 6000);
  return n;
}

export async function redoRun(app, session) {
  const n = await onDisk(app, () => session.redoLastRun());
  if (n) app.toast(t("{n, plural, one {Redid # change.} other {Redid # changes.}}", { n }), "success", 1800);
  else app.toast(session.lastUndoError || t("Nothing to redo."), "warning", 6000);
  return n;
}

/** "2 edits, 3 files in Site, Poster" for an undo record. */
export function runScope(rec) {
  const parts = [rec.steps ? t("{n, plural, one {# edit} other {# edits}}", { n: rec.steps }) : null, rec.files ? t("{n, plural, one {# file} other {# files}}", { n: rec.files }) : null].filter(Boolean).join(", ");
  return t("{what} in {docs}", { what: parts, docs: rec.docs.map((d) => d.name).join(", ") });
}
