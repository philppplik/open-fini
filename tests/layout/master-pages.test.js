// Master pages: the document model (core/doc.js, engine/layout/masters.js) and its undo steps.
import test from "node:test";
import assert from "node:assert/strict";
import { measurer } from "../../app/src/core/fonts.js";
import { approxMeasurer } from "../../app/src/engine/layout/measurers.js";
import { Doc } from "../../app/src/core/doc.js";
import { createNode, solid } from "../../app/src/core/nodes.js";
import { translate } from "../../app/src/core/math.js";
import { getStoryLayout } from "../../app/src/engine/dl.js";
import { masterItems } from "../../app/src/engine/layout/masters.js";
import * as ops from "../../app/src/engine/layout/master-ops.js";
import { storyFromPlain } from "../../app/src/engine/layout/text-model.js";

Object.assign(measurer, approxMeasurer); // Node has no canvas to measure text with
const newDoc = (pages = 4) => {
  const doc = new Doc({ name: "Book", width: 400, height: 600, pages, studio: "layout" });
  doc.history.clear();
  return doc;
};
/** Every page and master refers to a master that exists. */
const refsOk = (doc) => [...doc.pages, ...doc.masters].every((p) => !p.masterId || doc.masters.some((m) => m.id === p.masterId));

test("bug 1: deleting a master page and undoing brings the master back", () => {
  const doc = newDoc();
  const m = doc.addMaster("A");
  doc.set(doc.pages[1], { masterId: m.id });
  doc.tx("Delete Master", () => {
    doc.set(doc.pages[1], { masterId: null });
    doc.removeMaster(m);
  });
  assert.deepEqual([doc.masters.length, doc.pages[1].masterId], [0, null]);
  doc.undo();
  assert.equal(doc.pages[1].masterId, m.id);
  assert.ok(refsOk(doc), "the page refers to a master that exists");
  assert.equal(doc.find(m.root.id), m.root, "the master is indexed again");
  doc.redo();
  assert.ok(refsOk(doc) && doc.masters.length === 0);
});

test("bug 2: the facing pages switch is one undo step", () => {
  const doc = newDoc();
  const x = doc.pages.map((p) => p.x);
  doc.setFacing(true);
  assert.equal(doc.settings.facing, true);
  assert.notDeepEqual(doc.pages.map((p) => p.x), x);
  assert.equal(doc.history.undoStack?.length ?? 1, 1);
  doc.undo();
  assert.ok(!doc.settings.facing);
  assert.deepEqual(doc.pages.map((p) => p.x), x);
});

// ------------------------------------------------------------------------------------------------ the model

const rect = (o) => createNode("rect", { w: 50, h: 20, fill: solid("#ff0000"), ...o });
const state = (doc) => JSON.stringify({ ...doc.toJSON(), modifiedAt: 0 });
const shown = (doc, page) => masterItems(doc, page).map(({ node, dx }) => [node.name, node.m[4] + dx]);
const text = (doc, node) => doc.stories[node.storyId].story.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");

/** A master with a red bar and a text, applied to page 2. */
function withMaster() {
  const doc = newDoc();
  const m = doc.addMaster("A");
  const bar = doc.insert(rect({ name: "Bar", m: translate(10, 10) }), m.root);
  const [title] = ops.addRunningText(doc, m, { header: "Hello" });
  ops.setMaster(doc, doc.pages[1], m);
  doc.history.clear();
  return { doc, m, bar, title, page: doc.pages[1] };
}

test("an override survives a change of the master; the rest still follows", () => {
  const { doc, bar, page } = withMaster();
  const copy = ops.overrideItem(doc, page, bar);
  assert.deepEqual(copy.fromMaster.own, []);
  doc.set(copy, { fill: solid("#0000ff") }); // any tool: a plain edit of the page item
  assert.deepEqual(copy.fromMaster.own, ["fill"]);
  doc.set(bar, { w: 80, m: translate(30, 10), fill: solid("#00ff00") });
  assert.equal(copy.w, 80);
  assert.equal(copy.m[4], 30);
  assert.equal(copy.fill.color, "#0000ff", "the page's own color stays");
  doc.undo();
  assert.deepEqual([copy.w, copy.m[4]], [50, 10], "master and page item go back in one step");
  doc.undo();
  assert.deepEqual(copy.fromMaster.own, []);
  doc.set(bar, { fill: solid("#00ff00") });
  assert.equal(copy.fill.color, "#00ff00");
  assert.equal(shown(doc, page).filter(([n]) => n === "Bar").length, 0, "not drawn a second time");
});

