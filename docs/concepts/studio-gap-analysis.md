# Concept: studio gap analysis after World Studio

Status: **concept / research**, not a commitment. Written on 2026-12-05, after 1.3.0 (Proto Studio preview) and while
the World Studio is being built for 1.4.x. It answers one question: *what should each studio gain next, and why?* It
compares every studio with the products people switch from, sorts each capability into **Have**, **Needs
improvement** and **Missing**, and says how OpenFini would build it.

Companion documents:

* [roadmap-next-major.md](roadmap-next-major.md) is the existing plan (R1 to R22). This page does **not** repeat its
  items; where a gap is already planned there, the table only names the item (for example "R13") and adds what the
  competitor research changed.
* [world-studio.md](world-studio.md) already contains the 3D competitive audit (Blender, Spline and others, section 2)
  and its own build plan; the World section below only adds what comes after that plan.
* [optimization-native-engines.md](optimization-native-engines.md) is the performance half of this research: hotspots,
  what moves to Rust, WebAssembly, WebGPU or workers, budgets and a wave plan. Several gaps below depend on it and say
  so.

All feature ideas here are **clean-room**: they describe what users can do in other products, observed as users or
from public documentation, never their code, assets, presets, icons, wording or trade dress
([clean-room.md](../clean-room.md)).

## Contents

