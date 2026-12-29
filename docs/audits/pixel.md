# Pixel Studio audit

Tested on 1.4.0-beta.3 (`10f661fe`) in the running app, in a headless Chromium at 1440 × 900 and 1100 × 720, with one
landscape photo at 1200 × 675 and 2400 × 1350. Every tool was used with real mouse and keyboard input: click or drag on
the picture, compare the rendered page before and after, then undo and compare again. Every adjustment and filter was
added once, and every slider, switch and list in it was moved to its ends. Menu entries ran through their command, with the main button of a dialog
pressed; undo and redo had to restore the exact document.

Verdicts: **works**, **half** (does something, but not what a person expects), **broken**, **not here** (belongs to
Layout or Vector), **missing** (does not exist or cannot be found).

Not tested: pen pressure, touch, documents in CMYK, other browsers, the quality of a result beyond "the right place changed".

**Repaired since** (the tables below show the state before):

- Tools that did nothing on a photo just opened, Fill covering the photo, Wand, Object Eraser, 3D Transform.
- Moving a selection and its outline; option bars; preview of 3D Transform; double click on an adjustment; Align
  without a message; Upscale without an explanation; two sets of Apply; context menu; photo edits in a menu of their
  own; Layout and Vector commands only where they apply.
- Trace Image to Vector (in 1.4.0-beta.3).

## The cause behind most of "many tools do not work"

After a photo is opened, **no layer is selected**. A tool that needs a layer then silently creates an empty layer on
top and works on that. Nothing changes on screen, no message appears, and the layer list fills with empty layers. The
same happens while an adjustment is selected, which is the normal state right after adding one. With the photo layer
selected, the same tools do change the picture and undo cleanly.

## Tools

| Tool | Photo just opened | Photo layer selected | Verdict | What is wrong |
| --- | --- | --- | --- | --- |
| Move | moves the photo | moves the photo | half | With a selection it moves the whole layer, not the selected pixels; the outline stays behind |
| Rectangular, Elliptical Marquee | selects | selects | half | An outline cannot be dragged or moved with the arrow keys; a drag inside starts a new one |
| Freehand, Polygonal Lasso | selects | selects | half | Same as the marquees |
| Magic Wand | refuses with a message | selects | half | No sample size; does not work on a photo just opened |
| Color Range | selects | selects | half | 2.8 s per click at 2400 × 1350; no preview; the option bar is cut off |
| Quick selection, Object selection | – | – | missing | |
| Refine edge | – | – | missing | Only Feather, Grow, Shrink, Border and Smooth, each a dialog with one number and no preview |
| Crop | crops | crops | half | Fields for width and height lie on top of each other; Apply and Cancel are cut off at 1440 px |
| Perspective Crop | crops | crops | works | |
| 3D Transform | refuses with a message | transforms | half | The untouched photo stays visible behind the preview; seams in the preview; option bar overlaps and is cut off; about 1 s without a sign after Apply |
| Paint Brush, Pixel Pencil | paint on a new layer | paint | works | |
| Eraser | **nothing** | erases | broken | Empty layer |
| Magic Eraser | **nothing** | erases | broken | Empty layer |
| Clone Stamp, Healing Brush | **nothing** | work | broken | Empty layer |
| Spot Healing | **nothing** | works | broken | Empty layer |
| Patch | **nothing** | works | broken | No message either |
| Object Eraser | refuses with a message | works | half | |
| Red Eye Removal | **nothing** | works | broken | Empty layer |
| Smudge, Blur, Sharpen | **nothing** | work | broken | Empty layer |
| Dodge, Burn, Sponge | **nothing** | work | broken | Empty layer |
| Fill | covers the whole photo | fills similar colors | half | Without a selected layer the photo disappears behind one color |
| Gradient | on a new layer | replaces the photo | works | |
| Artistic Text | works | works | works | |
| Liquify | **nothing** | works | broken | Empty layer; two sets of Apply buttons |
| Color Picker, Hand, Zoom | works | works | works | Hand and Zoom only as part of other steps |

Undo restored the picture after every tool.

## Adjust panel

