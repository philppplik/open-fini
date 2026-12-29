# Private AI on this device

The desktop app can download a language model and run it on your own computer: free, without an account, also offline.
Decision: [ADR 0042](adr/0042-local-models.md).

## Setting it up

1. Click *Set up private AI on this device* in an empty Vibe chat, or open *Settings ▸ Artificial intelligence ▸ On this device*.
2. Three cards show a small, a medium and a large model and whether it *fits well*, is *tight* or is *too large for this device*. One of
   them is recommended. Under the button you see the model, its license and its source.
3. *Download and start* fetches the engine (once) and the model, checks both, switches AI features on, makes the model the active one and
   tries it. Then *Start chatting*.

A download can be canceled and continues later where it stopped, also after a restart. OpenFini checks the free space first.

*More models and details* holds a very small model, one for code, what OpenFini knows about this computer, another folder for new downloads
(models in the earlier folder are still found), *Use only the processor* (see below), *Free the memory now* and deleting the engine. *Delete* on a card
removes a model.

The model appears in the model menu of the chat as *This device*. [Ollama, LM Studio](vibe-studio.md#connecting-a-model) and online
providers work as before.

## What to expect

- Local models are much smaller than the ones of online providers. They answer questions, write and change texts, and do simple steps with the
  tools. Long documents, large websites and tasks with many steps can be too much; OpenFini then says so instead of cutting silently.
- They see text only, no pictures.
- The first answer takes longer because the model is loaded into the memory. After ten minutes without a request it is unloaded.
- After the download OpenFini shows the speed it just measured on your computer. It makes no promises about speed before that.
- Computers whose graphics chip shares the main memory use the processor, because it starts faster and is about as fast there. Clear *Use only
  the processor* to try the graphics chip: OpenFini measures both, shows the result and keeps the faster one.
- The very first start can take a minute or two; OpenFini tells you when it takes longer than usual.
- The model gets between 8,192 and 32,768 tokens to work with, depending on the memory that is free when it starts.

## The models

| Card | Model | Download | License |
| --- | --- | --- | --- |
| Very small | Qwen3.5 0.8B | 0.8 GB | Apache-2.0 |
| Small | Gemma 4 E2B | 3.3 GB | Apache-2.0 |
| Medium | Gemma 4 E4B | 5.2 GB | Apache-2.0 |
| Large | Gemma 4 12B | 7 GB | Apache-2.0 |
| For code | Qwen2.5 Coder 7B | 4.7 GB | Apache-2.0 |

For speech there is one more model. It turns what you say into text, runs in an engine of its own next to the chat model and always uses the
processor:

| Model | Download | Memory | Languages tested | License |
| --- | --- | --- | --- | --- |
| Cohere Transcribe 2.0 Nano | 0.47 GB | about 0.75 GB | German, English | Apache-2.0 |

It is built into the native side; the button for it follows with the voice settings. Sound in which nobody speaks is not given to the model,
because it would invent a sentence for silence. When the speech model is installed, the chat model leaves room for it in the memory if enough
remains for a useful conversation.

Sources, exact versions and checksums are in `src-tauri/local-models.json`.

## Privacy and safety

- The check of this computer (memory, graphics, processor features, free space) stays on the device.
- A download contacts Hugging Face (models) and GitHub (engine), only after your click and never in offline mode. Chatting works offline.
- The engine answers only to OpenFini on this computer; details in [security.md](security.md#models-on-this-device).
- What the assistant may do is the same as with every other model: risky steps ask first. Tools that use the web still use the web.

## If something does not work

| Message | What helps |
| --- | --- |
| Not enough free memory | Close other programs, or take a smaller model. |
| The graphics chip did not work with the engine | Nothing to do: OpenFini uses the processor. After a driver update clear *Use only the processor* to try again. |
| The downloaded file was not the expected one | The file was deleted. Try again later. |
| There is no engine for this kind of computer yet | Macs with an Intel processor: use [Ollama](vibe-studio.md#ollama-setup) or an online provider. |

## For developers

| Part | File |
| --- | --- |
| Catalog (engine, models, start arguments) | `src-tauri/local-models.json` |
| Memory, graphics, processor, disk | `src-tauri/src/device.rs` |
| Downloads and unpacking | `src-tauri/src/packs.rs` |
| Running the engine, commands `local_ai_*` | `src-tauri/src/inference.rs` |
| Speech: second engine, sound to text (`local_ai_hear`), the check for silence | `src-tauri/src/inference/speech.rs` |
| Provider, what fits, the plan for a small context | `app/src/ai/local.js` |
| Settings card | `app/src/ui/vibe/local-models-ui.js` |

`node scripts/local-models.mjs --check` compares every value of the catalog with its source (it reads file headers, no models).
`node scripts/local-models.mjs --run --engine <llama-server> --model <file.gguf>` starts an engine you have with the arguments of the
catalog on the processor (`--graphics`: on the graphics chip) and checks the key, streaming, a tool call and a request that is too long. Run both when you change the catalog. The test
`real_engine` in `src-tauri/src/inference/tests.rs` does the same through the native side of the app, `real_speech` in
`src-tauri/src/inference/speech_tests.rs` turns a recording into text.
