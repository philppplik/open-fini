# Box & Envelope Maker

Flat cutting patterns for a folding box with lid, an open tray and its lid, a sleeve and an envelope, from the size of your content. Cut
lines, fold lines and glue areas are separate layers, as print shops and cutting machines expect.

**Who needs it:** makers of small products, gifts and invitations, packaging designers. **Why not built in:** nothing in OpenFini draws
cutting patterns.

The panel says whether the pattern fits on A4 or A3. *Limit:* fold a paper sample first; thick cardboard needs more allowance than the
paper thickness that is taken into account here.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Box & Envelope Maker*. The assistant has the same options as the panel; every use asks first. On the command line: `ofini extension run box-maker kind=carton length=60 width=30 height=90 -o box.svg`.

**Permissions:** `document.write` (insert the drawing), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the drawing (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests: `tests/extensions-bundled/makers.test.js`.
