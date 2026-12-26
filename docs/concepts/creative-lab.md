# Concept: creative lab

Status: **proposal, nothing built**, written on 2026-12-26 against `main` at 1.4.0-beta.3. It builds on the smart layer
concept (`smart-layer.md`, branch `docs/smart-and-vibe`; S1 to S15 are its packages), [world-studio.md](world-studio.md)
and [clean-room.md](../clean-room.md).

## The idea

**A look is a small file that says how a picture is calculated: inputs, a few sliders, some passes, optional time.** It
stays editable and works the same way in every studio. It uses the node language that World materials already have, so it
contains no code, and people, extensions and the assistant all make looks the same way.

| Today | Consequence |
| --- | --- |
| World's material graph defines each node **once** and runs on the processor (`engine/world/material/cpu.js`) and, through three.js, on the graphics chip. It has noise, ramps, closed time loops and pinned sliders | This is the look language. It needs a third output, plain WebGL 2 shader text, because Pixel must not load three.js (1.4 MB) |
| The shared effect registry of S1 (`engine/effects/`) does **not exist yet**. The repairs (S0) are in `main`; `feat/effect-core` adds only a speed script. Pixel (42 effects) and Scene still have separate lists | S1 first, or C1 below builds its registry part; never both. Looks are entries in **that** registry |
| One gradient model with steps, repeat, OKLab and meshes | Thermal needs **no new gradient type** |
| Proto shows only what CSS can do; mesh gradients are the exception, as a picture | A look in Proto is a fill: a picture, or a small player on export |
| Brushes: one round tip in Pixel, none in Vector, pen and highlighter on the Whiteboard | One brush format for three studios |

Measured with Node on one laptop, 1440 × 900 pixels: a color map through the node language 120 ms, with one noise 1.3 s.
Plain loops: error diffusion 33 ms, 1000 steps of reaction-diffusion at 360 × 225 0.6 s. So sliders need the graphics
chip; the processor is for the command line, tests and a smaller fallback picture.

## One look

```jsonc
{ "look": 1, "id": "thermal", "name": "Thermal", "for": ["picture", "shape", "text"],
  "controls": [ { "id": "heat", "label": "Heat", "min": 0, "max": 1, "value": 0.6 },
                { "id": "ramp", "label": "Colors", "type": "gradient", "value": "ramp:ember" } ],
  "passes": [
    { "id": "d", "op": "distance", "of": "source", "max": 80 },
    { "id": "soft", "op": "blur", "of": "d", "radius": "{heat * 60}" },
    { "id": "out", "graph": { "nodes": {}, "links": [] } } ],       // World's node language, reads d and soft
  "time": { "loop": 6 }, "seed": 7, "still": 0.35 }                 // "still": the moment shown without a timeline
```

| Pass | What it does | Runs on |
| --- | --- | --- |
| **graph** | Color of each pixel from nodes; reads the source, what lies behind, or earlier passes | Chip, processor |
| **op** | Blur, distance to the outline, pixel sort, error diffusion: our own fixed functions | The better of both |
| **steps** | A graph that reads its own last result, a fixed number of times | Chip, processor at low size |
| **marks** | Places shapes on a grid, along a path or per letter; size, turn, color from a graph | Processor; gives **real paths** |

* **Studios.** Pixel and Vector: an effect on a layer, or an adjustment layer. Proto: a fill. Scene: an effect with
  keyframes, its clock is the clip. World: *graph* passes become a material, all others a texture.
* **Files.** The document stores the look itself plus the last picture (the rule of the smart layer), so older versions
  still show it. PNG and video always work. SVG and PDF stay vector for *marks* and plain ramps; the rest becomes a
  picture and the export says so. Web export: a still and a small player that respects reduced motion.
* **Extensions** contribute looks as data (`contributes.looks`), without a permission. `ofini look apply thermal
  photo.jpg --set heat=0.8` uses the same engine. A recipe (S10) chains effects; a look *is* one effect, so a recipe may
  contain looks, with the same controls and arithmetic.
* **Assistant:** `look.list`, `look.make`, `look.set`, `look.apply`. It writes the file above, a checker answers with exact
  errors, a small preview goes back to the model, the person gets the sliders.
