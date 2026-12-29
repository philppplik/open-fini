import { test } from "node:test";
import assert from "node:assert/strict";
import { closeOpen, stableEnd } from "../../app/src/ui/vibe/stream-text.js";
import { lineOf, pointsOf } from "../../app/src/ui/vibe/run-line.js";
import { createTranscript, plain } from "../../app/src/ui/vibe/transcript.js";

test("streaming: only what can no longer change is final", () => {
  const cut = (s) => s.slice(0, stableEnd(s));
  assert.equal(cut("One.\n\nTwo"), "One.\n\n");
  assert.equal(cut("- a\n\n- b"), "", "a list may go on after a blank line");
  assert.equal(cut("1. a\n\n2. b"), "");
  assert.equal(cut("```\na\n\nb"), "", "not inside of code");
  assert.equal(cut("```\na\n\nb\n```\n\nEnd"), "```\na\n\nb\n```\n\n");
  assert.equal(stableEnd("One.\n\nTwo.\n\nThree", 6), 12, "goes on from the last cut");
});

test("streaming: no stray Markdown signs while a word is written", () => {
  assert.equal(closeOpen("A **bold"), "A **bold**");
  assert.equal(closeOpen("A **bold*"), "A **bold**");
  assert.equal(closeOpen("A **"), "A ");
  assert.equal(closeOpen("Run `npm"), "Run `npm`");
  assert.equal(closeOpen("See [the guide](https://exa"), "See the guide");
  assert.equal(closeOpen("```\n**x"), "```\n**x");
  assert.equal(closeOpen("**a** done"), "**a** done");
});

const status = (state, more = {}) => ({ state, progress: { ms: 65000, steps: 3 }, ...more });
const now = { text: "Placing the headline", step: "Step 1 of 3" };

test("the state line: what happens, and an honest word after a silence", () => {
  assert.deepEqual(lineOf({ status: status("calling"), now }), { tone: "work", text: "Placing the headline", more: "Step 1 of 3", time: "1:05", hint: "", act: null, other: false });
  assert.equal(lineOf({ status: status("thinking"), now, quiet: 5000 }).hint, "");
  assert.match(lineOf({ status: status("thinking"), now, quiet: 25000 }).hint, /^Quiet for 0:25/);
  assert.match(lineOf({ status: status("thinking"), now, quiet: 100000 }).hint, /^Nothing heard .* 1:40/);
  assert.match(lineOf({ status: status("calling"), now, quiet: 40000 }).hint, /running for 0:40/);
  const net = lineOf({ status: status("network", { until: 12000, category: "network" }), now, at: 0 });
  assert.deepEqual([net.tone, net.act, net.more], ["wait", "retry", "No connection to the AI service. Next try in 12 s. Nothing is lost."]);
  assert.deepEqual([lineOf({ status: status("approval"), now }).tone, lineOf({ status: status("question"), now }).act], ["ask", "show"]);
});

test("plan and points: the plan counts, without one the points", () => {
  const points = [{ status: "done" }, { status: "open" }, { status: "dropped" }];
  assert.deepEqual([pointsOf({ plan: [], ledger: { points, steps: [] } })].map((p) => [p.done, p.total]), [[1, 2]]);
  assert.equal(pointsOf({ plan: [{ status: "active" }], ledger: { points } }).total, 1);
  assert.equal(pointsOf({ plan: [], ledger: null }).total, 0);
});

test("the live transcript: text grows in one line, steps change their state", () => {
  const log = createTranscript((c) => `Doing ${c.name}`);
  const feed = (...list) => list.forEach((e) => log.feed(e));
  feed({ type: "step" }, { type: "text", delta: "I **start** " }, { type: "text", delta: "now." });
  feed({ type: "tool_start", id: "1", name: "add_text", input: {} }, { type: "tool_start", id: "2", name: "update_plan", input: {} }, { type: "tool_end", id: "1", result: "ok" });
  feed({ type: "text", delta: "Half a sen" }, { type: "retry" }, { type: "steer", text: "Bigger\n\n[Vibe context]\nx" }, { type: "tool_start", id: "3", name: "slow", input: {} });
  log.settle();
  assert.deepEqual(log.lines.map((l) => [l.kind, l.text, l.state]), [["text", "I start now.", undefined], ["step", "Doing add_text", "ok"], ["you", "Bigger", undefined], ["step", "Doing slow", "aborted"]]);
  assert.equal(plain("## Title\n- a [link](http://x) `code`"), "Title a link code");
});
