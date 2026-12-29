# ADR 0039: One capability registry for commands, tools, MCP, CLI and docs

- Status: Accepted
- Date: 2026-12-22
- Concept: [suite-tools-and-skills.md](../concepts/suite-tools-and-skills.md#one-capability-registry) (task S1.1)

## Context

A function of OpenFini existed up to four times: as a command, an assistant tool, an MCP tool and a CLI command, each with its
own input checks, texts and undo handling. Nothing linked them, so nobody could say which commands an assistant cannot reach,
and a fix in one place was missing in the others. All tool definitions together cost about 88,000 tokens per request.

## Decision

1. **One definition per function.** `defineCapability` (`app/src/capabilities/define.js`) takes an id (`layout.page.create`), label,
   summary, keywords, an input schema (a small subset of JSON Schema), the access class, undo behavior, dry run, result shape,
   examples and one `run(ctx, input)` function. Definitions live in `app/src/capabilities/defs/<studio>/` and import only `core/` and
   `engine/`, so they also run in Node. A guardrail test enforces that.
2. **Adapters derive every surface** (`adapters/`): command and palette entry, assistant tool, MCP tool, `ofini` command, reference page.
3. **One runtime** (`run.js`) fills in defaults, validates, wraps a change in exactly one undo step, rolls a dry run back and returns
   `{ ok, summary, rev, … }`. Errors have a closed list of codes and carry candidates or an example, so a model can repair its call.
4. **References** (`refs.js`) are the same everywhere: `page:3-8`, `page:odd`, `page:inner`, `master:Chapter`, ids.
5. **Permission comes from the access class and is only ever tightened.** `read` runs freely, `write` follows the approval mode,
   `destructive`, `external` and `exec` always ask. Definitions are frozen. An extension's definition counts as `external` at least,
   whatever it declares. Document content, skills and imports cannot add definitions at all, and nobody can replace an existing id or
   tool name. Tools never mix access classes.
6. **Start-up stays flat.** `npm run capabilities` writes `commands.gen.js` (ids, labels, enabled states: the only start-up part) and
   `catalog.gen.js` (search words for the palette, loaded on demand). The code of a command loads when it first runs, so capability
   commands return a promise. A test fails when the generated files are stale.
7. **Older tool names stay** as aliases with their own schema, description and result (`add_page`, `reorder_pages`).
8. **Presets are data** (`presets.js`). OpenFini ships entries for everyone; people can import their own next to them (profiles, swatch
   books, rule sets that are licensed or too large to bundle). Entries are JSON checked against a schema, never code. Imported ids get the
   prefix `user:`, so they cannot shadow a built-in entry.
9. **Compact tool list**: at most 15 core tools plus 20 for the open studio, under 12,000 tokens (a test checks it); everything
   else through `find_tools` and `call_tool`. On by default since 1.4.0-beta.4:
   free and small models failed often with 440 tools in every request.

## Consequences

- New document functions are written as capabilities. Existing ones move over studio by studio;
  [capabilities.md](../capabilities.md) counts the commands that are not linked yet.
- A write must be synchronous inside its undo step. Slow preparation (decoding, building geometry, loading a module) goes into
  `prepare(ctx, input)`, which runs before the step; its value is the third argument of `run`. When the document changed in the
  meantime, it is prepared again, at most three times. `ctx.after(fn)` runs after the step, with a window only and never in a dry run.
- A result may hold pictures, `images: [{ mime, data }]` with base64 data: the assistant and MCP clients get them as pictures.
- The MCP adapter is ready, but no server offers Layout yet: the running MCP server still serves Proto only. Generalizing it is task S1.4.

## Alternatives

- **Generate commands from the assistant's tools.** The tools have no undo, access or window information and mix studios.
- **A JSON Schema library.** The subset is enough, and the validator existed already (now `core/json-schema.js`).
