// The assistant on folders on disk (vibe/disk-files.js, vibe/file-journal.js; ADR 0040): what a call changes is written, an
// undone run and a restored checkpoint are written back, and nothing changed outside in the meantime is destroyed.
import test from "node:test";
import assert from "node:assert/strict";
import { DiskProject } from "../../app/src/core/web-disk.js";
import { handleDisk } from "../../app/src/platform/disk-handle.js";
import { FileJournal } from "../../app/src/vibe/file-journal.js";
import { withDisk, named, secret } from "../../app/src/vibe/disk-files.js";
import { memoryFolder } from "../core/memory-folder.js";

async function open(files) {
  const mem = memoryFolder("site", files);
  const web = await DiskProject.open(handleDisk(mem.root));
  const doc = { name: "site", web };
  const journal = new FileJournal({ docs: [doc] });
  let n = 0;
  const call = async (input, fn, tag = { chat: "c1", run: "r1" }) => {
    const { loadNamed } = await import("../../app/src/vibe/disk-files.js");
    await loadNamed(web, input);
    const end = journal.begin(tag);
    try {
      return await withDisk([doc], input, fn);
    } finally {
      end();
      n++;
    }
  };
  const undo = async (run = "r1") => {
    await web.sync();
    const plan = journal.plan(run);
    await withDisk([doc], null, () => plan.items.length && journal.undo(run, plan));
    return plan;
  };
  return { mem, web, doc, journal, call, undo };
}
const FILES = { "index.html": "<h1>Hi</h1>\r\n", "a.css": "a{}", "lib/x.js": "x", "lib/y.js": "y", "package.json": "{}" };

test("a call writes what it changed, undo writes it back", async () => {
  const { mem, web, journal, call, undo } = await open(FILES);
  await call({ path: "index.html" }, () => {
    web.setText("index.html", web.text("index.html").replace("Hi", "Yo"));
    web.create("new.css", "n{}");
    return {};
  });
  assert.equal(mem.read("index.html"), "<h1>Yo</h1>\r\n");
  assert.equal(mem.read("new.css"), "n{}");
  assert.equal(journal.docs("r1").length, 1);
  assert.deepEqual((await undo()).conflicts, []);
  assert.equal(mem.read("index.html"), "<h1>Hi</h1>\r\n");
  assert.ok(!mem.has("new.css"));
});

test("undo leaves a file alone that changed outside after the run", async () => {
  const { mem, web, call, undo } = await open(FILES);
  await call({ paths: ["index.html", "a.css"] }, () => (web.setText("index.html", "run"), web.setText("a.css", "run"), {}));
  mem.write("a.css", "outside");
  const plan = await undo();
  assert.deepEqual(plan.conflicts.map((c) => [c.by, c.path]), [["user", "a.css"]]);
  assert.equal(mem.read("a.css"), "outside");
  assert.equal(mem.read("index.html"), "<h1>Hi</h1>\r\n");
});

test("a call over a change made outside a moment ago stops instead of overwriting it", async () => {
  const { mem, web, call } = await open(FILES);
  await web.load(["a.css"]);
  const r = await call({ path: "a.css" }, () => {
    mem.write("a.css", "outside");
    web.setText("a.css", "run");
    return {};
  });
  assert.match(r.unsaved, /a\.css/);
  assert.equal(mem.read("a.css"), "outside");
  assert.equal(web.conflicts.get("a.css").text, "outside");
});

test("unsaved edits of the person are not saved by a call, and the call says so", async () => {
  const { mem, web, call } = await open(FILES);
  await web.load(["a.css"]);
  web.setText("a.css", "mine");
  const r = await call({ path: "a.css" }, () => (web.setText("a.css", "mine and run"), {}));
  assert.match(r.unsaved, /a\.css/);
  assert.equal(mem.read("a.css"), "a{}");
});

test("deleting a folder can be undone, contents included", async () => {
  const { mem, call, web, undo } = await open(FILES);
  await call({ path: "lib" }, () => (["lib/x.js", "lib/y.js"].forEach((p) => web.remove(p)), {}));
  assert.ok(!mem.has("lib/x.js"));
  assert.deepEqual((await undo()).conflicts, []);
  assert.deepEqual([mem.read("lib/x.js"), mem.read("lib/y.js")], ["x", "y"]);
});

test("a checkpoint of files that were never loaded", async () => {
  const { mem, web, doc, journal, call } = await open(FILES);
  const cp = journal.checkpoint(doc);
  assert.deepEqual(journal.diff(cp), []);
  await web.load(["lib/x.js"]); // looking at a file is no change
  assert.deepEqual(journal.diff(cp), []);
  await call({ path: "a.css" }, () => (web.setText("a.css", "run"), {}));
  assert.deepEqual(journal.diff(cp), [{ path: "a.css", kind: "changed" }]);
  const plan = journal.planRestore(cp, "c1");
  assert.deepEqual(plan.conflicts, []);
  await call(null, () => (journal.restore(cp, plan), {}), { chat: "c1", run: "r2" });
  assert.equal(mem.read("a.css"), "a{}");
  assert.deepEqual(journal.diff(cp), []);
});

test("named files and secrets", async () => {
  const { web } = await open(FILES);
  assert.deepEqual(named(web, { path: "./a.css", edits: [{ file: "lib" }], text: "index.html\n" }).sort(), ["a.css", "lib/x.js", "lib/y.js"]);
  for (const p of [".env", "app/.env.local", "id_rsa", "x/server.pem", ".npmrc"]) assert.ok(secret(p), p);
  for (const p of [".env.example", "env.js", "keyboard.js", "src/key.ts"]) assert.ok(!secret(p), p);
});
