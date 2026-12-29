// Built-in skill library, part 3: Office Suite workflows (documents, spreadsheets, presentations, whiteboard and the
// cross-app tools of vibe/tools/office-semantic.js). SKILL.md strings parsed by parseSkill() in skills.js. Every skill
// has a "Watch out" section (mistakes models typically make) and a "Verify" step with the describe/read tools.
// No backticks inside the markdown.

const WRITE_REPORT = `---
name: write-report
description: Write a structured report in the Office Document app - title, executive summary, sections with headings, data tables (optionally from an open spreadsheet), page numbers - and optionally a matching slide deck.
allowed-tools: office_new_document, office_read_document, office_list_sections, office_read_section, office_insert_blocks, office_rewrite_section, office_insert_table, office_sheet_to_document, office_set_page_setup, office_set_style, office_insert_toc, office_insert_caption, office_insert_reference, office_table_style, office_document_to_slides, office_list_documents, office_export, ask_user, search_knowledge
tags: [office, writing, report]
when-to-use: report, status report, analysis, white paper, findings, quarterly review
---
# Write a report

## Workflow
1. Ask once (ask_user) for audience, purpose, key facts or source data and length, unless given. Never invent numbers; mark gaps as [placeholder].
2. office_new_document with template report (or office_read_document when one is open).
3. Write the skeleton first with office_insert_blocks markdown: # Title, then ## Executive summary, ## Background, ## Findings, ## Recommendations, ## Next steps.
4. Fill each section with office_rewrite_section (body only). Executive summary: 3 to 5 sentences with the main conclusion first.
5. Data: when a spreadsheet is open (office_list_documents), insert its range with office_sheet_to_document after the matching heading; otherwise office_insert_table. Give tables and pictures a caption with office_insert_caption and point to them in the text with office_insert_reference (never type "Figure 2" by hand).
6. office_set_page_setup footer "Page {PAGE} of {PAGES}", header with the report name; office_insert_toc after the title when the report has more than three sections.
7. Offer office_document_to_slides for a briefing deck and office_export to docx or pdf.

## Watch out
- office_rewrite_section replaces the whole section including subsections unless keepSubsections is true.
- Block indexes change after every insert; address sections by heading, not by remembered index.
- Do not put the section heading into the rewrite Markdown.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: office_list_sections: headings in logical order, no empty section (words greater than 0), at most three levels. office_check_accessibility returns count 0 or only issues you explain.`;

const POLISH = `---
name: polish-document
description: Polish an existing document without changing its meaning - consistent heading styles, clean structure, tightened wording, smart typography (curly quotes, dashes, ellipses), consistent spelling and tables with header rows.
allowed-tools: office_read_document, office_list_sections, office_read_section, office_rewrite_section, office_move_section, office_set_style, office_apply_format, office_replace_text, office_find, office_check_accessibility, ask_user
tags: [office, writing, editing]
when-to-use: polish, proofread, clean up, tidy, make it professional, improve formatting
---
# Polish a document

## Workflow
1. office_read_document and office_list_sections. Paragraphs that look like headings (short, bold, no full stop) but use Normal: apply Heading1/Heading2 with office_set_style.
2. Fix outline order and levels with office_move_section (levelChange to promote or demote).
3. Tighten wording section by section: office_read_section, then office_rewrite_section with the same facts, shorter sentences, active voice. Keep the author's language variant (US or UK).
4. Smart typography with office_replace_text regex: straight double quotes to curly, " - " between words to an en dash with spaces, "..." to an ellipsis, double spaces to one.
5. Manual formatting that imitates styles (whole paragraphs bold, colored text as headings): replace with styles.
6. office_check_accessibility and fix what it lists.

## Watch out
- Never change numbers, names, dates, quotes or legal wording; when unsure, ask_user.
- Regex replacements run on every paragraph: test with office_find first and look at the count.
- Do not rewrite sections the user did not ask about when they asked for formatting only.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: Compare the section list and word counts before and after (no section lost, large drops explained). Report what changed in a short list.`;

