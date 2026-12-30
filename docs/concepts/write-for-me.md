# Concept: Write for me

Status: **vision**, nothing built. One page, 2026-12-30. The owner's words: the AI listens all the time on the whiteboard, notices "ah no" and
corrections in the flow of speech, and skilfully writes and draws along what the person says.

**In one sentence:** you talk, and the board fills with short words, boxes and arrows, like a good colleague at the flip chart.

## What we already have

| Part | State today | Used for |
| --- | --- | --- |
| *Explain on the Whiteboard* ([office-board.md](../office-board.md)) | Labs preview | Handwriting, drawings, arrows, a pen that writes step by step, one undo step, words for screen readers |
| Script of an explanation (`office/board/explain/words.js`) | Built | The small language the AI writes in: `write`, `draw`, `flow`, `underline`, `cross` … |
| Voice control ([vibe-voice.md](../vibe-voice.md)) | Built | Microphone button, "no, the other one", stop, confirmations |
| Speech to text on this device | Four models can be downloaded, **the runtime is not bundled** | Without it Windows and Chrome send the sound to the browser vendor |
| Local language models ([local-models.md](../local-models.md)) | Built, on this device or through Ollama and similar | Turning sentences into changes on the board |

Missing: listening in one long stream, changing a script that is on the board already, and the runtime for speech.

## How it works

```text
microphone → words (on this device) → sentence with its corrections resolved → small changes to the script → pen on the board
```

1. **Words** arrive with a mark "may still change". Only settled ones reach the board; the last few words show in the bar.
2. Every second or at a pause, a model gets the new words, the list of things on the board, and answers with **changes**, not with a new picture:
   add, rename, move, connect, cross out, remove, group.
3. The pen carries them out. Each thing on the board knows the words it came from.

**It writes less than you say.** Headings, key words, numbers and arrows, at most about seven words per thing. Small talk leaves no trace. When nothing is worth
writing, nothing is written.

## Corrections

| You say | On the board |
| --- | --- |
| "three phases, ah no, four" before it is written | Only "four phases" appears |
| The same, a moment after it was written | The word is wiped and written again in the same place, arrows stay |
| "no, put that under costs" | The thing moves, its connections follow |
| "forget the last bit" | Gone, with a sign *Undo* |
| "we used to have five, now four" | Not a correction. Both stay |
| Not sure | It stays as it is, a thin dotted line and "Four instead of three?" wait. Nothing is guessed silently |

What a person wrote or moved by hand is never changed by the assistant. Every sentence is one undo step.

## Microphone and people in the room

* Off until you press **Write for me**. Then a red bar with a moving level stays on the board, also in full screen: *Listening on this device · Pause · End*.
* `Space` pauses while the board has the focus. After five minutes of silence it pauses by itself. Closing or changing the document ends it.
* **Sound is never stored.** The words live in memory until the end; then the person chooses: discard (default) or keep as notes beside the board.
* If the sound or the words would leave the device, the bar says where to, **before** the first word, and stays in another color.
* Others in the room: the first start says "Tell everybody that the board listens" and offers a sentence to read aloud. In a shared board everybody sees who is
  listening, and it only starts with that person's microphone. No recognition of who speaks. Recording talks without consent is forbidden in many countries; whether listening
  without storing counts as such must be checked by a lawyer before we promise anything.

## Greatest risks

| Risk | Answer |
| --- | --- |
| Speech to text is too slow or wrong on a normal laptop | Measure first (package 1). No product promise before that |
| The board fluctuates, things jump while one talks | Things keep their place; new ones go into free space; nothing moves without being told |
| It writes nonsense confidently | Only words that were said, no added facts; "Explain" is the place for knowledge |
| "Ah no" misunderstood | Test set of 200 spoken sentences in German and English, half of them no corrections; target: fewer than 1 wrong removal in 100 |
| Trust | The red bar, nothing stored, on this device |

Others try the same: [Agent Draw](https://techstackups.com/articles/tldraw-agent-draw/) draws on tldraw while one talks,
[DrawDash](https://arxiv.org/pdf/2512.01234v1) is a research prototype, [YapDraw](https://devpost.com/software/yapdraw) names corrections in the middle of a sentence as a hard part. We read
summaries only and tried none of them.

## First small version

*One speaker, one board, lists and arrows.* Press, talk for up to ten minutes; headings, bullet points, boxes and arrows appear; "ah no" and "forget the last bit" work; pause,
end, one undo step per sentence. No drawings, no shared boards, no automatic order.

| # | Package | Done when |
| --- | --- | --- |
| V1 | Speech runtime on this device, measured | Delay and errors for German and English on two ordinary laptops are written down; go or no-go |
| V2 | Changes to a script on the board, without speech | The assistant and `ofini board` can add, change, connect and remove one thing; the rest does not move |
| V3 | Corrections | Pure function from words to changes; the test set reaches the target |
| V4 | The listening bar, privacy texts, pause and end | A person who has never seen it can say whether the microphone is on, in one second |
| V5 | Trial with five people, among them two teachers | They would use it again |

V2 is useful without V1: *Explain* can then be changed instead of drawn again. Start there.
