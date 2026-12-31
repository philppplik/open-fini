# Concept: an export dialog for every studio, and a file converter

Status: **plan with pictures**, nothing built. Written on 2026-12-30 against 1.4.0-beta.5; read from the code, not tried in the app.
It builds on [export.md](export.md) and replaces its window. Related: [print-check.md](print-check.md),
[accessible-pdf.md](accessible-pdf.md), [scene-next.md](scene-next.md), [file-format-research.md](../file-format-research.md).
Mock-ups: [export-mockups](export-mockups/README.md).

## Contents

1. [Short version](#short-version) · 2. [What changes in the export plan](#what-changes-in-the-export-plan) · 3. [What exists](#what-exists) ·
4. [The common frame](#the-common-frame) · 5. [Sidebar per studio](#sidebar-per-studio) · 6. [Animated pictures](#animated-pictures) ·
7. [Converter](#converter) · 8. [ArtCraft formats](#artcraft-formats) · 9. [How it is built](#how-it-is-built) · 10. [Packages](#packages) ·
11. [Risks](#risks) · 12. [Owner decisions](#owner-decisions) · 13. [Not verified](#not-verified)

## Short version

* **Every studio gets a dialog of its own**, with only the pages it needs. All share one frame, so what you learned once helps everywhere.
* **The sidebar carries everything:** goals first ("For the web", "For print"), then your own presets, then the special settings. The middle shows the
  preview and the few options of the chosen entry. Above it is only the title.
* **Laypeople:** *Export*, then the blue button. The goal used last is already chosen; another goal is one click more.
  **Professionals:** every option is one page away, or found by search.
* **Animated GIF, WebP and APNG** play in the dialog and in Pixel, with frames, times and loop.
* **Convert Files** turns one file or hundreds into another format, on the person's own computer.
* **ArtCraft:** the native formats change almost daily. We first read the pictures and PDFs that some of them carry and use open formats for the rest.

## What changes in the export plan

| [export.md](export.md) | Now |
| --- | --- |
| One dialog for all studios | One frame, one specialized dialog per studio |
| Purposes as six tiles on the left, *All options* folded below | Goals and pages in the sidebar, as in Settings. No fold-out |
| Six purposes everywhere | Three or four goals that fit the studio, the rest behind *More goals* |
| At most five fields on the second level | Stays: a goal shows at most five fields. A test counts them |
| Outputs as a list in the left column | A line above the footer, only when there is more than one output |
| Packages EX1 and EX2 | Replaced by ED1 to ED10 below. EX3 to EX14 stay and fill the pages |

These stay: one schema for all callers, no dead controls, a job is plain data, the preview is the real file, *Fix* changes only the copy, no FFmpeg in
the app, no own encoder for H.264, HEVC and AAC.

## What exists

### Per studio

| Studio | Window today | Can write | Options today | Missing for professionals, and why |
| --- | --- | --- | --- | --- |
| Vector | Common dialog | SVG, PDF, PDF/X, PNG, JPEG, WebP, AVIF, TIFF, ICO, PSD | About 45 in one long list | Text as outlines (cutting, print shops), SVG clean-up, overprint and spot tints |
| Pixel | Common dialog; OpenRaster is a separate command | The same, OpenRaster | The same list | Animation, target size ("under 200 KB"), lossless WebP, 16 bit, sharpening for output |
| Layout | Common dialog | PDF, PDF/X, pages as pictures | The same list | Check inside the dialog, booklet, tagged PDF, links and protection |
| Code | Common dialog, tabs *Website* and *Publish* | ZIP, folder, single pages | Minify, sitemap | Comparison with the server, check for secrets; picture tabs do not belong here |
| Document | Own small window | DOCX, ODT, PDF, RTF, HTML, MD, TXT | **Name and format only** | Page range, comments and changes, picture quality, structure for screen readers, EPUB |
| Sheet | Small standard window | XLSX, ODS, CSV, TSV, PDF, PNG | **Name and format only** | Separator and encoding, area, fit to width; CSV takes only the active sheet |
| Slides | Own small window | PPTX, ODP, PDF, PNG | **Name and format only** | Handouts, notes, page choice, film, picture size (fixed at 1920 px) |
| Whiteboard | Small standard window | Excalidraw, tldraw, PNG, SVG, PDF | **Name and format only** | Chosen frames, poster tiles, transparent background |
| Scene | Own window | MP4, WebM, GIF, PNG frames, WAV, picture, SRT, VTT | 6 | Bitrate, codec, loudness, burned-in captions, several shapes from one film |
| Proto | Own window | PNG, WebP, JPEG, SVG, PDF; code and tokens elsewhere | Format, scale, content | The PDF is **one picture**, so its text cannot be selected; densities per platform |
| World (Labs) | Own window and two render windows | GLB, glTF, OBJ, STL, PLY; pictures, films | 2 | Compression, units, up axis, 3MF. The engine knows units, axis and compact numbers already, but no control shows them |
| Sound (Labs) | Own window | **WAV only** | End, 16 or 24 bit | A small format, loudness, parts, track names and cover |

*Export as PNG, SVG …* in the File menu drops the format in Scene, World and Sound and opens their normal window.

### Formats

R reads, W writes. "All frames" means that an animation stays one.

| Family | R and W | Only R | Only W | Neither (wanted) | Main loss |
| --- | --- | --- | --- | --- | --- |
| Pictures | PNG, JPEG, WebP, AVIF*, TIFF, ICO, PSD, ORA | BMP, TGA, KRA, PSB | — | HEIC, camera RAW, JPEG XL, XCF | 8 bit; WebP and AVIF without metadata, profile or lossless; PSD writes one plain layer per top layer |
| Animated | GIF (all frames; writes one palette, one speed, no transparency) | — | — | **WebP, APNG**: only the first picture | Time per frame survives only in the layer name |
| Vector | SVG, PDF | AI and EPS with a PDF inside, IDML, Sketch, Penpot, Fig (Labs) | — | DXF, CDR, Affinity | PDF is rebuilt as Layout pages; SVG filters and masks are skipped |
| Documents | DOCX, ODT, RTF, HTML, MD, TXT | — | — | EPUB, DOC, Pages | MD and TXT drop the page setup |
| Sheets, slides | XLSX, ODS, CSV, TSV, PPTX, ODP | — | — | XLS, PPT, Numbers, Keynote | Macros, SmartArt and media are dropped |
| Board | Excalidraw, tldraw | — | — | Miro, FigJam | A list names the losses |
| Video | MP4, WebM | MOV, MKV, OGV | — | ProRes | Reading depends on the codecs of the browser |
| Sound | WAV | MP3, M4A, AAC, OGG, Opus, FLAC | — | writing FLAC, M4A, Opus or MP3 as a file | — |
| Subtitles | SRT, VTT | — | — | ASS, TTML | Text and times only |
| 3D | GLB, glTF, OBJ, STL, PLY | HDR and EXR as environments | — | 3MF, FBX, USDZ | OBJ, STL and PLY without animation; STL without materials |
| Others | GPL, ASE, ACO, ZIP, tokens (JSON) | TTF, OTF, WOFF, WOFF2, ICC | tokens as CSS, Tailwind, Swift | LUT (.cube), 7z | — |

`*` where the browser can encode it. `platform/format-verdicts.js`, which the assistant reads, is out of date (it says no TIFF and no GIF writing). CV1 repairs it.

**Only the app can do it:** decode or encode JPEG, WebP, AVIF and video, read a PDF. **Pure code, so also `ofini`:** PNG, TIFF, ICO and GIF writing, PSD, all Office formats
except their pictures, all 3D formats, SVG and PDF writing, palettes, subtitles.

## The common frame

```text
 +------------------------+--------------------------------------------------------+
 | Export                 |                                    | For the web       |
 | [ Find a setting     ] |                                    | Small, sharp ...  |
 |                        |                                    |                   |
 | Goals                  |      preview of the real file      | Format   [WebP v] |
 |  * For the web         |                                    | Quality  --o-- 82 |
 |    For Instagram       |                                    | Width    1600 px  |
 |    For print           |                                    | Background        |
 |    More goals        > |                                    |                   |
 | My presets             |    compare |  fit  100 %  < 1/4 >  |                   |
 |    Shop pictures       |------------------------------------|                   |
 | Settings               | ! One sentence about a problem     | Back to preset    |
 |    Size and sharpness  |   [Show] [Fix in the export]       |                   |
 |    Animation         o |--------------------------------------------------------|
 |    Color ...           | 1 file · 184 KB  to Pictures [Change]        [Export]  |
 +------------------------+--------------------------------------------------------+
```

| Part | Rule |
| --- | --- |
| Size | 1180 x 760 px, at most 96 % of the window. Look and classes of Settings (`.of-set`), so themes, density and high contrast work at once |
| Goals | Three or four, the last used one chosen. A check mark stays on it while another page is open. *More goals* opens the rest in place |
| My presets | At most five, then *Show all*. A small mark tells whether a preset lives in the document (a client template brings its own) or with the person. Right-click: rename, share as a file, delete |
| Settings pages | Only what this studio and this format can do. A dot means "changed from the goal"; a number means problems found there |
| Search | One field above, as in Settings, over all options and their other names ("dpi" finds Resolution) |
| Preview | The finished bytes, made by the real encoder. Drag the divider to compare with the original; zoom, page or time below. New after 300 ms of rest, in the background, stopped by the next change |
| Options | A goal shows at most five. A page shows its groups; rare values under a heading, never folded away twice |
| Warnings | One plain sentence under the preview with *Show* and, when safe, *Fix in the export*. Never a dialog on top. More than one: "3 things to look at" opens the page *Check* |
| Footer | Number of files, size, folder, *Export*. "About" stands before every size that was not made completely |
| More outputs | *Add another output* in the footer. From two on, a line of chips shows each file with its size; a click edits that one |
| Memory | Goal, page and changed values are kept **per document**, in the document only if the person says so; new documents start with the last choice in this studio |
| After export | The dialog closes, the activity display goes on. The message at the end has *Open folder* and *Copy*. `Ctrl+Alt+E` exports the same again |

**Clicks.** Same goal as last time: *Export*, blue button. Another goal: one more. An option for professionals: page, option.
Asking for the place comes after the button and only when no folder is chosen yet.

**Narrow windows.** Below 1000 px the options stand under the preview. Below 720 px, down to 390 px, the dialog fills the window and shows the list **or** one page, as Settings
does: it opens on the chosen goal with the preview on top; *All settings* leads back; the footer stays.

**Keyboard.** Arrow keys move in the sidebar, Tab goes sidebar, options, footer. `Ctrl+Enter` exports, `Ctrl+F` searches, Escape closes and stops the preview. In the preview:
Space plays, `,` and `.` step frames.

**Screen reader.** The sidebar is a list with headings and says "chosen goal", "changed", "2 problems". The size is spoken once after it settles. Warnings are a list with
buttons. The preview has a sentence: "Preview, WebP, 1600 by 900 pixels, 184 kilobytes".

**Words.** Goals say what for, not what format. A format is explained in one line where it is chosen: "WebP: small, opens in every browser". Terms such as *Chroma
subsampling* stay, with a plain line below them.

## Sidebar per studio

A page never carries the name of a goal; otherwise nobody knows which one to click.

**Bold** = first goal. `*` = the engine is missing today; the entry appears only when it works.

| Studio | Goals shown | Behind *More goals* | Settings pages |
| --- | --- | --- | --- |
| Pixel | **For the web**, For Instagram, For print, Animated picture | App icon, Email, Edit elsewhere, Keep the best quality | Format and quality · Size and sharpness · Animation · Color · Layers and slices · Print · File and info |
| Vector | **For the web**, Logo package, For print, Cut and engrave* | App icon, Presentation, Edit elsewhere | SVG code · Size · Artboards and layers · Color and inks · Print marks · Text and fonts · File and info |
| Layout | **For the print shop**, For the screen, Small to send | Print at home, Booklet*, Pages as pictures, Readable for everyone* | Pages · Marks and bleed · Color and plates · Pictures · Text and fonts · Reading order* · Links and protection* · Check · File and info |
| Code | **Publish**, Website as ZIP, One file to send | Folder | Files · Smaller files · Search engines · Check |
| Document | **PDF**, Word, E-book* | OpenDocument, Web page, Markdown, plain text | Pages · Comments and changes* · Pictures · Reading order* · Compatibility · File and info |
| Sheet | **PDF to page width**, Excel, Table for other programs | OpenDocument, picture | Area and pages · CSV and text · Contents · File and info |
| Slides | **PDF**, PowerPoint, Handouts* | Pictures, Film*, OpenDocument | Slides · Handouts and notes* · Pictures · Film* · Compatibility |
| Whiteboard | **Picture**, PDF, Edit elsewhere | Poster in tiles* | Area and frames · Background · Poster* · File and info |
| Scene | **For YouTube**, Vertical video, Web loop, For editing | Small to send, Only the sound, Frames, Best quality | Video · Sound · Captions · Range and parts · Versions* · Color* · Chapters and info* |
| Proto | **App assets**, Clickable prototype, Code | Screens as PDF, Design tokens | Assets and densities · Code · Tokens · Screens · File names |
| World | **For the web**, 3D print, Picture, Film | Other 3D programs, Game engine* | Shape and detail · Textures · Animation · Size and units · Camera and light · Render quality · File and info. A goal hides the pages it does not need |
| Sound | **For streaming**, Podcast*, Seamless loop, Studio master | Parts of the song*, Small to send* | Format · Loudness* · Range and ending · Parts* · Song info* |

### Options and defaults

First column: shown on the goal. The rest is on the pages.

| Studio | On the goal (at most five) | On the pages | Defaults of the first goal |
| --- | --- | --- | --- |
| Pixel | Format, quality **or** largest file size*, width, background | Lossless*, effort*, chroma* and progressive*; scale, several sizes, sharpening for screen or paper*; profile, conversion, palette and dither; layers or slices as files; resolution, CMYK; title, rights, place removed, names | WebP, 82, at most 1600 px, transparent stays |
| Vector | Format, size, background | Decimal places, ids and classes*, `currentColor`*, style as attributes*, responsive, page color; units; each artboard or layer; spot inks, overprint*; bleed, marks; embed fonts, outlines* | SVG, 3 places, responsive, fonts embedded when allowed |
| Layout | Standard, pages, bleed, marks, print condition | Spreads; mark distance and weight*; profile, spot inks, total ink; picture resolution and compression; embed, outlines*; order and descriptions*; links, bookmarks, password* | PDF/X-4, all pages, bleed of the document, crop marks on |
| Code | Place, what changes | Minify, picture sizes*; sitemap, robots; secrets, dead links | Last target |
| Document | Pages, picture quality, comments* | Bookmarks, links*, language; losses per format | PDF, all pages, text for screen readers on* |
| Sheet | Sheets, area, fit | Separator, encoding, decimal sign, values or formulas, headings, hidden sheets | PDF, all sheets, one page wide |
| Slides | Slides, picture quality | Hidden slides, builds as pages*, 2 to 9 per page*, notes*; width in px; film times* | PDF, without hidden slides |
| Whiteboard | Area, size, background | Frames as pages, tiles with overlap* | PNG, whole board, 2x |
| Scene | Size, quality, captions, sound | Codec, average or constant rate, key frames*; sample rate, loudness target and peak*; burned in, separate file, language; whole, In to Out, each scene*; 16:9, 9:16, 1:1 from one film*; chapters*, cover* | MP4, size and speed of the sequence, high quality, captions as a file |
| Proto | Layers, format, densities | Folder names for iOS and Android; React, Tailwind, SwiftUI; token format; screens with real text* | PNG 1x, 2x, 3x plus SVG |
| World | Detail, texture size, animations | Compression, up axis, units, hidden objects; clips; watertight check*, 3MF*; camera, samples, passes; path, speed | GLB, textures to 2048, all clips |
| Sound | Format, end | 16, 24 or 32 bit*, rate*; target −14, −16 or −23 LUFS, true peak*; bars, tail, fade; one file per track*; title, artist, cover* | WAV 24 bit until a small format exists, fade out |

"For Instagram", "For YouTube": names only describe. Each such goal carries the date its values were checked, and a link; it says "values may have changed" after a year.

## Animated pictures

**Today:** opening an animated GIF in Pixel makes a layer of each frame. The time stands only in the layer name, only the first frame is visible, nothing can play. Animated WebP and APNG
open as one still picture, without a word. Writing GIF works only from Scene and World, with one speed for all frames, no transparency and one palette.

**Wanted:** like the frame animation of other picture editors.

| Place | What |
| --- | --- |
| Pixel, dock below | Panel *Frames*: a strip of small pictures with their time, play and pause, loop; drag to sort, copy, delete; set one time for all or for the selected; reverse; *Layers to frames*. It opens by itself when an animated file is opened |
| Export dialog, page *Animation* | The finished file **plays** in the preview, with the real colors and the real size. Frame strip, time per frame, speed for all, loop forever or n times, leave out every second frame, smallest width that is still sharp |
| Goal *Animated picture* | WebP, GIF or APNG side by side with their sizes; a sentence helps: "GIF opens everywhere but is larger and has 256 colors" |
| Warnings | "Browsers may play frames shorter than 20 ms slower" · "Soft edges get hard in GIF" · "The first frame is empty; mail programs may show only this one" |

**How:** an optional `anim: { loop }` on the document and `frame: { ms }` on a top layer; older versions ignore both. Readers for the containers of WebP (`ANIM`, `ANMF`) and APNG (`acTL`, `fcTL`, `fdAT`) take
the file apart; the browser decodes the single pictures; one small compositor applies position, blending and disposal, as for GIF. Writers put single pictures together, so they need no new encoder. The GIF
writer gets time per frame, transparency and a palette per frame. Limits are shown, not hidden: 300 frames or 120 megapixels in memory.

## Converter

**One sentence:** choose files, choose what they shall become, done, and nothing leaves the computer.

### Where it is

| Way in | What happens |
| --- | --- |
| Start page | A tile *Convert files* that also takes dropped files |
| File ▸ Convert Files… | The window; `Ctrl+K` finds "convert", "webp to png", "make smaller" |
| Dropping several files on the app | The veil shows two places: *Open* and *Convert* |
| A file that cannot be opened | The message offers *Convert* when a route exists |
| Folder window of the system | *Convert with OpenFini…* in the menu of supported files. Windows first; then macOS (service) and Linux |
| `ofini convert` | `ofini convert "*.webp" --to png --out png/`, with `--json`, `--dry-run`, `--preset`. One file at a time works today, for Office and 3D |
| MCP and Vibe | `convert_plan` (routes, sizes, losses, writes nothing) and `convert_files` (asks as every writing tool). Skill `convert-files`: finds the right format from "for my shop" or "my printer wants" |

### The window

The same frame. Sidebar: goals (**Smaller for the web**, Opens everywhere, For print, For editing), own presets, then *Your files* by kind with their target: "Pictures 14 → WebP". Middle: the list with small picture,
name, size before and after, and a note where something is lost. Right: target and options of the chosen kind. A click on a file shows it large beside the original.

* Mixed files are normal: each kind has its own target. One file may differ from its group.
* Originals are never changed. Results go beside them or into a folder; equal names get a number; subfolders stay.
* One broken file does not stop the rest. At the end: "46 done, 2 not possible", each with a reason and *Try again*.
* Hundreds: files are read one after the other, as many at once as the memory allows; pause, stop, go on.
* Pictures lose the place where they were taken when the goal is the web; a switch keeps it.

### What becomes what

✓ good · ~ works with losses · — makes no sense or is poor, not offered · ○ later. Read from left to right.

| From \ To | PNG | JPEG | WebP, AVIF | TIFF | PSD | GIF | SVG | PDF | ICO |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PNG, BMP, TGA | ✓ | ~ no transparency | ✓ | ✓ | ✓ one layer | ~ 256 colors | — tracing is its own tool | ✓ | ✓ |
| JPEG | ✓ larger, not better | ~ loses each time | ✓ | ✓ | ✓ | ~ | — | ✓ | ~ |
| WebP, AVIF | ✓ | ~ | ✓ | ✓ | ✓ | ~ | — | ✓ | ~ |
| TIFF, PSD, ORA, KRA | ✓ flat | ~ | ✓ | ✓ flat | ✓ from ORA | ~ | — | ✓ | ~ |
| HEIC, camera RAW | ○ | ○ | ○ | ○ | ○ | — | — | ○ | — |
| SVG | ✓ size asked | ~ | ✓ | ✓ | ~ | ~ | ✓ clean | ✓ | ✓ |
| PDF | ✓ per page | ✓ | ✓ | ✓ | — | — | ~ per page | ✓ smaller | — |

| From | To, good | With losses | Not offered, and why |
| --- | --- | --- | --- |
| GIF, animated WebP, APNG | Each other, MP4, WebM, frames as PNG | To GIF: 256 colors, hard edges. To MP4: no transparency | To JPEG as a "film": there is no such thing; the first frame is offered |
| MP4, WebM, MOV, MKV | MP4, WebM, sound only, frames | GIF: large and few colors; the window proposes WebP or a short part | What this computer cannot decode is named with the codec |
| WAV, FLAC | WAV, FLAC○, M4A or Opus○, MP3○ | Small formats leave out sound for good | — |
| MP3, M4A, OGG, Opus | WAV; small formats ○ | A second small format makes it worse; the window says so | MP3 to FLAC "for better sound": it only gets larger, one sentence explains it |
| DOCX, ODT, RTF | Each other, PDF, HTML | MD, TXT: no layout. PDF from `ofini` without special fonts | — |
| MD, HTML, TXT | DOCX, ODT, PDF, HTML, MD | HTML: scripts and page layout | A whole website into one document |
| PDF | Pictures, text | Layout pages (`.ofini`) | **DOCX that looks the same.** A PDF does not know paragraphs; only the text is offered, and named so |
| XLSX, ODS | Each other, PDF, CSV per sheet, HTML○ | CSV: values only. ODS: no charts | CSV to "nice Excel": you get a plain table |
| PPTX, ODP | Each other, PDF, pictures | Film○; SmartArt and media are dropped | — |
| GLB, glTF | Each other, OBJ, STL, PLY | STL: shape only. OBJ: no movement | STL to GLB "with colors": there are none in the file |
| SRT, VTT | Each other, TXT | — | — |
| GPL, ASE, ACO | Each other | More than 512 colors are cut today | — |
| TTF, OTF, WOFF | WOFF to TTF or OTF | — | Changing the license: the window reminds that many fonts must not be converted |
| DOC, XLS, PPT, Pages, INDD, Affinity | — | — | Closed or very old formats; the window shows how to export them in their own program |

**Honest rules.** A small format never gets better by a large one. A picture of text is not text. Every loss stands in the list *before* the start, in the words above. A route goes through at most one
in-between form, and never through a second lossy one.

**What is ours to build:** animation (above), HEIC through the system (Windows and macOS have decoders; not in the browser), RAW after [photo-raw.md](photo-raw.md), FLAC with an encoder of our own. For MP3 a free encoder with a
fitting license must be found first; until then M4A or Opus from the system.

## ArtCraft formats

Read on 2026-12-30 on the public pages of [storytold](https://github.com/storytold); nothing was downloaded, built or opened. The apps are dual-licensed, MIT or Apache-2.0; ArtCraft-X has no license file at its root. The
names and marks are protected: we say "opens .pcraft files" and use no logo.

| App | Own format | Kind | Version | Changes to the model since autumn | Better bridge |
| --- | --- | --- | --- | --- | --- |
| PhotoCraft | `.pcraft` | ZIP or folder, tiles in zstd, picture of the whole optional | 1 | 105 | PSD, ORA |
| VectorCraft | `.vectorcraft` | JSON, may hold a PDF | 7 | 6254 | SVG, PDF |
| FilmCraft | `.fcproj` | JSON | 22 | 358 | FCPXML, AAF, EDL |
| LoopCraft | `.loopproj` | JSON, ZIP with sounds | 3 | 197 | MIDI, WAV |
| SoundCraft | `.scraft` | JSON and folder | 6 | 35 | WAV, AAF |
| EffectCraft | `.ecproj` | JSON | 2 | 348 | PSD, SVG |
| DesignCraft | `.designcraft` | ZIP with JSON and preview | 5 | 1299 | IDML, PDF |
| FigCraft | `.figcraft` | ZIP with JSON | 1 | 514 | Penpot, SVG |
| DeckCraft | `.deckcraft` | ZIP with JSON | 1 | 267 | PPTX |
| GridCraft | `.json` | JSON | not found | 463 | XLSX |
| WordCraft, PdfCraft, CADCraft | none of their own found; DOCX, PDF, DXF | — | — | — | the same |
| TextureCraft, MaterialCraft | `.tcraft`; `.sbs`, `.mcraft` | ZIP; XML, ZIP | 4; 1 | 69; 14 | GLB with textures |
| AniCraft, StencilCraft | `.anicraft`, `.stencilcraft` | JSON | 7; 3 | 220; 26 | SVG, Lottie |
| LightCraft | catalog folder, `.lcpreset` | log, JSON | 41; 1 | 251 | XMP |
| ArtCraft, ArtCraft-X, FontCraft | not found | — | — | — | — |

**Written specification:** none found for any of these documents; descriptions of the outer layer are in the READMEs of [craft-libs](https://github.com/storytold/craft-libs) at `01dfa987`. No promise of stability was found.
Where a version is checked, a newer file is refused. The number alone is not safe: in `.pcraft` a new kind of layer appeared while the version stayed 1.

| Step | What | Cost | Decision |
| --- | --- | --- | --- |
| 1 | Flat reading: the picture in `.pcraft`, the PDF in `.vectorcraft`, the preview in `.designcraft`. If it is missing: a sentence how to export PSD, SVG or IDML there | S each | **Do** (AC1) |
| 2 | Pixel layers of `.pcraft`; needs a zstd decoder | M | After one quiet month of the format (AC2) |
| 3 | Better bridges: FCPXML, IDML writing, MIDI. They also serve every other program | M each | Do, already in the export plan |
| 4 | Editable `.vectorcraft`, `.designcraft`, `.fcproj`, `.figcraft` | L each, and again after each change | Not now |
| 5 | **Writing** any of these | M to L | Not now: a file that their next version refuses helps nobody |

A test file per format from their repositories (MIT or Apache-2.0) goes into our tests with notice; no sample `.pcraft` was found. Ids may be larger than JavaScript numbers can hold; the reader must keep them as text.

## How it is built

```js
// one registration per studio, loaded with the dialog
defineExport({ studio: "pixel",
  goals: [{ id: "web", label, hint, settings: { format: "webp", quality: 82 }, show: ["format", "quality", "width", "bg"], checked: "2026-12-30" }],
  pages: [{ id: "size", label, icon, options: ["scale", "width", "sharpen"], when, custom? }],   // custom: the frame strip, the list of plates
  schema, scopes, check(job), estimate(job), preview(job, { page | time, signal }), run(job, { onProgress, signal }) });

// the converter: a table of routes, pure data plus functions
defineRoute({ from: "webp", to: "png", via: "raster", env: "app" | "node", loss: ["metadata"], quality: "good", run });
```

* `ui/export/frame.js` (sidebar, preview, footer) knows no studio. `ui/export/<studio>.js` holds goals and pages. `engine/export/options.js` stays the schema and grows entries with `studios`. Everything loads on demand; nothing at start-up.
* The sidebar uses the same model and classes as Settings (`settings-nav.js`, `.of-set__*`); shared parts move to one module instead of a copy.
* `list_export_options`, `export_document`, `office_export`, `scene_export`, `world_export` keep working and accept `goal` and presets. Same job, same bytes in dialog, tool and `ofini`.
* `engine/convert/` holds the routes, **one** detector instead of the five of today, and the planner. In-between forms: picture frames, office document, sheet, slides, drawing list, mesh, samples.
* Extensions that add exporters appear as goals behind *More goals*; *Batch Export*, *App Icons* and *Social Sizes* keep working.
* Existing guard: `export-asks.journey.mjs` (nothing is saved before the click) covers every new dialog.

## Packages

One package, one agent, one pull request. Each leaves a complete product; old windows go when their studio has moved. Every package brings its skill and tool texts, `ofini` help, wiki page, German, and the journey "two clicks to a file" at 1280, 720 and 390 px.

| # | Package | Main files | Done when | AI, `ofini`, MCP | Risk |
| --- | --- | --- | --- | --- | --- |
| **ED1** | **Frame + Pixel** | new `ui/export/{frame,pixel}.js`, `engine/export/options.js`, `core/export-run.js`, `app.css` | Pixel no longer opens the common dialog; all options of today have a place (a table proves it); same settings give the same bytes as before; preview bytes equal file bytes; goal at most five fields; old presets and `exportLast` still read | `export_document { goal }`, `list_export_options` lists goals | Preview of large pictures: smaller first, marked |
| **ED2** | **Animated pictures** | new `engine/formats/{webp-anim,apng}.js`, `scene/gif.js` → `engine/export/gif.js`, `core/import-raster.js`, new `ui/panels/frames.js`, `ui/export/pixel.js` | GIF, WebP and APNG: open, play, change times, write, read again with the same times, loop and pixels (GIF within its palette); files play in a foreign viewer; old `.ofini` unchanged | `animation_frames`, `export_document { format: "webp", animated }`; `ofini` for GIF and APNG | Memory; browser differences in the preview |
| **CV1** | **Converter: pictures and animations** | new `engine/convert/`, `ui/convert/window.js`, start page, drop veil, `cli/`, `format-verdicts.js` | 200 mixed pictures with two broken ones end with the right report; losses shown before the start equal those found after; no network request; each ✓ of the first table is tested | `convert_plan`, `convert_files`, skill `convert-files`; `ofini convert` with globs for what is pure, code 4 and a sentence for the rest | `ofini` cannot read JPEG and WebP today; the desktop app can take the job |
| ED3 | Layout | `ui/export/layout.js`, `engine/color/preflight.js` | Check shown in the dialog with *Show*; PDF/X files equal to today; page preview with marks and bleed | `export_document { goal: "print-shop" }`, `ofini export --goal` | Together with A6 (print light): one check list, not two |
| ED4 | Scene | `ui/export/scene.js`, `scene/{export,audio,captions}.js` | Codec, rate, captions burned in, sound settings; a stopped film goes on; values read back by an independent program | `scene_export` takes goals | Hardware encoders ignore wishes; show the result, not the wish |
| ED5 | Vector | `ui/export/vector.js`, `engine/backends/svg.js` | SVG options, logo package (one click, all files), slices as page | As ED1 | Clean-up must not change the picture: compare pixels |
| ED6 | Code; **the common dialog is removed** | `ui/export/code.js`, `export-website.js`, `export-publish.js` | Publish first; no picture tabs; `ui/export-dialog.js` deleted; old `{ tab }` calls still arrive | `publish_site` unchanged | Extensions that open the old dialog |
| ED7 | Document, Sheet, Slides, Whiteboard | `ui/export/office-*.js`, `office/services/export.js` | Real options for each: pages, CSV separator and encoding, picture width, frames; handouts | `office_export` takes options; `ofini` the same names | Four small dialogs: two agents if needed |
| CV2 | Converter: documents, sheets, slides, 3D, subtitles, palettes, fonts, PDF to pictures | `engine/convert/routes/*` | Each ✓ of the second table tested with a foreign file | As CV1, all in `ofini` that is pure | PDF pictures missing in `ofini` must end with a message, not silently |
| ED8 | Sound | `ui/export/sound.js`, new `engine/sound/files/flac.js` | FLAC equals the source bit for bit; loudness within 0.5 LU; song info read by a foreign player | New `sound_export` | A small format depends on the system |
| CV3 | Converter: video and sound | `scene/{mux,demux,decode}.js`, routes | 30 files from phones; sound in time; without encoding again where the container alone changes | As CV1; app only | Long films: write in pieces |
| ED9 | World | `ui/export/world.js` | Units, up axis, compression, clips; one window instead of three | `world_export`, `ofini world convert` | Labs: may change |
| ED10 | Proto | `ui/export/proto.js`, `proto/export-image.js` | PDF with real text; densities with platform folders; code and tokens in the same window | New `proto_export` | Fonts without permission to embed |
| CV4 | Folder menu of the system, HEIC, watched folder through `ofini` | `src-tauri/`, `setup/`, `platform/file-types.js` | Entry on install, gone after removal, on three systems | `ofini convert --watch` | Installer in two places; test on real machines |
| AC1 | ArtCraft: flat reading | new `engine/formats/craft.js`, `core/foreign.js` | Three formats open or explain the way; broken and newer files end with a sentence | Formats in `list_supported_formats` | Formats move; the reader checks fields, not only the version |

**Order:** ED1, then ED2 and CV1 side by side (CV1 uses the readers of ED2: agree on their interface first), ED3, ED4, ED5, ED6, ED7, CV2, then the rest. Several outputs, queue and repeat are EX4 and follow ED3.

**Why Pixel first:** there the gain is largest. It has the most formats, the most people without prior knowledge, both animation wishes wait for its dialog, and its engine already takes every option from one list, so the frame is
tested on the richest case without a new encoder.

## Risks

| Risk | Answer |
| --- | --- |
| Twelve dialogs drift apart | One frame, no own layout in a studio; a test compares structure, keys and names |
| The sidebar gets full | At most four goals, five presets, nine pages; a test counts |
| "Everything to everything" promises too much | Only routes with a test are offered; the poor ones are explained |
| Common dialog and new ones live side by side for some weeks | Studio by studio, never two for one studio |
| Goals named after platforms get old | Date and link in each, a yearly check |

## Owner decisions

1. **Names of the goals:** platform names ("For Instagram") or neutral ("Square post")? *Recommendation: the platform names, because people look for them, with neutral shape names behind "More goals".*
2. **ArtCraft:** only flat reading at first, no writing? *Recommendation: yes, until a format stays quiet for a month.*
3. **Folder menu "Convert with OpenFini…":** switched on at install, or a box in the setup? *Recommendation: a box that is already ticked, because it changes something outside the app.*

## Not verified

* The dialogs exist only as pictures; nobody has used them yet. Two clicks and two minutes with three laypeople should be tried after ED1.
* The inventory is from reading the code. That GIF and WebP in *Place Image* lose their movement, and that `ofini` leaves pictures out of some PDFs without a message, was concluded, not tried.
* No ArtCraft file was opened. Costs are estimates. Model changes are the commits on one path and may miss renames.
* Whether the systems decode HEIC without an extra download, and which MP3 encoder fits our license, was not looked up.
* The limits of platforms and browsers behind the goals and the 20 ms rule must be checked in ED1 and ED2.
