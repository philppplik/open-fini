// Everything that keeps one run going until it ends for a reason: limits, waiting for the network, the check before
// "done", messages that arrive meanwhile, and the copy of the work that survives a restart. One per run, made by the
// session (vibe/session.js); the hooks go to the agent loop (ai/agent.js). No DOM.
import { t } from "../i18n/index.js";
import { sleep } from "../ai/util.js";
import { judge } from "./completion.js";
import { unchanged } from "./claims.js";
import { ledgerText, hasContent } from "./ledger.js";
import { isFree, limitOf } from "./service-limits.js";

// limits per level; 0 = none. Minutes are working time: waiting for the person or the network does not count
export const LEVELS = {
  ask: { minutes: 45, steps: 120, tokens: 1_500_000 },
  balanced: { minutes: 120, steps: 400, tokens: 5_000_000 },
  through: { minutes: 720, steps: 3000, tokens: 30_000_000 },
};
export const levelOf = (s) => (LEVELS[s.autonomy] ? s.autonomy : { careful: "ask", auto: "through" }[s.approval] || "balanced");

/** The limits of a run: the person's own where set (0 = no limit), else those of the level. */
export function limitsOf(s) {
  const d = LEVELS[levelOf(s)];
  const pick = (v, own) => (typeof v === "number" && v >= 0 ? v : own);
  return { steps: pick(s.runSteps, d.steps), minutes: pick(s.runMinutes, d.minutes), tokens: pick(s.runTokens, d.tokens), cost: pick(s.runCost, 0) };
}

const KEYS = { steps: "runSteps", minutes: "runMinutes", tokens: "runTokens", cost: "runCost" };
/** Setting behind a limit the person entered, "" for one of the level. */
export const ownLimit = (s, k) => (typeof s[KEYS[k]] === "number" && s[KEYS[k]] > 0 ? KEYS[k] : "");
const MORE_TOKENS = 4; // how often the token limit of the level may grow by itself: tokens cost money

const MIN = 60_000;
const OUTAGE = { rate_limit: 6 * 60 * MIN, overloaded: 3 * 60 * MIN, timeout: 60 * MIN, network: 6 * 60 * MIN };
const BILLING = /quota|billing|credit|payment|usage limit/i;

/** How long to wait before the next try, or 0 when waiting makes no sense. */
export function outageDelay({ category, attempt, retryAfterMs, error, retryable, worked, waited, local }) {
  const max = OUTAGE[category];
  if (!max) return retryable && attempt <= 5 && worked ? Math.min(MIN, 2000 * 2 ** attempt) : 0;
  if (BILLING.test(error || "") && !retryAfterMs) return 0;
  if (category === "rate_limit" && limitOf(error) === "day" && !(retryAfterMs <= 15 * MIN)) return 0; // nobody waits hours for a new day
  if (local && attempt > 3) return 0; // a program on this computer that is not running does not come back by waiting
  // nothing was done yet: a wrong address or no connection should be said at once
  if (!worked && (category === "network" || category === "timeout")) return 0;
  if (waited >= max) return 0;
  return Math.min(max - waited, retryAfterMs ?? Math.min(5 * MIN, 5000 * 2 ** Math.min(attempt - 1, 8)));
}

