// Pictures and files in a chat (issues #375, #376): whatever is attached, whatever the model can do and whatever the service
// answers, a run ends with an answer or with a sentence that says what to do; the history stays, the next message works.
// The service is a function that takes the real requests of the real providers. Nothing leaves this machine.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedChat } from "./scripted.js";
import { ModelLimits, withLimits, countImages, isRouter } from "../../app/src/ai/model-limits.js";
import { createProvider } from "../../app/src/ai/providers/index.js";
import { attachmentBlocks, pictureFor, realType } from "../../app/src/vibe/attach.js";
import { retryPlan } from "../../app/src/vibe/chat-ops.js";
import { jsonResponse, streamResponse, chunk } from "../ai/helpers.js";

const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG = Uint8Array.from(Buffer.from(b64, "base64"));
const file = (name, type, data) => new File([data], name, { type });

// ------------------------------------------------------------------ the files; attach, paste, drop, a picture of a page and of the selection all arrive as File
const FILES = {
  picture: () => file("sketch.png", "image/png", PNG),
  "picture without a type": () => file("sketch.png", "", PNG),
  "damaged picture": () => file("broken.png", "image/png", "this is no picture"),
  "huge picture": () => file("photo.jpg", "image/jpeg", Uint8Array.from({ length: 9_000_000 }, (_, i) => [0xff, 0xd8, 0xff][i] || 1)),
  "picture of a phone": () => file("IMG_1.HEIC", "image/heic", new Uint8Array(3000)),
  SVG: () => file("logo.svg", "image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg'/>"),
  PDF: () => file("report.pdf", "application/pdf", "%PDF-1.7"),
  "Photoshop file with a picture type": () => file("poster.psd", "image/vnd.adobe.photoshop", "8BPS"),
  text: () => file("notes.txt", "text/plain", "Buy milk"),
  "large text": () => file("log.csv", "text/csv", "a,b\n".repeat(2_000_000)),
  unsupported: () => file("tool.exe", "application/octet-stream", new Uint8Array(100)),
  empty: () => file("nothing.png", "image/png", ""),
  "file that is gone": () => Object.assign(file("gone.txt", "text/plain", "x"), { slice: () => ({ text: () => Promise.reject(new DOMException("gone", "NotFoundError")), arrayBuffer: () => Promise.reject(new DOMException("gone", "NotFoundError")) }) }),
};

// ------------------------------------------------------------------ the models
const NO_EYES = () => jsonResponse({ error: { message: "No endpoints found that support image input", code: 404 } }, { status: 404 });
const MODELS = {
  "with vision": { model: "lab/eyes", vision: true },
  "without vision, known": { model: "lab/blind", vision: false },
  "without vision, unknown": { model: "lab/unknown", pictures: NO_EYES },
  "router, blind this time": { model: "~recursive/flint-latest:free", vision: true, pictures: NO_EYES },
  "local, without vision": { model: "llama3", kind: "ollama", vision: false },
  "local, with vision": { model: "llava", kind: "ollama", vision: true },
};

// ------------------------------------------------------------------ the answers
const now = { "retry-after-ms": "1" };
const fail = (status, message) => () => jsonResponse({ error: { message } }, { status, headers: now });
const never = (signal) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
const ANSWERS = {
  "404 about pictures": NO_EYES,
  "400 about the picture": fail(400, "Could not process image"),
  "400 without a reason": fail(400, "Provider returned error"),
  "413": () => new Response("<html>Request Entity Too Large</html>", { status: 413 }),
  "429": fail(429, "Too many requests"),
  "502": fail(502, "Bad gateway"),
  "504": fail(504, "Gateway timeout"),
  "silence before the answer": (signal) => never(signal),
  "silence after the first bytes": () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(": PROCESSING\n\n")) }), { headers: { "content-type": "text/event-stream" } }),
  "a stream that stops": () => streamResponse([chunk({ content: "I am look" })]),
  "an empty answer": () => streamResponse([chunk({ content: "" }, "stop"), "data: [DONE]\n\n"]),
  "an error in the stream": () => streamResponse([`data: ${JSON.stringify({ error: { message: "Upstream image error", code: 502 } })}\n\n`]),
};

const say = (kind, text) => (kind === "ollama" ? new Response(`${JSON.stringify({ message: { content: text } })}\n${JSON.stringify({ done: true, done_reason: "stop" })}\n`) : streamResponse([chunk({ content: text }, "stop"), "data: [DONE]\n\n"]));

