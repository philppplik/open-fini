// What went wrong in an export or final render, in one plain sentence, and what to do next (docs/world-studio.md ▸ When
// something goes wrong). Shared by the render card of the World Studio and the export dialog of the Scene Studio.
//
//   exportProblem(err, { done, total, support, format }) → { text, next: "continue" | "again" | "format", format? }
//     `support`: exportSupport(); `format` in the result is the one that works here instead
//   saveProblem(err) → the sentence for a finished file that could not be written; a full disk is told apart
import { t } from "../i18n/index.js";

export function saveProblem(err) {
  const message = err?.message || String(err);
  if (/not enough space|no space left|ENOSPC|os error (28|112)\b/i.test(message)) return t("There is not enough space on the disk.");
  return t("Could not save: {message}", { message });
}

export function exportProblem(err, { done = 0, total = 0, support = {}, format = "mp4" } = {}) {
  if (err?.code === "codec") {
    const other = format !== "webm" && support.webm ? "webm" : "frames";
    return { text: `${t("This device cannot write this kind of video in this size.")} ${other === "webm" ? t("A WebM video works.") : t("A sequence of PNG pictures always works.")}`, next: "format", format: other };
  }
  const why = {
    lost: t("The graphics card stopped in the middle of the work."),
    timeout: t("The graphics card does not answer."),
    memory: t("There is not enough graphics memory. Closing other programs helps."),
    "no-gpu": t("This device cannot draw 3D scenes."),
    encoder: t("The video could not be written further."),
  }[err?.code] || (err?.frame ? t("The graphics card could not draw the next frame.") : null) || t("The render stopped: {message}", { message: err?.message || String(err) });
  if (!(done > 0)) return { text: why, next: "again" };
  return { text: `${why} ${t("{n} of {m} frames are finished and kept.", { n: done, m: total })}`, next: "continue" };
}
