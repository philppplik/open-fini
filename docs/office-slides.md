# Presentation app (Office Suite, kind `slides`)

The Presentation app is the second app of the [Office Suite](office-suite.md). It edits slide decks, opens and saves
PowerPoint and OpenDocument presentations, exports PDF and PNG, and presents full screen with a presenter view. User
guide: [wiki ▸ Presentation App](../wiki/Presentation-App.md).

## Files

| Part | File |
| --- | --- |
| Manifest (formats, templates, AI note) | `app/src/office/slides/manifest.js` |
| Implementation (create / open / save / mount, adapters) | `app/src/office/slides/app.js` |
| Model and pure operations | `app/src/office/slides/model.js` |
| PowerPoint reader / writer | `app/src/office/slides/pptx.js` |
| OpenDocument reader / writer | `app/src/office/slides/odp.js` |
| Display lists for PDF / PNG | `app/src/office/slides/render.js` |
| DOM rendering (canvas, thumbnails, show); `updateSlideNode` builds only what changed, `MediaUrls` holds small copies of pictures | `app/src/office/slides/slide-dom.js` |
| Editor UI | `app/src/office/slides/view.js` |
| Slide show and presenter view | `app/src/office/slides/present.js` |
| Look of objects: shapes, gradients, crops, effects, outlines (pure) | `app/src/office/slides/look.js` |
| Groups, align, distribute, format painter (pure); smart guides | `app/src/office/slides/objects.js`, `guides.js` |
| Layout suggestions, color sets, font pairs (pure) | `app/src/office/slides/suggest.js` |
| Drag, resize, crop; Format panel and bar at the selection | `app/src/office/slides/gestures.js`, `look-panel.js` |
| Icons, picture and video backgrounds (lazy) | `app/src/office/slides/insert.js` |
| Slide transitions with morph | `app/src/office/slides/transitions.js` |
| Looks in PowerPoint and OpenDocument files | `app/src/office/slides/drawingml.js`, `odf-look.js` |
| Object animations: model, player, panel, file parts | `app/src/office/slides/anim.js`, `anim-player.js`, `anim-panel.js`, `anim-io.js` |
| Charts from spreadsheet ranges (lazy) | `app/src/office/slides/sheet-link.js` |
| Native chart parts (PowerPoint `c:chartSpace`, OpenDocument chart objects) | `app/src/office/slides/chart-xml.js` |
| Commands and context menus | `app/src/commands/office-slides.js` (registered when the app first loads) |
| Menus | `app/src/studios/office.js` (`officeKinds: ["slides"]`) |
| Vibe tools | `app/src/vibe/tools/office-slides.js` (group **Presentation**) |
| Styles | `app/styles/office-slides.css` (linked at runtime by `view.js`) |
| Tests | `tests/office/slides.test.js`, `tests/office/slides-depth.test.js`, `tests/office/slides-anim.test.js`, `tests/office/slides-look.test.js`, `tests/office/slides-look-files.test.js`, `tests/journeys/slide-animations.journey.mjs`, `tests/journeys/slides-design.journey.mjs` |

Everything is lazy. Start-up only gains the five menu rows; the commands, the context-menu providers and the stylesheet
are added the first time a deck is shown.

## Model

Plain JSON, immutable values; every change is one `commitOffice` step (undo, history, collaboration).

```
Deck    { version: 1, size: { w, h } (px, 96 per inch; 960 × 540 = 16:9), theme, meta: { title }, slides[], media{},
          master: { elements[], background?, footer: { text, date, autoDate, dateFormat, number, skipTitle } },
          layouts: { <layout id>: [[role, x, y, w, h]] } }
Slide   { id, ord, layout, background: null | { color } | { gradient } | { media, video? }, elements[], notes,
          transition: { type, duration, dir?, after? }, section? (name of the section that starts here), hidden?,
          hideMaster? }
Element { id, z, type: text | shape | image | table | chart, x, y, w, h, rot, ph?, text?, style?, spans?, shape?, fill?,
          stroke?, strokeWidth?, media?, rows?, chart?, source?, flipH?, flipV?, levels?,
          gradient?, opacity?, shadow?, dash?, ends?, path?, crop?, mask?, group?, twin?, part? }   (look.js)
Span    { start, end, bold?, italic?, underline?, color?, font?, size? }   offsets into text; overrides the element style
```

* **Layouts** (`title`, `title-content`, `section`, `two-content`, `title-only`, `picture-right`, `picture-left`,
  `quote`, `blank`) are placeholder boxes as
  fractions of the slide. `applyLayout` moves placeholders (`ph`: title, subtitle, body, body2) to the new boxes and keeps
  their text; other elements stay. `deck.layouts` holds the layouts the user edited (`layoutPh(deck, id)` returns the
  edited or built-in boxes); editing a layout re-applies it to every slide that uses it, `resetLayout` restores it.
