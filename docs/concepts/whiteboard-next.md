# Concept: the next whiteboard

Status: **study done on 2026-12-29; package W1 is being built behind a Labs switch, the rest waits for a decision**. Checked
against 1.4.0-beta.4. It builds on [office-board.md](../office-board.md), the placement language of `precise-placement.md`
(branch `feat/precise-placement`) and `creative-lab.md` (branch `docs/creative-lab`), whose packages C12 and C13 bring the
brushes; they are not planned again here.

## The idea

**"Explain the symmetry of a rectangle."** The assistant takes a pen, draws the rectangle, changes to red, draws the
axis, and tells what it does. The person can stop it, go back a step, and move everything afterwards.

![The rectangle example, 24 seconds](images/explain-symmetry.gif)

This is the first package. The other tools follow in the order in which people without training will use them.

## One pen, exact underneath

The assistant says **what it means**; code computes every coordinate:

```jsonc
{ "title": "Symmetrie eines Rechtecks", "steps": [
  { "say": "Wir falten das Rechteck in der Mitte.", "draw": "rect", "id": "r", "sides": ["a", "b"] },
  { "pen": "red", "axis": "vertical", "of": "r" },
  { "write": "Ein Rechteck hat {axes(r)} Symmetrieachsen.", "id": "t" }, { "circle": "t", "word": "{axes(r)}" } ] }
```

* **Exact.** The hand misses between two targets, never at them. Places use the placement language ("rect1.axis y", `around`,
  `from` / `to`, `avoid`), agreed with its author on 2026-12-29. No second language.
* **Checked.** Lengths, areas, sums and axes of symmetry are computed before they are written. The prototype finds 2 axes for
  a rectangle, 4 for a square, 0 for a parallelogram, and refuses to draw a false one. What code cannot check (history,
  biology) is never marked as checked.
* **Signs.** Letters with ä ö ü ß, digits, fractions, roots, powers, sums, integrals, Greek; figures, right angle, angle arc,
  equal sides, dimension line, hatching; underline, circle, arrow; [little drawings](images/explain-signs.png).
* **Steps.** Play, pause, one step back, speed, *Skip to the end*, replay; later *Why?*. With reduced motion the finished
  board appears step by step. One undo removes the explanation.
* **Hands.** *Clear* is the default for explanations, *Flowing* for headings and short notes.

## Handwriting

