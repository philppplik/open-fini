// A small job is quick: few tools, short instructions, and what is open comes with the request (scripts/vibe-cost.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { job, HEADLINE } from "../../scripts/vibe-cost.mjs";
import { ESSENTIAL_STUDIO, ESSENTIAL_TOOLS } from "../../app/src/vibe/tool-sets.js";
import { essentialTools } from "../../app/src/vibe/script-lib.js";
import { TOOL_GROUPS, createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { withOpen } from "../../app/src/vibe/tools/open-now.js";
import { rect, scriptedChat } from "./scripted.js";
import { fakeApp } from "./helpers.js";
import { vibeStore } from "../../app/src/vibe/store.js";

const size = (s) => s.system + s.tools + s.history;
const names = (r) => r.tools.map((t) => t.name);

test("change a headline and resolve its comment: two requests, the first below 4,000 tokens", async () => {
  const r = await job();
  assert.deepEqual(r.done, { headline: true, rest: true, resolved: true });
  assert.equal(r.steps.length, 2);
  assert.ok(size(r.steps[0]) < 4000, `${size(r.steps[0])} tokens`);
});

test("every studio: the short list exists and stays below 3,900 tokens", () => {
  const all = createOpenFiniTools(fakeApp(), { skills: [], toolNames: () => [], lookup: () => null });
  const by = new Map(all.map((t) => [t.name, t]));
  for (const [studio, list] of Object.entries(ESSENTIAL_STUDIO)) {
    for (const n of [...ESSENTIAL_TOOLS, ...list]) assert.ok(by.has(n), `${studio}: ${n}`);
    const tokens = [...essentialTools(TOOL_GROUPS, studio)].reduce((n, x) => n + JSON.stringify({ name: x, description: by.get(x).description, inputSchema: by.get(x).inputSchema }).length, 0) / 4;
    assert.ok(tokens <= 3900, `${studio}: about ${Math.round(tokens)} tokens`);
  }
});

test("a large request gets everything a large one had", async () => {
  const c = scriptedChat(() => ({ text: "Done." }));
  await c.session.send("Create a complete brand kit with every page of the website from start to finish.");
  assert.ok(names(c.provider.requests[0]).includes("spawn_agent"));
  assert.match(c.provider.requests[0].system, /task_ledger/);
});

test("a small job that grows gets the full list, and nothing that was listed goes away", async () => {
  const c = scriptedChat((n) => (n < 9 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send("Add a few boxes.");
  const [first] = c.provider.requests;
  const last = c.provider.requests.at(-1);
  assert.ok(!names(first).includes("task_ledger"));
  assert.ok(names(last).includes("task_ledger"));
  for (const n of names(first)) assert.ok(names(last).includes(n), n);
});

test("the start of every request stays the same, so services can reuse what they have read", async () => {
  const c = scriptedChat((n) => (n < 4 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send("Add a few boxes.");
  const seen = c.provider.requests.map((r) => JSON.stringify([r.system, r.tools]));
  assert.equal(new Set(seen).size, 1);
  assert.equal(new Set(c.provider.requests.map((r) => JSON.stringify(r.messages[0]))).size, 1);
});

test("what is open is sent as data and is not shown as words of the person", async () => {
  const c = scriptedChat(() => ({ calls: null, text: "Done." }));
  await c.session.send("Make it bigger.");
  await c.session.send("Add a box.");
  const shown = c.session.chat.messages.filter((m) => m.role === "user").map((m) => m.content);
  assert.deepEqual(shown, ["Make it bigger.", "Add a box."]);
  assert.deepEqual(withOpen([{ role: "user", content: "Hi", open: "[Open now] x" }]), [{ role: "user", content: [{ type: "text", text: "Hi" }, { type: "text", text: "[Open now] x" }] }]);
});

test("in a shared room an edit that answers a comment asks first", () => {
  const app = fakeApp();
  const edit = createOpenFiniTools(app, { skills: [], toolNames: () => [], lookup: () => null }).find((t) => t.name === "edit_file");
  const call = { path: "index.html", oldText: "a", newText: HEADLINE, resolves: "c1" };
  assert.ok(!edit.needsApproval(call));
  app.collab = { session: { state: "open" } };
  assert.match(String(edit.needsApproval(call)), /shared with the room/);
  assert.ok(!edit.needsApproval({ ...call, resolves: undefined }));
});

test("a group that is set to Always is listed from the first request on", async () => {
  const c = scriptedChat(() => ({ text: "Done." }));
  const [group, list] = Object.entries(TOOL_GROUPS).find(([, l]) => l.includes("make_palette"));
  vibeStore.settings.pinnedGroups = [group];
  try {
    await c.session.send("Add a box.");
    for (const n of list) assert.ok(names(c.provider.requests[0]).includes(n), n);
  } finally {
    vibeStore.settings.pinnedGroups = [];
  }
});
