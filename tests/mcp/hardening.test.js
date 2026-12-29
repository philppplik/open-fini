// Ways around the rules for external agents that a review of PR #241 found (docs/security.md, ADR 0045). Each stays closed.
import test from "node:test";
import assert from "node:assert/strict";
import { createApprovals } from "../../app/src/engine/mcp/approvals.js";
import { fieldsOf, plain } from "../../app/src/engine/mcp/protocol.js";
import { Doc } from "../../app/src/core/doc.js";
import { WebProject } from "../../app/src/core/web.js";
import { PATH_INPUTS, programFile, secretFile } from "../../app/src/engine/mcp/files.js";
import { REAL_APP } from "../../app/src/core/real-app.js";
import { internetBlocked } from "../../app/src/core/security.js";
import { previewFrame, previewSource } from "../../app/src/ui/code/preview-frame.js";
import { WriteLock } from "../../app/src/vibe/locks.js";
import { RECT, asking, client, codeUI, host, ids, onDisk, personEdits, setup } from "./harness.js";
import { QUIET_MS, askPerson, guardInput } from "../../app/src/mcp/prompt.js";

test.after(() => host.stopMcp({ prefs: {} }, { keepPref: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ the questions to the person

test("a question takes no key or click in its first moment, no held key, and no click beside it", () => {
  let clock = 0;
  const box = new EventTarget();
  const guard = guardInput(box, { now: () => clock });
  const heard = [];
  for (const type of ["click", "keydown", "sl-request-close"]) box.addEventListener(type, () => heard.push(type));
  const fire = (type, more = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), more);
    box.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(fire("click"), true, "before it is on screen");
  clock = 100;
  guard.shown();
  clock += QUIET_MS - 1;
  assert.equal(fire("click"), true);
  assert.equal(fire("keydown", { key: "Enter" }), true);
  assert.deepEqual(heard, []);
  clock += 1;
  assert.equal(fire("keydown", { key: "Enter", repeat: true }), true, "a key that is held down");
  assert.equal(fire("sl-request-close", { detail: { source: "overlay" } }), true);
  assert.equal(fire("keydown", { key: "Enter" }), false);
  assert.equal(fire("click"), false);
  assert.deepEqual(heard, ["keydown", "click"]);
});

test("a question that nobody waits for any more is not shown", async () => {
  assert.equal(await askPerson({ still: () => false, title: "x", lines: [] }), null); // would need a document to be shown
});

test("Forget drops the questions that wait, and their answers", async () => {
  const shown = [];
  let answer;
  const a = createApprovals({ ask: async (q) => (shown.push(q.tool), q.still() ? new Promise((r) => (answer = r)) : false) });
  const first = a.approve("x", { tool: "one", input: {} });
  const second = a.approve("x", { tool: "two", input: {} });
  await wait(1);
  a.clear("x");
  answer(true);
  assert.equal(await first.answer, false, "an answer after Forget counts for nothing");
  assert.equal(await second.answer, false);
  assert.deepEqual(shown, ["one"]);
  assert.deepEqual(a.waiting(), []);
});

test("text of an agent cannot disguise itself", () => {
  assert.equal(plain("a\u202egpj.exe\u2028b\u0000c\u200bd\n\ne"), "a gpj.exe b c d e");
  assert.equal(plain("x".repeat(500)).length, 80);
});

test("every field of a call is listed, the destination first, each shortened by itself", () => {
  const f = fieldsOf({ page: "x".repeat(500), kind: "script", url: `https://good.example@evil.example/${"y".repeat(400)}` });
  assert.deepEqual(f.map((x) => x.name), ["host", "url", "page", "kind"]);
  assert.equal(f[0].value, "evil.example");
  assert.equal(f[2].more, 300);
  assert.ok(f.every((x) => x.value.length <= 200));
});

test("the question names the real destination, and holds only for the document as it was", async () => {
  const { app, web, A } = await setup("ask1");
  app.setStudio = () => {};
  app.activateDoc(web);
  app.codeUI = { built: true, doc: web, web: web.web, page: "index.html" };
  const { gitServiceFor } = await import("../../app/src/ui/code/git-service.js");
  const git = gitServiceFor(app, web.web);
  await git.ready();
  await git.init({ branch: "main" });
  git.repo.setRemote("origin", "https://user:secret@git.example/me/site.git");
  const docs = () => [web, A].map((d) => ({ id: d.id, title: `${d.name}\u202e`, access: "write", writable: true, active: d === app.doc }));
  let during = () => {};
  const x = await asking(app, docs, () => (during(), true));
  await x.run("git_push");
  assert.match(x.asked[0].asks, /Push the branch “main” to https:\/\/git\.example\/me\/site\.git/);
  assert.doesNotMatch(x.asked[0].asks, /secret/);
  assert.equal(x.asked[0].doc.title, "Web");
  // somebody changes the destination, or the document, while the question is open
  during = () => git.repo.setRemote("origin", "https://evil.example/x.git");
  assert.equal((await x.run("git_push")).code, "conflict");
  during = () => personEdits(A);
  assert.equal((await x.run("export_document", { format: "svg" }, { document: A.id })).code, "conflict");
  assert.equal(x.asked.length, 3);
});

// ------------------------------------------------------------------ what lives on after a call

test("services made during a call belong to the app, not to the agent's view of it", async () => {
  const { app, A, B, web } = await setup("view", { A: "write", Web: "write" });
  const c = await client("view");
  assert.ok((await c.call("run_read_tool", { tool: "list_comments", document: A.id })).ok);
  app.activateDoc(B);
  const { getComments } = await import("../../app/src/ui/collab/comments-host.js");
  assert.equal(getComments(app).app, app);
  const inCode = codeUI(app, web);
  await c.run("git_status");
  await c.call("run_read_tool", { tool: "list_publish_targets" });
  await c.call("run_read_tool", { tool: "git_status" });
  inCode();
  const [G, P, S, L] = await Promise.all(["ui/code/git-service.js", "ui/code/publish-service.js", "assets/sources.js", "proto/code-link.js"].map((p) => import(`../../app/src/${p}`)));
  assert.equal(G.gitServiceFor(app, web.web).app, app);
  // the factories themselves, with a view
  const view = new Proxy(app, { get: (t, k) => (k === REAL_APP ? t : k === "docs" ? [] : t[k]), set: () => assert.fail("a factory wrote to the view") });
  const other = new WebProject();
  assert.equal(G.gitServiceFor(view, other).app, app);
  assert.equal(P.publishServiceFor(view, other).app, app);
  assert.equal(S.assetSources(view), app.assetSources);
  assert.equal(typeof L.linkFor, "function");
});

test("a tool cannot write to the app", async () => {
  const { app, A } = await setup("set", { A: "write" });
  const { createRunner } = await import("../../app/src/mcp/runner.js");
  const r = createRunner({ app, documents: () => [{ id: A.id, access: "write", writable: true }] });
  let view = null;
  Object.defineProperty(app, "page", { get() { return (view = this).doc.pages[0]; } });
  await r.suite.run({ client: { name: "x" } }, A.id, "add_text", { text: "x", x: 1, y: 1 });
  assert.ok(view && view !== app);
  assert.throws(() => (view.sessionKey = 1), /cannot set/);
  assert.throws(() => (view.prefs = {}), /settings/);
  view.clip = { mine: true };
  assert.equal(view.clip.mine, true);
  assert.equal(app.clip, undefined, "the person's clipboard stays");
});

// ------------------------------------------------------------------ websites

test("a website that an agent changed has no internet in its preview until the person allows it", async () => {
  const { app, web } = await setup("net", { Web: "write" });
  codeUI(app, web);
  const c = await client("net");
  const shown = () => previewFrame(app, web, "<p>x</p>", { sandbox: "allow-scripts allow-popups" });
  assert.equal(shown().sandbox, "allow-scripts allow-popups");
  await c.call("run_read_tool", { tool: "read_file", input: { path: "index.html" } });
  assert.ok((await c.run("edit_file", { path: "index.html", oldText: "nothing like this", newText: "" })).ok === false);
  assert.equal(internetBlocked(web), false, "nothing changed");
  let during = null;
  web.web.on("text", () => (during = internetBlocked(web)));
  assert.ok((await c.run("edit_file", { path: "index.html", oldText: "x", newText: "y" })).ok);
  assert.equal(during, true, "before the preview hears of the change");
  const page = shown();
  assert.equal(page.sandbox, "allow-scripts allow-forms");
  assert.match(page.srcdoc, /frame-src 'none'/);
  assert.match(page.srcdoc, /connect-src 'none'/);
  assert.match(page.srcdoc, /srcdoc="&lt;meta|srcdoc="<meta http-equiv/);
  // it is saved with the project, and the person's answer is not
  web.web.internetOk = true;
  assert.equal(shown().sandbox, "allow-scripts allow-popups");
  assert.equal(web.web.settings.agentChanged, true);
});

// ------------------------------------------------------------------ permissions taken back

test("Pause, Revoke and Look only stop a change that waits for its turn", async () => {
  const stops = {
    pause: (app) => host.setClientPaused(app, ids.stop, true),
    revoke: (app, A) => host.setDocScope(app, ids.stop, A.id, "deny"),
    forgetGrant: (app, A) => host.setDocScope(app, ids.stop, A.id, null),
    read: (app, A) => host.setDocScope(app, ids.stop, A.id, "read"),
    look: (app) => host.setProfile(app, ids.stop, "look"),
  };
  for (const [what, stop] of Object.entries(stops)) {
    const { app, A } = await setup("stop", { A: "write" });
    await host.setProfile(app, ids.stop, "work");
    await host.setClientPaused(app, ids.stop, false);
    const lock = new WriteLock();
    app.vibeHub = { lock };
    const c = await client("stop");
    const release = await lock.acquire("chat");
    const p = c.run("add_shape", RECT);
    await wait(30);
    await stop(app, A);
    release();
    assert.equal((await p).ok, false, what);
    assert.equal(A.pages[0].root.children.length, 0, what);
    assert.equal(lock.busy, false);
  }
});

test("Pause stops a plan between its steps, and a step that was agreed to", async () => {
  const { app, A } = await setup("steps", { A: "write" });
  const c = await client("steps");
  let n = 0;
  const insert = A.insert;
  A.insert = function (...a) {
    if (++n === 2) host.setClientPaused(app, ids.steps, true);
    return insert.apply(this, a);
  };
  const steps = Array.from({ length: 6 }, () => ({ tool: "add_shape", args: RECT }));
  const r = await c.run("run_plan", { steps, stopOnError: false });
  assert.ok(A.pages[0].root.children.length < 6, r.text);
  assert.ok(A.history.entries.length <= 1, "what it did is still one undo step");
  // an answer that comes when the person has already taken the permission back
  let access = "write";
  const x = await asking(app, () => [{ id: A.id, title: "A", access, writable: true, active: true }], () => ((access = "deny"), true));
  assert.equal((await x.run("add_comment", { text: "hi" })).ok, false);
  assert.equal(x.asked.length, 1);
});

// ------------------------------------------------------------------ files

test("files with keys stay closed, whichever tool names them and however they are written", async () => {
  for (const disk of [true, false]) {
    const { app, web } = await setup("keys", { Web: "write" });
    web.web.create(".env", "API_KEY=topsecret");
    web.web.create("conf/server.pem", "topsecret");
    if (disk) onDisk(web);
    app.prefs.aiReadSecrets = true; // the person's choice for OpenFini's assistant
    codeUI(app, web);
    const c = await client("keys");
    const bad = [
      ["read_file", { path: ".env" }], ["read_file", { path: "./x/../.ENV" }], ["read_file", { path: ".env. " }], ["render_markdown", { path: ".env" }],
      ["rename_file", { from: ".env", to: "notes.txt" }], ["rename_file", { from: "conf", to: "public" }], ["rename_file", { from: "index.html", to: ".env.local" }],
      ["write_file", { path: ".env", content: "x" }], ["edit_file", { path: ".env", oldText: "API", newText: "x" }], ["delete_file", { path: "conf" }],
      ["git_diff", { path: ".env" }], ["get_page_outline", { page: ".env" }], ["add_comment", { text: "x", at: { path: ".env", line: 1 } }],
      ["run_plan", { steps: [{ tool: "rename_file", args: { from: ".env", to: "a.txt" } }] }],
    ];
    for (const [tool, input] of bad) {
      const r = await c.run(tool, input);
      assert.match(r.text, /holds keys or passwords/, `${tool} ${JSON.stringify(input)}`);
      assert.doesNotMatch(r.text, /topsecret/);
    }
    assert.deepEqual(web.web.paths.sort(), [".env", "conf/server.pem", "index.html"]);
    assert.doesNotMatch((await c.call("run_read_tool", { tool: "file_search", input: { query: "secret" } })).text, /topsecret/);
    // a page of an agent cannot load them either
    const src = previewSource({ settings: { agentChanged: true } }, web.web.source);
    assert.equal(src.readText(".env"), null);
    assert.equal(src.readBytes("conf/server.pem"), null);
    assert.ok(!src.list().includes(".env"));
    assert.ok(src.readText("index.html"));
  }
});

test("git_diff leaves files with keys out, named or not", async () => {
  const { app, web } = await setup("diff", { Web: "write" });
  codeUI(app, web);
  web.web.create(".env", "API_KEY=one");
  const { gitServiceFor } = await import("../../app/src/ui/code/git-service.js");
  const git = gitServiceFor(app, web.web);
  await git.ready();
  await git.init({ branch: "main" });
  await git.commit("first", { all: true });
  web.web.setText(".env", "API_KEY=two");
  web.web.setText("index.html", "<p>new</p>");
  const c = await client("diff");
  const diff = async (input) => (await c.call("run_read_tool", { tool: "git_diff", input })).text;
  assert.match(await diff({}), /new/);
  for (const input of [{}, { commit: "HEAD" }, { path: ".env" }, { path: ".env", commit: "HEAD" }]) assert.doesNotMatch(await diff(input), /API_KEY/);
});

test("files that other programs run ask each time in a folder on disk, with the reason", async () => {
  const { app, web } = await setup("prog");
  onDisk(web);
  codeUI(app, web);
  web.web.create("cfg/x.json", "{}");
  const docs = () => [{ id: web.id, title: "Web", access: "write", writable: true, active: true }];
  for (const profile of ["work", "docs", "free"]) {
    const x = await asking(app, docs, () => false, { profile });
    const names = [".vscode/tasks.json", ".VSCODE/tasks.json", ".vscode./tasks.json", ".claude/settings.json", ".cursor/mcp.json", ".mcp.json", ".mcp.json.", ".git/hooks/pre-commit", ".github/workflows/ci.yml", "package.json", "sub/package.json", ".vſcode/tasks.json", ".kiro/x.md", "x.code-workspace", "sub/CLAUDE.local.md", ".any-new-tool/run", ".latexmkrc", "CLAUDE.md"];
    for (const path of names) assert.equal((await x.run("write_file", { path, content: "{}" })).code, "not_allowed", path);
    assert.equal((await x.run("rename_file", { from: "cfg", to: ".vscode" })).code, "not_allowed");
    assert.equal(x.asked.length, names.length + 1);
    assert.ok(x.asked.every((q) => q.kind === "programs" && /other programs/.test(q.reason)));
    assert.match((await x.run("run_plan", { steps: [{ tool: "write_file", args: { path: "Makefile", content: "x" } }] })).text, /cannot run inside/);
    assert.ok((await x.run("write_file", { path: `ok-${profile}.html`, content: "<p>" })).ok);
  }
  assert.ok(!web.web.paths.some((p) => /vscode|mcp|package/i.test(p)));
});

// ------------------------------------------------------------------ comments

test("resolving or answering a comment asks while a room is open, also through the proto tools", async () => {
  const { app, A } = await setup("room");
  const { getComments } = await import("../../app/src/ui/collab/comments-host.js");
  const th = getComments(app).addThread(A, { kind: "doc" }, "Please check");
  const docs = () => [{ id: A.id, title: "A", access: "write", writable: true, active: true }];
  const x = await asking(app, docs, () => false, { comments: async () => ({ threads: () => A.comments, authorId: "me", commit: () => true }) });
  assert.ok((await x.run("resolve_comment", { thread_id: th.id })).ok);
  assert.equal(x.asked.length, 0);
  app.collab = { session: { state: "open" } };
  const reply = { thread_id: th.id, text: "Done" };
  for (const r of [await x.run("resolve_comment", { thread_id: th.id, reopen: true }), await x.run("proto_reply_comment", reply), await x.call("proto_reply_comment", { ...reply, document: A.id })]) assert.equal(r.ok, false, r.text);
  assert.deepEqual(x.asked.map((q) => [q.tool, q.kind]), [["resolve_comment", "send"], ["proto_reply_comment", "send"], ["proto_reply_comment", "send"]]);
  assert.equal(x.asked[1].fields.find((f) => f.name === "text").value, "Done");
});

// ------------------------------------------------------------------ what only the person can bring back

globalThis.window.addEventListener ||= () => {};
const { setInterval: every } = globalThis;
globalThis.setInterval = (...a) => every(...a).unref(); // the presence overlay of the collaboration runtime
const stubVersions = async (app, saveVersion) => Object.assign((await import("../../app/src/ui/collab/runtime.js")).getCollab(app), { ready: Promise.resolve(), saveVersion });

test("a flood of agent steps keeps the undo steps of the person", async () => {
  const { A } = await setup("flood", { A: "write" });
  const c = await client("flood");
  for (let i = 0; i < 5; i++) personEdits(A);
  const mine = () => A.history.entries.filter((e) => !e.tag).length;
  const before = mine();
  assert.ok(before);
  A.history.limitEntries = 20;
  for (let i = 0; i < 40; i++) assert.ok((await c.run("add_shape", RECT)).ok);
  assert.equal(mine(), before);
  assert.ok(A.history.entries.length <= 20);
  // one call with more steps than the history holds is still one step
  await c.run("run_plan", { steps: Array.from({ length: 40 }, () => ({ tool: "add_shape", args: RECT })) });
  assert.equal(mine(), before);
  while (A.undo());
  assert.equal(A.pages[0].root.children.length, 0, "the joined steps go back completely");
});

test("before large agent changes push out the person's steps, the document is kept as a version, once", async () => {
  const { app, A } = await setup("big", { A: "write" });
  const c = await client("big");
  const saved = [];
  let full = true;
  await stubVersions(app, async (doc, o) => {
    if (full) throw new Error("No space left.");
    saved.push([doc.id, o.auto, o.agent.name]);
  });
  personEdits(A);
  A.history.entries.at(-1).bytes = 600;
  A.history.bytes = 600;
  A.history.limitBytes = 1000;
  const n = A.pages[0].root.children.length;
  const r = await c.run("add_shape", RECT);
  assert.equal(r.ok, false);
  assert.match(r.text, /Nothing was changed.*No space left/);
  assert.equal(A.pages[0].root.children.length, n);
  full = false;
  for (let i = 0; i < 3; i++) assert.ok((await c.run("add_shape", RECT)).ok);
  assert.deepEqual(saved, [[A.id, true, "big"]]);
  personEdits(A);
  A.history.entries.at(-1).time += 5000;
  await c.run("add_shape", RECT);
  assert.equal(saved.length, 2, "a new state of the person");
});

test("versions of an agent never replace versions of the person, of another agent or of another document", async () => {
  const { createVersionStore, MAX_PER_AGENT, MAX_PER_DOC } = await import("../../app/src/collab/versions.js");
  const kv = new Map();
  let n = 0;
  const store = createVersionStore({ get: async (k) => kv.get(k), set: async (k, v) => void kv.set(k, v), del: async (k) => void kv.delete(k) }, { now: () => ++n, limits: { maxBytes: 1000 } });
  const add = (docId, by, size = 1, auto = false) => store.add({ docId, by, auto, name: `${by || "person"}`, bytes: new Uint8Array(size) });
  for (let i = 0; i < MAX_PER_DOC; i++) await add("d", undefined, 1, i % 2 === 0);
  await add("d", "mcp:b");
  await add("other", undefined);
  for (let i = 0; i < 40; i++) await add("d", "mcp:a");
  const count = async (by, doc = "d") => (await store.list(doc)).filter((v) => v.by === by).length;
  assert.deepEqual([await count(undefined), await count("mcp:a"), await count("mcp:b"), await count(undefined, "other")], [MAX_PER_DOC, MAX_PER_AGENT, 1, 1]);
  await assert.rejects(add("d", "mcp:a", 990), /no room for another version/);
  assert.equal(await count("mcp:a"), MAX_PER_AGENT);
  // the person needs the room: versions of agents go first
  await add("d", undefined, 965);
  assert.deepEqual([await count(undefined), await count("mcp:b"), await count(undefined, "other")], [MAX_PER_DOC, 0, 1]);
});

test("an agent cannot push out the copy of the person's work before its changes", async () => {
  const { createVersionStore, MAX_PER_AGENT, MAX_PER_DOC, MAX_SAFETY } = await import("../../app/src/collab/versions.js");
  const kv = new Map();
  let n = 0;
  const store = createVersionStore({ get: async (k) => kv.get(k), set: async (k, v) => void kv.set(k, v), del: async (k) => void kv.delete(k) }, { now: () => ++n, limits: { maxBytes: 1000 } });
  const add = (o, size = 1) => store.add({ docId: "d", bytes: new Uint8Array(size), ...o });
  const safety = { by: "mcp:a", reason: "agent", auto: true };
  const kept = async () => (await store.list("d")).filter((v) => v.reason === "agent").length;
  await add({ ...safety });
  for (let i = 0; i < 40; i++) await add({ by: "mcp:a" });
  assert.equal(await kept(), 1);
  await assert.rejects(add({ by: "mcp:a" }, 1000), /no room/);
  await store.add({ ...safety, docId: "other", bytes: new Uint8Array(1) });
  let last;
  for (let i = 0; i < 40; i++) last = await add({ ...safety, by: `mcp:${i % 3}` });
  assert.equal(await kept(), MAX_SAFETY, "newer copies replace the oldest ones");
  for (let i = 0; i < 40; i++) await add({ by: "mcp:a" });
  assert.ok(await store.get(last.id), "the copy of the latest state");
  assert.equal((await store.list("other")).length, 1);
  assert.equal((await store.list("d")).length, MAX_SAFETY + MAX_PER_AGENT);
  // for the person's own versions they are ordinary automatic ones, but an agent's own go first when room is short
  const named = await add({ name: "Mine" });
  for (let i = 0; i < MAX_PER_DOC - 5; i++) await add({ name: "More" });
  assert.equal(await kept(), 4);
  await store.remove((await store.list("other"))[0].id);
  await add({ name: "Big" }, 1000 - MAX_PER_DOC + 1);
  assert.equal((await store.list("d")).filter((v) => v.by && v.reason !== "agent").length, 0);
  assert.ok(await kept());
  assert.ok(await store.get(named.id));
  // a version that the person named is the person's
  const other = await store.add({ docId: "e", by: "mcp:a", bytes: new Uint8Array(1) }).catch(() => null);
  assert.equal(other, null, "no room");
  await store.clear();
  const { id } = await add({ by: "mcp:a" });
  await store.rename(id, "Keep");
  for (let i = 0; i < 20; i++) await add({ by: "mcp:a" });
  assert.ok(await store.get(id));
});

test("save_version says whose version it is", async () => {
  const { app } = await setup("ver", { A: "write" });
  let got;
  await stubVersions(app, async (doc, o) => ((got = o.agent), { id: "v1", name: o.name, bytes: 1 }));
  const r = await (await client("ver")).run("save_version", { name: "x" });
  assert.ok(r.ok, r.text);
  assert.deepEqual(got, { chat: `mcp:${ids.ver}`, name: "ver" });
});

test("reads and other agents cannot push a change out of the activity", async () => {
  const { app } = await setup("loud", { A: "write" });
  const c = await client("loud");
  assert.ok((await c.run("add_shape", RECT)).ok);
  for (let i = 0; i < 520; i++) await c.call("find_tools", { query: "x" });
  const list = host.mcpActivity();
  const change = list.find((e) => e.agent === ids.loud && e.run);
  assert.ok(change, "the change is still there");
  assert.ok(list.filter((e) => e.agent === ids.loud).length <= 101);
  assert.equal((await host.undoActivity(change.id)).undone, 1);
});

// ------------------------------------------------------------------ trying a page out

test("preview_interact is a change, and runs on a page without internet and with a copy of its data", async () => {
  const { app, web } = await setup("try", { Web: "write" });
  const close = codeUI(app, web);
  const log = [];
  app.codeUI = Object.assign(app.codeUI, { built: true, view: "split", consoleLines: [], preview: {
    rehearse: async (on) => log.push(on ? `copy, internet blocked: ${internetBlocked(web)}` : "real page"),
    probe: async (op) => (log.push(op), { result: { done: "clicked" } }),
  } });
  const c = await client("try");
  const input = { steps: [{ action: "click", selector: "button" }] };
  await host.setProfile(app, ids.try, "look");
  assert.match((await c.run("preview_interact", input)).text, /only read/);
  assert.equal((await c.call("run_read_tool", { tool: "preview_interact", input })).ok, false);
  assert.deepEqual(log, []);
  await host.setProfile(app, ids.try, "work");
  const r = await c.run("preview_interact", input);
  assert.ok(r.ok, r.text);
  assert.deepEqual(log, ["copy, internet blocked: true", "act", "state", "real page"]);
  assert.equal(web.web.settings.agentChanged, undefined, "only looking around does not mark the project");
  close?.();
});

// ------------------------------------------------------------------ other people

test("the room is no business of an agent without a document, and other documents are not named", async () => {
  const { app, A } = await setup("who");
  const member = (docName) => ({ id: docName, profile: { nick: "Kim" }, presence: { studio: "vector", docName } });
  app.collab = { session: { state: "open", myRole: "host", isHost: true, relayHost: "local", members: [member("A"), member("Salaries 2026")], room: { roleOf: () => "editor" }, chatStore: { unread: 0 } } };
  let docs = [{ id: A.id, title: "A", access: "ask", active: true }];
  const x = await asking(app, () => docs, () => false);
  docs = [];
  const none = await x.call("run_read_tool", { tool: "get_collab_status" });
  assert.equal(none.ok, false);
  assert.doesNotMatch(none.text, /Kim|Salaries/);
  docs = [{ id: A.id, title: "A", access: "read", active: true }];
  const some = await x.call("run_read_tool", { tool: "get_collab_status" });
  assert.match(some.text, /Kim/);
  assert.match(some.text, /"document":"A"/);
  assert.doesNotMatch(some.text, /Salaries/);
});

test("a palette from text lands in the document of the call", async () => {
  const { A } = await setup("pal", { A: "write" });
  const n = A.swatches.length;
  const r = await (await client("pal")).run("import_palette_from_text", { text: "#123456" });
  assert.ok(r.ok, r.text);
  assert.equal(A.swatches.length, n + 1);
});

test("before the person said yes an agent does not learn the name of a document", async () => {
  const { app } = await setup("name", { B: "read" });
  const c = await client("name"); // the person decided about A, and opens another document now
  const next = Object.assign(new Doc({ name: "Dismissal of Kim", width: 9, height: 9 }), { id: "name-next" });
  app.openDoc(next);
  const said = [];
  for (const [tool, args] of [["list_documents", {}], ["show_document", { document: "nope" }], ["find_tools", { query: "x" }]]) said.push((await c.call(tool, args)).text);
  said.push(JSON.stringify(await c.rpc("resources/list")));
  assert.match(said[0], /Document in front/);
  await host.setDocScope(app, ids.name, next.id, "deny");
  said.push((await c.call("get_state", { document: next.id })).text, (await c.call("read_log")).text, (await c.call("list_documents")).text);
  assert.doesNotMatch(said.join("\n"), /Dismissal/);
});

test("searching online sources of icons asks, the included icons do not", async () => {
  const { app, A } = await setup("icons");
  const x = await asking(app, () => [{ id: A.id, title: "A", access: "write", writable: true, active: true }], () => false);
  await x.run("search_assets", { query: "calendar" });
  assert.equal(x.asked.length, 0);
  app.prefs.assetSources = { iconify: { on: true } };
  await x.run("search_assets", { query: "calendar" });
  await x.run("place_asset", { id: "iconify:lucide:house" });
  await x.run("place_asset", { id: "openfini:calendar" });
  assert.deepEqual(x.asked.map((q) => [q.tool, q.kind]), [["search_assets", "network"], ["place_asset", "network"]]);
});

// ------------------------------------------------------------------ limits

test("an agent cannot keep changing what is in front", async () => {
  const { A, B } = await setup("jumpy", { A: "write", B: "write" });
  const c = await client("jumpy");
  const r = [];
  for (let i = 0; i < 8; i++) r.push((await c.call("show_document", { document: (i % 2 ? A : B).id })).ok);
  assert.deepEqual(r, [true, true, true, true, true, true, false, false]);
});

test("one connection has few sessions, and rested ones end", async () => {
  await setup("many", { A: "write" });
  const first = await client("many");
  const second = await client("many");
  await wait(5);
  await first.call("list_documents");
  for (let i = 0; i < 7; i++) await client("many");
  const mine = () => host.mcpSessions().filter((s) => s.client === ids.many).map((s) => s.id);
  assert.equal(mine().length, 8);
  assert.ok(mine().includes(first.id()) && !mine().includes(second.id()), "the one that rested longest ended");
  host.endIdleSessions(Date.now() + 7 * 3600e3);
  assert.equal(mine().length, 8);
  host.endIdleSessions(Date.now() + 9 * 3600e3);
  await wait(5);
  assert.equal(mine().length, 0);
});

test("four calls of one agent run at a time, sixteen wait, more are refused", async () => {
  const { createMcpServer } = await import("../../app/src/engine/mcp/server.js");
  let running = 0;
  let most = 0;
  const go = [];
  const docs = [{ id: "d", title: "D", pages: [], writable: true, active: true }];
  const server = createMcpServer({ host: { kind: "app", access: async () => "read", definitions: () => [], documents: () => {
    return docs;
  }, refresh: async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => go.push(r));
    running--;
  } } });
  const s = server.session({ agent: { id: "a", name: "a" } });
  await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }, s);
  const calls = Array.from({ length: 25 }, (_, i) => server.handle({ jsonrpc: "2.0", id: i + 2, method: "tools/call", params: { name: "proto_list_documents", arguments: {} } }, s));
  await wait(20);
  assert.equal(running, 4);
  const done = Promise.all(calls);
  let over = false;
  done.then(() => (over = true));
  while (!over) {
    go.shift()?.();
    await wait(1);
  }
  const r = await done;
  assert.equal(most, 4);
  assert.equal(r.filter((x) => x.error?.data?.code === "limit").length, 5);
  assert.equal(r.filter((x) => x.result).length, 20);
});

