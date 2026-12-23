// Ways around the rules for external agents that a review of PR #241 found (docs/security.md, ADR 0045). Each stays closed.
import test from "node:test";
import assert from "node:assert/strict";
import { createApprovals } from "../../app/src/engine/mcp/approvals.js";
import { fieldsOf, plain } from "../../app/src/engine/mcp/protocol.js";
import { asking, host, personEdits, setup } from "./harness.js";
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
