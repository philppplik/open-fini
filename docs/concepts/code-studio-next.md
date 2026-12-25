# Concept: the next Code Studio

Status: **plan**, decisions made, not built. Checked on 2026-12-25 against `main` at `1e0d20e5`.

Two wishes: a calm interface, and enough depth for web design *and* whole applications. This page starts with the
interface, because that can be built at once. It continues two older plans and does not repeat them:
[code-studio-ide.md](code-studio-ide.md) (tasks `C…`: language servers, debugger, tests) and
[vibe-studio-next.md](vibe-studio-next.md) (tasks `V…`: apps from a prompt). New tasks here are named `CN…`.

## Contents

1. [Short version](#short-version) · 2. [What exists](#what-exists) · 3. [Interface first](#interface-first) ·
4. [Motion for the web](#motion-for-the-web) · 5. [Layout, style and parts](#layout-style-and-parts) ·
6. [Whole applications](#whole-applications) · 7. [Extensions](#extensions) · 8. [Templates and assets](#templates-and-assets) ·
9. [Assistant and command line](#assistant-and-command-line) · 10. [Packages](#packages) · 11. [Risks](#risks) ·
12. [Owner decisions](#owner-decisions) · 13. [Not verified](#not-verified) · 14. [Sources](#sources)

## Short version

* With a small page open in *Split*, one bar holds **24 controls** and the bar above the preview 11 more. The width of the
  preview can be set in **five** places. The plan: **six controls** in one bar, everything else in one menu, the command
  palette or the panel where it belongs. Nothing is removed.
* Three layouts with the names of the whole suite (*Simple*, *Full*, *Focus*) and two for special work (*Animate*, *Debug*).
  Editor and preview become movable like all other panels, with two editors side by side.
* **A timeline for CSS animations** that writes ordinary CSS: keyframes, transitions, scroll and "when visible". No runtime
  library is needed for the page.
* **Shared parts** (header, footer, card) across pages, a panel for design values, grid and flex tools on the canvas.
* For applications: finish the order of the older plan with problems, tasks and language servers, then tests, debugger, a table
  view for databases and saved API requests.
* Special tools become extensions, so the studio stays light.

## What exists

| Part | State | Where |
| --- | --- | --- |
| Views *Design*, *Split*, *Code*; four arrangements of *Split* | Good, but seven buttons | `ui/code/toolbar.js`, `workspace.js` |
| Side and bottom panels: Explorer, Add, Navigator, Search, Source Control, Assets, Libraries, Style, Settings, Comments, Problems, Console, Terminal | All can be docked | `ui/panels/index.js` |
| Editor and preview | **Not dockable**, one editor only, no split editor | `ui/code/editor.js`, `ui/docking/` |
| Layout presets | Essentials, *Review*, *Focus* | `ui/docking/presets.js` |
| Visual style | Eight sections, classes, six breakpoints, inheritance, live preview | `ui/code/style-panel.js`, `engine/web/css-props.js` |
| Motion | A transition editor with curves (`css-props.js`), plus `animation` as text. **No editor for `@keyframes`, no timeline, no scroll motion** | `engine/web/css-props.js` |
| Repeated parts | None: a header must be copied into every page | listed in `docs/code-studio.md` ▸ Limitations |
| Templates | 19 (6 sites, 13 framework starters) and own starters for apps and games | `engine/web/templates.js`, `tpl/` |
| Folders on disk (C0.2), process host and real terminal (C0.3, C1.3), file watcher | **Built** | ADR 0037, 0040, `src-tauri/src/proc.rs`, `workspace_watch.rs` |
| Problems from more sources, split editor, tasks, language servers, tests, debugger | Open (C0.1, C0.4, C1.4, C2.*, C3.*) | [wave plan](code-studio-ide.md#wave-plan) |
| Database | SQLite in the app and in a worker for apps; no view of the tables | ADR 0041 |

**To repair first**

| # | Finding (seen in the running app, 1440 × 900 and 1100 × 900) |
| --- | --- |
| 1 | *Export* and *Publish* are two filled main buttons on the same screen; *Publish* opens the export dialog anyway |
| 2 | Preview width: six device buttons, a device list, a number field, a slider and three marks on the ruler, all visible |
| 3 | The bar above the preview breaks into three rows when the preview is narrow; a page in the preview is shown at 26 % |
| 4 | The sign for *terminal* means "command palette" in the bar and "console" in the panel; the terminal has a third sign |
| 5 | Empty *Code* shows the general start page of OpenFini, not the one of the studio |
| 6 | *Fill the available height* is on at the start. At the small scale of a narrow preview this means a window of 1280 × 2325 px, which no device has |

## Interface first

### One bar

```text
Now   [Design|Split|Code] [4 x arrangement] [page v][+] [6 devices] 1280px | measure mode reload browser |
      format console palette settings [Publish]
      [device v][star][1280][lock][2325][rotate][height][zoom v][ruler][scrollbar][===slider===]

New   [Design|Split|Code]   [index.html v]      [Desktop 1280 v]  [Edit | Try]              [...]
```

| Control today | New place |
| --- | --- |
| View (3) | Stays |
| Arrangement of *Split* (4) | Drag the preview to a side; also in the menu of the *Split* button |
| Page, new page | One list; *New page…* is its last entry |
| Devices (6), size, star, lock, rotate, height, zoom, scrollbar, slider (17 in all) | **One button with the name and width.** Its popover has the devices as pictures, own sizes, zoom and *Show rulers*. Dragging the edge of the preview stays |
| Edit or try the page | Stays, with words: *Edit* and *Try* |
| Measure | Key `M` and the popover of the device button |
| Reload, open in browser | Menu *…* and right-click on the preview; `F5` in *Try* |
| Format | On saving if switched on, right-click, `Shift+Alt+F` |
| Console and problems | Status bar: "2 problems", opens the panel (as in the other studios after #265) |
| Command palette, editor settings | Menu *…*; keys as before |
| Publish | **The one button at the top right.** In Code it opens the export dialog with *Publish* chosen ([export.md](export.md)) |

Rules that keep it so: at most eight controls in the bar of a studio, one filled button per window, one sign for one meaning. A
small test counts them (`tests/ui/toolbar-budget.test.js`).

A selected element gets the small bar at the object from the suite plan: *Text · Link · Style · Animate · Ask the AI*.

### Layouts

| Layout | For | Left | Middle | Right | Below |
| --- | --- | --- | --- | --- | --- |
| **Simple** | First website | Pages, Add | Preview | Style | — |
| **Full** | Site with code | Explorer, Navigator, Search, Assets | Editor and preview | Style, Settings | Problems, Console |
| **Focus** | Writing | — | Editor or preview | — | — |
| *Animate* | Motion | Navigator | Preview | Style | Timeline |
| *Debug* | Applications | Explorer, Run | Editor, preview | Variables | Terminal, Problems, Tests |

* A template for a website opens in *Simple*, a folder or an app in *Full*. The assistant can switch a layout only when asked.
* Names, migration and "My layout" follow [suite-simplicity.md](https://github.com/philppplik/open-fini/pull/251) (package L1).
* `focus` and `review` stay valid; *Review* becomes the Comments panel in *Full*.

### Editor and preview in the dock

The middle becomes an area with groups, using the same tree as the dock (`ui/docking/model.js`), but with its own content type:
files and previews instead of panels.

* Drag a tab to a side: two editors, or editor and preview. A preview is a tab too, so two pages or two widths stand next to each
  other. At most four groups.
* A file open twice has one text and one undo history, two places to scroll. CodeMirror supports this with linked states; the
  present store is "one state per file" and must be split into text and view.
* A preview tab can move to its own window (exists for panels).
* The four arrangements become the starting positions, so saved settings still work.

### Start page

Code uses the shared start page (package P0 of the suite plan): *Describe your website*, *Blank page*, *Open a folder*, templates
with moving previews, recent projects. No empty panels around it.

## Motion for the web

**The page gets plain CSS.** Whoever leaves OpenFini keeps readable code. A library is never added without a question.

```text
 Timeline            [> play] [0.5x v]   When: [ Visible in window v ]   0 --- 0.2 --- 0.4 --- 0.6 s
 .hero h1   fade-up   opacity      o-----------------o
                      translate    o-----------------o        curve: [ gentle v ]
 .cta       pulse     scale             o-----o-----o         repeats: [ 2 ]
 + Animation                                                  [x] Respect "reduce motion"
```

| Function | How it is written |
| --- | --- |
| Ready movements (20: fade, rise, reveal, zoom, blur, letters, count …) | `@keyframes` plus one class, with values as custom properties |
| Keyframes by hand: move, copy, stretch, mirror, per property | `@keyframes`; edits change only the affected text |
| Curves with handles, spring and bounce | `cubic-bezier()`, `linear()` |
| When: on load, on hover, on focus, on click, **when visible**, **while scrolling** | Selector or `animation-timeline`; for older browsers a script of under 1.5 KB with `IntersectionObserver`, only if needed |
| Several in turn | `animation-delay` from an index; `sibling-index()` as an addition where it exists |
| States: transitions between classes, opening and closing | `transition`, `@starting-style`, `allow-discrete` |
| Change of page | View transitions as an option |
| Draw a line, move along a path | `stroke-dashoffset`, `offset-path`, with a path from the Vector Studio |
| Record: change something in the preview while recording | Creates keyframes from the difference |

* **Reduced motion is on by default:** movements sit inside `@media (prefers-reduced-motion: no-preference)`. The end state is always
  readable without motion, also without JavaScript.
* Warning when a property is expensive (`width`, `top`, large `filter`), with the cheaper way as a fix.
* The timeline (time axis, keys, curves) is taken from Scene (`scene/`) as a shared part, not written again. Motion presets
  have the same names in Scene, Proto and Code.
* An animation from Proto arrives as these keyframes; one from Code can be opened as a clip in Scene.
* **No GSAP in the app.** Its free license excludes visual animation builders that compete with its owner. A project of the
  person may use GSAP by hand; our timeline does not write it. *Motion* (MIT) can be an optional export for React projects.

## Layout, style and parts

| Tool | Details |
| --- | --- |
| **Grid and flex on the canvas** | Draw columns and rows, drag lines, name areas, gaps with handles, order, alignment as a small picture. Subgrid. Works on the CSS that is there |
| **Free placement with help** | A dragged element becomes part of the grid. *Absolute* only on purpose |
| **States** | One switch: normal, hover, focus, pressed, disabled, `::before`, `::after`, `:has()`, dark mode. The preview holds the state |
| **Several sizes at once** | Three widths next to each other, linked scrolling, one selection |
| **Container queries, fluid sizes** | "Changes when this box is narrower than …"; `clamp()` built with two values |
| **Values** | Panel for custom properties: colors, type, spacing, radius, shadow, motion; light and dark; import and export as W3C design tokens; the same source as Proto variables and brand |
| **Shared parts** | See below |
| **Clean up CSS** | Unused rules (with proof where they were searched), duplicates, similar colors, order |
| **Forms, tables, navigation, dialog, tabs, carousel** | Ready parts with keyboard support, tested, without a library |
| **Search engines and sharing** | Title, description, preview picture, sitemap, structured data; a picture of how it looks in messages |
| **Images** | On export: WebP or AVIF in several widths with `srcset`; from the pipeline in [export.md](export.md) |
| **Accessibility and speed** | One list in Problems, with *Show* and *Fix*: contrast, names, order of headings, picture weight, layout shifts |

**Shared parts.** A part is a file, `_parts/header.html`, with named places for text, pictures and links. In a page it stands as
normal HTML between two comments:

```html
<!-- part:header title="Contact" --> <header>…</header> <!-- /part:header -->
```

Changing the part updates all pages as one undo step. Pages stay complete HTML, without a build step and readable by every program.
If the text between the marks was edited by hand, the app asks: *update the part*, *keep only here*, *reset*. In React, Vue and Astro
projects the components of the project are used instead; there *Parts* only lists and opens them.

## Whole applications

The engines of the older plan stay. Order after what has been built, and what has changed since:

| Step | Contents | Changed against the older plan |
| --- | --- | --- |
| 1 | C0.1 problems from several sources; C1.4 tasks from `package.json`, `Cargo.toml`, `Makefile` with a *Run* button | One *Run* button in the bar as soon as a project has a task |
| 2 | C2.1 language servers | **TypeScript 7** (July 2026) is a native program, Apache-2.0. It needs no Node and is the first candidate; the wrapper around the older JavaScript version is the fallback. CSS and HTML: the MIT services of VS Code |
| 3 | C1.2 search, C2.2 symbols, C2.3 rename across files | — |
| 4 | C2.4 tests | Results next to the line, *Run this test*, a failed test goes to the assistant with output and file |
| 5 | C3.1 debugger | JavaScript and Node first (js-debug, MIT) |
| 6 | C3.2 system Git, C3.3 merge editor | Undo of the last commit, branches as a picture |

New:

* **Database panel.** Tables of the project's SQLite file: look, filter, change with undo, structure, SQL with completion, diagram,
  import and export of CSV. Later PostgreSQL and MySQL on the desktop through one connection kept in the key store. Reading is the
  default; writing to a server that is not on this computer asks each time. Deleting without `WHERE` is stopped.
* **API panel.** Requests are saved as `.http` files in the project: method, address, header, body, environment, example answer,
  checks. Secrets come from the key store and never stand in the file. Each new host asks. From an OpenAPI file the panel builds
  the requests.
* **App map.** Pages, routes, data, API and environment variables on one page, from the plan and the code (V-plan). Click to open.
* **Packages.** Search, version, license, size and known problems before installing. Installing runs foreign programs, so it
  needs trust for the folder (ADR 0037). Scripts of packages are off by default.
* **Preview with a server inside OpenFini** (V2.1), so *Edit* works with a development server: element to source line through a small
  addition for Vite.
* **Environment and deployment**: `.env` with a check for forgotten secrets before publishing and before a commit.

In the browser version everything that starts programs is missing. The panels then say so and offer what works: editing, preview,
SQLite, web tests in the preview.

## Extensions

Core is what most projects need. The rest comes as an extension with the kit of #244, a Vibe tool and, where possible, `ofini`.

| Extension | What it does | License of parts |
| --- | --- | --- |
| Accessibility check deep | All rules of axe-core, report as page | MPL-2.0, as an unchanged separate file with notice |
| Regular expressions | Try, explain, test cases | own |
| JSON, YAML, CSV to types | TypeScript, Rust, SQL from examples | own |
| Icon set builder | Folder of SVG to sprite, component or font | own |
| Favicon and app icons | All sizes, manifest, masked preview | own |
| Mail templates | HTML for mail programs with tables and inline styles, preview narrow and dark | own |
| Color systems | Scales in OKLCH with contrast matrix | own |
| Security headers | Content Security Policy from what the page really loads | own |
| Translation files | JSON, PO, XLIFF next to each other, missing keys | own |
| OpenAPI documentation | Page and typed client | own |
| Database models | Diagram to Drizzle or SQL | Drizzle: Apache-2.0, in the project only |
| Load and size | Weight per page, budget, coverage | own |
| 3D and shader | Shader with controls, export for the web | three.js (MIT, exists) |
| Component docs | Page with all parts and their states | own |
| Code pictures | Code as a styled picture for posts | own |

Language tools (Python, Rust, Go, PHP, Biome, Ruff) are entries in the catalog of C3.4: started if installed, never bundled.

## Templates and assets

* **Sites (12 new):** agency, restaurant, event, shop front, doctor or practice, association, course, podcast, photo gallery, app
  presentation, documentation with search, one-page application letter.
* **Apps (8 new):** booking, inventory, customer list, dashboard, quiz, invoice, booking of rooms, chat with an own model. Each with data,
  sign-in off by default, tests.
* **Sections (30 new):** in three looks each, with motion and without; they use the values panel, so they take on the brand.
* Pictures and icons through the existing sources with credits. Every template passes the same checks (contrast, keyboard,
  three widths, German and English, no outside requests) and shows a moving preview.

## Assistant and command line

| Tool | Does |
| --- | --- |
| `web_motion` | `list`, `add` (preset or keyframes), `edit`, `preview`, `check` |
| `web_layout` | Grid and flex by description: columns, areas, behavior in narrow windows |
| `web_parts` | Create a part from an element, use it, update, find copies |
| `web_tokens` | Read, set, replace fixed values by names |
| `web_audit` | Accessibility, speed, links, search, privacy in one list with fixes |
| `project_run` | Tasks and tests with a short result; through the process host and its approval |
| `project_db`, `project_api` | Read schema and data; change only with approval |

`ofini web audit | parts | motion list | tokens` do the same without a window. Skills: *animate-page*, *landing-page-from-brief*,
*responsive-repair*, *design-tokens*, *fix-failing-test*, *api-client*, *database-design*, each with a check that decides.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| CN0 | **Speed first:** measure, name the causes, repair, limits as tests | new `scripts/measure-code-studio.mjs`, then what the numbers point to in `ui/code/` | — | See brief | M |
| CN1 | One bar, one main button, device popover, repairs 1 to 4 and 6 | `ui/code/toolbar.js`, `viewport-ui.js`, `workspace.js`, `styles/` | — | See brief | M |
| CN2 | Middle area with groups, two editors, previews as tabs | `ui/code/editor.js`, `workspace.js`, `ui/docking/model.js` | CN1 | Same file twice: one undo; old settings open as before; four groups at 1440 px | L |
| CN3 | Layouts *Simple*, *Full*, *Focus*, *Animate*, *Debug*; start page | `ui/docking/presets.js`, `ui/code/start.js` | CN1; names from L1 | See brief | M |
| CN4 | Motion core: read and write `@keyframes`, transitions, timelines without touching other text | new `engine/web/motion.js` | — | 60 real style sheets: reading and writing without a change gives the same bytes | M |
| CN5 | Timeline, curves, 20 presets, triggers, reduced motion | new `ui/code/motion-panel.js`, shared timeline from `scene/` | CN4, CN3, #268 | Heading that appears when visible in under 6 clicks; works without JavaScript | L |
| CN6 | Values panel and tokens | new `ui/code/tokens-panel.js`, `engine/web/` | — | A changed color reaches all pages; W3C file both ways | M |
| CN7 | Grid and flex on the canvas, states, several sizes | `ui/code/bridge.js`, `preview.js`, `style-panel.js` | CN1 | Grid with areas built and made responsive without typing | L |
| CN8 | Shared parts | new `engine/web/parts.js`, `ui/code/` | — | Header in 20 pages changed as one step; hand edits never lost | L |
| CN9 | Audit list with fixes; images on export | `engine/web/`, C0.1 | C0.1 | Known mistakes in fixtures all found, no fix changes the look without saying so | M |
| CN10 | *Run* button and tasks (C1.4) | as in C1.4 | C0.1 | `npm run dev`, `cargo test` with one click after trust | M |
| CN11 | Language servers, TypeScript 7 first (C2.1) | as in C2.1 | C0.1 | Type error, jump, rename in a folder with 2,000 files; server crash does not hurt the editor | L |
| CN12 | Database panel for SQLite | new `ui/code/db-panel.js`, worker of ADR 0041 | — | 100,000 rows scroll smoothly; each change can be undone | L |
| CN13 | API panel with `.http` files | new `engine/web/http-file.js`, `ui/code/` | — | No secret in file, log or chat; new host asks | M |
| CN14 | Templates and sections, first half | `engine/web/tpl/`, `elements.js` | CN6, better with CN5 | Checks above | L |
| CN15 | Extensions, first five: icons, favicon, mail, CSP, regular expressions | `extensions/` | — | Rules of the extension packs | L |

**Order:** CN0 first; CN4 and CN6 can run beside it, since they add new files. Then CN1; then CN3, CN2, CN8; then CN5, CN7, C0.1; then the rest. CN1, CN2 and CN3 change the same
files, one after the other.

### Brief CN0: speed first

The owner reports that the interface lags now and then or does not respond well. The causes are **not known yet**; this package finds them before anything is changed.

* **Measure** with a script that runs again in the same way, five runs each, median and worst value, in a browser and once in the desktop app. Record long tasks, time from input to the next picture, and scripts by
  file. Test projects: 5 files, 200 files, a folder on disk with 5,000 files, one file with 20,000 lines.

| Action | What is recorded | Limit to aim for |
| --- | --- | --- |
| Typing 200 characters, preview open, with and without a Git folder | Input to picture; long tasks | Median under 16 ms, worst under 50 ms |
| Changing between 20 files, then between open tabs | Click to usable text | Under 100 ms, open tab under 50 ms |
| Dragging a panel border and the window edge, preview open | Pictures per second, layout work | No long task over 50 ms |
| Preview after a change: style, HTML, script, large page | Save to visible change; flicker; scroll position | Style under 150 ms, new page under 500 ms |
| Opening, searching and filtering in the 5,000 files | First list, first result, blocked time | List under 500 ms, never blocked over 50 ms |
| Selecting an element with the style panel open | Click to values | Under 100 ms |
| Window at 1440, 1100, 720 and 480 px, text at 200 % | Controls that are cut off, covered or cannot be reached | None |
| One hour of use: 100 file changes, 50 preview reloads | Memory, open timers, listeners, frames | No steady growth |

* **Look at first** (places that do work after each change, a list to check, no findings): preview rebuild and the messages to the page, outline (redraws up to eight times a second), Git marks at the edge and Git state, saving by itself in folders, full redraw of the
  explorer, error check and suggestions, style panel during a drag.
* **Report** in the pull request: table with before and after, each cause with file and share of the time.
* **Repair** only what the numbers show. Usual means: draw only visible rows, work in a worker or in pieces, drop results that are out of date, one layout pass while dragging, freeze the preview during a drag, update only the changed style.
* **Tests:** counts instead of seconds where possible, since they do not depend on the computer (redraws per keystroke, drawn rows, messages to the preview, listeners after closing). A few time limits with three times the target, only in the script.
* **Done when:** all limits are met on the test computer or the reason is written down, and nothing works differently except faster.

### Brief CN1: one bar

* **Goal:** a calm bar that a beginner reads in one look, without losing a function.
* **Build:** the bar as drawn above with six elements. New `ui/code/device-menu.js` with devices, own sizes, width, height, lock, rotate, zoom,
  rulers, scrollbar, measure, breakpoint editor; `viewport-ui.js` keeps the edge handles and rulers (off for new users). Menu *…* with the rest.
  Problems as a number in the status bar. *Publish* moves to the button at the top right: in Code it is named *Publish*, its arrow offers *Export as
  ZIP…*. The real height of the chosen device as default. One sign per meaning: terminal, console, palette.
* **Not part of it:** movable editor, new layouts, changes to the engine.
* **Watch out for:** all commands (`code.*`) and shortcuts stay; tests, tour, help and voice names point at old controls; `set_code_layout` and
  `set_viewport` of the assistant must work; the German labels are longer.
* **Tests:** at most eight controls and one filled button; each old control has a command and a place (list in the test); keyboard and names;
  1440, 1100 and 720 px without a second row; journey: change page, look at phone size, try a link, publish dialog.

### Brief CN3: layouts and start page

* **Goal:** the right panels for the kind of work, with the same names as everywhere.
* **Build:** five arrangements in `ui/docking/presets.js`; *Simple* with a *Pages* list instead of the full Explorer; choice in the layout menu; websites
  open in *Simple*, folders and apps in *Full*. Shared start page with the studio's own content. *Animate* appears only when CN5 is there, *Debug*
  only with C3.1; until then they are not listed.
* **Watch out for:** a changed layout is never replaced; aliases for `essentials`, `review`, `focus`; extensions with own panels stay in the layout.
* **Tests:** stored settings of 1.3 and 1.4 open unchanged; each layout at three window sizes; switching keeps open files, scroll position and terminal.

## Risks

| Risk | Answer |
| --- | --- |
| Moved buttons confuse people who know the studio | Command palette finds old names; one hint shows the new place once |
| Two editors on one file lose text | Text and view are separated first, with random tests, before the interface comes |
| Visual tools damage hand-written CSS | Only text edits at known places, byte comparison in tests, as today |
| Foreign programs and packages | Process host, trust per folder, package scripts off |
| The app grows | All new panels load on demand; servers are downloads or already installed programs |

## Owner decisions

Decided on 2026-12-25:

1. New websites open in *Simple*, with preview and without code; code is one click away. Folders and apps open with code.
2. One button at the top right for *Publish* and *Export*.
3. The TypeScript server (Microsoft, Apache-2.0) is offered as a download at the first question for types. Source, size and license are
   shown, and nothing is loaded without a yes.

## Not verified

* The interface was tried in headless Chromium with a small project, not in the desktop app.
* Size and command line of the TypeScript 7 language server for other editors must be checked while building CN11; the search result confirmed
  the release and that editor functions were moved, not the way to start it.
* The browser state of scroll animations rests on a news article about Firefox 159; older tables disagree. Therefore the fallback.
* Number of templates and movements are goals.

## Sources

* Code and running app at the commit named above; the bar was counted by script.
* TypeScript 7: [announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [license](https://github.com/microsoft/typescript-go)
* Scroll animations: [Firefox 159](https://infoq.com/news/2026/12/firefox-159-scroll-animations), [WebKit guide](https://webkit.org/blog/17101/a-guide-to-scroll-driven-animations-with-just-css/)
* Webflow: [timeline](https://help.webflow.com/hc/en-us/articles/42861689104531-Interactions-timeline),
  [triggers and actions](https://help.webflow.com/hc/en-us/articles/42832297904019-Triggers-targets-actions-and-animations-overview)
* GSAP: [license](https://gsap.com/community/standard-license/)
* Licenses read from the repositories: [js-debug](https://github.com/microsoft/vscode-js-debug) (MIT),
  [CSS service](https://github.com/microsoft/vscode-css-languageservice) (MIT), [Motion](https://github.com/motiondivision/motion) (MIT),
  [axe-core](https://github.com/dequelabs/axe-core) (MPL-2.0), [Drizzle](https://github.com/drizzle-team/drizzle-orm) (Apache-2.0)
