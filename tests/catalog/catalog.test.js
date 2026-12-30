import { test } from "node:test";
import assert from "node:assert/strict";
import { allTemplates, listTemplates, findTemplate, filterTemplates, purposesOf } from "../../app/src/catalog/index.js";
import { entryProblems } from "../../app/src/catalog/format.js";
import { searchItems, parseSize, oneTypo } from "../../app/src/catalog/search.js";
import { KINDS, usableKinds, sizesOf, orderedGroups, homeKinds, usesInches, firstSize } from "../../app/src/catalog/kinds.js";
import { lastSize } from "../../app/src/catalog/start.js";
import { extensionTemplates } from "../../app/src/catalog/extensions.js";
import { DESIGN_TEMPLATES, buildDesignTemplate } from "../../app/src/catalog/design/index.js";
import { officeApps } from "../../app/src/office/index.js";
import { TEMPLATES as WEB } from "../../app/src/engine/web/templates.js";
import { STARTERS } from "../../app/src/engine/web/starters.js";
import { TEMPLATE_LIST } from "../../app/src/scene/templates/index.js";
import { TEMPLATES as PROTO } from "../../app/src/proto/templates/index.js";
import { templatesFor, NEW_KINDS } from "../../cli/lib/project.mjs";
import { catalogTemplate } from "../../cli/lib/templates.mjs";

const all = await allTemplates();
const find = (q, list = all) => searchItems(q, list.map((e) => ({ ...e, about: [e.about, ...Object.values(e.names || {})].join(" ") }))).map((e) => e.id);

test("every template has a purpose, search words and texts, and an id of its own", () => {
  assert.deepEqual(all.flatMap(entryProblems), []);
  assert.equal(new Set(all.map((e) => e.id)).size, all.length);
});

test("a template of a studio is in the catalog by itself", () => {
  const n = (s) => all.filter((e) => e.studio === s).length;
  assert.equal(n("office"), officeApps().reduce((k, m) => k + m.templates.filter((x) => x.id !== "blank").length, 0));
  assert.equal(n("code"), WEB.length + STARTERS.length - 1);
  assert.equal(n("scene"), TEMPLATE_LIST.length);
  assert.equal(n("proto"), PROTO.length);
  assert.equal(n("vector") + n("pixel") + n("layout"), DESIGN_TEMPLATES.length);
});

test("`ofini new` can make every template of the catalog", async () => {
  const lists = Object.fromEntries(await Promise.all(NEW_KINDS.map(async (k) => [k, (await templatesFor(k)).map((x) => x.id)])));
  for (const e of all) {
    const c = await catalogTemplate(e.id);
    assert.ok(lists[c.kind].includes(c.template), e.id);
  }
});

test("Labs previews are neither listed nor counted while they are switched off", async () => {
  const off = await listTemplates({ prefs: {} });
  assert.equal(off.some((e) => ["proto", "world", "sound"].includes(e.studio) || e.id.startsWith("board-explain")), false);
  assert.equal(purposesOf(off).some((p) => p.id === "threed" && p.count > 1), false);
  const on = await listTemplates({ prefs: { labsWorld: true, labsSound: true, labsProto: true, labsExplain: true } });
  assert.equal(on.length, all.length);
  assert.equal(usableKinds({}).some((k) => ["proto", "world", "sound", "vibe"].includes(k.id)), false);
  assert.equal(usableKinds({ aiEnabled: true }).some((k) => k.id === "vibe"), true);
});

test("the templates made for a purpose come first", () => {
  const list = filterTemplates(all, { purpose: "money" });
  assert.equal(list[0].for[0], "money");
  assert.ok(list.findIndex((e) => e.for[0] !== "money") > list.findLastIndex((e) => e.for[0] === "money"));
  assert.equal(findTemplate(all, "invoice").id, "document-invoice");
  assert.equal(findTemplate(all, "portfolio"), null, "three studios have one");
});

