# Concept: precise placement

Status: **study finished on 2026-12-29, engine not built**. Only the clear default faults are fixed
([#341](https://github.com/philppplik/open-fini/pull/341), in review).

The wish: the assistant places things as precisely as a designer, in every studio.

## Findings

Two measurements: what our tools do without any model ([data](../research/data/2026-12-29-placement-defaults.json)), and
eight runs of one small model, Claude Haiku ([data](../research/data/2026-12-29-placement-before.json)). Jobs, measures
and runner are in `scripts/placement/`.

**1. Much of the fault was in our tools.**

| Without any model | Before | With #341 |
|---|---|---|
| Headline centered on the page, several steps in one plan | 405 px off | 0 |
| Box 24 px below a text, one plan | 150 px too high, on the text | 0 |
| Three new things without a position, in Vector, Slides and Whiteboard diagrams | 3 of 3 pairs on each other | 0 of 3 |
| The same for Layout tables, Scene titles, World objects, shapes in a Proto frame | 3 of 3 pairs on each other | still open |
| 28 pt sentence in a default slide box | 288 px of words stick out, no warning | the answer says so |

The cause of the first two: a text counted as 0 × 0 px until it was painted.

**2. With numbers in the request, the small model calculates well.** Five jobs stated their distances ("80 px above the
bottom edge"). 33 of 36 relations were met. All three misses (1.3 to 2.5 px) came from the Scene job: a layer is placed by its center,
the text box is wider than its words, and the model found no tool that
says how large the words are. It took 25 steps, 12 of them to look and correct.

**3. Open requests fail, and nobody notices.** Three requests named only the content ("make a poster for our festival").

| Job | What went wrong | What the assistant said |
|---|---|---|
| Festival poster | headline broke inside the word, its last letter lies under the next line; ran out of steps before sponsors and address | "not done", the broken headline not mentioned |
| Three plans on a slide | 13 texts higher than their box, the worst by 32 px and out of its card; two edges 2 px off | "the design lint found no issues" |
| Returns on a whiteboard | boxes 100 % aligned, but 2 arrows run through foreign boxes and 4 labels lie on words | "done" |

**What this changes in the starting thesis**

- "Models are bad at computing" is not what we saw. They do not know the **size of words**, what a coordinate **refers
  to**, and what the **result** looks like. So facts (part 2) come first, relations (part 1) second.
- Relations alone are not enough. LayoutVLM compared both on 3D rooms: on the "in bounds" score, numbers
  only got 24, relations with a solver 8, rough numbers plus relations 95 of 100 [1]. So a call may give both: the number is the start,
  the relation decides.
- Overlap is not always a fault. A title on a photo is wanted. The engine reports; it repairs only clear near misses.
- Whiteboards need a route for arrows, not only places for boxes.

**Limits of the study.** One run per job and one small model, so these are examples, not rates. Seven of the twelve
planned jobs were not run, among them all Proto, Layout and World jobs; the three open requests were added after the
first four runs had no misses. The local model was left out as too weak. The runs used the tools before #341.

## The engine

`app/src/engine/place/`, pure functions on boxes, no studio code. `free-spot.js` is the first file (#341).

| Part | Does | Reuses |
|---|---|---|
| `boxes` | one adapter per studio: id, box, box of the words, parent, page, layer order | `readBoxes` of the study, `getStoryLayout`, World `Shapes.bounds` |
| `resolve` | relations and rough numbers in, boxes out; in the order of the call | `core/snap.js`, `engine/grid`, `vibe/query.js` |
| `facts` | distances, overlaps, words outside their box, page edge, near misses, gaps, arrows through boxes | `measure.mjs` of the study, `lintFacts` |
| `tidy` | small repairs with a list of changes | `facts`, `fix_design_issues` |
| `route` | arrows around boxes, labels on free spots | connectors of the Whiteboard |

**No constraint solver.** Cassowary finds a layout for rules that depend on each other in circles. Our calls name a
finished neighbor, so solving them in order is enough, and an error can say which relation does not fit. Auto layout in
Proto stays the answer for things that must keep adapting. For large graphs `dagre` (MIT, license read) is possible;
`elkjs` is out (EPL-2.0).

## The language

One optional field, `place`, in every create and move tool, and one tool `place` for things that exist. It is defined
once in the capability registry, so command line and MCP get it too. `x` and `y` keep working.

| # | Wish | Call |
|---|---|---|
| 1 | Below the title, left edges aligned | `{ below: "title", gap: "medium", align: "left" }` |
| 2 | In the middle third of the page | `{ in: "page", third: "middle", align: "center" }` |
| 3 | Across columns 2 to 5 | `{ columns: [2, 5], below: "title" }` |
| 4 | Fill what is left above the footer | `{ below: "title", above: "footer", fill: true }` |
| 5 | Three cards, same size, same distance | `{ ids: [...], row: "content", gap: "medium", equal: "width" }` |
| 6 | A badge on the corner of the photo | `{ on: "photo", corner: "top right", inset: "small" }` |
| 7 | A box around its words | `{ around: "price", padding: "small" }` |
| 8 | Step four, with a free arrow | `{ rightOf: "step3", gap: "large", connect: "step3" }` |
| 9 | A lamp on the table | `{ on: "table", at: "left back", face: "camera" }` |
| 10 | A name 12 frames after the title | `{ after: "title", delay: "12f", in: "safe area", corner: "bottom left" }` |

`small`, `medium` and `large` are never fixed pixels. They come from the document: its grid or spacing tokens, else the
gaps it already uses, else a share of the page size. The answer always says the number. Distances to text count from
the **words**, not from the empty frame around them.

## What the tools answer

Text only, at most five lines, the worst first, and only what is new since the step before:

```
price: 88,226 48×41 · 9 px on "per month" · words 16 px higher than the box
card 3: list leaves the card by 32 px at the bottom · tidy can fix 2 of 3
```

`tidy` moves edges that miss by 1 to 4 px, evens out gaps that differ by less than a quarter, enlarges boxes that are
too small for their words and moves things back inside the margins. It never touches locked things, overlaps that look
intended (words on a picture, things in a group) or anything that would move further than the gap beside it. One undo,
and a list of changes.

Before "done", the same `facts` run in every studio. Today Pixel, Slides, Whiteboard and Scene only get a description
there, no check.

## Packages

| # | Package | Contents | Check |
|---|---|---|---|
| 1 | Facts | `boxes`, `facts`, short answers in all create and move tools, check before "done" in all studios | the three open jobs report their faults |
| 2 | Relations | `resolve`, the field `place`, named gaps; Vector, Pixel, Layout, Slides, Whiteboard, Proto | examples 1 to 7 as tests |
| 3 | Tidy | `tidy` as tool and as button "Tidy up" with a preview | no locked or intended thing moves |
| 4 | Arrows | `route`, labels on free spots | no arrow through a foreign box |
| 5 | Time and space | Scene and World, examples 9 and 10, free places for titles and objects | Scene job without misses |

Package 1 first: it has the largest effect and changes no design. After package 3 the same eight runs follow.
**Goal:** no unnoticed fault in the open jobs, and at most half the steps in the Scene job.

## Sources

[1] LayoutVLM, [arXiv 2412.02193](https://arxiv.org/html/2412.02193v3), table 2, average "in bounds" of LayoutGPT, Holodeck and LayoutVLM.
Also read: LLMs as Layout Designers ([2509.16891](https://arxiv.org/html/2509.16891)): models lack spatial
understanding, rewards for overlap and alignment help. LayoutPrompter ([2311.06495](https://arxiv.org/abs/2311.06495)):
several drafts ranked by overlap and alignment. Holodeck ([2312.09067](https://arxiv.org/abs/2312.09067)): the model
states relations, a solver places.
