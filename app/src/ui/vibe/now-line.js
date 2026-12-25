// The "Now" line above the composer: one calm sentence about what the assistant is doing, and the Follow switch.
// Visible only while the open chat runs. A screen reader hears it at most every few seconds.
//   createNowLine(app, hub, session) → HTMLElement     (session = the hub's view of the active chat)
import { h } from "../../core/util.js";
import { announcer } from "../announce.js";
import { followSwitch, installLiveView } from "./live-view.js";

export function createNowLine(app, hub, session) {
  const live = installLiveView(app, hub);
  const text = h("strong");
  const small = h("small");
  const spoken = h("span.of-sr-only", { role: "status" });
  const say = announcer((s) => (spoken.textContent = s));
  const el = h("div.of-vnow.hidden", h("sl-spinner", { "aria-hidden": "true" }), h("span.of-vnow__text", text, small), followSwitch(live), spoken);
  let step = "";
  const paint = () => {
    const s = session.session;
    el.classList.toggle("hidden", !s?.running);
    if (!s?.running) return say("");
    const now = live.now(s);
    const more = [now.step, now.detail].filter(Boolean).join(" · ");
    if (text.textContent !== now.text) text.textContent = now.text;
    if (small.textContent !== more) small.textContent = more;
    say(now.text, now.step !== step); // a new step of the plan is worth saying at once
    step = now.step;
  };
  live.on("change", paint);
  for (const e of ["status", "chat", "plan", "fix", "propose", "plan-answer", "ask", "approval"]) session.on(e, paint);
  paint();
  return el;
}
