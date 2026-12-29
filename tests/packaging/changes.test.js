import assert from "node:assert/strict";
import test from "node:test";
import { addChanges, parseChanges, waitingChanges } from "../../scripts/changes.mjs";

const LOG = "# Changelog\r\n\r\n## [Unreleased]\r\n\r\n### Fixed\r\n- Old\r\n  goes on\r\n\r\n## [1.0.0] — First\r\n\r\n### Added\r\n- Start\r\n";

test("changes: files join the entries under Unreleased, other versions stay", () => {
  const out = addChanges(LOG, [parseChanges("### Fixed\n- A\n\n### Added\n- B\n  more\n"), parseChanges("### Fixed\r\n- C\r\n")]);
  assert.equal(out, "# Changelog\n\n## [Unreleased]\n\n### Added\n- B\n  more\n\n### Fixed\n- Old\n  goes on\n- A\n- C\n\n## [1.0.0] — First\n\n### Added\n- Start\n");
});

test("changes: works when nothing is under Unreleased yet", () => {
  const out = addChanges("# Changelog\n\n## [Unreleased]\n\n## [1.0.0] — First\n", [parseChanges("### Docs\n- D")]);
  assert.equal(out, "# Changelog\n\n## [Unreleased]\n\n### Docs\n- D\n\n## [1.0.0] — First\n");
});

test("changes: a text that would get lost is refused", () => {
  for (const bad of ["- no heading", "### Fixes\n- x", "### Fixed\nplain text", "### Fixed\n", ""]) assert.throws(() => parseChanges(bad, "changes/x.md"), /changes\/x\.md/);
});

test("changes: every waiting file of the repository is readable", async () => {
  await waitingChanges();
});
