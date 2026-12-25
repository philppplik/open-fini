// The task ledger: goal, acceptance points, plan, decisions, loose ends and parked questions of a job, kept outside the
// messages. It survives compaction, reloads and a restart, and the check before "done" works with it. Pure.
// Written by the tool task_ledger (tools/meta.js) and by the session; stored with the chat (chat.ledger).
//
//   createLedger(goal) / updateLedger(ledger, patch) -> notes[] / openPoints(ledger) / ledgerText(ledger) / ledgerView(ledger)

export const POINT_STATES = ["open", "done", "blocked", "dropped"];
const MAX = { points: 60, decisions: 60, open: 40, parked: 20 };

const line = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export const createLedger = (goal = "") => ({ goal: String(goal).trim().slice(0, 4000), points: [], steps: [], decisions: [], open: [], parked: [], seq: 0, updated: 0 });

/** Points the job still owes. Blocked and dropped ones are settled: they carry a reason instead. */
export const openPoints = (l) => (l?.points || []).filter((p) => p.status === "open");
export const settled = (l) => ({ done: (l?.points || []).filter((p) => p.status === "done" || p.status === "dropped").length, total: l?.points?.length || 0 });

/**
 * Applies what the assistant sent. Points are found by id or by their text; new ones are added, none is ever removed: a
 * point that no longer applies becomes "dropped" and needs a reason, so the job cannot shrink silently.
 * @returns {string[]} remarks for the assistant
 */
export function updateLedger(l, patch = {}) {
  const notes = [];
  if (patch.goal) l.goal = String(patch.goal).trim().slice(0, 4000);
  for (const raw of patch.points || []) {
    const text = line(raw.text, 400);
    let p = l.points.find((x) => (raw.id && x.id === raw.id) || (text && same(x.text, text)));
    if (!p) {
      if (!text) {
        notes.push(`There is no point “${line(raw.id, 20)}”. Points: ${l.points.map((x) => x.id).join(", ") || "none"}.`);
        continue;
      }
      if (l.points.length >= MAX.points) {
        notes.push(`The ledger is full (${MAX.points} points). Merge small ones.`);
        break;
      }
      p = { id: `p${++l.seq}`, text, status: "open", evidence: "" };
      l.points.push(p);
    } else if (text) p.text = text;
    if (raw.evidence) p.evidence = line(raw.evidence, 400);
    if (!raw.status || raw.status === p.status) continue;
    if (raw.status !== "open" && !line(raw.evidence, 400)) {
      notes.push(raw.status === "done" ? `${p.id} stays open: say in "evidence" how you checked it.` : `${p.id} stays open: give the reason in "evidence".`);
      continue;
    }
    p.status = POINT_STATES.includes(raw.status) ? raw.status : p.status;
  }
  for (const d of patch.decisions || []) {
    const text = line(typeof d === "string" ? d : d.text, 300);
    if (text && !l.decisions.some((x) => same(x.text, text))) l.decisions.push({ text, why: line(d.why, 300) });
  }
  l.decisions = l.decisions.slice(-MAX.decisions);
  if (patch.open) l.open = patch.open.map((x) => line(x, 300)).filter(Boolean).slice(0, MAX.open);
  l.updated = Date.now();
  return notes;
}

/** Notes a question that did not stop the run. */
export function parkQuestion(l, { question, options = [], assumption = "" }) {
  const q = { id: `q${++l.seq}`, question: line(question, 600), options: options.map((o) => line(o, 120)), assumption: line(assumption, 400) };
  l.parked = [...l.parked, q].slice(-MAX.parked);
  return q;
}

export const hasContent = (l) => !!l && !!(l.points.length || l.decisions.length || l.open.length || l.parked.length);

/** The ledger for the model. */
export function ledgerText(l, { title = "Task ledger (kept by OpenFini; update it with task_ledger)" } = {}) {
  if (!l) return "";
  const mark = { open: "[ ]", done: "[x]", blocked: "[blocked]", dropped: "[dropped]" };
  return [
    `## ${title}`,
    l.goal ? `Goal: ${l.goal}` : "",
    l.points.length ? `Points that must be true at the end:\n${l.points.map((p) => `- ${p.id} ${mark[p.status]} ${p.text}${p.evidence ? ` (${p.evidence})` : ""}`).join("\n")}` : "",
    l.steps.length ? `Plan:\n${l.steps.map((s) => `- ${s.status}: ${line(s.text, 200)}`).join("\n")}` : "",
    l.decisions.length ? `Decisions:\n${l.decisions.map((d) => `- ${d.text}${d.why ? ` (${d.why})` : ""}`).join("\n")}` : "",
    l.open.length ? `Loose ends:\n${l.open.map((x) => `- ${x}`).join("\n")}` : "",
    l.parked.length ? `Questions the user has not seen as a stop:\n${l.parked.map((q) => `- ${q.question} ${q.answer ? `Answer: ${q.answer}` : `Assumed: ${q.assumption}`}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

/** A copy for the interface (docs/vibe-run-events.md), or null while nothing is in it. */
export const ledgerView = (l) => (hasContent(l) || l?.steps?.length ? JSON.parse(JSON.stringify({ goal: l.goal, points: l.points.map((p) => ({ ...p, by: "assistant" })), steps: l.steps, decisions: l.decisions, open: l.open, parked: l.parked })) : null);