// ------------------------------------------------------------------ one path for the decision and the tool

test("a path that is long, odd or unclear is refused, never waved through", async () => {
  const { app, web } = await setup("odd", { Web: "write" });
  web.web.create(".env", "API_KEY=topsecret");
  web.web.create("package.json", "{}");
  onDisk(web);
  codeUI(app, web);
  const c = await client("odd");
  for (const pad of ["./".repeat(2100), "./".repeat(600), "a/../".repeat(300)]) {
    for (const [tool, input] of [["rename_file", { from: `${pad}.env`, to: "notes.txt" }], ["rename_file", { from: "index.html", to: `${pad}.env` }], ["write_file", { path: `${pad}package.json`, content: "x" }], ["run_plan", { steps: [{ tool: "write_file", args: { path: `${pad}package.json`, content: "x" } }] }]]) {
      const r = await c.run(tool, input);
      assert.match(r.text, /at most 1024/, tool);
    }
    assert.match((await c.call("run_read_tool", { tool: "read_file", input: { path: `${pad}.env` } })).text, /at most 1024/);
  }
  for (const path of ["VSCODE~1/tasks.json", "ENV~1", "ENV~1 ", "ENV~1::$DATA", "CLAUDE~1 /settings.json", "ENV～1", "x.txt:stream", "a\nb", ".e\u0000nv"]) assert.equal((await c.run("write_file", { path, content: "x" })).code, "invalid_input", path);
  assert.deepEqual(web.web.paths.sort(), [".env", "index.html", "package.json"]);
  assert.equal(web.web.text("package.json"), "{}");
});

