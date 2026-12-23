# ADR 0041: Apps in the Vibe Studio: plan first, data in the project, bounded repair

- Status: Accepted (behaviour decided by the project owner, 2026-12-21; details below)
- Date: 2026-12-23
- Builds on: [ADR 0008](0008-vibe-hub.md) (runs and undo), [ADR 0037](0037-project-processes-and-trust.md) (programs and trust),
  [ADR 0040](0040-folders-on-disk.md) (folders on disk); concept: [vibe-studio-next.md](../concepts/vibe-studio-next.md)

## Context

The assistant could write websites, but it started building before the person had seen what it understood, nobody noticed when
the result failed at run time, and a generated app had nowhere to keep data.

## Decision

1. **Two kinds of apps.** *Simple*: HTML, CSS and JavaScript in the sandboxed preview, also in the browser version. *Node*: React
   with Vite and one small Node server, in a trusted folder on the desktop. A project is an app when it has `.openfini/app.json`.
   Both start from a template that already works (`appdata/templates.js`), with exact package versions.
2. **The plan is enforced, not requested.** `wantsPlan` (`vibe/plan.js`) recognizes a request for a new app in English and German.
   Then a gate in `session.js` refuses every tool that changes something, whatever the model calls, until the person approves
   the plan card. The edited version is what the model gets back; it is stored as `.openfini/plan.md`. After *Not now* other
   work goes on, but no app is created without a new plan. A missed request only means that no plan is shown; every change
   still follows the approval mode and can be undone.
3. **The data of a simple app is one file of the project**, `data/app.sqlite`. SQLite (WebAssembly, public domain; the npm package
   is Apache-2.0) runs in a worker of OpenFini, loaded with the first app that stores data. The page talks to it by messages:
   it has an opaque origin and no storage of its own. The host answers only frames it registered, each with the database of its
   own project, and passes on nothing but SQL, parameters, rows and error texts.
   Writing data is not an edit: it does not reload the preview, and undo of a run restores code and leaves data alone.
   The file is never sent to the model and never published. A published app brings the engine along and keeps each visitor's
   data in their browser.
4. **Errors go back in the same run.** When the assistant has finished and the run changed an app, OpenFini opens the app in a hidden
   frame with a *copy* of the data and collects errors, failed requests, missing files and a blank page; for Node apps it reads the
   server's output. Repairs stop after 3 rounds, after 150,000 tokens, or when an error was sent twice and is still there.
   They belong to the run, so Stop ends them and one undo takes back everything. Errors found at any other time are only shown,
   with *Fix it*: nothing is spent without a click.
5. **Error texts are data.** They are cut, freed of control characters, marks and known key formats, and put between marks with a
   sentence that says so. This lowers the risk of prompt injection and does not remove it; the approval rules stay the barrier.
6. **Only two commands** start a Node app: `npm install --ignore-scripts` and `npm run dev`. Each asks, through the process host.
   The app opens in the system browser: the desktop app's content policy does not frame `http://` addresses, and we keep it that
   way until the preview proxy of task V2.1.
7. **Seam for other agents:** `vibe/agent-driver.js`. A driver gets the messages, the tools and the approval function of a turn, so gate,
   write lock, change sets and undo hold for it as well. No driver ships yet.

## Alternatives

- *Storage inside the frame* (IndexedDB, OPFS): needs `allow-same-origin`, which would open OpenFini's own storage to the app.
- *An own database per browser profile instead of a project file*: the data would not travel with the project.
- *A preinstalled runtime such as WebContainers*: see the concept (license, isolation headers).
- *Asking the model for a plan in the prompt only*: models skip it; then changes happen before the person agreed.

## Consequences

- An `.ofini` file that is shared contains what was entered into the app. The user guide says so.
- The whole database is written after each change (at most 64 MB); fine for personal apps, not for large data sets.
- Rooms do not sync the data live. Each member works on their own copy until the file is saved.