The panel was built anew for 1.4.0-beta.4 (see the [guide](../pixel-histogram.md#the-adjust-panel)). The last column
says what was wrong before.

| Part | Verdict | What was wrong |
| --- | --- | --- |
| Adding an adjustment | works (was half) | 42 entries as rows of pills, no icons, no order by task, no search |
| Histogram of the picture | works (was half) | Exists as its own panel at the bottom right behind an icon; not in Adjust until an adjustment was added |
| Curves | works (was half) | The graph works (add, drag, remove, channels, presets, picker), but hides behind a pill, sits below three rows of controls and is cut off in the half-height panel; no black and white point, no smooth way back |
| Levels | works (was half) | Handles work; the panel cuts off the lower part |
| Hue / Saturation, Color Balance, White Balance, Channel Mixer, Selective Color | works (was half) | Plain sliders (Selective Color: 37 controls in one list, Channel Mixer: 16, Develop: 50); no wheel, no hue graph, no choice of one color range |
| Reset | works (was half) | Only the whole adjustment |
| Hold to compare | works (was half) | Works per adjustment; not for all adjustments together |
| Apply to the selected layer only | works (was half) | A hidden mode; the switch does not say what it affects |
| Auto Levels, Auto Contrast, Auto Color | works | Add a Levels layer |
| Edit an adjustment again | works (was half) | Double click on it in the layer list renames it; its controls show only if the Adjust tab is open |

## Adjustments and filters

All 18 adjustments, 22 filters and 2 develop effects render, and undo removes them.
Controls that depend on another one (for example Tint Color without Tint) were checked at the default of the other
control only.

| Group | Verdict | Notes |
| --- | --- | --- |
| Brightness / Contrast, Levels, Curves, Exposure, Shadows / Highlights | works | |
| Hue / Saturation / Lightness, Vibrance, White Balance, Color Balance, Black & White, Channel Mixer, Invert, Threshold, Posterize, Gradient Map, Photo Filter, Selective Color, Recolor | works | |
| 7 blurs, 4 sharpening filters, Median, Add Noise, Reduce Noise | works | |
| Pixelate, Emboss, Find Edges, Oil Paint, Halftone, Vignette, Bloom, Glitch | works | Pixelate and Glitch start at the visible area and shift while scrolling |
| Develop, Tone Mapping | works | Develop is a list of 50 controls |
| List of smart filters | works (was half) | *On this picture* in Adjust lists them with order, eye, strength and mask |

## Menus

| Entry | Verdict | What is wrong |
| --- | --- | --- |
| Shape ▸ Trace Image to Vector | broken | Always fails with "Cannot access 'tr' before initialization" |
| Edit, Layer, Arrange ▸ Order, Flip & Rotate | works | |
| Arrange ▸ Align | half | No message when nothing can move |
| Select ▸ all entries | works | Refining: see Tools |
| Select ▸ Select Subject | half | On a landscape it selects almost everything; no hint and no way to refine |
| Filter, Layer ▸ New Adjustment, New Live Filter | works | Entered through the same call as the panel |
| Document ▸ Crop, Trim, Reveal, Resize, Canvas Size, Flip, Rotate, Straighten | works | |
| Document ▸ Photo Edits | half | Ten photo functions, hidden two levels deep in the document menu |
| Document ▸ Photo Edits ▸ Upscale | half | The layer gets more pixels, the document keeps its size; nothing says what happened |
| Document ▸ Photo Edits ▸ Remove Background | works | Quality depends on the picture |
| View | works | Guides and Snap to Grid show no change without guides or a grid |
| Context menu on the photo | half | Offers Convert to Curves, Expand Stroke, Path and Text to Outlines; nothing for selections, masks or adjustments |

## Does not belong in Pixel

| Entry | Belongs to |
| --- | --- |
| Text ▸ Insert Page Number, Insert Page Count, Insert Date | Layout |
| Text ▸ Link, Unlink, Flow and Autoflow Text Frames, Table of Contents, Data Merge | Layout |
| Text ▸ Insert Table, Insert Chart | Layout |
| Document ▸ Add Page, Delete Page, Master Pages (11 entries), Facing Pages | Layout |
| Shape ▸ Expand Stroke, Boolean operations, Shape Builder, Path | Vector |

The commands stay in the command palette and documents that use these features stay unchanged; only the menus of Pixel
get shorter.
