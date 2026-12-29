# Cards on a Sheet

Puts many copies of the open page on one sheet of paper, or every page once (name badges), with crop marks. It turns the paper when
more cards fit that way and tells you how many there are.

**Who needs it:** everybody who prints business cards, labels, tickets or table cards. **Why not built in:** the PDF export prints pages
one by one.

The cards are pictures with the print quality you choose; edit the card in its own document and make the sheet again. If a color reaches
the edge of your card, make the page 3 mm larger on each side and enter 3 as cutting allowance. *Limit:* one sheet at a time; fine
quality with large photos can be too much for one sheet.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Cards on a Sheet*. The assistant has the same options as the panel; every use asks first. It needs an open document, so the command line cannot run it.

**Permissions:** `document.read`, `document.write`, `export` (to draw your cards on the sheet), `vibe`. No network.

## Code layout

`src/lib.js` holds the options and the drawing (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests: `tests/extensions-bundled/makers.test.js`.
