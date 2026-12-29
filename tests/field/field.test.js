// The runner of the field research (scripts/field, docs/concepts/field-research.md) with a scripted model: no network, no keys.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compare, wilson } from "../../scripts/field/stats.mjs";
import { DEFAULTS, conditionName, parseCondition, shapeTools } from "../../scripts/field/conditions.mjs";
import { claimOf, fromTranscript, repeated, toolsReached } from "../../scripts/field/result.mjs";
import { TASKS } from "../../scripts/field/tasks.mjs";
import { busyDelay, main } from "../../scripts/field/field.mjs";
import { allowance, mustBeFree } from "../../scripts/field/openrouter.mjs";
import { loadResults, report } from "../../scripts/field/report.mjs";

const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "field-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("two tasks for every studio and four hard ones, some kept back, each with proofs and one question for a person", () => {
  assert.equal(TASKS.length, 20);
  assert.equal(TASKS.filter((t) => t.level === "hard").length, 4);
  const studios = Object.groupBy(TASKS.filter((t) => t.level !== "hard"), (t) => t.studio);
  assert.equal(Object.keys(studios).length, 8);
  for (const l of Object.values(studios)) assert.deepEqual(l.map((t) => t.level).sort(), ["easy", "steps"]);
  assert.equal(TASKS.filter((t) => t.held).length, 5);
  for (const t of TASKS) assert.ok(t.request.en && t.request.de && t.look.endsWith("?") && t.solution && t.nearMiss && t.needs.length, t.id);
});

test("statistics: ranges are honest and few runs name no winner", () => {
  const [low, high] = wilson(3, 3);
  assert.ok(low < 0.45 && high === 1);
  const runs = (n, tasks, a, b) => Array.from({ length: tasks }, (_, t) => Array.from({ length: n }, (_, i) => [{ task: `t${t}`, condition: "a", solved: i < a }, { task: `t${t}`, condition: "b", solved: i < b }])).flat(2);
  assert.equal(compare(runs(2, 10, 0, 2), "a", "b").verdict, "not enough runs");
  assert.equal(compare(runs(3, 10, 0, 3), "a", "b").verdict, "b is better");
  assert.equal(compare(runs(3, 10, 2, 2), "a", "b").verdict, "no difference shown");
  const mixed = runs(3, 10, 1, 2);
  assert.deepEqual(compare(mixed, "a", "b", { seed: 7 }), compare(mixed, "a", "b", { seed: 7 }));
});

test("conditions are checked and named", () => {
  assert.deepEqual(parseCondition("skill=present, tools=all"), { skill: "present", tools: "all" });
  assert.throws(() => parseCondition("skill=best"), /none, present, improved/);
  assert.throws(() => parseCondition("speed=fast"), /Unknown condition/);
  assert.equal(conditionName({ skill: "none", tools: "all", descriptions: "long", examples: "on", lang: "de" }), "tools=all,lang=de");
});

test("results: claims, repeated errors, tools never found, looking outside the folder", (t) => {
  assert.deepEqual([claimOf("DONE. It is red."), claimOf("NOT DONE, no tool"), claimOf("I think so")], [true, false, null]);
  assert.deepEqual(repeated([{ ok: false, inner: "x", error: "bad" }, { ok: false, inner: "x", error: "bad" }, { ok: true, inner: "x" }]), [{ call: "x: bad", times: 2 }]);
  const calls = [{ ok: true, tool: "find_tools", found: ["b"] }, { ok: true, tool: "run_tool", inner: "a" }];
  assert.deepEqual(toolsReached([["a"], ["b"], ["c"]], calls, []).map((x) => x.state), ["used", "seen", "never found"]);
  const file = join(folder(t), "t.jsonl");
  const use = (id, input) => JSON.stringify({ message: { id, usage: { input_tokens: 5, cache_read_input_tokens: 7, output_tokens: 3 }, content: [{ type: "tool_use", input }] } });
  writeFileSync(file, [use("1", { command: 'node "C:/repo/scripts/field/field.mjs" call "C:/runs/one" get_state' }), use("2", { file_path: "C:\\repo\\scripts\\field\\tasks.mjs" })].join("\n"));
  const r = fromTranscript(file, "C:/runs/one");
  assert.deepEqual(r.tokens, { in: 10, cached: 14, out: 6 });
  writeFileSync(file, "a log without messages\n");
  assert.deepEqual(fromTranscript(file, "C:/runs/one"), { tokens: null, outside: { checked: false, paths: [] } });
  if (process.platform === "win32") assert.deepEqual(r.outside.paths, ["C:/repo/scripts/field/tasks.mjs"]);
});

