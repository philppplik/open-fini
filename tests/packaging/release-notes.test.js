import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { absoluteLinks, changelogSection, foldPulls, noMentions, releaseNotes, releaseTitle, unwrap } from "../../scripts/release-notes.mjs";

const LOG = "# Changelog\r\n\r\n## [Unreleased]\r\n\r\n## [1.4.0] — apps and sound\r\n\r\n### Fixed\r\n- One thing that goes on\r\n  in the next line ([guide](docs/a.md)).\r\n- Two\r\n\r\n## [1.4.0-beta.1] — Preview\r\n\r\n- Old\r\n";

test("release notes: the section of exactly this version, with its theme in the title", () => {
  const s = changelogSection(LOG, "1.4.0");
  assert.equal(s.theme, "apps and sound");
  assert.ok(s.body.startsWith("### Fixed") && s.body.endsWith("- Two"));
  assert.equal(releaseTitle("1.4.0", s), "OpenFini 1.4.0 — Apps and sound");
  assert.equal(changelogSection(LOG, "1.4.0-beta.1").body, "- Old");
  assert.equal(changelogSection(LOG, "9.9.9"), null);
});

test("release notes: wrapped lines are joined, code and tables stay", () => {
  assert.equal(unwrap("- a\n  b\n- c\n\nd\ne"), "- a b\n- c\n\nd e");
  assert.equal(unwrap("```\na\nb\n```\nafter"), "```\na\nb\n```\nafter");
  assert.equal(unwrap("| a |\n| - |\ntext"), "| a |\n| - |\ntext");
});

test("release notes: links lead to the files of the tag, the pull requests are folded", () => {
  assert.equal(absoluteLinks("[g](docs/a.md) [x](https://x.y)", "v1.4.0"), "[g](https://github.com/philppplik/open-fini/blob/v1.4.0/docs/a.md) [x](https://x.y)");
  const pulls = "<!-- generated -->\n\n## What's Changed\n* feat: a\n\n**Full Changelog**: https://github.com/a/b/compare/v1...v2";
  assert.equal(foldPulls(pulls), "<details>\n<summary>Pull requests in this version</summary>\n\n* feat: a\n\n</details>\n\n[Compare all changes](https://github.com/a/b/compare/v1...v2)");
  const text = releaseNotes({ tag: "v1.4.0", section: changelogSection(LOG, "1.4.0"), install: "## Install\n\nHow", pulls });
  assert.ok(text.indexOf("## What's new") < text.indexOf("## Install") && text.indexOf("## Install") < text.indexOf("<details>"));
});

test("release notes: nobody is notified by an @word of the changelog", () => {
  assert.equal(noMentions("chat with @mentions, `@types/node`, a@b.c"), "chat with `@mentions`, `@types/node`, a@b.c");
});

test("release notes: highlights stand first and a long list of changes is folded", () => {
  const long = { theme: "x", body: `### Added\n- ${"many words ".repeat(200)}` };
  const highlights = [{ title: "Pads", text: "Play beats." }];
  const text = releaseNotes({ tag: "v1.4.0", section: long, install: "## Install", highlights });
  assert.ok(text.startsWith("## What's new\n\n- **Pads**: Play beats.\n\n<details>\n<summary>All changes in detail</summary>"));
  assert.ok(text.trimEnd().endsWith("## Install"));
  assert.ok(!releaseNotes({ tag: "v1.4.0", section: { theme: "x", body: "- Short" }, install: "## Install", highlights }).includes("<details>"));
});

test("release notes: every version of the changelog has a theme and a text", async () => {
  const log = await readFile(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  for (const [, version] of log.matchAll(/^## \[(\d[^\]]*)\]/gm)) {
    const s = changelogSection(log, version);
    assert.ok(s.theme && s.body, version);
  }
});
