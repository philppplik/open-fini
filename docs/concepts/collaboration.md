# Concept: working together

Status: **plan**, not built. Checked on 2026-12-25 against `main` at `1e0d20e5`.

Comments, change tracking and live work are one thing: people (and their agents) work on the same document, at the same time or one after the other, and everybody
can see who did what. Builds on [collaboration.md](../collaboration.md) (today's reference with protocol and threat model),
[ADR 0010](../adr/0010-collaboration-e2e-relay.md), [ADR 0011](../adr/0011-live-editing-sync.md) and
[provenance-and-history.md](provenance-and-history.md) (record, versions, comparison, suggestions; packages PV-1 to PV-11).

## Contents

1. [Short version](#short-version) · 2. [What exists](#what-exists) · 3. [What must be repaired](#what-must-be-repaired) ·
4. [Security](#security) · 5. [The model: one space, four ways](#the-model-one-space-four-ways) · 6. [Interface](#interface) ·
7. [Comments and tasks](#comments-and-tasks) · 8. [Review and approval by guests](#review-and-approval-by-guests) ·
9. [Live work](#live-work) · 10. [Offline, versions and variants](#offline-versions-and-variants) · 11. [Per studio](#per-studio) ·
12. [Agents as participants](#agents-as-participants) · 13. [Other formats and services](#other-formats-and-services) ·
14. [Running it yourself](#running-it-yourself) · 15. [Packages](#packages) · 16. [Risks](#risks) ·
17. [Owner decisions](#owner-decisions) · 18. [Not verified](#not-verified) · 19. [Sources](#sources)

## Short version

* The base is stronger than people notice: end-to-end encrypted and signed rooms, live editing in almost every studio, comments everywhere, a relay that reads nothing.
* What is missing for real teams is **duration**. A room lives only while somebody is in it, a person is a new person in every room, and nobody can work
  offline and join in later.
* **Security first:** a lasting identity for each device, invitations that are *asked for* and expire, more than one person in charge, a member list
  everybody can check, roles by document. This is package CO1 and everything else stands on it.
* **One button *Share*, four choices:** ask for feedback, work together now, team space, send a copy.
* Clients comment and approve **without an account and without installing anything**, also when both are never online together.
* Agents take part under their owner's name, with their own mark, and by default they only suggest.
* No server of OpenFini is needed. The relay stays small and can be run by anyone.

## What exists

| Area | State |
| --- | --- |
| Rooms | Up to 32 members in the protocol (16 by default on the relay). Key in the invite code, AES-GCM, ECDSA signature per message, new key when somebody leaves, six words to compare |
| Roles | Host, editor, commenter, viewer; checked by every receiver |
| Live editing (beta) | Vector, Layout, Pixel (tiles), Code (characters), Document (paragraph), Sheet (cell), Slides, Whiteboard, Scene, Proto, Sound |
| Comments | On layers, areas, text, code lines, cells, web elements; threads, resolve, pins, no room needed; kept in DOCX, ODT, XLSX, partly in PPTX |
| Chat, files, activity, following, pointers | In the room |
| Versions | Named copies on this device, in the Collaboration window |
| Relay | In the desktop app (`relay.rs`), one Node file, Docker; tunnel; reads no content |
| Agents | Tools for comments, versions, room state, chat and sharing; anything that goes to people asks first |

## What must be repaired

| # | Finding | How it shows |
| --- | --- | --- |
| 1 | **Your own comment is no longer yours.** The member id is new in every room and becomes the author of the comment. In the next room, or without one, nobody can edit or delete it | Checked with `applyCommentOp`: the same person under another id is refused |
| 2 | **When the host leaves, the room is stuck:** roles freeze, nobody can remove anyone, and the key cannot change any more | Documented limit |
| 3 | **Everyone with the invite code is in**, as *Editor* by default. Nobody has to agree, the code does not expire, and it can be passed on | `CollabSession.create`, `defaultRole = "editor"` |
| 4 | **Rooms do not last.** The relay forgets a room when the last person leaves. Closing the laptop ends the work, a member offline during a key change needs a new code | Relay protocol |
| 5 | Comments written before somebody joined reach them only with a shared document | Documented limit |
| 6 | Everyone in a room has the same role for every document in it | Protocol has one role per member |
| 7 | Versions and comments are partly in a window of their own; people looking for "history" in the document do not find it | See PV-3 |
| 8 | Two people in the same paragraph: the later one wins and the other's words are gone (a version is saved) | Merge unit of Document |
| 9 | The desktop relay offers only `ws://` without its own encryption. The content is encrypted anyway, but phones and browsers cannot join | Documented limit |
| 10 | Inviting needs knowledge of relays and addresses | Start form |

## Security

### Promise

1. Only members can read. Relay, tunnel and network see no content.
2. Every change is signed by a device, and everyone can check who is a member and who let them in.
3. Nobody comes in unnoticed. Everyone sees when somebody joins or a role changes.
4. Access can be ended, and we say honestly what that means: *no new content from now on*. What a person has received stays with them.
5. The interface never says "secure" without saying against whom.

### Identity

* Each **device** gets lasting keys for signing and key exchange. In the browser they cannot be exported from its key store (IndexedDB), on the desktop they are kept
  with the other secrets of the app. A **person** is a name with one or more devices; an existing device admits a new one with a code.
* No account, no directory, no e-mail. After comparing the six words once, the person is marked *checked*; if their key changes later, there is a clear notice.
* A **private** option uses a new identity for one room, as today. A lasting identity makes a person recognizable across rooms; the interface says so.
* The author in comments and in the record is this identity (repairs finding 1). Old comments are offered once: "These 12 comments by Mia on this computer are yours?"
  This is only a label in the local document and gives no rights in a room.

### Members, roles, being in charge

* The space has a **signed member list**: each entry (invited, admitted, role, removed, new key) is signed by somebody entitled to do so and refers to the entry before. Every
  device checks the chain itself. The relay cannot add anyone.
* **Owner** and **admins** can admit, change roles and remove. If the owner is gone, admins go on; with no admin, the owner's *next* admin named before takes over. Nobody becomes admin automatically
  because of absence.
* Conflicts are solved the same way everywhere: removal beats admission, the owner beats admins, else order and id decide.

| Role | See | Comment | Suggest | Edit | Share files | Admit people |
| --- | --- | --- | --- | --- | --- | --- |
| Viewer | yes | – | – | – | – | – |
| Commenter | yes | yes | – | – | yes | – |
| **Reviewer** (new) | yes | yes | yes | – | yes | – |
| Editor | yes | yes | yes | yes | yes | – |
| Admin, owner | yes | yes | yes | yes | yes | yes |

* A role can be **narrower for a document** ("Kim may only see the budget"). Since everybody in a space has its key, a document hidden from somebody needs **its own key**; just
  hiding it in the interface would be a lie. Therefore: *not shared with* = different key, *read only* = role check.

### Invitations

Today the code contains the room key. New: the link contains only a **ticket**.

```text
 link  -->  person opens it  -->  "Mia (new device) wants to join. Words: river lamp ..."  -->  Admit as [Commenter v]
                                                                                          -->  room key is wrapped for this device
```

* A ticket has a role, an end date (default 7 days), a number of uses (default 1) and a name ("for the client"). It can be revoked; the list shows open tickets.
* **Admit by hand** is the default. For a class or a stream: *everyone with the link*, with a visible warning, at most as commenter, and a limit in people and time.
* The device of an admin checks date and uses, not the relay. So somebody can only be admitted while an admin's device is online; until then the person sees "Waiting for Mia".
* A short code for the phone (six to eight characters) only with a method that prevents guessing (PAKE, for example SPAKE2) and few tries; otherwise link and QR code.

### Keys

* Keep what works: signed envelopes, one key per epoch, new key at every removal, wrapped per member. New: change also after a set time (default daily in lasting spaces) and an
  epoch history in encrypted form for members who may read old content.
* **New members** see the current state. Whether they may read the earlier history is chosen when admitting.
* **MLS** (RFC 9420) is the standard for group keys and stronger: it also heals after a stolen device. It needs an agreed order of changes, and the free Rust library we looked
  at (mls-rs) says itself that no complete outside audit was made. Decision after a trial in CO12, not now. The envelope gets a field for the method so that a change is possible.
* Older apps cannot join a new space; they get a clear message (`ofc2` in the link). Quick rooms of the old kind stay for one version.

### What a relay sees

| | Today | With a mailbox | Reduced by |
| --- | --- | --- | --- |
| IP address, time, size | yes | yes | Sizes filled up to steps; own relay; Tor or VPN is up to the person |
| Room id, number of connections | yes | yes, and device pseudonyms | Ids per space, new at key changes |
| Content, names, file names | no | no | – |
| Stored data | none | **encrypted messages until fetched**, at most 30 days | Limits, delete on request, off by default on the small relay |
| Can hold back or delay messages | yes | yes | Members compare the last entry they have seen; a gap is shown |

### Further rules

* Received documents stay *untrusted*: no scripts, macros, network. Trust is given per document, as today.
* Text from others is always text, never HTML, and for agents it is **material, not an instruction**.
* A lost device: remove it in *Devices*; all spaces get a new key at the next contact.
* *Leave no trace*: a space can be deleted from this device, with its keys. On other devices it is only a request.
* **Before "beta" goes**, somebody from outside reviews the protocol. Until then the interface and [security.md](../security.md) say that this has not happened. That even careful products have gaps in this area shows a
  [paper on Proton Docs](https://eprint.iacr.org/2026/1994.pdf), which describes attacks on integrity.

## The model: one space, four ways

A **space** is the lasting form of the room: members, documents, comments, chat, tasks, versions. A quick room is a space that ends when all have left.

| *Share* offers | For | What happens |
| --- | --- | --- |
| **Get feedback** | Clients, teachers, friends | Link to a frozen version; comment, mark, approve. No editing |
| **Work together now** | Two at once | Quick room with this document |
| **Team space** | Groups over weeks | Several documents, roles, offline work, history |
| **Send a copy** | One time | File, with a choice of what goes along (comments, history, names) |

## Interface

```text
 Summer poster                       (Mia)(Kim)(agent)   3 comments   [ Share ]
 +----------------------------------------------+-----------------------------+
 |                                              | Together            [x]     |
 |            canvas                            | [Comments] [Changes] [People]|
 |      (2)  <- pin                             |-----------------------------|
 |                                              | Open v   All pages v        |
 |      Kim's pointer                           | 2  Kim: Logo larger?        |
 |                                              |    > for Mia, until Friday  |
 |                                              | 3  Agent of Mia suggests:   |
 |                                              |    [Show] [Accept] [Decline]|
 +----------------------------------------------+-----------------------------+
```

* One panel *Together*, dockable, the same in every studio: **Comments** (with tasks and suggestions), **Changes** (the *History* panel of PV-3), **People** (roles, follow, chat). The
  separate window remains for a second screen.
* Before anything is shared, only *Share* and comments are visible. No chat, no roles.
* **Beginner:** *Share ▸ Get feedback ▸ Copy link*: three clicks. If no connection exists, the app says it in one sentence and offers *Send as file* first.
* Colors never alone: name, pattern and text too. Everything by keyboard; new messages are announced politely; pointers of others can be switched off, no movement with *reduced motion*.
* **Quiet by default:** notices only for mentions, answers to you, tasks and approvals. Mute per document; summary instead of single notices.

## Comments and tasks

| Function | Details |
| --- | --- |
| **Task** | "For Mia, until Friday" on a comment. Own list *For me* over all documents. No project management beyond that |
| Kinds | Comment, question, must be changed, praise; shown as a word and symbol |
| Marks | Pen, arrow, box and area on the canvas; time or time range in Scene and Sound; a place in a 3D model with the view; range of cells; two states side by side |
| Content | Formatted text, picture from the clipboard, link to layer, page, time; recorded voice with transcript on the device (uses the Whisper pack) |
| Suggestion inside a comment | "Replace with …", accept with one click (PV-8) |
| **Survives changes** | Anchor by id first, then by surrounding text or picture, then place. If lost: *Was here* with a small picture of that time, never silently moved |
| Order | Filter by person, page, state, kind, time; next with a key; hide resolved |
| Several at once | Resolve, assign, copy as list; export as CSV, Markdown or in a PDF |
| Mentions | People in the space, people in the document, the own agent |

## Review and approval by guests

1. *Share ▸ Get feedback*: choose pages, a text for the guest, an end date, and whether they may download.
2. The app makes a **review package**: pictures, PDF pages, film or model view of a frozen version, plus texts for the search. Not the working file, no history, no hidden layers.
3. The guest opens the link in any browser. The page is the web version of OpenFini in a reduced view: large picture, comments, *Approve*, *Changes needed*. Name only, no account.
4. Answers appear in the document at the right places. A new round shows old and new side by side and what was answered.

* **Never online together?** Either a relay with a mailbox, or **files**: the package as `.ofreview`, the answer as a small file or as text to paste. That always works, also by e-mail.
* **Approval** names person, version (checksum) and time, signed by the device of the guest. It says "approved by somebody with this link who called themselves Kim", unless the person was
  checked. It is not a legal signature, and the page says so.
* A changed document shows "Changed since approval". Approval can be required by an export preset (EX3 of [export.md](export.md)).
* Several rounds, several approvers, *all* or *one of them*. A password for the link is possible and is told on another way.
* The page is only as trustworthy as the place that serves it: whoever controls the web address could deliver changed code. For confidential matters: desktop app or file.

## Live work

* **Merge finer:** text by character also inside a paragraph (one text CRDT per paragraph, planned in the reference), in cells and in text layers. Formatting merges by property.
* **Same thing at the same time:** a soft hint "Kim is changing this", no lock. Optional lock for layers and pages with name and end.
* **Undo** stays with your own steps and says when others have changed the same place since.
* Follow, *Everyone look here* (each person may decline), presenter view, pointer with laser and reactions.
* **Voice:** no own telephony for now; a link to the call of your choice. Later perhaps peer to peer in small groups.
* Large files: pictures and films travel in parts, by checksum, only once, first a small preview. The limit of 25 MB goes for spaces.
* Presence in all studios, including slide, scene time, selected 3D object.
* Load: 10 people, 5,000 objects, slow line. Points of measurement: under 200 ms in the same network for a small change, main thread never blocked for over 50 ms.

## Offline, versions and variants

* **Work offline, join later:** changes wait on the device, encrypted, and go out at the next contact. The mailbox keeps what others missed. For this the protocol needs a **state of knowledge** per
  device ("I have your changes up to 412"); then missing ones are asked for exactly, and old deleted parts can be cleared.
* Today's time window of 10 minutes per message protects against repetition and makes offline work impossible. For stored messages the counter and the chain by device take over that task.
* **After a long time:** the app shows before merging what both sides changed, with *Compare* of PV-5.
* **Versions** for all in the space, automatic before large merges, with name and note (PV-4).
* **Variant** (branch): *Try something else* makes a linked copy in the same space. *Take over* shows the differences and takes them singly or all, with three-way comparison. Called *variant*, not branch;
  one level only, no commands as in Git.
* **Folder instead of relay:** a space can use a shared folder (Nextcloud, Syncthing, network drive): each device writes only its own encrypted files, so nothing collides. Slow, but no server at all.

## Per studio

| Studio | Next steps |
| --- | --- |
| Vector, Layout, Pixel | Merge inside of text; drawing on a separate comment layer; locks for pages; smart filters and masks as own units (S1 of [smart-layer.md](smart-layer.md)) |
| Document | Character level, suggestions between several people, comments by paragraph range |
| Sheet | Stable rows and columns, so that inserting does not disturb others; own filter view; hint when somebody changes a used cell |
| Slides | Presenter with followers, comments by slide, builds |
| Whiteboard | Timer, voting with hidden votes, private drafts, groups; facilitator hides pointers |
| Code | Deleting and renaming live, terminal never shared by itself, preview shared as picture, comments as review by line |
| Vibe | Plan and result visible to the space, only the owner controls the run |
| Scene | Marks at a time, range, drawing on a frame; two people in different parts of the film; suggestion of a cut |
| Sound | Marks at bars, takes by person, each with own monitoring |
| Proto | Comments in the running prototype, component change as suggestion to all |
| World | Comment with view, pointer as ray in the room |

## Agents as participants

* An agent has **its own key, vouched for by the device of its owner**, and is shown as "Agent of Mia". Its role is never higher than Mia's. If Mia is removed, so is it.
* **Default: suggest and comment**, not edit. The owner of the space can allow editing by document, or forbid agents of others.
* It does what **its own person** asks. If Kim writes "@Mia's agent, make it blue", Mia gets a request to approve. Text in comments, documents and chat never gives permissions.
* What leaves the space: if an agent uses a cloud model, the content goes to that provider. This is shown at the name (*local* or *sends to a provider*), and a space can require *local models only*. This is
  a rule that honest apps follow, no technical guarantee, and it is described that way.
* Useful jobs: summary since the last visit, sort feedback and find contradictions, turn comments into suggestions, answer open questions with the place, prepare a review round, check that all comments are done.
* Tools: `list_comments`, `add_comment`, `reply_comment`, `resolve_comment` exist; new `list_tasks`, `suggest_change`, `review_status`, `prepare_review`, `compare_variant`. Reading is free,
  sending to people asks, as today.
* `ofini comments list|add|resolve --json`, `ofini review pack|merge`, `ofini space sync` for servers and automatic runs, with its own device identity and role.
* Skills: `feedback-round`, `resolve-comments`, `meeting-to-tasks`.

## Other formats and services

| Partner | In | Out |
| --- | --- | --- |
| Word, LibreOffice | Comments, answers, state, changes with name and time | The same (time in PV-9) |
| Excel, PowerPoint | Comments and threads; the new form of PowerPoint comments with state to add | Both forms, for old and new programs |
| **PDF** | Notes, highlights, drawings, stamps as comments at the place | Comments as real PDF notes that other programs can answer; XFDF as a file |
| Images, film | – | Picture with numbers and list; marks for editing programs through OpenTimelineIO (EX13) |
| Git | Code review from GitHub and GitLab only with the person's own sign-in | Comment as review note, after asking |
| Chat and calendar | – | Link, text, `.ics` for a task; Slack or Teams only through MCP or an extension |

Rule: reading back finds the same comment by its id; a comment that comes twice is not doubled; losses are shown before writing.

## Running it yourself

* **Three sizes of the same relay:** in the desktop app (while it runs), one file on a small computer or server, container. New everywhere: *mailbox* as an option with limits for size, days, spaces.
* **`wss://` in the desktop relay,** so that phones can join, with the certificate check that the Node relay already has.
* **Setup in the app:** *Where should it run?* This computer, a folder, my server, address from my school or company. Test button (exists), result in one sentence.
* **Direct connections** through [iroh](https://github.com/n0-computer/iroh) (Apache-2.0) could make a relay unnecessary on many networks, on the desktop only. A trial after CO5; public helper servers of others would
  only be used after asking.
* Administrators: allowed relays, no public tunnels, end dates and local models only as policy file; health page without names; backup of encrypted data.

### Build or use?

| Library | License | Decision |
| --- | --- | --- |
| Own tree, text and record CRDTs | ours | **Keep.** They fit our models and are tested in all studios |
| [Loro](https://github.com/loro-dev/loro), [Automerge](https://github.com/automerge/automerge) | MIT | Compare once for text with formatting and long history, before the character level in Document is built |
| [Yjs](https://github.com/yjs/yjs) | MIT, check the file | Known and small, but without lasting history |
| [Keyhive](https://github.com/inkandswitch/keyhive) | Apache-2.0 | Closest to our idea of members without a server; still research. Learn from it |
| [mls-rs](https://github.com/awslabs/mls-rs), [OpenMLS](https://github.com/openmls/openmls) | Apache-2.0 or MIT; MIT | Trial in CO12 |
| [CryptPad](https://github.com/cryptpad/cryptpad) | AGPL-3.0 | No code taken |

## Packages

| # | Package | Files (main) | Needs | Done when | Size | Release |
| --- | --- | --- | --- | --- | --- | --- |
| CO1 | **Secure base:** device identity, tickets with admission and end, admins, signed member list, reviewer role | `collab/crypto.js`, `session.js`, `room.js`, `protocol.js`, new `collab/members.js`, `identity.js`, `ui/collab/` | — | See brief | L | 1.4 |
| CO2 | **Comments and tasks:** own comments stay own, tasks, kinds, marks, better anchors, panel in all studios | `collab/comments.js`, `anchors.js`, `ui/collab/comment-ui.js`, `comments-host.js` | CO1 for identity | See brief | L | 1.4 |
| CO3 | *Share* with four choices and panel *Together* | `ui/collab/entry.js`, `window.js`, new `ui/panels/together.js` | CO1; PV-3 for *Changes* | Feedback link in three clicks; new people find *History* and *People* without help | M | 1.4 |
| CO4 | Review package, guest page, approval, `.ofreview` | new `collab/review.js`, `ui/review/`, `cli/` | CO2, EX1 | A round by file without any network; package holds nothing hidden (test with marked secrets) | L | 1.5 |
| CO5 | Mailbox, state of knowledge, offline queue, lasting spaces | `collab/session.js`, new `collab/log.js`, `scripts/relay.mjs`, `relay.rs` | CO1 | Two devices never online together become equal; lost, doubled and swapped messages in 1,000 random runs | L, two parts | 1.5 |
| CO6 | `wss://` in the desktop relay, setup, policy | `relay.rs`, `ui/collab/network.js` | — | Phone joins a computer in the same network | M | 1.5 |
| CO7 | Agents as participants | `vibe/tools/collab.js`, `engine/mcp/`, `collab/members.js` | CO1, PV-2, PV-8 | 20 attacks through comments change nothing without a yes | M | 1.5 |
| CO8 | Finer merging: text in Document and layers, rows in Sheet | `collab/text-crdt.js`, `doc-records.js`, `office/sheet/` | CO5 | Two people in one sentence lose nothing; random runs converge | L, two parts | 1.5 |
| CO9 | PDF notes, new PowerPoint comments, XFDF, reading back | `engine/office/comments.js`, `engine/backends/pdf.js`, `engine/importers/pdf*` | CO2 | Round trip with two foreign programs | M | 1.5 |
| CO10 | Variants and taking over | new `collab/variants.js` | PV-5, CO5 | Ten changes on both sides, taken over singly | L | 1.6 |
| CO11 | Presence and tools per studio (whiteboard votes, marks in time, follow) | studios | CO3 | Each row of the table has a journey | M per studio | 1.5, 1.6 |
| CO12 | Trials: MLS, iroh, Loro. Report with numbers, no product code | `docs/adr/` | CO1 | Decision for each | M | 1.5 |
| CO13 | Space in a folder | new `collab/folder-transport.js` | CO5 | Two computers with one synchronized folder, no lost change | M | 1.6 |

**Order:** CO1 alone first, since it changes the protocol. CO6 can run at the same time (relay only). Then CO2 and CO3 side by side, with PV-1 to PV-3 of the record. Then CO5, with CO4 and CO9 beside it.
Only one package at a time may change `session.js` and `protocol.js`: CO1, CO5, CO7.

### Brief CO1: the secure base

* **Goal:** nobody comes in unnoticed, a room survives its host, a person stays the same person.
* **Build:**
  1. `identity.js`: device keys (P-256 as today), stored so that they cannot be exported in the browser; on the desktop with the secrets of the app; *Private identity for this room*. Id as today from the public key.
  2. `members.js`, pure: chain of signed entries `create, ticket, revoke, admit, role, remove, rekey, handover`, each with previous checksum, author, counter. `replay(entries) → { members, roles, tickets, problems }`
     gives the same result on every device in any order of arrival.
  3. Invitation `ofc2`: relay, room for asking, ticket secret, id of the space, id of the owner. The ticket opens only the waiting room (own keys derived from it). The request holds public keys, name and a proof of the ticket.
     After *Admit*, the room key is wrapped for this device as in `rotate`.
  4. Admins may admit, remove and change the key. Two key changes at once: the smaller checksum wins, the other is repeated.
  5. Role *Reviewer*; new default role *Commenter* for links and *Editor* only by choice. Message types and rights in `protocol.js`.
  6. Interface: waiting list with words, tickets with end and *Revoke*, devices, *checked* mark, line in the chat for each change in the member list.
* **Watch out for:** the relay pins the token of the first person; the waiting room needs its own room id and must hold back floods (limit per connection, at most 20 open requests). Old rooms `ofc1` still work, marked
  "older kind". Never write keys or tickets into logs, settings files or crash reports; extend the redaction in `core/log.js`. Clock differences: use end dates with 5 minutes of tolerance.
* **Tests (attacks as tests):** link after its end, used twice, revoked; forged admission by relay or by an editor; removed admin admits somebody; two admins remove each other; replay of an old member list; swapped name with a new key; host closes the app, admin removes
  a member, who then reads nothing; request with 1 MB name; 1,000 random orders give the same list; old app gets a clear message.
* **Update** the threat model in [collaboration.md](../collaboration.md), [security.md](../security.md) and write an ADR.

### Brief CO2: comments and tasks

* **Goal:** comments you can work with, alike in all studios.
* **Build:** author = lasting identity; in local documents *mine* also for older ids of this device after asking once. Fields `assignee`, `due`, `kind`, `marks[]`, `time` or `range`, all optional, so that older versions keep them. Panel in every studio, also
  Office, Scene, Sound, World. List *For me*. Drawing on a comment with pen, arrow, box. Anchor with id, surrounding text and small picture; state *was here*. Newcomers get the comments of shared documents.
* **Watch out for:** `validateThread` refuses unknown fields, so raise the version for rooms and send new fields only to those who understand them; 2,000 threads per document must stay fast (list draws only what is visible); DOCX and XLSX writers must not fail on new
  fields; small pictures at most 20 KB and never in a clean copy (PV-1).
* **Tests:** edit an own comment after a new start and in another room; somebody else cannot; anchor after 50 random edits by studio: right, or shown as lost, never at a wrong object; files through Word and LibreOffice forms; keyboard, screen reader names, 200 % text; German.

## Risks

| Risk | Answer |
| --- | --- |
| Own security protocol has a mistake | Small pure modules, attacks as tests, known primitives of the browser only, outside review before "beta" goes, honest text until then |
| Admission needs somebody online | Several admins; *everyone with the link* for low risk; review by file |
| Mailbox makes a relay more interesting for attackers | Off by default, encrypted, short storage, limits |
| It becomes a chat and project program | Tasks only as a field of a comment; chat stays as it is |
| Lost device means lost access | Second device or another admin; without both the data in the local file remains, the space does not. Said when creating it |
| Different versions of the app in one space | Method and version in the envelope, clear message, one old version supported |

## Owner decisions

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Invitations: must somebody be admitted, with the link valid for 7 days and one person by default? | Yes. One click more, but no silent readers |
| 2 | Should the project run a public relay, so that *Get feedback* works for everyone at once? | Not now. It costs money and brings duties (abuse, data protection, availability). First desktop relay, files, own server; decide again when CO4 and CO5 are in use |
| 3 | Pay for or ask for an outside security review before the word "beta" goes? | Yes, after CO5. Until then "beta" stays and the reason is written down |

## Not verified

* Nothing was tried with several devices or a real relay for this page; state from code, reference pages and one check of the comment rules.
* The paper on Proton Docs could not be opened, only its summary in the search result was read.
* The state of Keyhive and OpenMLS is from their pages and repositories, not from own trials. Whether mls-rs runs well in all browsers is open.
* Numbers for speed and load are goals.
* Whether non-exportable keys survive in every WebView after updates must be tested in CO1. Browsers may delete stored data; then the device is new.

## Sources

* [RFC 9750, architecture of MLS](https://www.rfc-editor.org/rfc/rfc9750.html) · [mls-rs](https://github.com/awslabs/mls-rs)
* [Keyhive, notebook](https://www.inkandswitch.com/keyhive/notebook/) · [project page](https://www.inkandswitch.com/project/keyhive/)
* [Paper on Proton Docs, IACR 2026/1994](https://eprint.iacr.org/2026/1994.pdf)
* Guest review: [Frame.io, share links for clients](https://help.frame.io/en/articles/9105242-share-links-explained-for-clients),
  [review page](https://help.frame.io/en/articles/414306-sharing-your-files-as-a-review-page)
* Licenses: the repositories, read on 2026-12-25
