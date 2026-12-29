# App Icon Set

Turns the open page or the selected layers into every icon file for a website (favicon.ico, home screen, web manifest, ready
HTML), a phone app (store pictures, all sizes) and a computer program (ICO, ICNS, PNG), as one ZIP file. The preview shows the
icon large and small, on light and dark, and cut to a circle.

**Who needs it:** everybody who publishes a website or an app. **Why not built in:** *Export* saves one size at a time and has no
ICO, ICNS or web manifest.

*Limits:* one design for all sizes; for 16 pixels a simpler drawing is often better.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *App Icon Set*. The assistant has the same options as the panel; every
use asks first. It needs an open design, so it does not run on the command line.

**Permissions:** `document.read` (look at the open document), `export` (draw the page as a picture), `files` (the save dialog),
`vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/pictures.test.js`.
