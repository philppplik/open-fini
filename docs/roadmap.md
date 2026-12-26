# Roadmap

OpenFini is at 1.4.0-beta.3 (see [CHANGELOG.md](../CHANGELOG.md) for what each release shipped). This page is the short entry
point: where the plan lives, what is known to be missing, and how to help. It is not a backlog of its own.

## What is planned

**Start here:** [concepts/ai-native-suite.md](concepts/ai-native-suite.md) is the master plan for the next stretch. It puts
all open work of the concepts below into one order (quick wins, then waves W0 to W5) and adds AI workflows, a live view of
what the AI builds, hands-free voice, local models with one button, external agents, linked studios, games, 3D for films,
Office depth and motion in Proto.

The plan toward the next major release (2.0) is [concepts/roadmap-next-major.md](concepts/roadmap-next-major.md): themes,
a prioritized list (R1 to R22) with one-pull-request tasks, and four release waves.

| Wave | Version | Focus |
| --- | --- | --- |
| 0 | 1.2.x | Publish and sign the releases, close the code-scanning alerts, refresh this page |
| 1 | 1.3 | Desktop smoke tests and an Office/PDF interop corpus in CI, Pixel live filters off the main thread, OpenFini as an MCP server, referenced media in the Scene Studio |
| 2 | 1.4 | Live boolean shapes, OpenType features and variable fonts, Office interop depth, optional local engines (captions, OCR, segmentation), a TypeScript worker and PTY terminal in the Code studio, canvas accessibility |
| 3 | 2.0 | 16-bit tiled Pixel layers (a file format change), RAW decoding, footnotes and tagged PDF, tracking and stabilization in Scene, touch layouts |

The **Proto Studio** for interface design and prototyping (frames, components, variants, auto layout, prototype
links) is in Labs; its design is in [concepts/proto-studio.md](concepts/proto-studio.md). The
2.0 plan only references it where items overlap, such as components, constraints and live booleans.

The **World Studio** for 3D (modeling with a modifier stack, sculpting basics, PBR materials with a node editor and
custom shaders, WebGPU rendering with a WebGL 2 fallback, animation on the Scene Studio's timeline, glTF first, 3D in
the other studios, assistant, MCP and `ofini world`) is designed for the 1.4.x releases:
[concepts/world-studio.md](concepts/world-studio.md) and [ADR 0035](adr/0035-world-studio.md). A first part is in Labs.

A **Sound Studio** (beats, songs, speech, sound effects and mixing, with one sound engine for all studios) is proposed
for Labs in 1.5.x: [concepts/sound-studio.md](concepts/sound-studio.md) and [ADR 0044](adr/0044-sound-engine.md).

What comes after the World Studio is researched in two concepts: a per-studio gap analysis against the products
people switch from, with priorities and sizes ([concepts/studio-gap-analysis.md](concepts/studio-gap-analysis.md),
including what OpenFini may reuse from the MIT/Apache-licensed ArtCraft apps), and a plan for performance and native
engines: hotspots, what moves to workers, WebAssembly, WebGPU or Rust, budgets and waves
([concepts/optimization-native-engines.md](concepts/optimization-native-engines.md)).

How every studio gets more precise functions that people and AI agents can use, without a crowded interface, is planned
in [concepts/suite-tools-and-skills.md](concepts/suite-tools-and-skills.md): one capability registry, MCP and `ofini` for
all studios, tools and skills per studio, print, digital and technical work, UX budgets, a bug hunt and waves S1 to S4.
[capabilities.md](capabilities.md) is generated from the code and shows what exists per studio today.

Smart objects, smart effects, masks with rules and layer functions for all studios are planned in
[concepts/smart-layer.md](concepts/smart-layer.md).

One record of who changed what, with which AI, in all studios, with suggestions, version comparison and honest marks in
exports, is planned in [concepts/provenance-and-history.md](concepts/provenance-and-history.md).

The next Code Studio, with a calm bar, motion for the web, shared parts and tools for whole applications, is planned in
[concepts/code-studio-next.md](concepts/code-studio-next.md).

One export window for all studios, presets by purpose, checks before export, the depth for print, video, office and 3D, and the engines for it, is planned in
[concepts/export.md](concepts/export.md).

Working together, security first: lasting identities, invitations that are asked for and expire, tasks in comments, guest review, offline work, variants and agents as participants, is planned in
[concepts/collaboration.md](concepts/collaboration.md).

Pictures, videos, music and sounds from free providers in the Assets panel of every studio, with license and credits, are planned in
[concepts/stock-media.md](concepts/stock-media.md).

RAW files, light and color at a professional level and a library over folders on disk, as a mode in Pixel, are planned in
[concepts/photo-raw.md](concepts/photo-raw.md).

How we find out what helps AI models and people, with sixteen checked tasks, a baseline of the tool search and a short test with real people, is described in
[concepts/field-research.md](concepts/field-research.md).

Approved and proposed ideas, each with its audience, what it builds on and its size, are collected in
[concepts/ideas-backlog.md](concepts/ideas-backlog.md).

Things that fall into place, a level kit, walking and simple blocks for World, with a page to share, are planned in
[concepts/playable-world.md](concepts/playable-world.md).

Packaging that folds in 3D while you design it flat is planned in
[concepts/packaging-3d.md](concepts/packaging-3d.md).

Project Notes, which tell every AI in a project its goal, audience, brand and decisions, are planned in
[concepts/project-brain.md](concepts/project-brain.md).

PDF files that screen readers understand are planned in
[concepts/accessible-pdf.md](concepts/accessible-pdf.md).

The print traffic light and catalogs from a table are planned in
[concepts/print-check.md](concepts/print-check.md).

Live symmetry, repeating objects and strokes that change in width are planned in
[concepts/vector-live.md](concepts/vector-live.md).

Two more concepts cover building software in OpenFini: from a prompt to a running, tested and published app in the
Vibe Studio ([concepts/vibe-studio-next.md](concepts/vibe-studio-next.md)), and the Code Studio as the IDE, with folder
workspaces, language servers, a debugger, tests and a real terminal instead of a separate IDE studio
([concepts/code-studio-ide.md](concepts/code-studio-ide.md)). Both rest on
[ADR 0037](adr/0037-project-processes-and-trust.md).

These are plans, not promises: the order can change with feedback and contributions.

## What is missing today

[known-limits.md](known-limits.md) is the single list of what OpenFini does not do yet, does only partly, or has never
been verified on real hardware, per area. The studio guides add detail where it matters (for example
[code-studio.md](code-studio.md#limitations), [scene-studio.md](scene-studio.md#limits) and
[office-suite.md](office-suite.md#roadmap-office-depth)). When an item is done it is removed there and noted in
`CHANGELOG.md`.

The headline gaps that people switching from other tools notice first: Pixel editing is 8 bits per channel with no
RAW decoding, boolean shapes are destructive, there are no OpenType features or right-to-left text, the Layout
studio has no footnotes or tagged PDF, the Code studio has no language server or full terminal, and the canvas is
pointer-driven (no keyboard drawing or screen-reader descriptions of objects).

## How to help

Pick an item from the roadmap or from [known-limits.md](known-limits.md), open an issue to agree on the approach, and
read [CONTRIBUTING.md](../CONTRIBUTING.md). Small, well-tested pure modules under `app/src/engine/` are the easiest way
to start. Tasks in the roadmap list their files and acceptance criteria, so each one can become one pull request.