1. [How to read the tables](#how-to-read-the-tables)
2. [Top findings](#top-findings)
3. [ArtCraft and PhotoCraft: what OpenFini may reuse](#artcraft-and-photocraft-what-openfini-may-reuse)
4. [Pixel](#pixel) · [Vector](#vector) · [Layout](#layout) · [Office: Document](#office-document) ·
   [Office: Spreadsheet](#office-spreadsheet) · [Office: Presentation](#office-presentation) ·
   [Office: Whiteboard](#office-whiteboard) · [Scene](#scene) · [Code](#code) · [Vibe](#vibe) · [Proto](#proto) ·
   [World](#world)
5. [Cross-studio gaps](#cross-studio-gaps)
6. [Proposed order after World](#proposed-order-after-world)
7. [Open questions](#open-questions)
8. [Sources](#sources)

## How to read the tables

Each studio has one table. **Status** is *Have* (built, competitive), *Improve* (built, but users of the reference
products will notice a gap) or *Missing*. **Why** is the user value, **How** the technical approach in OpenFini's
architecture (pure engine modules under `app/src/engine/`, studio UI, Vibe tools, CLI, worker pool, engine registry).

* **Priority**: **P1** next (after World 1.4.x), **P2** the release after, **P3** later or on demand.
* **Size**: as in the roadmap: **S** up to a day, **M** a few days, **L** one to two weeks, **XL** more (split before
  starting).
* **Ref**: an existing roadmap item (R*n*), a World task (W·T*n*) or a performance wave of the companion document
  (E*n*). A gap with no reference is new.

Gap ids (`PX-1`, `VE-3`, …) are stable so issues and pull requests can cite them.

## Top findings

1. **Affinity moved fastest.** Affinity 3.1 to 3.3 (March to September 2026, free) added a stronger RAW engine, live
   booleans, a blend tool, 3D model placement, INDD import, custom preflight and scripting with an AI connector. Most
   of OpenFini's "pro depth" items (R8, R13, R14) are now table stakes, not differentiators. Pull R8 (live booleans)
   and the RAW path forward.
2. **Every competitor now has an agent surface.** Photoshop and the Creative Agent (MAX 2026), Miro (MCP, agents as
   canvas editors), Spline V2 (MCP server), Resolve 21.1, PhotoCraft (500+ commands over MCP). OpenFini's MCP server
   exposes **only Proto** today. Extending it to every studio (R6.2/R6.3) is the cheapest high-value item in this
   document ([X-1](#cross-studio-gaps)).
3. **Linux is OpenFini's weakest desktop.** WebKitGTK has no WebCodecs encoders in many builds ("often unavailable"
   MP4 export) and no WebGPU. Linux users get the worst Scene and World experience. A native encoder path
   ([SC-2](#scene)) and the wasm fallbacks of the companion document fix most of it.
4. **Pixel needs a non-destructive core, not more filters.** It already has 18 adjustments and 22 live filters. What
   switchers miss is smart objects, 16-bit, channels, brush dynamics and macro recording ([PX-1](#pixel) to PX-6).
5. **Generative AI should be a provider choice, not a product.** ArtCraft shows the demand: one canvas, many image,
   video and 3D models, with composition tools (masks, poses, 3D blocking) to steer them. OpenFini already has the
   engine registry, `generate_image` and the World Studio, so a **bring-your-own-provider generation layer** for
   image, video and 3D ([VI-2](#vibe)) is a natural next step that keeps "AI optional, local first".
6. **ArtCraft and its sibling PhotoCraft are now MIT OR Apache-2.0** (since 2026-10-10). OpenFini may reuse their
   code under the MIT option with attribution, but not their names, logos, excluded assets or hosted services, and
   not their proprietary-format readers (OpenFini's own clean-room rule 4). See the
   [verdict](#artcraft-and-photocraft-what-openfini-may-reuse).
7. **Office is judged by interop, and interop is still unproven.** The corpus and LibreOffice round trip (R4.2, R4.3)
   are prerequisites for every Office gap below. OnlyOffice 9.x and LibreOffice 26.8 lead on PDF editing and
   typography; OpenFini should not race them on breadth but on the cross-app links it already has.
8. **The Whiteboard is closer to Excalidraw than to Miro**, and that is the right target for a local-first app.
   Cheap, visible wins: elbow connectors, user libraries, rich text, presentation mode with frames as slides.
9. **Code is credible as a website builder, not as an editor.** The language worker and PTY (R12) remain the two
   credibility gaps; a debugger is a third. Dreamweaver-style templates (partials, R12.3) matter more to OpenFini's
   audience than VS Code parity.
10. **Proto lacks the three things Figma teams use daily after editing**: version history, inspect/dev handoff with
    annotations, and branching. Version history can be shared by every studio ([X-3](#cross-studio-gaps)).

## ArtCraft and PhotoCraft: what OpenFini may reuse

**Identification.** *ArtCraft* is [storytold/artcraft](https://github.com/storytold/artcraft), "the IDE for artists":
a desktop app (Rust backend, TypeScript frontend) for AI image and video creation that combines 2D compositing, 3D
scene blocking, character posing and background removal with a catalog of hosted models (image, video, music, 3D
meshes, Gaussian-splat worlds). *PhotoCraft* is **not another name for ArtCraft**: it is a separate sibling app,
[storytold/photocraft](https://github.com/storytold/photocraft), a pure-Rust photo editor (wgpu compositor, egui UI,
PSD round trips, a CLI and an MCP server) that describes itself as a clean-room reimplementation of Photoshop. Both
belong to the "Crafting Apps" family of the same team (VectorCraft, DesignCraft, LightCraft, FilmCraft, GridCraft,
WordCraft, DeckCraft, FigCraft, MaterialCraft, TextureCraft and more), which share crates in
[storytold/craft-libs](https://github.com/storytold/craft-libs). Checked on 2026-12-05.

**License, precisely.**

| Item | Finding |
| --- | --- |
| Current license of `artcraft`, `photocraft`, `craft-libs` and the other Craft apps | **MIT OR Apache-2.0, at the licensee's option** (`LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE`, README "License"). GitHub's sidebar shows only "Apache-2.0" because its detector picks one file; the NOTICE files are authoritative. |
| Since when (ArtCraft) | Commit [`8abde75`](https://github.com/storytold/artcraft/commit/8abde75133d2d66fe73b8184eaec8372efae2abf) "Relicense ArtCraft under MIT OR Apache-2.0" (#2043), 2026-10-10. |
| Before that (ArtCraft) | "ArtCraft License (WIP)", a *fair source* text that allowed only private personal use and forbade selling it or using the code for a competing product. **Code from commits before `8abde75` is not open source and must not be used.** |
| Trademarks | "ArtCraft" name, wordmark, logos and mascot characters are trademarks, explicitly not covered by the license (PhotoCraft: `docs/brand/LICENSE-brand.txt`). |
| Excluded assets (ArtCraft `NOTICE`) | Nintendo game sound effects, meme images, two skybox sets, an MMD motion file and Mixamo animation renders are third-party property with no rights granted; PR #2043 also lists avatars, default covers, character images and the day skybox as of unconfirmed origin. |
| Hosted services | [storytold/artcraft-services](https://github.com/storytold/artcraft-services) (backend, model catalog, credits) has no license (`NOASSERTION`): all rights reserved. |
| Bundled third-party parts | Keep their own licenses: ammo.js (zlib), a forked `tauri-plugin-http` (MIT/Apache), normalize.css (MIT), Font Awesome Free icons (CC BY 4.0), fonts (OFL); PhotoCraft adds libfacedetection weights (BSD-3-Clause), Lucide icons (ISC), SCOWL (own license). `craft-libs` uses `acadrust` (MPL-2.0) for DWG. |

**What OpenFini (MIT) may do.**

* **Reuse source code** from the current trees (at or after the relicensing commit) under the **MIT option**: keep the
  copyright line ("Copyright (c) 2026 ArtCraft Team and the … contributors") and the MIT text next to the copied
  code, add a row to `THIRD_PARTY_NOTICES.md` and an origin row to `clean-room.md`, and pin the exact commit. Choosing
  MIT avoids Apache-2.0's NOTICE-propagation and change-marking duties; either option is compatible with OpenFini's
  MIT license.
* **Take ideas, workflows and UX patterns** (these are not copyrightable anyway): composition-guided generation (pose
  a mannequin or block a 3D scene, then generate from that view), one canvas mixing cutouts, 3D meshes and generated
  layers, a provider-neutral model picker, a CPU reference compositor tested against the GPU one, copy-on-write tiles,
  a single command registry driving UI, CLI and MCP.
* **Build its own model integrations** against the providers' **public APIs and terms**, with the user's own keys
  (OpenFini's existing pattern in `app/src/ai/`). The ArtCraft license covers ArtCraft's client code, not the models:
  every model's use is governed by its provider's terms, and only providers with an official API whose terms allow a
  third-party client qualify.
* **Consume Rust crates** (for example a PSD reader written from Adobe's public specification, or the camera-raw
  model) compiled to WebAssembly or linked into the Tauri backend, under the same attribution rules, after the
  review in the companion document ([E4.2](optimization-native-engines.md#wave-plan)).

**What OpenFini may not do.**

* Use the ArtCraft or PhotoCraft names, logos, icons or brand assets, or present OpenFini as related to them.
* Copy any excluded or unclear asset (sounds, memes, skyboxes, motion data, character images, provider logos).
* Use code from before the relicensing, or anything from `artcraft-services` (including its model catalog, prompts
  and endpoints); call ArtCraft's credit service or reuse its keys.
* Pull in readers for **proprietary formats without a public specification** from `craft-libs` (it has crates named
  after Affinity, InDesign, CorelDRAW, After Effects, Figma and others). Their license would allow it, but OpenFini's
  own [clean-room rule 4](../clean-room.md) does not, except by an explicit owner decision as for `.fig`.
* Copy PhotoCraft's stated goal of reproducing Photoshop's menus and shortcuts "where your hands expect them": that is
  the trade-dress line OpenFini does not cross.

**Caution.** The Craft repositories were created on 2026-09-30, change daily and are large; treat any reuse as a
vendored, pinned, reviewed snapshot with OpenFini's own tests, and re-check `NOTICE` at that commit (asset exclusions
are being phased out and may change). This is a reading of public license files, not legal advice; the owner decides
before the first reuse.

**Verdict:** ArtCraft's current code is reusable by OpenFini under MIT with attribution; its brand, excluded assets,
pre-October code, hosted backend and third-party model terms are not. The most valuable takeaways are ideas
(composition-guided generation, provider-neutral model choice) and, after review, a few specification-based Rust
crates.

## Pixel

**Reference products:** Adobe Photoshop (MAX 2026: Relight, Generative Restyle, Remove with shadows and reflections,
Harmonize, an agentic assistant), Affinity 3.x Pixel workspace (Tone Brush and Live Tone Blend groups in 3.1, sharpen
filters in 3.2, a new RAW engine with mixed-light correction and motion-blur reduction in 3.3), PhotoCraft (PSD
fidelity on a real-file corpus, 16-bit tiles on the GPU), ArtCraft (generation steered by masks and composition).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Layers, masks, 18 adjustment layers, 22 live filters, layer styles, Develop, liquify, 3D transform, perspective crop, content-aware fill, patch, object eraser, histogram, PSD / KRA / ORA / TIFF / TGA / ICO | Covers everyday photo work without a subscription | `engine/pixel/*`, worker jobs | — | — | — |
| PX-1 | Missing | **Smart objects** (embedded and linked; transforms and live filters applied to them stay editable) | The non-destructive workflow pros rely on; PSD smart objects open as plain rasters today | A `smart` layer kind holding a sub-document (any OpenFini document, or a linked file path + hash as Scene's referenced media) with a cached raster per transform; live filters attach as they do to layers; PSD writes the cached raster | P1 | L | — |
| PX-2 | Missing | **16-bit and 32-bit float editing, tiled layers** | Banding-free grading, HDR, RAW | Planned; do the tiled store first because every performance item in E5 builds on it | P1 | XL | R13, E5 |
| PX-3 | Missing | **RAW development** (DNG first, then common cameras) | Photographers' first check; Affinity 3.3 made it a headline | DNG decoder (own code, public spec); camera formats as an optional engine pack. Evaluate the MIT/Apache `craft-raw` crate against writing our own (LGPL `rawloader` is unsuitable for static linking) | P1 | L | R14, E4.2 |
| PX-4 | Missing | **Channels panel and saved alpha channels** | Precise selections and masks (hair, sky), channel mixing | Channels as named 8/16-bit planes in the document; *Selection ▸ Save / Load*; Channel Mixer adjustment already fits the registry | P2 | M | — |
| PX-5 | Improve | **Brush engine**: dynamics (pressure, tilt, velocity to size, opacity, flow, scatter), textured tips, saved presets | Painters and retouchers notice it within minutes | Extend `engine/brush.js` with a dab pipeline (spacing, jitter, dual tip) and an own preset format; import GIMP `.gbr`/`.gih` (open, documented) — not ABR | P2 | L | — |
| PX-6 | Missing | **Macro recording and batch processing** | Repetitive edits on many files | Commands are already a registry used by Vibe and `ofini`: record the command stream with parameters, replay on files from the CLI (`ofini batch`) or a dialog | P2 | M | — |
| PX-7 | Missing | **Harmonize** (match a layer's light and color to what is below) | Photoshop's 2026 headline, needed for composites | Non-AI version: Lab mean and variance match per region (R11.5); later an optional model engine | P1 | S | R11.5 |
| PX-8 | Missing | **Generative fill, expand and edit with any provider** | The most-requested AI feature, steerable by selection | Generalize `generate_image` into an engine kind `imagegen` with `generate`, `edit(mask)`, `expand` (OpenAI Images, local ComfyUI or Stable Diffusion servers, other providers by extension); the selection becomes the mask; result lands as a new layer | P1 | M | VI-2 |
| PX-9 | Improve | **Select Subject / object masks** | The classical algorithm only works on plain backgrounds | Segmentation engine pack (ONNX Runtime Web), as planned | P1 | L | R11.4 |
| PX-10 | Missing | **Blend ranges ("blend if") and luminosity-range groups** | Tone-targeted compositing, the idea behind Affinity's Live Tone Blend | A per-layer luminosity range with soft ramps in the compositor (one extra per-pixel factor) | P2 | S | — |
| PX-11 | Missing | **Frequency separation, focus stacking, panorama stitching, HDR merge** | Retouching and landscape staples in Affinity Photo | Frequency separation as a command producing two layers (blur + linear-light difference); stacking and panorama need feature matching (ORB-like, own code) in a worker; panorama is P3 | P3 | L | E2 |
| PX-12 | Improve | **PSD fidelity measured on a corpus** | "Opens my PSD" is the switching moment | A corpus test in CI with expected renders, using only files whose license allows it (for example MIT-licensed test sets), like the Office interop corpus | P1 | M | R4.2 |
| PX-13 | Improve | **Live filter speed on large images** | Painting under a stack of live filters stutters | Worker pool, Wasm and WebGPU paths | P1 | L | R5, E1–E3 |
| PX-14 | Missing | **Relight** (depth-aware light direction) | Portraits and product shots | Optional depth-estimation engine pack plus a normal-map lighting adjustment; the lighting math is plain shading | P3 | L | R11 |
| PX-15 | Improve | **Wiki page is stale** (says no content-aware fill, no patch, no CMYK) | Users read the wiki first | Update `wiki/Pixel-Studio.md` limits paragraph | P1 | S | — |

## Vector

**Reference products:** Adobe Illustrator (Shape Builder, Width tool, Repeat, perspective grid, image trace, text on
a path, symbols; Creative Agent at MAX 2026), Affinity 3.x Vector workspace (live booleans, a blend tool and vector
brushes in 3.2/3.3), Inkscape 1.4 (live path effects, Shape Builder, filters, the 1.5 GTK 4 move in development).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Pen, pencil, node editing, shapes, gradients, booleans (destructive), expand stroke, image trace, appearance effects, SVG import/export, PDF | Solid illustration basics | `engine/vector/*`, polygon-clipping | — | — | — |
| VE-1 | Missing | **Live (non-destructive) booleans** | Affinity 3.3 shipped them; editing compound shapes is daily work | Planned compound node; benchmark polygon-clipping vs a Rust boolean crate compiled to Wasm (i_overlay, Apache/MIT) for the 60 fps target | P1 | L | R8, E2 |
| VE-2 | Missing | **Symbols** (reusable linked objects with overrides) | Icon sets, patterns, consistency | Share Proto's component model (main + instances + overrides) through a common engine module rather than a second system | P1 | M | — |
| VE-3 | Missing | **Text on a path** | Logos, badges, maps | Layout engine places glyph runs along a path by arc length (already in `engine/vector/path.js` math); PDF writes positioned glyphs | P1 | M | R9 |
| VE-4 | Missing | **Shape builder** (merge or delete regions by dragging across them) | Fast construction of logos and icons | Planar arrangement of the selection's outlines (boolean engine of VE-1), hit-test faces, merge on drag | P2 | M | VE-1 |
| VE-5 | Missing | **Offset path, variable-width strokes (width tool), vector brushes** | Lettering, illustration, Affinity 3.2 vector brushes | Offset via the boolean engine; width profiles as stroke attributes rendered by outlining; brushes as stretched or repeated artwork along a path | P2 | L | VE-1 |
| VE-6 | Missing | **Blend tool** (interpolate shapes and colors in steps) | Classic illustration effect, new in Affinity 3.3 | Point correspondence after resampling both paths; live node like compounds | P2 | M | VE-1 |
| VE-7 | Missing | **Repeat / pattern fills** (radial, grid, mirror) and pattern swatches | Backgrounds, textile and packaging work | Live repeat group node; pattern swatch = tile + transform in the fill model; PDF tiling patterns | P2 | M | — |
| VE-8 | Missing | **Gradient mesh / freeform gradient** | Photoreal illustration | Coons-patch mesh rendered by subdivision on Canvas 2D; PDF shading type 6/7 export | P3 | L | — |
| VE-9 | Missing | **Perspective grid** | Packaging and architectural mockups | Two- and three-point grid overlay; drawing tools project through a homography (already in `transform3d.js`) | P3 | M | — |
| VE-10 | Improve | **Image trace quality** (color tracing, corner detection) | Vectorizing logos and scans | Trace runs in a worker already; add k-means color layers and Potrace-style corner handling (own code from the published paper) | P2 | M | — |
| VE-11 | Missing | **Keyboard drawing and object navigation** | Accessibility | Planned | P2 | M | R17 |

## Layout

**Reference products:** Adobe InDesign (GREP styles, anchored objects, footnotes, cross references, EPUB, data merge,
preflight; Creative Agent at MAX 2026), Affinity 3.x Layout workspace (INDD import and custom preflight rules in 3.3),
Scribus (1.6 stable, 1.7 development with a threaded live spell checker).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Master pages, facing pages, threaded frames, autoflow, paragraph and character styles, TOC, tables and charts, data merge, PDF/X, CMYK, IDML import | A real desktop-publishing core | `engine/layout/*`, `backends/pdf*.js` | — | — | — |
| LA-1 | Missing | **Footnotes, endnotes, cross references** | Books, reports, academic work | Planned | P1 | L | R15 |
| LA-2 | Missing | **OpenType features, variable fonts, complex scripts** | Typography credibility; LibreOffice 26.8 and Affinity have them | Planned; the shaping choice is in the companion document | P1 | L | R9, E2.4 |
| LA-3 | Missing | **Anchored (inline) objects** | Images and boxes that move with the text | Object run in the text model with a placement rule (inline, above line, custom offset); line breaker reserves its box | P1 | M | — |
| LA-4 | Missing | **GREP-like and nested styles** (style by pattern, first-N-words) | Consistent typography in long documents | Style rules evaluated after layout runs (regex on paragraph text → character style spans), cached per paragraph | P2 | M | — |
| LA-5 | Missing | **Preflight with custom rules** | Print shops reject files; Affinity 3.3 added custom rules | Extend *File ▸ Print Preflight* into a rule engine (missing fonts, low resolution, RGB in CMYK, overset text, bleed) with saved profiles and a live panel | P1 | M | — |
| LA-6 | Missing | **EPUB 3 export (reflowable)** | Self-publishing | Export text model + styles as XHTML/CSS in an EPUB container (Office's HTML writer and the zip writer exist) | P2 | M | — |
| LA-7 | Missing | **Tagged, accessible PDF** | Legal requirements in many countries | Planned | P1 | L | R15.4 |
| LA-8 | Improve | **Text wrap, baseline grid, exclusions UI** | The engine exists without UI | Planned | P1 | M | R15.3 |
| LA-9 | Missing | **Book files** (several documents, shared styles, continuous page numbers, combined TOC and PDF) | Long publications | A `book` manifest referencing `.ofini` files; sync styles; TOC across documents | P3 | L | — |
| LA-10 | Missing | **Live spell checking and hyphenation per language** | Every serious text tool has it | Dictionary engine kind (Hunspell-format dictionaries, LGPL/MPL data loaded as optional packs, not bundled); German hyphenation planned | P2 | M | R9.5 |

## Office: Document

**Reference products:** Microsoft Word (agent mode), LibreOffice Writer 26.8 (paragraph composer, variable fonts,
automatic RTL), OnlyOffice Docs 9.x (PDF editor with redaction and forms, AI spell and grammar check, macro
recording).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | DOCX/ODT/RTF/HTML/Markdown, styles, lists, tables, images, footnotes, headers/footers, tracked changes, TOC, themes, templates, sections, comments | A complete word processor for most users | `engine/office/*`, `office/document` | — | — | — |
| DO-1 | Improve | **Interop proven on real files** | Users judge an Office app by "does my file survive" | Planned corpus and LibreOffice round trip | P1 | M | R4.2, R4.3 |
| DO-2 | Missing | **PDF editing: annotate, fill forms, sign, redact** | OnlyOffice's 2025–2026 focus; daily office work | Build on the PDF import (pdf.js) and the PDF writer: annotations and AcroForm fields as overlay objects written as incremental updates; redaction removes content streams and images under the box (verified by text extraction) | P1 | L | — |
| DO-3 | Missing | **Mail merge** (letters, labels, envelopes) | Office classic; Layout already has data merge | Reuse `engine/layout/data-merge.js` with Spreadsheet ranges as the source | P2 | M | — |
| DO-4 | Missing | **Grammar and style checking** | Expected since OnlyOffice 9.2 | An engine kind `proofread` (LanguageTool server, local or remote, or the configured AI model) with suggestions as non-destructive marks | P2 | M | VI |
| DO-5 | Improve | First/even-page headers, page borders, multilevel numbering, drawing shapes, column resize | Listed in office-suite.md "still open" | As listed there | P2 | L | R10 |
| DO-6 | Missing | **Embedded fonts in PDF** | Output looks different on other machines | Planned | P1 | M | R10.1 |

## Office: Spreadsheet

**Reference products:** Excel (LET/LAMBDA, Python in Excel, agent mode), LibreOffice Calc 26.8 (pivot calculated
fields), OnlyOffice 9.3 (Solver), IronCalc (an MIT/Apache Rust spreadsheet engine that compiles to WebAssembly).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | About 150 functions, dynamic arrays with spill, incremental recalculation with a dependency index, tables, names, validation, conditional formats, sparklines, pivot-lite, charts, XLSX/ODS/CSV, a virtual grid for a million rows | Strong for a lightweight suite | `office/sheet/*` | — | — | — |
| SH-1 | Missing | **LET, LAMBDA, spill references, INDIRECT/OFFSET** | Modern formulas in shared files break otherwise | Planned | P1 | M | R10.2, R10.3 |
| SH-2 | Improve | **Function coverage and Excel-exact semantics** | Wrong results are worse than missing functions | Use IronCalc's test vectors and Excel's documented behavior as an oracle in tests; do not embed IronCalc (size) unless E1.3 shows the JS engine cannot meet budgets | P1 | M | E1.3 |
| SH-3 | Missing | **Real pivot tables in XLSX/ODS, refreshable** | Pivots are the most used analysis tool | Write pivot cache and table parts; refresh in OpenFini | P2 | L | — |
| SH-4 | Missing | **Goal seek and Solver (linear and nonlinear)** | Planning and finance | Goal seek: secant/bisection on the dependency graph; Solver: simplex for linear, Nelder–Mead for small nonlinear models, in a worker | P2 | M | — |
| SH-5 | Missing | **Pictures, cell comments from files, rich text in cells, multi-range selection** | Listed in known limits | As listed | P2 | L | — |
| SH-6 | Missing | **Data import and refresh** (CSV/JSON from a URL or file, with steps) | Dashboards that update | A small, declarative "query" model (source, filters, column types) refreshed on demand, through the existing web-access permissions | P3 | L | — |
| SH-7 | Improve | **Recalculation off the main thread for very large models** | 100k-formula sheets freeze the UI while recalculating | Companion document E1.3 | P2 | M | E1.3 |

## Office: Presentation

**Reference products:** PowerPoint (Designer, morph transition, agent mode), LibreOffice Impress 26.8 (sections),
OnlyOffice 9.4 (20 new transitions, themes), Keynote-style magic move, Figma Slides.

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | PPTX/ODP, masters and layouts, footers and numbers, charts from sheets, themes, templates, presenter view, PDF/PNG export | A real presentation app | `office/slides/*` | — | — | — |
| PR-1 | Missing | **Morph / magic-move transition** | The modern "wow" transition | Reuse Proto's smart-animate matcher (FLIP with the Web Animations API) by object id and name between slides | P1 | M | — |
| PR-2 | Missing | **Several masters per deck, sections** | Real corporate decks | Planned masters; sections as named slide ranges | P1 | M | R10.5 |
| PR-3 | Improve | **Bullet levels and font runs in one text box, native PowerPoint charts, more shapes, smart guides** | Listed as still open | As listed in office-suite.md | P2 | L | — |
| PR-4 | Missing | **Video export and recorded narration** | Sharing talks as video | Render slides through Scene's export pipeline (a generated sequence of slide clips with transitions); narration via the microphone per slide | P2 | M | SC-2 |
| PR-5 | Missing | **Audio and video on slides** | Embedded media is common in PPTX | Media objects reusing Scene's media store and referenced media | P2 | M | — |

## Office: Whiteboard

**Reference products:** Miro (Canvas 26: agents read and write the canvas through MCP, Mermaid/Markdown formats,
Flows), Excalidraw+ (presentation animations, sticky notes, an autoshape tool, bring-your-own-key AI), tldraw (an SDK
under its own license that requires a key for production use; OpenFini only reads and writes its file format).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Shapes, connectors that follow, pen with pressure, sticky notes, frames, comments, outline, library, hand-drawn style, formulas, Excalidraw and tldraw files, PDF/PNG/SVG | Excalidraw-class board, local first | `office/board/*` | — | — | — |
| WB-1 | Missing | **Elbow and curved connectors with routing, arrow labels** | Diagrams are the main use | Orthogonal router (A* on a sparse grid around obstacles) in a worker for large boards | P1 | M | — |
| WB-2 | Missing | **User libraries and templates** | Teams reuse their own parts | Library items as stored element groups; `.excalidrawlib` import (open format) | P1 | S | — |
| WB-3 | Missing | **Rich text in shapes and notes** | Formatting in notes | Reuse the Office text model at small scale | P2 | M | — |
| WB-4 | Missing | **Presentation mode with frames as slides** | Excalidraw+ and Miro both present from the board | Frames in order, animated camera between them | P1 | S | — |
| WB-5 | Missing | **Mermaid and Markdown in and out** | Agents and docs speak Mermaid (Miro's Canvas 26 bet) | Parse Mermaid flowcharts and sequence diagrams into connected shapes with *Arrange as Flowchart*; export the same | P1 | M | X-1 |
| WB-6 | Missing | **Remote cursors and live laser** | Listed in limits | Presence channel already exists in collaboration | P2 | S | — |
| WB-7 | Missing | **Autoshape (recognize rough drawings as shapes)** | Fast sketching | Classical stroke recognition ($1/$P recognizers, published) | P3 | S | — |

## Scene

**Reference products:** Premiere Pro (Object Mask with tracking, Generative Extend, HSL and luminance masks in
preview), DaVinci Resolve 21/21.1 (Photo page, AI tools, assistant integration), CapCut (auto captions, auto reframe,
templates).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Multi-track timeline, keyframes and graph editor, compositions, effects incl. chroma key, color grade and audio effects, captions (SRT/VTT), referenced media, fast WebCodecs export, assistant with transcript and shot tools | A capable editor and motion tool | `scene/*` | — | — | — |
| SC-1 | Missing | **Auto captions with a local speech engine** | CapCut's most used feature | Planned STT pack; `scene_transcribe` already consumes it | P1 | L | R11.2 |
| SC-2 | Improve | **Export on Linux and pro codecs** | MP4 export is "often unavailable" on WebKitGTK; no ProRes, files over 4 GB fail | Native encode path in Rust on the desktop, starting with a user-installed ffmpeg (ADR 0029 desktop path) and 64-bit MP4 boxes | P1 | L | E4.1 |
| SC-3 | Missing | **Tracking, stabilization, track mattes, spatial paths** | Motion work | Planned | P2 | L | R16 |
| SC-4 | Missing | **Object masks (rotoscoping) with tracking** | Premiere's 2026 headline | Segmentation pack (PX-9) per keyframe + propagation by optical flow in a worker | P2 | L | R11.4 |
| SC-5 | Missing | **LUT import (.cube) and video scopes** (waveform, vectorscope, histogram) | Color work needs measurement | `.cube` is a public text format: 3D texture lookup in `gl.js`; scopes computed on a downscaled frame on the GPU or in a worker | P1 | M | — |
| SC-6 | Missing | **Proxies** | Smooth editing of 4K camera files | Desktop: generate low-resolution proxies natively (E4.1); browser: WebCodecs transcode in a worker | P2 | M | E4.1 |
| SC-7 | Missing | **Loudness normalization and auto ducking** | Podcasts and social video | Integrated loudness is already measured (`scene.audio` job); add a normalize command and side-chain ducking keyframes under dialogue | P1 | S | — |
| SC-8 | Missing | **Text-based editing** (cut the video by deleting transcript words) | Fastest rough cut for talking-head video | Transcript words carry source times; deletions become ripple edits | P2 | M | SC-1 |
| SC-9 | Missing | **Auto reframe** (16:9 → 9:16 following the subject) | Social formats | Subject position per shot (saliency or segmentation) → smoothed crop keyframes | P3 | M | SC-4 |
| SC-10 | Missing | **Generative clips and extend** | Generative Extend, ArtCraft image-to-video | `videogen` engine kind with the user's provider; results land as media | P3 | M | VI-2 |

## Code

**Reference products:** VS Code (agent mode, MCP, language servers, terminal, debugger), Dreamweaver (design + code
views, templates and library items, site management; in maintenance mode).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Editor (CodeMirror 6, about 40 languages), visual designer with breakpoints, live preview without reloads, Emmet, Git, publishing (FTP, Pages), VS Code extension subset, Proto link with tokens | A website builder with a real editor | `engine/web/*`, `ui/code/*`, `engine/git/*` | — | — | — |
| CO-1 | Missing | **TypeScript/JavaScript language service; LSP for other languages on the desktop** | Diagnostics and completions are expected | Planned TS worker; on the desktop, spawn language servers through the PTY layer | P1 | L | R12.1 |
| CO-2 | Missing | **Real terminal (PTY)** | `npm run dev` must work | Planned | P1 | M | R12.2 |
| CO-3 | Missing | **Shared partials / templates across pages** | Dreamweaver's best idea for static sites | Planned | P1 | M | R12.3 |
| CO-4 | Missing | **JavaScript debugger** (breakpoints in the preview) | Finding bugs without leaving the app | Desktop: the WebView's remote debugging protocol where exposed (WebView2 has CDP); browser: source-mapped `console` and error overlay only | P3 | L | — |
| CO-5 | Missing | **Content collections / simple CMS** (Markdown + front matter → pages) | Blogs and docs sites | Build step in `engine/web` rendering collections through templates | P2 | M | — |
| CO-6 | Improve | **Git stash and rebase** | Listed in limitations | Add to `engine/git` | P3 | M | — |

## Vibe

**Reference products:** Photoshop's agentic assistant and Adobe's MCP (MAX 2026), Figma agents and skills, Miro as an
MCP connector, ArtCraft (one canvas, 60+ hosted models, composition controls), Claude Code / Codex style agents.

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | About 100 tools across studios, several chats, sub-agents, skills, RAG, voice, computer use (desktop), MCP client, Ollama local and cloud models, image generation through OpenAI, undo for a whole run | Broad and local-first | `app/src/vibe`, `app/src/ai` | — | — | — |
| VI-1 | Improve | **MCP server for every studio** (today Proto only) | Agents outside OpenFini are how pros automate in 2026 | Expose the Vibe tool registry by group with the existing token and approval model | P1 | M | R6.2, R6.3, X-1 |
| VI-2 | Missing | **Provider-neutral generation layer: image, video, audio, 3D** | ArtCraft-style choice of models without lock-in | Engine kinds `imagegen`, `videogen`, `audiogen`, `meshgen` in the existing registry; one settings page with keys per provider (public APIs only); results land as layers, clips or World nodes with provenance metadata | P1 | L | PX-8, SC-10, WO-3 |
| VI-3 | Missing | **Composition-guided generation** | Control over pose, camera and layout (ArtCraft's idea) | Render a guide from World (depth, pose mannequin, blocking) or Vector (layout) and pass it as control image to providers that accept one | P2 | M | WO-3 |
| VI-4 | Missing | **Persisted plans and change sets** | Long tasks survive a restart | Listed as A13 in limits-audit | P3 | M | — |
| VI-5 | Missing | **Local TTS and STT packs** | Voice without the cloud | Planned packs | P2 | L | R11 |
| VI-6 | Missing | **Content credentials (C2PA) on AI output** | Honesty about generated media; platforms read it | Write a C2PA manifest into exported PNG/JPEG for layers created by generation engines (open specification) | P3 | M | — |

## Proto

**Reference products:** Figma (Config 2026: code layers, motion timeline, shader effects, agents), Penpot (2.16 to
2.18 in 2026: WebGL renderer beta, design tokens, background blur, stroke to path, an Enterprise tier).

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| — | Have | Frames, auto layout and grid, components and variants, variables with modes, styles, prototypes with smart animate, comments, code export (5 targets), Code studio link with DTCG tokens, imports (HTML, SVG, Sketch, Penpot, read-only `.fig`), Figma plugins (Labs), MCP server, live editing | Very broad for a preview | `engine/proto`, `app/src/proto` | — | — | — |
| PT-1 | Missing | **Version history with named versions and restore** | Teams rely on it daily | Shared document history service (X-3) storing compressed snapshots and op logs | P1 | M | X-3 |
| PT-2 | Missing | **Inspect and handoff mode with annotations and measurements** | Developers consume designs here | A read-only mode with redlines, spacing, tokens used and code snippets from the existing codegen; annotations as a comment kind | P1 | M | — |
| PT-3 | Missing | **Branching and merge** | Design systems at scale | Branch = copy with ancestry; merge with the existing three-way token merge extended to layers | P3 | L | PT-1 |
| PT-4 | Missing | **Vector networks and live booleans in Proto** | Icon work inside the design tool | Reuse VE-1 compound nodes | P2 | M | VE-1 |
| PT-5 | Missing | **Motion timeline on frames** | Figma Config 2026 | Reuse Scene's keyframe model and evaluator for frame-level animations, exported as CSS/WAAPI | P3 | L | — |
| PT-6 | Improve | **Performance on very large files** | Penpot moved to WebGL rendering for this | Canvas stays HTML/CSS (its strength); virtualize off-screen frames and measure with the existing perf harness | P2 | M | E0 |

## World

The World Studio's own audit (Blender 5.0, Spline V2 and others) and its 18-task plan are in
[world-studio.md](world-studio.md). Gaps that remain after that plan, or that the research since then changed:

| Id | Status | Capability | Why | How in OpenFini | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| WO-1 | Missing | **Geometry-node style procedural modeling** (beyond the modifier stack) | Blender 5.0 doubled down on nodes; scatter and instance workflows | A small node graph over the existing kernel operations (scatter on surface, instance on points, array, curve to tube), evaluated in a worker | P2 | XL | — |
| WO-2 | Missing | **Gaussian splats** (view and place captured scenes) | Spline, World Labs and ArtCraft all use splats | A splat layer type rendered in the WebGPU path (sorted billboards); import `.ply`/`.splat`; no editing at first | P2 | L | — |
| WO-3 | Missing | **Image or text to 3D mesh through a provider** | ArtCraft's "image to 3D mesh" | `meshgen` engine kind (VI-2); results enter as glTF | P2 | M | VI-2 |
| WO-4 | Missing | **Path-traced final renders** | Spline and Blender offer them | A progressive WebGPU path tracer for stills after the rasterizer is stable | P3 | XL | — |
| WO-5 | Improve | **Mesh kernel performance** | The 17.1 targets (100k-vertex edits under 50 ms) are tight in JavaScript | Measure first; move hot kernels to Rust→Wasm only if targets are missed | P2 | L | E5.3 |

## Cross-studio gaps

| Id | Capability | Why | How | Pri | Size | Ref |
| --- | --- | --- | --- | --- | --- | --- |
| X-1 | **MCP server for every studio** with resource views (document outline, selection, render) | Every competitor shipped an agent surface in 2026 | VI-1 | P1 | M | R6 |
| X-2 | **Macro recording, scripting and batch** across studios | Automation without an AI model; Affinity 3.3 added scripting | The command registry records parameterized steps; scripts are plain ES modules run in a sandboxed worker with the same permission model as Vibe tools; `ofini run script.js` | P2 | L | PX-6 |
| X-3 | **Version history** for every document | Undo ends at closing; teams need restore points | Content-addressed snapshot store (chunked, compressed) per document in app data; named versions; diff thumbnails | P1 | M | PT-1 |
| X-4 | **Shared text engine** (shaping, OpenType, RTL) | Layout, Vector, Document, Presentation, Proto and World text | R9 plus E2.4 | P1 | L | R9 |
| X-5 | **Shared component/symbol model** | Vector symbols, Proto components, Presentation masters | Extract the instance/override core from `engine/proto/components.js` | P2 | M | VE-2 |
| X-6 | **Real-file interop corpus per format** | Proves compatibility claims | R4.2 extended to PSD, IDML, SVG, Excalidraw | P1 | M | R4 |
| X-7 | **Accessibility of canvases** | Legal and ethical baseline | Planned | P1 | M | R17 |

## Proposed order after World

World ships through 1.4.x. The next big step is **1.5 "Depth and engines"** followed by **2.0** (the file-format
change of R13). Performance work runs in parallel as waves E0 to E5 of the
[companion document](optimization-native-engines.md#wave-plan); feature tasks below are each one pull request, about
four in parallel.

| Wave | Version | Feature tasks (parallel) | Depends on |
| --- | --- | --- | --- |
| G1 | 1.5.0 | X-1/VI-1 MCP for all studios · VE-1 live booleans (R8) · PX-7 Harmonize + PX-15 wiki · WB-4 board presentation + WB-2 libraries | E0 harness |
| G2 | 1.5.x | VI-2 generation layer (image first, PX-8) · LA-3 anchored objects + LA-5 preflight · SC-7 loudness + SC-5 LUT/scopes · X-3 version history (PT-1) | G1, E1 |
| G3 | 1.5.x | LA-2/X-4 shaping (R9) · VE-2 symbols + VE-3 text on path · DO-2 PDF editing (annotate, forms) · SH-1 LET/LAMBDA/spill (R10.2/3) | E2.4 for shaping |
| G4 | 1.6 | PX-1 smart objects · PX-3 RAW (R14) · SC-2 native export (E4.1) · CO-1/CO-2 language worker and PTY (R12) | E4 |
| G5 | 2.0 | PX-2 16-bit tiled layers (R13) · LA-1 footnotes (R15) · SC-1 auto captions (R11.2) · PT-2 inspect mode | E5 |

## Open questions

* Generation providers (VI-2): which providers to ship connectors for by default, and whether connectors live in the
  app or as extensions, to keep the MIT app neutral and small.
* Reuse of Craft crates (PX-3, PX-12): the owner decides per crate after the review in E4.2; default is "ideas only".
* Version history (X-3): local only, or synced through the collaboration relay?
* Smart objects (PX-1) and symbols (VE-2) both want linked sub-documents; agree on one reference model before either
  starts.

## Sources

Accessed 2026-12-05 unless noted. Roadmap-era sources (Photoshop MAX 2026, Figma Config 2026, Resolve 21/21.1,
LibreOffice 26.8) are listed in [roadmap-next-major.md](roadmap-next-major.md#competitive-landscape); World's in
[world-studio.md](world-studio.md#2-competitive-audit).

ArtCraft, PhotoCraft and the Craft libraries (license files read through the GitHub API):

* [storytold/artcraft](https://github.com/storytold/artcraft) — README, `LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE`
* [Relicensing commit 8abde75 (#2043)](https://github.com/storytold/artcraft/commit/8abde75133d2d66fe73b8184eaec8372efae2abf)
  and the previous [ArtCraft License (WIP)](https://github.com/storytold/artcraft/blob/910bfe4e8494976b936772214142bb52593819f2/LICENSE.md)
* [storytold/photocraft](https://github.com/storytold/photocraft) — README, `NOTICE`, `docs/brand/LICENSE-brand.txt`
* [storytold/craft-libs](https://github.com/storytold/craft-libs) — `NOTICE`, crate list
* [storytold/artcraft-services](https://github.com/storytold/artcraft-services) — no license
* [getartcraft.com](https://getartcraft.com/)

Competitors:

* [PetaPixel: Affinity 3.3 powers up RAW processing](https://petapixel.com/2026/09/15/affinity-3-3-powers-up-the-free-apps-raw-photo-processing/)
* [CG Channel: Canva releases Affinity 3.3](https://www.cgchannel.com/2026/09/canva-releases-affinity-3-3/)
* [AlternativeTo: Canva ProSuite launches alongside Affinity 3.3](https://alternativeto.net/news/2026/9/canva-prosuite-launches-alongside-affinity-3-3-its-biggest-photo-editing-update-yet/)
* [PetaPixel: Affinity's first free update (3.1)](https://petapixel.com/2026/03/17/affinitys-first-free-update-adds-new-features-and-camera-raw-profiles)
* [AlternativeTo: Affinity light mode, pixel to vector, layer blending](https://alternativeto.net/news/2026/3/affinity-s-latest-update-brings-light-mode-pixel-to-vector-conversion-and-layer-blending)
* [Adobe blog: MAX 2026 Creative Cloud announcements](https://blog.adobe.com/en/publish/2026/11/10/explore-new-ways-create-across-creative-cloud-adobe-firefly-while-advancing-craft-precision-choice-control)
* [TechCrunch: Adobe adds more AI and launches an MCP](https://techcrunch.com/2026/11/10/adobe-adds-more-ai-to-its-products-and-launches-an-mcp/)
* [Adobe: What's new in Premiere](https://helpx.adobe.com/premiere-pro/using/whats-new.html)
* [Adobe community: What's new in Premiere 26.5](https://community.adobe.com/announcements-727/what-s-new-in-adobe-premiere-26-5-september-2026-1641187)
* [Inkscape 1.4 release notes](https://inkscape.org/doc/release_notes/1.4/Inkscape_1.4.html) and the
  [1.5 draft](https://wiki.inkscape.org/wiki/Release_notes/1.5)
* [Scribus on Wikipedia (1.6.7 stable, 1.7.4 preview)](https://en.wikipedia.org/wiki/Scribus) and
  [Scribus 1.7.3 and 1.6.6 released](https://www.linuxcompatible.org/story/scribus-173-and-166-released/)
* [OnlyOffice Docs 9.4](https://onlyoffice.com/blog/2026/05/onlyoffice-docs-9-4) and
  [9.3](https://onlyoffice.com/blog/2026/02/onlyoffice-docs-9-3)
* [Miro: Canvas 26 product highlights](https://miro.com/blog/canvas-26-product-highlights/)
* [Excalidraw+ changelog](https://plus.excalidraw.com/changelog)
* [Penpot 2.16: WebGL beta and tokens](https://alternativeto.net/news/2026/6/penpot-2-16-introduces-webgl-beta-and-design-token-enhancements/),
  [Penpot 2.18: Enterprise and stroke to path](https://alternativeto.net/news/2026/9/penpot-2-18-brings-enterprise-and-stroke-to-path-tools/)
* [Spline V2](https://updates.spline.design/changelog/introducing-spline-v2)
* [Blender 5.0 release notes](https://developer.blender.org/docs/release_notes/5.0/)
* [CapCut: auto captions on desktop](https://capcut.com/desktop/captions-for-video)
* [IronCalc](https://github.com/ironcalc/IronCalc) (MIT OR Apache-2.0 spreadsheet engine)
* [rawloader](https://github.com/pedrocr/rawloader) (LGPL-2.1)
