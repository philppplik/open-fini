# Concept: packaging that folds in 3D

Status: **plan**, approved as P1 in the [backlog](ideas-backlog.md), not built. Checked on 2026-12-26 against 1.4.0-beta.3.

You design flat and see the finished box next to it, live. At the end there are three things: a file for cutting, a file for
printing, and a picture for the shop.

## What exists

* The extension **Box & Envelope Maker** draws a folding box, tray, lid, sleeve and envelope from the size of the content, with
  separate layers for cut, fold and glue. It hands over lines only: which face is which, and how they fold, is lost.
* World renders materials, light, turntables and GLB. PDF/X with spot colors exists. The skill `packaging-mockup` is planned.
* Missing: faces and folds as data, the folding itself, artwork on the box, crease and cut as print-ready spot colors with overprint
  (package EX6 of the [export plan](export.md)).

## The first useful version

1. *New ▸ Packaging*, or the panel of the extension: choose a shape and the size of the content.
2. Left the flat page, right a small view **Folded** with a slider *Flat … Closed*. Drag to turn it. What you draw appears on the box at once.
3. The flat page shows faint names (*Front, Lid, Glue flap*) and an arrow for "up", so nobody prints a text upside down. Clicking a face in 3D selects it on the flat page, and the other way round.
4. A hint list in plain words: "The text is 1 mm from a fold", "The barcode runs across an edge", "This face is covered by the glue flap".
5. **Finish:** *Print and cut file*, *Product picture*, *Turntable video*, *Open in World*.

## How it works

The lines are the truth. The faces are **computed** from them, so editing a line changes the box:

* Cut and fold lines form a flat net; every closed area is a face, every fold line between two faces a hinge. The largest face stands
  still, the others turn around it. Pure code without a screen: `engine/packaging/`.
* Stored is only what cannot be computed, on the group that holds the pattern:

```jsonc
"pack": { "v": 1, "base": "front", "thickness": 0.4, "printed": "outside",
          "folds": { "l12": { "angle": 90, "step": 1 }, "l15": { "angle": 180, "step": 3 } },
          "names": { "f1": "front", "f4": "glue" } }
```

* **Migration:** older versions ignore the field and show the flat drawing, so no new file version is needed. The extension writes the
  field from its own shapes; patterns drawn earlier are recognized from their layer names *Cut* and *Fold*, with 90 degrees as the first guess.
* The artwork of each face is drawn by the normal renderer into one picture and cut into faces. While dragging, a smaller picture
  is enough. Thickness lifts overlapping flaps, so nothing flickers.
* **Closing check:** faces that pass through each other, a flap that is too long, a cut line that is not closed.

Core or extension? **The folding belongs into the core**, because it needs 3D and must work with patterns from anywhere. The extension stays the
maker of shapes and gets more of them.

## Assistant, `ofini`, MCP

* Tools: `packaging_create` (shape, size, thickness), `packaging_describe` (faces with name, size, "up", free area: the assistant places
  text by face and not by guessed coordinates), `packaging_check`, `packaging_picture` (view, open or closed).
* Skill `packaging-design`: order of faces, required information as a list to check, distance to folds, barcode, picture for the shop. Which information the law
  demands depends on product and country; the skill says so and asks.
* `ofini packaging fold box.ofini --open 0.3 -o box.glb`, `ofini packaging check`, `ofini packaging export --cut cut.svg --print print.pdf`.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| PK1 | Folding engine, view *Folded*, all shapes of the extension | new `engine/packaging/`, new `ui/panels/packaging.js`, `extensions/box-maker/` | — | Every shape closes at three sizes with gaps under 0.5 mm plus thickness; a drawn line shows on the box within 100 ms on a normal laptop | L |
| PK2 | Own and imported patterns; hints; clicking faces | `engine/packaging/net.js`, SVG and PDF import | PK1 | 10 test patterns drawn by hand fold correctly or name the open line | M |
| PK3 | Picture, turntable, World, assistant, skill | `world/`, `capabilities/defs/`, `cli/` | PK1 | From a finished design to a shop picture in three clicks | M |
| PK4 | Print and cut file with spot colors *Cut* and *Crease*, bleed beyond the edge | `engine/backends/pdf.js`, checks | EX6 | A foreign PDF reader shows both as own plates that overprint | M |

Sample projects: a tea box, a soap sleeve, a gift box with a lid. Our own drawings, no real brands.

**Left out:** curved folds, bottles and cans, strength of cardboard, nesting many boxes on a sheet (comes with P5 *Cut and engrave*). Catalogs of standard box types
are not copied; their terms of use would have to be read first. **A folded paper sample stays necessary, and the interface says it.**

## Owner decision

None that blocks the start. PK1 can begin at once.