const BUDGET = `---
name: build-budget-sheet
description: Build a working budget spreadsheet - categories, planned vs actual, difference and percent columns with formulas, totals, number formats, data bars or highlights and a chart.
allowed-tools: office_new, sheet_describe, sheet_read_range, sheet_write_range, sheet_set_formula, sheet_format, sheet_add_rule, sheet_add_chart, sheet_add_sheet, ask_user
tags: [office, spreadsheet, budget, finance]
when-to-use: budget, expenses, cost plan, monthly budget, project budget
---
# Build a budget sheet

## Workflow
1. Ask once for period, currency, categories and amounts (or use what the user gave). Never invent amounts without labeling them as samples.
2. office_new kind sheet template budget for a quick start, or blank and write your own layout with sheet_write_range: header row Category, Planned, Actual, Difference, Percent used.
3. Formulas with sheet_set_formula and fillTo: Difference = Planned minus Actual, Percent used = IF(Planned=0,"",Actual/Planned). Total row with SUM over the column above.
4. sheet_format: header bold with a fill, currency format on the money columns (for example "$"#,##0.00), 0% on percent, borders all on the table, Total row bold.
5. sheet_add_rule: bar on Actual (data rows only), lt 0 on Difference to highlight overspending.
6. sheet_add_chart column chart of Category with Planned and Actual.

## Watch out
- SUM ranges must stop above the total row, or you create a circular reference (#CYCLE!).
- Write numbers as numbers (1200, not "1,200 USD" text); use number formats for the look.
- Formula functions use English names and commas between arguments.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: sheet_read_range with formulas true: totals equal the sum of the rows, no #DIV/0!, #REF! or #CYCLE!. sheet_describe shows the rules and the chart.`;

const PITCH = `---
name: make-pitch-deck
description: Build a 10-12 slide pitch deck in the Presentation app - problem, solution, market, product, business model, traction, competition, team, financials, ask - with short bullets and speaker notes.
allowed-tools: office_new, slides_describe, slides_add_slide, slides_set_text, slides_apply_layout, slides_apply_theme, slides_apply_design, slides_set_footer, slides_format_text, slides_insert_chart, slides_set_notes, slides_reorder, slides_delete, slides_add_shape, office_document_to_slides, ask_user
tags: [office, slides, pitch, startup]
when-to-use: pitch deck, investor deck, startup presentation, fundraising
---
# Make a pitch deck

## Workflow
1. Ask once for company, one-line description, audience, the ask (amount, use of funds) and any traction numbers.
2. office_new kind slides template pitch (or office_document_to_slides when the content is already a document).
3. slides_describe, then one slide per topic: Title, Problem, Solution, Market size, Product, Business model, Traction, Competition, Team, Financials, The ask, Contact.
4. slides_set_text per slide: title as a statement ("Teams lose 6 hours a week to X"), at most 4 bullets of under 10 words.
5. slides_set_notes with what the presenter says (2 to 4 sentences per slide).
6. Delete unused template slides (slides_delete) and keep one look: slides_apply_design pitch, then slides_set_footer number true.
7. Traction and financials: when the numbers are in an open spreadsheet, slides_insert_chart from its range instead of typing them; emphasize the one key number per slide with slides_format_text (bold or accent color).


## Watch out
- Slides are numbered from 1; numbers shift after slides_add_slide or slides_delete, so call slides_describe again.
- Do not put paragraphs on slides; long text belongs in the notes.
- Never fabricate traction, revenue or customer names.
- Market size slides need a source and a year; say "estimate" when the user gave none.
- One message per slide: if a title needs "and", split the slide.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: slides_describe: 10 to 12 slides, every slide has a title, no bullet longer than 12 words, notes present on every content slide.`;

const CLEAN_DATA = `---
name: clean-data
description: Clean tabular data in a spreadsheet - trim spaces, unify case and dates, convert numbers stored as text, remove duplicates and empty rows - on a copy sheet so the original stays intact.
allowed-tools: sheet_describe, sheet_read_range, sheet_write_range, sheet_set_formula, sheet_format, sheet_add_sheet, sheet_add_rule, ask_user
tags: [office, spreadsheet, data]
when-to-use: clean data, tidy data, remove duplicates, fix formats, normalize, data quality
---
# Clean data

## Workflow
1. sheet_describe and sheet_read_range (formulas false) of the used range. Note the header row and each column's intended type.
2. sheet_add_sheet named Clean; never overwrite the source sheet.
3. Clean in your head or with formulas: trim and collapse spaces, unify capitalization of names, parse dates to yyyy-mm-dd, numbers stored as text (with currency symbols or thousands separators) to plain numbers, empty strings to empty cells.
4. Remove exact duplicate rows and fully empty rows; keep the first occurrence.
5. sheet_write_range the cleaned table to Clean!A1 in chunks of at most 5000 cells; sheet_format header bold, number formats per column.
6. Report counts: rows in, rows out, duplicates removed, values changed per column.

## Watch out
- Do not guess ambiguous dates (03/04): ask_user which order the source uses.
- Leading zeros (postal codes, IDs) must stay text.
- Read large sheets in chunks; sheet_read_range returns at most 5000 cells and says truncated.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: sheet_read_range on Clean: no leading or trailing spaces, numbers right-aligned values (sheet_describe types), row count matches your report. Optional: sheet_add_rule blank on key columns to show remaining gaps.`;

