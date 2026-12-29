// What a model cannot take (ai/model-limits.js): pictures and long tool lists never end a chat.
import test from "node:test";
import assert from "node:assert/strict";
import { ModelLimits, withLimits, aboutImages, toolLimit, countImages, recentImages, imageSize } from "../../app/src/ai/model-limits.js";
import { scriptedChat, scriptedProvider } from "../vibe/scripted.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAUAAAADwCAYAAABxLb1r"; // the head of a 320 × 240 picture
const pic = { type: "image", mime: "image/png", data: PNG };
const NO_EYES = { status: 404, message: "No endpoints found that support image input", retryable: false };
const chat = (n = 1) => [
  { role: "user", content: [{ type: "text", text: "[Attached image: sketch.png]" }, pic, { type: "text", text: "Build this" }] },
  ...Array.from({ length: n - 1 }, (_, i) => [{ role: "assistant", content: [{ type: "tool_use", id: `s${i}`, name: "screenshot", input: {} }] }, { role: "user", content: [{ type: "tool_result", toolUseId: `s${i}`, content: [{ type: "text", text: "Page 1" }, pic] }] }]).flat(),
];
const run = async (provider, request) => {
  const out = [];
  for await (const ev of provider.stream({ model: "blind", ...request }, {})) out.push(ev);
  return out;
};
const tool = (name) => ({ name, description: "", inputSchema: { type: "object" } });

test("a model that turns out to be blind: one more try without pictures, remembered, the chat unchanged", async () => {
  const base = scriptedProvider((n, r) => (countImages(r.messages) ? { error: NO_EYES } : { text: "ok" }));
  let saved = null;
  const limits = new ModelLimits({}, { onChange: (x) => (saved = JSON.parse(JSON.stringify(x))) });
  const p = withLimits(base, limits, "svc");
  const messages = chat(2);
  const before = JSON.stringify(messages);
  const evs = await run(p, { messages, tools: [tool("describe_page")] });
  assert.deepEqual(evs.filter((e) => e.type === "model_limit"), [{ type: "model_limit", what: "images", model: "blind", n: 2 }]);
  assert.equal(evs.at(-1).type, "done");
  assert.equal(base.requests.length, 2);
  assert.equal(JSON.stringify(messages), before);
  const sent = JSON.stringify(base.requests[1].messages);
  assert.match(sent, /320×240 px, image\/png[^\]]*cannot see pictures[^\]]*ask the user to describe/);
  assert.match(sent, /Read the document with describe_page instead/);
  assert.match(sent, /sketch\.png/);
  await run(p, { messages });
  assert.equal(base.requests.length, 3, "known now: no failed request");
  // after a restart it is still known, after a week it is tried again
  assert.equal(new ModelLimits(saved).sees("svc/blind"), false);
  assert.equal(new ModelLimits(saved, { now: () => Date.now() + 8 * 864e5 }).sees("svc/blind"), undefined);
});

test("a model list says who can see: no failed request at all", async () => {
  const base = scriptedProvider(() => ({ text: "ok" }));
  base.listModels = async () => [{ id: "blind", vision: false }, { id: "eyes", vision: true }, { id: "other" }];
  const p = withLimits(base, new ModelLimits(), "svc");
  await p.listModels();
  assert.deepEqual(["blind", "eyes", "other"].map(p.sees), [false, true, undefined]);
  await run(p, { messages: chat() });
  await run(p, { model: "eyes", messages: chat() });
  assert.deepEqual(base.requests.map((r) => countImages(r.messages)), [0, 1]);
});

test("a picture the service refuses is left out this time only; other errors stay errors", async () => {
  const base = scriptedProvider((n, r) => (countImages(r.messages) ? { error: { status: 400, message: "image exceeds 5 MB maximum", retryable: false } } : { text: "ok" }));
  const p = withLimits(base, new ModelLimits(), "svc");
  assert.equal((await run(p, { messages: chat() })).find((e) => e.type === "model_limit").what, "refused");
  assert.equal(p.sees("blind"), undefined);
  const bad = withLimits(scriptedProvider(() => ({ error: { status: 401, message: "Invalid API key for image models", retryable: false } })), new ModelLimits(), "svc");
  await assert.rejects(run(bad, { messages: chat() }), /Invalid API key/);
  const still = withLimits(scriptedProvider(() => ({ error: NO_EYES })), new ModelLimits(), "svc");
  await assert.rejects(run(still, { messages: chat() }), /No endpoints/);
});

