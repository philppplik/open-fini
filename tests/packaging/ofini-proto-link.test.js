// `ofini proto link` (cli/lib/proto-link.mjs, docs/cli.md ▸ Proto, task T14): the Code studio link against a project
// folder on disk: first sync, nothing to do on the second run, a token edited in the file reaches the design, hand
// edits outside and inside the markers, conflicts with exit code 1, --prefer and --overwrite, --status writes nothing.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../../cli/lib/main.mjs";

const KIT = readFileSync(new URL("../proto/fixtures/codegen/kit.json", import.meta.url), "utf8");
let dir;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "ofini-proto-link-"));
  writeFileSync(join(dir, "kit.json"), KIT);
  mkdirSync(join(dir, "web"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const sink = () => {
  const chunks = [];
  return { isTTY: false, write: (s) => (chunks.push(typeof s === "string" ? s : Buffer.from(s).toString("utf8")), true), text: () => chunks.join("") };
};
async function run(...argv) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, env: {}, cwd: dir, tmpdir: dir });
  return { code, out: stdout.text(), err: stderr.text() };
}
const p = (...x) => join(dir, ...x);
const read = (...x) => readFileSync(p(...x), "utf8");

test("proto link: status writes nothing; a sync writes the files and the design; a second run changes nothing", async () => {
  let r = await run("proto", "link", "kit.json", "web", "--status", "--json");
  assert.equal(r.code, 0, r.err);
  assert.ok(JSON.parse(r.out).files.some((f) => f.path === "proto/index.html" && f.status === "created"));
  assert.equal(existsSync(p("web", "tokens", "tokens.json")), false);
  r = await run("proto", "link", "kit.json", "web");
  assert.equal(r.code, 2, "the design must be written somewhere");
  r = await run("proto", "link", "kit.json", "web", "--in-place");
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(p("web", "tokens", "tokens.json")));
  assert.match(read("web", "tokens", "tokens.css"), /@ofini-proto begin tokens/);
  assert.match(read("web", "proto", "index.html"), /@ofini-proto begin/);
  assert.equal(JSON.parse(read("kit.json")).code.project.name, "web");
  r = await run("proto", "link", "kit.json", "web", "--in-place", "--json");
  const s = JSON.parse(r.out);
  assert.ok(s.files.every((f) => f.status === "unchanged"), JSON.stringify(s.files));
  assert.deepEqual([s.tokens.pushed, s.tokens.pulled], [[], []]);
});

test("proto link: a token edited in the file reaches the design; hand edits are kept; conflicts exit 1", async () => {
  const tf = p("web", "tokens", "tokens.json");
  const j = JSON.parse(readFileSync(tf, "utf8"));
  j.color.surface.$value = "#fafafa";
  writeFileSync(tf, JSON.stringify(j, null, 2));
  let r = await run("proto", "link", "kit.json", "web", "--in-place", "--json");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).tokens.pulled, ["color.surface"]);
  assert.match(read("web", "tokens", "tokens.css"), /#fafafa/);
  // the developer's code outside the markers and an edit inside a region
  const css = p("web", "proto", "styles.css");
  writeFileSync(css, `${readFileSync(css, "utf8").replace(/gap: \d+px/, "gap: 99px")}\n.mine { color: red; }\n`);
  r = await run("proto", "link", "kit.json", "web", "--in-place", "--json");
  assert.equal(JSON.parse(r.out).files.find((f) => f.path === "proto/styles.css").status, "edited");
  // the design changes the same region: conflict, nothing overwritten
  const m = JSON.parse(read("kit.json"));
  m.nodes.home.layout.gap = 77;
  writeFileSync(p("kit.json"), JSON.stringify(m));
  r = await run("proto", "link", "kit.json", "web", "--in-place", "--json");
  assert.equal(r.code, 1);
  assert.ok(JSON.parse(r.out).conflicts.some((c) => c.kind === "region" && c.path === "proto/styles.css"));
  assert.match(readFileSync(css, "utf8"), /gap: 99px/);
  r = await run("proto", "link", "kit.json", "web", "--in-place", "--overwrite");
  assert.equal(r.code, 0, r.err);
  const after = readFileSync(css, "utf8");
  assert.match(after, /gap: 77px/);
  assert.match(after, /\.mine \{ color: red; \}\n$/, "code outside the markers survives");
  // a token changed on both sides
  const k = JSON.parse(readFileSync(tf, "utf8"));
  k.color.text.$value = "#010101";
  writeFileSync(tf, JSON.stringify(k, null, 2));
  const d = JSON.parse(read("kit.json"));
  const vid = Object.keys(d.vars.items).find((id) => d.vars.items[id].name === "color/text");
  d.vars.items[vid].values.light = "#020202";
  writeFileSync(p("kit.json"), JSON.stringify(d));
  r = await run("proto", "link", "kit.json", "web", "--in-place", "--json");
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(r.out).conflicts.filter((c) => c.kind === "token").map((c) => c.path), ["color.text"]);
  r = await run("proto", "link", "kit.json", "web", "--in-place", "--prefer", "file");
  assert.equal(r.code, 0, r.err);
  const e = JSON.parse(read("kit.json"));
  assert.equal(e.vars.items[vid].values.light, "#010101");
});

test("proto link: paths outside the project are refused", async () => {
  const r = await run("proto", "link", "kit.json", "web", "--tokens", "../evil.json", "--dry-run");
  assert.notEqual(r.code, 0);
  assert.equal(existsSync(p("evil.json")), false);
});
