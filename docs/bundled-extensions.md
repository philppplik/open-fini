# Bundled extensions

OpenFini ships ready-made [extensions](extensions.md). They are **not installed and not enabled by default**: a
fresh OpenFini has zero extensions. Open *Studio ▸ Extensions…*: each card shows what the extension does and where it appears,
its page also everything it may do. **Install** asks for your confirmation. The card then shows *Installed*, or *Update* when the
app ships a newer version than the one you have.

## Catalog

| Extension | Id | Studios | What it does |
| --- | --- | --- | --- |
| [Palette Pro](../extensions/palette-pro/README.md) | `openfini.palette-pro` | Vector, Pixel, Layout | palettes from the selection or an image, harmonies, WCAG contrast checker with fixes, apply palette to layers |
| [Batch Export & Rename](../extensions/batch-export/README.md) | `openfini.batch-export` | Vector, Pixel, Layout | export layers, pages in several sizes and formats with a name template (ZIP), bulk layer rename |
| [Lorem & Data Filler](../extensions/data-filler/README.md) | `openfini.data-filler` | Vector, Pixel, Layout, Code | seeded lorem ipsum, names, emails, addresses, dates, prices; initials avatars; HTML lists, tables and card grids |
| [Code Snippets & Formatter](../extensions/code-tools/README.md) | `openfini.code-tools` | Code | 44 snippets, format HTML/CSS/JS/JSON, sort CSS properties, minify, own snippets |
| [Accessibility Checker](../extensions/a11y-checker/README.md) | `openfini.a11y-checker` | all | contrast, font size, alt text, reading order; website audit; fixes; Markdown report |

**Print and making.** These draw with exact sizes and insert the result as shapes in every studio that can hold a picture (not in
Spreadsheet and World):

| Extension | Id | Who needs it | What it does |
| --- | --- | --- | --- |
| [QR & Barcode Maker](../extensions/code-maker/README.md) | `openfini.code-maker` | shops, events, packaging | QR codes for links, Wi-Fi, contacts and SEPA payments; EAN-13, UPC-A, EAN-8, ITF-14, Code 128; checks size, colors, edge and check digit |
| [Pattern Maker](../extensions/pattern-maker/README.md) | `openfini.pattern-maker` | everybody who needs a background or fabric | 16 seamless patterns as an area, one tile or CSS |
| [Calendar & Paper Maker](../extensions/paper-maker/README.md) | `openfini.paper-maker` | teachers, planners, musicians | calendars, weekly plans, habit trackers, ruled, squared, dotted, isometric and music paper |
| [Cards on a Sheet](../extensions/print-sheet/README.md) | `openfini.print-sheet` | everybody who prints cards or labels | many cards or all pages on one sheet with crop marks (Vector, Pixel, Layout) |
| [Box & Envelope Maker](../extensions/box-maker/README.md) | `openfini.box-maker` | makers, packaging designers | cutting patterns for boxes, trays, lids, sleeves and envelopes |
| [Technical Shapes](../extensions/technical-shapes/README.md) | `openfini.technical-shapes` | engineers, teachers, laser and 3D printing | gears, bolts, bolt circles, rulers, protractors |

**Digital graphics.** These work with the design that is open in Vector, Pixel or Layout; Infographic Maker works in every studio
that can hold a picture:

| Extension | Id | Who needs it | What it does |
| --- | --- | --- | --- |
| [App Icon Set](../extensions/app-icons/README.md) | `openfini.app-icons` | everybody who publishes a website or an app | one design as favicon.ico, home screen icons, web manifest, all phone sizes, ICO and ICNS, in one ZIP file |
| [Social Media Sizes](../extensions/social-sizes/README.md) | `openfini.social-sizes` | clubs, shops, creators | the page as post, story, link preview and covers at once; warns when much is cut off |
| [Color Vision Check](../extensions/color-vision/README.md) | `openfini.color-vision` | everybody who uses color to tell things apart | shows the page with a color vision deficiency, finds mixed-up colors and changes them |
| [Infographic Maker](../extensions/infographics/README.md) | `openfini.infographics` | reports, posters, project plans | people and squares out of 100, treemap, funnel, pyramid, time plan |
| [Mockup Maker](../extensions/mockup-frames/README.md) | `openfini.mockup-frames` | designers, shops | the design on a phone, tablet, laptop, monitor, in a browser window or picture frame |

