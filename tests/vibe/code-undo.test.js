// "Undo this run" and restore_checkpoint for code files, through the real hub, session, tools and agent loop with a
// scripted model. See docs/adr/0008-vibe-hub.md and app/src/vibe/file-journal.js.
import test from "node:test";
import assert from "node:assert/strict";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { createMockProvider } from "../../app/src/ai/providers/mock.js";
import { Doc } from "../../app/src/core/doc.js";
import { ensureWeb } from "../../app/src/core/web.js";
import { applyChanges } from "../../app/src/engine/web/edit.js";
import { updateReferences } from "../../app/src/ui/code/refs.js";
import { fakeApp, layers } from "./helpers.js";

const HTML = '<!doctype html>\n<html><head><link rel="stylesheet" href="css/style.css"></head><body>\n<h1>Hi</h1>\n</body></html>\n';
const FILES = { "index.html": HTML, "css/style.css": "h1 { color: red; }\n", "js/main.js": "console.log(1);\n" };

/** The part of the Code studio workspace the file tools use, over whichever document is active. */
function codeUI(app) {
  const make = (doc) => ({
    built: true, doc, web: doc.web, page: "index.html", selection: null,
    showPage(p) { this.page = p; },
    openFile() {},
    afterRename(pairs) { updateReferences(this, pairs); },
    editors: {
      active: null,
      applyChanges(path, changes) {
        const next = applyChanges(doc.web.text(path), changes);
        doc.web.setText(path, next, "visual");
        return true;
      },
    },
  });
  const all = new Map();
  Object.defineProperty(app, "codeUI", { get: () => (app.doc?.web ? all.get(app.doc) || all.set(app.doc, make(app.doc)).get(app.doc) : null) });
}

function site(app, files = FILES, name = "Site") {
  const doc = new Doc({ name, width: 800, height: 600, studio: "code" });
  ensureWeb(doc, files);
  doc.history.clear();
  return app.openDoc(doc);
}

const state = (doc) => Object.fromEntries([...doc.web.files].map(([p, f]) => [p, f.text ?? [...f.bytes]]).sort());

/** A hub whose model plays `steps`: each request takes the next list of tool-call turns. */
function setup({ files = FILES } = {}) {
  const app = fakeApp({ doc: false });
  codeUI(app);
  const doc = site(app, files);
  const hub = new VibeHub(app);
  let turns = [];
  hub.providerFor = async () => createMockProvider({
    script: async function* (req) {
      // sub-agents play the calls written into their task
      const text = JSON.stringify(req.messages);
      if (!text.includes("change the code")) {
        const m = /CALLS(\[.*?\])END/.exec(JSON.parse(`"${/CALLS/.test(text) ? text.replace(/^[^]*?(CALLS[^]*?END)[^]*$/, "$1") : ""}"`));
        if (!m || text.includes("tool_result")) return yield { type: "text", delta: "PASS" };
        for (const c of JSON.parse(m[1])) yield { type: "tool_call", name: c[0], input: c[1] };
        return;
      }
      const turn = turns.shift();
      if (!turn) return yield { type: "text", delta: "Done." };
      for (const c of await (typeof turn === "function" ? turn() : turn)) yield { type: "tool_call", name: c[0], input: c[1] };
    },
  });
  const failed = [];
  const ask = async (s, ...t) => {
    turns = t;
    s.setOverrides({ approval: "auto" });
    const off = s.on("event", (ev) => ev.type === "tool_end" && ev.isError && failed.push(`${ev.name}: ${JSON.stringify(ev.result)}`));
    const offA = s.on("approval", (r) => r.resolve(true));
    await s.send("change the code");
    off();
    offA();
    assert.deepEqual(failed.splice(0), []);
  };
  return { app, hub, doc, s: hub.active, ask, failed };
}
const edit = (path, oldText, newText) => ["edit_file", { path, oldText, newText }];
const write = (path, content) => ["write_file", { path, content }];

test("a run that only edits, creates, deletes and renames code files is undone by one undo, and redone", async () => {
  const { s, doc, ask } = setup();
  const before = state(doc);
  await ask(s, [edit("css/style.css", "red", "blue"), write("about.html", "<p>About</p>")], [["delete_file", { path: "js/main.js" }], ["rename_file", { from: "css/style.css", to: "assets/site.css" }]], [edit("assets/site.css", "blue", "green")]);
  const after = state(doc);
  assert.deepEqual(Object.keys(after), ["about.html", "assets/site.css", "index.html"]);
  assert.match(after["index.html"], /assets\/site\.css/, "the reference followed the rename");
  assert.equal(s.runs.length, 1, "the run is recorded");
  assert.ok(s.undoLastRun() > 0, s.lastUndoError);
  assert.deepEqual(state(doc), before);
  assert.equal(s.runs.length, 0);
  assert.ok(s.redoLastRun() > 0, s.lastUndoError);
  assert.deepEqual(state(doc), after);
  assert.equal(s.runs.length, 1);
  assert.ok(s.undoLastRun() > 0);
  assert.deepEqual(state(doc), before);
});

