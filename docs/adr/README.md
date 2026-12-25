# Architecture decision records

Short records of the decisions that shape OpenFini. New decisions get the next number; superseded ones stay
in place and are marked as such.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-desktop-shell-tauri.md) | Tauri (system WebView) as the desktop shell | Accepted |
| [0002](0002-canvas2d-rendering.md) | Canvas 2D rendering, no WebGL requirement | Accepted |
| [0003](0003-shoelace-design-system.md) | Shoelace as the prebuilt design system | Accepted |
| [0004](0004-no-framework-no-build.md) | Plain ES modules, no UI framework, no build step in development | Accepted |
| [0005](0005-display-list.md) | Scene graph compiled into a backend-neutral display list | Accepted |
| [0006](0006-ofini-format.md) | `.ofini` is a ZIP of JSON plus original assets | Accepted |
| [0007](0007-i18n-english-as-key.md) | Internationalization: the English text is the key | Accepted |
| [0009](0009-bundled-extensions.md) | Bundled extensions are data, packed from source, installed on demand | Accepted |
| [0008](0008-vibe-hub.md) | Vibe hub: concurrent chats, fair write lock, tag-based run undo | Accepted |
| [0010](0010-collaboration-e2e-relay.md) | Collaboration through a dumb relay with end-to-end encryption | Accepted |
| [0011](0011-live-editing-sync.md) | Live editing: state-diffed tree registers and an RGA for text | Accepted (beta) |
| [0012](0012-vscode-extensions.md) | VS Code extensions from Open VSX: declarative parts plus a sandboxed web-extension API subset | Accepted |
| [0013](0013-collab-popout.md) | The Collaboration window pops out as a UI-only remote view | Superseded by 0030 |
| [0014](0014-model-routing-fallback.md) | Model routing with fallback as a provider wrapper | Accepted |
| [0015](0015-liquid-glass-refraction.md) | Liquid glass refraction: own SVG displacement-map code instead of vendoring amazing-glass | Superseded by 0021 |
| [0016](0016-office-suite-apps.md) | Office Suite: one studio, a registry of lazily loaded apps per document kind | Accepted |
| [0017](0017-openai-account-auth.md) | OpenAI account sign-in on desktop, OAuth for MCP servers, nothing undocumented | Accepted |
| [0018](0018-built-in-network-services.md) | Built-in relay, FTP/FTPS and SMTP in the desktop shell | Accepted |
| [0019](0019-extension-workers-watchdog.md) | Extension background scripts in workers, a watchdog, and a worker pool for heavy jobs | Accepted |
| [0020](0020-color-management.md) | Color management: compact ICC engine, no bundled CMYK profile, PDF/X with an honest preflight | Accepted |
| [0021](0021-native-window-materials.md) | Native window materials (Mica, Acrylic, vibrancy) instead of Liquid glass refraction | Accepted |
| [0022](0022-ai-orchestration-and-skill-packs.md) | AI orchestration (plan_work) and lazy skill packs | Accepted |
| [0023](0023-computer-use.md) | Computer use for the assistant: risks, OS permissions, and the session-grant design that was built for Windows and macOS | Accepted |
| [0024](0024-ofini-cli-and-tui.md) | An `ofini` command-line tool with an optional TUI | Layer 1 built (0032); rest proposed |
| [0025](0025-code-studio-terminal.md) | A terminal in the Code studio without a shell or PTY (reuses the assistant's run-without-a-shell command) | Accepted, amended by 0037 |
| [0029](0029-scene-studio.md) | Scene Studio: one pure model, frame = f(model, time), 2D compositor with a WebGL pass, WebCodecs export with own containers | Accepted |
| [0028](0028-vibe-code-mode.md) | Code mode for the Vibe assistant: `run_script` in an isolated worker, call gate, one undo step, dry run | Accepted |
| [0030](0030-collab-native-window.md) | Collaboration always lives in its own OS window: one UI fed by snapshots, no in-app fallback | Accepted |
| [0031](0031-launch-screen.md) | Launch screen: an inline card for the web, a separate splash window on the desktop | Accepted |
| [0032](0032-ofini-cli.md) | The `ofini` command line tool reuses the pure engine modules in Node; rendering stays in the app | Accepted |
| [0033](0033-docking-layout.md) | Docking layout with our own small engine: a pure layout tree plus a DOM renderer | Accepted |
| [0034](0034-proto-studio.md) | Proto Studio: UI design and prototyping on a real HTML and CSS canvas, one operation layer for editor, Vibe, MCP and CLI | Proposed |
| [0035](0035-world-studio.md) | World Studio: 3D on a pure scene and mesh model with one operation layer, rendered through a pinned three.js (WebGPU with a WebGL 2 fallback) behind our own adapter | Proposed |
| [0037](0037-project-processes-and-trust.md) | Folder workspaces, project trust and one supervised process host for terminals, tasks, language servers, debuggers and agents | Accepted |
| [0037](0037-project-processes-and-trust.md) | Folder workspaces, project trust and one supervised process host for terminals, tasks, language servers, debuggers and agents | Proposed |
| [0038](0038-installed-cli.md) | The desktop app installs `ofini` and `openfini` as one small Rust program with QuickJS, no Node.js needed | Accepted |
| [0039](0039-capability-registry.md) | One capability registry: commands, assistant tools, MCP, `ofini` and docs derived from one definition | Accepted |
| [0040](0040-folders-on-disk.md) | Opened folders are edited on disk: explicit save, versions on every write, conflicts as a choice, path checks in Rust; a single page loads its linked files | Accepted |
| [0041](0041-vibe-app-builder.md) | Apps in the Vibe Studio: an approved plan before any change, SQLite data as a project file, errors repaired within limits in the same run | Accepted |
| [0042](0042-local-models.md) | OpenFini downloads and runs local models itself with a pinned llama.cpp server under the process host | Accepted |
| [0043](0043-vibe-steps-and-live-view.md) | Undo of single assistant steps as new edits with named blockers; a live line, marks and *Follow* through small studio adapters | Accepted |
| [0044](0044-sound-engine.md) | One sound engine for all studios, written in Rust (WebAssembly and native), with the document model in JavaScript | Proposed |
| [0045](0045-agents-in-every-studio.md) | External agents work in every studio through a few tools, one policy table and permission profiles | Accepted |
| [0046](0046-voice-control.md) | Voice control calls registry functions with a local grammar; risky actions are confirmed by naming the thing; one bar for all studios | Accepted |
