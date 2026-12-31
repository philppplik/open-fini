# Layout Studio

The Layout studio is for brochures, books and print: pages with master pages, text frames that flow across pages, paragraph and character styles, tables with formulas, linked charts, data merge, and PDF export with bleed and crop marks. It also imports PDFs as editable pages.

## Pages and masters

- The **Pages panel** shows thumbnails (drag to reorder), add, duplicate and delete, **master pages** and *Facing pages*.
- **Master pages** stand at the top of the panel. *New master page…* asks what is on it (header, footer, page number, the content of a page) and which pages get it; you can also drag a master onto a page.
- Click a master to edit it. A bar above the page says that a master is open and on how many pages your changes appear; *Done editing master* or Escape leads back.
- Double-click something that comes from a master to change or hide it on this page only, or to open the master. Ctrl+Shift+click makes it editable at once. What you changed on one page stays when the master changes.
- Fields from the **Text** menu (page number, page count, date) are filled per page.
- **Document Setup…** sets page size, margins, columns, gutter and bleed. Guides and a grid are available as in the other studios.

## Text

| Task | How |
| --- | --- |
| Draw a text frame | `T` |
| Flow overflow | A red **+** marks overflow. Click it, or use the *Text* menu: *Autoflow Text into New Pages* goes on until all of the text is visible, *Flow Text into a New Frame* adds one linked frame. Nothing is covered: when the next page is full at that place, a new page goes in between |
| Link and unlink frames | *Text ▸ Link Text Frames* (in selection order), *Unlink* |
| Styles | The **Styles** panel: Body, Heading 1-3, Caption and Quote can be added with one click; click to apply (Alt+click also removes all other formatting). A **+** behind the name means that the text was changed by hand; the round arrow gives the style the look of the selected text, and every text with the style follows |
| Table of contents | *Text ▸ Generate Table of Contents* builds a contents page from the styles Heading 1-3; choose it again to update it |
| Typography | Justification, hyphenation (US English only), tabs with leaders, bullets and numbering, drop caps, widow and orphan control |
| Image frame | `I`; drop or place an image to crop-fill it; double-click it to move the picture inside, Escape leads back to the frame |

## Tables and charts

The Table tool (`B`), Chart tool (`H`), the Data panel and the Table menu create editable tables (formulas such as `=SUM(B2:B5)`, merge, number formats, CSV and spreadsheet paste) and charts (about 20 presets, linked to a table). See [[Tables and Charts]].

## Data merge

Data merge makes one page per person or product from a list, for example name badges or invitations. *Text ▸ Data Merge…* opens it in the Data panel, in three steps:

1. **List**: load a CSV file (the first row holds the column names) or try the example. The list is saved in the document. Everybody who gets the document can read it.
2. **Fields**: click into a text and then on a column. A placeholder such as `<<First name>>` appears.
3. **Check and export**: step through the records and see each one on the page. Empty values and placeholders without a column are listed, with a repair for a mistyped name. Then export one PDF with all records.

## Output

PDF export embeds TrueType and OpenType fonts you added in the Type panel (*Add font file…*, one file per family; add bold and italic as separate families). Other families fall back to the standard PDF fonts (Helvetica, Times, Courier). Bleed and crop marks are options in the Export popup ([[Export and Publish]]). PDF is DeviceRGB; there is no PDF/X, tagged PDF or CMYK.

## PDF import

PDF, Illustrator files with PDF content and EPS with PDF open as editable Layout documents with an import report. Presentation slides exported as PDF become one page per slide. See [[File Formats]].

## Shortcuts

Layout shares the vector tools (see [[Vector Studio]]) and adds `T` text frame, `I` image frame, `B` table and `H` chart ([[Keyboard Shortcuts]]).

## Limits

No footnotes, indexes, cross references, books or per-page numbering formats. The engine supports text wrap around shapes and baseline grids, but there is no UI for them yet. No OpenType features, right-to-left or complex scripts. See [[Roadmap and Known Limits]].

## See also

- [[Tables and Charts]]
- [[Export and Publish]]
- [[Studio Overview]]
- [[File Formats]]
