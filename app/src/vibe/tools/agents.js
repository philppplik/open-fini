// Sub-agent tools (group "Agents"): delegate focused tasks to child runs with their own context window.
// The engine lives in ../agents.js; the session binds `ctx.agents()` to the AgentManager of the current run.
import { tool, S } from "./helpers.js";
import { TOOLSETS } from "../agents.js";
import { STUDIO_LINE } from "../../ai/studio-map.js";
import { STUDIOS } from "../orchestrator.js";

export function agentTools(app, ctx) {
  const mgr = () => {
    const m = ctx.agents?.();
    if (!m) throw new Error("Sub-agents are not available here (only inside Vibe chats).");
    return m;
  };
  return [
    tool("spawn_agent", `Gives ONE self-contained job to a sub-agent that works in parallel with its own memory. Good for: parts that do not depend on each other, research that reads a lot, a review of your result by fresh eyes (tools: ["read-only"]). Not for small steps, and not for a chain where each step needs the one before; several studios or files with dependencies: plan_work. It cannot see this conversation, so put into “task”: the goal, every fact it needs (sizes, colors, texts, ids), what it must not touch, and what to report back. Tool sets: ${Object.keys(TOOLSETS).join(", ")}, read-only, or tool names; it never gets more tools than you. Returns at once with the agent id; go on with your own part, then collect with wait_agent.`, {
      role: S.str("Short role name shown to the user, e.g. “palette”, “copywriter”"),
      task: S.str("Complete instruction: goal, sizes, colors, where to place things, what to return"),
      tools: { type: "array", items: { type: "string" }, description: "Tool sets and/or tool names (default: all of yours)" },
      constraints: S.str("Extra rules, e.g. “only edit layers inside the group g12”"),
      maxSteps: S.num("Step limit for this agent (capped by the setting)", { minimum: 1, maximum: 400 }),
    }, ["role", "task"], (a, c) => ({ ...mgr().spawn(a, { parentToolId: c?.id }), note: "Running. Call wait_agent to get the result." }), { readOnly: true }),

    tool("wait_agent", "Waits until sub-agents finish and returns their results: status, summary, artifacts {layers, files}, steps. Without ids it waits for all agents of this run. Check what they report before you build on it; “incomplete” means that something is still open: start another agent for the rest or do it yourself.", {
      ids: { type: "array", items: { type: "string" }, description: "Agent ids from spawn_agent (default: all)" },
      timeoutSeconds: S.num("Give up waiting after this many seconds (default 600)", { minimum: 1, maximum: 1800 }),
    }, [], async (a, c) => ({ results: await mgr().wait(a.ids, { timeoutMs: (a.timeoutSeconds || 600) * 1000, signal: c?.signal, interrupt: ctx.nextMessage?.() }) }), { readOnly: true }),

    tool("list_agents", "Lists the sub-agents of this run with their status (queued, running, done, error, cancelled).", {}, [], () => ({ agents: mgr().list(), usage: mgr().usage }), { readOnly: true }),

    tool("plan_work", "Runs a job that spans several files, documents or studios as tasks (e.g. a website: HTML/CSS/JS in code, logo in vector, photos in pixel, copy in document; a product film: the 3D product and its movement in world, then the cut, titles and sound in scene). Give 2-12 tasks with a target studio, the files or documents each may change (targets), dependencies and acceptance checks. The tasks run as parallel sub-agents with the right studio guide and tool group; tasks that share a target or depend on each other run in order; shared names, colors, paths and ids go through the blackboard; each task verifies its own output and a reviewer agent checks the acceptance criteria at the end. The user sees the tasks as a live checklist. Waits until all tasks are final and returns per-task status, summaries, the blackboard and the review. Do not use it for single-studio work you can do in a few calls. Verify with work_task (action status) and the studio describe tools.", {
      goal: S.str("The overall goal in one or two sentences (every task sees it)"),
      tasks: {
        type: "array", minItems: 1, maxItems: 12, description: "The work items",
        items: {
          type: "object", additionalProperties: false, required: ["title", "studio"],
          properties: {
            id: S.str("Short id such as t1 or logo (default t1, t2 …)"),
            title: S.str("What this task delivers"),
            studio: { type: "string", enum: STUDIOS, description: `Studio the task works in (picks its tools and guide). ${STUDIO_LINE}` },
            targets: { type: "array", items: { type: "string" }, description: "Files or documents this task creates or changes, e.g. index.html, Logo" },
            dependsOn: { type: "array", items: { type: "string" }, description: "Ids of tasks that must finish first" },
            acceptance: { type: "array", items: { type: "string" }, description: "Checks that must hold when the task is done" },
            instructions: S.str("Everything the task agent needs: sizes, colors, copy, where to place things (it cannot see this chat)"),
          },
        },
      },
      review: S.bool("Run the reviewer agent at the end (default true)"),
    }, ["goal", "tasks"], async (a, c) => {
      const o = ctx.orchestrator?.({ review: a.review !== false });
      if (!o) throw new Error("Orchestration is only available inside Vibe chats.");
      return o.start(a.tasks, { goal: a.goal, signal: c?.signal, interrupt: ctx.nextMessage?.() });
    }, { readOnly: true }),

    tool("work_task", "Status, wait, cancel or resume of the tasks of the current plan_work job. wait collects the results after you were interrupted by a message. resume re-runs a cancelled, failed or skipped task (and the tasks skipped because of it) and waits for them.", {
      action: { type: "string", enum: ["status", "wait", "cancel", "resume"], description: "What to do" },
      id: S.str("Task id (for cancel and resume)"),
    }, ["action"], async (a, c) => {
      const o = ctx.orchestrator?.();
      if (!o || !o.tasks.length) throw new Error("No plan_work job in this request. Call plan_work first.");
      if (a.action === "status") return o.status();
      if (a.action === "wait") return o.wait({ interrupt: ctx.nextMessage?.() });
      if (!a.id) throw new Error("Give the task id.");
      if (a.action === "cancel") return { cancelled: o.cancel(a.id), ...o.status() };
      return o.resume(a.id, { signal: c?.signal });
    }, { readOnly: true }),

    tool("blackboard", "Shared notes of the current plan_work job for hand-offs between tasks: names, colors, file paths, asset and layer ids. set stores a value under a key, get reads one key or (without key) everything.", {
      action: { type: "string", enum: ["get", "set"], description: "Read or write" },
      key: S.str("Key such as brand.primary or logo.file"),
      value: { description: "Value to store (string, number, array or object)" },
    }, ["action"], (a) => {
      const o = ctx.orchestrator?.();
      const b = o?.blackboard || (ctx.blackboard ||= new Map());
      if (a.action === "set") {
        if (!a.key) throw new Error("set needs a key.");
        if (b.size >= 200 && !b.has(a.key)) throw new Error("The blackboard is full (200 keys).");
        const json = JSON.stringify(a.value ?? null);
        if (json.length > 4000) throw new Error("Value too large (max 4000 characters as JSON); store a file path or id instead.");
        b.set(String(a.key).slice(0, 80), JSON.parse(json));
        return { ok: true, keys: b.size };
      }
      return a.key ? { key: a.key, value: b.has(a.key) ? b.get(a.key) : null } : { entries: Object.fromEntries(b) };
    }, { readOnly: true }),

    tool("cancel_agent", "Stops a running or queued sub-agent.", { id: S.str("Agent id") }, ["id"], (a) => ({ cancelled: mgr().cancel(a.id, "Cancelled by the parent agent.") }), { readOnly: true }),
  ];
}