| Way | Verdict |
| --- | --- |
| **1. Our own letters, moved by a model of the hand** | **First.** Works in the prototype, about 1 ms per word, any language we draw letters for, no license question |
| 2. A small trained model | **No.** The known stroke collections are for non-commercial use: [IAM-OnDB](https://fki.tic.heia-fr.ch/databases/iam-on-line-handwriting-database), and [BRUSH](https://dsd.cs.brown.edu/), which demands the same of every model trained on it. [Dostoyev](https://github.com/Joost-8/Dostoyev) (Apache-2.0) was trained on both and knows no umlauts. An open license on the weights does not solve this |
| 3. The person's own hand | **Later (W9), with way 1's engine:** letters are only points, so a person's letters can replace ours |

**How it works.** Each letter is a list of points the pen passes, drawn by us, up to three forms per letter. Between two points
the hand makes one short movement with a lognormal speed curve ([Plamondon's theory](https://doc.gold.ac.uk/autograff/post/papers/igs2017/));
the next movement starts before the last one ends. That gives joins, round turns, speed and pressure. Variation changes
the movement, never the finished curve. In joined writing, dots and bars come after the word, as people do it.

![Three hands, the same sentence twice each](images/handwriting-hands.png)

| Measured (prototype) | Clear | Flowing | Quick |
| --- | --- | --- | --- |
| Letters per minute at normal speed, first version | 96 | 122 | 154 |
| Speed against curvature, first version; real handwriting is near -0.33 | -0.34 | -0.38 | -0.37 |
| Letters misread by Windows text recognition, German / English | 4.7 / 2.2 % | 33 / 47 % | 50 / 53 % |

The recognition is made for separate printed letters: it cuts a line into single characters, and joined writing has no
gaps to cut at. It even misreads the Windows handwriting font *Ink Free* by 24 / 22 % (print: 0 %). For *Clear* the
number is useful, for joined hands it says little. **People have to read them**: ten new sentences, read aloud, wrong words
counted. *Quick* waits; the owner prefers the first two.

* **Speech is faster than any hand.** So the board gets key words, never a transcript, and the default is faster than a person
  writes. A step ends when both voice and pen are done.
* **While the answer streams**, words are written as they arrive. The column is reserved first (`growable: "down"`) and never
  moves after the first word.
* **Storage.** Element type `hand`: strokes, text, hand and seed. A sentence is 30 to 40 KB as plain points, near the 64 KiB
  limit for live editing, so strokes are thinned and packed. The text serves search, screen reader and export. In
  Excalidraw and tldraw files it becomes grouped pen strokes.
* **Other people's hands.** W9 learns only from strokes written at that moment into our sheet, never from pictures or files. It asks
  for consent, stays on this computer, can be deleted, has no signature function, and no AI tool, command or MCP can start
  it. The notice says: *Use only your own handwriting. Imitating another person's writing or signature can be a crime.*
  This lowers misuse; it cannot rule it out.

## Tools

What exists: pen, highlighter, laser, frames, comments, tables, charts, function graphs, formulas, sub-boards, five
templates, diagrams from the assistant. Sizes: S a day, M a few days, L one to two weeks. ★ = approved by the owner.

| # | Tool | Where a person finds it | Package |
| --- | --- | --- | --- |
| 1 | ★ Explain, written live | *Explain…* on the board, by voice | W1 |
| 2 | Teacher's marks: circle, underline, bracket, tick | bar at the selection | W1, W2 |
| 3 | Bar at the selection with the five likely actions | appears by itself; replaces six controls of the toolbar | W2 |
| 4 | ★ Scribble becomes a clean shape | hold the pen still at the end of a stroke; *Keep my drawing* | W2 |
| 5 | ★ Arrows that stay attached and go around things | the arrow tool; dots at the edge of a shape | W2 |
| 6 | Next box: drag or `Mod+Arrow` adds a connected one | the same dots | W2 |
| 7 | Eraser by area | choice in the eraser | W2 |
| 8 | Lasso | `Alt`-drag, choice in Select | W2 |
| 9 | Twelve more shapes | the shape button opens a small grid | W2 |
| 10 | ★ Mind map that arranges itself | `Tab` for a child, `Enter` for a sibling; *New ▸ Mind map* | W3 |
| 11 | ★ Group notes by topic | selection of notes ▸ *Group by Topic*, preview first | W3 |
| 12 | Paste a list: notes, mind map or table | question after pasting | W3 |
| 13 | ★ Frames as a presentation | *Present*, order in the sidebar | W4 |
| 14 | ★ Laser: circles stay until one stops | the laser; visible to others in W5 | W4 |
| 15 | ★ Time travel: how the board came about | *View ▸ Time Travel*, a slider | W4 |
| 16 | Overview map | appears when content is out of view | W4 |
| 17 | ★ Timer | *Workshop* button | W5 |
| 18 | ★ Voting, hidden until the end | *Workshop* | W5 |
| 19 | ★ Stamps | *Workshop*, and `Y` | W5 |
| 20 | ★ Follow me, with pointers of the others | the person's picture | W5 |
| 21 | Private writing: notes appear together | *Workshop* | W5 |
| 22 | ★ Handwriting to text or formula | selection ▸ *Turn into Text* | W6 |
| 23 | ★ Sketch becomes a design in Proto or Vector | selection ▸ *Make a Design* | W7 |
| 24 | ★ Living cards: tables, slides, 3D scenes | *Insert ▸ From OpenFini*; drag a tab | W8 |
| 25 | Link cards with title and picture | paste an address | W8 |

**Never overloaded:** the toolbar gets one new button (*Workshop*, only in a room or a workshop template) and loses its style
controls to the bar at the selection. Everything else shows up where it is needed or in the command search.

## Open projects

LICENSE files read in each repository on 2026-12-29 (the state is given by the commit). Sizes are lines of TypeScript.

| Take over | File and commit | License | Why it saves work |
| --- | --- | --- | --- |
| **Shape recognition** (4) | Excalidraw `c2afe49`: `element/src/convertToShape.ts` (first 540 lines), `math/src/pca.ts` (202) and small helpers | MIT, © 2020 Excalidraw | Pure arithmetic with tuned limits. We drop the part that builds their elements |
| **Mind map layout** (10) | Plait `0dd8f16`: `packages/layouts/src` (about 1,100) | MIT, © 2018-2023 Worktile | No dependency but a compiler helper; both sides, brackets, uneven boxes. Ours places branches once and cannot rearrange |
| **Outlines** (9) | Plait `draw/src/engines/{basic-shapes,flowchart}`: only the functions that return points | same | Dull work, already right; compare with our own preset shapes first |
| **Font** for typed text | Excalidraw: Excalifont files, unchanged | OFL 1.1 | Today "handwritten" means Comic Sans, which many systems lack. Letters ä ö ü ß must be checked first |

| Build ourselves | Reason |
| --- | --- |
| Routed arrows | Excalidraw's (`elbowArrow.ts`, `binding.ts`: 6,300) hang on its scene. Plait's (331 + 65) and AFFiNE's search (535) are good reading, but Plait's looks only at the two connected boxes; ours must avoid the others. `route` in the placement engine |
| Lasso, erasers, laser, paint bucket | Tied to Excalidraw's element types; lasso and laser are small. The paint bucket (1,916) is a later idea |
| AFFiNE BlockSuite | Web components on a shared document. The old repository (MPL-2.0, last commit July 2025) has moved into AFFiNE, where the part outside the server is MIT. Ideas: frame list, note cutting |
| tldraw v1 `f786c38` | MIT, archived. Its geometry (2,190) repeats `engine/vector`; its tools are fewer than ours |
| Drawnix `b138ff8` | MIT; a thin React app on Plait |
| Mermaid import | Excalidraw's converter needs the whole Mermaid library; we read the flowchart subset ourselves in W3 |
| Rnote, Xournal++, OpenBoard (GPL), WBO (AGPL) | Ideas only, source not opened: set square, sound recorded with the notes, pages in every direction |

Each adopted file keeps its copyright line, says what we changed, and gets a row in `THIRD_PARTY_NOTICES.md`. All need
translation from TypeScript and tests. The **current tldraw SDK** has its own license; we looked at its product pages only, no code.

## Packages

Each is one pull request for one agent.

| Id | Package | Main files | Accepted when | Size |
| --- | --- | --- | --- | --- |
| **W1** | **Explaining board**: hands *Clear* and *Flowing*, signs, drawings, script, play bar, captions, text for screen readers, seven explanations | `engine/pen/`, `office/board/explain*.js` | Every drawn target within 1 px; false axis and wrong sum refused; no step covers another; five people read both hands | L |
| W1b | Voice, *Why?*, video through Scene | `vibe/speech*`, `scene/` | Voice and pen end together; video equals the board | M |
| **W2** | Drawing: tools 3 to 9 | `engine/board/recognize.js`, `view.js`, `engine/place/route` | 9 of 10 scribbles of five people right; no arrow through a foreign box | L |
| W3 | Thinking: 10 to 12 | `engine/board/mindmap.js`, `diagrams.js` | 200 notes in topics, none lost, none covered | L |
| W4 | Showing: 13 to 16 | `slides/present.js`, `history` | Presenter view as in Slides; the time log can be switched off and deleted | L |
| W5 | Workshop: 17 to 21 | `collab/`, new `board/workshop.js` | Five members; votes hidden also from the room's host in the interface | L |
| W6 | Handwriting to text | `ai/`, a local model as a download | German and English error rates published; nothing leaves the computer without the usual notice | M |
| W7 | Sketch to design | `vibe/tools/`, Proto, Vector | Result has real layers, sketch stays | L |
| W8 | Living cards | `office/board/objects.js`, `core/` | Card follows its source; the file opens without it (last picture) | L |
| W9 | The person's own hand | `engine/pen/learn.js` | Rules above; 40 words are enough | L |

Order: W1, W2, W4, W3, W1b, W6, W5, W8, W7, W9. W1 starts with a small adapter that takes the placement words and hands over to
the placement engine when that is merged. W5 waits for remote cursors on the board, which are part of it.

* **W6.** Way in: the vision model the person already uses. Local: [DE·HTR v2](https://huggingface.co/naeyn/de-htr-web-v2) (10.4 MB, weights Apache-2.0,
  training data CC BY 4.0 and AFL-3.0) reads German lines with 8 % wrong letters by its own statement; it needs ONNX Runtime,
  which we do not ship. The browser's own recognition documents English on ChromeOS only.
* **W4.** Time travel needs a log of steps in the file; undo history is not stored today. Off for boards that come from others.

**Done means, for every package:** a layperson finds it without the guide; keyboard and screen reader; German; undo as one
step; guide and wiki page; an AI tool with a skill, an `ofini` command and MCP from **one** definition in the capability
registry; one creative sample board, offered as a template after the owner has seen it.

| | AI tool and MCP | Command | Skill | Sample board |
| --- | --- | --- | --- | --- |
| W1 | `board_explain` (the script) | `ofini board explain` | `explain-on-board` | symmetry, photosynthesis, five more |
| W2 | `board_connect`, `board_clean_up` | `ofini board tidy` | `whiteboard-diagram` (extended) | How a letter travels |
| W3 | `board_mindmap`, `board_group_notes` | `ofini board mindmap` | `sort-ideas` | A town plans its festival |
| W4 | `board_present` | `ofini board replay` | `board-to-talk` | A comet's journey |
| W5 | `board_workshop` | `ofini board votes` | `run-a-workshop` | Retrospective as a mountain hike |
| W6 to W8 | `board_read`, `board_to_design`, `board_embed` | `ofini board read`, `… embed` | one each | Recipe page, app sketch, solar system |

## Not verified

* Legibility was read by one program and by us. The local vision model on the test computer crashed, so there is no second reader.
* Writing with a voice and while a real model streams are designs, not tests.
* Our GIF encoder stores whole pictures: the samples were 20 times smaller after an optimizer. Worth a repair in Scene.
* Sizes and order are judgment, no usage data.