test("a mixed run (canvas layers and code files) is undone as one", async () => {
  const { app, s, doc, ask } = setup();
  const before = state(doc);
  await ask(s, [["add_shape", { type: "rect", x: 0, y: 0, w: 50, h: 50 }], edit("css/style.css", "red", "blue")], [["add_shape", { type: "ellipse", x: 9, y: 9, w: 5, h: 5 }]]);
  assert.equal(layers(app).length, 2);
  assert.equal(s.runs.length, 1);
  assert.ok(s.undoLastRun() > 0);
  assert.equal(layers(app).length, 0);
  assert.deepEqual(state(doc), before);
  assert.ok(s.redoLastRun() > 0);
  assert.equal(layers(app).length, 2);
  assert.match(doc.web.text("css/style.css"), /blue/);
});

const task = (...calls) => `Do this. CALLS${JSON.stringify(calls)}END`;

test("sub-agent edits belong to the parent's run", async () => {
  const { s, doc, ask } = setup();
  const before = state(doc);
  await ask(s,
    [["spawn_agent", { role: "css", task: task(edit("css/style.css", "red", "blue")), tools: ["edit_file"] }], ["spawn_agent", { role: "js", task: task(write("js/new.js", "1;")), tools: ["write_file"] }]],
    [["wait_agent", {}]]);
  assert.match(doc.web.text("css/style.css"), /blue/);
  assert.equal(doc.web.text("js/new.js"), "1;");
  assert.equal(s.runs[0].files, 2);
  assert.equal(s.undoLastRun(), 2);
  assert.deepEqual(state(doc), before);
});

test("plan_work: one task's files are undone alone, the run undoes the rest", async () => {
  const { s, doc, ask } = setup();
  const before = state(doc);
  const T = (id, calls, extra = {}) => ({ id, title: id, studio: "code", acceptance: ["ok"], instructions: task(...calls), ...extra });
  await ask(s, [["plan_work", { goal: "Site", tasks: [T("a", [edit("css/style.css", "red", "blue")]), T("b", [write("b.txt", "b"), edit("css/style.css", "blue", "green")], { dependsOn: ["a"] })] }]]);
  assert.match(doc.web.text("css/style.css"), /green/);
  assert.equal(s.taskEdits("b")[0].steps, 2);
  // task b edited the same file later: a is refused and says so
  const refused = await s.undoTask("a");
  assert.equal(refused.undone, 0);
  assert.match(refused.reasons.join(), /Task “b” changed “css\/style.css”/);
  assert.equal((await s.undoTask("b")).undone, 2);
  assert.equal(doc.web.has("b.txt"), false);
  assert.match(doc.web.text("css/style.css"), /blue/);
  assert.equal(s.runs.length, 1);
  assert.equal(s.undoLastRun(), 1);
  assert.deepEqual(state(doc), before);
});

test("a run across several open documents is one undo", async () => {
  const { app, s, doc, ask } = setup();
  const before = state(doc);
  await ask(s, [edit("css/style.css", "red", "blue")], [["create_website", { name: "Second", files: { "index.html": "<p>2</p>" } }]], [write("extra.css", "a{}")]);
  const second = app.doc;
  assert.notEqual(second, doc);
  assert.equal(s.runs.length, 1);
  assert.deepEqual(new Set(s.runs[0].docs), new Set([doc, second]));
  const made = state(second);
  assert.ok(s.undoLastRun() > 0, s.lastUndoError);
  assert.deepEqual(state(doc), before);
  assert.deepEqual(state(second), {}, "the project the run made is empty again");
  assert.ok(s.redoLastRun() > 0, s.lastUndoError);
  assert.deepEqual(state(second), made);
  // a closed document cannot be restored: nothing happens without asking, then the rest is undone
  app.docs.splice(app.docs.indexOf(second), 1);
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /“Second” was closed/);
  assert.match(doc.web.text("css/style.css"), /blue/);
  assert.equal(s.undoLastRun({ partial: true }), 1);
  assert.deepEqual(state(doc), before);
});