* **Strangers' looks: our own description, not the extension sandbox.** The sandbox answers by messages, so it cannot
  work inside drawing, video export or the command line, and it does not protect the graphics chip. A look has no shader
  text, addresses or scripts. The checker allows known nodes only, at most 128 nodes, 8 passes, 32 reads per pixel, 2000
  steps, and estimates the cost before the first run. Large pictures run in tiles. If the chip is lost, the look is
  switched off and its last picture stays.

## Looks

Sorted by expected use (our judgment, no usage data). Size after C1: S up to a day, M a few days, L one to two weeks.
P Pixel, V Vector, R Proto, S Scene, W World. Names are our own working titles.

| # | Look | Technique | Where | Size |
| --- | --- | --- | --- | --- |
| 1 | Thermal | Brightness, or distance to the outline plus noise, through a heat ramp | PVRSW | S |
| 2 | Liquid glass | What lies behind is bent by the distance to the edge, then blur, color fringe, edge light | PVRSW | M |
| 3 | Film grain | Grain by brightness, fixed to the page or moving; optional red glow at highlights | PVRS | S |
| 4 | Soft light | Bright parts blurred at several sizes, added in linear light | PVSW | S |
| 5 | Dissolve type | A noise threshold moves through the letters; the edge glows or scatters | PVRS | M |
| 6 | Frosted glass | Noise shifts what is behind, then blur | PVRSW | S |
| 7 | Flowing gradient | Layers of bent noise through a ramp, closed loop | PVRSW | S |
| 8 | Halftone shapes | *Marks* on a turned grid, own shape possible | PVRS | M |
| 9 | Kinetic type | *Marks* per letter: wave, stretch, stagger, turn | VRS | M |
| 10 | Dither | Ordered patterns, or error diffusion with a small palette | PVRS | S |
| 11 | Material logo | Outline to height, lit: chrome, clay, gold | PVSW | M |
| 12 | Haze and mist | Lifted blacks, wide glow, optional depth | PSW | S |
| 13 | Letters as pixels | Brightness picks a character of any font | PVRS | S |
| 14 | Riso print | Separate inks, small shift, paper grain | PVRS | S |
| 15 | Type on a ribbon | Text along a path that bends and folds | VS | M |
| 16 | Light leaks and rays | Radial blur from a point, warm noise | PS | S |
| 17 | Cross stitch | Thread palette, two strokes per cell as *marks* | PVR | S |
| 18 | Knit | V-shaped stitches as *marks*, shading, ribs | PVSW | M |
| 19 | Hole punch | *Marks* cut from the layer; what lies below shows | PVRS | S |
| 20 | Pixel sort | Sorted runs between two thresholds | PS | S |
| 21 | Reaction-diffusion | Gray-Scott *steps*, can grow inside letters | PVSW | M |
| 22 | Contour lines | Level lines of noise or a picture as paths | PVRW | M |
| 23 | Line engraving | Line width follows brightness | PVR | M |
| 24 | Melting drops | Distance fields that merge smoothly | PVRSW | M |
| 25 | Screen and tape | Lines, dots, color shift, tracking faults | PS | S |
| 26 | Paper cut | Levels of a picture as layers with shadows | PVSW | M |
| 27 | Ink in water | Flow and spread as *steps* | PSW | L |
| 28 | Particle type | Points leave the letters along a flow and return | VSW | L |
| 29 | Badge on a cord | Rope of points with gravity, card in 3D | SW | L |
| 30 | Projection | Picture projected on objects from a lamp | W | M |

* **Thermal** is a map over a value, not a gradient type. Six shared heat ramps join the normal gradient editor, so plain
  thermal gradients work at once in SVG, PDF and CSS; the look calculates the value.
* **Liquid glass** is for artwork, not for the app's own surface. In Pixel and Vector it reads the layers below, as
  adjustment layers do. In Proto, blur and edge light are real CSS; the bending is a picture or needs the player.
* **Grain** exists as *Add Noise* (Pixel) and *Film grain* (Scene); the look replaces both choices with one, old files stay.
* **AI image diffusion** is another topic (PX-8, VI-2 in the gap analysis). A generated picture is simply an input.

## Patterns

A pattern is a **tile that stays editable**: shapes or a look, a layout (grid, brick, half drop, hexagon, mirror), gap,
turn, scale and a seed for variation. *Edit Tile* shows the tile with its neighbors live around it.

* **No seams by construction:** a shape that crosses an edge appears again on the other side, and noise inside a tile has a
  period that fits it. A test compares the edges of every tile.
