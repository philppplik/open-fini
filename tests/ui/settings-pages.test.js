// The settings are grouped into pages (ui/settings-nav.js). settings-before.json is the list of all settings before that
// change: every one of them must still have a place, and only one.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { settingsSections } from "../../app/src/ui/settings-dialog.js";
import { PAGES, settingsPages, resolvePage, searchIndex, searchSettings } from "../../app/src/ui/settings-nav.js";
import { addCatalog, setLocale, t } from "../../app/src/i18n/index.js";
import { AI_TABS } from "../../app/src/ui/vibe/settings-ai.js";

const before = JSON.parse(readFileSync(new URL("./settings-before.json", import.meta.url), "utf8"));
const app = { prefs: { autosave: true, aiEnabled: true, codeSuggestOnType: true }, on() {}, customize: null, run() {} };
const sections = settingsSections(app);
const pages = settingsPages(sections);
const names = (p) => p.groups.flatMap((g) => g.items.map((i) => i.key || i.label || i.type));

test("no setting got lost: every one from before is on exactly one page of its section", () => {
  for (const [id, list] of Object.entries(before.sections)) {
    const own = pages.filter((p) => p.section === id);
    assert.ok(own.length, `section ${id}`);
    const now = own.flatMap(names);
    // this row held the panels of the assistant, which are pages now
    for (const x of list.filter((n) => n !== "Models, tools, skills and knowledge")) assert.equal(now.filter((n) => n === x).length, list.filter((n) => n === x).length, `${id}: ${x}`);
  }
  for (const tab of before.aiTabs) assert.equal(pages.filter((p) => p.panel === tab).length, 1, `assistant panel ${tab}`);
});

test("every panel has a page and every named group exists", () => {
  assert.deepEqual(pages.filter((p) => p.panel).map((p) => p.panel).sort(), AI_TABS.map((x) => x.id).sort());
  for (const [id, defs] of Object.entries(PAGES)) for (const g of defs.flatMap((d) => d.groups || [])) assert.ok(sections.find((s) => s.id === id).groups.some((x) => x.title === g), `${id}: ${g}`);
  assert.equal(new Set(pages.map((p) => p.id)).size, pages.length);
});

test("a group no page knows (an extension's) stands on the first page", () => {
  const p = settingsPages([{ id: "code", label: "Code studio", icon: "x", groups: [{ title: "Added by extensions", items: [{ label: "Mine" }] }] }]);
  assert.deepEqual(names(p[0]), ["Mine"]);
});

test("links from other places keep working", () => {
  const at = (...a) => resolvePage(pages, ...a)?.id;
  for (const tab of before.aiTabs) assert.equal(at("ai", tab), `ai.${tab}`);
  assert.equal(at("ai"), "ai.features");
  assert.equal(at("ai.web"), "ai.web");
  assert.equal(at("security"), "security.overview");
  assert.equal(at("code"), "code.editor");
  for (const id of Object.keys(before.sections).filter((x) => !PAGES[x])) assert.equal(at(id), id);
  assert.equal(at("nothing"), undefined);
});

test("the search finds settings on every page, also inside panels, in both languages", () => {
  const de = { "Autosave delay": "Verzögerung der automatischen Sicherung", "Web access": "Webzugriff" };
  const index = searchIndex(pages, (s) => de[s] || s);
  const first = (q) => searchSettings(index, q)[0];
  assert.equal(first("autosave delay").source, "Autosave delay");
  assert.equal(first("verzögerung").page, "general");
  assert.equal(first("offline mode").page, "security.overview");
  assert.equal(first("allowed programs").page, "ai.terminal");
  assert.equal(first("webzugriff").page, "ai.web");
  assert.equal(first("tex engine").page, "code.latex");
  for (const q of ["steps in one run", "standing instructions", "steps per sub-agent"]) assert.equal(first(q).page, "ai.models");
  assert.equal(first("language").source, "Language");
  assert.ok(searchSettings(index, "font size").some((e) => e.source === "Font size" && e.page === "code.editor"));
  assert.deepEqual(searchSettings(index, "zzzz"), []);
  // every labeled setting can be found by its own name
  for (const p of pages) for (const i of p.groups.flatMap((g) => g.items)) if (i.label && (!i.when || i.when())) assert.ok(searchSettings(index, i.label, 200).some((e) => e.page === p.id && e.source === i.label), i.label);
});

test("in another language every setting keeps its page, and the search still leads to it", async () => {
  const place = () => settingsPages(settingsSections(app)).map((p) => [p.id, p.label, p.groups.map((g) => [g.title, g.items.map((i) => i.label)])]);
  const english = place();
  addCatalog("de", JSON.parse(readFileSync(new URL("../../app/src/i18n/locales/de.json", import.meta.url), "utf8")));
  await setLocale("de");
  assert.deepEqual(place(), english, "definitions stay English (N_), the dialog translates them where it shows them");
  const hit = searchSettings(searchIndex(settingsPages(settingsSections(app)), t), "geschützter modus")[0];
  assert.equal(hit.source, "Protected mode for files from outside");
  await setLocale("en");
});