test("what an error says about pictures and tools", () => {
  const e = (status, message) => ({ status, message });
  for (const m of ["No endpoints found that support image input", "This model does not support images.", "Invalid content type. image_url is only supported by certain models.", "unknown variant `image_url`, expected `text`", "model is not multimodal and vision is not supported"]) assert.equal(aboutImages(e(400, m)), "blind", m);
  for (const m of ["image exceeds 5 MB maximum", "Unsupported image format", "Could not process image"]) assert.equal(aboutImages(e(400, m)), "refused", m);
  assert.equal(aboutImages(e(429, "image model is rate-limited")), "");
  assert.equal(aboutImages(e(404, "No such model")), "");
  assert.equal(toolLimit(e(400, "At most 64 tools are supported per request")), 64);
  assert.equal(toolLimit(e(400, "Invalid 'tools': array too long. Expected an array with maximum length 128, but got an array with length 443 instead.")), 128);
  assert.equal(toolLimit(e(400, "Too many tools, maximum is 100")), 100);
  assert.equal(toolLimit(e(400, "tools[3].function.name is invalid")), 0);
});

test("a tool limit is learned from the error; the first tools of the list stay", async () => {
  const base = scriptedProvider((n, r) => (r.tools.length > 64 ? { error: { status: 400, message: "At most 64 tools are supported per request", retryable: false } } : { text: "ok" }));
  const p = withLimits(base, new ModelLimits(), "svc");
  const tools = Array.from({ length: 200 }, (_, i) => tool(`t${i}`));
  const evs = await run(p, { messages: [{ role: "user", content: "hi" }], tools });
  assert.deepEqual(evs[0], { type: "model_limit", what: "tools", model: "blind", n: 64 });
  assert.deepEqual(base.requests[1].tools.map((x) => x.name), tools.slice(0, 64).map((x) => x.name));
  await run(p, { messages: [{ role: "user", content: "hi" }], tools });
  assert.equal(base.requests.length, 3);
});

test("old pictures are not sent for ever, the newest and those of the last message are", () => {
  const long = recentImages(chat(20));
  assert.ok(countImages(long) >= 4 && countImages(long) <= 6);
  assert.equal(countImages(long.slice(-1)), 1);
  assert.match(JSON.stringify(long[0]), /earlier picture was left out/);
  const many = [...chat(3), { role: "user", content: Array.from({ length: 9 }, () => pic) }];
  assert.equal(countImages(recentImages(many).slice(-1)), 9);
  // the part that was already sent stays the same for some steps (prompt caches)
  const heads = [10, 11, 12].map((n) => JSON.stringify(recentImages(chat(n)).slice(0, 10)));
  assert.ok(new Set(heads).size <= 2);
  assert.deepEqual(imageSize(PNG), { w: 320, h: 240 });
});

test("in a chat: the run goes on, one calm line with a way out, screenshots are answered at once, a stuck chat works again", async () => {
  const c = scriptedChat((n, r) => (countImages(r.messages) ? { error: NO_EYES } : n === 2 ? { calls: [{ name: "screenshot", input: {} }] } : { text: "Done." }));
  const provider = withLimits(c.provider, new ModelLimits(), "svc");
  c.hub.providerFor = async () => provider;
  const notes = [];
  c.session.on("notice", (n) => notes.push(n));
  // a chat that got stuck before this repair: the picture is in its history
  c.session.chat.messages.push(...chat(2), { role: "assistant", content: "…" });
  await c.session.send("Go on with the poster");
  assert.equal(c.last().stopReason, "end");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].action, "model");
  assert.match(notes[0].text, /cannot see pictures/);
  assert.match(JSON.stringify(c.session.chat.messages), /Nothing was rendered: you cannot see pictures/);
  assert.equal(countImages(c.session.chat.messages), 2, "the chat keeps its pictures");
  await c.session.send("And now a footer");
  assert.equal(notes.length, 1);
});

test("a busy free model: the person reads what happened and what helps", async () => {
  const { explainError } = await import("../../app/src/vibe/run-control.js");
  const e = "Provider returned error (some/model:free is temporarily rate-limited upstream)";
  assert.match(explainError(e, { category: "rate_limit" }), /free model is overloaded.*choose another model.*\(Provider returned error/);
  assert.match(explainError("Insufficient credits", { category: "rate_limit" }), /credit .* used up/);
  assert.equal(explainError("Something else", { category: "unknown" }), "Something else");
  // Retry-After of some seconds is shown as waiting instead of passing in silence
  const c = scriptedChat((n) => (n === 1 ? { error: { status: 429, message: "slow down", retryAfterMs: 3500 } } : { text: "Done." }));
  const waits = [];
  c.session.on("run", (s) => s.state === "network" && (waits.push(s), c.session.retryNow()));
  await c.session.send("Hello");
  assert.ok(waits.length >= 1);
  assert.equal(c.last().stopReason, "end");
});
