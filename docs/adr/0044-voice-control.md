# ADR 0044: Voice control through the registry, confirmed by naming the thing

- Status: Accepted
- Date: 2026-12-23
- Builds on: [ADR 0039](0039-capability-registry.md) (commands and access classes), [ADR 0043](0043-vibe-steps-and-live-view.md)
  (one line, *Follow*, undo of a step); concept: [ai-native-suite.md](../concepts/ai-native-suite.md), section 3 (VC-1 to VC-3)

## Context

People without technical knowledge should be able to say what they want and see it happen, in every studio. A language model for "next
page" is slow, costs money and needs a connection. A microphone also hears films, other people and the computer's own voice.

## Decision

1. **Fixed commands are matched locally** by a grammar per language (`vibe/voice-words.js`) against the commands that can run right now,
   by the names people see in the menus. German and English are data tables of the same shape.
2. **A command is the whole sentence.** No fuzzy matching. Questions, negations and talk about a command run nothing. Several matches
   are a question. Everything else goes to the assistant.
3. **Voice calls functions**: `app.run`, `setStudio`, the dock, `core/ops.js`. There are no made-up clicks, so every action keeps its
   checks and its undo.
4. **Risky actions are confirmed by naming the thing** or with a click (`vibe/voice-risk.js`). The access class of the registry
   decides, plus a short list of command ids. The assistant's approvals stay what they are for typed requests.
5. **One bar** (`ui/voice-bar.js`) in all studios shows heard, doing and *Stop*, and replaces the AI pill while it is open.
6. **Pressing is the default.** One press, one sentence. *Keep listening* is a choice; then only sentences that sound like a request reach
   the assistant.
7. **Commands and dictation are two modes** with a visible label. Dictation starts when the person puts the cursor into a text field.
8. **Recognizers are exchangeable.** `vibe/voice-input.js` knows one small interface. The system's recognizer and `stt` engines of the
   engine registry fill it; a local speech pack (VC-4) or a cloud voice (VC-6) needs no change in the bar.

## Consequences

- New commands work by voice as soon as they have a label and a German translation. Ordinary phrases need an entry in the word table.
- The size budgets of the shell and of the whole download grow; start-up does not, everything loads with the first press.
- Recognition quality depends on the browser. Until VC-4, Chromium-based browsers send the sound to an online service; the bar says so.
- Deleting always asks, although most deletions can be undone.
