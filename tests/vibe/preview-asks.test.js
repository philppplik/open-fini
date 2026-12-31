// preview_interact asks the person when the page can send something away, in every mode (tools/web-view.js)
import test from "node:test";
import assert from "node:assert/strict";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { createMockProvider } from "../../app/src/ai/providers/mock.js";
import { Doc } from "../../app/src/core/doc.js";
import { ensureWeb } from "../../app/src/core/web.js";
import { ONCE_ONLY_TOOLS } from "../../app/src/vibe/web-hosts.js";
import { fakeApp, codeUI } from "./helpers.js";

const FORM = '<form><input name="mail"><button>Send</button></form>';
const page = (script) => ({ "index.html": `<!doctype html><html><body>${FORM}<script>${script}</script></body></html>` });
const LOCAL = page('document.forms[0].addEventListener("submit", () => { document.title = "Thanks"; })');
const REMOTE = page('document.forms[0].addEventListener("submit", () => fetch("https://api.example.com/join", { method: "POST" }))');

/** One run whose model calls preview_interact once. */
async function run(files, { call, steps = [{ action: "submit", selector: "form" }], approval = "auto", answer = true, prepare } = {}) {
  const app = fakeApp({ doc: false });
  codeUI(app);
  const acts = [];
  const d = new Doc({ name: "Site", studio: "code" });
  ensureWeb(d, files);
  app.openDoc(d);
  Object.assign(app.codeUI, { built: true, view: "split", consoleLines: [], preview: { probe: async (op) => (op === "act" && acts.push(op), { result: { done: "ok" } }) } });
  prepare?.(app, d);
  const hub = new VibeHub(app);
  let called = false;
  hub.providerFor = async () => createMockProvider({ script: async function* () {
    if (called) return yield { type: "text", delta: "Done." };
    called = true;
    yield call || { type: "tool_call", name: "preview_interact", input: { steps } };
  } });
  const s = hub.active;
  s.setOverrides({ approval });
  const asked = [];
  s.on("approval", (r) => (asked.push(r.reason), r.resolve(answer)));
  const errors = [];
  s.on("event", (e) => e.type === "tool_end" && e.isError && errors.push(JSON.stringify(e.result)));
  await s.send("try the form");
  return { asked, acts, errors };
}

test("a form that is sent to another place asks in every mode and names the place", async () => {
  for (const approval of ["auto", "balanced", "careful"]) {
    const r = await run(REMOTE, { approval });
    assert.equal(r.asked.length, 1, approval);
    assert.match(r.asked[0], /api\.example\.com/);
    assert.equal(r.acts.length, 1, r.errors.join());
  }
});

test("a no means nothing happens on the page", async () => {
  const r = await run(REMOTE, { answer: false });
  assert.equal(r.asked.length, 1);
  assert.equal(r.acts.length, 0);
});

test("a click or a key can submit just as well; looking and scrolling cannot", async () => {
  assert.equal((await run(REMOTE, { steps: [{ action: "click", selector: "button" }] })).asked.length, 1);
  assert.equal((await run(REMOTE, { steps: [{ action: "press", key: "Enter" }] })).asked.length, 1);
  assert.equal((await run(REMOTE, { steps: [{ action: "scroll", y: 100 }] })).asked.length, 0);
});

test("a form that stays on the page runs without a question, and so does a page without internet", async () => {
  const local = await run(LOCAL);
  assert.deepEqual([local.asked.length, local.acts.length], [0, 1], local.errors.join());
  const blocked = await run(REMOTE, { prepare: (_, d) => (d.web.settings.agentChanged = true) });
  assert.deepEqual([blocked.asked.length, blocked.acts.length], [0, 1], blocked.errors.join());
});

test("a plan asks for the step in it, and no card offers an answer for ever", async () => {
  const step = { tool: "preview_interact", args: { steps: [{ action: "submit", selector: "form" }] } };
  const r = await run(REMOTE, { answer: false, call: { type: "tool_call", name: "run_plan", input: { steps: [step] } } });
  assert.equal(r.asked.length, 1);
  assert.match(r.asked[0], /api\.example\.com/);
  assert.equal(r.acts.length, 0);
  assert.ok(ONCE_ONLY_TOOLS.has("preview_interact"));
});

test("a script cannot submit it without the person", async () => {
  const { scriptGate } = await import("../../app/src/vibe/tools/power.js");
  const { webViewTools } = await import("../../app/src/vibe/tools/web-view.js");
  for (const [files, stops] of [[REMOTE, true], [LOCAL, false]]) {
    const app = fakeApp({ doc: false });
    codeUI(app);
    const d = new Doc({ name: "Site", studio: "code" });
    ensureWeb(d, files);
    app.openDoc(d);
    const t = webViewTools(app).find((x) => x.name === "preview_interact");
    const gate = scriptGate(t, { steps: [{ action: "submit", selector: "form" }] }, { policy: (_, args) => t.needsApproval(args) });
    stops ? await assert.rejects(gate, /needs the user's approval/) : await gate;
  }
});
