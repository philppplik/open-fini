# 1.4.0: known issues and how we prove that they are gone

The work list for the stable version. It holds every known fault from the release pages of 1.4.0-beta.3 and beta.4 and every bug report that
is open on GitHub (as of December 30, 2026). An item is **gone** only when its proof has run on the release build and somebody other than its author has looked at it.
Items that stay go to the release page and to [known-limits.md](known-limits.md).

State: **repaired** = in a commit, proof on the release build still open · **in work** = a branch exists · **open** = nobody has it yet.

## Must be gone

| Known issue | State | Branch or pull request | Proof |
| --- | --- | --- | --- |
| Jobs with several agents stand still | repaired | #346 | journey with the demo agents; one job with two agents and a real model |
| Code Studio: "Position … is out of range", then the file takes no more edits | repaired | #347, #292 | `tests/ui/code-sync-highlight.test.js`; delete ten elements in a row in the installed app |
| Code Studio: the page has no height in a low window with the terminal open | repaired | #366 | journeys `low-window`, `dock-bottom`; `desktop-app.yml` |
| Live rooms lose changes when the connection drops | repaired, except Code | #343 | `npm run audit:live`, journeys `live-`; two computers with the network switched off and on |
| Live rooms, Code: new, renamed and deleted files do not reach the others | in work | `fix/live-code` | the same comparison for Code |
| Computer use and MCP need the main window; a second window looks the same | repaired | #339 | `desktop-app.yml`; close the main window, keep the second one, press the button |
| A second window sometimes does not close with its X, and OpenFini then keeps running (Windows, x64 and ARM64) | repaired | #367 | 28 of 28 second windows closed on Windows x64 and on ARM64; still to do: once on the release build |
| The assistant can read a line of a file with keys through a comment | repaired | #351 | `tests/collab/comment-context.test.js` |
| The assistant says "done" and changed nothing | repaired | #340 | `tests/vibe/claims.test.js`; five tasks with a free model |
| A lost "dry run" field makes a trial run real | repaired | #342 | tests of #342; a trial run over MCP leaves the file unchanged |
| Some exports start without asking (World and others) | repaired | #291 | journey `export-asks`, every studio |
| Scene: a few black frames in MP4 files, without a warning | open | issue #331 | export the same film twenty times and compare every frame |
| Slides, terminal: a PDF is written without its picture and reported as fine | open | issue #304 | a deck with a picture, `ofini export`, compare with the app |
| Layout: the contrast check changes text that was readable | open | issue #305 | test with the same color set in each way |
| Code Studio, window 1024 × 700: the bottom dock is drawn 112 px high, but 110 px are stored, so it is 2 px lower after a restart | open | the journey allows 4 px | `dock-bottom-code-1024` with 0 px |
| Show me, "Round the corners", window 1080 × 675: the field is hidden below the edge of the panel, the ring sits on the Layers tabs, the panel does not scroll to it | open | | the guide in a window of this size: the ring is on the visible field |
| *Help ▸ OpenFini Website*, the About window and `package.json` name the old github.io address instead of https://ofini.philipp-paulik.de | open | | search the project for `github.io`; open both links in the installed app |

## Found by the acceptance test of beta.5

Repaired after beta.5, so they are in the next version.

| Known issue | State | Branch or pull request | Proof |
| --- | --- | --- | --- |
| Vibe: in a chat with Auto-apply of its own, publishing, pushing and pulling ran without a question; plans, custom tools and scripts could carry calls past it | repaired | #435, after beta.5 | `tests/vibe/asks-again.test.js`; "Deploy the website now" at the level "Work through" in the installed app: the question waits |
| Vibe, Canvas: the panel stays on slide 1 while the assistant works on slide 2 | repaired | #435, after beta.5 | journeys `vibe-canvas-late-picture`, `vibe-live-panel` (10 of 10) |
| Vibe, Canvas: empty paper for 6 to 9 seconds before the first picture of a 3D scene (computer without a graphics chip) | repaired | #435, after beta.5 | journey `vibe-canvas-studios`: the panel says that it draws; the time itself is unchanged |
| Sheet: a refused word and the question before closing fight for the focus, 192 notices in 5 seconds | repaired | #435, after beta.5 | journey `sheet-refused-word` |
| Sheet: Ctrl+S writes half a formula into the file | repaired | #435, after beta.5 | journey `sheet-half-formula-save` |
| Sheet: the first click on another tab only takes the typed text over | repaired | #435, after beta.5 | journey `sheet-tab-one-click` |
| Scene: a video with 30 frames per second opens with 31 | repaired | #435, after beta.5 | `tests/scene/open-media.test.js` |
| Vibe: a line of 4,000 characters blocks the window for 7 seconds | repaired | #435, after beta.5 | `tests/vibe/small-jobs.test.js` |
| German: names in the Adjust panel of Pixel are English, and the 100 % check does not notice | repaired | #435, after beta.5 | `tests/i18n/effect-labels.test.js`, `tests/i18n/guard.test.js` |
| Several documents at 390 px: the active tab lies outside of the strip | repaired | #435, after beta.5 | journey `narrow-tabs` |
| Sound switched off: two dropped sound files open two questions | repaired | #435, after beta.5 | journey `open-music-many` |

## Sound Studio (Labs)

