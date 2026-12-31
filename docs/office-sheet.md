# Spreadsheet (Office Suite)

The Spreadsheet app is the second app of the Office Suite (`kind: "sheet"`, contract: [office-suite.md](office-suite.md)).
It opens, edits and saves Excel workbooks (`.xlsx`, `.xlsm`, `.xltx` as a template), OpenDocument spreadsheets
(`.ods`, flat `.fods`, `.ots` as a template) and CSV / TSV, and exports PDF and PNG. Everything is lazy: the manifest
is registered when the Office suite loads, the implementation when the first spreadsheet opens.

## Using it

* **New**: Office ▸ Home ▸ *Blank spreadsheet*, *Budget* (planned vs. actual with totals, a negative-difference rule and
  a chart) or *Invoice table* (items, quantities, prices, tax and total). **Open**: File ▸ Open or drag a file in; in
  the Office studio `.csv` / `.tsv` open here too. **Save**: File ▸ Save writes the original format again (CSV and TSV
  are marked lossy: one sheet of values); the `.ofini` document keeps everything.
* **Typing**: select a cell and type; Enter / Tab commit and move, Shift reverses, Escape cancels, F2 or a double click
  edits, Alt+Enter adds a line break. Input is parsed like other spreadsheets: `1,234.5`, `$12`, `12 €`, `12%`,
  `2026-10-28`, `10/28/2026`, `28.10.2026`, `12:30`, `TRUE`; a leading `'` keeps text as text. `=` starts a formula;
  while typing one, clicking a cell inserts its reference.
* **Selection and keys**: arrows (Ctrl jumps to the edge of a block, Shift extends), Home, Ctrl+Home / Ctrl+End,
  Page Up / Down, Ctrl+A, Delete clears, Ctrl+C / X / V copy and paste TSV + HTML (formulas move with the paste inside
  OpenFini), Ctrl+D / Ctrl+R fill down / right, Ctrl+B / I / U, Ctrl+5 (strikethrough), Ctrl+F / Ctrl+H find and
  replace, Ctrl+; today's date, Ctrl+wheel zoom. Drag the square at the bottom right of the selection to fill (numbers
  continue a series).
* **Saving while a cell is open**: Ctrl+S takes the typed text and keeps the editor. Half a formula (`=sum(`) is not
  written: it stays in the editor, a notice names the cell, and the document stays unsaved. Leaving the cell, closing and
  a restart take the text as it is, so nothing typed is lost. A text that a list rule refuses stays in the cell, too.
* **Format** (ribbon and Format menu): font, size, bold / italic / underline / strikethrough, text and fill colors,
  alignment, wrap, merge, number formats (presets and custom codes such as `#,##0.00`, `0.0%`, `yyyy-mm-dd`,
  `"$"#,##0.00_);("$"#,##0.00)`), decimals, borders, column width / row height (drag a header border, double-click it
  to autofit), conditional formatting (comparisons, text contains, empty / not empty, red-to-green color scale, data bars;
  negative values grow left of zero).
* **Data**: sort ascending / descending (a single cell sorts its block, keeping a text header row), filter (buttons in
  the header row, value checklists), freeze panes (at the selection, top row, first column), insert / delete rows and
  columns (formulas, merges, charts and rules follow).
* **Charts**: Insert ▸ Chart… (column, stacked column, bar, line, area, pie, donut, scatter) from a range whose first
  row holds the series names and first column the categories. Drag to move, drag the corner to resize, double-click to
  edit, Delete removes it. Charts are drawn by the Layout studio's chart engine (`engine/layout/chart-render.js`).
