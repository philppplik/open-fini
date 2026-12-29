# Color Vision Check

Shows your page as people with a red, green or blue deficiency see it, and as a gray printout. It lists the color pairs of your
layers that look almost the same to them, suggests the nearest lighter or darker color, and changes one pair or all as one undo
step.

**Who needs it:** everybody who uses color to tell things apart: charts, maps, buttons. **Why not built in:** the design check and
Palette Pro measure the contrast of text; nothing showed or repaired mixed-up colors.

*Limits:* the simulation (Machado, Oliveira and Fernandes, 2009) shows the strongest form. Only plain fill colors of layers are
compared, not photos, gradients or charts.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Color Vision Check*. The assistant has the same options as the panel;
every use asks first. It needs an open design, so it does not run on the command line.

**Permissions:** `document.read` (look at the open document), `document.write` (change it or insert something), `export` (draw the
page as a picture), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/pictures.test.js`.
