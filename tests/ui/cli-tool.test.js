import test from "node:test";
import assert from "node:assert/strict";
import { describe } from "../../app/src/ui/cli-tool.js";
import { groupSections } from "../../app/src/ui/settings-nav.js";

test("Settings offers what helps in each state of the command line tool", () => {
  const s = (state, more = {}) => describe({ state, method: "windows", onPath: true, ...more });
  assert.deepEqual([s("installed").ok, s("installed").actions], [true, ["repair", "remove"]]);
  assert.equal(s("installed", { onPath: false }).ok, false);
  assert.deepEqual(s("missing").actions, ["install"]);
  assert.deepEqual(s("broken").actions, ["repair", "remove"]);
  assert.deepEqual(s("outdated").actions, ["repair", "remove"]);
  for (const x of [s("move"), s("conflict"), s("portable"), describe(null)]) assert.deepEqual([x.ok, x.actions], [false, []]);
  // files of an administrator or a package manager are not ours to change
  for (const x of [s("installed", { method: "msi" }), s("managed", { method: "package" })]) assert.deepEqual([x.ok, x.actions], [true, []]);
  assert.deepEqual(s("broken", { method: "msi" }).actions, []);
});

test("the section sits under Advanced", () => {
  assert.equal(groupSections([{ id: "commandline" }])[0].id, "advanced");
});
