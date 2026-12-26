// A call is announced while its arguments still stream (tool_call_start), so that the interface can show where the work
// goes. For display only: nothing runs because of it, and a call that never arrives is taken back (tool_call_dropped).
import test from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../../app/src/ai/agent.js";
import { createAnthropicProvider } from "../../app/src/ai/providers/anthropic.js";
import { createOpenAIProvider } from "../../app/src/ai/providers/openai.js";
import { createOpenAIResponsesProvider } from "../../app/src/ai/providers/openai-responses.js";
import { an, chunk, collect, fakeFetch, scriptedProvider, streamResponse, textTurn } from "./helpers.js";

const resp = (o) => `data: ${JSON.stringify(o)}\n\n`;
const item = { type: "function_call", call_id: "c1", name: "add_text" };
const STREAMS = {
  anthropic: {
    make: (fetch) => createAnthropicProvider({ apiKey: "k", fetch }),
    body: [
      an("message_start", { message: { usage: { input_tokens: 5 } } }),
      an("content_block_start", { index: 0, content_block: { type: "tool_use", id: "c1", name: "add_text", input: {} } }),
      an("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: '{"text":' } }),
      an("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: '"Hi"}' } }),
      an("content_block_stop", { index: 0 }),
      an("message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 4 } }),
      an("message_stop", {}),
    ],
  },
  openai: {
    make: (fetch) => createOpenAIProvider({ baseUrl: "https://example.test/v1/", apiKey: "k", fetch }),
    body: [
      chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "add_text", arguments: "" } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"text":' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '"Hi"}' } }] }),
      chunk({}, "tool_calls"),
      "data: [DONE]\n\n",
    ],
  },
  "openai-responses": {
    make: (fetch) => createOpenAIResponsesProvider({ fetch, getToken: async () => "T" }),
    body: [
      resp({ type: "response.output_item.added", item: { ...item, arguments: "" } }),
      resp({ type: "response.function_call_arguments.delta", delta: '{"text":' }),
      resp({ type: "response.output_item.done", item: { ...item, arguments: '{"text":"Hi"}' } }),
      resp({ type: "response.completed", response: { usage: { input_tokens: 5, output_tokens: 7 } } }),
    ],
  },
};
const req = { model: "m", messages: [{ role: "user", content: "go" }] };
const early = (events) => events.filter((e) => /^tool_call_/.test(e.type));

for (const [name, { make, body }] of Object.entries(STREAMS)) {
  test(`${name}: the name of a call is known before its arguments, once`, async () => {
    const ev = await collect(make(fakeFetch(() => streamResponse(body))).stream(req));
    assert.deepEqual(ev.filter((e) => /^tool_call/.test(e.type)), [
      { type: "tool_call_start", id: "c1", name: "add_text" },
      { type: "tool_call", id: "c1", name: "add_text", input: { text: "Hi" } },
    ]);
  });
}

function run(provider, more = {}) {
  const events = [];
  const ran = [];
  const tools = [{ name: "add_text", description: "", inputSchema: { type: "object", properties: { text: { type: "string" } } }, run: (x) => (ran.push(x), "ok"), ...more.tool }];
  return runAgent({ ...req, provider, tools, sleep: async () => {}, onEvent: (e) => events.push(e), ...more }).then((r) => ({ ...r, events, ran }));
}

test("a stream that is cut off in the arguments: taken back, nothing runs, and the second try is announced again", async () => {
  const { make, body } = STREAMS.anthropic;
  let n = 0;
  const done = [an("content_block_start", { index: 0, content_block: { type: "text", text: "Done." } }), an("message_delta", { delta: { stop_reason: "end_turn" }, usage: {} }), an("message_stop", {})];
  const again = body.map((s) => s.replaceAll('"c1"', '"c2"'));
  const r = await run(make(fakeFetch(() => streamResponse([body.slice(0, 3), again, done][n++]))));
  assert.deepEqual(early(r.events), [{ type: "tool_call_start", id: "c1", name: "add_text" }, { type: "tool_call_dropped", id: "c1" }, { type: "tool_call_start", id: "c2", name: "add_text" }]);
  assert.deepEqual(r.ran, [{ text: "Hi" }]);
  assert.deepEqual(r.events.filter((e) => e.type === "tool_start").map((e) => e.id), ["c2"], "only the finished call is a call");
});

test("names that are no tool, repeated ids, broken arguments and a stop", async () => {
  const start = (id, name = "add_text") => ({ type: "tool_call_start", id, name });
  const turn = (...list) => scriptedProvider([async function* () { yield* list; yield { type: "done", stopReason: "end", message: { role: "assistant", content: [] } }; }, textTurn("Done.")]);
  assert.deepEqual(early((await run(turn(start("a", "<b>rm</b>"), start("b"), start("b")))).events), [start("b"), { type: "tool_call_dropped", id: "b" }]);
  const broken = await run(turn(start("a"), { type: "tool_call", id: "a", name: "add_text", input: {}, error: "Tool arguments were not valid JSON." }));
  assert.deepEqual(early(broken.events).map((e) => e.type), ["tool_call_start", "tool_call_dropped"]);
  assert.equal(broken.ran.length, 0);
  const routed = await run(turn(start("a"), { type: "route_fallback", text: "Another service" }));
  assert.deepEqual(routed.events.map((e) => e.type).filter((x) => /tool_call|route/.test(x)), ["tool_call_start", "tool_call_dropped", "route_fallback"]);
  const ctl = new AbortController();
  const events = [];
  const provider = scriptedProvider([async function* () { yield start("a"); ctl.abort(); yield { type: "tool_call", id: "a", name: "add_text", input: {} }; }]);
  const stopped = await run(provider, { signal: ctl.signal, onEvent: (e) => events.push(e) });
  assert.deepEqual([stopped.stopReason, stopped.ran.length, early(events).map((e) => e.type)], ["aborted", 0, ["tool_call_start", "tool_call_dropped"]]);
});
