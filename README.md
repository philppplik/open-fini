<div align="center">

<img src="app/icons/icon.svg" alt="" width="88" height="88" />

# OpenFini

**A free creative suite in one small app: drawing, photos, print, websites, documents and film, with an AI assistant if you want one.**

[![CI](https://github.com/philppplik/open-fini/actions/workflows/ci.yml/badge.svg)](https://github.com/philppplik/open-fini/actions/workflows/ci.yml)
[![Latest stable version](https://img.shields.io/github/v/release/philppplik/open-fini?label=stable)](https://github.com/philppplik/open-fini/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**[Website](https://ofini.philipp-paulik.de)** · **[Download](#try-it)** · **[Documentation](https://github.com/philppplik/open-fini/wiki)**

<img src="docs/media/suite.webp" width="850" alt="One project in four studios, one after the other: the logo of a café in Vector, its poster in Layout, the poster on a board in a 3D scene in World, and the finished website in Code." />

<sub>One made-up café: logo in Vector, poster in Layout, a 3D scene in World, the website in Code.</sub>

</div>

OpenFini runs on Windows, macOS and Linux, and in the browser. There is no account and no telemetry, and your files stay on your
device. The code is plain JavaScript modules without a framework, in a [Tauri](https://tauri.app) shell.

## Try it

| You have | Take this file from the [latest stable release](https://github.com/philppplik/open-fini/releases/latest) |
| --- | --- |
| Windows | `…_x64-setup.exe`, or `…_arm64-setup.exe` for ARM; no administrator rights needed |
| macOS | `…_aarch64.dmg` for Apple Silicon, `…_x64.dmg` for Intel |
| Linux | `.AppImage`, `.deb` or `.rpm`, for x64 and ARM64 |
| Only a browser | `…-pwa.zip`, to [host yourself](docs/building.md), or [run it from source](#build-from-source) |

Windows and macOS warn about an unknown publisher at the first start. [What to click](docs/building.md#running-unsigned-builds).

**Stable, beta, Labs.** Stable is for work. A [beta](https://github.com/philppplik/open-fini/releases) shows the next version early:
keep copies of your files. *Labs* studios are previews you turn on in *Settings ▸ Labs*. The pictures on this page show the
1.4 beta.

## What it looks like

All of it is recorded in the real app.

### The assistant works where you can see it

<img src="docs/media/assistant.webp" width="850" alt="The assistant turns a gray poster into an evening scene. Its pointer goes to the sky, the sun, the mountains and the title, changes each one, and adds a date." />

Its pointer goes to each object it changes, and you can undo single steps or the whole run. *Recorded with a scripted demo in place of an AI
model.* AI is off until you turn it on. Then you choose: a provider with your own key, Ollama or LM Studio, or (1.4 beta) a
[model that runs on your computer](docs/local-models.md). [More about Vibe](docs/vibe-studio.md)

### Curves in Pixel

<img src="docs/media/pixel-curves.webp" width="850" alt="In Pixel Studio a picture of a harbor gets more contrast while two points of a curve are dragged over the histogram." />

Adjustments are layers, so the picture itself never changes. *This panel: 1.4 beta.*
[More about adjustments](docs/pixel-histogram.md)

### Show me

<img src="docs/media/show-me.webp" width="850" alt="A guide asks to click a rectangle, then points at the field Corner radius. A number is typed and the corners become round." />

Ask how something is done, and a pointer leads you through the real interface. You do the clicks. It works without AI.
*1.4 beta.* [More about Show me](docs/show-me.md)

### Animated templates in Scene

<img src="docs/media/scene-template.webp" width="850" alt="In Scene Studio a single line draws a house, a car and a heart, and ends in the title The way home." />

Change the words and colors, then export a video or a GIF. *Templates: 1.4 beta.* [More about Scene](docs/scene-studio.md#templates)

### Code and page side by side

<img src="docs/media/code-website.webp" width="850" alt="In Code Studio the last word of a headline is typed anew in the HTML, and the page beside it follows." />

Work in the code or in the page; both change the same files. [More about Code](docs/code-studio.md)

### Aurora Isle in World

<img src="docs/media/world-isle.webp" width="850" alt="The camera flies around a small island while it turns from wireframe to gray shapes, to colors, and to an evening with northern lights." />

A 3D scene that comes with the app, from wireframe to light. You can take it apart. *Labs, 1.4 beta.*
[More about World](docs/world-studio.md)

### Beats in Sound

<img src="docs/media/sound-steps.webp" width="850" alt="A drum pattern plays in Sound Studio: the playhead runs over the step grid beside sixteen pads." />

Pads, a step grid, ready-made patterns, and a timeline for whole songs. *Labs, 1.4 beta.* [More about Sound](docs/sound-studio.md)

## The studios

| Studio | For | Available |
| --- | --- | --- |
| **Vector** | Logos, icons, illustrations | Stable |
| **Pixel** | Editing photos, painting | Stable |
| **Layout** | Flyers, brochures, books for print | Stable |
| **[Code](docs/code-studio.md)** | Websites, in code and by hand on the page | Stable |
| **[Vibe](docs/vibe-studio.md)** | Chat with the assistant, which works in the other studios | Stable |
| **[Office](docs/office-studio.md)** | Text documents, spreadsheets, presentations, whiteboards | Stable |
| **[Scene](docs/scene-studio.md)** | Cutting video, animation | Stable |
| **[Proto](docs/proto-studio.md)** | App screens and clickable prototypes | Labs |
| **[World](docs/world-studio.md)** | 3D scenes | Labs, 1.4 beta |
| **[Sound](docs/sound-studio.md)** | Beats and songs | Labs, 1.4 beta |

The [studios guide](docs/studios.md) lists the tools. OpenFini also opens [files of other programs](docs/file-compat.md), lets people
[edit together](docs/collaboration.md) in encrypted rooms without an OpenFini server, and can be [extended](docs/bundled-extensions.md).

## For people who use agents

Claude Code, Codex, Cursor and other agents can work in OpenFini through [MCP](https://modelcontextprotocol.io). The desktop app brings
the command `ofini`. All studios except Sound: 1.4 beta. Version 1.3 offers Proto designs only.

**In the open app.** Turn on *Settings ▸ Artificial intelligence ▸ MCP server*, choose *Connect an agent* and copy the setup. For Claude
Code it looks like this:

```sh
claude mcp add openfini --env OFINI_MCP_TOKEN=<token> -- ofini mcp
```

You decide for each document whether the agent may read or change it, and each change is one undo step.

**On a file, without the app:**

```sh
ofini new layout flyer.ofini --size a5
ofini export flyer.ofini --format pdf
ofini scene new oneline film.ofini title="The way home"
claude mcp add flyer -- ofini mcp --file flyer.ofini --write
```

[MCP setup and permissions](docs/mcp-server.md) · [Guide for agents](docs/agent-guide.md) · [All `ofini` commands](docs/cli.md)

## Build from source

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/philppplik/open-fini.git
cd open-fini
npm install
npm start
```

Open <http://localhost:4173>. There is no build step: edit a file in `app/` and reload. The desktop app also needs Rust and
[a few system packages](src-tauri/README.md); then `npm run tauri:dev` starts it.

| Folder | What is in it |
| --- | --- |
| `app/src/core`, `app/src/engine` | Documents, undo, and the engines, which also run without a browser |
| `app/src/studios`, `app/src/ui`, `app/src/commands` | Studios, panels, and everything a menu can do |
| `app/src/ai`, `app/src/vibe` | The assistant and its tools |
| `cli`, `src-tauri` | The command `ofini` and the desktop shell in Rust |
| `extensions`, `sdk` | Extensions that come with the app, and what you need to write one |
| `tests`, `docs`, `wiki` | Tests, developer docs, user manual |

**Start here:** the [developer guide](docs/development.md) has a map of the code and recipes for common changes.

**Check your change:**

```sh
npm test                                # unit tests
npm run build && npm run check:size     # production build and size limits
npm run journeys -- undo-vector         # the real app in a headless browser; needs Chrome, Edge or Chromium
```

**Write an extension:** `npm run ext:create -- acme.hello` creates one that you can load at once.
[Tutorial](docs/extensions.md#tutorial-your-first-extension)

**Contribute:** read [CONTRIBUTING.md](CONTRIBUTING.md), or pick something from the [known limits](docs/known-limits.md). Please report
security problems [privately](SECURITY.md).

## Honest limits

- The project is young. [Known limits](docs/known-limits.md) says what is missing, half done or never tried on real hardware.
- Not every platform has been tried on a real computer: [platform support](docs/platform-support.md).
- *Edit together* is a beta. [What is live and what is not](docs/collaboration.md#what-is-live-and-what-is-not)
- With an online AI provider, your requests go to that provider. Local models know less and see no pictures.

## License and credits

[MIT](LICENSE). OpenFini is an independent project, not affiliated with any commercial product, and contains no code or artwork from
proprietary programs ([clean-room policy](docs/clean-room.md)). It does build on open-source work, such as Shoelace, CodeMirror, three.js
and pdf.js, and its sound engine includes adapted code from FilmCraft and LoopCraft. All parts and their licenses are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
