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

* **Repair before adding.** Thirteen things are broken today, most of them in tables and keyboard use. They are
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
