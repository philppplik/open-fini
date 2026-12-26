# Concept: live symmetry, repeats and strokes that change in width

Status: **plan**, approved as A8 and A9 in the [backlog](ideas-backlog.md), not built. Checked on 2026-12-26 against 1.4.0-beta.3.

## What exists

* A stroke has one width, and *Expand Stroke* turns it into an area. Pressure exists in Pixel only.
* The extension *Pattern Maker* draws finished patterns. Nothing repeats while drawing.
* The concept *creative lab* (branch `docs/creative-lab`) plans **pattern fills with editable tiles** (C6) and **brushes in Vector** (C13). This plan does not repeat them: it brings **objects that repeat** and the **outline engine for changing width**, which C13 then uses.

## Draw with symmetry

*Symmetry* in the options of pen, pencil, brush and shapes: **Off, Mirror, Mirror both ways, Wheel**. Faint lines show the axes; the center can be dragged, for the wheel a number from 2 to 48 with *mirrored* as a switch. What you draw appears on all sides at once.
When you switch it off, the result stays **one live object**.

## Repeat object

*Object ▸ Repeat ▸ Row, Grid, Mirror, Wheel* for any selection. Handles directly on the object: pull the edge for more copies, the inner handle for distance, the ring for the angle. Double-click changes the original, all copies follow.

```jsonc
{ "type": "repeat", "kind": "wheel",                    // row | grid | mirror | wheel
  "n": [12], "gap": [0, 0], "shift": 0, "angle": 30, "center": [200, 200], "flip": true,
  "vary": { "seed": 4, "turn": 0, "scale": 0, "color": 0 },
  "children": [ "…the original…" ] }
```

* Copies are computed while drawing and hold no memory of their own. Limit: 10,000 copies; nested repeats count together.
* *Release* makes normal objects. Hit test, alignment, bounds, effects and masks treat the repeat as a group.
* SVG: `<use>` with a marker of ours, so the way back works; PDF: one drawing used many times. DXF and other formats get released copies.

## Strokes that change in width

* Tool **Width** (Shift+W, checked for conflicts by the builder): move over a line, pull it thicker or thinner at any place. Double-click for exact values, Delete removes a point. Alt pulls one side only.
* Ready shapes in the stroke panel: *Even, Lens, Taper, Taper both ends, Ink*. Pencil and brush with a pen write the pressure as a width shape, simplified to few points.
* Keyboard: Tab goes from point to point, arrow keys change place and width, the values are read out.

```jsonc
"stroke": { "width": 8, "profile": { "v": 1, "points": [ [0, 0.1, 0.1], [0.4, 1, 1], [1, 0, 0] ] } }   // place 0…1 along the path, left, right (× width)
```

One function, `outlineStroke(path, stroke)` in `engine/vector/`, computes the outline for canvas, PDF, SVG, hit test and *Expand*, so all of them agree. At sharp corners the width is limited so that no loops
appear. Dashes follow the length of the line and take the width at their place. SVG gets the outline plus the original as our own data, because SVG has no such stroke.

**Migration:** both need a new `.ofini` version, written only for files that use them. Older versions show a file with `profile` with an even line and must therefore see it as newer.

## Assistant, `ofini`, MCP

`repeat_create`, `repeat_edit`, `repeat_release`, `stroke_profile` (ready shape or points); `describe` names repeats as one object ("wheel of 12 petals"), which also saves tokens. Skill `ornament-and-pattern`. In `ofini`: `ofini edit file.ofini --op repeat …` through the
existing operations, `ofini lint` warns about more than 2,000 copies for print or cutting. All of it works through `ofini mcp`.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| VL1 | Repeat object, handles, all outputs | `core/nodes.js`, new `engine/vector/repeat.js`, `engine/dl.js`, `backends/{canvas,svg,pdf}.js`, `engine/hit.js` | — | Canvas, SVG and PDF look the same; 2,000 copies move fluently; SVG round trip | L |
| VL2 | Drawing with symmetry | pen, pencil, shape tools, options | VL1 | A mandala by mouse, pen and keyboard; one undo per stroke | M |
| VL3 | Width shapes: engine, tool, panel, pressure | new `engine/vector/stroke-outline.js`, `boolean.js`, `backends/`, stroke panel | — | 200 random paths without loops or holes; the same outline in all outputs; old drawings unchanged to the pixel | L |

VL1 and VL3 can run at the same time; both touch the backends, so the second one rebases. Sample projects: tile pattern of a tiled wall, ink lettering, snowflake set.

**Left out:** seamless tiles as a fill (C6), textured brushes (C13), repeats along a path (*marks*, C5), blends between two shapes (P14).

## Owner decision

None that blocks the start.
