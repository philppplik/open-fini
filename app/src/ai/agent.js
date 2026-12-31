// Agent loop: streams the model, executes tool calls, validates input, handles approval, retries, aborts.
// Pure: talks to a provider object only (see providers/*), never to the DOM or network directly.

import { ProviderError, abortError, isAbortError, makeId, sleep as defaultSleep, textOf, toBlocks } from "./util.js";
import { validateSchema } from "../core/json-schema.js";
import { createProgressGuard } from "./progress-guard.js";
import { refusedForAssistant } from "../platform/native-door.js";
import { callErrors, closestTool, repairCall } from "./tool-args.js";

export { validateSchema };

/**
 * @typedef {object} ToolDef
 * @property {string} name
 * @property {string} description
 * @property {object} inputSchema JSON Schema (object)
 * @property {(input:any, ctx:{id:string,name:string,signal?:AbortSignal,step:number,report:(text:string)=>void})=>any} run
 *   returns string | object (JSON-stringified) | Block[]
 * @property {(input:any)=>boolean|string} [needsApproval] (may be async) truthy asks the user first; a string is shown as the reason
 * @property {(input:any)=>{input:any,notes:string[]}} [prepare] repairs calls inside the input; runs before the approval
 * @property {boolean} [readOnly] read-only tools of one step run in parallel
 */

// ------------------------------------------------------------------ sizes, truncation, compaction

const IMAGE_CHARS = 6000; // ~1.5k tokens per image

function blockChars(b) {
  if (!b) return 0;
  switch (b.type) {
    case "text":
      return (b.text || "").length;
    case "thinking":
      return (b.text || "").length;
    case "image":
      return IMAGE_CHARS;
    case "tool_use":
      return (b.name || "").length + JSON.stringify(b.input ?? {}).length;
    case "tool_result":
      return typeof b.content === "string" ? b.content.length : toBlocks(b.content).reduce((n, x) => n + blockChars(x), 0);
    default:
      return 0;
  }
}

function messageChars(m) {
  return typeof m.content === "string" ? m.content.length : toBlocks(m.content).reduce((n, b) => n + blockChars(b), 0);
}

/**
 * Rough token estimate (characters / 4; images count as ~1.5k tokens).
 * @param {{role:string,content:any}[]} messages
 * @returns {number}
 */
export function estimateTokens(messages) {
  let chars = 0;
  for (const m of messages || []) chars += messageChars(m) + 4;
  return Math.ceil(chars / 4);
}

/**
 * Shortens text to `max` characters keeping the head and the tail, with a marker in between.
 * @param {string} text
 * @param {number} max
 */
export function truncateText(text, max) {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.7);
  const tail = Math.max(0, max - head);
  const omitted = text.length - head - tail;
  return `${text.slice(0, head)}\n\n[... ${omitted} characters omitted ...]\n\n${tail ? text.slice(text.length - tail) : ""}`;
}

/**
 * Returns a copy of the transcript that fits `maxChars`: old image blocks and old tool results are
 * replaced by short markers (oldest first); if still too large, old long text is shortened.
 * The last `keepRecent` messages are never touched. The input is not mutated.
 * @param {{role:string,content:any}[]} messages
 * @param {{maxChars?:number, keepRecent?:number, only?:"images"}} [opts] `only`: nothing but the pictures goes
 */
