// Ways around the rules for external agents that a review of PR #241 found (docs/security.md, ADR 0045). Each stays closed.
import test from "node:test";
import assert from "node:assert/strict";
import { createApprovals } from "../../app/src/engine/mcp/approvals.js";
import { fieldsOf, plain } from "../../app/src/engine/mcp/protocol.js";
import { WebProject } from "../../app/src/core/web.js";
import { REAL_APP } from "../../app/src/core/real-app.js";
import { internetBlocked } from "../../app/src/core/security.js";
import { previewFrame } from "../../app/src/ui/code/preview-frame.js";
import { asking, client, codeUI, host, personEdits, setup } from "./harness.js";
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
  web.internetOk = true;
  assert.equal(shown().sandbox, "allow-scripts allow-popups");
  assert.equal(web.web.settings.agentChanged, true);
});
