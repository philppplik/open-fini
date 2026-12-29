import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLink, normalizeLinks, isLinked, withLink, unlink, sharedLink, isOriginal, versionOf } from "../../app/src/core/links.js";

const L = { kind: "world", name: "Shoe", version: "v1:ab", doc: "d1", path: "C:/shoe.ofini", poster: "data:image/png;base64,AAAA" };

test("a link keeps its fields; foreign data loses what is not valid", () => {
  assert.deepEqual(normalizeLink(L), L);
  assert.equal(normalizeLink({ kind: "../x" }), null);
  assert.equal(normalizeLink(null), null);
  const odd = normalizeLink({ ...L, doc: "a b", poster: "https://example.com/x.png", path: 7 });
  assert.deepEqual(odd, { kind: "world", name: "Shoe", version: "v1:ab" });
  assert.deepEqual(Object.keys(normalizeLinks({ a: L, gone: L, bad: 3 }, (id) => id !== "gone")), ["a"]);
});

test("set, remove, unlink and share", () => {
  const m = withLink({ x: 1 }, "a", L);
  assert.equal(isLinked(m.links.a), true);
  assert.deepEqual(withLink(m, "a", null).links, {});
  const free = unlink(m, "a");
  assert.equal(isLinked(free.links.a), false);
  assert.equal(free.links.a.poster, L.poster);
  assert.equal(unlink(free, "a"), free);
  assert.equal("path" in sharedLink(L), false);
});

test("the original is recognized by its id or its file, never by another kind of project", () => {
  const office = { kind: "world" };
  assert.equal(isOriginal(L, { id: "d1", office }), true);
  assert.equal(isOriginal(L, { id: "x", path: L.path, office }), true);
  assert.equal(isOriginal(L, { id: "d1", office: { kind: "scene" } }), false);
  assert.equal(isOriginal({ ...L, doc: undefined, path: undefined }, { id: undefined, path: undefined, office }), false);
});

test("equal content, equal version", async () => {
  assert.equal(await versionOf({ a: 1 }), await versionOf({ a: 1 }));
  assert.notEqual(await versionOf({ a: 1 }), await versionOf({ a: 2 }));
});
