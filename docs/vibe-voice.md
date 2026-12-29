# Voice: hands-free control, spoken replies, speech input and voice chat

What works today, what is designed but not built, and where audio and text go. Settings: *Settings ▸ Artificial
intelligence ▸ Voice*. User guide: [vibe-studio.md](vibe-studio.md).

## Status at a glance

| Part | Status | Runs where |
| --- | --- | --- |
| Hands-free: voice control in every studio | Built | Fixed commands on this device, without a model and without a network. Turning speech into text: see *Speech input*. |
| Spoken replies (text-to-speech) | Built | The operating system's speech engine through the Web Speech API; on-device voices only by default. |
| Expressive reading | Built | Sentence plan with prosody, see below. |
| Speech input with the system recognizer | Built (as before, now switchable) | Browser or OS. **Chromium-based browsers (Chrome, Edge, the Windows desktop app's WebView2) send the audio to the vendor's online service.** Safari and some systems recognize on the device. |
| Voice chat mode | Built | Composer button: listen, send when you stop talking, read the answer, listen again. |
| Local model manager | Built, shown only with a recognizer | Download with approval, streaming SHA-256 check, storage in the origin-private file system, delete. Without a recognizer nothing is offered, only models downloaded earlier can be deleted. |
| Local speech-to-text runtime | **Pluggable, none bundled** | Any `stt` engine with `local: true` from the engine registry ([engines.md](engines.md)), for example a whisper.cpp WebAssembly build in an extension. Without one, *Local model* says so and dictation stays unavailable. |
| Local neural text-to-speech | Not built | The system voices are used. The registry has a `tts` kind, but spoken replies do not switch to it yet. |

## Hands-free: talking to the app

Press **Talk** at the bottom of the window (`Ctrl+Alt+V`, `Cmd+Option+V` on a Mac) and speak. A bar shows what was heard,
what is being done, and *Stop*. The microphone is off until you press it, and goes off again after one sentence. The first time, the
bar says where speech is turned into text and waits for *Start listening*. While it listens, the microphone button is filled and pulses.
The studio above makes room for the bar, so it never covers a text field or the place where the assistant is working.

| You say | What happens |
| --- | --- |
| "open World Studio", "show the layers panel", "next tab", "open the help menu" | Studios, panels, tabs and menus switch at once |
| "make the headline bigger", "move the logo to the left by 20 pixels", "make the button blue" | The object changes; it is found by name, by kind ("the photo") or by place ("the left photo") |
| "zoom in", "next page", "save", "bold", "insert a table" | Any command of the menus, by its name or in ordinary words |
| "undo that" | Takes back the last thing done by voice, also a change of studio. "Undo" is the undo of the document |
| "no, the other one", "no, the logo", "no, smaller" | Takes it back and does it the other way |
| "stop" | Ends the spoken answer and the assistant at once; `Esc` does the same |
| anything else | Goes to the assistant, with the document, page and selection in front. It answers in one or two short sentences |

German and English are equal; choose the language in *Settings ▸ Artificial intelligence ▸ Voice* (default: the language of the interface).

**Keep listening** leaves the microphone on until you switch it off or nobody speaks for two minutes. Sentences that do not sound like a
request are then only shown; "ask the assistant" sends them.

**Dictation.** Click into a text field and what you say is written there. The bar says *Dictating into "Title"*. A click on that label,
"stop dictation" or "start dictation" switches. "New line", "new paragraph" and "undo that" work while dictating. Password fields are
never written to.

**Confirmations.** Deleting, sharing, publishing, overwriting, changing settings and running plugins ask first. Say the sentence that is
shown, for example "delete Logo", or click. "Yes" is never enough, and nothing counts while sound plays in the app. Where there is no
name to say, for example for a command line, only a click counts. The details are in [security.md](security.md#voice-control).

**No microphone, no permission, no recognition, no network, no assistant:** the bar says what is missing and offers the next step. *Type*
opens a field that takes the same sentences.

### How well commands are understood

`tests/vibe/voice/` holds 100 sentences per language, and 60 more that were written after the word lists were finished. Measured on the
text of the sentences, not on recorded speech:

| | Right | Wrong command | Went to the assistant instead |
| --- | --- | --- | --- |
| English, 100 sentences, first run | 97 | 0 | 3 |
| German, 100 sentences, first run | 90 | 7 | 3 |
| German, 100 sentences, after repairing swapped command names in the German list | 98 | 1 | 1 |
| English, 60 unseen sentences, first run | 52 | 0 | 8 |
| German, 60 unseen sentences, first run | 52 | 0 | 8 |
| All 320 sentences now | 320 | 0 | 0 |

The last row is not a forecast: the lists were extended with the sentences that had been missed. The target is fewer than 5 wrong
commands in 100. More than 1,000 ordinary sentences per language run at most 1 command in 200 with an open microphone.

### Limits

- The recognizer decides what is heard. Speed, accents and noise were not measured with real speech.
- A video in another program or in an embedded page cannot be noticed. It could trigger a harmless command while *Keep listening* is on.
- "This" means the selection or the last thing named, not what is under the pointer.
- Objects can be named in Vector, Pixel and Layout. In the other studios, use commands or the assistant.

## Spoken replies and expressive reading

When *Read Vibe's replies aloud* is on (or voice chat is active), the newest answer is read after each run. The text
is prepared by `speakableText` (code blocks become "code omitted", links keep their label, markdown symbols are
dropped) and split by `planSpeech` into sentences. Versions, web addresses, dates and abbreviations ("1.4.0", "3. Mai", "z. B.") do not end
a sentence; pieces longer than 220 characters are divided at a comma, because some online voices stop in the middle of them.

| Sentence | Pitch | Rate | Pause after |
| --- | --- | --- | --- |
| Statement | 1.0 | 1.0 | 150 ms, 450 ms at a paragraph end |
| Question (`?`) | 1.12 | 0.98 | same |
| Exclamation (`!`) | 1.15 | 1.06 | same |
| Trailing ellipsis | 0.97 | 0.9 | +250 ms |
| "Note", "Warning", "Important" | 0.95 | 0.94 | same |
| Longer than 160 characters | 1.0 | 1.04 | same |

The values multiply the user's speed and pitch. *Expressive reading* off reads everything flat. The voice is the one
you chose if it speaks the language of the text, else a natural or the first on-device voice for that language (`languageOf`, `pickVoice`). A
voice of another language is never used: without a German voice, German text is not read and OpenFini says why. *Read aloud* under a message follows the same rules; *Only voices that run on this device*
(default on) hides online voices, which would send the text to the browser vendor. Typing, sending, the voice chat
button or *Stop* end a reading.

## Speech input and voice chat

The microphone button and voice chat use the engine chosen in *Speech input*: **System speech recognition** (the
default, the same engine the microphone used before), **Off** (hides the microphone) or **Local model**. Switching to
the system engine shows the online-service disclosure first. The recognition language follows the interface language.

**When the online service refuses.** Since WebView2 153 and in some Edge versions the service answers with a `network` error although the computer is
online ([WebView2Feedback 5724](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5724), open on 2026-12-29). OpenFini tells this apart from a missing
connection (`problemOf`) and says that neither the microphone nor the connection is the cause.

Voice chat (switch *Voice chat in the composer*, then the speaker button next to the microphone): Vibe listens for one
utterance, sends it, reads the answer and listens again, until you press the button again, type, or nothing was said.

## Local models

The catalog (`SPEECH_MODELS` in `app/src/vibe/speech.js`) lists four whisper.cpp GGML models (tiny multilingual,
tiny English, base, small; quantized q5_1, 31 to 181 MB, MIT license). URLs are pinned to one commit of
`huggingface.co/ggerganov/whisper.cpp`; size and SHA-256 come from the repository's LFS metadata.

**Download.** *Download…* shows the model, size, host and license and asks for approval. Offline mode blocks it. The
file is streamed: every chunk updates an incremental SHA-256 (`Sha256`, constant memory) and is written to the
origin-private file system (`speech-models/`). A larger, smaller or differently hashed file is deleted and the error
says why. A small JSON marker with size, hash and time is written only after a successful check; only marked models
count as installed. Models never leave the device and are not part of exports or profiles.

## Plugging in a local recognizer

Speech input with *Local model* uses the first registered `stt` engine that keeps audio on the device. Streaming
engines get the same callbacks as the system recognizer, and the voice bar uses them too; batch engines (`transcribe`) get one utterance recorded
from the microphone as 16 kHz mono PCM and the chosen downloaded model as a `File` (`openModel` in
`speech-runtime.js`). Extensions register one with `openfini.engines.register({ kind: "stt", ... })`; see
[engines.md](engines.md).

**Bundled runtime (designed, not built).** The intended runtime is whisper.cpp built with Emscripten (SIMD, single thread
first), run in a dedicated worker that receives the model from the private file system and 16 kHz mono PCM from an
`AudioWorklet`, and returns text segments. It is not bundled because the WebAssembly build (about 1 MB gzip) needs a
reproducible build step and a size-budget decision, and real-time factors on low-end hardware still need measuring.
`localRuntimeAvailable()` reports whether a local engine is registered, and `listenLocal()` throws a clear message when none is.

## Privacy

| Data | Goes to |
| --- | --- |
| Replies read aloud | The OS speech engine; online voices only when you allow them. |
| Your voice (system recognizer) | The browser or OS recognizer; online for Chromium-based browsers. |
| Recognized text | Fixed commands: stays on this device. Otherwise the model you chose, like typed text. |
| Downloaded models | huggingface.co once, then this device only. |

## Code

| Part | Location |
| --- | --- |
| Settings defaults, model catalog, speech plan, voice choice, streaming SHA-256, verified streaming (pure) | `app/src/vibe/speech.js`, tests `tests/vibe/speech.test.js` |
| Playback, recognizer, model storage | `app/src/vibe/speech-runtime.js` (lazy) |
| Words and sentences of the fixed commands, in German and English (data) | `app/src/vibe/voice-words.js` |
| Sentence → command (pure) | `app/src/vibe/voice-commands.js` |
| Confirmations (pure) | `app/src/vibe/voice-risk.js` |
| Conversation: questions, corrections, interruption, dictation (pure) | `app/src/vibe/voice-session.js` |
| Microphone and recognizer; actions; everything together | `app/src/vibe/voice-input.js`, `voice-actions.js`, `voice-control.js` (lazy) |
| The bar | `app/src/ui/voice-bar.js` (lazy), browser check `tests/journeys/voice.journey.mjs` |
| Settings panel | `app/src/ui/vibe/panel-voice.js` (lazy) |
| Composer microphone, voice chat, reading after a run | `app/src/ui/vibe/chat.js` |
