# World Studio (Labs)

3D scenes in OpenFini: add shapes, place and light them, assign materials, look at the result and exchange it as GLB,
glTF, OBJ, STL or PLY. The studio is a **preview** of version 1.4.0 and grows with every task of the plan; the decision
is in [ADR 0035](adr/0035-world-studio.md), the full plan and the document model in the
[concept](concepts/world-studio.md). This page is the user guide.

Turn it on with *Settings ▸ Labs ▸ World Studio*. It then appears in the *More* menu of the studio switcher and in
*File ▸ New*. Everything runs on your device. Scenes are saved as `.ofini` files
([format](file-format.md#world-scenes)); units are meters and +Y is up.

## Start

The start screen offers three ways in:

* **Studio scene**: ground, camera, three lights, an environment and a rounded box.
* **Empty scene**: a camera and a light.
* **Open a 3D model**: a GLB, glTF, OBJ, STL or PLY file as a new scene.

## The viewport

| Action | Mouse | Keys |
| --- | --- | --- |
| Orbit | middle-drag, or Alt+drag | arrow keys, numpad 2 4 6 8 |
| Pan | Shift + middle-drag | Shift + arrow keys |
| Zoom | wheel, pinch | `+` and `−` |
| Frame everything / the selection | — | Home / numpad `.` |
| Front, right, top (Ctrl: back, left, bottom) | — | numpad 1, 3, 7 |
| Opposite side, orthographic, through the camera | — | numpad 9, 5, 0 |
| Align the active camera to the view | — | Ctrl+Alt+numpad 0 |
| Fly | — | Shift+`` ` `` , then W A S D, Q E and the pointer; the wheel changes the speed, Enter keeps, Escape cancels |

Without a numpad use the *View* menu or the command palette; both list every view.

**Shading**: *Wireframe* and *Solid* use a neutral light that follows the view, *Material Preview* shows materials in
the scene's environment, *Rendered* uses the scene's own lights and shadows. *X-Ray* (Alt+Z) looks through surfaces.

## Selecting and transforming

Click an object to select it; Shift adds, Ctrl removes, dragging over empty space draws a selection box. Tab and
Shift+Tab step through the objects in outliner order; past the last one the focus leaves the viewport.

Two keymaps are available in *Settings ▸ Labs ▸ Viewport keys*:

| | Blender-like (default) | Simple |
| --- | --- | --- |
| Move, rotate, scale | G, R, S: follow the pointer at once | W, E, R: show handles to drag |
| Select tool | Tool button | Q |
| Duplicate / linked duplicate | Shift+D / Alt+D | Ctrl+D / menu |
| Delete | X or Delete | Delete or Backspace |
| Add menu | Shift+A | Shift+A |
| Select all / none | A / Alt+A | Ctrl+A / Escape |
| Hide / show all | H / Alt+H | H / Shift+H |
| Frame the selection | numpad `.` | F or numpad `.` |
| Group | Ctrl+G | Ctrl+G |
| Parent / clear parent | Ctrl+P / Alt+P | menu |
| Snapping | Shift+S | Shift+S |

While moving, rotating or scaling (in both keymaps):

* **X, Y or Z** limits the change to one axis, the same key again uses the object's own axis, **Shift+axis** leaves that
  axis out;
* **type a number** for an exact value: `G X 2 Enter` moves two meters along X, `R Y 45 Enter` turns by 45°;
* **Ctrl** inverts snapping; Enter or a click keeps the change, Escape or a right-click cancels it.

Every transform is one undo step. The tool options hold the orientation (global or local), the **pivot** (median,
individual origins, active object, 3D cursor, bounding box) and the snap increments. Shift+right-click places the **3D
cursor**, where new objects appear.

The *Object* menu also has *Apply Transform* (writes location, rotation or scale into the mesh; meshes without
children), *Set Origin* (to the geometry, its bottom center or the 3D cursor), *Set Parent*, *Group*, *Hide* and *Lock*.

## Grid and workplanes

*View ▸ Grid* chooses the ground pattern: square, rectangular, isometric, dimetric, axonometric, triangular, hexagonal
or polar ([the grid types](grids.md)). With snapping on, a moved object goes to the nearest corner or line of this grid;
its height snaps to the move increment.

A **workplane** is the surface the grid lies on: the ground (XZ), the front (XY), the side (YZ) or *Workplane from View*.
Grid and workplane belong to the current view and are not saved with the scene.

## Panels

* **Outliner**: the tree of the scene. Filter by name, double-click or F2 to rename, drag a row onto another to parent it
  (the position stays), and toggle visibility, lock and rendering per object.
* **Properties**: name, transform and visibility of the active object, its shape, light or camera values, modifiers and
  materials.
* **Scene**: the scene shown, environment (color, gradient, sky or an HDRI file: `.hdr` or `.exr`), active camera, tone
  mapping, output size and statistics.
* **Assets**: shapes, lights and cameras to add with a click, and the materials and meshes of the document.

Shapes stay parametric: change the radius or the segments of a torus at any time. Applying a transform or an origin
turns the shape into a plain mesh.

Panels dock like in the other studios. Seven layouts are ready under *Window ▸ Workspace*: Essentials, Modeling,
Shading, Animation, Sculpting, UV and Render. Some prepare for tools that arrive with later tasks.

## Modifiers

A modifier changes the shape without touching the mesh. Add one under *Properties ▸ Modifiers*; the stack runs from top
to bottom, and each entry can be turned off, moved or removed. There are fourteen: subdivision surface, mirror, array,
solidify, bevel, displace, weld, triangulate, smooth, wireframe, decimate, remesh, boolean and scatter. They run in the
background, so the viewport keeps the previous shape until the new one is ready.

Subdivision and similar modifiers have one level for the viewport and one for renders and exports. An object used by
another one's modifier (a cutter, a mirror object, a scattered object) takes part with its own shape, *without* its own
modifiers.

## Import and export

*File ▸ Import into World…*, or drop files on the viewport: GLB, glTF (with its `.bin` and images), OBJ (with `.mtl` and
images), STL and PLY. With the studio on, *File ▸ Open* accepts these types too. *File ▸ Export* writes GLB, glTF, OBJ,
STL or PLY with modifiers applied. A message lists what a format cannot hold, for example an area light in glTF.

## Accessibility

* Every tool is a command: find it in the command palette or the menus, without a pointer.
* The viewport is one tab stop with a description of the scene; selection, transforms with their values and deletions are
  announced to screen readers.
* The outliner is a tree grid: arrow keys move, Left and Right close and open, Shift extends, Enter selects, F2 renames,
  Delete deletes.
* Transform handles carry the letters X, Y and Z, so the axes do not depend on color. Moving the view is not animated
  when the system asks for reduced motion.

## Limits of the preview

* No mesh editing (vertices, edges, faces) yet; Enter says so. No material graph, animation, sculpting or UV editor, and
  no image render command yet. 3D text, shapes from paths and particles are kept in files, but not shown.
* Selection is by click and box; lasso and circle are missing. Snapping knows the grid and increments, not vertices, edges
  or faces of other objects.
* The studio needs WebGPU or WebGL 2. Without them it shows a simple software preview and the outliner, and the scene is
  read-only. *Settings ▸ Labs ▸ Renderer* can force WebGL 2.
* Without the Labs switch a World file shows a note instead of the scene, and its content is kept.
