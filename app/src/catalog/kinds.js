// What can be started empty, and the sizes for it: the New page of the welcome window, File ▸ New and the search read
// this list. Pure data (no DOM); catalog/start.js creates the documents.
//
//   KINDS          [{ id, label, short, studio, icon, labs?, canvas?, groups: [{ label, sizes }] }]
//   A size: { id, name, w, h, unit, dpi } for a canvas; { id, name, w?, h?, unit?, make } for the others, where `make` is
//   what the studio's own "new" function gets.
import { N_ } from "../i18n/index.js";

const px = (id, name, w, h, dpi = 72) => ({ id, name, w, h, unit: "px", dpi });
const mm = (id, name, w, h) => ({ id, name, w, h, unit: "mm", dpi: 300 });
const inch = (id, name, w, h) => ({ id, name, w, h, unit: "in", dpi: 300 });

const SCREEN = [px("fullhd", N_("Full HD"), 1920, 1080, 96), px("hd", N_("HD"), 1280, 720, 96), px("desktop", N_("Desktop"), 1440, 900, 96), px("mobile", N_("Mobile"), 390, 844, 96), px("tablet", N_("Tablet"), 1024, 768, 96), px("uhd", N_("4K UHD"), 3840, 2160, 96)];
const SOCIAL = [px("square", N_("Square Post"), 1080, 1080), px("story", N_("Story / Reel"), 1080, 1920), px("thumbnail", N_("Video Thumbnail"), 1280, 720), px("opengraph", N_("Open Graph"), 1200, 630), px("header", N_("Header 3:1"), 1500, 500), px("banner", N_("Banner"), 1584, 396)];
const ICONS = [px("icon1024", N_("App Icon"), 1024, 1024), px("icon512", N_("Icon 512"), 512, 512), px("icon256", N_("Icon 256"), 256, 256), px("icon64", N_("Icon 64"), 64, 64)];
const PAPER = [mm("a4", N_("A4"), 210, 297), mm("a5", N_("A5"), 148, 210), mm("a3", N_("A3"), 297, 420), inch("letter", N_("US Letter"), 8.5, 11), inch("legal", N_("US Legal"), 8.5, 14), inch("tabloid", N_("Tabloid"), 11, 17)];
const CARDS = [mm("card-eu", N_("Business card 85 × 55"), 85, 55), mm("dl", N_("DL flyer"), 99, 210), mm("postcard-a6", N_("Postcard A6"), 148, 105), inch("card-us", N_("Business Card"), 3.5, 2), inch("postcard-us", N_("Postcard"), 6, 4)];
const PRINTS = [mm("photo10", N_("10 × 15 cm"), 150, 100), mm("photo13", N_("13 × 18 cm"), 180, 130), inch("photo46", N_("4 × 6 in"), 6, 4), inch("photo57", N_("5 × 7 in"), 7, 5), inch("photo810", N_("8 × 10 in"), 10, 8)];
const make = (id, name, args, w, h, unit) => ({ id, name, make: args, ...(w ? { w, h, unit } : {}) });
const EMPTY = [{ label: N_("Empty"), sizes: [make("empty", N_("Empty"), {})] }];

