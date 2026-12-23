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
| 5 | MP3 export through our own build of a pure Rust encoder. AAC only through the system's encoder, because of patents |
| 6 | Four starting points, *Song*, *Beat*, *Speech*, *Effect*, that open the same studio with a different layout |
| 7 | AI composes with editable notes, patterns and effects first. Models that generate finished audio are an option, off by default |
| 8 | The AI hears through measurements and pictures (loudness, tempo, key, spectrum, clipping), so it can check its own work |
| 9 | CLAP and VST3 plugins run in a separate process on the desktop, switched on by the person. A song that uses them still plays elsewhere, from a frozen copy |
| 10 | Built-in sounds are made by us or CC0. No library with unclear rights, no voice cloning |

**Non-goals for 1.5.x:** replacing Pro Tools in a film mixing stage (no Atmos, no hardware control surfaces), printed
scores (notation is a view, not an engraver), a cloud library, selling or publishing music, and any imitation of a real
person's voice.

