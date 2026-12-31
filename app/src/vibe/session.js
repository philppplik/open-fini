// One Vibe chat: its transcript, plan, runs (undo records), approvals queue, attachments and its own agent run.
// Many sessions run at the same time; they are created and coordinated by the VibeHub (hub.js), which owns the
// shared services (knowledge index, MCP clients, the document write lock). The UI talks to the ACTIVE session through
// the hub's SessionView, so it keeps using the same events as before:
//   chat, message, event, approval, ask, plan, notice, done, error, status ("running" | "idle"), runs
//   run, ledger, queue, parked, suggestion: long runs, see docs/vibe-run-events.md
// Extra state for the hub: `status` ("idle" | "running" | "approval" | "done" | "error"), `activity` (current tool),
// `pendingApprovals`, `pendingAsks`, `live` (events of the running request, replayed when the user switches to it).
//
// Invariants
//   - Mutating tool calls (and calls that need another document active) run under the hub's write lock, with the
//     document's history tagged { chat, run } and changes of project files journaled, so per-run undo stays correct
//     (run-undo.js, file-journal.js). Each of them is also a step of its own that can be undone alone (checkpoints.js).
//   - Read-only calls never wait for the lock while the chat's document is the active one.
//   - While `gate` is open (a new app without an approved plan, vibe/plan.js), no tool that changes something runs,
//     whichever way the model calls it. Only the person opens it: by approving the plan or switching plan mode off.
//   - A chat only ever has one request running; sub-agents run inside that request (agents.js).
import { Emitter, uid } from "../core/util.js";
import { vibeStore } from "./store.js";
import { createOpenFiniTools, TOOL_GROUPS } from "./tools/index.js";
import { advertisedTools, essentialTools, STUDIO_TOOLSETS } from "./script-lib.js";
import { ESSENTIAL_STUDIO, LABS_TOOLS } from "./tool-sets.js";
import { isSmallJob, outgrown } from "./small-job.js";
import { openNow, withOpen } from "./tools/open-now.js";
import { customToolDefs } from "./custom-tools.js";
import { log } from "../core/log.js";
import { takeOpenEdits } from "../core/open-edit.js";
import { undoRun, undoRunCheck, redoRunCheck, runSteps, undoTask, taskSteps } from "./run-undo.js";
import { t } from "../i18n/index.js";
import { AgentManager } from "./agents.js";
import { Orchestrator } from "./orchestrator.js";
import { agentTools } from "./tools/agents.js";
import { officeSummary } from "../office/ai.js";
import { createRunLog, recordRun } from "./ai-log.js";
import { computerAvailable } from "./tools/computer.js";
import { wantsPlan, mayRunBeforePlan, GATE_ERROR, PLAN_PROMPT, PLAN_AGAIN, APP_PROMPT } from "./plan.js";
import { appMeta } from "../appdata/module.js";
import { agentTurn } from "./agent-driver.js";
import { RunStatus } from "./run-status.js";
import { RunControl, levelOf } from "./run-control.js";
import { effectOf } from "./claims.js";
import { isFree, noteSpeed } from "./service-limits.js";
import { sleep } from "../ai/util.js";
import { MessageQueue } from "./message-queue.js";
import { createLedger, updateLedger, ledgerView, ledgerText, openPoints, settled, hasContent, parkQuestion } from "./ledger.js";

const MAX_TEXT_ATTACHMENT = 60_000;
// tools a skill restriction never blocks: the assistant must still be able to talk, plan and load skills
const ALWAYS_ALLOWED = new Set(["use_skill", "update_plan", "task_ledger", "ask_user", "get_document_info", "screenshot"]);
// removed from the tool list when memory is off (globally or for this chat)
const MEMORY_TOOLS = new Set(["remember", "recall_memory", "forget_memory"]);
// only listed in the desktop app: a web page cannot see the screen or use the mouse and keyboard
const COMPUTER_TOOLS = new Set(["computer", "computer_info"]);
// looking at the result: resets "changed since the last look" of the check before "done"
const LOOKS = /describe|screenshot|render_frame|^read_|_read_|^check_|lint|measure|preview_|visual_diff|compare_|^list_layers$|^query_layers$|^find_replace$|get_page_outline|inspect_|_a11y|accessibility|preflight/;
/** What OpenFini itself looks at before it accepts "done", per open studio: tools that only read and need no arguments. */
const FACTS = { vector: "lint_design", layout: "lint_design", pixel: "describe_page", code: "check_problems", app: "check_problems", scene: "scene_describe", proto: "proto_lint", world: "world_lint", document: "office_check_accessibility", sheet: "sheet_describe", slides: "slides_describe", board: "board_describe" };
const LOOK_WITH = { vector: "screenshot or describe_page", layout: "screenshot or describe_page", pixel: "screenshot", code: "check_problems and screenshot", app: "check_app", scene: "scene_render_frame", proto: "proto_screenshot", world: "world_screenshot", document: "office_read_document or office_screenshot", sheet: "sheet_read_range", slides: "office_screenshot", board: "office_screenshot" };
// calls that wait for something else than the app: no limit, or a long one
const NO_LIMIT = new Set(["ask_user", "propose_plan", "wait_agent", "plan_work", "work_task"]);
const SLOW = /export|render|transcribe|compile|publish|^git_|^run_|generate_image|edit_image|^mcp_|^ext_|call_tool|add_source|crawl|to_scene|install|search_packages|computer/;
// "Auto-apply" is about the document. These still ask in it: code that is new or not OpenFini's own, and what costs money,
// starts a program, sends something to another service or into a room (comments), or deletes for good. "Always allow" is the person's answer to them;
// what publishes, pushes or reaches other people asks every single time (`alwaysAsk` of the tool).
const NEW_CODE = /^(?:mcp_|ext_)|^(?:create_tool|create_skill|create_extension|install_extension_from_url|install_vscode_extension|run_extension_command)$/;
const OUTSIDE = new Set(["generate_image", "edit_image", "latex_compile", "scene_transcribe", "set_model_route", "forget_memory", "rag_remove", "add_comment", "reply_comment", "resolve_comment", "board_add_comment", "edit_file"]);
const CONTEXT = 100_000; // estimated tokens of the conversation before older steps are shortened; the tools come on top
const SAVE_EVERY = 5000;
const CONTINUE = /^\s*(please |bitte )?(continue|go on|keep going|carry on|resume|weiter|mach(e)? weiter|weitermachen|fahr(e)? fort)( please| bitte)?[\s.!]*$/i;
const LIVE_TYPES = new Set(["text", "step", "thinking", "tool_start", "tool_end", "tool_progress", "agent_status", "agent_event", "retry", "route_fallback", "route_retry"]);
// tools whose result is only a picture, and what reads the same without one
const PICTURES = { screenshot: "describe_page", office_screenshot: "office_describe", proto_screenshot: "proto_describe", world_screenshot: "world_describe", scene_render_frame: "scene_describe" };

/** The transcript as it is stored: pictures of tools only for the newest steps. */
function slim(messages, keep = 12) {
  let n = 0;
  const out = messages.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== "user" || !Array.isArray(m.content) || !m.content.some((b) => b.type === "tool_result" && Array.isArray(b.content) && b.content.some((x) => x.type === "image"))) continue;
    if (++n <= keep) continue;
    out[i] = { ...m, content: m.content.map((b) => (b.type === "tool_result" && Array.isArray(b.content) ? { ...b, content: b.content.map((x) => (x.type === "image" ? { type: "text", text: "[image omitted]" } : x)) } : b)) };
  }
  return out;
}

export class VibeSession extends Emitter {
  /**
   * @param {import("./hub.js").VibeHub} hub
   * @param {{hidden?:boolean, chat?:object}} [o] hidden sessions (right-click quick actions) never show in the chat list
   */
  constructor(hub, { hidden = false, chat = null } = {}) {
    super();
    this.hub = hub;
    this.app = hub.app;
    this.hidden = hidden;
    this.chat = chat || this.#blank();
    this.running = false;
    this.status = "idle";
    this.activity = "";
    this.abortCtl = null;
    this.plan = [];
    this.runs = []; // one per run that changed something: { run, title, doc, docs, steps, files, edits }, oldest first
    this.titles = new Map(); // run id → title, for a run whose record comes back with an undone step
    this.undone = []; // runs undone since the last request, newest last: { rec, steps: [{ doc, n }], files }
    this.lastUndo = null; // result of the last undo or redo: { undone, reason, conflicts, partial, already }
    this.limitNotes = new Map(); // what was left out for a model in this chat: "images model" -> notice
    this.lostRuns = new WeakSet(); // undo records that turned out to be beyond recovery
    this.pendingApprovals = [];
    this.pendingAsks = [];
    this.pendingPlan = null; // the plan card that waits for an answer: { plan, resolve({ plan, edited } | null) }
    this.gate = false;
    this.declined = false; // the last plan was not approved: other work goes on, but no app is created without a new plan
    this.fixing = null; // state of the automatic correction (vibe/repair.js)
    this.live = [];
    this.attachments = []; // { name, type, size, file, openedDoc? } (memory only)
    this.overrides = chat?.overrides || {}; // per-chat { activeProvider, model, approval }
    this.agentMgr = null;
    this.restrict = null; // Set of allowed tool names while an enforcing skill is active
    this.pinnedDoc = null;
    this.usage = { input: 0, output: 0 };
    this.lastUndoError = "";
    this.progress = []; // messages of the turn that runs, already saved but not yet part of chat.messages
    this.control = null; // RunControl of the current run
    this.status_ = new RunStatus({
      describe: (call) => hub.describeTool?.(call, this),
      onChange: (snap) => {
        this.emit("run", snap);
        hub.sessionActivity(this, null);
      },
    });
    this.messages = new MessageQueue(this.chat.queue, (list) => {
      this.chat.queue = this.messages.items.map(({ id, text, mode, files }) => ({ id, text, mode, files: files.map((x) => x.name) }));
      this.emit("queue", list);
      if (list.some((x) => x.mode === "now")) this.steered?.resolve();
      this.#save();
    });
  }