* **Sheets**: tabs at the bottom (`+` adds, double-click renames, drag reorders, right-click for duplicate / delete).
* **Status bar**: sum, average and count of the selection.
* **Comments and Edit together**: *Insert ▸ Add Comment Here…* (`Ctrl+Alt+M`) comments the active cell
  ([guide](collaboration.md#comments-in-office-documents));
  live editing merges per cell (see Collaboration below).

## Numbers, dates and functions in your language

With a German interface the app shows and reads `3,5`, `1.234,50`, `28.10.2026`, `WAHR` and `=SUMME(A1;B1)`; in English
`3.5`, `1,234.50` and `=SUM(A1,B1)`. *Settings ▸ General ▸ Number and function language* (Automatic, English, German)
overrides the language of the app. It applies to cells, the formula bar, charts, dialogs, format codes (`#.##0,00`,
`TT.MM.JJJJ`), copied text, printing and PDF.

* **Stored once.** The model, files (XLSX, ODS, CSV), live editing, the assistant and `ofini` always use the canonical form
  (point, comma, English names). Two people with different languages edit the same cells.
* **Reading is generous**: English function names work in German, and so does an English formula with commas
  (`=ROUND(2.5,1)`). In a formula without `;`, a single `1,5` between two operators or parentheses is a decimal number.
* **TEXT()** results belong to the document. A German format code is stored with its language (`"[$-407]#,##0.00"`), so
  everybody sees the same text. Joining a number with `&` always writes a decimal point; use TEXT() for a local one.
* Code: `office/sheet/notation.js`, tests `tests/office/sheet-notation.test.js`. A new language is one table there.

## Formulas

Syntax as in Excel / LibreOffice with English function names and commas: `=SUM(B2:B10)`, `=Sheet2!A1*2`,
`='My data'!B:B`, `=$A$1`, operators `+ - * / ^ & = <> < > <= >= %`. Errors: `#DIV/0!`, `#N/A`, `#NAME?`, `#NUM!`,
`#REF!`, `#VALUE!`, `#NULL!`, `#ERROR!` (syntax), `#CYCLE!` (circular reference) and `#SPILL!` (an array result is
blocked). Defined names work like references: `=SUM(Sales)*TaxRate`.

Functions (about 150): math and statistics (SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTBLANK, PRODUCT, MEDIAN, MODE,
STDEV(.S/.P), VAR(.S/.P), LARGE, SMALL, RANK, ROUND/ROUNDUP/ROUNDDOWN, TRUNC, INT, ABS, SIGN, SQRT, POWER, EXP, LN,
LOG, LOG10, MOD, QUOTIENT, CEILING, FLOOR, PI, RAND, RANDBETWEEN, SUMSQ, SUMPRODUCT), conditional aggregates (COUNTIF(S),
SUMIF(S), AVERAGEIF(S), MAXIFS, MINIFS with `<`, `>=`, `<>`, `*` / `?` wildcards), logic (IF, IFS, IFERROR, IFNA,
SWITCH, CHOOSE, AND, OR, XOR, NOT), information (IS* functions, NA, N), lookup (VLOOKUP, HLOOKUP, XLOOKUP, XMATCH,
LOOKUP, INDEX, MATCH, ROW(S), COLUMN(S)), text (LEN, LEFT, RIGHT, MID, UPPER, LOWER, PROPER, TRIM, CLEAN, CONCAT,
CONCATENATE, TEXTJOIN, REPT, SUBSTITUTE, REPLACE, FIND, SEARCH, EXACT, VALUE, TEXT, FIXED, CHAR, CODE, T), date and time
(TODAY, NOW, DATE, TIME, YEAR … SECOND, WEEKDAY, EDATE, EOMONTH, DAYS, DATEDIF, NETWORKDAYS, DATEVALUE; dates are serial
days of the 1900 system), finance (PMT, FV, PV), SUBTOTAL (1–11 and 101–111) and the dynamic arrays below. The list is `FUNCTION_NAMES` in `office/sheet/functions.js`.

The engine (`office/sheet/formula.js`) parses to an AST (no `eval`), keeps a dependency index (single cells and ranges,
formula cells per column for range lookups) and recalculates only what changed and what depends on it. Dependencies
are evaluated in an explicit post-order, so long chains do not overflow the stack; cycles become `#CYCLE!`. Volatile
functions (TODAY, NOW, RAND) recalculate on every change. References are rewritten for fill / paste (`shiftFormula`),
row / column insertion and deletion (`adjustFormula`) and sheet renames.

### Dynamic arrays

FILTER(array, include, [if_empty]), SORT(array, [index], [order], [by_col]), SORTBY(array, by1, [order1], …),
UNIQUE(array, [by_col], [exactly_once]), SEQUENCE(rows, [cols], [start], [step]) and TRANSPOSE(array) return arrays, and
operators over ranges work element by element (`=B2:B9*2`, `=FILTER(A2:C9,C2:C9>100)`). A formula whose result is an
array spills it from its cell into the empty cells below and to the right; the spilled values live only in the engine
(they are not stored in the cells), other formulas and the grid read them like normal values, and `SUM(FILTER(…))`
works inside a single cell too. When a spill area holds a value or another spill, the anchor shows `#SPILL!` until the
area is free again. Editing a cell below or right of an anchor recomputes the sheet's spilling formulas and everything
that reads that area. Arrays are capped at 100 000 cells. XLSX writes a spilling formula as an Excel dynamic array
(`t="array"` over the spill area, `cm="1"` with the `XLDAPR` cell metadata in `xl/metadata.xml`, `_xlfn._xlws.FILTER`
and `_xlfn._xlws.SORT`), so Excel shows it without an implicit `@`; ODS writes it as a matrix formula. Both store the
spilled values as cached results, and the readers drop them again so the formula spills here.

### Defined names

*Data ▸ Named Ranges…* (Vibe `sheet_define_name`) stores names in `Workbook.names` (`{ "TaxRate": "Sheet1!$B$1" }`):
a reference with a sheet name, a range or a constant. Names are case-insensitive, start with a letter or `_`, use
letters, digits, `_` and `.`, and must not look like a cell (`TAX1`). Inserting or deleting rows and columns rewrites
them like formulas; an unknown name is `#NAME?`.

## Tables, validation and data tools

All of these live in `office/sheet/depth.js` (pure model operations, tested in `tests/office/sheet-depth.test.js`)
with their dialogs in `depth-dialogs.js` (loaded on first use).

* **Format as table** (*Format ▸ Format as Table…*, `sheet_format_table`): header style, banded rows and an optional
  total row with `SUBTOTAL(109, …)` under numeric columns; five styles (blue, green, orange, gray, light). The table
  style sits under the cell styles, so own fills and borders win. Running it on a table cell edits or removes the table.
* **Data validation** (*Data ▸ Data Validation…*, `sheet_set_validation`): drop-down lists (items or a source range,
  Alt+Down or the arrow button on the selected cell opens the list), number, whole-number and text-length limits, an
  optional message and *Allow blank cells*. Typed input that breaks the rule is rejected with a warning and stays in the
  editor; formulas are always accepted. Pasted values and values written by `sheet_write_range` and
  `sheet_paste_special` are checked too: if one breaks a rule, nothing is written and the cells and messages are named
  (`invalidWrites`).
* **Paste special** (*Edit ▸ Paste Special…*, `sheet_paste_special`): all, values (computed results), formulas or
  formats; add, subtract, multiply or divide into the target numbers; skip blanks; transpose. It works with cells
  copied in OpenFini (the system clipboard carries only text).
* **Group rows and columns** (*Data ▸ Group Rows / Group Columns / Ungroup / Collapse Group / Expand All Groups*,
  Alt+Shift+Right and Alt+Shift+Left, `sheet_group`): collapsed groups hide their rows or columns in the grid, in PDF
  output and in copies. An **outline gutter** left of the row headers (and above the column headers) shows a bar per
  expanded group, a +/- button on the row or column after each group, and level buttons (1, 2, 3 …) that show the
  outline up to that level.
* **Page setup and print** (*Sheet ▸ Page Setup… / Print…*, `sheet_page_setup`): portrait or landscape, A4, A3, A5,
  Letter or Legal, narrow / normal / wide margins, print area, gridlines and scaling: *Actual size*, *Fit to one page*
  or *Fit all columns on one page* (the print area is scaled down onto the chosen paper, never enlarged; with the
  column fit, rows continue on further pages). PDF export uses each sheet's setup; Print renders the pages to images in
  a hidden frame and opens the system dialog.
* **Pivot table** (*Insert ▸ Pivot Table…*, `sheet_pivot`): rows field, optional columns field and a values field
  summarized by sum, count, average, min or max, with totals, written to a new sheet (or a cell). The sheet keeps the
  definition (`Sheet.pivots`), so *Data ▸ Refresh Pivot Tables* (`sheet_refresh_pivots`) recomputes it after the data
  changes and clears rows and columns a smaller result no longer uses. The source reference follows inserted and
  deleted rows and sheet renames.
* **Sparklines** (*Insert ▸ Sparkline…*, `sheet_add_sparkline`): a line or column chart of a range inside one cell,
  drawn in the grid and in PDF / PNG output.
* **Chart data for other apps** (`sheetChartData` in `depth.js`, Vibe `sheet_chart_data`): the computed values of a
  range as `{ source, categories, series: [{ name, values }] }` (header row = series names, first column = categories,
  `seriesIn: "rows"` swaps them), so presentations and documents can chart or tabulate sheet numbers without retyping.

## Model

Plain JSON, immutable values (see the header of `office/sheet/model.js`):

```
{ version: 1, active: "s1", meta: { title }, media: {},
  sheets: [{ id, name, pos, cells: { "B3": { v?, f?, s? } }, cols: { "1": 140 }, rows: { "0": 30 },
             merges: ["A1:C1"], freeze: { r, c } | null, filter: { range, hide: { "<col>": [texts] } } | null,
             cf: [{ id, range, type, a?, b?, style?, colors? }], charts: [{ id, type, range, title, r, c, w, h, seriesIn? }],
             tables?, validation?, groups?, page?, sparks?, pivots? }],
  names?: { "<Name>": "Sheet1!$A$1:$A$9" } }
```

The optional depth fields are documented in the header of `office/sheet/depth.js`; `shiftAxis` keeps their ranges in
step with inserted and deleted rows and columns.

A cell's `v` is a number, string or boolean, `f` a formula without `=`, `s` a style `{ b, i, u, st, color, fill, ha,
va, wrap, nf, font, size, bd: { t, r, b, l } }`. Number formats are always format codes (`nf`); the toolkit presets
convert with `fmtToCode` (`office/sheet/numfmt-code.js`, which also renders codes and backs TEXT()). The active sheet
(`active`) is view state and does not create undo steps; every other change goes through `commitOffice`.

## Formats

| Format | Read | Write | Notes |
| --- | --- | --- | --- |
| XLSX / XLSM / XLTX | values, shared / inline strings, formulas (shared formulas expanded, `_xlfn.` / `_xlws.` prefixes), dynamic arrays, cached values, number formats, fonts, fills, borders, alignment, wrap, merges, column widths, row heights, hidden rows / columns, frozen panes, autofilter range, conditional formats (cellIs, containsText, blanks, 2-color scales), charts, 1904 dates, defined names, print areas, tables (`xl/tables`), data validation (list, decimal, whole, text length), outline groups, page setup, sparklines (`x14`) | everything the model has, with cached results, and comments; a table whose header cells are not unique text is written as formatted cells | macros, pictures, shapes, legacy array-formula semantics, filter criteria, sheet-scoped names (they become workbook names) and other validation kinds are reported in the import report |
| ODS / FODS / OTS | values, OpenFormula (`of:=SUM([.A1:.B2])`), styles, data styles, merges, sizes, frozen panes and active sheet (settings.xml), named ranges and expressions, content validations, row and column groups, page layouts and print ranges, matrix formulas, sparklines (`calcext`), OpenFini tables | the same; tables are database ranges named `OpenFiniTable_…` with their look written into the cell styles (taken out again on reading) | charts and conditional formats are not written yet (the export says so) |
| CSV / TSV | separator sniffing (comma, semicolon, tab), typed input parsing | active sheet values (dates formatted) | lossy |
| PDF | – | every sheet, A4 pages (columns that do not fit continue on further pages), charts | via `toolkit/export.js` |
| PNG | – | the active sheet's used range at 2x | |

Hostile input: ZIP limits and safe names from `engine/office/zip.js`, the XML parser never expands entities, huge
repeated ODS rows and columns are not expanded, at most 2,000,000 cells per range in functions.

## Architecture

| Part | File |
| --- | --- |
| Manifest | `app/src/office/sheet/manifest.js` (registered in `office/index.js`) |
| Implementation (create, open, save, mount, describe, adapters, `calcFor(doc)`) | `app/src/office/sheet/app.js` |
| Model and operations, templates, records | `app/src/office/sheet/model.js` |
| Formula engine / functions / values | `formula.js`, `functions.js`, `values.js` |
| Number format codes | `numfmt-code.js` |
| Codecs | `xlsx.js`, `ods.js`, `csv.js` |
| Cell look, chart data, export display lists | `render.js` |
| Grid UI (canvas, virtual axes from `toolkit/virtual.js`, frozen panes, editor, fill handle, charts) | `view.js` |
| Dialogs (function, chart, conditional formatting, filter, find / replace, number format) | `dialogs.js` |
| Tables, names, validation, paste special, groups, page setup, pivot, sparklines, chart data | `depth.js`, dialogs in `depth-dialogs.js` |
| Depth features in XLSX / ODS (outline levels, baked table looks, pivot names, validation bounds) | `depth-io.js` |
| Commands and the context menu (registered when the app loads) | `app/src/commands/office-sheet.js` |
| Menus (`officeKinds: ["sheet"]`) | `app/src/studios/office.js` |
| Styles (loaded on demand) | `app/styles/office-sheet.css` |
| Vibe tools | `app/src/vibe/tools/office-sheet.js`, `office-sheet-depth.js` (group *Spreadsheets*) |
| Tests | `tests/office/sheet-formula.test.js`, `tests/office/sheet-codecs.test.js`, `tests/office/sheet-depth.test.js`, `tests/office/sheet-depth-io.test.js` |

The grid draws into one canvas: four quadrants (frozen rows × frozen columns), only the visible rows and columns, so a
sheet of a million rows costs the same as a small one. A transparent scroller on top provides native scrolling and
focus; the screen reader gets the active cell and its value through a live region and the formula bar.

## Vibe

`sheet_describe`, `sheet_read_range` (computed values, optional formulas and formats, 5000 cells per call),
`sheet_write_range` (typed input, `=` formulas), `sheet_set_formula` (with `fillTo`), `sheet_format`, `sheet_add_sheet`,
`sheet_add_chart`, `sheet_add_rule` (data bars, color scale, comparisons), `sheet_format_table`, `sheet_define_name`,
`sheet_set_validation`, `sheet_paste_special`, `sheet_group`, `sheet_page_setup`, `sheet_pivot`,
`sheet_refresh_pivots`, `sheet_add_sparkline` and `sheet_chart_data` (read-only, works on any open spreadsheet). The skill `analyze-sheet-data` combines them. Cross-app: `office_tables_to_sheet` and
`office_sheet_to_document` ([vibe-studio.md](vibe-studio.md#office-semantic-and-cross-app-tools)). Each edit is one undo step labelled "Vibe: …". `office_describe` uses the app's `aiAdapter.describe`;
`office_new` creates spreadsheets from the templates; `office_export` writes every format above.

## Collaboration

`collabAdapter.records` flattens the workbook into `cell:<sheet id>!A1` records (one per cell) and `sheet:<id>`
records (name, position, sizes, merges, freeze, filter, rules, charts, tables, validation, groups, page setup,
sparklines); `meta:title` and `meta:names` (defined names) are shared, the active sheet is not. Concurrent edits of different cells merge; the same cell goes to the later writer.
Cells that arrive before their sheet are kept and applied when the sheet arrives; Undo and Redo revert only your own
cells. Other members see your active cell (a marker with your name). Limit: inserting or deleting rows and columns
renumbers every cell below or to the right (each becomes a record change), so a cell someone edits at the same moment
can end up in the shifted position of the old address.

## Known limits

Spill references (`A1#`), LET / LAMBDA, INDIRECT / OFFSET, real pivot-table parts in XLSX (pivot tables are written
as values; their definition travels as a hidden name `_OpenFini_Pivot_<n>` and is refreshed only in OpenFini), pictures,
rich text inside a cell, more than one selection range, charts and conditional formats in
ODS output, legacy `.xls`. Local notation exists for English and German.
