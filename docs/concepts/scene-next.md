# Concept: the next level of Scene Studio

Status: **concept**, written on 2026-12-25 against the 1.4.0-beta.3 train. The first wave (packages A to G) is built on
the branches `feat/scene-motion` and `feat/scene-templates`; the rest is open. It answers: *what does Scene need so
that professional editing, 2D animation and making videos with the assistant feel like one tool?*

Companions: [scene-studio.md](../scene-studio.md) (what is built), [studio-gap-analysis.md](studio-gap-analysis.md)
(gap ids SC-1 to SC-10), [ai-native-suite.md](ai-native-suite.md), [sound-studio.md](sound-studio.md) (sound is **not**
part of this page). Ideas are clean-room ([clean-room.md](../clean-room.md)): they describe what people can do in other
products, never their code, presets or artwork. ArtCraft and FilmCraft are references for scope only; neither source is
on the machine this was written on, so nothing was read or taken from them.

## 1. How this was checked

The app ran in headless Chromium. Three six-second clips were made with Scene's own export, imported, cut into a short
film with transitions, a title and a lower third, switched to 9:16 and taken to the export dialog. Everything in
section 3 was seen there, or read in the code where it says so.

## 2. What is there and good

* An immutable model and a pure `frame = f(model, time)`. Preview, export, thumbnails and the assistant draw the same
  picture. This is the best thing about Scene; every addition here keeps it.
* Keyframes with bezier handles on transform, crop, mask, text, shape and effect values, and a real graph editor with
  value and speed views, 27 easing presets, retiming, copy and paste.
* Parenting, null objects, behaviors (wiggle, loop, spin), motion blur, nested compositions with time remapping.
* Razor, slip, ripple, roll, linked sound, captions, silence and beat analysis, reframe, MP4/WebM/GIF export, World
  clips.

## 3. What gets in the way

| # | Steps | What happens | Expected |
|---|---|---|---|
| 1 | Import three clips, double-click each in the bin | All three land at 0 s on V1, V2 and V3 | One after another on the same track |
| 2 | Place a video with sound, look at the inspector | "2 clips selected" and no controls, because picture and sound are linked | The picture's controls |
| 3 | Put Wipe or Slide between two touching clips | Half of the picture is **black** during the transition | The outgoing clip stays underneath |
| 4 | Title template, sequence format to 9:16 | The background color shrinks to a card in the middle | A full-frame color stays full-frame |
| 5 | Add a text with nine words | One line that runs out of the frame on both sides | It wraps or shrinks |
| 6 | Double-click a text in the viewer | Nothing | The text field gets the cursor |
| 7 | Change the words of a left-aligned title | The whole block is centered on its position, so the left edge jumps | The left edge stays |
| 8 | Import a video without a sound track | It gets an empty audio clip | Picture only |
| 9 | "Lower third" from the start screen | A bar and a line of text with a guessed width | A designed graphic that adapts to its text |
| 10 | Make anything that looks finished | No library of graphics at all; the start screen offers five cards, three of them empty | Ready compositions with a few controls |

The last row weighs most. Every other product opens with something that looks good and lets people change three words.

## 4. What is missing compared to others

| Capability | Premiere / After Effects | DaVinci Resolve | CapCut | Scene today | Decision |
|---|---|---|---|---|---|
| Text animated per letter, word and line, with stagger, order, blur | yes | yes | presets | letter and word presets | **A** |
| Fit text to a box, anchor on an edge, box that follows the text | yes | yes | partly | no | **A** |
| Counters, progress | expressions | Fusion | presets | no | **A** |
| Free paths, trim path, dashes, gradients, morphing | yes | yes | no | 5 plain shapes | **B** |
| Charts from data | via templates | Fusion | no | no | **B** |
| Repeater | yes | yes | no | no | **B** |
| Track mattes | yes | yes | mask only | no (SC-3) | **C** |
| Path masks | yes | yes | shapes | box and ellipse | **C** |
| Curved motion paths | yes | yes | no | straight between keys (SC-3) | **C** |
| Transitions over the outgoing clip | yes | yes | yes, many | dissolve only | **D** |
| Templates with named controls | .mogrt | macros | yes | no | **E** |
| Library with live previews | yes | yes | yes | no | **F** |
| LUTs and scopes (SC-5) | yes | best in class | filters | no | later, H |
| Edit by transcript (SC-8) | yes | yes | yes | tools for the assistant only | later, I |
| Tracking, stabilization | yes | yes | yes | no | later, J |
| 3D layers, camera | yes | yes | no | no | **no**: that is World's job |