test("later work of the user is never overwritten; the rest is undone only when asked for", async () => {
  const { s, doc, ask } = setup();
  await ask(s, [edit("css/style.css", "red", "blue"), write("about.html", "x"), edit("js/main.js", "1", "2")]);
  const mine = `${doc.web.text("css/style.css")}/* mine */`;
  doc.web.setText("css/style.css", mine, "editor", "user");
  const now = state(doc);
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /“css\/style.css” was changed by you or someone else/);
  assert.equal(s.lastUndo.partial, true);
  assert.deepEqual(state(doc), now, "nothing changed");
  assert.equal(s.runs.length, 1);
  assert.equal(s.undoLastRun({ partial: true }), 2);
  assert.deepEqual(state(doc), { ...FILES, "css/style.css": mine });
  // redo refuses after an edit too
  doc.web.setText("js/main.js", "other", "editor", "user");
  assert.equal(s.redoLastRun(), 0);
  assert.match(s.lastUndoError, /js\/main.js/);
  assert.equal(doc.web.text("js/main.js"), "other");
});

test("a file the user edited between two edits of the run is refused", async () => {
  const { s, doc, ask } = setup();
  await ask(s, [edit("css/style.css", "red", "blue")], () => {
    doc.web.setText("css/style.css", `/* mine */${doc.web.text("css/style.css")}`, "editor", "user");
    return [edit("css/style.css", "blue", "green")];
  });
  assert.equal(s.undoLastRun(), 0);
  assert.match(doc.web.text("css/style.css"), /mine.*green/);
});

test("typing and room edits during a tool call are not the run's", async () => {
  const { hub, s, doc } = setup();
  const { web } = doc;
  const end = hub.files.begin({ chat: s.id, run: "r" });
  web.setText("js/main.js", "typed", "editor", "user"); // only the user
  web.setText("index.html", `<!-- room -->${HTML}`, "collab", "collab"); // the room, then the run
  web.setText("index.html", `<!-- room -->${HTML}<!-- ai -->`, "visual");
  end();
  const plan = hub.files.plan("r");
  assert.deepEqual(plan.items.map((i) => i.path), ["index.html"]);
  hub.files.undo("r", plan);
  assert.equal(web.text("index.html"), `<!-- room -->${HTML}`);
  assert.equal(web.text("js/main.js"), "typed");
});

test("another chat's later edit blocks, undoing it first unblocks; Ctrl+Z by hand counts as undone", async () => {
  const { hub, s, doc, ask } = setup();
  const b = hub.create();
  await ask(s, [edit("css/style.css", "red", "blue")]);
  await ask(b, [edit("css/style.css", "blue", "green")]);
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /Another chat changed/);
  assert.equal(b.undoLastRun(), 1);
  // the user takes the edit back in the editor
  doc.web.setText("css/style.css", FILES["css/style.css"], "editor", "user");
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /already undone/);
  assert.equal(s.runs.length, 0);
  assert.deepEqual(state(doc), FILES);
});

test("start page, binary files and CRLF text come back exactly", async () => {
  const files = { "home.html": "<p>a</p>\r\n<p>b</p>\r\n", "logo.png": new Uint8Array([1, 2, 3]), "z.html": "z" };
  const { s, doc, ask } = setup({ files });
  doc.web.setEntry("home.html");
  const before = state(doc);
  await ask(s, [edit("home.html", "a", "c"), ["delete_file", { path: "logo.png" }]], [["delete_file", { path: "home.html" }]]);
  assert.equal(doc.web.entry, "z.html");
  assert.ok(s.undoLastRun() > 0);
  assert.deepEqual(state(doc), before);
  assert.equal(doc.web.entry, "home.html");
  assert.equal(doc.web.get("logo.png").mime, "image/png");
});

test("a deleted file whose name is taken now is refused, never half restored", async () => {
  const { s, doc, ask } = setup();
  await ask(s, [["delete_file", { path: "js/main.js" }], edit("css/style.css", "red", "blue")]);
  doc.web.create("js/main.js/inner.txt", "user");
  const now = state(doc);
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /another file or folder uses that name/);
  assert.deepEqual(state(doc), now);
});

test("memory is bounded: whole runs expire, say so, and do not block older ones", async () => {
  const { hub, s, doc, ask } = setup({ files: { ...FILES, "big.txt": "x".repeat(5000) } });
  hub.files.limitBytes = 4000;
  await ask(s, [edit("css/style.css", "red", "blue")]);
  const notes = [];
  s.on("notice", (n) => notes.push(n.text));
  await ask(s, [write("big.txt", "small"), write("other.txt", "y")]);
  assert.ok(hub.files.bytes <= 4000);
  assert.match(notes.join(), /cannot be undone in one step/);
  const rec = s.runs.at(-1);
  assert.equal(s.runExpired(rec), true);
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /no longer kept/);
  assert.equal(doc.web.text("other.txt"), "y", "not undone in part");
  assert.equal(s.undoLastRun(), 0, "the older run had to make room as well");
  assert.equal(s.runs.length, 0);
  await ask(s, [edit("css/style.css", "blue", "green")]);
  assert.equal(s.undoLastRun(), 1);
  assert.equal(hub.files.bytes, hub.files.redos.reduce((n, r) => n + r.bytes, 0));
  hub.files.dropRedo(hub.files.redos[0]);
  assert.equal(hub.files.bytes, 0);
});

