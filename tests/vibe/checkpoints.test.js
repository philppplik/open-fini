// Undo of single steps (vibe/checkpoints.js, step-ops.js, merge.js): the middle of a run, steps that build on each other,
// and the person's own edits in between. Through the real hub, session and tools with a scripted model.
import test from "node:test";
import assert from "node:assert/strict";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { createMockProvider } from "../../app/src/ai/providers/mock.js";
import { Doc } from "../../app/src/core/doc.js";
import { ensureWeb } from "../../app/src/core/web.js";
import { OfficeProject, commitOffice } from "../../app/src/core/office.js";
import { merge, mergeText, without, changedIds, dangling, CONFLICT } from "../../app/src/vibe/merge.js";
import { Checkpoints } from "../../app/src/vibe/checkpoints.js";
import { createDocument, para } from "../../app/src/engine/office/model.js";
import { starterModel } from "../../app/src/proto/host.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import { undoRuns } from "../../app/src/ui/vibe/undo-ui.js";
import { fakeApp, layers, codeUI } from "./helpers.js";

/** A hub whose model plays one tool call per turn. A call can be a function that returns [name, input]. */
function setup({ files } = {}) {
  const app = fakeApp({ doc: !files });
  if (files) {
    codeUI(app);
    const d = new Doc({ name: "Site", studio: "code" });
    ensureWeb(d, files);
    d.history.clear();
    app.openDoc(d);
  }
  app.clearSelection = () => {};
  const hub = new VibeHub(app);
  let turns = [];
  hub.providerFor = async () => createMockProvider({
    script: async function* () {
      const c = turns.shift();
      if (!c) return yield { type: "text", delta: "Done." };
      const [name, input] = typeof c === "function" ? c() : c;
      yield { type: "tool_call", name, input };
    },
  });
  const s = hub.active;
  const ask = async (...calls) => {
    turns = calls;
    s.setOverrides({ approval: "auto" });
    const failed = [];
    const off = s.on("event", (ev) => ev.type === "tool_end" && ev.isError && failed.push(`${ev.name}: ${JSON.stringify(ev.result)}`));
    const offA = s.on("approval", (r) => r.resolve(true));
    await s.send("change it");
    off();
    offA();
    assert.deepEqual(failed, []);
    return s.stepsOf(s.runId);
  };
  return { app, hub, s, doc: app.doc, ask };
}
const rect = (x, name) => ["add_shape", { type: "rect", x, y: 0, w: 40, h: 40, name }];
const byName = (app, n) => layers(app).find((l) => l.name === n);
const names = (app) => layers(app).map((l) => l.name);
const fill = (app, n) => byName(app, n).fill?.color;
const style = (app, n, color) => () => ["set_style", { ids: [byName(app, n).id], fill: color }];

test("a step in the middle is undone alone and comes back where it was", async () => {
  const { app, s, ask } = setup();
  const [, b] = await ask(rect(0, "A"), rect(50, "B"), rect(100, "C"));
  assert.deepEqual(await s.undoStep(b), { undone: 1, blockers: [] });
  assert.deepEqual(names(app), ["A", "C"]);
  assert.equal(s.hub.steps.state(b), "undone");
  assert.equal(s.runs[0].edits, 2, "the run's record counts what is left");
  assert.equal((await s.undoStep(b, { redo: true })).undone, 1);
  assert.deepEqual(names(app), ["A", "B", "C"]);
  assert.equal(s.hub.steps.state(b), "done");
  assert.equal(s.runs[0].edits, 3);
});

test("a step that a later one builds on names it, and both can go together", async () => {
  const { app, s, doc, ask } = setup();
  const before = doc.history.index;
  const [a, b, color] = await ask(rect(0, "A"), rect(50, "B"), style(app, "A", "#ff0000"));
  const r = await s.undoStep(a);
  assert.equal(r.undone, 0);
  assert.deepEqual(r.blockers.map((x) => [x.by, x.step === color]), [["step", true]]);
  assert.deepEqual(names(app), ["A", "B"], "nothing happened");
  assert.equal((await s.undoStep(a, { withLater: true })).undone, 2);
  assert.deepEqual(names(app), ["B"]);
  // the later one needs the first one back
  assert.deepEqual((await s.undoStep(color, { redo: true })).blockers.map((x) => [x.by, x.step === a]), [["undone", true]]);
  assert.equal((await s.undoStep(a, { redo: true })).undone, 1);
  assert.equal((await s.undoStep(color, { redo: true })).undone, 1);
  assert.equal(fill(app, "A"), "#ff0000");
  assert.equal(s.hub.steps.state(b), "done");
  assert.ok(s.undoLastRun() > 0, s.lastUndoError);
  assert.deepEqual(names(app), []);
  assert.equal(doc.history.index, before);
});