const BRAINSTORM = `---
name: brainstorm-to-board
description: Run a brainstorm on the Whiteboard - collect ideas as sticky notes, cluster them into themed groups with headings, connect related ideas and summarize the result as a document.
allowed-tools: office_new, board_describe, board_add_sticky, board_add_text, board_add_shape, board_add_connector, board_arrange, board_update, board_add_diagram, office_board_to_document, office_rewrite_section, ask_user
tags: [office, whiteboard, brainstorm, workshop]
when-to-use: brainstorm, ideas, mind map, workshop, retrospective, affinity map
---
# Brainstorm to board

## Workflow
1. Ask for the question or goal and any ideas the user already has.
2. office_new kind board. Add the question as a large text at the top (board_add_text).
3. Generate 12 to 24 distinct ideas (short, 3 to 8 words each) and add them as stickies (board_add_sticky).
4. Cluster into 3 to 6 themes: a labeled frame or text heading per theme, stickies arranged in a grid below it (board_arrange), one sticky color per theme.
5. board_add_connector between ideas that depend on each other (sparingly).
6. Summarize: office_board_to_document (one heading per frame, stickies as bullets), then office_rewrite_section to add the top 3 next steps.

## Watch out
- Coordinates: keep 24 px gaps; overlapping stickies are unreadable. Use board_arrange instead of computing positions one by one.
- Do not create more than about 30 stickies in one go; quality beats volume.
- Ideas must differ in substance, not only in wording; merge near-duplicates before clustering.
- Theme names describe the content ("Faster onboarding"), not the color or position.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: board_describe: every sticky belongs to a theme, no overlaps, the question is visible at the top.`;

const A11Y_DOC = `---
name: accessibility-check-document
description: Check and fix the accessibility of a text document - title, heading structure, alt text for images, table header rows, link text, contrast and readability - before it is shared or exported as PDF.
allowed-tools: office_check_accessibility, office_read_document, office_list_sections, office_set_style, office_move_section, office_apply_format, office_replace_text, office_read_section, office_rewrite_section, ask_user
tags: [office, accessibility, a11y]
when-to-use: accessible document, accessibility check, screen reader, WCAG, alt text
---
# Accessibility check for documents

## Workflow
1. office_check_accessibility; group the issues by rule.
2. title: add a Title paragraph at the start. heading-order: promote or demote with office_move_section levelChange, never skip levels. empty-heading: remove or fill it.
3. image-alt: ask_user what each image shows when you cannot tell from context; alt text describes the purpose in one sentence. (Alt text is edited by double-clicking the image; tell the user which ones.)
4. table-header: tell the user which tables need a header row (Table menu, Header Row) or rebuild small tables with office_insert_table header true.
5. link-text: replace "click here" with the target's name (office_replace_text).
6. contrast: office_apply_format with a darker color (at least 4.5:1 on white, for example #595959 instead of #999999).
7. Readability: split long paragraphs with office_rewrite_section; plain words, short sentences.

## Watch out
- Visual emphasis is not structure: bold Normal text is not a heading.
- Do not invent image descriptions.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: Run office_check_accessibility again until count is 0 or only issues the user must fix by hand remain; list those.`;

