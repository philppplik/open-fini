# Grids and angled guides

OpenFini's grids are not only squares. The Vector, Pixel and Layout studios, the Proto Studio's layout grids and the
whiteboard's paper share one grid engine with eight grid types and guides at any angle, so isometric illustrations,
pixel art in 2:1 dimetric, hexagonal game maps, radial designs and technical drawings snap where they should.

## Grid types

| Type | What it is | Settings |
| --- | --- | --- |
| Square | The classic grid (the default; documents from before grid types open with it) | size, subdivisions |
| Rectangular | Separate cell width and height | size (width), cell height, subdivisions |
| Isometric (30°) | Lines at 30° to both sides plus vertical lines; triangles with all edges `size` long | size (the vertical step), subdivisions |
| Dimetric | Like isometric with another angle for both axes; 26.57° is the 2:1 pixel-art grid | size, angle A |
| Axonometric (two angles) | Two free axis angles (5° to 85°) plus vertical lines through every crossing | size, angle A, angle B |
| Triangular | Equilateral triangles with horizontal lines | size (edge), subdivisions |
| Hexagonal | Hexagons with edges `size` long, pointy side up | size |
| Polar | Rings every `size` around the origin and `spokes` lines out of it | size, subdivisions, spokes |

Every type can be **rotated** around its **origin** (Rotation, Origin X / Y), so a rotated square grid works as a
skewed drawing aid too. Minor lines (subdivisions) fade in and out with the zoom; a grid that would be denser than a
few screen pixels is not drawn.

## Vector, Pixel and Layout

* *View ▸ Grid* (`Mod+'`) shows the grid, *View ▸ Snap to Grid* turns snapping to it on.
* *View ▸ Grid Settings…* chooses the type and its size, subdivisions, angles, spokes, rotation and origin, a custom
  color and the opacity. Changes show at once and are saved with the document (`settings.grid`).
* Snapping goes to the nearest **grid corner** within a few screen pixels, else to the nearest **grid line** (a ring or
  spoke on a polar grid). A pink line or ring and a diamond show what the pointer snapped to. The Pen, the shape
  tools and moving and resizing with the Move tool snap; Ctrl turns snapping off for one drag.
* A square or rectangular grid without rotation snaps exactly as before (x and y separately, together with page edges,
  margins, guides and other objects).

### Angled guides

* **Alt-drag out of a ruler** to draw an angled guide: it runs from the point where the drag started on the ruler
  through the pointer and shows its angle; Shift keeps it to 15° steps.
* *View ▸ New Angled Guide…* (or *Add angled guide here…* on the ruler's context menu) adds one through a point at a
  typed angle.
* With the Move tool, drag an angled guide to move it parallel; drop it outside the canvas to remove it. *Clear all
  guides* on the ruler's context menu removes them too.
* Points snap to angled guides and to the crossing of two of them. Angled guides are stored per page
  (`guides.a: [{ x, y, angle }]`, the angle counter-clockwise in degrees) and scale with *Image Size*.

## Proto Studio

A **Grid** layout grid of a frame has a *Grid kind*: square (as before), isometric, dimetric, axonometric, triangular,
hexagonal or polar (centered in the frame), with its angles or spokes. Moving and drawing snap the layer's corners and
center to its corners and lines inside the frame. Alt-drag out of a ruler makes an angled guide (Shift: 15° steps); it
belongs to the frame it was dropped on, like other guides. See [the Proto Studio guide](proto-studio.md#rulers-guides-and-layout-grids).

## Whiteboard

The page paper can be **Isometric** besides plain, dotted, squared and lined. With *Snap to Grid*, new shapes,
connectors and moved elements snap to the corners of the triangle grid. See [the whiteboard guide](office-board.md).

## World Studio (3D)

The 3D studio will use the same engine for its ground grid and workplanes; see
[the World Studio concept](concepts/world-studio.md#grids-snapping-and-workplanes).

## For developers

`app/src/engine/grid/grid.js` is pure (no DOM) and tested in `tests/core/grid-engine.test.js` with property tests:
`normalizeGrid`, `compileGrid`, `snapToGrid(grid, x, y, tol) → { x, y, d, kind, feature }`, `gridGeometry(grid, rect,
zoom, out)` (line segments and circles for the visible area, arrays reused between frames, at most 4,000 lines) and the
angled guide helpers (`guides.js`, re-exported) and the snap indicator (`mark.js`). The engine loads on demand: start-up
draws and snaps the plain square and rect grids without it, and `core/snap.js ▸ loadGridEngine` fetches it when a
document uses another type or angled guides. `core/snap.js` uses it for the Vector, Pixel and Layout tools (`mark` in the results is the
feature to draw), `engine/proto/guides.js` and `proto/rulers.js` for Proto, `office/board/view.js` for isometric paper.
