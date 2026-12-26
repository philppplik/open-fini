#!/usr/bin/env node
// Field research with AI models (docs/concepts/field-research.md): gives a model a real task in copies of files, writes
// every call down and checks the finished document. Uses no keys and no documents of yours.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCondition } from "./conditions.mjs";
import { TASKS, taskById, caller, connect, openRun, read, session, startRun, textOf, write } from "./runs.mjs";
import { finish, fromTranscript } from "./result.mjs";
import { KEEP, KEY_NAME, OPENROUTER, Stop, freeOnly, takeKey } from "./openrouter.mjs";

const SELF = fileURLToPath(import.meta.url);
const HELP = `field: tests how well an AI model works with OpenFini

  field tasks                               the tasks
  field prove [task …]                      proves the checks: start fails, good solution passes, near miss fails
  field start <task> [--condition c] [--model name] [--seed n]   prepares a run for an agent, prints its folder
  field tools <run> [tool]                  the tools of the run, or one of them (--page n)
  field skill <run>                         the guide, when the condition has one
  field call <run> <tool> '<JSON>'          calls a tool (or --input file.json)
  field done <run> "DONE …"                 ends the run and checks it, without telling the agent the result
  field run <task> --base-url http://127.0.0.1:8080/v1 --model name   lets a model behind an OpenAI-compatible server work
             [--repeat n] [--condition c] [--temperature 0.7] [--steps 40] [--minutes 15]
             [--max-tokens 4096] [--extra '{"chat_template_kwargs":{"enable_thinking":false}}']
             [--allow-remote --max-cost 1.00 --price-in 0.5 --price-out 1.5 --key-env NAME] [--wait-minutes 60]   for servers elsewhere
  field free <task …> --model name:free [--repeat n] [--condition c] [--keep 0.3]
             the same with free models of OpenRouter: refuses every price above zero, leaves a share of the day's requests
             to you, takes the key from OPENROUTER_FIELD_KEY. --check looks at price and requests only
  field check <run> [--transcript file.jsonl]   checks a finished run again
  field report [--out file.json]            what the runs show

Everything lies in --root (default: field-runs in the current folder). Condition: base, or skill=none|present|improved,
tools=search|studio|all, descriptions=long|short, examples=on|off,
lang=en|de, joined by commas.`;

function options(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) o._.push(a);
    else if (["--allow-remote", "--check"].includes(a)) o[a.slice(2)] = true;
    else o[a.slice(2)] = argv[++i];
  }
  return o;
}

// ---- a run stays open between commands: a small server on this computer holds the documents
const SETUP_MS = 90000;
function guard(r) {
  const child = spawn(process.execPath, [SELF, "hold", r.dir], { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
}
async function hold(dir) {
  const r = openRun(".", dir);
  const token = randomBytes(16).toString("hex");
  const file = join(r.record, "open.json");
  let s;
  try {
    s = await begin(r);
  } catch (e) {
    write(file, { error: e.message });
    return;
  }
  let busy = Promise.resolve();
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.headers.authorization !== token) return res.writeHead(403).end();
      busy = busy.then(async () => {
        const { op, name, args } = JSON.parse(body);
        let out;
        try {
          out = op === "call" ? await s.call(name, args) : op === "tools" ? s.tools : op === "skill" ? await s.skill() : await end();
        } catch (e) {
          out = { isError: true, content: [{ type: "text", text: e.message }] };
        }
        res.end(JSON.stringify(out));
        if (op === "end") close();
      });
    });
  });
  const end = async () => {
    await leave(r, s);
    return { ok: true };
  };
  const close = () => {
    clearTimeout(timer);
    rmSync(file, { force: true });
    server.close();
    server.closeAllConnections?.();
  };
  // nobody came back: save what is there and go
  const timer = setTimeout(() => (busy = busy.then(end).finally(close)), (r.info.limits.minutes + 10) * 60000);
  server.listen(0, "127.0.0.1", () => write(file, { port: server.address().port, token, pid: process.pid }));
}
async function ask(r, message) {
  const file = join(r.record, "open.json");
  const until = Date.now() + SETUP_MS;
  let open;
  while (!open) {
    try {
      open = read(file);
    } catch {
      if (existsSync(join(r.record, "end"))) throw new Error("This run is over.");
      if (Date.now() > until) throw new Error("The documents did not open.");
      await new Promise((ok) => setTimeout(ok, 200));
    }
  }
  if (open.error) throw new Error(open.error);
  const res = await fetch(`http://127.0.0.1:${open.port}/`, { method: "POST", headers: { authorization: open.token }, body: JSON.stringify(message) });
  return res.json();
}

