# Concept: the smart layer

Status: **approved for building** on 2026-12-24, not built yet. Checked against `main` at 1.4.0-beta.2.

The wish: smart objects, smart filters, adjustment layers, real layer functions and smart masks, as people know them
from Photoshop, but in every studio where they help, plus new ideas of our own.

It builds on these pages and does not repeat them: [studio-gap-analysis.md](studio-gap-analysis.md) (PX-1, PX-4, PX-9,
PX-10, VE-2, SC-3, SC-4, X-5), [ai-native-suite.md](ai-native-suite.md) (IX-1 linked object, LM-6 vision pack),
[optimization-native-engines.md](optimization-native-engines.md) (E0 to E5, speed),
[suite-simplicity.md](https://github.com/philppplik/open-fini/pull/251) (selection bar, layouts; in review).

## Contents

1. [Short version](#short-version)
2. [What exists](#what-exists)
3. [One model](#one-model)
4. [Smart objects](#smart-objects)
5. [Effects](#effects)
6. [Masks](#masks)
7. [Layer functions](#layer-functions)
8. [How each studio computes it](#how-each-studio-computes-it)
9. [Files and other programs](#files-and-other-programs)
10. [Own inventions](#own-inventions)
11. [Interface](#interface)
12. [Assistant, MCP and command line](#assistant-mcp-and-command-line)
13. [Packages](#packages)
14. [Owner decisions](#owner-decisions)
15. [Not verified](#not-verified)
16. [Sources](#sources)

## Short version

* **"Smart" means one thing here: keep the rule, show the result.** A smart object keeps its original, an effect its
  sliders, a mask the question it answers ("the subject"). The picture on screen is only the last answer.
* **The file already has room for it.** The old field keeps holding the last result, a new field next to it holds the
  rule. OpenFini versions that do not know the rule still show the right picture.
* **One list of effects instead of four.** Pixel, layer styles, Scene and Proto have separate lists today, with
  different names and values for the same thing.
* **Most smart masks need no AI model:** brightness, color, gradient, shape, another layer. Subject, hair and depth need
  an optional download; models with clear licenses exist. For sky there is no clean model yet, so it starts classical.
* **Repair first:** an adjustment for one layer only crashes, and a single adjustment turns a whole page into a picture
  in PDF and SVG.
* **Our own ideas:** rules that watch the design, recipes with sliders, variants that stay in step, and *named things*:
  select a person once and use that knowledge in every studio.

## What exists

| Part | Today | Gap |
| --- | --- | --- |
| Adjustments and live filters | 42 effects in Pixel: 18 adjustments, 22 filters, 2 develop. They are layers (`adjust`), work on what lies below, can have a mask | *Apply to the selected layer only* crashes (S0-1 below) |
| Layer styles | `fx`: shadow, inner shadow, two glows, outline, color overlay, blur; shared by Vector, Pixel, Layout | No order, no mask or blend mode per effect; adjustments are not in this list |
| Scene effects | 15 for pictures, 5 for sound, all animatable, on the graphics chip | Own ids and scales: blur, posterize and vignette exist twice in the suite |
| Proto effects | Shadow, layer blur, background blur, as CSS | Third list |
| Masks | One per layer: a painted layer, or built from a selection. Scene: one rectangle or ellipse | No rule, no combination, no link switch, no clipping |
| Smart objects | None. PSD smart objects open as pictures, and the report says so | PX-1 |
| Components | Proto: variants, properties, overrides. Vector and Layout: none; master items in Layout keep "own" fields | VE-2, X-5 |
| Linked files | Scene media: path, size, fingerprint, relink. Slides: ranges of a sheet. World: texture round trip | Three systems; IX-1 plans one |
| Select Subject | Compares with the colors at the border | Good on plain ground, fails on busy ground |
| Layers panel | Blend mode, opacity, eye, lock, thumbnails, drag | No search, no filter, no colors, no isolate |

Measured in headless Chromium on a busy laptop (rough values, the order matters, not the digit):

| Measurement | Result |
| --- | --- |
| *Hue / Saturation* on 1440 × 900 pixels | about 285 ms, on the main thread |
| Page at 2400 × 1600 with 0, 1, 2, 3, 4 such layers | 108, 288, 433, 600, 774 ms: every layer is computed again each time |
| Slowest filters at 1440 × 900, default values | Tilt-shift 2.8 s, zoom blur 1.1 s, Gaussian blur 0.56 s |
| *Select Subject*, overlap with the true shape (1 is perfect) | Plain ground 0.98, gradient 0.99, busy ground **0.19** |
| Same page at 50 % and 200 % zoom with a filter | *Halftone* and *Add Noise* clearly differ; the others look alike |

## One model

Three additions, one principle: **the old field holds the last result, the new field holds the rule.**

```jsonc
{
  "type": "image", "assetId": "a_preview", "w": 800, "h": 600,   // what every version can show
  "smart": { "link": "l_1", "part": "page:p_2", "over": {} },     // where it comes from

  "fx": [                                                          // one ordered stack, first entry is applied first
    { "type": "adjustment/hsl", "enabled": true, "params": { "hue": 12 }, "opacity": 1, "blend": "normal", "mask": null },
    { "type": "dropShadow", "enabled": true, "blur": 10, "dy": 4 } // as today
  ],

  "mask": { "type": "pixel", "w": 800, "h": 600,                   // last computed mask, as today
    "rule": { "density": 1, "feather": 2, "linked": true, "items": [
      { "src": "subject", "op": "add" },
      { "src": "luma", "op": "intersect", "params": { "from": 0.4, "to": 1, "soft": 0.1 } },
      { "src": "paint", "op": "subtract", "asset": "a_brush" }
    ] } }
}
```

* Today's reader skips effect types it does not know, so the object stays visible without the effect. The writer stamps
  a new format version, so older versions warn before saving, as they already do.
* Layout masters follow the same principle: an item is stored complete, with a list of what is its own.
* Every rule has a **key**: a hash of its parameters and of the revision of what it reads. Same key, no computing.
* Rules can refer to other layers. A cycle is refused when it is made, with the names of the layers involved; a file
  with a cycle shows the stored result and a warning.

## Smart objects

IX-1 plans the linked object between studios. This page gives it three sources and one behavior; it is not a second
system.

| Source | Stored | Example |
| --- | --- | --- |
| **Embedded** | The original inside the file (`embeds/<id>.ofini`, or the picture, SVG, PDF page) | A photo that can be enlarged again after shrinking |
| **Linked** | Path, size, fingerprint and the last picture (as Scene's media) | A logo file used in twenty documents |
| **In this document** | The main object of this file, plus overrides | A symbol, a component, a master item |

What people can do, with the same words everywhere: *Make Smart Object*, *Open the Original*, *Update*, *Replace…*,
*Reset My Changes*, *Unlink*. A small badge shows the state:

| State | Shown | What happens |
| --- | --- | --- |
| Up to date | Quiet badge | — |
| Original changed | Dot | *Update*, or automatically if chosen for this link. Never while someone else edits it |
| Original missing | Warning | The last picture stays, also in export; *Find…* also looks next to the document |
| Newer version of OpenFini | Lock | Shown, not editable |
| Loop | Refused | "Poster contains Logo, and Logo contains Poster" |

* **Overrides** use the model of Proto's components (path of a layer, field, value). It moves to a shared module (X-5):
  Vector symbols and Layout items use it, Proto keeps its variants and slots on top.
* **Unlink** makes ordinary layers and keeps position and effects. Photoshop drops transforms and smart filters in this
  step; we do not.
* **Undo:** updating is one step. **Versions:** a link may be pinned to a version ("keep as it was sent to print").
* **Live collaboration:** the link and the overrides are synchronized; embedded originals travel as files once, in
  pieces, only to people in the room. A linked path stays on the computer that owns it; others see the picture.
* **Safety:** a linked original never runs scripts, and a path from a foreign file is not followed without a question.
* **Limits:** nesting up to 8 levels, one computed picture per size step, at most 256 MB of such pictures in memory.

## Effects

### One registry

`engine/effects/` describes an effect once: id, name, parameters with limits, and how it can be computed.

```js
{ id: "hsl", label: "Hue and Saturation", group: "Color", params: { hue, saturation, lightness },
  scope: "pixel",          // pixel | area (needs neighbors) | shape (needs the outline) | time | sound
  run: { js, glsl, css, svg },   // whatever exists; js is the reference
  sameAs: { scene: "saturation", psd: "hue2" } }
```

* A studio shows an effect only if it can compute it. All ways are tested against the reference on the same pictures,
  with a stated tolerance.
* Old ids stay valid. Scene's scale (1 = unchanged) and Pixel's scale (0 = unchanged) are converted by the registry, so
  stored files do not change.
* Noise and halftone get a size in document units and a fixed seed, so they look the same at every zoom and in export.

### Adjustment layers

They stay layers that affect what is below. New: limited to a group, clipped to one layer, or moved into the stack of a
layer by dragging. In a **vector page** an adjustment of plain colors (hue, invert, brightness …) is computed on the colors
themselves where nothing else is involved, so a PDF keeps real shapes and text.

### Where effects make sense

| Studio | Stack on objects | Adjustment layer | Notes |
| --- | --- | --- | --- |
| Pixel | All | All | The reference |
| Vector, Layout | Color and blur first | On page or group | Export rules [below](#files-and-other-programs) |
| Proto | Only what CSS can do exactly | No | Everything on the canvas must be real code |
| Scene | All with a GLSL form | Exists | Parameters stay animatable; the list grows from the shared registry |
| World | On the finished picture | On the finished picture | As the last step of the camera; materials stay nodes |
| Office | Pictures only: color, brightness, crop | No | Word has its own few picture corrections |
| Sound | Its own effect chain (sound-studio.md) | On a group track | Shares model and panel, not the effects |

## Masks

### Sources

A mask is a short list: each entry has a source and *add*, *subtract* or *intersect*. The words follow Lightroom and
Affinity, which people know.

| Source | Needs a model? | How | Recomputes when |
| --- | --- | --- | --- |
| Paint | No | As today | Never |
| Shape, path | No | Vector, sharp at every size; also animatable | The shape changes |
| Gradient | No | Linear, radial | — |
| Brightness | No | Range with soft edges | The layer or its source changes |
| Color | No | Hue and tolerance, picked in the picture | Same |
| Detail | No | Fine to coarse (edges) | Same |
| Another layer | No | Its transparency or brightness | That layer changes |
| Subject | Optional | Without: today's method on plain grounds, honestly labeled. With: cut-out model | On request or on *Update* |
| Object under the pointer | Yes | Click or box | Same |
| Hair and fine edges | Optional | Refines the edge band of any mask; better with the model | With the mask |
| Depth | Yes | Near to far with soft range | Same |
| Sky | No, at first | Top region, color, smoothness; can be corrected with paint | Same |

**Refresh rule.** Cheap sources recompute at once. Model sources recompute after *Update*, or automatically when a
smart object gets a new original. If the new result is very different (overlap under one half) or empty, the old mask
stays and the app asks. What was painted by hand is a separate entry and never lost.

**Edit** a mask on the picture: red veil, black and white, or cut out; feather, grow, density, invert, link to the
layer on or off. The vocabulary is the same for layers, effects and adjustment layers.

### Models

All optional, downloaded only after a click with size and license shown, run on the device, as the second engine pack
(LM-6). No cloud call.

| Task | Candidate | Size (ONNX) | License | Judgment |
| --- | --- | --- | --- | --- |
| Portrait, fast | MODNet | 6 to 25 MB | Apache 2.0 | First choice for people |
| Subject, precise edges | BiRefNet lite | 109 to 214 MB | MIT | First choice for quality. Its authors state that the weights may be used commercially, although some training data is not commercial |
| Object by click, tracking | SAM 2.1 tiny | 149 MB (original) | Apache 2.0 | Click selection; its memory helps in Scene |
| Depth | Depth Anything V2 **Small** | 18 to 94 MB | Apache 2.0 | Only *Small*; Base and larger are non-commercial |
| Runtime | ONNX Runtime Web or native | see LM-6 | MIT | WebAssembly runs everywhere, WebGPU supports fewer operations |

Not used: RMBG 1.4 and 2.0, SAM 3, Depth Pro and SegFormer (own licenses, to be treated as unsuitable until checked).
Models trained on ADE20K can find sky, but their license situation is not clear enough yet.

### Tracking in Scene

1. Rectangle, ellipse and path masks follow a point or a flat area (SC-3): own code, no model.
2. *Subject* and *object* masks: the model runs on key pictures, the pictures between are carried by motion
   estimation, then checked. A bar on the clip shows sure and unsure parts.
3. Correct one picture, and both sides up to the next good one are recomputed. Results are stored as small gray
   pictures next to the clip, not in the undo history.

## Layer functions

| Function | How | Studios |
| --- | --- | --- |
| Search and filter | One field: name, text, kind; chips *Text, Pictures, Smart, Hidden, With effects, Problems* | All with layers |
| Colors | Eight, also as filter; read and written in PSD (`lclr`) | All |
| Edit several at once | Mixed values are shown as "Mixed"; a change applies to all; relative input such as `+10` | All |
| Clipping | Layer clipped to the one below, like in PSD; dragging to the edge of a layer does it | Pixel, Vector, Layout, Scene (track matte) |
| Groups with effects | Stack and mask on a group; *pass through* is the default as today | All |
| Blend range ("blend if") | Two ranges with soft ends: this layer, below (PX-10) | Pixel, Vector, Scene |
| Isolate | Double-click on a group: the rest is dimmed; `Escape` goes back; path shown on top | Pixel, Vector, Layout |
| Variants ("layer comps") | Named sets of visibility, position, look and values, see [invention 3](#3-variants-that-stay-in-step) | All with pages |
| Clean up | *Find Empty Layers*, *Group Similar*, names from content; always as a proposal | All |

The panel stays calm: search and colors appear only from 12 layers on, or when asked for.

## How each studio computes it

The scene is a graph: object, its stack, its mask, its group, the page. Every node has a key and a stored result.

```text
source picture --[effect 1]--[effect 2]--[mask]--> result of the layer --+
                    ^ key: params + key of the input                      +--> page
adjustment layer: key of everything below it -----------------------------+
```

* **Only what changed.** Moving a layer does not run its effects again. Moving the slider of effect 2 starts from the
  stored result of effect 1. Today all adjustments of a page run on every redraw.
* **Two qualities.** While dragging: half size (exists already), effects that need more than 50 ms on this computer show
  the last good picture with a small "computing" mark. Then the full picture, from a worker, in tiles.
* **Memory** has one budget for all documents; the longest unused results go first. Results are never saved except the
  previews named in the model.
* **Speed work is E1 to E3** and stays there. The smart layer brings the keys and the registry that E1 to E3 plug into.

| Studio | Engine that computes | What must change |
| --- | --- | --- |
| Pixel, Vector, Layout | Display list and canvas (`engine/dl.js`, `backends/canvas.js`) | Stack order, keys, clipping, worker |
| Proto | CSS of the canvas and code output | Registry gives CSS; the rest is offered as a picture layer |
| Scene | WebGL pass (`scene/gl.js`) with CPU fallback | GLSL from the registry; key pictures of masks |
| World | Its renderer, then one 2D pass | A camera gets `look: { fx, mask }`; depth is known exactly, without a model |
| Office | Editor and slides | Picture corrections through the same functions |
| Sound | Its own graph | Shares chain model, bypass, order, presets |

Goals for a picture of 12 megapixels on a laptop without a separate graphics card: slider feedback within 50 ms in
draft quality, full picture within 1 s for color effects and 3 s for area effects. Nothing is promised before E0 has
measured it.

## Files and other programs

| Format | Write | Read |
| --- | --- | --- |
| OFINI | Everything; older versions show the last result | Older files unchanged; `fx`, `adjust` and `mask` stay valid |
| PDF | Vector and text stay what they are. **Only the part an area effect really touches becomes a picture**; everything above an adjustment stays vector. Masks from shapes become clipping paths | Unchanged |
| SVG | Color effects and blur as SVG filters where the result is the same, otherwise like PDF | Filters that match the registry become effects |
| PSD | Adjustment layers with a counterpart (levels, curves, hue, brightness, black and white, photo filter …), clipping, colors, vector masks, blend ranges. Smart objects with their original. Everything else as a picture, **named in the report** | The same keys; smart filters as a picture first, with a note |
| PNG, JPEG, video | Final picture | — |
| Proto code | CSS filters and masks where exact, otherwise a picture | — |

The export dialog says before saving: "2 objects become pictures: *Headline* (noise), *Photo* (blur)", with a button
that selects them.

## Own inventions

Value for beginners (B), professionals (P), effort (E), 1 to 5, and an honest judgment.

| # | Idea | B | P | E | Judgment |
| --- | --- | --- | --- | --- | --- |
| 1 | **Rules**: "text stays readable", "logo keeps its distance" | 5 | 4 | 4 | Build. Nobody offers it across studios; needs restraint so the design does not move by itself |
| 2 | **Recipes with sliders**: a chain of steps with three controls | 5 | 5 | 3 | Build. Also the best form for the AI to hand over work |
| 3 | **Variants that stay in step**: post, story, banner from one design | 5 | 5 | 4 | Build. Solves daily work |
| 4 | **Named things**: mark "Anna" or "the product" once, use everywhere | 4 | 5 | 4 | Build. Makes masks useful outside Pixel |
| 5 | **Undo with a brush**: paint an earlier state back into a part of the picture | 4 | 4 | 2 | Good and cheap: an old version becomes a mask source. After X-3 |
| 6 | **One light**: all shadows and glows of a page follow one lamp that can be moved | 4 | 3 | 2 | Good; small. World can supply the direction |
| 7 | **Look like this**: take over colors and tone of a reference picture as normal, editable effects | 4 | 4 | 3 | Good. Must end in sliders, never in a baked picture. Uses PX-7 |
| 8 | **Values from data**: a slider reads a table cell, the time or the loudness | 2 | 5 | 3 | Good for Scene and Layout; expert feature, hidden at first |
| 9 | **Why does it look like this?** Point at a place: list of everything that changes it, each with a switch | 4 | 5 | 2 | Build early. Also the best help against confusion by effects |
| 10 | **Generated parts stay smart**: a generated picture keeps its request, model and seed; *Try Again* keeps mask and effects | 4 | 4 | 2 | Good, needs PX-8; also honest labeling |
| 11 | **Focus points**: important areas of a picture survive every crop and format | 5 | 4 | 2 | Build with 3 and 4 |
| 12 | **Texture that belongs to the paper**: grain and halftone stick to the page, not to the object | 2 | 3 | 2 | Nice for print, later |
| 13 | **Smart eraser that asks**: erases, and offers "hide, remove, fill" as three previews | 4 | 2 | 3 | Doubtful; three choices for each stroke disturb. Test before building |
| 14 | **Style that spreads by itself**: change one card, all similar ones follow | 3 | 3 | 4 | No. Guessing what is similar surprises people; components do it openly |

### 1. Rules

A rule is a sentence with a check and, if possible, a repair: `{ rule, on, params, mode: "warn" | "fix" }`.

| First rules | Check | Repair |
| --- | --- | --- |
| Text stays readable | Contrast against what is really behind it, worst part counts | Text color, else a soft shade behind it (an effect in the stack) |
| Text fits | Overflow | Size within limits, then line spacing |
| Keeps its distance | Clear space around a logo | Moves other objects only as a proposal |
| Sharp enough | Pixels per inch at final size | None; says which size would be fine |
| Faces stay visible | Named thing or focus point not covered or cut | Moves the picture inside its frame |
| Brand colors only | Colors in the brand (IX-3) | Nearest brand color as a proposal |

Rules run after an action ends, never while dragging. *Fix* applies only to the object that carries the rule, in the
same undo step, and shows a small mark. Two rules that fight each other: the first one wins, the second becomes a
warning; each rule runs at most once per action. The same checks run in *Check Before Sharing*, in Vibe and in `ofini`.

### 2. Recipes with sliders

A recipe is a list of capability calls with parameters, of which a few are exposed:

```jsonc
{ "name": "Old postcard", "for": ["picture"], "controls": [
    { "id": "age", "label": "Age", "min": 0, "max": 100, "value": 40 } ],
  "steps": [ { "effect": "adjustment/recolor", "params": { "amount": "{age * 0.8}" } },
             { "effect": "filter/noise-add", "params": { "amount": "{age * 0.2}" } } ] }
```

It sits in the effect stack as **one** entry that can be opened to see its steps. Expressions are plain arithmetic, no
code. People make one by selecting entries and *Save as Recipe*; the AI hands over its work as a recipe with named
sliders instead of a finished picture. Recipes are files, so they can be shared; an unknown effect is skipped and named.
This is not macro recording (X-2): a recipe describes a state and stays editable, a macro repeats actions.

### 3. Variants that stay in step

One master design and variants with other sizes, languages or data. A variant stores only its differences (the
override model of smart objects) and is laid out by simple anchors: corner, center, fill, keep below. A new headline in
the master appears everywhere; a text moved by hand in the story stays where it is and is marked as *own*. The variants
are seen side by side; *Reset* takes one difference back. Focus points decide how pictures are cropped. Layer comps are
the same thing with an equal page size. First in Vector and Layout, then Scene (16:9 and 9:16) and Presentation.

### 4. Named things

*Mark as…* on a mask gives it a name: `things: { "t_1": { name: "Anna", asset, mask, box, focus } }`, stored with the
picture. From then on every studio can use it:

* Pixel: `src: "thing"` in any mask. Vector: outline as a path.
* Layout: text flows around it; a title goes **behind** Anna and in front of the background.
* Scene: follows her through the clip; captions keep clear. Presentation: zooms to her.
* Rules: "the product stays visible". Assistant: "make Anna brighter" has an exact meaning.

People are never recognized or compared across pictures; a name is only a label a person typed. Things are listed in
*Check Before Sharing* and can be removed.

## Interface

One panel **Effects** with the same place and meaning in all studios. In Pixel it replaces *Adjust*; in Vector and
Layout the effects section of *Appearance*; in Scene and Proto the effect lists.

```text
 Simple                                   Opened
+-----------------------------+          +-----------------------------+
| Effects            Photo 1  |          | v Color              (o) ...|
| [Light] [Color] [Blur] [+]  |          |   Hue         ----o----  12 |
|                             |          |   Saturation  ------o--  20 |
|  (o) Color              ... |          |   Applies to  [ Subject  v ]|
|  (o) Shadow             ... |          |   Strength    -------o  80% |
|                             |          |   Mixing      [ Normal   v ]|
| Applies to [ Whole photo v ]|          |                             |
| [ Compare ]                 |          | > Shadow             (o) ...|
+-----------------------------+          +-----------------------------+

 Applies to:  Whole photo · Subject · Background · Bright parts · Dark parts · One color... · Paint... · Combine...
```

* *Applies to* **is** the mask, in words. "Combine…" opens the list with add, subtract, intersect.
* [Light] and [Color] add sensible defaults; [+] is the whole list with search and small previews of this picture.
* Hold *Compare* for the state before. Order by dragging or with `Alt` + arrows.
* The word "smart" appears only for smart objects; nobody has to know the term *non-destructive*.
* The selection bar shows for a smart object *Open the Original, Replace…, Unlink*, for a picture *Effects, Cut out*.
* Everything works with the keyboard; masks are described in words for screen readers ("Subject, minus painted area").

```text
 Layers                         Smart object, original changed
+-----------------------------+ +----------------------------------+
| [Search]        [o o o o]   | | Logo.ofini has changed.          |
| > Title             T    o  | | [Update]  [Compare]  [Not now]   |
| v Photo 1        [*] ▣   o  | +----------------------------------+
|     Color · Subject         |
|   Background                |   [*] smart   ▣ mask   o visible
+-----------------------------+
```

## Assistant, MCP and command line

One definition per function (ADR 0039): `effect.add`, `effect.set`, `effect.list`, `mask.set`, `mask.refresh`,
`smart.make`, `smart.update`, `smart.replace`, `smart.detach`, `layer.find`, `variant.create`, `recipe.apply`,
`recipe.save`, `rule.add`, `rule.check`, `why.at`.

* The assistant is told to prefer rules over pixels: it uses *Applies to: Subject* instead of painting, and returns a
  recipe when more than two effects belong together.
* `ofini smart status poster.ofini` lists links and their state; `ofini smart update --all`; `ofini recipe apply
  postcard.json photos/*.jpg --set age=60`. Model masks need the pack on that computer, otherwise exit code and hint.

## Packages

Size S, M, L: each is one pull request for one builder. IX-1, X-5, LM-6, E1 to E3 are planned elsewhere and named as
dependencies.

| Id | Package | Main files | Needs | Accepted when | Size | Version |
| --- | --- | --- | --- | --- | --- | --- |
| S0 | Repairs, see below | `core/{ops,doc,io}.js`, `engine/dl.js` | none | Each defect has a test that failed before | M | 1.4.0-beta.3 |
| S1 | One effect registry and stack: ids, conversion, order, opacity and blend per entry, keys for results | new `engine/effects/`, `core/effects.js`, `engine/dl.js`, `backends/canvas.js`, `scene/effects.js` | S0 | Old files give the same picture; every effect tested against the reference; moving a layer runs no effect | L | 1.4.0 |
| S2 | Effects panel in Pixel, Vector, Layout | new `ui/panels/effects.js`, `ui/panels/{pixel,appearance}.js` | S1 | Same panel in three studios; three clicks from photo to "background darker"; keyboard | M | 1.4.0 |
| S3 | Masks with rules: paint, shape, gradient, brightness, color, layer; combine; edit views | new `engine/masks/`, `core/pixel.js`, `ui/panels/effects.js` | S1 | Change below recomputes the mask; painted part survives; older reader shows last mask | L | 1.4.0 |
| S4 | Layer functions: search, colors, multi-edit, clipping, isolate, blend range | `ui/panels/layers.js`, `engine/dl.js` | S1 | 500 layers stay fluent; PSD clipping kept on import | L | 1.4.0 |
| S5 | Smart objects, embedded | new `core/links.js` (with IX-1), `core/{nodes,ofini,ofini-migrate}.js` | S1 | Shrink and enlarge gives the original; undo; nested; old version shows the preview | L | 1.5 |
| S6 | Linked objects and symbols, shared overrides | `core/links.js`, from `engine/proto/components.js` | S5, X-5 | All states of the table; loop refused; live collaboration with two people | L | 1.5 |
| S7 | PSD both ways: adjustments, clipping, colors, vector masks, smart objects | `engine/formats/psd.js`, `core/{export-psd,import-formats}.js` | S3 to S5 | Test files with a free license; report names every loss | L | 1.5 |
| S8 | *Why does it look like this?*, one light, undo with a brush | `ui/`, `engine/effects/` | S2, S3 (brush: X-3) | Every effect that touches the point is listed | M | 1.5 |
| S9 | Masks from models: subject, object, hair, depth | `engine/masks/`, native pack | S3, LM-6 | On 40 own test pictures better than today; without the pack nothing breaks | L | 1.5 |
| S10 | Recipes | new `engine/recipes/`, `resources/` | S1, S2 | Made by hand, by the AI and by `ofini` with the same result | M | 1.5 |
| S11 | Rules | new `engine/rules/`, *Check Before Sharing* | S2 | Six rules; no change while dragging; two fighting rules end quietly | L | 1.5 |
| S12 | Named things, focus points | `engine/masks/`, `engine/layout/` | S3, better with S9 | Marked once, used in Pixel, Layout, Scene | L | 1.6 |
| S13 | Variants in step | new `engine/variants/`, pages UI | S6, S12 | Text change reaches five formats, own changes stay | L | 1.6 |
| S14 | Scene: shared effects, path masks, tracking, track matte | `scene/{effects,gl,render,model}.js` | S1, S3; objects: S9 | One effect gives the same picture in Pixel and Scene | L | 1.6 |
| S15 | World and Proto: camera look, exact depth mask, CSS subset | `world/render/`, `engine/proto/css.js` | S1, S3 | Code output equals the canvas | M | 1.6 |

```text
beta.3   S0
1.4.0    S1 -> S2 -> S3 | S4        (S2 and S3 share the panel: one after the other)
1.5      S5 -> S6 -> S7 | S9 | S10 | S11 | S8
1.6      S12 -> S13 | S14 | S15
```

If 1.4.0 should come sooner, S1 to S4 move to 1.5 together; S0 must not.

### S0: repairs

| # | Do this | You get | Cause |
| --- | --- | --- | --- |
| S0-1 | Pixel, select a picture or shape, panel *Adjust*, switch on *Apply to the selected layer only*, click *Invert* | "Something went wrong … reading 'length'", nothing is added | `core/ops.js` line 32 and `insert()` in `core/doc.js` expect a list `children`, which layers have only as groups |
| S0-2 | Layout page with text, add any adjustment, export as SVG or PDF | The page is one picture, text is gone, no warning (10 paths and 3 texts before, 1 image after) | `prepareVectorDL` in `core/io.js` |
| S0-3 | *Halftone* or *Add Noise*, compare 50 % and 200 % zoom | Different picture than in export | Size and seed depend on the view |

S0-2 needs no new model: everything up to the topmost adjustment becomes a picture, what lies above stays vector, and
the export reports it. An adjustment inside an isolated group only touches this group.

## Owner decisions

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | BiRefNet: MIT weights, trained partly on data for non-commercial use; the authors consider commercial use allowed. Offer it? | **Decided: yes**, as an optional download inside OpenFini with this note on its training data. MODNet stays the first choice for people |
| 2 | May rules with *Fix* change the design by themselves? | Only if a person or the assistant switched this rule on for this object; *Warn* is the default |
| 3 | S1 to S4 in 1.4.0 or in 1.5? | 1.5, if 1.4.0 should be finished soon; S0 in beta.3 in any case |

## Not verified

* Times come from one busy laptop in headless Chromium without a graphics chip. No desktop app, no other browser.
* None of the models was run; sizes and licenses are from their model pages. Quality on our pictures is open.
* The subject test uses drawn shapes, not photos.
* That older versions show the stored picture follows from reading the code (`applyFx` skips unknown types), not from a
  test with an old version.
* Real PSD files were not tested.

## Sources

* Photoshop: [Smart Objects](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/smart-objects/smart-objects-overview-and-benefits.html),
  [Smart Filters](https://helpx.adobe.com/photoshop/using/applying-smart-filters.html),
  [converting back to layers](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/smart-objects/convert-smart-objects-to-layers.html),
  [layer comps](https://helpx.adobe.com/photoshop/using/layer-comps.html)
* PSD format: <https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/>
* Affinity: [live masks](https://www.affinity.studio/help/live-masks-live-layer-masks/),
  [luminosity range](https://affinity.help/photo2ipad/en-US.lproj/pages/LiveMasks/mask_liveLuminosityRange.html)
* Lightroom: [masking](https://helpx.adobe.com/lightroom-classic/desktop/process-and-develop-photos/masking.html)
* Models: [MODNet](https://github.com/ZHKKKe/MODNet), [BiRefNet](https://github.com/ZhengPeng7/BiRefNet),
  [BiRefNet lite, ONNX](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX),
  [SAM 2](https://github.com/facebookresearch/sam2), [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2),
  [its small ONNX form](https://huggingface.co/onnx-community/depth-anything-v2-small),
  [RMBG 2.0](https://huggingface.co/briaai/RMBG-2.0) (not used)
* [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/)