  // ------------------------------------------------------------ long runs (docs/vibe-run-events.md)

  /** What the run does right now (vibe/run-status.js). */
  get runStatus() {
    return this.status_.snapshot();
  }
  get ledger() {
    return ledgerView(this.chat.ledger);
  }
  get queue() {
    return this.messages.view();
  }
  get parked() {
    return this.chat.ledger?.parked || [];
  }
  /** A run that was cut off, or that paused before the chat was opened again. */
  get resumable() {
    const r = this.chat.run;
    if (!r || this.running || this.starting || (r.state !== "running" && !(r.canContinue && this.status_.state === "idle"))) return null;
    return { goal: String(this.chat.ledger?.goal || r.request || "").slice(0, 300), ...settled(this.chat.ledger), at: r.at, reason: r.state === "running" ? "interrupted" : r.reason };
  }

  /** Goes on with the job where it stopped, with fresh limits. */
  async continueRun() {
    if (this.running || this.starting) return;
    const held = await globalThis.navigator?.locks?.query?.().catch(() => null);
    if (held?.held?.some((l) => l.name === this.#lockName())) throw new Error(t("This chat is working in another window."));
    return this.send("[Vibe continue] Go on with the job where it stopped. Look at the current state first, then take the next open point. Do not repeat what is done.", [], null, { auto: "continue" });
  }
  #lockName() {
    return `openfini-vibe-run-${this.chat.id}`;
  }
  retryNow() {
    this.control?.retryNow();
  }

  /** Another model for this chat, also in the middle of a job: what is done stays, and the job goes on with the new one. */
  async switchModel({ providerId, model }) {
    this.switching = this.running ? model : ""; // the chat then says "goes on with", not "stopped"
    this.abort();
    try {
      while (this.running || this.starting) await sleep(20);
    } finally {
      this.switching = "";
    }
    this.setOverrides({ activeProvider: providerId, model });
    if (this.chat.run?.canContinue) await this.continueRun();
  }

  /** A program on this computer may have to load the model first: that can take minutes, and the person is told so. */
  #tellLoading(provider, model) {
    const { asked } = this.status_;
    provider.isLoaded?.(model).then((yes) => {
      if (!yes && this.status_.asked === asked) this.status_.progress({ loading: true });
    }, () => {}); // the request itself says what is wrong
  }

