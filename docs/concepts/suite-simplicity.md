# Concept: one simple suite

Status: **plan**, not built. Checked on 2026-12-24 against `main` at 1.4.0-beta.2.

The goal: a creative suite for everyone, led by AI, with professional depth, intuitive first and never cluttered. This
page answers seven questions of the owner: docking, Liquid Glass, security and accessibility, simpler defaults, the
same start page everywhere, Office for real documents and papers, and what else would help across studios.

It builds on these pages and does not repeat them: [ai-native-suite.md](ai-native-suite.md) (master plan),
[suite-tools-and-skills.md](suite-tools-and-skills.md) (capability registry, UX budgets),
[studio-gap-analysis.md](studio-gap-analysis.md) (ids such as X-3), [roadmap-next-major.md](roadmap-next-major.md)
(R1 to R22), [ui-polish-audit.md](ui-polish-audit.md), [ADR 0033](../adr/0033-docking-layout.md) (docking) and
[ADR 0015](../adr/0015-liquid-glass-refraction.md) (Liquid Glass, removed).

## Contents

1. [Short version](#short-version)
2. [Findings](#findings)
3. [One shared model](#one-shared-model)
4. [Office for reports and papers](#office-for-reports-and-papers)
5. [Accessibility](#accessibility)
6. [Security people can see](#security-people-can-see)
7. [Liquid Glass in Labs](#liquid-glass-in-labs)
8. [Further ideas](#further-ideas)
9. [Wave plan](#wave-plan)
10. [Owner decisions](#owner-decisions)
11. [How this was checked](#how-this-was-checked)
12. [Sources](#sources)

## Short version

* **Repair before adding.** Twelve things are broken today, most of them in tables and keyboard use. They are
  [wave 0](#wave-0-repair-now) and fit into 1.4.0-beta.3.
* **One start page, twelve fillings.** Every studio opens with the same page: describe it, start blank, templates,
  recent, open, a short tour. Only the content differs.
* **Three layouts with the same names everywhere:** Simple, Full, Focus. Special ones (Photography, Sculpting) stay as
  a second group. Layouts people changed or saved are never touched.
* **Docking is good enough.** Make panels reachable in every studio first; dock the timeline and the preview later.
* **Tables you can touch**, then notes, charts, sources and an index. The chart engine exists already; Document just
  does not use it.
* **Liquid Glass: yes as a small Labs look, no as a promise.** Real refraction works only in Chromium engines.
* **Accessibility and security are above average in features but have holes in daily use.** Automated checks in the
  journey tests keep them closed.

## Findings

Rank: how much it hurts a beginner (B) and a professional (P), 1 (little) to 5 (blocks the work).

### Broken

Steps to reproduce are in [wave 0](#wave-0-repair-now).

| Finding | Evidence | B | P |
| --- | --- | --- | --- |
| *Table Styles…* does nothing | The card is highlighted, the table stays the same | 5 | 4 |
| Proto keeps the keyboard focus | Tab, Shift+Tab, Escape and F6 never leave the canvas, even when it is empty | 3 | 5 |
| Delete or typing over several cells changes only the first | Cells (0,0) to (1,1) selected: three keep their text | 5 | 5 |
| *Sort* moves the headings to the bottom of a new table | New tables have no header row flag | 5 | 3 |
| *Insert Column* pushes the table off the page | 453 pt become 604 pt, then 906 pt; the rest is cut off | 5 | 4 |
| A table at the very start cannot get text above it | Enter and Arrow Up stay in the cell | 4 | 3 |
| *Insert Chart…* from the command palette in Document adds an invisible object | It lands on the hidden design page of the file; the document does not change | 4 | 3 |
| No *Window* menu in Document, Spreadsheet, Presentation, Whiteboard and Scene | [workspaces.md](../workspaces.md) sends people there for panels and workspaces | 3 | 4 |
| "nullnull" in *Settings ▸ Security and privacy* | Shown under *App lock* while the lock is off | 3 | 2 |
| Controls without a name, text below AA contrast | See [Accessibility](#accessibility) | 2 | 3 |
| *Split Cell* on a normal cell adds an empty undo step | Nothing visible happens and nothing is said | 2 | 2 |

### Missing

| Finding | B | P |
| --- | --- | --- |
| Column widths and row heights cannot be changed at all, by mouse, keyboard or dialog. The operation `colWidths` exists; nothing calls it | 5 | 5 |
| Document has no chart, although Spreadsheet, Presentation, Whiteboard and Layout share one chart engine | 4 | 5 |
| Total rows are plain text: change a number and the total stays wrong. `=SUM(ABOVE)` stays text | 4 | 4 |
| No endnotes; footnotes appear in one list at the end of the text, not at the foot of the page; their dialog loses formatting | 2 | 5 |
| No citations, bibliography, alphabetical index, list of figures or equations in Document | 1 | 5 |
| The table of contents has no options: three fixed levels, no title, no menu of its own | 3 | 4 |
| Pictures in Document have no resize handles | 5 | 4 |
| Only Vibe lets people describe what they want on its start page | 5 | 2 |
| Interface scale ends at 160 %, and the desktop app has no page zoom | 3 | 3 |

### There, but hard to find

| Finding | B | P |
| --- | --- | --- |
| Vector, Pixel, Layout and Code open with the same generic suite page and a dimmed toolbox around it. Code has a template gallery, but only after a document exists | 5 | 2 |
| Table styles, sort, totals and column fitting are missing from the right-click menu; there is no bar for the selected table | 4 | 3 |
| The palette finds nothing in Document for "table width", "column width", "endnote" or "index", and does not say what comes closest | 4 | 3 |
| At 1440 px, design, themes and track changes of Document sit behind "…" | 3 | 3 |
| Presentation and Whiteboard share one icon | 2 | 1 |

### Studios compared

"Controls" counts everything that can be operated with a fresh document open, menus included.

| Studio | With no document | *File ▸ New* | Layout presets today | Tools sit | Controls |
| --- | --- | --- | --- | --- | --- |
| Vector | Generic suite page | Size dialog, blank only | Essentials, Typography, Minimal | Left, bar on top | 93 |
| Pixel | Generic suite page | Size dialog, blank only | Essentials, Photography, Painting | Left, bar on top | 112 |
| Layout | Generic suite page | Size dialog, blank only | Essentials, Typography, Data, Review | Left, bar on top | 86 |
| Code | Generic suite page | Template dialog | Essentials, Review, Focus | None | 80 |
| Vibe | Prompt and ideas | Size dialog | Essentials | None | not counted |
| Document | Launcher, 22 templates | Launcher | Essentials, Review | Ribbon on top | 60 |
| Spreadsheet | Launcher | Launcher | Essentials | Ribbon on top | 69 |
| Presentation | Launcher | Launcher | Essentials | Ribbon on top | 64 |
| Whiteboard | Launcher | Launcher | Essentials, Review | Ribbon on top | 65 |
| Scene | Five cards, no recent files | Creates at once | Essentials, Motion, Audio | Own bar | 80 |
| Proto | Three starters, five templates | Starter dialog | Essentials | Floating bar, bottom | 74 |
| World | Four cards | Creates at once | Essentials and six by task | Bar on top | 169 |

A blank Vector page takes two clicks (*New Document*, *Create*), which is good. The cost for beginners is not the
number of clicks but what they see next: World opens with 25 mesh buttons, Proto with an empty *Variables* panel over a
third of the height, Pixel with 112 controls.

## One shared model

### Start page

One module draws the page for every studio; a studio supplies data only. It replaces the generic suite page inside a
studio, the launcher of Office and the separate start screens of Code, Scene, Proto and World. The toolbox and the
panels stay hidden until a document exists, so nothing dimmed and unusable surrounds the page.

```text
+------------------------------------------------------------------------+
|  Vector                                            [ Take a short tour ]|
|  Logos, icons, posters and illustrations                                |
|                                                                         |
|  +-------------------------------------------------------------------+  |
|  | Describe what you want to make...                        [Create] |  |
|  +-------------------------------------------------------------------+  |
|   A logo for a bakery    An icon set    A birthday card                 |
|                                                                         |
|  Start                                                                  |
|  [ Blank ]  [ Open... ]  [ From a photo ]                               |
|                                                                         |
|  Templates                                              [ Show all 24 ] |
|  [ Logo ]  [ Poster ]  [ Icon ]  [ Business card ]  [ Social post ]     |
|                                                                         |
|  Recent                                                                 |
|  [ bakery.ofini ]  [ flyer.ofini ]  [ map.svg ]                         |
+------------------------------------------------------------------------+
```

Rules:

* The order never changes: describe, start, templates, recent. The tour sits top right. Empty groups are not shown.
* At most five templates and four recent files are visible; *Show all* opens the full gallery with a filter.
* **Without an AI connection** the field stays and says what it needs, with two buttons: *Use AI on this device* and
  *Connect an AI*. Typing also filters the templates, so the field is useful offline.
* *Blank* creates the document at once with a sensible size. *File ▸ New* keeps the size dialog and gets the same
  templates.
* The page is a list of headings and buttons in reading order; the field has the focus.
* The suite page (all studios) remains for the first start and under the logo.

What each studio supplies:

| Studio | Third button under *Start* | First templates |
| --- | --- | --- |
| Vector | From a photo (trace) | Logo, poster, icon, business card, social post |
| Pixel | Open a photo | Photo print, collage, social post, banner, blank painting |
| Layout | Import PDF or Word | Flyer, brochure, invoice, booklet, menu card |
| Code | Open a folder | The existing website gallery |
| Vibe | Continue the last chat | The existing ideas |
| Document | Import from Google | Letter, résumé, report, academic paper, invoice |
| Spreadsheet | Import CSV | Budget, invoice, schedule, inventory, grade list |
| Presentation | From a document | Pitch, lesson, report, photo story |
| Whiteboard | Paste sticky notes from a list | Brainstorm, kanban, mind map, retrospective |
| Scene | Import clips | Film, reel, title, slideshow, motion graphic |
| Proto | Import a Figma file (Labs) | The existing three starters and five templates |
| World | Import a 3D model | Object, product shot, room, logo in 3D, game level |
| Sound (soon) | Record | Beat, song, podcast, sound effect |

The contract is one object per studio in `studios/registry.js`: `start: { tagline, ideas, actions, templates, tour }`.
A test fails when a studio has none, so new studios cannot forget it.

### Layout presets

| Preset | Meaning, the same everywhere | Example Vector | Example World |
| --- | --- | --- | --- |
| **Simple** (default for new users) | The panels most people need, at most two tabs per group, the tools of the first ten minutes | Appearance, Layers | Scene list, Properties; mesh tools appear when a mesh is edited |
| **Full** | Everything the studio has, today's *Essentials* | All nine panels | All panels and tools |
| **Focus** | Only the work and one floating bar; panels open as drawers | Canvas and tools | Viewport and bar |

A second group, *For a task*, keeps the special ones: Typography, Photography, Painting, Data, Review, Motion, Audio,
Modeling, Shading, Animation, Sculpting, UV, Render. The switch sits in the same place in every studio: *Window ▸
Workspace* and the panel button at the right end of the tab bar.

Simple hides, it never removes: every command stays in the menus and the palette, and a hidden panel opens when a
command needs it. "Show everything" at the end of the tool list switches to Full. Budgets follow
[suite-tools-and-skills.md](suite-tools-and-skills.md#ux-rules-that-keep-this-calm).

Migration, on the first start of the new version:

1. A studio whose layout was changed by the user keeps it exactly. It appears as *My layout*.
2. Saved workspaces keep their names and win over built-in ones, as today.
3. A studio with an unchanged *Essentials* gets *Full*, so nobody loses a panel. One quiet hint offers *Simple*.
4. New installations start with *Simple*.
5. `Essentials`, `Minimal` and `Focus` stay valid as aliases in saved settings, profiles and scripts.

### Docking

What exists: docking, tabs, floating and tear-off windows, collapse to icons, maximize, drawers, a keyboard move mode.
More freedom would mostly help people who already manage well. In this order:

| Step | Change | When |
| --- | --- | --- |
| D1 | *Window* menu in all studios, with *Panels* and *Workspace* | Wave 0 |
| D2 | A closed panel can be reopened from the place it was: a "+" at the end of each tab group lists what is closed | 1.4.0 |
| D3 | Double-click on a splitter restores the default size; panels never get smaller than their content needs | 1.4.0 |
| D4 | Timeline (Scene), preview and terminal (Code) and the variables of Proto become ordinary panels | 1.5 |
| D5 | One arrangement per screen setup: laptop alone, laptop with a second screen | 1.5 |

Not planned: dragging panels between two torn-off windows and free splitting of the document area. Both cost much and
answer no observed need.

### One place for context tools

Today the options of the selected object appear in a bar on top (Vector), in a ribbon (Office), in a floating bar
(Proto) or only in the right-click menu (tables). One rule for all:

* **Left or bottom:** tools, things you pick up. **Right:** panels, all properties. **Next to the selection:** one bar
  with at most eight actions for exactly this object. It never holds something that exists nowhere else.
* The bar moves out of the way of the selection and of the pointer, can be pinned to the top (setting for the whole
  suite), and is reachable with `Alt+F10`.
* Its last button is *Ask AI about this*, with the object as context.

```text
   Table selected in Document
   [+ Row] [+ Column] [Merge] [Style v] [Header row] [Sort v] [Total] [Ask AI]
```

The model behind it is `selectionBar(context)`: a list of command ids per kind of object. Kinds are open, so later
non-destructive objects (smart objects, filters, adjustment layers, masks, planned separately) register their own
actions without a second bar or a new panel system. The start page and the presets need no change for them either.

## Office for reports and papers

### Tables

People expect a table to react to the mouse. The model stays, with small optional additions:

| Addition | Type | Purpose |
| --- | --- | --- |
| `rows[].height` | points, minimum height | Drag a row border |
| `cells[].borders` | four sides, each style, width, color | Borders per cell; the table's own value stays the default |
| `cells[].formula` | text, for example `=SUM(ABOVE)` | Live totals; the shown value is stored next to it |
| `table.align`, `table.width` | left, center, right; points or percent | Position and *Fit to page* |

Interaction:

* Drag a column or row border; with `Shift` only this column changes, otherwise the neighbor gives way, so the table
  keeps its width. Double-click fits the content. *Table ▸ Size…* offers the same as numbers (keyboard, and WCAG 2.5.7).
* A real cell selection: dragging marks cells, not text. `Shift` + arrows extend it cell by cell. Delete, typing,
  copy, paste, color and alignment act on all marked cells. Clicking above a column or left of a row marks it.
* "+" between rows and columns on hover and on focus. New columns share the existing width.
* New tables start with a header row; the grid picker has a check box for it.
* Formulas use the engine of Spreadsheet (`engine/layout/formula.js`): `SUM`, `AVERAGE`, `COUNT`, `MIN`, `MAX` with
  `ABOVE`, `LEFT` or cell names.
* Bigger calculations: *Insert ▸ Linked Sheet*, using the link that Presentation already has (`sheet-link.js`).

### Charts

Yes, native charts are possible with little risk: `engine/layout/chart-*` draws them, and
`office/slides/chart-xml.js` writes and reads editable PowerPoint charts. Document gets a block
`{ type: "chart", chart, width, height, align, alt }` and *Insert ▸ Chart…*, also as *Chart from This Table*, which stays
linked to the table. DOCX uses the same chart part inside a drawing; ODT an embedded chart object, as ODP does. PDF and
HTML get vector graphics with the alternative text. Drawings use the text box and picture functions of today plus
*Insert ▸ Drawing*, which opens Vector and keeps the result editable.

### Notes

* Footnotes and endnotes share one store: `notes: { [id]: { kind: "foot" | "end", blocks } }`. Old `footnotes` are read
  as before.
* Footnotes sit at the foot of their page in the page view and in the PDF; endnotes at the end of the document or
  section. Until the page view can do that, the list keeps its place and is named honestly.
* A note is edited in place, with formatting and links; `Mod+Alt+F` inserts, `Escape` returns to the text.
* Convert one or all notes to the other kind; numbering 1, i, a or symbols; restart per page or section.
* DOCX (`w:footnote`, `w:endnote`) and ODT (`text:note-class`) keep the kind. Today endnotes arrive as footnotes.

### Sources and citations

A document carries its own sources, so it works for everyone who opens it:
`sources: { [key]: <CSL-JSON item> }`, an inline run `{ type: "cite", items: [{ key, locator, prefix, suffix }] }` and a
block `{ type: "bibliography" }`.

* **Panel *Sources***: search, add by form, import BibTeX, RIS and CSL-JSON, find duplicates, see what is not cited.
* **Insert Citation** (`Mod+Alt+C`, if free): type an author or title, press Enter, add a page if needed.
* **Style**: APA, MLA, Chicago (author-date and notes), IEEE, Harvard, Vancouver, plus own `.csl` files. Changing the
  style rewrites all citations and the bibliography.
* **DOI lookup** is off until the user agrees, asks once per session, sends only the DOI to doi.org or Crossref, never a
  mail address, and is blocked in offline mode. The result is shown before it is added.
* **AI may never invent a source.** `document_citation` accepts only keys that exist in the document; an unknown one is
  an error. The assistant can suggest where a source is missing.

Style engine: citeproc-js is licensed CPAL or AGPL, and the CSL plugin of citation-js depends on it, so neither fits
the MIT rule. The plan is an own interpreter for the part of CSL 1.0.2 that the six styles need, tested against
expected output written for this purpose. The official style files are CC BY-SA 3.0: they can be shipped unchanged as
separate data with their authors and a link to citationstyles.org ([decision 3](#owner-decisions)).

Exchange: Word stores sources as `CITATION` and `BIBLIOGRAPHY` fields with a source list; Zotero stores CSL data in its
own fields. Reading both keeps the citations live; writing uses Word's own form. A file goes back to Zotero only as
visible text at first, and the export report says so.

### Index

There is no alphabetical index at all today; "Table of Contents" is the only list. Marking uses an inline run
`{ type: "indexMark", main, sub, see, range, bold }`, which is invisible except when *Show marks* is on.

* **Mark** the selection with `Mod+Alt+X`, if free: main entry, subentry, *see* and *see also*, only here or every
  occurrence, a page range for a longer passage.
* **Panel *Index***: all entries as a tree; rename, merge, jump to each place; hints such as "Color and Colour".
* **Word list** (concordance): one term per line, also in the file form of LibreOffice.
* **AI proposal**: suggests entries from headings and frequent terms; the user ticks what to keep. Nothing is marked
  without that step.
* **Block** `{ type: "index", columns, runIn, letters }`: page ranges joined ("12–15"), letters as headings, sorted by
  the document language, updated before print and export.
* DOCX uses `XE` and `INDEX` fields, ODT `text:alphabetical-index`. LibreOffice has no "see also" (its bug 47608), so
  there it becomes text, and the export report names it.

### Contents, figures and equations

* One options dialog and a right-click menu for the table of contents: levels, title, dots, *Update*.
* *List of Figures* and *List of Tables* from the captions that exist (`engine/office/refs.js`).
* *Insert ▸ Equation*: typed as LaTeX or picked from a palette, stored as LaTeX, drawn as MathML, numbered and usable
  in cross-references. OMML exchange is OF-10 in [ai-native-suite.md](ai-native-suite.md).

### Academic templates

Seminar paper, thesis (front matter with roman page numbers, main part, appendix), journal article in two columns, lab
report, poster (opens in Layout). Each is a real document with styles, contents, sources and example text that explains
itself. *Check Before Handing In* lists missing captions, sources without a citation, empty cross-references, missing
alternative texts and heading jumps.

### Data, files, AI and CLI

* `normalizeDoc()` drops unknown block types today. The first package of the 1.5 papers work therefore keeps unknown
  blocks as a locked placeholder and writes them back. **Released versions still lose them**, so files with new blocks
  carry a newer document version, which already triggers the existing warning before saving.
* Every new block has a plain fallback in Markdown, RTF and HTML, and a line in the export report.
* Capabilities (one definition for command, assistant, MCP and `ofini`): `office.table.resize`, `office.table.formula`,
  `office.chart.insert`, `office.note.insert`, `office.source.import`, `office.citation.insert`,
  `office.index.mark`, `office.list.insert`, `office.check`.
* CLI examples: `ofini office source import thesis.ofini refs.bib`, `ofini office check thesis.ofini --json`.
* Skills: *Academic writing* (structure, sources only from the document), *Report with data* (table, chart, caption,
  one sentence of meaning), *Index a book*.
