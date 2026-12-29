# Show me

Ask how something is done, and a pointer leads you through the real interface. You do every click yourself, so the next time you
know the way.

* **Help ▸ Show Me How…**, then type your question in your own words, or pick one of the prepared guides.
* In the command search (`Ctrl+K`), a question that has a guide shows it at the top.
* Ask Vibe: “Show me how to cut somebody out.”

A card says what to do, a ring marks the control. The next step comes when the thing has really happened, not after a time. **Skip**
goes on without a step, **End** or `Esc` ends the guide. If something is needed first, such as an open photo, that is the first step. When you
do something else on the way, the guide finds the way again from there.

**Show me never does anything for you.** It runs no command, clicks nothing and changes nothing. **Do it for me** is a separate button
(only when AI is on): it hands the task to Vibe, with the usual questions and undo.

If there is no guide, OpenFini says so and names controls that may be close, or opens the command search.

**Keyboard and screen readers:** every step is text and is read out. **Take me there** moves the focus to it. With reduced motion
the pointer does not glide.

## Prepared guides

They work without AI and without a connection. The dialog lists the guides for the studio that is open first; the others are below, under
**In other studios**.

| Guide | Studio |
| --- | --- |
| Where is what? (a short tour: tools, panels, undo, zoom) | every studio |
| Write text, change the size, align objects, insert a picture | Vector, Pixel, Layout |
| Change the color of a shape | Vector, Layout |
| Export, save, work on it with others | everywhere |
| Which drawing tool for what? How do the gradients differ? Round the corners of a rectangle | Vector |
| Crop a picture, cut somebody out of a photo | Pixel |
| Insert a table, add a page number | Layout |
| Add up a column, make a chart from numbers | Sheet |
| Add a slide and present | Slides |
| Set keyframes in a film, add music, cut a clip in two | Scene |
| Set keyframes in a 3D scene | World |

**Which tool for what** is a comparison, not a path: the card goes from tool to tool on the real toolbar and says in one sentence what each
is for. **Next** and **Back** turn the pages; nothing has to be clicked.

Which guides exist is our estimate of what people need most. OpenFini collects no usage data. If a question has no guide,
please open an issue.

## For developers

`app/src/ui/guide/`:

| File | What it has |
| --- | --- |
| `guides.js` | The prepared guides as data: words people use, what is needed first, steps |
| `controls.js` | Names of controls and where they are now, or the next thing to open on the way there; what is under a point |
| `show.js` | Runs a guide |
| `ask.js` | From a question to a guide; the tool `show_me`; the dialog |

The card and the ring come from `ui/coach.js`, which the tours use too.

A step names a control, never a place on the screen: `cmd:select.subject`, `tool:rect`, `panel:layers`, `studio:pixel`,
`field:Corner radius`, `control:layer.mask` (`data-control` in the interface) or `area:canvas`. `done(app)` says whether the step has
happened; without it, running the command or pressing the control counts. A step with `look: true` only shows its control and
waits for **Next**; several of them make a comparison. A guide with `tour` ends in that tour of `ui/tour-steps.js`.

To add a guide, add an entry to `guides.js`. The journey `show-me-every-guide` opens every guide in its studio and fails when a control
is missing.

`show_me {question, steps?}` needs only the question. A prepared guide comes first, then the steps the model sent, then a control whose
name has all the words of the question. Steps whose control does not exist are left out, and the answer says so. When nothing fits,
nothing is shown.