* **Vector:** a real vector fill, written as an SVG `<pattern>` and a PDF tiling pattern (VE-7 in the gap analysis);
  *Expand* makes shapes. Pixel fills and paints with it, Proto writes a tiled CSS background, World a repeating texture.
* The extension *Pattern Maker* stays and hands over editable tiles instead of finished shapes.

## Brushes

A brush is a file too: tip, spacing, jitter, paper grain, and curves from pressure, tilt and speed to size, flow and
angle. The same points and seed always give the same stroke.

| Brush | Technique | Where |
| --- | --- | --- |
| Ink, brush pen, marker | Outline with changing width; the marker darkens where strokes overlap | Pixel; Vector and Whiteboard as real paths |
| Chalk, pencil | Tip cut by paper grain | Pixel; Vector as a picture in a path; Whiteboard simplified |
| Pattern, stamp | *Marks* along the path | Pixel; Vector and Whiteboard as shapes |
| Bristle, oil | 20 to 80 hairs with own color; oil picks up color | Pixel; bristle also in Vector |
| Watercolor | Dabs, then *steps* spread water; dark edge | Pixel |
| Look brush | Paints any look through a mask | Pixel; Vector as a mask on the object |

## Immersive design

Decided: no new studio. **World** gets spatial scenes and the web page for headsets, **Scene** 360-degree video, **Proto**
spatial screens later. The facts support it; a new studio would need World's objects, timeline and renderer again.

What people see in World, as a layout called *Space* (nothing here is about "XR" or matrices):

| Control | What it does |
| --- | --- |
| **Person** | A 1.70 m figure in the scene; drag its edge to scale everything to a person. Shows sizes in meters |
| **Place in the room** | Drag on floor, wall or in front of the viewer; *Facing me* and *At eye height* as switches |
| **Fly along** | Draw a line in space or choose a Vector path; object, type or camera follows it. Sliders: speed, bank, trail |
| **Draw itself** | SVG or drawn lines as tube, ribbon or light trail that grows and passes by |
| **Viewpoints** | Places to stand; people jump between them. *Look from Here* sets one from the current view |
| **Comfort** | A calm hint if the camera is too fast, turns, or things come too close, with *Fix* |
| **View in Headset** | Publishes the page, shows a code to scan; *Try Here* walks through with mouse and keys |

**What does not work today:**

1. **World has no web page export.** It writes GLB, OBJ, STL, PLY and pictures; the player planned in world-studio.md §13
   is not built. That is the real work; the headset page is that player plus a button.
2. **A headset cannot open a page from the computer over plain `http`**, because WebXR needs a secure page. The way is
   *Publish*, which exists.
3. **AR is not for everyone**, so VR comes first. World cannot read SVG as curves yet, and Scene cannot write 360-degree
   information into MP4.

Facts, checked on 2026-12-26:

* **Headsets:** Quest Browser has [AR with passthrough and planes](https://developers.meta.com/horizon/documentation/web/webxr-mixed-reality/);
  Chrome on Android XR has [AR, hands, anchors and depth](https://developer.android.com/develop/xr/web); Safari on visionOS has
  [`immersive-vr`, drawn with WebGL](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/), for AR only negative user reports.
* **Computers and phones:** Chrome and Edge partial, Firefox and Safari off by default,
  [iPhone none](https://caniuse.com/webxr). WebXR runs on [secure pages only](https://developer.mozilla.org/en-US/docs/Web/API/WebXR_Device_API).
* **WebView2:** Microsoft's [list of differences to Edge](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/browser-features)
  does not mention WebXR. Not tested, and we do not rely on it.
* **three.js:** our r187 contains the XR manager. XR on WebGPU is [new](https://github.com/mrdoob/three.js/releases) (r185, fixes in
  r186 and r187), so the player starts with WebGL 2.
* **360-degree MP4:** the boxes have an [open description](https://github.com/google/spatial-media/blob/master/docs/spherical-video-v2-rfc.md).

## Packages

Each is one pull request for one agent. C1 and C2 are the first delivery.

| Id | Package | Main files | Needs | Accepted when | Size |
| --- | --- | --- | --- | --- | --- |
| C1 | Look core: format, checker, *graph* and *op*, WebGL text from the node algebra, processor fallback | new `engine/looks/`, `engine/effects/` (S1) | S1, or its registry part agreed here | 20 test pictures equal on both ways within a stated tolerance; hostile files refused; start-up size unchanged | L |
| C2 | Thermal, Soft light, Frosted glass, Dissolve type in Pixel, Vector, Proto; heat ramps; three templates | looks as data, `engine/proto/css.js`, panels, templates | C1 | Same picture in three studios; owner approves the templates | L |
| C3 | Liquid glass and Film grain | looks, `backends/canvas.js`, `engine/proto/css.js` | C1 | Moving what lies behind changes the glass; grain equal at every zoom | M |
| C4 | Look browser with live previews, *Save as Look*, `contributes.looks`, `ofini look`, assistant tools | `ui/`, `extensions/`, `cli/`, `capabilities/` | C2, S2 | Three clicks to a look; 16 of 20 test sentences usable | L |
| C5 | *Marks*: looks 8, 13, 17, 19, 23 as paths | `engine/looks/marks.js` | C1 | SVG has shapes, no picture; 20,000 marks stay fluent | L |
| C6 | Patterns | new `engine/pattern/`, `backends/{svg,pdf}.js`, panels | C5 | No seam in any layout; SVG and PDF stay vector | L |
| C7 | Letters: 9, 15 | `engine/looks/letters.js`, layout engine | C5 | Text stays editable while it moves | L |
| C8 | *Steps*: 10 (error diffusion), 21, 27 | `engine/looks/steps.js` | C1 | Same seed, same picture on one computer; can be stopped | L |
| C9 | Looks in Scene; web player for looks | `scene/{effects,gl}.js`, Proto export | C2, S14 | Export equals preview; still with reduced motion | L |
| C10 | Looks as World materials | `world/render/`, `engine/world/material/` | C1 | No baking for *graph* looks | M |
| C11 | Color and light pack: 7, 12, 14, 16, 20, 25 | data, one *op* | C1 | A preview and a test picture each | M |
| C12 | Brush format; ink, marker, chalk, pattern in Pixel | `engine/brushes/`, `engine/brush.js` | none | Stroke repeats exactly; 60 frames per second at 200 px | L |
| C13 | Brushes in Vector and Whiteboard | `engine/vector/`, `office/board/` | C12 | SVG keeps paths; old boards look the same | L |
| C14 | Bristle, oil, watercolor | `engine/brushes/wet.js` | C8, C12 | One undo per stroke; at most 0.5 s wait after it | L |
| C15 | World web player, then VR and *View in Headset* | new `engine/world/player/`, publish | none | Works with a simulated headset in tests; one real headset tried by a person | L |
| C16 | **Space tools**: the controls above, SVG as lines in space | `world/`, `engine/world/` | none; *View in Headset* C15 | A person without 3D knowledge lets a logo fly along a drawn line within five minutes | L |
| C17 | 360-degree video | `world/render/`, `scene/mux.js`, viewer | none | Two players recognize a 4K file as 360 degrees | M |

The other looks follow in packs of three to five, chosen by what people use.

## Open code

Licenses read in the repositories on 2026-12-26. We write it ourselves by default; C1 needs none of this.

* **May be used:** [webgl-noise](https://github.com/stegu/webgl-noise), [spectral.js](https://github.com/rvanwijnen/spectral.js)
  (pigment mixing), [perfect-freehand](https://github.com/steveruizok/perfect-freehand),
  [WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) and Meta's
  [headset simulator](https://github.com/meta-quest/immersive-web-emulation-runtime) for tests (MIT);
  [paper-design/shaders](https://github.com/paper-design/shaders) (Apache-2.0).
* **Not used:** [LYGIA](https://github.com/patriciogonzalezvivo/lygia) (Prosperity),
  [Mixbox](https://github.com/scrtwpns/mixbox) and
  [reaction-diffusion-playground](https://github.com/jasonwebb/reaction-diffusion-playground) (non-commercial),
  [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib, not on our list).
* [Brik](https://brik.space/gallery) (by Wix, all rights reserved) shows that small tools with few sliders are wanted. We
  take the kind of tool, never a single tool, its name, pictures or presets. The same holds for others' brush presets.

## Not verified

* The WebGL output of the node language is a design, not a test. Graphics chips differ slightly; *steps* can drift apart
  visibly, so an export must use the same way as the preview.
* No headset was available. The Apple AR statement rests on forum posts found by search, not on an Apple document.
* Speed on the graphics chip is not measured. Order and sizes in the tables are estimates.