const TRANSLATE = `---
name: translate-document-keeping-format
description: Translate a text document into another language section by section, keeping headings, styles, lists, tables and page setup intact.
allowed-tools: office_read_document, office_list_sections, office_read_section, office_rewrite_section, office_replace_text, office_find, office_set_page_setup, ask_user
tags: [office, translation, localization]
when-to-use: translate document, localize, in German, in French, in Spanish, Word translation
---
# Translate a document keeping its format

## Workflow
1. Confirm the target language and variant (for example German formal Sie, US or UK English) unless clear.
2. office_list_sections. Translate section by section: office_read_section, then office_rewrite_section with the translated body as Markdown that mirrors the original structure (same bullets, numbered steps, tables with the same columns). Use keepSubsections true and translate subsections separately when sections are long.
3. Headings: office_replace_text with the exact heading text, caseSensitive true, all false.
4. Text before the first heading (title, subtitle, address blocks): office_replace_text paragraph by paragraph.
5. Header and footer text: office_set_page_setup (fields such as {PAGE} stay).
6. Adapt number and date formats to the target locale only in prose, not inside tables of data unless asked.

## Watch out
- Do not translate names, product names, code, URLs or quoted legal text unless asked.
- Bold and links inside a paragraph are recreated from Markdown (**bold**, [text](url)); carry them over.
- Keep the same number of list items and table rows.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: office_list_sections: same number of sections and similar word counts (translations differ by up to about 30 percent). office_find for a few frequent source-language words returns no leftovers.`;

const MEETING = `---
name: meeting-notes
description: Turn raw meeting notes or a transcript into clean minutes - attendees, agenda, decisions, action items table with owner and due date - in the Office Document app.
allowed-tools: office_new_document, office_read_document, office_insert_blocks, office_insert_table, office_set_page_setup, office_list_sections, ask_user
tags: [office, meetings, notes]
when-to-use: meeting notes, minutes, action items, recap, follow-up, transcript summary
---
# Meeting notes

## Workflow
1. Read the raw notes the user gave (or the open document). Extract: meeting name, date, attendees, agenda topics, discussion points, decisions, action items (task, owner, due date), open questions.
2. office_new_document template blank (or the meeting notes template via office_new kind document).
3. office_insert_blocks markdown: # Meeting name, a line Date and Attendees, ## Summary (2 to 3 sentences), ## Decisions (bullets), ## Discussion (Heading3 per agenda topic, short bullets), ## Open questions.
4. ## Action items: office_insert_table with columns Task, Owner, Due, header true. Unknown owners or dates: [TBD], never guessed.
5. Footer with the date and Page {PAGE}.

## Watch out
- Decisions and action items are different: a decision is agreed, an action item is a task with an owner.
- Do not attribute statements to people unless the notes do.
- Relative dates ("next Friday") need the meeting date to resolve; keep them as written when the date is unknown.
- Keep the minutes to one or two pages; details belong in linked documents, not in the summary.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: office_list_sections shows Summary, Decisions, Action items; the table has a header row and every row an owner or [TBD].`;

const ANALYZE_SHEET = `---
name: analyze-sheet-data
description: Analyze a data table in a spreadsheet - format it as a table with a total row, summarize it with a pivot table, add dynamic FILTER/SORT/UNIQUE views, drop-down inputs, trend sparklines and a print-ready page setup.
allowed-tools: sheet_describe, sheet_read_range, sheet_set_formula, sheet_format_table, sheet_define_name, sheet_set_validation, sheet_pivot, sheet_add_sparkline, sheet_page_setup, sheet_group, sheet_add_chart, sheet_chart_data, ask_user
tags: [office, spreadsheet, analysis, pivot]
when-to-use: analyze data, pivot, summarize by, top 10, unique values, dropdown, sparkline, dashboard sheet, print setup
---
# Analyze sheet data

## Workflow
1. sheet_describe and sheet_read_range of the first 20 rows: find the header row, the category columns and the number columns.
2. sheet_format_table on the whole table including the header (total true when the user wants sums).
3. sheet_pivot with rows = the main category and values = the main number column (agg sum); add columns = a second category only when it has few distinct values.
4. Dynamic views with sheet_set_formula in an empty area: =UNIQUE(B2:B200) for a list of categories, =SORT(FILTER(A2:D200,D2:D200>1000),4,-1) for the largest rows. Leave the cells below and right empty so the result can spill.
5. Inputs: sheet_define_name for a threshold cell (Threshold = Sheet1!$H$1) and use it in the FILTER; sheet_set_validation type list on cells where users pick a category.
6. sheet_add_sparkline next to rows of monthly numbers; sheet_add_chart on the pivot result; sheet_page_setup landscape with the print area of the summary.

## Watch out
- Spill formulas need empty cells: a value in the way shows #SPILL!. Never write into the spill area.
- The pivot result is a snapshot; say so and run sheet_pivot again after the data changes.
- Names are not cell references: TAX1 or AB12 are invalid names; use TaxRate.
- Validation only checks typed input; existing values that break the rule stay.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: sheet_read_range on the pivot (totals equal the sum of the source column) and on the spill anchors (no #SPILL!, #NAME? or #VALUE!); sheet_describe lists the table, names and validation.`;