export function compactMessages(messages, { maxChars = 200000, keepRecent = 6, only } = {}) {
  const total = (arr) => arr.reduce((n, m) => n + messageChars(m), 0);
  if (total(messages) <= maxChars) return messages;
  const out = messages.map((m) => (typeof m.content === "string" ? m : { ...m, content: m.content.map((b) => ({ ...b })) }));
  const limit = Math.max(0, out.length - keepRecent);
  let size = total(out);
  const edit = (fn) => {
    for (let i = 0; i < limit && size > maxChars; i++) {
      const m = out[i];
      if (typeof m.content === "string") {
        const r = fn(m, null);
        if (r) {
          const before = m.content.length;
          m.content = r;
          size += m.content.length - before;
        }
        continue;
      }
      for (let k = 0; k < m.content.length && size > maxChars; k++) {
        const b = m.content[k];
        const before = blockChars(b);
        const nb = fn(m, b);
        if (nb) {
          m.content[k] = nb;
          size += blockChars(nb) - before;
        }
      }
    }
  };
  // 1) images in old messages and in old tool results
  edit((m, b) => {
    if (!b) return null;
    if (b.type === "image") return { type: "text", text: "[image omitted]" };
    if (b.type === "tool_result" && Array.isArray(b.content) && b.content.some((x) => x.type === "image")) {
      return { ...b, content: b.content.map((x) => (x.type === "image" ? { type: "text", text: "[image omitted]" } : x)) };
    }
    return null;
  });
  if (only) return out;
  // 2) old tool results
  edit((m, b) => (b && b.type === "tool_result" && blockChars(b) > 40 ? { ...b, content: "[result omitted]" } : null));
  // 3) old long text and tool inputs
  edit((m, b) => {
    if (!b) return m.content.length > 1500 ? truncateText(m.content, 1500) : null;
    if (b.type === "text" && b.text.length > 1500) return { ...b, text: truncateText(b.text, 1500) };
    if (b.type === "tool_use" && blockChars(b) > 1500) return { ...b, input: { _omitted: "[input omitted]" } };
    return null;
  });
  return out;
}

/** What was done in the dropped part, from the calls themselves: no model writes it, and no tool output gets into it. */
function digest(messages) {
  const calls = new Map();
  let failed = 0;
  for (const m of messages) {
    for (const b of toBlocks(m.content)) {
      if (b.type === "tool_result" && b.isError) failed++;
      if (b.type !== "tool_use") continue;
      const c = calls.get(b.name) || { n: 0, targets: new Set() };
      c.n++;
      const i = b.input || {};
      for (const v of [i.path, i.name, i.title, i.id]) if (typeof v === "string" && v && c.targets.size < 6) c.targets.add(v.replace(/\s+/g, " ").slice(0, 40));
      calls.set(b.name, c);
    }
  }
  if (!calls.size) return "";
  return `Calls so far: ${[...calls].map(([n, c]) => `${n} ×${c.n}${c.targets.size ? ` (${[...c.targets].join(", ")}${c.n > c.targets.size ? ", …" : ""})` : ""}`).join("; ").slice(0, 3000)}${failed ? `; ${failed} failed` : ""}.`;
}

/** What the user wrote in the dropped part. The latest request stays nearly whole, earlier words are shortened. */
function userWords(messages, dropped) {
  const said = (m) => m.role === "user" && !m.auto && !toBlocks(m.content).some((b) => b.type === "tool_result");
  const words = (m) => toBlocks(m.content).filter((b) => b.type === "text" && !b.fold).map((b) => b.text).join("\n").trim();
  const request = messages.findLast((m) => said(m) && !m.steer);
  const lines = dropped.filter((m) => m !== request && said(m)).slice(-12).map((m) => `- ${truncateText(words(m), 400).replace(/\n+/g, " ")}`);
  return [lines.length ? `The user also wrote:\n${lines.join("\n")}` : "", dropped.includes(request) ? `The current request of the user:\n${truncateText(words(request), 8000)}` : ""].filter(Boolean).join("\n\n");
}

/**
 * Makes room in a long transcript: first what compactMessages does, then the older steps are dropped as a whole. The first
 * message and the latest ones stay; the words of the user and `note` (the task ledger) are kept where the cut is.
 * @param {{role:string,content:any}[]} messages
 * @param {{maxChars:number, keepRecent?:number, note?:string, full?:object[]}} o `full`: the transcript before any folding
 */
