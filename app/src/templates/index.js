// Template families: finished pieces for every studio that belong together (docs/templates.md). A piece is an ordinary
// .ofini file in assets/templates/<family>/ with a small picture beside it; both load only when somebody looks at them.
//
//   FAMILIES                          [{ id, label, description, items: [{ id, studio, label, description }] }]
//   findTemplate("aurora/poster")     { family, item } or null
//   templatePicture(ref)              address of the small picture
//   openTemplate(app, ref, { lang })  opens a new, unsaved copy; resolves to the document
//   templateDoc(bytes, lang)          the same without the app: a document from the bytes of a file
//
// One file serves every language. Texts are English; l10n/<lang>.json translates whole text values inside the document,
// and l10n/<lang>/<path> replaces a whole part, such as the page of a website.
import { strFromU8, strToU8, unzipSync, zipSync } from "../../vendor/fflate/fflate.js";
import { t, locale } from "../i18n/index.js";
import { uid } from "../core/util.js";
import aurora from "./aurora.js";

export const FAMILIES = Object.freeze([aurora]);

/** Pieces that a studio builds in code instead of loading a file. */
const BUILT = {
  "aurora/island": async (app) => (await import("../world/host.js")).newIsle(app),
};

export function findTemplate(ref) {
  const [familyId, id] = String(ref).split("/");
  const family = FAMILIES.find((f) => f.id === familyId);
  const item = family?.items.find((i) => i.id === id);
  return item ? { family, item } : null;
}

const address = (ref, ext) => `./assets/templates/${ref}.${ext}`;
export const templatePicture = (ref) => address(ref, "webp");

/** Every text value that is a key of `words` becomes its translation. Keys, ids and numbers stay as they are. */
export function translateValues(value, words) {
  if (typeof value === "string") return Object.hasOwn(words, value) ? words[value] : value;
  if (Array.isArray(value)) return value.map((v) => translateValues(v, words));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translateValues(v, words)]));
  return value;
}

/** Puts the texts of `lang` in place and drops the l10n folder. */
export function localizeEntries(entries, lang) {
  const out = {};
  const words = entries[`l10n/${lang}.json`] ? JSON.parse(strFromU8(entries[`l10n/${lang}.json`])) : null;
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.startsWith("l10n/")) continue;
    out[name] = words && name.endsWith(".json") && !name.startsWith("web/") ? strToU8(JSON.stringify(translateValues(JSON.parse(strFromU8(bytes)), words))) : bytes;
  }
  const own = `l10n/${lang}/`;
  for (const [name, bytes] of Object.entries(entries)) if (name.startsWith(own)) out[name.slice(own.length)] = bytes;
  return out;
}

export async function templateDoc(bytes, lang = "en") {
  const { loadOfini } = await import("../core/ofini.js");
  const doc = await loadOfini(zipSync(localizeEntries(unzipSync(bytes), lang), { level: 0 }));
  doc.id = uid("d"); // a copy of its own: two documents from one template never share an identity
  return doc;
}

export async function openTemplate(app, ref, { lang = locale() } = {}) {
  const hit = findTemplate(ref);
  if (!hit) throw new Error(t("That template is not available."));
  if (BUILT[ref]) return BUILT[ref](app);
  const res = await fetch(address(ref, "ofini")).catch(() => null);
  if (!res?.ok) throw new Error(t("The template could not be loaded. Check your connection and try again."));
  const doc = await templateDoc(new Uint8Array(await res.arrayBuffer()), lang.slice(0, 2));
  doc.name = t(hit.item.label);
  doc.saved = false;
  app.setStudio(hit.item.studio);
  app.openDoc(doc);
  requestAnimationFrame(() => app.cv?.fitPage());
  return doc;
}