**The 3D line.** 3D scenes are made and animated in World and arrive in Scene as clips. Scene stays 2D: no camera, no
2.5D layers, no extruded text. Two half-good 3D tools are worse than one good one.

## 5. Principles

1. **Everything stays live.** A template is a composition of ordinary clips. Opening it shows how it is made; nothing is
   baked.
2. **Survive other people's words.** A graphic that only works with "Your title" is a picture. Fitting, anchoring and
   hugging are part of the model, not of each template.
3. **Old files draw the same pixels.** Every new field is optional, and a file without it takes the same path through the
   renderer as before. Behavior that changes a picture is switched on by a field that only new clips get.
4. **Older versions still open new files.** New layer kinds are shape kinds, which an older version draws as a
   rectangle, not unknown clips.
5. **One description for everybody.** The inspector, the assistant and `ofini` fill in the same named controls.
6. **Nothing at start-up.** Library, templates and chart code load on first use.

## 6. File format 6

All fields are optional additions to [the clip model](../scene-studio.md).

```
text:  { …, accent, fitW, fitH, n, fmt,            // *word* in accent color; shrink to a box; {n} counter
         ani: [{ by, edge, order, at, dur, step, e, x, y, s, rot, o, blur, clip }] }
shape: { …, kind: path | arc | chart, d, d2, morph, trimS, trimE, trimO, dash, cap, fill2, angle, … }
clip:  { …, pin: { x, y },                         // which point of the content sits on x, y
         hug: { clip, l, t, r, b },                // box around another clip's text
         rep: { n, mode, x, y, rot, s, o, dt },    // repeater, each copy later by dt
         matte: { clip, mode },                    // alpha, inverted alpha, luma, inverted luma
         mp: { d, p, orient } }                    // follow a path
tin/tout: { …, under: true }                       // the outgoing clip stays underneath
comp:  { …, controls: [{ id, label, type, targets }], stretch: { a, b } }
comp clip: { …, vals: { <control id>: value } }
```

## 7. Packages

Each one can be built by one agent, ends in one commit and is useful alone.

| | What | Why | How | Done when |
|---|---|---|---|---|
| 0 | Repairs 1 to 8 | People leave in the first five minutes | Small changes in placing, inspector, transitions, resize | Each step in section 3 gives the expected result; tests |
| A | Text engine | Typography is most of motion design | Glyph boxes once per layout, then a pure function `unit state = f(animator, index, time)` | Per letter, word, line; fit; counter; German compounds do not break |
| B | Shape engine | Logos, icons, figures and charts without pictures | One path pipeline: parse, morph, trim, dash, paint; charts are paths too | Trim, morph, gradient, repeater and chart are animatable and exact at any size |
| C | Mattes, path masks, motion paths | Reveals and character movement | Offscreen canvas and composite operation; arc-length lookup | Matte by alpha and luma; follow with orientation; handles in the viewer |
| D | Transitions | Row 3, and the most visible editing feature | Clip paths over the kept outgoing clip | 12 or more kinds; old files unchanged |
| E | Templates with named controls | The seam for people, assistant and CLI | Controls point at `[clip, path]`; values applied to a memoized copy of the composition | The same template twice in one film with different words |
| F | Library | Finding things | Dockable panel, live preview, drag to the timeline, start screen | A finished opener in three clicks |
| G | Template set | The first impression | Builder modules, one file per family, loaded on demand | At least 24 looked at frame by frame |
| H | LUT and scopes (SC-5) | Color work | 3D texture in the pixel pass; scopes from a small read-back | .cube import; waveform, vectorscope |
| I | Edit by transcript (SC-8) | Interviews, podcasts | Words with times, deletion is a ripple cut | Delete a sentence, the film follows |
| J | Point tracking, stabilization | Callouts that stick | Block matching in a worker, writes keyframes | A callout follows a moving object |

Order by value: **0, A, B, E, G, F, D, C**, then I, H, J. In practice C and D come before E because the templates use
them.

## 8. Risks

* **Speed.** Per-letter drawing with blur is expensive. Blur is applied only to units that are moving, glyph positions
  are cached, and the render speed is measured before and after.
* **Taste.** A large weak library is worse than a small good one. Templates that look like a stock slide are reworked or
  dropped.
* **File growth.** Charts and paths are text. No template contains pictures.