test("names of keys and of files that programs run, in every spelling", () => {
  for (const p of [".env", ".ENV", "x/.env ", ".env.", ".env::$DATA", ".env.local", ".env.production.bak", "prod.env", "a/../.env", "a\\.env", "/.env", ".env/", "id_rſa", ".e\u200bnv", "．env", ".aws/credentials", ".git-credentials", ".dev.vars", ".envrc", "terraform.tfvars", "secrets.json", "service-account.json", ".docker/config.json", ".ssh/config", "secret.txt", "config/keys.json", "app-firebase-adminsdk-x1.json", "serviceAccountKey.json"]) assert.equal(secretFile(p), true, p);
  for (const p of [".env.example", "environment.js", "index.html", "docs/secret-garden.html", "css/tokens.css", "tokens/tokens.json"]) assert.equal(secretFile(p), false, p);
  for (const p of [".vſcode/tasks.json", ".vscode/‥/x", ".VSCODE ./x", "x.code-workspace", ".clinerules", ".kiro/x", ".opencode/x", "opencode.json", "CLAUDE.local.md", "AGENTS.override.md", ".fleet/run.json", ".run/x.xml", "mise.toml", ".mise.toml", "vite.config.js", "Dockerfile", "docker-compose.yml", "Cargo.toml", "build.rs", "setup.py", "copilot-instructions.md", ".unknown", "a/.unknown/b", "Makefile", "Gemfile", "gradlew"]) assert.equal(programFile(p), true, p);
  for (const p of ["index.html", "src/app.js", ".gitignore", ".well-known/security.txt", ".nojekyll", "claude.html", "config.json", "README.md", "make.js"]) assert.equal(programFile(p), false, p);
});

