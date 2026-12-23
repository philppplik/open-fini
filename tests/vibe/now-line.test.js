// The line above the preview that says what the assistant is doing (ui/vibe/now-line.js), and icons that stay visible.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nowText } from "../../app/src/ui/vibe/now-line.js";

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

test("message actions, code copy and Stop do not wait for the mouse", () => {
  const css = ["vibe", "vibe-ui", "vibe-bubbles"].map((f) => readFileSync(new URL(`../../app/styles/${f}.css`, import.meta.url), "utf8")).join("\n");
  for (const name of ["of-vmsg__actions", "of-vact", "of-md__copy", "of-mchip", "of-composer__send", "of-plan__x"])
    for (const rule of css.split("\n").filter((l) => l.includes(name))) assert.doesNotMatch(rule, /opacity: 0[;\s}]|visibility: hidden/, rule.slice(0, 120));
});