* **Master**: `master.elements` are drawn behind every slide (unless the slide sets `hideMaster`); `master.footer` adds
  date (left), footer text (center) and slide number (right) boxes, optionally not on `title` layout slides. With
  `autoDate` the date is today's date in the app's language (`dateFormat` short, long or full, `footerDate`); the
  date and number boxes carry `field: "date" | "slidenum"`, which the writers turn into fields.
  `masterElements(deck, slide)` / `renderElements(deck, slide)` produce these render-only elements (ids start with `@`,
  `master: true`) for the DOM, PDF and PNG renderers; they are never part of `slide.elements`.
* **Pseudo slides**: `slideById(deck, "@master")` and `slideById(deck, "@layout:<id>")` return the master and a layout
  as editable slides, and `updateSlide` writes them back, so every element operation (add, move, resize, align, delete)
  works in the master view too.
* **Themes** (`office` "Clean", `midnight`, `paper`, `ocean`, `bold`, `aurora`, `slate`, `sunrise`, `forest`):
  background, text and two accent colors, heading and body fonts. A `null` text color or font means "from the theme",
  so switching themes restyles the deck.
* **Designs** (`DESIGNS`: `pitch`, `report`, `lesson`, `project`, `roadmap`, `portfolio`): a theme plus master graphics
  (accent bars, bands, circles, a frame) and footer settings; the templates of the same name use them and
  `applyDesign` puts one on an existing deck.
* **Text** is one string per element (`\n` between paragraphs) with a base style per element (font, size in points,
  color, bold, italic, underline, alignment, vertical alignment, bullets). `spans` add mixed bold, italic, underline,
  color, typeface and size inside the box (`formatText`, `formatSpans`). Spans follow text edits (`remapSpans`: typed
  characters take the format before them) and formatting the whole box clears the same keys from its spans. A line
  with larger text is as tall as that text.
* **List levels**: `levels[i]` is the level (0-8) of paragraph `i`; each level indents by 1.4 em and the bullet
  cycles •, –, ». Levels follow text edits (`remapLevels`: a new paragraph takes the level of the one it was split
  from), `setLevels` changes the paragraphs of a character range and `textWithLevels` reads leading tabs.
* **Charts** (`type: "chart"`) store a chart definition with a data snapshot (`engine/layout/chart-data.js`, the same
  renderer the spreadsheet and the Layout studio use) and `source: { doc, sheet, range }`. `sheet-link.js` reads the
  range from an open spreadsheet the way the spreadsheet reads its own charts (computed values, header row = series,
  first column = categories); the deck does not depend on the spreadsheet at run time. While the editor shows the
  deck and the spreadsheet is open, every change there refreshes the linked charts (debounced, one coalesced undo
  step). Theme fonts, text color and accents style the chart.
* **Order**: the array order is the order; `ord` (slides) and `z` (elements) mirror it as fractional keys
  (`collab/fractional.js`), maintained by `fixOrder` in every operation.

## Formats and fidelity

| Format | Read | Write | Notes |
| --- | --- | --- | --- |
| `.pptx`, `.ppsx` | yes | yes | Save in the original format (lossy flag: PowerPoint features the model lacks are not written back); charts are real chart parts |
| `.potx` | yes (as new) | | |
| `.odp` | yes | yes | The theme is kept in a `meta.xml` user field for OpenFini round trips; charts are embedded chart objects |
| `.fodp` | yes | | flat XML |
| `.otp` | yes (as new) | | |
| PDF | | yes | vector shapes and text, hidden slides left out |
| PNG | | yes | one 1920 px PNG per visible slide in a ZIP; *This slide as PNG* in the export dialog |
| `.ppt` (97-2003) | | | the "convert first" dialog |

Read: slides, size, theme colors and fonts, text boxes and placeholders (positions inherited from layout and master when
the slide has none), shapes and freeforms, gradients, transparency, shadows, dashes, arrowheads, pictures with crop, mask and
outline, tables (text), solid, gradient and picture backgrounds (slide, layout or master), graphics of masters (they stay
on the master when the file has one, otherwise they go onto the slides) and layouts, speaker notes, transitions with
direction, length and automatic advance, morph, sections, hidden slides, groups (groups inside groups become one), bold, italic, underline, color, typeface and size runs inside a text box (as
spans; the formatting that covers most characters becomes the box style), list levels (`lvl`, nested `text:list`),
charts (PowerPoint chart parts and OpenDocument chart objects: type, title, categories, series names and cached
values) and PowerPoint footer placeholders (the deck footer: footer text, slide numbers, fixed date or date field).
The import report lists what was simplified (rare preset shapes, other transitions) and dropped (SmartArt,
embedded objects other than charts, media, EMF/WMF pictures).

