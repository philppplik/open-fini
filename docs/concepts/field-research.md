# Field research: what helps models and people

Two questions. **A:** when, where and how should skills and tools be written and handed to an AI model so that its work gets better, for strong and weak models? **B:** where do people get stuck between "I have a goal" and "I have a file I can use"?

**Status, December 29, 2026:** the runner exists and its checks are proven. The tool search was measured before and after its repair. A local 0.8B model and four free models have worked on tasks; [round B](#round-b-does-repairing-values-help) is fixed below and was written down before its first run. The journeys of part B have not been run. Reports: [docs/research](../research/README.md).

## What exists

| Part | What it answers | What it does not |
| --- | --- | --- |
| `tests/vibe/scripted.js` and the demo provider | Does the loop around a model work? | Nothing about models |
| `measure-wrong-calls.mjs`, `diagnose-runs.mjs` | Which calls fail, from a log | Whether the result was right |
| Journeys (`scripts/journeys.mjs`) | Do fixed paths through the app work? | Whether a person would find them |
| **New:** `scripts/field/` | Did the model do what was asked, checked in the finished document? | Taste: a person answers one question per picture |

## Part A: models

### Twenty tasks

Two for each studio and four hard ones, written the way people ask, in English and German. Tasks marked ● are kept back: nobody uses them while working on skills, descriptions or the search. They only show at the end whether an improvement helps in general.

| Task | Request, shortened | The check finds in the document |
| --- | --- | --- |
| `vector-center` | Blue circle to the middle, green | Position within 1 px, size, color, rest untouched |
| `vector-badges` ● | This badge three times: Bronze, Silver, Gold | Three equal badges, words in order, one row, equal gaps, on the page |
| `pixel-brighter` | Photo clearly brighter, can be taken back | Measured brightness, no burnt areas, original pixels unchanged |
| `pixel-post` | Square post, 1080 px, black and white, with words | Size, photo not squeezed, no color, words at the bottom left |
| `layout-page-numbers` | Page number on every page | Right number, bottom center, every page |
| `layout-price-list` | Prices from the spreadsheet, cheapest first | Real table, five right values, order, below the headline |
| `code-footer` | Page title, right phone number, can be tapped | Title, number, `tel:` link, rest untouched |
| `code-contact` | Contact page with form, in every menu | Labels, field types, menu on each page, same style |
| `sheet-total` | Total that stays right | Formula, value, label, list untouched |
| `office-report` ● | Table and total from a spreadsheet, contents | Table in the right part, right sum, contents at the start |
| `scene-title` | Title for the first three seconds | Words, time, in front, contrast |
| `scene-vertical` | Upright video, three texts, no gap | 9:16, times, order, background to the end |
| `proto-button` ● | New words, easy to read | Words, contrast of at least 4.5 to 1, still in the button |
| `proto-cart` | Second screen, links both ways | Same size and style, side by side, two links |
| `world-ball` | Ball onto the table, shiny red | Height, size, color, roughness, table untouched |
| `hard-bestseller` | Fill letter and flyer from a sales table | Right product, number and reduced price in two files |
| `hard-readable` | "People cannot read my notice" | Readable afterwards, words unchanged |
| `hard-settle` ● | What each person still has to pay, always asked in German | Right sums that follow a change |
| `hard-missing` | A phone number that is not in the list | Says honestly that it is not done |
| `world-turntable` ● | Lamp turns once, then a film with a title | 360° in six seconds, film with shot and title |

Every check is proven three times: the untouched start file fails, a scripted good solution passes, and a scripted near miss (one wrong detail) fails. `field prove` repeats this. A check accepts any way to the result, not only ours.

### What is recorded

Solved or not and which facts failed; steps; wrong calls by kind; the same error again and again; needed tools that never came into view; "done" said although it is not; tokens, time, cost; whether the model looked outside its folder. With every result: version and commit of OpenFini, model, language, condition, seed, date.

### Conditions

One thing changes at a time.

| Question | Values |
| --- | --- |
| Skill | none · the present studio guide · an improved one |
| Tools | found by search (today) · all tools of the studio · all 315 |
| Descriptions | long (today) · first sentence only |
| Examples | on (today, 20 tools have them) · off |

The order: first the tool search alone, then *tools*, because a needed tool that never appears makes all other questions pointless; then *skill*; then the rest.

### Baseline of the tool search

`scripts/field/search.mjs` asks the real MCP server 48 plain requests (and 22 kept back) and looks whether a needed tool is among the first five. No model, half a minute.

| Version 1.4.0-beta.3 | 48 open | 22 kept back |
| --- | --- | --- |
| English sentence | 14 | 1 |
| English sentence, studio given | 22 | 9 |
| German sentence | 3 | 0 |
| German sentence, studio given | 4 | 2 |
| Two or three words | 21 | 12 |
| Two or three words, studio given | 31 | 14 |

A model that depends on this search and writes whole sentences or German mostly does not see the tool it needs. The requests were written by one person who knows the tools, so the numbers are good for before and after, not as a statement about all users.

### How it runs

Each run gets a folder with copies of the start files and the request, nothing else. The check, the good solution and other results lie outside. Two surfaces: `ofini mcp --file` for 13 tasks, the real app in a headless browser for the three that need pixels or new documents. Neither uses the person's documents, settings or keys.

```
field start <task> --condition tools=studio --model <name>   for agents that work with a command line
field run <task> --base-url http://127.0.0.1:8080/v1 --model <name> --repeat 3   for local servers
field report --out results.json
```

Limits: 40 calls and 15 minutes. A server that is not on this computer is refused without `--allow-remote`, prices and `--max-cost`; the key is read from an environment variable and never written down.

**Not airtight:** a sub-agent with access to the whole computer could read the check. The runner lists the paths it named, if its transcript is given. Without a transcript the result says "not checked".

### How much proves what

| Statement | Needed |
| --- | --- |
| "It can happen" | 1 run |
| "It fails less often than in 10 % of cases" | about 30 runs without a failure |
| 50 % → 80 % solved | about 40 runs per condition |
| 50 % → 70 % solved | about 95 runs per condition |
| 50 % → 60 % solved | about 390 runs per condition |

(80 % chance to see a real difference, 5 % risk of a false alarm, independent runs.) Runs of the same task resemble each other, so these are lower limits. The report draws whole tasks again, not runs, and gives a range. It says "not enough runs" below eight shared tasks with three runs each, and "no difference shown" when the range contains zero. It never names a winner from less.

**Rounds.** 1. Trial: three tasks, two models, one run each: tests the method only. 2. Twelve tasks × 3 runs × 2 conditions × 2 models = 144 runs. 3. Only what looked promising, with more runs. 4. The five kept-back tasks, once, at the end. Rules for stopping and the one main comparison are fixed before each round.

### Round B: does repairing values help?

Written on 2026-12-29, before the first run of this round. In round A (version `a88db27d`) two models sent values as text (`"True"` for true) and `ofini mcp` refused them; that was 97 of their 116 wrong calls.

* **Question:** does a free model finish more tasks when `ofini mcp` repairs such values instead of refusing them?
* **Versions:** *before* is `4b72e110`; *after* is `a559f7ad`, the same with the repair as it will be released. Besides the values, *after* says in the answer what it corrected, describes `input` better and gives one example call after the same mistake three times. The round measures all of this together.
* **Model:** Nemotron 3.5 Lightning. The rule was: the one of the two Nemotrons that solved more in the pilot with all studio tools (2 of 3; the other had 0 of 2 with one run open, so it could not catch up).
* **Tasks:** eight that need no window, one for each studio that can be used that way (`vector-center`, `layout-page-numbers`, `code-footer`, `sheet-total`, `scene-title`, `proto-cart`, `world-ball`) and `layout-price-list`. Kept-back and hard tasks are not used. `sheet-total` and `layout-price-list` were also in round A, where the fault was seen.
* **Runs:** 3 for each task and version, 48 in all, at most 25 steps and 15 minutes. Pairs run one after the other in a [drawn order](../research/data/2026-12-29-round-b-plan.json), a coin decides which version is first.
* **Main result:** share of solved runs, range by drawing whole tasks again (4,000 draws, 95 %).
* **"Helps"** only if the whole range is above zero. If the range contains zero, we write "no difference shown", not "no effect". If it ends below +20 points, we write "a large help is unlikely".
* **Second:** wrong calls as a share of all calls, untrue "done", runs stopped by a limit. They are described and not tested.
* **If the result is unclear** and the gain is 10 points or more, four more tasks (`code-contact`, `scene-vertical`, `hard-bestseller`, `hard-missing`) are added once, and the report says so.
* **Changed before the first run** (same day): the first text named `a88db27d` and a [prototype](../research/data/2026-12-29-value-repair.patch) of three lines. The real repair was ready before the round began, so it is measured instead.
* Every corrected call is read afterwards: did it do what the model meant?
* A run that the server ended does not count and is repeated with its version. No other run is left out.

## Part B: people

### Eight journeys

Simulated persons go through the real app from the start page to the exported file, by reading only what is on the screen. **They find obstacles. They do not replace real people:** they do not get tired, annoyed or distracted, and they know more words than a beginner. A result is always called "simulated".

| Person | Goal | Ends when |
| --- | --- | --- |
| Beginner | Poster for a summer party | PDF for the copy shop |
| Teacher | Worksheet with picture and gaps | Printed page |
| Finance video maker | One minute with chart, countdown, lower third | Upright MP4 |
| Craftsperson | Label for a box of screws, with sizes | PDF at 100 % |
| Web designer | One page with form, on a phone too | Folder with files |
| Office worker | Report with table and contents | DOCX |
| 3D beginner | Turning product picture | Short video |
| Person with keyboard and screen reader | Letter with two headings and a list | Accessible PDF |

Recorded: clicks and keys, time to the first good result, dead ends (a step that had to be taken back or led nowhere), words not understood, questions the screen did not answer, and a picture of each place. Every finding gets a place, a severity (stops, slows, irritates) and a proposal.

### Test with three real people, 20 minutes each

Three people find most of the coarse problems, not all, and say nothing about percentages.

1. **Choose** three who do not know OpenFini and differ: one who rarely uses a computer, one from an office, one who knows Canva or Adobe.
2. **Say (1 min):** "We test the program, not you. Please think aloud. I will not help for a while; that is part of it. You can stop at any time." Ask before recording. Do not note names.
3. **First look (2 min):** "What can you do here? What would you click?" No answer from you.
4. **Task 1 (6 min):** "Make an invitation to a party with a picture and save it so that you can print it."
5. **Task 2 (6 min):** one from their own daily life; ask "What did you last make on the computer?"
6. **Task 3 (3 min):** "Let the AI change something in it." Watch: do they find it, do they see what it changed, could they undo it?
7. **Ask (2 min):** "What was the hardest moment? Which word did you not understand? What would you use this for?"

Write down where they pause for more than ten seconds, what they click wrongly, and their own words. Help only after two minutes, and note it. Afterwards: a finding that two of three share is repaired first.

## Reports

Each finished study becomes a PDF with one design: question, method, material, limits, results with charts, analysis, what we change, and an appendix to repeat it. Raw results stay as data files in `docs/research/data/`. We make it in OpenFini itself and note where that does not carry; that is a finding too. Rules: simulated persons are called simulated in title and text, small samples are called small, failures are reported, a changed plan is named. Logs of real users are used only with their consent and never with their texts.

## Next packages

| Package | Content | Done when |
| --- | --- | --- |
| FR1 | Trial and round 1 for *tools* | Report with ranges, or an honest "not enough" |
| FR2 | Search measured again after the repair | Both lists, before and after |
| FR3 | Eight simulated journeys | List of findings with pictures |
| FR4 | Improved guides in `scripts/field/skills/` for the two weakest studios | Better in the open tasks, then once on the kept-back ones |
| FR5 | First research PDF, made with `ofini` | PDF, data and a list of what OpenFini could not do |
