# Concept: the welcome window

Status: **plan with pictures**, nothing built. Checked on 2026-12-30 against 1.4.0-beta.5.

Related: [gestures.md](gestures.md), [write-for-me.md](write-for-me.md), [show-me.md](../show-me.md), [multi-window.md](../multi-window.md),
[launch-screen.md](../launch-screen.md).

## Short version

* The start page with ten studio cards goes. When nothing is open, a **window floats over the empty workspace**. One choice, and it closes.
* It asks **what you want to make**, not which studio you want. The studio is named in small letters below, so people learn it on the way.
* One field finds templates, sizes, recent files and help, and hands your own words to Vibe.
* All 103 templates are in one place, with real pictures. Today they are spread over eight start screens, and most have no picture.
* It is **drawn inside the main window**, not a second system window. So it feels the same everywhere, including the browser.
* It never stands in the way: not when a file is opened by double click, not when the last session comes back, and it can be switched off.

## What exists

| Part | Today |
| --- | --- |
| Start page (`ui/shell.js` ▸ `createWelcome`) | One card per studio, *New Document*, *Open*, six recent files without pictures |
| Start screens of their own | Code, Office, Scene, Proto, World, Sound; Vibe opens its chat |
| *File ▸ New* | A size dialog for Vector, Pixel, Layout with 5 groups; every other studio opens something different |
| Recent files | Name and date only (`core/recents.js`), up to 50 |
| Session | Restored at start, on by default (`restoreSession`) |
| Guides | About 22 in *Show me*; tour invitation as a small card |

**Templates: 103** without the blank ones: Code 39, Scene 34, Office 22 (Document 10, Slides 6, Whiteboard 4, Spreadsheet 2), Proto 5, Sound 2, World 1. Seven more are
whiteboard explanations behind a Labs switch. Proto, Sound and World are Labs studios, so a fresh installation shows 95. Extensions can add templates already
(`contributes.templates`), but these only appear in the menu.

**Vector, Pixel and Layout have none.** The three studios that people know from Affinity and Adobe would be empty in a window that promises "all templates".

## What others do

*Source* means we read it on the linked page or in a search result of it; *judgement* is ours. We did not install or try these programs.

