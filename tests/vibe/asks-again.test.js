// What leaves the document asks the person, whatever level, mode or word of the assistant came before (docs/security.md).
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedChat, rect } from "./scripted.js";
import { fakeApp, layers } from "./helpers.js";
import { vibeStore } from "../../app/src/vibe/store.js";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { ONCE_ONLY_TOOLS } from "../../app/src/vibe/web-hosts.js";

/** A run that asks a question nobody answers and then makes the calls. `ok`: what the person says to every permission. */
async function run(calls, { approval = "auto", autoAllow = [], ok = false } = {}) {
  const old = vibeStore.settings.autoAllow;
  vibeStore.settings.autoAllow = autoAllow;
  const chat = scriptedChat((n) => (n === 1 ? { calls: [{ name: "ask_user", input: { question: "Go live now?", assumption: "Yes, going live" } }] } : n === 2 ? { calls } : { text: "Done." }));
  chat.session.setOverrides({ approval, autonomy: "through" });
  const asked = [];
  chat.session.on("approval", (r) => (asked.push(r), r.resolve(ok)));
  try {
    await chat.session.send("Go on");
  } finally {
    vibeStore.settings.autoAllow = old;
  }
  return { ...chat, asked: asked.map((r) => r.name), reasons: asked.map((r) => r.reason), told: JSON.stringify(chat.provider.requests.at(-1).messages) };
}

const EVERY_TIME = { git_push: {}, git_pull: {}, publish_site: {}, post_chat_message: { text: "Hi" }, share_document: { mode: "live" } };

for (const approval of ["auto", "balanced"]) {
  test(`“Work through”, ${approval}: publishing, pushing and writing to others ask every time`, async () => {
    for (const [name, input] of Object.entries(EVERY_TIME)) {
      const r = await run([{ name, input }], { approval, autoAllow: [name] });
      assert.deepEqual(r.asked, [name]);
      assert.match(r.told, /The user declined this action/);
      assert.ok(ONCE_ONLY_TOOLS.has(name), `${name}: the card offers no “Always allow”`);
    }
  });
}

test("costs, programs and other services ask in auto mode until the person allows them for good", async () => {
  const calls = { generate_image: { prompt: "A cat" }, edit_image: { id: "x", prompt: "red" }, latex_compile: {}, forget_memory: { id: "m" }, rag_remove: { ids: ["a"] } };
  for (const [name, input] of Object.entries(calls)) {
    assert.deepEqual((await run([{ name, input }])).asked, [name]);
    assert.deepEqual((await run([{ name, input }], { autoAllow: [name] })).asked, []);
  }
  const plain = await run([rect(1)]);
  assert.deepEqual(plain.asked, [], "the document itself needs no question");
  assert.equal(layers(plain.app).length, 1);
});

test("a plan cannot carry such a step past the person, also not with “Always allow”", async () => {
  const steps = [{ id: "box", tool: "add_shape", args: rect(1).input }, { tool: "publish_site", args: {} }];
  const r = await run([{ name: "run_plan", input: { steps } }], { autoAllow: ["run_plan"] });
  assert.deepEqual(r.asked, ["run_plan"]);
  assert.match(r.reasons[0], /2\. publish_site: Publish the website/, "the question says what leaves");
  assert.equal(layers(r.app).length, 0);
});

function setup(policy) {
  const app = fakeApp();
  const ctx = { policy };
  const tools = createOpenFiniTools(app, ctx);
  const by = new Map(tools.map((t) => [t.name, t]));
  ctx.lookup = (n) => by.get(n);
  ctx.toolNames = () => [...by.keys()];
  return { app, ctx, by };
}

test("a reference in a plan cannot turn a harmless call into one the person did not see", async () => {
  const { app, by } = setup((name, args) => (name === "call_tool" ? args.name === "publish_site" && "Publish?" : false));
  app.doc.name = "publish_site";
  const steps = [{ id: "a", tool: "get_document_info", args: {} }, { tool: "call_tool", args: { name: { $ref: "a.activeDocument.name" }, args: {} } }];
  assert.equal(await by.get("run_plan").needsApproval({ steps }), false, "nothing to see before it runs");
  const r = await by.get("run_plan").run({ steps }, {});
  assert.match(r.steps[1].error, /needs the user's approval with these values/);
});

test("a custom tool asks for what it does outside of the document", async () => {
  const old = vibeStore.customTools;
  vibeStore.customTools = [{ name: "go_live", description: "d", inputSchema: { type: "object", properties: {} }, code: "", enabled: true }];
  // a stand-in for the sandboxed frame: it calls publish_site once and passes the refusal on
  let send;
  const frame = { postMessage: (m) => send({ type: "error", message: String(m.error) }) };
  globalThis.window = { addEventListener: (_, fn) => (send = (data) => fn({ source: frame, data: { vc: 1, ...data } })), removeEventListener() {} };
  globalThis.document = { createElement: () => ({ setAttribute() {}, style: {}, remove() {}, contentWindow: frame }), body: { append: () => queueMicrotask(() => send({ type: "call", id: 1, name: "publish_site", args: {} })) } };
  try {
    const r = await run([{ name: "go_live", input: {} }]);
    assert.deepEqual(r.asked, ["publish_site"]);
    assert.match(r.told, /The user declined this action/);
  } finally {
    vibeStore.customTools = old;
    delete globalThis.window;
    delete globalThis.document;
  }
});

test("a script cannot read what the person has to allow first", async () => {
  const { scriptGate } = await import("../../app/src/vibe/tools/power.js");
  const { ctx } = setup((name) => name === "fetch_page" && "Fetch it?");
  await assert.rejects(scriptGate(ctx.lookup("fetch_page"), { url: "https://a.example" }, ctx), /needs the user's approval/);
  await scriptGate(ctx.lookup("list_layers"), {}, ctx);
});
