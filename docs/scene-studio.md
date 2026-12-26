# Scene Studio

Video editing and motion design on a timeline: cut video and sound, animate text, shapes and pictures with
keyframes, add effects and transitions, and export MP4, WebM, GIF, PNG frames or WAV. Everything runs on the
device; no helper program and no server. The design decision is recorded in
[ADR 0029](adr/0029-scene-studio.md).

This page is the user guide and the engineering guide. Code lives in `app/src/scene/`.

## Workspace

The layout follows what video editors share, so existing habits work:

| Area | What it does |
| --- | --- |
| **Media / Templates / Effects** (left) | *Media*: the project's files. *Import media…* or drop files. Drag an item to the timeline, or double-click to add it at the playhead; the playhead moves to its end, so the next double-click continues the film. Below: *Text*, *Shape*, *Path*, *Chart*, *Solid color*, *Adjustment*, *Null object* add a generated clip at the playhead. *Templates*: [ready animations](#templates). *Effects*: the [effects browser](#effects-browser). |
| **Viewer** (center) | The frame at the playhead. Click a layer to select it; drag to move, drag a corner to scale, drag the top handle to rotate (Shift = straight / 15° steps). Double-click a text to edit it, a path to edit its points. Transport, time code and level meters below. |
| **Properties** (right) | The selected clip in folding sections: clip (name, label color, enabled), time (speed, reverse, freeze frame, time remapping), text or shape or solid, transform (position, scale, rotation, opacity, anchor point, blend mode, parent, motion blur), behaviors, crop, mask, transitions, audio (volume, gain in dB, pan, fades, mute), the effect stack, keyframe easing. Every animatable property has [keyframe controls](#keyframe-controls). With nothing selected: the sequence format, frame rate, background and the markers; with several clips: label color, link, pre-compose, sequence layers. |
| **Timeline** (bottom) | Tracks with clips. Video tracks on top (the upper track is in front), audio tracks below. Track headers: hide / mute, solo, lock, rename (double-click), drag the bottom edge for the height. Keyframe rows open under a clip (the triangle on the clip, or **U**). The bar above the tool strip resizes the timeline (double-click resets it). |

### Keyboard

| Key | Action |
| --- | --- |
| Space | Play / pause |
| J, K, L | Step back one second, stop, play (press L again for 2×, 4×, 8×) |
| Left, Right | One frame back / forward (Shift: half a second) |
| Up, Down | Previous / next edit point (clip edges, markers, In / Out) |
| Home, End | Start / end of the sequence |
| I, O, X | Set In, set Out, clear In and Out |
| ; and ' | Lift (remove the In to Out range) / extract (remove it and close the gap) |
| V, C, Y, H | Selection, razor, slip, hand tool |
| Ctrl+K | Split at the playhead (the selection, or every clip under the playhead) |
| Q, W | Ripple trim the start / the end to the playhead |
| Delete, Shift+Delete | Delete / ripple delete (close the gap) |
| Ctrl+D, Ctrl+A | Duplicate / select all clips |
| M, T, P, S | Add a marker / add text / draw a path / toggle snapping |
| +, -, \ | Zoom the timeline in / out / fit the sequence |
| Shift+F3 | Graph editor on / off (its own keys: [Graph editor](#graph-editor)) |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste: the selected keyframes when there are any, else the clips (with their linked partners); paste at the playhead (keyframes into the selected clip) |
| Shift+J, Shift+K | Previous / next keyframe (of the selected clips, or of all clips) |
| U | Show / hide the keyframe rows of the selected clips (every animated clip when nothing is selected) |
| Alt+Left, Alt+Right | Nudge the selected keyframes or clips one frame (Shift: five) |
| Alt+[, Alt+] | Trim the start / end of the selection to the playhead (no ripple) |
| Ctrl+R | Speed / duration dialog |
| Ctrl+L | Link / unlink the selected clips |
| Shift+E | Enable / disable the selected clips |
| F9, Shift+F9, Ctrl+Shift+F9 | Easy ease / easy ease in / easy ease out on the selected keyframes |
| Page Up, Page Down | Previous / next edit point |
| Delete | With keyframes selected: delete the keyframes |

Undo, redo, save and the other application shortcuts work as everywhere.

### Timeline gestures

- **Move:** drag a clip (the whole selection moves; other tracks of the same kind are allowed). What a clip lands on
  is overwritten, as in an overwrite edit.
- **Trim:** drag a clip edge. **Alt** = ripple trim (later clips follow). A media clip cannot grow past its source.
- **Razor (C):** click to cut; **Shift** cuts all tracks.
- **Slip (Y):** drag a clip to move its source under it.
- **Marquee:** drag empty space. **Shift / Ctrl-click** adds to the selection. A clip click selects its linked
  partners (a video and its sound); **Alt-click** selects only the clip.
- **Scrub:** drag in the ruler.
- **Scroll and zoom:** the wheel scrolls the tracks up and down when they do not fit (sideways when they do),
  **Shift + wheel** scrolls sideways, **Ctrl / Alt + wheel** zooms around the pointer. The scroll bars, the zoom slider
  in the tool strip and *Fit the sequence* (\\) do the same. Track headers scroll with the tracks; the ruler and the
  playhead stay in place.
- **Track height:** drag the bottom edge of a track header, or right-click ▸ *Track Height*.
- **Keyframe rows:** click the triangle at the start of a clip (or press **U**) to show one row per animated
  property under it. Click a keyframe to select it (**Shift / Ctrl** adds), drag to move the selection (snapped to
  frames and, with snapping on, to edit points), **Alt-drag** scales the selection in time around the keyframe
  farthest from the one you hold, drag empty row space for a box selection, double-click a row to add a keyframe
  there. The row header has previous / add or remove / next keyframe and opens the property in the graph editor.
  Glyphs: diamond = linear, round = eased (easing or Bezier tangents), square = hold.
- **Snapping (S):** clip edges, markers, In / Out and the playhead attract; a line shows the snap.

### Context menus

Right-click works everywhere, with the items editors share. What is under the pointer is selected first.

| Target | Items |
| --- | --- |
| Clip | Cut, copy, paste, duplicate; split at playhead, trim start / end to playhead, delete, ripple delete; *Speed and Time* (speed / duration, reverse, freeze frame, time remapping); *Animate* (in / out / continuous presets, behaviors, animate with sound, sequence layers, motion blur, parent to, show keyframes); add effect (by group), add transition (start / end); add markers at beats; enabled, mute, link / unlink, detach audio, pre-compose, open composition; rename, replace media, label color, arrange (layer order), set In and Out to the selection, properties |
| Track header | Add video / audio track above / below, rename, duplicate, delete, move up / down, lock, hide or mute, solo, track height, select all clips on the track |
| Empty track space | Paste here, ripple delete gap, insert gap, add text / shape / solid / adjustment layer / null object here, add marker here, select all clips on the track, select all |
| Ruler | Add marker here, rename / remove the marker under the pointer, set In / Out here, set In and Out to the selection, clear In and Out, zoom to fit |
| Keyframe | Linear, easy ease (in / out), hold, easing presets; copy, paste, delete; set value, reverse keyframes, select all keyframes of the property, go to the keyframe, open in the graph editor |
| Keyframe row | Add or remove a keyframe at the playhead, previous / next keyframe, select all, paste, remove animation, graph editor |
| Viewer | Bring to front / forward, send backward / to back, fit, fill, reset transform, copy, paste, guides (title and action safe, rule of thirds, center cross, motion path) |

With the assistant on, an *AI* section follows (describe this moment, animate the selection, captions, …).

## Animation

Position, scale, rotation, opacity, anchor point, volume, pan, the source time of remapped clips, crop, the mask
(position, size, feather), text (size, color, letter spacing, line height, outline width), shapes (width, height,
corner radius, fill, outline width) and every numeric or color effect parameter can be animated.

### Keyframe controls

Every animatable property in Properties has four controls:

- the **stopwatch** turns animation on (one keyframe with the current value at the playhead) or off (all keyframes
  removed, the value at the playhead stays);
- **◀ ▶** jump to the previous / next keyframe of that property;
- the **diamond** adds or removes a keyframe at the playhead (filled: there is one).

Once a property has keyframes, changing its value (in the panel or by dragging in the viewer) writes a keyframe at
the playhead. Right-click the controls to open the property in the graph editor. Uniform scale animates X and Y
together (*Unlink scale* shows them separately).
- Keyframes show as yellow diamonds on the clip. With the playhead on a keyframe, **Easing** sets how the value
  leaves it: linear, easy ease (in / out), ease, ease in, ease out, ease in and out, overshoot, bounce, elastic or
  hold. Curves and tangents are shaped in the **graph editor** (below).
- **Text animation:** by letter, word or line ([Motion design](#motion-design)). Texts of older files keep their *Animate in / out*.
- **Motion path:** a selected clip with animated position shows its path in the viewer (a dot per frame, squares at
  keyframes); drag a square to move that position keyframe. *Guides ▸ Motion Path* hides it.
- **Anchor point** (*Anchor X / Y*, layer pixels from the content center): the point the layer turns and scales
  around; the viewer shows it as a cross.
- **Transitions** at a clip's edges: fade, cross dissolve, dip to black / white, slide, wipe, zoom, blur, and those of [Motion design](#motion-design). A cross
  dissolve keeps the previous clip of the same track visible underneath (it uses source frames past its end).
- **Pre-compose** (Clip menu) moves the selected clips into a composition that then behaves like one clip
  ([Compositions](#compositions)).
- **Adjustment layers** apply their effects to everything below them.

Animation is data: `{ kf: [{ t, v, e, i, o, b }] }` per property (`scene/keyframes.js`, [Data model](#data-model)).
The frame at a time is a pure function of the model (`scene/evaluate.js ▸ frameState`), which is why preview and
export are identical and why the assistant can describe motion declaratively.

### Graph editor

*View ▸ Graph Editor*, the curve button in the tool strip, the *Graph editor* button in Properties or **Shift+F3**
shows the animated properties of the selected clip as curves in place of the timeline (loaded on first use).

| | |
| --- | --- |
| Value graph / speed graph | The value of each property over time, or its rate of change (units per second). |
| Normalize | On: every curve uses the full height (0 to 100 % of its own range). Off: real units on one axis. |
| Properties list | One color per property; the check box shows or hides the curve, the name selects all its keyframes. |
| Keyframes | Click selects (Shift / Ctrl adds), drag moves in time and value (Shift = one axis), snapping to frames and, with snapping on (S), to the playhead, markers and other keyframes. Drag empty space for a box selection. Double-click a curve to add a keyframe. |
| Handles | Selected keyframes show their Bezier handles. Drag a handle to change speed (height) and influence (length); the other side follows (unified) unless the keyframe is **Broken** or you hold **Alt** while dragging. In the speed graph the handle's height is the speed and its length the influence. |
| Easing | *Linear*, *Easy ease* (F9), easy ease in (Shift+F9), easy ease out (Ctrl+Shift+F9), *Hold*, and in *Easing…* ease, ease in, ease out, ease in and out, overshoot, bounce, elastic or a custom cubic-bezier (`x1, y1, x2, y2`, as in CSS). |
| Numeric entry | Time, value, and speed and influence of both handles of the one selected keyframe. |
| Copy / paste | Ctrl+C copies the selected keyframes (several properties keep their timing), Ctrl+V pastes them at the playhead into the same properties of the selected clip (one copied property pastes into the one selected property). |
| View | F fits all curves, Shift+F the selection; wheel scrolls, Ctrl / Alt + wheel zooms time, Shift + wheel zooms values, middle button or Alt-drag pans; drag the ruler to scrub. Delete removes keyframes, arrows nudge them (one frame / 1 %; Shift ×10). |

Tangent model (After Effects'): each side of a keyframe has a **speed** (value units per second) and an
**influence** (0 to 100 % of the neighboring segment's length), so tangents keep their meaning when keyframes move in
time. A segment with a tangent on either side is a 2D cubic Bezier; when the two influences add up to more than
100 % both are shortened so time stays monotonic. Segments without tangents evaluate exactly as in format 1.

## Motion tools

| Tool | Where | What it does |
| --- | --- | --- |
| Animation presets | Clip menu ▸ *Animate*, *Effects* tab | One click: fade, slide from any side, zoom, pop, spin, blur in or out; Ken Burns, shake, pulse, float over the whole clip. The result is ordinary keyframes (`scene/motion.js`). |
| Behaviors | Properties ▸ *Behaviors*, *Animate ▸ Behaviors* | Expressions without code, on top of the keyframes: **wiggle** (smooth random motion: amount, frequency, seed), **loop** (repeat the keyframes after the last one: cycle, ping-pong, offset to continue), **spin** (units per second). Deterministic: the same frame always looks the same, in the preview and the export. |
| Parenting and null objects | Properties ▸ *Parent*, *Animate ▸ Parent To*, *Null object* | A child moves, turns and scales with its parent (any picture clip, on screen or not). Parenting and unparenting keep the look at the playhead (values are converted). A null object is an invisible layer that only carries children. |
| Sequence layers | Several clips ▸ *Sequence layers…* | Starts the clips one after another (a delay between starts, or end to start with an overlap), by track, by time or in selection order. |
| Motion blur | Properties ▸ Transform, *Animate ▸ Motion Blur* | The layer is the average of eight sub-frames over a 180° shutter (half a frame), only while it moves; static frames stay sharp. |
| Animate with sound | *Animate ▸ Animate with Sound…* | Bakes the loudness of a sound clip into keyframes of scale, opacity, rotation or position (one per frame, fast attack, smooth release); edit them like any keyframes. |
| Beat markers | Clip menu ▸ *Add Markers at Beats* | Analyses the sound (tempo and beats, worker pool) and puts a green marker on every beat; cuts and keyframes snap to them. |
| Speed ramps, reverse, freeze frame | Clip menu ▸ *Speed and Time*, Properties ▸ Time | Video and composition clips: *Reverse* plays backwards (the linked sound of the same file turns with it; a sound clip can be reversed on its own), *Freeze Frame* holds the frame at the playhead for the rest of the clip, *Time remapping* keyframes the source time (with Bezier easing in the graph editor for ramps). |
| Masks, crop, text and shape animation | Properties | The mask's edges and feather, the crop, text size / color / spacing and shape size / fill are keyframeable like the transform. |

## Motion design

Everything here is ordinary data on a clip: it is keyframed, copied, undone and exported like the rest.

| Tool | Where | What it does |
| --- | --- | --- |
| Text motion | Text ▸ *Text motion* | Letters, words or lines come in, keep moving or go out, one after the other: rise from the line, drop, pop, come into focus, slam, typewriter, wave … Set what moves, in which order, the time of each piece and the delay from piece to piece. |
| Fitting text | Text ▸ *Fit into width*, *Wrap width* | Longer text becomes smaller instead of leaving the picture. *Anchored at* keeps an edge in place when the text changes. |
| Accent, gradient, capitals | Text | Words between \*stars\* take the accent color. *Second color* makes a gradient. |
| Counter | Text ▸ *Counter* | `{n}` in the text shows a number that counts; decimals and thousands separators can be set. |
| Path | *Path* button, **P**, Shape ▸ *Edit points* | Click for corners, drag for curves, click the first point to close, Enter ends. Afterwards: drag points and handles, click the line to add a point, Alt-click removes one, double-click switches between corner and curve. |
| Line drawing | Shape ▸ *Line drawing* | The outline draws itself (start, end, offset in percent); dashes; *Draw in* sets the keyframes. |
| Arc, chart | Shape ▸ *Kind* | Arcs and rings with animated angles. Charts (columns, bars, line, area, ring) from rows such as `Mon: 12`, with *Build up*. |
| Gradients and pictures | Shape | A second color (straight or round); a picture or a video of the project fills the shape. |
| Copies | *Copies* | Repeats a layer in a row, a grid or a circle, with step, turn, scale, opacity, delay and scatter. |
| Matte | *Matte* | Shows a layer only where another layer is (its shape or its brightness), for example a video inside a word. |
| Path mask | Mask ▸ *Path* | A mask of any form, edited with the same points. |
| Motion path | *Path and layout ▸ Draw motion path* | The layer follows a drawn curve; *Progress* is keyframed, *Turn along the path* rotates it. |
| Fits around | *Path and layout* (rectangles) | The rectangle takes the size of another layer plus a margin: a label that grows with its text. |
| Transitions | *Effects* tab, *Transitions* | New: push, iris, clock, doors, blinds, diagonal, whip, color panels, flash. Between two clips the first one stays visible underneath. |
| Easing curves | *Easing* | Eight curves of motion design as small drawings; every curve can be edited in the graph editor. |

## Templates

The *Templates* tab of the left panel and the start screen show ready animations; the pointer on a card plays it. A
click adds the template at the playhead (or drag it to a track); on the start screen it opens as a new scene in the
format you chose. Each template is drawn for wide, vertical, square and portrait frames, in English and German.

A template is a [composition](#compositions) made of normal clips. Selected in the timeline, it shows its **named
controls** at the top of Properties: words, numbers, colors, values of a chart, a picture or a video. Open the
composition to change anything else. A template that is used several times keeps its own values at each place. When the
clip is made longer or shorter, the beginning and the end keep their speed and only the middle stretches.

*Clip ▸ Save Composition as Template…* writes your own composition to a file (`.scenetemplate.json`), *Add Template
from File…* reads it. A template file holds text, shapes and settings, no media files.

**Single assets**, the second tab of the panel, are the parts to add to any film: figures and things (a waving person, a
cyclist, a whale, a phone with a place for your video, a record with your cover, waves, sun, moon, clouds, a flower),
marks (a drawn arrow, a ring, a marker line, a speech bubble, a sticker, a burst, confetti, a check mark, a mouse click,
a map pin) and building blocks (counter, percent ring, chart, sound bars, tile pattern). They are transparent, have the
same kind of controls and can be moved, scaled and animated like any clip. A search looks through both tabs.

In 9:16 the lower thirds, captions and other overlays are larger and stay clear of the lowest quarter, where the apps put
their own words and buttons.

To make a template of your own: *Clip ▸ Pre-compose* the layers, then ask the assistant to add controls, or use
`scene_make_control` from an agent. In the terminal, [`ofini scene`](cli.md#scene-templates) lists, creates and fills
templates.

For authors: templates are functions in `scene/templates/` written with the small kit in `kit.js`; the list is in
`index.js`, and a pack is loaded when one of its templates is used. Only text in the built-in font and shapes drawn for
OpenFini are used.

3D scenes are made and animated in the [World Studio](world-studio.md) and arrive here as clips ([3D scenes](#3d-scenes)).

### Films about numbers

The group *Finance and business* holds 25 templates that belong together: an opener, an agenda, chapter pages and an ending;
charts that draw or run (a course with a moving axis, candles, several lines, a ranking that overtakes, columns with a
goal, steps from sales to what is left, a heat map, parts of a whole, a map of German states or the EU, winners and
losers, a table, key figures, before and after, a gauge); a notice as a page or a strip; and overlays for footage (news
band, chart beside the speaker, price ticker, price card, countdown). All example numbers are invented and say so.

Each chart has the controls that keep it honest: headline, what is measured, period and **source**, number format
(euro, dollar, pound, franc, percent, points, short forms), notation (English 1,234.5 or German 1.234,5), decimals, and
**A rise is** good, bad or neutral: a higher rent is not green. Bars and areas start at zero; a bar chart that you let
start higher says so in the picture. The app gives no advice and checks no legal text: the words of a notice are yours.

### Styles and brands

*Look* at the top of the Templates panel sets one style for the whole film: **Night** (dark, calm), **Paper** (light,
editorial), **Sober** (white and blue) or **Loud** (bold, for short clips). They differ in type, lines, shapes and
movement, not only in color. Every template that follows the look changes at once; words, numbers and tables stay. A
template whose layers you changed by hand keeps them and takes the colors only.

A **brand** puts your colors, font and logo on top of the style. It is saved on this computer for the next film, and
*Save as File…* passes it on to others. The colors for rising and falling always keep a clear distance from the accent:
when a brand is red, falling values get another color, so a gain never looks like a loss. In code: `scene/look.js`,
`scene/templates/styles.js`.

### Data

Select a chart template and press *Edit data…* in Properties, or click the small table. Type into the cells, or paste
cells copied from any spreadsheet program: names in the first column, numbers after it, names of the columns on top.
German and English numbers and dates such as 2026-03-01 are understood. The other sources:

- **CSV file…** reads the file once.
- **Spreadsheet…** takes a range of an open spreadsheet of the Office Studio and remembers it. When its numbers change,
  Scene tells you and offers *Take over*; nothing changes by itself.
- **Address…** reads CSV or JSON from an `https://` address that you enter, now and when you press *Refresh*, never by
  itself. No cookies are sent, offline mode blocks it, and an address that came with somebody else's file is shown to you
  first. Many websites do not let other pages read their data; then save it as a CSV file.

*Clip ▸ Refresh Chart Data* reads all linked tables of the film again as one undo step. The film stores the numbers, so
it plays and exports without its sources. A change by hand cuts the link. In code: `scene/table.js`, `scene/links.js`,
`scene/plot.js`, `scene/numfmt.js`.

## Effects browser

*Effects* tab of the left panel: every effect (by group), the transitions (at the start / end) and the animation
presets (in / out / continuous) in one searchable list. Drag an item onto a clip in the timeline, or double-click it
(Enter) to apply it to the selected clips. The star keeps an item in *Favorites* (stored on this device).

In Properties the **effect stack** applies top to bottom: each effect folds, turns on and off, moves up and down,
resets to its defaults and is removed; its parameters have keyframe controls.

## Compositions

A composition is a sequence of its own (tracks, clips, markers, frame size) that is used as a clip.

- **Create**: *Pre-compose* (Clip menu) moves the selected clips, sound included, into a new composition and puts
  one composition clip in their place. It works inside compositions too (nesting). *Sequence ▸ New Composition* or
  the plus button under *Compositions* in the bin makes an empty one.
- **Open**: double-click a composition clip (or *Clip ▸ Open Composition*) or the composition in the bin. It opens
  in its own tab above the timeline; the breadcrumb shows the path you came from (Main › Intro › Logo) and each
  entry jumps back. The playhead maps into the composition's time. Tabs close with ×; the composition stays.
- **Use**: drag a composition from the bin onto the timeline (Shift+Enter places it at the playhead). A composition
  cannot contain itself, directly or through other compositions: such a drop is refused with a message, and a file
  with such a loop is repaired on load (the clip that closes the loop is dropped).
- **The composition clip** behaves like a video clip: move, trim (it shows the composition's frames from `in`),
  speed, transform, opacity, blend mode, crop, mask, transitions and effects, volume, pan and fades.
- **Time remapping** (Properties ▸ Composition, or *Clip ▸ Time Remapping*): the *Source time* property says which
  moment of the composition is shown. Turning it on adds keyframes that reproduce the current timing; keyframe it
  (with Bezier easing in the graph editor) for speed ramps, reverse play and freezes, or remove all keyframes for a
  freeze frame. A remapped clip can be made longer than its composition.
- **Collapse transformations** (off by default): the composition's layers are drawn straight into the parent at the
  parent's resolution: no clipping to the composition's frame and sharp vector content at any scale. The clip's own
  effects, mask, opacity and blend mode still apply to the collapsed result.
- **Sound** of a composition plays through its clips, with the composition clip's speed, trim, volume, fades and
  pan applied on top, at any depth.
- **Bin**: *Compositions* lists every composition with its length; rename (pencil) and delete (×; also deletes the
  clips that use it, after a question).
- A composition has no background (it is transparent); frame rate and background belong to the main sequence, and
  In / Out points too.

## Effects

| Group | Effects |
| --- | --- |
| Color | Brightness and contrast, hue and saturation, black and white, sepia, invert, **color grade** (exposure, temperature, tint, contrast, saturation, vibrance, shadows, midtones, highlights), **look** (six presets) |
| Keying | **Chroma key** (key color, tolerance, softness, spill removal) |
| Blur | Gaussian blur |
| Stylize | Drop shadow, glow, duotone, vignette, posterize, film grain |
| Audio | Equalizer (low, mid, high), compressor, low cut, high cut, noise gate |

Masks (rectangle or ellipse, feather, invert), crop and 17 blend modes are clip properties.

Engineering: `scene/effects.js` is the registry. An effect has a `stage`: `filter` (CSS filter of the canvas),
`pixel` (WebGL shader in `scene/gl.js`, CPU fallback `applyPixel` with the same formulas), `glow`, or `audio`
(Web Audio nodes in `scene/audio.js`). `registerEffect(id, def)` adds a type. When you change a pixel formula,
change the JavaScript and the GLSL together; the tests check the JavaScript.

## Sound

Every audio clip has volume and pan (both animatable), fade in and out, and audio effects. A video with sound is
placed as a video clip plus an audio clip, so picture and sound can be cut separately. Sound is played from decoded
buffers through Web Audio; the `<video>` elements are muted and follow the audio clock. The export renders the same
graph offline.

## Captions

`.srt` and `.vtt` files import as caption clips on a *Captions* track; the export dialog saves the captions of the
sequence as `.srt` or `.vtt`. Caption clips are text clips with a flag, so they are burned into the exported
picture and can be styled like any text (`scene/captions.js`: four styles, words → cues).

## 3D scenes

A scene of the [World Studio](world-studio.md#render-and-send) can be a clip: *Send to Scene* there puts it on the
timeline. It can be trimmed, split, sped up, reversed, animated and given effects like a video. It has no fixed length: a
scene that loops goes round, others hold their last moment. In the inspector:

* **Edit in World** (or double-click the clip) opens the original. Saving it updates the film, as one undo step here. When
  the original is not at hand, the copy inside the film opens, and *File ▸ Save* writes it back.
* **Camera** picks another camera than the scene's own with its cuts.
* **Transparent background** shows the clips below around the 3D objects, for example over footage.
* The badge says whether the original has changed: **Update** takes the new version for every clip that shows the scene,
  with place, length and look unchanged. **Unlink** keeps the content and forgets the original.

The viewer shows drafts of at most 960 pixels. They are drawn in the background while nothing plays, so the next playback
only reads them; until then it shows the nearest one. The export draws every frame in full size at its exact time, larger
when the clip is scaled up. The film contains the whole scene, so it stays complete without the original file. A scene
that cannot be read or drawn shows its last picture with a note, and the export says so.

## Referenced media

In the **desktop app**, imported video and sound files are **referenced**: the project stores the file's path, its
size and a fingerprint (SHA-256 over the size and the first and last MiB), not the bytes. A project with 2 GB of
footage saves as a file of a few kilobytes, and saving, autosave and versions stay fast. Pictures, captions and
everything imported in the browser are still embedded (the browser cannot read a file by its path again).

When the scene opens, OpenFini reads each file back. It looks at the stored path first, then relative to the
project (when the project and the footage moved together), then next to the project, in a `<project> Media` folder
and in a `Media` folder there. A file that is found somewhere else is used (its new path is saved next time); a file
whose size or fingerprint differs is **not** used silently.

Media that cannot be read is **offline**: the Media panel shows the item in italics with *Offline* (or *Changed*), a
bar with the number of offline files, and its clips stay on the timeline but are not drawn, heard or exported (the
export warns). To bring it back:

| Action | Where | What it does |
| --- | --- | --- |
| **Relink…** | The *Offline* button of an item in the Media panel | Pick the file (any file of the same kind; clips that would read past a shorter file are shortened). One undo step. |
| **Find Missing Media…** | The offline bar, *Sequence ▸ Find Missing Media…* | Desktop: choose a folder; every offline file found below it (by name and size, checked by fingerprint) is used. Browser: pick the files; matches are embedded. |
| **Embed Media in Project** | *Sequence ▸ Embed Media in Project* | Collect media: the referenced files are stored inside the `.ofini` file from now on (it grows by their size). One undo step. |
| **Save Project with Media…** | *Sequence ▸ Save Project with Media…* (desktop) | Choose a folder: the project and copies of its referenced files are saved there (existing files are not overwritten; names get " (2)"), and the project points at the copies, so the folder can be moved or handed on as a whole. |

Copies that leave the computer always carry their media: *Share a copy* and *Share as linked live document* embed
referenced files (and drop the paths). After a restart the desktop app may read files by path only in Desktop,
Documents, Downloads, Pictures, Videos and Music (its file access scope); footage elsewhere (another drive) is
offline until you relink it or choose its folder with *Find Missing Media…*, once per session. Older OpenFini
versions (before scene format 4) drop referenced items when they open such a project: embed the media first.

## Formats

Import uses the browser's decoders, export uses WebCodecs. What works depends on the engine:

| | Chromium, desktop app on Windows (WebView2) | Safari, desktop app on macOS (WKWebView) | Firefox | Desktop app on Linux (WebKitGTK) |
| --- | --- | --- | --- | --- |
| Import video | MP4 / MOV (H.264, on most systems HEVC), WebM (VP8, VP9, AV1) | MP4 / MOV (H.264, HEVC), WebM (VP9 on recent versions) | MP4 (H.264), WebM | depends on the installed GStreamer plugins |
| Import audio | MP3, WAV, AAC / M4A, Ogg, Opus, FLAC | MP3, WAV, AAC / M4A, FLAC | MP3, WAV, AAC, Ogg, Opus, FLAC | depends on GStreamer |
| Import images | PNG, JPEG, GIF (first frame), WebP, AVIF, SVG | same | same | same |
| Export MP4 | H.264 + AAC | H.264; sound as AAC where the encoder exists, else none | H.264 where the system provides it; sound as Opus | often unavailable |
| Export WebM | VP9 / VP8 + Opus | VP9 on recent versions | VP9 / VP8 + Opus | VP8 / VP9 where built in |
| GIF, PNG frames, WAV, still PNG | yes | yes | yes | yes |

The export dialog asks the engine and disables what it cannot encode. When AAC is missing, MP4 gets Opus sound and
the dialog says which players read that.

Not supported: ProRes, DNxHD, image sequences as one clip, multi-channel audio beyond stereo, HDR, variable frame
rate preservation, files above 4 GB in MP4. A user-installed ffmpeg as an optional desktop engine is planned
(ADR 0029 ▸ Desktop path).

## Export

*Sequence ▸ Export Video…* (also File ▸ Export in this studio): format, size (100, 75, 50 or 25 %), frame rate,
quality, range (whole sequence or In to Out), sound. Each frame is rendered with exact source frames, so the file
matches the preview frame for frame. Video files in MP4 / MOV or WebM / MKV with a codec the browser decodes (H.264,
HEVC where available, VP8, VP9, AV1) are **decoded front to back** with WebCodecs (`scene/demux.js` reads the
container, `scene/decode.js` the frames) instead of seeking a player for every frame: a 720p test export ran at
about 12 times real time (seeking: about 2 times). Other files (fragmented MP4, Ogg, codecs without a decoder) are
seeked as before. Decoded frames can differ slightly in color from the preview player in Chromium (its color
conversion), never in which frame is shown.

If an export stops, the dialog says why and how many frames are finished; *Export* goes on from there while the dialog
is open and the film and settings are the same. A finished file that was not saved is kept too. More on graphics
problems: [World Studio ▸ When something goes wrong](world-studio.md#when-something-goes-wrong). In code,
`options.job` (an object of the caller) holds the finished frames; pass it again to continue.

### Overlays for Premiere Pro and other programs

A chart or lower third with a transparent ground goes to another video program as a sequence of PNG pictures:

1. Put the template alone in a scene. A chart page has its own ground: untick *Show the background* in Properties.
   Then *Sequence ▸ Export Video…*, format *PNG frames*, tick **Transparent background**. Note the frame rate.
2. Unpack the ZIP file into an empty folder.
3. In Premiere Pro: *File ▸ Import…*, choose the first picture, tick *Image Sequence*, then *Modify ▸ Interpret Footage*
   and set the same frame rate. Lay the clip on a track above your video.

After Effects and DaVinci Resolve import the same folder. MP4 has no transparency, the browser's encoder drops it in
WebM, and Premiere does not read WebM without an extra. ProRes 4444, one file with transparency, is planned as a package of its
own. Templates stay editable only here; the pictures are finished.

| In Premiere Pro or After Effects | Here |
| --- | --- |
| Essential Graphics, a motion graphics template | *Templates* and the named controls in Properties |
| Replace the CSV of a template | *Edit data…* |
| Brand kit, colors for a series | *Look* ▸ brand |
| Nested sequence, pre-composition | Composition |
| Razor `C`, selection `V`, in and out `I` `O`, `J` `K` `L`, ripple delete `Shift+Delete` | The same keys |

`scene/export.js ▸ exportScene(store, model, options)` is the programmatic entry; `scene/mux.js` writes the
containers (MP4: `ftyp`, `mdat`, `moov` with one sample per chunk; WebM: clusters at key frames plus cues).

## Data model

Stored as the document's project of kind `"scene"` ([file-format.md](file-format.md)): the model in
`document.json ▸ office`, media bytes in `office/scene/media/<id>.<ext>`, or, for [referenced media](#referenced-media)
(format 4), `path`, `size`, `hash` and `rel` on the media item and no archive entry.

```
{ version: 6, title, width, height, fps, background,
  tracks:  [{ id, kind: "video" | "audio", name, muted, hidden, locked }],   // top first
  clips:   { <id>: Clip },
  markers: [{ id, t, name, color }],
  range:   { in, out } | null,
  comps:   { <id>: { id, name, width, height, tracks, clips, markers,         // clips may use other comps
                     controls?, stretch?: { a, b }, tpl? } },                 // format 6: named controls, see below
  media:   { <id>: { id, kind, mime, name, duration, w, h, hasAudio, bytes | path, size, hash } },
  links:   { <mediaId>: { kind, name, version, doc?, path?, poster? } },      // format 5: linked 3D scenes (core/links.js)
  analysis: { <mediaId>: { transcript, shots, silence, beats, loudness, notes } } }   // source seconds; see Assistant

Clip { id, track, type: video | audio | image | world | text | shape | solid | adjustment | comp, name,
       start, dur,                 // seconds on the timeline, on the frame grid
       in, speed, media | comp,    // source offset, rate and source of media / composition clips
       x, y, sx, sy, rot, opacity, // animatable; x, y = center in sequence pixels (or in the parent's space)
       ax?, ay?,                   // format 3, animatable: anchor point in layer pixels from the content center
       volume, pan,                // animatable (audio and composition clips)
       remap?, collapse?,          // video and composition clips: time remap (animatable, seconds); comp: collapse
       crop, blend, mask, effects: [{ id, type, on, p }], tin, tout, fadeIn, fadeOut, muted,
       text: { … }, caption, shape: { … }, color,
       view?,                      // format 5, world clips: { scene, camera, transparent }; null = the scene's own
       // format 3, all optional:
       label?, link?, off?,        // label color "#rrggbb", link group id, disabled (neither seen nor heard)
       rev?,                       // format 4, sound clips: the source range plays backwards
       parent?, beh?, mblur? }     // parent clip id, behaviors [{ id, type: wiggle | loop | spin, prop, … }], motion blur
       // format 6, all optional (scene/extras.js):
       pin?, stick?, hug?,         // which point of the content sits at x, y; stuck to / as large as another layer
       rep?, matte?, mp?,          // repeater, matte { clip, mode }, motion path { d, p, orient }
       vals?, st?                  // composition clips: own values of the controls, natural length for stretching
Track { …, solo? }                 // format 3: while a track of a kind is soloed, the other tracks of that kind are silent / hidden
Animatable inside objects (format 3): crop.l/t/r/b, mask.x/y/w/h/feather, text.size/tracking/lineHeight/strokeW/color,
                                      shape.w/h/radius/strokeW/fill (paths "crop.l", "text.size", …)

Animatable value: a constant, or { kf: [Keyframe] } with
Keyframe { t, v,                   // seconds from the clip start, value
           e?,                     // easing of the leaving segment: "hold" | "ease" | "easeIn" | "easeOut" |
                                   //   "easeInOut" | "back" | "bounce" | "elastic" | [x1, y1, x2, y2]
           i?, o?,                 // format 2, numbers only: [speed, influence] of the entering / leaving handle
           b? }                    // format 2: true = broken tangents
```

Invariants (checked by `normalizeScene` and kept by every operation): clips of one track never overlap; `start`
and `dur` are multiples of `1 / fps`; a media clip never reads past its source; no composition reaches itself
through its clips; compositions carry no media or composition definitions of their own (both live in the model).

**Format 6** adds, all optional: in text `accent`, `color2`, `ang`, `caps`, `fitW`, `fitH`, the counter (`n`, `dec`, `grp`,
`pre`, `post`) and text animators `ani`; in shapes the kinds `path`, `arc` and `chart`, `trimS`, `trimE`, `trimO`, `dash`,
`fill2`, `grad` and `pic`; masks of the shape `path`; transitions with a `color`; and
`controls: [{ id, label, type: text | color | number | bool | choice | data | media, targets: [[clip id, path, change?]] }]`
on compositions. An absent field stays absent: a file of an older version loads unchanged and draws the same pixels
(tested), and an older OpenFini drops what it does not know.

**Format history and migration.** Version 1 was the first release. Version 2 adds, all optional: keyframe
tangents `i`, `o`, `b`; the `bounce` and `elastic` easings; nested compositions; `remap` and `collapse` on
composition clips; composition sound. Version 3 adds, all optional: the anchor point, keyframes inside crop, mask,
text and shape, time remapping of video clips, label colors, links, disabled clips, track solo, parenting, behaviors
and motion blur. A version 2 file loads unchanged; an older OpenFini drops the version 3 fields (keyframes inside
objects fall back to their defaults). `normalizeScene` migrates: a version 1 file loads unchanged and renders the
same frames (tested), cycles in foreign files are broken deterministically, and the model is saved as version 2.
An older OpenFini opening a version 2 file drops what it does not know (tangents become the plain easing of the
keyframe, nested composition clips stay) and keeps working.

### Operations (`scene/model.js`, all pure)

`addClip`, `placeMedia`, `updateClip`, `moveClip`, `moveClips`, `trimClip` (ripple), `splitClip`, `splitAll`,
`deleteClips` (ripple), `cutRanges`, `keepRanges`, `insertGap`, `closeGaps`, `slipClip`, `setSpeed`,
`duplicateClips`, `setKeyframe`, `removeKeyframe`, `setProp`, `addEffect`, `updateEffect`, `removeEffect`,
`setTransition`, `addTrack`, `removeTrack`, `updateTrack`, `moveTrack`, `addMarker`, `removeMarker`, `setRange`,
`addMedia`, `removeMedia`, `setAnalysis`, `precompose`, `describeScene`, `moveEffect`, `resetEffect`, `propValue`,
`mapAnimated`, `resolveClip`.

`scene/keyops.js` works on keyframe selections `[{ id, path, t }]` across clips and properties: `deleteKeys`,
`easeKeys`, `setKeyValue`, `retimeKeys` (move and scale in time), `reverseKeys`, `copyKeySel` / `pasteKeySel`,
`toggleAnimation` (the stopwatch), `keyTimesOf`. `scene/edit-ops.js` has the clip operations of the context menus:
`copyClips` / `pasteClips`, `reverseClip`, `freezeFrame`, `trimTo`, `gapAt`, `rippleDeleteGap`, `linkClips` /
`unlinkClips` / `linkedIds`, `duplicateTrack`, `arrangeClip`, `replaceMedia`. `scene/rig.js` has `propAt`
(behaviors), `setParent`, `parentMatrix`, `staggerClips`, `audioToKeyframes`, `beatMarkerTimes`.

A sequence is the root ("main") or a composition: `sequence(model, seqId)` returns it with the shared `fps`, `media`
and `comps`; every operation above works on it; `commitSequence(model, seqId, next)` (or `inSequence(model, seqId,
fn)`) writes it back, keeping media and compositions the operation added.

#### Curves (graph editor and assistant)

| Function | What it does |
| --- | --- |
| `animatedPaths(clip)` | The animated property paths of a clip (`x`, …, `remap`, `fx:<effect id>:<param>`). |
| `keyframesOf(m, id, path)` | `[{ t (timeline seconds), v, e?, in: [speed, influence], out, broken? }]`: the effective tangents, also where they come from an easing. |
| `setEasing(m, id, path, preset, { at })` | Preset on the keyframes at timeline time(s) `at` (null = all): `linear`, `easyEase`, `easyEaseIn`, `easyEaseOut`, `hold`, `ease`, `easeIn`, `easeOut`, `easeInOut`, `back`, `bounce`, `elastic` or `[x1, y1, x2, y2]`. |
| `setKeyframeTangents(m, id, path, t, { in, out, broken })` | Bezier tangents of the keyframe at `t`; unified keyframes mirror the speed. |
| `moveKeyframes(m, id, path, at, dt, dv)` | Moves keyframes in time (frame-snapped) and value. |
| `pasteKeyframes(m, id, path, keys, t)` | Pastes keyframes (times relative to the first) at `t`. |
| `editKeyframes(m, id, path, fn)` | Low level: `fn(track, clip) → track` with the pure helpers of `scene/keyframes.js` (`applyEasing`, `setTangents`, `tangentsOf`, `moveKeys`, `removeKeys`, `copyKeys`, `pasteKeys`, `speedAt`). |

#### Motion tools

| Tool | Where | What it does |
| --- | --- | --- |
| Animation presets | Clip menu ▸ *Animate*, *Effects* tab | One click: fade, slide from any side, zoom, pop, spin, blur in or out; Ken Burns, shake, pulse, float over the whole clip. The result is ordinary keyframes (`scene/motion.js`). |
| Behaviors | Properties ▸ *Behaviors*, *Animate ▸ Behaviors* | Expressions without code, on top of the keyframes: **wiggle** (smooth random motion: amount, frequency, seed), **loop** (repeat the keyframes after the last one: cycle, ping-pong, offset to continue), **spin** (units per second). Deterministic: the same frame always looks the same, in the preview and the export. |
| Parenting and null objects | Properties ▸ *Parent*, *Animate ▸ Parent To*, *Null object* | A child moves, turns and scales with its parent (any picture clip, on screen or not). Parenting and unparenting keep the look at the playhead (values are converted). A null object is an invisible layer that only carries children. |
| Sequence layers | Several clips ▸ *Sequence layers…* | Starts the clips one after another (a delay between starts, or end to start with an overlap), by track, by time or in selection order. |
| Motion blur | Properties ▸ Transform, *Animate ▸ Motion Blur* | The layer is the average of eight sub-frames over a 180° shutter (half a frame), only while it moves; static frames stay sharp. |
| Animate with sound | *Animate ▸ Animate with Sound…* | Bakes the loudness of a sound clip into keyframes of scale, opacity, rotation or position (one per frame, fast attack, smooth release); edit them like any keyframes. |
| Beat markers | Clip menu ▸ *Add Markers at Beats* | Analyses the sound (tempo and beats, worker pool) and puts a green marker on every beat; cuts and keyframes snap to them. |
| Speed ramps, reverse, freeze frame | Clip menu ▸ *Speed and Time*, Properties ▸ Time | Video and composition clips: *Reverse* plays backwards (the linked sound of the same file turns with it; a sound clip can be reversed on its own), *Freeze Frame* holds the frame at the playhead for the rest of the clip, *Time remapping* keyframes the source time (with Bezier easing in the graph editor for ramps). |
| Masks, crop, text and shape animation | Properties | The mask's edges and feather, the crop, text size / color / spacing and shape size / fill are keyframeable like the transform. |

## Effects browser

*Effects* tab of the left panel: every effect (by group), the transitions (at the start / end) and the animation
presets (in / out / continuous) in one searchable list. Drag an item onto a clip in the timeline, or double-click it
(Enter) to apply it to the selected clips. The star keeps an item in *Favorites* (stored on this device).

In Properties the **effect stack** applies top to bottom: each effect folds, turns on and off, moves up and down,
resets to its defaults and is removed; its parameters have keyframe controls.

## Compositions

| Function | What it does |
| --- | --- |
| `precompose(seq, ids, name)` | Moves clips (sound included) into a new composition; works in any sequence. Returns `{ model, id, comp }`. |
| `addComp(m, { name, width, height })`, `updateComp(m, id, patch)`, `removeComp(m, id)` | Create, rename / resize, delete (with the clips that use it). |
| `placeComp(seq, compId, { start, track })` | A composition clip of the composition's length; refused when it would make a cycle. |
| `setTimeRemap(seq, id, on)` | Time remapping of a composition clip on (keyframes reproduce the timing) or off; then animate `remap` like any property. |
| `updateClip(seq, id, { collapse })` | Collapse transformations on / off. |
| `compRefs(comp)`, `compReaches(comps, a, b)`, `wouldCycle(m, seqId, compId)`, `compUsage(m, compId)` | Nesting queries and cycle detection. |
| `evaluate.js ▸ sourceTime(clip, local)`, `flattenAudio(m, { seq })` | Source time of a clip (speed or remap); the sound of a sequence with compositions resolved. |

Example for a tool: "ease the opacity animation of the title":
`setEasing(seq, titleId, "opacity", "easyEase")`, then `ui.commitSeq(…)` in the workspace (or `ui.commit(…)` with
`commitSequence` when editing a composition that is not on the timeline).

`cutRanges(model, [[t0, t1], …])` removes time ranges from every unlocked track and closes the gaps. It is the
primitive behind "remove the silences" and "cut by transcript".

## Render pipeline

```
model ──frameState(model, t)──▶ layers ──compositor.render(ctx, …)──▶ canvas
                                              ▲
                              provider.source(mediaId, time, clip)
                viewer: playing <video> elements        export, tools: exactly seeked frames
```

- `scene/render.js` draws the layers. Layers that need only canvas features go straight to the target; layers with
  pixel effects, glow, a mask or a wipe go through a scratch canvas.
- `scene/media.js` is the media store: object URLs, one `<video>` per clip for playback, one per media item for
  exact frames (requests are serialized), sequential WebCodecs readers for the export (`frameAt(id, t, { fast })`),
  a decoded-frame cache for time-remapped clips while playing (every frame a decode run passes is kept at preview
  size, up to 120 per file, filled ahead in the direction the source runs, so a reversed clip decodes each group of
  pictures once), decoded audio buffers, waveform peaks, thumbnails.
- `scene/frames.js ▸ renderExact` captures every source as a bitmap first, so two clips of the same file at
  different times each get their own frame.
- Compositions render recursively (up to `MAX_NESTING` = 16 levels, a guard: cycles cannot exist): into a canvas of
  the composition's size, drawn like a picture; with *collapse* straight into the parent with the clip's transform.
  Frames of compositions without video (also through nesting) are cached per compositor (4 frames, keyed by
  composition, source time, size and frame; dropped when the compositions or the media change). Exact frames
  (`frames.js`) key sources by clip and source time, so a composition used twice at different times is right.
- `scene/view.js` owns the frame loop: one `requestAnimationFrame` loop while playing, one frame per change
  otherwise. While playing, the audio context's time is the clock.

**Version 5** adds the media kind and clip type `world` (the media bytes are a whole World document) and `links`. An
older OpenFini drops 3D scene clips when it opens such a file. In live collaboration links travel without file paths.

## Assistant

The Vibe assistant edits scenes natively: 67 tools in four groups, each write call one undo step named
"Vibe: …", every result readable data (ids, times, one line per clip). In the Scene Studio the compact tool list shows
these groups; the studio guide `studio-guide-scene` explains the model to the assistant and to `plan_work` sub-agents
(studio `scene`).

| Group | Tools | What they do |
| --- | --- | --- |
| Scene | `scene_describe`, `scene_catalog`, `scene_new`, `scene_set_format`, `scene_track`, `scene_import_media`, `scene_place_media`, `scene_add_layer`, `scene_move_clips`, `scene_trim_clip`, `scene_split`, `scene_delete_clips`, `scene_set_speed`, `scene_update_clips`, `scene_transition`, `scene_keyframes`, `scene_set_easing`, `scene_precompose`, `scene_effect`, `scene_audio`, `scene_markers`, `scene_cut_ranges`, `scene_captions`, `scene_captions_export`, `scene_render_frame`, `scene_show`, `scene_export`, `scene_templates`, `scene_add_template`, `scene_controls`, `scene_make_control`, `scene_look`, `scene_chart_data` | Inspect (compact summary, full detail of chosen clips), edit tracks and clips, keyframes with easing (and `scene_set_easing` for existing keys, like the graph editor), pre-compose clips into a nested composition, effects, masks and blend modes, sound (dB, pan, fades, EQ, loudness normalization), markers, captions (create, import SRT/VTT, edit, style, export), look at frames (one frame or a numbered contact sheet), export (asks first), the look of the film, chart data from a spreadsheet; a web address is only read again after the user has confirmed it |
| Scene understanding | `scene_transcribe`, `scene_set_transcript`, `scene_transcript`, `scene_detect_shots`, `scene_analyze_audio`, `scene_sample_frames`, `scene_index_note`, `scene_search` | Transcript with word times, shots, silences, loudness, tempo and beats, sampled frames for the vision model, the searchable index |
| Scene motion | `scene_parent`, `scene_behavior`, `scene_stagger`, `scene_keyframe_edit`, `scene_clip_time`, `scene_link`, `scene_effect_order`, `scene_animate_with_sound`, `scene_beat_markers`, `scene_text_motion`, `scene_draw_path`, `scene_add_chart`, `scene_repeat`, `scene_matte`, `scene_motion_path` | Parenting and null objects, behaviors (wiggle, loop, spin), sequence layers, keyframe selections (move, scale, reverse, delete, ease, value), reverse / freeze / remap, links, effect order and reset, sound-driven keyframes, beat markers; text per letter, word or line and counting numbers, drawn and morphing paths, charts, repeaters, track mattes, motion paths |
| Scene automation | `scene_cut_transcript`, `scene_remove_silences`, `scene_remove_fillers`, `scene_auto_captions`, `scene_highlight_reel`, `scene_reframe`, `scene_animate_clip`, `scene_title`, `scene_lower_third`, `scene_slideshow`, `scene_beat_cuts` | Edits driven by the analysis and motion presets; everything they create is ordinary clips and keyframes the user can edit |

Skills: `rough-cut-from-transcript`, `video-captions`, `social-cutdowns`, `title-animation`, `lower-third`,
`photo-slideshow`, `beat-synced-edit`, `video-summary`, `scene-from-templates`, `data-story-video`, `finance-explainer`, `drawn-animation`. 3D scenes are made and
animated in the World Studio and arrive here as clips; the skills say so. Right-click on the viewer or the timeline ▸ **AI**: describe
this moment, animate the selection, add captions, remove silences and filler words, make a vertical version,
summarize the video (and a custom instruction).

### Understanding footage

Analysis results live in `model.analysis[<mediaId>]` in **source seconds** of that media item, so they stay valid
after any edit: the tools map them through the clips that use the item (`ai-auto.js ▸ timelineWords`,
`sourceRangesToTimeline`).

| Analysis | How | Stored as |
| --- | --- | --- |
| Transcript | The sound is decoded, mixed to 16 kHz mono, cut into chunks of at most 28 s at pauses and sent to a **batch** speech engine (`stt` kind with `transcribe`, [engines.md](engines.md)); a local engine is preferred, an online one asks first. Word times come from the engine; a text-only result gets estimated word times (flagged `estimated`). Without a batch engine the tool says so: the built-in system recognizer only listens to the microphone. `scene_set_transcript` stores a transcript or subtitle file the user has. | `transcript { engine, lang, estimated, words [{ t0, t1, w }], segments [{ t0, t1, text }] }` |
| Shots | Frames sampled at 2 to 4 per second (64 × 36 px, the media element seeks), compared in the worker pool (job `scene.shots`): 70 % RGB histogram chi-square distance, 30 % mean luma difference; a cut where the distance is a local maximum above median + 6 × MAD (at least 0.18) and at least 0.6 s after the previous one | `shots [{ t0, t1, score }]` |
| Sound | Worker job `scene.audio` on 16 kHz channels: RMS levels per 20 ms, silences below an automatic threshold (30 % from the 15th to the 85th percentile, -60 to -20 dBFS); integrated loudness per ITU-R BS.1770 (K-weighting, 400 ms blocks, absolute and relative gates) and sample peak; spectral-flux onsets, tempo from the onset autocorrelation with a prior around 120 BPM, beats by dynamic programming | `silence [[t0, t1]]`, `loudness { integrated, peak, threshold }`, `beats { bpm, confidence, times, onsets }` |
| Frames | `scene_sample_frames` hands the vision model a numbered contact sheet (source or timeline seconds, evenly spread or one per shot); the model writes what it sees back with `scene_index_note` | `notes [{ t0, t1, text }]` |

**Search.** `scene_search` ranks transcript segments, visual notes, markers and captions (folded tokens, stop words
for English and German, prefix matches, a bonus for the whole phrase) and returns source and timeline ranges for each
hit; a hit that was cut out of the edit has an empty timeline list.

**Timeline silences.** `scene_remove_silences` cuts only where every audible clip is silent: each audio clip with a
silence analysis contributes its sound ranges, a clip without one counts as sound (unless `ignoreUnanalysed`, for
music beds), muted clips and tracks are ignored.

### Engineering

`scene/ai-ops.js` (editing), `scene/ai-auto.js` (transcript, silences, fillers, captions, index) and
`scene/motion.js` (presets, slideshow, beat cuts, reframe, highlight reel) are pure: `(model, args) → { model,
result }`, unit-tested without a browser. `scene/analysis.js` holds the algorithms (also pure; the worker jobs call
it). `scene/ai-runtime.js` is the browser side: the active scene and its media store (the workspace's, or its own
when the scene is not mounted), exact frames and contact sheets, decoding, frame sampling, the speech engines, import
and export. The tool definitions (`vibe/tools/scene.js`, `vibe/tools/scene-understand.js`) load with Vibe and import
the logic on the first call.

## Files

| File | Role |
| --- | --- |
| `studios/scene.js`, `commands/scene.js` | Registration, menus, commands (the only start-up code is the registration) |
| `scene/host.js` | Mounts the workspace per document, start screen, `newScene` |
| `scene/view.js` | Workspace: bin, viewer, transport, keyboard, the instance API |
| `scene/timeline.js`, `scene/inspector.js` | Timeline canvas, keyframe rows, scroll bars and gestures; properties panel |
| `scene/actions.js`, `scene/menus.js`, `scene/browser.js`, `scene/props.js` | Actions of the menus, keys and commands; context menus; effects browser; property labels |
| `scene/keyops.js`, `scene/edit-ops.js`, `scene/rig.js`, `scene/ai-motion.js` | Keyframe selections; clip operations; parenting, behaviors, stagger, sound-driven keyframes; the motion tools of the assistant (pure) |
| `scene/graph.js` | Graph editor (loaded on first use) |
| `scene/extras.js`, `scene/type.js`, `scene/paths.js`, `scene/chart.js`, `scene/draw.js`, `scene/text-motion.js` | Format 6: normalizers; text layout and animators; path geometry; charts; drawing and layout of layers; text presets on clips (pure) |
| `scene/path-tool.js`, `scene/inspector-motion.js` | Points and handles in the viewer; the motion design sections of Properties |
| `scene/controls.js`, `scene/templates/`, `scene/template-panel.js` | Named controls; the templates, their kit and files; the library |
| Adapter seam | `timeline.js` (`ui.objects`), `graph.js` (`ui.graphText`) and `keyops.js` (`propsOf`) also edit World animation through `world/anim-adapter.js`, which shows a World scene as a sequence and turns changes back into World operations |
| `scene/model.js`, `scene/keyframes.js`, `scene/evaluate.js` | Pure model, animation and frame evaluation |
| `scene/render.js`, `scene/gl.js`, `scene/effects.js` | Compositor, WebGL pass, effect registry |
| `scene/media.js`, `scene/audio.js`, `scene/frames.js` | Media store, audio engine, exact frames |
| `scene/media-refs.js` | Referenced media: fingerprint, where to look for a file, reading it back, folder matching (pure apart from the injected reader) |
| `scene/world-link.js`, `scene/world-frames.js`, `scene/world-ui.js` | 3D scenes: packing, facts and operations (pure); drafts, cache and final frames; editing and updating the original |
| `scene/export.js`, `scene/mux.js`, `scene/gif.js`, `scene/export-dialog.js` | Export, containers, GIF, dialog |
| `scene/demux.js`, `scene/decode.js` | Container readers (MP4 / MOV, WebM / MKV) and the sequential WebCodecs frame reader (export, playback cache) |
| `scene/captions.js` | SRT / VTT, captions |
| `scene/analysis.js`, `scene/ai-ops.js`, `scene/ai-auto.js`, `scene/motion.js` | Assistant: analysis algorithms, editing operations, transcript-driven edits, motion presets (pure) |
| `scene/ai-runtime.js`, `scene/ai-menu.js` | Assistant: browser side of the tools; right-click ▸ AI |
| `vibe/tools/scene.js`, `vibe/tools/scene-understand.js`, `vibe/tools/scene-motion.js`, `ai/skills-scene.js` | Tool definitions (four groups) and skills |
| `tests/scene/` | Model, keyframes, evaluation, effect math, containers, GIF, WAV, captions, analysis, every assistant tool's logic; `curves.test.js`: Bezier evaluation, tangent serialization and migration, graph operations, nesting, cycles, time remap, composition sound |

## Limits

- Export speed: files the WebCodecs path cannot read (fragmented MP4, Ogg, codecs without a decoder, laced
  Matroska video) are seeked frame by frame, about real time for HD. Two clips of the same file at different times in
  one frame restart its decoder for each, which is slower than one clip.
- Changing a clip's speed changes the pitch of its sound. Reverse playback in the viewer is not supported (J steps
  back). A reversed video turns its linked sound with it (same file, same range); a speed ramp or a hand-made time
  remap does not carry over to the sound.
- Time-remapped video clips play from a decoded-frame cache at preview size (640 px wide); until the cache has a
  frame (the first moment after starting, a jump), the player is seeked as before. Paused frames and the export are
  exact.
- Parenting converts keyframes with the parent's transform at the playhead (as After Effects does); a parent that
  is itself animated keeps the child's motion relative to it. Motion paths are edited by dragging keyframe points;
  the path between them follows the X and Y curves. A drawn motion path has curves with handles.
- A chart draws up to 60 rows. The copies of a layer share its effects; up to 400 copies. A text animator works on
  letters as the browser sees them (joined scripts such as Arabic should move by word). Right-to-left text and vertical
  text were not checked with the animators.
- Motion blur uses eight sub-frames of the transform (not of the video's own motion) and costs about eight times
  the drawing of that layer.
- Animate with sound and beat markers decode the whole sound in this window; very long files take a moment.
- Time-remapped compositions are silent (their sound would need resampling); compositions at normal or changed
  speed play their sound (pitch follows the speed).
- The graph editor shows the properties of one clip (the first selected). Color keyframes are listed but edited in
  Properties; tangents apply to number properties only.
- In the viewer, a composition used twice at the same moment shares one video player per clip during playback (the
  export is exact); with *collapse transformations* the nested layers' blend modes apply inside the composition's
  result, not against the layers below it.
- Referenced media is desktop-only (the browser embeds); after a restart files outside the common user folders need
  *Find Missing Media…* once per session. Older versions drop referenced items (embed the media before handing a
  project to someone on an older version).
- Editing together (collaboration, *Share as linked live document*): clips, tracks, markers, compositions and the
  sequence settings are records of `scene/collab.js` (last writer wins per clip; two people editing different clips
  merge); media travels as chunk records and appears for the others when it has arrived, which takes a while for
  large video. Analysis results larger than 64 KiB stay local. Other members' playheads and selections are not shown.
- Not verified on real hardware: Safari, Firefox, the desktop app on all three systems, long sequences (above ten
  minutes), 4K export.
- Assistant: transcription needs a batch speech engine (an extension such as a Whisper WebAssembly build); OpenFini
  ships none, and the system recognizer cannot read files. Shot detection seeks the source (about one to two minutes
  for ten minutes of video) and finds hard cuts, not slow dissolves. Beat tracking assumes a steady tempo. Reframing
  uses a focus point or keyframed focus track the assistant chooses from sampled frames; there is no automatic face
  or object tracking. The assistant tools are unit-tested on the model; a browser smoke test covered import, placing,
  titles, a contact sheet and the sound analysis job in a worker. Not verified on real footage: shot detection on
  long videos, transcription with an installed engine, export through the tool, URL import, the right-click menu.