Write: a minimal valid package (one master, nine layouts with the deck's edited boxes, theme, notes master, notes slides,
media), so PowerPoint, Impress, Keynote and Google Slides open it. `exportDeck` prepares the deck first: master
graphics become shapes on each slide; the footer becomes `dt`, `ftr` and `sldNum` placeholders in PowerPoint (with
`a:fld` date and slide-number fields) and text boxes with `text:date` / `text:page-number` fields in OpenDocument.
Charts of the types column, bar (also stacked and 100 %), line, area, pie, donut, scatter and radar become real
charts with the theme's colors and fonts (`chart-xml.js`: a `ppt/charts/chartN.xml` part with cached values, or an
`Object N/content.xml` chart object with a local data table); big number, progress and sparkline charts become
tables of their data. Neither carries an embedded workbook, so editing the chart data in PowerPoint asks for the
linked file. Spans become runs (`a:r` in PowerPoint, `text:span` in OpenDocument), list levels `lvl` with an indent
per level or nested lists. Morph is written for new versions of PowerPoint with a fade for older ones; objects that belong together get the same
`!!` name. What a format cannot hold is in the export notes: video backgrounds become their first picture; OpenDocument
has no morph (saved as a fade), no sections and no pictures cut to a shape. The chart parts were checked by round trips through
OpenFini's readers, not in every PowerPoint and Impress version. Codecs use the hardened ZIP and XML helpers of `engine/office/` (entry and
size limits, no entity expansion, no path traversal).

## Editor

* **Format panel** (`toggleLook`, toolbar, *Format ▸ Format Panel*): fill with color or gradient, stroke, effects, size and
  position for the selection; without one, layout suggestions, background, transition, colors and fonts of the deck. A
  small bar at the selection has the few things needed most.
* **Layout suggestions** (`suggest.js`) arrange the present title, text and picture, chart or table: a large statement, one
  large number, a large title beside a list, quote, timeline, comparison, portraits, cards, pictures up to the edge or
  under the text, and so on. Letters are as large as the space allows (`textSize`, an estimate). Accents and lettering
  are chosen by contrast (`visibleOn`), and `contrast.js` keeps them visible when the colors of the deck change. Added objects are marked `part`, so the next suggestion replaces them and the text becomes one body again.
* Color sets and font pairs change the whole deck; colors taken from the old theme, also as tints and in gradients,
  follow (`applyTheme`).
* **Sections** start at a slide (`section`); lists and sorter show headings that fold. Shift or Ctrl select several slides
  for delete, duplicate, hide, move and transition.
* Double-click a picture to crop; its side handles crop instead of distorting it. *Copy Format to Another Object* is the
  format painter. Icons come from the sources of the Assets panel and become paths.
* Thumbnails panel (drag to reorder, `Alt+↑/↓`, `Delete`, `Ctrl+D`), slide sorter (grid, drag, double-click opens).
* Canvas: click / Shift-click / marquee selection, drag to move (snaps to slide edges, center and other objects; `Alt`
  disables snapping; `Shift` locks the axis), eight resize handles (`Shift` keeps proportions, pictures keep them by
  default), rotation handle (snaps to 15°), double-click or `Enter` edits text in place, arrow keys nudge (`Shift` ×10),
  `Ctrl+C/X/V/D`, `Ctrl+[`/`]` (with `Shift`: front / back), `Tab` cycles objects, pictures by drop or paste.
* Ribbon: slide (new with layout, duplicate, delete, layout, hide), insert (text box, shapes, picture, table, chart
  from spreadsheet), text (font, size, bold, italic, underline, color, alignment, bullets), shape (fill, outline),
  arrange (z-order, align, rotate), design (themes gallery, designs, background, header and footer, edit master,
  transition), slide show.
* Mixed formatting: select characters while editing a text box, then `Ctrl+B/I/U` or the ribbon's font, size, bold,
  italic, underline and text color format only those characters (editing resumes with them selected). Without a
  character selection the buttons format the whole box.
* List levels: `Tab` / `Shift+Tab` while editing raise or lower the level of the paragraphs in the selection; the
  ribbon's *Increase / Decrease list level* change every paragraph of the selected boxes.
* **Themes…** opens a gallery with a preview card per theme, a live preview of the first slide and fields to fine-tune
  the four colors and the heading and body fonts.
* **Edit master** (Design ▸ Edit master, View menu) shows the slide master or one layout with a banner; master shapes,
  pictures and text appear on every slide, layout placeholders can be moved and resized and slides follow. *Reset
  Layout* restores the built-in boxes, *Close Master View* returns to the slides. *Slide ▸ Hide Master Graphics* turns
  them off for one slide.
* **Header and footer…** sets footer text, a date (fixed text, or *Date that updates automatically* in a short, long
  or full format), slide numbers and *Don’t show on title slides* for the whole deck.
