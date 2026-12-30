// The types File ▸ Open offers. Loaded when the dialog opens.
import { N_ } from "../i18n/index.js";
import { IMAGE_EXTS } from "./io.js";
import { TEXT_DOC_EXTS } from "./text-docs.js";

const MORE_IMAGE_EXTS = ["tif", "tiff", "tga", "ora", "kra", "ico", "cur"];
const VIDEO_EXTS = ["mp4", "m4v", "mov", "webm", "mkv", "ogv"];
const AUDIO_EXTS = ["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"];
const MEDIA_EXTS = [...VIDEO_EXTS, ...AUDIO_EXTS];
const PALETTE_EXTS = ["gpl", "ase", "aco"];
/** Word processor files the Office Studio opens (plus the files it explains: Google Docs shortcuts, .doc, .pages). */
const OFFICE_DOC_EXTS = ["docx", "odt", "rtf", "dotx", "ott", "fodt", "doc", "pages", "gdoc"];
/** Spreadsheets, presentations, whiteboards and their cloud shortcuts (opened by the Office Suite registry). */
const OFFICE_SUITE_EXTS = ["xlsx", "xlsm", "xltx", "ods", "ots", "csv", "tsv", "pptx", "potx", "odp", "otp", "excalidraw", "tldraw", "gsheet", "gslides"];
export const AUDIO_FILTER = { name: N_("Music and recordings"), extensions: AUDIO_EXTS };
export const OPEN_FILTERS = [
  { name: N_("All supported files"), extensions: ["ofini", "pdf", "ai", "psd", "psb", "idml", "sketch", "svg", ...IMAGE_EXTS, ...MORE_IMAGE_EXTS, ...PALETTE_EXTS, ...TEXT_DOC_EXTS, ...OFFICE_DOC_EXTS, ...OFFICE_SUITE_EXTS, ...MEDIA_EXTS, "zip"] },
  { name: N_("Word and text documents (DOCX, ODT, RTF)"), extensions: OFFICE_DOC_EXTS },
  { name: N_("Spreadsheets, presentations, whiteboards"), extensions: OFFICE_SUITE_EXTS },
  { name: N_("Text and code (Markdown, LaTeX, JSON, YAML, …)"), extensions: TEXT_DOC_EXTS },
  { name: N_("Videos"), extensions: VIDEO_EXTS },
  AUDIO_FILTER,
  { name: "OpenFini documents", extensions: ["ofini"] },
  { name: N_("Photoshop (PSD, PSB)"), extensions: ["psd", "psb"] },
  { name: "InDesign (IDML)", extensions: ["idml"] },
  { name: N_("PDF and Illustrator (PDF, AI)"), extensions: ["pdf", "ai"] },
  { name: "Sketch", extensions: ["sketch"] },
  { name: "Images", extensions: IMAGE_EXTS },
  { name: N_("TIFF, TGA, OpenRaster, Krita, ICO"), extensions: MORE_IMAGE_EXTS },
  { name: N_("Color palettes (GPL, ASE, ACO)"), extensions: PALETTE_EXTS },
  { name: "SVG graphics", extensions: ["svg"] },
];
