# The `ofini` command line tool

`ofini` works with OpenFini projects from a terminal: inspect, validate, diagnose and repair `.ofini` files, create
new projects from the app's templates, convert Office files and export to the formats whose writers run without a
window. It comes with the desktop app and needs nothing else. Architecture: [ADR 0032](adr/0032-ofini-cli.md) and
[ADR 0038](adr/0038-installed-cli.md). Diagnose and repair in detail: [doctor.md](doctor.md).

## Install

Install the desktop app, open a **new** terminal and type `ofini help`:

| Package | What to do |
| --- | --- |
| Windows setup or MSI | Nothing. The installer puts both commands on your PATH and the uninstaller removes them |
| Linux `.deb`, `.rpm` | Nothing. The commands are in `/usr/bin` |
| macOS | Drag OpenFini to *Applications*, start it, then *Help ▸ Command Line Tool… ▸ Install command line tool*. macOS may ask for your password, because the links go to `/usr/local/bin` |
| Linux AppImage | *Help ▸ Command Line Tool… ▸ Install command line tool* puts a copy in `~/.local/bin`; starting a newer AppImage updates it. Without the app window: `./OpenFini*.AppImage setup install` |

There are two names for one program:

| You type | What happens |
| --- | --- |
| `ofini <command>` | Runs the command in the terminal |
| `openfini <command>` | The same |
| `openfini poster.ofini`, `openfini .` | Opens the file or folder in the app; the terminal stays free |
| `openfini` | Opens the app |

A command name wins over a file of the same name: `openfini ./info` opens the file.

*Settings ▸ Command line* shows the state, version and location, with *Repair* and *Remove*. In a terminal,
`ofini setup` does the same (`status`, `install`, `repair`, `remove`; `--dry-run` only shows the steps), and
`ofini doctor` includes the installation. The version is always the app's own.

**With Node.js.** From a clone of the repository the same commands run on Node.js 20 or later:

```sh
npm link            # or: npm install -g .   puts `ofini` on your PATH
npx ofini help      # without installing (inside the clone)
npm run ofini -- info poster.ofini
npm run ofini:bin   # builds the standalone program (needs Rust and a C compiler)
```

The installed program uses a JavaScript interpreter without a just-in-time compiler: most commands take well under a
second, but heavy work such as `world render --preview` or simplifying large meshes is up to ten times faster with Node.js. Shell completion:

```sh
eval "$(ofini completion bash)"                       # ~/.bashrc
eval "$(ofini completion zsh)"                        # ~/.zshrc
ofini completion fish > ~/.config/fish/completions/ofini.fish
ofini completion powershell | Out-String | Invoke-Expression   # $PROFILE
```

## Commands