export const KINDS = Object.freeze([
  { id: "drawing", label: N_("Drawing"), short: N_("Drawing"), studio: "vector", icon: "of:vector", canvas: true, groups: [{ label: N_("Screen"), sizes: SCREEN }, { label: N_("Social media"), sizes: SOCIAL }, { label: N_("Paper"), sizes: PAPER }, { label: N_("Icons"), sizes: ICONS }], words: "vektor logo illustration zeichnung grafik vector" },
  { id: "photo", label: N_("Photo or painting"), short: N_("Photo"), studio: "pixel", icon: "of:pixel", canvas: true, groups: [{ label: N_("Camera"), sizes: [px("mp12", N_("12 MP"), 4000, 3000), px("mp24", N_("24 MP"), 6000, 4000)] }, { label: N_("Prints"), sizes: PRINTS }, { label: N_("Social media"), sizes: SOCIAL }], words: "pixel foto bild malen gemälde collage picture image" },
  { id: "page", label: N_("Page for print"), short: N_("Page"), studio: "layout", icon: "of:layout", canvas: true, groups: [{ label: N_("Paper"), sizes: PAPER }, { label: N_("Cards"), sizes: CARDS }], words: "layout seite druck broschüre heft magazin buch print brochure" },
  { id: "document", label: N_("Document"), short: N_("Document"), studio: "office", icon: "file-earmark-text", groups: [{ label: N_("Paper"), sizes: [make("a4", N_("A4"), { size: "A4" }, 210, 297, "mm"), make("a5", N_("A5"), { size: "A5" }, 148, 210, "mm"), make("a3", N_("A3"), { size: "A3" }, 297, 420, "mm"), make("letter", N_("US Letter"), { size: "Letter" }, 8.5, 11, "in"), make("legal", N_("US Legal"), { size: "Legal" }, 8.5, 14, "in")] }], words: "office word text dokument schreiben brief write" },
  { id: "sheet", label: N_("Spreadsheet"), short: N_("Spreadsheet"), studio: "office", icon: "table", groups: EMPTY, words: "office excel tabelle rechnen calc" },
  { id: "slides", label: N_("Slides"), short: N_("Slides"), studio: "office", icon: "easel", groups: [{ label: N_("Format"), sizes: [make("wide", N_("Wide 16:9"), { ratio: "16:9" }, 16, 9, ""), make("classic", N_("Classic 4:3"), { ratio: "4:3" }, 4, 3, "")] }], words: "office powerpoint präsentation folien vortrag presentation deck" },
  { id: "board", label: N_("Whiteboard"), short: N_("Whiteboard"), studio: "office", icon: "easel2", groups: EMPTY, words: "office tafel skizze notizzettel sketch" },
  { id: "code", label: N_("Website"), short: N_("Website"), studio: "code", icon: "of:code", groups: EMPTY, words: "code webseite html css homepage web page" },
  { id: "proto", label: N_("App design"), short: N_("App design"), studio: "proto", icon: "window-stack", labs: "labsProto", groups: [{ label: N_("Screen"), sizes: [make("desktop", N_("Desktop"), { starter: "desktop" }, 1440, 1024, "px"), make("laptop", N_("Laptop"), { starter: "laptop" }, 1280, 832, "px"), make("tablet", N_("Tablet"), { starter: "tablet" }, 834, 1194, "px"), make("phone", N_("Phone"), { starter: "phone" }, 390, 844, "px"), make("watch", N_("Watch"), { starter: "watch" }, 198, 242, "px"), make("empty", N_("Empty page"), { starter: "blank" })] }], words: "proto app oberfläche entwurf handy prototype interface ui" },
  { id: "scene", label: N_("Video"), short: N_("Video"), studio: "scene", icon: "of:scene", groups: [{ label: N_("Format"), sizes: [make("1080p", N_("Wide 16:9"), { preset: "1080p" }, 1920, 1080, "px"), make("vertical", N_("Vertical 9:16"), { preset: "vertical" }, 1080, 1920, "px"), make("square", N_("Square 1:1"), { preset: "square" }, 1080, 1080, "px"), make("portrait", N_("Portrait 4:5"), { preset: "portrait" }, 1080, 1350, "px"), make("4k", N_("4K UHD"), { preset: "4k" }, 3840, 2160, "px")] }], words: "scene film animation schnitt clip reel movie" },
  { id: "sound", label: N_("Beat or song"), short: N_("Sound"), studio: "sound", icon: "music-note-beamed", labs: "labsSound", groups: EMPTY, words: "sound musik lied ton audio music" },
  { id: "world", label: N_("3D scene"), short: N_("3D scene"), studio: "world", icon: "box", labs: "labsWorld", groups: [{ label: N_("Start with"), sizes: [make("studio", N_("Studio scene"), { starter: "studio" }), make("empty", N_("Empty scene"), { starter: "empty" })] }], words: "world 3d raum modell model" },
  { id: "vibe", label: N_("Let Vibe build it"), short: N_("Vibe"), studio: "vibe", icon: "of:vibe", ai: true, groups: [], words: "ki ai assistent chat assistant" },
]);

/** The kinds this person can use now: Labs studios and the assistant only while they are switched on. */
export const usableKinds = (prefs = {}) => KINDS.filter((k) => (!k.labs || prefs[k.labs]) && (!k.ai || prefs.aiEnabled));
export const kindById = (id) => KINDS.find((k) => k.id === id) || null;
/** The kind a studio starts with ("New" while it is open). */
export const kindOfStudio = (studio) => KINDS.find((k) => k.studio === studio) || null;
export const sizesOf = (kind) => kind.groups.flatMap((g) => g.sizes);

/** Countries that use Letter paper and inches first. */
const INCH = new Set(["US", "CA", "MX", "PH", "CO", "CL", "VE", "GT", "CR", "PA", "DO", "SV", "NI", "HN", "PR"]);
export function usesInches(languages = globalThis.navigator?.languages || []) {
  const region = /[-_]([A-Z]{2})\b/.exec(languages.find((l) => /[-_][A-Z]{2}\b/.test(l)) || "")?.[1];
  return INCH.has(region || "");
}
/** The groups of a kind with the sizes of the person's region first. */
export function orderedGroups(kind, inches = usesInches()) {
  const rank = (s) => (s.unit === "in") !== inches && (s.unit === "in" || s.unit === "mm") ? 1 : 0;
  return kind.groups.map((g) => ({ ...g, sizes: [...g.sizes].map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([s]) => s) }));
}
export const firstSize = (kind, inches) => orderedGroups(kind, inches)[0]?.sizes[0] || null;
/** Order on Home: what is used most first; the order of the list decides between equals. */
export const byUse = (kinds, use = {}) => kinds.map((k, i) => [k, Number(use[k.id]) || 0, i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([k]) => k);
/** The seven kinds of Home before anybody has used anything. */
export const HOME_ORDER = ["drawing", "photo", "page", "document", "code", "scene", "slides"];
export function homeKinds(prefs = {}, n = 7) {
  const list = usableKinds(prefs).filter((k) => k.id !== "vibe");
  const rank = (k) => (HOME_ORDER.includes(k.id) ? HOME_ORDER.indexOf(k.id) : HOME_ORDER.length + list.indexOf(k));
  return byUse(list.sort((a, b) => rank(a) - rank(b)), prefs.kindUse).slice(0, n);
}
