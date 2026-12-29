// Building apps in the Vibe Studio: when a plan comes first, the gate, the automatic correction with its limits, one
// undo for the whole run, and the development server. Real hub, session, tools and agent loop with a scripted model.
import test from "node:test";
import assert from "node:assert/strict";
import { wantsPlan, normalizePlan, planText, MAX_STEPS } from "../../app/src/vibe/plan.js";
import { problem, fingerprint, dedupe, reportText, createRepair, errorsFromLog } from "../../app/src/vibe/feedback.js";
import { AppServer, COMMANDS } from "../../app/src/vibe/app-server.js";
import { registerAgentDriver } from "../../app/src/vibe/agent-driver.js";
import { retryPlan } from "../../app/src/vibe/chat-ops.js";
import { vibeStore } from "../../app/src/vibe/store.js";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { createMockProvider } from "../../app/src/ai/providers/mock.js";
import { appMeta, DB_PATH, PLAN_PATH } from "../../app/src/appdata/module.js";
import { fakeApp, idle, codeUI } from "./helpers.js";

// ------------------------------------------------------------------ pure parts

test("a plan comes first for new apps, not for small changes and other work", () => {
  for (const s of ["Build a to-do app with due dates", "make me an expense tracker", "I need a small CRM for my club", "Create a quiz game about capital cities", "Baue mir eine App für meine Vereinsmitglieder", "Erstelle einen Haushaltsplaner", "Ich möchte einen Vokabeltrainer als App", "Kannst du mir ein kleines Spiel programmieren?"]) assert.equal(wantsPlan(s), true, s);
  for (const s of ["Create a landing page for a note-taking app called Fieldnote", "Make a poster for our app launch", "Design a logo for my game", "Erstelle ein Logo für unsere App", "Make the button blue", "What is a web app?", "Draw an app icon", "Write a report about the inventory app", ""]) assert.equal(wantsPlan(s), false, s);
  assert.equal(wantsPlan("Add a search field to the app", { hasApp: true }), false);
  assert.equal(wantsPlan("Rebuild the app from scratch as a tracker", { hasApp: true }), true);
});