| Program | Source | Judgement |
| --- | --- | --- |
| Affinity | A Home screen with recent documents, favorites, presets, templates; [order and visibility can be set](https://www.affinity.studio/help/workspace-settings/), and it can be [switched off at start](https://www.affinity.studio/help/desktop-settings-general/). In the owner's picture it is drawn inside the main window | The right idea. Tabs on top hide half of it, and the presets waste the best place |
| Photoshop | In June 2026 the Home screen got a large AI area. Users [complain](https://community.adobe.com/bug-reports-711/p-ps-v27-8-new-home-screen-1628247/index2.html) that they must scroll to their own files, and that it could not be hidden; "Hide suggestions" came later | Own files first. Nothing that sells |
| Photoshop, older | People [ask for years](https://community.adobe.com/questions-712/2019-kill-the-home-screen-guys-1072317) how to switch it off, and the setting [did not always hold](https://community.adobe.com/t5/photoshop-ecosystem-discussions/welcome-screen-still-auto-show-even-deselect-option-in-preferences-at-ps23-5/td-p/13160445) | The switch belongs on the window and must work at once |
| Word, Excel | Start screen with templates and recent files; [one switch per program](https://support.microsoft.com/en-gb/office/turn-off-the-start-screen-1f2834b4-09d4-490d-9c04-5d9f1b25ff70) for a blank document instead | Professionals want the empty page at once |
| Blender | A [splash](https://docs.blender.org/manual/en/dev/interface/window_system/splash.html) with new file, recent files, recover session; `Esc` or a click beside it closes it; back through the logo | Best model for "not in the way" |
| DaVinci Resolve | The [project manager](https://www.steakunderwater.com/VFXPedia/__man/Resolve18-6/DaVinciResolve18_Manual_files/part98.htm) comes first, back with the house button; users ask how to [open or skip the last project](https://forum.blackmagicdesign.com/viewtopic.php?p=401835) | A house button people find again |
| Canva | Says it redesigned for [more focus](https://www.canva.com/newsroom/news/glow-up/); one blogger called the page before it [overwhelming](https://brendacadman.com/canvas-glow-up-a-tour/) | One field and a few kinds of things work for laypeople |
| Figma | Many [forum posts](https://forum.figma.com/share-your-feedback-26/figma-your-new-left-hand-menu-panel-is-a-disaster-7th-jan-2026-49352) against a new side panel that cannot be hidden | Do not move things people know; let them close it |

**Choice overload.** Two studies of many experiments disagree on the average: [2010, 50 experiments](https://abcwest.cogs.indiana.edu/pmwiki/pdf/scheibehenne.options.2010.pdf): about
zero. [2015, 99 observations](https://www.kellogg.northwestern.edu/faculty/research/detail/2015/when-product-assortment-leads-to-choice-overload-a-conceptual): it appears when the options are complex, the task is
hard, or people do not know what they want. *Judgement:* that is exactly a beginner in front of ten studio names. So the number is not the problem, the unknown names are. Few
known things first, everything else one click away.

**First use.** In a [test with 70 people](https://www.nngroup.com/articles/mobile-tutorials/) tutorials at the start did not raise success (91 % against 94 %) and made the tasks feel harder. These were phone apps.
*Judgement:* offer the tour, never start it; help belongs to the moment of the question.

## A real second window, or one inside?

| | Second system window | **Inside the main window (chosen)** |
| --- | --- | --- |
| Browser and PWA | `window.open` needs a click first, so it is blocked at start; browser frame around it | Works |
| Start-up | Every window is a complete second OpenFini with its own memory ([multi-window.md](../multi-window.md)) | A few files, loaded on demand |
| Several monitors, virtual desktops, Linux with tiling | May open on another screen or get lost behind the main window | Always in place |
| Our own history | Second windows were repaired in #264, #287, #339 and #367 | Nothing new to break |
| macOS full screen | Lands on another space | In place |
| Taskbar, `Alt` + `Tab` | Two entries for one program | One |
| Keyboard, screen reader | Focus changes between windows, different on each system | One dialog with a name, focus goes in and comes back |
| Can be moved to a second monitor | Yes | No |

The only thing we lose is the second monitor, and nobody needs that for a window that closes after one click. The feel comes from other means: own title bar and `×`, a deep shadow, the
real workspace visible behind it, and a short movement (160 ms) toward the tab that opens. Affinity does it the same way.

## The design

Pictures (private folder of the owner, not in the repository): `.claude/orchestration/welcome-design/01` to `13`.

```text
┌ Welcome ───────────── [ Search, or describe what you want to make ] ──────── × ┐
│ Home        │ Continue               four recent files with pictures           │
│ New         │ Start empty            seven kinds of things, More                │
│ Templates   │ Start from a template  five pictures, All 103 templates           │
│ Recent      │                                                                   │
│ Learn       │                                                                   │
│             │                                                                   │
│ Open file…  │                                                                   │
│ Open folder…│                                                                   │
│ ☑ Show at start                                                                 │
└─────────────────────────────────────────────────────────────────────────────────┘
```

| Page | What it does |
| --- | --- |
| **Home** | Never scrolls on 1280 × 800 and larger. *Start empty* shows the seven kinds used most, at first Drawing, Photo, Page, Document, Website, Video, Slides. The order changes only between starts, never while you look. One click creates with the last size used |
| **New** | The kinds are a list in the sidebar. Sizes are drawn in proportion to each other. On the right the few numbers that matter, *Create*, *Save as my size*. A double click on a size creates at once |
| **Templates** | Purpose in the sidebar, studio as a row above the pictures, both with counts. One click opens. Videos play while the pointer rests on them (not with reduced motion). A right click: other format, pin, show in Extensions |
| **Recent** | Pictures, place and time; pinned on top. A file that is gone stays gray with *Find…* and *Remove*. Follows the existing settings for recent files |
| **Learn** | The *Show me* guides and the tour. A guide closes the window and starts |
| **Own templates** | *File ▸ Save as Template…* puts any document under Templates ▸ *My templates*, first in the list. Files in a folder on disk, so they can be copied and shared |
| **Search** | Results as you type: templates, sizes, your files, help. German and English words, small typing errors. "60 x 60 mm" offers that size. The last line always is *Ask Vibe to make "…"* (`Ctrl+Enter`); never the first, never sent by itself. Hidden when AI is off |

### Kinds and useful sizes

| Kind | Studio | First sizes |
| --- | --- | --- |
| Drawing | Vector | Full HD, square 1080, A4, icon 1024 and 512 |
| Photo or painting | Pixel | 12 and 24 megapixels, 10 × 15 cm, 13 × 18 cm, square 1080, story 1080 × 1920; *From clipboard* when a picture is there |
| Page for print | Layout | A4, A5, A3, Letter, Legal, Tabloid; business card 85 × 55 mm or 3.5 × 2 in, postcard, DL |
| Document | Office | A4 or Letter by region |
| Spreadsheet, Whiteboard | Office | Blank, no question |
| Slides | Office | 16:9, 4:3 |
| Website | Code | Blank |
| App design | Proto | Desktop, laptop, tablet, phone, watch, empty page |
| Video | Scene | 16:9, 9:16, 1:1, 4:5, 4K |
| Beat or song | Sound | Beat, song, empty |
| 3D scene | World | Studio scene, empty |
| Let Vibe build it | Vibe | A sentence |

Metric or inch comes first by region. The presets exist today except 85 × 55 mm, DL and the photo sizes in centimeters. Kinds of a Labs studio appear only when it is switched on.

### When it appears

| Situation | Window |
| --- | --- |
| Start, nothing to restore | Yes, unless switched off |
| Start with files (double click, *Open with*, link, shared to the app) | No, also not for a moment |
| Session comes back | No |
| App lock, safe mode, start-up error, pop-out window | No. After the lock the normal rule applies |
| Last document closed | No. The quiet line in the workspace offers it; a window after every `Ctrl+W` would annoy |
| First start ever | Yes, with "What do you want to make?" and an offer of the tour. No account, no questions, no news |
| *Show at start* off | The empty workspace, or a blank document of a chosen kind (Settings ▸ General ▸ When nothing is open) |

**The way back:** first entry in the menu of the OpenFini logo, *File ▸ Welcome Window* (no key at first, `Ctrl+Shift+H` is taken by Hide; people can assign one), the `+` beside the tabs on a long press, and
the quiet line. `Ctrl+N` opens the same window at *New* with the kind of the current studio, and replaces the size dialog.

**Behind it** stands the real workspace of the last studio, darkened by nothing but its own empty state. Menus and studio buttons keep working. A studio button switches the workspace and
filters the window to that studio. **Closed without a choice** (`×`, `Esc`): the empty workspace with one line, "Nothing is open. Drop a file here, or *Open welcome window*,
*Open file…*". The start screens inside Code, Office, Scene, Proto, World and Sound become this window, filtered. Vibe keeps its chat.

**Dropping** a file or folder anywhere, on the window too, opens it and closes the window.

### States

| State | What one sees |
| --- | --- |
| Loading | The frame, sidebar and headings at once; gray fields where pictures come. No spinner |
| No recent files | *Continue* is not there at all; templates get the room |
| Offline | No difference, everything is on the device. Templates that load a library from the web carry *Needs the internet* and say so before they open |
| Nothing found | The words, a size if one was meant, and Vibe |
| Template fails | The window stays open and says what happened, with *Try again* |
| Creating takes long (Aurora Isle: 1 to 5 s) | The picture shows the progress, other choices stay possible, `Esc` stops it |

### Small windows, keyboard, screen reader

* Below 1100 px, or in a low window, the sidebar gets narrower, pictures fewer, and the lists of purposes and kinds become a menu above the content. Below 640 px the window fills the screen and the sidebar becomes five tabs at the bottom; *Open file* is a button beside the `×`.
* `role="dialog"` with a name, not blocking the menus. Focus starts in the search field. `Tab` goes field, sidebar, content; arrow keys move inside a list or grid; `Enter`
  opens; `Esc` clears the search first, then closes. Focus returns to the workspace.
* Pictures are decoration; name, kind and studio are the text. The number of results is read out. Targets 32 px, 44 px on touch.

## What we saw in our own mock-ups

Built from the real app, its tokens and real templates. Improved after looking: sizes were all drawn equally tall (now in proportion), the row of
kinds stood too far from its heading, long names of purposes broke into two lines, and in a low window the list of purposes pushed *Open file* out of sight (now a menu there). Still open: templates of Code that need a library have no picture (22 of 39), only a drawing; the Spreadsheet pictures are pale; Slides show only a title page.

## Build plan

The start-up budget stays 312 KiB: at start only the question "does it appear?" is asked (under 1 KB, and the old start page leaves), everything else loads after it.

| # | Package | Done when | Files | Risk | Skills, AI, `ofini`, MCP |
| --- | --- | --- | --- | --- | --- |
| W1 | **One catalog.** Every studio names its kinds, sizes and templates in one form; extensions too | A test counts the same templates in the app, `ofini` and the assistant; no template is listed by hand twice | `studios/registry.js`, new `core/catalog.js`, manifests, `cli/lib/project.mjs`, `extensions/host.js` | Low | `ofini templates [--for invoice] [--json]`; tools `list_templates` and `start_from`, both also through MCP |
| W2 | **Pictures of all templates**, made by a script from the real templates, light, English and German | Every template has one, under 2 MB together, none in the start-up; a test fails when a template has none | new `scripts/template-pictures.mjs`, `app/assets/templates/` | Medium: libraries from the web need a one-time download for the build, or keep the drawing | |
| W3 | **The window**: frame, Home, New, Templates, search, closed state, all rules of *When it appears* | Journeys: first start, start with file, with session, switched off, drop, `Esc`; 390, 1024 and 1440 px; keyboard only; budget holds | new `ui/welcome/`, `ui/shell.js`, `boot.js`, `ui/dialogs.js`, `commands/file.js`, `ui/menus.js`, `styles/welcome.css` | Medium: a file opened by the system arrives late; the window must wait for that answer (`platform/open-router.js`) | Command `file.welcome`; the assistant can open it at a page |
| W4 | **Recent files with pictures**, pins, missing files | Pictures are made on saving, at most 20 KB each, encrypted with the app lock, gone with *Clear recent*; none when the list is off | `core/recents.js`, `core/storage.js`, save path | Medium: private content in small pictures, so the settings text says it | `ofini` has no list of recent files, on purpose |
| W5 | **Start screens of the studios become the window** | No studio has its own start screen; every way to a new document leads to the same place | `office/launcher.js`, `ui/code/start.js`, hosts of Scene, Proto, World, Sound | Medium: guides and tests point to the old screens | |
| W6 | **Templates for Vector, Pixel and Layout**, first 18: logo, poster, invitation, business card, flyer, menu, brochure, photo collage, social post … | Each passes our own print and accessibility checks and looks good to a second pair of eyes | `app/src/engine/*/templates/` | High for quality: weak templates harm more than none | Same catalog |
| W7 | **Own templates** and own sizes | Save, use, rename, delete, share as a file | `commands/file.js`, `ui/welcome/` | Low | `ofini new --template my-letter` |
| W8 | **First start and learning**: tour offer, guides, wiki, German texts | Five people who never saw it start something within 30 seconds without help | `ui/onboarding.js`, `wiki/` | Low | Skill `getting-started` |

Order: W1, W2 and W3 together are the first release that people see. W4 and W5 follow at once, W6 beside them, then W7 and W8.

## Risks

| Risk | Severity | Answer |
| --- | --- | --- |
| It becomes a second monster | High | Home has three rows. A fourth needs one to go. No news, no advertising, no counters |
| It is in the way after all | Medium | Rules above, each with a journey; the switch is on the window itself |
| Kinds instead of studios confuse people who know the studios | Low | Studio name below every kind; search finds "Vector"; the studio buttons above stay |
| Pictures and templates drift apart | Low | Script and test in W2 |

## Not verified

Nobody outside the project has seen the pictures. The start time was not measured. The behavior in the desktop app was read from code and documents. The numbers of sources are taken from their pages or summaries.
