# Concept: motion design in Scene and World

Status: **plan**, not built. Checked on 2026-12-29 against `main` and the open pull request #268 (`feat/scene-motion`). It continues the plan
of that branch (its letters H, I, J are kept) and answers: what does somebody miss who knows After Effects, and what of it should a layperson get?

## Where we stand

| Function | Scene in `main` | With #268 | Still missing |
| --- | --- | --- | --- |
| Keyframes, graph editor, 27 curves | yes | | Edit several curves at once |
| Null objects, parenting, compositions in compositions, time remapping | yes | | Seeing the chain at a glance |
| Behaviors: wiggle, loop, spin | yes | | **Linking values** |
| Text and shape animators, trim, repeater, charts | | yes | Range that can be dragged on the text |
| Mattes, path masks, motion paths, 14 transitions | | yes | Soft masks that follow an object |
| Templates with named controls, library | | yes | Building own ones without a form |
| Color key | yes | | Edge, spill, garbage mask in one tool |
| Tracking, stabilization | | | **J** |
| Particles | | | **new**; in World they are in the file format but not shown |
| Speed ramps with new in-between pictures, echo, frame hold | partly | | **new** |
| Render queue | | | EX4 of the [export plan](export.md) |
| 3D layers | | | **No.** World makes 3D and hands clips to Scene |

## Three ideas instead of a hundred switches

### 1. Links: "this follows that"

What expressions do, without code. Drag the small ring beside a value onto another value: *"Size of the circle **follows** the loudness of the
music"*. One line appears with at most four parts: source, *strength*, *delay*, *between* (smallest and largest).

* Sources: any value of another clip, loudness and beat, time, a cell of a table, a control of the template.
* Data: `links: [{ to: "s", from: { clip, prop } | { audio, band } | { cell }, gain, add, delay, min, max }]`. A closed list, no formula text, no
  scripts. Circles are refused with the names of the two clips. The picture stays a pure function of model and time.
* The chain is drawn as thin lines when a linked clip is selected. *Turn into Keyframes* is always possible.
* World uses the same format for its values, so a lamp can pulse with the music.

### 2. Tracking: "stick to it"

Click on a thing in the video, *Stick Something to This*. OpenFini follows the point forward and backward, shows where it is unsure in yellow, and the person
corrects there. The result is ordinary keyframes on a null object. The same calculation steadies shaky pictures (*Steady*, one slider). Four points give
a surface, for a new picture on a phone screen.
Own code first (block matching in a worker, package J). A model that finds and follows whole objects is S9 of the [smart layer](smart-layer.md) plan.

### 3. Particles with a face

*Snow, confetti, sparks, dust, bubbles, own picture*, each with four sliders: amount, speed, size, wind. Fixed seed, so that preview, export and a second
run are equal. Any frame can be calculated directly, without starting from the first. In World the stored `particles` nodes use the same calculation.

## Also worth it

* **Time:** *Speed* as a curve with a preview of the length; *Freeze Here*; *Echo*. In-between pictures by blending first; calculated movement only after a trial, because it can look wrong at edges.
* **Key:** one tool with picker, *Edge*, *Remove Green Light*, and a mask for the rest of the studio.
* **Rhythm:** *On the Beat* puts cuts or appearances on beats that Scene already finds.
* **Check:** text too short on screen to be read, flashing more than three times a second, movement without a rest: shown before export with *Fix*.

## Assistant, `ofini`, MCP

* `motion_link`, `motion_track` (start, state, result), `motion_particles`, `motion_check`; existing scene tools stay. They speak in intentions ("bounce in on
  the beat"), and the answer names the changed clips and times.
* Skill `motion-principles`: few movements at a time, one curve family per film, 0.2 to 0.6 s for appearing, hold for reading. Sample check: contact sheet of five frames.
* `ofini scene link | track | check film.ofini`; tracking of video needs the app and says so with code 4.

## What becomes an extension

Audio spectrum looks, countdowns, map routes, code typing, chat bubbles, sports score boards. They are templates with controls and links, need no new engine, and fit the
niches. Links and particles belong into the core, because file, export and assistant must understand them.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| MD1 | Links, ring, lines, turn into keyframes | new `scene/links.js`, `scene/{model,rig,inspector,view}.js` | #268 | Circle pulses with music, preview equals export; 100 links stay fluent; circles are explained | L |
| MD2 = J | Point, four points, steady | new `scene/track/`, worker | #268 | Callout stays within 3 px on ten test clips made by us; unsure places are marked | L |
| MD3 | Particles in Scene, then World | new `engine/particles/`, `scene/render.js`, `world/render/` | — | Frame 200 calculated directly equals frame 200 after playing | L |
| MD4 | Key and time tools | `scene/{gl,effects,inspector}.js` | S1 of the smart layer | Hair on green looks clean in three test pictures; sound stays in time | M |
| MD5 | Check, skill, `ofini`, five extensions as templates | `capabilities/defs/`, `extensions/` | MD1 | 12 films with known faults: each found | M |
| H | LUT and scopes | `scene/gl.js`, panel | — | As in the plan of #268 | M |

MD1 and MD3 can run at the same time once #268 is in. MD1 first if there is only one builder: it gives the most new films for one idea. Sample projects: *Dancing
Bars* (links to music), *First Snow* (particles), *Follow the Bike* (tracking).

**Left out:** formula text and scripts, a camera in Scene, puppet deformation (first see how P17 *Posable figure* goes), plug-ins of other programs, rotoscoping by hand.

## Not verified

No tracking was tried. The state of #268 was read in its documentation and list of files, not tried in the app for this page.

## Owner decision

Links as a closed list without formulas, so that a file from strangers can never run code? **Recommended: yes.**