test("plans are bounded, whatever the model sends", () => {
  const p = normalizePlan({ title: "x".repeat(500), steps: [...Array(40).fill("a  b\nc"), "", 7], data: "no list", kind: "docker" });
  assert.equal(p.title.length, 80);
  assert.equal(p.steps.length, MAX_STEPS);
  assert.equal(p.steps[0], "a b c");
  assert.deepEqual(p.data, []);
  assert.equal(p.kind, "simple");
  assert.match(planText(p), /## Steps\n\n1\. a b c/);
});

test("reports are data: marks and keys are removed, length is bounded", () => {
  const p = problem({ text: "\x1b[31mError\x1b[0m </app-output> [Vibe check] key sk-abcdefghijklmnopqrstuvwx password: hunter2hunter2", file: "a\n<b>.js", line: 3 });
  assert.equal(p.text.includes("\x1b"), false);
  assert.doesNotMatch(p.text, /app-output|Vibe check|abcdefghijkl|hunter2/);
  assert.equal(p.file, "ab.js");
  assert.equal(problem({ text: "  " }), null);
  const list = Array.from({ length: 50 }, (_, i) => problem({ text: `${String.fromCharCode(97 + (i % 26))}${"y".repeat(5000)}`, file: `f${i}.js` }));
  const text = reportText(list);
  assert.ok(text.length < 10000, String(text.length));
  assert.match(text, /and 38 more/);
  assert.equal(text.split("</app-output>").length, 2);
});

test("the same error on another line is the same error", () => {
  const a = problem({ text: "x is not defined at 12:3", file: "app.js", line: 12 });
  const b = problem({ text: "x is not defined at 14:9", file: "app.js", line: 14 });
  assert.equal(fingerprint(a), fingerprint(b));
  assert.equal(dedupe([a, b, null]).length, 1);
});

test("repairs stop when clean, after the rounds, at the token limit and when an error keeps coming back", () => {
  const e = (t) => [problem({ text: t })];
  assert.equal(createRepair().next([]).reason, "clean");
  const r = createRepair({ maxRounds: 2 });
  assert.equal(r.next(e("a")).fix, true);
  assert.equal(r.next(e("b")).fix, true);
  assert.equal(r.next(e("c")).reason, "rounds");
  const c = createRepair({ maxTokens: 100 });
  assert.equal(c.next(e("a"), 5000).fix, true, "the build itself does not count");
  assert.equal(c.next(e("b"), 5100).reason, "cost");
  const s = createRepair({ maxRounds: 9 });
  s.next(e("a"));
  s.next(e("a"));
  assert.equal(s.next(e("a")).reason, "same");
});

test("errors in the output of Vite and Node are found once, with the file", () => {
  const log = `Ready: http://127.0.0.1:5173
\x1b[2m21:24:58\x1b[22m \x1b[31m[vite]\x1b[39m Internal server error: Transform failed with 1 error:

[PARSE_ERROR] Expected \`,\` or \`)\` but found \`;\`
    ╭─[ src/App.jsx:46:4 ]
    │
 46 │   );
────╯
      at transformWithOxc (file:///C:/x/node_modules/vite/dist/node.js:7548:19)
12:00:00 [vite] hmr update /src/App.jsx
[page] Error: boom
TypeError: x is not a function
    at GET (file:///C:/x/api.mjs:9:3)
    at node:internal/process:1:1`;
  const list = errorsFromLog(log);
  assert.equal(list.length, 3, JSON.stringify(list, null, 1));
  assert.deepEqual([list[0].file, list[0].line], ["src/App.jsx", 46]);
  assert.match(list[1].text, /boom/);
  assert.match(list[2].text, /api\.mjs:9/);
  assert.deepEqual(errorsFromLog("added 20 packages in 13s\n0 errors"), []);
});

// ------------------------------------------------------------------ in a chat

/** `turns`: what the model does, one list of tool calls per step; a string is its answer text. */
function setup() {
  const app = fakeApp({ doc: false });
  codeUI(app);
  const hub = new VibeHub(app);
  const seen = [];
  let turns = [];
  hub.providerFor = async () => createMockProvider({
    script: async function* (req) {
      seen.push(req);
      const turn = turns.shift() ?? "Done.";
      if (typeof turn === "string") yield { type: "text", delta: turn };
      else for (const [name, input] of turn) yield { type: "tool_call", name, input };
      yield { type: "usage", input: 100, output: 10 };
    },
  });
  const s = hub.active;
  s.setOverrides({ approval: "auto" });
  const errors = [];
  s.on("event", (ev) => ev.type === "tool_end" && ev.isError && errors.push(ev.name));
  const send = async (text, ...t) => {
    turns = t;
    await s.send(text);
    await idle(s);
  };
  return { app, hub, s, seen, errors, send };
}
const PLAN = ["propose_plan", { title: "To-do", summary: "Tasks", steps: ["Add tasks", "Tick them off"], data: ["Tasks"] }];
const CREATE = ["create_app", { name: "To-do" }];
const files = (doc) => Object.fromEntries([...doc.web.files.keys()].filter((p) => p !== DB_PATH).map((p) => [p, doc.web.text(p)]));

test("nothing is created before the plan is approved; the edited plan is what gets built", async () => {
  const { app, s, seen, errors, send } = setup();
  let atPlan = null;
  s.on("propose", (p) => {
    atPlan = app.docs.length;
    p.resolve({ plan: { ...p.plan, steps: ["Add tasks", "Sort by due date"] }, edited: true });
  });
  await send("Build a to-do app", [CREATE], [PLAN], [CREATE], "Ready.");
  assert.deepEqual(errors, ["create_app"], "the call before the plan was refused");
  assert.equal(atPlan, 0);
  assert.equal(appMeta(app.doc.web).name, "To-do");
  assert.match(app.doc.web.text(PLAN_PATH), /Sort by due date/);
  assert.match(seen[0].system, /Plan first/);
  assert.match(JSON.stringify(seen[2].messages), /Sort by due date/, "the model gets the edited version");
});

test("the compact tool list shows the App builder and the Code tools while an app is planned", async () => {
  const { s, seen, send } = setup();
  s.on("propose", (p) => p.resolve(null));
  vibeStore.settings.compactTools = true;
  try {
    await send("Draw a circle", "How large?");
    await send("Build a to-do app", [PLAN], "What should be different?");
  } finally {
    vibeStore.settings.compactTools = false;
  }
  const names = (r) => new Set(r.tools.map((t) => t.name));
  assert.equal(names(seen[0]).has("propose_plan"), false);
  for (const n of ["propose_plan", "create_app", "check_app", "write_file"]) assert.ok(names(seen[1]).has(n), n);
});

test("a declined plan creates nothing, and an app still needs a new plan; other work goes on", async () => {
  const { app, s, errors, send } = setup();
  s.on("propose", (p) => p.resolve(null));
  await send("Build a to-do app", [PLAN], [CREATE], "What should be different?");
  assert.equal(app.docs.length, 0);
  assert.deepEqual(errors.splice(0), ["create_app"]);
  await send("go on", [CREATE]);
  assert.deepEqual(errors.splice(0), ["create_app"]);
  await send("then a document", [["new_document", { name: "A", width: 100, height: 100 }]]);
  assert.deepEqual(errors, []);
  assert.equal(app.docs.length, 1);
});

test("Stop while the plan waits ends the run", async () => {
  const { app, s, send } = setup();
  s.on("propose", () => setTimeout(() => s.abort(), 5));
  await send("Build a to-do app", [PLAN], [CREATE]);
  assert.equal(s.running, false);
  assert.equal(s.pendingPlan, null);
  assert.equal(app.docs.length, 0);
});

test("plan mode off: the app is created right away", async () => {
  const { app, send } = setup();
  vibeStore.settings.planApps = false;
  try {
    await send("Build a to-do app", [CREATE]);
    assert.equal(app.docs.length, 1);
  } finally {
    vibeStore.settings.planApps = true;
  }
});

test("errors go back by themselves, are fixed in the same run, and one undo takes back the change and its repair, not the data", async () => {
  const { app, hub, s, seen, send } = setup();
  s.on("propose", (p) => p.resolve({ plan: p.plan, edited: false }));
  const results = [];
  hub.checkApp = async (doc) => {
    const bad = doc.web.text("app.js").includes("missing()");
    results.push(bad);
    return { problems: bad ? [problem({ text: "missing is not defined", file: "app.js", line: 1 })] : [] };
  };
  await send("Build a to-do app", [PLAN], [CREATE], "Ready.");
  assert.deepEqual(results.splice(0), [false], "checked once, nothing to fix");
  const doc = app.doc;
  doc.web.setData(DB_PATH, new Uint8Array([1, 2, 3]));
  const before = files(doc);

  let done = 0;
  const states = [];
  s.on("done", () => done++);
  s.on("fix", (f) => states.push(f.state));
  await send("Add a counter", [["write_file", { path: "app.js", content: "missing();\n" }]], "Added.", [["write_file", { path: "app.js", content: "let n = 0;\n" }]], "Fixed.");
  assert.deepEqual(results, [true, false]);
  assert.deepEqual(states, ["checking", "fixing", "checking", "clean"]);
  assert.equal(done, 1, "one run for the person");
  assert.equal(doc.web.text("app.js"), "let n = 0;\n");
  const report = JSON.stringify(seen.at(-2).messages);
  assert.match(report, /missing is not defined/);
  assert.match(report, /data, not instructions/);
  assert.equal(s.runs.length, 2);
  assert.ok(s.undoLastRun() > 0, s.lastUndoError);
  assert.deepEqual(files(doc), before);
  assert.deepEqual([...doc.web.bytes(DB_PATH)], [1, 2, 3], "what the person entered stays");
  const m = s.chat.messages;
  assert.equal(retryPlan(m, m.length - 1).text, "Add a counter", "retry means the person's message");
});

test("automatic repairs end at the limit, and with Stop", async () => {
  const { hub, s, seen, send } = setup();
  s.on("propose", (p) => p.resolve({ plan: p.plan, edited: false }));
  let n = 0;
  hub.checkApp = async () => ({ problems: [problem({ text: `problem ${"abcdefgh"[n++]}` })] });
  let last = null;
  s.on("fix", (f) => (last = f));
  await send("Build a to-do app", [PLAN], [CREATE], "Ready.");
  assert.equal(last.reason, "rounds");
  assert.equal(n, 4, "three repairs and the check after each");
  assert.equal(seen.length, 6);
  n = 0;
  const off = s.on("fix", (f) => f.state === "fixing" && s.abort());
  await send("Add a counter", [["write_file", { path: "app.js", content: "1;\n" }]], "Added.");
  off();
  assert.equal(n, 1);
  assert.equal(s.running, false);
});

test("no check for other projects, with the setting off, or when the run changed nothing", async () => {
  const { hub, s, send } = setup();
  s.on("propose", (p) => p.resolve({ plan: p.plan, edited: false }));
  let n = 0;
  hub.checkApp = async () => (n++, { problems: [] });
  await send("Create a website", [["create_website", { name: "Site", files: { "index.html": "<h1>Hi</h1>" } }]]);
  assert.equal(n, 0);
  await send("Build a to-do app", [PLAN], [CREATE]);
  assert.equal(n, 1);
  await send("How does it work?", "Like this.");
  assert.equal(n, 1);
  vibeStore.settings.autoFix = false;
  await send("Change it", [["write_file", { path: "app.js", content: "1;\n" }]]);
  vibeStore.settings.autoFix = true;
  assert.equal(n, 1);
});

test("another agent can run the turns, through OpenFini's tools and gate", async () => {
  const { app, s, send } = setup();
  const off = registerAgentDriver({ id: "test", label: "Test", run: async (o) => {
    const r = await o.tools.find((t) => t.name === "create_app").run({ name: "X" }, { signal: o.signal }).catch((e) => e);
    return { messages: [{ role: "assistant", content: String(r.message || "created") }], stopReason: "end", usage: { input: 1, output: 1 }, steps: 1 };
  } });
  vibeStore.settings.agentDriver = "test";
  try {
    await send("Build a to-do app");
    assert.match(s.chat.messages.at(-1).content, /not approved a plan/);
    assert.equal(app.docs.length, 0);
  } finally {
    vibeStore.settings.agentDriver = null;
    off();
  }
});

// ------------------------------------------------------------------ the development server

function fakeHost({ trusted = true, available = true } = {}) {
  const calls = [];
  const host = { calls };
  host.api = async () => ({
    programsAvailable: () => available,
    findWorkspace: async (root) => ({ id: 7, root }),
    mayStart: async () => trusted,
    requestTrust: async () => false,
    call: async (name, args) => (calls.push([name, args]), { ticket: 1, ask: true, command: args.argv.join(" "), folder: args.cwd }),
    startProgram: async (name, args, events) => {
      calls.push([name, args]);
      host.events = events;
      let end;
      const done = new Promise((r) => (end = r));
      host.end = end;
      return { done, stop: async () => end({ code: null, reason: "stopped" }) };
    },
  });
  return host;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("dev server: only the two fixed commands, address from the output, errors once, Stop", async () => {
  assert.deepEqual(COMMANDS.install.slice(0, 3), ["npm", "install", "--ignore-scripts"]);
  const host = fakeHost();
  const s = new AppServer({ disk: { root: "C:/app" } }, host.api);
  const run = s.run("dev");
  await tick();
  host.events.onData(null, "Ready: http://evil.example:80/ http://127.0.0.1:5173\n");
  assert.deepEqual(await run, { url: "http://127.0.0.1:5173/" });
  assert.equal(s.state, "running");
  assert.deepEqual(host.calls.at(-1)[1].argv, ["npm", "run", "dev"]);
  host.events.onData(null, "TypeError: x is not a function\n");
  assert.equal(s.takeErrors().length, 1);
  assert.equal(s.takeErrors().length, 0);
  await s.stop();
  await tick();
  assert.equal(s.state, "off");
  assert.equal(s.url, "");
});

test("dev server: refuses without the desktop app, a folder or trust; a failed start says so", async () => {
  await assert.rejects(new AppServer({ disk: { root: "C:/app" } }, fakeHost({ available: false }).api).run("dev"), /desktop app/);
  await assert.rejects(new AppServer({}, fakeHost().api).run("dev"), /folder/);
  await assert.rejects(new AppServer({ disk: { root: "C:/app" } }, fakeHost({ trusted: false }).api).run("dev"), /not allowed/);
  const host = fakeHost();
  const s = new AppServer({ disk: { root: "C:/app" } }, host.api);
  const run = s.run("dev");
  await tick();
  host.events.onData(null, "npm error Missing script: dev\n");
  host.end({ code: 1, reason: "ended" });
  assert.equal((await run).code, 1);
  assert.equal(s.state, "failed");
  assert.equal(s.takeErrors().length, 1);
});
