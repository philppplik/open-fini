# Concept: Vibe Studio, from prompt to working app

Status: **concept / research**, not a commitment. Written on 2026-12-21 against `main` at `47d0955`. It answers: *what
does the Vibe Studio need so that a person can describe an app, watch it run, correct it by pointing at it, trust the
result and publish it, without a mandatory cloud?*

Companion documents:

* [code-studio-ide.md](code-studio-ide.md) is the other half: the editor, terminal, language servers, debugger and the
  shared foundation (folder workspaces, process host). Tasks named `C…` are defined there, tasks named `V…` here.
* [ADR 0037](../adr/0037-project-processes-and-trust.md) (proposed) records the one decision both plans rest on: who
  may start a project's programs, where, and with which limits.
* [studio-gap-analysis.md](studio-gap-analysis.md#vibe) lists VI-1 to VI-6 (MCP for every studio, generation providers,
  persisted plans …). They stay valid and are not repeated. Where this page deviates, it
  [says so](#where-this-plan-deviates-from-earlier-ones).

Ideas here are **clean-room** ([policy](../clean-room.md)): behavior described from public documentation, no copied UI,
names, prompts or assets.

## Contents

1. [Short version](#short-version) · 2. [What exists today](#what-exists-today) · 3. [What app builders do](#what-app-builders-do) ·
4. [The workflow](#the-workflow) · 5. [Where generated apps run](#where-generated-apps-run) ·
6. [Backend building blocks](#backend-building-blocks) · 7. [Secrets](#secrets) ·
8. [Several agents and background work](#several-agents-and-background-work) ·
9. [Permissions, sandbox and prompt injection](#permissions-sandbox-and-prompt-injection) ·
10. [Proto and Code interplay](#proto-and-code-interplay) · 11. [Capability table](#capability-table) ·
12. [Acceptance criteria](#acceptance-criteria) · 13. [Performance targets](#performance-targets) · 14. [Risks](#risks) ·
15. [Wave plan](#wave-plan) · 16. [Open questions](#open-questions) · 17. [Sources](#sources)

## Short version

1. **Fix undo for code first.** *Undo this run* and `restore_checkpoint` only look at the document history. Code files
   keep their history in the editor, so a run that edits only code records no undoable run
   ([evidence](#what-exists-today)). Every app builder treats "go back to before this message" as the safety net.
2. **Vibe can write apps but cannot run most of them.** The preview runs buildless pages. TypeScript, JSX, npm packages and
   server code do not run, and a folder that was opened is a copy in memory, so `npm run build` sees old files.
3. **Two places to run code, not one.** An **instant lane** (sandboxed frame, works in the PWA) for front-end apps, and a
   **project lane** (desktop, the person's own Node, Deno or Bun under a supervised, sandboxed process host) for
   everything else. No WebContainers: the license and the isolation headers both rule it out as a default.
4. **Local-first backend by default.** A generated app gets a small data module with SQLite behind it: in the browser, in
   a local server, or on a host the person picks. No account needed until they publish something that needs a server.
5. **Do not compete with coding agents, host them.** Beside Vibe's own agent, an Agent Client Protocol client lets
   people use the agent they already pay for, inside the same review, checkpoint and permission flow.
6. **The differentiator is the suite.** A design from Proto, images from Pixel, icons from Vector and a preview that maps
   back to source are things the app builders import; OpenFini has them in the same file.

## What exists today

Read from the code, not from the docs alone. "Not exercised" means the conclusion comes from reading.

| Area | What is there | Where |
| --- | --- | --- |
| Chats and runs | Up to 4 chats at once, 3 sub-agents per chat, 24 steps per request, 80 sub-agent steps and 400 000 sub-agent tokens per request | `app/src/vibe/hub.js`, `session.js`, `agents.js`, `store.js` (`DEFAULT_SETTINGS`) |
| Planning | `update_plan` (checklist), `plan_work` (task graph, at most 12 tasks, target locks, reviewer agent), `ask_user` | `vibe/tools/meta.js`, `tools/agents.js`, `vibe/orchestrator.js` |
| Website tools | create, read, write, edit, patch, search, outline, element and style edits, `check_problems` | `vibe/tools/web.js` |
| Looking at the result | `preview_query`, `preview_state`, `preview_interact` (click, type, submit …), `measure_element` through a probe in the sandboxed frame | `vibe/tools/web-view.js`, `ui/code/probe.js` |
| Review | Change sets with diffs, revert per file, per block and per layer, before/after slider; memory only | `ui/vibe/changes.js`, `change-recorder.js`, `diff-view.js` |
| Undo | Per run and per task from the tags of the **document** history; named checkpoints on the same history | `vibe/run-undo.js`, `vibe/tools/script.js` |
| Commands | `run_command`: one allow-listed program, no shell, approved per call, desktop only, off by default | `vibe/tools/terminal.js`, `vibe/terminal-policy.js`, `src-tauri/src/cmd.rs` |
| Models | Anthropic, OpenAI, OpenAI account, OpenRouter, Ollama local and cloud, OpenCode gateway, any compatible endpoint; fallback chains | `app/src/ai/providers/`, `ai/routing.js` |
| Skills, memory, knowledge | Skill files and packs, cross-chat memory, BM25 and vector search | `ai/skills*.js`, `ai/packs/`, `vibe/memory.js`, `ai/rag.js` |
| MCP | Client with OAuth; a server that exposes Proto designs only | `ai/mcp.js`, `ai/mcp-oauth.js`, `src-tauri/src/mcp_server.rs`, [mcp-server.md](../mcp-server.md) |
| Computer use | Windows and macOS, session grant, step approval | `vibe/tools/computer.js`, `src-tauri/src/computer.rs` |
| Rooms | Live editing and comments; `address-comments` skill | `app/src/collab/`, `vibe/tools/comments.js` |
| Git and publish | Git inside the document; Netlify, Vercel, GitHub Pages, WebDAV, FTP (static files) | `engine/git/`, `engine/publish/`, `vibe/tools/git.js`, `tools/publish.js` |

Findings that shape the plan:

* **Undo gap (not exercised).** `VibeSession` records a run only when `runSteps(d.history, runId)` is above zero
  (`session.js`, end of the run). `write_file` and `edit_file` go through `ws.editors.applyChanges`, whose undo lives in
  each file's CodeMirror state, or through `web.create`. Neither adds a document history entry. So a code-only run has no
  *Undo this run*; reverting works file by file from the diff drawer while the app stays open. The user guide says every
  run can be undone in one click. V0.1 starts with a failing test for this.
* **An opened folder is a copy.** `openAsWebsite` (`ui/open-folder.js`) reads the files into the document. Nothing writes
  them back: disk changes flow in (`ui/code/local-preview.js`), edits do not flow out. Commands therefore run against old
  files. Dot files, `node_modules`, `dist` and `build` are skipped on opening (`platform/folder-scan.js`), so `.env`,
  `.github` and `.vscode` are invisible too.
* **`cmd_kill` stops one process, not its children** (`cmd.rs` calls `Child::kill` only). `npm run dev` starts children,
  so *Stop* can leave a server running. The limit of 10 minutes per command also rules out dev servers.
* **Programs inherit the whole environment** ([security.md](../security.md#terminal-access-for-the-assistant) says so), and there is
  no operating-system sandbox. The page also tells Rust which folders are allowed.
* **The desktop policy blocks framing a local dev server**: `frame-src` is `https:` only (`tauri.conf.json`).
* **`check_problems` reports syntax**, missing files and the last 15 console lines. There are no types, no build, no
  tests and no failed network requests.

## What app builders do

Read on 2026-12-21 from the vendors' own documentation unless marked. These products change monthly.

| Product | Where code runs | Plan before code | Edit on the preview | Versions | Backend | Code in and out |
| --- | --- | --- | --- | --- | --- | --- |
| **Lovable** | Vendor-hosted; the docs do not describe the runtime | Plan mode: an editable document, kept in the project after approval [\[L1\]][L1] | Select one or more elements and describe the change; free inline text edits up to a daily limit [\[L2\]][L2] | Every change is a version; reverting restores code, **not** database data [\[L3\]][L3] | Built in: database, sign-in, storage, functions [\[L4\]][L4] | Two-way Git sync, ZIP and project import [\[L4\]][L4] |
| **Bolt.new** | In the browser on WebContainers; Safari gets a hosted preview and no terminal [\[B1\]][B1] [\[B2\]][B2] | Plan Mode [\[B3\]][B3] | Text and style edits in a toolbar, then save [\[B3\]][B3] | Version history plus GitHub [\[B4\]][B4] | Built-in database, sign-in, functions, secrets; JavaScript only [\[B2\]][B2] [\[B3\]][B3] | GitHub, export, Figma import [\[B3\]][B3] |
| **Replit** | Vendor-hosted workspace | Plan, then an approval step [\[R1\]][R1] | Visual editor and a design canvas [\[R1\]][R1] | Checkpoints include files, chat, environment and the development database; the database is rolled back only when chosen, production never [\[R2\]][R2] | Databases, storage, sign-in [\[R1\]][R1] | Git, import from other tools [\[R1\]][R1] |
| **v0** | One cloud virtual machine per chat with full Node.js, at most 24 hours [\[V1\]][V1] | — | Design Mode [\[V2\]][V2] | A branch per chat, one commit per change, publish through a pull request [\[V2\]][V2] | Connects databases and APIs [\[V2\]][V2] | Two-way GitHub sync, export [\[V2\]][V2] |
| **Base44** | Vendor-hosted, functions on Deno [\[S1\]][S1] | not confirmed | not confirmed | Checkpoints appear in its API index [\[S2\]][S2] | Built-in NoSQL data with row and field rules, sign-in, functions [\[S1\]][S1] | GitHub sync [\[S2\]][S2] |
| **Dyad** (open source) | On the person's computer | not checked | not checked | not checked | not checked | Local files. Apache-2.0, except `src/pro` under its own license [\[D1\]][D1] |

What they share, and what it means for OpenFini:

* **Plan → build → preview → point and fix → version → publish** is the common loop. OpenFini has the pieces for
  websites, not the loop.
* **They test their own work.** Lovable drives a real browser remotely, reads console and network errors and reports each
  step [\[L5\]][L5]. `preview_interact` is the same idea without a trigger: nothing makes the agent use it.
* **Parallel work means isolated copies.** Replit runs each background task in a copy and shows a log, tests and a
  preview before you apply it [\[R3\]][R3]. Codex uses Git worktrees [\[O1\]][O1].
* **The backend is the lock-in.** Code can be exported everywhere; data, sign-in and functions stay with the vendor in
  most cases. A local-first default is the clearest way to be different.
* **Generated backends leak.** CVE-2025-48757 describes missing row-level access rules in apps generated with Lovable up to
  2025-04-15 [\[X1\]][X1]. Access rules must come from the template and be tested, not be left to the model.

Agentic tools set the bar for control: VS Code has an integrated browser whose elements can be attached to a chat, and
agent pages use isolated, temporary storage [\[M1\]][M1]; Antigravity shows plans, walkthroughs and screenshots as
reviewable artifacts [\[G1\]][G1]; Claude Code rewinds code, conversation or both, and says plainly that files changed only
by shell commands are not covered [\[A1\]][A1]; OpenCode is open source (MIT) and runs in the terminal, on the desktop
and on the web [\[C1\]][C1].

*ArtCraft* is on the owner's list as an IDE. It calls itself "the IDE for artists": an AI image and video app, not a code
editor. What may be reused from it is settled in the
[gap analysis](studio-gap-analysis.md#artcraft-and-photocraft-what-openfini-may-reuse).

## The workflow

```mermaid
flowchart LR
  P[Prompt, Proto design or import] --> Q[Questions]
  Q --> L[Plan: editable, approved]
  L --> S[Scaffold from a template]
  S --> R[Run in a lane]
  R --> F{Feedback: types, build, console, network, tests}
  F -- errors --> B[Agent repairs, bounded]
  B --> R
  F -- clean --> V[Preview: point, edit, comment]
  V --> K[Checkpoint, diff, review]
  K --> R
  K --> D[Publish with checks]
```

1. **Plan.** A new composer mode, *Plan first*. The agent gets read-only tools plus `ask_user` and writes
   `.openfini/plan.md` in the project: goal, screens, data model, access rules, steps, acceptance criteria, what is out
   of scope. The person edits it as Markdown and approves. The tool gate enforces read-only, not the prompt. Approved steps feed
   `plan_work`, so the plan, the checklist and the reviewer share one list.
2. **Scaffold.** Always from a **template** in the repository, never from a blank page: pinned versions, a data module,
   access rules, a test and a `README`. The model changes a working app instead of inventing a tool chain. A template
   declares its lane, its commands and its checks in `.openfini/app.json`.
3. **Run.** The lane starts on the first successful scaffold. The preview shows it at the sizes the Code studio
   already has. Status is one line: *Installing · Starting · Running · Failed*, with the log one click away.
4. **Feedback loop.** After every write turn a **feedback collector** gathers one bounded report: type and syntax
   errors, build output, uncaught exceptions, console errors, failed requests (method, path, status, no bodies), failing
   tests, and blank-page detection. Entries are deduplicated by a fingerprint. The agent gets only what is new since
   its last turn. It repairs by itself for **at most 3 rounds**, and stops earlier when the same fingerprint returns twice.
   Then it says what fails and asks.
5. **Visual edit.** Point at the preview. Text, color, spacing and class changes are written straight to source with **no model
   call**, using the same minimal text edits as the style panel. Anything else becomes a prompt with the element, its
   source range and a cropped picture. Several edits can be collected and sent as one request.
   * Plain HTML: exact today (`data-of` ids and `engine/web/text-map.js`).
   * JSX and Vue: a development-only transform adds a source position (`file:line:column`) to each element. Elements
     from a loop or a component map to the one place in source; the UI then says how many elements will change.
   * Values that come from data or an expression are not edited directly; they become a prompt.
6. **Checkpoint, diff, review.** Before each run a checkpoint covers **project files, document history position, chat
   position and, if chosen, the local development database**. It is stored by content hash in app data and survives a restart.
   Restore offers *files*, *conversation* or *both*, first shows what would be lost and always creates a
   checkpoint of the current state. Review extends the diff drawer with accept or reject per block before a commit.
7. **Tests.** Templates ship with one. The agent adds a test per acceptance criterion where it can be checked, and a
   browser walk through the main flow (`preview_interact` steps saved as a file, replayable without a model).
8. **Publish.** Existing targets for static apps. Apps with a server need a target that runs one
   ([below](#publishing-an-app-with-a-server)). Checks run first; see [secrets](#secrets) and the access-rule test.

**What the person sees.** The chat stays left and the canvas stays the main area, now showing the running app. A
strip above it holds lane status, screen size, *Point*, *Checks* (a count) and *Publish*. Plan, changes and log are tabs in
the existing Activity and Canvas panels, so docking and workspaces need no new concept. *Open in Code* shows the same project
with the same running preview.

**Vibe a whole app inside OpenFini.** This is the acceptance test, not a slogan: a fixed set of five briefs (a club
member list with sign-in, an invoice generator, a booking calendar, a quiz game, a dashboard on a CSV file) is built from
the prompt alone and scored on every release (V0.4). The club app is the reference app in the docs.

## Where generated apps run

| Lane | Runs | Desktop | PWA | Isolation | Good for |
| --- | --- | --- | --- | --- | --- |
| **A. Instant** | Sandboxed frame as today, plus a TypeScript/JSX transform in a worker and packages from the allowed CDNs through the import map | yes | yes | Opaque origin, no same-origin access, bridge messages validated | Front-end apps, games, dashboards, prototypes |
| **B. Project** | The person's own Node, Deno or Bun: install, dev server, build, tests | yes | no | Process host with an OS sandbox, separate origin for the preview | Full-stack apps, real npm projects, existing repositories |
| **C. Remote** (later) | A dev container or SSH host the person controls | yes | view only | The container or host | Heavy or untrusted projects; C4.3 in the Code plan |

**Why no WebContainers.** They are the best-known way to run Node.js in a tab, and Bolt is built on them. They do not fit:

* StackBlitz requires a license for production use in a for-profit setting [\[W1\]][W1]; its acceptable use policy of 2026-09-22
  forbids the API in a production or commercial setting without a plan that includes it [\[W2\]][W2]. The npm package
  `@webcontainer/api` is MIT, but the runtime it loads is not covered by that. OpenFini is MIT, so everyone may use and
  resell it commercially. A core feature with an extra license would break that promise.
* They need a cross-origin isolated page [\[W3\]][W3]. OpenFini deliberately is not isolated
  ([optimization concept](optimization-native-engines.md#engine-architecture-one-rust-core-two-targets)).
* Only desktop Chromium is fully supported [\[W4\]][W4]; macOS and Linux desktop builds use WebKit.

Alternatives checked: **Nodebox** uses a license limited to internal, non-commercial or personal use, so no. **Wasmer's SDK** is
a "modified MIT" with a branding duty for large users, so no as a bundled part. **almostnode** is MIT and close to
the need, but calls itself experimental; worth a spike, not a foundation. **Sandpack** is Apache-2.0, with no push to its
repository since 2025-04-24. **bolt.diy** is MIT but relies on WebContainers.

**Instant lane details.** `esbuild-wasm` (MIT, 0.28.2, 14.5 MB unpacked) transforms and bundles in a worker. It is
an on-demand download with a hash check, cached after first use, never part of the start-up. Its compressed size and first-run
time must be measured in V1.1; a smaller transform-only parser is the fallback. Frames keep their opaque origin, so
they have no IndexedDB or OPFS. Storage goes through the [data module](#backend-building-blocks).

**Project lane details.**

* The [process host](code-studio-ide.md#process-host-and-terminal) starts the declared dev command, tracks the whole process
  tree and finds the port from the output or the declared value.
* The preview does not load the dev server directly. A **loopback proxy** in Rust (an extension of
  `src-tauri/src/preview_server.rs`) gives each project its own random port and token, checks the `Host` header, forwards
  WebSockets for hot reload and injects the inspector bridge into HTML. The policy then needs `frame-src http://127.0.0.1:*`.
* The proxied frame has a real origin, so the app's own storage works. It must never reach OpenFini's native
  commands. Tauri documents that **on Linux and Android it cannot tell requests of an embedded frame from those of the
  window** [\[T1\]][T1]. So on Linux the project preview opens in the system browser until a test proves that a framed page cannot
  call any command.
* A missing runtime is explained with a link, never installed silently.

**PWA honesty.** A web page cannot start programs or open ports. The PWA offers lane A, editing, planning, review, Git and
publishing. For lane B projects it says "needs the desktop app". Reaching a local server from a hosted page also triggers
the browser's local network permission (Chrome 142 and later) [\[H1\]][H1], so pairing the PWA with a local helper is not planned.

## Backend building blocks

Principles: works offline on one machine; the data is a file the person owns; no OpenFini account; the same app code
runs in every lane; moving to a hosted service is a change of adapter, not a rewrite.

| Block | Local default | When published | Notes |
| --- | --- | --- | --- |
| **Data** | SQLite. Lane A: official SQLite Wasm in a host worker with the `opfs-sahpool` storage, which needs no isolation headers [\[Q1\]][Q1]. Lane B: `node:sqlite`, a release candidate in Node 26 [\[N1\]][N1], or the equivalent of Deno or Bun | Static app: the same database in the visitor's browser (one device). Server app: SQLite on the server, or PostgreSQL | A generated `data.js` with plain functions, no OpenFini import. In lane A preview it talks to the host through the bridge; in an export it uses the browser storage itself |
| **PostgreSQL option** | PGlite (Apache-2.0), one connection only [\[Q2\]][Q2] | Any PostgreSQL | For apps that will move to a hosted PostgreSQL; 27 MB unpacked, so optional |
| **Access rules** | A `rules` file per table: who may read, create, change, delete. Enforced in the server module, **deny by default** | the same file | A generated test tries every table as a stranger and as another user |
| **Sign-in** | Lane B template: email and password with the platform's `scrypt`, sessions in the database, cookies `HttpOnly` and `SameSite` | the same code; external providers as options | Lane A can only *simulate* users. The UI says "preview users", never "secure" |
| **Files** | Project folder or OPFS | Server folder or S3-compatible storage | Size and type limits in the template |
| **Functions** | Plain request handlers on the web-standard `Request`/`Response` | Runs on Node, Deno, Bun and most hosts | Avoids a vendor's function format |
| **Email, payments, AI** | A fake that writes to a local outbox | Provider adapter with the person's key | Never real calls in the preview by default |
| **All-in-one server** | Optional template for PocketBase (one file, MIT) | Self-hosted | Its GitHub repository is archived and points to a new home; re-check before using |

Existing Supabase or other projects work as normal code with the person's keys; OpenFini does not manage them.

### Publishing an app with a server

Static targets cannot run server code. In order: (1) **export a runnable folder** with a `Dockerfile`, a start command and an
example environment file; (2) Vercel and Netlify function layouts through the existing connections; (3) copy and
restart over SSH, once SFTP exists. The check list adds: no secret in client files, rules test passed, sign-in not
simulated, database location named, backup note shown.

## Secrets

* Values live in the operating system's key store on the desktop (`keyring` crate, MIT OR Apache-2.0) and in the existing
  vault in the PWA (`ai/vault.js`, `ui/code/secrets.js`). The project holds **names only**, in `.openfini/app.json` and
  `.env.example`.
* The model sees names and whether a value is set. No tool returns a value. The feedback collector, terminal
  output given to the model and the AI log are filtered for known values and common key shapes.
* A key pasted into the chat is caught **before** sending, with the offer to store it. Lovable has a similar flow [\[L6\]][L6].
* The process host passes secrets only to the project's own dev and start commands. Install steps, builds and agent
  commands do not get them.
* Browser-visible names (for example `VITE_…`) are refused as secrets, and the pre-publish check scans the output for every
  stored value.
* `.env` files on disk stay the person's. A folder workspace shows them, masks values, and denies them to the agent by
  default.

## Several agents and background work

* **In one project, today's model stays:** the write lock and target locks serialize edits (ADR 0008, ADR 0022).
* **Background tasks get their own copy** (V3.1). In a folder workspace with Git: a worktree in app data on a new
  branch, its own process group, port and database copy. In an embedded project: a copy of the file map. The main
  project never changes until *Apply*.
* **Apply is a review:** summary, tests, preview, diff; then a three-way merge with the existing merge code. Conflicts go
  to the merge editor (C3.3). OpenFini does not resolve them silently with a model.
* **Limits:** 4 running chats as today, 2 background tasks with a process group by default, a step and token budget per
  task, visible before start. A task that waits for an approval shows up in the chat list as today.
* **After a restart** a task is *interrupted* and can be resumed from its last checkpoint. Nothing runs while the app is closed;
  scheduled work needs a separate decision.
* **External agents** (V3.4). OpenFini becomes an **Agent Client Protocol** client: the agent runs as a local process and talks JSON-RPC over
  stdio [\[P1\]][P1]. Claude (through an adapter), Codex (adapter), Gemini CLI and OpenCode are on the project's list of
  agents [\[P2\]][P2]. File edits go through OpenFini's change sets; permission requests use the same card. The agent
  keeps its own sign-in, and OpenFini never reads its credentials. This replaces the experimental `opencode serve` adapter once it
  works, because that one cannot use OpenFini's tools.

## Permissions, sandbox and prompt injection

### Permission model

Approval says *whether* something may happen. The sandbox limits *what it can reach* if it does. Both are needed;
Codex documents the same separation [\[O2\]][O2].

| Level | Edits in the project | Declared project commands | Other commands | Network of commands | Publish, push, secrets, outside the project |
| --- | --- | --- | --- | --- | --- |
| **Plan** | no | no | no | no | no |
| **Careful** | ask | ask | ask | ask per host | ask |
| **Balanced** (default) | yes | yes after *Trust this project*, in the sandbox | ask | registries of the detected package manager, else ask | ask |
| **Auto** | yes | yes, in the sandbox | yes **only if** the OS sandbox is active, else ask | allow list | ask |

*Declared commands* are the ones the person approved from the project's task list (C1.4), stored with a **hash of the
command and its definition**. If the agent changes `package.json` scripts, `.vscode/tasks.json`, `.openfini/app.json` or a
lock file, the approval lapses.

### Sandbox

| System | Mechanism | Status |
| --- | --- | --- |
| Linux | `bubblewrap` if installed (LGPL-2.1, run as a separate program, not linked); Landlock (`landlock` crate, MIT OR Apache-2.0) for files otherwise | Feasible; Ubuntu may need an AppArmor profile [\[O2\]][O2] |
| macOS | `sandbox-exec` with a generated profile, as Codex and Anthropic's runtime do | Works today |
| Windows | Restricted token, a separate local user, access lists and firewall rules. One administrator prompt. OpenAI describes why AppContainer and Windows Sandbox did not fit [\[O3\]][O3] | Hard. Ship **without** a sandbox first, say so, and keep *ask* for every undeclared command |

Default profile: write only in the project, its cache and a temporary folder; reading credentials folders, browser
profiles and OpenFini's own data denied; no network except through a local proxy with an allow list; `.git/hooks`,
`.git/config` and workspace settings read-only for agent commands. Anthropic's `sandbox-runtime` (Apache-2.0, a beta
preview, Windows in alpha [\[A2\]][A2]) is a good reference and possible dependency, but it needs Node.js. V2.2 decides between
it and a small Rust launcher after a spike. Anthropic itself states that such a sandbox **is not a security boundary** against someone who
controls the commands [\[A3\]][A3]; OpenFini's texts must say the same.

### Prompt-injection risks

Research published in December 2025 reported more than 30 flaws in AI editors. The pattern: injected text makes the agent
use a *legitimate* editor feature, such as writing a settings file that later runs a program, or a JSON file whose
remote schema leaks data on load [\[X2\]][X2].

| Path in | What could happen | Defense |
| --- | --- | --- |
| README, issues, dependencies, web pages, console output of the app | Instructions to the agent | Mark as untrusted data (exists for web); after untrusted text entered a turn, *Auto* drops to *Balanced* for network, publish and undeclared commands |
| The preview page itself | Fake messages to the host, text aimed at the agent | Validated bridge (exists); console text is data; preview has no access to tools |
| Agent-written settings, tasks, hooks | Code runs later without approval | Command hash; settings that start programs are ignored until trusted; hooks read-only |
| Package install scripts | Code of strangers runs | Install scripts off by default, listed for approval; new package names shown with age and source |
| Remote schemas, images, links in Markdown | Data leaks by loading | No automatic loading of remote schemas; the editor asks |
| Skills, rules files, MCP servers from a repository | Extra instructions or tools | Listed and off until the project is trusted; origin shown |
| Generated app | Leaks its users' data | Rules file deny by default, stranger test, secret scan |

No model is immune. The honest claim is "limited damage and visible actions".

## Proto and Code interplay

* **From design to app.** *Build this design* on a Proto page starts a plan with the frames as screens and prototype
  links as routes. Code comes from the existing generators (`html`, `react`, `react-tailwind`, `tailwind`), tokens through the live
  link ([code-studio.md](../code-studio.md#linked-proto-designs)). The model writes behavior and data, not pixels.
* **Guarded regions stay.** Generated layers keep their markers. The agent may not write inside them; it edits the
  design or puts logic outside. `write_file` must reject a change that breaks a marker.
* **From app to design.** *Send screen to Proto* uses the existing HTML import on the rendered page, as a new page. It
  is a snapshot, not a live link; two-way editing of arbitrary React code is not promised.
* **Assets.** Images and icons keep their link to Pixel and Vector (`ui/code/asset-edit.js`).
* **Code studio.** Vibe shows and steers, Code edits and debugs. Both use **one** project object, one process
  group, one problem list and one Git state. Nothing in this plan adds a second editor to Vibe.

## Capability table

Size: **S** up to about 300 changed lines, **M** up to about 1 000, **L** more, still one pull request. Priority: P1 needed for
the first useful version, P2 next, P3 later.

| Area | Status | What | Why | How | Priority | Size | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Undo for code runs | Missing | One undo for all files of a run | Safety net; docs promise it | File snapshots per run, not editor history | P1 | M | V0.1 |
| Checkpoints | Improve | Files, chat, database; durable | Survive a restart | Content-addressed store in app data | P1 | M | V0.1 |
| Plan mode | Improve | Editable, approved, enforced read-only | Fewer wrong builds | `.openfini/plan.md` + tool gate + `plan_work` | P1 | M | V0.2 |
| Error loop | Improve | Automatic, bounded, deduplicated | Core of the loop | Feedback collector | P1 | M | V0.3 |
| Quality measure | Missing | Five scored briefs | Know if a change helps | Eval runner with recorded and live models | P1 | M | V0.4 |
| TypeScript/JSX preview | Missing | Instant lane | Models write React by default | `esbuild-wasm` in a worker | P1 | L | V1.1 |
| Local data | Missing | SQLite data module | Apps need state | Bridge worker, export adapter | P1 | L | V1.2 |
| Visual edit | Improve | JSX mapping, edit collection | Point instead of describe | Source positions in development builds | P1 | L | V1.3 |
| Review | Improve | Accept or reject per block, comments to the agent | Trust | Extend change sets | P2 | M | V1.4 |
| Dev servers | Missing | Project lane | Real apps | Process host + proxy | P1 | L | V2.1 |
| Sandbox | Missing | OS limits for commands | Approval is not enough | Per system, see above | P1 | L | V2.2 |
| Secrets | Improve | Project secrets, filter, scan | Keys leak through chats and bundles | Key store, names only | P1 | M | V2.3 |
| Full-stack template | Missing | Server, rules, sign-in | Safe default | Template + stranger test | P1 | L | V2.4 |
| Background tasks | Missing | Isolated copies | Work on several things | Worktrees | P2 | L | V3.1 |
| App tests | Missing | Saved flows, unit tests | Regressions | Replayable steps + test explorer | P2 | M | V3.2 |
| Publish server apps | Missing | Runnable export, functions | Finish the job | New target kinds | P2 | L | V3.3 |
| External agents | Improve | ACP client | Use what people pay for | stdio JSON-RPC | P2 | L | V3.4 |
| Project import | Improve | Detect stack and commands | Continue existing work | Detector over manifest files | P2 | M | V4.1 |
| Design to app | Improve | *Build this design* | Suite advantage | Proto generators + plan | P2 | M | V4.2 |
| Security review | Missing | Checks before publishing | Leaks | Rule-based first, model second | P2 | M | V4.3 |
| Triggers | Missing | Run on a schedule or event | Seen in Codex and VS Code | Only while the app runs | P3 | M | V4.4 |
| MCP for all studios, generated media | Planned | — | — | VI-1, VI-2 | — | — | gap analysis |

## Acceptance criteria

1. A run that creates two files, edits three and deletes one is undone by **one click**, before and after a restart. Edits the person made
   later in another file are kept; a conflict in the same file is shown, not overwritten.
2. In plan mode no write tool can run, even when the model calls one directly or through `call_tool`, `run_plan` or
   `run_script`.
3. From the club brief, on a desktop with Node.js: plan, app, sign-in, data that survives a restart, passing tests. No
   account besides the model provider.
4. With no network and a local model, the instant lane previews a React template whose packages were cached or
   vendored.
5. A build error reaches the agent without the person copying it. After three failed rounds the agent stops.
6. Clicking a heading in a JSX app and typing changes the right source file with a minimal diff and no model call.
7. *Stop* leaves no child process and no open port on Windows, macOS and Linux.
8. A stored secret never appears in a request to a model, in the AI log, in the exported app or in a diagnostic report (test with
   canary values).
9. A stranger cannot read another user's row in any template; the test fails when a rule is removed.
10. A repository with malicious instructions, tasks and settings runs nothing before *Trust this project*, and changing an
    approved script asks again.
11. The PWA never offers an action it cannot do.

## Performance targets

On the reference laptop of [the optimization concept](optimization-native-engines.md#measurement-harness-and-budgets). None is measured yet;
each task records its numbers.

| Scenario | Target |
| --- | --- |
| Template to first instant-lane preview, transform cached | ≤ 2 s |
| First download and start of the transform on 50 Mbit/s | ≤ 8 s, with progress |
| Edit to updated instant preview (React app, 50 modules) | ≤ 300 ms |
| Extra delay of the proxy per request; hot-reload message | ≤ 5 ms; ≤ 10 ms (95th percentile) |
| Visual text or style edit, input to source written | ≤ 50 ms |
| Checkpoint of 1 000 text files (20 MB), 20 changed | ≤ 150 ms, main thread blocked ≤ 16 ms |
| Restore the same | ≤ 500 ms |
| Feedback report to the model | ≤ 2 000 tokens, ready ≤ 500 ms after the last event |
| Stop a process tree | ≤ 2 s |
| Added start-up JavaScript for all of this | ≤ 2 KiB gzip |

Quality targets for the five briefs: at least 4 of 5 pass all checks with the reference hosted model, at least 2 of 5 with a named
local model. Both are guesses until V0.4 gives a baseline.

## Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Generated code harms the computer | Data loss, theft | Trust step, sandbox, declared commands, filtered environment |
| No good sandbox on Windows | Weakest protection on the largest platform | Honest text, *ask* by default, container lane, V2.2 spike before promising *Auto* |
| People take simulated sign-in for real | Leaks | Label in the UI, publish check blocks it |
| Scope: becoming a hosting company | Cost, liability | No OpenFini cloud; export and existing hosts |
| Template upkeep | Outdated packages | Few templates (4), pinned, tested in CI, updated by bot |
| Model cost of the loop | Surprise bills | Round limit, budget per task, usage shown before and after |
| Local models are too weak for whole apps | Disappointment | Smaller steps, templates, a measured recommendation |
| `esbuild-wasm` too large or slow on WebKit | Poor PWA experience | Measure first; transform-only fallback |
| Protocols (ACP, MCP) move | Rework | Thin adapters, version check, fixtures |
| Checkpoints fill the disk | Annoyance | 500 MB cap per project, oldest unpinned first, shown in settings |

## Wave plan

Every task is **one pull request** with tests and docs, at most 4 in parallel. `C…` tasks are in
[code-studio-ide.md](code-studio-ide.md#wave-plan). V0 needs nothing from the Code plan and can start at once.

| Task | Content | Depends on | First files |
| --- | --- | --- | --- |
| **Wave V0** | *The loop is safe and measurable* | | |
| V0.1 | Failing test for code undo; checkpoint store (files, chat position); undo and restore for code runs | — | new `app/src/vibe/checkpoints.js`, `vibe/session.js`, `ui/vibe/change-recorder.js`, `tests/vibe/` |
| V0.2 | Plan mode: tool gate, plan file, approval card, hand-over to `plan_work` | — | new `vibe/plan.js`, `vibe/tools/index.js`, `vibe/orchestrator.js`, `ui/vibe/chat.js` |
| V0.3 | Feedback collector, fingerprints, repair limit (existing preview only) | — | new `vibe/feedback.js`, `ui/code/bridge.js`, `ui/code/preview.js`, `vibe/tools/web.js` |
| V0.4 | Five briefs, checks, runner, recorded baseline | — | new `tests/vibe/evals/`, new `scripts/vibe-evals.mjs`, `ai/providers/mock.js` |
| **Wave V1** | *Apps in every browser* | | |
| V1.1 | Instant lane: transform pack, React and Vue templates, import map | V0.3 | new `engine/web/transform.js`, `engine/web/preview.js`, `engine/web/tpl/`, `scripts/vendor.mjs` |
| V1.2 | Data module: SQLite worker, bridge, export adapter, table viewer | V0.1 | new `engine/web/data/`, `ui/code/bridge.js`, `engine/web/site.js` |
| V1.3 | Visual edits: collection, JSX positions, direct text and class edits | V1.1 | new `engine/web/source-map-ids.js`, `ui/code/sync.js`, `ui/vibe/panel-canvas.js` |
| V1.4 | Review: accept or reject per block, comment to agent, commit | V0.1 | `ui/vibe/changes.js`, `ui/vibe/diff-view.js`, `vibe/tools/git.js` |
| **Wave V2** | *Real projects on the desktop* | | |
| V2.1 | Project lane: detection, dev server, loopback proxy with bridge, frame isolation test per system | C0.2, C0.3, C1.1, C1.4 | new `src-tauri/src/dev_proxy.rs`, `preview_server.rs`, `tauri.conf.json`, `ui/code/preview.js` |
| V2.2 | Sandbox: spike and launcher for macOS and Linux, Windows report | C0.3 | new `src-tauri/src/sandbox.rs`, `vibe/terminal-policy.js`, `docs/security.md` |
| V2.3 | Project secrets, model filter, paste check, output scan | C0.3 | new `src-tauri/src/secrets.rs`, `ui/code/secrets.js`, `engine/publish/preflight.js` |
| V2.4 | Full-stack template with rules, sign-in, stranger test | V1.2; joins V2.1 for the live check | `engine/web/tpl/`, `tests/web/templates.test.js` |
| **Wave V3** | *Parallel and finished* | | |
| V3.1 | Background tasks in worktrees, apply as review | V0.1, V1.4, V2.1, C3.2 | new `vibe/background.js`, `vibe/hub.js`, `ui/vibe/chat-list.js` |
| V3.2 | Saved browser flows and generated tests | V0.3, C2.4 | `vibe/tools/web-view.js`, `ui/code/probe.js`, new `engine/web/flows.js` |
| V3.3 | Publish apps with a server: runnable export, functions | V2.3, V2.4 | `engine/publish/targets.js`, `ui/code/publish-service.js` |
| V3.4 | Agent Client Protocol client | C0.3, V1.4 | new `app/src/ai/providers/acp.js`, `ui/vibe/panel-models.js` |
| **Wave V4** | *Suite advantage* | | |
| V4.1 | Import: detect stack, commands and problems of an existing project | V2.1 | new `engine/web/detect.js`, `ui/open-folder.js` |
| V4.2 | *Build this design*, marker protection, *Send screen to Proto* | V0.2, V1.1 | `app/src/proto/code-link.js`, `vibe/tools/proto.js`, `engine/proto/regions.js` |
| V4.3 | Security review before publishing | V2.3, V3.3 | `engine/publish/preflight.js`, new skill in `app/src/ai/packs/` |
| V4.4 | Triggers while the app runs | V3.1, owner decision | `vibe/hub.js`, `ui/vibe/settings-ai.js` |

V1.2 and V1.1 both touch the preview pipeline; the bridge message names are agreed in the first of the two. **Suggested order
with the Code plan:** V0 beside C0, then V1 beside C1, V2 after C1, V3 beside C3. Keep the total at 4 open tasks across both plans.

### Status

*2026-12-23, [ADR 0041](../adr/0041-vibe-app-builder.md), user guide: [Building apps](../vibe-studio.md#building-apps).* The first slice follows
the way of a person (prompt, plan, build, run, repair, data), so it takes parts of later waves and leaves parts of V0 open.

| Task | Done | Open |
| --- | --- | --- |
| V0.1 | Undo for code runs (came with an earlier change) | Checkpoints that survive a restart, chat position |
| V0.2 | Gate, editable card, `.openfini/plan.md` | Hand-over of large plans to `plan_work` |
| V0.3 | Collector, fingerprints, limits for rounds, tokens and repeats; also the output of the dev server | — |
| V0.4 | — | Five briefs with scores |
| V1.2 | SQLite worker, preview bridge, export adapter | Table viewer, live data in rooms |
| V2.1 | Install, start, stop, output; opens in the browser | Preview inside OpenFini through the proxy |
| V2.4 | Template with React, Vite, a Node server and SQLite | Sign-in, stranger test |
| V3.4 | The seam `vibe/agent-driver.js` | The protocol client |

### Where this plan deviates from earlier ones

* The gap analysis puts the terminal (R12.2) in wave G4 (1.6). The process host has to come first, right after World,
  because Vibe's project lane, tasks, tests, the debugger and external agents need it.
* VI-4 (persisted change sets, P3) becomes P1 as part of V0.1.
* [vibe-studio.md](../vibe-studio.md) says the assistant "only touches OpenFini documents". With folder workspaces it
  also changes files in trusted folders. The text must change together with the feature.

## Open questions

1. **Model for testing.** Which hosted and which local model are the reference for the five briefs, and who pays for the runs?
2. **Which stack is the default** for full-stack apps: React with Vite and a small Node server (recommended: models know it
   best), or plain web components in line with OpenFini's own style?
3. **Windows without a sandbox:** is the project lane allowed to ship there with the trust step only (recommended, with *Auto*
   disabled for commands), or does it wait for V2.2?
4. **External agents:** is ACP wanted in the core, or as an extension?
5. **Download on demand:** may the transform come from OpenFini's own release files, as R11.1 plans for engine packs, or from the CDN that the
   policy already allows?
6. **Timing:** may waves V0 and C0 start before World 1.4.x is finished? They touch different files.

## Sources

Read on 2026-12-21 unless noted. Licenses were read through the GitHub API, npm and crates.io on the same day and must be checked again at the
pinned version.

* Lovable: [plan mode][L1], [editing from the preview][L2], [version history][L3], [documentation index][L4],
  [browser testing][L5], [secrets][L6]
* Bolt: [FAQ][B1], [supported technologies][B2], [documentation index][B3], [version history and GitHub][B4]
* Replit: [documentation index][R1], [checkpoints][R2], [task system][R3]
* v0: [sandbox][V1], [FAQ][V2]
* Base44: [backend features][S1], [documentation index][S2]
* Dyad: [repository and license][D1]
* WebContainers: [commercial use][W1], [StackBlitz acceptable use policy, 2026-09-22][W2], [headers][W3], [browser support][W4]
* Other runtimes: [Nodebox](https://github.com/Sandpack/nodebox-runtime), [Wasmer SDK](https://github.com/wasmerio/wasmer-sdk),
  [almostnode](https://github.com/macaly/almostnode), [Sandpack](https://github.com/codesandbox/sandpack),
  [bolt.diy](https://github.com/stackblitz-labs/bolt.diy), [esbuild](https://github.com/evanw/esbuild)
* OpenAI: [Codex worktrees][O1], [sandboxing][O2], [building the Windows sandbox][O3]
* Anthropic: [checkpointing][A1], [sandbox-runtime][A2], [Bash sandboxing][A3]
* Google Antigravity: [documentation index][G1] · OpenCode: [documentation][C1], [repository](https://github.com/anomalyco/opencode)
* VS Code: [integrated browser][M1] · Tauri: [capabilities][T1] · Chrome: [local network access][H1]
* Agent Client Protocol: [introduction][P1], [agents][P2], [repository (Apache-2.0)](https://github.com/agentclientprotocol/agent-client-protocol)
* Data: [SQLite Wasm persistence][Q1], [PGlite][Q2], [`node:sqlite`][N1], [PocketBase](https://github.com/pocketbase/pocketbase)
* Security: [CVE-2025-48757][X1] (read through search summaries; the page itself did not load),
  [The Hacker News on flaws in AI editors, December 2025][X2] (secondary source, read through a search summary)

[L1]: https://docs.lovable.dev/features/plan-mode
[L2]: https://docs.lovable.dev/features/preview-toolbar
[L3]: https://docs.lovable.dev/features/projects/history
[L4]: https://docs.lovable.dev/_llms/documentation.txt
[L5]: https://docs.lovable.dev/features/browser-testing
[L6]: https://docs.lovable.dev/features/secrets
[B1]: https://support.bolt.new/concepts/faq
[B2]: https://support.bolt.new/reference/supported-technologies
[B3]: https://support.bolt.new/llms.txt
[B4]: https://support.bolt.new/reference/version-history-github
[R1]: https://docs.replit.com/llms.txt
[R2]: https://docs.replit.com/core-concepts/agent/checkpoints-and-rollbacks
[R3]: https://docs.replit.com/core-concepts/agent/task-system
[V1]: https://api2.v0.dev/docs/sandbox
[V2]: https://v0.app/docs/faqs
[S1]: https://docs.base44.com/developers/backend/overview/features
[S2]: https://docs.base44.com/llms.txt
[D1]: https://github.com/dyad-sh/dyad
[W1]: https://webcontainers.io/enterprise
[W2]: https://stackblitz.com/acceptable-use-policy
[W3]: https://webcontainers.io/guides/configuring-headers
[W4]: https://webcontainers.io/guides/browser-support
[O1]: https://learn.chatgpt.com/docs/environments/git-worktrees.md
[O2]: https://learn.chatgpt.com/docs/sandboxing.md
[O3]: https://openai.com/index/building-codex-windows-sandbox/
[A1]: https://code.claude.com/docs/en/checkpointing
[A2]: https://github.com/anthropic-experimental/sandbox-runtime
[A3]: https://code.claude.com/docs/en/sandboxing
[G1]: https://antigravity.google/docs/llms.txt
[C1]: https://opencode.ai/docs/
[M1]: https://code.visualstudio.com/docs/debugtest/integrated-browser
[T1]: https://v2.tauri.app/security/capabilities/
[H1]: https://developer.chrome.com/blog/local-network-access
[P1]: https://agentclientprotocol.com/overview/introduction
[P2]: https://agentclientprotocol.com/get-started/agents
[Q1]: https://sqlite.org/wasm/doc/trunk/persistence.md
[Q2]: https://pglite.dev/docs/
[N1]: https://nodejs.org/api/sqlite.html
[X1]: https://nvd.nist.gov/vuln/detail/CVE-2025-48757
[X2]: https://thehackernews.com/2025/12/researchers-uncover-30-flaws-in-ai.html
