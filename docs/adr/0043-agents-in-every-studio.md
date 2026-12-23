# ADR 0043: External agents work in every studio through a few tools and permission profiles

- Status: Proposed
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
   (at most a day), and count for the live connections only: the name of an agent is self-declared and all agents share one token.
   Internet, sending and publishing ask in every profile.
5. **Answers belong to one call.** A question that is answered late is used by the repeated call, once. A "No" holds for ten minutes.
6. **Versions instead of locks.** Each document has a number that every change raises. The server remembers what an agent last saw and refuses its
   change when somebody else was there meanwhile. The check runs under the assistant's write lock.
7. **The same without the app.** `ofini mcp --file` runs the same tools on one file; what needs a person or a window is refused with a
   reason. `ofini app` is a small client of the running app and has no rights of its own.

## Consequences

- A new assistant tool reaches agents by placing its group or name in the table; tests list what is open and check that reading tools are read-only.
- "Free" is an explicit choice of the person. The owner may still decide to remove it: it is one row in `PROFILES` and in the settings page.
- The shared token stays a limit: a program that has it can pretend to be another agent and use that agent's document permissions. A token per
  agent needs a change of the native server.
- The concept's "free in this project" became "free in chosen documents"; programs and folders of a project are not part of it.