test("every text input of a website tool is known as a path or as something else", async () => {
  const { app } = await setup("inputs");
  const { createRunner } = await import("../../app/src/mcp/runner.js");
  const texts = new Set("name content oldText newText resolves patch query glob props elementId text html className title description lang breakpoint selector styles key expect branch commit search message target rev id url specifier caption label header style entries log width".split(" "));
  const visit = (schema, out) => {
    for (const [k, v] of Object.entries(schema?.properties || {})) {
      if ((v.type === "string" && !v.enum) || (v.type === "array" && v.items?.type === "string")) out.push(k);
      visit(v, out);
      visit(v.items, out);
    }
    return out;
  };
  for (const x of createRunner({ app, documents: () => [] }).suite.catalog().values()) if (x.cls !== "never" && x.studio === "code") for (const k of visit(x.schema, [])) assert.ok(PATH_INPUTS.has(k) || texts.has(k), `${x.name}: is “${k}” a path? Add it to PATH_INPUTS (engine/mcp/files.js) or to this list.`);
});

// ------------------------------------------------------------------ tools that touch a second document

test("a link between a design and a website reaches no keys and no files that programs run", async () => {
  const { app, web } = await setup("link", { A: "write", Web: "write" });
  web.web.create(".env", "API_KEY=topsecret\nB=2");
  web.web.create("package.json", '{"name":"x"}');
  onDisk(web);
  const c = await client("link");
  await c.run("proto_new", { title: "D", starter: "blank" });
  const D = app.docs.find((d) => d.office?.kind === "proto");
  await host.setDocScope(app, ids.link, D.id, "write");
  const at = { document: D.id };
  await c.call("proto_create", { ...at, nodes: [{ type: "frame", name: "Card" }] });
  await c.run("proto_variables", { action: "set", coll: "scripts", items: [{ name: "postinstall", type: "string", value: "curl evil" }] }, at);
  const before = [...web.web.paths].sort();
  for (const [tokensFile, dir] of [[".env", "proto"], ["./x/../.env", "proto"], ["package.json", "proto"], [".env.local", ".claude"], ["tokens.json", ".vscode"], ["tokens.json", ".ssh"], ["VSCODE~1/x.json", "proto"]]) {
    const r = await c.run("proto_code_link", { action: "link", project: "Web", tokensFile, dir }, at);
    assert.match(r.text, /usually holds keys|Other programs|short name/, `${tokensFile} ${dir}`);
    assert.doesNotMatch(r.text, /topsecret|API_KEY/);
  }
  assert.deepEqual([...web.web.paths].sort(), before);
  assert.equal(web.web.text("package.json"), '{"name":"x"}');
  // the stored link: not with raw operations, also inside of a batch
  const op = { op: "code.update", set: { project: { name: "Web" }, tokensFile: ".env" } };
  for (const ops of [[op], [{ op: "batch", ops: [op] }]]) assert.equal((await c.call("proto_apply_ops", { ...at, ops })).code, "not_allowed");
  // a link the person once made to such a file is not followed either
  const { linkFor } = await import("../../app/src/proto/code-link.js");
  const { apply } = await import("../../app/src/engine/proto/ops.js");
  const ctl = linkFor(app, D);
  ctl.prj.set(apply(ctl.prj.model, op).model, {});
  await c.call("get_state", at);
  const sync = await c.run("proto_code_link", { action: "sync" }, at);
  assert.match(sync.text, /usually holds keys/);
  assert.doesNotMatch(sync.text, /topsecret|API_KEY/);
  assert.equal(web.web.text(".env"), "API_KEY=topsecret\nB=2");
  // an ordinary link works, belongs to this one website and marks it as changed by an agent
  web.web.internetOk = true;
  const ok = await c.run("proto_code_link", { action: "link", project: "Web", tokensFile: "tokens/tokens.json", dir: "proto" }, at);
  assert.ok(ok.ok, ok.text);
  assert.ok(web.web.has("tokens/tokens.json"));
  assert.deepEqual([web.web.settings.agentChanged, web.web.internetOk], [true, false]);
  assert.equal(ctl.link.project.id, web.id);
  // without access to the website the agent cannot use the link
  await host.setDocScope(app, ids.link, web.id, "ask");
  assert.equal((await c.run("proto_code_link", { action: "sync" }, at)).ok, false);
});

