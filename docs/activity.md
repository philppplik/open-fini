# Showing that the app is busy

Anything that can make a person wait says so in one place: the left end of the status bar. It shows what is happening, a
bar, the time after three seconds, and **Cancel** where the work can really be stopped. With several things at once the newest
one is shown with "+2"; a click opens the list.

```js
import { activity } from "../core/activity.js";

await activity.run({ label: t("Exporting “{name}”…", { name }) }, async (a) => {
  await a.painted(); // only before work that blocks the page
  await work({ onProgress: (p) => a.update({ progress: p }) });
});

const a = activity.begin({ label, cancel: () => controller.abort() });
try { … } finally { a.end(); }
```

## Rules

- **Say what, not how**: "Opening “Flyer”…", "Preparing the materials…". Never a function or a library name.
- **Honest numbers**: `progress` is measured (files, bytes, frames, objects) or `null`. With `null` the bar runs from left to right
  and the time counts; there is no estimated percentage.
- **No flicker**: work under 300 ms is never shown, and what is shown stays for half a second.
- **End it before you ask**: a save dialog waits for the person, so the entry ends before the dialog opens.
- **Do not block**: the running bar is a `transform` animation, so browsers usually keep it moving while a script blocks the page; the time
  and the numbers stand still. Work above 100 ms belongs into the worker pool (`core/workers/`) or into short slices.
- Dialogs with their own bar keep it. The status bar is for work that goes on beside them.

## What reports itself

| Where | What |
| --- | --- |
| Studios | the first opening of Vibe, Office, Scene, Proto, World and Code |
| Files | opening, reading files from the system, saving `.ofini`, exporting pages |
| World Studio | building Aurora Isle, the renderer, objects, materials, pictures, import, export, baking for an export, renders, Send to Scene |
| Scene Studio | video export, also when the assistant starts it |
| AI | downloading and trying a model on this device, Ollama and speech models |
| Extensions | downloading a package |

## Opening Aurora Isle

Building the island took one block of the page, and so did the first projection of its 266 objects. The model is now built in the
worker pool (`world.isle`) and the objects are prepared in slices of 24 ms (`sync.prepare`). What is left are the shaders of three.js, which
are built between frames in blocks of up to a few hundred milliseconds.
