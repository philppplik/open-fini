// The hook that takes an open edit into its document (core/open-edit.js) and the unsaved mark of typing (core/doc.js).
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { registerEditor, takeOpenEdits, openEditsTaken, watchOpenEdits } from "../../app/src/core/open-edit.js";

const newDoc = () => new Doc({ name: "d", width: 100, height: 100 });

/** A document root whose events can be fired by hand. */
function fakeRoot() {
  const on = {};
  return { addEventListener: (type, fn) => (on[type] = fn), fire: (type, target) => on[type]({ target, composedPath: () => [target] }) };
}
const fakeField = (more = {}) => ({ tagName: "INPUT", type: "text", isConnected: true, matches: () => false, selectionStart: 2, selectionEnd: 2, calls: [], blur() { this.calls.push("blur"); }, focus() { this.calls.push("focus"); }, setSelectionRange(...a) { this.calls.push(a.slice(0, 2)); }, ...more });

test("every editor of the document is asked, those of other documents are not", () => {
  const [a, b] = [newDoc(), newDoc()];
  const asked = [];
  const off = registerEditor(a, () => void asked.push("cell"));
  registerEditor(a, () => void asked.push("bar"));
  registerEditor(b, () => void asked.push("other"));
  assert.equal(takeOpenEdits(a), true);
  assert.deepEqual(asked, ["cell", "bar"]);
  off();
  takeOpenEdits(a);
  assert.deepEqual(asked, ["cell", "bar", "bar"]);
  assert.equal(takeOpenEdits(null), true);
});

test("a refused or failing edit is reported, the others are still taken", () => {
  const doc = newDoc();
  let taken = 0;
  registerEditor(doc, () => false);
  registerEditor(doc, () => { throw new Error("broken"); });
  registerEditor(doc, () => void taken++);
  assert.equal(takeOpenEdits(doc), false);
  assert.equal(taken, 1);
});

test("what the person typed is not a step of the assistant that holds the document", () => {
  const doc = newDoc();
  registerEditor(doc, () => void doc.set(doc, { name: "typed" }));
  doc.history.tag = { chat: "c1", run: "r1" };
  takeOpenEdits(doc);
  assert.equal(doc.history.entries.at(-1).tag ?? null, null);
  assert.deepEqual(doc.history.tag, { chat: "c1", run: "r1" });
});

test("a field without a hook is left and focused again, with its caret", () => {
  const doc = newDoc();
  const root = fakeRoot();
  watchOpenEdits({ doc }, root);
  const field = fakeField();
  root.fire("input", field);
  takeOpenEdits(newDoc());
  assert.deepEqual(field.calls, [], "not for another document");
  takeOpenEdits(doc);
  assert.deepEqual(field.calls, ["blur", "focus", [2, 2]]);
  takeOpenEdits(doc);
  assert.equal(field.calls.length, 3, "once");
  const search = fakeField({ matches: (s) => s.includes('[type="search"]') });
  root.fire("input", search);
  takeOpenEdits(doc);
  assert.deepEqual(search.calls, []);
});

test("an IME composition is waited for, not cut", async () => {
  const doc = newDoc();
  const root = fakeRoot();
  watchOpenEdits({ doc }, root);
  let taken = 0;
  registerEditor(doc, () => void taken++);
  const field = fakeField();
  root.fire("compositionstart", field);
  assert.equal(takeOpenEdits(doc), false);
  setTimeout(() => root.fire("compositionend", field), 60);
  assert.equal(await openEditsTaken(doc), true);
  assert.equal(taken, 1);
});

test("typing makes the document unsaved, Esc takes only that back", async () => {
  const doc = newDoc();
  let events = 0;
  doc.on("change", () => events++);
  doc.markTyped();
  doc.markTyped();
  assert.equal(doc.saved, false);
  assert.equal(events, 1);
  doc.unmarkTyped();
  assert.equal(doc.saved, true);
  doc.markTyped();
  doc.set(doc, { name: "x" });
  doc.unmarkTyped();
  assert.equal(doc.saved, false, "a real change stays unsaved");
  await doc.saving(async () => (doc.markTyped(), doc.written()));
  assert.equal(doc.saved, false, "typed during the save: not in the file");
});
