# Local speech and SVG models: what to offer

Status: **research, first test done (SP-0)**, nothing built. Web pages were read on 2026-12-26, the test ran on 2026-12-26 and 2026-12-29. This page details VC-4 of [ai-native-suite.md](ai-native-suite.md#local-or-cloud) and changes its choice of runtime.

*Maker* marks a claim of the people who built the model. *Third party* marks a measurement by somebody else. *Estimate* marks
our own reckoning. WER is the share of wrong words, lower is better. "10x" means ten seconds of sound per second of computing.

## Recommendation

| | Recognition | Voice |
| --- | --- | --- |
| **Default** | Cohere Transcribe 2.0 Nano, 473 MB, Apache-2.0 | Pocket TTS, about 220 MB per language, CC-BY-4.0 |
| **Strong machines** | Cohere Transcribe 2.0 (2B), 2.27 GB, Apache-2.0 | The same voice. Qwen3-TTS later, for voice-overs |

The main reason: **both run on the llama.cpp server that OpenFini already downloads and supervises.** It now has
[transcription](https://github.com/ggml-org/llama.cpp/pull/34034) (Cohere merged 2026-12-11) and
[speech output](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal/tts.md) (Pocket TTS voices
[merged 2026-11-02](https://github.com/ggml-org/llama.cpp/pull/31429)). Our pinned b13638 is from 2026-12-22, so it should
contain both; SP-0 has to confirm it. No second runtime is needed.

**This depends on one test.** Voice commands are short, and that is Nano's weak spot:

- The maker advises [merging pieces under 4 seconds and naming the language](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano).
  One tester got [no text from a 2-second clip](https://computingforgeeks.com/cohere-transcribe-2-self-hosted/) in another runtime.
- With llama.cpp, one project measured [0.5 to 0.9 s for sentences of 2.5 to 4.6 s](https://github.com/hasso5703/alzeo/pull/103)
  on five processor cores. Our goal for fixed commands is 0.3 s.
- It is not a streaming model. Text appears after a pause, or by repeating the recognition while the person speaks.

If Nano fails SP-0, take **Parakeet Ultra** with sherpa-onnx. It is a second runtime, but fast on an old laptop.

## First test (SP-0)

One Windows ARM64 computer (10 cores, 16 GB), llama.cpp b13638, 4 threads, processor only, other programs running (German commands
at 54 to 82 percent load, English ones at up to 100; under full load times were several times longer). All speech was made by computers; **no person was recorded yet**. "Understood" means that the fixed commands
of the voice bar did the right thing.

| | Nano | Parakeet Ultra, 8 bit, sherpa-onnx |
| --- | --- | --- |
| German commands, voice *juergen*, two readings | **34 of 40** | **35 of 40** |
| the same with noise (10 dB) | 28 of 40 | 29 of 40 |
| English commands, three voices | 60 of 60 | 59 of 60 |
| the same with noise | 58 of 60 | 56 of 60 |
| German longer answers, wrong words | 1 of 67 | 1 of 67 |
| Time for a German command, median | 0.11 s | 0.15 to 0.25 s |
| Silence | invented a sentence for digital silence; nothing for noise | nothing |
| Memory | about 0.7 GB | about 1.0 GB |

| Pocket TTS, German, ready voice | |
| --- | --- |
| First sound, median and longest | 0.53 s, 0.59 s |
| Speed | 3.2x |
| Memory | about 0.43 GB |
| Eight answers, three readings each | every word understood by Nano, for *juergen* and for *alba* |

- **English passes. German does not reach 95 of 100 yet.** Both recognizers fail on much the same clips ("schließ", "World Studio"), so the
  made-up speech has a part in it. Recordings of a real person decide.
- Parakeet is not clearly better and needs a second runtime and 0.67 GB. Stay with Nano.
- Some misses can be repaired in our command words: "zeigt das Raster" for "zeig das Raster", "Word Studio" for "World Studio".
- **Model and voice must come from the same edition.** The German file of EryriLabs has other weights than Kyutai's present German model.
  With Kyutai's ready voices it broke off after 0.3 s. After we put Kyutai's own weights, word list and codec into the file, no word was
  lost. Without the ready voice, each request first encodes a speaker clip, 2.5 to 3.2 s under full load.
- The app waits for 1.2 s of silence before it recognizes anything. That is now the largest part of the delay.
- Not measured: x64, macOS, Linux, a second person listening.

## Speech recognition

German WER is on the FLEURS test set unless noted. Laptop speed is
[Handy's table](https://models.handy.computer/languages/de) (third party, as are the [English values](https://models.handy.computer/)): AMD Ryzen 4750U, processor only, 8-bit files.

| Model | License of weights | German WER | English WER | Size | Laptop speed | Live |
| --- | --- | --- | --- | --- | --- | --- |
| [Cohere Transcribe 2.0 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) | Apache-2.0 | 3.68 maker | 3.95 maker | [473 MB](https://huggingface.co/ggml-org/cohere-transcribe-2.0-nano-GGUF) | not found; see below | No |
| [Cohere Transcribe 2.0](https://huggingface.co/CohereLabs/cohere-transcribe-2.0) (2B) | Apache-2.0 | 2.45 maker, [2.69](https://gist.github.com/pskraemer11/ac1d514a4d32db55db978e53a426742c) third party | 2.98 maker | [2.27 GB](https://huggingface.co/ggml-org/cohere-transcribe-2.0-GGUF) | not found | No |
| [Parakeet Ultra](https://huggingface.co/moondream/parakeet-ultra) (Moondream) | CC-BY-4.0 | 3.61 maker, 4.58 third party | 4.26 third party | [0.67 GB](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8) | 13.3x | No |
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) | CC-BY-4.0 | 5.04 maker, 5.24 third party | 4.83 third party | 0.69 GB | 13.7x | In chunks |
| [Qwen3-ASR 1.7B](https://github.com/QwenLM/Qwen3-ASR) | Apache-2.0 | [3.92](https://arxiv.org/html/2601.21337v2) maker, 4.25 third party | 3.23 third party | 2.04 GB | 2.5x | Only with vLLM |
| Qwen3-ASR 0.6B | Apache-2.0 | 6.48 maker, 6.80 third party | 4.23 third party | 0.79 GB | 5.3x | Only with vLLM |
| [Nemotron 3.5 streaming](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) | OpenMDW-1.1 | 8.2 to 9.9 maker, 10.33 third party | 7.90 third party | 0.70 GB | 10.6x | Yes, from 80 ms |
| [Nemotron Labs Unified](https://huggingface.co/nvidia/nemotron-labs-unified-asr-0.6b) | OpenMDW-1.1 | 4.32 whole, 5.45 at 1.1 s delay, 10.01 at 0.16 s, all maker (three test sets) | 4.68 maker (seven sets) | 0.74 GB | not found | Yes |
| [Voxtral Realtime 4B](https://huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602) | Apache-2.0 | 6.19 maker at 480 ms, 4.24 third party | 6.27 third party | 4.41 GB | **0.6x** | Yes |
| [Moonshine Small Streaming, German](https://huggingface.co/moonshine-ai/moonshine-streaming-small-de) | MIT | 7.19 maker | separate model, 8.55 third party | English 0.18 GB, German not found | English 13.5x | Yes |
| Whisper small | MIT or Apache-2.0, by source | 9.86 third party | 6.51 third party | 0.25 GB | 5.9x | No |
| Whisper large v3 turbo | as above | 4.54 third party | 4.38 third party | 0.83 GB | 1.4x | No |

**Nano on processors, all third party and with other programs than ours unless noted:** 22x and 1.14 GB of memory on
[four Xeon cores](https://computingforgeeks.com/cohere-transcribe-2-self-hosted/); 8.4x for German on
[four ARM cores under Linux](https://github.com/bostrot/sennit/pull/225), with 2.2 percent wrong words in only six German clips;
about 4x and 0.88 GB [with llama.cpp](https://github.com/hasso5703/alzeo/pull/103). No independent test on a full German set was found.

**Qwen.** The speech models with open weights are Qwen3-ASR and Qwen3-TTS, both from January 2026. Newer Qwen speech models
appear only as [hosted services](https://www.scriptbyai.com/qwen-timeline/) (seen in a search summary only). Qwen3-ASR also runs in
[llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md), but it is slower than Nano, and in the project
above it made more errors in French. It is the fallback that needs no new runtime.

**When is somebody speaking?** [Silero VAD](https://github.com/snakers4/silero-vad) (MIT, about 2 MB, under 1 ms per piece, maker)
is the usual choice. Start with our own silence detection in `speech-capture.js`. It already discards recordings without speech,
which matters: Nano wrote "Okay." for silence in the llama.cpp test. Add Silero if SP-0 shows false starts.

## Voices

| Model | License of weights | German | Size | Speed on a processor | Verdict |
| --- | --- | --- | --- | --- | --- |
| [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (Kyutai) | [CC-BY-4.0](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning); code MIT | Yes, own model; 1.88 percent wrong words, measured by [a competitor](https://gradium.ai/blog/phonon-multilingual-smaller-clearer-better) | [219 MB](https://huggingface.co/EryriLabs/pocket-tts-GGUF) per language | 6x on a MacBook Air M4, 2.3 to 2.5x on four x86 cloud cores (maker); first sound after 0.2 s | **Default** |
| [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS) | Apache-2.0 | Yes, but [no preset voice is a native German speaker](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice) | 0.6B and 1.7B | [0.6B about 1.4x, 1.7B slower than real time](https://github.com/gabriele-mastrapasqua/qwen3-tts) on an M1 (that engine's author) | Later, graphics card |
| [Phonon](https://huggingface.co/collections/gradium/phonon) | German **CC-BY-NC-4.0**; one English model Apache-2.0 | 0.50 percent (maker) | [75 MB](https://huggingface.co/gradium/phonon-40m-de) | not found | No, non-commercial |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) | OpenRAIL-M, use limits that must be passed on | Yes | 99M parameters | [5x, hardware not named](https://supertonic3.github.io/) (project page, seen in a search summary) | No |
| [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M) | Apache-2.0 | **[No German voice](https://huggingface.co/hexgrad/Kokoro-82M/raw/main/VOICES.md)** | not checked | not checked | No |
| [Piper](https://github.com/OHF-Voice/piper1-gpl) | Program GPL-3.0; voices vary | Yes | not checked | [2.2x on two cores](https://github.com/vibecode-vm/german-tts-modal-benchmark) (third party) | No |
| [Voxtral TTS](https://huggingface.co/mistralai/Voxtral-4B-TTS-2603) | **CC-BY-NC-4.0** | Yes | 4B | not found | No |

"Wrong words" for voices means that a recognizer listened to them. It says nothing about how natural they sound. **No independent
listening test for German was found**, so a person has to listen before we ship.

Three points on Pocket TTS:

- **License.** The weights allow a download from an MIT app if we name Kyutai and the license. The model card also lists forbidden
  uses, mainly imitating people without consent. Our catalog accepts only Apache-2.0 and MIT
  ([ADR 0042](../adr/0042-local-models.md)), so CC-BY-4.0 needs a decision. Offer the version without voice cloning.
- **Voices.** The only German speaker is *juergen*; the other 26 voices belong to speakers of other languages. A Kyutai collaborator says the recording is
  [CC0 from a Mozilla dataset](https://github.com/kyutai-labs/pocket-tts/issues/439). A later question about the exact source has no
  answer yet. The English *alba* is CC-BY-4.0.
- **Files.** The German file for llama.cpp comes from one person, has no built-in voice and is another edition (see SP-0). We should
  convert Kyutai's files ourselves and publish them with a checksum.

**Next candidate if *juergen* does not convince:** [Kitten TTS 2 Mini](https://huggingface.co/KittenML/kitten-tts-2-mini) (Apache-2.0, 82M
parameters, 16 languages) with four German voices, Lena, Greta, Jonas and Felix: 83 MB, or 47 MB with 4 bits, plus 7 MB of German voices.
It needs ONNX Runtime. Whether sherpa-onnx 2.0.4 runs this edition was not found, and neither was a speed or an independent listening test.

## Runtimes

| Runtime | License | Windows x64, ARM64 | macOS ARM, Intel | Linux | Note |
| --- | --- | --- | --- | --- | --- |
| llama.cpp server b13638 | MIT | Yes, yes | Yes, **no** | x64, ARM64 | Already in our catalog |
| [sherpa-onnx 2.0.4](https://github.com/k2-fsa/sherpa-onnx/releases) | Apache-2.0 | Yes, yes (28 MB each) | Yes, yes | x64, ARM64 | Free of GPL code [since 2.0.0](https://github.com/k2-fsa/sherpa-onnx/issues/3731); never pin an older one. Comes as `.tar.bz2`, which `packs.rs` cannot unpack |
| [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) | MIT | No ready-made files found | No ready-made files found | same | Recognition only |

## What we can reuse

- **Ready:** `packs.rs` (download, resume, checksum, free space), the catalog and its check script, `device.rs`, the process host, the
  private port and key, idle stop, and the `stt` and `tts` kinds of the engine registry. The voice bar needs no change for a new recognizer.
- **Missing in `inference.rs`:** it runs one model at a time, so speech would push the chat model out of memory or get
  `ENGINE_BUSY`. It sends only to `/v1/chat/completions`. A catalog entry has one file, and these models have two.
- **Missing in the page:** spoken replies always use the system voice, although the registry knows `tts`.
- **Whisper:** the four files are in the format of whisper.cpp. Our llama.cpp server has only the first half of Whisper and cannot run them.
  [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) has ready programs for Windows and Linux of 4 to 10 MB, none for macOS.
  Until such an engine is in the app, the downloads are not offered (`fix/system-speech`).

## How a person uses it

1. Under *Voice*, one card: **Private voice on this device**. "Understands and speaks German. 0.7 GB. Your voice never leaves this
   computer." Below it: names, sources and licenses (Apache-2.0, CC-BY-4.0).
2. One button, *Download and start*. The second language's voice is a checkbox (0.2 GB more). Recognition covers both languages.
3. It ends with a trial: say a sentence, see the text, hear an answer. The measured delay is shown.
4. *More accurate, for strong computers* offers the 2B model. A third party measured 4.6 GB of memory for it.
5. *Delete* removes everything. Without the download, system speech stays as it is, with its notice about online services.

This is for the desktop app. The web app and Macs with an Intel processor keep the system voice for now.

**Leave out:** Voxtral Realtime (slower than speech on a laptop), Nemotron 3.5 (twice the German errors of Parakeet), non-commercial
voices, Piper, and any wake word. **Watch:** Nemotron Labs Unified, the best live option on paper. Its sherpa-onnx support is
[still open](https://github.com/k2-fsa/sherpa-onnx/pull/4141). Moonshine is the choice if live text must run on very weak computers.

## Work packages

S = up to 1 day of agent work, M = 2 to 4 days. SP-1 to SP-5 replace VC-4.

| ID | Content | Size | Done when |
| --- | --- | --- | --- |
| SP-0 (done on ARM64, except for a real speaker) | Try both models with b13638 on Windows ARM64 and x64: 50 short commands and 20 sentences per language, silence, music. Compare with Parakeet Ultra. Needs approval for the downloads | S | At least 95 of 100 commands right, half of them within 0.5 s after the pause, no text from silence. Otherwise Parakeet |
| SP-1 | A second engine slot for speech, two files per model, audio in and out; key and port stay native | M | Chat and speech work at the same time; memory is checked for both |
| SP-2 | Recognizer as `stt` engine with fixed language and temperature 0; text while speaking by repeating | M | Voice bar and dictation work without a network |
| SP-3 | Convert and publish the two voices; `tts` engine, played sentence by sentence; stops within 0.2 s | M | A German and an English listener accept the voice |
| SP-4 | The card, the trial, licenses in the notices, Whisper entries hidden | M | Two clicks from settings to a spoken answer |
| SP-5 | Spoken test set with accents and noise (part of VC-5) | M | Numbers per language in [vibe-voice.md](../vibe-voice.md) |
| SP-6 | Transcripts in Scene. The llama.cpp files give no word times, so they stay estimated | S | A 10-minute clip is transcribed offline |

## SVG models

**What Qwen released.** [Qwen-SVG](https://github.com/QwenLM/Qwen-SVG) is a [paper of 2026-12-09](https://arxiv.org/abs/2612.15631)
with examples. It writes pictures, animation, text and even sound as code in one SVG file. The repository holds the report and links
to samples: **no weights, no program, no license for a model**. According to
[DataCamp](https://www.datacamp.com/tutorial/qwen-svg), the report has no benchmark and does not name the size or base model. We could
not read the full PDF ourselves (too large for our reader). The authors call it "an initial exploration". There is nothing to build in.

| Open model | License | Does | Needs | Known limits |
| --- | --- | --- | --- | --- |
| [Unlimited-SVG](https://huggingface.co/baidu/Unlimited-SVG) (Baidu, 2026-12-01) | MIT | Picture to SVG | 6.67 GB file, graphics card | [Third-party test](https://getillustrations.com/blog/qwen-svg-vs-unlimited-svg/) with five pictures, by a seller of illustrations: 14 GB of graphics memory and 2 to 10 minutes each on an RTX 4090; faces and colors wrong, one endless loop; path counts close to hand-drawn |
| [OmniSVG 1.1 4B](https://huggingface.co/OmniSVG/OmniSVG1.1_4B) | Apache-2.0; training data non-commercial | Text or picture to SVG | 7.6 GB, about 16 GB of graphics memory | 83 s for 4,096 tokens (maker) |
| [InternSVG 8B](https://github.com/hmwang2002/InternSVG) | Code Apache-2.0; weights not stated on the page | Text or picture to SVG, editing | 8B | Speed not found |

**Do they help Vector Studio? Later, not now.** None fits a normal laptop. Vector already has Image Trace, which works at once, and
the `import_svg` tool, with which any chat model can draw. In [Baidu's own benchmark](https://arxiv.org/abs/2612.24780) two large
online models copy pictures better than Unlimited-SVG. Its promise is different: named groups and few points instead of many traced shapes.

**First test (S, no change to the app):** 20 pictures (logos, icons, flat drawings, sketches, no photos) and 20 written requests.

1. Compare Image Trace, Unlimited-SVG on a rented graphics card, and two chat models through `import_svg`.
2. Note for each: does the file open, difference in pixels, number of points, useful groups, time, and minutes until a designer accepts it.
3. Go on only if Unlimited-SVG saves at least a third of the clean-up time against Image Trace. Then offer it as an option for graphics
   cards with 16 GB. Look at Qwen-SVG again when weights and a license are published.

## Not found or not checked

- Any speed of Nano or Pocket TTS on a Windows laptop with an x64 processor.
- The upstream notes for `/v1/audio/transcriptions` (sound formats, fields) were cut off in our reader.
- Whether llama.cpp runs Unlimited-SVG without changes. Only a kit for one special chip was found.
- Most pages were read through a tool that summarizes them. Check licenses and sizes at the source again before they enter the catalog.
- None of this is legal advice.
