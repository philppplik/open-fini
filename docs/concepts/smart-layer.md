# Concept: the smart layer

Status: **plan**, not built. Checked on 2026-12-24 against `main` at 1.4.0-beta.2.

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
