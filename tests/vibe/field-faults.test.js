// Faults from real use (numbers of 72 runs): a log without a version, jobs cut off by a number, the same failing call 45 times.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedChat, rect } from "./scripted.js";
import { layers } from "./helpers.js";
import { vibeStore } from "../../app/src/vibe/store.js";
import { LEVELS } from "../../app/src/vibe/run-control.js";
import { buildLabel } from "../../app/src/core/env.js";

/** Just enough of IndexedDB for core/storage.js. */
function fakeDb() {
  const m = new Map();
  const later = (o, k) => (setTimeout(() => o[k]?.(), 0), o);
  const store = { get: (k) => ({ result: m.get(k) }), put: (v, k) => (m.set(k, structuredClone(v)), {}), delete: (k) => (m.delete(k), {}) };
  return { open: () => later({ result: { transaction: () => later({ objectStore: () => store }, "oncomplete") } }, "onsuccess") };
}

test("the AI log names version and commit", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ version: "1.4.0", commit: "42efde2612345", buildId: "x" })));
  assert.equal(await buildLabel(), "1.4.0+42efde2");
  globalThis.indexedDB = fakeDb();
  t.after(() => delete globalThis.indexedDB);
  const L = await import("../../app/src/vibe/ai-log.js");
  const log = L.createRunLog();
  log.start({ chat: "build-test", model: "m" });
  await L.recordRun(log.finish({ stopReason: "end" }));
  const run = (await L.loadAiLog()).find((r) => r.chat === "build-test");
  assert.equal(run.build, "1.4.0+42efde2");
  assert.match(L.aiLogMarkdown(L.exportAiLog([run])), /steps 0 · build 1\.4\.0\+42efde2/);
});

const USUAL = { ...LEVELS.balanced };
const small = (t, level) => {
  Object.assign(LEVELS.balanced, level);
  t.after(() => Object.assign(LEVELS.balanced, USUAL));
};

test("the limit of a level does not stop a job that makes progress", async (t) => {
  small(t, { steps: 10 });
  const c = scriptedChat((n) => (n <= 47 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send("Build 47 boxes");
  assert.equal(c.last().reason, "answered");
  assert.equal(layers(c.app).length, 47);
  assert.ok(!JSON.stringify(c.provider.requests.at(-1).messages).includes("nearly used up"));
});

test("…but one that only looks around, and tokens grow four times at most", async (t) => {
  small(t, { steps: 10 });
  const c = scriptedChat((n) => ({ calls: [n < 5 ? rect(n) : { name: "find_tools", input: { query: `thing ${n}` } }] }));
  await c.session.send("Look at everything");
  assert.equal(c.last().reason, "budget");
  assert.equal(c.provider.requests.length, 20);
  assert.match(c.last().message, /limit of this run is used up/);
  small(t, { steps: 400, tokens: 11_000 });
  const d = scriptedChat((n) => ({ calls: [rect(n)] }));
  await d.session.send("Boxes for ever");
  assert.equal(d.last().reason, "budget");
  assert.equal(d.provider.requests.length, 50);
});

test("a limit of the person stops, says whose it is, and one click goes on without it", async () => {
  await vibeStore.saveSettings({ runSteps: 10 });
  const c = scriptedChat((n) => (n <= 30 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send("Build 30 boxes");
  assert.equal(c.provider.requests.length, 10);
  assert.match(c.last().message, /your own limit for one run is reached \(10 steps\)\. Everything so far is kept/);
  assert.equal(c.session.chat.run.ownLimit, "runSteps");
  assert.equal(c.session.resumable?.ownLimit, "runSteps", "a chat that is opened after the run paused offers to go on");
  await c.session.liftLimit();
  assert.equal(vibeStore.settings.runSteps, null);
  assert.equal(c.last().reason, "answered");
  assert.equal(layers(c.app).length, 30);
  assert.equal(c.session.chat.run.ownLimit, undefined);
});

test("generate_asset takes numbers and lists sent as text", async () => {
  const inputs = [
    { kind: "confetti", width: "400", height: "300px", count: "12", colors: '["#ff0000","#00ff00"]' },
    { kind: "Triangles", width: "200", colors: "#ff0000, #00ff00", x: "100", y: "100", cell: "40" },
    { kind: "dots", width: 200, colors: "#ff0000", cell: "20" },
  ];
  const c = scriptedChat((n) => (inputs[n - 1] ? { calls: [{ name: "generate_asset", input: inputs[n - 1] }] } : { text: "ok" }));
  const ends = [];
  c.session.on("event", (e) => e.type === "tool_end" && ends.push(e));
  const starts = [];
  c.session.on("event", (e) => e.type === "tool_start" && starts.push(e.input));
  await c.session.send("Patterns");
  // the SVG importer behind it needs a browser; the arguments have arrived by then (tests/vibe/design-assist.test.js goes on from there)
  for (const e of ends) assert.doesNotMatch(JSON.stringify(e.result), /Invalid input/);
  assert.deepEqual(starts[0], { kind: "confetti", width: 400, height: 300, count: 12, colors: ["#ff0000", "#00ff00"] });
  assert.deepEqual(starts[1].colors, ["#ff0000", "#00ff00"]);
});

test("the same mistake with one tool, always with other values, gets a different hint after three times and ends soon", async () => {
  const c = scriptedChat((n) => ({ calls: [{ name: "generate_asset", input: { kind: "qr", width: 100 + n } }] }));
  const ends = [];
  c.session.on("event", (e) => e.type === "tool_end" && ends.push(JSON.stringify(e.result)));
  await c.session.send("A pattern");
  assert.ok(ends.length <= 14, `${ends.length} calls`);
  assert.doesNotMatch(ends[2], /Do this step without/);
  assert.match(ends[3], /failed 4 times for the same reason[\s\S]*Do this step without generate_asset/);
  assert.equal(c.last().reason, "no_progress");
});

test("a failing call between others is not run a fourth time; after a change it may work", async () => {
  const bad = { name: "delete_layers", input: { ids: ["nope"] } };
  const look = (n) => ({ name: "find_tools", input: { query: `word ${n}` } });
  const c = scriptedChat((n) => (n <= 8 ? { calls: [n % 2 ? bad : look(n)] } : n === 9 ? { calls: [rect(1)] } : n === 10 ? { calls: [bad] } : { text: "ok" }));
  c.session.setOverrides({ approval: "auto" });
  const ends = [];
  c.session.on("event", (e) => e.type === "tool_end" && e.name === "delete_layers" && ends.push(JSON.stringify(e.result)));
  await c.session.send("x");
  assert.deepEqual(ends.map((x) => /Not run: this identical call/.test(x)), [false, false, false, true, false]);
});
