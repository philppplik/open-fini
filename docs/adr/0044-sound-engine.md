# ADR 0044: One sound engine for all studios, written in Rust, with the document model in JavaScript

- Status: Proposed
- Date: 2026-12-23
- Concept and build plan: [sound-studio.md](../concepts/sound-studio.md)
- Builds on: [ADR 0005](0005-display-list.md) (a neutral description between model and output),
  [ADR 0029](0029-scene-studio.md) (Scene, project container), [ADR 0037](0037-project-processes-and-trust.md) (process host),
  [ADR 0039](0039-capability-registry.md) (capabilities), [ADR 0042](0042-local-models.md) (local models)
- Changes for sound only: two rules of the [engine plan](../concepts/optimization-native-engines.md#principles)
- Number 0043 is taken by the open pull request on Vibe's live view

## Context

The Sound Studio needs instruments, a mixer, recording, effects and export. Scene already plays and exports sound
through Web Audio nodes (`app/src/scene/audio.js`). That path cannot stay the base:

- the browser's own compressor and filters can sound different in each web view, and `ofini` cannot render sound;
- a change of speed changes the pitch, and every file is decoded completely into memory;
- there are no notes, buses, sends or plugins, and nothing records.

A second engine beside it would mean that a mix sounds different in Sound and in Scene.

## Decision

1. **One engine.** A Rust crate plays, exports and measures sound for Sound, Scene, World, Proto, slides and `ofini`. Scene
   moves onto it behind its present interface. The old path stays for one release as a fallback and is then removed.
2. **A sound plan between model and engine.** Every studio compiles its model into the same small, versioned description in pure
   JavaScript, as the display list does for pictures. The engine knows no studio.
3. **The document model stays in JavaScript**, with one operation layer for hand, assistant, MCP, command line and live editing.
4. **Two ways to run the same crate:** as WebAssembly in an AudioWorklet (browser, PWA, desktop window), and natively in the
   desktop app for recording, small delays and plugins. No sound crosses the border between page and Rust.
5. **Equal results are a requirement.** Fixed inner blocks, the document's sample rate, mathematical functions from a library
   instead of the system, seeds stored in the document. Tests compare the output of WebAssembly and the native builds.
6. **No JavaScript twin and no threefold speed-up required.** The engine plan asks for both. For sound a second implementation would
   be a second sound. If the worklet does not start, the same module runs in a worker and its blocks are queued ahead.
7. **Port, do not depend.** Signal processing and codecs come from ArtCraft's Rust projects under their MIT option, at pinned
   commits, with credit in the file header, in `THIRD_PARTY_NOTICES.md` and in the clean-room log. Renderer, scheduling and model
   are our own. Their programs, names and assets are not used.
8. **Codecs:** WAV, AIFF, FLAC and MP3 are written by ported code. FLAC, MP3 and Vorbis are read through Symphonia (MPL-2.0), used
   unchanged as a dependency. Opus and AAC are written only where the system has an encoder.
9. **Plugins (CLAP, VST3) run in a separate process** under the process host, on the desktop, after the person switches them on. A
   project carries a frozen copy of such tracks and plays without them.

## Consequences

- A mix sounds the same in every studio, in the export and in a build pipeline, and tests can compare numbers.
- `engines/` gets its first crates here if task E2.1 has not created them yet. Rust becomes necessary to change the sound; the
  built modules are committed with checksums, so other contributors do not need it.
- The page is not cross-origin isolated, so there is no shared memory with the worklet. Blocks travel as messages and are
  prepared a few seconds ahead.
- We maintain ported code from young projects. Every port needs a check of its origin and our own tests.
- Existing Scene projects can sound slightly different after the move, mainly through the compressor. A comparison test and a
  note in the release cover this.
- Foreign plugins are native code with the person's rights. The separate process protects the app from crashes, not the
  computer from a harmful plugin, and the interface says so.

## Alternatives considered

- **Web Audio nodes for everything:** little code, but different results per browser, nothing for `ofini`, no plugins. Rejected.
- **Tone.js or another JavaScript library (MIT):** quick for a beat maker, with the same limits. Rejected.
- **Native engine only:** the smallest delay, but no browser and PWA. Rejected; it is the second way to run the crate.
- **Take over SoundCraft or LoopCraft as a whole:** their model and interface are in Rust and `egui`. Undo, live editing, assistant
  and all studios would need a bridge. Rejected; we port the parts below that level.
- **JUCE, Rubber Band and similar libraries:** not under licenses that fit an MIT program without a separate contract. Rejected.
- **Plugins inside the app process:** one block less delay, but a plugin crash would take open documents along. Rejected.