## Permissions

Each extension declares only what it needs (a test fails when a manifest asks for more than the table below).

| Permission | Palette Pro | Batch Export | Data Filler | Code Tools | A11y Checker |
| --- | :-: | :-: | :-: | :-: | :-: |
| `document.read` | x | x | x | x | x |
| `document.write` | x (apply, swatches) | x (rename) | x (fill, insert) | x (write files) | x (fixes) |
| `export` | | x | | | |
| `files` | x (pick an image) | x (save ZIP) | | | x (save report) |
| `storage` | x | | | x | x |
| `ui` | x | x | x | x | x |

The makers need only `document.write` (insert) and `vibe` (offer the same function to the assistant); Cards on a Sheet also reads the
open design (`document.read`, `export`), as do the extensions for digital graphics. App Icon Set and Social Media Sizes save files
(`files`) and cannot change your document.

No bundled extension needs the network or `commands`. The five above also work through the Vibe assistant without extra tools:
`list_extensions` shows the commands of installed extensions and `run_extension_command` runs them (the user is asked to
approve). Commands accept optional JSON arguments so the assistant can run them without dialogs, for example
`run_extension_command { extension: "openfini.batch-export", command: "export", args: { source: "selection", scales: [1, 2], formats: ["png"], template: "{name}@{scale}x" } }`.

## One definition for panel, assistant and command line

An extension that makes something exports `TOOLS` from `src/lib.js`: a description, the controls and a pure `run(values)`
([`extensions/_shared/tools.js`](../extensions/_shared/tools.js)). From that come

