# Sound Studio: concept and build plan

Status: **proposed**, not built. Written 2026-12-23 at 1.4.0-beta.2. Decision record:
[ADR 0044](../adr/0044-sound-engine.md). Target: a Labs preview in 1.5.x.

This page is the reference for the people and agents who build the studio. It covers what Sound is for, what we reuse,
every function with its priority, the interface, the engine, how the other studios and AI agents use it, and the task
list with file ownership.

**How to read it.** Facts about other products and licenses were read on 2026-12-23 and are linked in
[Sources](#sources). *Goal* marks a target nobody has measured yet. *Estimate* marks our own reckoning. What could not be
checked is in [Not verified](#not-verified). Priorities: P1 = the studio is not useful without it, P2 = expected by people
who switch, P3 = depth. Sizes: S = up to 1 day of agent work, M = 2 to 4 days, L = 1 to 2 weeks.

## Contents

1. [One-page summary](#1-one-page-summary)
2. [What exists and what is missing](#2-what-exists-and-what-is-missing)
3. [Functions by area](#3-functions-by-area)
4. [Interface](#4-interface)
5. [Architecture](#5-architecture)
6. [Working with the other studios](#6-working-with-the-other-studios)
7. [AI, skills, MCP and command line](#7-ai-skills-mcp-and-command-line)
8. [Extensions, plugins and sound packs](#8-extensions-plugins-and-sound-packs)
9. [Quality and budgets](#9-quality-and-budgets)
10. [Wave plan](#10-wave-plan)
11. [Risks, legal notes and owner decisions](#11-risks-legal-notes-and-owner-decisions)
12. [Not verified](#not-verified) · [Sources](#sources)

## 1. One-page summary

**Sound is where OpenFini users make anything you can hear: a beat, a song, a jingle, a podcast, a sound effect, the mix
of a film.** You can describe it, tap it on pads or build it by hand. All three ways edit the same file.

**The core idea.** One sound engine for the whole suite, written once in Rust. It plays in the browser, in the desktop app
and in `ofini`, and it gives the same samples everywhere. Scene, World, Proto and slides use the same engine, so a sound
made here sounds identical there.

**For whom, in this order:**

1. People who need a sound and have never opened a music program.
2. Beat makers and hobby musicians.
3. People who record speech: podcasts, lessons, voice-over.
4. Makers of games, apps, videos and websites who need effects and music.
5. Professionals who want exact control, their own plugins and an open project format.

**Five stories the studio must pass:**

| Who | What happens | What it proves |
| --- | --- | --- |
| **Mira runs a bakery** and wants a jingle | She types "ten warm, friendly seconds for my bakery, with a small bell at the end". The assistant picks tempo, key and chords, writes drums, bass and melody with the built-in instruments, listens to the result and fixes the level. Mira says "less drums", then moves the bell by hand. She exports an MP3 | Describe, hear, change by hand. Every note is editable, no cloud music model is needed |
| **Jonas makes beats** | He opens *Beat*, taps a kick and a snare with keys or a pad controller, turns on swing, adds a hi-hat in the step grid and records his voice over it. He drags the pattern four times into the timeline and mutes the hat in the second half | From nothing to a groove within a minute, and from a loop to a song |
| **Aylin records a podcast** | She drops in two recordings. *Clean up speech* removes hum, noise and long pauses and shows every change. She cuts by selecting words in the transcript, sets chapters and exports at −16 LUFS with a passed check | Professional speech without knowing what a compressor is |
| **Ravi builds a game** in World and Code | He asks for "footsteps on gravel, eight variations". He gets a layered effect with ranges for pitch, volume and grain. *Send to World* links the pack; the game picks a random variation at each step | Sound design with variations, linked instead of exported by hand |
| **Lena cuts a film** in Scene | *Open sound in Sound Studio* brings the film's clips, a small picture and the markers. She scores to the picture, lowers the music under speech, mixes and returns. Scene shows one linked sound that updates | One file chain, no export and import |

**The ten most important decisions:**

| # | Decision |
| --- | --- |
| 1 | One Rust engine for playback, export, `ofini` and all studios. Scene moves onto it; there are never two |
| 2 | Playback in an AudioWorklet with WebAssembly. The desktop app adds native input and output for recording and low latency |
| 3 | The document model stays in JavaScript like every studio: one operation layer for hand, assistant, MCP, command line and live editing |
| 4 | We port signal processing and codecs from ArtCraft's Rust projects (MIT) with credit, and write model, scheduling and interface ourselves |
| 5 | MP3 export through a ported pure Rust encoder. AAC only through the system's encoder, because of patents |
| 6 | Four starting points, *Song*, *Beat*, *Speech*, *Effect*, that open the same studio with a different layout |
| 7 | AI composes with editable notes, patterns and effects first. Models that generate finished audio are an option, off by default |
| 8 | The AI hears through measurements and pictures (loudness, tempo, key, spectrum, clipping), so it can check its own work |
| 9 | CLAP and VST3 plugins run in a separate process on the desktop, switched on by the person. A song that uses them still plays elsewhere, from a frozen copy |
| 10 | Built-in sounds are made by us or CC0. No library with unclear rights, no voice cloning |

**Non-goals for 1.5.x:** replacing Pro Tools in a film mixing stage (no Atmos, no hardware control surfaces), printed
scores (notation is a view, not an engraver), a cloud library, selling or publishing music, and any imitation of a real
person's voice.

## 2. What exists and what is missing

### In OpenFini today

| Part | Where | What it does | What we do with it |
| --- | --- | --- | --- |
| Playback and mixing | `app/src/scene/audio.js` (280 lines) | Web Audio graph per clip: speed, gate, low and high cut, 3-band EQ, compressor, volume keyframes, fades, pan. One clock for picture and sound. The same graph renders the export | Keep the interface (`start`, `stop`, `time`, `levels`, `renderAudio`), replace the inside with the new engine (task SO-B5) |
| Measurements | `app/src/scene/analysis.js` | Loudness by BS.1770, silence, onsets, tempo, beats, FFT. Pure and tested, runs in the worker pool | Move the audio half to `engine/sound/analyze/`; Scene imports it from there (SO-A2) |
| Transcripts | `analysis.js`, `scene/ai-runtime.js`, `platform/engines.js` | Words with times, filler words, speech engines through a registry | Reuse for cutting speech by text |
| Automatic edits | `scene/ai-auto.js`, `edit-ops.js` | Remove silence, cut ranges, close gaps | Reuse the range logic, new operations on the sound model |
| Media store | `scene/media.js`, `media-refs.js` | Decoding, waveform peaks, files referenced on disk with a fingerprint, find missing media, collect | Reuse `media-refs.js` as it is; share the peak drawing |
| Timeline | `scene/timeline.js` (954 lines) | Canvas timeline, already shared with World and Proto | Not bent further. Its drawing helpers (waveform, scroll bars, snapping) move to `ui/timeline/` for both; Sound gets its own arrange view with bars and beats |
| Keyframes | `scene/keyframes.js`, `ui` graph editor | Curves, easing, tangents | Automation curves use the same keyframe format |
| Containers | `scene/mux.js`, `export.js` | MP4 and WebM writers, WebCodecs encoders, WAV 16 bit | Reuse for AAC and Opus files; WAV gets 24 bit and float |
| Around the document | `core/office.js`, `collab/office-sync.js`, `capabilities/`, `extensions/`, `src-tauri/src/proc.rs`, `packs.rs` | Storage, live editing, tools, extensions, supervised programs, checked downloads | Used unchanged, with a new kind `"sound"` |

**Weak points of the present audio path** that the new engine removes:

- Changing the speed changes the pitch.
- Every clip is decoded completely into memory as 32-bit samples: one hour of stereo at 48 kHz is about 1.4 GB.
- The compressor and filters are the browser's own, so results can differ between WebView2, WKWebView and WebKitGTK, and
  `ofini` cannot render sound at all.
- No recording, notes, buses, sends, plugins or mix automation.

### One engine for all studios

```
 Sound document ─┐
 Scene timeline ─┤                            ┌─▶ AudioWorklet (browser, PWA, desktop window)
 World cues     ─┼─▶ sound plan (pure JS) ─▶ engine (Rust) ─┼─▶ native output (desktop: recording, plugins, low latency)
 Proto, slides  ─┘                            └─▶ offline render (export, ofini, tests, assistant)
```

The **sound plan** is for sound what the display list is for pictures: a small, neutral description of what has to play.
Every studio compiles its own model into a plan. Only the engine turns a plan into samples.

### What we can reuse from ArtCraft

The earlier survey ([section 10 of the master plan](ai-native-suite.md#10-artcraft-as-a-source)) listed only the loudness
code of FilmCraft. There is far more by now: two complete audio programs, both started in October 2026. Licenses:
MIT or Apache-2.0; we choose MIT, with credit. We read package files, module headers and READMEs. **Nothing was built,
run or listened to.**

| Repository and path (commit) | What it is | Verdict |
| --- | --- | --- |
| `filmcraft/crates/audio-dsp` (`323d3456`) | About 50 effects behind one trait: EQ, dynamics, reverb, delay, noise and hum removal, de-esser, pitch shift, WSOLA stretch, loudness, ducking, music retiming. No dependencies, no `unsafe`, builds for WebAssembly, results independent of block size | **Port first.** This is most of the effects list below |
| `loopcraft/crates/dsp` (`e456d569`) | Oscillators, envelopes, filters, slicing, stretch, convolution. No dependencies | **Port** |
| `loopcraft/crates/audio/src` | Voices: drums, wavetable, granular, additive, strings; delay compensation; a callback that never waits | **Port the voices**, rewrite the renderer (it is tied to their project model) |
| `craft-libs/crates/audio` (`a9949872`) | Rust code that reads and writes WAV and AIFF, writes FLAC and MP3, reads Opus. It has **no** own reader for FLAC, MP3 and Vorbis (it uses Symphonia) and no writer for Opus and Vorbis | **Port** WAV, AIFF, the FLAC and MP3 writers and the Opus reader. Leave AAC and AC-3 out (patents) |
| `soundcraft/crates/clap-host` (`18542755`), `loopcraft/crates/plugins` | Hosts for CLAP and VST3; plugin scan in helper processes; crash guard | Base for SO-D1 |
| `soundcraft/crates/interchange`, `engine/src/score.rs` | AAF reading, MusicXML writing | Reference for SO-D2 |
| Whole programs, `egui` interface, project formats | Rust document model and interface | **Not used.** Our model is JavaScript, so that live editing, undo, assistant and command line stay one layer |

Before the first port: check origin and notices file by file, as the master plan demands. Both programs are young
(SoundCraft calls itself *pre-alpha*, LoopCraft *early alpha*), so our tests decide, not their descriptions.

### What others do well, and where beginners get stuck

| Product | What people love | What we take from it |
| --- | --- | --- |
| GarageBand | A virtual drummer, smart instruments, thousands of loops, lessons | Sound within a minute; a drummer that follows simple controls |
| Logic Pro | Session players that follow a chord track, chord detection, a mastering assistant, always-on capture | One chord track that all generated parts follow; *Keep what I just played* |
| Ableton Live | Clip launching, racks; Live 13 (announced for early 2027) adds a step sequencer clip and a drum synth | Try loops together before arranging them; macro knobs |
| FL Studio | Step sequencer first, patterns placed in a playlist, free updates | Pattern and song as two simple ideas |
| Bitwig Studio | Modulators on everything, the open DAWproject format, CLAP | Modulation by dragging; DAWproject as our exchange format |
| REAPER | Scriptable to the last corner, fast, reads nearly every plugin format | Everything reachable by command |
| Audacity 4 | Free, open, everybody knows it | Open a file, cut, export, without creating a project first |
| iZotope RX 12 | Repairs that look like photo retouching, an assistant that suggests steps | Spectral view with brush tools; a repair suggestion that shows each step |
| Koala Sampler | Record anything, it is on a pad at once | Pads that record |
| Soundtrap, BandLab | Works in the browser, together, no installation | Live editing with rooms we already have |
| Suno | A whole song from one sentence | The one-sentence start, but with an editable result. On Suno's free plan the company keeps the ownership of a song |

Guides for beginners name the same problems again and again: many loops and no finished song, too many functions at
once, technical distraction, no headroom in the mix ([Native Instruments](https://blog.native-instruments.com/top-9-music-production-mistakes/),
[EDMProd](https://www.edmprod.com/5-mistakes-made-getting-production/)). Our answers:

| Problem | Answer |
| --- | --- |
| Empty project, no idea | Four starting points, each with something that already plays |
| Eight bars, never a song | *Make a song from this*: turns a loop into intro, verse, chorus and end as normal clips |
| No sound, and no reason given | The transport always says why: muted, no output device, volume at zero, waiting for a click |
| Mix too loud, distorted | The master channel has a limiter by default; a check explains problems in words |
| Words like threshold and ratio | One knob in plain words first (*Even out the volume*), the full device one click below |
| Delay while playing | OpenFini measures it, says it in milliseconds and offers the next step |

## 3. Functions by area

*How* names the technique, so the builder starts in the right place. Everything is reachable by hand and by the assistant.

### Arrange

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Tracks for audio, notes, patterns, groups | P1 | The base of every project | Flat maps with order keys, as in World |
| Clips: move, trim, split, duplicate, loop, fade, crossfade | P1 | The daily work | Pure operations; fades equal power by default, four curves |
| Snap to bars, beats, clips, markers; turn off with a key | P1 | Tight timing without effort | `snapTo` from Scene |
| Tempo and meter, also changing | P1 fixed, P2 changing | Songs change speed, film music follows cuts | Tempo map; positions in ticks (960 per beat), audio offsets in samples |
| Song sections (intro, verse, chorus) | P1 | From loop to song | Named ranges; moving a section moves everything in it |
| Chord track | P2 | Parts that fit together | Chords as data; instruments and generators read them |
| Clip launcher (*Loops*) | P2 | Try combinations live, then record the result into the timeline | Launch at the next bar |
| Takes and comping | P2 | Nobody sings it right the first time | Take lanes, swipe to choose, crossfades made automatically |
| Stretch to tempo | P2 | Loops from elsewhere must fit | WSOLA for speech and drums first; a spectral method for music (SO-C3) |

### Edit audio

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Waveform editor, zoom down to single samples | P1 | Cutting exactly | Peak pyramid per file; every edit is a list of steps, the file is never changed |
| Cut, silence, gain, normalize, reverse, fade | P1 | What people know from Audacity | Clip operations; *Apply* makes a new file when wanted |
| Edit speech by its text | P1 for Speech | Fastest way to cut speech | Transcript with word times; deleting words cuts with short crossfades |
| Spectral view with time and frequency selection | P2 | See a cough, a phone, a hum | Short-time Fourier transform in the worker; brush and lasso produce a mask |
| Spectral repair: attenuate, fill from the surroundings | P2 | Remove one noise without touching the rest | Mask, then magnitudes interpolated from the neighbors |
| Pitch editor for single voices | P3 | Correct a note | Pitch track with probabilistic YIN, notes as blocks, resynthesis by the pitch shifter |

### Beat making

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Pads, 16 per bank, played by touch, keys, MIDI | P1 | Fun within seconds | Trigger goes straight to the engine, the document follows |
| Step sequencer, 16 to 64 steps | P1 | See and change a rhythm | Pattern with lanes; velocity, chance, repeats, small time shift per step |
| Swing and *humanize* | P1 | A beat that breathes | Swing in the plan; humanize with a stored seed, so every render is equal |
| Choke groups | P1 | A closed hi-hat stops the open one | Group number per pad, 5 ms fade |
| Record on a pad | P2 | Any noise becomes an instrument | Recording, trim to the first sound, assign |
| Slice a loop onto pads | P2 | Classic sampling | Onsets from the analysis, slices as regions of one file |
| Drummer with simple controls (*simple to busy*, *soft to loud*) | P2 | Drums that react | Rule-based patterns per style, output is an ordinary pattern |
| Different lengths per lane | P3 | Polyrhythm | Lane length in the pattern |

### Instruments

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Drum synth with ten kits | P1 | Beats without any sample | Ported drum voices, our own settings |
| Subtractive synth with 40 sounds | P1 | Bass, lead, pad, pluck | Two oscillators, noise, filter, two envelopes, two LFOs |
| Sampler with zones, velocity layers, loops | P2 | Own and downloaded instruments | Reads SFZ and SoundFont 2 |
| Wavetable, granular, additive, strings, electric piano | P2 | Modern and acoustic-like colors | Ported voices |
| Sounding keyboard of typing keys and touch, locked to a scale | P1 | No wrong notes | Notes outside the key are moved or dimmed |
| Piano roll | P1 | Write and correct notes | Canvas; velocity lane; draw, erase, strum, quantize with strength |
| Arpeggiator, chord helper, note repeat | P2 | A lot of music from few notes | Note effects before the instrument |

### Sound effect designer

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Layers (attack, body, tail, texture) | P1 | Every good effect has several parts | Up to eight layers: file, generator or synth |
| Generators: impact, whoosh, click, beep, riser, engine, rain, wind, fire, footsteps, laser, magic | P1 | Effects without a library | Synthesis with few, named controls (*size*, *hardness*, *distance*) |
| Variations with limits | P1 | Repeated sounds must not sound repeated | Range per control and a seed; *Make 8* |
| Lock and randomize | P1 | Explore without losing the good part | Locked controls stay |
| Match a picture | P2 | Hits must sit on the frame | Markers from Scene, or events from a World animation |
| Seamless loop | P1 | Ambience and engines | Crossfaded loop, checked for a jump at the seam |
| Export as pack | P1 | Games need files and names | Folder with naming pattern, `manifest.json`, web player code |

### Mixer and effects

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Volume, pan, mute, solo, meters per track | P1 | The minimum | Solo is personal in a shared project, mute is not |
| Buses, sends, groups | P2 | One reverb for all, one knob for the drums | Graph sorted in the plan; loops are refused with a sentence |
| Automation of every control | P2 | A mix that moves | Keyframes from Scene, sample-accurate events in the engine |
| Sidechain | P2 | Music steps back under speech and kick | Any track as key input; *Duck under…* as one command |
| Compensation of delays | P1 | Effects must not shift the timing | Longest path decides; shown per track |
| Meters: peak, true peak, LUFS, stereo correlation, spectrum | P1 | See what the ear misses | From the engine, 30 times a second |
| Effects at the start: EQ, compressor, limiter, reverb, delay, saturation, gate, chorus, filter, width | P1 | Ten good ones rather than fifty | Ported; every effect has one main knob in plain words and presets |
| More effects: de-esser, multiband, convolution reverb, phaser, flanger, bit crusher, pitch, vocoder, transient shaper, guitar amp | P2 | Depth | Ported or small |
| Chains and macro knobs | P2 | Save a sound, share it | Up to eight knobs mapped to any controls |
| Modulators (LFO, envelope, step, follower) on any control | P3 | Living sounds | Control signals at block rate |

### Recording

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Record one or more inputs, count-in, metronome | P1 | Voice and instruments | Browser: microphone through the worklet. Desktop: native input |
| Never lose a take | P1 | It cannot be repeated | Written to disk while recording, recovered after a crash |
| Hear yourself without delay | P2 | Singing with an echo does not work | Direct monitoring where the device has it; else native path. We show the delay |
| Punch in, loop recording | P2 | Repair one word | Takes become lanes |
| Align recordings | P1 | Takes must sit on the beat | Measured round trip per device, one-click test |
| *Keep what I just played* | P2 | The best idea was not recorded | Last 60 seconds of notes in memory; sound input only when the person turns it on |

### Repair, mastering, delivery

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| *Clean up speech* in one step | P1 for Speech | The most frequent wish | Hum, noise, sibilance, evening out, loudness. A visible, editable chain, with before and after at equal loudness |
| Single repairs: click, crackle, hum, clipping, room, wind, breath | P2 | Precise work | Ported repairs first; learned models optional ([section 7](#generative-and-learned-models)) |
| Master chain with a style (*Clear*, *Warm*, *Loud*, *Untouched*) | P2 | A finished sound | EQ toward a target curve, gentle compression, limiter; every value visible |
| Reference track | P2 | Compare with a song I like | Plays at the same loudness, never part of the export |
| Loudness targets | P1 | Platforms turn loud files down | Table below |
| Export WAV, FLAC, MP3; Opus and AAC where the system can | P1 | Files for everything | [Section 5](#files-and-codecs) |
| Stems, chapters, tags, cover | P2 | Podcast players and editors expect them | ID3v2 chapters and pictures; Vorbis comments |

| Target | Integrated loudness | True peak | Source |
| --- | --- | --- | --- |
| Radio and television in Europe | −23.0 LUFS, ±0.2 LU measuring tolerance, ±1.0 LU for live programs | −1 dBTP | [EBU R 128, version 5](https://tech.ebu.ch/docs/r/r128v5_0.pdf) |
| Spotify | −14 LUFS | −1 dBTP; −2 for louder masters | [Spotify](https://support.spotify.com/us/artists/article/loudness-normalization/) |
| Apple Podcasts | −16 LUFS, ±1 | −1 dBTP | [Apple](https://podcasters.apple.com/support/893-audio-requirements) |
| Other video and music platforms | no official figure found; −14 LUFS is what others measure | −1 dBTP | [Not verified](#not-verified) |

### Live and notation

| Function | Pri. | Why | How |
| --- | --- | --- | --- |
| Soundboard: large pads, hotkeys, loop, fade, stop all | P2 | Streams, theater, lessons, quizzes | A page of pads that locks against accidental edits |
| Send the soundboard to a stream or call | P3 | Streamers want it | Output device per pad page; a virtual cable stays the person's own program |
| Notation view, one or two staves | P3 | People who read music | Drawn from the notes; MusicXML and PDF through Layout |

## 4. Interface

### Simple first, deep underneath

The [UX rules of the suite](suite-tools-and-skills.md#ux-rules-that-keep-this-calm) apply: at most 60 visible controls,
75 with something selected; toolbar with at most 12 places; everything else in the palette and the assistant.

**Four starting points, one studio.** A starting point sets the layout and the template. It never removes a function,
and it can be changed at any time under *View ▸ Workspace*.

| Start | Opens with | Hidden until needed |
| --- | --- | --- |
| **Song** | Timeline with drums, bass, chords and melody that already play; chord track | Mixer, devices |
| **Beat** | Pads and step grid, large; timeline as a thin strip below | Piano roll, mixer |
| **Speech** | One wide waveform with the transcript under it; *Clean up speech* | Tempo, bars, instruments |
| **Effect** | Layers on the left, curves in the middle, variations on the right | Timeline, tempo |

**Three depths for every device.** Depth 1: one knob with a plain name. Depth 2: the six most useful controls. Depth 3:
the whole panel. The value is the same everywhere, so a professional can open what a layperson set.

```
 Depth 1                Depth 2                                   Depth 3
 ┌───────────────┐      ┌───────────────────────────────┐        ┌──────────────────────────────────┐
 │ Even out      │      │ Threshold  Ratio   Make-up    │        │ curve, detector, knee, attack,   │
 │ volume  (◐)   │  ▸   │ Attack     Release Mix        │   ▸    │ release, key input, filter, meter│
 └───────────────┘      └───────────────────────────────┘        └──────────────────────────────────┘
```

### Layout sketches

**Song** (default panels; docking as in every studio, ADR 0033)

```
┌ Header: studios ────────────────────────────────────────────────────────────────────────────────┐
├ ▶ ■ ●  1.1.00  96 BPM  4/4  A minor   ⟲ loop   metronome    −14.2 LUFS ▮▮▮▮▮▯  Ask…   Export   ┤
├──────────────┬───────────────────────────────────────────────────────────────┬──────────────────┤
│ Sounds       │ Chords │ Am      │ F       │ C       │ G       │              │ Drums            │
│  search      │ Parts  │ Intro             │ Verse             │ Chorus       │  Kit  Deep House │
│  ▸ Kits      ├────────┼───────────────────┼───────────────────┼──────────────┤  Busy   ◐        │
│  ▸ Synths    │ Drums  │▒▒▒▒│▒▒▒▒│▒▒▒▒│▒▒▒▒│▒▒▒▒│▒▒▒▒│▒▒▒▒│▒▒▒▒│              │  Volume ◐        │
│  ▸ Effects   │ Bass   │────│─ ──│────│─ ──│────│─ ──│────│─ ──│              │  Effects (1)  ▸  │
│  ▸ My files  │ Chords │████│████│████│████│████│████│████│████│              │                  │
│              │ Voice  │     ⟋⟍⟋⟍⟋⟍▁▂▅▂▁     │ ▂▅▇▅▂▁▂▅▇▅▂  │              │                  │
├──────────────┴───────────────────────────────────────────────────────────────┴──────────────────┤
│ Bottom panel, one at a time: Pads · Steps · Notes · Waveform · Mixer · Devices                    │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Beat**

```
┌ ▶ ■ ●   92 BPM   Swing 56 %   Pattern A ▾   [Make a song from this] ─────────────────────────────┐
│ ┌──────┬──────┬──────┬──────┐    Kick   ■ · · · │ · · ■ · │ ■ · · · │ · · · ·   ▮▮▮ ◐          │
│ │ Crash│ Ride │ Tom  │ Vox  │    Snare  · · · · │ ■ · · · │ · · · · │ ■ · · ·   ▮▮  ◐          │
│ ├──────┼──────┼──────┼──────┤    Hat    ■ · ■ · │ ■ · ■ · │ ■ · ■ · │ ■ · ■ ■   ▮   ◐          │
│ │ Clap │ Rim  │ Hat ○│ Hat ●│    Clap   · · · · │ · · · · │ · · · · │ ■ · · ·   ▮▮  ◐          │
│ ├──────┼──────┼──────┼──────┤                                                                    │
│ │ Kick │ Snare│ Perc │ Bass │    Velocity of the selected lane  ▂ ▂ ▅ ▂ ▇ ▂ ▅ ▂                  │
│ └──────┴──────┴──────┴──────┘                                                                    │
└ Song: │ A │ A │ B │ A │ + ┘                                                                      ┘
```

**Speech**

```
┌ ▶ ■ ●  00:12:04.250    −16.1 LUFS ✓     [Clean up speech]   [Remove pauses]   [Check] ───────────┐
│ Aylin  ▁▂▅▇▅▂▁▁▁▂▅▇▇▅▂▁ ▁▂▅▇▅▂▁▁▁▁▁▂▅▇▅▂▁                                                       │
│ Guest  ▁▁▁▁▁▁▂▅▇▅▂▁▁▁▁▁▁▁▂▅▇▇▇▅▂▁▁▁▁▁▁▁▁▁                                                       │
│ ─────────────────────────────────────────────────────────────────────────────────────────────── │
│ Aylin  So, ~~um,~~ the first thing we changed was the bread.                                     │
│ Guest  And people noticed ~~you know~~ immediately.                          Chapter: The bread │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Effect**

```
┌ ▶  Footstep, gravel     Length 0.42 s     [Make 8 variations]    Target: game, mono, −18 LUFS ──┐
│ Layers               │ Curves of the selected layer        │ Variations                         │
│ ■ Impact   ▮▮▮  lock │      ╭╮   volume                    │ 1 ▶  2 ▶  3 ▶  4 ▶                 │
│ ■ Gravel   ▮▮        │  ╭───╯╰──────────╮ pitch            │ 5 ▶  6 ▶  7 ▶  8 ▶                 │
│ □ Cloth    ▮         │ Size ◐  Hardness ◐  Distance ◐      │ Differs in: pitch ±2 st, grain     │
└ + Layer              ┴─────────────────────────────────────┴ Send to World · Export pack        ┘
```

### The first five minutes

1. **0:00** *New ▸ Sound* shows four cards and one text field: *What should it sound like?* Every card has a play button.
2. **0:10** *Beat* opens. The pattern plays after the first click (browsers need that click before any sound). The pads
   show their keys.
3. **0:30** The person taps along. A hint appears once: *Press R and it is recorded.* Notes fall on the grid; swing is on.
4. **1:30** *Make a song from this* builds sections. Everything stays editable, one undo removes it.
5. **3:00** *Export* offers *MP3 for sharing* first. The check says "Ready" or names one problem with a button that fixes it.
6. **5:00** A quiet hint: *You can open the mixer with X.* No tour, no dialog that has to be closed.

Goal, checked with a journey test and with five people before the Labs label goes: sound after at most two clicks, first
own rhythm within 60 seconds, exported file within five minutes.

### Keyboard, touch, controllers

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| Space | Play, stop | S | Split at the playhead |
| R | Record | M, Shift+S | Mute, solo |
| Enter | Back to the start | L | Loop the selection |
| 1 2 3 4, Q W E R, A S D F, Z X C V | Pads, while the pad panel has focus | G | Snap on and off |
| K | Typing keys play notes, on and off | X, P, B, W | Mixer, pads, beat grid, waveform |

Pad keys use the physical position, so they form the same square on German and French keyboards. While pads or notes own
the keys, the bar says so, and Esc gives them back. All keys can be changed in the present shortcut settings.

- **Touch:** pads at least 56 px; two fingers zoom, one scrolls; a long press opens the context menu; knobs move with a
  vertical drag and show a large value. The pads and the soundboard are the phone view; the timeline is for tablets up.
- **MIDI:** plug in, play. Knobs learn by *right-click ▸ Learn*. Velocity curves per device. Desktop through the native
  side on all systems; in the browser through Web MIDI, which Safari does not have.

### Accessibility

- Every canvas has a parallel structure for screen readers: "Track Drums, clip Pattern A, bar 5 to 8". Arrow keys move,
  Shift with arrows trims. The pattern from World's outliner applies.
- The step grid is a real grid with roles and announced states: "Snare, step 5, on, velocity 90".
- Meters are also text on request; problems are never only red. Color plus shape for mute, solo and record.
- **Sound for people who hear little or on one side:** mono switch, balance, a visual metronome, transcript for speech, a
  spectrogram instead of only a waveform. Vibration is an option where the device has it.
- Reduced motion stops the running playhead glow and meters' trails, not the playhead.
- Loud surprises are avoided: previews start 12 dB lower, and a limiter protects the output while designing.

### Empty states and errors

| Situation | Text | Buttons |
| --- | --- | --- |
| Empty timeline | Drop a sound here, record, or start with a beat. | Import, Record, Beat |
| No output device | This computer has no sound output right now. You can keep working and export. | Choose device, Export |
| Microphone refused | OpenFini may not use the microphone. | How to allow it, Import a file |
| Missing sample | 3 sounds were not found. The other tracks play. | Find, Use a similar sound, Mute |
| Missing plugin | *Name* is not installed here. You hear a frozen copy from the last save. | Details, Replace |
| Computer too slow | Track *Pad* needs too much power. Freeze it and it plays from a file. | Freeze, Use a longer buffer |
| Song at −3 LUFS | This is louder than platforms play it. They will turn it down. | Set to −14 LUFS, Leave it |

## 5. Architecture

### Layers

```mermaid
flowchart TB
  subgraph ways["Ways in"]
    UI["Interface app/src/sound/"]
    AI["Assistant and MCP"]
    CLI["ofini sound"]
    LIVE["Live editing"]
  end
  CAP["Capabilities app/src/capabilities/defs/sound/"]
  OPS["Model and operations (pure JS) app/src/engine/sound/"]
  PLAN["Plan compiler (pure JS) engine/sound/plan.js"]
  RUN["Runtime app/src/platform/sound/"]
  CORE["Engine crate of-sound (Rust)"]
  WASM["WebAssembly in the AudioWorklet"]
  NAT["Native in Tauri: devices, recording"]
  HOST["Separate process: CLAP and VST3"]
  UI --> CAP
  AI --> CAP
  CLI --> CAP
  CAP --> OPS
  LIVE --> OPS
  OPS --> PLAN --> RUN
  RUN --> WASM --> CORE
  RUN --> NAT --> CORE
  NAT <--> HOST
```

Only `engine/sound/` knows the document. Only the crate computes samples. The runtime moves data and handles failure.

### Document model

A Sound document is an OpenFini document whose project (`doc.office`, the container Scene and World use) has the kind
`"sound"`. Version 1, shortened:

```json
{ "kind": "sound", "schema": 1, "title": "Bakery jingle", "rate": 48000, "start": "song",
  "tempo": [{ "at": 0, "bpm": 96 }], "meter": [{ "at": 0, "num": 4, "den": 4 }],
  "key": { "root": "A", "scale": "minor" }, "swing": 0.5, "seed": 7411,
  "sections": { "x1": { "name": "Chorus", "at": 15360, "len": 15360 } },
  "chords": [{ "at": 0, "name": "Am" }],
  "tracks": { "t1": { "type": "pattern", "name": "Drums", "ord": "V", "gain": -3, "pan": 0, "mute": false,
                      "inst": "i1", "fx": ["f1"], "sends": [{ "to": "b1", "gain": -12 }], "out": "master" } },
  "clips": { "c1": { "track": "t1", "type": "pattern", "at": 0, "len": 15360, "pattern": "p1" },
             "c2": { "track": "t2", "type": "audio", "at": 3840, "src": "s1", "in": 2400, "frames": 96000,
                     "gain": 0, "fade": [240, 480], "warp": null } },
  "patterns": { "p1": { "len": 3840, "lanes": { "36": [[0, 100], [1920, 96]] }, "notes": [] } },
  "instruments": { "i1": { "type": "drums", "preset": "deep-house", "params": {}, "pads": {} } },
  "effects": { "f1": { "type": "compressor", "on": true, "params": { "amount": 0.4 } } },
  "curves": { "t1/gain": [] },
  "designs": {}, "markers": {},
  "sources": { "s1": { "media": "m1", "rate": 44100, "channels": 1, "frames": 1322999, "license": "own" } },
  "media": { "m1": { "id": "m1", "mime": "audio/flac", "file": "office/sound/media/m1.flac" } },
  "frozen": {} }
```

- **Flat maps with ids and order keys** as in World, so that two people can edit at the same time.
- **Musical time in ticks**, 960 per beat, whole numbers. **Audio offsets in samples** of the file. A clip on a *Speech*
  track stands at a sample position instead of a tick (`"at"` with `"unit": "frame"`), because a tick at 120 BPM is
  25 samples long and speech cuts need single samples.
- **`sources`** describes a file for sound (rate, length, tempo, key, license, author). `media` stays the generic
  container, so `core/office.js` needs no new code apart from file extensions.
- **Not in the document:** solo, zoom, selection, input device, waveform peaks, stretched copies.
- **Limits of version 1:** 256 tracks, 20,000 clips, 200,000 notes, 32 effects per track, 24 hours. Validation reports
  the path of an error and never repairs in silence. Newer versions open read-only.

### Storage and large files

| Case | Where the bytes are |
| --- | --- |
| Imported file, desktop | Referenced on disk with fingerprint and relative path, exactly like Scene. *Collect media* embeds |
| Imported file, browser | Embedded; a notice above 200 MB total |
| Recording | Written to a journal while recording (app data on the desktop, the private file system of the browser else). On save it becomes FLAC inside the document, or a file in *Name Media/* when it is larger than 50 MB (desktop) |
| Sounds from OpenFini | By name and version, not copied. *Save for sharing* embeds what is used |
| Frozen tracks | FLAC with a hash of what they were made from; stale ones are marked and made again |
| Peaks, spectrograms, stretched copies | Cache with a size limit, can always be recomputed |

Playing never decodes a whole file into memory. Files are decoded into blocks of about one second in a worker, kept in an
on-disk cache and sent to the engine 4 seconds ahead. Sounds under 10 seconds stay in memory, so pads answer at once.

### Operations, undo, live editing

One pure operation layer, `engine/sound/ops.js`: each operation returns `{ model, inverse, ids }`, as in Proto and World.
A drag, a recorded take, a run of the assistant: one undo step each. Pad hits while recording are collected and committed
when recording stops, so the document never slows the sound down.

Live editing uses records per clip, track, pattern lane, effect and curve (`app/src/sound/collab.js` through
`collab/office-sync.js`). Everyone hears their own playback. *Listen together* starts at the same position for all, with no
promise of sample accuracy between computers. A recording appears for others when the take is finished. Files travel in
encrypted chunks as today; a clip whose file is still on its way shows progress and stays silent.

### The engine

Workspace `engines/`, as designed in the [engine plan](optimization-native-engines.md#engine-architecture-one-rust-core-two-targets):

| Crate | Content |
| --- | --- |
| `engines/crates/of-sound-dsp` | Effects, voices, stretch, loudness. No dependencies, no `unsafe`. Mostly ported |
| `engines/crates/of-sound` | Plan reader, graph, scheduling, streaming, mixer, automation, meters, offline render. Our own code |
| `engines/crates/of-sound-codec` | Ported readers and writers, plus [Symphonia](https://crates.io/crates/symphonia) as an unchanged dependency for reading FLAC, MP3 and Vorbis |
| `engines/wasm/of-sound-wasm`, `of-sound-codec-wasm` | Thin C-style exports, two modules, loaded separately |
| `src-tauri/src/sound/` | Devices ([cpal](https://github.com/RustAudio/cpal), Apache-2.0), MIDI ([midir](https://crates.io/crates/midir), MIT), recording journal |
| `engines/crates/of-sound-host` | Program that hosts plugins (wave D) |

**The plan** is a flat, versioned binary block (`OFSP`): nodes, connections, events with sample positions, curves,
references to sound data. It is made by `engine/sound/plan.js` and `plan-bin.js`. A fixed layout avoids a JSON parser in
the module and memory allocation on the audio thread. Edits send a patch; an unchanged track keeps its state and its reverb
tail. A new graph replaces the old one with a 5 ms crossfade.

**Rules on the audio thread:** no allocation after a graph is prepared, no locks, no waiting, no file access. A test
allocator in the crate fails the build when `process` allocates.

**Same result everywhere.** These choices make live playback, export and `ofini` equal to the last bit (*goal*, proven by
the tests in [section 9](#9-quality-and-budgets)):

1. Fixed inner blocks of 128 samples, whatever the device asks for. MDN warns that the browser's block size may change, so
   the worklet reads the length and buffers.
2. The engine always runs at the document's rate (48 kHz by default). The browser or the native output converts at the end,
   after our last sample.
3. Mathematical functions from the `libm` crate, not from the system; no fused multiply-add; no relaxed SIMD.
4. Random values only from seeds stored in the document.
5. The phase of every LFO follows from the song position. The FilmCraft effects start theirs at the beginning of a chain and note
   that a render from the middle may differ; the port has to change that.
6. Export uses the same renderer with the same plan. Only live gestures (a fader being moved, a pad being hit) differ, until
   they are recorded.

**Exception from an existing rule.** The engine plan demands a JavaScript reference for every kernel and a benchmark with
three times the speed. For sound we skip both, on purpose: a second implementation would mean a second sound. WebAssembly
exists wherever OpenFini runs. ADR 0044 records this.

### Playing in the browser window

- One `AudioContext` per window, owned by `app/src/platform/sound/output.js`, created with the document's rate after the
  first click. Scene, World and the assistant's preview share it.
- The page is not cross-origin isolated, so there is no shared memory
  ([reasons](optimization-native-engines.md#engine-architecture-one-rust-core-two-targets)). Decoded blocks go from the
  decoding worker straight to the worklet through a `MessagePort`, as transferred buffers that travel back for reuse. The
  main thread is not involved, so a slow interface does not stop the music.
- The module is compiled once in the page and handed to the worklet, as
  [Chrome's guide](https://developer.chrome.com/blog/audio-worklet-design-pattern) describes. The content security
  policy already allows WebAssembly (`'wasm-unsafe-eval'`).
- The assistant, other windows and extensions never get the worklet, only capabilities.

### Native path on the desktop

The same crate, linked into the Tauri app, with its own audio thread. The page sends plan patches and gets positions and
meters 30 times a second. No audio crosses the border between page and Rust, which keeps principle 4 of the engine plan.
It is used for recording, for small delays and for plugins. *Settings ▸ Sound* offers *Automatic* (native when recording or
plugins are used, else the window), *Window* and *Native*.

WASAPI on Windows, Core Audio on macOS, ALSA or PipeWire's ALSA layer on Linux. **ASIO is not included:** Steinberg offers
that SDK under GPLv3 or under its own free contract, which every distributor would have to sign.

### Latency

| Path | Goal | Notes |
| --- | --- | --- |
| Pad or key to sound, browser window | ≤ 40 ms | Depends on the browser's output buffer; `outputLatency` is shown |
| Pad or key to sound, native | ≤ 15 ms with 128-sample buffers | Device and driver decide |
| Hearing yourself, native | ≤ 12 ms round trip, else direct monitoring is suggested | In the browser we recommend headphones and *monitor off* |
| Recorded take against the beat, after the test | ≤ 1 ms | Measured round trip is subtracted |
| Playhead against sound | ≤ 20 ms | Position comes from the audio clock |

### Plugins from other makers

- **Formats:** CLAP (MIT) and VST3 first. VST3 has been under the MIT license since version 3.8 of October 2025, so an MIT
  program may host it without a contract; the *VST* name and logo follow Steinberg's rules. Audio Units follow on macOS. VST2
  is not possible: its code is not covered by that license.
- **Separate process.** `of-sound-host` starts under the process host of ADR 0037 with its own origin, *plugin*. Sound goes
  through shared memory and costs one extra block of delay, which is compensated. A crash silences the plugins, not the
  song: the track plays its frozen copy or passes through, and a bar offers *Restart*.
- **Honest about safety.** A plugin is foreign machine code with the person's rights. A separate process protects the app from
  crashes, not the computer from a malicious plugin. The first use says that in one sentence.
- **Off until switched on.** *Settings ▸ Sound ▸ Plugins* scans the standard folders after a click, each file in its own
  short-lived helper with a time limit. Files that crash are listed and skipped.
- **The assistant** can use installed plugins and their parameters. It cannot install one, scan folders or switch plugins on.
- **Everywhere else** (browser, phone, `ofini`) the frozen copy plays. It is made at save time.

### Files and codecs

| Format | Read | Write | Note |
| --- | --- | --- | --- |
| WAV, AIFF | Yes | Yes, 16, 24 bit, float | Ported, with dither for 16 bit |
| FLAC | Yes, Symphonia | Yes, ported | Standard for storage |
| MP3 | Yes, Symphonia | **Yes**, 32 to 320 kbit/s | Fraunhofer ended its license program in 2017. The usual encoders are under the LGPL (LAME, Shine); the ported one is MIT, written from the ISO standard |
| Ogg Vorbis | Yes, Symphonia | No | |
| Opus | Yes, ported | Only where the system has an encoder (WebCodecs), so not in `ofini` | Our own writer can follow when there is demand |
| AAC, M4A | Through the system | Only where the system has an encoder (WebCodecs) | [Via LA](https://www.via-la.com/licensing-2/aac/) asks license fees from makers of encoders and decoders, so we ship neither |
| MIDI, SFZ, SF2 | Yes | MIDI | [Section 6](#6-working-with-the-other-studios) |

**Why Symphonia:** reading must give the same samples in the browser and in `ofini`, so the browser's own decoders are only the
fallback. Symphonia is under MPL-2.0. Used unchanged as a dependency it fits an MIT program, with its notice and a link to its source.

**Honest limit of our MP3 encoder:** at the pinned commit it has no block switching, so sharp drum hits can get a faint
hiss before the attack at low bit rates, and it writes no tags. SO-A4 adds tags; block switching is SO-B4. Until then the dialog
recommends 256 kbit/s and up for music.

### No dead ends

| What fails | What happens |
| --- | --- |
| AudioWorklet or module does not start | The same module runs in a worker; finished blocks are queued as ordinary buffers about 300 ms ahead. Editing and export work, pads feel slower, one line says why |
| No WebAssembly at all | The project opens, shows and saves. Playback uses the last rendered preview if there is one |
| No output device, or it disappears | Editing and export go on. When a device returns, playback continues there after a click |
| The context stays suspended | The play button says *Click to turn on sound* |
| Drop-outs | Counted. Step 1: longer buffer. Step 2: suggest freezing the heaviest track. Step 3: simpler reverb while playing, never in the export |
| A single effect produces invalid numbers | The engine detects it, mutes that effect, names it, plays on |
| Missing sample or plugin | Table in [section 4](#empty-states-and-errors); saving keeps the reference |
| Crash or power cut while recording | On the next start: *A recording from 14:32 was saved. 12 minutes.* with *Open* and *Discard*. At most the last second is missing |
| Disk full while recording | Warning at 10 minutes of remaining space; at the end the take stops cleanly and is kept |
| File damaged | The readable part is imported, the message says how much |

## 6. Working with the other studios

The [rule for all studios](ai-native-suite.md#one-rule-for-all-studios) applies: a linked object with a source, a preview and
an update, never a silent copy.

| Studio | What works together | How | Task |
| --- | --- | --- | --- |
| **Scene** | A Sound document as a linked clip, like a World clip. *Open sound in Sound Studio* sends clips, markers and a small picture; the mix comes back as one linked clip | The clip stores the document link and a rendered FLAC with a hash. Changed source: *Update* | SO-B5, SO-C4 |
| **World, Code (games)** | Sound packs with variations; sounds at a place in the room; events from an animation | Folder with `manifest.json` (name, files, volume and pitch ranges, loop points) and a small player module without dependencies | SO-B3, SO-C5 |
| **Proto** | Cues on tap, success, error, page change; mute switch in the preview | Interaction action *Play sound*; the code export writes the file and the call | SO-C5 |
| **Office slides** | Sound per slide, music across slides, narration | Linked object plus the play order of the animations | SO-C5 |
| **Office text, sheets** | Show notes and transcript as text; cue sheet and loudness report as a table | Export through the present Office model | SO-C6 |
| **Vector, Pixel** | Cover art, linked and updated | Linked object, written as the picture tag of MP3 and FLAC | SO-C6 |
| **Layout** | Lead sheet, booklet | Notation as SVG | Later |
| **Vibe** | Built apps get matching interface sounds | The builder calls the same capabilities | SO-C5 |

**Exchange formats**

| Format | Read | Write | Why |
| --- | --- | --- | --- |
| Standard MIDI File | Wave B | Wave B | Every music program knows it |
| Stems (one file per track, same start and length) | Wave A as audio | Wave B | Always works, also without a common project format |
| DAWproject (MIT, format 1.0) | Wave D | Wave D | Tracks, clips, notes and plugin states with Bitwig Studio, Studio One and Cubase |
| SFZ, SoundFont 2 | Wave B | no | Free instrument libraries |
| MusicXML | no | Wave D | Notation programs |
| Project files of other makers | no | no | Closed formats; the [clean-room rules](../clean-room.md) exclude guessing them |

## 7. AI, skills, MCP and command line

### Two ways to make sound with AI

1. **Composing with our own parts (default).** The assistant writes patterns, notes, chords, effect layers and mixer settings.
   Everything stays editable, runs offline with a local model, and needs no audio model.
2. **Generating finished audio (option).** A model makes a recording. It is a file, not notes, and is marked as generated.

### How an AI hears

A language model cannot listen, so it gets numbers and pictures. `sound_check` runs after every larger change, and the
assistant reports what it measured, not how it "sounds".

| Question | Measurement | Result |
| --- | --- | --- |
| Too loud, too quiet? | Integrated, short-term and momentary loudness, loudness range, true peak | Numbers against the chosen target |
| Distorted? | Clipped samples, true peak over 0 dBTP, constant offset | Times and tracks |
| Muddy, sharp, thin? | Energy in eight bands against a target curve | Deviation in dB per band |
| Do parts cover each other? | Overlap per band between tracks | Pairs with band and time |
| On the beat, in key? | Onsets against the grid; pitch classes against the key | Deviation in ms; notes outside the key |
| Does mono work? | Correlation, level loss in mono | Number and times |
| What happens when? | Picture of spectrogram and waveform with a time axis and track names | PNG for models that see pictures |

**Honest limit:** these checks find technical faults. They do not tell whether a melody is good. The assistant says so and
offers two or three versions to choose from.

### Tools

Capabilities as in [ADR 0039](../adr/0039-capability-registry.md), scope `sound`; the same definition serves the menu, MCP
and `ofini`. At most 20 belong to the set; the assistant loads them only when a Sound document is open or asked for. Times are
bars or seconds. Every write returns the changed ids and is one undo step.

| Tool | Input | Result |
| --- | --- | --- |
| `sound_describe` | part, detail level | Tracks, sections, clips, devices, tempo, key |
| `sound_create` | start, length, tempo, key, style | New document with ids |
| `sound_update` | list of operations on tracks, clips, sections, tempo, chords | Changed ids, warnings |
| `sound_pattern_update` | pattern, lanes in a short text form (`x..x`), velocity, swing | Pattern, density per lane |
| `sound_notes_update` | clip, notes or chord names, quantize strength | Notes, those outside the key |
| `sound_instrument_apply` | track, preset or values, locked controls | Full settings |
| `sound_effect_apply` | track or bus, chain, main knob or values | Chain with gain change |
| `sound_mix_update` | volume, pan, sends, duck source, automation | Changes, loudness before and after |
| `sound_design_create` | description parts, layers, length, ranges, seed | Effect with layers |
| `sound_variations_create` | effect, count, limits | Variation ids and differences |
| `sound_import` | file or folder, target | Sources with length, rate, tempo, key |
| `sound_transcript_list` | clip, language | Words with times, filler words, pauses |
| `sound_speech_fix` | clips, steps, strength | List of changes, before and after values |
| `sound_cut_apply` | clip, ranges or words, crossfade | New clips, removed time |
| `sound_check` | target, range | Findings with severity, place and suggested fix |
| `sound_analysis_get` | range, tracks, measures | Numbers from the table above |
| `sound_spectrogram_render` | range, tracks, size | PNG |
| `sound_preset_list` | type, search text | Presets, kits and packs with license |
| `sound_export` | format, target, range, stems | Files, loudness report. Asks before writing outside the project |
| `sound_generate` | model, text, length, seed, reference | Source marked as generated. Only with an installed model |

Not available to the assistant: starting a recording, choosing the microphone, installing or scanning plugins. A person does
these.

### Skills

Each skill is a short instruction with steps, limits and a check at the end, in the pack `app/src/ai/packs/sound.js`.

| # | Skill | What it does |
| --- | --- | --- |
| 1 | `sound-jingle` | Asks for mood and length, builds 5 to 15 seconds with a clear ending |
| 2 | `sound-beat` | Drum pattern by style and tempo, with fill and variation |
| 3 | `sound-song-structure` | Turns a loop into sections with entries, breaks and an end |
| 4 | `sound-chords` | Chord progressions that fit key and mood, with voice leading |
| 5 | `sound-bassline` | Bass that follows kick and chords |
| 6 | `sound-melody` | Melody with motif, repetition and range for the instrument or voice |
| 7 | `sound-arrange-density` | Finds sections that are too full or too empty |
| 8 | `sound-synth-patch` | Builds a synth sound from a description |
| 9 | `sound-podcast-clean` | Repairs, evens out, sets loudness, lists every change |
| 10 | `sound-podcast-edit` | Cuts filler words, pauses and repetitions by transcript, keeps the meaning |
| 11 | `sound-show-notes` | Chapters, summary, links and transcript from the recording |
| 12 | `sound-voice-over` | Levels narration against music, adapts pauses to picture |
| 13 | `sound-sfx-layers` | Builds an effect from attack, body, tail and texture |
| 14 | `sound-sfx-pack` | Names, variations, levels and manifest for a game |
| 15 | `sound-ui-sounds` | A small matching family of interface sounds: tap, success, error, notification |
| 16 | `sound-ambience` | Seamless background with rare events |
| 17 | `sound-film-score` | Music to markers, with hits on cuts and room for speech |
| 18 | `sound-duck-speech` | Lowers music under speech without audible pumping |
| 19 | `sound-mix-balance` | Volume, pan and EQ in a fixed order, checks each step by measurement |
| 20 | `sound-mix-problems` | Explains mud, sharpness, masking and mono loss in plain words, offers fixes |
| 21 | `sound-master` | Tone, limiter and target loudness, with a comparison at equal loudness |
| 22 | `sound-delivery-check` | Checks format, loudness, tags, cover and rights before export |
| 23 | `sound-sample-rights` | Lists the license of every source and what it demands |
| 24 | `sound-teach` | Explains what a part of the project does and proposes one exercise |

### MCP and command line

MCP serves the same tools. `ofini` renders with the native build of the engine, without a window:

```
ofini sound new jingle.ofini --start song --bpm 96 --key Am --seconds 10
ofini sound describe jingle.ofini --json
ofini sound apply jingle.ofini --ops changes.json
ofini sound render jingle.ofini -o jingle.mp3 --bitrate 256 --lufs -14
ofini sound stems song.ofini -o stems/ --format flac
ofini sound check episode.wav --target podcast --json      # exit code 1 when a check fails
ofini sound spectrogram episode.wav -o episode.png
ofini sound pack steps.ofini -o game/sounds/ --variations 8
```

### Generative and learned models

All are optional and come through the catalog of [ADR 0042](../adr/0042-local-models.md), which today admits Apache-2.0 and
MIT. Licenses below were read at the model page or repository on 2026-12-23. We tested none of them.

| Purpose | Candidate | License | Assessment |
| --- | --- | --- | --- |
| Music from text | ACE-Step 1.5 | MIT | First candidate. The authors name under 4 GB of graphics memory for the smallest setup and recommend a CUDA card; the repository is about 10 GB. Their statement on licensed training data is their own |
| Music, steered live | Magenta RealTime 2 | Weights CC BY 4.0, code Apache-2.0 | Interesting for playing along; needs an owner decision on CC BY |
| Music with voice | HeartMuLa 3B, YuE | Apache-2.0 | Watch. Imitated voices are a risk |
| Speech from text | Kokoro 82M | Apache-2.0 | Good fit: small, fixed voices, no cloning |
| Speech to text | Whisper large-v3-turbo | MIT | Through the planned speech pack (VC-4) |
| Noise removal | RNNoise; DeepFilterNet | BSD-3-Clause; MIT or Apache-2.0 | Small, for wave C, only if better than the ported repair in a blind comparison |
| Audio to notes | Basic Pitch | Apache-2.0 | Wave C |
| Beats | beat_this | MIT; its authors point out that some training files are copyrighted | Only if our own detection is not enough |
| **Splitting a song into voice, drums, bass** | Demucs and others | **Unclear or non-commercial** | **Not shipped.** Demucs' author calls the license of the weights unclear. We offer a split into tone and noise, and middle and side. People may connect their own engine |
| Not possible | MusicGen, AudioGen (CC BY-NC), Stable Audio (own license), SAM Audio (own license) | | Terms do not fit |

### Rights and voices

- **No voice cloning** in 1.5.x, neither as a tool nor as a skill. The assistant declines requests for the voice of a real
  person or "in the voice of", and offers a description of the character instead.
- **Style yes, copy no.** Genre and mood are fine; names of artists are not passed on to a model, and no melody is copied.
- **Origin is stored** per source: recorded, imported, built-in, generated (model, version, date). Exports carry it in the tags.
  Article 50 of the EU AI Act asks providers for machine-readable marking of synthetic audio. Whether and how it binds a local
  open-source program needs legal advice.
- **Authorship:** the US Copyright Office holds that [prompts alone are not enough](https://www.copyright.gov/newsnet/2025/1060.html)
  for copyright. The dialog for generated audio says so in one sentence.
- **Recordings stay on the device.** Sending sound to a cloud service needs approval per file, with name and destination.

## 8. Extensions, plugins and sound packs

| Kind | What it may do | Safety |
| --- | --- | --- |
| **Sound pack** (`.ofinipack`, S2.9) | Kits, presets, patterns, loops, effects, impulse responses | Data only, no code. License and author per file are required |
| **Extension** (`.ofext`) | Panels, commands, pattern and note generators, import and export | Present sandbox and permissions. Gets notes and operations, never the audio thread |
| **Effect as WebAssembly** (wave D) | Own sound processing | Module without imports, fixed memory, time limit per block; switched off when it exceeds it |
| **CLAP, VST3** (wave D) | Plugins the person has already bought | Separate process, off by default ([ADR 0044](../adr/0044-sound-engine.md)) |

Web Audio Modules 2 is MIT, but its SDK was last changed in 2024; we do not build on it.

**Built-in sounds.** Wave A ships no recordings. Ten kits, 40 synth sounds, twelve effect generators and 60 patterns are
settings of a few kilobytes, made by us. Later an optional download with recorded instruments: the
[VCSL](https://github.com/sgossner/VCSL) library is CC0 and has an SFZ release.

**The person's own resources.** Folders with samples can be linked in *Sounds ▸ My files*, searched by name, length, tempo and
key, and previewed in the tempo of the song. OpenFini asks for the license of a sound only before a pack is shared.
**Freesound** is not built in: its API is free for non-commercial use only. Files downloaded there can be imported, with author and
license in the source.

## 9. Quality and budgets

### Reference tests

| Test | Method | Passed when |
| --- | --- | --- |
| Null test: playback against export | Render the same plan live in blocks and offline, subtract | Difference is exactly 0 |
| Same on every platform | Hash of ten reference projects: WebAssembly, x64, arm64 | Hashes are equal. If a platform cannot reach it: difference under −120 dBFS, and the exception is documented |
| Neutral path | File through a track with all effects off | Bit-identical |
| Loudness | Test signals of EBU Tech 3341 and 3342, generated in the test | Within the tolerances named there |
| Effects | Impulse, sweep, noise; stored curves | Within 0.1 dB of the stored curve |
| Codecs | Encode and decode; lossless formats bit by bit, others by signal-to-noise ratio and length | Limits per format in the test |
| Timing | Click on every beat with tempo changes and delaying effects | Every click at the exact sample |
| Damaged files | Mutated input for all readers | Error with a sentence, no crash, no hang |
| No allocation in `process` | Test allocator | 0 allocations |
| Long run | 60 minutes at the reference project | 0 drop-outs, memory grows under 10 MB |
| Scene comparison | Present Scene projects, old against new path | Loudness within 0.5 LU; differences listed |

Listening is not replaced by tests: two people listen to the kits, presets and exports before each release.

### Budgets (goals, nothing measured)

| What | Goal |
| --- | --- |
| Start of OpenFini | Unchanged. Nothing of Sound is in the startup set of `scripts/size-budget.json`; a test checks it |
| Engine module | ≤ 150 KiB gzip, the limit of the engine plan |
| Codec module | ≤ 150 KiB gzip, loaded at the first import or export that needs it |
| Interface of the studio | ≤ 180 KiB gzip, loaded with the first Sound document |
| Opening *Beat* until it can sound | ≤ 1 s on the reference laptop |
| Reference project (24 tracks, 40 effects) | ≤ 40 % of real time on one core |
| Export of a three-minute song | ≤ 20 s |
| Memory with one hour of stereo | ≤ 150 MB for sound data |
| Interface while playing | 60 frames per second with 24 tracks |

## 10. Wave plan

Labs in 1.5.x, behind *Settings ▸ Labs ▸ Sound Studio* (`labsSound`). One agent per task. Rules for parallel work:

- A task changes only its own files. A new file belongs to the task whose folder it is in.
- **SO-A1 alone changes shared registration files.** It creates empty entry points for all others first, as its first pull
  request within a day. After that nobody else needs those files.
- Interfaces are fixed in SO-A1 as typed comments plus fixtures: model, operations, plan format, engine messages.
- Test folders follow the task. Texts go into one block per task in the language files, added by SO-A1.

### Wave A: hear something and enjoy it

| Task | Size | Content | Owns (exclusively) | Needs | Acceptance |
| --- | --- | --- | --- | --- | --- |
| **SO-A1** Foundation | L | Labs switch, studio registration, model, operations with inverse, validation, plan compiler, collab adapter, fixtures, stubs for A2 to A6 | `app/src/studios/sound.js`, `app/src/engine/sound/{model,ops,validate,plan,plan-bin,time}.js`, `app/src/sound/{index,collab}.js`, `tests/sound/model/`, and the shared files: `studios/index.js`, `core/{office,app,live-kinds,tab-studio}.js`, `core/doctor/file.js`, `office/host.js`, `ui/{menus,shell,labs-card,settings-dialog,statusbar,doctor-dialog}.js`, `ui/customize/layout-editor.js`, `commands/{index,file,sound}.js`, `capabilities/define.js`, `scripts/{capabilities.mjs,size-budget.json}`, `i18n/locales/*`, `ai/{skills.js,packs/index.js,packs/studio-guides.js}`, `cli/lib/{main,capability-cli,project,export}.mjs` | none | Create, save, open, undo and redo without loss (1,000 random operations); two people edit two clips; Labs off: no trace in the menu; startup size unchanged |
| **SO-A2** Engine | L | Workspace `engines/` if missing; DSP port (ten effects, drum and subtractive voices, limiter, meters); graph, scheduling, offline render; WebAssembly, worklet and worker fallback; analysis moved | `engines/` except `crates/of-sound-codec` and `wasm/of-sound-codec-wasm`, `app/vendor/engines/of-sound*`, `app/src/platform/sound/`, `app/src/engine/sound/analyze/`, audio half of `app/src/scene/analysis.js`, `tests/sound/engine/`, `THIRD_PARTY_NOTICES.md` | A1 plan format | Null, timing and allocation tests pass; hashes equal on WebAssembly and x64; plays in Chrome, Firefox and WebView2; with the worklet switched off the fallback plays |
| **SO-A3** Beat | L | Pads, step grid, swing, choke, chance, ten kits, 60 patterns, recording of hits, *Make a song from this* | `app/src/sound/beat/`, `app/src/engine/sound/{patterns,song-form}.js`, `app/src/sound/presets/{kits,patterns}/`, `tests/sound/beat/` | A1; A2 for sound, a fixture until then | From *New* to a playing beat in two clicks; whole grid by keyboard and screen reader; the latency goal is measured and written down |
| **SO-A4** Files | M | Import WAV, AIFF, FLAC, MP3, Ogg; export WAV, FLAC, MP3 with tags; Opus and AAC through WebCodecs; decoding in blocks; export dialog with loudness target | `engines/crates/of-sound-codec`, `engines/wasm/of-sound-codec-wasm`, `app/vendor/engines/of-sound-codec*`, `app/src/engine/sound/files/`, `app/src/sound/export/`, `tests/sound/files/` | A1; A2 for the workspace and render | Exported MP3 plays in three programs and has the right length; damaged files give a sentence; one hour imports within the memory goal |
| **SO-A5** Timeline | L | Arrange view with bars, tracks, audio and pattern clips, trim, split, fades, loop, snapping, simple mixer strip, waveform peaks | `app/src/sound/{arrange,mixer,transport}/`, `app/src/engine/sound/peaks.js`, `app/src/ui/timeline/`, drawing helpers in `app/src/scene/timeline.js`, `tests/sound/arrange/` | A1 | 24 tracks at 60 frames per second; every edit by keyboard; Scene's tests stay green; visible controls within the budget |
| **SO-A6** AI and command line | M | First eleven tools: describe, create, update, pattern, notes, instrument, effect, design, check, analysis, export; skills 1, 2, 3, 13 and 19; `ofini sound new, describe, apply, render, check` | `app/src/capabilities/defs/sound/`, `app/src/ai/packs/sound.js`, `cli/lib/sound.mjs`, `cli/native/` for the engine link, `docs/capabilities.md`, `tests/sound/ai/` | A1; A2 and A4 for render and export | "Ten-second jingle for a bakery" gives an editable, playing document that passes `sound_check` in 8 of 10 runs; the same command renders the same file twice |
| **SO-A7** Finish | M | Four starting points, empty states, first five minutes, guide, journey test, bug hunt | `app/src/sound/start/`, `docs/sound-studio.md`, `docs/known-limits.md` (Sound part), `tests/journeys/sound.journey.mjs`, `CHANGELOG.md` | A2 to A6 | Journey: new, beat, song, MP3 in under five minutes; limits are listed honestly |

```mermaid
flowchart LR
  A1[A1 Foundation] --> A2[A2 Engine]
  A1 --> A3[A3 Beat]
  A1 --> A5[A5 Timeline]
  A1 --> A6[A6 AI and CLI]
  A2 --> A4[A4 Files]
  A2 --> A7[A7 Finish]
  A3 --> A7
  A4 --> A7
  A5 --> A7
  A6 --> A7
```

Order for four agents: A1 alone until the stubs are merged. Then A2, A3, A5 and the rest of A1. A4 and A6 take the first free
places, A7 closes. If something has to go, Opus and AAC export go first, then chance per step, never the sound itself.

### Waves B to D

| Task | Size | Content | Owns | Needs |
| --- | --- | --- | --- | --- |
| **SO-B1** Notes and synth | L | Piano roll, typing keys, scale lock, synth panel, 40 sounds, MIDI files, Web MIDI | `app/src/sound/{notes,instruments}/`, `engine/sound/midi.js` | A |
| **SO-B2** Speech and recording in the browser | L | Microphone, journal and recovery, transcript cutting, *Clean up speech*, targets | `app/src/sound/{speech,record}/`, `engine/sound/speech.js` | A |
| **SO-B3** Effect designer | L | Layers, twelve generators, variations, limits, pack export with player | `app/src/sound/design/`, `engine/sound/design.js`, voices `gen_*` in `of-sound-dsp` | A |
| **SO-B4** Mixer and sampler | L | Buses, sends, automation, sidechain, more effects, SFZ and SF2, MP3 block switching | `app/src/sound/devices/`, `engines/`, `engine/sound/{automation,sfz}.js` | A |
| **SO-B5** Scene on the engine | M | Adapter behind `audio.js`, comparison test, old path as fallback | `app/src/scene/audio.js`, `tests/scene/audio*` | A2, B4 |
| **SO-B6** Tools and skills, second part | M | Remaining tools except generate; skills to 24 | `defs/sound/`, `ai/packs/sound.js`, `cli/lib/sound.mjs` | B1 to B4 |
| **SO-C1** Native sound | L | cpal, midir, recording, latency test, settings | `src-tauri/src/sound/`, `platform/sound/native.js` | B2 |
| **SO-C2** Spectral editor and repair | L | Spectrogram, brush, fill, single repairs | `app/src/sound/spectral/`, DSP files `repair_*` | B2 |
| **SO-C3** Stretch and tempo | M | Better stretch for music, tempo detection for loops, tempo changes | DSP files `stretch_*`, `engine/sound/warp.js` | A2 |
| **SO-C4** Scene round trip | M | Linked clip, picture and markers in Sound | `app/src/sound/link/`, `app/src/scene/sound-clip.js` | B5 |
| **SO-C5** Games, Proto, slides, Vibe | M | Cues, packs, player | `app/src/engine/sound/cues.js`, one adapter file per studio | B3 |
| **SO-C6** Podcast delivery | M | Chapters, tags, cover, show notes, reference track, master styles | `app/src/sound/delivery/` | B2 |
| **SO-C7** Loops, takes, drummer | L | Clip launcher, comping, drummer, soundboard | `app/src/sound/{launch,takes,board}/` | B1, B2 |
| **SO-D1** Plugins | L, twice | Host process, scan, CLAP, then VST3, freeze | `engines/crates/of-sound-host`, `app/src/sound/plugins/` | C1, security review |
| **SO-D2** DAWproject, MusicXML | M | Exchange with other programs | `engine/sound/exchange/` | B4 |
| **SO-D3** Generated audio | M | ACE-Step through the model catalog, marking | `app/src/sound/generate/` | Owner decision 5 |
| **SO-D4** Recorded instruments | M | VCSL as an optional download | `app/src/sound/packs/` | B4, owner decision 6 |

B4 owns `engines/` during wave B. B3 hands its generator voices over as files that only B3 changes. The Labs label goes when
the wave B journeys pass, five people have reached the goal of the first five minutes, and no open bug loses data.

## 11. Risks, legal notes and owner decisions

### Risks

| Risk | Effect | Answer |
| --- | --- | --- |
| Scope: a production studio is years of work | Much begun, nothing good | Waves that are useful alone; wave A is small and complete |
| Drop-outs on weak laptops | "It crackles" ends every trial | Freeze, longer buffer, measured budgets from wave A on |
| Equal results fail on one platform | The null test cannot be strict | Fallback limit in section 9, documented |
| Linux web view: worklet and microphone uncertain | No sound or no recording there | Worker fallback, native path in wave C, test early in A2 |
| Ported code is young | Hidden faults, unclear origin | Origin check per file, own tests, fuzzing, pinned commits |
| Ready-made sounds sound cheap | First impression fails | Listening review as an acceptance step; time for presets in A3 and B1 |
| Scene sounds different after the move | Finished films change | Comparison test, old path for one release |
| Plugin hosting takes far longer than planned | Blocks everything else | Last wave, nothing depends on it |

### Legal notes

This is a working note, not legal advice.

- **MP3:** the license program ended in 2017. We port an MIT encoder and test it, no LAME.
- **AAC:** license fees for makers of encoders and decoders; so only the system's encoder.
- **VST:** the SDK is MIT since 3.8. The name and logo have their own rules. **ASIO:** GPLv3 or a Steinberg contract that is free
  of charge but separate; not used.
- **Not usable by license:** Rubber Band, LAME, Shine, Surge code, JUCE without its own contract.
- **Symphonia** (MPL-2.0) stays an unchanged dependency. Its files are never copied into ours; a changed file would have to be
  published under MPL-2.0.
- **Names:** no product names, preset names or interface graphics of other makers. *TR-808* and similar names are not used.

### Decisions for the owner

| # | Question | Recommendation | If nothing is decided |
| --- | --- | --- | --- |
| 1 | Start Sound now, in Labs for 1.5.x? | Yes, wave A only, then decide again with something to hear | Nothing is built; the concept stays *proposed* |
| 2 | One Rust engine for all studios, ADR 0044? | Yes | SO-A2 does not start |
| 3 | Port code from FilmCraft, LoopCraft and craft-libs (MIT), with credit? | Yes, after an origin check per file | Yes, as already allowed for ArtCraft code |
| 4 | Name | *Sound* in the studio bar, *Sound Studio* in texts | As recommended |
| 5 | Allow generated audio, and CC BY 4.0 for models? | MIT and Apache-2.0 only at first; ACE-Step as an optional download in wave D | No generated audio; composing with own parts works |
| 6 | Offer recorded instruments as a download? | Yes, CC0 only, hosted with our releases | Only synthesized sounds |
| 7 | Splitting songs into stems | Do not ship until a model has clear weights | Not shipped |
| 8 | Voice cloning | No | No |
| 9 | CLAP and VST3 on the desktop | Yes, last, after a security review | Not built |
| 10 | Move Scene to the new engine | Yes, in wave B, with the old path for one release | Scene stays as it is, and there are two paths for longer |

## Not verified

- No code from the ArtCraft projects was built, run or heard. Quality, speed and size of the modules are unknown; the budgets are
  goals.
- Symphonia in our WebAssembly build, and the size of the codec module with it; if it exceeds the limit, readers are split into a third module.
- Whether results are equal to the last bit on WebAssembly, x64 and arm64.
- AudioWorklet and microphone in WebKitGTK, and the actual latency in WebView2 and WKWebView.
- Official loudness figures of YouTube, Apple Music, Amazon Music and TIDAL. Third-party figures contradict each other.
- Speed and quality of all AI models, and what their authors say about training data.
- Current functions of Adobe Audition, BandLab and Suno; their product pages could not be read. The beginner problems come
  from search results of the linked guides.
- Licenses of the OpenAIR impulse responses; the site's certificate had expired.
- How the EU AI Act applies to a local open-source program.

## Sources

Read on 2026-12-23.

- **Loudness:** [EBU R 128](https://tech.ebu.ch/docs/r/r128v5_0.pdf) ·
  [Spotify](https://support.spotify.com/us/artists/article/loudness-normalization/) ·
  [Apple Podcasts](https://podcasters.apple.com/support/893-audio-requirements)
- **Web platform:** [WebCodecs support](https://caniuse.com/webcodecs) · [Web MIDI support](https://caniuse.com/midi) ·
  [AudioWorklet design patterns](https://developer.chrome.com/blog/audio-worklet-design-pattern)
- **Plugins and drivers:** [VST3 license](https://steinbergmedia.github.io/vst3_dev_portal/pages/VST+3+Licensing/VST3+License) ·
  [report on the MIT move](https://www.soundonsound.com/news/steinberg-adopt-mit-license-vst3) ·
  [ASIO license questions](https://forums.steinberg.net/t/asio-sdk-proprietary-licensing-faq/1044024) ·
  [CLAP](https://github.com/free-audio/clap)
- **Codecs:** [AAC license fees](https://www.via-la.com/licensing-2/aac/)
- **Code to port:** [filmcraft](https://github.com/storytold/filmcraft) · [loopcraft](https://github.com/storytold/loopcraft) ·
  [soundcraft](https://github.com/storytold/soundcraft) · [craft-libs](https://github.com/storytold/craft-libs)
- **Models:** [ACE-Step 1.5](https://github.com/ACE-Music/ACE-Step-1.5) · [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) ·
  [Demucs](https://github.com/adefossez/demucs) · [Basic Pitch](https://github.com/spotify/basic-pitch) ·
  [beat_this](https://github.com/CPJKU/beat_this)
- **Sounds:** [VCSL](https://github.com/sgossner/VCSL) · [Freesound API terms](https://freesound.org/docs/api/terms_of_use.html)
- **Rights:** [US Copyright Office](https://www.copyright.gov/newsnet/2025/1060.html) ·
  [ownership of Suno songs](https://help.suno.com/en/articles/2416769)
- **Beginners:** [Native Instruments](https://blog.native-instruments.com/top-9-music-production-mistakes/) ·
  [EDMProd](https://www.edmprod.com/5-mistakes-made-getting-production/)