const DESIGN_DOC = `---
name: design-document
description: Give a text document a designed look - theme (fonts and colors), style set, styled tables, a table of contents, a newsletter-style two-column section with a sidebar text box - or start from the designed newsletter and proposal templates; also review tracked changes.
allowed-tools: office_new_document, office_read_document, office_list_sections, office_set_style, office_apply_design, office_update_style, office_table_style, office_insert_section_break, office_insert_text_box, office_insert_toc, office_track_changes, office_design_info, office_table_edit, office_insert_styled_table, office_check_accessibility, ask_user
tags: [office, design, layout, word]
when-to-use: make it look professional, design, theme, newsletter, brochure-style document, table of contents, columns, sidebar, callout, table styles, tracked changes, review edits
---
# Design a document

## Workflow
1. office_read_document. For a new newsletter or proposal start with office_new_document template newsletter or proposal instead of building the layout by hand.
2. Structure first: real heading styles (office_set_style) so the outline and table of contents work.
3. office_apply_design with one theme (office for neutral business, classic or elegant for formal, modern or ocean for tech, bold for marketing, minimal for reports) and a style set (airy for short reading, compact for long reference, formal for contracts).
4. Start with office_design_info. Tables: office_table_style with accent (follows the theme) or light; header true, banded true, total true when the last row sums up. office_table_edit sorts, adds a computed total row or fits the table to the page; office_insert_styled_table adds a new styled table in one call.
5. Long documents (more than three headings): office_insert_toc after the title.
6. Newsletter-style pages: office_insert_section_break columns 2 before the body and columns 1 after it; one office_insert_text_box per page at most, anchored to a long body paragraph.
7. To fix one heading look everywhere: format one example, then office_update_style with its index.
8. Review: office_track_changes list, then accept or reject only what the user decided.

## Watch out
- Direct run formatting (fonts, colors) wins over the theme: remove it before judging the theme.
- Multi-column sections and text boxes are only kept in Word documents; other formats get one column and indented paragraphs.
- A multi-column section must stay shorter than a page in the editor.
- Never accept or reject tracked changes without the user asking.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: office_read_document shows the theme, the toc block and tableStyle on the tables; office_check_accessibility reports no low-contrast text after the theme change.`;

/** Office Suite skills (part 3 of the built-in library). */
const BOARD_MATH = `---
name: whiteboard-math-lesson
description: Explain a math topic on the Whiteboard like a teacher at the board - formulas typeset, graphs in a real coordinate system, worked steps and marked points.
allowed-tools: office_new, board_describe, board_add_text, board_add_math, board_add_plot, board_add_table, board_add_shape, board_add_connector, board_add_subboard, board_arrange, board_update, calculate, ask_user
tags: [office, whiteboard, math, teaching, graph]
when-to-use: explain a function, plot a graph, solve an equation step by step, math lesson, show a formula, curve sketching
---
# Whiteboard math lesson

## Workflow
1. office_new kind board (paper grid) unless a board is open; board_add_text with the topic as a heading at the top left.
2. The key formula with board_add_math (TeX: \\frac, \\sqrt, ^{ }, _{ }, Greek letters), large (fontSize 36) under the heading.
3. Graph with board_add_plot: the functions, the special points (roots, vertex, intersections, extrema) as labeled points, x/y ranges that show all of them with a margin.
4. Worked steps: one board_add_math per step in a column left of the graph, each with a short board_add_text explanation; a value table with board_add_table when it helps.
5. Extensions or exercises go on a sub-board (board_add_subboard "Exercises") so the main page stays clean.

## Watch out
- Compute every number you mark or write (roots, vertex, values) with calculate first; never guess coordinates.
- Expressions for board_add_plot use x as the variable, ^ for powers, sqrt(), ln() or log(); one function per entry.
- Keep formulas to one line each; split long derivations into steps.
- Leave 40 px between blocks; place the graph at the right so steps read left to right.

## Verify
Take a screenshot of the result and look at it as the reader will. Then: board_describe: the plot lists the functions and points you meant, every step formula is present, nothing overlaps.`;

