# ADR 0043: Undo of single assistant steps, and a live view of its work

- Status: Accepted
- Date: 2026-12-23
- Builds on: [ADR 0008](0008-vibe-hub.md) (runs, write lock, history tags), [ADR 0040](0040-folders-on-disk.md) (files on disk);
  concept: [vibe-studio-next.md](../concepts/vibe-studio-next.md) (V0.1)

## Context

A run could be undone as a whole, and only while nothing came after it. People want to keep most of a run and drop one step, also
after they went on working. And while the assistant worked, they saw tool names or nothing, not what it was doing and where.

## Decision

1. **A step is one tool call that changes something.** `VibeSession#wrap` gives it an id in the history tag and in the file journal.
2. **Undoing a step is a new edit on top**, never a rewrite of the history. `Ctrl+Z` therefore works on it as on any other edit.
   - Pages and layers: the inverse of the step's operations, if no later operation touched the same thing or builds on it
     (`vibe/step-ops.js`; operations say what they change in `op.what`).
   - Office, Scene, Proto and World content and code files: a three-way merge of "before the step", "after the step" and "now"
     (`vibe/merge.js`).
3. **When in doubt, nothing changes and the reason is named**: the later step, another chat, or an edit of the person. Only later
   steps of the same run can be taken along, and only after a click. Edits of the person never are.
4. **A run with later work goes step by step.** If the history cannot go back from its end, the run's steps are undone one by one
   from the newest, all or none.
5. **One sentence, no tool names.** `ui/vibe/now-text.js` turns a call into plain words. An unknown tool gets a general sentence.
   The live region repeats itself at most every few seconds.
6. **Small adapters** (`ui/vibe/live-adapters.js`) answer where something is on screen and how to bring it into view. A studio
   without one still has the sentence. Marks are drawn in one layer above the canvas, without pointer events.
7. **Following gives way.** It moves the view only when the place is not visible, and it ends with the first pan, zoom, click, key
   or edit of the person on the canvas.

## Consequences

- Steps live in memory, at most 400 of them and 32 MB of file contents per step. They do not survive a restart.
- The merge works on content, not on meaning: undoing the step that added a function does not notice that other code calls it.
- New operations on pages should set `op.what`. Without it, a step with such an operation is treated as not separable.
- The live view loads with the first run, so it does not count towards the start-up budget.
