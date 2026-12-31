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

export const DESIGN_TEMPLATES = Object.freeze([
  { id: "logo-bakery", studio: "vector", name: N_("Logo set"), about: N_("One sign in all versions: main, stacked, one color, small, stamp and in use"),
    for: ["brand", "promote"], words: "logo brand marke zeichen signet bakery bäckerei stamp stempel icon corporate identity firmenlogo", size: [1600, 1000, "px", 96] },
  { id: "illustration-reading", studio: "vector", name: N_("The reading house"), about: N_("Winter illustration for an article, a cover or a card, with a title"),
    for: ["brand", "print"], words: "illustration drawing zeichnung book buch winter snow schnee night nacht cover card karte editorial", size: [1600, 2000, "px", 96] },
  { id: "photo-cactus", studio: "pixel", name: N_("Portrait in black and white"), about: N_("One thing, side light, film grain, and a title that stands behind it"),
    for: ["photos", "print"], words: "photo foto black and white schwarz weiß schwarzweiß sw bw grain korn poster plakat portrait cactus kaktus", size: [2000, 2500, "px", 300] },
  { id: "collage-dry-season", studio: "pixel", name: N_("Paper collage"), about: N_("Torn paper, cut-out photos and tape as a poster for an event"),
    for: ["photos", "promote"], words: "collage kollage torn paper papier gerissen poster plakat cinema kino festival composition komposition sommer", size: [2000, 2500, "px", 300] },
  { id: "magazine-thrown", studio: "layout", name: N_("Magazine"), about: N_("Eight pages: cover, contents, a long story with pictures, back cover"),
    for: ["print", "letters"], words: "magazine magazin zeitschrift heft editorial booklet broschüre spread doppelseite", size: [210, 280, "mm", 300] },
  { id: "menu-long-table", studio: "layout", name: N_("Restaurant menu"), about: N_("Four small pages, printed on A4 and folded once"),
    for: ["print", "promote"], words: "menu speisekarte restaurant café cafe essen food dinner karte gastronomie wine wein", size: [148, 210, "mm", 300] },
]);

const MODULES = {
  "logo-bakery": () => import("./logo-bakery.js"),
  "illustration-reading": () => import("./illustration-reading.js"),
  "photo-cactus": () => import("./photo-cactus.js"),
  "collage-dry-season": () => import("./collage-dry-season.js"),
  "magazine-thrown": () => import("./magazine-thrown.js"),
  "menu-long-table": () => import("./menu-long-table.js"),
};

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
  // a document from a file has its pictures decoded by the reader; this one never was a file
  if (typeof createImageBitmap === "function")
    for (const a of Object.values(doc.assets)) a._bitmap ||= await createImageBitmap(new Blob([a.bytes], { type: a.mime }));
  doc.history.clear();
  return doc;
}