const BOARD_DATA = `---
name: whiteboard-data-story
description: Turn numbers into a visual story on the Whiteboard - a data table, the right chart, the key takeaway and annotations.
allowed-tools: office_new, office_list_documents, sheet_describe, board_describe, board_add_text, board_add_table, board_edit_table, board_add_chart, board_add_sticky, board_add_connector, board_arrange, ask_user
tags: [office, whiteboard, data, chart, dashboard]
when-to-use: visualize data on a board, chart on whiteboard, data story, KPI board, compare numbers
---
# Whiteboard data story

## Workflow
1. Find the data: an open spreadsheet (office_list_documents, sheet_describe) or numbers the user gives.
2. board_add_text with the takeaway as the heading ("Sales doubled in Q3"), not a neutral label.
3. board_add_chart: column/bar to compare, line for change over time, pie/donut only for parts of one whole (at most 6 slices); from the spreadsheet range when there is one.
4. board_add_table next to it with the exact figures (header row, at most 8 rows).
5. One or two stickies with the insight or the caveat, connected to the part of the chart they explain (board_add_connector).
6. Several questions in the data: one frame per question (board_add_shape frame) with its own heading, chart and table, side by side in reading order; put the source and the date of the data in a small text under each chart.
7. When the user changes numbers, update the table with board_edit_table and rebuild only that chart; never leave the table and the chart disagreeing.

## Watch out
- Categories and every series must have the same length; check units and totals before charting.
- Do not invent missing values; leave them empty and say so on a sticky.
- One message per chart; a second message gets a second chart.
- Axes start at zero for column and bar charts; percentages of a whole add up to 100 before you draw a pie.
- Round displayed numbers sensibly (two significant digits in headings, exact values in the table).


## Verify
Take a screenshot of the result and look at it as the reader will. Then: board_describe: the chart lists the series you intended, table numbers match the chart, the heading states the takeaway.`;

const BOARD_DIAGRAM = `---
name: whiteboard-diagram
description: Draw a clear diagram on the Whiteboard from a description - mind map, hierarchy, timeline, cycle or 2x2 matrix - with sub-boards for the details.
allowed-tools: office_new, board_describe, board_add_diagram, board_add_subboard, board_add_text, board_add_sticky, board_add_connector, board_draw, board_arrange, board_update, ask_user
tags: [office, whiteboard, diagram, mind map, org chart, timeline]
when-to-use: mind map, org chart, hierarchy, timeline, roadmap, process cycle, 2x2 matrix, SWOT, concept map, visualize structure
---
# Whiteboard diagram

## Workflow
1. Pick the form: mindmap (ideas around a topic), tree (hierarchy, org chart, decisions), timeline (dated steps), cycle (repeating process), matrix (two criteria, SWOT, Eisenhower).
2. board_add_diagram with short item texts and children; one call per diagram.
3. Details that do not fit go to sub-boards (board_add_subboard per branch) whose page gets its own diagram or notes.
4. Annotate sparingly: board_add_text for a title, board_draw for a highlight outline or a custom arrow.
5. board_arrange (align, distribute) only for elements you added by hand.
6. Colors carry meaning: one color per branch or category, explained once in a small legend text if it is not obvious; keep the hand-drawn style for workshops and clean style for documentation.
7. For a process with decisions, use the existing flowchart tools instead (board_add_shape diamonds plus board_add_connector, then board_arrange flow).

## Watch out
- Item texts under 6 words; more than 8 branches per level becomes unreadable - group them first.
- Do not rebuild a diagram to change one item; use board_update on its id.
- The matrix takes the first four items as quadrants and their children as notes.
- Timelines read left to right; sort items by date first and put the date at the start of each text.
- Leave room: place a second diagram at least 200 px away from the first (x and y parameters).


## Verify
Take a screenshot of the result and look at it as the reader will. Then: board_describe: every item appears once, connectors link the right parents and children, no overlaps.`;

