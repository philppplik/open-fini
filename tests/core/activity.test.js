// The list of what the app is busy with (core/activity.js): nothing flickers, nothing is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { Activity, STAY, WAIT } from "../../app/src/core/activity.js";

const setup = (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const a = new Activity();
  let changes = 0;
  a.on("change", () => changes++);
  return { a, tick: (ms) => t.mock.timers.tick(ms), changes: () => changes };
};

test("short work is never shown", (t) => {
  const { a, tick, changes } = setup(t);
  const x = a.begin({ label: "Quick" });
  tick(WAIT - 1);
  x.end();
  tick(5000);
  assert.equal(changes(), 0);
  assert.deepEqual(a.list, []);
});

test("what is shown stays long enough to be read, and goes once", (t) => {
  const { a, tick, changes } = setup(t);
  const x = a.begin({ label: "Opening" });
  tick(WAIT);
  assert.equal(a.list.length, 1);
  tick(10);
  x.end();
  x.end();
  assert.equal(a.list.length, 1);
  tick(STAY);
  assert.equal(a.list.length, 0);
  assert.equal(changes(), 2);
});

test("progress is clamped, does not go back, and starts again with a new label", (t) => {
  const { a, tick } = setup(t);
  const x = a.begin({ label: "One" });
  tick(WAIT);
  const p = () => a.list[0].progress;
  assert.equal(p(), null);
  x.update({ progress: 0.5 });
  x.update({ progress: 0.2 });
  assert.equal(p(), 0.5);
  x.update({ progress: 7 });
  assert.equal(p(), 1);
  x.update({ label: "Two" });
  assert.equal(p(), null);
  x.update({ progress: 0.1 });
  x.update({ progress: null });
  assert.equal(p(), null);
});

test("cancel is asked once and the entry says that it is stopping", (t) => {
  const { a, tick } = setup(t);
  let asked = 0;
  a.begin({ label: "Export", cancel: () => asked++ });
  a.begin({ label: "No way back" });
  tick(WAIT);
  a.list[0].cancel();
  a.list[0].cancel();
  assert.equal(asked, 1);
  assert.equal(a.list[0].stopping, true);
  assert.equal(a.list[1].cancel, undefined);
});

test("run ends after an error; painted() shows at once", async () => {
  const a = new Activity();
  let drawn = 0;
  a.painter = async () => void (drawn = a.list.length);
  await assert.rejects(a.run({ label: "Broken" }, async (x) => {
    await x.painted();
    throw new Error("no");
  }), /no/);
  assert.equal(drawn, 1);
  await new Promise((r) => setTimeout(r, STAY + 50));
  assert.equal(a.list.length, 0);
});
