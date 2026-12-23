# OpenFini as an AI-native creative suite: master plan

Status: **proposed**, written 2026-12-23 at 1.4.0-beta.1 (`main` at 4f225b43, pull request #213).

This is the plan for the next stretch and the one list of all open work. It does not replace the existing concepts; it
adds what they do not cover and puts everything into one order:
[suite tools and skills](suite-tools-and-skills.md) (S tasks), [Vibe Studio](vibe-studio-next.md) (V),
[Code Studio](code-studio-ide.md) (C), [engines](optimization-native-engines.md) (E), [World Studio](world-studio.md) (T),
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
| External agents | All studios through MCP and `ofini`, connected in one step, three permission profiles, a skill export and measured success |
| World to Scene, games | A World clip that stays linked to its scene; games as a web export with Rapier physics and four templates |
| World depth | Path-traced stills with `three-gpu-pathtracer` behind a flag; character import, posing and retargeting before own rigging |
| Office | First: nothing may disappear at a small window, and real files must survive. Then features by the table below |
| Proto | Transparent page: a quick win. Motion timeline: reuse the keyframes Scene and World already share |
| Rust | Only where measured. Pixel filters, video export, tracking, spell checking and speech; not the document models |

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

**Tasks:** VC-1 to VC-6.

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
| *Free* | Everything the person can do in the app, after a clear warning, limited to a duration (1 hour, today, until switched off) | Never: secrets are not shown, profiles cannot be raised, logs cannot be switched off |

An agent cannot change its own profile or confirm its own request, whatever text it reads.

**Evals.** Twenty tasks across the studios, run by external agents through MCP and `ofini`, scored by checks on the resulting
file: solved, number of calls, tokens, wrong calls, undo needed. Recordings run in CI; live runs before a release. They reuse
the runner of V0.4. A tool that agents often call wrongly gets a better name or description first, not a longer manual.

**Later, the other direction:** V3.4 lets OpenFini use an external coding agent inside Vibe.

**Risks.** A page or document that tells an agent what to do: the *Free* profiles make this worse, so documents opened from
outside keep their *untrusted* mark and the agent is told so. License notes for `llms.txt`
([format](https://github.com/AnswerDotAI/llms-txt), Apache-2.0) and Agent Skills
([repository](https://github.com/agentskills/agentskills), Apache-2.0): we use the formats, not code.

**Tasks:** AG-1 to AG-6.