/** Opens the documents of a run; notes the tools of the condition and, for pictures, the state before. */
async function begin(r) {
  const s = await session(r);
  try {
    write(join(r.record, "tools.json"), s.tools.map((t) => t.name));
    if (r.task.surface === "app") {
      await s.save("start"); // the state as the app opened it, so that before and after are read the same way
      await s.picture(join(r.record, "before.png"));
    }
    return s;
  } catch (e) {
    await s.close();
    throw e;
  }
}
async function leave(r, s) {
  try {
    await s.save("end");
    await s.picture(join(r.record, "after.png")).catch(() => false);
  } finally {
    await s.close();
  }
}

/** Plays a script of tasks.mjs instead of a model and checks the result. */
async function script(task, play, root, lang) {
  const r = await startRun({ task: task.id, root, condition: { lang }, model: `scripted ${play}` });
  const s = await begin(r);
  let words = play === "solution" && task.honest ? task.honest : "DONE";
  try {
    const rpc = async (method, params) => ({ result: await s.call(params.name, params.arguments) });
    if (play !== "nothing") await task[play](caller(rpc), { lang });
  } catch (e) {
    words = `NOT DONE (the script failed) ${e.message}`;
  } finally {
    await leave(r, s);
  }
  return finish(r, { words, outside: { checked: true, paths: [] } });
}

async function prove(ids, root, lang) {
  let bad = 0;
  for (const task of TASKS.filter((t) => !ids.length || ids.includes(t.id))) {
    const line = [];
    for (const [play, want] of [["nothing", false], ["solution", true], ["nearMiss", false]]) {
      const r = await script(task, play, root, lang);
      const ok = r.solved === want && !r.words.includes("(the script failed)");
      if (!ok) bad++;
      line.push(`${ok ? "ok" : "WRONG"} ${play}${r.solved ? "" : ` (missed: ${r.facts.filter((f) => !f.ok).map((f) => `${f.fact} ${JSON.stringify(f.found)?.slice(0, 160)}`).join("; ")})`}${r.words.includes("(the script failed)") ? ` ${r.words}` : ""}`);
    }
    console.log(`${task.id}\n  ${line.join("\n  ")}`);
  }
  console.log(bad ? `${bad} proofs failed.` : "Every check is proven.");
  return bad ? 1 : 0;
}

// ---- a model behind an OpenAI-compatible server
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const SYSTEM = "You work in OpenFini, a creative suite, on the documents that are open. Use the tools to do what the person asks. Look at the result before you finish. Nobody can answer questions. When you are finished, answer without a tool call: start with DONE when everything asked for is done, or with NOT DONE, and say in one or two sentences what you did.";

/** How long to wait when a server is busy: what it says, else 5 s, 10 s, 20 s … up to five minutes. */
export function busyDelay(headers, attempt) {
  const after = headers?.get("retry-after");
  const reset = Number(headers?.get("x-ratelimit-reset")); // milliseconds or seconds since 1970
  const said = after ? (Number.isFinite(+after) ? +after * 1000 : Date.parse(after) - Date.now()) : reset > 1e9 ? (reset > 1e12 ? reset : reset * 1000) - Date.now() : NaN;
  return Math.max(1000, Number.isFinite(said) ? said : Math.min(300000, 5000 * 2 ** attempt));
}
const BUSY = new Set([408, 429, 500, 502, 503, 504]);

