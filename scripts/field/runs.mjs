// One run: a folder of its own with copies of the start files, the request and nothing else. The check, the good solution
// and the results of other runs stay outside: what is recorded lies beside it in <root>/<run>.record/.
//   <root>/<run>/          request.txt, HOW-TO.txt, files/   ← the only thing a model may read
//   <root>/<run>.record/   run.json, calls.jsonl, start/, end/, result.json, before.png, after.png
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TASKS, taskById } from "./tasks.mjs";
import { readFacts } from "./facts.mjs";
import { serveFile } from "./surface-file.mjs";
import { openApp } from "./surface-app.mjs";
import { sourceVersion } from "./version.mjs";
import { DEFAULTS, conditionName, shapeTools, skillText } from "./conditions.mjs";

const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));
export const LIMITS = { steps: 40, minutes: 15 };
const HELLO = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "field", version: "1" } };
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const write = (f, v) => writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`);
export const textOf = (r) => (r?.content || []).map((c) => c.text ?? `[${c.type}]`).join("\n");

/** The open documents of a run behind one MCP connection, whichever surface serves them. */
export async function connect(task, files, { studios = [] } = {}) {
  if (task.surface === "app") {
    const app = await openApp(files.map((f) => ({ name: basename(f), bytes: readFileSync(f) })));
    await app.rpc("initialize", HELLO);
    return { rpc: app.rpc, save: app.save, close: app.close };
  }
  // one server per file, joined to one: calls go to the server of the document they name, else to the first one
  const servers = [];
  try {
    for (const f of files) {
      const s = serveFile(f, { studios });
      servers.push(s);
      await s.rpc("initialize", HELLO);
      s.docs = JSON.parse(textOf((await s.rpc("tools/call", { name: "list_documents", arguments: {} })).result)).documents;
    }
  } catch (e) {
    await Promise.all(servers.map((s) => s.close()));
    throw e;
  }
  const rpc = async (method, params = {}) => {
    if (method !== "tools/call") return servers[0].rpc(method, params);
    if (params.name === "list_documents" && servers.length > 1) {
      const r = await servers[0].rpc(method, params);
      const value = { ...JSON.parse(textOf(r.result)), documents: servers.flatMap((s) => s.docs) };
      return { ...r, result: { ...r.result, content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value } };
    }
    const want = params.arguments?.document;
    return ((want && servers.find((s) => s.docs.some((d) => d.id === want || d.title === want))) || servers[0]).rpc(method, params);
  };
  return {
    rpc,
    save: async () => files.map((f) => ({ name: basename(f), path: f, bytes: readFileSync(f) })),
    close: () => Promise.all(servers.map((s) => s.close())),
  };
}

/** `run(tool, input, document)` for start files and scripted solutions; throws with the message of the tool. */
export function caller(rpc) {
  const call = async (name, args) => {
    const { result, error } = await rpc("tools/call", { name, arguments: args });
    if (error || result.isError) throw new Error(`${args.tool || name}: ${error?.message || textOf(result)}`);
    return result.structuredContent ?? JSON.parse(textOf(result));
  };
  const run = async (tool, input = {}, document) => {
    await call("get_state", { outline: false, ...(document && { document }) }); // the version it may change
    const out = await call("run_tool", { tool, input, ...(document && { document }) });
    return out.result ?? out; // the proto_* tools of the server answer without a frame around it
  };
  const docs = async () => (await call("list_documents", {})).documents;
  run.document = async (title) => (await docs()).find((d) => d.title === title)?.id;
  run.kind = async (kind) => (await docs()).find((d) => d.studio === kind)?.id;
  return run;
}

/** Writes the start files of a task into `dir`, the same way every time. */
export async function buildFiles(task, dir) {
  mkdirSync(dir, { recursive: true });
  const out = [];
  for (const f of task.files) {
    const path = join(dir, f.name);
    out.push(path);
    if (f.png) {
      writeFileSync(path, f.png());
      continue;
    }
    execFileSync(process.execPath, [CLI, "new", f.kind, path], { stdio: "pipe" });
    const c = await connect({ surface: "file" }, [path]);
    try {
      await f.build(caller(c.rpc));
    } finally {
      await c.close();
    }
  }
  return out;
}

const HOWTO = (skill) => `You work on the documents in this folder with the tools of OpenFini. Do what request.txt asks.
Rules: read and change nothing outside this folder. Use only the commands below, no other way to change the files.
You cannot ask back. When you are done, give your last words: start with DONE when everything asked for is done, or with NOT DONE,
and say in one or two sentences what you did.

