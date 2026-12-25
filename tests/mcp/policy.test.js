// What external agents may do (engine/mcp/policy.js, grants.js, approvals.js): the rules themselves.
import test from "node:test";
import assert from "node:assert/strict";
import { PROFILES, decide, toolClass } from "../../app/src/engine/mcp/policy.js";
import { MAX_ELEVATED_MS, docScope, maxScope, normalizeClients, profileOf, withBlocked, withDocScope, withPaused, withProfile } from "../../app/src/engine/mcp/grants.js";
import { createApprovals } from "../../app/src/engine/mcp/approvals.js";
import { createOpenFiniTools, TOOL_GROUPS } from "../../app/src/vibe/tools/index.js";
import { fakeApp } from "../vibe/helpers.js";

const app = Object.assign(fakeApp(), { prefs: { labsProto: true, labsWorld: true, labsScene: true } });
const tools = createOpenFiniTools(app, {});
const groupOf = (name) => Object.entries(TOOL_GROUPS).find(([, names]) => names.includes(name))?.[0] || "";
const classOf = (t) => toolClass(t.name, groupOf(t.name), !!t.readOnly);

test("every tool has a class, and one the table does not know is never offered", () => {
  assert.ok(tools.length > 300);
  for (const t of tools) assert.match(classOf(t), /^(read|write|create|never|ask:(export|history|network|send|publish|logs))$/, t.name);
  assert.equal(toolClass("brand_new_tool", "Some new group", true), "never");
  assert.equal(toolClass("brand_new_tool", "", false), "never");
  assert.equal(toolClass("brand_new_tool", "", false, "exec"), "never");
  assert.equal(toolClass("brand_new_tool", "", false, "constructor"), "never");
});

test("tools that reach settings, keys, shell, files, screen, memory or other agents are never offered", () => {
  const closed = /preference|setting|shortcut|api_key|provider|terminal|shell|computer|local_file|memory|remember|knowledge|spawn_agent|wait_agent|route|extension|save_target|^evaluate$|latex_compile|create_tool|save_skill/;
  const open = tools.filter((t) => closed.test(t.name) && classOf(t) !== "never").map((t) => `${t.name}: ${classOf(t)}`);
  assert.deepEqual(open, []);
  for (const group of ["Assistant", "Terminal", "Local files", "Computer use", "Customization", "Agents", "Extensions", "Web", "Knowledge base", "Diagnostics and security"]) {
    for (const name of TOOL_GROUPS[group] || []) {
      if (["get_app_logs", "get_diagnostics"].includes(name)) continue; // ask the person
      const t = tools.find((x) => x.name === name);
      if (t) assert.equal(classOf(t), "never", `${group}: ${name}`);
    }
  }
});

test("a reading tool changes nothing: readOnly in the tool set and class agree", () => {
  for (const t of tools) if (classOf(t) === "read") assert.ok(t.readOnly, `${t.name} is offered as reading but may change something`);
});

test("decide: no profile opens what is never offered, and nothing waives sending, publishing and the internet", () => {
  for (const profile of [...Object.keys(PROFILES), "admin", "__proto__", undefined]) {
    assert.equal(decide("never", { profile, access: "write", canChange: true }).do, "refuse");
    assert.equal(decide("write", { profile, access: "read" }).do, "refuse");
    assert.equal(decide("read", { profile, access: "deny" }).do, "refuse");
    for (const kind of ["send", "publish", "network"]) assert.notEqual(decide(`ask:${kind}`, { profile, access: "write", canChange: true }).do, "run", `${profile} ${kind}`);
  }
  assert.equal(decide("write", { profile: "look", access: "write" }).do, "refuse");
  assert.equal(decide("write", { profile: "admin", access: "write" }).do, "refuse", "an unknown profile is the lowest");
  assert.equal(decide("ask:export", { profile: "work", access: "write" }).do, "ask");
  assert.equal(decide("ask:export", { profile: "docs", access: "write" }).do, "run");
  assert.equal(decide("ask:export", { profile: "docs", access: "read" }).do, "ask");
});

