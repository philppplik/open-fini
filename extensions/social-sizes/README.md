# Social Media Sizes

Saves your page as square post, portrait post, story, link preview, video cover, wide cover and tall pin at once. When the shape
differs, everything is shown with a blurred or colored edge, or the picture is filled and you choose what must stay visible. A
warning says where a lot is cut off.

**Who needs it:** clubs, shops and everybody who posts the same thing in several places. **Why not built in:** the assistant can
build a new layout for each format with a skill; there was no quick way to turn one finished picture into all sizes.

*Limits:* it adapts the picture, not the layout; for text that must stay large, design the story separately.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Social Media Sizes*. The assistant has the same options as the panel;
every use asks first. It needs an open design, so it does not run on the command line.

**Permissions:** `document.read` (look at the open document), `export` (draw the page as a picture), `files` (the save dialog),
`vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/pictures.test.js`.
