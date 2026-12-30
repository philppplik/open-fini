// Goals and pages of the Pixel studio's export dialog (contract.js). Pure data; the preview, the checks and the work are in
// ui/export/pixel.js. Limits of platforms: docs/export.md, "Limits behind the goals".
//
// Animated pictures: the goal "animated" comes after "print", the page "animation" after "size". They are added together
// with the engine that writes them; until then nothing here points to them.
import { defineExport } from "../contract.js";

const N_ = (s) => s; // marks text for the i18n extractor (engine code does not import the i18n runtime)

/** Photographs say 72 pixels per inch, which would print a meter wide: a print resolution unless the document has one. */
const printDensity = (env) => ((env.dpi || 96) >= 200 ? 0 : 300);

export const PIXEL = defineExport({
  studio: "pixel",
  goals: [
    {
      id: "web", label: N_("For the web"), icon: "globe", hint: N_("Small and sharp, opens in every browser."), words: "website blog shop homepage internet webp",
      settings: (env, format) => ({ quality: format === "avif" ? 65 : 82, sizeMode: "width", width: 1600, keepSmall: true, metadata: false }),
      formats: ["webp", "avif", "jpeg"], show: ["format", "quality", "width", "background"],
    },
    {
      id: "instagram", label: N_("For Instagram"), icon: "phone", hint: N_("A JPEG in the width that Instagram keeps."), words: "social post story facebook insta square",
      settings: { quality: 90, sizeMode: "width", width: 1080, keepSmall: true, metadata: false },
      formats: ["jpeg", "png"], show: ["format", "quality", "width", "sharpen"],
      checked: "2026-12-30", source: ["https://help.instagram.com/1631821640426723"],
    },
    {
      id: "print", label: N_("For print"), icon: "printer", hint: N_("Every pixel, without loss, with a print resolution."), words: "photo lab poster paper cmyk press tiff pdf 300 dpi",
      settings: (env) => ({ quality: 95, density: printDensity(env), embedProfile: true }),
      formats: ["tiff", "pdf", "jpeg"], show: ["format", "quality", "colorMode", "pdfColor", "density"],
    },
    {
      id: "icon", more: true, label: N_("App icon"), icon: "grid-3x3-gap", hint: N_("One icon file for Windows and websites, or a picture for each size."), words: "favicon ico launcher android ios play store apple 512 1024",
      settings: (env, format) => ({ background: "transparent", metadata: false, ...(format === "png" ? { sizes: "16w, 32w, 48w, 64w, 128w, 256w, 512w, 1024w", naming: "{name}-{w}" } : {}) }),
      formats: ["ico", "png"], show: ["format", "sizes", "icoSizes", "background"], only: { sizes: ["png"] },
      checked: "2026-12-30", source: ["https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction", "https://support.google.com/googleplay/android-developer/answer/9866151", "https://developer.apple.com/design/human-interface-guidelines/app-icons"],
    },
    {
      id: "email", more: true, label: N_("For email"), icon: "envelope", hint: N_("Opens everywhere and does not fill a mailbox."), words: "mail send attachment small gmail outlook",
      settings: { quality: 82, sizeMode: "width", width: 1600, keepSmall: true, maxKB: 1000, metadata: false },
      formats: ["jpeg", "png"], show: ["format", "quality", "maxKB", "width"],
      checked: "2026-12-30", source: ["https://support.google.com/mail/answer/6584"],
    },
    {
      id: "edit", more: true, label: N_("Edit elsewhere"), icon: "pencil", hint: N_("Keeps the layers for another picture editor."), words: "photoshop psd gimp krita layers openraster ora",
      settings: {},
      formats: ["psd", "ora", "tiff"], show: ["format", "scope", "colorMode"],
    },
    {
      id: "best", more: true, label: N_("Best quality"), icon: "star", hint: N_("Full size and no loss, for keeping."), words: "archive original lossless png master",
      settings: { embedProfile: true, pngLevel: 9 },
      formats: ["png", "tiff"], show: ["format", "background", "embedProfile"],
    },
  ],
  pages: [
    {
      id: "format", label: N_("Format and quality"), icon: "file-earmark-image", hint: N_("What kind of file it is, and how small it gets."),
      groups: [
        { options: ["format", "quality", "maxKB"] },
        { title: N_("Compression"), options: ["pngLevel", "interlace", "tiffCompression", "compress"] },
        { title: N_("Icon"), options: ["icoSizes"] },
      ],
    },
    {
      id: "size", label: N_("Size and sharpness"), icon: "aspect-ratio", hint: N_("How many pixels the file has."),
      groups: [{ options: ["sizeMode", "scale", "width", "height", "ppi", "keepSmall", "sizes"] }, { title: N_("Sharpness"), options: ["sharpen"] }],
    },
    {
      id: "color", label: N_("Color"), icon: "palette", hint: N_("Background, color space and palette."),
      groups: [{ options: ["background", "bgColor", "svgBackground", "colorMode", "colors", "dither", "pdfColor"] }, { title: N_("Color profile"), options: ["embedProfile"] }],
    },
    {
      id: "layers", label: N_("Layers and slices"), icon: "layers", hint: N_("Export pages, layers or marked areas as files of their own."), words: "slice region area selection",
      groups: [{ options: ["scope", "range", "spreads", "padding"] }], custom: "slices",
    },
    {
      id: "print", label: N_("Print"), icon: "crop", hint: N_("Size on paper, bleed and marks."),
      groups: [{ options: ["density", "standard"] }, { title: N_("Bleed and marks"), options: ["bleed", "bleedMm", "cropMarks", "registrationMarks", "colorBars", "pageInfo"] }],
    },
    {
      id: "vector", label: N_("PDF and SVG"), icon: "filetype-pdf", hint: N_("How text, shapes and pictures are written into the file."),
      groups: [
        { title: N_("Pictures inside"), options: ["rasterDpi", "svgImages", "imageCompression", "imageQuality", "downsample", "downsamplePpi"] },
        { title: N_("Fonts and text"), options: ["embedFonts", "svgFonts"] },
        { title: N_("Drawing"), options: ["svgResponsive", "svgUnit", "svgPrecision", "pageLayout"] },
      ],
    },
    {
      id: "info", label: N_("File and info"), icon: "info-circle", hint: N_("The name of the file, and what is written into it about you and the picture."), words: "title author copyright exif metadata rights",
      groups: [{ options: ["naming"] }, { title: N_("Metadata"), options: ["metadata", "metaTitle", "metaAuthor", "metaCopyright", "metaDescription", "metaKeywords"] }], custom: "name",
    },
  ],
  /** Other names people type into the search. */
  words: {
    ppi: "dpi resolution print", density: "dpi ppi resolution print size", sizes: "retina 2x srcset", scale: "percent bigger smaller resize", width: "resize pixels", height: "resize pixels", quality: "compression small", maxKB: "limit kb mb under target size",
    background: "transparent alpha", colorMode: "black and white gray cmyk png-8 palette", embedProfile: "icc srgb p3 adobe rgb", naming: "file name template", metadata: "exif xmp iptc", scope: "all pages selection each layer", interlace: "progressive", standard: "pdf/x x-4 x-1a",
    bleed: "trim cut", downsample: "resolution smaller", rasterDpi: "dpi effects", keepSmall: "upscale enlarge",
  },
});