/** A chat that talks to a real provider; `answer({ body, images, signal, n })` returns a Response, or nothing for a good answer. */
function chat({ model, kind = "openai", vision }, answer = () => null) {
  const c = scriptedChat(() => ({}));
  const seen = [];
  const fetch = async (url, init = {}) => {
    if (/api\/show/.test(url)) return jsonResponse({ capabilities: ["completion", "tools", ...(vision ? ["vision"] : [])] });
    const body = JSON.parse(init.body);
    const images = body.messages.reduce((n, m) => n + (m.images?.length || 0) + (Array.isArray(m.content) ? m.content.filter((p) => p.type === "image_url").length : 0), 0);
    seen.push({ images, text: JSON.stringify(body.messages) });
    return (await answer({ body, images, signal: init.signal, n: seen.length })) || say(kind, "Here is my answer.");
  };
  const limits = new ModelLimits();
  const provider = withLimits(createProvider({ kind, baseUrl: kind === "ollama" ? "http://localhost:11434" : "https://test.invalid/v1", apiKey: "k", fetch }), limits, "svc", { silence: 60, silenceImages: 40 });
  if (vision !== undefined && kind !== "ollama") limits.listed.set(`svc/${model}`, vision);
  c.hub.providerFor = async () => provider;
  c.session.settings = ((own) => () => ({ ...own.call(c.session), activeProvider: "svc", model }))(c.session.settings);
  const notes = [];
  c.session.on("notice", (n) => notes.push(n.text));
  // the person does not wait for a pause to end
  c.session.on("run", (s) => s.state === "network" && setTimeout(() => c.session.retryNow(), 0));
  return { ...c, limits, provider, seen, notes, text: () => c.session.chat.messages.at(-1) };
}
const answered = (c) => JSON.stringify(c.session.chat.messages.at(-1)).includes("Here is my answer.");

/** What must hold after every run, good or bad. */
async function holds(c, what, { sent, pictures }) {
  const end = c.last();
  assert.ok(end, `${what}: the run ended`);
  assert.equal(c.session.running, false, what);
  if (end.stopReason === "end") assert.ok(answered(c), `${what}: an answer`);
  else assert.match(end.message, /try again|choose (a|another) model/i, `${what}: says what to do, not only “${end.error}”`);
  const mine = c.session.chat.messages.find((m) => m.role === "user" && JSON.stringify(m).includes(sent));
  assert.ok(mine, `${what}: the message is still there`);
  assert.equal(countImages([mine]), pictures, `${what}: with its pictures`);
  assert.equal(retryPlan(c.session.chat.messages, c.session.chat.messages.indexOf(mine))?.text, sent, `${what}: it can be sent again`);
}

test("every file with every model: an answer, and the next message works", async () => {
  const cases = Object.keys(FILES).flatMap((f) => Object.keys(MODELS).map((m) => [f, m]));
  const took = await Promise.all(cases.map(async ([f, m]) => {
    const what = `${f}, ${m}`;
    const def = MODELS[m];
    const c = chat(def, ({ images }) => (images && def.pictures ? def.pictures() : null));
    await c.session.send("What is this?", [FILES[f]()]);
    assert.equal(c.last().stopReason, "end", `${what}: ${c.last().error}`);
    const isPicture = /^picture( without a type)?$/.test(f);
    await holds(c, what, { sent: "What is this?", pictures: isPicture ? 1 : 0 });
    if (isPicture) assert.equal(c.seen.at(-1).images, def.vision && !def.pictures ? 1 : 0, `${what}: the picture arrives where it can be seen`);
    if (["damaged picture", "huge picture", "picture of a phone", "empty", "file that is gone"].includes(f)) assert.equal(c.notes.filter((x) => /could not be/.test(x)).length, 1, `${what}: the person is told once`);
    await c.session.send("And now?");
    assert.equal(c.last().stopReason, "end", what);
    return what;
  }));
  assert.equal(took.length, 78);
});

