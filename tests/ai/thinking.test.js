// What can be set about the thinking of a model (ai/thinking.js), and that only accepted values reach a service.
import test from "node:test";
import assert from "node:assert/strict";
import { claudeThinking, knownThinking, reportedThinking, ollamaThinking, thinkingOptions, thinkingChoice, thinkingEffort, LEVELS } from "../../app/src/ai/thinking.js";
import { createAnthropicProvider, createOpenAIProvider } from "../../app/src/ai/providers/index.js";
import { ModelLimits, withLimits, aboutThinking } from "../../app/src/ai/model-limits.js";
import { scriptedProvider } from "../vibe/scripted.js";

const options = (rec, model) => thinkingOptions(knownThinking(rec, model));
const at = (baseUrl) => ({ kind: "openai", baseUrl });

test("known services: only what a model accepts, unknown means nothing", () => {
  const claude = { kind: "anthropic", baseUrl: "https://api.anthropic.com" };
  assert.deepEqual(options(claude, "claude-opus-5-6"), ["auto", "low", "medium", "high", "xhigh", "max"], "cannot be turned off");
  assert.deepEqual(options(claude, "claude-opus-5"), ["auto", "off", "low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(options(claude, "claude-sonnet-4-6"), ["off", "low", "medium", "high", "max"]);
  assert.deepEqual(options(claude, "claude-haiku-4-5-20251001"), ["off", "low", "medium", "high"]);
  assert.deepEqual(options(claude, "claude-3-5-haiku-20241022"), []);
  assert.equal(claudeThinking("claude-opus-4-20250514").style, "budget", "a date is no version");
  const openai = at("https://api.openai.com/v1");
  assert.deepEqual(options(openai, "gpt-4.1"), []);
  assert.deepEqual(options(openai, "gpt-5-chat-latest"), []);
  assert.deepEqual(options(openai, "gpt-5-mini"), ["auto", "minimal", "low", "medium", "high"]);
  assert.deepEqual(options(openai, "gpt-5.4"), ["off", "low", "medium", "high"]);
  assert.deepEqual(options({ kind: "openai-responses", baseUrl: "https://api.openai.com/v1" }, "gpt-6.3-astra"), ["auto", "low", "medium", "high"]);
  assert.deepEqual(options(at("https://generativelanguage.googleapis.com/v1beta/openai"), "gemini-2.5-flash"), ["auto", "off", "low", "medium", "high"]);
  assert.deepEqual(options(at("https://api.x.ai/v1"), "grok-4"), []);
  assert.deepEqual(options({ preset: "openfini-local" }, "gemma-4-e2b"), ["off", "on"]);
  assert.deepEqual(options({ preset: "openfini-local" }, "qwen2.5-coder-7b"), []);
  assert.equal(knownThinking(at("https://openrouter.ai/api/v1"), "a/b"), undefined, "this one is asked");
  assert.equal(knownThinking(at("http://localhost:1234/v1"), "a"), undefined);
});

test("what a model list or Ollama says", () => {
  assert.equal(reportedThinking({ id: "x" }), undefined);
  assert.equal(reportedThinking({ supported_parameters: ["tools"] }), null);
  assert.deepEqual(thinkingOptions(reportedThinking({ supported_parameters: ["reasoning"] })), ["auto", "low", "medium", "high"]);
  assert.deepEqual(thinkingOptions(reportedThinking({ reasoning: { supported_efforts: ["high", "low"], mandatory: true } })), ["auto", "low", "high"]);
  assert.deepEqual(thinkingOptions(reportedThinking({ reasoning: { supported_efforts: null, default_enabled: false } })), ["off", ...LEVELS]);
  assert.deepEqual(thinkingOptions(reportedThinking({ reasoning: {} })), ["auto", "off", "on"]);
  assert.equal(reportedThinking({ reasoning: { mandatory: true } }), null, "always on and without levels: nothing to set");
  assert.deepEqual(thinkingOptions(ollamaThinking({}, "qwen3:8b")), ["auto", "off", "on"]);
  assert.deepEqual(thinkingOptions(ollamaThinking({}, "gpt-oss:20b")), ["auto", "low", "medium", "high"]);
  assert.deepEqual(thinkingOptions(ollamaThinking({ thinking: { values: ["low", "high"], default: "low" } })), ["auto", "low", "high"]);
});

test("the choice: the model's own, else the old common setting, never one it does not accept", () => {
  const f = { levels: ["low", "high"], off: false, standard: "auto" };
  assert.equal(thinkingChoice(f, "high", "low"), "high");
  assert.equal(thinkingChoice(f, "off", "low"), "low");
  assert.equal(thinkingChoice(f, undefined, "medium"), "auto");
  assert.equal(thinkingChoice({ levels: ["on"], off: true, standard: "off" }, undefined, "high"), "on");
  assert.equal(thinkingChoice(null, "high", "high"), null);
  assert.equal(thinkingEffort(f, "auto"), undefined);
  assert.deepEqual(thinkingEffort(f, "low"), { effort: "low" });
  assert.equal(thinkingEffort(f, "max"), undefined);
});

/** The body a provider sends. */
async function sent(make, request) {
  let body;
  const p = make({ apiKey: "k", fetch: async (_url, init) => ((body = JSON.parse(init.body)), new Response("{}", { status: 400 })) });
  await assert.rejects(async () => { for await (const _ of p.stream({ messages: [{ role: "user", content: "hi" }], ...request })); });
  return body;
}

test("requests: every service gets its own words", async () => {
  const claude = (model, effort, more) => sent(createAnthropicProvider, { model, reasoning: effort && { effort }, ...more });
  let b = await claude("claude-opus-5-6", "high", { temperature: 0.4 });
  assert.deepEqual([b.thinking, b.output_config, b.temperature], [{ type: "adaptive", display: "summarized" }, { effort: "high" }, undefined]);
  b = await claude("claude-opus-5-6");
  assert.deepEqual([b.thinking, b.output_config], [undefined, undefined]);
  assert.deepEqual((await claude("claude-opus-5", "off")).thinking, { type: "disabled" });
  assert.deepEqual((await claude("claude-sonnet-5-5", "off")).thinking, { type: "between_tools" });
  assert.equal((await claude("claude-haiku-4-5", "low")).thinking.type, "enabled");
  const router = (effort) => sent((o) => createOpenAIProvider({ ...o, baseUrl: "https://openrouter.ai/api/v1" }), { model: "a/b", reasoning: { effort } });
  assert.deepEqual((await router("high")).reasoning, { effort: "high" });
  assert.deepEqual((await router("off")).reasoning, { effort: "none" });
  assert.deepEqual((await router("on")).reasoning, { enabled: true });
  assert.equal((await sent(createOpenAIProvider, { model: "gpt-5.4", reasoning: { effort: "off" } })).reasoning_effort, "none");
});

test("a request takes the setting of the model that answers; a refused setting costs one more try, not the answer", async () => {
  const seen = [];
  const refuse = { status: 400, message: "Unsupported value: 'reasoning_effort' does not support 'high'", retryable: false };
  const base = scriptedProvider((n, r) => (seen.push(r.reasoning), r.model === "picky" && r.reasoning ? { error: refuse } : { text: "ok" }));
  const p = withLimits(base, new ModelLimits(), "svc", { effortFor: async (m) => (m === "plain" ? undefined : { effort: "high" }) });
  const run = async (model, reasoning) => { const out = []; for await (const e of p.stream({ model, messages: [], reasoning }, {})) out.push(e); return out; };
  await run("plain", { perModel: true });
  await run("deep", { perModel: true });
  await run("deep", undefined);
  const evs = await run("picky", { perModel: true });
  assert.deepEqual(seen, [undefined, { effort: "high" }, undefined, { effort: "high" }, undefined]);
  assert.deepEqual(evs.find((e) => e.type === "model_limit"), { type: "model_limit", what: "thinking", model: "picky" });
  assert.equal(evs.at(-1).type, "done");
  seen.length = 0;
  await run("picky", { perModel: true });
  assert.deepEqual(seen, [undefined], "the next step does not ask again");
  assert.equal(aboutThinking({ status: 400, message: "Invalid signature in thinking block" }), false);
});
