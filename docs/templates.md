# The template catalog

Every template of every studio is in one catalog: `app/src/catalog/`. The welcome window, `ofini templates`, the assistant and MCP
all read it. Nobody keeps a second list.

| File | What it holds |
| --- | --- |
| `catalog/format.js` | The form of an entry, the purposes, the check `entryProblems()` |
| `catalog/index.js` | Collects the entries from the studios, filters, searches, opens |
| `catalog/kinds.js` | What can be started empty, and the sizes |
| `catalog/design/` | The templates of Vector, Pixel and Layout |
| `app/assets/templates/<id>.webp` | The picture of each template |

## An entry

```js
{
  id: "document-letter",      // "<kind>-<template>", unique, also the name of the picture
  studio: "office",
  kind: "document",           // a key of KIND_LABELS in catalog/format.js
  template: "letter",         // the id inside its studio
  name: "Letter",             // English source text, translated when shown
  about: "Sender, recipient, date, subject and signature",
  for: ["letters"],           // purposes, the best first, at least one
  words: "brief anschreiben mail business geschäftsbrief", // English and German words people search with, lower case
}
```

Optional: `online: true` (loads a library from the web), `labs: "labsWorld"` (the preference that must be on), `size: [210, 297, "mm", 300]`.

**A studio's own list is the source.** A template of Office, Code, Scene or Proto gets `for` and `words` beside its label, in the list that the studio
already has. It then appears in the catalog by itself. `tests/catalog/catalog.test.js` fails when a template has no purpose, no search words or no picture.

Purposes: `letters`, `money`, `talks`, `plan`, `job`, `promote`, `brand` (logos, drawings), `print` (magazines, menus, cards), `photos` (photos, collages),
`teach`, `websites`, `apps`, `video`, `music`, `threed`. A purpose without a template is not shown.

## Design templates (Vector, Pixel, Layout)

1. Add one line to `DESIGN_TEMPLATES` in `app/src/catalog/design/index.js`:

   ```js
   { id: "menu-bistro", studio: "layout", name: N_("Bistro menu"), about: N_("Two pages with dishes, prices and a photo"),
     for: ["print", "promote"], words: "speisekarte restaurant café food essen karte", size: [210, 297, "mm", 300] },
   ```

   `id` is unique among the design templates. The catalog makes `drawing-…` (Vector), `photo-…` (Pixel) or `page-…` (Layout) from it.
2. Add its module to `MODULES` in the same file: `"menu-bistro": () => import("./menu-bistro.js"),`. Several templates may share a module folder; the first
   import must stay small.
3. The module exports `build({ lang, media })` and returns a `Doc` of `core/doc.js` with `studio` set, `bleed` and `margins` on its pages, in the
   language `lang` (`"en"` or `"de"`). It has to run in Node: no DOM, no `app`. It decides nothing at random, so a second call gives the same document.
4. Pictures go to `app/assets/templates/media/` and are read with `await media("name.webp")`. Source, author and license of each belong in
   `app/assets/templates/media/CREDITS.md`. They never load at the start of the app.
5. `node scripts/template-pictures.mjs page-menu-bistro` makes the catalog picture, English and German. Commit the pictures.

## Pictures

480 × 300, WebP, light, at most 40 KB. `<id>.webp` is English, `<id>.de.webp` German where the content of the template is translated. They load when the welcome window
needs them, never at the start.
