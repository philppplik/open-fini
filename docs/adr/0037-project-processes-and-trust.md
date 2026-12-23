# ADR 0037: Folder workspaces, project trust and a supervised process host

- Status: Accepted (2026-12-21, by the project owner, with the amendment below)
- Date: 2026-12-21
- Concepts: [vibe-studio-next.md](../concepts/vibe-studio-next.md), [code-studio-ide.md](../concepts/code-studio-ide.md)
- Amends: [ADR 0025](0025-code-studio-terminal.md) (console without a shell or PTY) and
  [ADR 0012](0012-vscode-extensions.md) (no language servers or debuggers)
- Number 0036 is reserved for "native engines" ([optimization concept](../concepts/optimization-native-engines.md#wave-plan))

## Context

A website project lives inside an `.ofini` document. Opening a folder copies its files into memory; edits are never
written back to the folder. Programs start through `cmd_run` (`src-tauri/src/cmd.rs`): one program without a shell, at
most 10 minutes, no input, the full environment of the app, only the direct child killed on *Stop*, and the list of allowed folders
sent by the page.

A dev server, terminal, language server, debug adapter, test runner or external coding agent needs the
opposite: files on disk, long-running process trees, input, and a clear answer to "may this folder run code?". Building each
feature with its own way to start programs would create several security models.

## Decision

1. **Two kinds of project.** *Embedded* (as today, inside the `.ofini` file) and *folder workspace* (the files on disk are the truth;
   OpenFini writes text edits back atomically and keeps its own state in app data). Both implement the
   same `WebProject` interface. Existing documents do not change.
2. **Roots belong to Rust.** A folder becomes a workspace through the native picker or an operating-system open event. Rust keeps
   the canonical path and gives the page an id. Commands take the id, never a path list from the page.
3. **Trust per folder, off by default.** An untrusted workspace can be read and edited. It starts no program, ignores settings that name
   programs, and loads no skills, rules, tasks or MCP servers from the folder. Trust is stored in app data, never in the
   folder.
4. **One process host** (`src-tauri/src/proc.rs`) starts every project program: tasks, PTY, language servers, debug
   adapters, dev servers, external agents. It owns process trees (job objects on Windows, process groups elsewhere), input,
   output limits, stop, and cleanup on exit. The environment is an allow list plus declared values.
5. **Who asks matters.** Each start carries its origin: *person*, *task*, *tool service* or *agent*. A person may use a
   PTY with their shell. An agent can never write to a person's terminal; it gets separate processes, the policy of
   [security.md](../security.md#terminal-access-for-the-assistant) and, where available, an operating-system sandbox.
6. **Approval binds to content.** An approved command is stored with a hash of its definition and lapses when that changes.
7. **No bundled tool chains.** Node.js, language servers, debug adapters and `git` are found on the computer or
   installed on request with source, version, license and hash shown.
8. **The browser build starts nothing.** It shows what needs the desktop app.

## Amendment on acceptance (2026-12-21)

Projects may run a real shell and development servers. The protections are the default, and **the person can loosen or switch off
each of them**:

- trust per folder; approval of the assistant's commands (every time, once per command, unless on a list, never); the environment
  allow list; servers on this computer only; the log of programs;
- every loosened control says in one plain sentence what it exposes, and loosening is confirmed in a native dialog;
- the settings belong to Rust. The assistant has no tool for them, cannot give trust and cannot type into a person's terminal.

As built in task C0.3 (`proc.rs`, `proc_cmds.rs`, `proc_policy.rs`, `workspace.rs`; [security.md](../security.md#programs-and-the-terminal)):

- ConPTY, job objects and Unix terminals are called directly, not through `process-wrap` and `portable-pty` as the concept suggested: a
  program must be in its job before it runs, also in a terminal, and `portable-pty` prefers a `conpty.dll` from the library search path.
- Origins are *person*, *agent* and *OpenFini itself* (tunnels). *Task* and *tool service* follow with the tasks that need them.
- "Servers on this computer only" is enforced by watching the ports of a program: it is stopped within about a second after it opened one to
  the network. A person's own terminal shows a warning instead. A sandbox is not part of this step.
- Editing files on disk (point 1) is task C0.2. It builds on `workspace.rs`.

## Consequences

- Terminal, LSP, debugging, tests and Vibe's project lane share one reviewed component.
- The attack surface grows: a PTY with a shell exists in the app. The page stays the trusted part, so frames with foreign
  content must be proven unable to call native commands. Tauri documents that it cannot distinguish frame requests on
  Linux; there, framed dev servers stay off until a test passes.
- Windows gets process control at once but a real sandbox later. Until then agent commands ask every time.
- Trust adds a question when a folder is opened. It is asked when something wants to run, not on opening.
- ADR 0025's console remains for people who do not want a shell, using the new host.

## Alternatives considered

- **Extend `cmd_run` only:** keeps the page-provided roots and the one-shot model. Rejected.
- **Write a temporary copy to disk before each command:** no migration, but two truths, slow for `node_modules` and confusing for
  watchers. Rejected.
- **WebContainers for everything:** license for commercial production use, needs cross-origin isolation, limited outside Chromium. Rejected
  ([details](../concepts/vibe-studio-next.md#where-generated-apps-run)).
- **Containers only:** strong isolation, but Docker would be required for the first "hello world". Kept as an option.
- **The Tauri shell plugin:** scoped by static command patterns in the capability file, which does not fit commands that are declared per
  project, and offers no PTY or process trees. Rejected.