const EXPLAIN = `---
name: explain-on-board
description: Explain something on the Whiteboard like a teacher - a pen writes by hand and draws step by step, with a sentence per step - using board_explain. Lists every word of its script, with examples for geometry, math, processes, graphs and circuits.
allowed-tools: board_explain, office_new, office_screenshot, board_describe, calculate, ask_user
tags: [office, whiteboard, explain, teaching, handwriting]
when-to-use: explain, teach, show me why, how does it work, walk me through, step by step on the whiteboard, write by hand, lesson, erkläre, zeig mir warum
---
# Explain on the whiteboard

## Workflow
1. No whiteboard open: office_new with kind board.
2. Decide the one thing the person should understand. Write 5 to 9 steps: show the thing, change one thing at a time, say what follows, end with one result.
3. Be sure of every fact. Sums, axes, right angles, equal sides and areas are checked for you; everything else is not. Unsure about a fact: leave it out or say so.
4. Send the whole script in ONE board_explain call, in the language of the person (lang de or en).
5. Read the answer. An error names the step: correct it and send everything again. Warnings: look with office_screenshot, then call again with replace set to the id.
6. Answer in the chat with one sentence. Do not repeat the explanation there.

## A step
{ say, pen, do: [actions] } or { say, pen, one action }. say is one short spoken sentence; it is shown while the pen works. pen stays until it is changed: black, red, blue, green, orange, violet, gray. Use one color per idea, black for writing.

## Actions
- write: "text", as: result (conclusion), note (small) or text. Text inside braces is computed: {axes(r) in words}, {area(r)}, {perimeter(r)}, {side(r, 2)}, {3 * 4}.
- math: TeX, such as \\frac{2}{4} + \\frac{1}{4} = \\frac{3}{4} or a^2 + b^2 = c^2.
- draw: rect, square, triangle, right-triangle, circle, axes, circuit. id names it, size [8, 5] is its true size, sides ["a", null, null, "b"] names sides. draw also takes small pictures: sun, cloud, drop, waves, mountain, tree, plant, leaf, house, person, lamp, book, clock, heart, star, with label and size small, medium or large.
- from, to: an arrow between two ids, with label.
- axis: vertical, horizontal, diagonal or all, of: id. fold: vertical or horizontal, of: id.
- split: id, columns, rows, fill (how many parts are hatched). hatch: id.
- equal: ["r.side 1", "r.side 3"]. rightAngle: "t.corner 1". angle: "t.corner 2", name. measure: "r.side 1".
- underline, circle, cross, tick: an id or a part of it, such as result.word "two".
- axes: draw axes with size [10, 8], x and y as names; then graph: [[1, 7], [9, 1]], in, id, label; point: ["graph1", "graph2"] marks where two graphs meet, drop true adds lines to the axes.
- circuit: draw circuit with parts { left: "battery", top: "switch", right: "lamp" } (also closed-switch, resistor, bottom); flow: id shows the direction of the current.
- next: true starts a new row.

## Parts
Corners: 1 bottom left, 2 bottom right, 3 top right or the tip, 4 top left. Sides: 1 bottom, 2 right, 3 top, 4 left; in a triangle 3 is the left one. A right-triangle has its right angle at corner 1.

## Places
Leave place out: figures go to the left, text to the right, from top to bottom. Otherwise place: { below, above, leftOf, rightOf, beside or in: id }. For a process, put the pictures around with place: { in: "board", corner: "top left" } (also top, top right, left, center, right, bottom left, bottom, bottom right) and join them with from and to.

## Example: a process
{ "title": "The water cycle", "steps": [
{ "say": "The sun warms the sea.", "do": [{ "draw": "sun", "label": "sun", "pen": "orange", "place": { "in": "board", "corner": "top left" } }, { "draw": "waves", "label": "sea", "pen": "blue", "place": { "in": "board", "corner": "bottom left" } }, { "from": "sun", "to": "waves", "label": "warms", "pen": "orange" }] },
{ "say": "Water evaporates and forms clouds.", "do": [{ "draw": "cloud", "label": "cloud", "pen": "gray", "place": { "in": "board", "corner": "top" } }, { "from": "waves", "to": "cloud", "label": "evaporates", "pen": "blue" }] },
{ "say": "That is only the start.", "pen": "black", "write": "Water goes up as vapor.", "as": "result" }] }

## Watch out
- Never give coordinates and never draw letters with board_draw.
- One idea per step, at most two actions that draw. Written text is short: at most ten words.
- Do not write what say already says; write only what should stay on the board.
- An id is used once. A thing must be drawn before it is named in of, in, from or to.
- Never imitate the handwriting or the signature of a real person.

## Verify
The result has no warnings, checked lists what was computed, and office_screenshot shows no text on top of another.`;

