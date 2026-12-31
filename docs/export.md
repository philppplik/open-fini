# Export

File ▸ Export… (Ctrl/Cmd+Shift+E, also the header button) opens the Export popup of the Vector, Pixel and Layout
studios. **Pixel** has a window of its own ([below](#the-export-window-of-pixel)); Vector, Layout and documents with a website use
the common one. Its **Image & PDF** tab is generated from one declarative options schema; the **Slices**, **Website** and
**Publish** tabs are unchanged. Office documents (word processor, spreadsheet, presentation, whiteboard) have their own
export dialogs ([office-suite.md](office-suite.md)).

## Export asks first

A rule for every studio and every way in (menu, header button, shortcut, panel, context menu): **nothing is rendered or saved before
the person has seen the settings and pressed the confirming button.** The window shows the format, what is exported, its size or
quality where the format has one, and the file name. Then comes the place, and then the work with progress and *Cancel*.

* Vector, Pixel, Layout, Scene, Sound and Office have windows with settings of their own. Everything else uses `askExport` in
  `app/src/ui/export-ask.js`.
* The assistant, `ofini` and extensions call the exporters directly: they have no window, and their own rules for permission.
* Scene, Vector, Pixel and Layout ask for the place when the file is ready, not before.
* `tests/journeys/export-asks.journey.mjs` opens the export of every studio and fails when something is saved before the click. A new
  studio is added there.

## Design

| Module | Role |
| --- | --- |
| `app/src/engine/export/options.js` | Pure schema: formats, options, groups, built-in presets, `normalizeExportSettings`, `visibleOptions`, page ranges, size lists, naming, spreads, `planExport` (one job per output file) |
| `app/src/engine/export/png.js` | PNG encoder: RGB/RGBA, gray, indexed (PNG-8 with median-cut palette, optional Floyd-Steinberg dithering, 1/2/4/8-bit), Adam7, zlib level, `pHYs`, `iCCP`, `iTXt` and XMP |
| `app/src/engine/export/quantize.js` | Palette quantization for PNG-8 |
| `app/src/engine/export/ico.js` | ICO writer: PNG entries for 16 to 256 px (the *Icon sizes* option), area-averaged downscaling with premultiplied alpha, non-square images centered on a transparent square |
| `app/src/engine/export/tiff.js` | TIFF writer: RGB, RGBA, gray, CMYK; LZW, Deflate, PackBits or none; horizontal predictor; resolution, ICC, descriptive tags and XMP |
| `app/src/engine/export/jpeg-meta.js` | JPEG resolution (JFIF density) and XMP (APP1) without re-encoding |
| `app/src/engine/export/pdf-prep.js` | Spreads, effective image resolution, downsampling targets |
| `app/src/core/export-run.js` | Renders and saves the planned files (lazy); also used by File ▸ Export as … and the Vibe tools |
| `app/src/ui/export-dialog.js` | The common popup: presets, basic options, an **Advanced** section, a live summary |
| `app/src/engine/export/contract.js`, `studios/`, `choice.js` | Goals and pages of a studio as data, and what a person has chosen ([a dialog for your studio](#a-dialog-for-your-studio)) |
| `app/src/engine/export/raster-encode.js`, `sharpen.js` | Pixels to file, off the UI thread (worker job `export.encode`) |
| `app/src/ui/export/` | The common frame (`frame.js`), the preview of pictures (`picture-preview.js`) and the session of each studio (`pixel.js`) |

Rules that keep the dialog honest:

* **No dead controls.** An option is shown only for formats whose output it changes, and its `when` rule hides it when
  other settings make it irrelevant (for example *Color conversion* when a PDF/X standard already implies CMYK, *Embed
  fonts* for PDF/X, which always embeds, *Quality* for PNG, *Fonts* when no text or no added font exists). Enum choices
  carry their own rules (no *Transparent* for JPEG or CMYK TIFF, no JPEG image compression for CMYK PDF). A test reads
  the export code and fails when an option is never consumed.
* **One schema for every caller.** The dialog, presets, the File ▸ Export as … commands and the Vibe tools all go through
  `normalizeExportSettings`, which fills defaults, clamps numbers, checks enum values against the choices available for
  the document and drops unknown keys. Settings of the previous dialog and of Settings ▸ Defaults (`jpg`, quality 0..1,
  `transparent`, `bleed: true`, `marks`) are mapped.
* **Formats the browser cannot write are not offered.** WebP and AVIF are probed once by encoding a tiny canvas and
  checking the file signature (Safari, for example, returns PNG for WebP).
* Defaults reproduce the earlier fixed dialog: PNG at 1x on the page color, quality 90 %, plain PDF.

## Options

Basic options appear first; the rest is under **Advanced** (its open state is remembered). Values are per format.

| Group | Option | Formats | Effect |
| --- | --- | --- | --- |
| General | Pages: current, all, page range, selection only, each top-level layer as a file | all (selection and layers: raster, SVG) | what is exported; the range accepts `1-3, 5, 8-` |
| General | Spreads | PDF, facing-pages documents | facing pages side by side on one PDF page, paired as on the pasteboard (page 1 alone) |
| General | Padding | raster, SVG (selection, layers) | extra pixels around the selection or layer |
| Size | Scale, Width, Height, Resolution (ppi) | raster | output pixels; the effective resolution is written into PNG, JPEG and TIFF |
| Size | Never enlarge | raster | a picture that is smaller than the chosen size keeps its own |
| Size | Sharpen: for screens, matte paper, glossy paper | raster | brings back what scaling takes; paper gets more |
| Size | Print resolution | PNG, JPEG, TIFF | only the note in the file (`pHYs`, JFIF, TIFF tags); the pixels stay |
| Files | Export several sizes | raster | one file per entry: `1x, 2x, 512w, 64h, 300ppi` |
| Output | Largest file size (KB) | JPEG, WebP, AVIF | the quality goes down until the file fits; a warning when it cannot |
| Output | Quality | JPEG, WebP, AVIF, SVG (JPEG images) | lossy quality |
| Output | Background: page color, transparent, white, custom | raster | transparency only for PNG, WebP, AVIF and RGB TIFF |
| Output | Color: RGB, grayscale, indexed (PNG-8), CMYK | raster (indexed: PNG; CMYK: TIFF) | CMYK converts with the document's color settings |
| Output | Colors, Dither | PNG-8 | palette size 2-256 and error diffusion |
| Output | Embed color profile | PNG, JPEG, TIFF | the RGB working space, or the CMYK profile for CMYK TIFF (the built-in CMYK approximation has no profile) |
| Compression | Interlaced (Adam7), Compression level | PNG | progressive display; zlib level 0-9 (lossless) |
| Compression | Compression: LZW, ZIP/Deflate, PackBits, none | TIFF | lossless |
| Output | Icon sizes (default 16, 24, 32, 48, 64, 128, 256) | ICO | sizes larger than the rendered image are left out; at least one size is always written |
| Output | Include page color, Units (px, pt, mm, cm, in), Responsive | SVG | background rectangle; width/height units; omit width/height |
| Compression | Decimal places | SVG | coordinate precision |
| Images | Embedded images: PNG or JPEG | SVG | JPEG only for fully opaque images |
| Fonts and text | Fonts: reference by name, embed the fonts you added | SVG | `@font-face` with the font file as a data URL |
| Print | PDF standard: plain, PDF/X-1a:2003, PDF/X-4 | PDF | see [color-management.md](color-management.md) |
| Print | Color conversion: keep RGB, convert to CMYK | plain PDF in an RGB document | DeviceCMYK through the document's color settings |
| Print | Bleed: none, document, custom (mm) | PDF | BleedBox and MediaBox |
| Print | Crop marks, Registration marks, Color bars, Page information | PDF (page information: plain PDF only) | printer marks in the slug |
| Images | Effects resolution | PDF, SVG | resolution at which live effects, masks and adjustments are flattened |
| Images | Downsample images, Target resolution | PDF | images above 1.5 x the target are resampled to it |
| Images | Image compression: automatic, JPEG, ZIP; Image quality | PDF | automatic keeps JPEG photos and compresses the rest losslessly |
| Fonts and text | Embed fonts (subset) | plain PDF | off uses the standard PDF fonts |
| Compression | Compress text and line art | PDF | Flate on content streams |
| Viewer | Open in viewer as | PDF | `/PageLayout`: single page, continuous, two pages, two pages with cover |
| Files | File names | all | tokens `{name}` `{page}` `{pageName}` `{layer}` `{size}` `{w}` `{h}` `{date}`; parts that tell files apart are appended when names would collide |
| Metadata | Include metadata, Title, Author, Copyright, Description, Keywords | PNG, JPEG, TIFF, SVG, PDF | PNG `iTXt` + XMP, JPEG XMP, TIFF tags + XMP, SVG `<title>` `<desc>` `<metadata>`, PDF Info + XMP |

OpenRaster (`.ora`, Pixel studio) keeps pixel layers with position, opacity and blend mode; text, shapes and turned layers are only in
the merged picture. PSD keeps its earlier behavior (one Photoshop layer per top-level layer; the page color is not in the file); only the page choice applies.

Several files are saved as one ZIP archive. The summary under the options shows the number of files, the pixel size and
resolution of the first file and its name, or why the export cannot run (for example a page outside the range).

## Presets

The preset menu holds built-in presets (web PNG at 1x/2x/3x, web JPEG, app icon sizes, CMYK TIFF for print, high-quality
PDF, PDF/X-4 and PDF/X-1a press, smallest PDF, SVG for the web) and your own. **Save** stores only the values that differ
from the defaults in the `exportPresets` preference (portable with Settings ▸ Profiles); **Import** and **Export** read and
write a JSON file (`{"openfiniExportPresets": 1, "presets": [{ "name", "settings" }]}`); imported settings are normalized,
so unknown keys are dropped. The last settings used in each studio are remembered (`exportLast`); without them the dialog
starts from Settings ▸ Defaults ▸ Export, and Layout documents start with PDF.

## The export window of Pixel

Sidebar: goals, own presets, settings. Middle: the preview. Right: the fields of the open entry. Below: number and size of the files,
their name, *Send by email* and *Export*.

* **Goals** fill in every setting at once and show at most five fields. A change on top is marked and can be taken back.
* **The preview is the file.** It is written by the code of the export, opened again and shown; the export then saves exactly those
  bytes. The compare line shows the original at the left. Above 40 megapixels a version of 4 megapixels comes first; its size is
  estimated from nine pieces in full size and says "about". *Make the real file* makes the whole one, *Stop* ends it.
* **Remembered**: per document in `exportDocs` (the last 50), per studio in `exportLast` (older versions still read it, and their
  entries are still read). Presets stay in `exportPresets`.
* Several files are paged through; up to 24 files are all made, so that their size is measured.

`tests/journeys/export-options.journey.mjs` changes **every option for every format that offers it**, writes the file, opens it with a
reader that is not our encoder's counterpart (the browser, pdf.js, the import's TIFF reader, small readers for PSD and ORA in the
test) and fails when nothing changed, the change is wrong, or the option is offered where it does nothing. An option without a proof
fails too.
`EXPORT_FILES=<folder>` keeps one or more files of each format, to open them with other programs.

### Limits behind the goals

Looked up on 2026-12-30. The window shows the date and the link, and says so when it is more than a year old.

| Goal | What the platform says | Source |
| --- | --- | --- |
| For Instagram | Pictures are kept at up to 1080 px width. Which shapes stay whole is stated differently on official pages (tallest 3:4 on one, 4:5 on two others); the window warns outside 4:5 to 1.91:1, which all of them accept. | [Help Center](https://help.instagram.com/1631821640426723), [Help Center](https://help.instagram.com/125114757641244), [Instagram Platform](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| App icon, Windows | at least 16, 24, 32, 48 and 256 px | [Microsoft](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction) |
| App icon, stores | Google Play 512 x 512 px, 32-bit PNG, at most 1024 KB; Apple 1024 x 1024 px | [Google](https://support.google.com/googleplay/android-developer/answer/9866151), [Apple](https://developer.apple.com/design/human-interface-guidelines/app-icons) |
| For email | Gmail takes 25 MB for a whole message. 1 MB per picture is our own choice, so that several fit. | [Google](https://support.google.com/mail/answer/6584) |

The Instagram, Google Play and Apple pages were read as excerpts in a search engine, not in full.

## A dialog for your studio

The frame knows no studio. A studio registers **data** (goals and pages) and a **session** (facts, checks, preview, work).

1. `app/src/engine/export/studios/<studio>.js`: the data, pure and without DOM. `defineExport` checks it and says what is wrong.

   ```js
   import { defineExport } from "../contract.js";
   const N_ = (s) => s; // marks text for the translation

   export const SOUND = defineExport({
     studio: "sound",
     goals: [{                          // at most 4 without `more: true`
       id: "podcast", label: N_("For a podcast"), icon: "mic", hint: N_("One sentence in everyday words."),
       words: "spotify episode",        // more words for the search
       settings: (env, format) => ({ bitrate: 128 }),   // only what differs from the defaults
       formats: ["mp3", "m4a"],         // the best first; what cannot be written here is left out
       show: ["format", "bitrate"],     // at most 5 fields
       only: { bitrate: ["mp3"] },      // optional: a field for some formats
       checked: "2026-12-30", source: ["https://..."],  // when limits of a platform stand behind it
     }],
     pages: [{                          // at most 9; every option stands on exactly one page
       id: "format", label: N_("Format and quality"), icon: "file-music", hint: N_("..."),
       groups: [{ title: N_("Compression"), options: ["format", "bitrate"] }],
       custom: "chapters",              // optional: a part that the session draws
     }],
     words: { bitrate: "kbps" },        // other names of an option
   });
   ```

2. `app/src/ui/export/<studio>.js`: the session.

   ```js
   export async function createSession(app, { onState }) {
     return {
       doc, env,                        // the document (its id remembers the choice) and facts for the option rules
       file: "Title in the sidebar", name: "file name without extension",
       schema,                          // { options, normalize, visible, formats, choices, changed }, see SCHEMA in choice.js
       preview: {
         el,                            // any element: a picture, a player, pages
         update({ st, fileName, tiles }, now) {},   // make the real file; stop what is under way
         makeReal() {},                 // optional: the whole file after a smaller version
         dispose() {},                  // give memory back, end workers
       },
       check: (st, { goal, state, fileName }) => [{ id, level: "stop", text, page, key, fix: { label, settings } }],
       fact: (key, st, fileName) => "", // a line below a field, for example the resulting size
       labelOf: (def, value) => null,   // optional: another word for a choice
       custom: { chapters: ({ close }) => ({ el, dispose() {} }) },
       ext: (st) => "mp3", formatName: (st) => "MP3",
       run: (st, fileName) => {},       // saves the bytes of the preview when they are there
       email: (st, fileName) => {},     // optional
       dispose() {},
     };
   }
   // onState({ phase: "busy" | "done" | "error" | "stopped", error, files, bytes, about, name, warnings, small, width, height, tiles })
   ```

3. Register both: one line in `engine/export/studios/index.js`, one in `SESSIONS` of `ui/export/index.js`. The window, the
   assistant's tools and `ofini formats` then know the goals.
4. Kinds of files that are made from pages (Vector, Layout) can use `createPicturePreview` and the schema in `options.js` as they are.
   Sound and video bring a schema with the same six functions.
5. Prove every option as in `tests/journeys/export-options.journey.mjs`, add the studio to `export-asks.journey.mjs`, translate, and
   look at 1280, 1024, 720 and 390 px in light and dark.

Rules of the frame: goals first, then own presets, then settings; the title stands only at the top of the sidebar; an option without an
effect is not shown; the size is measured or says "about"; closing the window ends all work.

## Vibe tools

* `list_export_options` (read only): formats this browser writes, the options that apply to a format and given settings
  (type, values or range, current value, hint), the goals of the studio, the presets and the planned files.
* `export_document`: exports with a `goal` (`{ goal: "instagram" }`, Pixel) or a preset, a format and/or settings on top (the same
  keys); a goal gives the same file as in the window; asks for approval and opens the save
  dialog. Office documents use `office_export`.

## Limits

* Text is never converted to outlines (no glyph outline extraction yet); SVG can embed only fonts added to OpenFini, and
  system fonts stay referenced by name.
* WebP and AVIF have no metadata, no profile and no lossless switch: the browser's canvas encoder does not expose them.
  AVIF is offered only where the browser can encode it.
* Progressive JPEG, chroma subsampling and 16-bit output are not available (canvas encoder, 8-bit pipeline).
* Page information uses Helvetica without embedding it, so it is not offered for PDF/X.
* PDF JPEG image compression applies to opaque images in RGB output; CMYK output compresses images losslessly.
* PDF/X conformance is checked by OpenFini's preflight, not by a certified validator.
