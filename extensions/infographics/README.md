# Infographic Maker

Draws people or squares out of 100, treemaps, funnels, pyramids and time plans from simple lines such as “By train: 46” or
“Design: 2027-01-04 to 2027-01-15”. Everything is placed as editable shapes and text.

**Who needs it:** reports, posters, lessons, project plans. **Why not built in:** the chart tool draws bars, lines, areas, pies
and radar charts; these kinds were missing.

*Limits:* the picture does not follow a table; change the numbers and insert it again.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Infographic Maker*. The assistant has the same options as the panel;
every use asks first. On the command line: `ofini extension run infographics kind=funnel data=@numbers.txt -o funnel.svg`.

**Permissions:** `document.write` (change it or insert something), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/pictures.test.js`.