test("search understands English and German, small typing errors and whole sentences", () => {
  assert.equal(find("invoice for a garden company")[0], "document-invoice");
  for (const q of ["rechnung", "Rechnungen", "invioce", "INVOICE"]) assert.equal(find(q)[0], "document-invoice", q);
  assert.equal(find("lebenslauf")[0], "document-resume");
  assert.equal(find("Speisekarte")[0].includes("restaurant") || find("Speisekarte")[0].startsWith("page-"), true);
  assert.ok(find("spiel").includes("code-snake"));
  assert.deepEqual(find("sourdough label 60 mm round"), []);
  assert.deepEqual(find("xqzt"), []);
  assert.deepEqual(find(""), []);
  assert.ok(oneTypo("abcd", "abdc") && oneTypo("abcd", "abd") && !oneTypo("abcd", "dcba"));
});

test("a size in the words is found, a number of things is not", () => {
  assert.deepEqual(parseSize("60 x 60 mm"), { w: 60, h: 60, unit: "mm" });
  assert.deepEqual(parseSize("label 60 mm round"), { w: 60, h: 60, unit: "mm" });
  assert.deepEqual(parseSize("1080×1920"), { w: 1080, h: 1920, unit: "px" });
  assert.deepEqual(parseSize("8,5 x 11 Zoll"), { w: 8.5, h: 11, unit: "in" });
  for (const q of ["2 x 3 pictures", "a4", "5 slides in a deck", "version 2.0", "0 x 0 mm", "90000 x 2 mm"]) assert.equal(parseSize(q), null, q);
});

test("kinds: sizes have ids of their own, and the region decides which come first", () => {
  for (const k of KINDS) assert.equal(new Set(sizesOf(k).map((s) => s.id)).size, sizesOf(k).length, k.id);
  assert.equal(usesInches(["en-US", "de"]), true);
  assert.equal(usesInches(["de-DE"]), false);
  const page = KINDS.find((k) => k.id === "page");
  assert.equal(firstSize(page, true).id, "letter");
  assert.equal(firstSize(page, false).id, "a4");
  assert.equal(orderedGroups(page, false)[1].sizes[0].id, "card-eu");
});

test("Home shows seven kinds, the ones used most first, and a click uses the last size", () => {
  assert.deepEqual(homeKinds({}).map((k) => k.id), ["drawing", "photo", "page", "document", "code", "scene", "slides"]);
  assert.deepEqual(homeKinds({ kindUse: { board: 4, sheet: 2 } }).map((k) => k.id).slice(0, 3), ["board", "sheet", "drawing"]);
  assert.equal(homeKinds({ kindUse: { world: 9 } }).some((k) => k.id === "world"), false, "not while Labs is off");
  const drawing = KINDS[0];
  assert.equal(lastSize({}, drawing).id, "fullhd");
  assert.equal(lastSize({ kindSize: { drawing: { w: 60, h: 60, unit: "mm", dpi: 300 } } }, drawing).w, 60);
  assert.equal(lastSize({ newDocDefaults: { vector: { width: 512, height: 512, unit: "px", dpi: 72 } } }, drawing).id, "icon512");
});

test("templates of extensions join the catalog with a valid form", () => {
  const app = { extensions: { templates: () => [{ ext: { id: "a.b", name: "Cards" }, template: { id: "x", label: "Birthday", kind: "design", studio: "layout", width: 100, height: 200 }, open() {} }, { ext: { id: "a.b", name: "Cards" }, template: { id: "w", label: "Shop", kind: "website" }, open() {} }] } };
  const [a, b] = extensionTemplates(app);
  assert.deepEqual([a.kind, a.studio, a.for, b.studio], ["page", "layout", ["print"], "code"]);
  assert.deepEqual(find("birthday", [a, b]), ["ext:a.b:x"]);
});

test("a design template is a document that is ready to open, in both languages", async () => {
  for (const x of DESIGN_TEMPLATES)
    for (const lang of ["en", "de"]) {
      const doc = await buildDesignTemplate(x.id, { lang });
      assert.equal(doc.studio, x.studio, x.id);
      assert.ok(doc.pages.length && doc.pages.some((p) => p.root.children.length), `${x.id} is empty`);
    }
  await assert.rejects(() => buildDesignTemplate("nope"), /no template/);
});