test("a run that lost steps to the history limit is not undone in part without asking", async () => {
  const { app, s, doc, ask } = setup();
  doc.history.limitEntries = 2;
  const shape = (x) => ["add_shape", { type: "rect", x, y: 0, w: 5, h: 5 }];
  await ask(s, [shape(0), shape(10), shape(20)]);
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /older than the undo history/);
  assert.equal(layers(app).length, 3);
  assert.equal(s.undoLastRun({ partial: true }), 2);
  assert.equal(layers(app).length, 1);
});

test("restore_checkpoint brings code back, across requests, and the restore can be undone", async () => {
  const { app, s, doc, ask, failed } = setup();
  await ask(s, [["checkpoint", { action: "save", name: "base" }]]);
  await ask(s, [edit("css/style.css", "red", "blue"), write("new.js", "n"), ["rename_file", { from: "js/main.js", to: "js/app.js" }], ["add_shape", { type: "rect", x: 0, y: 0, w: 5, h: 5 }]]);
  const after = state(doc);
  await ask(s, [["restore_checkpoint", { name: "base" }]]);
  assert.deepEqual(state(doc), FILES);
  assert.equal(layers(app).length, 0);
  assert.ok(s.undoLastRun() > 0);
  assert.deepEqual(state(doc), after);
  // somebody else's edit after the checkpoint: nothing is restored
  doc.web.setText("css/style.css", "/* mine */", "editor", "user");
  const now = state(doc);
  await assert.rejects(ask(s, [["restore_checkpoint", { name: "base" }]]), /Nothing was restored.*css\/style.css/);
  failed.length = 0;
  assert.deepEqual(state(doc), now);
});

test("no undo while the chat is still working", async () => {
  const { s, ask } = setup();
  await ask(s, [edit("css/style.css", "red", "blue")]);
  let n = null;
  await ask(s, () => {
    n = s.undoLastRun();
    return [edit("css/style.css", "blue", "green")];
  });
  assert.equal(n, 0);
  assert.equal(s.runs.length, 2);
  assert.equal(s.undoLastRun() + s.undoLastRun(), 2);
});

test("a folder on disk: the run writes there, undo and redo too, and a change from outside stays", async () => {
  const { DiskProject } = await import("../../app/src/core/web-disk.js");
  const { handleDisk } = await import("../../app/src/platform/disk-handle.js");
  const { memoryFolder } = await import("../core/memory-folder.js");
  const { undoRuns, redoRun } = await import("../../app/src/ui/vibe/undo-ui.js");
  const { app, s, doc, ask } = setup();
  const mem = memoryFolder("site", { ...FILES, ".env": "KEY=abc\n", "lib/z.js": "z\n" });
  doc.web = await DiskProject.open(handleDisk(mem.root));
  assert.ok(!doc.web.isLoaded("css/style.css"));
  await ask(
    s,
    [["list_files", {}], ["file_search", { query: "red" }]],
    [edit("css/style.css", "red", "blue")],
    [write("about.html", "<h1>About</h1>\n"), ["delete_file", { path: "lib/z.js" }]],
    [["rename_file", { from: "js/main.js", to: "js/app.js" }]],
  );
  assert.deepEqual([mem.read("css/style.css"), mem.read("about.html"), mem.has("lib/z.js"), mem.read("js/app.js"), mem.has("js/main.js")], ["h1 { color: blue; }\n", "<h1>About</h1>\n", false, "console.log(1);\n", false]);
  assert.equal(await undoRuns(app, s) > 0, true, s.lastUndoError);
  assert.deepEqual([mem.read("css/style.css"), mem.has("about.html"), mem.read("lib/z.js"), mem.read("js/main.js"), mem.has("js/app.js")], [FILES["css/style.css"], false, "z\n", FILES["js/main.js"], false]);
  assert.ok((await redoRun(app, s)) > 0, s.lastUndoError);
  assert.equal(mem.read("css/style.css"), "h1 { color: blue; }\n");
  mem.write("css/style.css", "outside\n");
  await doc.web.sync();
  assert.equal(s.undoLastRun(), 0);
  assert.match(s.lastUndoError, /style\.css/);
  assert.equal(mem.read("css/style.css"), "outside\n");
  // keys stay out of what the model gets
  await assert.rejects(ask(s, [["read_file", { path: ".env" }]]), /keys or passwords/);
});
