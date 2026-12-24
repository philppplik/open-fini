# Technical Shapes

Spur gears with real involute teeth, discs with bolt circles, hexagon bolts M3 to M20 with nuts, rulers in centimeters and inches, and
protractors, in exact millimeters.

**Who needs it:** engineers, teachers, makers with a laser cutter or 3D printer. **Why not built in:** the Scene Studio draws diagrams;
nothing calculated technical shapes.

The panel tells you the pitch circle, the wrench size or the material left between two holes. Bolt sizes follow ISO 4014, 4017 and 4032.
*Limits:* gears have no undercut for few teeth and no profile shift, and are not meant for highly loaded machines.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Technical Shapes*. The assistant has the same options as the panel; every use asks first. On the command line: `ofini extension run technical-shapes kind=gear teeth=24 module=2 -o gear.svg`.

**Permissions:** `document.write` (insert the drawing), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the drawing (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests: `tests/extensions-bundled/makers.test.js`.