| Command | What it does |
| --- | --- |
| `ofini info <file...>` | Kind, studio, format version, size, pages, layers by type, text stories, fonts, assets, pixel layers, website and media files, preview |
| `ofini validate <file...>` | Checks files; exit code 1 when one has errors (`--strict`: also warnings) |
| `ofini doctor [file...]` | Diagnoses files and repairs them with `--fix`; without files, checks the command line environment |
| `ofini export <file...> --format <fmt>` | Exports a project (`--out`, `--pages`, `--no-background`) |
| `ofini convert <in> <out>` | Opens `.ofini` or an Office file and writes the format of the output name |
| `ofini formats [file]` | Lists export and import formats, or what one file can become |
| `ofini extract <file> --assets\|--text\|--json` | Writes embedded pictures, pixel layers, media and website files to a folder; prints the text; prints `document.json` |
| `ofini ls <file>` | Lists the parts inside a project file (size, CRC-32, what each part is) |
| `ofini new <kind> <file>` | Creates an empty project from the app's templates (`--template`, `--size`, `--pages`, `--title`, `--list`) |
| `ofini templates [words\|id]` | Every template of every studio (`--for`, `--purpose`, `--kind`, `--json`); `ofini new <template id> <file>` makes a file from one ([templates.md](templates.md)) |
| `ofini unpack <file> [folder]` | Unpacks a project into a folder (`--pretty` indents `document.json` for diffs in Git) |
| `ofini pack <folder> [file]` | Packs such a folder into an `.ofini` file (the type marker first and stored) |
| `ofini diff <a> <b>` | Structural comparison: title, kind, pages, layer counts, text stories, stored parts; exit code 1 when they differ |
| `ofini board explain <file>` | Write and draw an explanation on a whiteboard, from `--script <file.json>` or a ready `--sample` ([office-board.md](office-board.md#explain)) |
| `ofini world <command>` | 3D scenes and files: `info`, `tree`, `inspect`, `validate`, `lint`, `convert`, `optimize`, `export`, `bake`, `apply`, `diff`, `send`, `render` ([below](#world-scenes)) |
| `ofini scene <command>` | Videos of the Scene Studio from templates: `templates`, `new`, `add`, `fill` ([below](#scene-templates)) |
| `ofini sound <command>` | Songs of the Sound Studio: `describe`, `validate`, `plan` ([below](#sound)) |
| `ofini layout <command>` | Pages and master pages of a layout ([below](#layouts)) |
| `ofini proto <command>` | Proto designs: `info`, `tree`, `inspect`, `validate`, `lint`, `render`, `assets`, `tokens`, `flows`, `diff`, `page`, `apply` ([below](#proto-designs)) |
| `ofini extension <command>` | Tools of the built-in extensions: `list`, `show`, `run` ([below](#extensions)) |
| `ofini studios [name]` | What each studio is for, what it is not for, and how work moves between them |
| `ofini app <command>` | Works in the documents of the running desktop app: `list`, `state`, `find`, `describe`, `run`, `picture`, `log` ([below](#working-in-the-running-app)) |
| `ofini mcp [--file <file> [--write]] [--studio <list>]` | MCP server for agents over stdio: relays to the desktop app, or serves one file without it ([below](#mcp-server)) |
| `ofini open <file...>` | Opens files or a folder in the app: a video becomes a film, music a song |
| `ofini setup [action]` | Shows, installs, repairs or removes the installed commands ([above](#install)) |
| `ofini version` | Version, document format, JavaScript engine and platform |
| `ofini help [command]` | Help, options and examples of a command |
| `ofini completion <shell>` | Completion script for bash, zsh, fish or PowerShell |

`list` is an alias of `ls`, `check` of `validate`. `ofini` without arguments in a terminal starts the
**interactive mode**: a prompt `ofini ›` with history (Up and Down, this session) and Tab completion of commands,
options, kinds and file paths; every line runs the same commands; `exit` or Ctrl+D leaves. When input or output is not
a terminal, `ofini` without arguments prints a usage error instead.

## Options for every command

| Option | Effect |
| --- | --- |
| `--json` | Machine-readable JSON on standard output (one object, or an array for several files) |
| `-q`, `--quiet` | Only results and errors |
| `--no-color` | No colors. Colors are also off when `NO_COLOR` is set, `TERM=dumb`, or output is not a terminal; `FORCE_COLOR=1` or `--color` turns them on |
| `-h`, `--help` | Help for the command |
| `--name <file>` | The name to assume for standard input (`-`), so the format is known: `cat a.docx \| ofini convert - a.md --name a.docx` |

File arguments accept wildcards (`*.ofini`, `designs/**/*.ofini`, `report-?.ofini`, `[ab].ofini`), also in shells that do
not expand them (cmd.exe, PowerShell) and when quoted. `-` reads standard input or writes standard output where
it makes sense (`info`, `validate`, `doctor`, `export -o -`, `convert`, `extract`). Commands that write never replace an
existing file without `--force` (`-f`).

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success (no errors; warnings allowed unless `--strict`) |
| 1 | Problems found: validation or Doctor errors, damaged input, `diff` found differences |
| 2 | Usage error: unknown command or option, missing argument, invalid value |
| 3 | File error: not found, unreadable, not writable, or the output exists (use `--force`) |
| 4 | Not supported headless: the format or operation needs the app (rendering) |
| 5 | Internal error (please report it with the command you ran) |
| 130 | Interrupted (Ctrl+C) |

With several files the worst code wins; one unreadable file does not stop the others.

## Formats

| Project | `ofini export` / `convert` formats |
| --- | --- |
| Design (Vector, Pixel, Layout) | `svg` (one file per page, pictures and pixel layers embedded as they are stored), `pdf` (vector pages only), `txt` |
| Website (Code studio) | `zip` (the website files) |
| Document | `docx`, `odt`, `rtf`, `html`, `md`, `txt`, `pdf` |
| Spreadsheet | `xlsx`, `ods`, `csv`, `tsv`, `pdf` |
| Presentation | `pptx`, `odp`, `pdf` |
| Whiteboard | `excalidraw`, `tldraw`, `svg`, `pdf` |
| Scene | project only |
| Proto (Labs) | project only; SVG, assets and tokens with [`ofini proto`](#proto-designs) (code export follows) |
| Every project | `ofini`, `json` (the document content, indented) |

`convert` reads `.ofini` and the formats the Office apps open: `.docx`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`,
`.xlsx`, `.ods`, `.csv`, `.tsv`, `.pptx`, `.odp`, `.excalidraw`, `.tldraw` (`ofini formats` prints the live list).

**What needs the app.** PNG, JPEG, WebP, AVIF, GIF, TIFF, PSD, video, PDF of design pages that contain pictures or
pixel layers, pages with adjustment layers, and Office exports that need rendering (PNG of sheets, slides and boards;
pictures in some formats). These are rendered by the app's canvas engine; `ofini` refuses them with exit code 4
instead of drawing them differently. Text in a design PDF uses the PDF base fonts (Helvetica, Times, Courier) and
text layout uses their metrics, so line breaks can differ slightly from the app, which measures the real fonts.

## Kinds and templates for `ofini new`

`vector`, `pixel`, `layout` (sizes: `full-hd`, `hd`, `4k`, `mobile`, `tablet`, `a3`, `a4`, `a5`, `letter`, `legal`,
`tabloid`, `business-card`, `postcard`, `square`, `story`, `open-graph`, `icon`, or `WIDTHxHEIGHT` with `px`, `mm`,
`in` or `pt`), `code` (the Code studio's website templates), `document`, `sheet`, `slides`, `board` (the Office apps'
templates), `scene` (the Scene Studio's templates) and `proto` (`blank`, `desktop` with a 1440 × 1024 frame, `phone`
with a 390 × 844 frame; `--size` makes one frame of any size). `ofini new --list` prints every template id. New
projects have no preview image; the app adds one when it saves them.

## Layouts

`ofini layout <command> <file.ofini>` changes pages with the same functions as the app and the assistant (the capability
registry, [reference with every option](capabilities.md#registry-reference)). `ofini layout page create` and
`ofini layout page-create` are the same. A command that changes something needs `--in-place`, `--out <file>` or `--dry-run`.

```bash
ofini layout page-list book.ofini --json
ofini layout page-create book.ofini --after page:last --count 4 --in-place
ofini layout page-delete book.ofini --pages page:5-6 --dry-run
ofini layout master-create book.ofini --header="{title}" --footer="{date}" --page-number --apply-to page:inner --in-place
ofini layout master-item-override book.ofini --pages page:3 --items Header --text "Contents" --in-place
```

Pages are named by reference: `page:3`, `page:3-8`, `page:5-`, `page:odd`, `page:even`, `page:inner` (all but the first and
last), `page:last`, `all`, an id, or a list with exceptions such as `all,!page:1`. With `--json` an error is an object with a
`code`, the `candidates` that exist and an example call.

## Proto designs

`ofini proto <command>` works with Proto Studio designs (Labs) through the same engine modules as the app
([concept §9](concepts/proto-studio.md#9-cli)). A design is read from an `.ofini` file, from its `document.json` (after
`ofini unpack`) or from a bare model (`*.json`); commands that change a design write the same kind of file, keep the
rest of an `.ofini` file (preview, media) and refuse a design with validation errors or a newer schema. `ofini help
proto <command>` lists every option.

| Command | What it does |
| --- | --- |
| `ofini proto info <file...>` | Pages, frames, layers by type, components with variants and instance counts, variable collections and modes, styles, media, flows, health |
| `ofini proto tree <file> [--page] [--node] [--depth] [--boxes]` | The layer outline: id, type, name, sizes, layout, text, instance, bindings, styles, modes, interactions; `--boxes` adds positions and sizes from the pure solver |
| `ofini proto inspect <file> --node <ids> [--resolved] [--css]` | Full JSON of layers (also instance-inner keys such as `n5/n22`), the resolved layer, its CSS declarations and its solver box |
| `ofini proto validate <file...> [--strict]` | Schema, references and limits; exit code 1 on errors (and on a newer schema) |
| `ofini proto lint <file...> [--rules] [--format text\|json\|sarif] [--fix]` | Design lint (below); exit code 1 on errors (`--strict`: warnings too); `--fix` writes `<name>.fixed.ofini` (or `--out`, `--in-place`) |
| `ofini proto render <file> [--node \| --page] [--out]` | SVG of layers (default: the top-level layers of the first page, one file each; `--background page` puts the page's color behind them, nothing when it is transparent) through the pure layout solver; `--mode`, `--scale`, `--background`, `--media embed\|link\|none` |
| `ofini proto assets <file> [--node] [--out dir]` | Vector layers (or the chosen layers) as SVG and embedded media as files, into `<name>-assets` |
| `ofini proto tokens <file> [--format dtcg\|css\|tailwind\|swift\|json] [--mode]` | Design tokens: DTCG 2025.10 (default), CSS custom properties, Tailwind v4 `@theme`, Swift, or plain values per variable name (`json`) |
| `ofini proto export <file> [--format html\|react\|react-tailwind\|tailwind\|swiftui] [--node \| --page] [--out dir\|-]` | Code export ([user guide](proto-studio.md#code-export)) into `<name>-<format>` (default html): pages, components, variables and images; `--js` for JavaScript React, `--data-ids` marks elements with layer ids, `--keep-wrappers`, `--mode`; `-o -` prints the text files. `--format prototype-html` writes one offline HTML file that plays the prototype ([user guide](proto-studio.md#export-as-an-html-prototype)) to `<name>.prototype.html` (or `-o file.html`, `-o folder/`, `-o -`); `--flow <id or name>` picks the starting flow, `--node` a starting frame |
| `ofini proto tokens import <file> <tokens.json\|->` | Imports DTCG tokens (`--collection`, `--mode`); needs `--out`, `--in-place` or `--dry-run` |
| `ofini proto flows <file...> [--page]` | Prototype flows: the screens each flow reaches from its start and the interactions on them; exit code 1 when a start frame or a target is missing |
| `ofini proto diff <a> <b>` | Structural diff: pages, layers (with the changed fields), collections, variables, styles, media; exit code 1 when they differ |
| `ofini proto import <file\|->` | A new design from HTML (static CSS cascade, approximate), SVG, a Sketch file, a Penpot export or an image (`--from` forces the format; `-o` the output, default `<name>.ofini`; `--width` the HTML viewport); `--into <design>` adds the import to a design instead (with `--out`, `--in-place` or `--dry-run`; Sketch and Penpot pages become pages, `--one-page` puts them side by side). Prints the import report. Figma `.fig` files (Labs: read only, best effort) need `--from fig`; without it they exit 4 |
| `ofini proto link <design> <project-folder>` | The Code studio link against a folder: syncs the DTCG tokens file both ways (`--tokens`, default `tokens/tokens.json`, three-way per token with the state stored in the design; `--prefer design\|file` decides tokens changed on both sides) and writes `tokens.css` and the linked layers (`--node`, default every top-level frame and component) as code between guarded markers into `--dir` (default `proto`) in `--format`. Code outside the markers is never changed; regions edited by hand are kept, conflicts exit 1 unless `--overwrite`. The design keeps the link and sync state: `--in-place`, `--out`, `--dry-run`, or `--status` (report only) |
| `ofini proto page <file> [--page] [--background transparent\|#rrggbb] [--rename]` | Sets a page's background ([transparent](proto-studio.md#transparent-canvas) or a color) or name; needs `--out`, `--in-place` or `--dry-run` |
| `ofini proto apply <file> <ops.json\|->` | Applies operations (one object, an array or `{ "ops": [...] }`; also `--ops '<json>'`) as one all-or-nothing batch; needs `--out`, `--in-place` or `--dry-run`; `--seed` makes new ids reproducible |

`--mode Theme=dark,Density=compact` picks variable modes by collection and mode name (or id); for `render`, `inspect`
and `tree --boxes` they are set on the top-level layer, so they win over the mode it picks itself. `--node` takes ids,
exact layer names or instance-inner keys, comma-separated.

**Lint rules.** The design rules are the ones the assistant's `proto_lint` and `proto_fix` run
(`app/src/engine/proto/lint.js`), so the CLI and the assistant report the same findings: `contrast`, `touch-target`
(under 24 px a warning, under 44 px a note), `unbound-color`, `unbound-spacing`, `off-grid`, `detached-style`,
`inactive-override` (instance overrides of layers the main component no longer has), `detached-instance`, `empty-frame`,
`naming`, `overflow-text`, `unused-token` and `license-credit` (a placed asset needs a credit). Three checks of the file itself run only in the CLI: `schema` (validation
errors and warnings), `unresolved` (variables, components or modes that cannot be resolved) and `clipped` (a layer
sticking out of a parent that clips). The names of 1.3.0 still work in `--rules`: `stale-override` means
`inactive-override`, `text-overflow` means `overflow-text`. `--fix` applies the fixes the engine marks safe (one batch per
finding); the others (deleting unused tokens, replacing detached copies) are listed as `suggestion` in JSON. Engine
`info` findings are `note`s. The geometry rules use the pure solver and are marked approximate. `--format sarif` writes
SARIF 2.1.0 for code-scanning annotations in CI.

**Approximate.** Without a browser, layout and text come from the pure solver with the PDF base-14 font metrics (no
kerning, no real fonts), so text positions can differ by a pixel or two from the canvas. The SVG render also draws conic
gradients with their first color and leaves out inner shadows and background blur (reported as warnings). PNG needs the
app's renderer: `--format png` exits with code 4. Code export runs the same exporter as the app and is not approximate.

```sh
ofini new proto app.ofini --template phone
ofini new proto site.ofini --template marketing   # also mobile, dashboard, design-system, portfolio
ofini proto tree app.ofini --boxes
ofini proto lint 'designs/*.ofini' --format sarif > proto.sarif   # CI annotations
ofini proto render app.ofini -o shots/ --mode Theme=dark
ofini proto tokens app.ofini -t css -o tokens.css
ofini proto export app.ofini -t react -o web/
ofini proto tokens import app.ofini brand.tokens.json --in-place
echo '{"op":"node.update","id":"n2","set":{"name":"Title"}}' | ofini proto apply app.ofini - --in-place
ofini proto diff main.ofini feature.ofini --json
```

## World scenes

`ofini world <command>` works with World scenes (Labs) through the same engine modules as the app. Inputs are `.ofini`
World documents or GLB, glTF, OBJ, STL and PLY files (read as a temporary scene; `--in-up y|z` and `--in-units` override
the format's defaults). `ofini new world <file> [--template empty|studio|product|turntable]` creates a scene, and
`ofini convert` hands 3D files to `ofini world convert`.

| Command | What it does |
| --- | --- |
| `ofini world info <file...>` | Scenes and bounds, nodes by type, meshes, triangles, materials, textures, animation (animated objects, camera cuts, markers), extensions, memory estimate |
| `ofini world tree <file> [--scene] [--node] [--depth]` | The outline: id, type, name, transform, mesh, materials, modifiers |
| `ofini world inspect <file> --node <ids> [--evaluated]` | JSON of nodes, their materials and mesh entries; `--evaluated` adds the statistics after the modifier stack |
| `ofini world validate <file...> [--strict]` | Schema, references, limits and mesh bodies against their hashes; exit code 1 on errors |
| `ofini world lint <file...> [--rules] [--format text\|json\|sarif] [--profile web\|print\|realtime]` | Mesh, material, texture, animation and budget checks; exit code 1 on errors (`--strict`: warnings too) |
| `ofini world convert <in> <out> [--up y\|z] [--units m\|cm\|mm\|in] [--apply-modifiers]` | Between `.ofini`, GLB, glTF, OBJ, STL and PLY; `--up` and `--units` set the OBJ, STL and PLY output |
| `ofini world optimize <in> <out> [--simplify 0.5\|--max-tris N] [--quantize]` | Merges duplicates, welds, prunes, simplifies (meshoptimizer) and prints a before and after report |
| `ofini world export <file...> --format glb\|gltf\|obj\|stl\|ply [--scene] [--node] [--bake]` | Export with the export report; `--bake` applies modifier stacks |
| `ofini world bake <file> --material <id> [--size 2048] [--object id] [--seam 0.12] [--out dir]` | Base color, metallic, roughness, normal, emissive and height maps of a material and its nodes, as a repeating tile or, with `--object`, for the UV map of one object |
| `ofini world materials [--search] [--group] [--preview out.png]` | The starter materials of World Studio with their stable ids; `--json` adds the controls with their paths, `--preview` writes a picture of each |
| `ofini world materials <file> --add <id> [--to nodes] (--out \| --in-place)` | Puts a starter material into a scene and gives it to objects |
| `ofini world apply <file> <ops.json\|->` | World operations as one all-or-nothing batch (`--out`, `--in-place` or `--dry-run`; `--seed`) |
| `ofini world diff <a> <b>` | Structural diff; exit code 1 when they differ |
| `ofini world send <scene> --to <film.ofini> [--camera] [--transparent] [--from S] [--until S] [--start S] [--copy] [--out]` | Puts the scene on the timeline of a film as a linked clip; a film that shows it already gets the new version |
| `ofini world render <file> --preview [--camera] [--size WxH] [--time S] [--turntable N] [--out]` | PNG from the software rasterizer (approximate); `--time` shows the animation at that second |

Current limits:

* `render` without `--preview` exits with code 4: the GPU render through the desktop app is not available yet. The
  preview has no shadows, image lighting or textures.
* `--texture-max`, `--webp`, `--avif` and `--meshopt` are reported as skipped: there is no headless image codec or
  meshopt encoder.
* `bake` and exports to glTF and OBJ evaluate material nodes on the CPU (about 5 to 20 seconds for a tile of 1024 pixels
  with Node.js, many minutes with the installed program). `--texture-size 256` makes smaller images in a fraction of the time;
  nodes that depend on the camera are baked as seen straight on. A moving material is baked at one moment: `bake --time <s>`
  chooses it, exports take the start of the timeline. Image textures are read from PNG files only. USDZ is not
  supported.

**Building scenes.** These commands are the functions of the app's assistant, from the same definitions (the capability
registry, [reference with every option](capabilities.md#registry-reference)): `scene-get`, `object-create`, `object-update`,
`object-duplicate`, `object-move`, `object-delete`, `arrangement-apply`, `mesh-update`, `material-apply`, `light-update`,
`camera-update` and `animation-apply`. A command that changes something needs `--in-place`, `--out <file>` or `--dry-run`.
Errors name the wrong part and what to write instead; `--json` gives them as an object.

```bash
ofini new world isle.ofini --template empty
ofini world object-create isle.ofini --objects '[{"type":"terrain","name":"Island","shape":"island"},{"type":"tree","name":"Tree","on":"Island"}]' --in-place
ofini world arrangement-apply isle.ofini --objects Tree --layout scatter --on Island --count 20 --in-place
ofini world light-update isle.ofini --look golden-hour --in-place
ofini world camera-update isle.ofini --view hero --in-place
ofini world render isle.ofini --preview
```

In `world apply`, `material.create` takes a starter material as `preset`; `fields` override it:

```json
[
  { "op": "material.create", "id": "mtfloor", "preset": "parquet" },
  { "op": "node.update", "id": "nfloor", "set": { "mats": ["mtfloor"] } }
]
```

**Animation without a window.** `ofini world apply` also takes these operations; each is written out as ordinary keys, so
the scene opens in the studio like one made by hand. Times are seconds.

| Operation | What it does |
| --- | --- |
| `anim.key { id, t, set, ease? }` | Keys of a node, material or environment: `"set": { "xf.p": [0, 1, 0], "light.color": "#ffcc88", "light.power": 800 }`. Without `ease` the motion starts and stops softly; `ease` is `linear`, `hold`, `easeInOut`, `back`, `bounce`, `elastic`, … or a cubic-bezier, for the way to the next key |
| `anim.unkey { id, t, paths? }`, `anim.clear { ids, paths? }` | Remove the keys at a time, or whole tracks |
| `anim.turntable { ids, turns?, ease? }` | One or more turns over the range |
| `anim.orbit { camera, target? }`, `anim.dolly { camera, amount? }` | The camera circles a node, or moves in |
| `anim.followPath { ids, path? }`, `anim.lookAt { ids, target }` | Travel along a `shape3d` node (or a new circle); keep facing a node |
| `anim.cut { t, camera }`, `anim.marker { t, name }` | Camera cut; a marker, which starts a new clip in a glTF export |
| `timeline.update { set: { fps, start, end, loop } }` | The range |

`ofini world inspect --node <id>` lists under `animatable` what a node and its materials can animate, `lint` finds keys
that do nothing, and `render --preview --time <s>` shows a moment.

```sh
ofini new world shot.ofini --template product
ofini world apply shot.ofini --ops '[{"op":"anim.key","id":"nsubj","t":0,"set":{"xf.p.1":0.6}},{"op":"anim.key","id":"nsubj","t":2,"set":{"xf.p.1":1.2}}]' --in-place
ofini world materials shot.ofini --add oak --to Product --in-place
ofini world render shot.ofini --preview --turntable 36 --out frames/
ofini world convert chair.glb chair.stl
ofini world lint 'scenes/*.ofini' --format sarif > world.sarif   # CI annotations
```

## Extensions

`ofini extension run <extension>[/tool] [name=value…]` runs the tools of the extensions that ship with OpenFini
([list](bundled-extensions.md)) with the options, limits and checks of their panels. Drawings are written as SVG.

```bash
ofini extension list                               # extensions and tools
ofini extension show code-maker                    # options, defaults and allowed values
ofini extension run code-maker kind=wifi network=Cafe password=secret -o wifi.svg
ofini extension run box-maker kind=tray length=80 width=60 height=25 -o tray.svg
ofini extension run pattern-maker/css kind=waves   # text goes to standard output
```

`name=@file` takes the value from a text file, `--args '{"size":40}'` takes JSON, `--json` returns the result with its checks. Exit code 1
means that a check failed (for example a QR code lighter than its background); warnings are printed and keep exit code 0. Tools marked
`(app)` work on an open document and end with exit code 4.

## Scene templates

`ofini scene <command>` makes videos from the [templates and single assets](scene-studio.md#templates) of the Scene
Studio. Values are written as `name=value`; `\n` in a value is a line break, chart rows are separated by `;`.

| Command | What it does |
| --- | --- |
| `ofini scene templates [<id>]` | Every template and asset (`--query`, `--assets`, `--lang en\|de`), or the controls of one |
| `ofini scene new <template> <file> [name=value …]` | A new project (`--format 1080p\|4k\|720p\|vertical\|square\|portrait`, `--title`, `--force`) |
| `ofini scene add <file> <template> [name=value …]` | Adds one at `--at` (default: the end) with `--dur`, `--x`, `--y`, `--scale` |
| `ofini scene fill <file> [name=value …]` | Shows or sets the controls; `--clip` chooses one of several templates |

`add` and `fill` change the file; `--out <file>` writes another one. Rendering a video needs the app.

```sh
ofini scene new event party.ofini --format vertical day=12 month=July 'title=Night\nmarket'
ofini scene add party.ofini a-sticker --at 3 --x 860 --y 300 'text=Free\nentry'
ofini scene fill party.ofini
```

## Sound

`ofini sound <command>` works with songs of the Sound Studio (Labs, an early preview; the app plays them and exports WAV, the command line does not yet).
`ofini new sound <file> [--template blank|song|beat|speech|effect]` creates one.

| Command | What it does |
| --- | --- |
| `ofini sound describe <file>` | Length, tempo, key, tracks, clips and notes (`--json`) |
| `ofini sound validate <file>` | Every problem with its path; exit code 1 on errors (`--json`) |
| `ofini sound plan <file> [--out <file.ofsp>] [--force]` | The sound plan the engine will play, as a binary OFSP file or with `--json` as text |

```bash
ofini new sound jingle.ofini --template beat
ofini sound describe jingle.ofini
```

## MCP server

`ofini mcp` is OpenFini's [MCP server](mcp-server.md) over stdio, for agents that start servers as programs
(Claude Code, Cursor, VS Code, Codex). Standard output carries only JSON-RPC messages (one per line); notes go to
standard error.

| Form | What it does |
| --- | --- |
| `ofini mcp` | Relays to the running desktop app (its server must be on in *Settings ▸ Artificial intelligence ▸ MCP server*); the address comes from the app's endpoint file (`--endpoint <file>` or `OFINI_MCP_ENDPOINT` to point elsewhere), the token of the connection from `OFINI_MCP_TOKEN`. Without a running server it explains this on standard error and exits with code 4 |
| `ofini mcp --file <file>` | Serves one file without the app, read-only (`.ofini` of any kind; also a Proto `document.json` or bare model, and other files `ofini` can open) |
| `ofini mcp --file <file> --write` | … and lets the agent change it: each change is written back at once (`.ofini` files) |
| `--studio <list>` | Lists every tool of these studios, for example `layout,world`; otherwise the agent finds them by search |

```sh
claude mcp add openfini --env OFINI_MCP_TOKEN=<token> -- ofini mcp     # the app's open documents; copy this from its settings
claude mcp add openfini-app -- ofini mcp --file app.ofini --write      # one file, no app needed
```

Cursor, OpenCode, VS Code and the configuration files: [mcp-server.md](mcp-server.md#set-up-your-agent).

## Working in the running app

`ofini app` reads and changes the documents that are open in the desktop app. The app's MCP server must be on (*Settings ▸ Artificial intelligence ▸
MCP server*). The app asks you before a document is used for the first time; a command waits up to five minutes for your answer. The commands have the
[permissions](mcp-server.md#permissions) of a connection of their own: *Connect an agent ▸ The ofini command* in the same place shows the line that sets
`OFINI_MCP_TOKEN` for your terminal.

```sh
ofini app list                                     # open documents, version, permission
ofini app state                                    # outline, selection, recent changes
ofini app find add a chart --studio sheet          # tools by plain words
ofini app describe add_shape                       # inputs of a tool
ofini app run add_shape '{"type":"rect","x":10,"y":10,"w":80,"h":40}'
ofini app run world_light - < light.json           # input from standard input, no quoting
ofini app picture -o now.png                       # a picture of the document in front
ofini app log                                      # what was done with this connection
```

`--doc <id>` picks a document, `--if-version <n>` refuses a change when the document has moved on, `--json` prints one JSON value. Exit code 1 means
refused or failed, 4 that the app does not share its documents.

## Examples

```sh
ofini info poster.ofini
ofini validate --strict designs/**/*.ofini          # in CI: exit code 1 on any problem
ofini doctor broken.ofini                           # report
ofini doctor --fix broken.ofini                     # safe fixes, writes broken.repaired.ofini
ofini doctor --fix=all --in-place broken.ofini      # all fixes, keeps broken.ofini.bak
ofini new layout flyer.ofini --size a5 --pages 2
ofini new sheet budget.ofini --template budget
ofini export budget.ofini -t csv -o -               # CSV to standard output
ofini export flyer.ofini -t svg                     # flyer-1.svg, flyer-2.svg
ofini convert report.docx report.md
ofini convert data.xlsx data.ofini
ofini extract brochure.ofini --assets -o pictures
ofini unpack poster.ofini --pretty && git diff poster/document.json
ofini pack poster poster.ofini
ofini diff v1.ofini v2.ofini --json
```

## Safety

`ofini` reads files with the same ZIP limits as the app ([security.md](security.md#zip-files)): 100,000 parts, 1 GiB
per part, 2 GiB in total. Part names with `..`, a leading `/`, a drive letter or a backslash are never written by
`unpack` or `extract`, and nothing is written outside the chosen folder. It opens no network connection and reads no
app storage, keys or settings.