export function foldHistory(messages, { maxChars, keepRecent = 6, note = "", full = messages }) {
  const total = (arr) => arr.reduce((n, m) => n + messageChars(m), 0);
  const small = compactMessages(messages, { maxChars, keepRecent });
  const folded = small.some((m) => Array.isArray(m.content) && m.content.some((b) => b.fold));
  const isStep = (m) => m.role === "assistant";
  const first = small.findIndex((m) => m.role === "user");
  let size = total(small);
  if (first < 0 || (size <= maxChars && !note && !folded)) return small;
  // where the kept part begins: an answer of the model, so that every result keeps its call
  let cut = first + 1;
  if (size > maxChars) {
    const lastStart = small.findLastIndex(isStep);
    for (; cut < lastStart && (size > maxChars || !isStep(small[cut])); cut++) size -= messageChars(small[cut]);
  }
  const kept = small.slice(cut);
  const dropped = full.slice(first + 1, full.length - kept.length);
  const text = [dropped.length ? "[Earlier steps were shortened to make room. Look at the document when you need a detail; do not repeat finished work.]" : "", digest(dropped), userWords(full, dropped), note].filter(Boolean).join("\n\n");
  const head = small[first];
  const content = toBlocks(head.content).filter((b) => !b.fold);
  return [...small.slice(0, first), { ...head, content: text ? [...content, { type: "text", text, fold: true }] : content }, ...kept];
}

// ------------------------------------------------------------------ the loop

function normalizeResult(result, max, onLong) {
  // onLong(fullText) may store the whole text and return a note that tells the model how to read the rest
  const cut = (text) => (text.length > max && onLong ? `${truncateText(text, max)}${onLong(text) || ""}` : truncateText(text, max));
  if (typeof result === "string") return cut(result);
  if (result === undefined || result === null) return "OK";
  if (Array.isArray(result) && result.length && result.every((b) => b && (b.type === "text" || b.type === "image"))) {
    return result.map((b) => (b.type === "text" ? { ...b, text: truncateText(b.text ?? "", max) } : b));
  }
  let s;
  try {
    s = typeof result === "object" ? JSON.stringify(result) : String(result);
  } catch {
    s = String(result);
  }
  return cut(s ?? "OK");
}

/**
 * Runs the agent loop until the model stops calling tools, the step limit is hit, the run is aborted, or an
 * unrecoverable provider error occurs.
 *
 * Events (via onEvent): step, text, thinking, tool_start, tool_end, usage, retry, done.
 * `approve({id,name,input,reason})` is awaited when a tool's `needsApproval(input)` is truthy; without an
 * `approve` callback such tools are declined.
 *
 * @param {object} o
 * @param {{stream:Function}} o.provider
 * @param {string} o.model
 * @param {string} [o.system]
 * @param {{role:string,content:any}[]} o.messages existing transcript (not mutated)
 * @param {ToolDef[]} [o.tools] the important ones first: some models take only so many (ai/model-limits.js)
 * @param {(tool: ToolDef) => boolean} [o.advertise] which tools are listed for the model (default: all)
 * @param {(r: {id: string, name: string, text: string}) => string|void} [o.onTruncated] called with the full text of a result that was cut; its return value is appended as a note
 * @param {number} [o.maxSteps=24] Infinity: the run ends for a reason of its own (see the hooks below)
 * @param {(m:object)=>void} [o.onMessage] every finished message of the transcript, as soon as it is complete
 * @param {(s:{step:number,usage:object})=>any} [o.beforeStep] (may be async) before each request: { stop: reason } ends the run,
 *   { say: string|object[] } adds a note of the app or messages of the user
 * @param {(s:{text:string,truncated:boolean,step:number,calls:number})=>any} [o.onAnswer] (may be async) the model wants to stop:
 *   { say } continues the run with that text, { stop: reason } names why it ends
 * @param {(e:{attempt:number,category:string,retryAfterMs?:number,error:string,step:number})=>Promise<boolean>} [o.onOutage] waits for
 *   a busy or unreachable service; true = try again
 * @param {(f:{name:string,input:any,error:string,count:number})=>any} [o.onFailure] (may be async) more help for a failed call;
 *   count: failures of this tool in a row
 * @param {()=>string} [o.onCompact] text to keep when older steps are dropped (the task ledger)
 * @param {(t:ToolDef, input:any)=>number} [o.toolTimeout] milliseconds without a sign of life after which a call is given up; 0 = never
 * @param {number} [o.maxTokens]
 * @param {number} [o.temperature]
 * @param {{effort:'low'|'medium'|'high'}} [o.reasoning]
 * @param {AbortSignal} [o.signal]
 * @param {(e:object)=>void} [o.onEvent]
 * @param {(req:{id:string,name:string,input:any,reason:string})=>Promise<boolean>|boolean} [o.approve]
 * @param {number} [o.retries=2] retries per model call for retryable ProviderErrors
 * @param {number} [o.contextBudget] estimated tokens; older results are compacted above it
 * @param {number} [o.maxResultChars=60000] tool result size limit
 * @param {(ms:number, signal?:AbortSignal)=>Promise<void>} [o.sleep] injectable for tests
 * @param {object} [o.toolContext] extra fields merged into every tool `ctx`
 * @param {string|{name:string}} [o.toolChoice]
 * @returns {Promise<{messages:object[], stopReason:'end'|'max_steps'|'no_progress'|'aborted'|'error', reason?:string, usage:{input:number,output:number,cachedInput?:number}, steps:number, error?:string}>}
 */
