// Puts the texts of an Office template into the language of the app: whole lines by dictionary, today's date, the
// currency and the date format. Texts without a translation stay in English. Pure; the caller passes the language.
//
// localizeTemplate(model, language) → Promise<model>   a changed copy, or the same model for English
import { t } from "../i18n/index.js";
const DICTIONARIES = { de: () => import("./templates-de.js") };
const FORMATS = { de: { '"$"#,##0.00': '#,##0.00 "€"', "yyyy-mm-dd": "dd.mm.yyyy", "mm/dd/yyyy": "dd.mm.yyyy" } };
const TEXT_KEYS = new Set(["text", "v", "title", "name", "rows", "categories"]);
const SKIP = new Set(["styles", "theme", "master", "media", "meta"]);

export async function localizeTemplate(model, language) {
  const load = DICTIONARIES[language];
  if (!load) return model;
  const words = (await load()).default;
  const formats = FORMATS[language] || {};
  const now = new Date();
  const dates = [{ year: "numeric", month: "long", day: "numeric" }, { year: "numeric", month: "long" }].map((o) => [now.toLocaleDateString("en-US", o), now.toLocaleDateString(language, o)]);
  const line = (s) => {
    const core = s.trim();
    if (!core) return s;
    let to = Object.hasOwn(words, core) ? words[core] : null;
    if (to == null) {
      to = core;
      for (const [a, b] of dates) to = to.replace(a, b);
      if (language === "de") to = to.replace(/^Issue 1 · /, "Ausgabe 1 · ").replace(/^Prepared for Client Name · /, t("Erstellt für Kundenname · "));
    }
    return s.replace(core, () => to);
  };
  const walk = (v, key) => {
    if (typeof v === "string") return TEXT_KEYS.has(key) ? v.split("\n").map(line).join("\n") : key === "nf" ? formats[v] || v : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (!v || typeof v !== "object" || ArrayBuffer.isView(v)) return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SKIP.has(k) ? x : walk(x, k)]));
  };
  return walk(model, "");
}
