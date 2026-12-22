# Concept: the Code Studio as an IDE

Status: **concept / research**, not a commitment. Written on 2026-12-21 against `main` at `47d0955`. It answers: *does
OpenFini need a separate IDE studio, and what is missing before a developer can work in it all day?*

Companion documents:

* [vibe-studio-next.md](vibe-studio-next.md) is the other half: prompt-to-app, run lanes, sandbox, secrets. Tasks named
  `V…` are defined there, tasks named `C…` here.
* [ADR 0037](../adr/0037-project-processes-and-trust.md) (proposed): folder workspaces, trust and one process host.
* [roadmap-next-major.md](roadmap-next-major.md) (R12) and [studio-gap-analysis.md](studio-gap-analysis.md#code)
  (CO-1 to CO-6). [Deviations](#where-this-plan-deviates-from-earlier-ones) are listed.

Ideas are **clean-room** ([policy](../clean-room.md)): documented behavior, no copied UI, names or assets.

## Contents

1. [The answer](#the-answer-no-separate-ide-studio) · 2. [What exists today](#what-exists-today) ·
3. [What the big IDEs do](#what-the-big-ides-do) · 4. [Architecture](#architecture) · 5. [Area by area](#area-by-area) ·
6. [Rust, WebAssembly or JavaScript](#rust-webassembly-or-javascript) · 7. [Desktop and PWA](#desktop-and-pwa) ·
8. [Licenses](#licenses) · 9. [Capability table](#capability-table) · 10. [Acceptance criteria](#acceptance-criteria) ·
11. [Performance targets](#performance-targets) · 12. [Risks](#risks) · 13. [Wave plan](#wave-plan) ·
14. [Open questions](#open-questions) · 15. [Sources](#sources)

## The answer: no separate IDE studio

**Make the Code Studio the IDE.** Add a *Developer* workspace (a panel layout) next to today's visual builder, and put the
missing engine parts underneath.

Reasons:

1. **It would be the same studio twice.** An IDE needs files, editor, Git, search, terminal, preview and extensions. The
   Code Studio has a first version of each. A second studio would need the same panels on the same project.
2. **One project, one truth.** Vibe, Proto links, publishing and Git all point at `doc.web`. Two studios would mean two sets of
   open files, undo histories and problem lists.
3. **The gap is below the UI.** What is missing is files on disk, long-running processes, language servers and a debugger. A new
   studio button gives none of them.
4. **The layout system already solves the look.** Docking has named presets per studio (`app/src/ui/docking/presets.js`:
   *review* and *focus* for code). A developer can hide the visual parts, a designer never sees a debugger.
5. **Cost.** Start-up and total size have hard limits (`scripts/size-budget.json`). Another studio adds to both.

When this answer should be revisited: if usage shows that most Code projects have no web page at all (Rust, Python, Go), the visual
builder should become the optional part. That is a change of the default layout, still not a second studio.

**No rewrite of the UI in Rust.** Rust is right for processes, file watching, search and terminals. A native Rust editor would lose the
PWA, the extension layer, the live preview and the shared Shoelace UI. *ArtCraft*, named by the owner as an example, is an AI
image and video app, not a code IDE ([what may be reused](studio-gap-analysis.md#artcraft-and-photocraft-what-openfini-may-reuse)).

**What we do not promise:** parity with VS Code's extension market or with Visual Studio's .NET and C++ tooling. The goal is
a very good IDE for web and script projects, usable for other languages through their own servers.

## What exists today

Read from the code. "Not exercised" means the conclusion comes from reading.

| Area | What is there | Limits found | Where |
| --- | --- | --- | --- |
| Project | A map of files inside the `.ofini` document | All in memory; folder scan stops at 3 000 files or 200 MB; dot files and `node_modules` skipped | `app/src/core/web.js`, `platform/folder-scan.js` |
| Folder projects | *Open Folder* copies files in; disk changes are polled for the preview | **Edits are not written back to the folder** (not exercised) | `ui/open-folder.js`, `ui/code/local-preview.js` |
| Editor | CodeMirror 6, tabs, state per file, many languages, formatter, snippets | One editor view, no split | `ui/code/editor.js`, `languages.js` |
| Problems | HTML and CSS parser errors, syntax errors, missing preview files | No types, no external source; extension diagnostics are stored but not shown | `editor.js` (`diagnosticsFor`), `bottom.js`, `vscode/runtime-src.js` |
| Search | Case, word, regular expression; replace all after a question | Main thread, memory only, stops at 2 000 hits, no path filters, no preview | `ui/code/search.js` |
| Navigation | Quick open for files, commands, elements, lines; outline | No symbols, no go to definition across files | `palette.js`, `outline.js` |
| Refactoring | Renaming a file updates HTML and CSS references | None for code symbols | `refs.js` |
| Git | Own engine: status, staging, commit, branch, merge, push, pull, gutter, diff | No stash, rebase, cherry-pick, blame, submodules or worktrees; works on the embedded copy | `engine/git/`, `ui/code/git-*.js` |
| Terminal | One program at a time, no shell, no input | ADR 0025; 10-minute limit; stops only the direct child | `ui/code/terminal.js`, `src-tauri/src/cmd.rs` |
| Preview and visual builder | Sandboxed frame, element ↔ source mapping, inspector | Buildless pages only | `ui/code/preview.js`, `engine/web/` |
| Extensions | Open VSX, themes, grammars, snippets, a web-extension subset (API 1.95) | No tasks, debuggers, terminals, source control or notebooks; files are read-only | `app/src/vscode/`, [ADR 0012](../adr/0012-vscode-extensions.md) |
| Publish | Netlify, Vercel, GitHub Pages, WebDAV, FTP | Static files | `engine/publish/` |

The three findings that decide the order: folder edits do not reach the disk, there is no way to run a long-lived process, and
problems have no provider model. Language servers, debugging, tests and tasks all need these first.

## What the big IDEs do

Checked on 2026-12-21; versions change monthly.

* **VS Code 1.151** (2026-12-15) [\[1\]][1] has moved toward agents: automations, an integrated browser whose elements can be sent
  to chat [\[2\]][2] and test failures handed to chat. The base is unchanged and is what people expect: language servers, debug
  adapters, tasks, tests, source control, search with include and exclude patterns and a replace preview [\[3\]][3].
* **Workspace trust** in VS Code disables agents, tasks, debugging, terminals and some settings until the folder is trusted [\[4\]][4].
* **Visual Studio 2026 18.13** (2026-12-08) adds a debugger agent, a profiler sub-agent, stash of staged changes
  only and local code review [\[5\]][5]. Lesson: an agent is most useful when it can read debugger, profiler and test
  results as structured data.
* **Codex, Claude Code, Antigravity, OpenCode** treat the IDE as a place to review: diffs, worktrees, a browser, a terminal. OpenCode
  can feed language-server errors to its agent, keeps this off by default and says that running lint and type-check commands is
  often better [\[6\]][6]. We follow that: tasks and Problems first, language servers for people.
* **Open protocols carry the ecosystem.** The Language Server Protocol (3.18) [\[7\]][7], the Debug Adapter Protocol [\[8\]][8] and
  the dev container specification [\[9\]][9] let OpenFini use existing tools as separate programs, without copying code.

## Architecture

```mermaid
flowchart TB
  subgraph UI[Web view, plain JavaScript]
    ED[Editor and panels] --> PM[Problems, symbols, tests, tasks]
    LC[LSP client] --> PM
    DC[DAP client] --> PM
    X[Terminal view]
  end
  subgraph R[Rust core, desktop]
    WS[Workspace roots and trust] --> FW[Watcher and file index]
    WS --> SE[Search]
    WS --> PH[Process host: pipes, PTY, trees]
  end
  UI -->|workspace id, never a path list| R
  PH --> P1[Language servers]
  PH --> P2[Debug adapters]
  PH --> P3[Shell, tasks, tests, dev server]
```

### Folder workspaces

Two project kinds behind one interface (ADR 0037): *embedded* stays as it is, *folder* reads on demand and writes back.

* The index holds path, size and time only. Text is loaded when a file is opened or a tool asks for it.
* Writes are atomic (temporary file, then rename) and keep encoding and line endings, as *Save* for single text files already does.
* If the disk version changed since loading, OpenFini shows a comparison and never overwrites silently.
* Unsaved text is kept in app data and survives a crash. Auto save is a setting.
* Ignored folders (`node_modules`, build output) appear in the tree when opened, but are not indexed or searched by default.
* *Convert* works both ways: save an embedded project as a folder, or pack a folder into an `.ofini` file.

### Process host and terminal

One Rust module, `proc.rs`, starts everything (ADR 0037): pipes or PTY, input, whole process trees (job objects on Windows, process
groups elsewhere), filtered environment, output with backpressure to **one** window, cleanup on exit. The `process-wrap` crate (Apache-2.0
OR MIT) covers the process trees; `portable-pty` (MIT) covers ConPTY and Unix terminals.

The terminal view is `@xterm/xterm` (MIT), loaded on first use. A PTY runs the person's own shell. The assistant never writes to it; it may
read selected output when the person attaches it.

## Area by area

### Language servers (LSP)

* **Client:** `@codemirror/lsp-client` (MIT, 6.3.2) works on CodeMirror with a replaceable transport of JSON messages. The
  Rust side only frames messages over standard input and output. Its GitHub repository is archived because the project moved, so pin the version.
* **Servers are not bundled.** OpenFini finds them in the project or on the computer, or offers an install with source, version, size and
  license. Settings that name a program are ignored until the folder is trusted.
* **TypeScript first.** TypeScript 7.1 (stable 2026-12-17) is a native program with a built-in language server [\[10\]][10].
  Vue, Svelte, Astro, MDX and Angular templates still needed TypeScript 6 when 7.0 shipped [\[11\]][11], so the project's own version
  decides which server runs.
* **PWA:** TypeScript 6 is JavaScript and can run in a worker as an optional download (24 MB unpacked). Microsoft also publishes an experimental WebAssembly
  build, 57.6 MB unpacked: too large today, worth checking again.
* **Next:** HTML, CSS and JSON checks stay built in; then Python (Pyright, MIT, or Ruff and ty, MIT), Rust (rust-analyzer) and Go (gopls).

### Problems panel

A provider registry replaces the single `diagnosticsFor` function: syntax, preview, language server, task output (problem matchers), tests,
extensions, publish checks. Every entry has a source, a range, a severity and optional fixes. Filters by source, severity and text;
*Fix* and *Ask Vibe* on each entry. Vibe's feedback collector (V0.3) reads the same list.

### Tasks and launch configurations

* Tasks come from `package.json` scripts, `.openfini/app.json` and a **subset** of `.vscode/tasks.json` (shell and process types, groups,
  dependencies, background tasks, problem matchers) and `launch.json`. Unknown fields are reported, not dropped.
* The file is JSON with comments; edits must keep comments. Variables such as `${workspaceFolder}` come from a fixed list; `${command:…}` is not run.
* Running needs trust. A changed definition asks again.

### Debugging (DAP)

* The client is plain JavaScript over the documented protocol: breakpoints (also conditional and log points), call stack, scopes, watch, step,
  exceptions, debug console.
* **First adapter:** `vscode-js-debug` (MIT), which publishes a standalone DAP build (1.27 MB for v1.151.0). It needs Node.js on the
  computer and covers Node.js and Chromium-based browsers.
* **Browser code is debugged in a separate Chrome or Edge**, not in OpenFini's own window. Microsoft documents that the WebView2 debugging port is
  shared by all WebView2 controls of the app [\[12\]][12]; opening it would expose OpenFini itself.
* **Later:** debugpy, CodeLLDB, Delve and netcoredbg (all MIT). Microsoft's `vsdbg` is **not** usable: its license limits it to Microsoft's own
  products (known from a 2020 statement; current text not checked).
* Vibe gets read-only debug tools (stack, variables, last exception). Evaluating expressions changes state, so it asks.

### Test explorer

One tree fed by small adapters that start the project's own runner and read its machine format: `node --test`, Vitest, Jest, Playwright,
pytest, `cargo test`, `go test`. Run, stop, run again on save, failure at the line, *Debug this test* through DAP, coverage in the gutter later.
Discovery by static scan first, so opening a project never executes it.

### Search, replace and symbols

* **Desktop:** the ripgrep libraries (`grep-searcher`, `grep-regex`, `ignore`; Unlicense OR MIT) in process, streamed and cancellable, respecting
  `.gitignore`. Unsaved text overrides the disk version.
* **PWA and embedded projects:** the same interface in a worker. A regular expression from the user can hang the main thread today; in a worker it can be
  stopped. The two engines differ in syntax (no look-around in Rust), and the UI says so when a pattern fails.
* **UI:** include and exclude patterns, results as a tree, replace preview as a diff with a check box per hit, one undo for the whole replacement.
* **Symbols:** from the language server where one runs, otherwise from tree-sitter (`web-tree-sitter`, MIT; grammars have their own licenses). The
  fallback is honest about being name-based. It also gives Vibe a compact project map.

### Refactoring

Rename symbol, extract, move, organize imports and quick fixes come from the language server as a *workspace edit*. OpenFini shows the edit as a multi-file
diff, applies it as one step and can undo it as one step. Files with unsaved changes are included. Without a server there is no symbol rename; a text
replacement is not presented as one.

### Source control

* **Folder workspaces use the installed `git`**, as VS Code does: hooks, credential helpers, signing, LFS and worktrees behave as in the person's terminal.
  Repository settings that run programs stay inactive until trust.
* **Embedded projects and the PWA keep the own engine.** Both sit behind one interface, so the panel stays the same.
* Add in this order: stage lines, stash, blame, commit graph with file history, cherry-pick, worktrees, interactive rebase as a list, pull requests
  through the existing GitHub connection.
* **Merge editor** on `@codemirror/merge` (MIT): current, incoming, result, with the common ancestor available.
* `gix` (MIT OR Apache-2.0) is an option for fast status in large repositories, only if measurements ask for it.

### Notebooks

Phase 1, everywhere: open, show and edit `.ipynb` with safe output (HTML output in the sandboxed frame), no execution. Phase 2, desktop: run through a
Jupyter kernel. Kernels speak ZeroMQ, protocol 5.5 [\[13\]][13]; a local Jupyter server as the bridge avoids a ZeroMQ dependency and is the first thing to try.
Pyodide (MPL-2.0) would allow Python in the PWA as an optional pack; it is a separate decision.

### Remote and dev containers

Phase 1: read `devcontainer.json`, explain it, and start it with the reference command line tool (MIT) if Docker or Podman exists; tasks, terminal,
servers and debugger then run through `exec`. Phase 2: SSH with a small OpenFini helper on the other side. Not planned: hosting machines. Microsoft's
remote extensions are not used.

### Extensions: what stays impossible

* The VS Code extension host has the same permissions as VS Code itself [\[14\]][14]. A Node.js extension therefore gets full access. OpenFini keeps
  **web extensions in the sandbox** and does not add a Node.js host in this plan.
* Web extensions cannot start programs [\[15\]][15]. Language or debug extensions that ship a binary will not work; the same server can be set up directly.
* Worth adding: show extension diagnostics, status bar entries, code actions and completions from web extensions, declared problem matchers, and writing files
  with permission.
* Only Open VSX. The Visual Studio Marketplace terms do not allow other products. Extensions such as Pylance are licensed for Microsoft products only.

### Large repositories

Lazy tree, virtual lists, index in Rust, a watcher that merges events (`notify`, CC0-1.0), files above 5 MB open without language features, above
50 MB read-only in parts. A status entry says when a limit is active. Watching has system limits on Linux; polling is the visible fallback.

### Editor basics that developers miss

Split editors and a second view on the same file, breadcrumbs, sticky scroll, peek definition, multiple cursors with match selection, `.editorconfig`,
format on save, local file history. These are small, independent of Rust and useful in the PWA.

## Rust, WebAssembly or JavaScript

| Part | Choice | Why |
| --- | --- | --- |
| Workspace roots, trust, file writes | **Rust** | Security decisions must not depend on the page |
| Watcher, file index | **Rust** | System interfaces, no blocking of the UI |
| Processes, PTY, LSP and DAP framing | **Rust** | Not possible in a web view |
| LSP and DAP logic, tasks, tests, problems | **JavaScript** | UI state, small messages, testable without Tauri |
| Search | **Rust** on desktop, **JavaScript worker** in the PWA | Disk access decides, not the regex engine; a WebAssembly build adds size for little gain in small projects |
| Symbols without a server | **WebAssembly** (tree-sitter), on demand | One parser for desktop and PWA |
| TypeScript in the PWA | **JavaScript worker** pack | Exists today; the WebAssembly build is too large |
| Editor, terminal view, merge view | **JavaScript** | Existing MIT components |
| Git | Installed `git` on desktop, own engine elsewhere | Fidelity against reach |

Large messages use Tauri channels or raw bytes, measured with the IPC benchmark planned as E0.3
([optimization concept](optimization-native-engines.md#wave-plan)). WebAssembly modules follow the size limits given there; anything larger is an optional pack.

## Desktop and PWA

| Capability | Desktop | PWA |
| --- | --- | --- |
| Edit, format, split editors, outline, visual builder | yes | yes |
| Folder on disk | yes | Chromium only, through the File System Access API with permission; elsewhere import and export |
| Search and replace with preview | whole folder | files loaded in the project |
| TypeScript checks | project's own version | optional pack |
| Other language servers | yes | no |
| Terminal, tasks, tests, debugger | yes | no; browser developer tools for the preview |
| Git | installed `git` or own engine | own engine; remote access limited by CORS as today |
| Notebooks | view, edit, run | view, edit |
| Containers and SSH | yes | no |

The PWA hides nothing silently: a panel that needs the desktop says so in one sentence. An action that cannot work is not offered as a button.

## Licenses

Read on 2026-12-21 through the GitHub API, npm and crates.io. Check again at the pinned version and add bundled parts to the third-party notices.

| Use | Parts |
| --- | --- |
| **May be bundled** with an MIT app (keep notices) | CodeMirror packages, xterm.js, portable-pty, tree-sitter, web-tree-sitter (MIT); grep and `ignore` crates (Unlicense OR MIT); process-wrap, gix, landlock, keyring (MIT OR Apache-2.0); notify (CC0-1.0); esbuild (MIT); SQLite Wasm, PGlite (Apache-2.0) |
| **Run as a separate program**, found or installed on request | TypeScript, Playwright (Apache-2.0); js-debug, debugpy, CodeLLDB, Delve, netcoredbg, Pyright, Ruff, ty, dev container CLI (MIT); rust-analyzer (MIT OR Apache-2.0); gopls (BSD-3-Clause); `git` (GPL-2.0) |
| **Only as an optional pack, after a decision** | Pyodide, `nucleo-matcher` (MPL-2.0) |
| **Do not use** | Pylance, `vsdbg`, Visual Studio Marketplace; WebContainers and Nodebox ([why](vibe-studio-next.md#where-generated-apps-run)); code from Eclipse Theia (EPL-2.0) or Zed (mainly GPL) |

Code from VS Code (MIT) could legally be reused with its notice. The clean-room policy still applies to its look, names and icons.

## Capability table

Size: **S** up to about 300 changed lines, **M** up to about 1 000, **L** more, still one pull request.

| Area | Status | What | Why | How | Priority | Size | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Problems | Improve | Provider model, filters, fixes | Base for LSP, tasks, tests, Vibe | JS registry | P1 | M | C0.1 |
| Folder workspace | Missing | Read on demand, write back | Tools need real files | Rust roots + JS backend | P1 | L | C0.2 |
| Process host | Improve | Trees, input, long runs | Base for everything that runs | Rust `proc.rs` | P1 | L | C0.3 |
| Developer layout, splits | Missing | Preset, split editor, breadcrumbs | Makes the answer visible | JS | P1 | M | C0.4 |
| Trust, watcher, index | Missing | Prompt, lazy tree, live changes | Safety, large folders | Rust + JS | P1 | L | C1.1 |
| Search and replace | Improve | Folder-wide, filters, preview | Daily use | ripgrep crates, worker | P1 | M | C1.2 |
| Terminal | Improve | Real shell, tabs, links | Expected in an IDE | portable-pty, xterm.js | P1 | L | C1.3 |
| Tasks | Missing | Scripts, `tasks.json` subset, matchers | One click build | JS on the process host | P1 | M | C1.4 |
| Language servers | Missing | Client, TypeScript | Types, completion, definition | CodeMirror client + Rust framing | P1 | L | C2.1 |
| Symbol index | Missing | Symbols in quick open, project map | Navigation, context for Vibe | tree-sitter pack | P2 | M | C2.2 |
| Refactoring | Missing | Rename, code actions, one undo | Safe changes | Workspace edits | P1 | M | C2.3 |
| Tests | Missing | Explorer, adapters | Trust in changes | Runner output | P1 | L | C2.4 |
| Debugger | Missing | DAP client, js-debug | Largest gap to an IDE | JS client, Rust transport | P1 | L | C3.1 |
| Git on disk | Improve | Installed `git`, stash, blame, worktrees | Fidelity | Second backend | P1 | L | C3.2 |
| Merge editor | Missing | Three-way | Conflicts, background tasks | `@codemirror/merge` | P2 | M | C3.3 |
| More languages | Missing | Catalog for servers and adapters; PWA TypeScript pack | Python, Rust, Go | Descriptors | P2 | M | C3.4 |
| Notebooks | Missing | View and edit, later run | Data work | JS, then Jupyter | P3 | L | C4.1 |
| Extensions | Improve | Diagnostics, actions, writing | More of Open VSX works | Extend shim | P2 | M | C4.2 |
| Containers, SSH | Missing | `devcontainer.json` | Isolation, same setup | Reference CLI | P3 | L | C4.3 |
| Debug and test tools for Vibe | Missing | Structured results | Better repairs | Tools on C2.4, C3.1 | P2 | S | C4.4 |
| Profiler, database browser, Node.js extension host | Not planned | — | Cost, risk | — | — | — | — |

## Acceptance criteria

1. Edit a file in an opened folder: another program sees the change after saving, with unchanged encoding and line endings. If both sides changed, nothing is lost.
2. Opening an untrusted repository with hostile `tasks.json`, `settings.json`, Git configuration and skills starts **no** process and makes no network request.
3. *Stop* on `npm run dev` leaves no child process and no open port on Windows, macOS and Linux.
4. The terminal runs a full-screen program, resizes correctly and handles 10 MB of output without freezing the window.
5. In a TypeScript project: completion, hover, definition, references, rename across files, and an error that disappears after the fix.
6. A breakpoint in a Node.js program and in a page opened in Chrome or Edge stops at the right source line, also with source maps.
7. A failing test shows its message at its line and can be debugged from there.
8. Replace in 200 files shows a preview, skips unchecked hits and is undone in one step.
9. A crashed language server restarts at most 3 times, then reports itself once. Editing is never blocked.
10. Embedded projects behave as before; the existing Code tests pass unchanged.
11. All new panels work with the keyboard and a screen reader, and all texts are translatable.

## Performance targets

Reference laptop and method: [optimization concept](optimization-native-engines.md#measurement-harness-and-budgets). Fixtures: *S* 200 files, *M* 5 000 files,
*L* 100 000 files (generated by a script, not stored in the repository). Nothing is measured yet.

| Scenario | Target |
| --- | --- |
| Open folder to usable tree, M / L | ≤ 500 ms / ≤ 2 s |
| Memory for the index, L | ≤ 60 MB |
| Quick open, per keystroke, L | ≤ 50 ms |
| Search for a plain word, first hits / complete, M | ≤ 100 ms / ≤ 1 s |
| Same, L, warm file cache | ≤ 150 ms / ≤ 5 s |
| Typing with a language server attached, 5 000-line file | ≤ 16 ms per key (95th percentile) |
| Extra delay added by OpenFini to a language-server request | ≤ 10 ms (95th percentile) |
| Terminal: key to echo; throughput | ≤ 30 ms; ≥ 20 MB/s without dropped output |
| Step in the debugger to updated panels | ≤ 150 ms plus adapter time |
| External file change to the tree | ≤ 300 ms |
| Start-up JavaScript for all of this | ≤ 3 KiB gzip; everything else on demand |

## Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| A page or extension bug reaches a PTY | Full code execution | Roots and trust in Rust, extensions keep their sandbox, no process API for them, threat model in the PR |
| Data loss when writing to disk | Lost work | Atomic writes, conflict view, local history, tests with injected failures |
| Two project kinds | Double testing | One interface with shared contract tests |
| Hostile repositories | Code runs on opening | Trust in one place, tested with a set of hostile examples |
| Competing with free, mature editors | Little use | Focus on what others lack: design, assets, preview and assistant in one project |
| Beginners are overwhelmed | Worse first use | Builder layout stays the default; developer panels are off until used |
| Language servers use much memory | Slow computer | Start on demand, stop when idle, show usage |
| Platform differences (ConPTY, WebKit) | Bugs | CI on three systems, scripted PTY tests |
| Upkeep of adapters | Broken after updates | Few adapters, recorded output as fixtures |

## Wave plan

Every task is **one pull request** with tests and docs, at most 4 in parallel. If a wave of the
[Vibe plan](vibe-studio-next.md#wave-plan) runs at the same time, the limit of 4 counts for both together.

| Task | Content | Depends on | First files |
| --- | --- | --- | --- |
| **Wave C0** | *Foundation* | | |
| C0.1 | Problem providers, filters; show extension diagnostics | — | new `app/src/engine/web/problems.js`, `ui/code/editor.js`, `ui/code/bottom.js` |
| C0.2 (built, [ADR 0040](../adr/0040-folders-on-disk.md)) | Workspace roots in Rust, folder backend with write-back and conflict view | ADR 0037 accepted | new `src-tauri/src/workspace.rs`, `app/src/core/web.js`, `ui/open-folder.js`, `platform/tauri.js` |
| C0.3 | Process host; move `cmd_run` onto it; end process trees, filter the environment | ADR 0037 accepted | new `src-tauri/src/proc.rs`, `src-tauri/src/cmd.rs`, `ui/code/terminal-model.js` |
| C0.4 | Developer layout, split editors, breadcrumbs | — | `ui/docking/presets.js`, `ui/code/editor.js`, `ui/code/workspace.js` |
| **Wave C1** | *Daily tools* | | |
| C1.1 | Trust prompt and store, watcher, lazy index, large-folder fixtures | C0.2 | `src-tauri/src/workspace.rs`, new `src-tauri/src/watch.rs`, `core/security.js`, `platform/folder-scan.js` |
| C1.2 | Search in Rust and in a worker, filters, replace preview | C0.2 | new `src-tauri/src/search.rs`, `ui/code/search.js` |
| C1.3 | PTY terminal with xterm.js | C0.3 | new `src-tauri/src/pty.rs`, `ui/code/terminal.js`, `scripts/vendor.mjs` |
| C1.4 | Tasks, `tasks.json` subset, problem matchers | C0.1, C0.3 | new `engine/web/tasks.js`, `ui/code/palette.js`, `ui/code/bottom.js` |
| **Wave C2** | *Understanding code* | | |
| C2.1 | LSP client, TypeScript on the desktop | C0.1, C0.3, C1.1 | new `src-tauri/src/rpc.rs`, new `ui/code/lsp.js`, `ui/code/assist.js` |
| C2.2 | Symbol index and project map | C1.1 | new `engine/web/symbols.js`, `ui/code/palette.js`, `ui/code/outline.js` |
| C2.3 | Workspace edits: rename, code actions, one undo | C2.1 | new `ui/code/workspace-edit.js`, `ui/code/refs.js` |
| C2.4 | Test explorer with `node --test`, Vitest and pytest | C1.4 | new `engine/web/tests/`, new `ui/code/tests.js` |
| **Wave C3** | *Debug and collaborate* | | |
| C3.1 | DAP client with js-debug, `launch.json` subset | C1.4, C2.1 (shared framing) | new `ui/code/debug/`, `src-tauri/src/rpc.rs` |
| C3.2 | Installed `git` as backend, stash, blame, worktrees | C0.3, C1.1 | new `ui/code/git-system.js`, `ui/code/git-service.js`, `ui/code/git-panel.js` |
| C3.3 | Merge editor | — | new `ui/code/merge.js`, `ui/code/git-diff.js`, `engine/git/diff.js` |
| C3.4 | Catalog for more servers and adapters, TypeScript pack for the PWA | C2.1 | new `engine/web/toolchains.js`, `ui/code/lsp.js` |
| **Wave C4** | *Reach* | | |
| C4.1 | Notebooks: view and edit; a spike for running | C1.1 | new `engine/web/notebook.js`, new `ui/code/notebook.js` |
| C4.2 | Extension API additions | C0.1, C2.3 | `vscode/runtime-src.js`, `docs/vscode-extensions.md` |
| C4.3 | Dev containers | C1.4, C3.1 | new `src-tauri/src/container.rs`, `ui/open-folder.js` |
| C4.4 | Debug, test and symbol tools for Vibe | C2.2, C2.4, C3.1 | new `vibe/tools/dev.js`, `vibe/tools/index.js` |

C0.1 and C0.4 both change `editor.js` in different places; the second to merge rebases. C2.3 starts when C2.1 is merged, so wave C2 runs three tasks first.
**Smallest useful release:** C0 and C1. It turns the Code Studio into a real editor for folders, with search, terminal and tasks.

### Where this plan deviates from earlier ones

* **R12.1** (TypeScript worker for everyone) becomes a language-server client on the desktop with the project's own TypeScript, and an optional pack in the PWA.
  Reason: TypeScript 7 is a native program, and a client opens the way to other languages.
* **R12.2** (PTY) is split into the process host (C0.3) and the terminal (C1.3), and moves ahead of wave G4 because eight other tasks need the host.
* **CO-1 and CO-2** in the gap analysis are covered by these tasks. R12.3 (shared partials) is unchanged.
* **ADR 0012** excludes language servers and debuggers *for extensions*. That stays. They arrive as features of the app.

## Open questions

1. Is **no separate IDE studio** accepted, with *Builder* as the default layout and *Developer* one click away?
2. Is **ADR 0037** accepted, including a real shell for the person on the desktop? C0.2 and C0.3 wait for it.
3. Should folders open as **folder workspaces by default** (recommended), with embedding as the option?
4. May OpenFini **download** language servers and debug adapters after a question, or only use what is installed?
5. Which languages come after TypeScript? Recommendation: Python, then Rust.
6. Does this work start **before** World 1.4.x is finished, and in which version should C0 and C1 ship?

## Sources

Read on 2026-12-21.

* VS Code: [release notes][1], [integrated browser][2], [search and editing][3], [workspace trust][4], [extension runtime security][14],
  [web extensions][15]
* Visual Studio 2026: [release notes][5] · OpenCode: [LSP servers][6]
* Protocols: [Language Server Protocol][7], [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/specification),
  [dev containers, supporting tools][9], [Jupyter messaging][13]
* TypeScript: [7.1 announcement][10], [7.0 announcement][11] · WebView2: [debugging][12]
* Libraries: [xterm.js](https://github.com/xtermjs/xterm.js), [portable-pty](https://crates.io/crates/portable-pty),
  [ripgrep](https://github.com/BurntSushi/ripgrep), [tree-sitter](https://github.com/tree-sitter/tree-sitter),
  [notify](https://github.com/notify-rs/notify), [process-wrap](https://crates.io/crates/process-wrap), [gitoxide](https://github.com/GitoxideLabs/gitoxide),
  [@codemirror/lsp-client](https://www.npmjs.com/package/@codemirror/lsp-client), [@codemirror/merge](https://www.npmjs.com/package/@codemirror/merge)
* Tools: [vscode-js-debug](https://github.com/microsoft/vscode-js-debug), [debugpy](https://github.com/microsoft/debugpy),
  [CodeLLDB](https://github.com/vadimcn/codelldb), [Delve](https://github.com/go-delve/delve), [netcoredbg](https://github.com/Samsung/netcoredbg),
  [Pyright](https://github.com/microsoft/pyright), [rust-analyzer](https://github.com/rust-lang/rust-analyzer),
  [dev container CLI](https://github.com/devcontainers/cli)

[1]: https://code.visualstudio.com/updates
[2]: https://code.visualstudio.com/docs/debugtest/integrated-browser
[3]: https://code.visualstudio.com/docs/editing/codebasics
[4]: https://code.visualstudio.com/docs/editor/workspace-trust
[5]: https://learn.microsoft.com/en-us/visualstudio/releases/2026/release-notes
[6]: https://opencode.ai/docs/lsp/
[7]: https://microsoft.github.io/language-server-protocol/
[8]: https://microsoft.github.io/debug-adapter-protocol/specification
[9]: https://containers.dev/supporting
[10]: https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/
[11]: https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/
[12]: https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/debug-visual-studio-code
[13]: https://jupyter-client.readthedocs.io/en/stable/messaging.html
[14]: https://code.visualstudio.com/docs/configure/extensions/extension-runtime-security
[15]: https://code.visualstudio.com/api/extension-guides/web-extensions
