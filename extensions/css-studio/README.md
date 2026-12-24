# CSS Effects

Sets up color gradients, soft layered shadows, frosted glass, cut-out shapes, buttons with all states and text that grows with the
screen, with a live sample. Copies the CSS or adds the class to the style sheet of your website.

**Who needs it:** people who build websites and do not want to calculate clamp() or draw a clip-path by hand. **Why not built
in:** the style panel of Code sets single properties; these effects need several that fit together.

*Limits:* one class at a time; the sample in the panel is not your page.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *CSS Effects*. The assistant has the same options as the panel; every
use asks first. On the command line: `ofini extension run css-studio kind=type small=18 large=28 -o type.css`.

**Permissions:** `document.read` (look at the open document), `document.write` (change it or insert something), `vibe` (the
assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/data.test.js`.