export async function runAgent(o) {
  const {
    provider,
    model,
    system,
    tools = [],
    maxSteps = 24,
    onMessage,
    beforeStep,
    onAnswer,
    onOutage,
    onCompact,
    onFailure,
    toolTimeout,
    maxTokens,
    temperature,
    reasoning,
    signal,
    onEvent,
    approve,
    advertise,
    onTruncated,
    retries = 2,
    maxResultChars = 60000,
    toolChoice,
    toolContext,
  } = o;
  let { contextBudget } = o;
  const sleepFn = o.sleep || defaultSleep;
  const clock = o.now || Date.now;
  const emit = (e) => {
    try {
      const r = onEvent && onEvent(e);
      if (r && typeof r.catch === "function") r.catch(() => {});
    } catch {
      /* UI callbacks must never break the loop */
    }
  };
  let history = [...(o.messages || [])];
  const added = [];
  const usage = { input: 0, output: 0 };
  let cachedTotal = 0;
  let steps = 0;
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  // advertise(tool) === false keeps a tool callable but out of the list sent to the model (compact tool list)
  // asked before every step: another studio may be open by then
  const listed = () => tools.filter((t) => !advertise || advertise(t)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema || { type: "object", properties: {} } }));
  const guard = createProgressGuard();
  const wrongCalls = callErrors();
  let stuck = false;
  let nudged = false;
  let callCount = 0;
  const failures = new Map(); // tool -> failed calls in a row
  const told = new Set(); // ids of calls that were announced while they were being written

  const push = (m) => {
    history.push(m);
    added.push(m);
    try {
      onMessage?.(m);
    } catch {
      /* keeping a copy must never break the loop */
    }
  };
  /** Adds words of the app (a string) or messages of the user (as they are). */
  const say = (x) => {
    for (const m of [].concat(x)) push(typeof m === "string" ? { role: "user", content: m, auto: "check" } : m);
  };
  const full = () => [...(o.messages || []), ...added];
  const aborted = () => !!(signal && signal.aborted);
  const abortRace = (p) => {
    if (!signal) return p;
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(abortError(signal));
      const h = () => reject(abortError(signal));
      signal.addEventListener("abort", h, { once: true });
      p.then(
        (v) => {
          signal.removeEventListener("abort", h);
          resolve(v);
        },
        (e) => {
          signal.removeEventListener("abort", h);
          reject(e);
        },
      );
    });
  };
  const result = (stopReason, extra = {}) => {
    const u = { ...usage };
    if (cachedTotal) u.cachedInput = cachedTotal;
    const r = { messages: added, stopReason, usage: u, steps, ...extra };
    emit({ type: "done", stopReason, usage: u, steps, ...(extra.error ? { error: extra.error } : {}) });
    return r;
  };

  async function consume(request, lap) {
    let text = "";
    let thinking = "";
    let message = null;
    let stopReason = "end";
    const callErrors = new Map();
    const calls = [];
    // calls that are still being written. For display only: nothing runs, is approved or counted because of them
    const early = new Set();
    const drop = () => {
      for (const id of early) emit({ type: "tool_call_dropped", id });
      early.clear();
    };
    try {
      return await read();
    } finally {
      drop();
    }

    async function read() {
      for await (const ev of provider.stream(request, { signal })) {
        if (aborted()) throw abortError(signal);
        if (!["usage", "route_retry", "route_fallback", "model_limit", "alive"].includes(ev.type)) lap("first");
        switch (ev.type) {
          case "tool_call_start": // the name comes from the model: only tools that exist, and each call once
            if (toolMap.has(ev.name) && typeof ev.id === "string" && !told.has(ev.id)) {
              told.add(ev.id);
              early.add(ev.id);
              emit({ type: "tool_call_start", id: ev.id, name: ev.name });
            }
            break;
          case "text":
            text += ev.delta;
            emit({ type: "text", delta: ev.delta });
            break;
          case "thinking":
            thinking += ev.delta;
            emit({ type: "thinking", delta: ev.delta });
            break;
          case "tool_call":
            calls.push(ev);
            if (ev.error) callErrors.set(ev.id, ev);
            else early.delete(ev.id);
            break;
          case "usage": {
            usage.input += ev.input || 0;
            usage.output += ev.output || 0;
            cachedTotal += ev.cachedInput || 0;
            emit({ type: "usage", input: ev.input || 0, output: ev.output || 0, ...(ev.cachedInput != null ? { cachedInput: ev.cachedInput } : {}), total: { ...usage } });
            break;
          }
          case "route_fallback":
          case "route_retry": // from a routed provider (ai/routing.js)
          case "model_limit": // something was left out for this model (ai/model-limits.js)
            drop(); // the answer begins again
            if (ev.type !== "model_limit") lap("again", ev);
            emit(ev);
            break;
          case "done":
            message = ev.message;
            stopReason = ev.stopReason || "end";
            break;
          default:
            break;
        }
      }
      if (!message) {
        const content = [];
        if (thinking) content.push({ type: "thinking", text: thinking });
        if (text) content.push({ type: "text", text });
        for (const c of calls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.input || {} });
        message = { role: "assistant", content };
        if (calls.length) stopReason = "tool_use";
      }
      const empty = stopReason === "end" && !calls.length && !textOf(message.content).trim();
      // after some work a model may end without a word (vibe/completion.js asks for one); as the answer to a request it is a failure
      if (empty && !callCount) throw new ProviderError("The model sent an empty answer.", { code: "empty_response", retryable: true, category: "empty", fallbackWorthy: true });
      return { message, stopReason, callErrors };
    }
  }

  async function callModel(view) {
    const specs = listed();
    const request = { model, system: typeof system === "function" ? system() : system, messages: view, tools: specs.length ? specs : undefined, maxTokens, temperature, reasoning, toolChoice };
    // where the time of this request goes: refused tries and pauses, until the first sign of an answer, the rest of it
    const time = { wait: 0, first: 0, rest: 0, limited: 0, ok: false };
    let at = clock();
    let seen = false;
    let pause = 0; // a pause a routed provider has announced
    const spent = (part) => {
      const d = clock() - at;
      const p = Math.min(d, pause);
      time.wait += p;
      time[part] += d - p;
      at += d;
      pause = 0;
    };
    const failed = (e) => {
      spent(seen ? "rest" : "wait");
      seen = false;
      if (e?.status === 429 || e?.category === "rate_limit") time.limited++;
    };
    const lap = (what, ev) => {
      if (what === "again") {
        failed(ev);
        pause = ev.delayMs || 0;
      } else if (!seen) {
        spent("first");
        seen = true;
      }
    };
    try {
      const answer = await tries();
      spent(seen ? "rest" : "first");
      time.ok = true;
      return answer;
    } finally {
      if (!time.ok) spent(seen ? "rest" : "wait");
      emit({ type: "timing", ...time });
    }

    async function tries() {
      for (let attempt = 0; ; attempt++) {
        spent("wait"); // the pause before this try
        if (attempt) emit({ type: "request", attempt });
        try {
          return await consume(request, lap);
        } catch (e) {
          failed(e);
          if (isAbortError(e) || aborted()) throw abortError(signal);
          if (e?.category === "context_length") throw e;
          const wait = onOutage && (!e?.retryable || attempt >= retries || e?.retryAfterMs > 3000 || e?.code === "silent");
          if (wait && (await abortRace(Promise.resolve(onOutage({ attempt: attempt + 1, category: e?.category || "unknown", retryable: !!e?.retryable, retryAfterMs: e?.retryAfterMs, status: e?.status, error: String(e?.message || e), step: steps }))))) {
            emit({ type: "retry", attempt: attempt + 1, error: String(e.message || e), status: e.status, delayMs: 0 });
            continue;
          }
          if (!wait && e && e.retryable && attempt < retries) {
            const delay = e.retryAfterMs != null ? Math.min(e.retryAfterMs, 60000) : Math.min(30000, 1000 * 2 ** attempt);
            emit({ type: "retry", attempt: attempt + 1, error: String(e.message || e), status: e.status, category: e.category, delayMs: delay });
            await sleepFn(delay, signal);
            if (aborted()) throw abortError(signal);
            continue;
          }
          throw e;
        }
      }
    }
  }

  /** Runs a tool and gives up when it shows no sign of life for too long (a hidden window, a server that never answers). */
  function watch(tool, input, ctx) {
    const limit = toolTimeout ? toolTimeout(tool, input) : 0;
    const p = Promise.resolve().then(() => tool.run(input, ctx));
    if (!limit) return p;
    return new Promise((resolve, reject) => {
      let timer;
      const report = ctx.report;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new Error(`${tool.name} gave no answer for ${Math.round(limit / 1000)} seconds. It may still finish. Look at the document before you call it again, and prefer a smaller step or another tool.`)), limit);
      };
      ctx.report = (text) => (arm(), report(text));
      arm();
      p.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  async function execOne(call, stepNo, maxTokensStop, callErr) {
    const { id } = call;
    let { name } = call;
    let input = call.input && typeof call.input === "object" ? call.input : {};
    const notes = [];
    let tool = toolMap.get(name);
    if (!tool) {
      const { exact } = closestTool(name, [...toolMap.keys()]);
      if (exact) {
        notes.push(`the tool is called ${exact}`);
        name = exact;
        tool = toolMap.get(exact);
      }
    }
    // before anything is shown, approved or run: from here on there is only the repaired call
    let wrong = "";
    if (tool && !callErr) {
      try {
        for (const step of [(x) => repairCall(tool, x), (x) => (tool.prepare && !validateSchema(x, tool.inputSchema).length ? tool.prepare(x) : null)]) {
          const r = step(input);
          if (!r?.notes.length) continue;
          input = r.input;
          notes.push(...r.notes);
        }
      } catch (e) {
        wrong = e.message; // this call belongs to another tool
      }
    }
    const again = guard.repeats({ name, input });
    const t0 = Date.now();
    emit({ type: "tool_start", id, name, input });
    if (notes.length) emit({ type: "tool_note", id, notes });
    let content;
    let isError = false;
    let declined = false;
    let kind = ""; // the mistake without its details (progress-guard.js)
    const fail = (msg, what = String(msg).replace(/[“"'`][^”"'`]*[”"'`]/g, "…").replace(/\d+/g, "#").slice(0, 120)) => {
      kind = what;
      content = msg;
      isError = true;
    };
    if (again) {
      fail(`Not run: this identical call has just failed ${again} times. Change the arguments, take another tool (find_tools), or ask the user.`);
    } else if (wrong) {
      fail(`Error: ${wrong}`);
    } else if (!tool) {
      const names = [...toolMap.keys()];
      const { near } = closestTool(name, names);
      fail(`Unknown tool "${name}". ${names.length <= 20 ? `Available tools: ${names.join(", ") || "(none)"}.` : `${near.length ? `Closest: ${near.join(", ")}. ` : ""}Search with find_tools {"query": "what you want to do"}.`} Do not invent tools.`);
    } else if (callErr) {
      fail(
        `The arguments for "${name}" could not be parsed as JSON${maxTokensStop ? " because the response was cut off (max tokens reached)" : ""}. Send the call again with complete, valid JSON arguments${maxTokensStop ? " and keep the content shorter or split it into several calls" : ""}.`,
      );
    } else {
      const problems = validateSchema(input, tool.inputSchema, "input");
      if (problems.length) {
        fail(wrongCalls.text(name, input, tool.inputSchema, { problems }), `input ${problems.map((p) => p.split(/[\s:]/)[0]).sort().join()}`);
      } else {
        wrongCalls.ok(name);
        try {
          let reason = tool.needsApproval ? await abortRace(Promise.resolve(tool.needsApproval(input))) : false;
          if (reason) {
            if (typeof reason !== "string") reason = `Run ${name}`;
            const ok = approve ? await abortRace(Promise.resolve(approve({ id, name, input, reason }))) : false;
            if (!ok) {
              declined = true;
              fail("The user declined this action.");
            }
          }
          if (!isError) {
            const ctx = { ...(toolContext || {}), id, name, signal, step: stepNo, report: (text) => emit({ type: "tool_progress", id, name, text: String(text) }) };
            const r = await abortRace(watch(tool, input, ctx));
            content = normalizeResult(r, maxResultChars, onTruncated ? (text) => onTruncated({ id, name, text }) : null);
          }
        } catch (e) {
          if (isAbortError(e) || aborted()) fail("Aborted by the user.");
          else fail(e?.forAssistant || refusedForAssistant(e) || `Error: ${e && e.message ? e.message : String(e)}`);
        }
      }
    }
    failures.set(name, isError ? (failures.get(name) || 0) + 1 : 0);
    if (isError && onFailure && !aborted() && typeof content === "string" && !declined) {
      const more = await Promise.resolve().then(() => onFailure({ name, input, error: content, count: failures.get(name) })).catch(() => "");
      if (more) content = `${content}\n${more}`;
    }
    if (notes.length) content = [...toBlocks(content), { type: "text", text: `Note: OpenFini corrected this call: ${notes.slice(0, 8).join("; ")}. Send it right next time.` }];
    // loop guard
    callCount++;
    if (!aborted()) {
      const g = guard.record({ name, input, isError, result: content, kind: declined ? "" : kind, readOnly: !!tool?.readOnly });
      stuck ||= g.stuck;
      if (g.hint) content = typeof content === "string" && isError ? `${content}\n\n${g.hint}` : [...toBlocks(content), { type: "text", text: g.hint }];
    }
    emit({ type: "tool_end", id, name, result: content, isError, ms: Date.now() - t0 });
    return { type: "tool_result", toolUseId: id, content, ...(isError ? { isError: true } : {}) };
  }

  async function runTools(calls, stepNo, stopReason, callErrors) {
    const out = new Array(calls.length);
    let i = 0;
    while (i < calls.length) {
      if (aborted()) {
        for (; i < calls.length; i++) out[i] = { type: "tool_result", toolUseId: calls[i].id, content: "Aborted by the user.", isError: true };
        break;
      }
      const ro = (c) => !!(toolMap.get(c.name) && toolMap.get(c.name).readOnly);
      if (ro(calls[i])) {
        let j = i;
        while (j < calls.length && ro(calls[j])) j++;
        const base = i;
        await Promise.all(calls.slice(i, j).map(async (c, k) => void (out[base + k] = await execOne(c, stepNo, stopReason === "max_tokens", callErrors.get(c.id)))));
        i = j;
      } else {
        out[i] = await execOne(calls[i], stepNo, stopReason === "max_tokens", callErrors.get(calls[i].id));
        i++;
      }
    }
    return out;
  }

  /** Shortens the working copy of the transcript. It stays short: the next steps append to it (and prompt caches stay valid). */
  const fold = (tokens, room = 0.6) => {
    const maxChars = tokens * 4;
    const before = estimateTokens(history);
    history = foldHistory(history, { maxChars: history.length > 12 ? maxChars * room : maxChars, note: onCompact?.() || "", full: full() });
    emit({ type: "compacted", before, after: estimateTokens(history) });
  };

  async function ask() {
    for (let round = 0; ; round++) {
      if (contextBudget && estimateTokens(history) > contextBudget) fold(contextBudget);
      try {
        return await callModel(history);
      } catch (e) {
        // the transcript is too long for this model: shorten it and find out how much it takes
        if (e?.category !== "context_length" || round >= 6) throw e;
        const now = estimateTokens(history);
        contextBudget = Math.floor(Math.min(contextBudget || Infinity, now) * 0.6);
        fold(contextBudget, 1);
        if (estimateTokens(history) < now) continue;
        // only the newest messages are left: their pictures are the last thing that can go
        history = compactMessages(history, { maxChars: 0, keepRecent: 0, only: "images" });
        if (estimateTokens(history) >= now) throw e;
      }
    }
  }

  // ---- main loop
  while (steps < maxSteps) {
    if (aborted()) return result("aborted");
    try {
      const b = beforeStep && (await abortRace(Promise.resolve(beforeStep({ step: steps + 1, usage: { ...usage } }))));
      if (b?.say) say(b.say);
      if (b?.stop) return result("max_steps", { reason: b.stop });
    } catch (e) {
      if (isAbortError(e) || aborted()) return result("aborted");
      throw e;
    }
    steps++;
    emit({ type: "step", n: steps });
    let res;
    try {
      res = await ask();
    } catch (e) {
      if (isAbortError(e) || aborted()) return result("aborted");
      return result("error", { error: String((e && e.message) || e), errorInfo: e && { code: e.code, status: e.status, category: e.category, retryAfterMs: e.retryAfterMs } });
    }
    const { message, stopReason, callErrors } = res;
    const content = toBlocks(message.content).slice();
    // make tool ids unique and non-empty
    const seen = new Set();
    for (const b of content) {
      if (b.type !== "tool_use") continue;
      if (!b.id || seen.has(b.id)) {
        const old = b.id;
        b.id = makeId("call");
        if (old && callErrors.has(old)) callErrors.set(b.id, callErrors.get(old));
      }
      seen.add(b.id);
    }
    const calls = content.filter((b) => b.type === "tool_use");
    if (content.length) push({ role: "assistant", content });
    if (stopReason === "error" && !calls.length) return result("error", { error: "The model stopped with an error.", errorInfo: { code: "model_stopped", category: "stopped_early" } });
    if (!calls.length) {
      const truncated = stopReason === "max_tokens";
      const extra = truncated ? { truncated: true } : {};
      if (!onAnswer) return result("end", extra);
      let next;
      try {
        next = await abortRace(Promise.resolve(onAnswer({ text: textOf(content), truncated, step: steps, calls: callCount })));
      } catch (e) {
        if (isAbortError(e) || aborted()) return result("aborted");
        throw e;
      }
      if (!next?.say) return result("end", { ...extra, ...(next?.stop ? { reason: next.stop } : {}) });
      say(next.say);
      continue;
    }
    const results = await runTools(calls, steps, stopReason, callErrors);
    push({ role: "user", content: results });
    if (aborted()) return result("aborted");
    if (stuck && onAnswer) {
      if (nudged) return result("no_progress", { reason: "no_progress" });
      nudged = true;
      stuck = false;
      guard.reset();
      say("[Vibe check] You are going in circles: the last calls repeated themselves or failed. Stop and think. Look at the current state with a reading tool, say in one sentence what is in the way, then take a different route: another tool (find_tools), smaller steps, or a skill (use_skill). When it cannot be done, record the point as blocked and go on with the others.");
    }
  }
  return result("max_steps");
}
