// Who is being waited for while a run works, and where its time went (vibe/run-status.js, ui/vibe/run-line.js, run-timing.js, vibe/service-limits.js).
import test from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../../app/src/ai/agent.js";
import { ProviderError, errorFromBody, errorFromResponse } from "../../app/src/ai/util.js";
import { createOllamaProvider } from "../../app/src/ai/providers/ollama.js";
import { RunStatus } from "../../app/src/vibe/run-status.js";
import { outageDelay, explainError } from "../../app/src/vibe/run-control.js";
import { isFree, limitOf, noteSpeed, sameModel, speedOf } from "../../app/src/vibe/service-limits.js";
import { lineOf } from "../../app/src/ui/vibe/run-line.js";
import { duration, timingText } from "../../app/src/ui/vibe/run-timing.js";
import { scriptedChat, rect } from "./scripted.js";

const until = async (fn, ms = 4000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
};
const now = { text: "Thinking about your request" };

test("the parts of a request add up: refused tries and pauses, first sign, the rest", async () => {
  let at = 0;
  const clock = () => at;
  const status = new RunStatus({ now: clock });
  status.begin({ runId: "r", who: { model: "a/b:free", local: false } });
  let n = 0;
  const provider = {
    async *stream() {
      at += 1000;
      if (++n === 1) throw new ProviderError("slow down", { status: 429, retryable: true, category: "rate_limit" });
      at += 3000;
      yield { type: "text", delta: "Hi" };
      at += 5000;
      yield { type: "done", message: { role: "assistant", content: [{ type: "text", text: "Hi" }] }, stopReason: "end" };
    },
  };
  const waits = [];
  await runAgent({ provider, model: "m", messages: [{ role: "user", content: "x" }], tools: [], now: clock, onEvent: (e) => status.event(e), sleep: async (ms) => {
    const s = status.snapshot();
    waits.push([s.state, s.category, s.until - at]);
    at += ms;
  } });
  at += 700;
  status.finish("answered");
  assert.deepEqual(waits, [["network", "rate_limit", 1000]], "a pause of a second is said as well");
  const x = status.snapshot().spent;
  assert.deepEqual(x, { total: 11700, wait: 2000, first: 4000, rest: 5000, own: 700, limited: 1 });
  const text = timingText(status.snapshot());
  assert.equal(text.head, "1 step, 12 s");
  assert.deepEqual(text.parts.map((p) => p.ms), [5000, 4000, 2000], "the longest first, nothing below a second");
  assert.match(text.parts[2].text, /limits the requests/);
});

test("waiting for the person is not time of the run", () => {
  let at = 0;
  const s = new RunStatus({ now: () => at });
  s.begin({ runId: "r" });
  at = 1000;
  const end = s.wait("approval", { name: "x" });
  at = 61000;
  assert.equal(s.snapshot().spent.total, 1000);
  end();
  at = 63000;
  s.finish("answered");
  assert.equal(s.snapshot().spent.total, 3000);
});

test("the line names who is being waited for, and how long", () => {
  let at = 1;
  const s = new RunStatus({ now: () => at });
  const line = () => lineOf({ status: s.snapshot(), now, at });
  s.begin({ runId: "r", who: { model: "deepseek/deepseek-v4:free", local: false } });
  s.event({ type: "step", step: 1 });
  at = 2001;
  assert.equal(line().more, "", "a quick answer needs no words about waiting");
  at = 12001;
  assert.equal(line().more, "Waiting for deepseek-v4 to answer: 0:12");
  s.event({ type: "text", delta: "a" });
  assert.equal(line().more, "", "it answers");

  s.begin({ runId: "l", who: { model: "qwen3:4b", local: true } });
  s.event({ type: "step", step: 1 });
  s.progress({ loading: true });
  at += 30000;
  assert.match(line().more, /^qwen3:4b is being loaded into the memory of this computer: 0:30/);
  assert.equal(lineOf({ status: s.snapshot(), now, at, quiet: 95000 }).hint, "", "a program on this computer is no AI service that has gone silent");

  s.event({ type: "tool_start", id: "1", name: "check_app", input: {} });
  at += 8000;
  assert.equal(line().more, "for 0:08");
});

test("another model is offered after the second refusal or before a long pause, not at the first short one", () => {
  const line = (o) => lineOf({ status: { state: "network", since: 0, until: 4000, attempt: 1, category: "rate_limit", progress: { ms: 0 }, ...o }, now, at: 0 });
  assert.equal(line({}).other, false);
  assert.equal(line({ attempt: 2 }).other, true);
  assert.equal(line({ until: 45000 }).other, true);
  assert.equal(line({ attempt: 3, category: "network" }).other, false, "no other model helps without a connection");
  assert.match(line({ free: true, limit: "busy" }).more, /^Too many people use this free model right now\. Next try in 4 s/);
  assert.match(line({ limit: "minute" }).more, /only a few requests per minute/);
});