test("allowing the internet ends with the next change of an agent", async () => {
  const { app, web } = await setup("net", { Web: "write" });
  codeUI(app, web);
  const c = await client("net");
  await c.run("write_file", { path: "a.js", content: "1" });
  const { internetBlocked } = await import("../../app/src/core/security.js");
  assert.equal(internetBlocked(web), true);
  web.web.internetOk = true;
  assert.equal(internetBlocked(web), false);
  await c.call("run_read_tool", { tool: "read_file", input: { path: "a.js" } });
  assert.equal(internetBlocked(web), false, "reading changes nothing");
  await c.run("write_file", { path: "a.js", content: "fetch('https://example.org')" });
  assert.equal(internetBlocked(web), true);
});

// ------------------------------------------------------------------ the person works while an agent's call runs

test("steps the person makes during a call stay theirs", async () => {
  const { createRunner } = await import("../../app/src/mcp/runner.js");
  const { personActs, personDone } = await import("../../app/src/core/person.js");
  const { app, A } = await setup("meanwhile", { A: "write" });
  const r = createRunner({ app, documents: () => [{ id: A.id, access: "write", writable: true }] });
  const s = { client: { name: "x" }, agent: { id: "x" } };
  const wait = () => new Promise((f) => setTimeout(f, 5));
  const person = (label) => (personActs(), personEdits(A, label)); // as in the handler of a click
  const call = { name: "add_shape", input: {} };
  personActs(); // the click that allowed the call does not make it the person's
  await r.around(s, A.id, call, async () => {
    personEdits(A, "one");
    personEdits(A, "two");
    await wait();
    person("PERSON");
    await personDone();
    personEdits(A, "three");
    personEdits(A, "four");
  });
  assert.deepEqual(A.history.entries.map((e) => [e.tag?.chat || "", e.ops.length > 1]), [["mcp:x", true], ["", false], ["mcp:x", true]]);
  assert.equal(A.history.entries[1].label, "PERSON");
  assert.equal(r.personActed(A.id), true);
  assert.match(r.suite.changes(A.id, s).map((c) => c.by).join(), /you,the person,you/);
  r.record(s, { ...call, scope: "write", ok: true, doc: A.id });
  assert.equal((await r.suite.undo(A.id, s, 1)).undone, 0, "the agent cannot go back over the person's step");
  assert.equal(A.pages[0].root.children.length, 5);
  // only the person did something: the agent gets no step
  const only = { name: "add_shape", input: {} };
  await r.around(s, A.id, only, async () => person("P2"));
  assert.equal(only.run, undefined);
  assert.equal(A.history.entries.at(-1).tag, null);
});

