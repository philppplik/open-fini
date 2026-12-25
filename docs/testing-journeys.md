# Journeys: tests that use the app like a person

A journey starts the real app in a headless Chromium-based browser and does what a person does: open a file, press keys,
click, save, open again. Unit tests (`npm test`) check the parts; journeys check that the parts work together. They need
no packages, only Chrome, Edge or Chromium.

```bash
npm run journeys                       # all of them (a few minutes)
npm run journeys -- save restore       # only journeys whose name contains one of the words
npm run journeys -- undo-pixel --shots out   # also write screenshots to out/
npm run journeys -- --root dist        # test the production build
```

`CHROME_PATH` names the browser when it is not in a usual place. On Windows, `chrome-headless-shell` is the steadiest
choice. The runner starts its own server on a free port, every journey gets a fresh browser profile, and nothing outside
your computer can be reached. CI runs all journeys on Ubuntu, in several parts at the same time (`--shard 2/3`).

`chrome-headless-shell` has no speech service: `SpeechRecognition.available()` ends its page, so `scripts/lib/cdp.mjs`
answers that one call there. Chrome, Edge and WebView2 answer it themselves.

## Writing one

Journeys live in `tests/journeys/*.journey.mjs`; each file exports a `journeys` array. Files called `tmp*` are a good
place for experiments; do not commit them.

```js
import { installState, pageDesignFixture } from "./lib.mjs";

export const journeys = [
  {
    name: "rename-a-layer",                 // unique; also the word to run it with
    options: { studio: "vector", lang: "de", theme: "dark" }, // all optional; view: { width: 1280, height: 800 }
    async run(j) {
      await installState(j);                // window.jt.state(), jt.diff(), jt.tool(), jt.quiet()
      await j.eval(pageDesignFixture, "vector");
      const before = await j.eval(() => window.jt.state());
      await j.click("text=Transform");      // a CSS selector, "text=…" or a point { x, y }
      await j.key("Mod+Z");
      j.equal(await j.eval(() => window.jt.state()), before, "what a reader needs to know when this fails");
    },
  },
];
```

| Helper | What it does |
|---|---|
| `j.eval(fn, ...args)` | runs a function in the page (sent as text: it sees only its arguments and `window`) |
| `j.until(fn, what, ms, ...args)` | waits until the function returns something truthy |
| `j.click`, `j.drag`, `j.key`, `j.type` | real mouse and keyboard events |
| `j.run(id)` | runs an app command; fails when it is disabled |
| `j.openFile(name, data)` | opens a file as if it was dropped on the window |
| `j.ok`, `j.equal` | checks |
| `j.allow(/pattern/)` | accepts an error in the console; every other one fails the journey |

`fakeDisk` in `save.journey.mjs` replaces the file dialogs with files in memory (`window.disk`), with a delay if you need one.

## Rules

* **Never wait for a fixed time.** Wait for what you need with `j.until`; `jt.quiet()` waits until the document stops changing.
* **Seconds, not minutes.** Build the document with `jt.tool` or a fixture and use mouse and keyboard only for the step under test.
* **See it fail once.** A journey for a bug has to fail without the fix.
* When a page stops for good, the runner names the last steps and tries that journey one more time. A journey that is stuck
  twice fails.

## The undo check

`undo.journey.mjs` runs every enabled command on a small document with one of everything. Each command that changes the
document must be one undo step, undo must bring back exactly the state before, and redo the state after. New commands are
covered without any change. `JOURNEY_VERBOSE=1` lists what was checked, `JOURNEY_FULL=1` repeats every command with every selection.