test("the person's edits stay: independent ones do not matter, the same property blocks", async () => {
  const { app, s, doc, ask } = setup();
  const [a, red] = await ask(rect(0, "A"), style(app, "A", "#ff0000"));
  doc.set(byName(app, "A"), { opacity: 0.5 }, "Mine");
  assert.equal((await s.undoStep(red)).undone, 1);
  assert.notEqual(fill(app, "A"), "#ff0000");
  assert.equal(byName(app, "A").opacity, 0.5);
  assert.deepEqual((await s.undoStep(a, { withLater: true })).blockers.map((x) => x.by), ["user"]);
  assert.equal(byName(app, "A").opacity, 0.5);
  doc.undo(); // the undo of the step
  assert.equal(s.hub.steps.state(red), "done", "Ctrl+Z on the undo brings the step back");
  doc.set(byName(app, "A"), { fill: { type: "solid", color: "#00ff00" } }, "Mine");
  assert.deepEqual((await s.undoStep(red)).blockers.map((x) => x.by), ["user"]);
  assert.equal(fill(app, "A"), "#00ff00");
});

test("a step of an older run goes alone; the latest run can still be undone as a whole", async () => {
  const { app, s, ask } = setup();
  const [a] = await ask(rect(0, "A"), rect(50, "B"));
  await ask(rect(100, "C"), rect(150, "D"));
  assert.equal((await s.undoStep(a)).undone, 1);
  assert.deepEqual(names(app), ["B", "C", "D"]);
  s.app.doc.set(byName(app, "B"), { opacity: 0.4 }, "Mine");
  const said = [];
  app.toast = (m) => said.push(m);
  assert.equal(await undoRuns(app, s), 2, said.join());
  assert.deepEqual(names(app), ["B"]);
  assert.equal(byName(app, "B").opacity, 0.4, "the person's edit stays");
  assert.deepEqual(said, ["Undid 2 changes (1 run)."]);
  assert.equal(s.runs.length, 1);
  // a run with an edit of the person in it is not undone in half
  await ask(rect(0, "E"), rect(50, "F"));
  s.app.doc.set(byName(app, "E"), { opacity: 0.3 }, "Mine");
  assert.equal((await s.undoRunAlone()).undone, 0);
  assert.deepEqual(names(app), ["B", "E", "F"]);
});

test("grouping, deleting and the state after Ctrl+Z", async () => {
  const { app, s, doc, ask } = setup();
  const [a, red, group] = await ask(rect(0, "A"), style(app, "A", "#ff0000"), rect(60, "B"), () => ["group_layers", { ids: layers(app).map((l) => l.id), name: "G" }]);
  assert.equal((await s.undoStep(red)).undone, 1, "a color does not depend on the group around the layer");
  assert.deepEqual((await s.undoStep(a)).blockers.map((x) => x.by), ["step"]);
  assert.equal(s.hub.steps.state(group), "done");
  const list = await ask(() => ["delete_layers", { ids: [byName(app, "B").id] }]);
  assert.equal((await s.undoStep(list[0])).undone, 1);
  assert.ok(byName(app, "B")._parent, "a deleted layer is back in its group");
  doc.undo();
  doc.undo();
  assert.equal(s.hub.steps.state(list[0]), "gone", "undone by hand");
  assert.ok(byName(app, "B"));
});

test("code: a middle step goes, later edits of other lines and of the person stay", async () => {
  const css = "h1 {\n  color: red;\n}\n\np {\n  margin: 0;\n}\n";
  const { s, doc, ask } = setup({ files: { "index.html": "<h1>Hi</h1>\n", "style.css": css } });
  const edit = (oldText, newText) => ["edit_file", { path: "style.css", oldText, newText }];
  const [color, margin, add] = await ask(edit("color: red", "color: blue"), edit("margin: 0", "margin: 8px"), edit("}\n\np", "}\n\nh2 {\n  top: 0;\n}\n\np"));
  doc.web.setText("style.css", `/* mine */\n${doc.web.text("style.css")}`);
  assert.equal((await s.undoStep(color)).undone, 1);
  assert.equal(doc.web.text("style.css"), "/* mine */\nh1 {\n  color: red;\n}\n\nh2 {\n  top: 0;\n}\n\np {\n  margin: 8px;\n}\n");
  assert.equal((await s.undoStep(add)).undone, 1);
  assert.doesNotMatch(doc.web.text("style.css"), /h2/);
  assert.equal((await s.undoStep(color, { redo: true })).undone, 1);
  assert.match(doc.web.text("style.css"), /blue/);
  doc.web.setText("style.css", doc.web.text("style.css").replace("8px", "9px"));
  const r = await s.undoStep(margin);
  assert.deepEqual(r.blockers.map((b) => [b.by, b.path]), [["user", "style.css"]]);
  assert.match(doc.web.text("style.css"), /9px/);
});

