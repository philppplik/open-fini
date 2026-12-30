// Templates of the Vector, Pixel and Layout studios (docs/templates.md ▸ Design templates). This list is small and
// loads with the catalog; the module of a template, `./<id>.js`, loads when somebody uses it.
//
//   DESIGN_TEMPLATES                             [{ id, studio, name, about, for, words, size }]   one line per template
//   await buildDesignTemplate(id, { lang, media })  → Doc   (core/doc.js), not yet opened, history empty
//
// A module exports `build({ lang, media }) → Doc | Promise<Doc>`. It must run in Node too (`ofini new`): no DOM, no app.
//   lang    "en" | "de": the language of the example texts
//   media   (name) => Promise<Uint8Array>: a file of app/assets/templates/media/
import { N_ } from "../../i18n/index.js";

void N_; // name and about are marked with N_("…") so that they reach the translators
export const DESIGN_TEMPLATES = Object.freeze([]);

const MODULES = {};

const FOLDER = "assets/templates/media/";
/** Reads a picture that belongs to a template: from the app's own files, in Node from the disk. */
export async function readMedia(name) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error(`“${name}” is not a file of the templates.`);
  if (!globalThis.document && globalThis.process?.versions?.node) {
    const fs = await import(["node:fs", "promises"].join("/")); // put together here, so that the bundler of the app leaves it alone
    return new Uint8Array(await fs.readFile(new URL(`../../../${FOLDER}${name}`, import.meta.url)));
  }
  const url = new URL(FOLDER + name, document.baseURI); // not import.meta.url: the built app puts this module into another folder
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The picture “${name}” of this template could not be loaded.`);
  return new Uint8Array(await r.arrayBuffer());
}

export async function buildDesignTemplate(id, { lang = "en", media = readMedia } = {}) {
  const info = DESIGN_TEMPLATES.find((x) => x.id === id);
  if (!info || !MODULES[id]) throw new Error(`There is no template “${id}”. Templates: ${DESIGN_TEMPLATES.map((x) => x.id).join(", ")}.`);
  const doc = await (await MODULES[id]()).build({ lang: lang === "de" ? "de" : "en", media });
  doc.history.clear();
  return doc;
}
