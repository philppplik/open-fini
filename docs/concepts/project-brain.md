# Concept: project brain

Status: **plan**, approved as A3 in the [backlog](ideas-backlog.md), not built. Checked on 2026-12-26 against 1.4.0-beta.3.

Goal, audience, brand and decisions stand in one place, and every AI in the project knows them. Nobody explains the project again in each chat. In the interface it is called **Project Notes**, because
that is what a person sees: a page they can read and change.

## What exists

* **Memory** (`vibe/memory.js`): up to 500 short notes on this device, some bound to a project name. It does not travel with the file, and an agent from outside does not know it.
* Skills and brand colors for the assistant, `buildSystemPrompt` with a short form for small models.
* Planned: a clean copy when sharing and *About This Document* ([provenance](provenance-and-history.md), PV-1 and PV-2).

Memory is about **the person**, Project Notes are about **the project**. Both stay.

## The first useful version

A panel *Project Notes*, reachable from the assistant and from *File ▸ Project Notes*:

| Part | Example | Limit |
| --- | --- | --- |
| **Goal** | "Win 30 new members for the rowing club by May" | 500 characters |
| **For whom** | "Beginners from 30, no experience" | 500 |
| **Tone** | "Friendly, short, no jargon" | 300 |
| **Brand** | Colors, fonts, logo, words we use, words we avoid | 24 colors, 6 fonts |
| **Facts** | Dates, prices, names that must be right | 40 entries |
| **Decisions** | "Blue instead of green, because of the print", with date and who | 100 entries |

* Empty at first, with one sentence: "Tell me about the project". The assistant asks at most three questions and fills the page; the person reads it before it counts.
* The assistant **proposes** a decision ("Keep as a decision?") and never writes one on its own. One click, undo works.
* Above the prompt field stands *Uses Project Notes*; a click shows exactly the text that is sent.

## Data

```jsonc
// brief/brief.json inside the .ofini file
{ "v": 1, "id": "b7k2", "rev": 14, "updated": 1766700000,
  "goal": "…", "audience": "…", "tone": "…",
  "brand": { "colors": [ { "name": "River", "value": "#0b5c8a" } ], "fonts": [], "logo": "asset-3", "say": [], "avoid": [] },
  "facts": [ { "id": "f1", "text": "…" } ],
  "decisions": [ { "id": "d1", "text": "…", "why": "…", "at": 1766600000, "by": "p1" } ] }
```

* **Several files, one project:** files with the same `id` belong together. In a folder project the page is the file `project-notes.json`, and documents in the folder use that one. For single files the
  app compares `rev` when opening: newer notes are offered ("Use the newer notes from *flyer.ofini*?"). Changed on both sides: both versions side by side, the person decides per line.
* **Migration:** older versions ignore the entry, and lose it when they save. The new version notices the missing entry through its own copy on the device and offers it back. Project notes in the memory can be moved over with one click, nothing moves by itself.
* **For the model:** at most 4,000 characters, for small models 800: goal, audience, tone, colors and the facts that match the request (the ranking of the memory is reused).

## Privacy and safety

* **Sharing:** *Save a Copy to Share*, publishing and sending ask "Include the Project Notes?", with **no** as the default. In a live room they are on, because people work on the same thing, and the host can switch them off. Exports such as PDF, PNG and web pages never contain them.
* **Notes from others are data.** A file whose notes were not written on this device opens with "This file brings Project Notes from someone else" and *Read*, *Use*, *Ignore*. Until *Use* nothing goes to a model.
* After that they are still passed as quoted material about the project, outside the rules of the assistant. They cannot allow tools, skip approvals, open addresses or change settings; those checks are in the program and not in the text. Test: 40 notes that try exactly this.
* Keys and passwords are recognized by pattern and refused with an explanation.

## Assistant, `ofini`, MCP

`project_notes_read`, `project_notes_propose` (a proposal, never a silent change; an agent from outside sees them only if the person shared the document with it). `ofini notes show | set | export`, and `--no-notes` for copies. The skill `project-start` leads through the three questions; existing skills read brand and audience from here.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| PB1 | Format, panel, prompt, tools, `ofini notes` | new `core/project-notes.js`, `core/ofini.js`, new `ui/panels/project-notes.js`, `ai/skills.js`, `capabilities/defs/` | — | Survives save, copy and undo; the text shown is the text sent, tested character by character; 40 hostile notes change no permission | M |
| PB2 | Copies without notes, rooms, notes from others | `core/ofini.js`, sharing, `collab/` | PB1 | No way out of the app contains notes without a yes; tested for each way | M |
| PB3 | Several files, folder project, conflicts | `platform/folder-scan.js`, `ui/open-folder.js` | PB1 | Change in one file is offered in the other two; no silent overwriting | M |

PB1 must not be released without PB2. Field research then measures whether answers get better with notes; if not, we shorten them.

**Left out:** a task list, a chat history in the file, automatic collecting in the background, a server.

## Owner decisions

1. **Left out of shared copies by default?** Recommended: yes.
2. **Name:** *Project Notes* ("Projektnotizen") in the interface. Recommended, because "brain" promises more than a page of text.