  /** "Now": the model reads the message at its next step. Without a run it is sent at once. */
  steer(text, files = []) {
    if (!this.running && !this.starting) return this.send(text, files);
    return this.messages.add(text, files, "now");
  }
  /** Resolves when a "now" message is waiting, so that waiting for sub-agents does not keep it from the model. */
  #nextMessage() {
    if (this.queue.some((x) => x.mode === "now")) return Promise.resolve();
    if (!this.steered) {
      this.steered = {};
      this.steered.promise = new Promise((r) => (this.steered.resolve = () => ((this.steered = null), r())));
    }
    return this.steered.promise;
  }
  /** "Afterwards": a request of its own when this run has ended well. */
  enqueue(text, files = []) {
    return this.messages.add(text, files, "after");
  }
  queueEdit(id, text) {
    return this.messages.edit(id, text);
  }
  queueRemove(id) {
    return this.messages.remove(id);
  }
  queueMove(id, index) {
    return this.messages.move(id, index);
  }
  queueNow(id) {
    return this.messages.mode(id, "now");
  }
  queueLater(id) {
    return this.messages.mode(id, "after");
  }
  queueStart() {
    if (this.running || this.starting) return undefined;
    const x = this.messages.next();
    if (!x) return undefined;
    // a request that cannot start (no model, no key) must not lose the message
    return this.send(x.text, x.files).catch((err) => {
      this.messages.items.unshift(x);
      this.messages.move(x.id, 0);
      throw err;
    });
  }

  /** The person's answer to a question that did not stop the run. */
  answerParked(id, text) {
    const q = this.parked.find((x) => x.id === id);
    const answer = String(text || "").trim();
    if (!q || !answer) return undefined;
    q.answer = answer.slice(0, 1000);
    this.#ledgerChanged();
    this.emit("parked", this.parked);
    return this.steer(`${t("About your question “{question}”:", { question: q.question })} ${answer}`);
  }

  /**
   * A question of the assistant. In the level "Work through" it does not stop the run: it is noted with the assumption the
   * assistant goes on with. Never for a permission, and never while the assistant uses the computer, where asking is what
   * keeps it from doing something final (vibe/computer-policy.js). No assumption agrees to something final (vibe/grave.js).
   */
  async #ask({ question, choices = [], allowText = true, assumption = "", permission = false }) {
    if (levelOf(this.settings()) === "through" && !permission && !this.computerPrompt && !this.hidden && this.chat.ledger) {
      const options = choices.map((c) => c.label);
      const { withoutAnswer } = await import("./grave.js");
      const own = withoutAnswer({ question, options, assumption });
      const q = parkQuestion(this.chat.ledger, { question, options, assumption: own.held ? t(own.assumption) : own.assumption });
      this.#ledgerChanged();
      this.emit("parked", this.parked);
      return { parked: true, id: q.id, assumption: q.assumption, held: own.held };
    }
    return new Promise((resolve) => {
      const endWait = this.status_.wait("question", { question });
      const q = { id: uid("ask"), question, options: choices.map((c) => c.label), choices, allowText, permission, chatId: this.id, resolve: (v) => {
        endWait();
        this.pendingAsks = this.pendingAsks.filter((x) => x !== q);
        this.#setStatus(this.pendingApprovals.length || this.pendingAsks.length ? "approval" : "running");
        resolve({ answer: v });
      } };
      this.pendingAsks.push(q);
      this.#setStatus("approval");
      this.emit("ask", q);
    });
  }

  /** Asks the person about one call: true when it may run. No level and no mode answers instead (docs/security.md). */
  #approve(call) {
    return new Promise((resolve) => {
      const endWait = this.status_.wait("approval", { name: call.name });
      const req = { ...call, chatId: this.id, resolve: (ok) => {
        endWait();
        this.runLog?.approval(call.name, ok, call.reason);
        this.pendingApprovals = this.pendingApprovals.filter((x) => x !== req);
        this.#setStatus(this.pendingApprovals.length || this.pendingAsks.length ? "approval" : "running");
        resolve(ok);
      } };
      if (call.agent) req.reason = `Agent “${call.agent.role}”: ${call.reason || `Allow ${call.name}?`}`;
      this.pendingApprovals.push(req);
      this.#setStatus("approval");
      this.emit("approval", req);
    });
  }

  #ledgerChanged() {
    this.status_.progress({ points: settled(this.chat.ledger) });
    this.emit("ledger", this.ledger);
    this.#save();
  }

  /**
   * Stores the chat with what the running turn has done so far, at most every few seconds. Pictures from tools are kept
   * for the newest steps only: hours of screenshots would make every save slower.
   */
  #save(now = false) {
    if (this.hidden || !(this.chat.messages.length || this.progress.length)) return Promise.resolve();
    if (!now && this.running) {
      const due = (this.savedAt || 0) + SAVE_EVERY - Date.now();
      if (due > 0) {
        this.saveTimer ||= setTimeout(() => ((this.saveTimer = 0), this.#save(true)), due);
        return Promise.resolve();
      }
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    this.savedAt = Date.now();
    if (this.chat.run && this.running) Object.assign(this.chat.run, { at: this.savedAt, steps: this.control?.steps || 0 });
    return vibeStore.saveChat({ ...this.chat, messages: slim([...this.chat.messages, ...this.progress]) }).catch(() => {});
  }

  /** Messages of the person that arrive during a run, as part of the transcript. */
  async #deliver(items) {
    this.widen?.(); // the job has grown
    const out = [];
    for (const x of items) {
      const blocks = [...(x.files.length ? await this.#attachmentBlocks(x.files) : []), { type: "text", text: x.text }];
      const m = { role: "user", content: blocks.length === 1 ? x.text : blocks, steer: true };
      this.live.push({ type: "steer", text: x.text });
      this.emit("message", m);
      out.push(m);
    }
    return out;
  }

  /** What a checking tool says about the open document, for the check before "done". */
  async #facts(tools) {
    const name = FACTS[this.#context()];
    const tool = tools.find((x) => x.name === name && x.readOnly);
    if (!tool || !this.app.doc) return "";
    const r = await tool.run({}, { signal: this.abortCtl?.signal, report() {} });
    const text = typeof r === "string" ? r : JSON.stringify(Array.isArray(r) ? r.filter((b) => b.type === "text").map((b) => b.text) : r);
    return `${name}: ${String(text).slice(0, 3000)}`;
  }

  /** Prices of the model, only asked for when the person set a limit in money. */
  async #prices(provider, model) {
    const list = await provider.listModels?.().catch(() => []);
    const p = (list || []).find((m) => m.id === model)?.pricing || null;
    if (!p) this.emit("notice", { kind: "info", text: t("This service does not list prices, so the limit in dollars cannot be checked. The other limits apply.") });
    return p;
  }

  get id() {
    return this.chat.id;
  }

  #blank() {
    return { id: uid("chat"), title: "New chat", messages: [], created: Date.now(), model: "" };
  }

  #setStatus(s) {
    this.status = s;
    this.hub.sessionChanged(this);
  }

  /** Settings with this chat's overrides applied. */
  settings() {
    const s = vibeStore.settings;
    const o = this.overrides || {};
    // o.disabledTools: tools switched off for this chat only (composer ▸ Tools popover); adds to the global list
    const run = Object.fromEntries(["autonomy", "runSteps", "runMinutes", "runTokens", "runCost"].filter((k) => o[k] != null).map((k) => [k, o[k]]));
    return { ...s, ...run, ...(o.approval ? { approval: o.approval } : {}), ...(o.model ? { activeProvider: o.activeProvider ?? null, model: o.model } : {}), ...(o.disabledTools?.length ? { disabledTools: [...(s.disabledTools || []), ...o.disabledTools] } : {}) };
  }
  setOverrides(patch) {
    this.overrides = { ...this.overrides, ...patch };
    for (const k of Object.keys(this.overrides)) if (this.overrides[k] == null || this.overrides[k] === "") delete this.overrides[k];
    this.chat.overrides = this.overrides;
    this.#save();
    this.hub.sessionChanged(this);
    this.emit("status", this.running ? "running" : "idle");
  }

  // ------------------------------------------------------------ compatibility (UI talks to the active session)
  newChat() {
    if (this.hidden) {
      if (this.running) this.abort();
      this.chat = this.#blank();
      this.plan = [];
      this.runs = [];
      this.#dropRedo();
      this.attachments = [];
      this.emit("chat");
      return;
    }
    this.hub.newChat();
  }
  openChat(id) {
    return this.hub.open(id);
  }
  providerFor(id) {
    return this.hub.providerFor(id);
  }
  knowledgeIndex() {
    return this.hub.knowledgeIndex();
  }
  mcpStatus(srv) {
    return this.hub.mcpStatus(srv);
  }
  async toolList() {
    return this.#buildTools();
  }

  // ------------------------------------------------------------ memory (vibe/memory.js, docs/vibe-memory.md)

  /** Memory is used in this chat: the global switch is on and the chat did not switch it off (context panel). */
  memoryOn() {
    return vibeStore.settings.memoryEnabled !== false && !this.chat.memoryOff;
  }

  /**
   * The memories relevant to `query` (retrieval over all saved memories). `all` ignores this chat's exclusions
   * (recall_memory searches everything the user did not switch off).
   */
  async #memoryFor(query, { k, all = false } = {}) {
    if (!this.memoryOn() || !vibeStore.memory.length) return { selected: [], considered: 0 };
    const M = await import("./memory.js");
    const list = vibeStore.memory.map((m) => M.normalizeMemory(m));
    const recent = this.chat.messages.filter((m) => m.role === "user" && typeof m.content === "string").slice(-2).map((m) => m.content).join(" ");
    return M.selectMemories(list, `${query} ${recent}`, { k: k || vibeStore.settings.memoryPerRequest || 8, project: this.app.doc?.name || "", exclude: all ? [] : this.chat.memoryExclude || [] });
  }

  /**
   * What the next request would send besides the transcript: the system prompt (with the memories it picks for
   * `draft`), the tool definitions and the memories. Used by the context panel (ui/vibe/context-panel.js).
   */
  async previewContext(draft = "") {
    const ai = await this.hub.ai();
    const tools = await this.#buildTools();
    const mem = await this.#memoryFor(draft);
    const s = this.settings();
    if (!this.running) this.lean = this.#isSmall(s, draft, false);
    const lists = this.#advertise(s);
    const system = this.#systemPrompt(ai, this.settings(), mem.selected);
    return { system, tools: tools.filter((t) => !lists || lists(t)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })), memory: mem.selected, open: this.lean ? await openNow(this.app, draft) : "", considered: mem.considered, skills: (this.ctx?.skills || []).map((x) => x.name), last: this.lastContext || null };
  }

  #building() {
    return this.gate || this.declined || !!appMeta(this.app.doc?.web);
  }

  /** What is open: the studio of the active tab (remembered per tab, core/tab-studio.js) or the kind of an Office file. */
  #context() {
    const d = this.app.doc;
    // an app that is planned or built has its own tools, whatever is open now
    if (this.#building()) return "app";
    return d?.office ? d.office.kind || "document" : d ? this.app.docStudio?.(d) || (this.app.studio === "vibe" ? "vector" : this.app.studio) : "vibe";
  }

  /** Compact tool list (settings.compactTools): which tools are listed for the model; null lists all. */
  #advertise(s) {
    if (!s.compactTools) return null;
    const builtIn = new Set(Object.values(TOOL_GROUPS).flat());
    let of = null;
    let listed = null;
    const start = this.lean ? this.#context() : "";
    // custom, MCP and extension tools are few and the user added them on purpose: always listed
    return (t) => {
      const now = this.#context();
      const key = `${now} ${this.lean}`;
      if (key !== of) {
        listed = this.#advertised(now, [...(this.restrict || []), ...this.#pinned(s)], this.lean);
        // work moved to another studio: what was listed stays, the new tools join
        if (this.lean && now !== start && ESSENTIAL_STUDIO[now]) for (const n of essentialTools(TOOL_GROUPS, start) || []) listed.add(n);
        of = key;
      }
      return listed.has(t.name) || !builtIn.has(t.name);
    };
  }

  /** Tools of the groups that the person always wants listed (Settings ▸ Tools). */
  #pinned(s) {
    return (s.pinnedGroups || []).flatMap((g) => TOOL_GROUPS[g] || []);
  }

  /** A small job gets short instructions and few tools; `state` says what is open. Anything unusual gets everything. */
  #isSmall(s, text, goingOn) {
    return !!s.compactTools && !goingOn && !this.#building() && !!ESSENTIAL_STUDIO[this.#context()] && !!this.app.doc && isSmallJob(text) && !this.computerPrompt;
  }

  /** Keeps the full text of a result that was cut and tells the model how to read on (read_result). */
  #storeResult({ id, text }) {
    const store = this.results || (this.results = new Map());
    const key = `r${(this.resultSeq = (this.resultSeq || 0) + 1)}`;
    store.set(key, text.slice(0, 2_000_000));
    while (store.size > 8) store.delete(store.keys().next().value);
    void id;
    return `\n[The full result has ${text.length} characters and is stored as “${key}”. Read more with read_result {"id":"${key}","offset":0} or {"id":"${key}","search":"…"}.]`;
  }

  #appPrompts() {
    return [this.gate ? PLAN_PROMPT : this.declined ? PLAN_AGAIN : "", this.#building() ? APP_PROMPT : ""];
  }

  #systemPrompt(ai, s, memory, small = null) {
    const lean = !small && this.lean;
    const app = this.app;
    const target = app.doc;
    return ai.buildSystemPrompt({
      compact: !!small,
      lean,
      short: !!s.compactTools,
      studio: app.studio,
      doc: target ? { name: target.name, pages: target.pages.length, page: app.page && { width: Math.round(app.page.w), height: Math.round(app.page.h) }, website: !!target.web, office: officeSummary(target), selection: !lean && app.selection?.length ? app.selection.slice(0, 20).map((n) => ({ id: n.id, type: n.type, name: n.name || undefined })) : undefined, attachments: this.attachments.length ? this.attachments.map((a, i) => `${i + 1}. ${a.name}`).join(", ") : undefined } : this.attachments.length ? { attachments: this.attachments.map((a, i) => `${i + 1}. ${a.name}`).join(", ") } : null,
      skills: this.ctx?.skills,
      memory: memory.map((m) => (m.kind === "note" ? m.text : `${m.kind}: ${m.text}`)),
      mode: s.approval,
      level: this.hidden ? undefined : levelOf(s),
      extra: [s.extraInstructions, this.chat.primer, this.computerPrompt, ...this.#appPrompts(), this.jobNote, small || (s.compactTools && !lean) ? "Your tool list is compact: it shows the tools for what is open. Many more exist (other studios, Office apps, web, git, export, color, settings). When you need one, call find_tools with a query, then call_tool with its name and arguments." : ""].filter(Boolean).join("\n\n"),
      language: app.i18n?.locale(),
    });
  }

  // ------------------------------------------------------------ tools

  #policy(t, s) {
    const mode = s.approval;
    return (input) => {
      if (this.#blocked(t)) return false; // it will not run, so there is nothing to ask
      if (t.alwaysAsk) return t.needsApproval?.(input) || false; // web tools: per-domain approval, never skipped by a mode or "Always allow"
      if (s.autoAllow.includes(t.name)) return false;
      const own = t.needsApproval?.(input);
      if (mode === "auto") return NEW_CODE.test(t.name) ? own || `Run ${t.name}?` : OUTSIDE.has(t.name) && own;
      if (mode === "careful" && !t.readOnly && t.name !== "update_plan" && t.name !== "ask_user") return own || `Allow “${t.name}”?`;
      return own || false;
    };
  }

  /** Wraps a tool with the skill restriction, the write lock, document affinity and history tagging. */
  #wrap(t, s) {
    const app = this.app;
    const hub = this.hub;
    return {
      ...t,
      needsApproval: this.#policy(t, s),
      run: async (input, c = {}) => {
        if (this.restrict && !this.restrict.has(t.name)) throw new Error(`“${t.name}” is not allowed while the active skill restricts tools (enforce-tools). Allowed: ${[...this.restrict].join(", ")}.`);
        if (this.#blocked(t)) throw new Error(GATE_ERROR);
        if (PICTURES[t.name] && !c.agent && this.blind?.()) return `Nothing was rendered: you cannot see pictures. Read the document with ${PICTURES[t.name]} instead, and take no more screenshots.`;
        const pinned = this.pinnedDoc && app.docs?.includes(this.pinnedDoc) ? this.pinnedDoc : null;
        // call_tool locks like the tool it calls: a job that waits for agents must not keep them from working
        const called = (t.name === "call_tool" && this.ctx?.lookup?.(input?.name)) || t;
        const needLock = !called.readOnly || called.exclusive || (pinned && pinned !== app.doc);
        // a folder on disk: files are read when they are needed, and what a call changes is written when it ends
        const diskDoc = pinned || app.doc;
        const disk = diskDoc?.web?.disk ? await import("./disk-files.js") : null;
        if (disk && called.readOnly) await disk.loadNamed(diskDoc.web, called === t ? input : input.args || {});
        if (!needLock || called.waitsForUser) return t.run(input, c); // others may work while the person reads a plan
        const owner = c.owner || this.id;
        const release = await hub.lock.acquire(owner, { signal: c.signal, label: `${this.chat.title.slice(0, 30)} · ${t.name}` });
        const step = t.readOnly ? null : hub.steps.begin({ chat: this.id, run: this.runId, call: c.id, name: t.name, input, ...(c.owner && c.owner !== this.id ? { agent: c.owner } : {}), ...(c.agent?.taskId ? { task: c.agent.taskId } : {}) });
        const tag = step?.tag;
        let doc = null;
        let probe = null;
        let tops = null; // newest applied history entry per open document, before the call
        let endFiles = null;
        try {
          if (disk && !t.readOnly) await disk.loadNamed(diskDoc.web, input); // before anything is recorded
          if (pinned && app.doc !== pinned) app.activateDoc(pinned);
          doc = app.doc;
          if (!t.readOnly) {
            if (doc) doc.history.tag = tag;
            tops = new Map((app.docs || []).map((d) => [d, d.history.entries[d.history.index - 1]]));
            endFiles = hub.files.begin(tag);
          }
          // optional observer (ui/vibe/change-recorder.js): before/after snapshots for the chat's diff view; never fails a call
          if (!t.readOnly && hub.changeProbe) probe = await Promise.resolve().then(() => hub.changeProbe.before({ session: this, id: c.id, name: t.name, input, doc, run: this.runId })).catch(() => null);
          if (disk && !t.readOnly) {
            const result = await disk.withDisk([doc], input, () => t.run(input, c));
            if (t.name === "run_command") await doc.web.sync(); // what the program wrote is there for the next call
            return result;
          }
          return await t.run(input, c);
        } finally {
          try {
            probe?.after?.(app.doc);
          } catch {
            /* diff recording is best effort */
          }
          if (doc) doc.history.tag = null;
          endFiles?.();
          if (tops && app.doc) {
            // other documents this call opened or switched to: what it added there belongs to the run as well
            for (const d of app.docs || [app.doc]) {
              if (d === doc) continue;
              const h = d.history;
              const top = tops.get(d);
              for (let i = top ? h.entries.indexOf(top) + 1 || h.index : 0; i < h.index; i++) h.entries[i].tag ||= tag;
            }
            this.pinnedDoc = app.doc;
          }
          step?.end();
          // a call that outlived its (stopped) request
          if (tops && !this.running && this.lastRun?.id === tag.run) this.#recordRun(this.lastRun);
          release();
        }
      },
    };
  }

  async #skills() {
    const ai = await this.hub.ai();
    const app = this.app;
    const user = vibeStore.skills.filter((x) => x.enabled !== false).map((x) => (x.params ? x : { ...ai.parseSkill(ai.serializeSkill(x)), files: x.files, source: "user" }));
    const ext = ((await app.extensions?.vibeSkills().catch(() => [])) || []).map((x) => ({ ...x, source: "extension" }));
    const builtin = [...ai.BUILTIN_SKILL_LIST, ...ai.PACK_SKILL_LIST].map((x) => ({ ...x, source: "builtin" }));
    const all = [...user, ...ext, ...builtin.filter((b) => !user.some((u) => u.name === b.name))];
    const studio = app.studio;
    return all.filter((x) => !x.studios?.length || x.studios.includes(studio) || studio === "vibe");
  }

  async #useSkill(name, args, file) {
    const ai = await this.hub.ai();
    const all = this.ctx.skills;
    const found = all.find((x) => x.name === name || x.id === ai.slugify(name));
    const s = found && (await ai.hydrateSkill(found));
    if (!s) throw new Error(`Unknown skill “${name}”. Available: ${all.map((x) => x.name).join(", ")}.`);
    if (file) {
      const text = s.files?.[file];
      if (text == null) throw new Error(`Skill “${s.name}” has no reference file “${file}”. Files: ${Object.keys(s.files || {}).join(", ") || "none"}.`);
      return text;
    }
    const r = ai.renderSkill(s, { args, all });
    if (r.missing.length) {
      const p = s.params.filter((x) => r.missing.includes(x.name));
      throw new Error(`Skill “${s.name}” needs arguments: ${p.map((x) => `${x.name}${x.description ? ` (${x.description})` : ""}`).join(", ")}. Ask the user (ask_user) or pass args, e.g. {"${p[0].name}": "…"}.`);
    }
    vibeStore.noteSkillUse(s.name).catch(() => {});
    if (s.enforceTools && s.allowedTools?.length && this.settings().enforceSkillTools !== false) {
      this.restrict = new Set([...s.allowedTools, ...ALWAYS_ALLOWED]);
      this.emit("notice", { kind: "info", text: `Skill “${s.name}” is active: Vibe may only use ${s.allowedTools.length} tools until this request ends.` });
    }
    return r.text;
  }

  async #buildTools() {
    const app = this.app;
    const s = this.settings();
    await app.extensionsReady?.catch(() => {});
    const skills = await this.#skills();
    const index = await this.hub.knowledgeIndex();
    await this.hub.syncProject(index);
    let raw = [];
    const memoryOn = this.memoryOn();
    const ctx = {
      images: await this.hub.imageCtx().catch(() => null),
      knowledge: { search: async (q, k) => index.search(q, { k }) },
      knowledgeIndex: index,
      saveKnowledge: () => vibeStore.saveKnowledge(index.toJSON()),
      embedder: async () => {
        const st = vibeStore.settings;
        if (!st.embedProvider || !st.embedModel) return null;
        const prov = await this.providerFor(st.embedProvider);
        return prov.embed ? (texts) => prov.embed(texts, { model: st.embedModel }) : null;
      },
      memory: memoryOn
        ? {
            add: async (t, o = {}) => {
              const r = await vibeStore.addMemory(t, { ...o, source: { chat: this.id, title: this.chat.title } });
              // saved without asking (auto-save): tell the user and offer Undo right away
              if (vibeStore.settings.memoryAutoSave) this.emit("notice", { kind: "memory", text: r.updated ? `Memory updated: “${String(t).slice(0, 120)}”` : `Remembered: “${String(t).slice(0, 120)}”`, memory: r });
              return r;
            },
            autoSave: () => !!vibeStore.settings.memoryAutoSave,
            search: async (q, k) => (await this.#memoryFor(q, { k, all: true })).selected,
            forget: async (id) => {
              const m = vibeStore.memory.find((x) => x.id === id);
              if (!m) throw new Error(`No memory with id ${id}.`);
              await vibeStore.deleteMemory(id);
              return m;
            },
          }
        : null,
      skills,
      useSkill: (name, args, file) => this.#useSkill(name, args, file),
      saveSkillDraft: async (a) => {
        const ai = await this.hub.ai();
        const meta = { version: "0.1.0", ...(a.params?.length ? { params: a.params } : {}), ...(a.whenToUse ? { "when-to-use": a.whenToUse } : {}), source: "chat" };
        const skill = ai.parseSkill(ai.serializeSkill({ name: a.name, description: a.description, allowedTools: a.allowedTools || [], tags: [...(a.tags || []), "draft"], body: a.body, meta }));
        await vibeStore.saveSkills([...vibeStore.skills.filter((x) => x.name !== skill.name), { ...skill, enabled: false, draft: true }]);
        this.hub.emit("skill-draft", skill);
        return { name: skill.name };
      },
      ask: (q) => this.#ask(q),
      nextMessage: () => this.#nextMessage(),
      suggest: this.hidden ? null : (card) => this.emit("suggestion", card),
      // the card answers with { plan, edited }, or null for "not now"; the write lock is not held meanwhile (see #wrap)
      proposePlan: (plan) => new Promise((resolve) => {
        const endWait = this.status_.wait("question", { question: plan.title });
        const p = { plan, chatId: this.id, resolve: (r) => {
          if (this.pendingPlan !== p) return;
          endWait();
          this.pendingPlan = null;
          if (r) {
            this.gate = false;
            this.declined = false;
            this.chat.appPlan = r.plan;
          } else this.declined = true;
          this.#setStatus("running");
          this.emit("plan-answer", r);
          resolve(r);
        } };
        this.pendingPlan = p;
        this.#setStatus("approval");
        this.emit("propose", p);
      }),
      approvedPlan: () => this.chat.appPlan || null,
      checkApp: this.hub.checkApp ? (doc, signal) => this.hub.checkApp(doc, signal) : null,
      plan: (steps) => {
        this.plan = steps;
        this.emit("plan", steps);
        if (!this.chat.ledger) return;
        this.chat.ledger.steps = steps.map(({ text, status }) => ({ text, status }));
        this.#ledgerChanged();
      },
      ledger: {
        update: (patch) => {
          const l = (this.chat.ledger ||= createLedger(""));
          const notes = updateLedger(l, patch);
          this.#ledgerChanged();
          return { notes, ...settled(l), open: openPoints(l).map((p) => ({ id: p.id, text: p.text })) };
        },
        text: () => ledgerText(this.chat.ledger),
      },
      customTools: { save: async (t) => vibeStore.saveCustomTools([...vibeStore.customTools.filter((x) => x.name !== t.name), { ...t, enabled: true }]) },
      attachments: () => this.attachments,
      agents: () => this.agentMgr,
      // one plan_work job per request; created on first use and bound to this run's AgentManager
      orchestrator: (opts) => {
        if (this.orch?.runId !== this.runId && opts) this.orch = Object.assign(new Orchestrator({ manager: this.agentMgr, guideFor: (st) => this.hub.ai().then((ai) => ai.studioGuide(st)), onPlan: (steps) => ctx.plan(steps), ...opts }), { runId: this.runId });
        return this.orch?.runId === this.runId ? this.orch : null;
      },
      lookup: (name) => raw.find((t) => t.name === name),
      toolNames: () => raw.map((t) => t.name),
      openTools: () => new Set(STUDIO_TOOLSETS[this.#context()] || []), // find_tools prefers what fits the open document
      allowed: (name) => !this.restrict || this.restrict.has(name),
      policy: (name, input) => {
        const t = raw.find((x) => x.name === name);
        return t ? this.#policy(t, s)(input) : false;
      },
      snapshots: this.snapshots || (this.snapshots = new Map()),
      checkpoints: this.checkpoints || (this.checkpoints = new Map()),
      files: this.hub.files,
      chatId: this.id,
      results: this.results || (this.results = new Map()),
    };
    this.ctx = ctx;
    const base = createOpenFiniTools(app, ctx);
    const byName = new Map(base.map((t) => [t.name, t]));
    // custom tools may call any OpenFini tool
    const callTool = async (name, args) => {
      const t = byName.get(name);
      if (!t) throw new Error(`Unknown tool “${name}”.`);
      if (this.#blocked(t)) throw new Error(GATE_ERROR);
      if (!ctx.allowed(name)) throw new Error(`“${name}” is not allowed while the active skill restricts tools.`);
      // the OK for a custom tool does not cover what leaves the document through it
      const reason = await this.#policy(t, s.approval === "careful" ? { ...s, approval: "balanced" } : s)(args || {});
      if (reason && !(await this.#approve({ id: uid("call"), name, input: args || {}, reason: String(reason === true ? `Run ${name}?` : reason) }))) throw new Error("The user declined this action.");
      return t.run(args, {});
    };
    const custom = customToolDefs(vibeStore.customTools, callTool, (text) => this.emit("notice", { kind: "log", text }));
    const mcp = await this.hub.mcpTools(this);
    const ext = (await app.extensions?.vibeToolDefs().catch(() => [])) || [];
    raw = [...base, ...custom, ...mcp, ...ext].filter((t) => !s.disabledTools.includes(t.name) && !(t.name === "screenshot" && s.sendScreenshots === false) && (memoryOn || !MEMORY_TOOLS.has(t.name)) && (!COMPUTER_TOOLS.has(t.name) || computerAvailable()));
    return raw.map((t) => this.#wrap(t, s));
  }

  /** The tools listed for the model while `context` is open; `lean`: the few for a small job. Labs tools that are off never. */
  #advertised(context, extra = [...(this.restrict || [])], lean = false) {
    const names = (lean && essentialTools(TOOL_GROUPS, context, extra)) || advertisedTools(TOOL_GROUPS, context, extra);
    for (const [n, pref] of Object.entries(LABS_TOOLS)) if (!this.hub.app.prefs?.[pref]) names.delete(n);
    return names;
  }

  // ------------------------------------------------------------ running

  async #attachmentBlocks(files) {
    const blocks = [];
    for (const f of files) {
      const idx = this.attachments.length;
      this.attachments.push({ name: f.name, type: f.type, size: f.size, file: f });
      const hint = ` (attachment ${idx + 1}; open_attachment opens it as a new document)`;
      if (/^image\//.test(f.type)) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        blocks.push({ type: "text", text: `[Attached image: ${f.name}${hint}]` }, { type: "image", mime: f.type, data: btoa(bin) });
      } else if (f.size <= 4_000_000 && (/^text\//.test(f.type) || /\.(md|txt|csv|json|html?|css|m?js|svg|xml|yml|yaml|ts|tsx|jsx|py|sql)$/i.test(f.name))) {
        let text = await f.text();
        const cut = text.length > MAX_TEXT_ATTACHMENT;
        if (cut) text = text.slice(0, MAX_TEXT_ATTACHMENT);
        blocks.push({ type: "text", text: `[Attached file: ${f.name}${cut ? " (truncated)" : ""}${hint}]\n\`\`\`\n${text}\n\`\`\`` });
      } else if (/\.(pdf|ai|psd|psb|idml|sketch)$/i.test(f.name)) {
        blocks.push({ type: "text", text: `[Attached document “${f.name}” (${f.size} bytes)${hint}. You cannot read the bytes directly: call open_attachment to import it as a new document, then describe_page, describe_document_pages, extract_pdf_text or get_import_report.]` });
      } else blocks.push({ type: "text", text: `[Attached file “${f.name}” (${f.type || "unknown type"}, ${f.size} bytes)${hint} could not be read as text or image.]` });
    }
    return blocks;
  }

  /**
   * `keep` (retry, edit and resend): the start of the transcript the conversation continues from. The rest is dropped only
   * once the message is really sent: a request that cannot start (no model, locked keys, too many chats) loses nothing.
   */
  async send(text, files = [], keep = null, { auto = "" } = {}) {
    if (this.running || this.starting) return keep || auto ? undefined : this.enqueue(text, files);
    this.starting = true; // set synchronously: the hub must not reuse this chat while send() is still preparing
    this.abortCtl = new AbortController(); // Stop works while the tools are still being put together
    let good = false;
    try {
      const start = this.abortCtl.signal;
      const stopped = new Promise((r) => start.addEventListener("abort", () => r("stopped"), { once: true }));
      const run = this.#send(text, files, keep, auto, start);
      const first = await Promise.race([run, stopped.then((x) => (this.running ? run : x))]);
      good = first === "good";
      run.catch(() => {});
    } finally {
      this.starting = false;
      if (!this.running) this.abortCtl = null;
    }
    if (good && !this.hidden && this.messages.items.length) setTimeout(() => this.queueStart()?.catch((err) => this.emit("error", err)), 0);
  }

  async #send(text, files, keep, auto, stop) {
    const app = this.app;
    const s = this.settings();
    const ai = await this.hub.ai();
    // model routing: a chat-level model override becomes the primary target; "Use fallback chain" can be switched off per chat
    const ov = this.overrides || {};
    const route = ai.resolveRoute(s, { useFallback: ov.fallback !== false, primary: ov.model ? { providerId: ov.activeProvider ?? null, model: ov.model } : undefined });
    const providerId = route.targets[0].providerId || "demo";
    if ((providerId !== "demo" || route.targets.some((t) => t.providerId)) && !this.app.prefs.aiEnabled) throw new Error("AI features are turned off. Turn them on under Settings ▸ Artificial intelligence (or the switch in Settings ▸ Artificial intelligence ▸ Models) — your messages will then be sent to the provider you chose.");
    const model = providerId === "demo" ? "demo" : route.targets[0].model;
    if (!model) throw new Error("Choose a model first (model menu in the composer).");
    this.hub.assertCanStart(this);
    const glue = route.chain ? await import("./routing-glue.js") : null;
    const provider = glue ? await glue.buildRoutedProvider(this.hub, route) : await this.providerFor(providerId);
    this.restrict = null;
    const doc = app.doc;
    // a new app starts with a plan; an open gate stays until the person answers or switches plan mode off
    const planning = !this.hidden && s.planApps !== false;
    // going on with an unfinished job keeps its ledger; any other message starts a new one
    const goingOn = !!auto || (CONTINUE.test(text) && !!(this.chat.run?.canContinue || this.chat.run?.state === "running"));
    // work on an open Office document (Explain, right-click) is no new app, whatever words the question has
    const onOffice = this.chat.target?.kind === "office" && text.includes("\n\n[Vibe context]\n");
    const newApp = planning && !goingOn && !onOffice && wantsPlan(text, { hasApp: !!appMeta(doc?.web) });
    if (newApp || !planning) this.declined = false;
    this.gate = newApp || (planning && this.gate && !this.declined);
    const tools = await this.#buildTools();
    if (doc && !this.pinnedDoc) this.pinnedDoc = doc;
    const userBlocks = [...(files.length ? await this.#attachmentBlocks(files) : []), { type: "text", text }];
    const userMsg = { role: "user", content: userBlocks.length === 1 ? text : userBlocks, ...(auto ? { auto } : {}) };
    if (stop.aborted) return "stopped"; // Stop was pressed before anything was sent
    this.#closeOpenCalls();
    if (keep) {
      this.chat.messages = keep;
      this.emit("chat");
    }
    this.chat.messages.push(userMsg);
    const earlier = !goingOn && openPoints(this.chat.ledger).length ? this.chat.ledger : null;
    const request = (goingOn && this.chat.run?.request) || text;
    if (!goingOn || !this.chat.ledger) this.chat.ledger = createLedger(request.split("\n\n[Vibe context]\n")[0]);
    if (this.chat.title === "New chat") this.chat.title = text.split("\n\n[Vibe context]\n")[0].replace(/\s+/g, " ").slice(0, 48) || "New chat";
    this.chat.model = model;
    this.running = true;
    this.live = [];
    this.runId = uid("run");
    this.chat.run = { id: this.runId, state: "running", at: Date.now(), request: request.slice(0, 20000), steps: 0 };
    this.progress = [];
    this.plan = []; // the checklist of an earlier request says nothing about this one
    this.lastRun = { id: this.runId, title: text.slice(0, 40) };
    this.titles.set(this.runId, this.lastRun.title);
    this.#dropRedo();
    this.#setStatus("running");
    let releaseLock = () => {};
    // other windows can see that this chat is working (continueRun)
    globalThis.navigator?.locks?.request?.(this.#lockName(), { ifAvailable: true }, (l) => l && new Promise((r) => (releaseLock = r)))?.catch?.(() => {});
    this.#save(true);
    this.emit("message", userMsg);
    this.status_.begin({ runId: this.runId });
    this.emit("ledger", this.ledger);
    this.emit("parked", this.parked);

    // computer use is on: the rules for it (screen text is untrusted, no secrets) go into the system prompt
    this.computerPrompt = s.computerUse?.enabled && computerAvailable() ? (await import("./computer-policy.js")).COMPUTER_PROMPT : "";
    const mem = await this.#memoryFor(text).catch(() => ({ selected: [], considered: 0 }));
    // a model on this device gets short instructions and as many tools as its memory allows (ai/local.js)
    const small = vibeStore.provider(providerId)?.preset === "openfini-local" ? (await import("../ai/local.js")).planFor(tools, this.#context(), await (await this.providerFor(providerId)).contextOf(model), TOOL_GROUPS, this.#appPrompts().join("").length) : null;
    this.lean = !small && this.#isSmall(s, text, goingOn);
    if (this.lean || small) {
      const on = new Set(tools.map((x) => x.name));
      const open = vibeStore.settings.sendOpen === false ? "" : await openNow(app, text, (name) => on.has(name));
      if (open) {
        userMsg.open = small ? open.slice(0, 2400) : open;
        this.emit("open", userMsg); // the chat says what went along
      }
    }
    const jobNote = goingOn && hasContent(this.chat.ledger) ? ledgerText(this.chat.ledger) : earlier ? `${ledgerText(earlier, { title: "An earlier job of this chat that was not finished" })}\nThe user has written something new. Go on with the earlier job only when they ask for it.` : "";
    this.jobNote = small ? jobNote.slice(0, 1200) : jobNote;
    const system = this.#systemPrompt(ai, s, mem.selected, small);
    this.lastContext = { memory: mem.selected.map((m) => m.id), systemChars: system.length, tools: tools.length, time: Date.now() };
    vibeStore.noteMemoryUse(this.lastContext.memory).catch(() => {});

    // AI log (vibe/ai-log.js, docs/ai-logging.md): metadata by default, content only when verbose logging is on
    const runLog = vibeStore.settings.aiLog !== false ? createRunLog({ verbose: !!vibeStore.settings.aiLogVerbose }) : null;
    runLog?.start({ chat: this.id, model, provider: providerId, route: route.chain ? s.activeRoute || "chain" : null, system, skills: (this.ctx.skills || []).map((x) => x.name), tools: tools.length, prompt: text, source: this.chat.source || (this.hidden ? "quick-action" : "chat"), mode: s.approval });
    this.runLog = runLog;
    const approve = (call) => this.#approve(call);
    // a look or a change, for the check before "done"; call_tool counts as the tool it calls
    const byName = new Map(tools.map((x) => [x.name, x]));
    const kindOf = (name, input) => {
      if (name === "call_tool" && input?.name) name = String(input.name);
      const x = byName.get(name);
      return !x ? "" : !x.readOnly ? (name === "ask_user" ? "" : "change") : LOOKS.test(name) ? "look" : "";
    };
    const effect = (name, input) => {
      if (name === "call_tool" && input?.name) name = String(input.name);
      return !!effectOf(byName.get(name), name);
    };
    this.blind = () => provider.sees?.(model) === false;
    const local = /^https?:\/\/(localhost|127\.|\[::1\])/i.test(vibeStore.provider(providerId)?.baseUrl || "");
    const control = (this.control = new RunControl({
      status: this.status_,
      settings: s,
      signal: this.abortCtl.signal,
      ledger: () => this.chat.ledger,
      queue: this.messages,
      request,
      fresh: !goingOn,
      look: this.blind() ? "a describe or read tool (you cannot see pictures)" : LOOK_WITH[this.#context()],
      deliver: (items) => this.#deliver(items),
      facts: () => this.#facts(tools),
      canList: () => byName.has("task_ledger") && (!small || small.names.has("task_ledger")) && (!this.restrict || this.restrict.has("task_ledger")),
      quick: this.hidden,
      model,
      prices: s.runCost > 0 ? await this.#prices(provider, model) : null,
      local,
    }));
    this.status_.progress({ who: { model, local }, limits: control.limits, points: settled(this.chat.ledger) });
    const lists = small ? null : this.#advertise(s);
    const startedIn = this.#context();
    let instructions = system;
    const widen = (this.widen = () => {
      if (!this.lean) return;
      this.lean = false;
      instructions = this.#systemPrompt(ai, s, mem.selected);
    });
    const emitEvent = (ev) => {
      // more than a small job after all: from now on everything a large one gets is listed
      if (this.lean && (outgrown(ev, { known: (n) => byName.has(n), listed: (n) => !lists || !byName.has(n) || lists(byName.get(n)) }) || this.#context() !== startedIn)) widen();
      runLog?.event(ev);
      control.event(ev, kindOf, effect);
      this.status_.event(ev);
      if (local && (ev.type === "step" || ev.type === "request")) this.#tellLoading(provider, model);
      if (ev.type === "timing" && providerId !== "demo" && !glue) noteSpeed(providerId, model, ev);
      if (LIVE_TYPES.has(ev.type)) this.#keepLive(ev);
      const was = this.activity;
      if (ev.type === "model_limit") this.#tellLimit(ev);
      if (ev.type === "route_fallback") {
        this.activity = "route_fallback";
        this.emit("notice", { kind: "info", text: ev.text });
      } else if (ev.type === "tool_start") this.activity = ev.name;
      else if (ev.type === "thinking") this.activity = "thinking";
      else if (ev.type === "text") this.activity = "writing";
      else if (ev.type === "usage") {
        this.usage.input += ev.input || 0;
        this.usage.output += ev.output || 0;
      }
      if (ev.type === "tool_start" || ev.type === "step" || ev.type === "agent_status" || (this.activity !== was && (ev.type === "thinking" || ev.type === "text"))) this.hub.sessionActivity(this, ev);
      this.emit("event", ev);
    };

    // sub-agents of this request
    const agentModel = providerId === "demo" ? "demo" : s.agentModel || model;
    // sub-agents use the chain too (unless the route turns that off); their own model replaces the primary target
    const agentProvider = glue && route.policy.fallbackBackground ? await glue.buildRoutedProvider(this.hub, route, { primaryModel: providerId === "demo" ? undefined : agentModel }) : provider;
    const toolTimeout = (x, input) => {
      const name = x.name === "call_tool" ? String(input?.name || "call_tool") : x.name;
      return x.waitsForUser || x.custom || NO_LIMIT.has(name) ? 0 : SLOW.test(name) ? 60 * 60_000 : 10 * 60_000;
    };
    const onFailure = async (e) => (await import("./call-help.js")).helpFor(e, { doc: this.app.doc, tools, skills: this.ctx.skills });
    const makeManager = (parentTools, depth, budget, signal, prefix) => {
      const mgr = new AgentManager({
        runAgent: ai.runAgent,
        provider: agentProvider,
        model: agentModel,
        parentTools,
        depth,
        budget,
        prefix,
        signal,
        // free models refuse requests that come at the same time
        settings: { maxConcurrent: isFree(agentModel) ? 1 : s.maxAgents ?? 3, maxSteps: s.agentSteps ?? 40, budgetSteps: s.agentBudgetSteps ?? 400, budgetTokens: s.agentBudgetTokens ?? 6000000 },
        onEvent: emitEvent,
        approve,
        guideFor: (st) => ai.studioGuide(st),
        runOptions: (agent) => ({ ...control.childHooks(agent.ctl.signal), contextBudget: small ? small.history : CONTEXT, toolTimeout, onFailure }),
        toolsFor: (agent, childTools) => {
          // nested agents get their own manager bound to the child's tools (depth limit is enforced by resolveToolset)
          if (!childTools.some((t) => t.name === "spawn_agent")) return childTools;
          let sub = null;
          const nested = agentTools(app, { agents: () => (sub ||= makeManager(childTools, depth + 1, mgr.budget, agent.ctl.signal, `${agent.id}.`)) }).map((t) => this.#wrap(t, s));
          return childTools.map((t) => nested.find((n) => n.name === t.name) || t);
        },
      });
      return mgr;
    };
    // what matters here comes first: a model that takes only so many tools gets those
    const first = this.#advertised(this.#context());
    const ordered = [...tools.filter((x) => first.has(x.name)), ...tools.filter((x) => !first.has(x.name))];
    const run = agentTurn(s.agentDriver, ai.runAgent);
    let turns = 0;
    /** One turn of the assistant over the transcript as it is now; its messages are added to the chat. */
    const turn = async () => {
      const hooks = control.hooks();
      this.agentMgr = makeManager(tools, 0, this.agentMgr && turns ? this.agentMgr.budget : null, this.abortCtl.signal, turns++ ? `a${turns}.` : "a");
      const r = await run({
        provider,
        model,
        system: () => (turns === 1 ? instructions : this.#systemPrompt(ai, s, mem.selected)), // later turns: the app is open now
        messages: withOpen(this.chat.messages, vibeStore.settings.sendOpen !== false),
        tools: ordered,
        ...hooks,
        beforeStep: (x) => (takeOpenEdits(this.app.doc), hooks.beforeStep(x)), // the model sees what is still being typed
        onFailure,
        onMessage: (m) => {
          this.progress.push(m);
          if (m.role === "user") this.#save(); // calls and their results are stored together
        },
        toolTimeout,
        contextBudget: CONTEXT,
        reasoning: { perModel: true }, // what was chosen for the model that answers (thinking.js)
        signal: this.abortCtl.signal,
        onEvent: emitEvent,
        approve,
        advertise: small ? (x) => small.names.has(x.name) || !!this.restrict?.has(x.name) : lists,
        ...(small ? { contextBudget: small.history, maxResultChars: small.result } : {}),
        onTruncated: (x) => this.#storeResult(x),
      });
      // a run that ends while agents still work: stop them (their result could not be reported anymore)
      this.agentMgr.cancelAll("The parent request ended.");
      for (const m of r.messages) this.chat.messages.push(m);
      this.progress = [];
      return r;
    };

    let failed = false;
    let res = null;
    let runError = null;
    try {
      res = await turn();
      if (this.#shouldCheck(s, res)) {
        const { repair } = await import("./repair.js");
        res = await repair({
          first: res,
          settings: { rounds: s.autoFixRounds, tokens: s.autoFixTokens },
          signal: this.abortCtl.signal,
          check: (signal) => this.hub.checkApp(this.#appDoc(), signal),
          turn: (report) => {
            const m = { role: "user", content: report };
            this.chat.messages.push(m);
            this.emit("message", m);
            return turn();
          },
          onState: (st) => {
            this.fixing = st;
            if (st.state === "checking") this.status_.set("checking", { check: { round: st.round, max: st.max } });
            this.activity = st.state === "checking" ? "checking" : this.activity;
            this.emit("fix", st);
            this.hub.sessionChanged(this);
          },
        });
      }
      failed = res.stopReason === "error";
      const reason = { aborted: "stopped", error: "error" }[res.stopReason] || res.reason || (res.stopReason === "end" ? "answered" : "budget");
      res = { ...res, reason, message: control.message(reason, res.error, res.errorInfo) };
      this.#finish(res);
      if (failed) log.warn("ai", `The assistant run failed: ${String(res.error || "unknown error").slice(0, 300)}`);
      this.emit("done", res);
    } catch (err) {
      failed = true;
      runError = err;
      log.warn("ai", "The assistant run failed", err);
      this.#finish({ reason: "error", message: control.message("error", String(err?.message || err), err) });
      this.emit("error", err);
    } finally {
      this.agentMgr?.cancelAll("Stopped.");
      this.running = false;
      this.abortCtl = null;
      this.control = null;
      this.jobNote = "";
      this.chat.messages.push(...this.progress.splice(0)); // the loop threw: what it did stays in the transcript
      releaseLock();
      this.restrict = null;
      this.activity = "";
      for (const r of this.pendingApprovals.splice(0)) r.resolve(false);
      for (const q of this.pendingAsks.splice(0)) q.resolve("");
      this.pendingPlan?.resolve(null);
      this.fixing = null;
      this.#recordRun(this.lastRun);
      if (this.hub.files.expired(this.runId)) this.emit("notice", { kind: "info", text: t("This run changed more file content than OpenFini keeps for undo. It cannot be undone in one step.") });
      if (runLog) recordRun(runLog.finish({ stopReason: res?.stopReason, error: runError }));
      this.#setStatus(failed ? "error" : "done");
      this.emit("status", "idle");
      this.#save(true);
      this.emit("runs", this.runs);
    }
    return ["complete", "answered"].includes(this.chat.run?.reason) ? "good" : "paused";
  }

  #finish({ reason, message }) {
    const nothing = !!this.control?.nothing && ["answered", "incomplete"].includes(reason);
    this.status_.finish(reason, { message, nothing });
    const { canContinue } = this.status_.snapshot();
    this.chat.run = { ...this.chat.run, state: "ended", at: Date.now(), reason, canContinue, nothing: nothing || undefined, ...(canContinue ? {} : { request: undefined }) };
    this.emit("ledger", this.ledger);
  }

  /** One calm line, once per chat and model: something was left out, and the text goes on. */
  #tellLimit({ what, model, n }) {
    const key = `${what} ${model}`;
    if (this.limitNotes.has(key)) return;
    const name = String(model).split("/").pop();
    const text = {
      images: t("{model} cannot see pictures. It works on with the text; your pictures stay in the chat.", { model: name }),
      refused: t("The AI service did not take the picture. Vibe works on with the text; your picture stays in the chat."),
      thinking: t("{model} did not accept the thinking setting. Vibe works on without it.", { model: name }),
      tools: t("{model} takes only {n} tools at once. Vibe gives it the most important ones, and it can look for the others.", { model: name, n }),
    }[what];
    if (!text) return;
    this.limitNotes.set(key, { kind: "info", text, ...(what === "images" ? { action: "model" } : {}) });
    this.emit("notice", this.limitNotes.get(key));
  }

  /** The events that rebuild the running answer when the person switches to this chat. Bounded: a run can take hours. */
  #keepLive(ev) {
    const last = this.live.at(-1);
    if ((ev.type === "text" || ev.type === "thinking") && last?.type === ev.type) {
      this.live[this.live.length - 1] = { ...last, delta: last.delta + ev.delta };
      return;
    }
    this.live.push(ev);
    const old = this.live.length - 300;
    const x = old >= 0 ? this.live[old] : null;
    if (x?.type === "tool_end") this.live[old] = { ...x, result: typeof x.result === "string" ? x.result.slice(0, 2000) : (x.result || []).filter((b) => b.type === "text").map((b) => ({ ...b, text: String(b.text).slice(0, 2000) })) };
    if (this.live.length > 6000) this.live.splice(0, 1000);
  }

  /** A run that was cut off may end with calls that have no result; no service accepts such a transcript. */
  #closeOpenCalls() {
    const last = this.chat.messages.at(-1);
    const calls = last?.role === "assistant" && Array.isArray(last.content) ? last.content.filter((b) => b.type === "tool_use") : [];
    if (calls.length) this.chat.messages.push({ role: "user", content: calls.map((b) => ({ type: "tool_result", toolUseId: b.id, content: "Interrupted: OpenFini was closed. Look at the document to see whether this was done.", isError: true })) });
  }

  /** Plan mode: what may not run now. Switching it off in the settings counts at once. */
  #blocked(t) {
    return this.settings().planApps !== false && ((this.gate && !mayRunBeforePlan(t)) || (this.declined && t.name === "create_app"));
  }

  /** The document this chat works on, also when the person looks at another tab. */
  #appDoc() {
    return this.pinnedDoc && this.app.docs?.includes(this.pinnedDoc) ? this.pinnedDoc : this.app.doc;
  }

  /** Errors are corrected by themselves only for apps this run changed, and only after the assistant had finished. */
  #shouldCheck(s, res) {
    const doc = this.#appDoc();
    return s.autoFix !== false && !this.hidden && res.stopReason === "end" && !!this.hub.checkApp && !!appMeta(doc?.web) && this.hub.files.count(this.runId, { doc }) > 0;
  }

  abort() {
    this.abortCtl?.abort();
    this.agentMgr?.cancelAll("Stopped by the user.");
  }

  // ------------------------------------------------------------ undo of runs

  /** What is left of a run: history steps in open documents and files that differ from what it found. */
  #remaining(run, o) {
    const files = this.hub.files;
    const docs = (this.app.docs || []).map((doc) => ({ doc, steps: o?.task ? taskSteps(doc.history, run, o.task) : runSteps(doc.history, run), files: files.count(run, { ...o, doc }) })).filter((x) => x.steps || x.files);
    const steps = docs.reduce((n, x) => n + x.steps, 0);
    const count = docs.reduce((n, x) => n + x.files, 0);
    return { docs, steps, files: count, edits: steps + count };
  }

  /** Adds or updates the undo record of a finished run. */
  #recordRun({ id, title }) {
    const { docs, ...rest } = this.#remaining(id);
    const old = this.runs.find((r) => r.run === id);
    if (!docs.length) return;
    const rec = { run: id, title, doc: docs[0].doc, docs: docs.map((x) => x.doc), ...rest };
    if (old) Object.assign(old, rec);
    else {
      this.runs.push(rec);
      const order = [...this.titles.keys()];
      this.runs.sort((a, b) => order.indexOf(a.run) - order.indexOf(b.run)); // one that came back goes where it was
    }
  }

  /** The run can no longer be undone completely: the memory limit or the history limit dropped a part of it. */
  runExpired(rec) {
    return this.lostRuns.has(rec) || this.hub.files.expired(rec.run) || rec.docs.some((d) => d.history.trimmedRuns.has(rec.run));
  }

  #dropRedo() {
    for (const u of this.undone.splice(0)) if (u.files) this.hub.files.dropRedo(u.files);
  }

  #undoResult(r) {
    this.lastUndo = { undone: 0, reason: "", conflicts: [], partial: false, ...r };
    this.lastUndoError = this.lastUndo.reason;
    return this.lastUndo.undone;
  }

  /** One text for several conflicts; the document is named when the run touched more than one. */
  #explain(conflicts, docs) {
    const lines = conflicts.map((c) => (docs > 1 && c.by !== "closed" && c.by !== "expired" ? `${c.doc.name}: ${c.reason}` : c.reason));
    return [...lines.slice(0, 6), ...(lines.length > 6 ? [t("… and {n} more.", { n: lines.length - 6 })] : [])].join("\n");
  }

  /**
   * Undoes the newest run of this chat: its steps in every open document and every file it changed. When something
   * was changed afterwards by the user or another chat, nothing is undone and `lastUndoError` says what is in the way;
   * `partial: true` (after asking the user) undoes the rest and leaves those files and documents alone.
   * Returns the number of changes undone; `lastUndo` has the details ({ conflicts, partial: a partial undo is possible }).
   */
  undoLastRun({ partial = false } = {}) {
    const rec = this.runs[this.runs.length - 1];
    if (!rec) return this.#undoResult({});
    if (this.running) return this.#undoResult({ reason: t("Wait until the current request has finished (or stop it) before undoing.") });
    const { files } = this.hub;
    const plan = files.plan(rec.run);
    const conflicts = [...plan.conflicts];
    const docs = [];
    for (const doc of rec.docs) {
      if (!this.app.docs.includes(doc)) {
        if (!conflicts.some((c) => c.by === "closed" && c.doc === doc)) conflicts.push({ by: "closed", doc, reason: t("“{doc}” was closed. The changes of this run in it can no longer be undone.", { doc: doc.name }) });
        continue;
      }
      const c = undoRunCheck(doc.history, rec.run);
      if (doc.history.trimmedRuns.has(rec.run)) conflicts.push({ by: "expired", doc, reason: t("The first steps of this run in “{doc}” are older than the undo history. Only the later ones can still be undone.", { doc: doc.name }) });
      if (c.ok) docs.push(doc);
      else if (c.steps) conflicts.push({ by: c.blockedBy, doc, reason: c.reason });
    }
    const some = docs.length > 0 || plan.items.length > 0;
    if (conflicts.length && !(partial && some)) {
      const reason = this.#explain(conflicts, rec.docs.length);
      if (!some && conflicts.every((c) => c.by === "expired" || c.by === "closed")) {
        // it can never be undone: it must not block the older runs
        this.runs.pop();
        this.lostRuns.add(rec);
        this.emit("runs", this.runs);
      }
      this.#undoResult({ reason, conflicts, partial: some });
      if (!some) this.emit("notice", { kind: "info", text: reason }); // else the caller asks about the rest
      return 0;
    }
    if (!some) {
      // everything was taken back by hand (Ctrl+Z, a restored checkpoint): the record goes, older runs become reachable
      this.runs.pop();
      this.#undoResult({ reason: t("This run was already undone."), already: true });
      this.emit("runs", this.runs);
      return 0;
    }
    let done = null;
    try {
      // files first: when one cannot be written, they all go back and the documents stay as they are
      if (plan.items.length) done = files.undo(rec.run, plan);
    } catch (err) {
      return this.#undoResult({ reason: t("The files could not be restored: {error}", { error: err.message }) });
    }
    const steps = docs.map((doc) => ({ doc, n: undoRun(doc, rec.run).undone }));
    this.runs.pop();
    this.undone.push({ rec, steps, files: done });
    this.#undoResult({ undone: plan.items.length + steps.reduce((n, x) => n + x.n, 0), conflicts });
    this.app.emit("docchange", {});
    this.emit("runs", this.runs);
    return this.lastUndo.undone;
  }

  /** Puts the run back that was undone last (until the next request). All or nothing. Returns the changes redone. */
  redoLastRun() {
    const u = this.undone[this.undone.length - 1];
    if (!u) return this.#undoResult({});
    if (this.running) return this.#undoResult({ reason: t("Wait until the current request has finished (or stop it) before undoing.") });
    const { files } = this.hub;
    const conflicts = u.files ? [...files.planRedo(u.files).conflicts] : [];
    for (const { doc, n } of u.steps) if (n && !(this.app.docs.includes(doc) && redoRunCheck(doc.history, u.rec.run, n))) conflicts.push({ by: "user", doc, reason: t("“{doc}” was edited or closed after the undo.", { doc: doc.name }) });
    if (conflicts.length) return this.#undoResult({ reason: this.#explain(conflicts, 1), conflicts });
    const count = (u.files?.items.length || 0) + u.steps.reduce((n, x) => n + x.n, 0);
    try {
      if (u.files) files.redo(u.files);
    } catch (err) {
      return this.#undoResult({ reason: t("The files could not be restored: {error}", { error: err.message }) });
    }
    for (const { doc, n } of u.steps) for (let i = 0; i < n; i++) doc.redo();
    this.undone.pop();
    this.runs.push(u.rec);
    this.#undoResult({ undone: count });
    this.app.emit("docchange", {});
    this.emit("runs", this.runs);
    return count;
  }

  // ------------------------------------------------------------ undo of one step (vibe/checkpoints.js)

  /** The steps of a run: one per tool call that changed something, oldest first. */
  stepsOf(run) {
    return this.hub.steps.ofRun(run);
  }

  /**
   * Takes one step back, or puts it back (`redo`). Later steps and the person's own edits stay; when one of them needs
   * this step, nothing happens and `blockers` says which. `withLater` also takes back the assistant's steps that need it.
   * @returns {Promise<{undone:number, blockers:object[]}>}
   */
  undoStep(step, { redo = false, withLater = false } = {}) {
    const { steps } = this.hub;
    return this.#undoSteps(step.run, [step], () => (redo ? steps.bringBack(step) : steps.undo(step, { withLater })));
  }

  /**
   * Takes back the latest run although something came after it, step by step from the newest: the later work stays.
   * All or nothing. For the case where undoLastRun() cannot (the document history only goes back from its end).
   */
  undoRunAlone() {
    const rec = this.runs.at(-1);
    const { steps } = this.hub;
    const list = rec ? this.stepsOf(rec.run).filter((s) => steps.state(s) === "done").reverse() : [];
    if (!list.length) return Promise.resolve({ undone: 0, blockers: [] });
    return this.#undoSteps(rec.run, list, async () => {
      const done = [];
      let r = null;
      for (const step of list) {
        r = await steps.undo(step);
        if (r.undone) done.push(step);
        else if (r.blockers.length) break;
      }
      if (!r.blockers.length && !this.#remaining(rec.run).edits) return { undone: done.length, blockers: [] };
      for (const step of done.reverse()) await steps.bringBack(step);
      return { undone: 0, blockers: r.blockers };
    });
  }

  async #undoSteps(at, list, run) {
    if (this.running) throw new Error(t("Wait until the current request has finished (or stop it) before undoing."));
    const release = await this.hub.lock.acquire(`${this.id}:step-undo`, { label: `${this.chat.title.slice(0, 30)} · undo step` });
    try {
      const docs = [...new Set(list.flatMap((s) => s.parts.map((p) => p.doc)))].filter((d) => d.web?.disk && this.app.docs.includes(d));
      if (!docs.length) return await run();
      await Promise.all(docs.map((d) => d.web.sync())); // a change made outside counts as somebody else's
      let r = null;
      await (await import("./disk-files.js")).withDisk(docs, null, async () => (r = await run()));
      return r;
    } finally {
      release();
      // the run's own record shrinks and grows with its steps
      if (this.#remaining(at).edits) this.#recordRun({ id: at, title: this.runs.find((r) => r.run === at)?.title || this.titles.get(at) || "" });
      else this.runs = this.runs.filter((r) => r.run !== at);
      this.emit("runs", this.runs);
    }
  }

  // ------------------------------------------------------------ plan_work tasks (Activity tab controls)

  /** Cancels one task of the current plan_work job (stops its agent). Returns false when it already finished. */
  cancelTask(id) {
    if (!this.orch?.tasks.length) return false;
    return this.orch.cancel(id);
  }

  /** Open documents with edits of task `id` of the latest plan_work job: [{ doc, steps }] (history steps and files). */
  taskEdits(id) {
    if (!this.orch) return [];
    return this.#remaining(this.orch.runId, { task: id }).docs.map((x) => ({ doc: x.doc, steps: x.steps + x.files }));
  }

  /**
   * Undoes the edits of one finished task in every open document, under the write lock. A document or file where newer
   * edits (another task, chat or the user) sit on top is left alone and named in `reasons`.
   * @returns {Promise<{undone:number, reasons:string[]}>}
   */
  async undoTask(id) {
    const o = this.orch;
    const t = o?.tasks.find((x) => x.id === id);
    if (!t) throw new Error(`Unknown task “${id}”.`);
    if (!["done", "error", "cancelled"].includes(t.status)) throw new Error("Wait until the task has finished (or cancel it) before undoing it.");
    const release = await this.hub.lock.acquire(`${this.id}:task-undo`, { label: `${this.chat.title.slice(0, 30)} · undo task` });
    let undone = 0;
    const reasons = [];
    try {
      for (const { doc } of this.taskEdits(id)) {
        const { files } = this.hub;
        const disk = doc.web?.disk ? await import("./disk-files.js") : null;
        if (disk) await doc.web.sync(); // a change made outside counts as somebody else's
        const plan = files.plan(o.runId, { task: id, doc });
        if (plan.items.length) {
          const undo = () => files.dropRedo(files.undo(o.runId, plan, { task: id }));
          await (disk ? disk.withDisk([doc], null, undo) : undo());
          undone += plan.items.length;
        }
        reasons.push(...plan.conflicts.map((c) => `${doc.name}: ${c.reason}`));
        if (!taskSteps(doc.history, o.runId, id)) continue;
        const r = undoTask(doc, o.runId, id);
        if (r.reason) reasons.push(`${doc.name}: ${r.reason}`);
        undone += r.undone;
      }
    } finally {
      release();
    }
    if (undone) {
      if (!this.taskEdits(id).length) o.markUndone(id); // else the button stays for what was left alone
      // the run's own record shrinks with it (and goes away when nothing of it is left)
      const rec = this.runs.find((x) => x.run === o.runId);
      if (rec && this.#remaining(rec.run).edits) this.#recordRun({ id: rec.run, title: rec.title });
      else this.runs = this.runs.filter((x) => x !== rec);
      this.app.emit("docchange", {});
      this.emit("runs", this.runs);
    }
    return { undone, reasons };
  }
}
