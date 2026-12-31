# Concept: export for every purpose

Status: **plan**, working decisions made, not built. Checked on 2026-12-25 against `main` at `1e0d20e5`. **The window itself is planned anew** in
[export-dialogs.md](export-dialogs.md) (one dialog per studio, goals in the sidebar), which replaces EX1 and EX2; everything else here stays.

Export is the end of every project. It must be easy ("a picture for the web, please") and exact ("PDF/X-4, FOGRA51, 3 mm bleed, black
overprints"). Related: [export.md](../export.md) (today's reference), [color-management.md](../color-management.md),
[optimization-native-engines.md](optimization-native-engines.md) (E4 native video), [provenance-and-history.md](provenance-and-history.md)
(marks for AI), [studio-gap-analysis.md](studio-gap-analysis.md) (SC-2, LA-5, LA-7).

## Contents

1. [Short version](#short-version) · 2. [What exists](#what-exists) · 3. [Build at once: one dialog](#build-at-once-one-dialog) ·
4. [Presets by purpose](#presets-by-purpose) · 5. [Checks before export](#checks-before-export) ·
6. [Outputs, queue and automation](#outputs-queue-and-automation) · 7. [Depth per studio](#depth-per-studio) ·
8. [Engines and licenses](#engines-and-licenses) · 9. [What a browser cannot do](#what-a-browser-cannot-do) ·
10. [Assistant and command line](#assistant-and-command-line) · 11. [Packages](#packages) · 12. [Risks](#risks) ·
13. [Owner decisions](#owner-decisions) · 14. [Not verified](#not-verified) · 15. [Sources](#sources)

## Short version

* Today there are **six different export windows** with different abilities. The one for pictures and PDF is good: a described list of
  options, presets, names. The others have a few fixed choices.
* **One dialog for all studios**, built on that list. First level: *What is it for?* Second level: format and the five important
  options. Third level: everything.
* Each purpose is a preset with **checks**: "For the print shop" also looks for bleed, resolution, fonts and colors and repairs what is safe.
* Several outputs in one go, real preview with real size, repeat with one key, a queue that works while you go on.
* **Presets belong to the document or to the person**, can be shared as a file and used by the assistant and `ofini` in the same way.
* The deep gaps are print (spot tints, overprint, tagged PDF, PDF/A, text as outlines), video (codecs, rate control, alpha, loudness) and
  picture quality (WebP and AVIF with real options, 16 bit). For these we need a few Rust and WebAssembly engines, all with free licenses.
* **FFmpeg is not shipped.** Video uses the encoders of the system or browser; an FFmpeg already on the computer can be used after
  asking.

## What exists

| Window | Studios | Can | Missing |
| --- | --- | --- | --- |
| *Export* (`ui/export-dialog.js`, 257 lines; schema `engine/export/options.js`, 474 lines) | Vector, Pixel, Layout; with *Website* and *Publish* for Code | PNG, JPEG, WebP, AVIF, TIFF (CMYK), ICO, SVG, PDF, PDF/X-1a, X-4; 9 presets, own presets as file, several sizes, names, bleed and marks, metadata | **No preview, no real file size**, one format at a time, no checks inside the dialog, no queue |
| *Export document* (`ui/office/dialogs.js`) | Document | DOCX, ODT, RTF, HTML, Markdown, PDF … | Options per format, preview, presets |
| Slides own window, general office window (`office/services/export.js`) | Slides, Sheet, Whiteboard | PPTX, XLSX, ODF, PDF, PNG … | Page choice in part, quality, notes and handouts, presets |
| *Export video* (`scene/export-dialog.js`) | Scene | MP4 (H.264), WebM (VP9), GIF, PNG frames, WAV, one picture; continues after a stop | Codec choice, bitrate, color, loudness, alpha in video, chapters, presets, queue |
| World export | World | glTF, OBJ, STL, PLY, pictures and turntables | Compression for the web, sizes of textures, USDZ, print check |
| Picture export of Proto (`proto/export-image.js`) | Proto | PNG, SVG, PDF by frame | Export settings on the layer, densities, WebP |

Good foundations to keep: *no dead controls*, one schema for all callers, a test that every option is used, remembered settings per studio, and
exact frames in Scene. Extensions that already cover special cases: *Batch Export*, *Social Sizes*, *App Icons*, *Print Sheet*.

**Repair first**

| # | Finding |
| --- | --- |
| 1 | *File ▸ Export* opens a different window in Scene, World, Office, Proto and Code; presets of one are unknown in the others |
| 2 | The size of the file is not shown before saving. "Smallest PDF" gives no feedback on what was won |
| 3 | The PDF check exists as a separate command; the dialog exports PDF/X without showing its result first |
| 4 | WebP and AVIF have only a quality slider, because the browser's encoder is used |
| 5 | Text cannot become outlines, which print shops and cutting machines ask for |

## Build at once: one dialog

```text
 Export "Summer menu"                                                          x
 +--------------------------------+  +--------------------------------------+
 | What is it for?                |  |                                      |
 |  [Web and social] [Print shop] |  |        preview of the real file      |
 |  [Office printer] [Send]       |  |   | drag to compare with original |  |
 |  [Edit elsewhere] [Archive]    |  |                                      |
 |  My presets  v                 |  |                                      |
 |--------------------------------|  +--------------------------------------+
 | Outputs                        |   Page 1 of 4   < >   100 %   [ ] Compare
 |  x PDF/X-4   all pages  2.1 MB |
 |  x PNG 2x    page 1     380 KB |   Check: 1 problem repaired, 1 to decide
 |  + Add output                  |   ! Picture on page 3 has 142 ppi  [Show]
 |--------------------------------|
 | Pages [All v]  Quality [High v]|
 | Colors [Print shop v]          |
 | > All options                  |
 +--------------------------------+
   To: Folder "Print"  [Change]                 [Cancel]  [ Export 2 files ]
```

* **Level 1:** choose a purpose, press *Export*. Two clicks from open to file.
* **Level 2:** pages or range, format, quality, size, colors: at most five fields, chosen by the studio.
* **Level 3:** *All options*, grouped, with search. Changed values are marked; *Back to preset*.
* **Preview:** the finished file of the visible page, made with the real encoder, with zoom and comparison. Size exactly for what was
  encoded; for long films as an estimate, marked "about". It is computed after 300 ms of rest, in the background, and stopped by a change.
* **To:** folder, one file, ZIP, clipboard, share, and in Code *Publish*. The place is remembered per document.
* Same window in every studio; what a studio cannot do is not there.

### How it is built

```js
// each studio registers one exporter
{ studio: "scene",
  formats: [{ id: "mp4", options: [...schema entries], needs: "video-h264" }],
  scopes: ["all", "range", "selection", "marked"],
  presets: [...], check: (job) => findings, estimate: (job) => bytes,
  preview: (job, { page | time, signal }) => { bytes, mime },
  run: (job, { onProgress, signal, resume }) => files }
```

* `engine/export/options.js` becomes the common kernel: types, groups, `when`, limits, names, presets. The present list becomes the exporter of
  Vector, Pixel and Layout. Each studio keeps its writer.
* A **job** is plain data: source, scope, format, settings, destination. Dialog, queue, assistant, MCP and `ofini` use the same job.
* Progress and cancel run through `core/activity.js` (#265).
* The old commands stay and open the same window with a choice made (`scene.export`, `office.export`, `code.publish`).

## Presets by purpose

Six groups everywhere; a studio shows only those that fit. Bold is the first choice.

| Studio | Web and social | Print shop | Office printer | Send | Edit elsewhere | Archive |
| --- | --- | --- | --- | --- | --- | --- |
| Vector | **SVG for the web**, PNG 1x to 3x, app icons | PDF/X-4, outlines for cutting | PDF | PDF, PNG | SVG, PDF, AI-compatible PDF | `.ofini` with PDF |
| Pixel | **WebP or AVIF with fallback**, post formats | TIFF CMYK, PDF/X-4 | PDF one page | JPEG small | PSD, TIFF 16 bit*, ORA | TIFF + original |
| Layout | Web PDF, pages as pictures | **PDF/X-4**, X-1a, with marks | PDF, booklet* | Small PDF | IDML*, text as DOCX* | PDF/A* |
| Document | HTML, EPUB* | PDF/X-4* | **PDF** | PDF tagged* | DOCX, ODT, Markdown | PDF/A* |
| Sheet | HTML table, CSV | — | **PDF to page width** | XLSX | CSV, JSON, ODS | XLSX + PDF |
| Slides | Pictures, video* | — | **Handouts*, notes*** | PDF, PPTX | PPTX, ODP | PDF/A* |
| Whiteboard | PNG, SVG | Poster in tiles* | PDF | PNG | SVG, Excalidraw | PDF |
| Code | **Publish**, ZIP | — | — | One HTML file | Folder | ZIP |
| Scene | **YouTube, vertical video, web loop** | — | — | MP4 small | Frames, high-quality film*, OTIO* | Best quality |
| Proto | Assets by layer, clickable prototype | — | PDF of all screens | Link file | React, Tailwind, SwiftUI, SVG, tokens | PDF |
| World | **GLB small**, turntable, pictures | STL or 3MF* for 3D printing | — | Picture | glTF, OBJ, USD* | GLB lossless |
| Sound | **Streaming**, podcast | — | — | MP3* or M4A | Stems, MIDI*, project | WAV 24 bit or FLAC* |

`*` new, see below. Presets for a platform carry the date on which their values were checked, and a link. Example, YouTube on 2026-12-25: MP4, H.264 High,
48 kHz, about 8 Mbit/s for 1080p at 30 frames, 12 at 60, 35 to 45 for 4K at 30. Platform names are used only to describe.

**Own presets:** *Save as preset* stores only the differences, for me or **in the document** (a template for a client then brings its
exports). Share as a file; reading a file checks every value (exists). A preset can require its checks ("not without bleed").

## Checks before export

One list, the same engine as the planned `suite.check`. A finding has a place, a reason, *Show* and if possible *Fix*.

| Purpose | Checks |
| --- | --- |
| Print | Bleed present and filled, resolution at real size, RGB in CMYK jobs, total ink, thin lines, small text in four colors, white that overprints, fonts that may not be embedded, spot colors in use, page size, blank pages, objects near the cut |
| Web | Weight per picture, text in pictures, missing alternative text, colors outside sRGB, sizes for high-density screens |
| Office | Comments and changes left in the file, hidden sheets, broken links, missing fonts, reading order |
| Video | Missing media, black frames, loudness and peaks, text outside the safe area, text too short to read, odd size, captions overlapping |
| 3D | Open edges, thin walls, texture size, scale, unsupported materials |
| Always | Personal data that goes along (names, places, history), rights of pictures (credits exist), marks for AI pictures |

*Fix* changes only the exported copy, never the document, unless the person chooses *Fix in the document*. Red findings must be confirmed
once, with one sentence; nothing is forbidden.

## Outputs, queue and automation

* **Several outputs** in one job: PDF for print, small PDF, PNG of page 1. Names from parts: `{name}_{page}_{size}`; preview of the list;
  sub-folders with `/`.
* **Marks on objects:** *Export* section in Properties of a layer or frame, with format, size and suffix (as in interface tools). *Export all marked*
  exists for slices and becomes one list in all studios.
* **Repeat last export:** `Ctrl+Alt+E` writes the same files again without a window. If a file was changed by somebody else, it asks.
* **Queue:** jobs run one after the other in the background, from a frozen copy of the document. Survives closing the window; on the desktop
  also a restart, for film from the last finished part.
* **Batch:** many files, one preset; variants from a table (data merge); all pages or artboards in own files. Folder watching only through `ofini`
  or Flows, switched on by the person.
* **Export on change:** marked assets are written again when saved, only into a folder chosen before.
* **Report** on request: files, settings, check results, checksum. Useful for print shops and clients.

## Depth per studio

### Pictures (Vector, Pixel, Proto)

| Function | Details |
| --- | --- |
| JPEG | Progressive, chroma subsampling, quality by target size ("under 200 KB") or by visual difference |
| WebP, AVIF, JPEG XL | Lossless, near-lossless, speed, transparency quality, 10 bit for AVIF; metadata and profile; JPEG XL only for editing and archive, because browsers support it only in part |
| PNG | Better palette, lossless reduction, 16 bit |
| Animated | GIF, WebP, APNG and AVIF with time per frame, palette per frame or shared, difference frames; from Pixel layers, Scene and an opened animation |
| Color | Convert to a chosen profile with intent and black point; preview of the result; Display P3 with an sRGB fallback |
| Sharpening for output | Screen, matte or glossy paper, by size |
| `srcset` set | Sizes, formats and the HTML line for them |
| SVG | Clean-up levels, ids and classes, `currentColor`, one symbol file, text as text or outlines, CSS inside or as attributes, animation kept |

### Print (Layout, Vector, Pixel, Document)

| Function | State and plan |
| --- | --- |
| PDF/X-4, X-1a, bleed, marks, CMYK, output profile | Exist. Add names of print conditions, profile of the print shop, "keep black as black" |
| **Spot colors** | Exist at 100 %. Add tints, several alternates, white and varnish as plates, conversion to CMYK by choice |
| **Overprint** | Attribute on fill and line; black text overprints by preset; preview of overprint; white never |
| **Text as outlines** | With HarfBuzz outlines or our own font reader; per object, per font, or all |
| **Separation preview** | Plates on and off, total ink as a picture, value under the pointer |
| **Marks** | Size, distance, offset, fold marks, dieline layer, eyelets, page information |
| **Imposition** | Booklet, business cards on a sheet, tiles for large posters with overlap; from the *Print Sheet* extension |
| **PDF/A and tagged PDF (PDF/UA)** | Structure, order, alternative text, language, headings, tables, forms. Needed by offices and by law in many places. Largest single piece |
| PDF options | Passwords and rights (with the honest note that rights are only a request), bookmarks, links, forms, layers, page labels, attachments, incremental size report |
| PDF/X-6 | Later: published in 2020, print shops rarely ask for it |
| Cutting and laser | SVG or DXF with cut, crease and engrave as colors or layers; hairlines; real size in mm |

Trapping is left to the print shop on purpose and the help says so.

### Office

* **Document:** PDF with choice of comments, changes and bookmarks; DOCX compatibility note; EPUB 3 with contents, cover and checked structure; clean HTML.
* **Sheet:** area, fit to width, repeated rows, headers, one PDF per sheet or one for all, CSV with separator, encoding and number format, JSON.
* **Slides:** notes pages, handouts with 2, 3, 4, 6 or 9, builds as separate pages, hidden slides, as video with the animations and times, as pictures.
* **Whiteboard:** frames as pages, tiles, transparent background, handwriting as vectors.

### Video and sound (Scene, Sound, World)

| Group | Options |
| --- | --- |
| Codec | H.264, HEVC, AV1, VP9; ProRes and DNxHR only through an FFmpeg of the user; the list shows what this computer can do, with *hardware* or *software* |
| Rate | Quality, average, constant, target size, two passes where the encoder can; key frame distance; preview of ten seconds |
| Picture | Size, frame rate with a choice of blending, pixel format, 8 or 10 bit, BT.709 written correctly, HDR later with a real 10-bit chain |
| Alpha | VP9 WebM, PNG and WebP frames; HEVC with alpha on macOS; color and mask as two files as a way that always works |
| Sound | AAC, Opus, WAV 16, 24 and 32 bit, FLAC; channels, stems by track; **loudness**: measured, target −23 LUFS (EBU R 128), −16, −14 or own; true peak limit |
| Captions | Burned in, as SRT, VTT or TTML, as a track in the file, several languages |
| Chapters, cover, metadata | From markers; as text for the description too |
| Several versions | 16:9, 9:16, 1:1 and 4:5 from one film, with the reframe of each format |
| Part exports | In to Out, each scene as a file, only changed parts (parts are kept and joined where the codec allows) |
| Exchange | OpenTimelineIO first, then FCPXML and EDL, with a list of what is lost; media collected in a folder |
| Render | Draft at half size, continue after a stop (exists), motion blur samples, temporary files on disk instead of memory |

### 3D (World)

* GLB with mesh compression (meshopt is in the app; Draco as an option), KTX2 textures, sizes per use, levels of detail, animation choice, sum of triangles
  and weight before and after.
* 3MF for printing with units, colors and parts; repair before export; cut into parts that fit the printer.
* USDZ for viewing on Apple devices: later, first find a writer with a fitting license.
* Pictures with passes (depth, normals, ids, shadow, alpha), 16 bit, tiles for large sizes.

### Code and Proto

* *Publish* stays as it is, with a comparison of what changes on the server and a check for secrets first.
* Assets: SVG, PNG 1x to 4x, WebP, Android and Apple folder names, one sprite, icon font by extension; code for React, Vue, Svelte, SwiftUI, Compose.
* One HTML file with everything inside, for sending.

## Engines and licenses

Each is loaded on first use. The browser's own encoder stays as a fallback.

| Engine | For | License | Form |
| --- | --- | --- | --- |
| [oxipng](https://github.com/oxipng/oxipng) | Lossless PNG | MIT | Rust to WebAssembly and native |
| [libwebp](https://github.com/webmproject/libwebp) | WebP with options, animation | BSD-3-Clause | WebAssembly |
| [rav1e](https://github.com/xiph/rav1e) or libaom through [libavif](https://github.com/AOMediaCodec/libavif) | AVIF | BSD | WebAssembly, native for speed |
| [libjxl](https://github.com/libjxl/libjxl) | JPEG XL | BSD-3-Clause | Optional pack |
| [mozjpeg](https://github.com/mozilla/mozjpeg) | Small JPEG | BSD style, read the files | WebAssembly |
| Own color quantizer, improved | GIF, PNG-8 | — | gifski and libimagequant are **not used**: AGPL or GPL, or paid |
| [Little CMS](https://github.com/mm2/Little-CMS) | Exact profiles, intents, black point | MIT | WebAssembly; our engine stays for the preview |
| HarfBuzz | Outlines and shaping | Old MIT | WebAssembly; the same engine as for right-to-left text |
| [OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO) | Format as a model | Apache-2.0 | Own writer in JavaScript |
| System encoders | H.264, HEVC, AAC, AV1 | Part of Windows, macOS, Linux | Rust module `of-media` (E4.1) |
| FFmpeg | ProRes, DNxHR, special cases | LGPL or GPL, depending on the build | **Only the program the person installed**, chosen once, started by the process host |
| veraPDF | Test of PDF/A and PDF/UA | GPL or MPL | Only in our tests, never in the app |

**Patents.** AV1, VP9 and Opus are offered without license fees by their makers. H.264, HEVC and AAC are covered by patent pools. For H.264 the
list of the pool names no fee for the first 100,000 units a year, then a fee per unit. Because of this OpenFini **does not ship an own encoder for these codecs** and
uses that of the system or browser. Whether this settles every question is something for a lawyer.

**Print profiles** are not shipped until the license of each is clear. The person loads the profile of the print shop (exists).

## What a browser cannot do

| Not possible or not reliable in the browser version | There instead |
| --- | --- |
| ProRes, DNxHR, two-pass encoding, choice of hardware encoder | WebCodecs with what the browser has; PNG or WebP frames |
| AAC in Firefox and in any browser on desktop Linux | Opus in MP4 or WebM (exists, with a note) |
| Writing to any folder without asking; many files at once in Firefox and Safari | ZIP |
| Working on while the page is closed; restart after a crash for certain | Desktop queue |
| Files above about 2 to 4 GB in memory | Writing in pieces where the browser allows access to files |
| Printer settings, plates, a real proof on paper | PDF for the program of the print shop |
| Reading all installed fonts to embed them | Fonts added to the document |

The dialog says "Needs the desktop app" at the option, never after pressing *Export*.

## Assistant and command line

* `export_plan { purpose | preset, scope, outputs }` answers with files, sizes, findings and the open decisions, and writes nothing.
  `export_run { plan }` needs the usual approval; `export_presets` lists, reads, saves. The existing tools stay as short forms.
* "Make this ready for the print shop" = choose preset, check, repair the copy, show what is left, export after a yes.
* `ofini export file.ofini --preset print-x4 --out "print/{name}_{page}.pdf" --check strict`; `--job job.json`; exit code 2 if a check fails; `--json` for
  programs. Formats that need the renderer of the app say so today with code 4; the desktop app can then do the job without a window.
* Skills: `print-ready` and `platform-delivery` (planned), new `export-set`: one source, all versions, contact sheet.

## Packages

| # | Package | Files (main) | Needs | Done when | Size |
| --- | --- | --- | --- | --- | --- |
| EX1 | One dialog: kernel, exporter contract, purposes, preview, size; Vector, Pixel, Layout, Code | `engine/export/options.js`, new `core/export-jobs.js`, `ui/export-dialog.js`, `core/export-run.js` | — | See brief | L |
| EX2 | Office, Slides, Sheet, Whiteboard, Proto, World, Scene, Sound in the same dialog; purposes for each | studio exporters, `scene/export-dialog.js`, `office/services/export.js` | EX1 | See brief | L |
| EX3 | Checks in the dialog, fixes on the copy | `engine/color/preflight.js`, new `engine/export/checks.js` | EX1 | 30 fixtures with known faults: each found, nothing else reported | M |
| EX4 | Several outputs, names, repeat, queue, marks on objects | `core/export-jobs.js`, `ui/panels/` | EX1, #265 | Work goes on during a film export; same files again with one key | M |
| EX5 | Picture engines: WebP, AVIF, PNG, JPEG, animation | `engine/export/`, `scripts/vendor.mjs`, WebAssembly packs | EX1 | Smaller than the browser at equal visual difference on 20 test pictures, numbers in the pull request | L |
| EX6 | Print 1: outlines, overprint, spot tints, plate preview, ink | `engine/backends/pdf.js`, `engine/color/` | EX3 | Files opened in two foreign readers show plates and overprint | L |
| EX7 | Tagged PDF ([accessible-pdf.md](accessible-pdf.md), AP1 to AP3) and PDF/A | `engine/backends/pdf.js`, `engine/office/` | EX1 | Test program passes for ten documents; screen reader order tried | L, two parts |
| EX8 | Video options, loudness, captions, chapters, versions | `scene/export.js`, `mux.js`, `audio.js` | EX2, #268 | Values read back by an independent program; loudness ±0.5 LU | L |
| EX9 | Native encoders, HEVC, AV1, 10 bit, pieces on disk; own encoder for VP9 or AV1 and Opus | new `src-tauri/crates/of-media` | EX8 | 10 minutes 1080p on Windows and macOS faster than WebCodecs, sound in time | L, two parts |
| EX10 | FFmpeg of the user | process host, `scene/` | EX9 | Never called without choice; missing program explained | M |
| EX11 | Office depth: notes, handouts, EPUB, sheet to page | `office/*` | EX2 | EPUB passes a public checker; handouts equal the preview | L |
| EX12 | 3D for the web and print, passes | `engine/world/formats/` | EX2 | Same picture in a foreign viewer; 3MF in two slicers | L |
| EX13 | OpenTimelineIO, FCPXML | new `scene/exchange/` | EX2 | Cuts and times equal after a round trip through OTIO | M |
| EX14 | Batch, document presets, `ofini` jobs, tools | `cli/`, `vibe/tools/` | EX4 | Same job gives the same bytes in app and `ofini`, where both can write | M |

**Order:** CN1 of [code-studio-next.md](code-studio-next.md) first, then EX1, because both touch the *Publish* and *Export* button. After EX1: EX2, EX3 and EX5
side by side. Then EX4, EX6, EX8, EX11 and EX12 by different agents. EX7 starts early, beside them; EX9 follows EX8. EX1 and EX6 both touch print options, one after the other.

### Brief EX1: one dialog

* **Goal:** choose a purpose, see the real result with its size, export. Everything of today stays possible.
* **Build:** exporter contract and job as above in `core/export-jobs.js`; the present options as the first exporter. New window: purposes left, preview right, *All options*
  with search, destination below. Preview through the real `renderExport` for one page, with cancel; size of the shown page exact, of the whole job exact as soon as it was
  computed, else "about". Purposes with their presets for Vector, Pixel, Layout, Code. In Code the first purpose is *Publish*. The nine presets and own presets keep their
  names and files. Contact points for *findings* and *outputs* are there but empty.
* **Not part of it:** other studios (EX2), checks (EX3), several outputs (EX4), new encoders.
* **Watch out for:** `exportDialog(app, { tab })` is called from commands, the code bar and extensions, so old values must work; `exportLast`, `exportDefaults`, `exportPresets`
  stay readable; the preview must not block the window (large pages: first a smaller one, marked); start-up size: everything on demand as in d0b6e3d8.
* **Tests:** same settings give the same bytes as before for all nine presets; preview bytes equal export bytes; two clicks to a file; keyboard, names, 1100 and 720 px, German; cancel
  during preview leaves no work running; journey for each of the four studios.

### Brief EX2: all studios

* **Goal:** one habit for all studios.
* **Build:** exporters for Document, Sheet, Slides, Whiteboard, Scene, World, Proto, Sound around the existing writers, with options as schema and purposes from the table (only those that work today).
  Preview: page, slide, sheet page, frame at the playhead, model picture, ten seconds of sound. Remove the old windows when every option has moved. Scene keeps *continue after a stop*.
* **Watch out for:** notes about losses (for example DOCX) become findings; formats depend on the browser (`exportSupport()`); a stopped film keeps its finished frames; Sound is a Labs feature.
* **Tests:** table of all old options with their new place; same bytes as before per format where the writer is deterministic; an unsupported format is explained; the assistant's old tools still work.

## Risks

| Risk | Answer |
| --- | --- |
| Too many options frighten people | Purposes first; a test limits the second level to five fields |
| Preview is slow for large documents | One page, smaller first, background, cancel |
| Platforms change their rules | Date and source in the preset, update with the app, no automatic loading |
| Print errors cost money | Checks, report, test in foreign programs; no promise of certified conformance |
| Engines enlarge the app | On demand; the owner has raised the size limits |

## Owner decisions

Working decisions of 2026-12-25. The owner can still change them.

1. **No own encoder for H.264, HEVC and AAC.** OpenFini uses that of the system or browser, or an FFmpeg the person installed. The formats
   without license fees (AV1, VP9, Opus) are the way that always works. Today they also depend on the system in some places (Linux, older
   Safari), so EX9 adds an encoder of our own for one video format (VP9 or AV1) and for Opus on the desktop. The dialog says clearly when a format
   is missing on this computer, why, and what works instead.
2. **Tagged PDF and PDF/A come early** (EX7).

## Not verified

* No export was made for this page. State and limits are from the code and the reference pages; the existing windows were counted in the code.
* The rules for loudness on streaming services come from a second source; EBU R 128 from the organization itself.
* Patent information is from the fee list of the pool and is not legal advice. Whether use of a system encoder is covered was not found out.
* Sizes and speed of the WebAssembly engines in our app must be measured in EX5.
* mozjpeg, libavif, HarfBuzz and KTX have license texts that GitHub does not classify; they must be read before use.

## Sources

* YouTube: [recommended upload settings](https://support.google.com/youtube/answer/1722171?hl=en)
* Browser encoders: [MDN, codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
* FFmpeg: [license and legal considerations](https://ffmpeg.org/legal.html)
* H.264: [fee list of Via LA](https://www.via-la.com/licensing-2/avc-h-264/avc-h-264-license-fees)
* PDF: [PDF/X by the PDF Association](https://pdfa.org/technical-side-and-requirements-of-pdfx),
  [application notes PDF/X-6](https://printtechnologies.org/wp-content/uploads/2022/09/Application_Notes_PDF_X6_final.pdf)
* Loudness: [EBU](https://tech.ebu.ch/loudness), [supplement for streaming](https://knowledgehub.ebu.ch/files/live/sites/tech/files/shared/r/r128s2.pdf)
* Export settings on layers: [Figma help](https://help.figma.com/hc/en-us/articles/13402894554519)
* Licenses of the engines: their repositories, read on 2026-12-25
