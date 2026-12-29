# World Studio (Labs)

3D scenes in OpenFini: add shapes, place and light them, assign materials, look at the result and exchange it as GLB,
glTF, OBJ, STL or PLY. The studio is a **preview** of version 1.4.0 and grows with every task of the plan; the decision
is in [ADR 0035](adr/0035-world-studio.md), the full plan and the document model in the
[concept](concepts/world-studio.md). This page is the user guide.

Turn it on with *Settings ▸ Labs ▸ World Studio*. It then appears in the *More* menu of the studio switcher and in
*File ▸ New*. Everything runs on your device. Scenes are saved as `.ofini` files
([format](file-format.md#world-scenes)); units are meters and +Y is up.

## Start

The start screen offers four ways in:

* **Studio scene**: ground, camera, three lights, an environment and a rounded box.
* **Aurora Isle**: a small island at dusk with a village, a lighthouse, moving water, northern lights and a camera flight
  (24 seconds, seamless). Press Play, look through its four cameras in the Outliner, and take apart what you like: it is made
  only of meshes, materials and keys you can edit.
* **Empty scene**: a camera and a light.
* **Open a 3D model**: a GLB, glTF, OBJ, STL or PLY file as a new scene.

A finished scene, one with objects, light and a camera, opens in *Camera view* with *Rendered* shading. What you choose after
that stays for the session.

## The viewport

| Action | Mouse | Keys |
| --- | --- | --- |
| Orbit | middle-drag, or Alt+drag | arrow keys, numpad 2 4 6 8 |
| Pan | Shift + middle-drag | Shift + arrow keys |
| Zoom | wheel, pinch | `+` and `−` |
| Frame everything / the selection | — | Home / numpad `.` |
| Front, right, top (Ctrl: back, left, bottom) | — | numpad 1, 3, 7 |
| Opposite side, orthographic, through the camera | — | numpad 9, 5, 0 |
| Align the active camera to the view (adds one if there is none) | — | Ctrl+Alt+numpad 0 |
| Look through the selected camera | — | Ctrl+numpad 0 |
| Local view: only the selection | — | `/` |
| Four views | — | Ctrl+Alt+Q |
| Fly | — | Shift+`` ` `` , then W A S D, Q E and the pointer; the wheel changes the speed, Enter keeps, Escape cancels |

Without a numpad use the *Views* button of the toolbar, the *View* menu or the command palette; all list every view. The
**axes in the corner** show how the view is turned: click an end to look along that axis, drag to orbit.

**Four views** show top, front and right beside the free view. The fixed views pan and zoom together; keys and tools
work in the view under the pointer. **Local view** hides everything but the selected objects. Both show a button at the
bottom left that leads back.

**Shading**: *Wireframe* and *Solid* use a neutral light that follows the view, *Material Preview* shows materials in
the scene's environment, *Rendered* uses the scene's own lights and shadows. *X-Ray* (Alt+Z) looks through surfaces.

**Overlays** (toolbar, or *View ▸ Overlays*): the grid; *Statistics* (objects, vertices, faces and triangles, in edit mode
selected and total); *Face Orientation* (front faces blue, back faces red); and for edit mode *Face Normals* and *Seams,
Sharp Edges and Creases*.

## Selecting and transforming

Click an object to select it; Shift adds, Ctrl removes, dragging over empty space draws a selection region: a box, a lasso
or a circle that paints the selection (toolbar; with the Blender-like keys B, C, and W for the next shape). Tab and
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

## Edit mode

Edit mode works on the vertices, edges and faces of one mesh. Select the object, then press *Edit mesh* in the toolbar or
Enter. With the Blender-like keys Tab does the same after a click in the viewport (people who came with the keyboard keep
Tab for stepping through objects). *Done*, Enter or Tab leads back. The toolbar and the menus change with the mode.

| Selecting | Mouse | Keys |
| --- | --- | --- |
| Vertices, edges, faces | toolbar | 1, 2, 3 |
| One element; add; remove | click; Shift+click; Ctrl+click | Page Down / Page Up; with Shift to add |
| Region | drag (box, lasso or circle) | — |
| Edge loop (in face mode a strip of faces) | Alt+click, or double-click an edge | *Select* menu |
| Edge ring | Ctrl+Alt+click | *Select* menu |
| Connected part | double-click a vertex or face | L under the pointer, Ctrl+L from the selection |
| Grow, shrink | — | Ctrl+`+`, Ctrl+`−` |
| All, none, invert | click beside the mesh for none | as for objects; Escape for none |

You select what you see. To select through the surface, turn on X-Ray or wireframe shading. *Select ▸ Select by Trait*
finds open, sharp and non-manifold edges, faces with the same material or direction, and random or every second element.

With the Simple keys a second Escape leaves edit mode. Selections are not undo steps.

### Changing the mesh

Move, rotate and scale work on the selected elements with the same keys, handles, axes and typed numbers as on objects;
with the Move tool you can also drag an element directly. In edit mode there is a third orientation, *Normal* (the
direction the selection faces), and the pivot *Active element*.

| Tool | Blender-like | Simple |
| --- | --- | --- |
| Extrude (faces along their normal, edges and vertices freely) | E; Alt+E for more | Ctrl+E |
| Inset faces (Ctrl: depth, I: each face on its own) | I | I |
| Bevel edges or vertices | Ctrl+B; Ctrl+Shift+B vertices | B |
| Loop cut, then slide | Ctrl+R | C |
| Knife | K | K |
| Slide edges | G G | menu |
| Fill (a closed gap, or two open edge chains) | F | Shift+F |
| Merge | M (menu) | M (at the center) |
| Delete / dissolve | X or Delete (menu) / Ctrl+X | Delete / X |
| Duplicate | Shift+D | Ctrl+D |
| Rip, split, separate into objects | V, Y, P | menu |
| Recalculate normals | Shift+N | Shift+N |
| Proportional editing / its falloff | O / Shift+O | O / Shift+O |

The *Mesh* menu has every tool, also subdivide, smooth, bridge, grid fill, poke, triangles and quads, seams, sharp edges
and creases, mirror, symmetrize, bisect, spin, screw, solidify and convex hull. The toolbar shows the usual ones for
vertices, edges or faces, with the others in the menu beside them. *Object ▸ Join* (Ctrl+J) makes one mesh of the
selected objects.

A tool with a preview follows the pointer: move, or type a number; the line at the bottom names the keys. The wheel or
Page Up / Page Down changes the second value (the segments of a bevel, the number of cuts). A click or Enter keeps the
result as **one** undo step, Escape or a right click brings the mesh back.

**Adjust last step** opens in the corner after a tool with options (F9 puts the focus there). Change a value and the
tool runs again, still as one undo step. The panel closes with the next change.

**Knife**: click along edges and corners, then Enter or right click. A face is cut where the line crosses it completely.
It cuts what you see; with X-Ray everything under the line.

**Proportional editing** lets the surroundings follow, less with the distance. A circle shows the radius; the wheel
changes it while you move. *Connected Only* leaves other parts of the mesh in place.

The first change turns a shape such as a box into a free mesh, and a notice says so. Objects that share a mesh change
together.

## Grid and workplanes

*View ▸ Grid* chooses the ground pattern: square, rectangular, isometric, dimetric, axonometric, triangular, hexagonal
or polar ([the grid types](grids.md)). With snapping on, a moved object goes to the nearest corner or line of this grid;
its height snaps to the move increment.

*View ▸ Snapping* (or the arrow beside the magnet) adds **vertices, edges and faces** of the meshes on screen as targets,
for objects and in edit mode. The corner you start the move at lands on the target; start elsewhere and the pivot does.
A mark shows what was found: a square for a corner, a triangle for the middle of an edge, a circle for an edge or face.

A **workplane** is the surface the grid lies on: the ground (XZ), the front (XY), the side (YZ) or *Workplane from View*;
in edit mode *Mesh ▸ Workplane on Selection* puts it on a face.
Grid and workplane belong to the current view and are not saved with the scene.

## Panels

* **Outliner**: the tree of the scene. Filter by name, double-click or F2 to rename, drag a row onto another to parent it
  (the position stays), and toggle visibility, lock and rendering per object.
* **Properties**: name, transform and visibility of the active object, its shape, light or camera values, modifiers and
  materials.
* **Scene**: the scene shown, environment (color, gradient, sky or an HDRI file: `.hdr` or `.exr`), active camera, tone
  mapping, output size and statistics.
* **Assets**: shapes, lights and cameras to add with a click, and the starter materials.

Shapes stay parametric: change the radius or the segments of a torus at any time. Applying a transform or an origin
turns the shape into a plain mesh.

Panels dock like in the other studios. Seven layouts are ready under *Window ▸ Workspace*: Essentials, Modeling,
Shading, Animation, Sculpting, UV and Render. Some prepare for tools that arrive with later tasks.

## Materials

Select an object and open *Properties ▸ Material* (also *Object ▸ Material…* and the context menu).

* **Starter materials**: 72 ready ones in groups: basic, metal, glass, wood, stone, ground and water, built, fabric and
  leather, special, moving. Search by name or by a word such as *floor* or *winter*. Click one to give it to the selection, or
  drag it from here or from *Assets* onto an object. They are calculated patterns, so they stay sharp at any distance and
  need no image files. Most are measured in meters and fit objects of about one meter; tiles, bricks, parquet and mosaic
  follow the UV map.
* **Surface**: base color, metallic, roughness, relief, opacity, glass and glow, with a preview ball and the viewport
  following every slider. Letting go is one undo step. *More* has coat, sheen, refraction and transparency options.
* **Images**: drop an image onto a value, or click the button at its end to choose a file or a texture of the document.
  *Image repeats* sets how often the images of a material repeat.
* **Pattern**: the controls a starter material offers, for example the colors and the number of tiles, or the gradient
  of the wood.

An object can have several materials. In [edit mode](#edit-mode) select faces, then click a starter material, *New for the
faces* or *Assign to faces*. The panel follows the material of the active face. If several objects share a material, the
panel says so, and *Make its own copy* separates one.

A material can also shape an object: the *Displace* modifier reads its height under *Height from*, and *Scatter* its
density.

If a material contains something this version or this device cannot show, the panel says what and where, and the rest of
the material still shows.

### Moving materials

*Water* and *Lava* have a **Movement** slider from 0 (still) to 1. The group *Moving* has starters that move from the
start: moving water, flowing lava, clouds, fire, waving cloth, ripples, northern lights and plasma.

* They follow the [timeline](#animation), so scrubbing, playing and stills show the same moment. The movement always closes: at the
  end of the timeline a material looks as it did at its start, and the animation repeats without a jump.
* Clicking one in an unanimated scene plays it once it is there, except when your system asks for reduced motion. The button beside *Movement* and
  Space play and pause.
* For a real flag give a finely divided *Grid* the material *Waving cloth* and a *Displace* modifier that reads it under *Height from*.
* In the node editor the **Time** node does this. *Drift* goes once around a circle and suits noise (connect it to the *Location* of a *Mapping*
  node), *Turns* counts whole turns for waves, *Seconds* runs on. For something that flows in one direction, calculate it once with
  *Seconds* and once with *One loop earlier* and mix both by *Progress of the loop*. *Length* 0 takes the length of the timeline.
* Images cannot move: baking and exports to glTF and OBJ write one moment and say so.

### Editing as nodes

*Edit as nodes* in the panel (also *Object ▸ Edit Material as Nodes*) opens the same material as a graph below the
viewport. Nothing is converted: the sliders of the panel and the nodes change the same values, so you can go back and
forth.

* **Add**: *Add node*, Shift+A or Space, then type. Dragging a link into the empty area offers only nodes that fit, and
  dropping a node on a link inserts it.
* **Connect**: drag from an output to an input. Click a socket for a menu to connect, disconnect or offer the input in
  the simple panel. Ctrl and a drag with the right button cuts links.
* **Order**: drag nodes, select with a box, *Arrange* lays the graph out, a frame groups nodes under a name.
* **Values**: drag a number sideways, or click and type. Every texture node shows its own picture.

There are noise, Voronoi, wave, wood, marble, brick, checker, gradient and mesh gradient textures, color ramps (with the
gradient editor of the other studios), mixing, levels, math, mapping, bump and normal maps. A link that would make a
circle is refused with a reason.

### Baking to images

*Bake…* in the node editor, or *Object ▸ Bake Material…*, turns a material into images for games, other programs or
painting:

* *Repeating tile* makes a square that fits together on all sides; the preview shows it three by three. *Soften the
  border* blends the edges of patterns that do not repeat by themselves. *For this object* uses the UV map of the object
  and needs one without overlaps.
* Choose the size (512 to 4096 pixels) and the images: base color, roughness, metallic, normal, emission and height.
* *Bake to a material* makes a second material with the images and gives it to the objects; the one with the nodes
  stays. *Save images…* writes PNG files, several of them as a ZIP.

Nodes that depend on the camera, such as Fresnel, are baked as seen straight on. A tile of 1024 pixels takes a few
seconds, 4096 pixels up to a minute.

### Painting on a texture

Click the image of a value, or open the menu of an image node, and choose *Edit in Pixel Studio*. *File ▸ Save* there
writes the image back into the scene as one undo step.

## Modifiers

A modifier changes the shape without touching the mesh. Add one under *Properties ▸ Modifiers*; the stack runs from top
to bottom, and each entry can be turned off, moved or removed. There are fourteen: subdivision surface, mirror, array,
solidify, bevel, displace, weld, triangulate, smooth, wireframe, decimate, remesh, boolean and scatter. They run in the
background, so the viewport keeps the previous shape until the new one is ready.

Subdivision and similar modifiers have one level for the viewport and one for renders and exports. An object used by
another one's modifier (a cutter, a mirror object, a scattered object) takes part with its own shape, *without* its own
modifiers.

## Animation

Move the playhead, press **I**, move the playhead again, change something. That is the whole workflow: once a property has
a key, every change to it writes the key at the playhead.

| Set keys | How |
| --- | --- |
| One property | the **diamond** beside it in Properties or Scene: hollow = no key here, filled = a key at the playhead; click again to remove it |
| Location, rotation and scale of the selection | **I**, or *Set key* in the timeline |
| Everything you change | **Auto-key** in the timeline, a switch that stays red while it is on |

Keys work for location, rotation, scale and visibility of every object, for light and camera values, for continuous amounts of
modifiers (a bevel's width, not the number of copies), for the numbers and colors of materials (also inside the node graph, beside the controls of a starter), and for the environment.

The **timeline** below the viewport appears with the first key, with a moving material, with Auto-key or in the *Animation* workspace, and can be
opened and closed at any time (*View ▸ Timeline*). It lists the animated objects; selected objects open their
properties. Drag keys to move them, drag a frame to select several, right-click for more.

| Key | Timeline and viewport |
| --- | --- |
| Space | Play or pause |
| I | Set keys for location, rotation and scale |
| Shift+J / Shift+K | Previous / next key |

| Key | Only in the timeline |
| --- | --- |
| Left / Right, with Shift | One frame / ten frames |
| Home / End | Start / end |
| Alt+Left / Alt+Right | Move the selected keys by a frame |
| Ctrl+C, Ctrl+V, Ctrl+A, Delete | Copy, paste at the playhead, select all, delete |
| F9 | Easy ease |
| U | Show or hide the property rows |
| M | Marker |

New keys ease in and out. Select keys to change that with the *Easing* menu; the curve button opens the **graph editor**,
the same one as in the [Scene Studio](scene-studio.md#graph-editor), for speed and influence. Start, end, frame rate and
loop are in *Scene ▸ Animation*. Nothing plays by itself.

**Ready-made motion** is in the *Animate* menu, also in the timeline:

* *Turntable* turns the selection once over the range, as a seamless loop.
* *Orbit Camera* and *Dolly Camera* move the active camera around or toward the selection.
* *Follow Path* moves an object or camera along a path. Without a path you get a circle to edit; it shows as a dashed line
  and does not render. *Position on the path* is an ordinary property with keys.
* *Look at Active Object* keeps the other selected objects or cameras turned to the active one.
* *Cut to Camera* switches to a camera at the playhead. Cuts are markers: drag them to change the time. The camera view
  follows the cuts.

While a path or a target decides the position or rotation of an object, moving it by hand has no effect; change it under
*Properties ▸ Object ▸ Relations*.

All of this also works [from the command line](cli.md#world-scenes): `ofini world apply` sets keys, camera moves and cuts.

**glTF** holds location, rotation and scale. Imported animations become ordinary keys, several clips one after another with
a marker each. Exports write one animation for the whole range, or one per marker when there are markers; motion along a path and look-at are written as a key per
frame. Animated lights, camera values, materials, modifiers and camera cuts have no place in glTF: the export message names
each one that was left out. Animated skins and morph targets are not supported yet.

## The assistant

Say what you want in [Vibe](vibe-studio.md#world-studio-tools): “Build me a small island with a lighthouse”. The scene grows
step by step in front of you, and each step is one *Undo*. The assistant

* reads the scene, makes objects in real sizes and puts them on the ground or on each other;
* generates terrain, rocks, trees, bushes and clouds, and spreads, aligns, mirrors and stacks objects;
* edits meshes: extrude, inset, bevel, cut, join and more;
* finds and changes materials, sets a complete light (day, golden hour, night, studio, product and others), places cameras
  that fit the subject, and makes things move;
* looks at rendered pictures and checks for floating or hidden objects before it says that it is done;
* sends the animation to the Scene Studio as a linked clip, and exports files after asking you.

The view switches from gray shapes to materials and light when there is something to see. If you choose another shading, it
stays. The same functions work without a window: `ofini world object-create` and others ([command line](cli.md#world-scenes)).

## Render and send

**Send to Scene** in the toolbar puts the scene on the timeline of a film in the [Scene Studio](scene-studio.md#3d-scenes):
the film used last, at its playhead, or a new one in the size and frame rate of the scene. The clip is linked. Send
again after a change and the film gets the new version. The menu beside the button has the rest:

| Item | What it does |
| --- | --- |
| **Render Animation…** | A video (MP4, WebM), GIF or PNG sequence: size (as in the scene, 16:9, 1:1, 9:16 or your own), frame rate, range, quality and camera. |
| **Render Picture…** | A PNG of one moment. *Open in Pixel* makes a Pixel document instead, on request with depth, normals and objects as hidden layers. |
| **Send to a New Film**, **Send an Unlinked Copy to Scene** | Variants of the button. |
| **Picture of This Moment to Pixel** | The picture at the playhead as a Pixel document. |

Every frame is drawn at its exact time, however long it takes, with the modifiers in their final level. A card shows the
progress with *Cancel*, and you can keep working: the render uses the scene as it was when you started it. When it is
done, *Save…* asks for the file. Videos and GIFs have no transparency; for that choose PNG images, or send the scene to a
film. *Quality* sets how many samples are averaged per frame: more make edges and soft shadows smoother.

### When something goes wrong

A graphics card can stop, run out of memory or refuse a scene. The scene itself is never touched by that: it stays open,
can be edited in the panels and saved. The studio first helps itself, then asks.

| What happens | What the studio does by itself | What you see if that is not enough |
| --- | --- | --- |
| The 3D view does not start or stops | starts it again, then with WebGL 2 | a card in the view with *Try again* |
| The view runs out of graphics memory, or stops twice within a minute | draws the view less sharp | a short note; renders keep their full quality |
| The graphics card stops during a render | draws the frame again with a new start | the card says how many frames are finished; *Continue* goes on from there |
| A picture is too large for the graphics memory | draws it in 4, then 16 parts, then with WebGL 2 | the card, with *Try again* or *Continue* |
| This device cannot write the video format | nothing | a button for a format that works here: WebM or PNG pictures |
| Writing the video stops | goes on from the last complete part, twice at most | the card, with *Continue* |
| The disk is full or saving fails | keeps the finished file | *Save…* again, in another place |

A render keeps its size and number of samples in all of this. A picture drawn in parts can differ from one drawn at once
by rounding in a few pixels at edges. Finished frames are kept until you discard the card, close the export dialog or
close OpenFini.

**Frames with WebGL 2 are checked.** Some graphics drivers leave holes in a frame, mostly right after a camera cut. On
the ones known for it, OpenFini clears the picture in a way that avoids the fault. On all others a few frames are drawn a
second time and compared, for at most 3 % more work. If they differ, the rest is drawn the safe way, and a note asks you to
look at the first frames.

## Import and export

*File ▸ Import into World…*, or drop files on the viewport: GLB, glTF (with its `.bin` and images), OBJ (with `.mtl` and
images), STL and PLY. With the studio on, *File ▸ Open* accepts these types too. *File ▸ Export* asks for the format, the file name and what belongs in the file, then writes GLB, glTF, OBJ,
STL or PLY with modifiers applied. *Picture…* and *Film…* in the same window lead to rendering. Materials made of nodes are baked into images of 1024 pixels for glTF and OBJ. A message lists what a format cannot hold, for example an area light in glTF.

## Accessibility

* Every tool is a command: find it in the command palette or the menus, without a pointer.
* The viewport is one tab stop with a description of the scene; selection, transforms with their values and deletions are
  announced to screen readers.
* The outliner is a tree grid: arrow keys move, Left and Right close and open, Shift extends, Enter selects, F2 renames,
  Delete deletes.
* In edit mode Page Down and Page Up step through the elements and read their position; selected vertices are larger and
  selected edges thicker, so the selection does not depend on color.
* In the timeline the rows are one slider: arrow keys move the playhead, which reads its frame; keys set or removed are
  announced. Nothing plays by itself when a file opens. An animation plays when you press Play; choosing a moving starter material
  also plays it, unless the system asks for reduced motion.
* The node editor works without a pointer: arrow keys go from node to node, Enter goes into a node and Escape back out,
  Enter on a socket opens its connection menu, Alt and the arrow keys move, Space adds, M mutes, H collapses, F2 renames,
  Delete deletes, Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+D copy, cut, paste and duplicate, Home shows everything.
* Transform handles carry the letters X, Y and Z, so the axes do not depend on color. Moving the view is not animated
  when the system asks for reduced motion.

## Limits of the preview

* A mesh has no loose edges: *Fill* closes gaps between existing edges but makes no face from single vertices. The knife
  needs lines that cross faces completely. On a mesh of 100,000 triangles tools follow the pointer smoothly, but starting
  or finishing one takes a few tenths of a second.
* A material reads at most ten different images at once. Images over 4096 pixels are shown smaller.
* The exposure and post-processing have no keys, and paths come from the *Follow Path* circle or from files, not from the
  Vector Studio yet. Applying a transform and *Set Origin* skip animated objects.
* A film clip or render has no ambient occlusion, bloom or other post-processing yet, and there is no shadow catcher.
* No sculpting or UV editor. 3D text, shapes from paths and particles are kept in files, but not shown.
* The studio needs WebGPU or WebGL 2. Without them it shows a simple software preview and the outliner, and the scene is
  read-only. *Settings ▸ Labs ▸ Renderer* can force WebGL 2.
* If the graphics driver does not answer, it can take up to 30 seconds until the viewport says so, because WebGL 2 is
  tried first ([When something goes wrong](#when-something-goes-wrong)).
* Without the Labs switch a World file shows a card with the button *Turn on World Studio*. The file is not changed.
