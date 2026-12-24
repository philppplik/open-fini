# Search & Share Preview

Shows how a page of your website looks in search results and as a shared link, says what is missing or too long, and writes title,
description, canonical address, Open Graph tags and structured data (JSON-LD). Tags that exist are replaced, the rest of the page
stays.

**Who needs it:** everybody who publishes a website. **Why not built in:** the page settings know title, description and language
only, without preview, check or tags for shared links.

*Limits:* each search engine and app decides itself what it shows. The preview picture is not loaded, because extensions have no
network.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Search & Share Preview*. The assistant has the same options as the
panel; every use asks first. On the command line: `ofini extension run share-preview html=@index.html`.

**Permissions:** `document.read` (look at the open document), `document.write` (change it or insert something), `vibe` (the
assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/data.test.js`.
