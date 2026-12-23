// The page's side of the desktop app's process host, with a stand-in for the native commands.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { findFileLinks, pickShell, needsPasteQuestion } from "../../app/src/ui/code/terminal-model.js";
import { splitMessage, startProgram, programsAvailable } from "../../app/src/platform/programs.js";
import { terminalTools } from "../../app/src/vibe/tools/terminal.js";
import { vibeStore } from "../../app/src/vibe/store.js";
import { evaluateSecurity } from "../../app/src/core/security.js";

/** Installs a fake desktop app; `commands` maps names to functions of (args). Returns the calls. */
function desktop(t, commands) {
  const calls = [];
  const before = globalThis.window;
  class Channel {}
  globalThis.window = { __TAURI__: { core: { Channel, invoke: async (name, args) => {
    calls.push([name, args]);
    if (!commands[name]) throw new Error(`unexpected ${name}`);
    return commands[name](args);
  } } } };
  t.after(() => (globalThis.window = before));
  return calls;
}
const bytes = (stream, ...b) => new Uint8Array([stream, ...b]).buffer;

test("messages carry the stream in the first byte", () => {
  assert.deepEqual(splitMessage(bytes(1, 65)), { stream: "stderr", bytes: new Uint8Array([65]) });
  assert.deepEqual(splitMessage({ kind: "exit" }), { event: { kind: "exit" } });
});

test("a character split between two messages is put together", async (t) => {
  desktop(t, { x: ({ channel }) => {
    setTimeout(() => {
      channel.onmessage(bytes(0, 0xc3));
      channel.onmessage(bytes(1, 33));
      channel.onmessage(bytes(0, 0xa4));
      channel.onmessage({ kind: "port", port: 5173, exposed: false, open: true });
      channel.onmessage({ kind: "exit", code: 3, reason: "ended" });
    });
    return 7;
  } });
  const got = [];
  const run = await startProgram("x", {}, { onData: (s, text) => got.push([s, text]), onPort: (p) => got.push(p) });
  assert.equal(run.id, 7);
  assert.deepEqual(await run.done, { code: 3, reason: "ended" });
  assert.deepEqual(got, [["stderr", "!"], ["stdout", "ä"], { port: 5173, exposed: false, open: true }]);
});

test("the browser starts nothing", async () => {
  assert.equal(programsAvailable(), false);
  await assert.rejects(startProgram("proc_run", {}), /desktop app/);
});

function assistant(t, { ask = true, trusted = true, agree = true } = {}) {
  const old = vibeStore.settings.terminal;
  vibeStore.settings.terminal = { enabled: true };
  t.after(() => (vibeStore.settings.terminal = old));
  let n = 0;
  const calls = desktop(t, {
    workspace_find: () => ({ id: "w1", path: "C:/site", trusted }),
    proc_policy: () => ({ policy: { trust: true } }),
    workspace_trust: () => agree,
    proc_describe: (a) => ({ ticket: `t${++n}`, ask, remember: false, command: a.argv.join(" "), folder: a.cwd, scripts: ["package.json"] }),
    proc_run_described: ({ channel }) => (setTimeout(() => (channel.onmessage(bytes(0, 111, 107)), channel.onmessage({ kind: "exit", code: 0, reason: "ended" }))), 1),
  });
  const [tool] = terminalTools({ openedFolders: new Set(["C:/site"]) });
  return { tool, calls, names: () => calls.map((c) => c[0]) };
}

test("run_command starts exactly what was described and approved, once", async (t) => {
  const { tool, calls } = assistant(t);
  const input = { argv: ["npm", "test"] };
  const reason = await tool.needsApproval(input);
  assert.match(reason, /npm test\nin C:\/site\nIt runs what package\.json says/);
  const r = await tool.run(input, {});
  assert.deepEqual([r.exitCode, r.stdout, r.timedOut], [0, "ok", false]);
  const start = calls.find((c) => c[0] === "proc_run_described")[1];
  assert.deepEqual([start.ticket, start.approved], ["t1", true]);
  assert.ok(!("argv" in start), "the command itself is not sent again");
  // without a new question the desktop app is told that nobody agreed
  await tool.run(input, {});
  const second = calls.filter((c) => c[0] === "proc_run_described")[1][1];
  assert.deepEqual([second.ticket, second.approved], ["t2", false]);
});

test("run_command needs no question when the person's settings say so", async (t) => {
  const { tool } = assistant(t, { ask: false });
  assert.equal(await tool.needsApproval({ argv: ["npm", "test"] }), false);
});

test("a folder the person does not trust is asked for once and nothing runs", async (t) => {
  const { tool, names } = assistant(t, { trusted: false, agree: false });
  await assert.rejects(tool.needsApproval({ argv: ["npm", "test"] }), /did not allow/);
  await assert.rejects(tool.needsApproval({ argv: ["npm", "test"] }), /Do not ask again/);
  assert.equal(names().filter((n) => n === "workspace_trust").length, 1);
  assert.ok(!names().includes("proc_describe"));
});