test("code: a new file that a later step uses, and the run undo after single steps", async () => {
  const { s, doc, ask } = setup({ files: { "index.html": "<h1>Hi</h1>\n" } });
  const [file, link] = await ask(["write_file", { path: "theme.css", content: "h1 { color: red }\n" }], ["edit_file", { path: "index.html", oldText: "<h1>", newText: '<link rel="stylesheet" href="theme.css">\n<h1>' }]);
  assert.deepEqual((await s.undoStep(file)).blockers.map((b) => b.step === link), [true]);
  assert.equal((await s.undoStep(link)).undone, 1);
  assert.equal((await s.undoStep(file)).undone, 1);
  assert.deepEqual([...doc.web.files.keys()], ["index.html"]);
  assert.equal(s.runs.length, 0, "nothing of the run is left");
  assert.equal((await s.undoStep(file, { redo: true })).undone, 1);
  assert.equal(s.runs.length, 1);
  assert.ok(s.undoLastRun() > 0, s.lastUndoError);
  assert.deepEqual([...doc.web.files.keys()], ["index.html"]);
});

test("pages, text and pictures: inverses of the shared parts of a document", async () => {
  const { app, s, doc, ask } = setup();
  const steps = new Checkpoints(app, { stepDocs: () => [] });
  const change = (fn) => {
    const rec = steps.begin({ chat: s.id, run: "r", call: "1", name: "t" });
    doc.history.tag = rec.tag;
    fn();
    doc.history.tag = null;
    return rec.end();
  };
  await ask(rect(0, "A"));
  const page = change(() => doc.addPage());
  const second = doc.pages[1];
  const onPage = change(() => doc.insert({ type: "rect", name: "P", x: 0, y: 0, w: 5, h: 5 }, second.root));
  assert.deepEqual((await steps.undo(page)).blockers.map((b) => b.step === onPage), [true]);
  assert.equal((await steps.undo(page, { withLater: true })).undone, 2);
  assert.equal(doc.pages.length, 1);
  assert.equal((await steps.bringBack(page)).undone, 1);
  assert.equal(doc.pages[1], second);
  doc.removePage(doc.pages[0]);
  const only = doc.pages.length;
  assert.equal(only, 1);
  assert.ok((await steps.undo(page)).blockers.length, "a document keeps its last page");
});

test("a picture stays while any later layer shows it, also one inside a group behind others", async () => {
  const { app, s, doc } = setup();
  const steps = new Checkpoints(app, { stepDocs: () => [] });
  const rec = steps.begin({ chat: s.id, run: "r", call: "1", name: "t" });
  doc.history.tag = rec.tag;
  const id = doc.addAsset({ kind: "image", src: "data:," });
  doc.history.tag = null;
  const step = rec.end();
  doc.insert({ type: "rect", name: "First", x: 0, y: 0, w: 5, h: 5 }, doc.pages[0].root);
  const group = doc.insert({ type: "group", name: "G", children: [] }, doc.pages[0].root);
  doc.insert({ type: "image", name: "Photo", x: 0, y: 0, w: 5, h: 5, assetId: id }, group);
  assert.equal((await steps.undo(step)).undone, 1);
  assert.ok(doc.assets[id], "the picture is still shown");
  // and it goes when nothing shows it
  await steps.bringBack(step);
  doc.remove(group);
  await steps.undo(step);
  assert.equal(doc.assets[id], undefined);
});

/** Steps on a model document without a session: change(fn) is one call of the assistant. */
function model(kind, start) {
  const doc = new Doc({ name: "D" });
  doc.office = new OfficeProject(start, kind);
  doc.history.clear();
  const app = { doc, docs: [doc], on() {}, emit() {} };
  const steps = new Checkpoints(app, { stepDocs: () => [] });
  const commit = (fn, label = "x") => commitOffice(doc, label, fn(doc.office.model));
  const change = (fn) => {
    const rec = steps.begin({ chat: "c", run: "r", call: "1", name: "t" });
    doc.history.tag = rec.tag;
    commit(fn);
    doc.history.tag = null;
    return rec.end();
  };
  return { doc, steps, change, mine: commit, get model() { return doc.office.model; } };
}

