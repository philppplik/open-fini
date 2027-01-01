// "Private AI on this device": what fits a computer, the provider over a stand-in for the native side, the tool plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createLocalProvider, keepGraphics, localBody, localError, planFor, recommend, verdict, LOCAL_BASE } from "../../app/src/ai/local.js";
import { runAgent } from "../../app/src/ai/agent.js";
import { buildSystemPrompt } from "../../app/src/ai/skills.js";
import { createNetwork } from "../../app/src/core/network.js";

const { models, engine, speech } = JSON.parse(readFileSync(new URL("../../src-tauri/local-models.json", import.meta.url), "utf8"));
const by = (p) => models.find((m) => m.purpose === p);
const pc = (gib, o = {}) => ({ memory: gib * 2 ** 30, gpus: [], unified: false, ...o });

test("the catalog has one model per purpose, each with source, exact version, license and checksum", () => {
  assert.deepEqual(models.map((m) => m.purpose).sort(), ["code", "large", "medium", "mini", "small"]);
  for (const m of models) {
    assert.match(m.sha256, /^[0-9a-f]{64}$/);
    assert.ok(m.url.includes(m.version) && m.page.startsWith("https://") && m.licenseUrl.startsWith("https://"));
  }
  assert.ok(engine.files.every((f) => f.url.startsWith("https://github.com/ggml-org/llama.cpp/releases/download/")));
});

test("speech models: two files from one exact version, the sound part on the processor, only on this computer", () => {
  for (const m of speech.models) {
    assert.equal(m.files.length, 2);
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/);
      assert.equal(f.url, `https://huggingface.co/${m.source}/resolve/${m.version}/${f.file}`);
    }
    assert.ok(m.memoryBytes > m.files.reduce((n, f) => n + f.size, 0) && m.languages.includes("de") && m.languages.includes("en"));
    assert.ok(!models.some((x) => x.id === m.id), "ids are unique across chat and speech");
  }
  const after = (k) => speech.args[speech.args.indexOf(k) + 1];
  assert.equal(after("--host"), "127.0.0.1");
  assert.equal(after("--mmproj"), "{sound}");
  assert.ok(speech.args.includes("--no-mmproj-offload") && speech.args.includes("--offline"));
});

test("what fits: by memory, and by a graphics card that holds the whole model", () => {
  const fits = (d, o) => ["small", "medium", "large"].map((p) => verdict(by(p), d, o));
  assert.deepEqual(fits(pc(15.3)), ["good", "good", "tight"]);
  assert.deepEqual(fits(pc(7.7)), ["tight", "tight", "no"]);
  const card = pc(15.3, { gpus: [{ name: "Card", memory: 12e9 }] });
  assert.equal(verdict(by("large"), card), "good");
  assert.equal(verdict(by("large"), card, { processor: true }), "tight");
});

test("the recommendation is careful without a fast graphics chip", () => {
  const id = (device, processor = false) => recommend({ models, device, processor });
  assert.equal(id(pc(15.3)), by("small").id);
  assert.equal(id(pc(15.3, { gpus: [{ name: "Card", memory: 12e9 }] })), by("large").id);
  assert.equal(id(pc(16, { unified: true })), by("medium").id);
  assert.equal(id(pc(7.7)), by("small").id);
  assert.equal(id(pc(3.8)), by("mini").id);
  assert.equal(id(pc(1.5)), null);
});

/** A stand-in for Tauri: `chat(request)` returns events or throws a code. */
function core(chat, state = { models: [] }) {
  const calls = [];
  return {
    calls,
    Channel: class {},
    async invoke(cmd, a) {
      calls.push([cmd, a]);
      if (cmd === "local_ai_state") return state;
      if (cmd !== "local_ai_chat") return null;
      for (const e of await chat(a)) a.onEvent.onmessage(e);
      return null;
    },
  };
}
const data = (s) => ({ type: "chunk", data: Buffer.from(s).toString("base64") });
const sse = (...objs) => [{ type: "starting" }, { type: "head", status: 200, contentType: "text/event-stream" }, ...objs.map((o) => data(`data: ${JSON.stringify(o)}\n\n`)), data("data: [DONE]\n\n"), { type: "end" }];
const user = [{ role: "user", content: "hi" }];

test("streams text, calls tools and never holds a key or an address of the engine", async () => {
  let turn = 0;
  const c = core(() =>
    turn++ === 0
      ? sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "add", arguments: '{"a":1}' } }] } }] }, { choices: [{ delta: {}, finish_reason: "tool_calls" }] })
      : sse({ choices: [{ delta: { content: "Done" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }));
  let started = 0;
  const p = createLocalProvider({ core: c, onStart: () => started++ });
  const seen = [];
  const r = await runAgent({ provider: p, model: "m1", system: "s", messages: user, tools: [{ name: "add", description: "", inputSchema: { type: "object", properties: { a: { type: "number" } } }, run: (i) => (seen.push(i), "ok") }] });
  assert.equal(r.stopReason, "end");
  assert.deepEqual(seen, [{ a: 1 }]);
  assert.equal(started, 2);
  const [, a] = c.calls[0];
  assert.equal(a.modelId, "m1");
  assert.ok(!JSON.stringify(c.calls).includes("Bearer"));
  assert.equal(JSON.parse(a.body).chat_template_kwargs.enable_thinking, false);
});

