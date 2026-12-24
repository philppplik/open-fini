// Regression tests for the bugs found when the bundled extensions were used in the app (December 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { mockApi } from "./_mock.js";
import { ping } from "../../app/src/extensions/sandbox.js";
import { ExtensionHost } from "../../app/src/extensions/host.js";
import { extensionTools } from "../../app/src/vibe/tools/extensions.js";
import { runRename, regexError } from "../../extensions/batch-export/src/lib.js";
import { fillSelection, insertAvatars } from "../../extensions/data-filler/src/lib.js";
import { insertSnippet, SNIPPETS } from "../../extensions/code-tools/src/lib.js";
import { applyFixes, runAudit, auditTarget } from "../../extensions/a11y-checker/src/lib.js";

test("a panel that is not in the page counts as answering; one in the page that stays silent does not", async () => {
  const dead = (isConnected) => ({ frame: { isConnected }, invoke: () => Promise.reject(new Error("no answer")) });
  await ping(dead(false));
  await assert.rejects(ping(dead(true)));
  const leaving = { frame: { isConnected: true }, invoke: async () => ((leaving.frame.isConnected = false), Promise.reject(new Error("gone"))) };
  await ping(leaving);
});

test("run_extension_command hands the result to the assistant and fails when the command failed", async () => {
  const app = { on() {}, emit() {}, prefs: {}, toast() {} };
  const host = new ExtensionHost(app);
  app.extensions = host;
  app.extensionsReady = Promise.resolve();
  host.exts.set("a.b", { id: "a.b", name: "B", valid: true, state: "active", manifest: { contributes: { commands: [{ id: "go" }] } } });
  const calls = [];
  host.runCommand = async (...a) => (calls.push(a), { colors: 3 });
  const tool = extensionTools(app).find((t) => t.name === "run_extension_command");
  assert.deepEqual(await tool.run({ extension: "a.b", command: "go", args: { n: 1 } }), { ok: true, result: { colors: 3 } });
  assert.deepEqual(calls[0], ["a.b", "go", { n: 1 }, { strict: true }]);
  host.runCommand = async () => Promise.reject(new Error("broken"));
  await assert.rejects(tool.run({ extension: "a.b", command: "go" }), /broken/);
});

test("changes of several layers are one group", async () => {
  const text = (id, name) => ({ id, type: "text", name, text: "x", w: 200, h: 40 });
  const api = mockApi({ selection: [text("1", "Email"), text("2", "Title")] });
  await fillSelection(api, { kind: "name" });
  await insertAvatars(api, { count: 2 });
  await runRename(api, { prefix: "x" });
  assert.deepEqual(api.groups, ["Fill Text", "Insert Avatars", "Rename Layers"]);
});

test("a broken regular expression is reported instead of renaming nothing", async () => {
  assert.equal(regexError({ find: "(", regex: false }), null);
  assert.match(regexError({ find: "(", regex: true }), /not a valid regular expression/);
  await assert.rejects(runRename(mockApi({ selection: [{ id: "1", name: "a" }] }), { find: "(", regex: true }), /not a valid/);
});

test("a snippet that is a whole page becomes a new page", async () => {
  const api = mockApi({ studio: "code", files: { "index.html": "<p>", "page.html": "<p>" } });
  const r = await insertSnippet(api, SNIPPETS.find((s) => s.label === "html5"));
  assert.deepEqual(r, { file: "page-2.html", created: true });
  assert.match(api.fileMap["page-2.html"], /^<!doctype html>/i);
  assert.equal(api.fileMap["index.html"], "<p>");
});

test("fixes of one file are written once and stay in place", async () => {
  const api = mockApi({ studio: "code", files: { "index.html": '<html><head><title>A</title></head><body><main><h1>A</h1><img src="a"><img src="a"><p tabindex="3">x</p></main></body></html>', "a.min.css": "a{color:#aaa;background:#fff}" } });
  const { issues } = await runAudit(api);
  assert.ok(!issues.some((i) => i.file === "a.min.css"), "minified copies are not audited");
  const n = await applyFixes(api, issues);
  assert.equal(n, issues.filter((i) => i.fix).length);
  assert.equal(api.calls.filter(([name]) => name === "write_file").length, 1);
  const html = api.fileMap["index.html"];
  assert.equal(html.match(/<img src="a" alt="[^"]+">/g).length, 2);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<p>x<\/p>/);
  assert.deepEqual((await runAudit(api)).issues.filter((i) => i.fix), []);
});

test("an audit names what it checked, so results of another page are not shown", async () => {
  assert.equal((await auditTarget(mockApi({}))).target, "Doc, page “Page 1”");
  assert.equal((await auditTarget(mockApi({ studio: "code" }))).target, "website project “Doc”");
});
