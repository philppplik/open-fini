# Concept: who did what, when and with which AI

Status: **plan**, not built. Checked on 2026-12-24 against `main` at 1.4.0-beta.2.

Two wishes, one system: people should see **where AI took part and how**, and **every change in every studio** should be
traceable, not only in Office. Both ask the same question: *who changed what, when, with what?*

Related: [studio-gap-analysis.md](studio-gap-analysis.md) (X-3 version history, PT-1, PT-3 branching, VI-6),
[vibe-studio-next.md](vibe-studio-next.md) (V0.1 checkpoints), [smart-layer.md](smart-layer.md),
[collaboration.md](../collaboration.md), [ai-logging.md](../ai-logging.md).

## Contents

1. [Short version](#short-version)
2. [What exists](#what-exists)
3. [One record](#one-record)
4. [Reliable by construction](#reliable-by-construction)
5. [Storage and limits](#storage-and-limits)
6. [What survives](#what-survives)
7. [Suggestions](#suggestions)
8. [Compare versions](#compare-versions)
9. [Interface](#interface)
10. [Export and Content Credentials](#export-and-content-credentials)
11. [Privacy](#privacy)
12. [Packages](#packages)
13. [Owner decisions](#owner-decisions)
14. [Not verified](#not-verified)
15. [Sources](#sources)

## Short version

* OpenFini already knows which steps came from the assistant, **while the document is open**. After saving and opening
  again nothing of it is left, except author names in Document.
* **One small record** per document: who (person, collaborator, assistant, external agent, extension, script), what, when,
  on which objects, for AI also tool and model. **The core writes it for every change**; no tool, extension or agent
  writes, skips or edits it.
* **It is complete or it says so.** At each save the core compares the document with the record. A change without an event
  is entered as `unknown`, visibly, in every studio.
* **It is tamper-evident where that is realistic:** blocks are chained by hash, a key per document can sign them, and
  everyone who received a version can notice later rewriting.
* A simulated record of 2,000 changes adds about **15 KiB** to a file, 20,000 changes about 141 KiB.
* The record says what was *recorded*. It is **never called proof**: work can happen elsewhere, and the record can be removed. The
  interface says so, and there is no "made without AI" seal and no percentage.
* **Prompts are not stored in documents** unless a person switches that on for this document.
* Exports can carry the open IPTC marks for AI pictures. Signed Content Credentials (C2PA) are **not realistic now**: an
  open desktop app cannot keep a signing key secret. Reading them is worthwhile later.
* Suggestions with accept and reject, and visual comparison, build on the same record in all studios.

## What exists

Tried in the app: change a star with the assistant's `set_style`, save, open again, copy, export.

| Part | State | Gap |
| --- | --- | --- |
| Undo history (`core/history.js`) | Each step has a label, a time and for the assistant a tag with chat, run, task and agent; 200 steps or 96 MB | **Gone after closing.** The test file held no trace of the run; after opening, the history was empty |
| History panel | Lists the steps of this session, the assistant's as "AI: Style" | Nobody else is named; nothing earlier than today's opening |
| Versions (`collab/versions.js`) | Exist, without a room too: named, with picture, note and author; restore or open as copy; automatic before a restore, a merge or an update from others. 30 per document, 200 MB for all documents together. So X-3 is **not missing, but hidden and incomplete** | Only in the Collaboration window. No comparison. No automatic version over time. Every version is a full copy, so large files push out others |
| Track changes in Document (`engine/office/track.js`) | Insert, delete, formats, paragraphs; the assistant writes as *Vibe (AI)*; goes to Word and back | Only Document. The author is stored, **not the time**: the export gives all changes one date. No model |
| Collaboration | Activity list with name, action and layers; comments with author in the document | The activity list lives only in the room |
| AI log (`vibe/ai-log.js`) | Model, provider, tools, approvals for each request | Device only, 14 days, not connected to objects. Correct for a log, useless for a client |
| Live view (#237), agents (#241), in review | Steps with *Undo*; each agent has its own token, name and list of steps | In memory or per device |
| Origin of icons and pictures (`assets/credits.js`) | Source, author, license are saved with the object | A good example: small, on the object, travels with copies |
| Export metadata | Title, author, rights in PNG, JPEG, TIFF, SVG, PDF; program name | No mark for AI. WebP, AVIF and videos have no metadata at all |
| Generated pictures | A picture that was placed is a normal picture | Its origin is lost, and because export draws anew, credentials inside the original do not reach the export |

## One record

```jsonc
// record/log.json inside the .ofini file
{ "v": 1,
  "actors": [ { "id": "p1", "kind": "person", "name": "Hana" },
              { "id": "a1", "kind": "assistant", "provider": "anthropic", "model": "…", "for": "p1" },
              { "id": "x1", "kind": "agent", "name": "Claude Code", "for": "p1" },
              { "id": "e1", "kind": "extension", "name": "Box Maker", "version": "1.2" } ],
  "events": [ { "id": "k3-41", "t": 1766600000, "by": "a1", "do": "change", "what": ["color"],
                "on": ["n8f2"], "tool": "set_style", "run": "r7" },
              { "id": "k3-42", "t": 1766600041, "by": "a1", "do": "generate", "what": ["picture"],
                "on": ["n8f9"], "tool": "generate_image", "engine": "…", "from": ["asset-3"] } ],
  "gaps": [ { "t": 1766700000, "why": "edited-by-older-version" } ] }
```

| Field | Values |
| --- | --- |
| `kind` | `person`, `collaborator`, `assistant`, `agent`, `extension`, `script`, `import`, `unknown` |
| `do` | `create`, `change`, `delete`, `generate`, `accept`, `reject`, `restore`, `copy-in`, `import`, `revert` |
| `what` | `text`, `picture`, `color`, `style`, `shape`, `position`, `structure`, `data`, `code`, `sound`, `motion`, `effect`, `other` |
| `for` | On whose behalf an assistant or agent worked |
| `from` | Sources: the original of a copy, reference pictures, the version that was restored |

Rules:

* **The app decides who it was**, at the one place where changes enter the history. The tag set by the caller that
  runs a tool (assistant, MCP connection, extension host, script runner) is the only source. Input of a tool cannot set
  or change it. No tag means *person*; a change whose origin is unclear is `unknown`, not *person*.
* **The assistant pressing a button is not a generated picture.** "Colors changed by AI" and "Picture generated by AI" are
  different sentences. A local model that cuts out a subject counts as AI; a blur does not.
* **Order matters, not victory.** "Text generated by AI, then changed by Hana" stays both. A person's later edit does not
  remove the AI's part, and the reverse.
* **Undo stays consistent.** Steps not yet sealed by a save disappear with their undo. Undoing something sealed adds
  `revert` with the number of the event; redo takes the `revert` back the same way. The record is never shortened.
* Every studio reports the same aspects, so a filter like "colors by AI" works everywhere.
* Typing and dragging become one event per object, aspect and actor in ten minutes.
* Every edit of a run has its run number, so "what did the assistant do yesterday" is one filter.

This is deliberately close to the W3C model of agent, activity and entity, so that it can be written as PROV if
someone needs it. We do not build more of that standard than the table above.

## Reliable by construction

The record would be decoration if each tool reported on itself. So it has one writer and one controller:

```text
 every change -> History / file journal / live merge -> [core: event with actor]   (1) write
 save         -> compare each object with the last seal -> missing? "unknown"      (2) check
              -> block of events + hash of the block before + hash of the content  (3) seal
```

1. **Write.** Three places receive all changes today: `History.push` for documents, the file journal for web projects, and
   the merge code for live editing. Each calls the core. A test lists every other place that writes to a document and
   fails when a new one appears.
2. **Check.** For each object the core keeps a short fingerprint per aspect (text, look, position, content of a picture). At
   save it compares. What changed without an event becomes `unknown`, with the aspect and the time between two saves. This
   covers mistakes in our own code, old versions and other programs, in all studios, without trusting any of them.
3. **Seal.** The events since the last save form a block. It holds the SHA-256 of the block before and of the saved
   content. A hash per event would make the record several times larger; per block it is about 9 KiB for 200 saves.

**Merging.** Each copy of the document has its own writer number and its own chain. Merging puts chains side by side and
adds a block that names all of them. No chain is ever rewritten. When old events are summarized, the block keeps its
hash, the number of events and the note "summarized".

**Key.** The app can sign each block with a key that is made for this document and kept in the key store of the
computer (in the browser: a key that cannot be exported). It is a separate key per document, so that two files cannot be
connected to one person by it. Names are a statement by the person, not checked by anyone.

**Witnesses.** Whoever receives the document (collaborator, *Send version*, own version store) keeps the last hash. If a
later copy does not contain it, the app says "The history before March 3 was changed or replaced".

| What happens | Hash chain | With key | With a witness |
| --- | --- | --- | --- |
| File damaged, an entry changed by hand | Noticed | Noticed | Noticed |
| Content changed by another program | Noticed: `unknown` | Noticed | Noticed |
| Somebody rebuilds the whole chain | **Not noticed** | Noticed: other key | Noticed |
| The owner of the document rewrites the own history | **Not noticed** | **Not noticed** | Noticed |
| The record is removed completely | "No record before today" | The same | Noticed |
| Work done elsewhere and pasted in, a false name | **Not noticed** | **Not noticed** | **Not noticed** |

So the record is reliable for everybody who works honestly, and it makes quiet changes difficult. It does not convince a
court and does not say so. States in the interface: **Complete**, **With gaps** (says where), **Changed outside**, **No
record**. Removing it stays possible, on purpose: *Save a Clean Copy* is a right of the person.

## Storage and limits

* In the file: `record/log.json`, `record/suggestions.json`. OpenFini 1.4.0-beta.2 opens such a file
  but drops the entries when it saves (tried). The new version then finds a document without its record and says "No record
  before today"; a copy of the record on the device can fill in, with a `gap`.
* Projects in a folder on disk (ADR 0040) keep the record on the device, not in the folder. Git stays the history for
  code; the record adds only which lines came from an assistant. Writing it into the project is a choice.
* Foreign formats: DOCX and ODT keep their tracked changes; everything else needs the `.ofini` file.

Simulated with 1,000 objects, a third of the changes by AI:

| Changes | JSON | In the file (compressed) |
| --- | --- | --- |
| 200 | 7 KiB | 1 KiB |
| 2,000 | 68 KiB | 15 KiB |
| 20,000 | 685 KiB | 141 KiB |

Seals and signatures add about 9 to 22 KiB for 200 saves. These use the short form (numbers instead of names), which PV-1 therefore writes; the listing above is the readable form.

**Limit: 20,000 events or 256 KiB compressed.** Then old events are merged step by step: first per object and day,
then per object and actor. Never dropped: who created an object, `generate`, `import`, `copy-in`, `accept`. The panel says
"Details before March are summarized."

**Versions** keep their own store on the device. Improvement: pictures are stored once by content and shared between
versions; one automatic version at the first change of a session, before each larger run of the assistant, and then
at most every 30 minutes of work; thinned to one per day after a week. The limit is visible and adjustable.

## What survives

| Action | Record |
| --- | --- |
| Save, open, move the file | Everything |
| Autosave and recovery after a crash | Events not yet sealed are in the recovery copy and sealed at the next save |
| Versions | Each version holds the record up to its moment and is a witness for later copies |
| Copy and paste, *Send to studio*, linked objects | The object gets `copy-in` with a short summary of its origin ("generated by AI, color changed by a person"), without names from the other file |
| Duplicate | Summary of the original |
| Merge into one picture, flatten, *Combine shapes* | The result takes the union of all sources |
| Live collaboration | Each person writes the own events; union by event number, no conflict possible. Older participants without the record appear as `unknown` |
| Merging two copies of a file | Union; the same number is the same event |
| Branches (PT-3) | The branch takes the record along, merging is a union |
| Restore a version | The old state, one `restore` event; the chain goes on, later events stay in the list |
| Export | Only what [Export](#export-and-content-credentials) lists, never the record itself |
| Edited by another program | `unknown` for each object that no longer matches the last seal, and a `gap` |

## Suggestions

Document has them. The other studios get the same thing as a mode with three positions next to the send button and in the
*Review* menu: **Edit · Suggest · Look**.

* A suggestion is one group of changes with author, reason and the state of the objects it was made for. The document
  itself is not changed.
* Shown in place: old and new on the same spot, with a small bar *Accept · Reject · Show before*. All of them in one list,
  also by keyboard: next, accept, reject.
* Accepting applies the group as one undo step and records *suggested by, accepted by*. If the object was changed in
  between, the card says so and offers *Show both*. Nothing is overwritten silently.
* Assistant and agents can be set to *Suggest only*; external agents with the *Look* profile may then still propose.

| Studio | A suggestion is |
| --- | --- |
| Vector, Layout, Slides, Whiteboard | Changed, new or removed objects, drawn as an overlay |
| Pixel | A layer or adjustment that is not yet switched on, no changed pixels |
| Document | The existing tracked changes, now with time and model |
| Sheet | Cells with old and new value; formulas shown as formulas |
| Proto, World | Changed objects, with preview in the canvas |
| Scene, Sound | A second take or clip on the same spot of the timeline |
| Code | Hunks, as in the Git panel |

## Compare versions

*Compare* on a version or on "since I last looked". Always the same three parts: **picture** (side by side, slider,
blink), **list in words** ("Headline: text changed", "3 objects moved"), **who**.

| Studio | Comparison |
| --- | --- |
| Vector, Layout, Slides, Whiteboard, Proto | By object number: new, removed, changed, moved; frames in the picture. Color is never the only sign |
| Pixel | Layer list, plus a map of changed areas |
| Document | Text comparison as tracked changes in a copy (`trackDiff()` exists) |
| Sheet | Changed cells, separated into value, formula and format |
| Scene, Sound | Timeline with moved, new and shortened clips; pictures at the changed places |
| World | Same camera twice; object list |
| Code | File and line comparison of the Git panel |

One function `diffDocuments(a, b)` returns the list. The interface, the assistant, `ofini diff` and MCP use the same one.

## Interface

Calm: normally **nothing** is visible. No badge appears by itself on a canvas.

```text
 History                                   x      Properties of a picture
 [ Everyone v ] [ Everything v ] [ This page v ]  -----------------------------------
 ------------------------------------------      Origin
 Today                                            Generated by AI          14:07
  Hana         Headline: text          14:20      Colors changed by you    14:12
  * Assistant  3 colors                14:12      More ...
  * Assistant  Picture generated       14:07
 -- Version "Sent to client" ---- Compare --      Layers (only with "Show origin")
 Yesterday                                          * Hero picture
  Ben          Page 2 added            18:40          Headline
 ------------------------------------------
 Recorded since Dec 3. Can be incomplete.
```

* **One panel *History*** replaces the list of undo steps, the versions tab and the run list: steps of today with undo,
  below them versions and earlier days. A click shows the objects.
* Assistant and agents carry a sign plus the word, not only a color. Names are readable for screen readers.
* **Show origin** (View menu) adds the sign in the layer list and on hover. It is off at the start.
* **About this document** (File menu) gives sentences: "Text by you and Ben. One picture was generated by AI. Colors on two
  pages were changed by AI." Never percentages: there is no honest unit for them.
* **Report for clients**: choose period, names or roles, with or without versions. One or two pages as PDF or HTML, plus
  JSON. Its first line: "This report lists what OpenFini recorded. It is not proof of authorship or of the absence of AI."
* Documents without a record say "No record before today", not "no AI".

Assistant, MCP and `ofini` can read: `document_record { by?, since?, objects? }`, `document_compare`, `ofini record`,
`ofini diff`. There is no tool to write, and reading by an external agent follows its document permission.

## Export and Content Credentials

**What we can write now.** The vocabulary for AI pictures is the IPTC *Digital Source Type* in XMP. Our export already
writes XMP.

| Recorded | Value |
| --- | --- |
| A single generated picture, unchanged or only cropped | `trainedAlgorithmicMedia` |
| A photo with a part filled or replaced by AI | `compositeWithTrainedAlgorithmicMedia` |
| A page or composition with at least one generated part | `compositeSynthetic` |
| AI only removed noise or sharpened | `algorithmicallyEnhanced` |
| A pattern from our own formulas | Nothing by default (`algorithmicMedia` exists) |
| No AI recorded | **Nothing.** The person can choose `digitalCreation` or `humanEdits`; we do not claim it |

IPTC also has fields for the AI system, its version, the prompt and the author of the prompt. We write system and
version if known. The prompt only if the person writes or confirms it in the export dialog.

| Format | Possible |
| --- | --- |
| PNG, JPEG, TIFF, PDF | Yes, XMP exists |
| SVG | Yes, but today XMP is only written if author, rights or keywords are set |
| WebP, AVIF | Needs a small own writer for the container |
| MP4, WebM | Needs work in our own writer (`scene/mux.js`); MP4 first |
| DOCX, PPTX, XLSX, ODF | Tracked changes as today; the summary sentence as a document property |
| HTML | A `meta` line per generated picture is possible; no common standard found |

**Content Credentials (C2PA).**

* The specification 2.3 is of January 2026; a 2.5 is mentioned by a secondary source only. The Rust library `c2pa`
  is MIT or Apache-2.0 and lists JPEG, PNG, TIFF, WebP, AVIF, SVG, GIF, PDF, MP4 and more.
* A credential must be **signed**. For a name that others trust, the product goes through a conformance program with a
  legal agreement and a security review, then gets a certificate from a listed authority, which sets its own price.
* **Our problem is the key.** Whatever an open program ships, everyone can read. A signing server would see hashes of
  people's work and cost money each month. A self-made certificate would look official and mean nothing.
* **Recommendation:** no signing in the name of OpenFini. Later, in this order: show the credentials of placed pictures;
  name the picture as a source in the record; let professionals sign with **their own** certificate on the desktop.

**What we never say:** "verified", "authentic", "free of AI". Platforms and conversions often remove such data, a
screenshot does so always, and missing data means nothing.

**Law.** In the EU, transparency duties for AI content apply since August 2, 2026; for the machine-readable marking of
systems that were already on the market until December 2, 2026. They concern providers of generating systems and, for certain
content, those who publish it. This system helps to keep marks and to inform; whether OpenFini has duties of its own is a
question for a lawyer, not for this page.

## Privacy

A record of work is personal data: it shows when someone worked, how often and with what.

| Data | In the file | When sharing or exporting |
| --- | --- | --- |
| Kind of actor, action, aspect, object, tool | Yes | Stays in `.ofini`; not in exports |
| Provider and model | Yes | Summary in exports with AI pictures |
| Name | Only the nickname that the person set for collaboration; otherwise "Person 1" | Listed before sending; *Replace names by roles* |
| Time | Yes; day only as an option | As the file |
| Prompts, replies | **No.** Per document *Keep prompts* can be switched on; the panel then always shows "Prompts are saved in this file" | **Removed by default** when sharing or sending, also if switched on |
| Paths, account names, addresses, keys, chat numbers | **Never** | — |
| Text that was deleted or rejected | Not in the record; tracked changes and suggestions hold it, as in Word | The line below names it |

* Before **share, send, publish or hand to an agent**, one line in the existing dialog: "Contains: history with 3 names,
  2 open suggestions, no prompts. *Change*". No extra dialog.
* *File ▸ Save a Clean Copy* removes record, comments, suggestions and names, lists what it removed and checks the
  finished file for them.
* Because a file can also be attached to an e-mail by hand, the safe choice is made **when writing**, not only when sharing:
  prompts are not there in the first place.
* *Do not keep a history for this document* is a normal setting. *About this document* then says that nothing is recorded.
* The record is not a tool to watch employees: no working time, no ranking, no count per person.

## Packages

Size: S up to one day, M two to four, L about a week for one agent. A package is finished with tests, docs and a journey.

| # | Package | Files (main) | Needs | Done when | Size | Version |
| --- | --- | --- | --- | --- | --- | --- |
| PV-1 | Record written by the core: events, undo, check at save, chained blocks, merging, limits, clean copy | new `core/record.js`, `core/history.js`, `core/ofini.js`, `vibe/file-journal.js`, `docs/file-format.md`, ADR | — | See brief | L | 1.4.0 |
| PV-2 | Who: all callers set the actor; origin of generated and copied objects; *About this document* | `vibe/session.js`, `engine/mcp/`, `extensions/host.js`, script runner, clipboard, `collab/` | PV-1, #237, #241 | See brief | M | 1.4.0 |
| PV-3 | One *History* panel with filter, *Show origin*, versions inside | `ui/panels/history.js`, `ui/collab/` | PV-2 | Undo, version and yesterday's steps in one place; keyboard only; nothing added to the canvas by default | M | 1.4.0 or 1.5 |
| PV-4 | Versions: automatic, shared pictures, limits | `collab/versions.js` | — | 30 versions of a 20 MB file with unchanged pictures need under 25 MB; named versions are never removed without asking | M | 1.5 |
| PV-5 | `diffDocuments` and *Compare* for object studios, Document, Sheet; `ofini diff` | new `engine/diff/`, `cli/` | PV-4 | Fixtures with ten known changes: all found, none invented | L | 1.5 |
| PV-6 | Compare for Pixel, Scene, Sound, World | `engine/diff/` | PV-5 | As above | M | 1.5 |
| PV-7 | Marks in exports, line in the export dialog, client report | `engine/export/`, `engine/backends/pdf.js`, `scene/mux.js` | PV-2 | An independent reader shows the value in PNG, JPEG, TIFF, SVG, PDF; no prompt in any file | M | 1.5 |
| PV-8 | Suggestions: core and Vector, Layout, Slides, Whiteboard | new `core/suggest.js`, `ui/review/` | PV-1, `diffDocuments` | Accept, reject, conflict, undo; two people at the same time | L | 1.5 |
| PV-9 | Suggestions in Sheet, Proto, Pixel, World, Scene, Sound; time and model in Document | studios, `engine/office/track.js` | PV-8 | Word shows the right time for each change | L | 1.5 or 1.6 |
| PV-11 | Key per document and witnesses | `core/record.js`, `core/atrest.js`, `collab/`, `collab/versions.js` | PV-1, PV-4 | Each row of the table above has a test, also the ones where nothing is noticed | M | 1.5 |
| PV-10 | Show credentials of placed pictures | desktop module or on-demand download | PV-2 | Valid, unknown and broken examples are told apart; the word "authentic" is not used | M | after 1.5 |

PV-1 and PV-4 can run at the same time. After PV-2: PV-3 and PV-7. Only one package at a time may change `core/ofini.js`.
PV-11 follows PV-1 and PV-4. PV-4 and PV-5 deliver X-3 and most of PT-1.

### Brief PV-1: the record

* **Goal:** the core records every change in every studio, keeps it through undo, save and merge, and shows gaps itself.
* **Build:** `core/record.js`, pure, without DOM: `note(entry)`, `undo(entry)`, `seal(content)`, `verify()`, `merge(a, b)`,
  `compact(limit)`, `summary(objects?)`, `toJSON`, `fromJSON` with strict checks (counts, lengths, known values; a broken
  record never blocks opening). Connect `History`, the file journal and live merges. Fingerprint per object and aspect;
  comparison at save; `unknown` for what is missing. Blocks with SHA-256. `core/ofini.js` reads and writes
  `record/log.json`. Autosave takes the open events along. *Save a Clean Copy*. The setting to keep no history.
* **Not part of it:** keys and witnesses (PV-11); interface apart from the two menu items; suggestions; exports.
* **Watch out for:** some tools set the tag after `push` (`design-assist.js`, `power.js`, `script.js`), so read it at the
  end of the call or at the seal. Unify events as the history does (same key). `doc.toJSON()` drops keys that start with
  `_`. Fingerprints must not depend on key order or on values the app calculates while opening, or every file shows
  gaps after an update: normalize first, and store the version of the method. Do not hash pixels again that did not change.
* **Tests:** save and open; undo before and after a seal, redo; merging in any order gives the same; one change per studio
  without an event ends as `unknown`; one changed byte in an event is found; 20,000 events stay under 256 KiB and `generate`
  survives; hostile records; an old file; a file saved by 1.4.0-beta.2; opening and saving all fixtures without a change
  adds **no** event; saving gets at most 5 % slower with 1,000 objects; the clean copy contains no name (search in the
  unpacked bytes).

### Brief PV-2: who

* **Goal:** every way into the document names itself, and a person can read the result.
* **Build:** one function `withActor(doc, actor, fn)` instead of setting `history.tag` by hand. Callers: Vibe chat,
  sub-agents, quick actions, Flows; every MCP connection with the name the *person* gave it; extension commands and tools;
  scripts and `ofini`; import; updates from collaborators. For AI: provider and model that really answered, also after a
  fallback. Pictures from models: `generate` with `engine`. Clipboard, *Send to studio* and duplicate: `copy-in` with a
  summary. *File ▸ About this document* with sentences from `summary()` in English and German.
* **Safety:** an actor in the input of a tool is ignored; an extension that calls a tool stays the extension; the assistant
  calling an extension is recorded as assistant with the extension as tool. A name from a program is cleaned and shortened.
* **Tests:** one test per caller; a list of all places that change the history, so that a new one without an actor fails;
  attempts to pretend to be a person; copy between two documents carries no name; two people in a room; a journey: assistant
  colors, person writes, save, open, read three correct sentences.

## Owner decisions

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Record on for new documents? | Yes, without prompts and only with the nickname a person chose. One switch turns it off |
| 2 | Write the AI mark into exported pictures by default? | Yes, if a generated part is in it; visible in the export dialog and possible to switch off |
| 3 | Signed Content Credentials in the name of OpenFini? | No. Read them later; own certificates of professionals after that |
| 4 | Sign with a key per document by default? | Yes on the desktop once PV-11 is tested, without any extra step. The interface says "same computer", never "verified person" |
| 5 | Synchronize versions through the collaboration relay (open since the gap analysis)? | No, versions stay on the device; the record travels in the file |

## Not verified

* The practical test covered Vector in headless Chromium. That other studios lose the origin too follows from their shared
  file writer and history, and from reading the code.
* The size of the record is a simulation, not a measurement of real work.
* The effort for the C2PA library in our app, its download size and the fees of certificate authorities were not
  determined. The official conformance documents were not read in full.
* The exact XMP names of the newer IPTC fields for AI must be taken from the standard while building PV-7.
* The dates on EU law come from a page of the European Commission and law firms, not from the text of the law.

## Sources

* C2PA: [specification 2.3](https://spec.c2pa.org/specifications/specifications/2.3/specs/_attachments/C2PA_Specification.pdf),
  [conformance program](https://c2pa.org/conformance/),
  [getting a certificate](https://opensource.contentauthenticity.org/docs/signing/get-cert),
  [formats of c2pa-rs](https://github.com/contentauth/c2pa-rs/blob/main/docs/supported-formats.md),
  [its license](https://docs.rs/crate/c2pa/latest/source/README.md)
* IPTC: [Digital Source Type](https://cv.iptc.org/newscodes/digitalsourcetype/),
  [user guide with AI fields](https://iptc.org/std/photometadata/documentation/userguide/),
  [human-edited media](https://cv.iptc.org/newscodes/digitalsourcetype/humanEdits)
* Loss of metadata: [IPTC conference, CBC](https://iptc.org/download/events/phmdc2025/IPTC-PHMDC-2025-Marcos_Armstrong.pdf),
  [Content Authenticity Initiative](https://contentauthenticity.org/blog/three-pillars-of-provenance)
* EU: [Commission, questions on the code of practice](https://digital-strategy.ec.europa.eu/en/faqs/code-practice-transparency-ai-generated-content)
* W3C: [PROV overview](https://www.w3.org/TR/prov-overview/)
