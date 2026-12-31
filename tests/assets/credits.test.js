import test from "node:test";
import assert from "node:assert/strict";
import { cleanCredit, mergeCredits, collectCredits, creditProblems, creditsText, creditsHtml, licenseInfo, allowedBy } from "../../app/src/assets/credits.js";
import { parseHtml } from "../../app/src/engine/web/html.js";

const LUCIDE = { source: "iconify", name: "house", set: "Lucide", author: "Lucide Contributors", license: "ISC", url: "https://lucide.dev/" };
const FA = { source: "iconify", name: "star", set: "Font Awesome 6 Solid", author: "Dave Gandy", license: "CC-BY-4.0" };

test("licenses are sorted by what they ask for; unknown ones ask for a look", () => {
  assert.deepEqual(["CC0-1.0", "MIT", "CC-BY-4.0", "CC-BY-SA-4.0", "CC-BY-NC-4.0", "GPL-3.0", ""].map((l) => licenseInfo(l).kind), ["free", "notice", "credit", "share", "check", "check", "check"]);
  assert.equal(licenseInfo("CC-BY-SA-4.0").url, "https://creativecommons.org/licenses/by-sa/4.0/");
  assert.equal(licenseInfo("constructor").kind, "check");
  assert.ok(allowedBy("simple", "ISC") && !allowedBy("simple", "CC-BY-4.0") && !allowedBy("free", "MIT") && allowedBy("all", ""));
});

test("records from files and servers are cut and cleaned", () => {
  const c = cleanCredit({ ...LUCIDE, name: `a\u202eb\n${"x".repeat(500)}`, url: "javascript:alert(1)", licenseUrl: "https://user:pw@evil.example/", extra: { a: 1 } });
  assert.equal(c.name.length, 120);
  assert.doesNotMatch(c.name, /[\u202e\n]/);
  assert.ok(!("url" in c) && !("licenseUrl" in c) && !("extra" in c));
  for (const bad of [null, 5, [], {}, { name: 7 }]) assert.equal(cleanCredit(bad), null);
});

test("merging keeps each origin once", () => {
  assert.equal(mergeCredits(undefined, []), undefined);
  assert.deepEqual(mergeCredits([LUCIDE], [LUCIDE, FA]).map((c) => c.name), ["house", "star"]);
});

test("credits of a document: pages, masks, Proto layers", () => {
  const leaf = (credits) => ({ type: "path", credits });
  const doc = { pages: [{ root: { children: [{ children: [leaf([LUCIDE]), leaf([LUCIDE])] }, { mask: leaf([FA]) }] } }], masters: [], office: { kind: "proto", model: { nodes: { n1: { credits: [{ ...FA, name: "sun" }, "junk"] } } } } };
  const list = collectCredits(doc);
  assert.deepEqual(list.map((c) => [c.name, c.count]), [["star", 1], ["sun", 1], ["house", 2]]);
  assert.deepEqual(creditProblems(list).map((p) => [p.credit.name, p.level]), [["star", "credit"], ["sun", "credit"]]);
  assert.deepEqual(collectCredits({}), []);
});

test("the export groups by set and escapes HTML", () => {
  const list = [LUCIDE, { ...LUCIDE, name: "star" }, { source: "ext:x", name: "<img src=x onerror=alert(1)>", set: '"><script>', author: "A & B", license: "" }];
  const text = creditsText(list, { title: "Poster" });
  assert.match(text, /^Credits for Poster\n/);
  assert.match(text, /Lucide: house, star\n {2}Author: Lucide Contributors\n {2}License: ISC \(https:/);
  const html = creditsHtml(list, { title: "<b>" });
  assert.deepEqual([...new Set(parseHtml(html).elements.map((e) => e.tag))].sort(), ["a", "h2", "li", "section", "ul"], "no element of its own from a name, a set or the title");
  assert.match(html, /<a href="https:\/\/lucide\.dev\/" rel="noopener">Lucide<\/a>: house, star/);
  assert.match(html, /A &amp; B/);
});
