import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { t, tm, N_, initI18n, setLocale, locale, onLocaleChange, addCatalog, formatNumber, formatDate, detected } from "../../app/src/i18n/index.js";

addCatalog("de", { "Save As…": "Speichern unter…", "menu.file": "Datei", "{n, plural, one {# file} other {# files}}": "{n, plural, one {# Datei} other {# Dateien}}" });

test("English is the default and the key is the text", async () => {
  await initI18n({ search: "", languages: ["en-US"], pref: "auto" });
  assert.equal(locale(), "en");
  assert.equal(t("Save As…"), "Save As…");
  assert.equal(t("menu.file", "File"), "File");
  assert.equal(t("Hi {name}", { name: "Ada" }), "Hi Ada");
  assert.equal(N_("Static"), "Static");
});

test("German via navigator.languages, with fallback to English for missing keys", async () => {
  await initI18n({ search: "", languages: ["de-AT"], pref: "auto" });
  assert.equal(locale(), "de");
  assert.deepEqual(detected(), { locale: "de", source: "browser" });
  assert.equal(t("Save As…"), "Speichern unter…");
  assert.equal(t("menu.file", "File"), "Datei");
  assert.equal(t("{n, plural, one {# file} other {# files}}", { n: 2 }), "2 Dateien");
  assert.equal(t("Not translated yet"), "Not translated yet");
});

test("live switch notifies listeners; explicit choice beats ?lang=", async () => {
  await initI18n({ search: "?lang=de", languages: ["en"], pref: "auto" });
  assert.equal(locale(), "de");
  const seen = [];
  const off = onLocaleChange((c) => seen.push(c));
  await setLocale("en");
  assert.equal(locale(), "en");
  assert.equal(t("Save As…"), "Save As…");
  await setLocale("de");
  off();
  assert.deepEqual(seen, ["en", "de"]);
});

test("?i18n=keys shows keys; non-string input is safe", async () => {
  await initI18n({ search: "?i18n=keys", languages: ["en"] });
  assert.equal(t("menu.file", "File"), "menu.file");
  await initI18n({ search: "", languages: ["en"] });
  assert.equal(t(undefined), "");
  assert.equal(t(5), "5");
});

test("Intl helpers follow the locale", async () => {
  await initI18n({ search: "", languages: ["de"], pref: "auto" });
  assert.equal(formatNumber(1234.5), "1.234,5");
  assert.match(formatDate(new Date(Date.UTC(2026, 0, 5, 12)), { dateStyle: "medium", timeZone: "UTC" }), /2026/);
  await setLocale("en");
  assert.equal(formatNumber(1234.5), "1,234.5");
});

test("tm() translates finished messages: templates, counts and names in quotation marks", async () => {
  addCatalog("de", {
    "Page {page} of {pages}": "Seite {page} von {pages}",
    "{n, plural, one {# note} other {# notes}} left": "{n, plural, one {# Notiz} other {# Notizen}} übrig",
    "Could not open “{name}”.": "„{name}“ konnte nicht geöffnet werden.",
  });
  await initI18n({ search: "", languages: ["de"], pref: "auto" });
  assert.equal(tm("Page 3 of 7"), "Seite 3 von 7");
  assert.equal(tm("1 note left"), "1 Notiz übrig");
  assert.equal(tm("4 notes left"), "4 Notizen übrig");
  assert.equal(tm("Could not open “Save As…”."), "„Save As…“ konnte nicht geöffnet werden.");
  assert.equal(tm("Not in the catalog at all"), "Not in the catalog at all");
  assert.equal(tm("Unexpected token \\{ in {file}"), "Unexpected token \\{ in {file}", "a foreign text is no message with placeholders");
  await initI18n({ search: "", languages: ["en"] });
  assert.equal(tm("Page 3 of 7"), "Page 3 of 7");
});

test("new sheets are named in the language of the interface", async () => {
  const { defaultSheetName } = await import("../../app/src/office/sheet/model.js");
  const de = JSON.parse(await readFile(new URL("../../app/src/i18n/locales/de.json", import.meta.url), "utf8"));
  addCatalog("de", { "Sheet{n}": de["Sheet{n}"] });
  await initI18n({ search: "", languages: ["en"] });
  assert.equal(defaultSheetName(1), "Sheet1");
  await initI18n({ search: "", languages: ["de"], pref: "auto" });
  assert.equal(defaultSheetName(2), "Tabelle2");
  await initI18n({ search: "", languages: ["en"] });
});

test("a long text of a foreign service cannot stall the translation of finished messages", async () => {
  const { finished } = await import("../../app/src/i18n/finished.js");
  const catalog = { "{a} · {b} · {c} · {d}": "{a} · {b} · {c} · {d}", "Saved {name}": "{name} gespeichert" };
  assert.equal(finished("Saved a.txt", catalog, "de", (x) => x), "a.txt gespeichert");
  const t0 = performance.now();
  assert.equal(finished(" · ".repeat(50_000) + "\n", catalog, "de", (x) => x), null);
  assert.ok(performance.now() - t0 < 500);
});
