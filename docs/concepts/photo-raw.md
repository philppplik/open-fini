# Concept: photos from the camera to the finished picture

Status: **plan**, not built. Checked on 2026-12-25 against `main` at `1e0d20e5`.

RAW files, light and color at a professional level, and order in many pictures. Builds on [smart-layer.md](smart-layer.md) (S1 effects, S3 masks, S9 masks from models),
[optimization-native-engines.md](optimization-native-engines.md) (E3 GPU, E4.2 RAW) and R13 and R14 of [roadmap-next-major.md](roadmap-next-major.md).

## Contents

1. [Short version](#short-version) · 2. [What exists](#what-exists) · 3. [What must be repaired](#what-must-be-repaired) ·
4. [A mode, not a new studio](#a-mode-not-a-new-studio) · 5. [Interface](#interface) · 6. [Light and color](#light-and-color) ·
7. [Reading RAW](#reading-raw) · 8. [Speed](#speed) · 9. [Local changes](#local-changes) · 10. [Library](#library) ·
11. [Files, sidecars, other programs](#files-sidecars-other-programs) · 12. [Further tools](#further-tools) ·
13. [Assistant and command line](#assistant-and-command-line) · 14. [Packages](#packages) · 15. [Risks](#risks) ·
16. [Owner decisions](#owner-decisions) · 17. [Not verified](#not-verified) · 18. [Sources](#sources)

## Short version

* Pixel already has a good *Develop* layer with most sliders. But it gets **8-bit pictures**, knows no camera, and works on one picture at a time.
* **A DNG or NEF opens today as its small preview, without a warning.** That comes first.
* New in Pixel: the mode ***Photos*** beside *Edit*. Choose a folder, rate, develop, export. No import, no catalog: the folder stays the truth.
* A float pipeline in linear light from the sensor to the preview; only the result becomes 8 bit for the layers, until 16-bit layers (R13) exist.
* **DNG first with our own decoder**, from the public specification. Other cameras through an optional pack; which one is an owner decision.
* For beginners: *Auto*, six sliders, looks. Everything else is one click away.

## What exists

| Area | State |
| --- | --- |
| Develop (`engine/pixel/develop.js`) | Temperature, tint, exposure ±5, contrast, highlights, shadows, whites, blacks, clarity, dehaze, vibrance, saturation, curve, eight color bands, sharpening with mask, noise, vignette, grain. As a layer, can be changed later |
| Related | Tone mapping, adjustment layers, layer masks, histogram, crop, healing tools, batch commands |
| Depth | Input 8 bit sRGB. A 16-bit TIFF is read down to 8. No 16-bit output. Largest side 16,384 px, 140 million pixels |
| Camera files | `.dng` and `.nef` go to the TIFF reader, `.cr3` is refused, HEIC is not read; `format-verdicts.js` calls RAW "not possible" |
| Many pictures | None: no ratings, no list, no copied settings |

Measured on a busy computer with one thread: 1.7 million pixels take 0.4 s with the basic sliders and 2.1 s with all; **24 million take 3.5 s and 27.6 s**. Raising a dark 8-bit gradient by three stops leaves 41 of 115 steps, which is visible as bands.

## What must be repaired

| # | Finding | Repair |
| --- | --- | --- |
| 1 | A DNG or NEF with a 160 × 120 preview opened as this small picture, as if it were the photo | Recognize RAW inside TIFF. Until PR2: "Camera file. Only the preview (160 × 120) can be opened", with *Open preview* and *Cancel* |
| 2 | "Not possible" for all RAW files | Text by state: DNG yes, others with a pack |
| 3 | 16-bit TIFF and PNG lose depth without a note | Say it when opening; develop from the full depth in PR3 |
| 4 | The full Develop calculation blocks for seconds at the size of today's cameras | Worker and small preview at once (part of PR3) |

## A mode, not a new studio

*Photos* is a mode in Pixel, changed at the top left: **Photos | Edit**.

* Same tools for color, masks, crop and export; a new studio would double them. People look for photos in the program for pictures.
* *Edit* on a photo opens a document with the developed picture as a **smart object** (S5): a double click goes back to the settings. Before S5: a layer with a link to the source and *Develop again*.
* Whoever opens one RAW file gets the *Develop* view of this one file, without folders and lists.
* It loads on first use and costs nothing at the start.

## Interface

```text
 Pixel  [ Photos | Edit ]      Lake 2026  v                    [Compare]  [ Export ]
 +----------+-------------------------------------------+---------------------+
 | Folders  |                                           |  histogram          |
 |  Lake    |                                           |  [ Auto ]  Looks v  |
 |  Studio  |              large picture                |  Exposure    ---o-- |
 | Kept     |                                           |  Contrast    --o--- |
 |  Best    |                                           |  Highlights  -o---- |
 |  Search  |                                           |  Shadows     ---o-- |
 |          |                                           |  Warmth      --o--- |
 |          |                                           |  Color       --o--- |
 |          +-------------------------------------------+  > Light  > Color   |
 |          | [ ][*][*][ ][x][ ]   ***  P keep  X out   |  > Detail > Lens    |
 +----------+-------------------------------------------+  > Areas  > Crop    |
```

* **First level:** *Auto*, six sliders, looks as small pictures of the own photo. **Second:** groups that open; a changed group has a mark and an eye to switch it off for a moment.
* Two views: grid and one picture (`G`, `E`). `P` keep, `X` reject, `1` to `5` stars, arrow to the next, *go on by itself* can be chosen.
* Hold `\` for before and after; or side by side with a line. Double click on a name resets it. Drag in the histogram to change light.
* **A pointer on the picture:** *Change this color* or *this brightness* by dragging up and down. No knowledge of bands or curves needed.
* On a phone or small window: picture above, one group below.
* Everything by keyboard; warnings for clipped light also as a pattern, not only red and blue.

## Light and color

Order of the calculation, all in float and linear light with a wide color space (Rec. 2020 primaries), one tone curve at the end:

`sensor → black level, white level → hot pixels → white balance → demosaic → lens → noise → camera color → exposure → local light → local areas → color → look → tone curve → sharpening → output`

| Group | Functions |
| --- | --- |
| **Light** | Exposure, contrast, highlights, shadows, whites, blacks. Rebuild clipped light from the remaining channels. Curves for all, per channel and in brightness only |
| **Color** | White balance by camera value, picker, light sources in Kelvin; vibrance, saturation, eight bands; wheels for shadows, middle, light; camera calibration; black and white with a mixer |
| **Profile** | Neutral, natural, strong, flat, own; matrix from the file; DCP later, only profiles that belong to the person |
| **Effects** | Structure, clarity, dehaze, vignette after crop, grain with size and roughness |
| **Detail** | Sharpening for the lens and for the output (in the export); noise in brightness and color; model against noise as an optional pack |
| **Lens** | Distortion, color edges, vignette: first from the data in the file, then by hand, then by the optional Lensfun data |
| **Shape** | Crop with ratios, straighten by a line, upright by lines, automatic horizon |
| **Look** | A set of values with strength; 3D LUT (`.cube`) as import and export |

* **Version of the calculation** is stored with the settings (`process: 1`). Better formulas get a new number; old photos keep their look until the person changes it.
* The present Develop layer stays as it is for old documents and gets the new calculation as version 2.
* Output proof, color warning and profile as in [export.md](export.md).

## Reading RAW

| Way | License | Judgment |
| --- | --- | --- |
| **Own decoder for DNG** in Rust, from the [public specification 1.7.1](https://helpx.adobe.com/camera-raw/digital-negative.html) | Ours. Adobe gives a free patent license and asks for a notice in the program | **Yes, PR2.** Many phones and some cameras write DNG, others can be converted. JPEG XL inside needs `jxl` as well |
| `craft-libs/crates/raw` | MIT or Apache-2.0 | Compare or take parts, with name |
| [LibRaw](https://github.com/LibRaw/LibRaw) as WebAssembly | LGPL-2.1 or CDDL-1.0 | Best known coverage of cameras. As a **separate, optional pack** with source and exchangeable file |
| [rawler](https://github.com/dnglab/dnglab) | LGPL-2.1 | Rust, similar duties |
| FlashRaw 0.7 | MIT or Apache-2.0 | Fast and new. Its own audit says most color matrices cannot be derived from the files: **origin to be cleared first** |
| zenraw | AGPL | No |

* **Rule 4 of [clean-room.md](../clean-room.md):** we build no reader for private formats without a public specification. For Canon, Nikon, Sony and Fujifilm there are only: optional pack of others, conversion to DNG by a program the person has, or the embedded preview, clearly marked.
* Unusual sensors (X-Trans, four colors, already demosaiced): first with a simple method, marked as such.
* Test pictures from [raw.pixls.us](https://raw.pixls.us) (CC0), loaded by a script, not in the repository.
* RAW files come from outside: Rust without `unsafe`, limits for size and memory, own worker or process, random damaged files as tests.

## Speed

| Goal, 24 million pixels, usual laptop | Way |
| --- | --- |
| First picture under 300 ms | Embedded preview, marked until the real one is there |
| Slider follows in under 33 ms | GPU on the visible part only, at screen size |
| Sharp 100 % view under 1 s | Tiles from the middle outwards |
| Export under 5 s | Rust with several threads and SIMD on the desktop; WebAssembly in the browser |
| Grid with 5,000 photos fluent | Only visible ones, previews on disk, stored by file and settings |

* The GPU way needs float textures (WebGL 2 or WebGPU). Where they are missing: smaller preview in workers. **One reference** in Rust decides: the GPU may differ by at most one step of 8 bit, tested on 20 pictures.
* Expensive steps before the sliders (demosaic, noise) are kept in memory.
* Memory: at most three photos in full size. 24 million pixels in half float with three channels are about 144 MB.

## Local changes

*Areas* are the masks of S3, no second system: brush, linear and round gradient, brightness, color, depth (if in the file), later subject, sky, skin, hair and object through S9 and its pack. Add, subtract, intersect. Each area has the sliders of light, color and detail and a strength for all.

* Copied to another photo, a mask from a model is calculated anew; a painted one is copied and marked "please check".
* Spots: healing brush with a source as a list of points, before the crop, for all photos of a series (dust on the sensor). *Show spots* as a strong black and white view.

## Library

* A library is **a folder on disk** ([ADR 0040](../adr/0040-folders-on-disk.md)). Nothing is copied or moved without a command. In browsers without access to folders: single files.
* Ratings, colors, words and settings lie beside the photo. A **local index** only makes search fast and can be built again at any time.
* Filter by stars, keep, date, camera, lens, words, place, changed, exported. *Kept lists* (albums) hold links; *smart lists* hold a search.
* **Series:** stacks by time; similar ones side by side with the same zoom; sharpness of eyes as a hint. **Nothing is ever rejected or deleted by itself.**
* From a card: copy with folders by date, names by pattern, second copy, check by checksum. The card is never erased by OpenFini.
* Words by a local model, only on demand, as suggestions. **No recognition of who somebody is.** Grouping faces is not planned now, because it handles biometric data.
* Place on a map only offline or after consent, since tiles reveal the place. When exporting, the place is removed by default.

**One setting for many:** *Copy settings* with choice of groups, *Paste*, *Same as before*, *Synchronize*; *Match light* brings a series to the same brightness by the measured values. An undo step for all.

## Files, sidecars, other programs

* The original is **never changed**. Settings go into `IMG_1234.CR3.ofphoto` (JSON) and, for exchange, into an XMP file.
* XMP carries what is common: `xmp:Rating`, `xmp:Label`, `dc:subject`, title, author, rights, place. Unknown entries stay. Both name forms are read (`IMG.xmp`, `IMG.CR2.xmp`), and the form that is already there is written.
* **Settings of Lightroom** (`crs:`) have no published method of calculation. We can read simple ones (crop, white balance, exposure) as a starting point, labeled "approximate". We promise no equal picture and do not write them.
* If another program changes the sidecar at the same time: compare time and checksum, show both, never overwrite.
* Everything that was done goes into the record ([provenance-and-history.md](provenance-and-history.md)); content marks from the camera are shown, not judged.
* Read also: HEIC through the system where it can; JPEG, TIFF, PNG with 16 bit in full depth.

## Further tools

| Tool | Idea | When |
| --- | --- | --- |
| Exposure series (HDR) | Join 3 to 7 pictures, remove movement, keep a linear DNG | After PR3 |
| Panorama | Find points, join, correct lines | Later |
| Focus series | Sharp parts of several pictures, good for products | Later |
| Camera on a cable | Photos arrive in the watched folder of the camera's own program; own control of cameras is not planned | PR6 |
| Contact sheet, gallery | Through Layout and Code with a template | With EX2 |
| Extensions | Film looks, color chart for own profile, dust map, school and club photos with names, real estate verticals | After PR5 |

## Assistant and command line

* Tools: `photo_analyze` (light, clipping, color cast, sharpness, camera data), `photo_develop` (settings with limits), `photo_copy_settings`, `photo_rate`, `photo_find`, `photo_export`. After each change the tool returns a small picture and values, so that a model without
  good eyes can work too.
* "Make this series look alike, a little warmer": the assistant changes one, shows it, then the rest after a yes. It suggests ratings, and only the person throws away.
* `ofini photo info|develop|export|rate|sync`, for example `ofini photo develop *.dng --look warm --auto light --out web/ --preset web`. With the Rust part this also runs without the app.
* Skills: `develop-photo`, `cull-series`, `match-series`, `product-photos`, each with checks (no clipped skin, same white in the series).

## Packages

| # | Package | Files (main) | Needs | Done when | Size | Release |
| --- | --- | --- | --- | --- | --- | --- |
| PR1 | Honest opening: recognize RAW, preview with note, depth note, Develop in a worker with a small preview | see brief | — | See brief | M | 1.4 |
| PR2 | DNG decoder in Rust, for the browser and the desktop | new crate `of-raw`, `engine/formats/dng.js` | E4.2 frame | See brief | L | 1.5 |
| PR3 | Float pipeline: reference in Rust, GPU preview, *Develop* version 2 | new crate `of-develop`, `engine/pixel/develop-gl.js`, `develop.js` | PR2, S1 | Limits of the table; 3 stops brighter without bands; GPU equals reference | L, two parts | 1.5 |
| PR4 | *Photos* for one file: interface, first level, looks, compare, crop, sidecar | new `ui/photos/`, `engine/photo/settings.js` | PR3 | New person: RAW to good JPEG in under two minutes without help | L | 1.5 |
| PR5 | Library: folder, grid, ratings, filter, lists, copied settings, XMP | `ui/photos/`, new `core/photo-index.js`, `engine/photo/xmp.js` | PR4 | 5,000 files fluent; ratings seen in two other programs | L, two parts | 1.5 |
| PR6 | Batch export, card, watched folder, `ofini photo` | `core/export-jobs.js`, `cli/` | PR5, EX4 | 300 photos in the background, the app stays usable | M | 1.5 |
| PR7 | Areas and spots | `ui/photos/`, `engine/masks/` | PR4, S3 | Sky darker and face brighter with four clicks | M | 1.6 |
| PR8 | Lens: data in the DNG, by hand, Lensfun as a download | `of-develop`, resources | PR3 | Straight lines on 10 test pictures | M | 1.6 |
| PR9 | Pack for other cameras | separate package, `platform/packs` | Decision 1 | Files of 20 cameras; without the pack nothing breaks | M | 1.5 or 1.6 |
| PR10 | Assistant, skills, checks | `vibe/tools/`, resources | PR5 | Series of 20 made alike, difference of white under a fixed limit | M | 1.6 |
| PR11 | HDR series, noise model, focus series | crates, model pack | PR3, S9 | Own test series | L each | later |

**Order:** PR1 now. PR2 can begin at once, since it is a crate of its own. Then PR3, PR4, PR5; beside it PR9 after the decision. PR3 waits for S1. *Develop* and its layer are changed only by PR1 and PR3.

### Brief PR1: honest opening

* **Goal:** nobody takes a small preview for their photo, and Develop does not freeze the window.
* **Build:** `engine/formats/raw-detect.js`, pure: recognize camera files by content (TIFF with `DNGVersion`, SubIFD with CFA data, maker names; `ftypcrx` for CR3; RAF, RW2, ORF by their first bytes) and return kind, camera, size of the sensor and the largest embedded preview. Open flow: message with facts and choice *Open preview (6000 × 4000)*
  or *Cancel*; the layer is named "Preview of IMG_1234.NEF". Correct texts in `format-verdicts.js`. Note when 16 bit becomes 8. *Develop* in a worker: first at screen size, then full; a newer change stops the older calculation.
* **Watch out for:** normal multi-page TIFF files must not be taken for RAW. The embedded JPEG may be rotated. `ofini` and the assistant's tools must give the same message as data. The result of the worker equals the present one byte by byte.
* **Tests:** small built files for each kind, damaged ones, usual TIFF files; moving a slider for five seconds with 24 million pixels: no block over 50 ms in the main thread; old documents give the same picture.

### Brief PR2: DNG

* **Goal:** DNG files become linear pictures with 16 bit, on the desktop and in the browser.
* **Build:** crate `of-raw`: `info(bytes)`, `decode(bytes, options) → { width, height, linear planes u16 or f32, black, white, neutral, matrices, orientation, crop, opcode data }`. Uncompressed, lossless JPEG, deflate and lossy DNG; tiles and strips; linearization, black and white levels, active area; Bayer with a good
  edge-following method and a fast one for previews; already demosaiced files; JPEG XL as a second step. Color through the two matrices and the forward matrices of the specification. JavaScript cover with worker and stop. Hand over for now as an 8-bit picture with *Develop* above it, until PR3 takes the linear data.
* **Rights:** only the public specification, no look at the source of LGPL programs; note it in the clean-room list. Notice for DNG in *About* and in `THIRD_PARTY_NOTICES.md`. Craft code only with the origin of each file checked.
* **Tests:** own small files with known values for each kind; at least 30 real files from CC0 sources, compared with a second program (values, not taste); 10,000 damaged files without a crash; limits for memory; size of the WebAssembly file reported, target under 1 MB without JPEG XL.

## Risks

| Risk | Answer |
| --- | --- |
| Colors "not like my camera" | Say "neutral start", give good looks, embedded preview for comparison |
| Many cameras, few testers | List of tested cameras, a form with a sample file after consent, clear messages |
| Two calculations drift apart | One reference in Rust, difference test in CI on small pictures |
| Too large at once | One file first (PR4), then the library |
| It becomes as full as the known programs | Six sliders; a test counts visible controls at the start |

## Owner decisions

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Other cameras than DNG: LibRaw as an optional download, separated from our program, with its license? | Yes. It is honest about the license, keeps our code MIT and covers the most cameras. FlashRaw again when the origin of its color data is clear |
| 2 | A mode *Photos* in Pixel instead of a studio of its own? | Yes |
| 3 | Lens data of Lensfun (CC BY-SA 3.0) as an optional download? | Yes, in PR8, with name and license shown |

## Not verified

* No real camera files were opened, only small files built for the test. Quality of demosaic methods and color was not compared.
* The times are from a busy computer and the present JavaScript code. The goals for GPU and Rust are goals.
* Float textures in WKWebView and WebKitGTK must be tried in PR3.
* Whether the license of LibRaw is met by a separate WebAssembly file that the person can exchange should be confirmed by somebody with legal knowledge.
* FlashRaw's coverage and speed are its own statements.

## Sources

* Adobe: [Digital Negative, specification and patent license](https://helpx.adobe.com/camera-raw/digital-negative.html)
* [LibRaw](https://github.com/LibRaw/LibRaw) · [dnglab and rawler](https://github.com/dnglab/dnglab) · [Lensfun](https://github.com/lensfun/lensfun) · [raw.pixls.us](https://raw.pixls.us)
* Sidecars: [darktable manual](https://docs.darktable.org/usermanual/stable/en/overview/sidecar-files/sidecar/)