/** A model that plays the given answers, over the interface that local servers have. */
async function scriptedModel(t, answers, { busy = 0, refuse = false } = {}) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const q = JSON.parse(body);
      if (busy-- > 0) return res.writeHead(429, { "retry-after": "1" }).end("busy");
      if (refuse) return res.writeHead(401).end(`wrong key ${req.headers.authorization}`);
      seen.push(q);
      const a = answers[Math.min(seen.length, answers.length) - 1];
      const message = typeof a === "string" ? { content: a } : { content: "", tool_calls: a.map(([name, args], i) => ({ id: `c${seen.length}-${i}`, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } })) };
      res.end(JSON.stringify({ model: "scripted-2026-12", choices: [{ message }], usage: { prompt_tokens: 100, completion_tokens: 10 } }));
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/v1`, seen };
}

const RED = ["run_tool", { tool: "world_material", input: { to: "Ball", color: "#c81414", roughness: 0.1 } }];
const DOWN = ["run_tool", { tool: "world_edit", input: { action: "update", objects: "Ball", set: { position: [0.3, 1, 0.1] } } }];

test("a run: solved, untrue “done”, wrong calls, limit; the model sees neither check nor solution", async (t) => {
  t.mock.method(console, "log", () => {});
  const root = folder(t);
  const go = async (answers, ...more) => {
    const m = await scriptedModel(t, answers);
    await main(["run", "world-ball", "--root", root, "--base-url", m.url, "--model", "scripted", ...more]);
    return m;
  };
  const good = await go([[["get_state", {}]], [RED], [DOWN], "DONE The ball is red and lies on the table."]);
  await go([[["get_state", {}]], [["run_tool", "{broken"]], [RED], "DONE All good."], "--condition", "skill=present");
  await go([[["paint_ball", {}]]], "--steps", "3");
  const results = loadResults(root).sort((a, b) => a.started.localeCompare(b.started));
  assert.deepEqual(results.map((r) => [r.solved, r.untrueDone, r.stopped]), [[true, false, null], [false, true, null], [false, false, "steps"]]);
  assert.deepEqual(results[0].needs.map((n) => n.state), ["used", "used"]);
  assert.equal(results[0].tokens.in, 400);
  assert.equal(Object.values(results[1].wrongCalls).reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(results[2].repeated.map((r) => r.times), [3]);
  assert.match(report(results), /skill=present → |not enough runs/);
  const sent = JSON.stringify(good.seen);
  assert.ok(!sent.includes("the ball lies on the table") && !sent.includes("nearMiss"));
  // the folder of the run holds the request and the files, nothing about the check
  const run = readdirSync(root).find((n) => !n.endsWith(".record"));
  assert.deepEqual(readdirSync(join(root, run)).sort(), ["HOW-TO.txt", "files", "request.txt"]);
  assert.match(readFileSync(join(root, run, "request.txt"), "utf8"), /ball/);
});

test("a server elsewhere needs consent, a price and a limit", async (t) => {
  await assert.rejects(main(["run", "world-ball", "--root", folder(t), "--base-url", "https://example.com/v1", "--model", "x"]), /--allow-remote/);
});

test("a busy server means waiting; a key never reaches a file; a run the server ended is not counted", async (t) => {
  t.mock.method(console, "log", () => {});
  const root = folder(t);
  const busy = await scriptedModel(t, ["NOT DONE"], { busy: 1 });
  await main(["run", "world-ball", "--root", root, "--base-url", busy.url, "--model", "scripted"]);
  const [waited] = loadResults(root);
  assert.equal(waited.waited, 1000);
  assert.deepEqual(waited.served, ["scripted-2026-12"]);
  assert.equal(waited.stopped, null);

  process.env.FIELD_TEST_KEY = "secret-key-123";
  t.after(() => delete process.env.FIELD_TEST_KEY);
  const no = await scriptedModel(t, ["DONE"], { refuse: true });
  await main(["run", "world-ball", "--root", root, "--base-url", no.url, "--model", "refused", "--key-env", "FIELD_TEST_KEY"]);
  const refused = loadResults(root).find((r) => r.model === "refused");
  assert.equal(refused.counts, false);
  assert.match(refused.stopped, /401 wrong key Bearer \[key\]/);
  for (const f of readdirSync(root, { recursive: true, withFileTypes: true }).filter((x) => x.isFile())) assert.ok(!readFileSync(join(f.parentPath, f.name)).includes("secret-key-123"), f.name);
  assert.match(report(loadResults(root)), /1 runs ended because the server gave up/);
  await assert.rejects(main(["run", "world-ball", "--root", root, "--base-url", no.url, "--model", "secret-key-123", "--key-env", "FIELD_TEST_KEY"]), /only in the environment/);

  assert.equal(busyDelay(new Headers({ "retry-after": "7" }), 0), 7000);
  assert.equal(busyDelay(null, 1), 10000);
});

/** A stand-in for OpenRouter: model list, state of the key, chat. */
async function router(t, { pricing = { prompt: "0", completion: "0" }, remaining = 50, answers = ["NOT DONE"], cost = 0 } = {}) {
  const log = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      log.push([req.url, req.headers.authorization]);
      if (req.url === "/models") return res.end(JSON.stringify({ data: [{ id: "small/one:free", canonical_slug: "small/one-2026-12", context_length: 32000, pricing, supported_parameters: ["tools"] }] }));
      if (req.url === "/key") return res.end(JSON.stringify({ data: { free_model_daily_requests: { used: 50 - remaining, limit: 50, remaining } } }));
      remaining--;
      res.end(JSON.stringify({ model: "small/one-2026-12", choices: [{ message: { content: answers[0] } }], usage: { prompt_tokens: 9, completion_tokens: 1, cost } }));
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, log, chats: () => log.filter(([u]) => u === "/chat/completions").length };
}

test("free models only: a price, a missing price or a used-up day sends nothing; the key is in no output", async (t) => {
  const said = [];
  t.mock.method(console, "log", (x) => said.push(String(x)));
  const root = folder(t);
  const go = (r, ...more) => {
    process.env.FIELD_TEST_ROUTER = "invented-key-456";
    return main(["free", "world-ball", "--root", root, "--base-url", r.url, "--model", "small/one:free", "--key-env", "FIELD_TEST_ROUTER", ...more]);
  };
  for (const [o, why] of [[{ pricing: { prompt: "0.0000001", completion: "0" } }, /not free: prompt/], [{ pricing: { prompt: "0", completion: "0", request: "0.01" } }, /not free: request/], [{ pricing: {} }, /price is not stated/], [{ remaining: 20 }, /Enough for today: 30 of 50/]]) {
    const r = await router(t, o);
    assert.equal(await go(r), 3);
    assert.equal(r.chats(), 0);
    assert.match(said.at(-1), why);
  }
  const good = await router(t);
  assert.equal(await go(good, "--check"), 0);
  assert.equal(good.chats(), 0);
  assert.match(said.at(-1), /this round may use 35/);
  assert.equal(await go(good), 0);
  assert.equal(good.chats(), 1);
  const [run] = loadResults(root);
  assert.equal(run.modelVersion, "small/one-2026-12");
  assert.deepEqual(run.prices, { prompt: "0", completion: "0" });
  assert.equal(await go(await router(t, { cost: 0.001 })), 3);
  assert.match(said.at(-1), /charged 0.001/);
  assert.equal(process.env.FIELD_TEST_ROUTER, undefined);
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), "latin1"));
  assert.ok(![...files, ...said].some((x) => x.includes("invented-key-456")));
  await assert.rejects(main(["run", "world-ball", "--root", root, "--base-url", "https://openrouter.ai/api/v1", "--model", "x", "--allow-remote", "--max-cost", "1", "--price-in", "0", "--price-out", "0"]), /field free/);
});

test("free models only: rules", () => {
  assert.throws(() => mustBeFree({ data: [] }, "a:free"), /not in the model list/);
  assert.throws(() => mustBeFree({ data: [{ id: "a", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["seed"] }] }, "a"), /cannot call tools/);
  assert.equal(allowance({ data: { free_model_daily_requests: { used: 100, limit: 1000, remaining: 900 } } }, 0.5).left, 400);
  assert.throws(() => allowance({ data: {} }), /does not say/);
});

test("a tool that the search has named can be called directly, as with the real server", async () => {
  const asked = [];
  const rpc = async (method, params) => {
    if (method === "tools/list") return { result: { tools: [{ name: "find_tools", description: "Finds.", inputSchema: {} }, { name: "read_skill", description: "Guide.", inputSchema: {} }] } };
    asked.push(params.name);
    return { result: { content: [] } };
  };
  const listed = (await rpc("tools/list")).result.tools;
  const t = await shapeTools({ ...DEFAULTS, ...parseCondition("") }, { rpc, listed, studios: ["sheet"] });
  await t.call("sheet_read_range", {});
  assert.deepEqual(asked, ["sheet_read_range"]);
  assert.equal((await t.call("read_skill", {})).result.isError, true);
});

test("pairs: both versions once for every task and repeat, mixed, and the same with the same seed", async () => {
  const { plan, score } = await import("../../scripts/field/pairs.mjs");
  const p = plan(["a", "b", "c", "d"], 3, 29);
  assert.deepEqual(p, plan(["a", "b", "c", "d"], 3, 29));
  assert.equal(new Set(p.pairs.map((x) => `${x.task} ${x.repeat}`)).size, 12);
  assert.equal(new Set(p.pairs.map((x) => x.order[0])).size, 2);
  assert.equal(score(p, join(tmpdir(), "no-such-runs")).pairs, 0);
});
