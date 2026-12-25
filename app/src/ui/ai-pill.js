// AI progress pill: a small floating status at the bottom of the window (every studio) while any Vibe chat or
// right-click AI action runs: what the assistant is doing in plain words, a Follow switch (vibe/live-view.js), Stop, and
// a click that opens the chat. Several tasks: how many are running. Hidden when idle, and inside Vibe Studio while only
// the open chat is working (the line above its composer says it).
// Installed once by the Vibe hub (vibe/hub.js); styles in styles/vibe-engine.css.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { iconEl } from "./toolbox.js";
import { followSwitch, installLiveView } from "./vibe/live-view.js";
import { announcer } from "./vibe/now-text.js";

export function installAiPill(app, hub) {
  const live = installLiveView(app, hub);
  if (document.querySelector(".of-aipill")) return;
  const text = h("span.of-aipill__text.of-shimmer");
  const spoken = h("span.of-sr-only", { role: "status" });
  const say = announcer((s) => (spoken.textContent = s));
  const bar = h("span.of-aipill__bar", { "aria-hidden": "true" }, h("span.of-aipill__fill"));
  const open = h("button.of-aipill__open", { type: "button", title: t("Open in Vibe Studio") }, iconEl("stars"), text);
  const stop = h("button.of-aipill__stop", { type: "button" }, iconEl("stop-fill"));
  const el = h("div.of-aipill.hidden", open, followSwitch(live), stop, bar, spoken);
  document.body.append(el);
  const steps = new Map(); // session id -> step number of the current request

  const tasks = () => hub.running.map((s) => ({ s, waiting: s.pendingApprovals.length + s.pendingAsks.length > 0, step: s.runStatus?.progress.done || 0, max: s.runStatus?.progress.total || 1 })); // points of the ledger
  let timer = 0;
  function paint() {
    timer = 0;
    const list = tasks();
    if (!list.length || (app.studio === "vibe" && list.every((x) => x.s === hub.active))) {
      el.classList.add("hidden");
      return say("");
    }
    el.classList.remove("hidden");
    const waiting = list.some((x) => x.waiting);
    const label = list.length > 1 ? t("{n, plural, one {# AI task running} other {# AI tasks running}}", { n: list.length }) : live.now(list[0].s).text;
    if (text.textContent !== label) text.textContent = label;
    text.classList.toggle("of-shimmer", !waiting);
    el.classList.toggle("waiting", waiting);
    // one task with a known step count: step-based bar; otherwise indeterminate
    const one = list.length === 1 && list[0].step ? list[0] : null;
    bar.classList.toggle("indeterminate", !one);
    bar.firstChild.style.width = one ? `${Math.min(100, Math.round((one.step / one.max) * 100))}%` : "";
    const stopLabel = list.length > 1 ? t("Stop all AI tasks") : t("Stop");
    stop.setAttribute("aria-label", stopLabel);
    stop.title = stopLabel;
    say(label, waiting);
  }
  // a timer, not requestAnimationFrame: the pill must also update while the window is in the background
  const schedule = () => (timer ||= setTimeout(paint, 80));

  open.addEventListener("click", async () => {
    const list = tasks();
    const target = list.find((x) => !x.s.hidden && x.waiting) || list.find((x) => !x.s.hidden);
    await app.setStudio("vibe");
    if (target) hub.activate(target.s.id);
  });
  stop.addEventListener("click", () => {
    const n = hub.stopAll();
    app.toast(t("{n, plural, one {Stopped # AI task.} other {Stopped # AI tasks.}}", { n }), "primary", 1400);
  });
  hub.on("activity", ({ session, ev }) => {
    if (ev?.type === "step" && !ev.agentId) steps.set(session.id, ev.n);
    if (!session.running) steps.delete(session.id);
    schedule();
  });
  hub.on("sessions", schedule);
  hub.on("active", schedule);
  live.on("change", schedule);
  app.on?.("studio", schedule);
  schedule();
}