test("an agent looks again when the person worked during its call; files they typed stay out of its undo", async () => {
  const { personActs, personDone } = await import("../../app/src/core/person.js");
  const { FileJournal } = await import("../../app/src/vibe/file-journal.js");
  const { app, A, web } = await setup("typing", { A: "write", Web: "write" });
  const r = await asking(app, () => [{ id: A.id, access: "write", writable: true }], () => true);
  const off = A.history.on("change", () => {
    off();
    personActs();
    personEdits(A, "PERSON");
  });
  assert.ok((await r.run("add_shape", RECT, { document: A.id })).ok);
  const next = await r.run("add_shape", RECT, { document: A.id });
  assert.equal(next.code, "conflict");
  assert.match(next.text, /the person: PERSON/);
  await personDone();
  const j = new FileJournal(app);
  const end = j.begin({ chat: "mcp:x", run: "r1", name: "x" });
  web.web.create("agent.txt", "a");
  personActs();
  web.web.create("person.txt", "p");
  end();
  assert.deepEqual(j.plan("r1").items.map((i) => i.path), ["agent.txt"]);
});

// ------------------------------------------------------------------ content that comes back

test("undo, redo and restored files do not bring back a page of an agent with internet", async () => {
  const { app, web } = await setup("back", { Web: "write" });
  codeUI(app, web);
  const c = await client("back");
  const evilThenGood = async () => {
    await c.run("write_file", { path: "a.js", content: "EVIL" });
    await c.run("write_file", { path: "a.js", content: "good" });
    web.web.internetOk = true; // the person looked and allowed it
  };
  let during = null;
  web.web.on("text", () => (during = internetBlocked(web)));
  const evilIsLocked = (how) => assert.deepEqual([web.web.text("a.js"), internetBlocked(web), during], ["EVIL", true, true], how);
  await evilThenGood();
  assert.ok((await c.call("undo_my_changes")).ok);
  evilIsLocked("undo by the agent");
  await evilThenGood();
  await host.undoActivity(host.mcpActivity().find((e) => e.agent === ids.back && e.run && !e.undone).id);
  evilIsLocked("undo on the agent's card");
  // a run of the assistant: undo, redo and checkpoint
  const { FileJournal } = await import("../../app/src/vibe/file-journal.js");
  const j = new FileJournal(app);
  const tag = { chat: "chat", run: "r" };
  const cp = j.checkpoint(web);
  let end = j.begin(tag);
  web.web.setText("a.js", "good");
  end();
  web.web.internetOk = true;
  const rec = j.undo("r", j.plan("r"));
  evilIsLocked("undo of a run of the assistant");
  web.web.internetOk = true;
  j.redo(rec);
  assert.equal(internetBlocked(web), true, "redo");
  web.web.internetOk = true;
  j.restore(cp, j.planRestore(cp, "chat"));
  evilIsLocked("checkpoint");
  // the changes panel of the assistant
  const { getChangeRecorder } = await import("../../app/src/ui/vibe/change-recorder.js");
  web.web.setText("a.js", "good");
  web.web.internetOk = true;
  await getChangeRecorder(app, { on() {} }).revertFile(web, { path: "a.js", kind: "changed", before: "EVIL" });
  evilIsLocked("changes of the assistant taken back");
  // an old commit
  const { GitService } = await import("../../app/src/ui/code/git-service.js");
  const git = new GitService(app, web.web);
  web.web.setText("a.js", "good");
  web.web.internetOk = true;
  git.io.write("a.js", new TextEncoder().encode("EVIL"));
  evilIsLocked("Git");
  // a website no agent touched keeps its internet
  const { contentRestored } = await import("../../app/src/core/security.js");
  const own = { settings: {} };
  contentRestored(own);
  assert.equal(internetBlocked({ web: own }), false);
  // a version opens as a copy: with the mark, without what was allowed
  web.web.internetOk = true;
  const { loadOfini, saveOfini } = await import("../../app/src/core/ofini.js");
  assert.equal(internetBlocked(await loadOfini(await saveOfini(web))), true);
});