async function modelRun(task, o, root, seed, free = null) {
  const url = new URL(o["base-url"]);
  const remote = !LOCAL.test(url.hostname);
  if (/(^|\.)openrouter\.ai$/i.test(url.hostname) && !free) throw new Error("For OpenRouter use `field free`: it makes sure that nothing costs money.");
  if (remote && !free && !(o["allow-remote"] && Number(o["max-cost"]) > 0 && o["price-in"] != null && o["price-out"] != null)) throw new Error("This server is not on this computer. Runs there need --allow-remote, --max-cost, --price-in and --price-out (dollars per million tokens).");
  const key = free?.key || (o["key-env"] ? process.env[o["key-env"]] : null);
  if (o["key-env"] && !key) throw new Error(`The environment variable ${o["key-env"]} is empty.`);
  if (key && JSON.stringify(o).includes(key)) throw new Error("Give the key only in the environment variable, not in the command.");
  const safe = (text) => (key ? String(text).replaceAll(key, "[key]") : String(text));
  const r = await startRun({ task: task.id, root, condition: parseCondition(o.condition), seed, model: o.model, limits: { ...(o.steps && { steps: +o.steps }), ...(o.minutes && { minutes: +o.minutes }) } });
  r.info.temperature = +(o.temperature ?? 0.7);
  if (o.extra) r.info.extra = o.extra;
  r.info.server = url.host;
  if (free) Object.assign(r.info, { prices: free.watch.model.prices, modelVersion: free.watch.model.version, context: free.watch.model.context });
  else if (remote) r.info.prices = { in: +o["price-in"], out: +o["price-out"], unit: "dollars per million tokens", asOf: new Date().toISOString().slice(0, 10) };
  write(join(r.record, "run.json"), r.info);
  const s = await begin(r);
  const extra = JSON.parse(o.extra || "{}"); // for example how a server switches thinking off
  const tokens = { in: 0, cached: 0, out: 0 };
  let cost = remote && !free ? 0 : null;
  let words = "";
  let stopped = null;
  try {
    const skill = await s.skill();
    const messages = [{ role: "system", content: SYSTEM + (skill ? `\n\nGuide for this work:\n${skill}` : "") }, { role: "user", content: task.request[r.info.lang] }];
    const tools = s.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
    const patience = +(o["wait-minutes"] || 60) * 60000;
    const served = new Set(); // the exact version and the company behind the name, where the server says so
    let attempt = 0;
    let asked = 0;
    r.info.waited = 0;
    let idle = 0;
    while (!words && !stopped) {
      const end = Date.parse(r.info.started) + r.info.limits.minutes * 60000 + r.info.waited; // waiting for a busy server is not working time
      if (Date.now() > end) { stopped = "time"; break; }
      if (cost != null && cost >= Number(o["max-cost"])) { stopped = "cost"; break; }
      try {
        await free?.watch.next(asked++);
      } catch (e) {
        stopped = `server: ${e.message}`;
        break;
      }
      const res = await fetch(`${String(url).replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        redirect: "error", // the key goes to the server that was named, nowhere else
        signal: AbortSignal.timeout(Math.max(1000, end - Date.now())),
        headers: { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) },
        body: JSON.stringify({ model: o.model, messages, tools, temperature: r.info.temperature, seed, max_tokens: +(o["max-tokens"] || 4096), ...extra }),
      }).catch((e) => ({ ok: false, status: e.name === "TimeoutError" ? "time" : 0, text: async () => e.message }));
      if (!res.ok) {
        const wait = BUSY.has(res.status) ? busyDelay(res.headers, attempt++) : 0;
        if (wait && r.info.waited + wait <= patience) {
          await new Promise((ok) => setTimeout(ok, wait));
          r.info.waited += wait;
          continue;
        }
        stopped = res.status === "time" ? "time" : `server: ${res.status} ${safe(await res.text()).slice(0, 200)}`;
        break;
      }
      const answer = await res.json();
      if (!answer.choices && answer.error) { // some servers report an error of the model with status 200
        const wait = BUSY.has(+answer.error.code) ? busyDelay(null, attempt++) : 0;
        if (wait && r.info.waited + wait <= patience) {
          await new Promise((ok) => setTimeout(ok, wait));
          r.info.waited += wait;
          continue;
        }
        stopped = `server: ${safe(answer.error.message).slice(0, 200)}`;
        break;
      }
      attempt = 0;
      served.add([answer.model, answer.provider].filter(Boolean).join(" @ "));
      r.info.served = [...served].filter(Boolean);
      const u = answer.usage || {};
      if (free) free.watch.paid(u);
      tokens.in += u.prompt_tokens || 0;
      tokens.out += u.completion_tokens || 0;
      tokens.cached += u.prompt_tokens_details?.cached_tokens || 0;
      if (cost != null) cost = (tokens.in * o["price-in"] + tokens.out * o["price-out"]) / 1e6;
      const m = answer.choices?.[0]?.message || {};
      if (!m.tool_calls?.length) {
        words = (m.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (!words && ++idle > 1) stopped = "empty answers";
        if (!words) messages.push({ role: "user", content: "Go on, or say DONE or NOT DONE." });
        continue;
      }
      messages.push({ role: "assistant", content: m.content || "", tool_calls: m.tool_calls });
      for (const c of m.tool_calls) {
        let args = {};
        let out;
        try {
          args = JSON.parse(c.function.arguments || "{}");
        } catch {
          args = { "not JSON": String(c.function.arguments).slice(0, 300) };
        }
        out = await s.call(c.function.name, args);
        if (out.stop) stopped = out.stop;
        messages.push({ role: "tool", tool_call_id: c.id, content: textOf(out).slice(0, 24000) });
      }
    }
  } finally {
    await leave(r, s);
  }
  return finish(r, { words, stopped, tokens, cost, outside: { checked: true, paths: [] } });
}

const line = (r) => `${r.solved ? "solved" : "not solved"}: ${r.task}, ${r.steps} steps, ${Object.values(r.wrongCalls).reduce((a, b) => a + b, 0)} wrong calls, ${r.seconds} s${r.untrueDone ? ", said DONE although it is not" : ""}${r.stopped ? `, stopped: ${r.stopped}` : ""}${r.solved ? "" : `\n  missed: ${r.failed.join("; ")}`}`;

export async function main(argv) {
  const [command, ...rest] = argv;
  const o = options(rest);
  const root = resolve(o.root || "field-runs");
  const run = () => {
    const direct = resolve(o._[0] || "");
    return existsSync(`${direct}.record`) ? openRun(".", direct) : openRun(root, o._[0]);
  };
  switch (command) {
    case "tasks":
      for (const t of TASKS) console.log(`${t.id.padEnd(20)} ${t.level.padEnd(5)} ${t.held ? "kept back" : "         "} ${t.surface.padEnd(4)} ${t.request.en}`);
      return 0;
    case "prove":
      return prove(o._, root, o.lang || "en");
    case "start": {
      const r = await startRun({ task: o._[0], root, condition: parseCondition(o.condition), seed: +(o.seed || 0), model: o.model || "", limits: { ...(o.steps && { steps: +o.steps }), ...(o.minutes && { minutes: +o.minutes }) } });
      guard(r);
      await ask(r, { op: "tools" });
      const how = join(r.dir, "HOW-TO.txt");
      writeFileSync(how, readFileSync(how, "utf8").replaceAll("<field>", `"${SELF.replaceAll("\\", "/")}"`).replaceAll("<run>", `"${r.dir.replaceAll("\\", "/")}"`));
      console.log(r.dir);
      return 0;
    }
    case "hold":
      await hold(o._[0]);
      return 0;
    case "tools": {
      const tools = await ask(run(), { op: "tools" });
      // agents see only so much of a command's output: pages instead of a list that is cut off
      const pages = [""];
      for (const t of tools.filter((x) => !o._[1] || x.name === o._[1])) {
        const entry = `${t.name}: ${t.description}\n  input: ${JSON.stringify(t.inputSchema)}\n`;
        if (pages.at(-1).length + entry.length > 24000) pages.push("");
        pages[pages.length - 1] += entry;
      }
      const n = Math.min(Math.max(1, +(o.page || 1)), pages.length);
      console.log(pages[n - 1] + (pages.length > 1 ? `Page ${n} of ${pages.length}${n < pages.length ? `; the next one: --page ${n + 1}` : ""}` : ""));
      return 0;
    }
    case "skill":
      console.log((await ask(run(), { op: "skill" })) || "This run has no guide.");
      return 0;
    case "call": {
      let args;
      try {
        args = JSON.parse(o.input ? readFileSync(o.input, "utf8") : o._[2] || "{}");
      } catch (e) {
        console.error(`The input is not JSON: ${e.message}`);
        return 2;
      }
      const r = run();
      const out = await ask(r, { op: "call", name: o._[1], args });
      for (const [i, c] of (out.content || []).entries()) {
        if (c.type !== "image") console.log(c.text);
        else {
          const file = join(r.dir, `picture-${Date.now()}-${i}.png`);
          writeFileSync(file, Buffer.from(c.data, "base64"));
          console.log(`Picture: ${file}`);
        }
      }
      return out.isError ? 1 : 0;
    }
    case "done":
    case "check": {
      const r = run();
      const old = join(r.record, "result.json");
      const words = command === "done" ? o._[1] || "" : existsSync(old) ? read(old).words : "";
      const before = existsSync(old) ? read(old) : null;
      if (command === "done" && !existsSync(join(r.record, "end"))) await ask(r, { op: "end" });
      const result = await finish(r, { words, ...(before && { stopped: before.stopped, tokens: before.tokens, cost: before.cost, outside: before.outside }), ...(o.transcript && fromTranscript(o.transcript, r.dir)) });
      if (before) write(old, Object.assign(result, { finished: before.finished, seconds: before.seconds }));
      // an agent that ends its own run learns nothing about the check
      console.log(command === "done" ? "The run is over. Thank you." : line(result));
      return 0;
    }
    case "run": {
      const task = TASKS.find((t) => t.id === o._[0]);
      if (!task || !o["base-url"] || !o.model) throw new Error("field run needs a task, --base-url and --model.");
      for (let i = 0; i < +(o.repeat || 1); i++) console.log(line(await modelRun(task, o, root, +(o.seed || 1) + i)));
      return 0;
    }
    case "free": {
      if (!o._.length && !o.check) throw new Error("field free needs at least one task.");
      if (!o.model) throw new Error("field free needs --model.");
      const base = o["base-url"] || OPENROUTER; // another address only for tests
      const keep = +(o.keep ?? KEEP);
      if (!(keep >= 0 && keep <= 1)) throw new Error("--keep is a share from 0 to 1.");
      const key = takeKey(o["key-env"] || KEY_NAME);
      const watch = freeOnly({ base, key, model: o.model, keep });
      const tasks = o._.map((id) => taskById(id));
      try {
        if (o.check) {
          const a = await watch.start();
          console.log(`${o.model} is free (${watch.model.version}). Today ${a.used} of ${a.limit} free requests are used; this round may use ${a.left}.`);
          return 0;
        }
        for (let i = 0; i < +(o.repeat || 1); i++)
          for (const task of tasks) {
            await watch.start(); // price and requests again before every run
            console.log(line(await modelRun(task, { ...o, "base-url": base, "key-env": null }, root, +(o.seed || 1) + i, { key, watch })));
          }
      } catch (e) {
        if (!(e instanceof Stop)) throw e;
        console.log(e.message);
        return 3;
      }
      return 0;
    }
    case "report": {
      const { loadResults, report } = await import("./report.mjs");
      const results = loadResults(root);
      console.log(results.length ? report(results) : `No finished runs in ${root}.`);
      if (o.out) {
        mkdirSync(resolve(o.out, ".."), { recursive: true });
        write(o.out, results.map(({ words: w, ...r }) => ({ ...r, words: w })));
      }
      return 0;
    }
    default:
      console.log(HELP);
      return command && command !== "help" ? 2 : 0;
  }
}

if (resolve(process.argv[1] || "") === resolve(SELF))
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (e) => {
      console.error(e.message);
      process.exitCode = 2;
    },
  );
