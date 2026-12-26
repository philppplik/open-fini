# Scene Studio

The Scene Studio is OpenFini's video editor and motion design tool. Cut video and sound on a timeline, animate text,
shapes and pictures with keyframes, add effects and transitions, and export MP4, WebM, GIF, PNG frames or WAV.
Everything runs on your device.

## Getting started

- **Open the studio:** the header's *More* menu, *Studio ▸ Scene*, or the command palette. Add it to the header in
  *Settings ▸ Studios* to get an `Alt` shortcut.
- **New scene:** the start screen offers a blank sequence (Full HD), vertical and square formats, an animated title
  and a lower third. *File ▸ New…* in the studio creates a blank sequence.
- **Templates:** the start screen and the *Templates* tab show ready animations. Pick one, then change its words, colors
  and values in Properties. *Single assets* in the same tab are parts for any film: figures, arrows, speech bubbles,
  counters, charts.
- **Films about numbers:** the group *Finance and business* has charts, tables, chapter pages, notices and overlays that
  belong together. *Look* above the templates sets one style (Night, Paper, Sober, Loud) and your brand for the whole
  film. *Edit data…* in Properties takes pasted cells, a CSV file, an open spreadsheet or a web address.
- **Add media:** *Import media…* in the Media panel, or drop video, audio and image files. Drag an item to the
  timeline, or double-click it to add it at the playhead. A video with sound becomes a video clip and an audio clip.
- **Save:** *File ▸ Save* writes an `.ofini` file that contains the scene and its media.

## The workspace

