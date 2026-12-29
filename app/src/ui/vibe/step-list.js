// The steps of a run in its summary card: one line per change in plain words, each with Undo or Bring back, and the
// reason when a step cannot go alone. The work is in vibe/checkpoints.js.
//   stepList(app, session, runId) → { el, paint } | null     null: a run of one step has "Undo this run" already
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { stepText } from "./now-text.js";

function reason(b) {
  if (b.by === "step") return t("“{step}” builds on this step.", { step: stepText(b.step) });
  if (b.by === "undone") return t("Bring back “{step}” first.", { step: stepText(b.step) });
  if (b.by === "chat") return t("Another chat has built on this step.");
  if (b.by === "closed") return t("“{doc}” is not open.", { doc: b.doc.name });
  if (b.by === "lost") return t("This step is too old or too large to undo alone.");
  if (b.by === "last") return t("A document needs at least one page.");
  return b.path ? t("“{path}” was edited in the same place since then. That edit stays.", { path: b.path }) : t("The same place was edited since then. That edit stays.");
}

export function stepList(app, session, runId) {
  const own = session.session;
  const { steps } = own.hub;
  const all = own.stepsOf(runId);
  if (all.length < 2) return null;
  const rows = all.map((step) => {
    const text = stepText(step);
    const btn = h("button.of-btn.of-btn--sm", { type: "button" });
    const note = h("p.of-vsteps__note", { role: "status" });
    const act = async (o) => {
      btn.disabled = true;
      note.replaceChildren();
      try {
        const r = await own.undoStep(step, o);
        if (r.undone > 1) app.toast(t("{n, plural, one {Undid # step.} other {Undid # steps.}}", { n: r.undone }), "success", 1800);
        if (!r.undone) {
          note.append(...(r.blockers.length ? r.blockers.map((b) => h("span", reason(b))) : [h("span", t("There is nothing left to undo here."))]));
          if (r.blockers.length && !o.redo && r.blockers.every((b) => b.by === "step")) note.append(h("button.of-btn.of-btn--sm", { type: "button", onclick: () => act({ withLater: true }) }, r.blockers.length === 1 ? t("Undo both") : t("Undo them all")));
        }
      } catch (err) {
        note.append(h("span", err.message));
      }
      paint();
      btn.focus({ preventScroll: true });
    };
    const li = h("li.of-vsteps__row", h("span.of-vsteps__text", text), btn, note);
    let shown = "";
    return () => {
      const state = steps.state(step);
      btn.disabled = own.running;
      if (state === shown) return;
      if (shown) note.replaceChildren();
      shown = state;
      li.dataset.state = state;
      btn.hidden = state === "gone";
      const label = state === "undone" ? t("Bring back") : t("Undo");
      btn.textContent = label;
      btn.setAttribute("aria-label", `${label}: ${text}`);
      btn.onclick = () => act({ redo: state === "undone" });
      return li;
    };
  });
  const list = h("ol.of-vsteps__list");
  const paint = () => rows.forEach((f) => { const li = f(); if (li && !li.isConnected && li.parentNode !== list) list.append(li); });
  paint();
  return { el: h("details.of-vsteps", h("summary", t("Steps ({n})", { n: all.length })), list), paint };
}
