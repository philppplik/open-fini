# Agents in OpenFini (MCP server)

Claude Code, Cursor, Codex and other agents can work in the documents you have open in OpenFini, in every studio, through the
[Model Context Protocol](https://modelcontextprotocol.io) (specification 2025-11-25). You decide which documents an agent may use
and what it may do there. Decisions and reasons: [ADR 0045](adr/0045-agents-in-every-studio.md). For agents themselves there is a
[short guide](agent-guide.md).

The server is **off by default**.

| Where | How an agent connects |
| --- | --- |
| Desktop app | *Settings ▸ Artificial intelligence ▸ MCP server*: turn it on, copy the setup into your agent |
| Terminal, no app | `ofini mcp --file work.ofini [--write]` serves one saved file of any kind |
| Browser | Not possible: a web page cannot open a port. Use the terminal, or the assistant in the app |

## Set up your agent

1. *Settings ▸ Artificial intelligence ▸ MCP server*: turn on *Run the MCP server*.
2. *Connect an agent*: choose the program, give it a name if you like, *Create setup*.
3. Copy what is shown into the program. It is shown **only once**, because it contains the agent's own secret token.

Every agent gets a connection of its own. That way OpenFini knows which one is working, and you can allow, pause or forget each by itself.
If you lost a setup, *New setup…* on the agent's card makes a new token; the old one ends and the permissions stay.

The setups look like this, with your token instead of `<token>`. Those with `ofini` need the command that [comes with the app](cli.md#install)
and find the address by themselves. Use the name `ofini`, not `openfini`: on Windows the updater would take a running `openfini` for the app.

**Claude Code**

```sh
claude mcp add openfini --env OFINI_MCP_TOKEN=<token> -- ofini mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.openfini]
command = "ofini"
args = ["mcp"]
env = { OFINI_MCP_TOKEN = "<token>" }
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "openfini": { "command": "ofini", "args": ["mcp"], "env": { "OFINI_MCP_TOKEN": "<token>" } } } }
```

**VS Code** (*MCP: Open User Configuration*; VS Code asks for the token once and keeps it with its secrets)

```json
{
  "inputs": [{ "type": "promptString", "id": "openfini-token", "description": "OpenFini token", "password": true }],
  "servers": { "openfini": { "type": "stdio", "command": "ofini", "args": ["mcp"], "env": { "OFINI_MCP_TOKEN": "${input:openfini-token}" } } }
}
```

**OpenCode** (`~/.config/opencode/opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": { "openfini": { "type": "local", "command": ["ofini", "mcp"], "environment": { "OFINI_MCP_TOKEN": "<token>" }, "enabled": true } }
}
```

Keep the token in your own settings, never in a file of a project (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`): those are often committed. To serve one saved file without the app no token is needed: `ofini mcp --file
work.ofini` (add `--write` to allow changes).

**Set up before 1.4.0?** Earlier versions had one token for every program. It keeps working and appears as one agent called *Earlier
connection*, with *Work with me* and without the old permissions (only what you denied is kept). Connect each program again, then forget it.

If an agent does not find `ofini`, restart it after installing (it keeps the PATH it was started with), or give the full path
from *Settings ▸ Command line*.

## Permissions

When an agent wants to use a document, OpenFini asks you: **Deny**, **Allow reading** or **Allow reading and changes**. Each document
asks for itself. A denied document is not even named to the agent. A document the agent creates itself belongs to its documents.
A website project that is a folder on your computer says so in the question: changes are written into its files at once.
Before you decide, the agent knows only that there is a *Document in front*, not its name.

*Settings ▸ Artificial intelligence ▸ MCP server* shows a card for each agent, with one choice for how it works:

| Choice | What it means | Still asks you each time |
| --- | --- | --- |
| **Look only** | Reads and takes pictures. An older permission to change is suspended | — |
| **Work with me** (default) | Changes the documents you allowed | Saving files, steps without undo (Git), files that other programs run, internet, sending, publishing, reading the app's log |
| **Free in chosen documents** | As above; exports and steps without undo in documents it may change do not ask | Files that other programs run, internet, sending, publishing, reading the app's log |
| **Free** | Reads and changes every open document, except denied ones | Files that other programs run, internet, sending, publishing, reading the app's log |

The two free choices never turn on by themselves. They need a confirmation that says what they open, and end after an hour or at
midnight. They hold for the sessions that are open at that moment. When an agent connects again it works as *Work with me* until
you confirm once more.

**No choice opens** settings, API keys, memory, the terminal, other files of your computer, other agents, extensions, screen control, starting apps, or
these permissions. An agent has no tool that changes what it may do or that answers a question to you.

When a step asks, the question names the agent, the step, the reason, the document and the real destination (such as the Git remote and
branch), and lists what the agent sent field by field. It starts on *No* and takes no key or click in its first moment. The answer counts for that one call and for the document as it was. After a *No* the
same tool is refused for that document for ten minutes without asking you again.

The card also has the **latest steps** with *Undo*, and *Pause* (its calls are refused and running scripts stop at the next step, permissions stay), *Block* (refused without
asking), *New setup…* (a new token) and *Forget* (its token is invalid at once and its permissions are gone). What the program calls itself is on the
card too, as its own claim. Every change is **one undo step** named after the connection, *MCP · Claude Code: …*, so
*Edit ▸ Undo* works too. Every call is also in the AI log with source `mcp` (tool, names of the inputs, time, errors; no contents).
The list of latest steps is kept until you close the app: up to 300 changes and 100 other calls for each agent.

**Your own work stays.** Many steps of an agent are joined in the undo history instead of pushing out yours. Before large changes OpenFini
saves the document as an automatic version (*Collaboration ▸ Versions*) when the undo history is more than half full. Versions an agent saves (at most
ten for a document) replace only its own and never this one. Steps you make while an agent works stay separate steps, and the agent has to look
at them before its next change.

**Websites an agent changed** have no internet in their preview, cannot open windows or download, and do not save what you enter in them,
until you choose *Allow internet and saving* above the preview. This holds until an agent changes the website again or older content comes back (undo, redo, Git).

**Files with keys** (such as `.env`) are closed to agents. In a folder on your computer, files that other programs run ask each time; this includes nearly
every name that starts with a dot. See [security.md](security.md#mcp-server-for-coding-agents) for the rules and their limits.

Permissions belong to the agent's connection (its token) and the document's id in the `.ofini` file, so copies of a file share them.

## In a terminal

* `ofini mcp` passes messages between the agent and the running app. The token of the connection comes from the environment
  variable `OFINI_MCP_TOKEN`, the address from a file the app writes while its server runs (`mcp-endpoint.json` in the app's data folder: `%APPDATA%\io.github.philppplik.openfini` on Windows,
  `~/Library/Application Support/io.github.philppplik.openfini` on macOS, `$XDG_DATA_HOME` or
  `~/.local/share/io.github.philppplik.openfini` on Linux; `OFINI_MCP_ENDPOINT` overrides it). Without a running server it says so
  and exits with code 4.
* `ofini mcp --file work.ofini` works without the app. It is read-only; with `--write` each change is written back at once through a
  new temporary file. When somebody else saves the file meanwhile, it is read again and the agent has to look before it can change
  anything. Office files, PDFs and other formats that `ofini` opens can be read, not changed. There is nobody to ask, so steps that ask are refused. Tools that need a window
  (most pictures, measuring) say so. Proto designs get SVG pictures; a bare model or `document.json` works too.
* `--studio layout,world` lists every tool of these studios in the agent, for agents that work better with separate tools.
* `ofini app …` uses the running app from a script, with a connection of its own (*Connect an agent ▸ The ofini command*) and the same permissions: see [cli.md](cli.md#working-in-the-running-app).

## Tools

An agent sees twelve tools instead of several hundred:

| Tool | What it does |
| --- | --- |
| `list_documents` | Open documents it may use, with version and permission |
| `get_state` | Selection, version, outline, and who changed what recently |
| `find_tools`, `describe_tools` | Finds the right tool of any studio by plain words; shows its inputs |
| `run_read_tool`, `run_tool` | Runs a tool that looks, or any tool |
| `take_picture` | A page, slide, sheet, frame, video frame or 3D view as a picture (not websites) |
| `read_skill` | OpenFini's studio guides and recipes |
| `undo_my_changes` | Takes back its own latest changes, never yours |
| `show_document` | Brings a document to the front (app only; websites need it) |
| `read_log` | Its own latest calls |
| `list_studio_tools` | Adds every tool of one studio to its list |

What each studio offers, and what is kept back, is in [capabilities.md](capabilities.md).

**Versions.** Each document has a version number. A change is refused with `conflict` when the document changed since the agent last
looked, by you, the assistant or another agent; the answer names who and what. With `version` an agent can insist on a certain one.

**Calls that nearly work.** A number, true or false, or a list sent as text is put right with the same rules as for the assistant in
the app (`ai/tool-args.js`), before the call is checked and before you are asked: you always see the call that really runs. The
answer ends with a note that names the correction. For a tool that looks or changes a document, a field that it does not have is
left out and named; a field that names a document, page or version, or changes what the call does (a trial run, a limit, an exception, a question first), is an error instead. Tools that ask you,
delete, send, publish or run something refuse every unknown field. After the same mistake three times the answer is one call to copy.

**Errors** are tool results with `isError`, a sentence that says what to do next, and a `code`: `invalid_input`, `not_found` (with
`candidates`), `not_allowed`, `waiting` (you have not answered yet; repeat the call), `conflict`, `limit`, `busy`, `needs_person`,
`needs_window`, `unsupported`, `failed`.

## Proto designs

The tools of the first version stay as they were. They are in the list from the start when a Proto design is in front, and can
always be called. Each takes an optional `document`; without it the design in front is used.

Tools that look:

| Tool | Result |
| --- | --- |
| `proto_list_documents` | The designs this client may use: id, title, pages, active, writable |
| `proto_get_tree` | Outline of a page or subtree, one line per layer (the assistant's `proto_describe` format) |
| `proto_get_node` | Stored or resolved JSON of layers |
| `proto_get_selection` | The layers selected in the app (desktop app only) |
| `proto_get_geometry` | Boxes of layers: exact in the app while the design is on screen, else from the layout solver (approximate) |
| `proto_screenshot` | PNG of a layer or frame (app; approximate render of the layout solver) or an SVG render (headless) |
| `proto_get_tokens` | Variables and styles as DTCG JSON, CSS custom properties, Tailwind v4 `@theme` or Swift |
| `proto_get_variables` | Collections, modes and variables with their values per mode |
| `proto_get_components` | Components and sets: variant axes, properties, code links, instance counts |
| `proto_generate_code` | Code for layers or a page: `html`, `react`, `react-tailwind`, `tailwind`, `swiftui` |
| `proto_lint` | Design lint: contrast, touch targets, unbound tokens, spacing, naming, overflow… |
| `proto_search` | Layers by name, text, type, component, variable or unbound values |
| `proto_responsive` | Overflow and cut-off text at several widths |
| `proto_get_comments` | Comment threads (`status`: open, resolved or all; `layer`: one layer's threads) with every message and the resolved target: layer id, name and type, or a point on a page |

Write tools (only with *Allow reading and changes*, or `--write`): `proto_create` (nested specs with auto layout,
variables and instances), `proto_write_html` (HTML + CSS → layers), `proto_write_svg` (SVG → layers), `proto_update`, `proto_vector`,
`proto_move`, `proto_delete`, `proto_duplicate`, `proto_component`, `proto_variables`, `proto_styles`,
`proto_interaction`, `proto_set_tokens` (import DTCG), `proto_fix` (lint fixes), `proto_content`, `proto_rename`,
`proto_apply_ops` (raw engine operations as one batch, the format of `ofini proto apply`) and `proto_reply_comment`
(`thread_id`, `text`: a reply by *MCP · <client>*, marked AI; replying to a resolved thread reopens it).
`proto_reply_comment` follows the comment rules: in a shared room the reply is shared with it, and it is refused when
your role there does not allow comments. Headless, comments are those of an `.ofini` file (saved with the design after
a reply, like any write); a bare model JSON has none. They are the in-app
assistant's tools ([proto-studio.md ▸ Assistant](proto-studio.md#assistant)) bound to the chosen design, so both work
the same way; every operation goes through the one operation layer (`engine/proto/ops.js`) and its validation.

## Resources and prompts

Resources: `ofini://<document>/state` and `…/outline` for every document; `ofini-skill://<name>/skill.md` for skills;
`ofini-proto://<document>/tree`, `…/page/<id>`, `…/tokens.json`, `…/components`, `…/node/<id>` and `…/code/<id>/<target>` for Proto
designs. With `resources/subscribe` an agent gets `notifications/resources/updated` within about half a second after a change.

Prompts: `start` (task), `use_skill` (skill, task), and for Proto `implement_frame` (frame, target), `sync_tokens` (format) and `review_design`
(page).

## Limits

Requests up to 4 MiB; results up to 100,000 characters, longer ones are cut and say so; at most 2,000 layers per create call; 60
changes per minute per agent; 30 s per answer (a call that waits for you gives up after 20 s and can be repeated); 64 connections;
100 subscriptions per session. For each agent: 4 calls at a time (16 more wait), 8 sessions (the one that rested longest ends; an unused one
ends after 8 hours), and 6 times a minute a document brought to the front. Tools that take longer than 30 s, such as rendering a 3D animation, may finish in the app after the agent got a timeout; it sees the result
with `get_state`.

## Security

* **Loopback only**: the desktop server binds `127.0.0.1` and, when available, `[::1]` (the same port); never a
  wildcard address, and a connection from any other address is closed. Nothing on your network can reach it. The
  endpoint file and `ofini mcp` accept only `127.0.0.1`, `localhost` or `[::1]` URLs.
* **A token for each agent**: every request needs `Authorization: Bearer <token>` (256 bits from `crypto.getRandomValues`). The app keeps only
  the SHA-256 of a token; the native server compares it with every known one in constant time, and the token alone decides which connection
  a request belongs to. A session works only with the token that opened it. *Forget* and *New setup…* end the old token, its sessions and calls that
  still wait. Tokens are in no log and no error message. OpenFini cannot protect a token in the settings file of another program: whoever can read
  that file can act as that agent.
* **The shared token of earlier versions** stays until you forget *Earlier connection*: in the key store with your AI provider keys, and in the
  endpoint file, which otherwise holds only the address. That file is created anew with user-only permissions (0600 on macOS and Linux; on
  Windows the folder is in your user profile) and removed when the server stops or the app quits.
* **DNS rebinding**: the `Host` header must be exactly `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (no
  other spelling of the IPv6 loopback), so a web page whose domain points at 127.0.0.1 or ::1 is refused. The token
  and `Origin` rules are the same on both addresses.
* **Web pages (CSRF)**: requests with an `Origin` header are refused unless it is the app's own origin; the body must
  be `application/json`, which a page cannot send across origins without a preflight that fails here.
* **What an agent reaches** is decided in one table, `app/src/engine/mcp/policy.js`: every tool has a class, and a tool the table does not
  know is not offered. A tool gets a view of the app in which only the agent's documents exist and settings cannot be changed. A
  changing tool sees only its own document. Scripts and plans follow the same rules for each step. The permission is checked again right before
  a change, before each step of a script and after an answer.
* **Files with keys** (`.env`, private keys and similar) are closed in every tool, as source and as target, and are left out of searches,
  differences and the preview of a website that an agent changed.
* **Files that other programs run** in a folder on disk (`.vscode`, `.claude`, `.cursor`, `.mcp.json`, `.envrc`, Git hooks, CI workflows,
  `package.json` and similar) ask each time, with this reason. The TeX engine is not offered at all.
* **Only the main window** may start, stop or answer the server (`src-tauri/capabilities/mcp-server.json` and a label
  check in `src-tauri/src/mcp_server.rs`).
* **Prompt injection**: text in documents is written by people and can try to steer an agent. Results carry it only as data, and the server
  says so. OpenFini cannot stop an agent from following text it reads; that is why steps with effects outside a document ask you.
  Look at what an agent changed, and undo it if needed.

See also [security.md ▸ MCP server](security.md#mcp-server-for-coding-agents).

## Not yet

Pictures of websites, a folder instead of one file (`--folder`), waiting for events, a permission that covers one project folder with its
programs, MCP version 2026-07-28, and manual connection checks from Cursor and Codex.
