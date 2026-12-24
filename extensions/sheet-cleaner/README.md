# Table Cleaner

Tidies the open spreadsheet or a pasted table: extra spaces, empty rows, double rows, numbers and dates that are only text (US and
European style), upper and lower case, and splitting a column. The result is shown before anything changes.

**Who needs it:** everybody who gets lists from other programs. **Why not built in:** the spreadsheet has functions such as TRIM
for single cells, but no way to clean a whole table.

*Limits:* at most 5,000 cells at once. Cells with formulas are never changed, and with formulas in the table no rows are removed.
Colors and formats stay in their place when rows move up.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *Table Cleaner*. The assistant has the same options as the panel; every
use asks first. On the command line: `ofini extension run sheet-cleaner text=@list.csv double=true -o clean.csv`.

**Permissions:** `document.read` (look at the open document), `document.write` (change it or insert something), `vibe` (the
assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the work (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests:
`tests/extensions-bundled/data.test.js`.
