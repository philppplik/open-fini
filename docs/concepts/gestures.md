# Concept: gestures for trackpad, mouse, pen and touch

Status: **plan**, nothing built. Read from the code of 1.4.0-beta.5 on 2026-12-30. No gesture was tried on a real trackpad, pen or
touch screen for this page; what needs a person is listed [below](#testing).

**In one sentence:** the same movement of the hand does the same thing in every studio, and one shared input layer makes sure of it.

## What works today

"Pinch" on a trackpad reaches a web page as a wheel event with `ctrlKey` set, so a studio that zooms with `Ctrl` + wheel also gets the pinch.

| Studio | Two-finger scroll | Pinch on a trackpad | Mouse | Touch | Pen |
| --- | --- | --- | --- | --- | --- |
| Vector, Pixel, Layout (`ui/canvas-view.js`) | Pans | Zooms at the pointer | `Ctrl` + wheel, middle button, `Space` + drag | Two fingers zoom and pan, one finger uses the tool | Pressure for Pixel brushes. **A resting hand starts a pinch or draws** |
| Whiteboard (`office/board/view.js`) | Pans | Zooms at the pointer, about 5 × slower than Vector | Same | Two fingers zoom and pan | Pressure; once a pen was seen, one finger pans |
| Proto (`proto/workspace.js`) | Pans | Zooms at the pointer | Same | **No pinch, no pan with fingers** | As a mouse |
| Slides (`office/slides/view.js`) | Nothing | **Nothing**: the slide always fits | No zoom at all | Moves objects | As a mouse |
| Document (`ui/office/editor.js`) | Page scrolls | **Not handled**: a browser zooms the whole app | Buttons for zoom | Scrolls | As a mouse |
| Spreadsheet (`office/sheet/view.js`) | Scrolls | Zooms **10 % per event, not at the pointer**: jumps | `Ctrl` + wheel | Scrolls, no pinch | As a mouse |
| Scene timeline and curves (`scene/timeline.js`, `graph.js`) | Pans | Zooms at the pointer, about 8 × slower than Vector | `Ctrl` or `Alt` + wheel | **No pinch** | As a mouse |
| Scene viewer (`scene/view.js`) | Nothing | **Nothing** | No zoom of the picture | Moves objects | As a mouse |
| Sound timeline (`sound/arrange/`) | Scrolls | Zooms at the pointer | `Ctrl` + wheel; `Alt` + wheel row height | Two fingers zoom, one scrolls | As a mouse |
| World (`world/tools.js`) | Orbits. **A purely vertical scroll with whole numbers counts as a mouse wheel and zooms** | Zooms the view, not at the pointer | Wheel zooms, middle button or `Alt` + drag orbits | **No way to orbit, pan or zoom with fingers** except the small axis gizmo | As a mouse |
| Node editors (`ui/nodes/view.js`) | Pans, a fast scroll (40 px and more) zooms | Zooms at the pointer | Wheel zooms | One finger pans, **no pinch** | As a mouse |
| Code preview (`ui/code/preview.js`) | Page scrolls | **Not handled** | Menu for zoom | Page scrolls | As a mouse |
| Vibe picture (`ui/vibe/panel-canvas.js`) | **Zooms** instead of panning | Zooms at the pointer | Wheel zooms, drag pans | One finger pans, no pinch | As a mouse |

**Gaps in short**

1. At least six different zoom speeds for one and the same pinch (factor per step from 0.0015 in Scene to 0.012 in Vector).
2. Only Vector, Pixel, Layout, Whiteboard and the Sound timeline can be pinched on a touch screen; World can hardly be used by touch.
3. No tap for undo, no rotation of the view, no smart zoom anywhere.
4. The setting for "wheel zooms" exists in the code (`prefs.wheelZoom`), but no switch sets it and only one canvas reads it.
5. Only the Whiteboard ignores a resting hand.

## What we want

| Movement | Trackpad | Touch | Mouse | Pen | Result |
| --- | --- | --- | --- | --- | --- |
| Zoom | Pinch | Two fingers | `Ctrl` + wheel | Fingers | At the pointer or between the fingers, same speed everywhere |
| Pan | Two fingers | Two fingers | Middle button, `Space` + drag, `Shift` + wheel | Fingers, once a pen was seen | The page follows the hand exactly |
| Smart zoom | Not on Windows, see below | Double tap with two fingers | `Shift+1` and `Shift+2` | | To the object under the pointer, again: back |
| Undo, redo | | Tap with two, three fingers | | Tap with fingers | A short sign says what was undone |
| Rotate the view | Turn two fingers (macOS only) | Turn two fingers, starts after 12° | `R` + drag | Turn two fingers | Vector, Pixel and Whiteboard; snaps to 0°; a small compass resets it |
| Orbit | Two fingers | One finger on empty space | Middle button | One finger | World only |
| Menu | Click with two fingers | Press and hold (exists) | Right button | Pen button | Same menu |
| Color from the picture | | Press and hold with a paint tool | `Alt` + click (exists) | Same | Pixel, Vector |
| Eraser | | | | Other end of the pen | Pixel, Whiteboard |

Undo by tap follows Procreate: two fingers undo, three redo ([handbook](https://help.procreate.com/procreate/handbook/interface-gestures/gestures)).
A tap means: all fingers down within 80 ms, up within 250 ms, less than 10 px of movement. Only on the canvas, never on panels or text fields.

**No gesture is the only way.** Everything here also has a key, a button or a menu entry.

## Systems

| | Trackpad pinch | Rotate and smart zoom | What the system keeps for itself |
| --- | --- | --- | --- |
| Windows, app and Chrome, Edge | Wheel with `ctrlKey` | Not delivered to pages | Three and four fingers: [apps and desktops](https://support.microsoft.com/help/17206) |
| Firefox | Wheel with `ctrlKey` | Not delivered | As the system |
| macOS, app and Safari | `gesturestart`, `gesturechange` with `scale` and `rotation`; since [2021](https://bugs.webkit.org/show_bug.cgi?id=145214) also a wheel with `ctrlKey` | Rotation yes; smart zoom not known | Three and four fingers, two-finger swipe from the edge; [Apple's list](https://support.apple.com/102482) |
| Linux app (WebKitGTK) | **Reported as not delivered** ([bug 272396](https://bugs.webkit.org/show_bug.cgi?id=272396), open) | No | Depends on the desktop |
| iPad | Touch events; trackpad pinch uncertain | Touch | Home bar, four and five fingers |

Consequences: three and four fingers are **never** used on a trackpad. On Linux the zoom keys and the zoom button must be easy to find; a repair
in Rust (GTK's own pinch signal) is a separate, later package. On macOS a pinch may arrive twice, as gesture and as wheel: the layer takes the first kind it
sees and ignores the other until the hand lifts.

## Conflicts

| With | Rule |
| --- | --- |
| Zoom of the browser | The layer stops it over a canvas. Over panels a pinch does nothing instead of enlarging the whole app; `Ctrl` + `+` stays with the browser |
| Swipe back in the browser | `overscroll-behavior: none` is set already; canvases stop sideways scrolls |
| Scrolling a page of text | Document, Code and lists keep normal scrolling. Only a pinch is taken |
| Mouse wheel or trackpad? | Pages cannot know for certain. A wheel with sideways movement, with fractions or in steps below 40 px counts as a trackpad, and the decision stays for the whole movement. The profile can fix it |
| `Ctrl` really pressed | Same result as a pinch, but one notch of a wheel is one zoom step of 20 % |
| World tools that use the wheel | While such a tool runs, the wheel belongs to it, a pinch still zooms |
| Undo tap and pinch | A movement over 10 px makes it a pinch, for good |
| Magnifier of the system, switch control | We never stop events outside the canvas |

## One layer for all studios

`app/src/ui/input/gestures.js`, about 6 KB, loaded with the first canvas, not at start-up. The recognizer is pure (events with times in, gestures out),
so it is tested without a browser.

```js
const stop = attachGestures(stage, {
  camera: { get, zoomAt(x, y, factor), panBy(dx, dy), rotateBy?(deg), fit?(point) },
  claims: (event) => false,      // true: the studio wants this wheel or finger itself
  busy: () => false,             // a stroke or a drag is running
  cancel: () => {},              // a second finger came down: take the stroke back
});
```

Every studio keeps its own camera and only hands it over. The layer owns speed, direction, tap times, palm rejection and the profile.

## Settings

*Settings ▸ Input*, in this order: a profile, then the single choices it sets, then a field to try them out.

| Profile | Wheel | Two fingers | One finger | For |
| --- | --- | --- | --- | --- |
| **Automatic** (default) | Pans, `Ctrl` zooms | Pan | Tool; pans once a pen was seen | Everybody |
| Mouse | **Zooms** | | Tool | People from CAD, 3D, maps |
| Trackpad | Pans, never guessed as a mouse | Pan, orbit in World | Tool | Laptops |
| Pen and tablet | Pans | Pan, tap for undo | **Only pans** | Drawing |

Single choices: wheel zooms or pans, zoom speed (50 to 200 %), direction of zoom, taps for undo, rotate the view, fingers draw. Existing files and shortcuts do not
change. The three gestures people need most appear once as a small hint at the first canvas, with *Got it*.

## Skills, assistant, command line

A skill `gestures` answers "how do I zoom on my laptop"; `show_me` gets a guide *Zoom and move around*; the assistant can set a profile with the existing
settings tool. `ofini` and MCP have no canvas, so nothing there.

## Testing

| Without hardware | Only a person |
| --- | --- |
| Recorded event lists (trackpad pinch, wheel with 120 steps, touch with two pointers, pen plus palm) through the recognizer | How fast feels right |
| Journeys with synthetic wheel events and `Input.dispatchTouchEvent` in Chrome: the point under the fingers stays within 1 px | Windows precision trackpad, a MacBook, an iPad, a pen display |
| One test for all studios: the same pinch gives the same zoom factor (± 2 %) | A palm on glass |
| | Pinch in the macOS app: gesture, wheel or both |

A hidden page *Help ▸ Diagnostics ▸ Input recorder* writes only event types, numbers and times to a file, so that testers can send a recording that becomes a test.

## Packages

| # | Package | Done when | Files | Size | Risk |
| --- | --- | --- | --- | --- | --- |
| G1 | Shared layer; Vector, Pixel, Layout, Whiteboard, Proto, node editors | Same pinch, same factor in all; Proto and node editors zoom with two fingers; a drawing stroke is taken back when a second finger lands | `ui/input/gestures.js`, the views above | M | Medium: a canvas loses an old habit. Keep the journeys green, one studio per commit |
| G2 | Scene, Sound, Spreadsheet, Document, Slides, Code preview, Vibe picture | Spreadsheet and Document zoom at the pointer without jumps; Slides and the Scene viewer can be zoomed | their views | M | Slides needs a camera first |
| G3 | World by touch, pinch at the pointer, no guessing by whole numbers | Orbit, pan and zoom with fingers only | `world/tools.js`, `world/camera.js` | S | Low |
| G4 | Taps for undo and redo, palm rejection everywhere, pen eraser | A palm never leaves a mark in the recorded lists | `gestures.js`, brushes | S | Undo by accident: the sign offers *Redo* |
| G5 | *Settings ▸ Input* with profiles and a place to try, input recorder, guide, skill, wiki | A profile works at once in every open studio | `settings-dialog.js`, `guide/guides.js` | S | Low |
| G6 | Rotate the view in Vector, Pixel and Whiteboard | Rulers, guides, snapping, text editing and export are right at 0°, 30° and 90° | `core/viewport.js`, `canvas-view.js` | L | High: every overlay assumes an upright view |
| G7 | Pinch in the Linux app | Works on GNOME with a trackpad | `src-tauri/src/lib.rs` | S | Unknown until tried on a machine |

Order: G1, G2, G3, G5, G4. G6 and G7 only after people used the rest.
