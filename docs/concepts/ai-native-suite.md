# OpenFini as an AI-native creative suite: master plan

Status: **proposed**, written 2026-12-23 at 1.4.0-beta.1 (`main` at 4f225b43, pull request #213).

This is the plan for the next stretch and the one list of all open work. It does not replace the existing concepts; it
adds what they do not cover and puts everything into one order:
[suite tools and skills](suite-tools-and-skills.md) (S tasks), [Vibe Studio](vibe-studio-next.md) (V),
[Code Studio](code-studio-ide.md) (C), [engines](optimization-native-engines.md) (E), [World Studio](world-studio.md) (T),
[Sound Studio](sound-studio.md) (SO, proposed later and not yet part of the order below),
[gap analysis](studio-gap-analysis.md) (PX, VE, LA, DO, SH, PR, WB, SC, PT, WO, X), [roadmap 2.0](roadmap-next-major.md) (R).

**How to read it.** Facts about other projects were read on 2026-12-23 unless another date is given. Speed figures belong to
whoever published them; none was measured here. *Not verified* marks what could not be checked. *Estimate* marks our own
reckoning. Sizes: S = up to 1 day of agent work, M = 2 to 4 days, L = 1 to 2 weeks.

## Contents

1. [One-page summary](#one-page-summary)
2. [AI workflows](#1-ai-workflows) · [Seeing the AI build](#2-seeing-what-the-ai-builds) · [Voice](#3-voice-that-operates-the-app) ·
   [Local models](#4-local-models-made-easy) · [External agents](#5-external-ai-agents)
3. [Studios working together, and games](#6-studios-working-together-and-games) · [World in depth](#7-world-in-depth) ·
   [Office](#8-office-compared-with-libreoffice) · [Motion in Proto](#9-motion-and-transparency-in-proto)
4. [ArtCraft as a source](#10-artcraft-as-a-source) · [Rust engines](#11-rust-engines-that-pay-off) ·
   [Presets and imports](#12-professional-presets-and-imports)
5. [Wave plan](#wave-plan) · [Risks](#risks) · [Owner decisions](#decisions-for-the-owner) · [Not verified](#not-verified)

## One-page summary

**Goal.** Anyone can say what they want and get a professional result; a professional opens the same file and continues by
hand. Every feature has to pass both halves of that sentence.

**The core idea.** One function, many ways in. The capability registry
([#205](https://github.com/philppplik/open-fini/pull/205)) describes each function once. The menu, the assistant, voice, a
workflow step, an external agent and `ofini` all call the same definition, with the same undo and the same approval. So the
new surfaces below are thin, and a new function appears in all of them at once.

| Topic | Decision |
| --- | --- |
| AI workflows | **Flows**: a list of steps in plain words first, the node canvas as the second view. Steps are capabilities. Runs without a window through `ofini flow run`. n8n gives ideas only; its license is not open source |
| Seeing the AI build | A live *Now* line, the touched object highlighted on the canvas, before/after per step. Most data exists already in the activity log |
| Voice | Skydive and Freefall are both real. In OpenFini, voice calls **app functions**, never the mouse, inside its own windows. Local speech by default, cloud realtime voice as an option |
| Local models | Feasible. Fetch the `llama.cpp` server (14 to 29 MB) on demand and supervise it; one button per model that fits the device. Ollama stays as an alternative |
| External agents | All studios through MCP and `ofini`, connected in one step, four permission profiles, a skill export and measured success |
| World to Scene, games | A World clip that stays linked to its scene; games as a web export with Rapier physics and four templates |
| World depth | Path-traced stills with `three-gpu-pathtracer` behind a flag; character import, posing and retargeting before own rigging |
| Office | First: nothing may disappear at a small window, and real files must survive. Then features by the table below |
| Proto | Transparent page: a quick win. Motion timeline: reuse the keyframes Scene and World already share |
| Rust | Only where a benchmark or a missing ability calls for it. Pixel filters, video export, tracking, spell checking and speech; not the document models |

**What to build first** (details in the [wave plan](#wave-plan)):

1. **Land what is open.** Ten pull requests wait (#205, #206, #208, #211, #212 and #214 to #218). Almost everything
   here depends on #205, #206 and the World stack.
2. **Two days of quick wins** that people see at once: message icons, transparent Proto pages, Office at small sizes,
   20 new materials, loudness, one-step agent connection.
3. **World tools for the assistant (T15) plus the live view.** "Build me a small island" that grows before your eyes is the
   strongest demonstration of the whole vision.
4. **Local models with one button**, then **voice that operates the app**, then **Flows**.

**Honest limits.** A 16 GB laptop runs a small chat model, speech and background removal. It does not run a model that
replaces a large cloud model for long multi-step work, and it does not generate video at a useful speed (*estimate*; the
evals of V0.4 decide). Apps for controlling a whole desktop by voice are days old and change weekly.

## 1. AI workflows

### What exists and what is missing

| Exists | Missing |
| --- | --- |
| Up to 4 chats, 3 sub-agents, `run_plan` and `plan_work` (12 tasks with dependencies, locks and a reviewer, `vibe/orchestrator.js`) | A process a person can see, change, save and run again |
| `run_script` (code mode, [ADR 0028](../adr/0028-vibe-code-mode.md)), `apply_to_many`, custom tools | Triggers. **There are no schedules in the code today**; V4.4 plans them and waits for an owner decision |
| A node canvas in [#217](https://github.com/philppplik/open-fini/pull/217): `ui/nodes/model.js` (pure, schema-driven) and `ui/nodes/view.js` (search by fitting type, frames, mute, full keyboard control) | Run history, resume, approval steps, a file format |
| Capability definitions with input, output, risk and dry run (#205) | Steps generated from them |

### What others do well

| Product | Worth learning | License |
| --- | --- | --- |
| [n8n](https://github.com/n8n-io/n8n/blob/master/LICENSE.md) | Data of every step visible next to it; [human review](https://docs.n8n.io/build/integrate-ai/ai-examples/human-in-the-loop-for-tools) that shows the tool name and the chosen parameters and pauses the run | Sustainable Use License: internal or non-commercial use only. **Ideas only, no code, no node definitions** |
| [Zapier](https://help.zapier.com/hc/en-us/articles/38733184458765/) | "When this, do that" in words; a *Request approval* step (read through search results) | Proprietary |
| [Activepieces](https://github.com/activepieces/activepieces) | Typed pieces, small set of concepts | MIT except its `ee` folders |
| [Node-RED](https://github.com/node-red/node-red) | Flow as one JSON file | Apache-2.0 |
| [ComfyUI](https://github.com/comfyanonymous/ComfyUI) | Only changed nodes run again | GPL-3.0: connect to a running server, never bundle or copy |
| MaterialCraft (ArtCraft) | Cache addressed by the content of the inputs (`crates/eval/src/cache_key.rs`) | MIT or Apache-2.0 |

### What we build: Flows

A **flow** is a small file: a trigger, steps, and links from outputs to inputs.

```json
{ "openfiniFlow": 1, "name": "Product posts",
  "inputs": { "photos": { "type": "files", "accept": ["image/*"] } },
  "steps": [
    { "id": "cut",  "use": "pixel.background.remove", "each": "$inputs.photos" },
    { "id": "text", "use": "ai.write", "with": { "brief": "One line per product", "about": "$cut.image" }, "limit": { "usd": 0.10 } },
    { "id": "post", "use": "design.template.fill", "with": { "template": "post-square", "image": "$cut.image", "title": "$text.text" } },
    { "id": "ok",   "use": "flow.approve", "with": { "show": "$post.document" } },
    { "id": "save", "use": "design.export", "with": { "document": "$post.document", "format": "png" } } ] }
```

The capability names are examples; the real ones come from the registry.

| Part | Decision |
| --- | --- |
| Steps | Every capability marked as usable in flows, plus eight of their own: AI write, AI look (picture to structured answer), generate (image, later video, audio, 3D), choose, repeat, wait, approve, run flow. No separate connector catalog: an MCP server the user connected offers its tools as steps |
| Triggers | By hand · files dropped on the flow · new file in a folder · schedule · an app event such as *document exported*. Web hooks from outside later: they need a reachable machine |
| Approval | The run stops, shows the picture or text and the exact parameters, and continues only for these parameters. If an input changes, the approval is void. Works in the app, as a notification and in the terminal |
| History | Each run keeps status, duration, cost, inputs and small previews per step; *Run again from here* uses the cached results before that step. Default: 30 days or 500 MB, whichever comes first |
| Safety | The flow file names a secret (`secret:shop`), never its value; values stay in the key store (V2.3). Shared flows arrive switched off and list what they read, write, send and cost. Text from files and pages is data, as in [vibe-studio-next](vibe-studio-next.md#prompt-injection-risks) |
| Documents | A flow works on copies or new documents unless a step says *change the open document*; then the run is one undo step |
| Without a window | `ofini flow run posts.oflow.json --input photos=./in --yes-to export`, `flow check`, `flow list`, `flow log`. An approval without a terminal ends with its own exit code and `ofini flow resume <run>` |

**How it stays simple.** A person never starts with an empty canvas:

1. *Turn this chat into a flow* records the capabilities the assistant used. The same recording is the macro of S4.8, so the
   two are one feature.
2. *Describe it* lets the assistant write the flow; it appears as numbered sentences.
3. Eight templates: product photos to posts, podcast to clips, one certificate per table row, icon set in all sizes, brand
   kit from a logo, 3D turntable to a product video, folder watch with conversion, weekly report from a workbook.

The list is the default view. *Show as nodes* opens the canvas for branches. A beginner sees one button: **Run**.

**Build it ourselves or embed a tool?** Ourselves. The canvas exists, the steps exist, and an embedded workflow server
would bring its own accounts, database and connector maintenance. People who need 400 services connect their own n8n or
Zapier through MCP or a web request.

**Risks.** Runaway cost (a limit per step and per run, shown before the start); half-finished runs (each step writes to a
temporary place and commits at the end); flows breaking when a capability changes (each step stores the version of the
capability, `flow check` reports it); running while the app is closed (owner decision, default: only while it runs).

**Tasks:** FL-1 to FL-6.

## 2. Seeing what the AI builds

**Exists.** The activity log (`ui/vibe/timeline.js`: runs, tool calls, approvals, errors, what each touched), the change
recorder, `update_plan`, the live preview for websites, *Undo* per run, highlights of locks. **Missing:** all of this lives in
panels. A beginner looks at the chat and the canvas and sees neither where the AI is working nor what just changed.

**What Lovable does well** ([agent mode](https://docs.lovable.dev/features/agent-mode.md)): the current task is named while
it runs; one card opens the details (timeline and changes); the preview stays usable; *Stop* keeps finished work; a message
sent meanwhile is picked up at the next stopping point; the cost is visible.

| Piece | What the person sees | Builds on |
| --- | --- | --- |
| *Now* line | One sentence above the input: "Placing trees on the island · 3 of 7", with *Stop* and *Show* | `update_plan`, tool titles |
| On the canvas | A soft outline and a short label on the objects the AI touches, following it across pages. *Follow* is on until the person moves the view | `touchedBy()` from the activity model, locks |
| Result card | After each run: picture before and after, "7 objects added, 2 changed", *Undo*, *Undo only this step*, *Continue by hand* (opens the studio with the result selected) | change recorder, V0.1 checkpoints |
| Growing preview | For designs, slides, 3D scenes and videos a small live picture in the chat, as websites have it | `ui/code/preview.js` for websites, screenshots of each studio |
| Variants | "Show me three" gives three pictures to click; the others stay in the history | sub-agents, checkpoints |
| Speaking terms | Labels say *Changed the title color*, never `update_layers`; technical details one click deeper | registry titles in the person's language |

**How it stays simple.** The canvas gets no new permanent control. The *Now* line replaces today's running tool rows, which
move into the card. With *reduced motion* the outline does not animate; screen readers get one polite message per finished
step, not per tool call.

**Bug to fix now.** The icons under messages have `opacity: 0` until the pointer is over the message
(`styles/vibe.css` line 271, `styles/vibe-ui.css` line 37). They have to be visible always (QW-1).

**Risks.** Screenshots cost time and tokens: take them from the renderer for the person, and send one to the model only when
it asks. Two agents on one page: one color per agent, as with live collaborators.

**Tasks:** LV-1 to LV-3, together with V0.1 and V0.2.

## 3. Voice that operates the app

### The two references

**Skydive is a real OpenAI product**, [announced on 2026-12-14](https://openai.com/index/meet-skydive/): the ChatGPT desktop
app listens, sees the screen and operates the computer. Audio goes into the model directly and actions stream out while the
person still speaks. OpenAI states 17 times (*Default*) and 26 times (*Fastest*) faster responses than its earlier
computer use. It pauses before sending a message or deleting for good.
Its [help page](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac) lists macOS 26 and Windows 10 or
later, Pro (not in the EEA, the UK and Switzerland) and Business Premium. Its documentation names no public API, so
OpenFini cannot build on it.

**Freefall is a real open project**, [walidboulanouar/freefall](https://github.com/walidboulanouar/freefall): MIT, first
published 2026-12-15, version 0.3.0 on 2026-12-17, macOS on Apple silicon, Windows and Linux as previews.

| Project | License | Worth learning |
| --- | --- | --- |
| Freefall | MIT | Fixed commands run without a model; the planner writes one command per line and each runs as soon as its line is complete; the risk check runs at the same time; modes *dry run, background, drive, guide*; a confirmation pill with a countdown; Esc twice stops; password fields are never read |
| [saadkamal/opensky](https://github.com/saadkamal/opensky) | MIT | Starts recognizing before the pause is over; its author reports 266 ms for "scroll down" with local Whisper |
| [lymvista/DeskDive](https://github.com/lymvista/DeskDive) | Apache-2.0 | Rust; confirmations that a connected agent cannot approve itself |
| [pipecat](https://github.com/pipecat-ai/pipecat), [LiveKit Agents](https://github.com/livekit/agents) | BSD-2, Apache-2.0 | Turn-taking and interruption |

All desktop projects in this list are days old. We take ideas, not dependencies.

### What exists and what is missing

Voice chat works in turns ([vibe-voice.md](../vibe-voice.md)): record, wait for 1.2 seconds of silence, transcribe, answer,
speak with a system voice. The model manager downloads pinned Whisper files, but **no local recognizer is included**, and the
system recognizer of Chromium-based web views sends audio online. The assistant can list app commands but cannot run one.
[Computer use](../vibe-computer-use.md) works on Windows and macOS after a native approval and, on purpose, cannot click in
OpenFini's own windows. **So voice control inside OpenFini has to call functions. That is also the better design:** a
function has a name, a risk level and undo; a click on pixels has none of them.

### What we build: *Hands-free*

| Layer | Content | Goal |
| --- | --- | --- |
| 1 · Fixed commands | "Undo", "zoom in", "next page", "stop", "bold", names of panels, tools and open documents; matched locally against registry titles and synonyms (S2.3) in the person's language | Under 300 ms after the end of the word, no model |
| 2 · Small decisions | Is this for me? Finished? Risky? Rules first, a small local model if one is installed | Under 150 ms, never blocks layer 1 |
| 3 · Assistant | Everything else: the normal Vibe session with the normal tools and skills, with short spoken answers | First visible action under 2 s with a fast model |
| 4 · Other programs | Computer use, only when the request is about another program, with its own approval | As today |

All goals are ours, to be measured by VC-5.

- **Context.** "Make *this* bigger" uses the selection, the object under the pointer and the last object named. "The left
  one" is resolved from positions in the document, not from a screenshot.
- **Interruption.** Speaking stops the spoken answer at once. "Stop" stops the run too. "No, the other one" undoes the last
  step and tries again.
- **Confirmation.** Risk comes from the registry. Reading and undoable edits: just do it. Overwriting, publishing, sending,
  buying, deleting for good: a card, and the spoken word must repeat the object ("publish *Summer page*"); a plain "yes" from
  the room is not enough. Speech played by the computer itself is never a command (echo cancellation, half duplex as fallback).
- **Privacy.** Push-to-talk is the default. *Always listening* is a visible choice with an indicator in every window. Audio
  is not stored.
- **Accessibility.** Say "show numbers" and every control gets a number to speak. With dictation, fixed commands and
  numbers, the app is usable without hands or a mouse. This is worth building even if nobody uses the assistant.

**How it stays simple.** One microphone button. Press and speak; a small bar shows what was heard and what is done. The
settings show *Voice: private on this device* or *Voice: online, more natural*, and nothing about engines.

### Local or cloud

| Part | Candidates | Verdict |
| --- | --- | --- |
| Voice activity | [Silero VAD](https://github.com/snakers4/silero-vad) (MIT) | Use |
| Runtime | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0; recognition, voices, keyword spotting; Rust binding, WebAssembly, Tauri examples) or [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) | sherpa-onnx first: one runtime for all parts. whisper.cpp stays the fallback because its models are already in the manager |
| Recognition | [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (CC-BY-4.0; 25 European languages including German; 0.65 GB int8), Whisper (MIT; many languages), [Moonshine](https://github.com/moonshine-ai/moonshine) (code and streaming models MIT, some older non-English models non-commercial) | Parakeet for European languages, Whisper small for the others |
| Voice output | [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (code MIT, weights CC-BY-4.0; German, English and five more; its authors state about 6 times real time on a MacBook Air M4 CPU), [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0; **no German voices**), Piper (its active successor is GPL-3.0) | Pocket TTS after a license check of each voice; system voices until then. Do not bundle Piper |
| Wake word | [openWakeWord](https://github.com/dscripka/openWakeWord): code Apache-2.0, trained models **non-commercial** | Not usable. Push-to-talk first; sherpa-onnx keyword spotting as an experiment |
| Cloud, realtime | [OpenAI](https://developers.openai.com/api/docs/guides/voice-latency-cost): `gpt-live-1.2` $0.05 per minute of audio; `gpt-realtime-2` $32 per million audio tokens in and $64 out, about $0.02 and $0.08 per minute at the stated 600 and 1,200 tokens (our arithmetic). Gemini Live also exists (price not checked) | Option with the user's own key, cost visible while it runs, off by default |

Local-first means private, free and offline, with a short pause; the cloud feels more like a conversation. Both use the same
layers 1 and 2 and the same tools, so the realtime model gets the compact tool list of S2.2, not 409 tools.

**Risks.** False commands (undo, repeat-the-object rule), accents and German compound words (a test set of 100 spoken
commands per language), battery (always listening only with VAD), WebView differences (audio capture on Linux: test first).

**Tasks:** VC-1 to VC-6. VC-1 to VC-3 are built: [vibe-voice.md](../vibe-voice.md#hands-free-talking-to-the-app), [ADR 0046](../adr/0046-voice-control.md).

## 4. Local models made easy

### What exists and what is missing

OpenFini talks to Ollama, including downloads (`ollama.rs`, `ui/vibe/ollama-ui.js`), if the person installed it. It knows
only the browser's rough memory value and the number of cores. There is no detection of RAM, graphics memory or NPU, no
recommendation and no own inference.

### Is inference by OpenFini feasible?

Yes, for language, vision and speech, if OpenFini **downloads and supervises** existing engines instead of writing one.

| Option | Size | For | Against | Verdict |
| --- | --- | --- | --- | --- |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) server as a child process (MIT; [b13638](https://github.com/ggml-org/llama.cpp/releases), 2026-12-22) | Windows CPU 26 MB, Vulkan 29 MB, ARM CPU 14 MB, ARM Vulkan 19 MB; macOS ARM 17 MB; Linux 19 to 28 MB. CUDA 229 to 390 MB plus runtime | OpenAI-compatible, broad hardware, checksums per file on GitHub, a crash does not take the app down | Release almost daily; the current list shows no macOS Intel file | **Yes: Vulkan, Metal or CPU build on demand.** CUDA only as *faster on this card* |
| Bundle it in the installer | Same, for everyone | Works offline at once | Everyone pays the size and the update | No |
| [Ollama](https://github.com/ollama/ollama) bundled (MIT, 0.40.25) | macOS 186 to 227 MB, Linux 1.0 to 1.7 GB | Known | Size, second updater | No; keep supporting an installed one |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT, 1.32.0) | 10 to 93 MB per system | Speech, segmentation, depth, small models; NPU through providers | Large chat models are not its strength here | **Yes, as the second pack** |
| [candle](https://github.com/huggingface/candle), [burn](https://github.com/tracel-ai/burn) (MIT or Apache-2.0) | In our binary | Pure Rust | Every model is our work; ArtCraft uses candle, rten and burn side by side, so there is no single answer | Not for chat; later for single small models |
| WebGPU in the web view: [transformers.js](https://github.com/huggingface/transformers.js) 4.3.2 (Apache-2.0), [web-llm](https://github.com/mlc-ai/web-llm) (Apache-2.0) | Model only | Works in the PWA | Tab memory limits; no sign of WebGPU in [WebKitGTK 2.52](https://webkitgtk.org/2026/03/18/webkitgtk-2.52-highlights.html); function calling in web-llm is marked as in progress | PWA only: speech, background removal, a very small chat model |

### What we build

**Device check** (Rust, `sysinfo`, plus graphics adapters from Vulkan, DXGI and Metal): RAM total and free, graphics memory,
shared or own memory, processor features, free disk, NPU name if the system tells it. It stays on the device and appears in
the Doctor. Then a ten-second speed test after the first download, because a specification sheet does not say how fast it is.

**A signed catalog** in the repository, one entry per file: name in plain words, purpose, source, exact version, size,
SHA-256, license with its text, memory needed at a given context, languages, whether it can call tools. Signed with the key
that signs updates; a file that does not match is deleted. It is plain data, so a new model needs no app release.

**One screen.** *Private AI on this device* shows three cards, for example *Chat and design help · fits well · 5.6 GB ·
[Download]*. The button fetches the engine and the model, shows both sizes, resumes after an interruption, and ends with a
working chat. *More models* opens the list with licenses. Models can be moved to another drive or deleted there.

**Running.** Loopback with a random key per start, no inbound network. Loads on the first use, unloads after 10 idle
minutes and before heavy work in World, Scene or Pixel. It uses the process host of
[#206](https://github.com/philppplik/open-fini/pull/206). Context length is chosen from free memory and shown honestly:
"remembers about 40 pages".

### First catalog, and the 16 GB laptop

File sizes come from the Hugging Face listings. Which of them is good enough for our tools **is not verified**: the evals
(V0.4, S1.8) choose the default.

| Purpose | Candidate | License | Size | On 16 GB without its own graphics card (*estimate*) |
| --- | --- | --- | --- | --- |
| Small chat, vision, audio | [Gemma 4 E4B](https://huggingface.co/google/gemma-4-E4B-it), also E2B | Apache-2.0 | 5.2 GB + 1.0 GB (E2B 3.4 + 1.0) | Fits with other programs open; E2B comfortable |
| Chat and code | [Qwen3.5 9B](https://huggingface.co/Qwen/Qwen3.5-9B) (Q4), also 4B | Apache-2.0 | 5.7 GB + 0.9 (4B 2.7 GB) | Fits, slow on the processor alone; close large documents |
| Better chat, 32 GB or a 12 GB card | Gemma 4 12B, [gpt-oss-20b](https://huggingface.co/openai/gpt-oss-20b) | Apache-2.0 | 7.0 GB, 12.1 GB | 12B tight; gpt-oss does not fit reasonably |
| Search in documents | Qwen3-Embedding 0.6B | Apache-2.0 | 0.6 GB | Fits |
| Speech in, speech out | see [Voice](#local-or-cloud) | see there | 0.1 to 0.7 GB | Fits |
| Cut out, select subject | [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (MIT), [SAM 2.1 small](https://huggingface.co/facebook/sam2.1-hiera-small) (Apache-2.0) | see left | not checked | Fits |
| Depth, relight | [Depth Anything 3 small](https://huggingface.co/depth-anything/DA3-SMALL) | Apache-2.0 | not checked | Fits |
| Pictures | [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B), Z-Image-Turbo, through [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) (MIT) | Apache-2.0 | FLUX.2 klein: 7.8 GB + 8 GB text encoder before compression | Not recommended; needs a graphics card with 8 GB or more, or a cloud model |
| Video, 3D | [Wan 2.2 TI2V 5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B) (Apache-2.0), [TRELLIS.2 4B](https://huggingface.co/microsoft/TRELLIS.2-4B) (MIT) | see left | large | No. Workstations or a provider |

Models with community or non-commercial licenses (LTX-2, Hunyuan3D-2.1) are not in the catalog; people can add a file or an
address themselves.

**What a small local model is for.** Rename layers, write alt texts, translate, rewrite, sort, answer questions about a
document, choose a command for voice. For "design my whole brand" the app says so and offers a larger model. Routing exists
in part (`ai/routing.js`): *small jobs here, large ones in the cloud* becomes one switch.

**Risks.** Hosts change or remove files (own mirror is an owner decision); graphics drivers crash (separate process,
automatic fall back to the processor); antivirus programs dislike downloaded programs (signed catalog, clear message);
NPUs differ by vendor, so they are detected and shown but not promised.

**Tasks:** LM-1 to LM-7.

## 5. External AI agents

**Exists.** [The MCP server](../mcp-server.md) (Proto only, protocol 2025-11-25, token, approval per design, one undo step per
call), `ofini mcp` with and without a window, setup texts for Claude Code, Codex, Cursor and OpenCode, and `ofini` in
every installer. 21 of 409 assistant tools are reachable from outside. **Planned already:** S1.4 (server without Proto
assumptions), S1.6, S2.2 (find, describe, call instead of a flood of tools), S3.1 (all studios) and S3.2 (protocol 2026-07-28).

What this plan adds is everything around those tools:

| Piece | What we build |
| --- | --- |
| **One-step connection** | *Connect an agent* lists the programs found on this computer; one click shows the change to their settings file and writes it after consent, with a backup. In a terminal: `ofini agent connect claude-code`. *Disconnect* restores it. A connection test calls one read tool and says what is wrong |
| **State** | Resources for open documents, selection, active studio, running jobs and the outline of a document (S3.1), each with a version number so that an agent notices a change by a person |
| **Events and logs** | `events.wait` with a filter (document changed, export done, comment for the agent, approval answered); `ofini log --follow --json`; errors with a code and the next useful step ([errors that repair the call](suite-tools-and-skills.md#errors-that-repair-the-call)) |
| **Pictures** | One `screenshot` tool for every studio: document, page, selection, region or 3D view, with a size limit; also in `ofini` without a window, where a renderer for it exists |
| **Undo and checkpoints** | Every call one undo step, `batch` one step for many, plus named checkpoints an agent sets and returns to (V0.1) |
| **Working beside the person** | The agent's name and color on the canvas (LV-1), locks per object, *Pause agent* |
| **Knowledge** | `llms.txt` and `llms-full.txt` on the website, generated from the capability catalog; `ofini skills export --for claude-code` writes our skills in the [Agent Skills](https://agentskills.io/) format, which many agents read; `AGENTS.md` in new code projects |
| **Tasks and questions** | With protocol [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog): long jobs as tasks, `input_required` for approvals; state is carried by handles, because sessions are gone |

**Permission profiles.** The person chooses per agent, in words:

| Profile | May | Asks |
| --- | --- | --- |
| *Look* | Read shared documents, take screenshots, check | Everything else |
| *Work with me* (default) | Edit shared documents with undo, create documents, export into a folder the person chose | Other files, network, publishing, deleting |
| *Free in this project* | The same for all files of one project folder, run its tasks, without questions | Leaving the folder, publishing, sending, secrets, money |
| *Free* | Everything the person can do in the app, after a clear warning, limited to a duration (1 hour, today, until switched off) | Never asks for the task itself. The agent still cannot read secrets, raise its profile or switch off the log |

An agent cannot change its own profile or confirm its own request, whatever text it reads. The person can loosen each
protection in a native dialog that says what it exposes, as decided for programs in
[ADR 0037](../adr/0037-project-processes-and-trust.md).

**Evals.** Twenty tasks across the studios, run by external agents through MCP and `ofini`, scored by checks on the resulting
file: solved, number of calls, tokens, wrong calls, undo needed. Recordings run in CI; live runs before a release. They reuse
the runner of V0.4. A tool that agents often call wrongly gets a better name or description first, not a longer manual.

**Risks.** A page or document that tells an agent what to do: the *Free* profiles make this worse, so documents opened from
outside keep their *untrusted* mark and the agent is told so. License notes for `llms.txt`
([format](https://github.com/AnswerDotAI/llms-txt), Apache-2.0) and Agent Skills
([repository](https://github.com/agentskills/agentskills), Apache-2.0): we use the formats, not code.

**Tasks:** AG-1 to AG-6.

## 6. Studios working together, and games

### One rule for all studios

Today content moves between studios in several ways: copy, Proto to Code links, Pixel round trip for World textures
([#217](https://github.com/philppplik/open-fini/pull/217)), workbook ranges in slides. The person has to know which one
applies. We introduce **one linked object** (IX-1): a reference to a document or a part of it, a version, a cached picture or
clip, and how to update it. Every studio shows the same small badge with *Update*, *Open the original*, *Unlink*.

| From → to | Today | What we build | Order |
| --- | --- | --- | --- |
| World → Scene | Nothing; T17 planned | World clip: camera, range, resolution, transparency. Draft picture at once, final frames in the background, cached by content. Changed scene: badge and update of changed ranges | 1 |
| World → Pixel, Layout, Presentation, Proto, website | Export by hand | Linked picture with a camera; the view can be turned in place. Turntable for slides; `<ofini-world>` for websites (T18) | 1 |
| Vector, Pixel → World | Import, texture round trip | Logo to a 3D object that follows the logo | 2 |
| Scene → Presentation, Code, Proto | Export by hand | Linked video with a poster picture | 2 |
| Spreadsheet → Presentation, Document, Layout, Scene | Ranges in slides, data merge | Linked tables and charts; one video version per row (`versions-from-table`) | 2 |
| Proto → Code → Proto | Code link; V4.2 planned | V4.2 | 3 |
| Proto, Vector → Scene | Nothing | Animated frame as a clip with alpha (after MO-1) | 3 |
| Brand colors and fonts → all | Separate palettes | A *brand* in the resource library (S2.9): change it once, see where it applies, update | 2 |

*Send to…* in every studio offers only targets that fit the selection, and the assistant has one tool for the same thing:
`suite_send { from, to, as: "linked" | "copy" }`. Skills that cross studios: `logo-to-3d-intro` (Vector, World, Scene),
`product-launch-kit` (Pixel, World, Layout, Scene, website), `data-to-video-versions`, `scene-from-storyboard`,
`3d-hero-for-website`, `deck-with-3d-model`.

### Games: World plus Code

**Exists.** World scenes with animation (#216), glTF export, web projects with a live preview, starters for small 2D games
(`engine/web/tpl/starters-games.js`), T18 (World player) planned. **Missing:** behavior, physics, input, sound, a way
to press *Play* in a scene.

**What we build.** A game is a normal web project in the Code Studio with a scene file and a small readable runtime,
not a closed engine. That way it can be published like any site, and a developer can continue in any editor.

| Piece | Choice | License | Note |
| --- | --- | --- | --- |
| Rendering | three.js, the same material compiler as the studio | MIT | Already vendored |
| Physics, collisions, character controller | [Rapier](https://github.com/dimforge/rapier) `@dimforge/rapier3d` 0.21.0 | Apache-2.0 | Rust compiled to WebAssembly, 5 MB unpacked for the package. The JavaScript bindings now live in the main repository. Downloaded with the first game, not part of the app start |
| Path finding | [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js) | MIT | Only in the templates that need it |
| Sound | Web Audio, own small mixer; [howler](https://github.com/goldfire/howler.js) not needed | — | Positions from the scene |
| Objects and behaviors | Own small component list; [koota](https://github.com/pmndrs/koota) (ISC) if projects outgrow it | — | |
| Rejected | [Bevy](https://github.com/bevyengine/bevy) (MIT or Apache-2.0), ammo.js | — | A second renderer and build chain; Rapier covers physics |

| In the World Studio | In the exported project |
| --- | --- |
| *Play* starts the scene in the viewport with a fixed time step and stops where it began; nothing is saved | `game.js` (loop with 60 steps per second, pause, restart), `scene.glb`, `behaviors/*.js`, `input.js`, `ui.html` |
| A *Behavior* card per object with ready blocks: solid, falls, can be collected, moves on a path, door, enemy follows, camera follows, starts a sound, finish | Each block is one readable file that can be edited |
| Collision shapes chosen automatically (box, capsule, hull), visible as an overlay | The same shapes |
| Controls named by action: move, jump, use | Keyboard, gamepad and touch from one list |

**Templates:** collect and jump (third person), obstacle ball, top-down adventure, product explorer (no game, but the
same technology). **Skills:** `game-from-idea`, `level-layout`, `game-feel` (camera, sound, feedback), `balance-and-playtest`
(the assistant plays through a script and reports dead ends), `game-performance`, `game-publish`. **Tools:** `game_behavior`,
`game_play` (start, send inputs, step, read state, screenshot), `game_check` (reachable goals, falls out of the world, frame
time), `game_export`.

**How it stays simple.** Someone says "a game where a fox collects acorns", gets a playable scene and changes it by
sentence or by card. Code is one click away and never required.

**Risks.** Endless scope: we do not promise multiplayer, consoles or large worlds. Behaviors are code: they run in the
sandboxed preview frame, not in the app. Characters need the work of [WD-3](#world-in-depth-tasks).

**Tasks:** IX-1 to IX-4, GM-1 to GM-4.

## 7. World in depth

**In place or in review:** WebGPU with WebGL 2 as fallback, physical materials, image-based light, shadows, 44 material nodes
and 26 starter materials (#214), node editor and baking (#217), modeling (#211, #212), animation (#216). **Planned:** shader
nodes (T9), post effects, particles and sky (T10), sculpting (T12), UV (T13), assistant tools (T15), renders to other
studios (T17), player (T18). This section adds what films and games need beyond that.

### Path tracing, light and reflections

| Option | State (2026-12-23) | Verdict |
| --- | --- | --- |
| Ray tracing in the WebGPU standard | [Requested for years](https://github.com/gpuweb/gpuweb/issues/535); a [ray query proposal](https://github.com/gpuweb/gpuweb/pull/11056) was opened on 2026-10-13. Nothing to ship on | Watch |
| [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) 0.0.31 (2026-12-09, MIT) with `WebGPUPathTracer` | Runs as compute shaders on [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) (MIT). Traces three.js material graphs [with listed limits](https://github.com/gkjohnson/three-gpu-pathtracer/blob/main/src/webgpu/API.md): opacity graphs are wrong in shadows, strong emission converges slowly, positions are not displaced. Its README calls the WebGPU part not yet stable. 749 KB unpacked | **Use**, version pinned, behind *Final picture (preview)*, on demand |
| Own path tracer in Rust on the processor | Runs anywhere, exact, slow; a second material system to keep equal | Only as a reference for tests, if differences cannot be explained otherwise |
| Rust with `wgpu` and hardware ray query (desktop) | Experimental in [wgpu](https://github.com/gfx-rs/wgpu) (MIT or Apache-2.0); a second renderer beside three.js | Later, after a measured spike (RE-1) |
| TextureCraft renderer (ArtCraft) | Path tracer and its own BVH in Rust (`crates/geom/src/bvh.rs`, `crates/render/src/trace/`) | Reference for that spike |

**For the person** this is one choice in the render dialog: *Fast* (what you see) or *Best light* (path traced, with a
progress bar and a usable preview after seconds). Before the render, unsupported material parts are baked (#217 can do it)
or named. Without WebGPU, *Best light* says why it is missing.

For real-time reflection and light we extend T10 rather than adding a system: reflection probes that place themselves in
rooms, screen-space reflections and ambient occlusion from the post stack, light linking, portals for windows, IES light
profiles as an import (S2.9), and *light by picture*: name a mood or give a reference and compare.

### Characters and animation

`three.js` can play skeletons and has a [retargeting helper](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/utils/SkeletonUtils.js);
our document model stores skins but does not edit them. Order: **use** characters, then **pose**, then **build** them.

| Step | Content | Source |
| --- | --- | --- |
| 1 · Play | Skins and morph targets play; clips on lanes with cross fade; also under Scene's frame-exact export | ArtCraft `CharacterAnimationManager.ts`: playhead-driven clip lanes, a good small model to port |
| 2 · Pose | Pick a joint in the view and turn it; two-bone inverse kinematics for hands and feet; pose library | ArtCraft `KinHelpers/FKHelper.ts`, `PoseModeSelector.tsx` as ideas; own IK (published two-bone formula) |
| 3 · Retarget | Map bone names to a standard human skeleton, preview, correct by hand; read BVH files | three.js helper as a start; own mapping |
| 4 · Rig | Place markers on a human model, get skeleton and weights; repair weights by painting | Own. [UniRig](https://github.com/VAST-AI-Research/UniRig) (MIT) as an optional model for strong graphics cards |
| 5 · Simulate | Rigid bodies baked to keys with Rapier; cloth and hair later | Rapier |

**Material for it.** One or two own mannequins under CC0 with about 30 basic motions; they do not exist yet. Mixamo files
may be used in a person's project, but not passed on as files (Adobe's own terms were read only in a forum summary), so
we never ship them. ArtCraft's excluded character files stay excluded.

### Shaders, simulation, content

- **Shaders:** T9 as planned. Add 12 finished looks (toon, hologram, water, glass with dispersion, fresnel glow, dissolve,
  holographic foil, snow on top, wet surface, force field, fur shells, print halftone) as editable graphs.
- **Simulation:** T10 particles, then rigid bodies baked to keys, then simple cloth. No fluid simulation planned.
- **20 new in-house materials** (QW-4), all procedural, tileable and made by us: brushed brass, hammered copper, corroded
  steel, carbon fiber, terrazzo, travertine, slate, cracked clay, wet asphalt, cobblestone, moss on rock, oak planks,
  walnut end grain, cork, linen, corduroy, quilted leather, woven rattan, frosted glass, iridescent foil. Compare the list
  with the 26 in #214 before starting; replace doubles.
- **Showcase** (WD-6): a small animated island built only with the World tools and `ofini`, as a `.ofini` file for the owner
  to judge as a template. It is also the first real test of T15.

### Skills and tools

[World concept, section 10](world-studio.md#10-ai-vibe-tools) lists 25 tools and 10 skills;
[suite tools](suite-tools-and-skills.md#world) adds 11 tools and 6 skills. New here:

| New World tool | Actions |
| --- | --- |
| `world_look` | Set a complete look: light, sky, exposure, post effects, color; compare variants |
| `world_character` | Import, play, blend, pose, retarget, look at |
| `world_scatter` | Plants, stones, people on surfaces with density, slope and distance rules |
| `world_simulate` | Drop, stack, collide; bake to keys |
| `world_path_trace` | Test picture, final picture, noise and time estimate |
| `world_shot` | Shot list with camera, length and movement; storyboard; send to Scene |
| `world_critique` | Contact sheet with findings: scale, floating objects, dark parts, repeated textures, empty composition |

| New World skill | Trigger |
| --- | --- |
| `stylized-environment` | "A cute island", "a neon street" |
| `realistic-interior` | "Show my room with this sofa" |
| `lighting-by-mood` | "Make it feel like early morning" |
| `character-in-scene` | "A person walks through the hall" |
| `camera-direction` | "Film it like a commercial" |
| `scene-critique` | "Why does it look cheap?" |
| `hero-material` | "Make it look like real brushed metal" |
| `data-to-3d` | "Turn this table into a 3D chart" |
| `packaging-mockup` | "My label on a bottle" |
| `architecture-massing` | "A house from these measurements" |
| `low-poly-asset-kit` | "Ten matching props for a game" |
| `motion-graphics-3d` | "Our logo flies in, loops" |
| `fix-imported-model` | "The model from the internet looks broken" |

| New Scene skill (beyond the [six planned](suite-tools-and-skills.md#scene)) | Trigger |
| --- | --- |
| `interview-edit` | "Two cameras, one conversation" |
| `music-video-cut` | "Cut it to the beat, faster at the end" |
| `trailer-structure` | "Make a trailer from this" |
| `tutorial-screen-recording` | "Clean up this screen recording" (zoom to clicks, waiting removed, chapters) |
| `documentary-stills` | "Bring these old photos to life" |
| `sound-design-basic` | "It sounds empty" (room tone, accents, music, ducking) |
| `dialogue-clean-up` | "The voice is noisy and too quiet" |
| `match-two-cameras` | "The shots look different" |
| `subtitle-translate` | "German subtitles, short lines" |
| `kinetic-typography` | "Animate the quote" |
| `3d-shot-insert` | "Put the product from World into this video" |
| `hook-and-retention` | "People stop watching after three seconds" |
| `accessibility-video` | "Captions, audio description, no flashing" |
| `storyboard-to-animatic` | "Turn these sketches into a rough film" |

Scene tools to go with them: `scene_transcript_edit` (SC-8), `scene_reframe` (SC-9), `scene_match` (color of two clips),
`scene_sync` (cameras by sound), `scene_world_clip` (T17), `scene_review` (black frames, flashes, clipped sound, text outside
the safe area).

**Tasks:** WD-1 to WD-7, SN-1 to SN-3.

## 8. Office compared with LibreOffice

**The license, plainly.** LibreOffice is under the [Mozilla Public License 2.0](https://www.libreoffice.org/licenses/), with
older parts under other terms. That license works per file: code copied or translated from it stays under it. OpenFini is MIT
and wants to stay in one license, so: **we may study how LibreOffice behaves, read its help, and use the installed program to
check our files; we do not copy or translate its code, icons or templates.** Whoever implements a feature works from the ODF
and OOXML standards and from observed behavior ([clean-room rules](../clean-room.md)).

**State of LibreOffice:** [26.8](https://whatsnew.libreoffice.org/26.8/) (2026-08-26) brought better justified text,
calculated fields in pivot tables, sections and mixed slide sizes in Impress, and editable table styles.

### Where Office is weak today

*Small windows.* The styles contain one rule for narrow windows in the shared Office frame: below 900 px the side panel
**disappears** (`styles/office.css` line 71). Spreadsheet, Presentation and the ribbon have no width rules. So at laptop
size with an open chat, functions are cut off or gone. This was read from the code, not tried in every window.

*Real files.* Round trips with our own files are tested; files from Excel, Word, PowerPoint and LibreOffice are not (R4.2,
R4.3). Until then, "opens your documents" is unproven.

### Priorities

P1 = a normal user meets it in the first week. "Has it": LibreOffice.

| # | Studio | Missing or weak | P | Size | Task |
| --- | --- | --- | --- | --- | --- |
| 1 | All | Ribbon with overflow menu, side panel as a drawer, chat beside a usable document from 1024 px, touch at 768 px | P1 | M | QW-3, OF-1 |
| 2 | All | Test with real files and with LibreOffice as a second reader | P1 | M | OF-2 (R4.2, R4.3, DO-1) |
| 3 | Document, all | Spelling with suggestions, language per paragraph, hyphenation | P1 | L | OF-3 (LA-10) |
| 4 | Document | PDF with embedded fonts (today Windows-1252 only) | P1 | M | OF-4 (R10.1, DO-6) |
| 5 | Document | Different first and even pages, page borders, sections with own direction | P1 | M | OF-5 (DO-5) |
| 6 | Document | Word comments and tracked changes survive a round trip | P1 | M | OF-5 |
| 7 | Spreadsheet | Select several ranges, pictures, comments and formatted text in cells | P1 | L | OF-6 (SH-5) |
| 8 | Spreadsheet | `LET`, `LAMBDA`, `A1#`, `INDIRECT`, `OFFSET` | P1 | M | OF-7 (SH-1) |
| 9 | Spreadsheet | Number, date and list separators by language | P1 | M | OF-7 |
| 10 | Presentation | Animations and media imported and exported; audio and video on slides | P1 | L | OF-8 (PR-5) |
| 11 | Presentation | Several masters, sections, text that shrinks to fit | P1 | M | OF-8 (PR-2, R10.5) |
| 12 | Presentation | Presenter view in its own window | P1 | S | QW-10 |
| 13 | Document | Mail merge for letters, labels, envelopes from a sheet | P2 | M | OF-9 (DO-3) |
| 14 | Document | Equations from and to Word (OMML); drawing shapes in text | P2 | L | OF-10 |
| 15 | Spreadsheet | Pivot tables as real pivot parts, refresh, calculated fields | P2 | L | OF-11 (SH-3) |
| 16 | Spreadsheet | Goal seek, solver, scenarios | P2 | M | OF-11 (SH-4) |
| 17 | Spreadsheet | ODS: charts and conditional formats written | P2 | M | OF-2 (R10.4) |
| 18 | Presentation | Morph transition | P2 | M | MO-1 matcher (PR-1) |
| 19 | Whiteboard | Connectors that route around shapes, libraries, live cursors, present from frames | P1 | M | OF-12 (WB-1, 2, 4, 6) |
| 20 | Draw (Vector) | Dimension lines, connectors, layers per page: covered by Vector and S4.4 | P2 | — | S4.4 |
| 21 | All | Fill in, comment, sign and redact PDFs | P2 | L | OF-13 (DO-2) |
| 22 | All | Macros: recorded steps become flows (FL-5); no Basic or VBA | P3 | — | FL-5 |

**Not planned:** a database program like Base, running macros of foreign files, exact pagination equal to Word. Differences are
listed after opening ("two things look different"), with a button that shows them.

**How it stays simple.** The ribbon shows the common functions of the current object. Everything else is in search and in
*More*. The assistant explains by doing: "add page numbers from page 3" is one request.

**Tasks:** OF-1 to OF-13.

## 9. Motion and transparency in Proto

### Motion

**Exists.** Interactions with triggers, smart animate between two frames, spring easing, a player, HTML export. **Missing:** a
timeline inside a frame, keys, loops, export of motion.

Figma opened Motion (help center article 39582753756695) as a beta on 2026-06-24: timeline, presets,
export to CSS, React, MP4, WebM and animated SVG, and Lottie since 2026-09-30 (forum posts by Figma).

| Piece | Decision |
| --- | --- |
| Model | Keys per layer and property in the frame, stored like World's (#216) and Scene's keys, one easing editor for all three |
| Two levels | *Effects* first: appear, slide, bounce, pulse, press, loop, stagger a list; one click with a preview on hover. *Timeline* opens below for details, as in World |
| Micro-interactions | Hover, press, focus, loading and success as ready states on components; `prefers-reduced-motion` gets a calm version automatically |
| Smart animate | Same matcher by name for frames and slides (PR-1) |
| Export | CSS and Web Animations in HTML and components; Lottie JSON and dotLottie; animated SVG; video and GIF through Scene. Before export a list says what a format cannot hold |
| Lottie | Write our own exporter from the public format documentation; test with [lottie-web](https://github.com/airbnb/lottie-web) (MIT). ArtCraft's `craft-libs/crates/lottie` as a reference for import. GSAP is not used: no open source license in its repository |

Assistant: `proto_motion` (preset, key, stagger, preview as a contact sheet, export); skills `micro-interactions`,
`onboarding-motion`, `logo-loader`, `motion-tokens`, `motion-review` (too slow, too much, ignores reduced motion).

### Truly transparent pages

The page color exists and may already be empty in the file format (`engine/proto/schema.js`, `validate.js`), but the
interface always falls back to `#f4f4f5` (`proto/panels/design.js` line 212, `proto/view.js` line 433) and screenshots to
white (`proto/ai-runtime.js` line 108). QW-2:

- Page color gets *Transparent*; the canvas shows a checkerboard with a subtle pattern (settable: dark, light).
- PNG, WebP and SVG export have no background unless a frame has one; HTML export writes no page color. JPEG and PDF say that
  they use white.
- Contrast checks, plugins and assistant screenshots treat it as *unknown background* and say so instead of assuming white.
- Accepted when an exported PNG has alpha 0 in the corners, the file survives save and reopen, and undo works.

**Tasks:** QW-2, MO-1 to MO-3.

## 10. ArtCraft as a source

The [license verdict](studio-gap-analysis.md#artcraft-and-photocraft-what-openfini-may-reuse) stands: code since the change of
license is under MIT or Apache-2.0. We choose MIT, name ArtCraft in the file header, in `THIRD_PARTY_NOTICES.md` and
in the clean-room log, pin a commit, and take no names, logos, excluded assets, older code or services.
**`craft-skills` has no license file: do not use it.**

These repositories are young and change daily; read on 2026-12-22 and 23. Paths are inside
[github.com/storytold](https://github.com/storytold). Descriptions come from their own package files; we have not run or
tested any of it.

| For | Repository and path (commit) | What it is | Verdict | Size |
| --- | --- | --- | --- | --- |
| Office, Layout | `craft-libs/crates/proof/src` (`8c27b5d5`) | Spelling, suggestions, hyphenation, reader for Hunspell dictionaries | **Port first**, as WebAssembly. Dictionaries have their own licenses, one check per language | M |
| Scene | `filmcraft/crates/audio-dsp/src/loudness.rs`, `ducking.rs` (`323d3456`) | Loudness by BS.1770, ducking | Rewrite in JavaScript, use as a test reference: our measurement exists | S |
| Scene | `filmcraft/crates/scopes/src`, `crates/color/src/lut.rs`, `log.rs` | Waveform, vectorscope; `.cube` and camera curves | Rewrite small; a shader is faster for scopes | M |
| Scene | `effectcraft/crates/track/src` (`a7e99d34`): `klt.rs`, `stabilize.rs`, `plane.rs`, `roto.rs`, `camtrack.rs` | Point, plane and camera tracking, stabilization, roto brush | **Port** `klt`, `stabilize`, `plane` as WebAssembly; the camera solver later | L |
| Scene | `craft-libs/crates/captions`, `crates/timeline` | Caption formats; OTIO, FCPXML, EDL | Port when professionals ask for the exchange | M |
| Scene, Proto | `craft-libs/crates/lottie/src` | Lottie and dotLottie reading and writing | Rewrite the export in JavaScript (our model is JavaScript), compare results | M |
| World | `artcraft/frontend/libs/components/pagescene/src/lib/engine/` (`9dc39b59`): `animation/CharacterAnimationManager.ts`, `KinHelpers/FKHelper.ts`, `cameraMath.ts`, `InfiniteGridHelper.ts` | Clip lanes, joint posing, camera math | **Port** the pure parts; rewrite the React interface | S each |
| World | same, `editor/SelectionOutlinePass.ts`, `PostProcessingPipeline.ts` | Post effects for the older WebGL renderer | Rewrite in our node system (T10) | — |
| World, Pixel | `texturecraft/crates/paint/src` (`a05b5548`): `raster.rs`, `stroke.rs`, `visibility.rs` | Painting on models across UV seams | Study for S4.6; port as WebAssembly if our own approach shows seams | L |
| World | `texturecraft/crates/bake/src` | Normal, height, occlusion, curvature from detailed to simple meshes | **Port** for `world_bake` | L |
| World | `materialcraft/crates/nodes`, `crates/eval` (`07dde418`) | Tileable noises, graph with a content cache | Idea of the cache for Flows; our nodes exist | S |
| Spreadsheet | `gridcraft/crates/functions/src` (`05df6c8b`): `ets.rs`, `dynamic.rs`, `financial.rs` | Function library | Reference for tests; rewrite single missing functions | S each |
| Document | `wordcraft/crates/layout/src` (`3b41137c`): `notes.rs`, `table_flow.rs`, `floats.rs` | Footnotes, tables across pages, floating pictures | Ideas and test cases. Our layout is HTML-based, so a port does not fit | — |
| Presentation | `deckcraft/crates/anim/src/morph.rs` (`85ace087`) | Morph matching | Ideas; our Proto matcher exists | S |
| Layout, print | `craft-libs/crates/prepress/src`, `crates/print/src/sheets.rs`, `crates/cms` | Ink plates, coverage, imposition, a CC0 profile made from FOGRA39 data | Reference for S4.1 and S4.2. The profile does not change the [decision](suite-tools-and-skills.md#open-questions) to bundle none | L |
| Layout | `designcraft/crates/compose/src/grep.rs` (`d776df98`) | Styles by pattern | Rewrite small (LA-4) | S |
| Pixel | `craft-libs/crates/raw/src/dng.rs` | DNG reading | Candidate for E4.2. Other camera formats: [clean-room rule 4](../clean-room.md) forbids private formats without a public specification | M |
| AI | `craft-ai-integrations` (`145a4f1c`): `ai-core`, feature catalog | Models as data with size, checksum, license; consent before a download; provider described by a file | Same design for LM-2; write it ourselves (small) | — |
| Flows | same, `craft-ai-comfyui` | Client for a ComfyUI server | Reference for one step type | S |

**Rule for porting:** port when the algorithm is hard, has tests and stands alone. Rewrite when it is interface code, tied to
their document model, or under 300 lines. The first port also sets the pattern: header, notice, golden tests, fuzzing for
anything that reads files. Every port needs the engine base E2.1.

## 11. Rust engines that pay off

(The request once said "engines in react"; Rust is meant.) The [engine plan](optimization-native-engines.md) has the measured
figures and the rule: move code only if a benchmark shows at least three times the speed, and never cross the border to
Rust per frame.

| Engine | Reason | Evidence | Verdict |
| --- | --- | --- | --- |
| Pixel filters, resampling | Live filters stutter | Measured: blur of 2 megapixels about 110 ms, goal 25 ms; live filter 133 ms, goal 33 to 50 | **Yes**, E2.1, E2.2 |
| Content-aware fill | Blurry above 60,000 pixels | Known limit | **Yes**, E2.3 |
| Video export and proxies | MP4 often missing on Linux; files over 4 GB fail | Known limits (SC-2) | **Yes**, E4.1 |
| Tracking, stabilization | Not possible in time in JavaScript for long clips (*estimate*) | Existing Rust code to port | **Yes**, SN-3 |
| Spelling | Large word lists with little memory | Existing Rust code to port | **Yes**, OF-3 |
| Physics | Needed for games | Rapier is ready | **Yes**, as a finished package |
| Speech and models | Separate native runtimes | [Section 4](#4-local-models-made-easy) | **Yes**, supervised, not our code |
| Text shaping | OpenType, right-to-left | E2.4, X-4 | **Yes**, one engine for all studios |
| World mesh kernel | Goal: change 100,000 points in 50 ms | Measure first (E5.3) | Only where missed |
| Path tracing | Quality on the desktop | [Section 7](#path-tracing-light-and-reflections) | After the three.js route, spike RE-1 |
| Spreadsheet calculation | Large workbooks block the window | Worker first (E1.3) | Not yet |
| Document models, flows, interface | Shared with the PWA and `ofini`, easy to change | — | **No**, stays JavaScript |

## 12. Professional presets and imports

Decided and planned as **S2.9**, see [Resources people bring themselves](suite-tools-and-skills.md#resources-people-bring-themselves):
all functions and presets for common jobs are built in; profiles, norm rule sets, swatches and templates can be imported by
everyone. This plan adds only new kinds for that library: flows, looks and light setups, IES light profiles, `.cube` color
tables, pose and motion clips, game behaviors, dictionaries.

## Wave plan

**Rules.** At most four tasks at once, one per lane, so that two agents rarely touch the same files. One task is one pull
request. Every task keeps the budgets for visible controls ([UX rules](suite-tools-and-skills.md#ux-rules-that-keep-this-calm)),
adds German texts, and is finished only when both halves work: reachable by asking, and by hand.

| Lane | Files it owns | Shared files: rebase daily, one small change at a time |
| --- | --- | --- |
| **A · AI and Vibe** | `app/src/vibe/`, `ui/vibe/`, `ai/`, new `app/src/flows/` | `vibe/session.js`, `vibe/tools/index.js`, `ui/vibe/chat.js`: **only lane A**. `styles/vibe*.css` |
| **B · Platform and agents** | `src-tauri/`, `cli/`, `engine/mcp/`, `capabilities/`, `ui/code/`, `engines/` | `src-tauri/src/lib.rs`, `Cargo.toml`, `cli/lib/main.mjs`: **only lane B** |
| **C · 3D, film, games** | `app/src/world/`, `engine/world/`, `app/src/scene/`, new `engine/web/game/` | `scene/timeline.js` (Scene, World and Proto use it) |
| **D · Design and Office** | `app/src/office/`, `app/src/proto/`, `engine/proto/`, `engine/layout/`, `engine/pixel/`, `engine/vector/` | `core/doc.js`, `engine/dl.js`: one task at a time |
| All | — | `scripts/size-budget.json`, `i18n/locales/`, `CHANGELOG.md`, `docs/capabilities.md` (generated: run `npm run capabilities` again, never merge by hand) |

### W0: land and polish

**First merge what is open.** Every open branch gets harder to merge each day; four of them conflict today
(#205, #208, #211, #215).

| Order | Pull requests | Why |
| --- | --- | --- |
| 1 | #218 | Fixes that prevent lost work; brings the journey runner every later task uses |
| 2 | #205, then #208 | The registry is the base of A and B; #208 is stacked on it |
| 3 | #206, then #215 | The process host is the base of local models, voice and tasks |
| 4 | #211 → #212 → #214 → #217, and #216 after #212 | The World stack. Look into the renderer hang in headless starts that #216 reports (3 to 4 of 12) before World leaves Labs |

**Quick wins.** Each is under one day and most have no dependency. ★ = seen by everyone at once.

| Id | Task | Lane | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| **QW-1** ★ | Message icons in Vibe always visible | A | — | `styles/vibe.css`, `vibe-ui.css`, `vibe-bubbles.css` | Visible without hover for both sides, light and dark, contrast 3:1 or better |
| **QW-2** ★ | [Transparent pages](#truly-transparent-pages) in Proto | D | — | `proto/panels/design.js`, `proto/view.js`, `proto/ai-runtime.js`, `engine/proto/export*`, `engine/proto/lint.js` | See the list there |
| **QW-3** ★ | Office: side panel as a drawer under 900 px, ribbon scrolls or folds | D | — | `styles/office*.css`, `office/toolkit/ui.js` | All commands reachable at 768, 1024 and 1280 px; journey with the chat open |
| **QW-4** ★ | [20 new materials](#shaders-simulation-content) | C | #217 | `engine/world/material/presets.js` | Tile without a seam, same look on both backends within the test limit, searchable |
| **QW-5** | Loudness: normalize and ducking (SC-7) | C | — | `scene/audio.js`, `scene/ai-auto.js` | Target −14 or −16 LUFS within 0.5; undo; assistant tool |
| **QW-6** ★ | `ofini agent connect` and *Connect an agent* | B | — | new `cli/lib/agent.mjs`, `ui/vibe/settings-mcp-server.js` | Claude Code, Codex, Cursor, OpenCode; backup; undo; test call |
| **QW-7** | `llms.txt`, `ofini skills export` | B | — | `site/build.mjs`, new `cli/lib/skills.mjs` | Generated in the build, valid Agent Skills folders |
| **QW-8** ★ | The assistant can run app commands by id | A | #205 | `vibe/tools/system.js` | "Open the layers panel in split view" works; risky commands ask |
| **QW-9** | Device check in the Doctor (LM-1) | B | — | new `src-tauri/src/device.rs`, `ui/` Doctor | RAM, graphics memory, disk on three systems; "unknown" instead of a guess; nothing leaves the device |
| **QW-10** | Presenter view in its own window | D | — | `office/slides/present.js` | Two screens; falls back to today's view |
| **QW-11** | Harmonize a layer with its background (PX-7) | D | — | `engine/pixel/adjustments.js` | As R11.4 |
| **QW-12** | Present a whiteboard from its frames (WB-4) | D | — | `office/board/view.js` | Arrow keys, animated camera, reduced motion |
| **QW-13** | Refresh the Pixel wiki page (PX-15) and known limits | D | — | `wiki/`, `docs/known-limits.md` | `npm run wiki:check` |

### W1 to W5 at a glance

| Wave | Goal a person can feel | A · AI and Vibe | B · Platform and agents | C · 3D, film, games | D · Design and Office |
| --- | --- | --- | --- | --- | --- |
| **W1** | "I ask for a 3D island and watch it grow. I can undo any step." | V0.1, LV-1, V0.4, LV-2 | S1.4, LM-2, LM-3, S2.4 | T15 (with S3.3), WD-6, T17, T10 | OF-1, OF-2, S1.3, OF-5 |
| **W2** | "Private AI with one button. I talk, it does." | S2.3, VC-1, VC-2, VC-3, S2.2 | LM-4, E0.1, E2.1, VC-4, AG-1, S1.5, S1.6 | WD-1, T9, IX-1, SN-1, SN-2 | S1.7, S1.8, S2.6, S2.7, MO-1, OF-3 |
| **W3** | "My recurring work runs by itself. Any agent can use everything." | FL-1, FL-2, FL-3, V0.2, V0.3 | S3.1, AG-2, AG-3, AG-4, LM-5, S2.5 rest | S2.8, T18, GM-1, GM-2, WD-2, WD-3 | OF-6, OF-7, MO-2, OF-4, OF-8 |
| **W4** | "I make a game, a film with my 3D shots, an app." | FL-4, FL-5, LV-3, V1.1, V1.4, VC-5 | C0.1, C0.4, C1.1, C1.2, C1.4, S3.2, AG-5, E2.2, E2.3 | GM-3, GM-4, SN-3, T12, T13, WD-4 | S2.9, OF-9, OF-12, MO-3, S3.4, S3.5, IX-2 |
| **W5** | "Professionals stay, because it goes deep." | V1.2, V1.3, V2.*, V3.*, VC-6, FL-6, LM-6 | C2.*, C3.*, E1.*, E3.*, E4.1, AG-6, LM-7, RE-1 | S2.11, T14, WD-5, WD-7, S4.5, S4.6, IX-3, IX-4 | S3.6 to S3.8, OF-10, OF-11, OF-13, S4.1 to S4.4, S4.7, gap items below |

Within a cell the order is the order of work. A free lane takes the next task of its own cell, not one of another lane.
T17 may start when #216 is in; WD-6 starts as soon as the first ten T15 tools work. S2.2 waits for S1.8, and S3.1 delivers
studio by studio, Scene last (after S2.8).

### New tasks

**AI workflows**

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| FL-1 | Flow format, checker, runner with cache, limits, approval and resume; `ofini flow run, check, list, log, resume` (command file through lane B) | L | #205 | new `engine/flows/`, new `cli/lib/flow.mjs`, new ADR | The example of [section 1](#what-we-build-flows) runs in the app and without a window with the same files as result; a changed input voids an approval; a run resumes after the process was ended |
| FL-2 | List view, run view with previews and cost, templates | M | FL-1 | new `app/src/flows/`, `ui/vibe/` | Someone new runs *Product photos to posts* in under two minutes without help text |
| FL-3 | *Turn this chat into a flow*; *Describe it* | M | FL-1, V0.1 | `vibe/tools/`, `flows/record.js` | Eight of ten recorded test chats become a flow that runs |
| FL-4 | *Show as nodes* on the shared canvas | M | FL-2, #217 | `flows/canvas.js`, `ui/nodes/` | List and canvas edit the same file; everything by keyboard |
| FL-5 | Recorder without a chat, *Repeat on many files* (is S4.8, X-2 and PX-6) | M | FL-1, S2.6 | `flows/record.js` | 50 pictures; one failure does not stop the others |
| FL-6 | Triggers while the app runs (is V4.4), sharing, more templates | M | FL-2, owner decision | `flows/triggers.js` | Missed schedules are shown, not run in a burst; a shared flow arrives switched off |

**Seeing the AI build**

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| LV-1 | *Now* line and marks on the canvas, *Follow*; one adapter per studio | M | #205 | `ui/vibe/chat.js`, `ui/vibe/tool-format.js`, new `ui/ai-marks.js` | In all studios with a canvas; tool names never shown; calm with reduced motion |
| LV-2 | Result card with before and after, undo of one step, *Continue by hand* | M | V0.1 | `ui/vibe/changes.js`, `undo-ui.js` | Undo of a middle step works or says which later step depends on it |
| LV-3 | Growing preview for design, slides, 3D and video; variants to choose from | M | LV-1, T15 | `ui/vibe/preview-card.js` | First picture under 2 s after the first change; three variants cost at most three runs |

**Voice**

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| VC-1 | Fixed commands on the registry, German and English, dictation versus command | M | #205, S2.3 | new `vibe/voice-commands.js` | 100 spoken test commands per language as text; under 5 wrong runs per 100 |
| VC-2 | Voice bar: heard, doing, stop, spoken confirmation | M | VC-1, LV-1 | `ui/vibe/panel-voice.js`, new `ui/voice-bar.js` | A risky action needs the object's name; Esc and "stop" end speech and run |
| VC-3 | Interruption, short spoken answers, "no, the other one" | M | VC-2 | `vibe/speech*.js` | The voice falls silent within 200 ms after the person starts to speak |
| VC-4 | Local speech pack: sherpa-onnx, VAD, recognition, one voice per language | L | LM-2, #206 | new `src-tauri/src/speech.rs`, `platform/engines.js` | Works without a network; German and English; a voice's license checked before it enters the catalog |
| VC-5 | Speed measurement, spoken test set, numbers on controls | M | VC-3, VC-4 | `tests/vibe/voice/`, new `ui/voice-labels.js` | Goals of [section 3](#what-we-build-hands-free) measured on a reference device; a task done without hands |
| VC-6 | Cloud realtime voice with the user's key | M | VC-3, S2.2, owner decision | `ai/providers/` | Cost visible while it runs; ends by itself after silence; same tools and approvals |

**Local models** (LM-1 is QW-9)

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| LM-2 | Signed catalog, download with resume, checksum, move and delete; shared with R11.1 | M | QW-9 | new `src-tauri/src/packs.rs`, new `app/src/ai/catalog.js` | A changed byte is refused; continues after a restart; license shown before the download |
| LM-3 | `llama.cpp` supervised: start, key, health, unload, fall back to the processor | L | LM-2, #206 | new `src-tauri/src/inference.rs`, `ai/providers/` | Chat with tools on Windows, macOS and Linux; no window freeze; a crash shows one sentence and restarts |
| LM-4 | *Private AI on this device*: three cards, one button, speed test, honest text | M | LM-3 | `ui/vibe/panel-models.js` | From a fresh installation to the first answer with two clicks plus waiting |
| LM-5 | Small jobs here, large ones in the cloud: routing by task with evals | M | LM-4, V0.4 | `ai/routing.js` | Default model chosen from eval results, written down |
| LM-6 | Vision pack: cut out, select subject, depth (is R11.4, PX-9, PX-14) | L | LM-2 | `engine/pixel/selection.js`, `src-tauri/src/speech.rs` as pattern | Better than today's classical method on the test pictures |
| LM-7 | PWA: speech and cut out with transformers.js | M | LM-2 | new worker | Works in Chromium offline; clear text where WebGPU is missing |

**External agents**

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| AG-1 (built, [ADR 0045](../adr/0045-agents-in-every-studio.md)) | Four permission profiles with time limit, per agent; self-approval impossible | M | S1.4 | `engine/mcp/`, `ui/vibe/settings-mcp-server.js`, `docs/security.md` | Tests try to raise the profile through text, tools and files, and fail |
| AG-2 | State with versions, `events.wait`, `ofini log --follow --json` | M | S1.4, S3.1 | `engine/mcp/providers/`, `cli/lib/` | An agent notices a manual change and does not overwrite it |
| AG-3 | `screenshot` for every studio, checkpoints, `batch` | M | S3.1, V0.1 | as above | Same picture tool everywhere; a batch is one undo step |
| AG-4 | 20 agent evals across the studios | M | V0.4, S3.1 | new `tests/agents/` | Recorded baseline; the worst five tools improved |
| AG-5 | Agent guide per studio, generated examples, `AGENTS.md` for new projects | S | QW-7, S3.1 | `docs/`, `ai/packs/guides` | Every example runs in CI |
| AG-6 | Extensions add capabilities, skills, flow steps and materials with their own permissions | L | S2.6 | `app/src/extensions/` | A sample extension appears in search, assistant, MCP and flows |

**Working together and games**

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| IX-1 | Linked object: model, badge, update, `suite_send`; first World to Scene and Pixel | L | T17 | new `core/links.js` | Change the scene, update the film; missing original keeps the last picture; undo |
| IX-2 | Linked pictures in Layout, Presentation, Proto; tables and charts from Spreadsheet | M | IX-1 | `office/slides/sheet-link.js`, `engine/layout/` | Same badge and words everywhere |
| IX-3 | Brand across studios | M | S2.9 | `app/src/resources/` | Change one color, see all uses, apply as one step per document |
| IX-4 | The six skills across studios, each with an eval | M | IX-1, IX-2 | `ai/packs/` | Checked results from a one-line request |
| GM-1 | Runtime: loop, input, components, sound; export as a web project | L | #216, T18 core | new `engine/web/game/` | A scene becomes a project that runs offline; runtime under 60 KB gzip without three.js and physics (goal) |
| GM-2 | Rapier, collision shapes, character controller, *Play* in the studio | L | GM-1 | `engine/web/game/physics.js`, `world/play.js`, `scripts/vendor.mjs` | Same input gives the same path twice; stopping restores the scene exactly |
| GM-3 | *Behavior* card, blocks, four templates | L | GM-2 | `world/panels/behavior.js` | A layperson builds *collect and jump* without code |
| GM-4 | Game tools and skills, automatic play test | M | GM-3, T15 | `capabilities/defs/world/`, `ai/packs/` | "A game where a fox collects acorns" gives a winnable game in 8 of 10 runs |

#### World in depth tasks

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| WD-1 | *Best light*: path-traced pictures on demand, limits named or baked before | M | #217 | new `world/render/pathtrace.js`, `scripts/vendor-three.mjs` | Reference scenes against known results; loads only when used; *Labs* until the library calls it stable |
| WD-2 | Reflection probes, light linking, *light by picture*, 12 shader looks | M | T9, T10 | `world/render/` | Both backends |
| WD-3 | Skins and morphs play, clip lanes, pose with IK, two own mannequins | L | #216 | `engine/world/`, new `world/panels/pose.js` | Imported character walks, looks at an object, exports to glTF and Scene |
| WD-4 | Retarget, BVH import, 30 basic motions | L | WD-3 | `engine/world/retarget.js` | Test motions on three different skeletons; feet slide under a set limit |
| WD-5 | Rig and weights for human models | L | WD-4, T12 | `engine/world/rig.js` | From a static model to a walking one with at most 15 markers |
| WD-6 | Showcase island, made with tools and `ofini` only | S | first T15 tools, QW-4 | outside the repository until the owner decides | `.ofini` file with materials, shaders, light and animation; list of what was missing |
| WD-7 | Rigid bodies baked to keys, simple cloth | L | GM-2 | `engine/world/simulate.js` | Same result twice; editable afterwards |

**Scene, Proto, Office, engines**

| Id | Task | Size | Depends | Files | Done when |
| --- | --- | --- | --- | --- | --- |
| SN-1 | The 14 new and 6 planned skills with checks | M | V0.4 | `ai/skills-scene.js` | Each skill has an eval; every Scene tool named by a skill |
| SN-2 | Cut by transcript (SC-8), `.cube` and scopes (SC-5), reframe (SC-9), `scene_review` | L | VC-4 for own transcripts | `app/src/scene/` | Deleting a sentence closes the gap without a click in the sound |
| SN-3 | Tracking and stabilization from ArtCraft (R16.3, R16.4, SC-3) | L | E2.1 | `engines/track/` | Text follows a point on test clips; notices and golden tests |
| MO-1 | Motion model, effects, timeline, assistant tool (PT-5); shared matcher (PR-1) | L | #216 | `engine/proto/motion.js`, `proto/panels/`, `scene/timeline.js` | *Slide in* with one click; editable below; plays in the HTML export |
| MO-2 | Export: CSS, Web Animations, animated SVG, Lottie, video | M | MO-1 | `engine/proto/export/` | Rendered result compared with the player; losses listed before |
| MO-3 | States for components, reduced motion, five skills | M | MO-1 | `engine/proto/`, `ai/packs/proto.js` | A button with hover, press and loading from one sentence |
| OF-1 | Office frame for all widths: ribbon overflow, drawer, touch sizes; replaces the parts of QW-3 that were provisional | M | QW-3 | `office/toolkit/ui.js`, `styles/office*.css` | Journeys at 768, 1024, 1280 px and at 200 % text size |
| OF-2 | Real-file corpus, round trip with LibreOffice in CI, ODS charts | M | — | `tests/office/interop/`, `scripts/interop-check.mjs` | As R4.2, R4.3, R10.4; list of differences published |
| OF-3 | Spelling, suggestions, languages, hyphenation; in all text studios | L | E2.1 | new `engines/proof/`, `ui/` | German and English; dictionary licenses recorded; typing stays under 16 ms per key |
| OF-4 | Fonts embedded in PDF | M | — | `app/src/engine/office/` PDF writer | As R10.1 |
| OF-5 | First and even headers, borders, Word comments and changes | M | OF-2 | `office/document/` | Corpus files keep them |
| OF-6 | Several ranges, pictures, comments, formatted text in cells | L | — | `office/sheet/view.js`, `model.js`, `xlsx.js` | Round trip in XLSX and ODS |
| OF-7 | `LET`, `LAMBDA`, `A1#`, `INDIRECT`, `OFFSET`; formats by language | M | OF-6 (same files) | `office/sheet/formula.js`, `numfmt-code.js` | As R10.2, R10.3; a German sheet shows 1.234,50 |
| OF-8 | Media, animations, several masters, sections, fit text | L | OF-2 | `office/slides/` | Real PPTX with two masters and a video survives |
| OF-9 | Mail merge | M | OF-6 | `office/document/`, `engine/layout/data-merge.js` | 100 letters from a sheet; labels |
| OF-10 | Equations (OMML), shapes in text | L | OF-5 | `office/document/` | Word opens and edits them |
| OF-11 | Real pivots, goal seek, solver | L | OF-7 | `office/sheet/depth*.js` | Excel refreshes our pivot |
| OF-12 | Whiteboard: routed connectors, libraries, live cursors, Mermaid | M | — | `office/board/` | As WB-1, WB-2, WB-5, WB-6 |
| OF-13 | PDF: comment, fill, sign, redact | L | OF-4 | new `engine/pdf/` | Redacted text is really gone from the file |
| RE-1 | Spike: Rust path tracer with `wgpu` ray query against WD-1 | M | WD-1 | outside `app/` | Written comparison: speed, picture, size; then decide |

### Open work of the other concepts

Their texts keep the details; this table only gives them a place.

| Source | In W1 to W4 | In W5 or later |
| --- | --- | --- |
| [Suite](suite-tools-and-skills.md#wave-plan) | S1.3 to S1.8, S2.2 to S2.9, S3.1 to S3.5. In review: S1.1 (#205), S1.2 (#208), first part of S2.5 (#218). Done: S2.1, S2.10 | S2.11, S3.6 to S3.8, S4.1 to S4.7. S4.8 is FL-5 |
| [Vibe](vibe-studio-next.md#wave-plan) | V0.1 to V0.4, V1.1, V1.4 | V1.2, V1.3, V2.1 to V2.4, V3.1 to V3.4, V4.1 to V4.3. V4.4 is FL-6 |
| [Code](code-studio-ide.md) | C0.1, C0.4, C1.1, C1.2, C1.4. In review: C0.2 (#215), C0.3 with the real terminal of C1.3 and trust per folder (#206) | C2.1 to C2.4, C3.1 to C3.4, C4.1 to C4.4 |
| [Engines](optimization-native-engines.md#wave-plan) | E0.1, E2.1 to E2.3 | E0.2 to E0.4, E1.1 to E1.4, E2.4, E3.1 to E3.4, E4.1 to E4.4, E5.1 to E5.4 |
| [World](world-studio.md#19-build-plan) | T9, T10, T12, T13, T15, T17, T18. In review: T6, T8, T11 | T14 |
| [Gaps](studio-gap-analysis.md) | Named in the tasks above | X-3 version history first (also PT-1), then VI-2 generation layer with PX-8 and WO-3, VE-2 and VE-3, PX-1, LA-1 to LA-9, PX-2 with E5.1, PT-2, X-7. WO-4 is WD-1 |
| [Roadmap 2.0](roadmap-next-major.md) | R4.1 to R4.3, R10, R11.4 | R13 to R15, R17 to R19, R21, R22. R1.2 and R1.3 (signing) need the owner |

**If capacity is short,** cut in this order: OF-10, OF-11, WD-7, WD-5, S4.*, C4.*. Do not cut S1.4, V0.1, V0.4, OF-2 or
the bug hunt: everything else stands on them.

**Bug hunt runs all the time.** Every wave ends with one round per studio changed in it, using the
[method](suite-tools-and-skills.md#bug-hunt) and journeys from #218. No new feature starts in a studio with an open bug that
loses work.

### Recommended order for visible benefit

| # | Task | What people notice |
| --- | --- | --- |
| 1 | Merge the open pull requests | World with modeling, materials and animation; master pages; folders on disk |
| 2 | QW-1, QW-2, QW-3, QW-4 | Wishes and annoyances of today are gone |
| 3 | V0.1 + LV-1 | You see what the AI does and can take back each step |
| 4 | T15 + WD-6 | 3D scenes by asking |
| 5 | LM-2 to LM-4 | Free, private AI with one button |
| 6 | T17 + IX-1 | 3D shots in films, updated with a click |
| 7 | OF-1 + OF-2 | Office works on a laptop and with real files |
| 8 | VC-1 to VC-4 | Talking instead of clicking |
| 9 | S1.4, S3.1, QW-6, AG-1 | Any agent in all studios, in one step |
| 10 | FL-1 to FL-3 | Repeated work becomes a button |

## Risks

| Risk | Answer |
| --- | --- |
| Too many functions, crowded interface | Budget check (S2.4) in CI; new functions start in search and in the assistant, not in a toolbar |
| Many half-finished things | At most four tasks; a wave ends only with its round of bugs fixed; Labs flags until acceptance |
| The assistant gets worse with more tools | S2.2 before the large tool sets become default; evals decide |
| An agent or a flow does harm | Registry risk levels, undo, approval tied to parameters, limits for money and time, secrets never in the context |
| Dependencies that change weekly (llama.cpp, path tracer, ArtCraft) | Pinned versions with checksums, thin adapters, updates only with a test run |
| Licenses | A row in `THIRD_PARTY_NOTICES.md` and the clean-room log per item; model weights and voices are checked one by one |
| Download and start size | Everything new loads on demand; budgets in `scripts/size-budget.json` |

## Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | May finished pull requests be merged in the order of W0? | Yes, soon |
| 2 | World tools (T15) before the rest of the registry waves S2? | Yes, built on the registry from the start, so nothing is done twice |
| 3 | Download engines and models from GitHub and Hugging Face, or from an own mirror? | Original sources with our signed checksums; mirror only the engine files if a source fails |
| 4 | May flows run while the app is closed? | Not at first. Later through the system's scheduler and `ofini`, switched on per flow |
| 5 | Cloud realtime voice? | Yes as an option with the user's own key; local stays the default |
| 6 | How free may the *Free* agent profile be? | As in the table: time limit by default; the person can loosen the rest in a native dialog, an agent never can |
| 7 | First code from ArtCraft: spelling, then tracking? | Yes, with one review of notices and origin before the first merge |
| 8 | Path tracer that is "not yet stable"? | Yes, in Labs, with a pinned version |
| 9 | Which models do the evals use, and who pays? | One large cloud model, one small, one local; a fixed monthly limit |
| 10 | When do Proto and World leave Labs? | Proto after MO-1 and a bug round; World after T15 and the renderer hang is explained |
| 11 | Who makes the mannequins and motions? | Own work under CC0, made in World; no Mixamo files |

## Not verified

- Quality and speed of any local model with our tools. No model was run; memory statements are estimates.
- Speed figures of OpenAI, Freefall, OpenSky, Kyutai and TextureCraft are their own.
- Whether Skydive will get a public API or come to private users in the EU. Its documentation names neither.
- Licenses of single Pocket TTS voices and of Qwen3-ASR; quality of German voices and of recognition with accents.
- Office at small sizes: read from the styles, not tried on devices.
- WebGPU in WebKitGTK: no release note mentions it; no explicit statement found.
- Mixamo terms: read in a forum summary of Adobe's answers, not in the contract.
- Release notes in the LibreOffice wiki were not reachable; the "what's new" page was used.
- Zapier's approval step and Figma's Lottie export: read in search results and forum posts.
- ArtCraft code: names, descriptions, sizes and licenses were read; nothing was built, tested or searched for foreign code.
- Connecting Cursor and Codex by hand is still an open check in [mcp-server.md](../mcp-server.md).
