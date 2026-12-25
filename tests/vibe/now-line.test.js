// What the assistant is doing in plain words (ui/vibe/now-text.js, places.js), and icons that stay visible.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { doing, nowText } from "../../app/src/ui/vibe/now-text.js";
import { announcer } from "../../app/src/ui/announce.js";
import { nameOf, pageOf, placeOfCall, placeOfStep } from "../../app/src/ui/vibe/places.js";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { Checkpoints } from "../../app/src/vibe/checkpoints.js";
import { OfficeProject, commitOffice } from "../../app/src/core/office.js";
import { Doc } from "../../app/src/core/doc.js";
import { fakeApp } from "./helpers.js";

const call = (name, input) => ({ last: { type: "tool_start", name, input } });

test("plain words for files and tools; the step of the plan leads", () => {
  assert.equal(nowText(call("write_file", { path: "style.css" })).text, "Working on the look");
  assert.equal(nowText(call("edit_file", { path: "data/db.mjs" })).text, "Working on the data");
  assert.equal(nowText(call("constructor")).text, "Working on it");
  const plan = [{ text: "Add tasks", status: "done" }, { text: "Sort by date", status: "active" }];
  assert.deepEqual(nowText({ plan, ...call("write_file", { path: "app.js" }) }), { text: "Sort by date", step: "Step 2 of 2", detail: "Working on what it does" });
  assert.equal(nowText({ plan, fixing: { state: "checking" } }).text, "Checking the app");
  assert.equal(nowText({ plan, waiting: true }).text, "Waiting for your answer");
});

test("what is placed or changed, by its name and page", () => {
  const doc = new Doc({ name: "D", pages: 2 });
  const [one, two] = doc.pages;
  const node = doc.insert({ id: "n1", type: "rect", name: "Logo", x: 0, y: 0, w: 9, h: 9 }, two.root);
  assert.equal(doing({ name: "add_text", input: { text: "Summer", fontSize: 64 } }, doc, two), "Placing the headline on page 2");
  assert.equal(doing({ name: "add_shape", input: { type: "ellipse" } }, doc, one), "Placing a circle on page 1");
  assert.equal(doing({ name: "set_style", input: { ids: [node.id], fill: "#f00" } }, doc, one), "Working on the look of “Logo” on page 2");
  assert.equal(doing({ name: "delete_layers", input: { ids: ["a", "b"] } }, doc), "Removing 2 objects");
  assert.equal(doing({ name: "call_tool", input: { name: "slides_set_text", args: { slide: 3 } } }), "Changing a slide on slide 3".replace("a slide", "a text"));
  assert.equal(doing({ name: "world_create", input: { objects: [{ type: "box", name: "Tower" }] } }), "Placing “Tower”");
  assert.equal(doing({ name: "world_edit", input: { objects: ["Ball", "Cube"] } }), "Changing 2 objects");
  assert.equal(doing({ name: "world_light", input: {} }), "Setting up the light");
  assert.equal(doing({ name: "mcp_github__create_issue", input: {} }), "Using a connected service");
  assert.equal(nameOf(doc, node.id), "Logo");
  assert.deepEqual(pageOf(doc, node.id), { kind: "page", n: 2 });
  assert.deepEqual(placeOfCall("set_style", { ids: [node.id, "gone"] }, doc).ids, [node.id]);
});

test("no tool name ever reaches the person", () => {
  for (const tool of createOpenFiniTools(fakeApp(), { attachments: () => [] })) {
    const text = doing({ name: tool.name, input: {} });
    assert.ok(text && !text.includes("_") && !text.includes("{") && !/undefined/.test(text), `${tool.name}: ${text}`);
  }
});

test("the place of a finished step: cells and paragraphs", () => {
  const run = (kind, model, next) => {
    const doc = new Doc({ name: "D" });
    doc.office = new OfficeProject(model, kind);
    const steps = new Checkpoints({ docs: [doc] }, { stepDocs: () => [] });
    const rec = steps.begin({ chat: "c", run: "r", name: "x" });
    doc.history.tag = rec.tag;
    commitOffice(doc, "x", next);
    return placeOfStep(rec.end(), { steps: [] }, doc);
  };
  const sheet = (cells) => ({ sheets: [{ id: "s1", name: "S", cells }] });
  assert.deepEqual(run("sheet", sheet({ A1: { v: 1 } }), sheet({ A1: { v: 1 }, B2: { v: 2 }, C3: { v: 3 } })).cells, { sheet: "s1", r0: 1, c0: 1, r1: 2, c1: 2 });
  const p = (...l) => ({ blocks: l.map((text) => ({ type: "paragraph", runs: [{ text }] })) });
  assert.deepEqual(run("document", p("a", "b", "c"), p("a", "x", "y", "c")).blocks, [1, 3]);
});

test("a screen reader hears the latest text, not every one", async () => {
  const said = [];
  const say = announcer((s) => said.push(s), 40);
  say("one");
  say("two");
  say("three");
  assert.deepEqual(said, ["one"]);
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(said, ["one", "three"]);
  say("urgent", true);
  say("");
  assert.deepEqual(said, ["one", "three", "urgent", ""]);
});

test("message actions, code copy and Stop do not wait for the mouse", () => {
  const css = ["vibe", "vibe-ui", "vibe-bubbles"].map((f) => readFileSync(new URL(`../../app/styles/${f}.css`, import.meta.url), "utf8")).join("\n");
  for (const name of ["of-vmsg__actions", "of-vact", "of-md__copy", "of-mchip", "of-composer__send", "of-plan__x"])
    for (const rule of css.split("\n").filter((l) => l.includes(name))) assert.doesNotMatch(rule, /opacity: 0[;\s}]|visibility: hidden/, rule.slice(0, 120));
});
