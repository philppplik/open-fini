# Mockup Maker

Shows the open page or the selected layers on a phone, tablet, laptop or monitor, in a browser window or in a picture frame. Opens
a new document with separate layers for frame, screen and background, so you can recolor and move everything.

**Who needs it:** designers who present a website, an app or a poster, and shops that sell prints. **Why not built in:** Proto
shows frames only while a prototype plays; there was nothing to make a picture of it.

*Limits:* flat, generic frames from the front, no real products and no perspective.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Mockup Maker*. The assistant has the same options as the panel; every
use asks first. It needs an open design, so it does not run on the command line.

**Permissions:** `document.read` (look at the open document), `document.write` (change it or insert something), `export` (draw the
page as a picture), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/pictures.test.js`.
