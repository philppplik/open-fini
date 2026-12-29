// How a run ended (docs/vibe-studio.md ▸ "When a run ends"): the result in one line, what is still open, the questions the
// assistant answered by itself, and the next step. What it changed is the card below it (chat.js, runSummary).
//   endCard(session, status) → HTMLElement | null            null: a plain answer needs no summary; one line when
//                                                            a change was asked for and none was made (vibe/claims.js)
//   resumeCard(session, { title? }) → HTMLElement | null     a run that was cut off (session.resumable)
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { clock } from "../activity-bar.js";

const SHOWN = 6;
const go = (session, el, fail) => {
  const b = h("button.of-btn.of-btn--sm.of-btn--primary", { type: "button" }, iconEl("play-circle"), t("Continue"));
  b.addEventListener("click", () => {
    b.disabled = true;
    session.continueRun().then(() => el().remove(), (err) => {
      b.disabled = false;
      fail(err);
    });
  });
  return b;
};
const list = (title, items) => items.length ? h("div.of-vend__part", h("b", title), h("ul", items.slice(0, SHOWN).map((x) => h("li", x)), items.length > SHOWN ? h("li.of-vend__rest", t("and {n} more", { n: items.length - SHOWN })) : null)) : null;

/** A question the run went on without: the assumption, and the choices to correct it. */
function parked(session, q) {
  const row = h("div.of-vend__q", h("span", q.question));
  const paint = (answer) => row.replaceChildren(h("span", q.question), ...(answer ? [h("em", answer)] : [
    h("small", t("Assumed: {what}", { what: q.assumption })),
    h("span.of-vend__acts", (q.options || []).filter((o) => o !== q.assumption).map((o) => h("button.of-btn.of-btn--sm", { type: "button", onclick: () => reply(o) }, o)), own),
  ]));
  const reply = (v) => {
    if (!v.trim()) return;
    session.answerParked(q.id, v.trim());
    paint(v.trim());
  };
  const own = h("input.of-ask__in", { type: "text", "aria-label": q.question, placeholder: t("Something else…") });
  own.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing) reply(own.value);
  });
  paint(q.answer);
  return row;
}

const nothingLine = () => h("p.of-vnothing", { role: "status" }, iconEl("info-circle"), h("span", t("Nothing was changed.")));

/** What still looks like a mistake in the layout, in plain words, and a way to have it repaired. */
function leftPart(session, left, fail) {
  if (!left?.length) return null;
  const b = h("button.of-btn.of-btn--sm", { type: "button" }, t("Let Vibe repair it"));
  b.addEventListener("click", () => {
    b.disabled = true;
    Promise.resolve(session.send(`${t("Please repair this:")}\n${left.map((x) => `- ${x}`).join("\n")}`)).catch((err) => {
      b.disabled = false;
      fail(err);
    });
  });
  const el = list(t("This does not look right yet"), left);
  el.classList.add("of-vend__left");
  el.append(h("div.of-vend__acts", b));
  return el;
}

export function endCard(session, status, { fail = () => {} } = {}) {
  const l = session.ledger;
  const { done, total, steps, ms } = status.progress;
  const points = (l?.points || []).filter((p) => p.status === "open" || p.status === "blocked").map((p) => (p.status === "blocked" && p.evidence ? `${p.text} (${p.evidence})` : p.text));
  const open = [...points, ...(l?.open || [])];
  const asked = session.parked || [];
  const good = status.reason === "complete" || status.reason === "answered";
  if (good && !total && !open.length && !asked.length && !status.left?.length) return status.nothing ? nothingLine() : null;
  const head = good ? (open.length || status.left?.length ? t("Finished, with open points") : t("Finished")) : status.message || t("Stopped.");
  const facts = [total ? t("{done} of {total} points done", { done, total }) : "", steps ? t("{n, plural, one {# step} other {# steps}}", { n: steps }) : "", ms >= 1000 ? clock(ms) : ""].filter(Boolean).join(" · ");
  const el = h("section.of-vend", { "data-reason": status.reason, role: status.reason === "error" ? "alert" : "status" },
    h("div.of-vend__head", iconEl(good ? "check2-circle" : status.reason === "error" ? "exclamation-triangle" : status.reason === "question" ? "question-circle" : "pause"), h("strong", head), h("small", facts)),
    list(t("Still open"), open),
    leftPart(session, status.left, fail),
    asked.length ? h("div.of-vend__part", h("b", t("Decided without you")), asked.map((q) => parked(session, q))) : null,
    status.canContinue && status.reason !== "question" ? h("div.of-vend__acts", go(session, () => el, fail), h("small", t("Or write what should happen next."))) : null,
  );
  return el;
}

export function resumeCard(session, { fail = () => {} } = {}) {
  const r = session.resumable;
  const left = !r && !session.running && session.chat.run?.left;
  if (left?.length) return h("section.of-vend", { "data-reason": "answered", role: "status" }, h("div.of-vend__head", iconEl("check2-circle"), h("strong", t("Finished, with open points"))), leftPart(session, left, fail));
  if (!r) return session.chat.run?.nothing && session.chat.run.reason === "answered" && !session.running ? nothingLine() : null;
  const el = h("section.of-vend", { "data-reason": "interrupted", role: "status" },
    h("div.of-vend__head", iconEl("pause"), h("strong", r.reason === "interrupted" ? t("This job was interrupted") : t("This job is not finished")), h("small", r.total ? t("{done} of {total} points done", { done: r.done, total: r.total }) : "")),
    r.goal ? h("p", r.goal) : null,
    h("div.of-vend__acts", go(session, () => el, fail)));
  return el;
}