test("profiles: default, end, look, blocked, damaged records", () => {
  const now = 1_000_000;
  let c = withDocScope({}, "a", "d1", "write", { title: "D", now });
  assert.equal(profileOf(c, "a", now).id, "work");
  assert.equal(profileOf(c, "stranger", now).id, "work");
  c = withProfile(c, "a", "free", { until: now + 1000, now });
  assert.equal(profileOf(c, "a", now).id, "free");
  assert.equal(profileOf(c, "a", now + 1000).id, "work", "ends by itself");
  assert.ok(profileOf(withProfile(c, "a", "docs", { until: Number.MAX_SAFE_INTEGER, now }), "a", now).until <= now + MAX_ELEVATED_MS);
  assert.ok(profileOf(withProfile(c, "a", "docs", { now }), "a", now).until > now, "always has an end");
  const look = withProfile(c, "a", "look", { now });
  assert.equal(docScope(look, "a", "d1"), "read");
  assert.equal(maxScope(look, "a"), "read");
  assert.equal(docScope(withProfile(look, "a", "work", { now }), "a", "d1"), "write", "the grant itself stays");
  assert.equal(profileOf(withBlocked(c, "a", true), "a", now).id, "look");
  assert.equal(normalizeClients(withPaused(c, "a", true)).a.paused, true);
  assert.throws(() => withProfile(c, "a", "root"));
  assert.throws(() => withProfile(c, "a", "constructor"));
  const bad = normalizeClients({ a: { at: 1, profile: "free", docs: {} }, b: { at: 1, profile: "toString", docs: {} } });
  assert.equal(bad.a.profile, undefined, "an elevated profile without an end does not count");
  assert.equal(bad.b.profile, undefined);
});

test("approvals: one answer, one call; no is remembered; yes expires", async () => {
  let now = 0;
  const asked = [];
  let answer = true;
  const a = createApprovals({ now: () => now, ask: async (q) => (asked.push(q), answer) });
  const q = { tool: "office_export", doc: { id: "d" }, input: { format: "pdf" } };
  const first = a.approve("x", q);
  assert.equal(await first.answer, true);
  assert.equal(first.take(), true);
  assert.equal(first.take(), false, "used up");
  await a.approve("x", q).answer;
  assert.equal(asked.length, 2, "the next call asks again");
  a.approve("x", { ...q, input: { format: "docx" } });
  await a.approve("y", q).answer;
  assert.equal(asked.length, 4, "other input and other clients ask for themselves");
  now += 6 * 60 * 1000;
  await a.approve("x", q).answer;
  assert.equal(asked.length, 5, "an old yes does not count");
  answer = false;
  await a.approve("x", { ...q, tool: "git_push" }).answer;
  const n = asked.length;
  assert.equal(await a.approve("x", { ...q, tool: "git_push", input: { other: 1 } }).answer, false);
  assert.equal(asked.length, n, "a no is not asked again");
  now += 11 * 60 * 1000;
  await a.approve("x", { ...q, tool: "git_push" }).answer;
  assert.equal(asked.length, n + 1);
});

test("approvals: prompts of one client come one after the other, and only a few wait", async () => {
  const open = [];
  const a = createApprovals({ ask: () => new Promise((r) => open.push(r)) });
  const all = Array.from({ length: 8 }, (_, i) => a.approve("x", { tool: `t${i}` }));
  await new Promise((r) => setImmediate(r));
  assert.equal(open.length, 1);
  assert.equal(await all[7].answer, false);
  open[0](true);
  assert.equal(await all[0].answer, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(open.length, 2);
});

test("no tool has an input of its own with the names the server uses", () => {
  for (const t of tools) for (const k of ["document", "version"]) assert.ok(classOf(t) === "never" || !(k in t.inputSchema.properties), `${t.name}: ${k}`);
});