test("setting a property back to the master's value lets it follow again", () => {
  const { doc, bar, page } = withMaster();
  const copy = ops.overrideItem(doc, page, bar);
  doc.set(copy, { opacity: 0.5 });
  doc.set(copy, { opacity: 1 });
  assert.deepEqual(copy.fromMaster.own, []);
});

test("text is its own on the page only after a change", () => {
  const { doc, title, page } = withMaster();
  const copy = ops.overrideItem(doc, page, title);
  assert.notEqual(copy.storyId, title.storyId);
  doc.setStory(title.storyId, storyFromPlain("Hello world"));
  assert.equal(text(doc, copy), "Hello world");
  doc.setStory(copy.storyId, storyFromPlain("Mine"));
  doc.setStory(title.storyId, storyFromPlain("Other"));
  assert.equal(text(doc, copy), "Mine");
  doc.undo();
  doc.undo();
  assert.equal(text(doc, copy), "Hello world");
});

test("groups: a new item in the master group reaches the page, an own change stays", () => {
  const doc = newDoc();
  const m = doc.addMaster("A");
  const g = doc.insert(createNode("group", { name: "G" }), m.root);
  const a = doc.insert(rect({ name: "a" }), g);
  ops.setMaster(doc, doc.pages[0], m);
  const copy = ops.overrideItem(doc, doc.pages[0], g);
  doc.set(copy.children[0], { w: 5 });
  assert.equal(ops.pageMasterItems(doc, doc.pages[0])[0].state, "changed", "a change inside a group counts");
  doc.insert(rect({ name: "b" }), g);
  assert.deepEqual(copy.children.map((c) => c.name), ["a", "b"]);
  doc.remove(g.children[1]);
  assert.deepEqual(copy.children.map((c) => c.name), ["a"]);
  doc.remove(a);
  assert.deepEqual([copy.children[0]?.w, copy.children[0]?.fromMaster], [5, undefined], "the changed one stays as a normal item");
});

test("removing, restoring and detaching items; every step undoes completely", () => {
  const { doc, bar, page } = withMaster();
  const steps = [
    () => ops.overrideItem(doc, page, bar), () => doc.set(page.root.children[0], { w: 9 }), () => ops.removeItem(doc, page, bar),
    () => ops.restoreItems(doc, page), () => ops.detachItems(doc, page), () => ops.restoreItems(doc, page), () => ops.setMaster(doc, page, null),
  ];
  const states = [state(doc)];
  for (const s of steps) doc.tx("Step", s), states.push(state(doc));
  assert.equal(page.root.children.length, 2, "detached items stay when the master goes");
  assert.ok(page.root.children.every((c) => !c.fromMaster));
  for (let i = steps.length - 1; i >= 0; i--) doc.undo(), assert.equal(state(doc), states[i], `undo of step ${i + 1}`);
  for (let i = 1; i <= steps.length; i++) doc.redo(), assert.equal(state(doc), states[i], `redo of step ${i}`);
});

test("another master keeps changed items as normal items and drops untouched ones", () => {
  const { doc, bar, title, page } = withMaster();
  ops.overrideItem(doc, page, bar);
  doc.set(ops.overrideItem(doc, page, title), { opacity: 0.5 });
  const kept = ops.setMaster(doc, page, doc.addMaster("B"));
  assert.equal(kept, 1);
  assert.deepEqual(page.root.children.map((c) => [c.name, c.fromMaster]), [["Header", undefined]]);
  assert.equal(page.overridden, undefined);
});

test("based on: items of the base show, deleting the base closes the gap, circles are found", () => {
  const { doc, m, page } = withMaster();
  const b = doc.addMaster("B");
  const c = doc.addMaster("C");
  doc.insert(rect({ name: "Own" }), b.root);
  ops.setMaster(doc, b, m);
  ops.setMaster(doc, c, b);
  ops.setMaster(doc, page, c);
  assert.deepEqual(shown(doc, page).map(([n]) => n), ["Bar", "Header", "Own"], "the base lies at the bottom");
  assert.ok(ops.wouldLoop(doc, m, c) && ops.wouldLoop(doc, m, m) && !ops.wouldLoop(doc, c, m));
  // a change on the master in between reaches the page, and the base still changes the rest
  const mid = ops.overrideItem(doc, b, m.root.children[0]);
  doc.set(mid, { w: 77 });
  const onPage = ops.overrideItem(doc, page, mid);
  doc.set(m.root.children[0], { h: 33 });
  assert.deepEqual([onPage.w, onPage.h], [77, 33]);
  ops.deleteMaster(doc, b);
  assert.equal(c.masterId, m.id);
  assert.ok(refsOk(doc));
});