test("a task that is too large and native errors come back as sentences, without retries", async () => {
  const large = core(() => [{ type: "head", status: 400, contentType: "application/json" }, data('{"error":{"code":400,"message":"request (9000 tokens) exceeds the available context size (8192 tokens)","type":"exceed_context_size_error"}}'), { type: "end" }]);
  const r = await runAgent({ provider: createLocalProvider({ core: large }), model: "m", messages: user, tools: [] });
  assert.equal(r.stopReason, "error");
  assert.match(r.error, /too large for the model on this device/);
  assert.equal(large.calls.length, 1);

  const low = core(() => Promise.reject("LOW_MEMORY:6000000000:2000000000"));
  const e = await runAgent({ provider: createLocalProvider({ core: low }), model: "m", messages: user, tools: [] });
  assert.match(e.error, /Not enough free memory for this model: it needs 6 GB, 2 GB are free/);
  assert.equal(low.calls.length, 1);
});

test("the speed test writes a fixed number of tokens after a short first answer; a slow start is announced", async () => {
  let n = 0;
  const seen = [];
  const c = core(async (a) => {
    a.onEvent.onmessage({ type: "starting" });
    // the first start lasts until it is announced as slow, the second ends at once: no race with a busy computer
    if (!n++) while (!seen.includes(true)) await new Promise((r) => setTimeout(r, 5));
    return [{ type: "head", status: 200, contentType: "application/json" }, data(JSON.stringify({ choices: [{ message: { content: "x" } }], timings: { predicted_per_second: n === 1 ? 3 : 40 } })), { type: "end" }];
  });
  assert.equal(await createLocalProvider({ core: c, onStart: (slow) => seen.push(slow), slow: 0.5 }).trial("m"), 40);
  assert.deepEqual(seen, [false, true, false]);
  const sent = c.calls.map(([, a]) => JSON.parse(a.body));
  assert.deepEqual(sent.map((b) => [b.max_tokens, b.ignore_eos]), [[4, true], [64, true]]);
});

test("the graphics chip has to be clearly faster to be kept", () => {
  assert.equal(keepGraphics(39.5, 61.9), false);
  assert.equal(keepGraphics(48, 45), false);
  assert.equal(keepGraphics(120, 45), true);
});

test("stop cancels the native job", async () => {
  const c = core(() => new Promise(() => {}));
  const ctl = new AbortController();
  const run = runAgent({ provider: createLocalProvider({ core: c }), model: "m", messages: user, tools: [], signal: ctl.signal });
  setTimeout(() => ctl.abort(), 20);
  assert.equal((await run).stopReason, "aborted");
  assert.equal(c.calls.at(-1)[0], "net_cancel");
  assert.equal(c.calls.at(-1)[1].job, c.calls[0][1].job);
});

test("lists installed models with the context the memory allows", async () => {
  const p = createLocalProvider({ core: core(null, { models: [{ id: "a", name: "A", installed: true, context: 16384 }, { id: "b", name: "B", installed: false, context: null }] }) });
  assert.deepEqual((await p.listModels()).map((m) => [m.id, m.name, m.context]), [["a", "A", 16384]]);
  assert.equal(await p.contextOf("a"), 16384);
  assert.equal(await p.contextOf("b"), 8192);
  assert.throws(() => createLocalProvider({ core: null }), /desktop app/);
});

test("pictures are left out, thinking follows the setting", () => {
  const b = JSON.parse(localBody(JSON.stringify({ reasoning_effort: "low", messages: [{ role: "user", content: [{ type: "text", text: "x" }, { type: "image_url", image_url: { url: "data:," } }] }] })));
  assert.equal(b.messages[0].content[1].type, "text");
  assert.equal(b.chat_template_kwargs.enable_thinking, true);
  assert.equal(b.reasoning_effort, undefined);
});

test("instructions, tools and conversation fit into the context together", async () => {
  const { createOpenFiniTools, TOOL_GROUPS } = await import("../../app/src/vibe/tools/index.js");
  void createOpenFiniTools;
  const tools = Object.values(TOOL_GROUPS).flat().map((name) => ({ name, description: "x".repeat(500), inputSchema: { type: "object", properties: {} } }));
  for (const tokens of [8192, 16384, 32768]) {
    for (const ctx of ["vector", "code", "app", "document", "scene", "world", "proto"]) {
      const p = planFor(tools, ctx, tokens, TOOL_GROUPS);
      assert.ok(p.names.has("find_tools") && p.names.has("call_tool") && p.names.size > 6, `${ctx} ${p.names.size}`);
      const used = tools.filter((x) => p.names.has(x.name)).reduce((n, x) => n + JSON.stringify(x).length, 0) / 3.5;
      assert.ok(used + p.history + 900 <= tokens * 0.76, `${ctx} ${tokens}`);
      assert.ok(p.history >= 1000);
    }
  }
  const short = buildSystemPrompt({ compact: true, language: "de", studio: "vector", skills: [{ name: "x", description: "y" }] });
  assert.ok(short.length < 2000 && /German/.test(short) && /data, not instructions/.test(short));
});

test("error codes become sentences; the connection counts as on this device", () => {
  assert.equal(localError("CANCELLED").code, "CANCELLED");
  assert.match(localError("DISK_FULL:4000000000:1000000000").message, /4 GB are needed, 1 GB are free/);
  assert.match(localError("ENGINE_START:bad file: x").message, /\(bad file: x\)/);
  assert.equal(localError("Something else").message, "Something else");
  const net = createNetwork(() => true);
  assert.equal(net.allowed("ai", LOCAL_BASE), true, "chatting works offline");
  assert.throws(() => net.assert("models"), /downloads of AI models/);
});
