# Assets panel

Icons and other assets for the Vector, Pixel, Layout and Proto studios: search, see the license, place. Placed assets
become editable shapes of the document and need no connection afterwards.

## Using it

Open it with *Assets…* in the *Shape* menu (Vector, Pixel, Layout) or the *Insert* menu (Proto), or from the
command palette. In Vector, Pixel and Layout it is a dock panel that stays closed until you open it. In
Proto it is the *Assets* tab beside *Layers*: the components and styles of the design come first, the sources below
follow, and one search field covers both.

1. Type what you look for. The icons included with OpenFini also find German words; Iconify expects English ones.
2. Click a result, or walk through the results with the arrow keys (in Proto from the components on). Below the
   results you see its name, its set, the author and the license, with links to both and one sentence about what the license asks for.
3. Press <kbd>Enter</kbd>, double-click, use *Place*, or drag the icon onto the canvas.

**Color and size.** One-color icons take the color of the selected text; without one the current fill (Vector, Pixel,
Layout) or the color of a text in the same frame (Proto, including a color variable). Icons with several colors keep
theirs. The size is 24 px in Proto and about a twentieth of the page elsewhere. In Proto an icon joins the auto layout of
the frame you drop it on, or lands behind the selected layer. Placing is one undo step.

The button beside the search field filters by license and opens *Sources* and *Credits*.

## Sources

| Source | Works offline | What it holds |
| --- | --- | --- |
| In this document | yes | Pictures of the open document |
| Included with OpenFini | yes | Over 300 Bootstrap Icons (MIT) that the interface uses, without logos |
| Iconify | no | More than 200,000 icons of open sets from [iconify.design](https://iconify.design/) |
| Extensions | depends | Whatever an extension offers, see [For extensions](#for-extensions) |

**Iconify is off until you turn it on.** The question shows the server address and what is sent: your search words and
the names of the icons that come into view. Nothing from your document is sent, and no cookies or referrer. Offline mode
always stops it; answers you already got stay usable from a store of at most 3 MB on this device, which you can empty
under *Sources*.

*Server address* takes the address of your own Iconify server (https, or http on this computer), for example for a
company that hosts its own sets: see [Iconify API hosting](https://iconify.design/docs/api/hosting.html). The public
server is free and run on donations; it publishes no fixed limits and asks for moderate use. OpenFini waits until you
stop typing, asks for the icons of one set together, sends at most four requests at a time and reuses answers.

## Licenses and credits

Every placed asset keeps a record: source, name, set, author, license and link. It is stored with the shapes, so it
survives saving, copying, grouping, components, combining shapes, flattening and outlining strokes.

| Kind | Licenses | What to do |
| --- | --- | --- |
| No credit needed | CC0, Unlicense, 0BSD, MIT-0 | nothing |
| Notice | MIT, ISC, Apache 2.0, BSD, OFL | keep the license note when you pass on the files |
| Credit | CC BY | name the author where you publish |
| Credit, same license | CC BY-SA | name the author and share changed versions under the same license |
| Check | everything else, or not stated | read the license first |

*File ▸ Credits…* lists the assets of the document, marks those that need something, and copies or saves the credits as
text or HTML. The export dialog shows a line when an asset needs a credit; the assistant's `lint_design` and the Proto
lint rule `license-credit` report the same. This is help, not legal advice: OpenFini shows what the source states.

Assets that were rasterized (exported pictures, *Rasterize*) and copies in other programs carry no record.

## Security

SVG from a server or an extension is untrusted. `app/src/assets/svg.js` parses it without a DOM, entities or DTDs,
reads shapes, groups, gradients and presentation attributes from an allow-list, and writes a new document from the
checked values. Scripts, event handlers, style sheets, links, images, text and outside references have no way through;
size, depth, element count and `use` references are limited. The result is shown as image data, never as markup of the
page, and placed by the normal SVG importers. Records are cut to length, freed of control and direction characters, and
links are limited to http and https. Hostile files are part of the tests (`tests/assets/svg.test.js`).

## For the assistant

`search_assets`, `place_asset` and `list_asset_credits` use the same sources, checks and records. The assistant cannot
turn a source on; it tells you when one is off.

## For extensions

With the permission `assets`, an extension adds a source with `openfini.assets.registerSource({ id, name, description,
url, search, load })` from its background script (at most 5). Use the activation event `onAssets`, so that it starts when
the library opens. `search({ query, limit })` returns `[{ id, name, set, author, license, url }]` (or `{ items, more }`)
with an SPDX id as license; `load({ id })` returns `{ svg, mono }`. A server needs the `network:<origin>` permission and
`openfini.network.fetch`. The extension gets search words, never the document. Example:
[`sdk/examples/icon-source`](../sdk/examples/icon-source).

## For developers

`app/src/assets/`, loaded on demand:

| File | Job |
| --- | --- |
| `sources.js` | The source interface (`search`, `load`, `find`, `terms`), the registry and the person's settings (`prefs.assetSources`) |
| `iconify.js`, `bundled.js`, `document.js`, `extension-source.js` | The sources |
| `cache.js` | Stored answers of online sources, least recently used first out |
| `svg.js` | The gate for untrusted SVG |
| `credits.js` | License table, records, credits as text and HTML |
| `place.js`, `place-proto.js` | Placing in canvas documents and in Proto designs |
| `panel.js`, `dialogs.js` | The panel; turning a source on, Sources, Credits |

A new source is an object passed to `assetSources(app).register(source)`. Online sources set `online: true`: they stay off
until the person turns them on, and must call `app.network.assert("assets", url)` before every request. Folders and asset
packs are planned as further sources. Presentations and whiteboards have no panel yet.
