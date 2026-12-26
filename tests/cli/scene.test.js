// `ofini scene` end to end: list, new, add, fill and its errors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));
const run = (cwd, ...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test("a video from templates in the terminal", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ofini-scene-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = JSON.parse(run(dir, "scene", "templates", "--query", "Bauchbinde", "--json").out);
  assert.ok(list.templates.some((l) => l.startsWith("slab")));

  const made = JSON.parse(run(dir, "scene", "new", "event", "party", "--format", "vertical", "day=12", "title=Night\\nmarket", "--json").out);
  assert.equal(made.file, "party.ofini");
  assert.equal(made.controls.find((c) => c.id === "title").value, "Night\nmarket");
  assert.match(run(dir, "info", "party.ofini").out, /1080×1920/);

  const added = JSON.parse(run(dir, "scene", "add", "party.ofini", "a-sticker", "--at", "2", "--x", "300", "--json").out);
  const both = JSON.parse(run(dir, "scene", "fill", "party.ofini", "--json").out);
  assert.equal(both.length, 2);
  const set = run(dir, "scene", "fill", "party.ofini", "text=Wow", "--clip", added.clip, "-o", "b.ofini");
  assert.equal(set.code, 0, set.err);
  assert.equal(JSON.parse(run(dir, "scene", "fill", "b.ofini", "--clip", added.clip, "--json").out)[0].controls.find((c) => c.id === "text").value, "Wow");

  for (const [args, message] of [
    [["scene", "new", "nope", "x.ofini"], /no template “nope”/],
    [["scene", "new", "event", "party.ofini"], /exist/],
    [["scene", "new", "event", "x.ofini", "dya=1"], /no control “dya”/],
    [["scene", "fill", "party.ofini", "text=x"], /--clip/],
    [["scene", "fill", "party.ofini", "oops"], /name=value/],
  ]) {
    const r = run(dir, ...args);
    assert.notEqual(r.code, 0, args.join(" "));
    assert.match(r.err, message);
  }
});