test("documents: paragraphs of other steps and of the person stay", async () => {
  const d = model("document", { ...createDocument(), blocks: [para("One")] });
  const add = (text) => (m) => ({ ...m, blocks: [...m.blocks, para(text)] });
  const text = () => d.model.blocks.map((b) => b.runs.map((r) => r.text).join(""));
  const two = d.change(add("Two"));
  const three = d.change(add("Three"));
  d.mine((m) => ({ ...m, blocks: [para("Zero"), ...m.blocks] }));
  assert.equal((await d.steps.undo(two)).undone, 1);
  assert.deepEqual(text(), ["Zero", "One", "Three"]);
  d.mine((m) => ({ ...m, blocks: m.blocks.map((b, i) => (i === 2 ? para("Three!") : b)) }));
  assert.deepEqual((await d.steps.undo(three)).blockers.map((b) => b.by), ["user"]);
  assert.equal((await d.steps.bringBack(two)).undone, 1);
  assert.deepEqual(text(), ["Zero", "One", "Two", "Three!"]);
});

test("designs: a frame with a later layer in it stays, and the result is always a valid design", async () => {
  const d = model("proto", starterModel({ starter: "phone", title: "D" }));
  const page = Object.keys(d.model.pages)[0];
  const op = (o) => (m) => apply(m, o).model;
  const create = (id, parent, x) => op({ op: "node.create", id, type: "frame", page, parent, fields: { name: id, x, y: 0 } });
  const box = d.change(create("box1", null, 900));
  const inner = d.change(create("inner1", "box1", 0));
  const other = d.change(create("other1", null, 1200));
  assert.deepEqual((await d.steps.undo(box)).blockers.map((b) => b.step === inner), [true]);
  assert.equal((await d.steps.undo(box, { withLater: true })).undone, 2);
  assert.ok(!d.model.nodes.box1 && !d.model.nodes.inner1 && d.model.nodes.other1);
  assert.equal(d.steps.state(other), "done");
});

test("scenes: a clip does not come back on top of a later one", async () => {
  const clip = (id, start) => ({ id, track: "v1", type: "solid", start, dur: 2 });
  const d = model("scene", { tracks: [{ id: "v1", kind: "video" }], clips: { a: clip("a", 0) }, comps: {} });
  const cut = d.change((m) => ({ ...m, clips: {} }));
  const put = d.change((m) => ({ ...m, clips: { b: clip("b", 1) } }));
  assert.deepEqual((await d.steps.undo(cut)).blockers.map((b) => b.step === put), [true]);
});

test("merge: objects, lists by id and by position, text", () => {
  assert.deepEqual(merge({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3, c: 4 }), { a: 2, b: 3, c: 4 });
  assert.throws(() => merge({ a: 1 }, { a: 2 }, { a: 3 }), (e) => e === CONFLICT);
  const l = (...ids) => ids.map((id) => ({ id }));
  assert.deepEqual(merge(l("a", "b", "c"), l("a", "c"), l("c", "b", "a")), l("c", "a"));
  assert.deepEqual(merge(l("a", "b"), l("a", "x", "b"), l("a", "b", "y")), l("a", "x", "b", "y"));
  assert.throws(() => merge([{ id: "a", v: 1 }], [], [{ id: "a", v: 2 }]), (e) => e === CONFLICT);
  assert.deepEqual(merge(["a", "b"], ["a"], ["a", "b", "c"]), ["a", "c"]);
  assert.equal(mergeText("a\nb", "a", "a\nb\nc"), "a\nc");
  assert.equal(mergeText("a\r\nb\r\n", "a\r\nB\r\n", "x\r\na\r\nb\r\n"), "x\r\na\r\nB\r\n");
  assert.throws(() => mergeText("a\n", "b\n", "c\n"), (e) => e === CONFLICT);
  assert.deepEqual(without({ before: 1, after: 2 }, [], 1), { value: 1 }, "taken back by hand already");
  assert.deepEqual(changedIds({ n: { a: { id: "a", x: 1 } } }, { n: { a: { id: "a", x: 2 }, b: { id: "b" } } }), ["a", "b"]);
  assert.deepEqual(dangling({ n: { a1: { id: "a1" }, b1: { id: "b1", to: "a1" } } }, { n: { b1: { id: "b1", to: "a1" } } }), ["a1"]);
});
