// The check before "done": what happens when the model stops calling tools. Pure decisions; the session runs them.
//
//   judge(state) -> { say, kind } | { end: reason }
// `say` goes back to the model as a "[Vibe check]" message and the run continues; `end` is a reason of run-status.js.
import { CHECK_MARK } from "./chat-ops.js";
import { openPoints } from "./ledger.js";
import { asksForChange, claimsChange } from "./claims.js";

export const LIMITS = { cut: 3, announce: 2, idle: 2, verify: 2, empty: 1 };

const WHOLE = /\b(whole|entire|complete(ly)?|everything|every (page|screen|slide)|all (pages|screens|slides|sections|chapters)|full (website|app|deck|campaign|project)|from start to finish|end to end|project|campaign|brand (kit|identity|system)|series|multi-?page|step by step|until (it|everything|all)|ganze[rsn]?|gesamte[rsn]?|komplett\w*|vollständig\w*|alles|alle (seiten|folien|kapitel|bildschirme)|projekt\w*|kampagne|serie|bis (es|alles)|von anfang bis ende)\b/i;

/** A request that is worth a list of points before it counts as finished. */
export function isBigJob(text) {
  const s = String(text || "").split("\n\n[Vibe context]\n")[0];
  const items = (s.match(/^[ \t]*([-*•]|\d+[.)])\s+/gm) || []).length;
  return s.length > 400 || items >= 3 || WHOLE.test(s);
}

const NEXT = /\b(i('|’)?ll|i will|i('|’)?m going to|i am going to|let me|let('|’)?s|now i|next,? i|next step|ich werde|ich erstelle|ich beginne|ich fahre|als nächstes|nun (werde|füge|erstelle)|jetzt (werde|füge|erstelle)|lass mich)\b/i;
const OFFER = /\b(if you|would you|do you|let me know|shall i|should i|wenn du|wenn sie|möchte|soll ich|sag (mir )?bescheid|falls)\b/i;

/** "Next, I will add the footer:" without the call that does it. */
export function announcesWork(text) {
  const last = String(text || "").trim().split(/\n\s*\n/).at(-1) || "";
  if (!last || OFFER.test(last) || /\?\s*$/.test(last)) return false;
  return /[:…]\s*$/.test(last) ? NEXT.test(last) || last.length < 120 : NEXT.test(last.split(/(?<=[.!])\s+/).at(-1));
}

export const asksUser = (text) => /\?\s*[)"”»*_]*\s*$/.test(String(text || "").trim());

/**
 * @param {object} s
 * @param {string} s.text @param {boolean} [s.truncated]
 * @param {object} [s.ledger] @param {string} [s.request]
 * @param {{changes:number, sinceLook:number, calls:number, effects?:number}} s.stats changes: calls that changed something; sinceLook: those
 *   after the last look at the result
 * effects: successful calls that can have left something behind; without the number nothing is said about claims
 * @param {object} s.memo counters of this run, kept by the caller ({} at the start)
 * @param {boolean} [s.canList] the model has the tool task_ledger
 * @param {boolean} [s.through] level "Work through"
 * @param {string} [s.look] the tool that shows the result, for the hint
 */
export function judge({ text, truncated, ledger, request, stats, memo, canList = true, through = false, look = "a describe or screenshot tool" }) {
  const count = (k) => (memo[k] = (memo[k] || 0) + 1);
  const say = (kind, t) => ({ kind, say: `${CHECK_MARK} ${t}` });
  if (truncated && count("cut") <= LIMITS.cut) return say("cut", "Your last answer was cut off by its length limit. Go on exactly where it stopped. Write long content in several smaller calls.");
  const points = ledger?.points || [];
  if (!points.length && !String(text || "").trim() && stats.calls > 0 && count("empty") <= LIMITS.empty) return say("empty", "You ended without a word. When something is missing, do it now. Then say in one or two sentences what came out.");
  if (points.length) {
    const open = openPoints(ledger);
    if (open.length) {
      if (asksUser(text) && !through) return { end: "question" };
      // a round without any call in between is an idle one
      memo.idle = memo.at === stats.calls ? (memo.idle || 0) + 1 : 0;
      memo.at = stats.calls;
      if (memo.idle >= LIMITS.idle) return { end: "incomplete" };
      return say("open", `The job is not finished. ${open.length} of ${points.length} points are open:\n${open.map((p) => `- ${p.id} ${p.text}`).join("\n")}\nGo on with the first one now. When a point is met, look at the result and record it with task_ledger (status done, evidence: how you checked). When a point cannot be met, record it as blocked with the reason.`);
    }
    if (stats.sinceLook > 0 && count("verify") <= LIMITS.verify) return { ...say("verify", `Every point is marked as done, but you changed something after your last look. Check the result with ${look}, compare it with each point of the ledger, set a point back to open when it does not hold, and fix it. When all of it holds, finish with your summary.`), facts: true };
    return { end: points.some((p) => p.status === "blocked") ? "incomplete" : "complete" };
  }
  if (announcesWork(text) && count("announce") <= LIMITS.announce) return say("announce", "You announced the next step but called no tool. Do it now. When everything the user asked for is there, say so in one or two sentences.");
  if (stats.effects === 0 && claimsChange(request, text)) {
    if (count("claim") <= 1) return say("claim", "Your answer says that something was changed, but nothing has changed in this run: no call did it. Do it now with the tools, or say plainly that it is not done and why.");
    if (asksForChange(request)) return { end: "incomplete" };
  }
  if (canList && stats.calls > 0 && !asksUser(text) && isBigJob(request) && count("list") <= 1) {
    return { ...say("list", `Before you finish: this was a larger request. Read it again, write what must be true at the end as points with task_ledger, look at the real result with ${look}, and mark only the points that hold. Then do what is missing.\n\nThe request: ${String(request).slice(0, 3000)}`), facts: true };
  }
  if (asksUser(text) && stats.changes === 0 && stats.calls > 0) return { end: "question" };
  return { end: "answered" }; // nothing was written down that could be checked
}
