// Files of other applications that OpenFini cannot read directly, with exact steps to export them to an open
// interchange format instead. OpenFini only reads formats that have a public specification (PSD, IDML, PDF, SVG, PNG,
// JPEG, WebP, ...) and, as a best effort, Sketch; proprietary containers are never reverse engineered (see
// docs/clean-room.md).

import { N_ } from "../i18n/index.js";
const PROPRIETARY = {
  title: N_("This file format cannot be opened"),
};

const AFFINITY = {
  title: N_("Affinity files cannot be opened directly"),
  message: N_("Affinity's native formats (.af, .afdesign, .afphoto, .afpub) are proprietary: neither Serif nor Canva publishes a specification or an SDK, so OpenFini does not read them (it never reverse engineers vendor formats). Export a copy from Affinity in an open format and open that file instead. docs/file-format-research.md lists the details and the fidelity of each route:"),
  steps: [
    N_("In Affinity choose File ▸ Export… (the same command exists in Affinity Photo, Designer and Publisher, and in the newer single Affinity app)."),
    N_("Pages and text: choose PDF. OpenFini opens it in the Layout studio with editable text, shapes and images."),
    N_("Layered pixel work: choose PSD (layers, masks, opacity and blend modes are kept; live filters and adjustment layers are not). Vector artwork: choose SVG (shapes and text as curves, no live effects)."),
    N_("If you only need the pixels, export TIFF or PNG."),
  ],
  preview: true,
};

const INFO = [
  { ext: /\.(af|afdesign|afphoto|afpub|aftemplate|afpackage|afbrushes|afbook)$/i, ...AFFINITY },
  {
    ext: /\.indd$/i,
    title: N_("InDesign documents cannot be opened directly"),
    message: N_("The native .indd format is proprietary and has no public specification. Export a copy from InDesign and open that file instead:"),
    steps: [
      N_("Layout and text: File ▸ Save a Copy As… ▸ choose InDesign Markup (IDML). OpenFini reads pages, shapes, text frames and colors."),
      N_("Exact appearance: File ▸ Export… ▸ Adobe PDF (Print) and open the PDF; text stays editable, images and vector shapes are kept."),
      N_("Open the exported file here."),
    ],
  },
  {
    ext: /\.indt$/i,
    title: N_("InDesign templates cannot be opened directly"),
    message: N_("Open the template in InDesign, save a copy as IDML (File ▸ Save a Copy As…) or export a PDF, then open that file here."),
    steps: [],
  },
  {
    ext: /\.ai$/i,
    title: N_("This Illustrator file has no PDF content"),
    message: N_("OpenFini opens Illustrator files that were saved with \"Create PDF Compatible File\" (the default since Illustrator CS). This file has no such content (it is very old or PostScript-only). In Illustrator open it and use:"),
    steps: [N_("File ▸ Save As… ▸ Adobe PDF, or File ▸ Export ▸ Export As… ▸ SVG."), N_("Open the exported file here.")],
  },
  {
    ext: /\.eps$/i,
    title: N_("This EPS file cannot be rendered"),
    message: N_("OpenFini does not run PostScript. It opens EPS files that contain a PDF and shows the preview image of EPS files with a binary TIFF preview header; this file has neither. Export the artwork from the source application as PDF, SVG or PNG and open that file instead."),
    steps: [],
  },
  {
    ext: /\.fig$/i,
    title: N_("Figma files cannot be opened directly"),
    message: N_("The .fig format is proprietary. Export your frames from Figma and open the result here, or import the file into the Proto Studio (Labs preview, read only, best effort):"),
    steps: [N_("In Figma select the frames and choose File ▸ Export frames to PDF, or use the Export panel to get SVG or PNG."), N_("Open the PDF, SVG or PNG here (PDF keeps text editable)."), N_("Or turn on Settings ▸ Labs ▸ Proto Studio and Figma File Import, open a Proto design and choose File ▸ Import into Proto. OpenFini never saves .fig files.")],
  },
  {
    ext: /\.xd$/i,
    title: N_("Adobe XD files cannot be opened directly"),
    message: N_("The .xd format is proprietary. Export your artboards from Adobe XD and open the result here:"),
    steps: [N_("In XD choose File ▸ Export ▸ Batch… and pick SVG or PDF."), N_("Open the exported files here.")],
  },
  {
    ext: /\.(cdr|pxd|xcf)$/i,
    title: N_("This file format is not supported"),
    message: N_("OpenFini reads OpenFini documents (.ofini), PDF, Illustrator files saved with PDF content, Photoshop PSD / PSB, InDesign IDML, Sketch, OpenRaster, Krita (flattened), SVG, TIFF, PNG, JPEG, WebP, GIF, BMP, ICO and AVIF. GIMP's .xcf is documented but not read yet: in GIMP use File ▸ Export As… ▸ OpenRaster (.ora, keeps layers) or PSD. For other applications export PDF, SVG, PSD or PNG."),
    steps: [],
  },
];

/** @returns {{title: string, message: string, steps: string[], preview: boolean} | null} */
export function foreignFormatInfo(name = "") {
  for (const i of INFO) if (i.ext.test(name)) return { title: i.title, message: i.message, steps: i.steps || [], preview: !!i.preview };
  return null;
}

export { PROPRIETARY };