test("the used-up day is told at once, with the time new requests come", () => {
  const error = "Rate limit exceeded: free-models-per-day";
  assert.equal(limitOf(error), "day");
  assert.equal(limitOf("free-models-per-min"), "minute");
  assert.equal(limitOf("temporarily rate-limited upstream"), "busy");
  const e = { category: "rate_limit", attempt: 1, error, retryable: true, worked: true, waited: 0 };
  assert.equal(outageDelay({ ...e, retryAfterMs: 5 * 3600_000 }), 0);
  assert.equal(outageDelay({ ...e, retryAfterMs: 60_000 }), 60_000, "a new day in a minute is worth waiting for");
  assert.match(explainError(error, { category: "rate_limit", retryAfterMs: 3600_000 }), /^Today's requests of this AI service are used up\. New ones come at \d/);
});

test("the end of a limit is read from the header and from the body of OpenRouter", async () => {
  const reset = String(Date.now() + 90_000);
  const e = await errorFromResponse(new Response("{}", { status: 429, headers: { "X-RateLimit-Reset": reset } }), "x");
  assert.ok(Math.abs(e.retryAfterMs - 90_000) < 3000, e.retryAfterMs);
  const body = (metadata) => errorFromBody({ error: { code: 429, message: "busy", metadata } }, "", 429, undefined, "x").retryAfterMs;
  assert.equal(body({ retry_after_seconds: 12 }), 12000);
  assert.ok(Math.abs(body({ headers: { "X-RateLimit-Reset": reset } }) - 90_000) < 3000);
  assert.equal(body({ headers: { "X-RateLimit-Reset": "soon" } }), undefined);
});

test("speeds are remembered on this device, and a model that refused lately is not proposed", () => {
  const store = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  try {
    assert.equal(speedOf("p", "m"), null);
    noteSpeed("p", "m", { first: 3000, rest: 1000, ok: true }, 1000);
    assert.deepEqual(speedOf("p", "m", 1000 + 11 * 60_000), { seconds: 4, limited: false });
    noteSpeed("p", "m", { wait: 9000, limited: 2, ok: false }, 5e6);
    assert.deepEqual(speedOf("p", "m", 5e6 + 1000), { seconds: 4, limited: true });
    for (let i = 0; i < 60; i++) noteSpeed("p", `m${i}`, { first: 1000 }, 6e6 + i);
    assert.equal(Object.keys(JSON.parse([...store.values()][0])).length, 40);
    store.set("openfini.vibe.speed", "[broken");
    assert.equal(speedOf("p", "m"), null);
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  }
  assert.ok(isFree("a/b:free") && !isFree("a/b"));
  assert.ok(sameModel("deepseek/deepseek-v4:free", "deepseek-v4") && !sameModel("a/x", "a/y"));
  assert.deepEqual([400, 41_000, 60_000, 125_000].map(duration), ["1 s", "41 s", "1 min", "2 min 5 s"]);
});

test("Ollama says whether a model has to be loaded first", async () => {
  const ps = { models: [{ name: "qwen3:4b" }, { name: "gemma:latest" }] };
  const p = createOllamaProvider({ baseUrl: "http://127.0.0.1:11434", fetch: async () => new Response(JSON.stringify(ps)) });
  assert.equal(await p.isLoaded("qwen3:4b"), true);
  assert.equal(await p.isLoaded("gemma"), true);
  assert.equal(await p.isLoaded("mistral:7b"), false);
});

test("another model in the middle of a job: only when the person asks, and the work goes on", async () => {
  const busy = { error: { status: 429, message: "rate limited", retryAfterMs: 120000 } };
  let ok = false;
  const c = scriptedChat((n) => (n === 1 ? { calls: [rect(1)] } : ok ? { text: "Done." } : busy));
  const run = c.session.send("a box");
  await until(() => c.session.runStatus.state === "network");
  const before = c.provider.requests.at(-1).model;
  ok = true;
  await c.session.switchModel({ providerId: "demo", model: "other" });
  await run;
  assert.equal(c.session.settings().model, "other");
  assert.equal(before, "demo");
  assert.equal(c.app.doc.pages[0].root.children.length, 1, "what was done stays, and is not done twice");
  assert.equal(c.last().reason, "answered");
});
