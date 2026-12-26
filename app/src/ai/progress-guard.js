// Notices when a run turns in circles: the same call with the same outcome, or nothing but failures. Pure.
//   const g = createProgressGuard();  g.record({ name, input, isError, result }) -> { count, hint, stuck }
// `hint` is text for the model, `stuck` ends the run (or earns it one last nudge, see ai/agent.js).

const SAME = { hint: 3, stuck: 6 };
const SAME_FAIL = { hint: 2, stuck: 4 }; // the third time is not even run
const FAILS = 14; // failed calls in a row, whatever they were
const WINDOW = 24;
// asking again is their purpose: waiting for sub-agents, reading a status
const POLLING = /^(wait_agent|list_agents|work_task|ask_user|task_ledger|update_plan|blackboard|run_app|check_app|computer|screenshot)$/;

const short = (v) => {
  let s;
  try {
    s = typeof v === "string" ? v : JSON.stringify(v);
  } catch {
    s = String(v);
  }
  s ||= "";
  return `${s.length}:${s.slice(0, 200)}:${s.slice(-200)}`;
};

export function createProgressGuard() {
  let last = { sig: "", count: 0 };
  let fails = 0;
  let recent = [];
  return {
    /** How often exactly this call has just failed, once that is reason enough not to run it again; else 0. */
    repeats: ({ name, input }) => (last.failed && last.count >= SAME_FAIL.hint && last.sig === `${name}\u0000${short(input)}` ? last.count : 0),
    record({ name, input, isError, result }) {
      fails = isError ? fails + 1 : 0;
      if (!isError && POLLING.test(name)) return { count: 0, hint: "", stuck: false };
      const call = `${name}\u0000${short(input)}`;
      const sig = isError ? call : `${call}\u0000${short(result)}`;
      last = last.sig === sig ? { sig, count: last.count + 1, failed: isError } : { sig, count: 1, failed: isError };
      recent = [...recent, sig].slice(-WINDOW);
      const circle = recent.length === WINDOW && new Set(recent).size <= 3;
      let hint = "";
      const limit = isError ? SAME_FAIL : SAME;
      if (last.count >= limit.hint) {
        hint = isError
          ? `Hint: this identical call has failed ${last.count} times in a row. Stop repeating it. Change the arguments or your approach, or ask the user for help.`
          : `Hint: this identical call gave the same result ${last.count} times in a row. Nothing changes by repeating it. Go on with the next open point.`;
      }
      return { count: last.count, hint, stuck: last.count >= limit.stuck || fails >= FAILS || circle };
    },
    /** After a nudge the model gets a fresh start. */
    reset() {
      last = { sig: "", count: 0 };
      fails = 0;
      recent = [];
    },
  };
}