test("every trouble with pictures: it goes on without them, or says what to do; afterwards the chat works", async () => {
  // onlyPictures: the service has the trouble with pictures only; else it is down for everything
  const cases = Object.keys(ANSWERS).flatMap((a) => ["with vision", "without vision, unknown", "router, blind this time"].flatMap((m) => [true, false].map((only) => [a, m, only])));
  await Promise.all(cases.map(async ([a, m, only]) => {
    const what = `${a}, ${m}, ${only ? "pictures only" : "everything"}`;
    let down = true;
    const c = chat(MODELS[m], ({ images, signal, n }) => (down && n < 40 && (images || !only) ? ANSWERS[a](signal) : null));
    // a limit of requests has nothing to do with pictures: the run waits until it is over
    const waits = a === "429";
    if (waits) setTimeout(() => (down = false), 30);
    await c.session.send("Describe it", [FILES.picture()]);
    await holds(c, what, { sent: "Describe it", pictures: 1 });
    if (only || waits) assert.equal(c.last().stopReason, "end", `${what}: ${c.last().error}`);
    down = false;
    await c.session.send("And now?");
    assert.equal(c.last().stopReason, "end", `${what}: the next message`);
    assert.ok(answered(c), what);
  }));
});

test("a picture in the middle of a run: a tool's screenshot, and a message of the person", async () => {
  for (const a of ["400 without a reason", "413", "silence before the answer", "an empty answer"]) {
    const c = chat(MODELS["with vision"], ({ images, signal }) => (images ? ANSWERS[a](signal) : null));
    c.session.chat.messages.push({ role: "user", content: "Look" }, { role: "assistant", content: [{ type: "tool_use", id: "s1", name: "screenshot", input: {} }] }, { role: "user", content: [{ type: "tool_result", toolUseId: "s1", content: [{ type: "text", text: "Page 1" }, { type: "image", mime: "image/png", data: b64 }] }] }, { role: "assistant", content: "I see." });
    await c.session.send("Go on");
    assert.equal(c.last().stopReason, "end", a);
    assert.equal(c.seen.at(-1).images, 0);
    assert.equal(countImages(c.session.chat.messages), 1, "the chat keeps the picture");
  }
  let go;
  const c = chat(MODELS["with vision"], ({ n }) => (n === 1 ? new Promise((r) => (go = () => r(null))) : null));
  const run = c.session.send("Start");
  while (!go) await new Promise((r) => setTimeout(r, 5));
  c.session.steer("Like this", [FILES.picture(), FILES["file that is gone"]()]);
  go();
  await run;
  assert.equal(c.last().stopReason, "end");
  assert.equal(c.seen.at(-1).images, 1);
  assert.equal(c.notes.length, 1);
});

test("a chat from before, with pictures no service takes, works again", async () => {
  const old = [["image/svg+xml", "PHN2Zz4="], ["image/heic", "AAAA"], ["image/png", ""], ["image/vnd.adobe.photoshop", "OEJQUw=="]];
  const c = chat(MODELS["with vision"], ({ images, text }) => (images > 1 || /svg\+xml|heic|photoshop/.test(text) ? ANSWERS["400 without a reason"]() : null));
  c.session.chat.messages.push({ role: "user", content: [...old.map(([mime, data]) => ({ type: "image", mime, data })), { type: "image", mime: "image/png", data: b64 }, { type: "text", text: "All of these" }] }, { role: "assistant", content: "…" });
  await c.session.send("Hello again");
  assert.equal(c.last().stopReason, "end");
  assert.equal(c.seen.length, 1, "no failed request");
  assert.equal(c.seen[0].images, 1, "the good one still goes along");
});

test("a picture that made trouble is left out of the next requests, a new one is sent; trouble of the service blames nothing", async () => {
  const c = chat(MODELS["with vision"], ({ images, n }) => (images && n < 3 ? ANSWERS["400 without a reason"]() : null));
  await c.session.send("One", [FILES.picture()]);
  await c.session.send("Two");
  assert.deepEqual(c.seen.map((x) => x.images), [1, 0, 0]);
  await c.session.send("Three", [file("other.png", "image/png", new Uint8Array([...PNG, 1, 2, 3]))]);
  assert.deepEqual(c.seen.map((x) => x.images), [1, 0, 0, 1]);
  assert.equal(c.notes.length, 1, "said once");
  let down = true;
  const d = chat(MODELS["with vision"], () => (down ? ANSWERS["400 without a reason"]() : null));
  await d.session.send("One", [FILES.picture()]);
  assert.equal(d.last().stopReason, "error");
  down = false;
  await d.session.send("Two");
  assert.equal(d.seen.at(-1).images, 1, "the picture was not the reason");
});