| Known issue | State | Branch or pull request | Proof |
| --- | --- | --- | --- |
| Clips cannot be moved or cut in the timeline, no mixer | repaired | #360 | journeys `sound-` |
| Playback must always start, and repeat without an end | repaired | #360 | an hour of repeated playback without a gap; start, stop and jump a hundred times |
| `sound-engine-worklet` failed once in a full run: the playhead went back | repaired | #360 | `tests/sound/engine/loop.test.js`; twenty runs on a busy computer |
| No import of sound files | repaired | #352 | open MP3, WAV, M4A, OGG and FLAC in the installed app |
| No recording, no MP3 or FLAC export | open | | |
| Sound is missing in the list of studios for `ofini` and MCP | repaired | #308, `fix/assistant-reliability` | `ofini studios sound`, `ofini mcp --file song.ofini --studio sound` |
| The assistant has no tools for sound | open | branch `feat/sound-tools` | ask Vibe for a beat |
| Large songs take 31 to 39 seconds to export | open | | measure three minutes with 24 tracks |
| The first pad after a restart can come a quarter of a second late | open | | journey `sound-pad-latency` |
| The output of the computer does not start: Play turns to Pause, the time stays at 1.1.00, no message | open | seen before #365 (456e96e9), which should answer after 5 seconds | check with #365: a message comes, or the song plays |
| Length of a repeating row, solo and language of kit names are not kept | open | | save, open, compare |

## Assistant, terminal and MCP

| Known issue | State | Branch or pull request | Proof |
| --- | --- | --- | --- |
| Free and local models are slow for small changes | repaired, not yet measured with real models | #351, #358 | change a headline and settle its comment with a free model: requests, tokens and seconds before and after |
| Code file mode: preview tools fail with undefined `probe` and `rehearse` | repaired | #306, `fix/assistant-reliability` | call both tools without a window |
| MCP `list_export_options` loses the open file | repaired | #307, `fix/assistant-reliability` | call it without `document` |
| Code `write_file` needs a window when it replaces a file of a template | repaired | #309, `fix/assistant-reliability` | replace such a file without a window |
| A chat with pictures or files does not answer any more (#375, #376) | repaired | `fix/assistant-reliability` | `tests/vibe/attachments.test.js`: 13 kinds of files, 6 kinds of models, 12 kinds of trouble; in the installed app a photo with a free router model |
| Runs stop after a fixed number of steps; the AI log says "development"; the same failing call dozens of times | repaired | `fix/assistant-reliability` | `tests/vibe/field-faults.test.js`; in the installed app: export the AI log and read `build` |
| Undoing one step could remove a picture or text that a later layer still shows | repaired | the search ended at the first group without it | `tests/vibe/checkpoints.test.js` |
| The assistant could submit a form of the preview to another place without asking | repaired | asks every time, a local form does not | `tests/vibe/preview-asks.test.js` |
| Undo of single steps of the assistant is gone after a restart | open | | |
| The tool search misses whole German sentences | repaired | right tool in the first five: German 40 of 40, English 39 of 40; sentences kept apart from the tuning 19 and 21 of 24 | the list of questions in the tests of the tool search, in German |
| The pointer of the assistant stands still while energy saving is on | by design | | say so in the settings |

## World, Scene, Proto, voice

| Known issue | State | Branch or pull request | Proof |
| --- | --- | --- | --- |
| Films with 3D scenes have no glow, no ambient occlusion and no transparency | open | | |
| `ofini world` exports take minutes at the full texture size | open | | measure |
| Scene templates: controls of your own only through the assistant | open | | |
| World: numbers follow the language of the browser, not of the app | open | | app in German, browser in English, and the other way round |
| Proto: SVG without inner shadow and background blur; opacity of a picture fill | open | | |
| German text is read by an English voice, sentences are cut | repaired | #354 | listen to it on Windows with and without a German voice |
| Speech goes to an online service of the browser's maker | in work | `feat/speech-input`, `feat/speech-engine` | dictate without a connection |
| A tone curve in Develop had no name for screen readers | repaired | #290 in part one of beta.5 | journey `pixel-adjust-names` |

## Never checked so far

Each of these needs a real device or a person. What is still unchecked at the release goes to the release page.

- An update from one signed version to the next, and a downgrade after it. First one: beta.4 to beta.5 on a throwaway runner through the published `latest.json`, right after the release.
- Daily use on macOS and Linux; Firefox and Safari.
- Screen readers, a real microphone, MIDI devices, printing on paper.
- Real models of paid services, and a run of the assistant over hours.
- Office files in Excel, PowerPoint and LibreOffice.

## Open: checks that failed without a known cause

These count as open faults until the cause is known. Keep the whole log when one shows up again.

| Check | Seen | What is known |
| --- | --- | --- |
| `vibe-status-chat` | several times, passes on the second try | also with the code of `main` |
| `vibe-pointer-late` | on a busy computer | the pointer is as fast as before when measured alone |
| `vibe-status-hud` | 2 of 12 runs under full load | "more lines" and "the pointer again"; not measured on `main` |
| `code-sync-format` | once in a full run | passes alone |
| `narrow-scene` in `check:layout`: at 600 px the left panels of Scene do not close | only in full layout runs | also with the code of `main` |
| one of the six `settings` journeys | once in eight runs of the group | which one was not recorded; not seen again |

## Before the tag

- [ ] Every row above says **gone**, or stands on the release page as a known fault.
- [ ] Whole test suite, all journeys, `check:layout` and sizes on the release commit.
- [ ] `desktop-app.yml` with the installers of the release on Windows x64 and ARM64.
- [ ] CodeQL without open results.
- [ ] Wiki pages that the changes touch are adapted.
- [ ] [release-process.md](release-process.md) followed to the end.
