### Added
- Pixel: a new Export window. Say what the picture is for, for example *For the web*, *For Instagram* or *For print*, and
  press Export. The preview is the real file beside the original, with its real size. Your last choice is remembered for
  each document, your own presets stand in the sidebar, and every setting can be found by searching.
- Pixel export: sharpen for screen or paper, a largest file size in KB, never enlarge, a print resolution without changing
  the pixels, and OpenRaster files for Krita, GIMP and MyPaint.
- The assistant can export for a goal: `export_document { goal: "instagram" }`; `list_export_options` and `ofini formats`
  list the goals.

### Fixed
- Export: a JPEG with an embedded color profile held two profiles. *Convert to CMYK* for PDF now really converts in RGB
  documents. *Embed fonts* is only offered when there are fonts of your own to embed.
- Export: pages without a page color no longer turn black in formats without transparency.
