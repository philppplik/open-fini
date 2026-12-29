# Whiteboard (Office Suite app "board")

The Whiteboard is the Office Suite's infinite canvas for sketches, sticky notes, diagrams and handwritten notebooks, in
the spirit of Excalidraw, tldraw and GoodNotes. It plugs into the suite through the contract of
[office-suite.md](office-suite.md); this page is the user guide and the engineering reference. Wiki: `wiki/Whiteboard.md`.

## Using it

* **New**: Office Home ▸ *Whiteboard*, or a template: *Blank whiteboard*, *Brainstorm*, *Kanban board*, *Flowchart*,
  *Notebook* (three pages with lined and squared paper).
* **Open**: *File ▸ Open…*, drag and drop or the OS *Open with* for `.excalidraw` and `.tldraw`. *File ▸ Save* writes
  the original format again (with a note about what it cannot keep); the `.ofini` keeps everything.
* **Export** (*Board ▸ Export As*, `office.export`): Excalidraw, tldraw, PNG and SVG (current page), PDF (every page).

### Tools and keys (while the canvas has focus)

| Key | Tool | Key | Tool |
| --- | --- | --- | --- |
| `V` | Select | `R` `O` `D` | Rectangle, ellipse, diamond |
| `H` / `Space`-drag / middle button | Pan | `L` `A` | Line, arrow (connector) |
| `P` | Pen (pressure-aware) | `T` | Text (also double-click on empty canvas) |
| `M` | Highlighter | `N` | Sticky note |
| `E` | Eraser (whole strokes and shapes) | `I` | Image (also paste or drop files) |
| `K` | Laser pointer (fading trail, not saved) | `F` | Frame |
| `C` | Comment (click the board or an element) | `Mod+\` | Show or hide the sidebar |

`Delete` removes, `Mod+D` duplicates (`Alt`-drag too), `Mod+G` / `Mod+Shift+G` group and ungroup, `Mod+]` / `Mod+[`
(with `Shift`: to front / back), `Mod+A` selects the page, arrows nudge (`Shift`: 10 px), `Enter` edits the text of the
selection, `Shift+1` zooms to fit, `Mod+0` / `Mod+=` / `Mod+-` zoom, `Mod+wheel` or pinch zooms, `PageUp` / `PageDown`
change pages. `Shift` keeps proportions while resizing, snaps rotation to 15° and lines to 15° steps.

* **Selection**: click, `Shift`-click, marquee; eight resize handles and a rotation handle; lines and arrows show their
  end points instead (drag an end onto a shape to connect it). The element under the pointer comes first, also inside a
  selected frame. `Escape` takes back a gesture that is still running.
* **Frames**: what lies inside a frame when it is drawn, inserted or dropped belongs to it and moves with it. Align and
  distribute treat a group, and a frame with its content, as one.
* **Connectors**: an arrow or line started or ended on a shape binds to it and follows when the shape moves, resizes
  or rotates. The end point sits on the shape's outline (rectangle, ellipse or diamond).
  A frame takes connectors at its edge only; its inside is a place to draw.
* **Text**: written where it will stand, centered in shapes and notes. A note shows long text smaller so that it fits
  (`render.js` ▸ `fitTextSize`; the chosen size is kept in the document).
* **Style**: stroke and fill colors, hatched / cross-hatched / solid fill, width, solid / dashed / dotted, font, and the
  *Hand-drawn style* toggle (rough, Excalidraw-like strokes from `toolkit/rough.js`, seeded so they never "boil") versus
  clean geometry. Changing a control restyles the selection and becomes the default for new elements.
* **Arrange**: z-order, group, lock, align, distribute, *Arrange in a Grid*, *Arrange as Flowchart* (layers along the
  connectors).
* **Pages** (notebook style): the bar below the canvas lists pages; add, rename (double-click), delete, and choose the
  paper: plain, dotted, squared, lined or isometric. *View ▸ Show Grid* and *Snap to Grid* work on every page; on
  isometric paper, snapping goes to the corners of the triangle grid ([Grids and angled guides](grids.md)).
* **Touch and stylus**: pen pressure and coalesced pointer samples give smooth ink; once a stylus is seen, fingers only
  pan and pinch-zoom (palm rejection, best effort).
* **Comments** and the **sidebar**: see the next two sections.

### Comments

Comments are the document's comment threads (`doc.comments`, the same threads as in every studio): they work without a
collaboration room, are saved in the `.ofini` and, in a room, travel as end-to-end encrypted comment ops (authorship
checks, idempotent; the Collaboration window lists them too). They are not part of the board's undo history, like in
the other apps.

* **Add**: the *Comment* tool (`C`) and a click on an element or on empty board; right-click ▸ *Add comment…* (on an
  element) or *Add comment here…* (on the board); *Edit ▸ Add Comment* (the selection, else the view's center);
  *Comment Mode* (`Shift+C`) works on the board as well. The composer opens at the pin.
* **Anchors** (`office/board/comments.js`): on an element `{ kind: "item", item: "el:<id>", page, pin, off, quote }`:
  `off` is the clicked spot relative to the element's unrotated box, so the pin follows when the element moves,
  resizes or rotates. When the element is deleted the pin stays where it was last seen (dashed outline) and the list
  says "Deleted element"; undo brings the element back with the same id and the pin re-attaches. On the board:
  `{ kind: "item", item: "pt:<pageId>", page, pin }`. Comments from before 1.1.2 (`el:<id>` without a pin) sit at the
  element's top right corner.
* **Pins**: numbered (creation order), in the author's color, positioned with the camera on every frame, so they keep
  their size at any zoom. Pins that would overlap on screen merge into a cluster with a count; clicking it zooms in.
  Drag a pin to move the comment (its author or the room host): onto an element or to a point. A red dot marks threads
  with new messages from others (per device). *Show or Hide All Comments* hides every pin.
* **Threads**: click a pin (or a row of the sidebar) to open the thread popover at the pin: reply, edit and delete your
  messages, resolve and reopen, delete the thread, *Resolve with AI*, @mentions of room members, `[` / `]` step
  between pins, `Escape` closes and returns focus to the pin.
* **Export**: pins are interface, not content: PNG, SVG, PDF, Excalidraw and tldraw never contain them.

### Sidebar

*View ▸ Sidebar* (`Mod+\`, or the sidebar button in the *Review* group of the toolbar) docks a panel on the right of the
board (`office/board/sidebar.js`). It is resizable (drag its edge or use the arrow keys on it) and remembers whether it
is open, its width and its tab (preferences `boardSidebar`, `boardSidebarWidth`, `boardSidebarTab`). On boards narrower
than 760 px it opens as an overlay drawer (`Escape` or a click beside it closes it). With the glass surface style the
docked panel uses the panel fill; the drawer blurs on its own box.

* **Comments**: every thread of the board with filters (Open / Resolved / All, *Mine*, *This page*), search (text,
  author, element), the unread count, and per row the author, time, target, first message, replies and a resolve
  button. A row opens its thread at the pin (switching page and scrolling the pin into view).
* **Outline**: the pages (click to switch) and the elements of the current page, top-most first, with frame contents
  indented under their frame. Click selects (`Shift`/`Ctrl` adds), double-click or `F2` renames (frames change their
  title, other elements get a `name`), eye and lock buttons hide and lock, the magnifier zooms to the element, drag
  rows to change the stacking order (`Alt+Up` / `Alt+Down` from the keyboard), and a search field filters. Hidden
  elements are not drawn, hit or exported (`hidden: true`, synced like every other property).
* **Properties**: position, size and angle of one element; stroke, fill (or none), fill style, width, line style,
  drawing style and opacity; font, size and alignment for text; start and end arrowheads for connectors; locked and
  hidden. Changes apply to the whole selection where it makes sense; locked elements are read-only. The style controls
  of the toolbar stay for quick changes.
* **Library**: shapes, text, frame and sticky notes in every paper color; click to add one at the view's center or
  drag it onto the board.

### Explain

*Explain on the Whiteboard* is a Labs preview (*Settings ▸ Labs*, `labsExplain`, off by default). *Explain…* in the
toolbar and the Insert menu opens one question field for Vibe and seven ready explanations that play without AI:
symmetry, adding fractions, Pythagoras, the water cycle, photosynthesis, supply and demand, and a simple circuit, each in
English and German. They are also templates in Office Home.

A pen writes and draws step by step. The bar below has step back, play or pause, step forward, speed (0.5× to 4×) and
close; `Space`, `←`, `→` and `Escape` do the same, and a click on the board pauses. The explanation stays on the board as
a frame with a *Play* button and is one undo step. Everything in it is ink that can be moved, colored and deleted.

* **What is checked.** Sums, axes of symmetry, right angles, equal sides and areas are computed; a script that states
  something false there is refused, with the step named. Other facts are not checked, and the dialog says so.
* **Screen readers** hear each step in words: the sentence, then what appears on the board.
* **Reduced motion** (the system or *Settings*) shows each step finished instead of a moving pen.

| Part | File (`app/src/office/board/explain/`) |
| --- | --- |
| The words of a script | `words.js`; `build.js` turns a script into timed ink |
| Checks and arithmetic | `facts.js`, `math.js` |
| Places on the board | `place.js` |
| Into the document, playback, dialog | `insert.js`, `timeline.js`, `player.js`, `dialog.js` |
| Ready explanations | `samples.js` |

The same script comes from Vibe and MCP (`board_explain`, skill `explain-on-board`) and from the terminal:
`ofini board explain lesson.ofini --script moon.json --in-place`.

### Handwriting

The pen (`app/src/engine/pen/`) is no font. `letters.js` holds letter skeletons drawn for OpenFini, several per letter.
`hand.js` moves a pen along them: speed and pressure follow from the movement, and size, slant, spacing and the line
drift, so no two words are equal. The same seed gives the same strokes. There are three hands: *clear*, *flowing* and
*quick*. `ink.js` packs strokes for the file; the text stays with them for search, comments, export and screen readers.

These hands belong to nobody. Do not use OpenFini to imitate the handwriting of a real person, and never a signature.

## Model

`doc.office = OfficeProject(model, "board")`; the model is plain JSON (`office/board/model.js` header):

```js
{ version: 1, title, background: "#ffffff",
  pages: [{ id, name, z, paper }],                  // z: fractional order key (collab/fractional.js)
  elements: { [id]: { id, type, page, x, y, w, h, angle, z, stroke, fill, fillStyle, width, dash, rough, opacity,
                      seed, group?, frame?, locked?, text?, font?, fontSize?, align?, points?, start?, end?, heads?,
                      media?, name? } },
  media: { [id]: { id, mime, name, w, h, bytes } } } // bytes in .ofini as office/board/media/<id>.<ext>
```

Types: `rect ellipse diamond line arrow pen highlighter text sticky image frame ink` plus the rich objects `table chart plot
math portal` (below). Points of lines and ink are relative to `(x, y)`; ink points carry pressure as a third value.
Connectors store `start` / `end` as `{ id }`; `layoutConnectors()` re-routes them after every operation that moves
something.

`ink` is written or drawn by the pen engine: `strokes` (packed, `engine/pen/ink.js`) in a space of `iw` × `ih` that is
scaled to `w` × `h`, with `text` (what is written) or `alt` (what is drawn). In an explanation it also has `step` and `at`
(seconds), and its frame has `explain: { v: 1, lang, duration, steps: [{ say, start, end }] }`. Ink that connects two
elements stores `start` / `end` as `{ id, at: [u, v] }` and follows them.

## Rich objects

Native objects that render as vector display lists like everything else (screen, SVG, PDF, PNG), so they stay sharp
and editable instead of being drawn stroke by stroke (`office/board/objects.js`, pure). *Insert ▸ Table… / Chart… /
Graph (Coordinate System)… / Formula… / Sub-board…* opens a small dialog; double-click (or *Edit…* in the context menu)
edits an object, double-click on a sub-board card opens its page.

| Type | Fields | Notes |
| --- | --- | --- |
| `table` | `rows` (strings), `header`, `fontSize`, `fill` (header color), `stroke`, `merges` (A1 ranges such as `"A1:C1"`), `styles` (`{ "B2": { bold, fill } }`) | up to 200 × 30 cells; numbers right-aligned; long cells end with …; a merge shows the text of its top-left cell centered, overlapping merges are dropped |
| `chart` | `chart` (engine/layout/chart-data.js definition with data) | the chart renderer of the spreadsheet and the Layout studio; data typed in or read from an open spreadsheet range (a snapshot) |
| `plot` | `xMin xMax yMin yMax`, `grid`, `axisLabels`, `functions [{ expr, color, label? }]`, `points [{ x, y, label?, color? }]`, `segments [{ from, to, color? }]` | a coordinate system in math coordinates (y up) inside the element box; nice ticks, arrows on the axes, curves clipped to the box; an `expr` is a graph y = f(x) (split at asymptotes), a parametric curve or an implicit curve (see below) |
| `math` | `tex`, `fontSize`, `stroke` (color) | a small TeX subset: `\frac`, `\sqrt`, `^{ }`, `_{ }`, Greek letters, relations, arrows, `\sum`, `\int`, `\infty`, `\text{ }`, stretched `\left( … \right)` delimiters (`( ) [ ] \{ \} | \| \langle \rangle .`) and the environments `matrix`, `pmatrix`, `bmatrix`, `Bmatrix`, `vmatrix`, `Vmatrix`, `smallmatrix`, `cases`, `aligned` / `align`, `gathered` and `array` (cells separated by `&`, rows by `\\`; at most 50 rows × 20 columns); delimiters are drawn as strokes, so they stretch to any height |
| `portal` | `target` (page id), `name` | a sub-board: a card that opens another page, with a scaled preview of that page's content (previews inside a preview are not drawn) |

Function expressions (`compileExpr`) are parsed by a small recursive-descent compiler, never `eval`: `+ - * / ^`,
parentheses, implicit multiplication (`2x`, `3(x+1)`), `sin cos tan asin acos atan sinh cosh tanh sqrt cbrt abs exp ln
log log2 floor ceil round sign min max pow`, `pi e tau`; a leading `y =` or `f(x) =` is ignored. `parseCurve` classifies a plot
expression: `(x(t), y(t))` with an optional `t = a..b` (default 0 to 2π) is a parametric curve (sampled at 800
points, split where it jumps); an equation in x and y or an expression containing y (`x^2 + y^2 = 4`, `x = 3`,
`x*y - 1`) is an implicit curve F(x, y) = 0, traced by marching squares on a grid of about one cell per 4 px
(saddles resolved with the cell center, sign changes across poles skipped); anything else is y = f(x). Write `x*y`,
not `xy`.
`diagrams.js ▸ buildDiagram` turns structured items into a laid-out mind map, tree, timeline, cycle or 2 × 2 matrix of
shapes, stickies and bound connectors.

## Code map

| Part | File |
| --- | --- |
| Manifest (formats, templates, AI note) | `app/src/office/board/manifest.js` |
| Contract implementation (create, open, save, adapters) | `app/src/office/board/app.js` |
| Pure model and operations (geometry, hit tests, connectors, z-order, align, arrange, pages, records, templates) | `app/src/office/board/model.js` |
| Renderer: elements → engine display lists (screen, SVG, PDF, PNG), ink outlines | `app/src/office/board/render.js` |
| PNG / SVG / PDF export | `app/src/office/board/export.js` |
| Rich objects (tables, charts, coordinate systems, formulas, sub-boards): normalizers, expression compiler, curve classification and tracing, formula layout with environments and delimiters, display lists | `app/src/office/board/objects.js` |
| Diagram generators (mind map, tree, timeline, cycle, matrix) | `app/src/office/board/diagrams.js` |
| Insert and edit dialogs for rich objects (lazy) | `app/src/office/board/object-dialogs.js` |
| Excalidraw / tldraw codecs | `app/src/office/board/formats.js` |
| Canvas UI (gestures, editing, pages, comment pins) | `app/src/office/board/view.js` |
| Comment anchors, pins, clusters, filters, unread (pure) | `app/src/office/board/comments.js` |
| Sidebar (Comments, Outline, Properties, Library) | `app/src/office/board/sidebar.js` |
| Outline rows and z-order drag and drop (pure) | `app/src/office/board/outline.js` |
| Commands and context menu (registered when the first board mounts) | `app/src/commands/office-board.js` |
| Menus | `app/src/studios/office.js ▸ OFFICE_MENUS` (`officeKinds: ["board"]`) |
| Vibe tools | `app/src/vibe/tools/office-board.js` (group *Whiteboard*) |
| Styles | `app/styles/office-board.css` |
| Tests | `tests/office/board.test.js`, `tests/office/board-objects.test.js`, `tests/office/board-depth.test.js`, `tests/office/board-comments.test.js`, `tests/office/board-outline.test.js`, `tests/office/board-explain.test.js`, `tests/journeys/board-explain.journey.mjs` |

Rendering uses the engine's display lists (docs/engine-contracts.md): the screen draws them with
`engine/backends/canvas.js` on a scene canvas (redrawn on model or camera changes) under an overlay canvas (selection,
ink in progress, laser). Display-list items are cached per element object, which works because models are immutable (sub-board cards are
re-drawn when the board's elements change, and every item when the language changes). Text the board draws itself
(frame names, the sub-board card, template contents, default page names) is translated.

## Undo and collaboration

Every finished gesture, menu command or Vibe call is one `commitOffice` step (nudges coalesce). The `collabAdapter`
flattens the board into records: `el:<id>` per element (last writer wins per element, so two people moving
different shapes never conflict), `page:<id>`, `media:<id>` (images up to about 46 KiB travel inline; larger ones travel
as chunk records and show as placeholders only until every chunk has arrived) and `meta:board`. Orders are fractional
keys inside the records. An element that arrives before its page is kept and shown when the page arrives. Undo and
Redo revert only your own step, also after other people edited the board. Comments are not records: they are the
document's comment threads and sync as comment ops (see *Comments*). Remote cursors are not shown. A single element
larger than 64 KiB as JSON (a very long freehand stroke) is not sent live; the others get it with *Resync*.

## Vibe

`board_describe` (ids, positions, texts, connections), `board_add_shape`, `board_add_sticky`, `board_add_text`,
`board_add_connector` (bound to element ids), `board_update`, `board_delete`, `board_arrange` (grid, row, column,
flow, align, distribute, group, z-order), `board_page`, `board_import` (Excalidraw / tldraw JSON into the current
page) and `board_export` (Excalidraw, tldraw or SVG text). Rich content: `board_add_table` and `board_edit_table` (with `merges` and `bold`),
`board_add_chart` (data or an open spreadsheet range), `board_add_plot` (coordinate system with function graphs,
points, segments, parametric and implicit curves), `board_add_math` (TeX formula with matrices and stretched delimiters),
`board_add_subboard` (new page plus a card that opens it; pass its
page id to the other tools), `board_add_diagram` (mindmap, tree, timeline, cycle, matrix in one call) and `board_draw`
(free polylines and polygons). Comments: `board_list_comments` (each thread with the element or board point it points
at) and `board_add_comment` (on an element id, optionally at a point on it, or at a point of a page); the general
`reply_comment`, `resolve_comment`, `list_comments` and `get_comment_context` work on the same threads and resolve
board anchors to the element. Skills: `whiteboard-math-lesson`, `whiteboard-data-story`, `whiteboard-diagram`,
`whiteboard-visual-explainer`, `explain-on-board`, `brainstorm-to-board`. `office_describe`, `office_new` and `office_export` work too.
`office_board_to_document` writes a board up as a new text document (`boardToMarkdown` in `model.js`: the title, one
heading per page and frame, stickies, text boxes and labeled shapes as bullets in reading order, connectors as
"A → B" lines).


## Import and export fidelity

| Format | Kept | Simplified or lost |
| --- | --- | --- |
| Excalidraw read | rectangles, ellipses, diamonds, lines, arrows with bindings and arrowheads, freedraw with pressure, text, bound labels, images (embedded files), frames, groups, colors, fills, stroke style, roughness, opacity, angle, links, locks | nested groups become one group; zigzag/dots fills become hatching; elbow arrows become straight segments; embeddables, iframes and other unknown types are dropped (listed in the import report) |
| Excalidraw write | all of the above | sticky notes become filled rectangles with text; highlighter strokes become semi-transparent freehand; several pages become frames side by side; tables, charts, graphs, formulas and sub-board cards become rectangles with their text |
| tldraw read (2.x and 3.x records, plain or rich text) | pages, geo shapes (rectangle, ellipse, diamond), notes, text, draw and highlight (pressure), arrows with bindings (binding records and the older inline form), lines, frames, groups, images (embedded data URLs), rotation, opacity, locks | other geo shapes become rectangles; curved arrows become straight; images stored outside the file and embeds, bookmarks and videos are dropped |
| tldraw write (schema of tldraw 2.x; newer versions migrate it) | pages, shapes, notes, text, ink, arrows with bindings, lines, frames, images | colors snap to tldraw's palette; widths and font sizes snap to s/m/l/xl; fills follow the stroke color; groups are not written; bent arrows become straight; notes have tldraw's fixed size |
| PNG / SVG | the current page, cropped to its content with a margin | fonts are the system's (the handwritten font maps to Comic Sans MS with fallbacks) |
| PDF | every page | standard PDF fonts |

The tldraw writer was checked by round trips through our own reader, not against tldraw itself.

## Limits

* No elbow / curved connector routing, no arrow labels positioned by the user; the Library holds the built-in shapes
  and sticky notes only (no user libraries or templates).
* No remote cursors or live laser for collaborators; a single element larger than 64 KiB (a very long freehand stroke)
  is not sent through live editing (*Resync* brings it).
* Text inside rotated shapes is edited unrotated; the editor is a plain textarea (no rich text).
* Palm rejection is heuristic: it activates after the first stylus contact in the session.
* Formulas cover a TeX subset (no `\over`, accents such as `\hat` or `\vec`, or user macros); implicit curves are
  traced on a grid, so details smaller than a grid cell can be missed; table cells hold one line each. tldraw and
  Excalidraw export write rich objects as rectangles with their text.

