# ADR 0045: External agents work in every studio through a few tools and permission profiles

- Status: Accepted (by the project owner, 2026-12-23)
- Date: 2026-12-23
- Guide: [mcp-server.md](../mcp-server.md). Extends decision 7 of [ADR 0034](0034-proto-studio.md) and uses the registry of
  [ADR 0039](0039-capability-registry.md).

## Context

The MCP server knew only Proto designs. The assistant has more than 400 tools for all studios. Listing them all would fill an agent's
context before it starts, and many of them reach things an outside program must not touch. The server also had one question per
document and nothing between "read" and "change".

## Decision

1. **Providers.** The server (`engine/mcp/server.js`) is the protocol. The `suite` provider offers twelve tools that find, describe and run
   the assistant's tools, read state, take pictures and undo. The `proto` provider keeps the tools of the first version unchanged.
2. **One table decides.** `engine/mcp/policy.js` gives every tool one class: read, write, create, ask, or never. Tools from the capability
   registry bring their access class. An unknown tool is "never", so a new tool is closed until somebody places it.
3. **A tool gets a view of the app, not the app** (`mcp/runner.js`): the document of the call is the active one whatever tab is in front, only
   the agent's documents exist, settings cannot be changed, and a changing tool finds only its own document.
4. **Four profiles per agent:** look, work (default, as before), free in chosen documents, free. The free ones need a confirmation and an end
   (at most a day), and count for the live sessions only.
   Internet, sending and publishing ask in every profile.
5. **Answers belong to one call.** A question that is answered late is used by the repeated call, once. A "No" holds for ten minutes.
6. **Versions instead of locks.** Each document has a number that every change raises. The server remembers what an agent last saw and refuses its
   change when somebody else was there meanwhile. The check runs under the assistant's write lock.
7. **The same without the app.** `ofini mcp --file` runs the same tools on one file; what needs a person or a window is refused with a
   reason. `ofini app` is a small client of the running app and has no rights of its own.

8. **A token for each agent.** The person creates a connection for a named agent and copies its setup once. The app stores the SHA-256 of the
   token; the native server gets the list of hashes, finds the connection of a request and passes its id on. Permissions, documents, log, undo, pause,
   block and forget hang on that id. `clientInfo` is shown as the program's own claim. A session belongs to the token that opened it.
   A plain hash is enough: the tokens are random and 256 bits long.
9. **The old shared token becomes one connection**, *Earlier connection*, with the default profile. Its permissions were kept by self-declared names,
   so they do not come along; refusals do.
10. **Decided at the last moment** (security review of 2026-12-24). A permission is checked under the write lock, before each step of a script and
   after an answer, so *Pause* and *Look only* also stop what waits. A yes holds for one version of the document. Questions start on *No*.
11. **Some calls are stricter than their tool.** The runner looks at the input: files with keys are refused, files that other programs run ask
   (`engine/mcp/files.js`), comments ask while a room is open, icon searches ask when an online source is on.
12. **Services belong to the app.** What a tool creates and others use later (comments, Git, publishing, asset sources) is made with the real app
   (`core/real-app.js`), never with the view of a call; the view refuses to set anything it does not know.
13. **A website that an agent changed is shown without internet.** A policy inside the page cannot stop it from navigating away, so the page runs in
   a second frame that allows no other address (`ui/code/preview-frame.js`), with a copy of the app's data. What the person allows ends with the next change. `preview_interact` is a change and works on a copy of the app's data.
14. **Agents never push out what only the person can bring back:** undo steps, versions and the activity have limits of their own for agents.

15. **The guard and the tool see the same value** (second review, 2026-12-24). Paths go through the project's own `normalizePath` before they are
   judged, and what cannot be judged is refused. Names with a dot in front ask unless they are known as harmless, instead of an ever longer list.
   A tool that connects two documents checks both (`proto/code-link.js` checks at each read and write, so later syncs count too).
16. **The person's part is recognized by the person's events** (`core/person.js`): JavaScript in a page cannot tell which call a step belongs to, so a
   step made while an event of the person is handled is theirs. A false "theirs" only makes an undo refuse; the misses are listed in security.md.

## Consequences

- A new assistant tool reaches agents by placing its group or name in the table; tests list what is open and check that reading tools are read-only.
- "Free" is an explicit choice of the person, off by default, and ends by itself (owner decision).
- `ofini mcp` and `ofini app` need `OFINI_MCP_TOKEN`; the endpoint file alone no longer lets a program in, except for *Earlier connection*.
- A token lies in the settings of the program that uses it. Who can read that file can act as that agent, but as no other.
- The concept's "free in this project" became "free in chosen documents"; programs and folders of a project are not part of it. `ofini mcp --folder` waits: the rules of
  [ADR 0040](0040-folders-on-disk.md) (links, versions, trash, atomic writes) live in Rust and in the browser, and a third copy for Node is its own task.