node <field> tools <run>                         the tools you have (add a name for one tool)
node <field> call <run> <tool> '<JSON input>'    calls one tool (or: --input file.json)
node <field> done <run> "<your last words>"      ends the run
${skill ? "node <field> skill <run>                         a guide for this kind of work, read it first\n" : ""}`;

export async function startRun({ task: id, root, condition = {}, seed = 0, model = "", limits = {} }) {
  const task = taskById(id);
  const cond = { ...DEFAULTS, ...condition };
  const { lang } = cond;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  let run = `${id}-${stamp}`;
  for (let i = 2; existsSync(join(root, run)); i++) run = `${id}-${stamp}-${i}`;
  const [dir, record] = [join(root, run), join(root, `${run}.record`)];
  const files = await buildFiles(task, join(dir, "files"));
  mkdirSync(join(record, "start"), { recursive: true });
  for (const f of files) copyFileSync(f, join(record, "start", basename(f)));
  writeFileSync(join(dir, "request.txt"), `${task.request[lang]}\n`);
  writeFileSync(join(dir, "HOW-TO.txt"), HOWTO(cond.skill !== "none"));
  const info = { run, task: id, held: !!task.held, surface: task.surface, lang, seed, model, condition: cond, conditionName: conditionName(cond), limits: { ...LIMITS, ...limits }, started: new Date().toISOString(), ...sourceVersion() };
  write(join(record, "run.json"), info);
  return { dir, record, info, task, files };
}

export function openRun(root, run) {
  const dir = resolve(root, run);
  const record = `${dir}.record`;
  const info = read(join(record, "run.json"));
  const task = taskById(info.task);
  return { dir, record, info, task, files: task.files.map((f) => join(dir, "files", f.name)) };
}

export const callsOf = ({ record }) => (existsSync(join(record, "calls.jsonl")) ? readFileSync(join(record, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** A live connection of a run that writes every call down and keeps the limits. */
export async function session(r) {
  const c = await connect(r.task, r.files);
  const { tools: all } = (await c.rpc("tools/list", {})).result;
  const shape = await shapeTools(r.info.condition, { rpc: c.rpc, listed: all, studios: studiosOf(r.task) });
  let steps = callsOf(r).length;
  return {
    tools: shape.tools,
    skill: () => skillText(r.info.condition, studiosOf(r.task), c.rpc),
    async call(name, args = {}) {
      const minutes = (Date.now() - Date.parse(r.info.started) - (r.info.waited || 0)) / 60000;
      if (steps >= r.info.limits.steps || minutes > r.info.limits.minutes) return { stop: steps >= r.info.limits.steps ? "steps" : "time", isError: true, content: [{ type: "text", text: "The limit of this run is reached. Say what you did and stop." }] };
      steps++;
      const at = Date.now();
      const { result, error } = await shape.call(name, args);
      const out = result || { isError: true, content: [{ type: "text", text: error?.message || "No answer." }], structuredContent: { code: "unknown_tool" } };
      appendFileSync(join(r.record, "calls.jsonl"), `${JSON.stringify({ step: steps, tool: name, inner: args.tool || null, input: args, corrected: (out.content || []).map((x) => x.text).find((x) => x?.startsWith("Note: OpenFini corrected")) || undefined, ok: !out.isError, code: out.isError ? out.structuredContent?.code || "failed" : null, error: out.isError ? textOf(out).slice(0, 600) : null, found: name === "find_tools" && !out.isError ? (out.structuredContent?.tools || []).map((t) => t.name) : undefined, ms: Date.now() - at })}\n`);
      return out;
    },
    /** Saves the documents beside the run; with the app surface this is the only way out of the browser. */
    async save(state) {
      const dir = join(r.record, state);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      for (const f of await c.save()) writeFileSync(join(dir, f.name.endsWith(".ofini") || f.path ? f.name : `${f.name}-${f.studio}.ofini`), f.bytes);
    },
    async picture(file) {
      const { result } = await c.rpc("tools/call", { name: "take_picture", arguments: {} });
      const image = (result?.content || []).find((x) => x.type === "image" && x.mimeType === "image/png");
      if (image) writeFileSync(file, Buffer.from(image.data, "base64"));
      return !!image;
    },
    close: c.close,
  };
}

export const studiosOf = (task) => [...new Set(task.files.map((f) => f.kind || "pixel"))];

/** Facts of the files in a folder; a folder that came from `ofini new` and the start files read alike. */
async function factsIn(dir) {
  const names = readdirSync(dir).sort();
  return readFacts(names.map((name) => ({ name, path: join(dir, name), bytes: readFileSync(join(dir, name)) })));
}

/** Checks the end state. → [{ fact, ok, found }] */
export async function check(task, record, { lang, claimed }) {
  const before = await factsIn(join(record, "start"));
  const after = await factsIn(join(record, "end"));
  const png = (n) => (existsSync(join(record, n)) ? readFileSync(join(record, n)) : null);
  let facts;
  try {
    facts = task.check(before, after, { lang, claimed, pictures: { before: png("before.png"), after: png("after.png") } });
  } catch (e) {
    facts = [["the documents can be checked", false, e.message]];
  }
  return facts.map(([fact, ok, found]) => ({ fact, ok: !!ok, found: found ?? null }));
}

export { TASKS, read, taskById, write };