test("a router is asked with pictures again after some minutes; a model of its own is not", async () => {
  for (const id of ["~recursive/flint-latest:free", "openrouter/auto", "openrouter/free"]) assert.ok(isRouter(id), id);
  for (const id of ["openai/gpt-5", "google/gemini-2.5-pro", "autobot/large", "meta/llama-4:free"]) assert.ok(!isRouter(id), id);
  let at = 1e12;
  const l = new ModelLimits({}, { now: () => at });
  l.blind("s/openrouter/auto", "openrouter/auto");
  l.blind("s/lab/x", "lab/x");
  l.listed.set("s/lab/y", true);
  l.blind("s/lab/y", "lab/y"); // the list says that it can see
  assert.deepEqual(["openrouter/auto", "lab/x", "lab/y"].map((m) => l.sees(`s/${m}`)), [false, false, false]);
  at += 11 * 60_000;
  assert.deepEqual(["openrouter/auto", "lab/x", "lab/y"].map((m) => l.sees(`s/${m}`)), [undefined, false, true]);
});

test("stopped after a long silence: Continue does not end in the same one", async (t) => {
  let at = Date.now();
  t.mock.method(Date, "now", () => at);
  const c = chat(MODELS["with vision"], ({ images, signal }) => (images ? never(signal) : null));
  c.hub.providerFor = async () => withLimits(c.provider, c.limits, "svc", { silence: 0 });
  const run = c.session.send("Look", [FILES.picture()]);
  while (!c.seen.length) await new Promise((r) => setImmediate(r));
  at += 60_000;
  c.session.abort();
  await run;
  assert.equal(c.last().reason, "stopped");
  await c.session.continueRun();
  assert.equal(c.last().stopReason, "end");
  assert.equal(c.seen.at(-1).images, 0);
});

test("a long file that is written without a word is no silence", async () => {
  const enc = new TextEncoder();
  const base = createProvider({ kind: "openai", baseUrl: "https://test.invalid/v1", fetch: async () => new Response(new ReadableStream({
    async start(ctl) {
      ctl.enqueue(enc.encode(chunk({ tool_calls: [{ index: 0, id: "a", function: { name: "write_file", arguments: '{"content":"' } }] })));
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 15));
        ctl.enqueue(enc.encode(chunk({ tool_calls: [{ index: 0, function: { arguments: "x" } }] })));
      }
      ctl.enqueue(enc.encode(chunk({ tool_calls: [{ index: 0, function: { arguments: '"}' } }] }, "tool_calls")));
      ctl.close();
    },
  }), { headers: { "content-type": "text/event-stream" } }) });
  const p = withLimits(base, new ModelLimits(), "svc", { silence: 100 });
  const out = [];
  for await (const ev of p.stream({ model: "m", messages: [{ role: "user", content: "hi" }] })) out.push(ev);
  assert.equal(out.at(-1).message.content[0].input.content, "x".repeat(12));
});

test("large and unusual pictures are made smaller before they go out", async () => {
  const drawn = [];
  const env = (w, h, size = 1000) => ({
    bitmap: async () => ({ width: w, height: h, close() {} }),
    Canvas: class {
      constructor(cw, ch) { drawn.push([cw, ch]); }
      getContext() { return { drawImage() {}, fillRect() {} }; }
      async convertToBlob({ type }) { return new Blob([new Uint8Array(type === "image/png" ? size : 10)], { type }); }
    },
  });
  assert.equal((await pictureFor(FILES.picture(), env(800, 600))).data, b64, "a small one goes as it is");
  assert.equal(drawn.length, 0);
  assert.equal((await pictureFor(FILES["huge picture"](), env(8000, 4000))).mime, "image/jpeg");
  assert.deepEqual(drawn, [[2000, 1000]]);
  assert.equal((await pictureFor(FILES["picture of a phone"](), env(400, 300))).mime, "image/png");
  assert.equal((await pictureFor(FILES["picture of a phone"](), env(400, 300, 9e6))).mime, "image/jpeg");
  assert.equal(realType(new TextEncoder().encode("this is no picture")), "");
  const { blocks } = await attachmentBlocks([FILES["large text"](), FILES.PDF()], 2);
  assert.match(blocks[0].text, /^\[Attached file: log\.csv \(truncated\) \(attachment 3;/);
  assert.ok(blocks[0].text.length < 61_000);
  assert.match(blocks[1].text, /attachment 4;[\s\S]*call open_attachment/);
});
