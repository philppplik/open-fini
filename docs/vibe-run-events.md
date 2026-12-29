# Vibe runs: states, ledger, queue (contract for the interface)

A run is one request of a Vibe chat, from the message to its end. The engine (`app/src/vibe`, `app/src/ai`) describes it
with a few plain objects. The interface (`app/src/ui/vibe`, the footer, the pill) reads them and calls the methods below.
This page is the contract: fields are added, never renamed or removed.

Everything is on the session and, for the active chat, on `hub.view` with the same names. After switching chats the view
sends `run`, `ledger`, `queue` and `parked` again, so a listener never has to ask for the first value.

## Run state

`view.on("run", (s) => …)`, current value: `view.runStatus`. For every chat: `hub.on("activity", ({ session }) => session.runStatus)`.

```js
{
  runId: "run_…",
  state: "calling",      // see the table
  since: 1767000000000,  // when this state began (ms)
  tool:  { id, name, label, note? } | null,   // the newest call that is still open; label is for people
  tools: [ … ],          // all open calls (looking tools run side by side)
  agents: [ { id, role, status, steps } ],    // sub-agents of this run; status queued | running | done | error | cancelled
  progress: { steps, ms, tokens, cost, done, total, limits: { steps, minutes, tokens, cost } },
  waitsFor: null,        // while a model has not begun to answer: { model, local, loading, since }; loading: a program on this computer loads it
  spent: { total, wait, first, rest, own, limited },   // ms: refused tries and pauses, until the first sign of an answer, the rest of it, OpenFini itself;
                         // limited: how often a limit was hit. Waiting for the person is in none of them
  reason: null,          // set at the end
  message: "",           // at the end: one translated sentence for the person
  canContinue: false,    // at the end: show "Continue" (view.continueRun())
}
```

| state | meaning | extra fields |
| --- | --- | --- |
| `idle` | nothing ran in this chat since it was opened | |
| `preparing` | tools, memory and instructions are put together | |
| `thinking` | the model is asked, or it thinks | |
| `writing` | the model writes text | |
| `calling` | a tool runs, see `tool` | |
| `agents` | only sub-agents work, see `agents` | |
| `checking` | OpenFini compares the result with the task ledger | `check: { round, max }` |
| `approval` | waits for a yes or no (event `approval`) | `name` |
| `question` | waits for an answer (event `ask`) or for the plan card | `question` |
| `network` | the service is busy or the network is away | `until` (ms), `attempt`, `category`: `rate_limit`, `overloaded`, `timeout`, `network`; `error`; `free`, `limit` (`day`, `minute`, `busy`); `short`: a pause of seconds that `retryNow()` does not end |
| `done` | ended, see `reason` | |
| `stopped` | the person pressed Stop | |

`progress.done` / `progress.total` count the points of the ledger (0 / 0 without one). `progress.ms` is working time:
waiting for the person or the network does not count. A limit of 0 means "no limit"; `cost` is US dollars or `null` when
the prices of the model are not known.

`reason`: `complete` (every point done and checked), `answered` (the assistant ended by itself and no points were written down: a reply or a small change), `question` (the reply ends with
a question), `incomplete` (points are open and the model did not get further), `budget`, `no_progress` (the same thing
failed or repeated), `error`, `stopped`. All but the first two have `canContinue: true`.

The old events (`event`, `done`, `error`, `status`, `fix`, `plan`) stay as they are. `done` results now carry
`reason` and `message` as well. New type in `event`: `{ type: "tool_note", id, notes: [string] }`, harmless mistakes in a
call that OpenFini corrected. After `{ type: "retry" }` the model writes its answer again: drop the unfinished text
since the last `step`.

Two more types in `event` are for display only: `{ type: "tool_call_start", id, name }` when the model begins to write a call
(its arguments are still on the way; only for known tools, at most once per id, and only from services that say so early),
and `{ type: "tool_call_dropped", id }` when that call did not arrive (cut off, not readable, stopped, another service took
over). Nothing runs, is approved, logged or counted because of them: the call itself begins with `tool_start`.

`{ type: "request", attempt }` follows a pause: the model is asked again. `{ type: "timing", wait, first, rest, limited, ok }` ends every
request to a model; `spent` adds them up.

`hub.describeTool = ({ name, input }, session) => string` may be set by the interface to give calls better labels
(for example `doing()` of `ui/vibe/now-text.js`). Without it the label is the tool name in words.

