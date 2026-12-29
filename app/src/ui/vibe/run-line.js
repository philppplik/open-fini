// What a run is doing, ready to show: tone, time and an honest word when nothing has been heard for a while. Pure.
//   lineOf({ status, now, quiet, clock }) → { tone, text, more, time, hint, act, other }
//     status: session.runStatus (docs/vibe-run-events.md)     now: live.now(session)     quiet: ms without a sign of life
//     tone  "work" | "check" | "wait" (service, network) | "ask" (the person)      act  "retry" | "show" | null
//     other true: offer another model
//   points(session) → { done, total, steps, points }          the checklist behind "2 of 5"
import { t } from "../../i18n/index.js";
import { clock } from "../activity-bar.js";

const QUIET = 20000; // ms: large models may think this long without a word
const LONG = 90000;
const TOOL = 30000;
const SAY = 3000; // an answer usually begins sooner; then nobody has to read about waiting
const LONG_WAIT = 20000;

export function lineOf({ status: st, now, quiet = 0, at = Date.now() }) {
  const line = { tone: "work", text: now.text, more: [now.step, now.detail].filter(Boolean).join(" · "), time: st.progress.ms >= 1000 ? clock(st.progress.ms) : "", hint: "", act: null, other: false };
  switch (st.state) {
    case "approval":
    case "question":
      return { ...line, tone: "ask", act: "show" };
    case "network": {
      const s = Math.max(0, Math.ceil((st.until - at) / 1000));
      const why = st.category === "network" ? t("No connection to the AI service.") : st.category === "timeout" ? t("The AI service did not answer.") : st.category !== "rate_limit" ? t("The AI service is busy.") : st.limit === "minute" ? t("The AI service allows only a few requests per minute.") : st.free ? t("Too many people use this free model right now.") : t("The AI service limits the requests.");
      const again = st.attempt >= 2 || st.until - st.since >= LONG_WAIT;
      return { ...line, tone: "wait", more: `${why} ${s ? t("Next try in {n} s. Nothing is lost.", { n: s }) : t("Trying again…")}`, act: s > 2 && !st.short ? "retry" : null, other: again && st.category !== "network" };
    }
    case "checking":
      return { ...line, tone: "check" };
    case "agents":
      return line;
    case "calling":
      if (st.tool?.note) line.more = [now.step, st.tool.note].filter(Boolean).join(" · ");
      if (at - st.since >= SAY * 2) line.more = [line.more, t("for {time}", { time: clock(at - st.since) })].filter(Boolean).join(" · ");
      if (quiet >= TOOL) line.hint = t("This step has been running for {time}. You can wait or stop; finished steps stay.", { time: clock(quiet) });
      return line;
    default: {
      const w = st.waitsFor;
      if (w && at - w.since >= SAY) {
        const v = { model: shortModel(w.model), time: clock(at - w.since) };
        line.more = [now.step, w.loading ? t("{model} is being loaded into the memory of this computer: {time}. Later answers begin sooner.", v) : w.local ? t("Waiting for {model} on this computer: {time}", v) : t("Waiting for {model} to answer: {time}", v)].filter(Boolean).join(" · ");
        if (w.local) return line; // no service to blame, and slow is normal here
      }
      if (quiet >= LONG) line.hint = t("Nothing heard from the AI service for {time}. If this goes on, stop and press Continue; nothing is lost.", { time: clock(quiet) });
      else if (quiet >= QUIET) line.hint = t("Quiet for {time}. Larger models need this now and then; you can wait or stop.", { time: clock(quiet) });
      return line;
    }
  }
}

/** "deepseek/deepseek-v4:free" → "deepseek-v4" */
export const shortModel = (id) => String(id).split("/").pop().replace(/:free$/i, "");

export function pointsOf(session) {
  const points = (session.ledger?.points || []).filter((p) => p.status !== "dropped");
  const steps = session.plan?.length ? session.plan : session.ledger?.steps || [];
  const list = steps.length ? steps : points;
  return { steps, points, total: list.length, done: list.filter((x) => x.status === "done").length };
}
