import test from "node:test";
import assert from "node:assert/strict";
import { buildItems, filterItems } from "../../app/src/ui/extensions/items.js";

const entry = (id, over = {}) => ({ id, name: id, description: `About ${id}`, version: "1.0.0", engines: ">=0.4.0", permissions: [], studios: ["layout"], panels: ["Panel"], commands: ["Do it"], file: "packages/x.ofext", ...over });
const ext = (id, over = {}) => ({ id, name: id, valid: true, state: "inactive", rec: { files: {}, granted: [] }, manifest: { version: "1.0.0", description: "Mine", permissions: [], contributes: { commands: [], panels: [{ id: "p", title: "P", studios: ["code"] }], vibeTools: [] } }, ...over });

test("catalog and installed extensions become one list", () => {
  const items = buildItems([entry("a.a"), entry("a.b"), entry("a.c", { version: "2.0.0" })], [ext("a.b"), ext("a.c"), ext("x.own"), ext("x.bad", { valid: false, manifest: null })], { hostVersion: "1.0.0" });
  assert.deepEqual(items.map((i) => [i.id, i.state]), [["a.a", "available"], ["a.b", "installed"], ["a.c", "update"], ["x.own", "installed"], ["x.bad", "broken"]]);
  assert.equal(buildItems([entry("a.b")], [ext("a.b", { state: "disabled" })])[0].state, "off");
});

test("texts follow the language and fall back to English", () => {
  const e = entry("a.a", { text: { de: { name: "Deutsch", description: "Auf Deutsch", panels: ["Feld"], commands: ["Los"] } } });
  assert.equal(buildItems([e], [], { tag: "de-AT" })[0].name, "Deutsch");
  assert.equal(buildItems([e], [], { tag: "fr" })[0].name, "a.a");
});

test("search looks at name, words and commands; the studio in front comes first", () => {
  const items = buildItems([entry("a.a", { studios: ["code"] }), entry("a.b", { keywords: ["barcode"] })], [], {});
  assert.deepEqual(filterItems(items, { query: "barcode" }).map((i) => i.id), ["a.b"]);
  assert.deepEqual(filterItems(items, { query: "ABOUT do" }).length, 2);
  assert.deepEqual(filterItems(items, { here: "layout" }).map((i) => i.id), ["a.b", "a.a"]);
  assert.deepEqual(filterItems(items, { studio: "code" }).map((i) => i.id), ["a.a"]);
  assert.deepEqual(filterItems(items, { view: "installed" }), []);
});
