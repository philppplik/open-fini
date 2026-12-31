# Security and privacy tools

This guide describes the security features you can use in OpenFini and, just as important, what they do **not**
protect against. For reporting vulnerabilities see [SECURITY.md](../SECURITY.md).

Open **Settings ▸ Security and privacy** (or *Help ▸ Security Check…*). Everything below is on that page.

## Threat model in one paragraph

OpenFini is a local-first app. Documents live in files you choose; recovery copies, recent files, settings and
(optionally) AI keys live in the browser or app profile on your device. It makes no network requests of its own
except what you switch on: AI providers and MCP servers you add, publishing, extensions you grant network access,
update checks of the installed web app, sign-in with OpenRouter, OpenAI account or MCP servers (OAuth), collaboration rooms you join (end-to-end encrypted, see
[Collaboration rooms](#collaboration-rooms)). The main risks we address are: leaking a key or
private data through a log or bug report, data lying around unencrypted on a shared computer, running a website
project you did not write, and an extension or AI tool doing more than you expected. We do **not** defend against
malware or an attacker with administrator rights on your computer, a compromised operating system or web view, or
someone watching your screen.

## OAuth sign-ins (OpenAI account, MCP servers)

* Tokens are stored only in the key vault (sealed with your passphrase when enabled), never in URLs, logs or `localStorage`; the log redaction covers tokens, codes and JWTs. Sign out revokes the refresh token and removes the record.
* In the browser, the sign-in data that has to survive the redirect to the provider (PKCE verifier, state, client registration; no tokens) is encrypted with a one-time AES-GCM key that cannot be exported: the key object waits in IndexedDB, the ciphertext in this tab's `sessionStorage`, both are removed on return and refused after 15 minutes. This keeps it out of clear text at rest; script running inside OpenFini's own origin could still use the key, which no browser-only design prevents. The desktop app keeps this data in memory only.
* Desktop callbacks use a one-shot listener on `127.0.0.1` (exact path, loopback `Host` header, exact `state`, two minutes). Another local program that can read your browser history or intercept localhost traffic as your user is not defended against.
* MCP sign-in refuses authorization servers without PKCE S256, non-https endpoints and metadata for another resource or issuer. A malicious MCP server can still ask you to sign in to its own authorization server: only sign in to servers you trust; tools from MCP servers always ask first in Balanced mode.
* The OpenAI ID token is not signature-checked in the webview (see [openai-account-auth.md](openai-account-auth.md)); it comes straight from OpenAI's token endpoint over TLS and its claims are checked.

## Security check

A live list of what is on or off, with a plain explanation and a fix button where one exists:

* **AI features** on or off, which providers are connected and whether they run on this device.
* **Stored API keys**: encrypted with a passphrase (Vibe vault or app lock) or stored unencrypted, with a button to set a passphrase.
* **Extensions** installed, enabled, and the permissions they were granted (shown as a warning when they can use the
  network, read files or change documents). The list comes from the extension host; with none installed it says so.
* **Network-capable features in use** and offline mode.
* **Content-Security-Policy and sandboxing**: the desktop app enforces a restrictive CSP; in the browser the hosting
  server decides (the check reads the response header of this page and says when there is none). Website previews and
  custom tools run in sandboxed frames.
* **Storage encryption** (app lock).

The same data is available to the Vibe assistant as the `get_security_status` tool (never returns keys).

## In-app updates

The desktop app updates through the official Tauri updater plugin ([updates.md](updates.md)). Only one endpoint is
configured: the https GitHub release asset `latest.json`. Every update file must carry a minisign signature that verifies
against the public key compiled into the app; the plugin refuses unsigned or mismatching files and, by default, versions
that are not newer (no downgrade). The private key lives only in the owner's GitHub secrets, never in the repository. A build
without a public key does not register the updater at all and only opens the release page. The check contacts github.com
only, sends nothing about the user, honors Offline mode (kind `update`), runs at most once a day and only when switched on.
Nothing is installed or restarted without the user choosing *Restart now*; open documents are autosaved first.

## Offline mode (network kill-switch)

*Settings ▸ Security and privacy ▸ Offline mode* blocks every outbound feature at once. Each of them refuses with
a clear message instead of failing silently:

| Kind (`app.network.allowed(kind)`) | What it covers |
| --- | --- |
| `ai` | AI providers, image generation, MCP servers |
| `publish` | Publishing and deployment |
| `extension` | Network access of extensions |
| `cdn` | Remote scripts, fonts and images in website previews (the preview gets a Content-Security-Policy that blocks them) |
| `update` | Update checks of the installed web app |
| `oauth` | Sign-in with a provider |
| `assets` | Online sources of the [Assets panel](assets.md) (off until you turn one on; stored answers stay usable) |
| `collab` | Collaboration rooms on a relay server (rooms on this device and relays on `localhost` keep working) |
| `other` | Anything else (also used for unknown kinds) |

Loopback addresses (`localhost`, `127.x.x.x`, `::1`) are not blocked, so local models (Ollama, LM Studio) keep
working: nothing leaves the device.

**Native Ollama command (desktop).** `ollama_fetch` (src-tauri/src/ollama.rs) lets the Ollama provider skip the web
view's CORS rules. It is not a general proxy and does not widen the assistant's web tools (`web_get` still refuses
every private address): it accepts only `GET`, `POST` and `DELETE`, only paths under `/api/` and `/v1/` (no `..`),
only the headers `Authorization`, `Content-Type` and `Accept`, and only hosts that are this device or the local network
(loopback, private, link-local and unique-local addresses, `localhost`, `*.local`, single-label names) over http or
https, or `ollama.com` / `*.ollama.com` over https with public addresses. Names are resolved natively and every address
must suit the class of the host, so a name that points somewhere else is refused. Redirects are not followed, there
are no cookies, and the request size and response size are capped at 64 MiB. Offline mode does not stop links you click from opening in your browser; that
is controlled by *Ask before opening links*.

**For developers:** call `app.network.allowed(kind, url?)` or `app.network.assert(kind, url?)` (throws
`NetworkBlockedError`, `code === "offline_mode"`) before any outbound request. The policy is the pure module
`app/src/core/network.js`.

## Web access for the assistant

The tools `web_search`, `fetch_page` and `download_image` are **off by default** and are the only way the assistant
reaches the internet itself (apart from the AI provider and MCP servers you add). Offline mode blocks them too (kind `other`).

| Protection | How |
| --- | --- |
| Approval | Every call asks per domain (once, always for this domain, decline). Not skipped by Auto mode or the per-tool *Always allow*. |
| SSRF | Only `http` and `https`; no user name or password in the address; `localhost`, `*.local`, `*.internal`, single-label names, private, loopback, link-local, CGNAT and reserved IPv4 and IPv6 literals (also IPv4-mapped and decimal, hex or octal spellings, which the URL parser normalizes) are refused. IPv6 addresses that carry an IPv4 address are judged by that address (NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, IPv4-compatible); Teredo, local-use NAT64, site-local and discard-only IPv6 ranges are refused. The desktop `web_get` applies the same rules to every resolved address. Every redirect hop is checked again. |
| No identity | `credentials: "omit"`, no referrer, no custom headers, no cache. |
| Limits | Size (declared and read), pixels, timeout, redirect count; all configurable. |
| Images | Detected by magic bytes (PNG, JPEG, GIF, WebP), never by name or `Content-Type`; SVG and other types are refused; width times height is capped. |
| Prompt injection | Results are wrapped in `<untrusted_web_content>` with a data-not-instructions notice; a fake closing tag inside is defused. |
| Lists | Allowlist (no prompt) and blocklist (always refused) with subdomain matching. |

Known limits: a browser cannot read the target of a redirect (opaque redirect), so there the final address is checked
after the request and the body is dropped when it is private; the request to the first redirect hop may already have
been sent, though without cookies. The browser also cannot resolve DNS, so a public name that points to a private
address (DNS rebinding) is not detected; the web view's own cross-origin and private-network rules still apply. In
the desktop app plain GETs use the native `web_get` command instead, which resolves the name itself, refuses the
request when any resolved address is not public, connects to the checked address and returns redirects unfollowed,
so both gaps are closed there ([vibe-files.md](vibe-files.md#native-web-reading-and-keyless-search)).
Wrapping reduces but cannot remove prompt-injection risk.

**For developers:** `app/src/vibe/web-access.js` (guard, fetch, extraction, backends; pure and injectable) and
`app/src/vibe/web-hosts.js`; tests in `tests/vibe/web-access.test.js`.

## Scraping, crawling and API requests

`scrape_page`, `crawl_site` and `http_request` reuse the web access guard (http(s) only, no private or local targets
after every redirect, no cookies or credentials, size and time limits, results wrapped as untrusted). Additionally:

- **crawl_site** stays on the start URL's origin (optionally under a path prefix), reads `robots.txt` first and obeys
  it (group `OpenFini`, else `*`), waits at least 1 s between requests and at least the site's `Crawl-delay` (capped at
  10 s), and stops at hard caps (25 pages, depth 3, 120,000 characters). Every crawl is approved on its own; there is
  no "always allow".
- **http_request** only reaches hosts on *Web access ▸ API domains*, never follows redirects, refuses `Cookie`, `Host`,
  `Origin`, `Referer` and proxy headers, and asks for approval on every call. The allowlist is the boundary: data the
  model has can be sent to an allowlisted API, so list only services you trust with it.
- **run_code** runs JavaScript in a fresh Web Worker whose network, storage, import and worker globals are removed from
  the global object and its prototype chain, under the app's Content-Security-Policy, and terminated after at most 30 s.
- **clipboard_read** asks every time; the text is treated as untrusted.
- **Knowledge base** sources are indexed on this device. Embeddings are computed by your configured embedding provider
  when one is set (the chunk text is sent to it); without one, retrieval is BM25 with no network at all.

## Terminal access for the assistant

Off by default and only in the desktop app (*Settings ▸ Artificial intelligence ▸ Terminal*). `run_command`:

- runs **one program with an argv**, never through a shell (`sh`, `bash`, `cmd`, `powershell` and friends are refused
  in JavaScript and again in Rust, `src-tauri/src/proc_cmds.rs`), so there is no interpolation, piping or globbing;
- must name a program on the **allow list** and not on the **deny list** or a **deny pattern** (all editable; deny wins);
- runs only in a folder you opened with File ▸ Open Folder **and trust**, checked in Rust after resolving `..` and
  symbolic links;
- has a time limit (default 60 s, at most 10 min) and an output cap (default 256 KiB); output streams into a panel with
  **Stop**, and aborting the chat ends the program and everything it started;
- asks for approval on **every** call by default, showing the exact argv and folder
  ([other choices](#programs-and-the-terminal));
- is recorded in the AI log like every tool call (arguments only with verbose logging) and in the log of programs.

Limits: an allowed interpreter or build tool (`node`, `python`, `npm run`, `cargo build` with build scripts) can run
arbitrary code as you; the allow list cannot make that safe, only your approval can.

## Programs and the terminal

Decision: [ADR 0037](adr/0037-project-processes-and-trust.md). Desktop app only; the browser build starts nothing. **There is
no sandbox:** a program you allow can do everything you can, including changing the files these settings are stored in.

**What starts programs.** One host (`src-tauri/src/proc.rs`) for terminals, the console, commands of the assistant and tunnels;
LaTeX uses its process control. It ends the whole process tree on *Stop*, when the program itself ends, when the page reloads or
the window closes, and when OpenFini quits or crashes (Windows: job object; Linux and macOS: session, process group and a
watchdog). Not covered: a Unix program that detaches into its own session and loses its parent; programs inside a WSL
distribution, which Windows does not count to the tree.

**Folders.** Rust keeps the list of folders; only the native folder picker and open requests of the operating system add one. The page
sends an id. A folder starts untrusted.

**Settings** (*Settings ▸ Security and privacy ▸ Programs and terminal*). The defaults are the safe choice. You can loosen each one:

| Control | Default | Loosened: what it exposes |
| --- | --- | --- |
| Ask before programs run in a new folder | on, asked when something first wants to run | Programs can start in every folder you open, also in one you downloaded and did not check. |
| Commands of the assistant | ask every time | *Once per command*: runs again without a question until the command or its script changes. *Unless on my list*: commands on your list run without asking. *Never*: a manipulated web page or file could make the assistant run any allowed program. |
| Only known environment variables | on, plus names you add | Every program can read all your variables, including passwords and keys stored there. |
| Development servers on this computer only | on | Other devices in your network can open development servers and what they serve. |
| Log of programs | on | You cannot look up later which programs ran and who started them. |

- **Who can change them:** trust and anything looser need your answer in a native dialog with a fixed text, which the page cannot answer. The
  assistant has no tool for these settings, and computer use refuses OpenFini's own windows. The files (`native/` in the app's
  data folder) are excluded from the page's file access.
- **Second windows ask the main window.** Only the main window may use the computer and run the MCP server. A second window sends its
  question through the desktop side (`native_door.rs`), which adds the name of the asking window itself, so a page cannot pretend to be another
  window. Website previews, extensions and custom tools run in frames without the app's origin and have no way to this door.
- **Approvals bind to content.** The desktop app describes a command and starts it only with the single-use ticket of that description, if a
  SHA-256 over the program path, arguments, folder and the file behind the command is unchanged: `package.json` for npm, pnpm, yarn and bun, a
  makefile, `Cargo.toml`, `deno.json`, or the script given to an interpreter. Files that those load in turn are not covered.
- **Terminal input.** Opening a terminal returns a random key to the view that opened it. Typing needs the key; no tool, extension or preview gets
  it. Pasting several lines asks first when the shell would run them at once.
- **Ports** are read from the system's list of sockets, about once per second. A command that listens on a network address is stopped then, so
  it can be reachable for about a second. In your own terminal you get a warning.
- **The log** (`native/programs.jsonl`, 2 MB plus one older file) holds time, folder, command, who started it and how it ended, never output or what
  you type into a terminal. Values that look like secrets are hidden. Changes of trust and settings are always recorded, and so is clearing the log.
- **What relies on the page:** telling your commands from the assistant's, and showing the approval question. A page taken over by an
  attacker could skip that question in a trusted folder. It could not give trust or loosen a setting.

## Apps built in the Vibe Studio

Decision: [ADR 0041](adr/0041-vibe-app-builder.md).

- **The preview stays a sandbox.** An app runs in a frame with an opaque origin: no access to OpenFini's page, storage, keys, files or tools.
  Two kinds of messages leave it: SQL for its own database, and error reports. The host reads fixed fields, answers only frames it
  registered, and gives each one the database of its own project. The network is not blocked unless offline mode is on.
- **The database** runs in a worker without access to files: no other databases can be attached, at most 10,000 rows per result, 64 MB in all and
  15 seconds per statement. It is not sent to the model and not published. It is part of the `.ofini` file, so sharing the file shares the data.
- **Error texts are data.** They are cut, cleaned of control characters and known key formats, and marked as output of the app before the model
  sees them. A hostile text can still try to influence the model; approvals and undo are the barrier.
- **Plans.** Until you approve the plan of a new app, tools that change something are refused in the app itself, not only by instruction.
- **Apps with a server** follow [Programs and the terminal](#programs-and-the-terminal). The template listens on `127.0.0.1` only and refuses API
  requests from other websites. It has no sign-in: add one before you make it reachable for others.

## Files of opened folders

Decision: [ADR 0040](adr/0040-folders-on-disk.md). The page names a folder by id and a file by its relative path. Rust checks both on
every call (`src-tauri/src/workspace_files.rs`): no `..`, absolute, drive or UNC paths, device names or alternate streams, and the
resolved file must be inside the resolved folder, so symbolic links and junctions that lead out are refused. `.git` cannot be written. A
write names the version it replaces and is refused when the file changed. Opening a folder allows reading and editing it; programs still need [trust](#programs-and-the-terminal).

**Linked files of a single page** (`src-tauri/src/linked.rs`) are read-only. The page or a linked file already loaded must name the
file; outside the page's folder a native dialog asks. At most 25 MB per file, 100 MB and 500 files. From the web: https on every
redirect, no cookies, credentials or referrer, at most 10 MB per file, 50 MB and 200 files. Nothing runs outside the sandboxed preview.

| Control (*Settings ▸ Code studio ▸ Folders and files on disk*) | Default | Changed: what it means |
| --- | --- | --- |
| Edit opened folders on disk | on | Off: a copy inside the document; the folder is never written. |
| Load the files of a single page | on | Off: only the page itself is read. |
| Load linked files from the web | on | Off: no server learns that you opened the page. |
| Assistant may read files with keys | off | On: `.env`, private keys and similar files can be sent to your AI provider. |

The last one covers the assistant's file tools. A command you approve can still print such a file.

### Terminal in the Code studio

The *Terminal* tab offers your shells and a console without a shell ([ADR 0025](adr/0025-code-studio-terminal.md)). You type and start everything
there, so there is no approval per command; the folder still needs trust. The allow list, deny list and deny patterns of
*Settings ▸ Artificial intelligence ▸ Terminal* apply to the console, not to a shell. Shells also get `SSH_AUTH_SOCK` and similar names, so `git push` can use
your key agent. History of the console stays in memory.

Computer use (screen and input control of the OS) is not built; see [ADR 0023](adr/0023-computer-use.md).

## Models on this device

*Private AI on this device* ([guide](local-models.md), [ADR 0042](adr/0042-local-models.md)) downloads the llama.cpp server and a model after
a click. The catalog with addresses, sizes and SHA-256 checksums is compiled into the app; the page can only name an entry. Downloads use
https and the hosts of the catalog, also after redirects, and never a private address. A file gets its final name only after its size and
checksum matched, otherwise it is deleted. The engine runs under the process host with the reduced environment, listens on 127.0.0.1 with
a new port and a new random key per start, and is stopped if it ever listens to the network. The page never sees the port or the key, only
chat requests are passed on, and requests are not logged. The engine lies in a folder the page cannot write to. The assistant has no tool to download, start or delete models. The engine is
native code that reads model files, so only files that match the catalog are opened.

## Local file access for the assistant

Off by default and desktop only. The assistant can only touch folders the person picked in the native folder dialog,
which the desktop process opens itself (the page cannot grant a path). `src-tauri/src/fileaccess.rs` canonicalizes
every path and refuses anything outside a grant, including `..` and symbolic-link escapes, refuses writes in read-only
grants, through symbolic links, to multiply hard-linked files (Unix) and to the granted folder itself, writes through a fresh temporary file created exclusively (a file or symbolic link planted at a temporary name is never followed), and appends
every access to an audit log without file contents. Every listing, read and write is approved in the chat; file text
is wrapped as untrusted data. Details and limits: [vibe-files.md](vibe-files.md).

## Computer use for the assistant

Off by default and only in the desktop app on Windows and macOS (*Settings ▸ Artificial intelligence ▸ Computer use*;
[vibe-computer-use.md](vibe-computer-use.md), [ADR 0023](adr/0023-computer-use.md)). The assistant can take
screenshots of the screen and, with your permission, use the mouse and keyboard in other apps. This is the most
powerful thing the assistant can do, so the rules are stricter than for any other tool.

**What the desktop side enforces** (`src-tauri/src/computer.rs`, on every call, whatever the page sends):

- **A session grant from a native dialog.** Only the desktop app opens it; its text is fixed in the app and states
  the scope, the time limit, that screenshots go to the AI provider you chose and are not stored, and how to stop.
  You answer *Allow control*, *View only* or *Don't allow*. Without a grant every command fails.
- **Scope, time and budget.** A view-only grant never allows input. A grant ends after its time limit (at most 60
  minutes), allows 600 input actions in total, at most 120 per minute and one per 100 ms.
- **Stop and pause.** The always-on-top indicator has **Stop**; **Ctrl+Alt+Shift+Esc** is a global hotkey while a
  session is active; **Esc** pauses input until you resume. In a session where you allowed low-risk actions without
  asking, moving the mouse pauses as well.
- **No self-approval.** Input into OpenFini's own windows is refused (approval cards, dialogs, the indicator), so the
  assistant cannot click *Allow* for itself.
- **Deny list.** Password managers, authenticators and security settings are blacked out in screenshots and refuse
  input; you can add apps and window-title words (not while a session is active), and restrict input to an allow
  list. On Windows, elevated windows are refused with an explanation (UIPI would drop the input silently).
- **No typing into sign-in or payment windows** (judged by the window title: a heuristic).
- **Caller check.** The commands are in a capability of the main window only (`capabilities/computer-use.json`) and
  check the calling window's label again; the indicator window may only read the status, pause, resume and stop.
  A second app window asks the main window, which passes on a short list of calls and checks again that a person
  approved the action or that the session allows it ([more than one window](vibe-computer-use.md#more-than-one-window)).
  Code that already runs in OpenFini's own pages could claim an approval, as it could in the main window; the grant,
  the limits and the deny list are checked natively in both cases.
- **Action log.** Every grant, screenshot and action is appended to `computer-use-audit.jsonl`; screenshots and typed
  text are never written to it.

**What the page enforces** (`app/src/vibe/tools/computer.js`, `computer-policy.js`):

- Every input action asks for approval in the transcript, in every approval mode, with no "Always allow". Only a
  session you started in the settings with the opt-in runs clicks, scrolling and navigation keys unasked; typing,
  shortcuts, Enter and drags always ask. The assistant cannot request that opt-in.
- The first input action after a grant is not run; the model has to take a screenshot and send it again.
- Text that looks like a card number, an IBAN or an API or private key is refused.
- At most 40 input actions per request (setting), repeats are stopped, and a screen that does not change is reported
  to the model.
- The tools are not offered to the model in the browser build.

**Prompt injection.** Anything on screen becomes model input: a web page, a mail or a chat message can contain text
written to steer the assistant. Every screenshot result is labeled as untrusted data, and the system prompt says that
only your chat messages are instructions and that on-screen requests must be reported to you, not followed. This
lowers the risk and does not remove it; the per-action approval is the control that holds. Read each approval before
you allow it, and do not use the "without asking" option on pages you do not trust.

**Limits, stated plainly.** Screenshots contain whatever is visible (other people's messages, notifications, private
documents) and leave your device for the model provider. Password fields cannot be detected, so "never type secrets"
is a policy the model follows plus the checks above, not a guarantee. Clicks can do irreversible things (send, buy,
delete) and OpenFini cannot undo them. The per-action confirmation runs in the page: a compromised web view inside an
active session with the control scope could send input without asking; it could not start a session, widen its
scope, outlast its time limit, or act while paused. Not supported on Linux. Real control of a desktop has not been
verified end to end yet ([known-limits.md](known-limits.md)).

## Voice control

*Talk* ([vibe-voice.md](vibe-voice.md)) runs the same functions as the menus, and spoken requests use the same chat, tools and approval
settings as typed ones. Voice only adds questions. Threats: other people in the room, sound from films, and the app's own voice.

- **Off by default.** The microphone opens with a press and closes after one sentence. An open microphone is a visible choice and ends
  after two minutes without speech. After a spoken command that needs an answer, it opens once more, visibly.
- **Risky commands ask**: delete, share, publish, send, overwrite, settings, plugins, and every command with a stricter class in the
  capability registry. The confirmation is a whole sentence with the verb and the name of the thing, spoken after the question appeared
  and within 20 seconds. "Yes", other names, negations and longer sentences do not count (`vibe/voice-risk.js`).
- **Approvals of the assistant** work the same way: "allow *summer*" for the branch "summer". Command lines, code, computer use, plugins
  and MCP tools, and questions without a name, need a click. "No" always works.
- **Questions of the assistant** ("Shall I …?") are never answered by agreement alone: "Okay", "Yes", "sure" and their German forms do not
  count, not even when an option has that name, because a recognizer can write "Okay" for another word, also for "undo". When the
  question is about sending, buying, deleting, publishing, sharing, overwriting or accepting, the answer has to say so ("yes, send it") or
  be a no; everything else needs a click. This also holds for computer use and with *Auto-apply*. The voice chat in the composer does not
  send a bare "Yes" by itself.
- **A question nobody answers** (level *Work through*) is noted, and the run goes on with an assumption. That assumption is never a
  permission: each tool asks again by its own rule (`vibe/session.js` ▸ `#policy`), and the run waits for the click. What publishes,
  pushes, writes to other people, runs a command or touches files asks on every call, in every mode, also inside `run_plan` and custom
  tools; scripts cannot call such tools at all. The word list in `vibe/grave.js` only words the note.
- **Buttons of dialogs** follow the same rule, except those that only close, go back or go on.
- **Sound that does not count.** No confirmation is taken while a video, sound or the timeline plays in the app, or when the sentence
  began while the app was speaking. The app drops sentences that repeat its own words, and never speaks the sentence that confirms.
- **Dictation** never writes into password fields, and text fields get dictated text only after the person put the cursor there.
- **Offline mode** blocks recognition that needs an online service.

What remains: a person in the room can say the full sentence, as they could press the key. Harmless, undoable commands can be triggered by
a film in another program while the microphone is open.

## MCP server for coding agents

Off by default and desktop only for the HTTP server (*Settings ▸ Artificial intelligence ▸ MCP server*;
[mcp-server.md](mcp-server.md)). It lets agents such as Claude Code read and, if you allow it, change open documents
in every studio. `src-tauri/src/mcp_server.rs` binds the loopback address only (`127.0.0.1`, and `[::1]` on the same port
when the system has IPv6), closes connections from any other address, and checks every request before the page sees it: the
`Host` header must name this computer and port (DNS rebinding), a request with an `Origin` header other than the app's
own is refused (web pages, CSRF), the body must be `application/json` with a `Content-Length` of at most 4 MiB, and
`Authorization: Bearer` must carry the 256-bit token of a connection (only its SHA-256 is kept; constant-time comparison with every known one). Only the main window may start, stop
or answer the server. Each agent has a connection with a token of its own; what a program calls itself decides nothing. It is
approved per document in a dialog (deny, read, read and change) and sees only the documents it was allowed, plus the one
in front while undecided, which asks. A permission profile per agent sets the rest: look only, work with me (default), free in chosen
documents, free. The free ones need a confirmation, end within a day at the latest and do not carry over to a new connection. Saving files,
steps without undo, internet, sending and publishing ask each time; internet, sending and publishing do so in every profile. Settings, keys, memory, shell, other files,
screen control, extensions, other agents and the permissions themselves are not reachable in any profile; a tool that is not in the
table `engine/mcp/policy.js` is not offered. A project that is a folder on disk is changed on disk, which the question says.
Changes are one undo step named after the agent, listed with *Undo* in the settings and in the AI log, and refused when somebody else changed the document since the agent looked.
Forgetting a connection ends its token, its sessions and waiting calls at once. The setup with the token is shown once; afterwards it is only in the
settings of the program, where OpenFini cannot protect it. The one token that programs shared before 1.4.0 goes on as *Earlier connection*, without
its old permissions, until you forget it; only this one is also in the endpoint file for `ofini mcp`, which is created with user-only permissions and
removed when the server stops. `ofini mcp --file` serves only the file named on the command line, read-only unless `--write`, and
writes through an exclusively created temporary file renamed over the original. Document text is untrusted for the
agent too; OpenFini cannot stop an agent from obeying text it reads, so review its changes.

A permission is checked again right before each change, and a yes counts for one call and one state of the document. Files whose names stand for
keys and passwords (`.env`, `id_rsa`, `.git-credentials`, `.aws/`, `secrets.json`, …) are closed to agents. In a folder on disk, files that other programs
run ask each time: every file and folder whose name starts with a dot, except a few harmless ones, and known names such as `package.json`,
`Makefile` or `CLAUDE.md` (`engine/mcp/files.js`). The check and the tool use the same normalized path; names are compared without case, invisible
characters and look-alike forms (Unicode NFKC), and a path that is too long or unclear (a short name such as `ENV~1`, a colon) is refused. A link
between a design and a website does not touch files with keys or, in a folder on disk, files that other programs run, also when it syncs later. A
link that an agent made stops in both directions while that agent may not change the design and the website (denied, read only, paused,
blocked, forgotten); link them again to make it yours. A website that an agent changed has no internet in its preview and works on a copy of its
data until you allow it. That ends when an agent changes the website again, when a link carries an agent's part of a design into it, and when files get
back what they once held: undo by the agent or on its card, undo and redo in the editor or of the assistant, checkpoints, Git. An agent always
tries a page out without internet and on a copy of its data.

Undo steps, versions and the activity of agents have limits of their own. Before an agent's change OpenFini saves a version of the document when the
undo history is more than half full (in bytes) and you made steps since the last such version; if that fails, nothing is changed. No agent
can remove this version except by a newer one of the same kind, which is made only after you worked on the document again; the last ten of a
document stay. Your own versions replace them when you reach the limit of 30 for a document.

What this does not cover:

* Files are judged by their names. Keys in a file with an ordinary name are readable, a program with its own file names without a dot is not
  known, and ordinary source files of a project you build and start yourself run too: look at the changes first.
* The preview without internet blocks requests, frames, navigation, windows, forms and downloads. It does not cover WebRTC and DNS prefetching, which
  browsers do not put under a content security policy. *Open in browser* shows the page with your browser's rules and with internet.
* *Pause* stops waiting calls and scripts between their steps. A single tool that already runs finishes; its change can be undone.
* One call that adds more to the undo history than its limit (96 MB) allows can push out your oldest steps. A version is saved
  before a call only as described above, so with a history that is less than half full there is none.
* Steps you make while an agent's call runs are told apart by the mouse, pen or keyboard event they come from. What such an event only starts
  (a dialog, a file that loads, a delayed save, an edit inside the website preview), and what you change with the mouse wheel, can end up in the agent's step, and is undone with it.
* A design that you linked to a website yourself writes its code there after each change, also after one by an agent that may change only the design.
* A link or chart that an agent made belongs to the document it was made with (its id in the `.ofini` file, which copies of the file share). For
  another document, link the design again; *Refresh chart data* finds the spreadsheet by its name. While OpenFini has not loaded the
  permissions of agents (MCP server off since the start), a link made by an agent waits.
* In a shared room nobody sees whether a person or their agent wrote a change. The first live change of a website that arrives from the room takes
  the internet and the saving from your preview, like a change by an agent. After you allow it, later changes from the room stay allowed.
  Images and other binary files, and deleted files, are not sent live. A website you open from a room brings its mark along if the sender's copy
  has one; otherwise protected mode applies.
* Another program that runs as you can read the token files of your agents, or take the server's port after OpenFini ends. `ofini mcp` sends nothing
  when the app that wrote the address no longer runs. It recognizes the app by its process id only: when OpenFini crashed and the system gave
  that id to another program, this is not noticed, and the token goes to whatever listens on the old port. Programs set up with an address instead of `ofini` do not check it at all.

## ZIP files

Every ZIP OpenFini unpacks is read with limits, because the ZIP library allocates what each entry header declares:
Office packages, extensions, VS Code extensions and repository ZIPs go through `engine/office/zip.js ▸ readZip` (entry
count, size per entry and in total; names with `..`, `.`, a leading `/`, a drive letter or a backslash are skipped, so
nothing can land outside the project); `.ofini` documents are capped at 100,000 parts, 1 GiB per part and 2 GiB in total
(`core/ofini.js ▸ OFINI_LIMITS`); skill packs unpack only their small text files; KRA, ORA and Sketch skip entries
above 256 MiB.

## App lock
An optional passphrase lock screen, on start, after a chosen idle time, when the window is hidden, or on demand
(*Lock OpenFini*, `Ctrl+Alt+L`, also in the OpenFini menu).

With the lock on, these are **encrypted at rest** on this device: the autosaved session, the recent-files list and
the stored copies behind it, stored AI API keys, Vibe chats, recent and saved prompts. The encryption is the same WebCrypto vault as the AI
key passphrase: PBKDF2-SHA256 (250,000 iterations) derives an AES-GCM-256 key; the key lives only in memory while
unlocked and is dropped when the app locks.

Honest limits:

* It protects **data stored on this device** (another person using the computer, a copied or backed-up profile). It
  does not protect against malware, a compromised OS or someone with access to the running unlocked app.
* Open documents stay in memory while the app is locked; the lock screen covers and disables the interface.
* Documents you saved as files are **not** encrypted. Settings are not encrypted either (they contain no secrets).
* A forgotten passphrase cannot be recovered. The lock screen offers to delete the protected data and remove the
  lock; your saved files are untouched.
* The lock screen is a convenience layer in the page: someone who can edit the app's local storage can remove the
  screen, but the encrypted data stays encrypted.

## Opening untrusted files: protected mode

*Protected mode for files from outside* (on by default): a website project that you open from a file or folder
starts with preview scripts **off**. A banner in the preview offers *Enable scripts* for that project in this
session. Projects you create in OpenFini are trusted. Browsers and web views do not tell us whether a file came from
the internet, so every website project opened from a file is treated as outside. The existing *Run JavaScript in the
preview* setting still switches scripts off everywhere. The preview is sandboxed either way (see SECURITY.md).

## Links

*Ask before opening links in your browser* is honored in the website preview, Vibe chat links (which can come from
the model), help links and About. Only `http(s)`, `mailto` and `tel` links are ever opened.

## Privacy tools

Clear recent files, the autosaved session, logs, added fonts, AI data, extension data (the data extensions saved;
the extensions stay installed) and **all local data** (type `DELETE` to confirm; also removes the lock, AI keys and the
offline copy of the app, then reloads). *What OpenFini stores* lists every kind of stored data with its size and can
be saved as JSON: keys, descriptions and sizes only, never values or file names.

## Integrity self-check

*Check app files* compares the files this page was served with against the hashes recorded in the build's
`sw.js` precache manifest (12 hex characters of SHA-256 per file). It finds damaged downloads, stale caches and
half-applied updates. It is only available in release builds (the development server has no manifest) and it
cannot detect a server that serves modified files **and** a matching manifest: for that, compare the installer or
archive with `SHA256SUMS.txt` from the release page. By default libraries under `vendor/` are skipped (tick the box
to include them).

## Safe mode

Start with `?safe=1` (*Troubleshooting ▸ Restart in safe mode*): no session restore, extensions off, AI off, and your
saved settings are not applied (defaults are used). Nothing is deleted; changes you make to a setting in safe mode
are merged into your saved settings. See [troubleshooting.md](troubleshooting.md).

## Collaboration rooms

Rooms (chat, comments, presence, files, versions shared with others) are described in [collaboration.md](collaboration.md);
the design decision is [ADR 0010](adr/0010-collaboration-e2e-relay.md). In short:

* **End-to-end encrypted.** Every frame is AES-GCM encrypted with a room key derived (HKDF) from a 256-bit secret that
  travels only inside the invite code's URL fragment, and signed with the sender's per-session ECDSA key. Replays,
  reordering, tampering, forged senders and frames from outside the room are rejected (tested).
* **What the relay sees**: IP addresses (or the reverse proxy's), the room id, how many members are connected, frame sizes
  and timing. **What it cannot see**: nicknames, messages, comments, files, cursors, documents.
* **What a malicious member can do**: read everything while in the room, post within their role (viewer, commenter,
  editor), send junk (validated and rate-limited), send files (allow-listed types, 25 MB cap, never opened without your
  click, website scripts stay off). They cannot impersonate others, change roles or make your app render HTML.
* **Verification**: compare the six verification words (*Collaboration ▸ People*) out of band. Different words mean you
  are not in the room you think.
* **Removal and leaving rotate the key** (new secret and room id, wrapped per member with ECDH), so a removed member
  cannot read what follows. There is no per-message forward secrecy, and a compromised device of any member exposes the
  room.
* **Nothing secret is stored**: invite codes and keys stay in memory; logs redact invite codes; settings profiles
  (`.ofprofile`) contain neither your collaboration identity nor rooms. Your nickname, color and picture are stored on
  this device only. Stored versions are encrypted by the app lock like the autosaved session.
* **Desktop CSP**: `connect-src` allows `ws:` and `wss:` so you can reach the relay you enter (a CSP cannot be changed at
  runtime; `https:` was already allowed). Offline mode blocks every relay that is not on this computer.
* *Settings ▸ Security and privacy ▸ Collaboration* shows the current room and has a one-click *Leave room*.
* **Edit together (beta)** ([ADR 0011](adr/0011-live-editing-sync.md)): live edits are ordinary encrypted, signed room
  messages. Receivers drop ops from viewers and commenters (role check before use), validate every op against a strict
  schema (ids, field names without `_`/prototype keys, JSON-only values, size and depth caps, clock range) and rate-limit
  senders. A shared document opens only after a click and a confirmation; it is marked untrusted like any received file
  (website scripts stay off). An editor can still change or delete content within the rules; automatic pre-merge versions
  and *Versions* keep earlier states on your device.
* **Relay on a network** (`--lan`): binds every interface only when asked and prints a warning; rooms still need their
  access token; it serves the app as static files (path traversal and symlinks out of the app folder are refused), allows
  pages it served itself only for IP-literal or `localhost` hosts (no DNS rebinding), answers `GET /info` (version and LAN
  addresses) with CORS only for allowed origins. Its self-signed certificate (`~/.openfini-relay/`, private key mode 0600)
  is accepted per device after comparing the printed SHA-256 fingerprint. Join links carry the invite code in the URL
  fragment (never sent to servers) and the app removes it from the address bar; a join link or its QR code is as
  sensitive as the invite code.

## Third-party code and known advisories

Vendored libraries are copied into `app/vendor/` (see [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) for licenses). They
are checked against the GitHub Advisory Database (`gh api "advisories?ecosystem=npm&affects=<package>@<version>"`); re-run
the check whenever one is updated and update this table.

| Library | Pinned version | Advisories affecting that version | Checked |
| --- | --- | --- | --- |
| Shoelace (`@shoelace-style/shoelace`) | 2.20.1 | none | 2026-10-21 |
| Lit (bundled in Shoelace) | ^3.2 | none | 2026-10-21 |
| CodeMirror 6 (`@codemirror/view` and siblings) | 6.43.x | none | 2026-10-21 |
| KaTeX | 0.19.0 | none (older 0.15 and below have several) | 2026-10-21 |
| pdf.js (`pdfjs-dist`, legacy build) | 6.4.299 | none | 2026-10-21 |
| fflate | 0.8.3 | none | 2026-10-21 |
| polygon-clipping | 0.15.7 | none | 2026-10-21 |

`npm audit` (all and `--omit=dev`) reports 0 vulnerabilities for the build tooling. The Rust crates are tracked by Dependabot
(`.github/dependabot.yml`: npm, cargo and GitHub Actions, weekly, grouped); `cargo audit` is not part of CI.

Code scanning (CodeQL for JavaScript, Rust and Actions) runs on every pull request and weekly. Do not dismiss an alert without a
comment that explains why the code is safe; prefer restructuring so the analysis understands it. The shared helpers for
the usual findings: `scriptLiteral` (`engine/web/local-serve.js`) for data placed in generated `<script>` code,
`stripTags` / `stripComments` / `stripElements` (`engine/web/strip.js`, repeat until stable) for markup removed from
plain text, `sanitizeHtml` (`engine/web/markdown.js`) for HTML that is rendered, and `vibe/oauth-pending.js` for sign-in
data that must survive a web redirect.

Local website preview (`src-tauri/src/preview_server.rs`, `app/src/engine/web/local-serve.js`): files and folders whose name
begins with a dot (`.env`, `.git`, `.npmrc`) are answered with 404, except `.well-known`. Otherwise a script in the website, or
another device while the preview is open to the network, could read the keys of the project.

## Text from others and the interface

The interface is built with `h()` (`app/src/core/util.js`). Its texts come from documents, websites, rooms, extensions and AI
answers, and in a damaged or hostile document a "text" can be an object (`"name": { "innerHTML": "…" }`), which then stands
where `h()` expects attributes. So `h()` itself refuses what is read as HTML or code, whoever calls it: `script`, `object`,
`embed`, `base` and `meta` elements, `on…` attributes that are not functions, `innerHTML`, `outerHTML`, `srcdoc` and
`cssText`, `javascript:` addresses, and a style text that loads something (`url()`, `image-set()`, `@import`, escapes). Code
that means it sets the property on the element (`frame.srcdoc = …`), where a reader of the code sees it. Tests:
`tests/core/h-guard.test.js`, `tests/journeys/hostile-document.journey.mjs`.

## Certificates of FTP and mail servers

`src-tauri/src/netio.rs` has no switch that turns a certificate check off (`rust/disabled-certificate-check`):

* A normal connection uses the system's TLS with its trusted certificates and the host name.
* When that fails, a second connection reads the certificate and breaks the handshake off. It cannot be used for anything else.
* The app says what is wrong (unknown, made for another name, expired) and shows the SHA-256 fingerprint. *Do not connect* is
  the answer when you press Enter or close the window.
* After *Trust*, exactly that certificate is accepted for this server. It is compared inside the handshake, and the server has
  to prove that it holds the key, before the first byte of the session. The FTP data connection has to show it too.
* A server that does not offer encryption is an error, never a reason to go on in plain text, and bytes that arrive between
  the consent to encrypt and the handshake end the connection.

The tests run all of this against a server on the same computer (`netio_testkit.rs`), on Linux, Windows and macOS.

## What the logs contain

The log never contains document contents. API keys (`sk-…`, `AIza…`, `ghp_…` and similar), bearer tokens,
credentials and token query parameters in URLs, `password=` style pairs, collaboration invite codes, e-mail addresses and
your user name inside file paths are removed **when an entry is recorded**, so they cannot reach the viewer, a report or a bundle.
Redaction is pattern based: an unusual secret format may slip through, which is why reports are shown to you before
anything is opened or saved. Logs stay on this device; a few recent errors are kept between sessions (clear them under
Privacy tools).
