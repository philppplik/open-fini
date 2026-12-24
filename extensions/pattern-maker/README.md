# Pattern Maker

Sixteen patterns that repeat without a seam: dots, stripes, checkerboard, gingham, plus signs, zigzag, waves, fish scales, hexagons,
triangles, herringbone, arcs, terrazzo and confetti. Insert a filled area, insert one tile, or copy it as a CSS background.

**Who needs it:** everybody who needs a background, wrapping paper or fabric. **Why not built in:** the assistant can draw a few simple
patterns; people had no panel, no seamless tile and no CSS.

Everything is placed as shapes, one path for each color, so you can recolor or edit it. The same variation number always gives the same
picture. *Limit:* very small patterns on a large area are refused; use a tile.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Pattern Maker*. The assistant has the same options as the panel; every use asks first. On the command line: `ofini extension run pattern-maker kind=scales size=60 -o scales.svg`.

**Permissions:** `document.write` (insert the drawing), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the drawing (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests: `tests/extensions-bundled/makers.test.js`.