test("deleting a master: replacement, keeping the items, undo", () => {
  const { doc, m, page } = withMaster();
  const before = state(doc);
  const b = doc.addMaster("B");
  doc.tx("x", () => ops.deleteMaster(doc, m, { replacement: b, keepItems: true }));
  assert.equal(page.masterId, b.id);
  assert.deepEqual(page.root.children.map((c) => c.name), ["Bar", "Header"]);
  doc.undo();
  doc.undo();
  assert.equal(state(doc), before);
  assert.ok(refsOk(doc));
});

test("a spread: pages take the side they are on, a picture across the middle shows on both", () => {
  const doc = newDoc();
  const s = doc.addMaster("S", { spread: true, w: 800 });
  for (const [name, x, w] of [["L", 10, 50], ["R", 410, 50], ["Wide", 300, 200]]) doc.insert(rect({ name, w, m: translate(x, 0) }), s.root);
  for (const p of doc.pages) ops.setMaster(doc, p, s);
  assert.deepEqual(shown(doc, doc.pages[0]), [["R", 10], ["Wide", -100]]);
  assert.deepEqual(shown(doc, doc.pages[1]), [["L", 10], ["Wide", 300]]);
  const c = ops.overrideItem(doc, doc.pages[0], s.root.children[1]);
  assert.equal(c.m[4], 10);
  doc.set(s.root.children[1], { m: translate(420, 5) });
  assert.deepEqual([c.m[4], c.m[5]], [20, 5]);
});

test("one-sided to spread and back keeps the content of each side", () => {
  const { doc, m } = withMaster();
  const before = state(doc);
  doc.tx("s", () => ops.setSpread(doc, m, true));
  assert.deepEqual([m.w, m.root.children.length], [800, 4]);
  doc.tx("s", () => ops.setSpread(doc, m, false));
  assert.deepEqual([m.w, m.root.children.length, m.root.children[0].m[4]], [400, 2, 10]);
  doc.undo();
  doc.undo();
  assert.equal(state(doc), before);
});

test("header, footer and page number; fields and the running heading", () => {
  const doc = newDoc(3);
  const m = doc.addMaster("A");
  const made = ops.addRunningText(doc, m, { header: "{title} – {heading}", footer: "Page {page} of {pages}", pageNumber: true });
  assert.equal(made.length, 2, "the footer has the number already");
  doc.setStyles({ paragraph: { h1: { name: "Heading 1" } }, character: {} });
  const add = (page, value) => {
    const id = doc.createStory(storyFromPlain(value));
    doc.stories[id].story.paragraphs[0].styleId = "h1";
    doc.insert(createNode("text", { storyId: id, w: 300, h: 100 }), page.root);
  };
  add(doc.pages[1], "One");
  const read = (node, n) => getStoryLayout(doc, node, n).result.frames[0].lines.flatMap((l) => l.runs.map((r) => r.text)).join("");
  assert.equal(read(made[1], 2).replace(/\s+/g, " "), "Page 2 of 3");
  assert.match(read(made[0], 1), /^Book\s*–/);
  assert.doesNotMatch(read(made[0], 1), /One/);
  assert.match(read(made[0], 2), /One/);
  assert.match(read(made[0], 3), /One/, "carried on from the page before");
});

test("format: simple masters keep their version, new features mark the file, and a round trip loses nothing", () => {
  const { doc, m, bar, page } = withMaster();
  assert.equal(doc.toJSON().version, 1);
  const c = ops.overrideItem(doc, page, bar);
  doc.set(c, { w: 7 });
  const json = doc.toJSON();
  assert.equal(json.version, 5);
  const again = Doc.fromJSON(JSON.parse(JSON.stringify(json)));
  again.set(again.find(bar.id), { w: 1, h: 2 });
  assert.deepEqual([again.find(c.id).w, again.find(c.id).h], [7, 2]);
  assert.equal(again.masters[0].id, m.id);
});