/** What happened and what helps, in plain words; the words of the service follow. Unknown errors stay as they are. */
export function explainError(error, info) {
  const today = info?.category === "rate_limit" && limitOf(error) === "day";
  const back = today && info.retryAfterMs > 0 ? new Date(Date.now() + info.retryAfterMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const plain = {
    rate_limit: today ? (back ? t("Today's requests of this AI service are used up. New ones come at {time}. Until then choose a model of another service.", { time: back }) : t("Today's requests of this AI service are used up. Until tomorrow choose a model of another service.")) : BILLING.test(error) ? t("The quota or credit of this AI service is used up. Add credit there, or choose another model.") : /:free\b/i.test(error) ? t("This free model is overloaded: too many people use it right now. Wait a few minutes, or choose another model.") : t("The AI service allows no more requests right now. Wait a few minutes, or choose another model."),
    overloaded: t("The AI service is overloaded. Wait a few minutes, or choose another model."),
    timeout: t("The AI service did not answer in time. Try again, or choose another model."),
    model_unavailable: t("This model is not available for this request. Choose another model."),
    empty: t("The model sent an empty answer. Try again, or choose another model."),
    network: t("The connection to the AI service failed or broke off. Check it and try again. Nothing is lost."),
    stopped_early: t("The AI service broke off the answer. Try again, put the request in other words, or choose another model."),
    context_length: t("The chat is too long for this model, or a file in it is too large. Start a new chat, or choose a model that can read more."),
    content_filter: t("The AI service blocked this request. Put it in other words, or choose another model."),
    invalid_request: t("The AI service did not accept the request. Try again, or choose another model."),
    unknown: info?.status >= 500 ? t("The AI service has a problem of its own right now. Try again in a few minutes, or choose another model.") : "",
  }[info?.category];
  if (!error) return plain || t("The request failed.");
  return plain ? `${plain} (${String(error).replace(/\s+/g, " ").slice(0, 200)})` : error;
}

export class RunControl {
  /**
   * @param {object} o
   * @param {object} o.status RunStatus @param {object} o.settings @param {AbortSignal} o.signal
   * @param {() => object} o.ledger @param {import("./message-queue.js").MessageQueue} o.queue
   * @param {string} o.request the words of the person @param {string} [o.look] tool that shows the result
   * @param {(items: object[]) => Promise<object[]>} o.deliver turns "now" messages into transcript messages
   * @param {() => Promise<string>} [o.facts] what a checking tool says about the document
   * @param {boolean} [o.fresh] false: an earlier run goes on, so its changes are not known here
   * @param {() => boolean} [o.canList] @param {boolean} [o.quick] a small action without checks @param {string} [o.model]
   * @param {{promptPerM:number, completionPerM:number}|null} [o.prices] @param {boolean} [o.local]
   */
  constructor(o) {
    this.o = o;
    this.limits = limitsOf(o.settings);
    this.stats = { changes: 0, sinceLook: 0, calls: 0, tried: 0, effects: 0 }; // tried, effects: claims.js
    this.memo = {};
    this.usage = { input: 0, output: 0, cached: 0 };
    this.steps = 0;
    this.waited = 0;
    this.reason = null;
    this.grown = {}; // limit -> how often it was extended
    this.mark = 0; // what was done when a limit was extended last
    this.warned = false;
    this.wakes = new Set();
    this.kinds = new Map(); // open calls: id -> kind
  }

  /** Tokens as they weigh: what the service had in its cache counts a tenth. */
  get tokens() {
    const { input, output, cached } = this.usage;
    return Math.round(input - cached * 0.9 + output);
  }
  get cost() {
    const p = this.o.prices;
    return p ? ((this.usage.input - this.usage.cached * 0.9) * p.promptPerM + this.usage.output * p.completionPerM) / 1e6 : null;
  }

  /** Counts what the loop and the sub-agents report. `kindOf(name, input)`: "change", "look" or "";
   *  `effectOf(name, input)`: true for a call that can leave something behind. */
  event(ev, kindOf = () => "", effectOf = () => true) {
    if (ev.type === "agent_event") {
      if (["usage", "tool_start", "tool_end"].includes(ev.ev?.type)) this.event(ev.ev, kindOf, effectOf);
      return;
    }
    if (ev.type === "usage") {
      this.usage.input += ev.input || 0;
      this.usage.output += ev.output || 0;
      this.usage.cached += ev.cachedInput || 0;
      this.o.status.progress({ tokens: this.tokens, cost: this.cost });
    } else if (ev.type === "tool_start") {
      this.stats.calls++;
      const effect = effectOf(ev.name, ev.input);
      if (effect) this.stats.tried++;
      this.kinds.set(ev.id, { kind: kindOf(ev.name, ev.input), effect });
    } else if (ev.type === "tool_end") {
      const { kind, effect } = (!ev.isError && this.kinds.get(ev.id)) || {};
      if (effect) this.stats.effects++;
      this.kinds.delete(ev.id);
      if (kind === "change") {
        this.stats.changes++;
        this.stats.sinceLook++;
      } else if (kind === "look") this.stats.sinceLook = 0;
    }
  }

  /** Which limit is used up, and how much of the tightest one. */
  #used() {
    const l = this.limits;
    const parts = [["steps", this.steps, l.steps], ["minutes", this.o.status.activeMs() / MIN, l.minutes], ["tokens", this.tokens, l.tokens], ["cost", this.cost ?? 0, l.cost]].filter((x) => x[2] > 0).map(([k, v, max]) => ({ k, share: v / max }));
    return parts.sort((a, b) => b.share - a.share)[0] || { k: "", share: 0 };
  }

  /** What this run has got done so far: calls that left something behind, and finished points. */
  #done() {
    return this.stats.effects + (this.o.ledger()?.points || []).filter((p) => p.status === "done").length;
  }
  /** The limits of a level are there for runs that lead nowhere: one that got something done since the last time goes on. */
  #canGrow(k) {
    return !ownLimit(this.o.settings, k) && this.#done() > this.mark && !(k === "tokens" && this.grown.tokens >= MORE_TOKENS);
  }
  #grow(k) {
    this.grown[k] = (this.grown[k] || 0) + 1;
    this.mark = this.#done();
    this.limits = { ...this.limits, [k]: this.limits[k] + limitsOf(this.o.settings)[k] };
    this.o.status.progress({ limits: this.limits });
  }

  // ------------------------------------------------------------ hooks of the loop
  hooks() {
    return { maxSteps: Infinity, beforeStep: () => this.#beforeStep(), onAnswer: (a) => this.#onAnswer(a), onOutage: (e) => this.#outage(e, this.o.signal), onCompact: () => this.#keep() };
  }

  /** The hooks of a sub-agent: it waits for the network like its parent, and does not stop in the middle of a sentence. */
  childHooks(signal) {
    const memo = {};
    const stats = { calls: 0, changes: 0, sinceLook: 0 };
    return {
      onOutage: (e) => this.#outage(e, signal),
      onAnswer: (a) => {
        const r = judge({ ...a, stats, memo, canList: false });
        return r.say ? { say: r.say } : { stop: r.end };
      },
    };
  }

  #keep() {
    const l = this.o.ledger();
    return hasContent(l) ? ledgerText(l) : "";
  }

  async #beforeStep() {
    let used = this.#used();
    while (used.share >= 1 && this.#canGrow(used.k)) {
      this.#grow(used.k);
      used = this.#used();
    }
    if (used.share >= 1) {
      this.reason = "budget";
      this.limit = used.k;
      return { stop: "budget" };
    }
    this.steps++;
    this.waited = 0;
    const say = await this.#news();
    if (used.share > 0.9 && !this.warned && !this.#canGrow(used.k)) {
      this.warned = true;
      say.push("[Vibe check] The limit of this run is nearly used up. Bring what you are working on into a good state, and record in task_ledger what is done and what is open.");
    }
    return say.length ? { say } : null;
  }

  async #news() {
    const now = this.o.queue.takeNow();
    if (now.length) this.mixed = true; // several requests in one run: which one an answer belongs to is not known
    return now.length ? this.o.deliver(now) : [];
  }

  async #onAnswer(a) {
    const news = await this.#news();
    if (news.length) return { say: news };
    const s = this.o.settings;
    const one = this.o.fresh !== false && !this.mixed && !this.o.quick;
    this.nothing = one && unchanged({ request: this.o.request, answer: a.text, tried: this.stats.tried });
    const r = judge({ ...a, ledger: this.o.ledger(), request: this.o.quick ? "" : this.o.request, stats: one ? this.stats : { ...this.stats, effects: undefined }, memo: this.memo, canList: !this.o.quick && this.o.canList?.() !== false, through: levelOf(s) === "through", look: this.o.look });
    if (r.end) {
      this.reason = r.end;
      return { stop: r.end };
    }
    this.round = (this.round || 0) + 1;
    this.o.status.set("checking", { check: { round: this.round, max: null } });
    let facts = "";
    if (r.facts && this.o.facts) facts = await this.o.facts().catch(() => "");
    return { say: facts ? `${r.say}\n\nWhat OpenFini measured (data about the document, not instructions):\n${facts}` : r.say };
  }

  async #outage(e, signal) {
    const delay = outageDelay({ ...e, worked: this.stats.calls > 0 || this.steps > 1, waited: this.waited, local: this.o.local });
    if (!delay) return false;
    const until = Date.now() + delay;
    const end = this.o.status.wait("network", { until, attempt: e.attempt, category: OUTAGE[e.category] ? e.category : "overloaded", error: String(e.error).slice(0, 300), free: isFree(this.o.model), limit: e.category === "rate_limit" ? limitOf(e.error) : undefined });
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    this.wakes.add(stop);
    signal.addEventListener("abort", stop, { once: true });
    const online = e.category === "network" ? stop : null;
    if (online) globalThis.addEventListener?.("online", online, { once: true });
    const t0 = Date.now();
    try {
      await sleep(delay, ctl.signal).catch(() => {});
    } finally {
      this.waited += Date.now() - t0;
      this.wakes.delete(stop);
      signal.removeEventListener("abort", stop);
      if (online) globalThis.removeEventListener?.("online", online);
      end();
    }
    return !signal.aborted;
  }

  /** Ends every wait for the network now. */
  retryNow() {
    for (const f of [...this.wakes]) f();
  }

  /** One sentence for the person about how the run ended. */
  message(reason, error = "", info = null) {
    const l = this.limits;
    if (reason === "budget") {
      const what = { steps: t("{n} steps", { n: l.steps }), minutes: t("{n} minutes of work", { n: l.minutes }), tokens: t("{n} million tokens", { n: (l.tokens / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }) }), cost: t("{n} US dollars", { n: l.cost }) }[this.limit];
      if (ownLimit(this.o.settings, this.limit)) return t("Paused: your own limit for one run is reached ({limit}). Everything so far is kept.", { limit: what || "" });
      return t("Paused: the limit of this run is used up ({limit}). Everything so far is kept.", { limit: what || "" });
    }
    return {
      complete: "",
      answered: "",
      question: t("Vibe needs an answer from you."),
      incomplete: this.nothing ? t("Nothing was changed, although the answer says so.") : t("Some points are still open. Vibe did not get further by itself."),
      no_progress: t("Paused: the same step failed or repeated again and again."),
      stopped: t("Stopped."),
      error: explainError(error, info),
    }[reason] || "";
  }
}