### Methods

| | |
| --- | --- |
| `view.continueRun()` | goes on after `canContinue`, with a fresh budget; also after a restart of the app |
| `view.retryNow()` | ends a `network` wait at once |
| `view.switchModel({ providerId, model })` | another model for this chat; a job in progress goes on with it. Only when the person asks |
| `view.abort()` | stops everything at once, also in every waiting state |
| `view.resumable` | `null`, or `{ goal, done, total, at }`: a run of this chat was interrupted (app closed, crash). Offer "Continue" |
| `hub.interrupted()` | `[{ id, title, at }]` of all stored chats with such a run |

## Task ledger

`view.on("ledger", (l) => …)`, current value `view.ledger` (`null` when the request needed none). It is stored with the chat,
outside the messages.

```js
{
  goal: "…",
  points: [ { id: "p1", text, status: "open" | "done" | "blocked" | "dropped", evidence: "", by: "assistant" } ],  // what must be true at the end
  steps:  [ { text, status: "pending" | "active" | "done" } ],   // the plan, same as the `plan` event
  decisions: [ { text, why } ],
  open: [ "…" ],                      // questions and loose ends the assistant noted
  parked: [ { id, question, options, assumption, answer? } ],     // questions that did not stop the run
}
```

## Questions

The `ask` payload is `{ id, question, options: [string], choices: [{ label, description? }], allowText, resolve(text) }`.
`options` holds the labels of `choices`. When `allowText` is false, offer the choices only.

In the level "Work through" a question is parked: event `parked` with the whole list, value `view.parked`. Show the open
ones at the end of the run: question, the assumption that was made, the choices. When the question is about sending, buying, deleting,
publishing or the like (`vibe/grave.js`), the assumption never agrees: it says that the thing was not done.
`view.answerParked(id, text)` hands in the answer: during a run it goes to the model at the next step, afterwards it
starts a run that adapts the result.

## Steering and queue

`view.on("queue", (list) => …)`, current value `view.queue`:
`[{ id, text, files: [{ name }], mode: "now" | "after", state: "waiting" }]`, in the order they are used.

| | |
| --- | --- |
| `view.steer(text, files?)` | "now": the model reads it at its next step; nothing that is done gets lost |
| `view.enqueue(text, files?)` | "afterwards": sent as a request of its own when the run has ended well |
| `view.queueEdit(id, text)`, `view.queueRemove(id)`, `view.queueMove(id, index)` | |
| `view.queueNow(id)`, `view.queueLater(id)` | change the mode of a waiting message |
| `view.queueStart()` | sends the first waiting message when no run is active |

A `now` message leaves the queue when the model gets it; then `message` is sent with `{ role: "user", content, steer: true }`.
After `stopped`, `error`, `budget`, `no_progress` and `incomplete` the queue waits: show it with a "Send" button (`queueStart`).
`send()` during a run is the same as `enqueue()`. The queue is stored with the chat; attached files are not kept over a restart
(`lostFiles: true`).

Messages with `auto: "check" | "continue"` come from OpenFini, not from the person. Show them as a small note, not as a
bubble (their text begins with `[Vibe check]` or `[Vibe continue]`).

## Suggested capabilities

`view.on("suggestion", (s) => …)`:
`{ id, kind: "mcp" | "model" | "extension" | "setting", name, reason, does, source, cost, privacy, open }`.
A card with a button. `open` is where the person sets it up: `{ settings: "ai.mcp" | "ai.models" | "extensions" | "ai.web", address? }`.
Nothing is installed or connected by the assistant or by the card itself. All fields but `reason` come from a list in the
app (`app/src/vibe/capability-list.js`); `reason` is text of the model.

## Settings (vibeStore.settings)

| key | values |
| --- | --- |
| `autonomy` | `"ask"` (ask often), `"balanced"`, `"through"` (work through); `null` follows the approval mode. Never changes what needs approval |
| `runMinutes`, `runSteps`, `runTokens`, `runCost` | limits of one run; `null` = the default of the level, `0` = no limit |
| `agentSteps`, `agentBudgetSteps`, `agentBudgetTokens` | as before, with higher defaults |

`maxSteps` is not used any more: the field in the Models panel should set `runSteps`, and the pill should use
`runStatus.progress`. All settings but the agent ones can be overridden per chat with `view.setOverrides({ autonomy, … })`.
