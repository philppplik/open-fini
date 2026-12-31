# Studios guide

Switch studios with the buttons in the header or **Alt+1 … Alt+5**. A studio changes the toolbox, the
default panels and the context bar — it never converts or changes your document.

`Mod` below means **Ctrl** on Windows/Linux and **⌘** on macOS.

> In a normal browser tab a few shortcuts (for example `Ctrl+N`, `Ctrl+W`, `Ctrl+T`) are reserved by the
> browser and cannot be intercepted. Install the PWA or use the desktop app for the full shortcut set — the
> same actions are always available from the menus.

## Switching studios with the tabs

Every document tab remembers the studio it was last used in. Clicking the tab (or closing the tab in front of it, or
opening a file that is already open) brings that studio back in the same step, with its toolbox, panels, menus and
workspace, and without losing the other studios' state. Example: a website project in the Code studio and a `.png` in
the Pixel studio; going back to the website's tab switches to the Code studio, going to the photo switches to Pixel.

- **Default:** a tab without a memory uses its natural studio: Office, Scene and Proto documents their studio, a website
  project the Code studio, every other document the studio it was created in (an SVG Vector, an image Pixel).
- **Choosing a studio by hand** (header button, Studio menu, `Alt+1` … `Alt+5`, command palette, the studio button's
  *Open studio*, the Vibe Canvas panel's *Open in …*) updates the active tab's memory, but only when that studio can
  edit the document: any canvas studio (Vector, Pixel, Layout) for a canvas document, also Code for a website
  project, only Office for an Office document and only Scene for a scene. So an image can live in Pixel or Layout and
  an SVG in a website project in Code or Vector; switching a photo to Code leaves its memory alone.
- **Opening files** (File ▸ Open, recent files, drag and drop, the OS "Open with", the PWA file handler) opens the tab
  in its natural studio; the switches the openers make on their own are never remembered.
- **Vibe Studio** works across documents: in it the tabs choose what the assistant works on and Vibe stays open. The
  assistant's tool list follows the tab's studio (`app.docStudio(doc)`). In every other studio the Vibe panel sees the
  studio the tab brought back.
- **Closing tabs:** closing the last tab of a studio activates the neighboring tab and its studio; closing the very
  last tab keeps the current studio for the start page.
- **Session restore and pop-out windows** keep the memory: it is part of the autosaved session and travels with a
  document moved to another window (each window has its own tabs).
- *Save All* and quitting with unsaved documents visit the tabs without switching studios.

Turn it off in *Settings ▸ Studios ▸ Switch studio with the active tab* (preference `studioFollowsTab`, default on):
tabs then never change the studio. Code: `app/src/core/tab-studio.js` (pure, tests in `tests/core/tab-studio.test.js`),
`App.activateDoc(doc, { followStudio })` and `App.setStudio(id, { user })` in `app/src/core/app.js`.

## Common to all studios

**Blank documents.** *File ▸ New Blank* and the command palette (`Blank Vector`, `Blank Pixel`, `Blank Layout`, `Blank Code`, `Blank Vibe`, `Blank Scene`, `Blank Document`, `Blank Spreadsheet`, `Blank Presentation`, `Blank Whiteboard`) create a truly empty document with no starter content: one empty page, slide, sheet or board, a Code project with one empty `index.html`, an empty Vibe chat. A studio registered later can provide `newBlank(app)` in its definition (`app/src/commands/new-blank.js`).

While no document is open (the start page) the menubar shows only File, View, Studio and Help; the studio menus appear when a document opens. The set is the `MINIMAL_MENUS` constant in `app/src/ui/menubar-select.js`.

| Action | Shortcut |
| --- | --- |
| New / Open / Save / Save As | `Mod+N` / `Mod+O` / `Mod+S` / `Mod+Shift+S` |
| Export… / Place image | `Mod+Shift+E` / `Mod+Shift+P` |
| Undo / Redo | `Mod+Z` / `Mod+Shift+Z` or `Mod+Y` |
| Cut / Copy / Paste / Paste in place / Duplicate | `Mod+X` / `Mod+C` / `Mod+V` / `Mod+Shift+V` / `Mod+J` |
| Select all / Deselect / Delete | `Mod+A` / `Mod+D` / `Delete` |
| Group / Ungroup | `Mod+G` / `Mod+Shift+G` |
| Bring to front / forward / backward / to back | `Mod+Shift+]` / `Mod+]` / `Mod+[` / `Mod+Shift+[` |
| Lock / Hide | `Mod+L` / `Mod+Shift+H` |
| Zoom in / out / 100% / fit page / fit selection | `Mod+=` / `Mod+-` / `Mod+1` / `Mod+0` / `Mod+Shift+0` |
| Pan | hold `Space` and drag, middle mouse, or two-finger scroll |
| Rulers / Grid / Guides | `Mod+R` / `Mod+'` / `Mod+;` |
| Keyboard shortcut list | `F1` |

Drag from a ruler to create a guide; drag a guide back onto the ruler to remove it. Alt-drag from a ruler draws an
angled guide (Shift: 15° steps). *View ▸ Grid Settings…* picks the grid type: square, rectangular, isometric,
dimetric, axonometric, triangular, hexagonal or polar, rotated if you like (see [Grids and angled guides](grids.md)).
Hold `Ctrl` while dragging to turn snapping off for that move.

Modifiers while drawing and transforming: **Shift** = constrain / uniform scale, **Alt** = from the center
(or copy when moving), **Ctrl** = no snapping / deep select.

## Vector studio

Icons from open sets, with license and credits: *Shape ▸ Assets…* ([guide](assets.md)).

| Tool | Key | Notes |
| --- | --- | --- |
| Move | `V` | Click, marquee, drag, scale / rotate handles. Double-click a group to enter it; `Esc` leaves. Alt-drag copies. Arrow keys nudge (Shift = ×10). |
| Node | `A` | Move anchors / handles, click a segment to drag it, double-click a segment to insert a node, double-click a node to toggle smooth / sharp; buttons for node type, join, break, delete. |
| Pen | `P` | Click for corner nodes, click-drag for smooth nodes (Alt breaks the handle), click the first node to close, `Enter` or double-click to finish, `Backspace` removes the last node. |
| Pencil | `N` | Freehand with adjustable smoothing; ending near the start closes the shape. |
| Rectangle / Ellipse / Polygon / Star / Shapes / Line | `M`, `E`, … | Drag to draw; Shift = square / circle, Alt = from center. Click for a default size. |
| Text | `T` | Click for artistic text, drag for a frame. |
| Gradient | `G` | Drag on an object; edit start / end points and double-click the line to add stops. |
| Mesh Gradient | `U` | See [Mesh gradients](#mesh-gradients). |
| Fill | `F` | Applies the current fill to the clicked object (Alt = remove fill). |
| Color picker | `I` | Samples the composited color (Shift applies it to the selection). |
| Crop | `C` | Crops the page; `Enter` applies. |

Panels: **Appearance** (fill, stroke, shape parameters, effects), **Transform** (position, size, rotation,
align, arrange), **Color** (picker and swatches), **Type**, **Layers**, **History**, **Navigator**.

### Gradients

Fills and strokes can be **linear**, **radial** or **conic** gradients with any number of colors; shape fills can also be
[mesh gradients](#mesh-gradients). Pick the type in the Appearance panel. Switching the type keeps the colors.

* **Colors**: click the bar to add a stop, drag stops to move them, drag one well below the bar (or press `Delete` with
  the bar focused) to remove it. The selected stop has a color, an eyedropper (in browsers that offer one), a position and
  an opacity. The diamond between two stops is the *midpoint*: where the two colors are mixed half and half. *Ease ▸
  Smooth* starts and ends the blend softly.
* **Steps**: 2 to 64 turn the blend into that many hard color bands; 0 is smooth.
* **Repeat**: *Repeat* starts the ramp over where it ends, *Reflect* runs it back and forth.
* **Blend**: the color space colors are mixed in. *sRGB* is the classic look, *Linear RGB* mixes light, *OKLab* keeps
  the perceived lightness even (no gray middle between complementary colors).
* The buttons below reverse the gradient, distribute the stops evenly and open the **presets**. Save your own there;
  right-click a saved one to remove it.
* **On the canvas** the Gradient tool (`G`) shows the handles of the selected shape: start and end (linear), center and
  radius (radial), center and angle (conic), and every stop. `Shift` snaps angles. `Ctrl`+drag from the center of a
  radial gradient moves its focal point. Double-click the line to add a stop; `Delete` removes the selected one.
  *Fill / Stroke* in the context bar chooses which paint the tool edits; dragging across the shape places the gradient
  anew.
* **Export**: SVG and PDF get real gradients, with steps, midpoints, repeats and blend spaces written as extra stops.
  SVG has no conic gradients, so they are embedded as images there. PDF has none either: conic gradients
  are drawn as 120 thin wedges, for fills, strokes and text.

One model (`engine/paint/gradient.js`, pure, tests in `tests/vector/gradient-model.test.js`), one editor
(`ui/gradient-editor.js`) and one set of canvas handles (`ui/gradient-handles.js`) serve Vector, Layout and Pixel; Proto
uses the same model and editor. Everything loads on first use.

### Mesh gradients

A mesh gradient (gradient mesh, *Netzverlauf*) fills a shape with a grid of color points whose lines are Bézier curves,
like Illustrator's Gradient Mesh or Affinity's mesh fill. It is a fill type of rectangles, ellipses, polygons, stars and
curves (not of text or strokes), in the Vector and Layout studios.

* **Create**: pick the **Mesh Gradient** tool (`U`, in the gradient flyout) and click inside a shape. Its fill becomes a
  mesh in the shape's color with one row and one column through the click; the new point takes the *new point color*
  (white at first; the last color you gave a point after that). Or choose *Mesh gradient* in the Appearance panel's fill
  types (a 2 × 2 grid with a light center).
* **Edit**: click inside the mesh to add a row and a column through that spot (near an existing line only the other line
  is added). Drag points; the selected point shows its handles: drag them to bend the lines (Shift keeps the opposite
  handle in line). Arrow keys nudge the selected point (Shift = ×10). **Alt+click** a point or press **Delete** to remove
  the lines through it. Set its color with the color chip in the context bar, or arm the eyedropper next to it and click
  anywhere on the canvas. *Smooth colors* (on by default) blends colors bicubically across patches; off, each patch is
  blended bilinearly. Every edit is one undo step; copy, paste and duplicate keep the mesh.
* **Export**: PNG, JPEG, WebP, TIFF and PDF show the rendered mesh (in PDF as an image clipped to the shape). **SVG**
  embeds it as an image clipped to the shape and says so in a note, because browsers do not draw SVG 2
  `<meshgradient>`. The mesh is saved in the `.ofini` file (format version 3, [file format](file-format.md)).
* Adding lines keeps the shape of the mesh exactly; with *Smooth colors* the colors nearby can shift slightly, because the
  smooth blend looks at the neighboring points (switch it off before adding lines when that matters).

The rasterizer (`engine/paint/mesh-gradient.js`, pure, tests in `tests/vector/mesh-gradient.test.js`) subdivides each
Coons patch into small Gouraud-shaded triangles; it loads on first use and draws a 4 × 4 mesh at 1000 × 1000 pixels in
about 16 ms on a laptop.

Shape menu: **Convert to Curves** (`Mod+Enter`), **Expand Stroke**, **Add / Subtract / Intersect / Exclude /
Divide**, **Trace Image to Vector…**, and the path functions below.

### Shapes, paths and Shape Builder

* **Shape tools** (in the rectangle flyout): **Arc** (start, sweep and inner radius: arcs, pies, rings), **Spiral**
  (turns, inner radius) and **Corner Rectangle** (round, chamfer, cut, notch or square per corner). Their parameters are
  set in the context bar before drawing; the result is a curve. *Shape ▸ Shape Library…* shows all preset shapes as
  pictures and starts the Shapes tool with the chosen one.
* **Path functions** (*Shape ▸ Path*, also in the context menu): **Offset Path…** (page pixels; negative shrinks; an open
  path becomes the outline around it), **Simplify**, **Smooth**, **Reverse** and **Align to Pixel Grid**. Shapes become
  curves. Joining and breaking at nodes is in the Node tool's context bar.
* **Shape Builder** (*Shape ▸ Shape Builder*): select overlapping shapes, then drag across areas to merge them into one,
  or Alt-drag to remove them. The other areas become separate curves. A merged area takes the style of the top-most shape
  below the pointer's path.
* **Text to Outlines** (*Shape* and *Text* menus): replaces text with curves. The browser gives no access to font outlines,
  so the text is rendered up to 8 times larger and traced. This works with every font, but the curves only approximate the
  font's own outlines, and the text can no longer be edited as text.

## Pixel studio

| Tool | Key | Notes |
| --- | --- | --- |
| Marquee (rect / ellipse) | `M` | Shift / Alt / Shift+Alt combine with the existing selection. |
| Lasso (freehand / polygonal) | `L` | Polygonal: click points, click the first point or `Enter` to close, `Backspace` removes a point. |
| Magic wand / Color range | `W` | Tolerance, contiguous, sample the layer or all layers; Color Range adds softness, sample size and invert. |
| Crop | `C` | 8 handles; ratios free / original / 1:1 / 4:3 / 3:2 / 16:9 / 5:4 / custom W:H (`X` swaps portrait and landscape); **straighten** by dragging outside the box, with the angle field (+-45 degrees) or the *Straighten* level line; guides cycle with `O` (thirds, grid, golden ratio, diagonals, golden triangle); flip H / V; **Auto** finds the horizon (or the strongest plumb line) and sets the angle; empty corners transparent, background color, *extend edges* (a bottom layer that repeats the edge pixels outward), *content-aware fill* (a bottom layer filled from the image; large corners fall back to a smooth fill) or *shrink to fit*; *Delete cropped pixels* off keeps the content outside the page (Reveal All brings it back). `Enter` applies, `Esc` cancels. All layers move together, one history step. |
| Perspective crop | `C` (flyout) | Drag four corners onto a tilted rectangle, `Enter` flattens and straightens it (bicubic homography warp). Destructive: the page becomes one layer (undo restores it). |
| 3D Transform | crop flyout | Tilts the active pixel layer (or only the selected pixels) around X/Y/Z with a perspective distance, skews it, or bends it with corner-pin / 2-4 cell warp-grid handles (drag inside to move). Live preview; `Enter` / pill **Apply** resamples (bicubic, bilinear or nearest) on the worker pool as one undo step, `Escape` cancels. Vibe: `transform_layer_3d`. The original stays visible under the preview until you apply. |
| Magic eraser | `E` (flyout) | Click to erase pixels of a similar color (tolerance, contiguous, opacity); respects the selection. |
| Brush / Pencil | `B` | `[` and `]` change the size. Pressure-sensitive. Painting on a mask: light colors reveal, dark colors hide. |
| Eraser | `E` | |
| Clone / Heal / Spot heal / Red eye | `S`, `J`, `R` | Alt-click sets the source for clone and heal. |
| Patch | `J` (flyout) | Draw around a flaw (or use the selection), then drag from inside the selection: *Source* fills the selection with the texture where you drop it, *Destination* copies the selection there. *Match the surroundings* blends the light and color of the border into the copied texture (membrane interpolation); *Copy exactly* moves the pixels. One undo step, worker pool. |
| Object Eraser | `J` (flyout) | Paint over an object; on release it is filled from the surroundings (patch synthesis for areas up to about 60 000 px, a smooth fill above). *Grow* hides halos. One undo step, worker pool. |
| Smudge / Blur / Sharpen | `O` | |
| Dodge / Burn / Sponge | `D` | Range (shadows / midtones / highlights). |
| Fill / Gradient | `F`, `G` | Respect the active selection. Gradient types: linear, radial, angular, reflected, diamond and **mesh**. Drag to paint a gradient; until you do something else its handles stay on the canvas and the color chip in the context bar opens the [gradient editor](#gradients) (stops, midpoints, steps, repeat, blend space), and every change repaints the same undo step. *Dither* (on by default) hides banding in slow blends. Mesh: drag a rectangle, then edit the mesh like in [Vector](#mesh-gradients) (it starts with the foreground and background colors in the corners); the layer shows it live inside the selection at the brush opacity, `Enter`, **Apply** or switching tools paints it as one undo step, `Esc` (with no point selected) or **Cancel** discards it. |
| Liquify | `Q` | Push, twirl, pinch, bloat, reconstruct; `Enter` applies. |
| Color picker | `I` | Click = foreground, Alt-click = background. |

Colors: `X` swaps foreground and background, `D` resets them. **Alt+Backspace** fills the selection with
the foreground color, **Mod+Backspace** with the background color, **Shift+Backspace** (*Edit ▸ Content-Aware Fill*)
with texture from the surroundings (no AI model; `engine/pixel/inpaint.js` on the worker pool). The Fill tool has an
*Anti-alias* option (on by default: a soft one-pixel edge).

**Straighten Horizon** (*Document* menu) detects the horizon or the strongest near-vertical edge (gradient Hough
transform within ±30°, `engine/pixel/heal.js`) and rotates the page by it, cropped so no corner is empty. **Compare
Before / After** (*View*, `Mod+Alt+Y`) shows the page as it looked when the Pixel studio first showed it in this
session left of a draggable divider (`Alt+Left/Right` moves it); *Set Current State as Before* retakes the snapshot.
Snapshots are kept in memory only (up to 8 megapixels). **Move to Position…** (canvas and layer context menus,
*Arrange* menu) places the selected layers by their top-left corner, center or bottom-right corner at page coordinates.

Document menu (Pixel): **Crop** (tool), **Crop to Selection**, **Crop to Content**, **Trim Transparent Edges**, **Trim Edges of the Same Color**,
**Reveal All**, **Resize Document** (scale layers, or resample pixel layers with Lanczos / bicubic / bilinear / nearest, plus the DPI metadata),
**Canvas Size** (anchor grid), flip, **Rotate** 90 degrees both ways, 180 degrees or by any angle (the canvas expands to fit). The logic lives in
`app/src/studios/tools/image-ops.js` (one history step each), the geometry in `app/src/engine/pixel/crop.js` (tests: `tests/pixel/crop.test.js`).

Select menu: All, Deselect, Reselect, Invert (`Mod+Shift+I`), Feather, Grow, Shrink, Border, Smooth, Color
Range, selection to layer / layer mask / curves.

Layer menu: New pixel layer (`Mod+Shift+N`), group, **adjustments**, **live filters**, add / apply / delete
mask, duplicate, **Merge Down** (`Mod+E`; also bakes an adjustment into the layer below), Rasterize,
Flatten.

Panels: **Histogram** (live, with source and channel choice, statistics, clipping overlay, compact mode), **Info** (color under the pointer) and **Adjust** (histogram, search and a list by task; Levels, Curves, color wheels and a color graph; what is on the picture with order, eye and strength). See the [Histogram guide](pixel-histogram.md).

**Photo edits** (*Photo* menu, no image generation): Remove Background, Auto White Balance, Auto Levels,
Auto Contrast, Replace Color (foreground with background color), Unsharp Mask, Reduce Noise, Vignette, Tilt-Shift Blur and
Upscale 2x act on the active pixel layer as one undo step, limited to the pixel selection. *Select ▸ Select Subject* selects
what differs from the image border. Both are classical algorithms (engine/pixel/native-edit.js): they work best on plain or
evenly colored backgrounds and are not a replacement for a segmentation model.

Adjustments and live filters are **non-destructive layers** you can reorder, mask, hide and re-edit.
Turn on *Only the layer below* in the Adjust panel to nest one under a layer instead of affecting
everything below.

### Tool pill

A small floating pill at the bottom center of the canvas (above the status bar) names the active state in words and
offers its actions. Pixel selection (marquee, lasso, wand, color range): "Selection active · 1,240 × 860 px" with
**Deselect** (`Mod+D`), **Invert** (`Mod+Shift+I`), **Feather…**, **To layer mask** and **Fill** (the existing commands
`select.none`, `select.invert`, `select.feather`, `select.toMask`, `pixel.fillForeground`). In Vector, Layout and Pixel
a layer selection shows "3 objects selected" with **Deselect**. Tools in a modal-like state: **Apply / Cancel** for crop
and liquify (Enter / Esc), **Finish path / Close path / Cancel** for the pen, **Done editing** for text. Turn it off in
Settings ▸ Canvas and editing ▸ *Show the tool pill* (`toolPill`). The Vibe assistant needs no tool for it: the pill only
calls commands it can already run.

Architecture: the decision is a pure function in `app/src/ui/tool-pill-model.js` (`buildPillModel(snapshot)`, tests in
`tests/ui/tool-pill.test.js`); `app/src/ui/tool-pill.js` renders it (lazy-loaded from `ui/shell.js`, styles in
`styles/tool-pill.css`, glass aware). To give a tool a pill state, add `pillState()` (returns
`{ key, params, actions: [{ id, label, key?, primary? }] }` or null) and `pillAction(id)` to the tool class; messages
must also be listed in `PILL_MESSAGES` so `npm run i18n:extract` finds them.

## Layout studio

* **Pages panel** — thumbnails (drag to reorder), add / duplicate / delete, **master pages**, and *Facing
  pages*.
* **Master pages** — what is on a master page appears on every page that uses it. *New master page…* starts with header,
  footer and page number on all inner pages; press Enter and you are done. Click a master to edit it, drag it onto a page to
  apply it; everything else is in its **…** menu (apply to a range, options, duplicate, delete) and in *Document ▸ Master Pages*.
  * **Change one item on one page:** `Mod+Shift`+click it, or right-click it ▸ *Edit on This Page*. Only what you change differs;
    the rest keeps following the master. *Restore Master Items* takes the change back, *Detach* makes a normal item of it.
  * **Based on:** a master can build on another one, for example a chapter opening on the chapter master.
  * **Left and right pages differ:** the master gets two halves, and each page takes the side it is on (page 1 is a right page).
  * **Text that fills itself in:** page number, page count and date from the **Text** menu. For the assistant and `ofini` the
    texts `{page}`, `{pages}`, `{title}`, `{date}`, `{name}` and `{heading}` (the current heading) do the same.
* **Text frames** — `T` draws a frame. When text overflows, a red **+** appears: use **Text ▸ Flow Text into
  a New Frame** (adds a linked frame on the next page, creating the page if needed) or **Autoflow** to
  create as many pages as the story needs. **Text ▸ Link Text Frames** links existing frames in selection
  order; **Unlink** takes a frame out of the chain.
* **Styles panel** — paragraph and character styles (Body, Heading 1–3, Caption, Quote can be added with one
  click). Click to apply, ↻ to redefine from the current formatting.
* **Text ▸ Generate Table of Contents** builds a contents page from paragraphs styled *Heading 1–3*.
* **Tables and charts** are real objects: the **Table tool** (`B`), **Chart tool** (`H`), *Text ▸ Insert Table… / Insert Chart…*, the **Data panel** and the *Table* menu. Click into cells to type, use `Tab` / arrows, drag borders, merge cells, number formats, formulas (`=SUM(B2:B5)`), CSV / spreadsheet paste and import, charts with a data grid or linked to a table, ~20 chart presets. See [Tables and charts](layout-tables-charts.md).
* **Image frame** (`I`) — drop or place an image onto a frame to crop-fill it.
* **Text ▸ Data Merge…** — load a CSV, use `<<Column Name>>` markers in your text, preview records and export
  one merged PDF.
* **Document Setup…** — page size, margins, columns, gutter and bleed.
* **Mesh gradients** — shapes take mesh fills as in [Vector](#mesh-gradients) (Appearance panel ▸ Fill ▸ *Mesh
  gradient*; the Mesh Gradient tool is on `U`).

## Code studio

Build websites: a code editor (explorer, tabs, search, command palette, Emmet, completions) and a visual
designer (live canvas with breakpoints, navigator, element palette, class-based style panel) over the same
HTML, CSS and JavaScript files, stored inside the document. See the [Code studio guide](code-studio.md).

| Key | Action |
| --- | --- |
| `Mod+Shift+P` | Command palette |
| `Mod+P` | Quick open file |
| `Mod+Alt+1` / `2` / `3` | Design / Split / Code view |
| `Mod+Alt+P` | Design mode ↔ live preview |
| `Tab` | Expand an Emmet abbreviation |

## Vibe studio

Describe what you want and an assistant builds it in the other studios, with undo for the whole run. It has no
toolbox of its own: a chat with the *Canvas* live view, and panels for *Activity*, *Models*, *Tools*, *Skills* and
*Knowledge*. AI features must be switched on under *Settings ▸ Artificial intelligence*. See the
[Vibe Studio guide](vibe-studio.md).

| Key | Action |
| --- | --- |
| `Alt+5` | Open Vibe Studio |
| `Enter` / `Shift+Enter` | Send / new line in the composer |
| `/` | Commands and skills in the composer |
| `Esc` | Stop the running request |

Right-click menus gain an **AI** submenu (canvas, code editor, website elements) when AI features are on.

## Scene studio

A video editor and motion design tool: a media bin, a viewer with transport, a properties panel and a multi-track
timeline with keyframes, effects, transitions, captions and export to MP4, WebM, GIF, PNG frames and WAV. Its
workspace replaces the toolbox and dock. It is registered in `studios/scene.js` and starts in the *More* menu. See
the [Scene Studio guide](scene-studio.md).

## Proto studio (Labs)

Application interface design on a canvas that is real HTML and CSS: frames, auto layout and grids, later components,
variables, prototypes and code export. During the 1.3.x preview it exists only with *Settings ▸ Labs ▸ Proto Studio*;
it is registered in `studios/proto.js` and starts in the *More* menu. See the [Proto Studio guide](proto-studio.md).

## World studio (Labs)

3D scenes: parametric shapes with modifiers, lights, cameras, materials and an environment in a WebGPU or WebGL 2
viewport, with GLB, glTF, OBJ, STL and PLY import and export. During the 1.4.x preview it exists only with *Settings ▸
Labs ▸ World Studio*; it is registered in `studios/world.js` and starts in the *More* menu. See the
[World Studio guide](world-studio.md).

## Sound studio (Labs)

Beats, songs, speech and sound effects on tracks. Off by default: turn it on in *Settings ▸ Labs ▸ Sound Studio*; it is
registered in `studios/sound.js` and starts in the *More* menu.

**Beats.** *New ▸ Beat* opens a finished beat with the *Pads*, the *Step Grid* and the *Sounds* panel; press Play. Pick
another of 60 patterns or 10 drum kits on the left, click boxes to place hits, and choose *Make a Song from This* to turn
the loop into 40 bars with intro, verses, choruses and an end. All sounds are made by the engine; there are no samples.

| Key | Action |
| --- | --- |
| `Space` | Play or pause |
| `1`–`4`, `Q`–`R`, `A`–`F`, `Z`–`V` (by position) | Play the 16 pads; `K` turns this on and off, `Esc` frees the keys |
| `Shift+R` | Record what you play; one undo takes it back |
| Arrow keys, `Enter` in the grid | Move between the boxes, place or remove a hit |
| `Shift+↑` / `Shift+↓` in the grid | Louder / quieter |

Drag up or down on a hit for its loudness; the strip below the grid holds loudness, chance and rolls. A right click on a
row (or its **⋯** button in a narrow window) fills, copies, moves or repeats it. *Connect MIDI Keyboard or Pads…* is in
the menu of the pads; the browser asks for permission.

*Export* (`Mod+Shift+E`) writes a WAV file with 16 or 24 bit. *Exact bars* lays what still sounds after the end over the
beginning, so the file loops without a gap.

**Delay of the pads.** Measured with `npm run journeys -- sound-pad-latency` (headless Chromium, Windows on ARM): 6 to
7 ms in the middle, 11 ms at most, from the key to the first sample that leaves the engine. The way through the sound device comes on top; that browser
names 48 ms for it, so the goal of 40 ms from pad to ear is not proven there. It has not been measured with a
microphone, on other computers or in the desktop app.

**Limits.** There is no recording of a microphone, no import of sound files, no mixer with effects and no MP3 export
yet; clips cannot be moved in the timeline. The length after which a row repeats and the solo of a row belong to your session and are not saved; the
hits themselves are. The kits and patterns were checked by level, spectrum and clipping, not yet by ear.

## Office studio

A page-based word processor for Word (.docx), OpenDocument (.odt), RTF, HTML, Markdown and text documents, with
named styles, lists, tables, images, footnotes, headers and footers, find and replace, and export to DOCX, ODT, RTF,
PDF, HTML, Markdown and text. Its workspace replaces the toolbox and dock: a formatting toolbar, an *Outline* /
*Styles* sidebar and the pages. Spreadsheets and presentations are planned for a later version. See the
[Office Studio guide](office-studio.md).

| Key | Action |
| --- | --- |
| *More* menu | Open the Office studio (or add it to the header in Settings ▸ Studios; it then gets an `Alt` shortcut) |
| `Mod+B` / `Mod+I` / `Mod+U` | Bold / italic / underline |
| `Mod+Alt+1` … `Mod+Alt+3` / `Mod+Alt+0` | Heading 1-3 / Normal text |
| `Mod+Shift+L` / `Mod+Shift+N` | Bulleted / numbered list |
| `Tab` / `Shift+Tab` | Indent list item (next / previous cell in a table) |
| `Mod+Enter` | Page break |
| `Mod+K` | Link |
| `Mod+F` / `Mod+H` | Find / replace |

## Color management (print)

*File ▸ Color Settings…* sets the document color mode (RGB or CMYK), the RGB working space, a CMYK ICC profile (or the
built-in approximation), the rendering intent and black point compensation. CMYK documents get C/M/Y/K sliders and spot
color names in the Color panel; *File ▸ Convert Colors* converts to CMYK or RGB; *View ▸ Proof Colors (CMYK)* and
*View ▸ Gamut Warning* simulate print on screen; *File ▸ Print Preflight…* checks the document. See
[Color management](color-management.md).

## Export (popup)

Export is **not a studio** — it is a popup that is available from every studio: press the **Export** button in
the header, or `Mod+Shift+E` (*File ▸ Export…*).

**Pixel** has a window of its own: goals (*For the web*, *For Instagram*, *For print* …) and your presets in the sidebar, the
finished file beside the original in the middle, the settings at the right ([export.md](export.md#the-export-window-of-pixel)).
The other studios and documents with a website still use the common window with these tabs:

* **Image & PDF** — PNG, JPEG, WebP, AVIF, TIFF, SVG, PDF or PSD of the current page, all pages, a page range, the
  selection or each top-level layer, with presets, basic options and an **Advanced** section (sizes and resolution,
  several sizes at once, color mode, compression, profiles, printer marks, PDF/X, image downsampling, fonts, naming,
  metadata). Every option is listed in [export.md](export.md); PDF/X is described in [color management](color-management.md).
* **Slices** — draw slices with the Slice tool (`S`, in the Vector and Layout toolboxes), or create them from the
  selection / from layers, set format and scale per slice, then export them (a ZIP when there is more than one).
* **Website** — appears when the document has a Code studio project: ZIP, single-file pages or a folder, with
  minification and sitemap options.

*File ▸ Quick Export* opens the same window with the format already chosen. Nothing is rendered or saved before you press *Export*.

## Text editing

Click into text to edit. Standard navigation applies (arrows, Home/End, `Mod`+arrows by word, Shift to
select, double-click selects a word, triple-click a paragraph). `Mod+B`, `Mod+I`, `Mod+U` toggle bold,
italic and underline; everything else is in the **Type** panel. Copy / paste keeps formatting inside
OpenFini and falls back to plain text elsewhere. `Esc` leaves text editing.

## Studio registry, the header and the More menu

The studios are defined in `app/src/studios/registry.js`. A new studio is one call:
`registerStudio({ id, label, icon, blurb, order, workspace?, document?, newDocument?, tools?, top?, bottom? })`
(`systemIcon` uses a Shoelace icon instead of an `assets/icons` glyph). The header, More menu, Studio menu, `studio.<id>`
commands, welcome cards, New document dialog and Alt+N shortcuts are all derived from it.

The Canvas panel of the Vibe Studio needs a picture of its documents: add a view in `ui/vibe/canvas-views.js`.

The header shows the studios you pick (preference `visibleStudios`, default Vector, Pixel, Layout, Code, Vibe; any number,
at least one). When the window is too narrow, the rightmost ones move into **More** one by one (`ui/header-fit.js`), never
the active one. Every other registered studio is in the **More** menu; opening one from there shows it in place of the More label until you pick
another studio. Choose and order the header studios in **Settings ▸ Studios** (drag or arrow buttons, *Show all studios*, *Reset to default*; at least one). Alt+1 to Alt+N follow the header order. The Office studio registers this way and starts in the *More* menu; planned studios (video, motion, render) will too.