const BOARD_EXPLAINER = `---
name: whiteboard-visual-explainer
description: Explain a concept visually on the Whiteboard - an overview page with labeled shapes and arrows, a sub-board per part, tables and formulas where they belong, and a write-up as a document.
allowed-tools: office_new, board_describe, board_add_shape, board_add_text, board_add_sticky, board_add_connector, board_add_subboard, board_add_table, board_add_math, board_add_chart, board_add_diagram, board_draw, board_page, board_arrange, office_board_to_document, ask_user
tags: [office, whiteboard, explain, teaching, overview]
when-to-use: concept overview, visual summary, system overview, architecture sketch, study notes, board with sub-boards
---
# Whiteboard visual explainer

## Workflow
1. Ask who it is for and how deep it should go.
2. Overview page: the concept as 3 to 7 labeled shapes connected by labeled arrows (board_add_shape, board_add_connector), a title (board_add_text).
3. One sub-board per part (board_add_subboard next to its shape); on each sub-board page: a short explanation, a table, formula or chart where they carry facts, and an example.
4. Simple custom graphics with board_draw (outlines, icons from a few points) when shapes are not enough.
5. Offer office_board_to_document for written study notes.
6. Close the overview with a one-sentence summary text at the bottom and, for learners, a small "Check yourself" frame with two or three questions on stickies.
7. Name sub-boards after the part they explain ("How the cache works"), not "Details 1"; use board_page goto to show the user a sub-board you just filled.

## Watch out
- One idea per shape; arrows say what flows ("sends", "depends on").
- Facts, numbers and formulas must be correct - compute or ask, do not invent.
- Pass the sub-board's page id to the board_ tools to place content there.
- Keep the overview readable at one zoom level: at most about 12 elements, everything else goes to sub-boards.
- Prefer native objects (tables, charts, formulas, graphs) over drawing them by hand with board_draw.


## Verify
Take a screenshot of the result and look at it as the reader will. Then: board_describe for each page: every shape on the overview has a sub-board card or is self-explanatory, nothing overlaps.`;

const MAIL_MERGE = `---
name: mail-merge-letters
description: Write one letter and turn it into a personal copy for every row of an address list - invitations, notices, certificates - from an open spreadsheet or a list in the chat, checked before it is created.
allowed-tools: office_list_documents, office_new_document, office_read_document, office_insert_blocks, office_replace_text, office_mail_merge, office_export, ask_user
tags: [office, writing, letters]
when-to-use: mail merge, serial letter, form letter, letters to all customers, invitations, certificates, address list
---
# Letters from an address list

## Workflow
1. office_list_documents: find the spreadsheet with the addresses. None open: ask for the list (ask_user) and pass it as rows. Never invent people or addresses.
2. office_new_document template letter, or office_read_document when the letter is open.
3. Write fields as «Column name», spelled as in the first row of the data: address block, greeting, and values in the text. Remove sample names of the template.
4. office_mail_merge action check: missingInData must be empty. emptyValues tells how many rows lack a value; a line with only empty fields disappears, but "Dear «Title» «Name»" needs a wording that also works without the title.
5. Tell the user the number of letters, then office_mail_merge action create. It opens a new document with all letters.
6. Offer office_export to pdf for printing. For one file per letter or more than 500 letters point the user to Document ▸ Mail Merge ▸ Finish.

## Good letters
- Address block: one paragraph with a line for each part ("«First name» «Name»", "«Street»", "«Postal code» «City»"); empty lines close up by themselves.
- Prefer one neutral greeting ("Hello «First name» «Name»,") to guessing a form of address from a first name.
- Keep every fixed fact (date, place, deadline, contact) in the text and only what differs per person in fields.
- Amounts and dates appear as formatted in the spreadsheet; change the number format there, not in the letter.

## Watch out
- Fields use the characters « and », not << or {{ }}.
- The original letter stays the master: fix mistakes there and create the letters again.

## Verify
Take a screenshot of the new document and look at it as the reader will. Then office_read_document: the first and last letter have the right name and address, no «field» is left.`;

export const OFFICE_SKILLS = [WRITE_REPORT, MAIL_MERGE, POLISH, BUDGET, PITCH, CLEAN_DATA, BRAINSTORM, A11Y_DOC, TRANSLATE, MEETING, ANALYZE_SHEET, BOARD_MATH, BOARD_DATA, BOARD_DIAGRAM, EXPLAIN, BOARD_EXPLAINER, DESIGN_DOC];

