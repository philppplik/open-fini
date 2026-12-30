// The state line above the composer: visible for as long as the open chat works, and never empty. It says what happens,
// how long the run has worked, what is left of the plan, and what the person can do (run-line.js has the words).
// A screen reader hears it at most every few seconds.
//   createNowLine(app, hub, session, { reveal, seen }) → HTMLElement     (session = the hub's view of the active chat)
//     reveal()  scrolls to what waits for the person and focuses it      seen()  whether it is in view already
//     other(button)  offers another model while a service makes us wait
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { announcer } from "../announce.js";
import { followSwitch, installLiveView } from "./live-view.js";
import { lineOf, pointsOf } from "./run-line.js";

const ICON = { ask: "question-circle", wait: "stopwatch", check: "check2-circle" };
const POINT = { done: "check2", active: "arrow-right", blocked: "exclamation-circle" };
const set = (el, value) => el.textContent !== value && (el.textContent = value);

export function createNowLine(app, hub, session, { reveal = () => {}, seen = () => true, other = null } = {}) {
  const live = installLiveView(app, hub);
  const mark = h("span.of-vnow__mark", { "aria-hidden": "true" });
  const text = h("strong");
  const small = h("small");
  const time = h("span.of-vnow__time", { title: t("Working time of this request") });
  const spoken = h("span.of-sr-only", { role: "status" });
  const say = announcer((s) => (spoken.textContent = s));
  const act = h("button.of-btn.of-btn--sm.of-btn--primary", { type: "button", hidden: true });
  const swap = h("button.of-btn.of-btn--sm", { type: "button", hidden: true, onclick: () => other(swap) }, t("Another model"));
  const list = h("div.of-vnow__list", { id: "of-vnow-list", hidden: true });
  const count = h("span");
  const more = h("button.of-vnow__plan", { type: "button", hidden: true, "aria-expanded": "false", "aria-controls": list.id }, iconEl("list-check"), count);
  const el = h("div.of-vnow.hidden", list, h("div.of-vnow__row", mark, h("span.of-vnow__text", text, small), time, more, followSwitch(live), swap, act), spoken);
  let tone = "";
  let step = "";
  let todo = null;
  let timer = 0;
  let drawn = "";

  act.addEventListener("click", () => (todo === "retry" ? session.retryNow() : reveal()));
  more.addEventListener("click", () => {
    list.hidden = !list.hidden;
    more.setAttribute("aria-expanded", String(!list.hidden));
    paint();
  });
  list.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    more.click();
    more.focus();
  });

  function paintList(p) {
    const key = JSON.stringify([p.steps, p.points]);
    if (key === drawn) return;
    drawn = key;
    const rows = (items) => h("ul", items.map((x) => h("li", { "data-state": x.status }, iconEl(POINT[x.status] || "circle"), h("span", x.text), x.evidence ? h("small", x.evidence) : null)));
    list.replaceChildren(...[p.steps.length ? h("b", t("Plan")) : null, p.steps.length ? rows(p.steps) : null, p.points.length ? h("b", t("What must be true at the end")) : null, p.points.length ? rows(p.points) : null].filter(Boolean));
  }

  function paint() {
    const s = session.session;
    el.classList.toggle("hidden", !s?.running);
    if (!s?.running) {
      clearInterval(timer);
      timer = 0;
      return say("");
    }
    timer ||= setInterval(paint, 1000); // the time, the countdown and the silence
    const now = live.now(s);
    const line = lineOf({ status: s.runStatus, now, quiet: live.quiet(s) });
    if (tone !== line.tone || !mark.firstChild) {
      tone = el.dataset.tone = line.tone;
      mark.replaceChildren(ICON[tone] ? iconEl(ICON[tone]) : h("sl-spinner"));
    }
    set(text, line.text);
    set(small, line.hint || line.more);
    small.classList.toggle("of-vnow__hint", !!line.hint);
    set(time, line.time);
    todo = line.act === "show" && seen() ? null : line.act;
    act.hidden = !todo;
    swap.hidden = !(other && line.other);
    if (todo) set(act, todo === "retry" ? t("Try now") : t("Show"));
    const p = pointsOf(s);
    more.hidden = !p.total;
    set(count, `${p.done}/${p.total}`);
    more.setAttribute("aria-label", t("Plan: {done} of {total} done", { done: p.done, total: p.total }));
    more.title = more.getAttribute("aria-label");
    if (!p.total) list.hidden = true;
    if (!list.hidden) paintList(p);
    say(line.hint ? `${line.text}. ${line.hint}` : line.text, now.step !== step || line.tone === "ask"); // a new step of the plan is worth saying at once
    step = now.step;
  }
  live.on("change", paint);
  for (const e of ["status", "chat", "plan", "fix", "propose", "plan-answer", "ask", "approval", "run", "ledger"]) session.on(e, paint);
  paint();
  return el;
}