| Area | Use |
| --- | --- |
| Media / Templates / Effects (left) | Imported files; buttons for Text, Shape, Solid, Adjustment layer and Null object. The *Effects* tab lists every effect, transition and animation preset: search, favorite, drag onto a clip |
| Viewer (center) | The picture at the playhead; drag a layer to move it, a corner to scale, the top handle to rotate |
| Properties (right) | Everything about the selected clip, or the sequence format when nothing is selected |
| Timeline (bottom) | Video tracks on top (upper = in front), audio tracks below. Scroll bars both ways, a zoom slider, track heights (drag a header's bottom edge) and keyframe rows under clips (U); drag the bar above the tools to resize it |

## Editing

| Task | How |
| --- | --- |
| Play and stop | `Space`, or `J` `K` `L` |
| Step one frame | `Left` / `Right` |
| Cut | `C` for the razor, or `Ctrl+K` to split at the playhead |
| Trim | Drag a clip edge; hold `Alt` to pull the later clips along |
| Delete and close the gap | `Shift+Delete` |
| Mark a range | `I` and `O`; `'` removes the range and closes the gap |
| Marker | `M` |
| Snapping | `S` |

Right-click anything (clips, track headers, empty track space, the ruler, keyframes, the viewer) for the commands editors share: split, trim to playhead, speed / duration, reverse, freeze frame, link, label color, add effect or transition, track options and more. `Ctrl+C` / `Ctrl+V` copy and paste clips or keyframes, `Alt+Left` / `Alt+Right` nudge, `Shift+J` / `Shift+K` jump between keyframes, `Ctrl+R` opens speed / duration.

The full list is in `docs/scene-studio.md` in the repository.

## Animation

Click the diamond next to a property (position, scale, rotation, opacity, volume, effect values) to add a keyframe
at the playhead. Move the playhead, change the value, and OpenFini animates between the two. With the playhead on a
keyframe, *Easing* chooses how the motion starts and ends. Text clips have ready-made animations (*Animate in* and
*Animate out*), clips have transitions at both edges.

Every animatable property also has a **stopwatch** (animation on / off) and arrows to jump between its keyframes. Crop, mask edges and feather, text size and color, shape size and fill, the anchor point and effect values animate too.

**Motion tools:** one-click animation presets; behaviors (wiggle, loop, spin) that move a layer without keyframes; parenting to another layer or a null object; *Sequence layers* to stagger clips; motion blur; *Animate with Sound* (keyframes follow the loudness of a sound); beat markers; reverse, freeze frame and speed ramps (time remapping) on video clips. Drag the squares of the motion path in the viewer to move position keyframes.

### Graph editor

`Shift+F3` (or *View ▸ Graph Editor*, or the curve button above the timeline) shows the selected clip's animation as
curves, as in After Effects or DaVinci Resolve:

- Switch between the **value graph** and the **speed graph**; *Normalize* gives every curve the full height.
- Click a keyframe to select it, drag it in time and value (`Shift` = one direction), drag empty space to select
  several. Double-click a curve to add a keyframe.
- Drag the **handles** of a selected keyframe to shape the curve; hold `Alt` (or tick *Broken*) to move the two
  sides independently.
- **Easing:** *Linear*, *Easy ease* (`F9`, `Shift+F9` for in, `Ctrl+Shift+F9` for out), *Hold*, and ease, overshoot,
  bounce, elastic or your own cubic-bezier under *Easing…*.
- Type exact times, values, speeds and influences in the fields; `Ctrl+C` / `Ctrl+V` copy keyframes to the playhead;
  `F` fits the view.

## Compositions

A composition is a small sequence used as one clip: an animated logo, a lower third, a group of clips with one
effect on top.

- **Pre-compose** (*Clip* menu) turns the selected clips into a composition; *New Composition* (*Sequence* menu, or
  the plus under *Compositions* in the Media panel) starts an empty one.
- **Double-click** a composition clip (or the composition in the Media panel) to open it in its own tab. The path
  above the timeline (Main › Intro › Logo) leads back.
- Drag a composition from the Media panel to the timeline to use it again; changes show everywhere it is used.
  Compositions can contain compositions, but never themselves.
- On a composition clip: move, trim, speed, transform, effects, masks and blend modes like any clip; its sound plays
  along. *Time remapping* lets you keyframe which moment is shown (speed ramps, reverse, freeze frames).
  *Collapse transformations* draws its content sharp at any size and without cutting it off at its frame.

## Effects

Color grade, looks, chroma key (green screen), blur, glow, drop shadow, duotone, vignette, posterize, film grain,
masks and blend modes for pictures; equalizer, compressor, low cut, high cut and noise gate for sound.

## Captions

Import `.srt` or `.vtt` subtitles to get caption clips on a *Captions* track. The export dialog saves the captions
as `.srt` or `.vtt`; they are also part of the exported picture.

## Export

*Sequence ▸ Export Video…*: MP4 (H.264), WebM (VP9), animated GIF, a PNG image sequence, the sound as WAV, or the
current frame as PNG. *Transparent background* with PNG frames gives an overlay that Premiere Pro, After Effects and
DaVinci Resolve import as an image sequence. The dialog only offers what your browser can encode. Chromium-based browsers and the desktop
app on Windows export every format; other browsers may lack MP4 or sound in MP4.

## Working with the assistant

Vibe edits scenes with the same tools you use: it reads the timeline, cuts, trims, animates, adds titles, lower
thirds and captions, mixes the sound and looks at rendered frames to check its work. Every change is one step in
*Undo*. Examples of what to ask:

- "Make a rough cut of this interview: keep the answers about the product, remove ums and long pauses."
- "Add bold captions and a 9:16 version for Reels, focused on the speaker."
- "Turn these photos into a slideshow on the beat of the song."
- "Where in the video do they talk about pricing?"

To understand footage the assistant transcribes speech (this needs a speech engine that can read files, for example
a Whisper extension; without one it asks for a transcript or subtitle file), finds shots and silences, measures
loudness and beats, and looks at sampled frames. What it learns forms a searchable index of the project. Right-click
the viewer or the timeline ▸ **AI** for quick actions. Exporting always asks first.

## Limits

- Export takes about as long as the video plays.
- Changing a clip's speed changes the pitch of its sound; time-remapped compositions are silent.
- The graph editor shows one clip at a time; colors are animated in Properties.
- Scene files contain their media, so they can be large.
- In collaboration a scene is shared as a copy.
- The assistant cannot transcribe without a file-capable speech engine, and it frames a subject by a focus point it
  picks from sampled frames (no automatic face tracking).

## See also

- [[Studio Overview]]
- [[File Formats]]
- [[Export and Publish]]
- [[Keyboard Shortcuts]]
