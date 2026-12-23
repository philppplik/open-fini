// The assistant's asset tools on a Proto design, without a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { starterModel } from "../../app/src/proto/host.js";
import { createSources } from "../../app/src/assets/sources.js";
import { createAssetCache } from "../../app/src/assets/cache.js";
import { bundledSource } from "../../app/src/assets/bundled.js";
import { readFile } from "node:fs/promises";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { lint } from "../../app/src/engine/proto/lint.js";

function setup() {
  const doc = new Doc({ name: "Design", studio: "proto", width: 800, height: 600, pages: 1 });
  doc.office = new OfficeProject(starterModel({ starter: "phone", title: "Design" }), "proto");
  doc.history.clear();
  const app = { doc, docs: [doc], prefs: {}, studio: "proto", protoUI: null, on() {}, emit() {}, toast() {}, setPref() { throw new Error("a tool must not change preferences"); } };
  app.assetSources = createSources(app, { builtin: false, cache: createAssetCache({ store: { get: async () => null, set: async () => {}, clear: async () => {} } }) });
  app.assetSources.register(bundledSource({ load: (n) => readFile(`app/vendor/shoelace/assets/icons/${n}.svg`, "utf8") }));
  app.assetSources.register({ id: "web", name: "Web", online: true, search: async () => assert.fail("asked while off"), load: async () => null });
  app.assetSources.register({ id: "by", name: "By", search: async () => ({ items: [{ ref: "a", credit: { name: "a", set: "By", license: "CC-BY-4.0", author: "Someone" } }] }), find: async () => ({ ref: "a", credit: { name: "a", set: "By", license: "CC-BY-4.0", author: "Someone" } }), load: async () => ({ svg: '<svg viewBox="0 0 2 2"><path d="M0 0h2v2z"/></svg>', mono: true }) });
  const tools = new Map(createOpenFiniTools(app, {}).map((t) => [t.name, t]));
  return { app, doc, run: (name, args = {}) => tools.get(name).run(args, {}), tools };
}

test("search, place, credits: sources that are off are named, never asked", async () => {
  const { doc, run, tools } = setup();
  assert.ok(tools.get("search_assets").readOnly && !tools.get("place_asset").readOnly);
  const found = await run("search_assets", { query: "camera", limit: 3 });
  assert.equal(found.sources[0].items[0].id, "openfini:camera");
  assert.match(found.unavailable[0], /Web is off/);
  assert.equal(doc.history.entries.length, 0);

  const placed = await run("place_asset", { id: "openfini:camera", x: 50, y: 60, size: 32, color: "#ff0000" });
  assert.equal(doc.history.entries.length, 1);
  const m = doc.office.model;
  assert.equal(m.nodes[placed.ids[0]].name, "camera");
  assert.match(JSON.stringify(Object.values(m.nodes).filter((n) => n.parent === placed.ids[0])), /#ff0000/i);
  await assert.rejects(run("place_asset", { id: "web:x" }), /switched off/);
  await assert.rejects(run("place_asset", { id: "nope" }), /Search first/);
  await assert.rejects(run("place_asset", { id: "openfini:camera", parent: "n404" }), /no frame/);

  const by = await run("place_asset", { id: "by:a" });
  assert.match(by.note, /name the author/);
  const list = await run("list_asset_credits");
  assert.deepEqual([list.assets, list.needCredit], [2, ["a"]]);
  assert.match(list.credits, /Bootstrap Icons: camera/);
  const issues = lint(doc.office.model, { rules: ["license-credit"] }).issues;
  assert.deepEqual(issues.map((i) => i.severity), ["info"]);
});