test("run_command stays inside the opened folders", async (t) => {
  const { tool, names } = assistant(t);
  await assert.rejects(tool.needsApproval({ argv: ["npm", "test"], cwd: "../other" }), /outside/);
  await assert.rejects(tool.needsApproval({ argv: ["bash", "-c", "x"] }), /never allowed/);
  assert.deepEqual(names(), []);
});

test("file references in program output", () => {
  const at = (s) => findFileLinks(s).map((l) => [l.path, l.line, l.col]);
  assert.deepEqual(at("  at run (src/a.js:12:3)"), [["src/a.js", 12, 3]]);
  assert.deepEqual(at("src\\b.ts(4,9): error TS1"), [["src/b.ts", 4, 9]]);
  assert.deepEqual(at("C:/site/x.css:7 bad"), [["C:/site/x.css", 7, 1]]);
  assert.deepEqual(at("http://localhost:5173/ and 12:30 and v1.2.3"), []);
  const [l] = findFileLinks("see a.js:1:2 now");
  assert.equal("see a.js:1:2 now".substr(l.index, l.length), "a.js:1:2");
});

test("shell choice and the question before pasting", () => {
  const shells = [{ id: "pwsh" }, { id: "cmd" }];
  assert.equal(pickShell(shells, "cmd").id, "cmd");
  assert.equal(pickShell(shells, "gone").id, "pwsh");
  assert.equal(pickShell([], "x"), null);
  assert.ok(needsPasteQuestion("a\nb", false) && needsPasteQuestion("a\n", false));
  assert.ok(!needsPasteQuestion("a", false) && !needsPasteQuestion("a\nb", true));
});

test("the security check reports loosened protection", () => {
  const of = (programs) => evaluateSecurity({ programs }).find((c) => c.id === "programs");
  assert.equal(of(null), undefined);
  assert.equal(of({ trust: true, approval: "always", filterEnv: true, loopback: true, log: true }).level, "ok");
  const loose = of({ trust: false, approval: "never", filterEnv: false, loopback: false, log: false });
  assert.equal(loose.level, "warn");
  assert.match(loose.detail, /without asking.*environment.*network/);
});

const repo = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("the native commands are declared, registered and granted to the app's own windows only", () => {
  const names = (text) => new Set(text.match(/\b(?:proc|workspace)_[a-z_]+\b/g));
  // reading and writing files of a folder has its own capability (tests/packaging/commands.test.js)
  const fileCommands = JSON.parse(repo("src-tauri/capabilities/project-files.json"));
  const files = fileCommands.permissions.map((p) => p.replace(/^allow-/, "").replaceAll("-", "_"));
  assert.deepEqual(fileCommands.windows, ["main", "popout-*"]);
  assert.ok(!files.some((c) => /trust|policy|open|^proc/.test(c.replace("linked_open", ""))), "no program and no trust there");
  const declared = [...names(repo("src-tauri/build.rs"))].filter((c) => !files.includes(c)).sort();
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(repo("src-tauri/src/lib.rs"))[1];
  const registered = [...handler.matchAll(/(?:proc_cmds|workspace)::(\w+)/g)].map((m) => m[1]).sort();
  const capability = JSON.parse(repo("src-tauri/capabilities/programs.json"));
  const granted = capability.permissions.map((p) => p.replace(/^allow-/, "").replaceAll("-", "_")).sort();
  assert.deepEqual(registered, declared);
  assert.deepEqual(granted, declared);
  assert.deepEqual(capability.windows, ["main", "popout-*"]);
  for (const f of readdirSync(new URL("../../src-tauri/capabilities/", import.meta.url))) {
    if (f !== "programs.json" && f !== "project-files.json") assert.doesNotMatch(repo(`src-tauri/capabilities/${f}`), /allow-(proc|workspace)-/, f);
  }
  const deny = JSON.parse(repo("src-tauri/capabilities/default.json")).permissions.find((p) => p.identifier === "fs:scope").deny.map((d) => d.path);
  assert.ok(deny.includes("$APPLOCALDATA/native") && deny.includes("$APPLOCALDATA/native/**"));
});

test("the assistant's code has no way to the settings, the log or a terminal", () => {
  const files = ["app/src/ai", "app/src/vibe"].flatMap((d) => readdirSync(new URL(`../../${d}/`, import.meta.url), { recursive: true }).map((f) => `${d}/${String(f).replaceAll("\\", "/")}`)).filter((f) => f.endsWith(".js"));
  assert.ok(files.length > 20);
  for (const f of files) assert.doesNotMatch(repo(f), /proc_policy_set|savePolicy|proc_write|proc_terminal|proc_log|proc_approvals_clear|workspace_untrust/, f);
});
