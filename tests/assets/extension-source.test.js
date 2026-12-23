// Asset sources of extensions: the example runs against the real source adapter, and hostile answers are contained.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extensionSource } from "../../app/src/assets/extension-source.js";
import { createSources } from "../../app/src/assets/sources.js";
import { createAssetCache } from "../../app/src/assets/cache.js";
import { validateManifest } from "../../app/src/extensions/manifest.js";
import { checkPermission, classifyTool } from "../../app/src/extensions/permissions.js";
import { RUNTIME_SRC } from "../../app/src/extensions/runtime-src.js";

const EXT = { id: "acme.icons", name: "Acme" };
function registry(handlers, decl = { id: "main", name: "Acme Icons" }) {
  const app = { prefs: {}, setPref(k, v) { this.prefs[k] = v; } };
  const r = createSources(app, { builtin: false, cache: createAssetCache({ store: { get: async () => null, set: async () => {}, clear: async () => {} } }) });
  // answers cross the sandbox as plain data
  r.register(extensionSource(EXT, decl, async (op, arg) => structuredClone(await handlers[op](arg))));
  return r;
}

test("the example source answers searches and its icons pass the gate", async () => {
  const code = await readFile("sdk/examples/icon-source/main.js", "utf8");
  let def;
  await new Function(`${code}; return activate;`)()({ assets: { registerSource: async (d) => void (def = d) } });
  const r = registry(def, def);
  const [g] = await r.search({ query: "tea" });
  assert.deepEqual(g.items.map((i) => [i.id, i.credit.license, i.credit.source]), [["ext:acme.icons:campfire:mug", "CC0-1.0", "ext:acme.icons:campfire"]]);
  const a = await r.asset(await r.find("ext:acme.icons:campfire:mug"), { color: "#ff0000" });
  assert.ok(a.mono && a.svg.match(/<path/g).length === 1);
  assert.equal((await r.search({ query: "" }))[0].items.length, 4);
});

test("answers of an extension are untrusted", async () => {
  const r = registry({
    search: () => ({ items: [{ id: "x", name: "a\u202e<img>", source: "openfini", license: "MIT", url: "javascript:alert(1)" }, { id: { toString: 1 } }, "junk", null], more: "yes" }),
    load: () => ({ svg: '<svg viewBox="0 0 2 2" onload="alert(1)"><script>alert(1)</script><path d="M0 0h1v1z"/></svg>' }),
  });
  const [g] = await r.search({ query: "x" });
  assert.equal(g.items.length, 1);
  assert.equal(g.items[0].credit.source, "ext:acme.icons:main");
  assert.ok(!("url" in g.items[0].credit) && g.more === false);
  assert.doesNotMatch((await r.asset(g.items[0])).svg, /script|onload/);
  for (const load of [() => null, () => 5, () => ({ svg: {} }), () => "<p>hi</p>"]) await assert.rejects(registry({ search: () => [], load }).asset({ source: "ext:acme.icons:main", ref: "x" }), (e) => e.name === "AssetError");
});

test("registering needs the permission; the assistant's asset tools are not for extensions", () => {
  assert.equal(checkPermission(["document.write"], "assets.registerSource").needed, "assets");
  assert.equal(checkPermission(["assets"], "assets.registerSource").ok, true);
  assert.equal(classifyTool({ name: "place_asset" }), "denied");
  assert.equal(classifyTool({ name: "search_assets", readOnly: true }), "denied");
  const m = validateManifest({ id: "acme.icons", name: "Acme", version: "1.0.0", engines: { openfini: ">=1.0.0" }, main: "main.js", activationEvents: ["onAssets"], permissions: ["assets"] }, { hostVersion: "1.4.0" });
  assert.deepEqual(m.errors, []);
  assert.match(RUNTIME_SRC, /asset\.run/);
});
