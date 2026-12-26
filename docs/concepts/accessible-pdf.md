# Concept: PDF for screen readers

Status: **plan**, approved as P2 in the [backlog](ideas-backlog.md), not built. Checked on 2026-12-26 against 1.4.0-beta.3.
This is the detail of package **EX7** in the [export plan](export.md), which already puts it early. PDF/A stays there.

Today our PDF holds letters at positions. A screen reader finds no headings, no lists, no order and no picture texts.

## Standard and checker

* **Target: PDF/UA-1** (ISO 14289-1), which fits the PDF 1.x files we write. PDF/UA-2 builds on PDF 2.0 and comes later.
* The PDF Association's *Matterhorn Protocol* turns the standard into single faults. Version 1.02 counts 87 that a program can find and **47 that usually need a human**. The current version 1.1 has 136 faults; we did not find its split.
* **veraPDF** (GPL 3 or MPL 2) tests PDF/UA-1 and says itself that it covers only what a machine can check. It runs in our CI and is never shipped. It needs Java, so a pinned version runs in its own job.

**What we may say:** "Structured for screen readers. The automatic test found no fault." **What we never say:** "accessible", "compliant" or "certified". Whether a
picture text is good and the order makes sense, only a person can tell; whether an office meets its legal duties, only that office.

## The first useful version

* **Document:** headings, paragraphs, lists, tables with header cells, links, notes, captions, picture texts, language and title go into the PDF. It is **on by default**; nobody has to know the word "tagged".
* Page numbers, running headers, lines and decoration are marked as decoration and are not read.
* **Layout:** the order follows the text threads, then the page from top to bottom by columns. A view *Reading Order* shows numbers on the page; drag in a list or use the arrow keys to change it.
* **Before export** a short list in the export dialog: "2 pictures have no description" · "Heading 2 is missing before Heading 3" · "The document has no title", each with *Show* and *Fix*. The
  assistant may propose a picture description; the person confirms it. *Only decoration* is one click.
* *Listen* reads the page aloud in this order with the voices that exist. That is the quickest check for a sighted person.

## How it works

The meaning gets lost between the text layout and the drawing list. So:

1. The layout adds to each run where it comes from: `{ tag: "H2" | "P" | "LI" | "TD" | "Figure" | "Artifact", node, part }`. The drawing list passes this on; other outputs ignore it.
2. The PDF writer sets the marks around the drawing commands, builds the tree and the links back from page to tree, and writes language, title and the PDF/UA note into the metadata.
3. A paragraph across two pages stays one paragraph; a table across pages stays one table; a word divided at the line end is read whole.

**Data:** new and optional are `lang` on document, paragraph and run, `decor: true` on pictures, `headers` on tables, `order` on Layout pages. Older versions ignore them; no new file version.
DOCX, ODT and HTML take over the same fields.

**Conflicts:** PDF/X for the print shop and PDF/UA are two purposes, so they are two outputs. Transparency that turns a page into a picture loses its text; the list says so.

## Assistant, `ofini`, MCP

`document_reading_check` (faults with the object), `reading_order_set`, `picture_description_set`; `pdf_structure` reads the tree of a finished file, so an agent can see what a screen reader
would find. Skill `readable-documents`, shared with A10. `ofini export report.ofini --format pdf` writes the structure by itself, `ofini check report.ofini --reading --json` ends with code 2 on faults, `ofini pdf structure report.pdf` prints the tree.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| AP1 | Marks through the drawing list, tree in the PDF, Document | `engine/backends/{pdf,pdf-writer}.js`, `engine/dl.js`, Document layout | — | 10 documents pass veraPDF for PDF/UA-1; the text read back in order equals the source; the same page as a picture before and after; size growth reported | L |
| AP2 | Check list, picture descriptions, languages, tools, `ofini` | `ui/export-dialog.js`, `capabilities/defs/`, `cli/` | AP1, EX1 | 20 documents with known faults: each found, nothing else reported | M |
| AP3 | Layout: order, view, threads; Slides | `engine/layout/`, `ui/panels/` | AP1 | Magazine page with two threads read correctly; whole job by keyboard | M |

**By hand, once per release:** one report, one flyer and one form are read with NVDA and with VoiceOver by a person, best by somebody who uses them every day. Sample project: a club report with table, chart and notes.

**Left out:** forms with fields, formulas in MathML, repairing foreign PDFs, right-to-left order until the text engine has it.

## Owner decision

Structure **on by default** in every normal PDF from Document? Recommended: yes. The files grow a little; AP1 measures how much.

## Sources

[veraPDF: validation](https://docs.verapdf.org/validation/) · [veraPDF: rules for PDF/UA-1](https://github.com/veraPDF/veraPDF-validation-profiles/wiki/PDFUA-Part-1-rules) ·
[veraPDF: license](https://github.com/veraPDF/veraPDF-library) · [Matterhorn Protocol 1.02](https://pdfa.org/download-area/accessibility/MatterhornProtocol_1-02.pdf) ·
[about version 1.1](https://www.powermapper.com/products/sortsite/rules/accmatterhorn/). The standard itself was not read for this plan; the builder of AP1 needs it.
