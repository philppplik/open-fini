// The database of generated apps (app/src/appdata): the engine with the real SQLite build, what stays out of exports,
// and that writing data is not an edit of the project.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import init from "../../app/vendor/sqlite/sqlite3.js";
import { createEngine, MAX_ROWS } from "../../app/src/appdata/worker.js";
import { DB_PATH, appMeta, usesData } from "../../app/src/appdata/module.js";
import { simpleApp, nodeApp } from "../../app/src/appdata/templates.js";
import { Doc } from "../../app/src/core/doc.js";
import { ensureWeb } from "../../app/src/core/web.js";
import { buildSite } from "../../app/src/engine/web/site.js";
import { buildPreview } from "../../app/src/engine/web/index.js";

const file = (p) => readFileSync(new URL(`../../${p}`, import.meta.url));
// Node cannot fetch files: hand the library its own WebAssembly file
const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(file("app/vendor/sqlite/sqlite3.wasm"), { headers: { "content-type": "application/wasm" } });
const sqlite3 = await init({ print() {}, printErr() {} });
globalThis.fetch = realFetch;

function project(files) {
  const doc = new Doc({ name: "App", width: 800, height: 600, studio: "code" });
  return ensureWeb(doc, files);
}

test("engine: stores rows, reads them back after export and reopen", () => {
  const a = createEngine(sqlite3);
  assert.equal(a.exec("CREATE TABLE n (id INTEGER PRIMARY KEY, text TEXT)").dirty, true);
  const { result } = a.exec("INSERT INTO n (text) VALUES (?)", ["it's <b>"]);
  assert.equal(result.id, 1);
  assert.equal(result.changes, 1);
  assert.equal(a.exec("SELECT * FROM n").dirty, false);
  const bytes = a.export();
  a.close();
  const b = createEngine(sqlite3, bytes);
  assert.deepEqual(b.exec("SELECT * FROM n").result.rows.map((r) => ({ ...r })), [{ id: 1, text: "it's <b>" }]);
  assert.equal(b.exec("INSERT INTO n (text) VALUES (:t)", { t: "two" }).result.id, 2, "a reopened database can grow");
  b.close();
});

test("engine: a failed transaction leaves nothing behind, an open one is taken back", () => {
  const e = createEngine(sqlite3);
  e.exec("CREATE TABLE n (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
  assert.throws(() => e.batch([["INSERT INTO n (text) VALUES (?)", ["a"]], ["INSERT INTO n (text) VALUES (?)", [null]]]), /NOT NULL/);
  assert.throws(() => e.exec("BEGIN; INSERT INTO n (text) VALUES ('x')"), /left open/);
  assert.equal(e.exec("SELECT count(*) AS n FROM n").result.rows[0].n, 0);
  e.batch([["INSERT INTO n (text) VALUES (?)", ["a"]], ["INSERT INTO n (text) VALUES (?)", ["b"]]]);
  assert.equal(e.exec("SELECT count(*) AS n FROM n").result.rows[0].n, 2);
  e.close();
});

test("engine: no other databases, bounded results, a broken file is refused", () => {
  const e = createEngine(sqlite3);
  assert.throws(() => e.exec("ATTACH DATABASE 'other.db' AS o"), /too many attached|attach/i);
  assert.throws(() => e.exec(`WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x <= ${MAX_ROWS}) SELECT x FROM c`), /more than/);
  e.close();
  assert.throws(() => createEngine(sqlite3, new Uint8Array(8192).fill(65)), /not a database|SQLITE_NOTADB/i);
});

test("writing data is not an edit: no events, but the document is changed", () => {
  const web = project(simpleApp("Notes"));
  const seen = [];
  for (const ev of ["change", "tree", "live"]) web.on(ev, () => seen.push(ev));
  const { rev } = web;
  web.setData(DB_PATH, new Uint8Array([1, 2, 3]));
  assert.deepEqual(seen, []);
  assert.equal(web.rev, rev);
  assert.deepEqual([...web.bytes(DB_PATH)], [1, 2, 3]);
});

test("the person's data is never part of a published site", async () => {
  const web = project(simpleApp("Notes"));
  web.setData(DB_PATH, new Uint8Array([1]));
  const site = await buildSite(web.source, {});
  const paths = site.files.map((f) => f.path);
  assert.ok(paths.includes("data.js"));
  assert.ok(!paths.some((p) => p.startsWith("data/") || p.startsWith(".openfini")), paths.join());
});

test("templates: recognized as apps, names are escaped, the simple one builds without problems", () => {
  const web = project(simpleApp('A <b> & "c"'));
  assert.equal(appMeta(web).kind, "simple");
  assert.ok(usesData(web));
  assert.ok(web.text("index.html").includes("<title>A &lt;b&gt; &amp; &quot;c&quot;</title>"));
  assert.deepEqual(buildPreview(web.source, "index.html", { makeScriptUrl: () => "data:,", makeAssetUrl: () => "data:," }).diagnostics, []);
  const node = nodeApp('Müller’s "Club"');
  assert.equal(JSON.parse(node["package.json"]).name, "muller-s-club");
  assert.equal(appMeta(project(node)).kind, "node");
  for (const v of Object.values({ ...JSON.parse(node["package.json"]).dependencies, ...JSON.parse(node["package.json"]).devDependencies })) assert.match(v, /^\d+\.\d+\.\d+$/, "exact versions");
});

const SHA256 = {
  "app/vendor/sqlite/sqlite3.js": "c4c41428a69c7c34a38f36cc87c7ddd511250ee5bd5a9f03c53d787ade5a69f4",
  "app/vendor/sqlite/sqlite3.wasm": "179b9ead9276152427a51ff88a9e670fb35a13ff432713f9fdf0a4788ecdb3b5",
};
test("vendored SQLite matches the checksums in THIRD_PARTY_NOTICES.md and loads on demand", async () => {
  const notices = file("THIRD_PARTY_NOTICES.md").toString("utf8");
  for (const [p, sum] of Object.entries(SHA256)) {
    assert.equal(createHash("sha256").update(file(p)).digest("hex"), sum, p);
    assert.ok(notices.includes(sum), `${p} recorded`);
  }
  const { groupOf } = await import("../../scripts/check-size.mjs");
  assert.equal(groupOf("vendor/sqlite/sqlite3.wasm"), "on-demand");
});
