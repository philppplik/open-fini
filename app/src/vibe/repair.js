// The automatic error correction of a run (docs/vibe-studio.md ▸ "Building apps"): after the assistant finished, the app is
// opened and checked; what fails goes back to the assistant inside the SAME run, so Stop ends it and one undo takes
// everything back. The limits are in feedback.js.
//
// repair({ session, first, turn, check, settings, signal }) -> the last result of the agent, with the usage of all rounds
//   turn(text) runs the assistant once more; check() -> { problems, note? }
import { createRepair, reportText } from "./feedback.js";

export const REPAIR_DEFAULTS = { rounds: 3, tokens: 150000 };

export async function repair({ first, turn, check, settings = {}, signal, onState = () => {} }) {
  const loop = createRepair({ maxRounds: settings.rounds ?? REPAIR_DEFAULTS.rounds, maxTokens: settings.tokens ?? REPAIR_DEFAULTS.tokens });
  const max = settings.rounds ?? REPAIR_DEFAULTS.rounds;
  let res = first;
  const usage = { ...first.usage };
  let steps = first.steps || 0;
  const done = (state) => {
    onState(state);
    return { ...res, usage, steps };
  };
  for (;;) {
    if (signal?.aborted) return done({ state: "stopped" });
    onState({ state: "checking", round: loop.round, max });
    const found = await check(signal).catch((err) => ({ problems: [], note: String(err?.message || err) }));
    if (signal?.aborted) {
      res = { ...res, stopReason: "aborted" };
      return done({ state: "stopped" });
    }
    if (found.note) return done({ state: "unchecked", note: found.note });
    const n = loop.next(found.problems, (usage.input || 0) + (usage.output || 0));
    if (!n.fix) return done(n.reason === "clean" ? { state: "clean", round: n.round } : { state: "gave-up", reason: n.reason, round: n.round, problems: n.items, report: reportText(n.items) });
    onState({ state: "fixing", round: n.round, max, problems: n.items });
    res = await turn(reportText(n.items));
    for (const k of Object.keys(res.usage || {})) usage[k] = (usage[k] || 0) + res.usage[k];
    steps += res.steps || 0;
    if (res.stopReason !== "end") return done({ state: res.stopReason === "aborted" ? "stopped" : "failed" });
  }
}