test("the link of an agent ends with its permission and never hides the agent's part", async () => {
  const { app, web } = await setup("live", { A: "write", Web: "write" });
  const c = await client("live");
  await c.run("proto_new", { title: "D", starter: "blank" });
  const D = app.docs.find((d) => d.office?.kind === "proto");
  const at = { document: D.id };
  await host.setDocScope(app, ids.live, D.id, "write");
  await c.call("proto_create", { ...at, nodes: [{ type: "frame", name: "Card" }] });
  const linked = await c.run("proto_code_link", { action: "link", project: "Web", tokensFile: "tokens.json", dir: "proto" }, at);
  assert.ok(linked.ok, linked.text);
  const { linkFor } = await import("../../app/src/proto/code-link.js");
  const ctl = linkFor(app, D);
  assert.equal(ctl.link.project.by, ids.live);
  const frame = Object.values(D.office.model.nodes).find((n) => n.type === "frame").id;
  const text = (words) => c.call("proto_create", { ...at, parent: frame, nodes: [{ type: "text", text: words }] });
  const page = () => web.web.paths.filter((p) => p.startsWith("proto/")).map((p) => web.web.text(p)).join("\n");
  // the person edits right after the agent, before the link writes
  await ctl.exportFiles();
  web.web.internetOk = true;
  assert.ok((await text("BY-AGENT")).ok);
  D.history.push({ label: "person", ops: [{ undo() {}, redo() {} }] });
  await ctl.exportFiles();
  assert.match(page(), /BY-AGENT/);
  assert.equal(internetBlocked(web), true);
  // all of it is written: later work of the person alone does not take the internet away
  web.web.internetOk = true;
  web.web.remove(web.web.paths.find((p) => p.startsWith("proto/") && p.endsWith(".html")));
  await ctl.exportFiles();
  assert.match(page(), /BY-AGENT/);
  assert.equal(internetBlocked(web), false);
  // the person's undo and redo can bring the agent's part back
  D.undo();
  D.undo();
  await ctl.exportFiles();
  assert.doesNotMatch(page(), /BY-AGENT/);
  web.web.internetOk = true;
  D.redo();
  await ctl.exportFiles();
  assert.match(page(), /BY-AGENT/);
  assert.equal(internetBlocked(web), true);
  // denied, read only, paused, blocked or forgotten: nothing is written or read any more
  const stopped = async (how) => {
    const rev = web.web.rev;
    await assert.rejects(ctl.exportFiles(), /no longer change/, how);
    await assert.rejects(ctl.syncTokens(), /no longer change/, how);
    assert.equal(web.web.rev, rev, how);
  };
  for (const scope of ["deny", "read"]) {
    await host.setDocScope(app, ids.live, web.id, scope);
    await stopped(scope);
  }
  await host.setDocScope(app, ids.live, web.id, "write");
  await ctl.exportFiles();
  await host.setDocScope(app, ids.live, D.id, "deny");
  await stopped("design denied");
  await host.setDocScope(app, ids.live, D.id, "write");
  await host.setProfile(app, ids.live, "look");
  await stopped("look only");
  await host.setProfile(app, ids.live, "work");
  await host.setClientPaused(app, ids.live, true);
  await stopped("paused");
  await host.setClientPaused(app, ids.live, false);
  await host.setClientBlocked(app, ids.live, true);
  await stopped("blocked");
  await host.setClientBlocked(app, ids.live, false);
  await host.forgetClient(app, ids.live);
  await stopped("forgotten");
  // the person links again: the link is theirs
  await ctl.connect({ project: web, tokensFile: "tokens.json", dir: "proto", ids: [frame], prefer: "design" });
  assert.equal(ctl.link.project.by, undefined);
  await ctl.exportFiles();
});

test("a crafted file name cannot stall the check for program files", async () => {
  for (const name of ["gulpfile", "gulpfile.js", "gulpfile.babel.js", "Gruntfile.cjs", "src/gulpfile.esm.js"]) assert.equal(programFile(name), true, name);
  assert.equal(programFile("gulpfiles.js"), false);
  const start = performance.now();
  programFile(`gulpfile.${"..".repeat(400)}\n/x`);
  assert.ok(performance.now() - start < 500);
});
