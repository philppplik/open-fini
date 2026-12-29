// What a run is doing right now, as one small object the interface can show at any time (docs/vibe-run-events.md is the
// contract). Pure: no DOM, no storage; the clock is injectable. The session feeds it, nobody else writes to it.
//
//   const r = new RunStatus({ onChange, describe, now })
//   r.begin({ runId, limits }) / r.event(agentEvent) / r.set(state, extra)
//   const end = r.wait("approval" | "question" | "network", extra) … end()      waits can overlap; the clock of the run stops
//   r.finish(reason, { message }) / r.snapshot() / r.activeMs()

export const STATES = Object.freeze(["idle", "preparing", "thinking", "writing", "calling", "agents", "checking", "approval", "question", "network", "done", "stopped"]);
/** Why a run ended. `complete` (all points checked) and `answered` (nothing to check) are good ends; the others can be continued. */
export const REASONS = Object.freeze(["complete", "answered", "question", "incomplete", "budget", "no_progress", "error", "stopped"]);
const WAITS = ["approval", "question", "network"]; // the first one that is open is shown

/** "add_shape" -> "Add shape". The interface replaces it with a better sentence (hub.describeTool). */
export const plainLabel = (name) => {
  const s = String(name || "").replace(/^(mcp|ext)_/, "").replace(/[_-]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
};

export class RunStatus {
  constructor({ onChange = () => {}, describe = null, now = Date.now } = {}) {
    this.onChange = onChange;
    this.describe = describe;
    this.now = now;
    this.waits = new Map(); // kind -> { n, since, extra }
    this.#reset();
  }

  #reset() {
    Object.assign(this, { runId: null, state: "idle", since: this.now(), tools: new Map(), agents: new Map(), steps: 0, tokens: 0, cost: null, points: { done: 0, total: 0 }, limits: {}, started: 0, ended: 0, paused: 0, reason: null, message: "", nothing: false, left: [], detail: {} });
    this.waits.clear();
  }

  begin({ runId, limits = {}, spent = {} } = {}) {
    this.#reset();
    Object.assign(this, { runId, limits, started: this.now(), steps: spent.steps || 0, tokens: spent.tokens || 0 });
    this.set("preparing");
  }

  set(state, detail = {}) {
    if (this.ended && this.runId) return;
    if (this.state !== state) this.since = this.now();
    this.state = state;
    this.detail = detail;
    this.#changed();
  }

  /** Progress numbers; `points` comes from the task ledger. */
  progress(patch) {
    Object.assign(this, patch);
    this.#changed();
  }

  /** Opens a wait and returns the function that closes it. The time of the run stands still meanwhile. */
  wait(kind, extra = {}) {
    if (!this.waits.size) this.pausedAt = this.now();
    const w = this.waits.get(kind) || { n: 0, since: this.now(), extra };
    w.n++;
    w.extra = extra;
    this.waits.set(kind, w);
    this.#changed();
    let open = true;
    return () => {
      if (!open || this.waits.get(kind) !== w) return;
      open = false;
      if (!--w.n) this.waits.delete(kind);
      if (!this.waits.size) this.paused += this.now() - this.pausedAt;
      this.#changed();
    };
  }

  /** Events of the agent loop (ai/agent.js) and of sub-agents (vibe/agents.js). */
  event(ev) {
    switch (ev.type) {
      case "step":
        this.steps++;
        return this.set("thinking");
      case "thinking":
      case "text": {
        const s = ev.type === "text" ? "writing" : "thinking";
        return this.state === s ? undefined : this.set(s);
      }
      case "tool_start":
        this.tools.set(ev.id, { id: ev.id, name: ev.name, label: this.#label(ev) });
        return this.set("calling");
      case "tool_progress": {
        const c = this.tools.get(ev.id);
        if (c) c.note = String(ev.text || "").slice(0, 200);
        return c && this.#changed();
      }
      case "tool_end":
        this.tools.delete(ev.id);
        return this.tools.size ? this.#changed() : this.set("thinking");
      case "agent_status":
        this.agents.set(ev.agent.id, { id: ev.agent.id, role: ev.agent.role, status: ev.agent.status, steps: ev.agent.steps });
        return this.#changed();
      default:
        return undefined;
    }
  }

  #label(ev) {
    try {
      return this.describe?.({ name: ev.name, input: ev.input }) || plainLabel(ev.name);
    } catch {
      return plainLabel(ev.name);
    }
  }

  /**
   * `nothing`: a change was asked for and none was made; the interface says so in one calm line. `left`: sentences for
   * the person about what still looks like a mistake in the layout.
   */
  finish(reason, { message = "", nothing = false, left = [] } = {}) {
    if (!this.runId || this.ended) return;
    if (this.waits.size) this.paused += this.now() - this.pausedAt;
    this.waits.clear();
    this.tools.clear();
    Object.assign(this, { state: reason === "stopped" ? "stopped" : "done", since: this.now(), ended: this.now(), reason, message, nothing, left, detail: {} });
    this.#changed();
  }

  /** Working time: waiting for the person or the network does not count. */
  activeMs() {
    if (!this.runId) return 0;
    const open = this.waits.size ? this.now() - this.pausedAt : 0;
    return (this.ended || this.now()) - this.started - this.paused - open;
  }

  snapshot() {
    const kind = !this.ended && WAITS.find((k) => this.waits.has(k));
    const wait = kind ? this.waits.get(kind) : null;
    const tools = [...this.tools.values()];
    const agents = [...this.agents.values()];
    const working = agents.filter((a) => a.status === "running" || a.status === "queued").length;
    const state = kind || (this.state === "calling" && working && tools.every((x) => /^(wait_agent|plan_work|work_task)$/.test(x.name)) ? "agents" : this.state);
    return {
      runId: this.runId,
      state,
      since: wait ? wait.since : this.since,
      tool: tools.at(-1) || null,
      tools,
      ...(wait ? wait.extra : this.detail),
      agents,
      nothing: this.nothing,
      left: this.left,
      progress: { steps: this.steps, ms: this.activeMs(), tokens: this.tokens, cost: this.cost, done: this.points.done, total: this.points.total, limits: this.limits },
      reason: this.reason,
      message: this.message,
      canContinue: !!this.reason && !["complete", "answered"].includes(this.reason),
    };
  }

  #changed() {
    this.onChange(this.snapshot());
  }
}