- the panel: `toolPanel(openfini, TOOLS.make, { intro, insert: "" })` with a live preview and the checks below it,
- the assistant's tool: the packer writes the schema into the manifest and generates the background script,
- `ofini extension run <extension> [name=value…]` ([cli.md](cli.md#extensions)); `extensions/tools.js` is the generated list.

So a person, the assistant and a script get the same options, limits, checks and error messages.

## The `export` permission and `document.export`

Batch export needed a way to render layers, so the extension API got an additive method (API version stays 1):

```js
const r = await openfini.document.export({ format: "png", scale: 2, ids: ["layer id"] }); // needs "export"
// r = { mime, ext, width, height, data: Uint8Array, isolated }
```

`format` is `png`, `jpg`, `webp` or `svg`; `scale` 0.05 to 8; `ids` renders those layers on their own (top-level layers in
isolation, nested layers as a page region with `isolated: false`); `page` selects a page by index; without `ids` the
whole page is rendered. It only returns bytes; saving still needs `files.save` and the system dialog. Implementation:
`app/src/extensions/export-api.js`. The `set_style` tool also gained `alt` and `get_selection` / `list_layers` report
`fontSize`, `fontFamily` and `fontWeight` of text layers (used by the Accessibility Checker).

## Architecture

```text
extensions/
  catalog.json            generated: id, name, description, version, engines, permissions, studios, icon, file
  packages/*.ofext        generated, committed: what the app installs
  previews/*.svg          generated, committed: the pictures of the cards
  _shared/*.js            code several extensions share (inlined by the packer)
  tools.js                generated: the tools for `ofini extension`
  <folder>/               one extension (source)
    openfini-extension.json   manifest (validated by app/src/extensions/manifest.js)
    src/lib*.js               pure logic; Node-testable ES modules; no DOM, no `openfini` global
    src/main.js               background script: commands (generated when the extension only offers TOOLS)
    src/panel.js, panel/      panel UI (HTML, CSS, script)
    locales/de.json           German texts, the English text is the key
    README.md, icon.svg, preview.svg
scripts/pack-extensions.mjs   packs everything, writes the catalog, `--check` verifies it is current
app/src/extensions/catalog.js     fetch the catalog, installed/update state, install through host.install (pure, tested)
app/src/ui/extensions/            the manager: cards, a page per extension, the consent dialog
scripts/ext-strings.mjs           lists the texts that need a translation
```

### Where things live at run time

- **Development:** `scripts/serve.mjs` serves `app/` and maps `/extensions/catalog.json`, `packages/*.ofext` and `previews/*.svg`
  to the repository's `extensions/` folder.
- **Build:** `scripts/build.mjs` copies the catalog, the previews and the packages to `dist/extensions/` (web/PWA and desktop). They are
  data: they are **not** in the service worker precache (they are fetched when you install one) and do not count towards
  the JavaScript size budget. The extension manager is a lazy chunk.
- **Offline:** the packages are part of the app's own files, so installing works offline (no network permission is used).

### Why packing concatenates files

The extension runtime loads exactly one `main` script and inlines panel scripts; there is no module loader inside the
sandbox. So pure code lives in ES modules (`src/lib*.js`, imported by the tests) and the packer strips `export`, inlines
the `../../_shared/*.js` imports (which may use pure modules of `app/src`, such as the QR encoder) and prepends all `lib*.js` files to `main.js` and `panel/panel.js`. The packaged files are
generated and marked as such. Lib files may only import from `../../_shared/` and sibling `./lib*.js` files.

## Add a new bundled extension

1. Create `extensions/<folder>/` with `openfini-extension.json` (id `openfini.<name>`, `engines.openfini` `>=0.4.0`
   or higher when it needs newer APIs, **minimal** permissions), `src/lib.js`, `src/main.js`, optional `src/panel.js`
   and `panel/`, `README.md`, `icon.svg` and `preview.svg` (480 × 240). Build the panel with `openfini.kit`
   ([Panels with the kit](extensions.md#panels-with-the-kit)). Texts go through `tr("…")` from `_shared/text.js` (`N_("…")` marks one
   that is translated later).
2. Write tests in `tests/extensions-bundled/` for the pure logic and, with `_mock.js`, the API-driven helpers.
3. Run `node scripts/ext-strings.mjs <folder>` and translate what it prints in `locales/de.json`. Run `npm run ext:pack-all` and
   commit the generated `extensions/catalog.json`, `extensions/packages/` and `extensions/previews/`.
4. Add the id and its expected permissions to `EXPECTED` in `tests/extensions-bundled/catalog.test.js`, add a row to the
   tables above and a README for the extension. Test it in the app: install it from the manager and use every command.

`npm run ext:pack-all -- --check` (and the test suite) fails when the committed packages or the catalog are stale.

## Testing

`node --test tests/extensions-bundled/*.test.js`: pure logic (colors, name templates, ZIP writer, PRNG and generators,
formatters, audits), the API-driven helpers against a recording mock API, the catalog (packages up to date, valid
manifests, minimal permissions, plain-script check, complete German texts, card states), a fresh host that has zero extensions, and each
package installed through the real `ExtensionHost` with the consent callback.

`npm run journeys -- extension-` uses the extensions in a real browser through their panels: the manager and the consent dialog, undo
steps, selection, a panel behind another tab, a website audit, a language change, a 400 px window. `tests/journeys/extension-lib.mjs` opens a panel and looks inside.

## Honest limits

- Extensions cannot read the Code editor's cursor or text selection; the Code tools work on project files and a
  scratchpad, and HTML is inserted into the page body.
- Snippet completion comes from the manifest, so your own snippets live in the Code Tools panel, not in editor completion.
- The accessibility checks cover a subset of WCAG 2.2; contrast over images and gradients cannot be measured.