* **Chart from spreadsheet…** picks an open spreadsheet, a range and a chart type; the chart follows the spreadsheet
  while both are open, and *Insert ▸ Refresh Chart Data* re-reads every chart whose spreadsheet is open (for example
  after reopening it).
* Speaker notes below the canvas (typing coalesces into one undo step per slide).
* Comments: `commentAnchor()` names the selected element (`obj:<slide>/<element>`) or the slide (`slide:<id>`);
  `revealAnchor` jumps there. They are kept in PPTX and ODP files
  ([guide](collaboration.md#comments-in-office-documents)).

## Animations

Select an object and choose *Animate* in the toolbar (or the context menu): entrance, emphasis, exit or motion path. It
plays once on the canvas and starts with a click in the show. *Animations Panel* (toolbar, *Slide* menu) shows the
playing order and, for the chosen one, effect, start (on click, with or after the previous one), direction, duration,
delay, size or angle. *Paragraph by paragraph* brings a text in line by line. Drag rows, or `Alt+↑`/`Alt+↓`, to reorder;
`Delete` removes; `Enter` plays the slide. Numbers on the canvas show the click of each object; drag the end of a motion
path to bend it (`Shift` keeps it level).

In the show, `←` takes back one step, and going back to a slide shows it as it was left. With reduced motion every step
shows its end at once.

**Files**: PPTX and ODP keep effect, order, start, timing, direction, paragraphs and paths. Effects without an equivalent
become the closest simple one; repeats, triggers on other objects and media actions are left out (the import report says
so). In a room every animation is its own record (`anim:<slide>/<id>`).

## Slide show

`F5` from the beginning, `Shift+F5` from the current slide, `Alt+F5` presenter view. Full screen when the browser allows
it. Keys: next `→ ↓ Space Enter PageDown`, previous `← ↑ Backspace PageUp`, `Home`/`End`, number + `Enter` jumps, `B`/`W`
black or white screen, `G` shows all slides, `L` is a laser pointer, `+`/`-` size the notes, `Shift+P` toggles the presenter view (current slide, next-slide preview, notes, timer, clock), `T`
restarts the timer, `Esc` ends. *Audience window* in the presenter view opens the slides in a second window for a projector. Transitions
use the Web Animations API and are skipped under `prefers-reduced-motion`. **Morph** pairs objects by `twin` (set when a
slide is duplicated), id, title, picture or text; pairs move, turn and resize, everything else fades. Background videos
play without sound in the show; everywhere else their first picture stands in.

## Collaboration

`collabAdapter.records` flattens the deck into `meta:deck`, `slide:<id>` (with `ord`), `obj:<slide>/<element>` (with
`z`) and `media:<id>` records. Pictures up to 45 KiB travel inside their record; larger pictures travel as chunk
records (`blob:<id>/<i>`, collab/office-sync.js) and appear for the others once every chunk has arrived. Share it with
*Share as linked live document* ([collaboration.md](collaboration.md#live-editing-edit-together-beta)).

## Vibe

Tools (group **Presentation**): `slides_describe`, `slides_add_slide`, `slides_delete`, `slides_set_text`,
`slides_add_shape`, `slides_edit_elements` (place, look, order, align, group of present objects), `slides_suggest_layout`,
`slides_set_look` (color set, font pair, backgrounds), `slides_duplicate`, `slides_set_sections`, `slides_add_image` (attachment or data URI), `slides_apply_layout`, `slides_apply_theme`,
`slides_reorder`, `slides_set_notes`, `slides_set_transition`, `slides_animate`, `slides_format_text` (mixed formatting, including font
and size, by matched text or offsets), `slides_set_footer` (with `autoDate` and `dateFormat`), `slides_edit_master` (add/remove/clear master graphics, hide/show them per slide),
`slides_edit_layout` (move or resize a layout placeholder, or reset), `slides_apply_design`, `slides_insert_chart` (from
an open spreadsheet range) and `slides_refresh_charts`. `slides_describe` with slide `@master` returns the master,
footer and edited layouts. Slides are numbered from 1 or addressed by id; each call is one undoable step. New decks:
`office_new` with kind `slides`; export: `office_export`.

## Known limits

* No text autofit; numbered lists are not modeled (bullets only).
* Charts in PowerPoint and OpenDocument files carry no embedded workbook; linked charts follow their spreadsheet only
  while both are open. No SmartArt or audio; video only as a background.
* Animations do not repeat, start with a click on another object, or run per word or letter. PDF and PNG show every
  object in its place.
* One master per deck (a model with a master per slide group would touch every renderer and codec); layouts can be
  edited but not added.
* PDF text uses the standard PDF fonts (like every PDF export in OpenFini).
* The audience window has not been tried with two real screens yet; mirroring the screen always works.
