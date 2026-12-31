// Creates documents from the catalog in the running app: an empty one of a kind and size, or one from a template. The
// welcome window, File ▸ New and the assistant use the same two functions; each calls the "new" function of the studio.
//
//   await startEmpty(app, kindId, size?)     → Doc | null     size: an entry of catalog/kinds.js, or an own size
//   await startTemplate(app, entry, { format, wanted })  → Doc | null     format: "vertical" … for videos
//   lastSize(prefs, kind)                    the size a kind starts with: the one used last, else the first
import { t, locale } from "../i18n/index.js";
import { firstSize, kindById, sizesOf } from "./kinds.js";

const MAX_PIXELS = 150e6;

export function lastSize(prefs, kind) {
  const saved = prefs.kindSize?.[kind.id];
  if (kind.canvas) return saved && saved.w > 0 && saved.h > 0 && saved.unit ? saved : defaultSize(prefs, kind);
  return sizesOf(kind).find((s) => s.id === saved?.id) || firstSize(kind);
}
/** Settings ▸ Defaults for new things win over the first size of the list. */
export function defaultSize(prefs, kind) {
  const first = firstSize(kind);
  const d = prefs.newDocDefaults?.[kind.studio];
  if (!d?.width || !d?.height) return first;
  const unit = d.unit || first.unit;
  const dpi = d.dpi || first.dpi;
  const same = sizesOf(kind).find((s) => s.w === d.width && s.h === d.height && s.unit === unit && s.dpi === dpi);
  return same || { id: "", name: "", w: d.width, h: d.height, unit, dpi };
}

function remember(app, kind, size) {
  const use = app.prefs.kindUse || {};
  app.setPref("kindUse", { ...use, [kind.id]: (use[kind.id] || 0) + 1 });
  if (!size) return;
  const keep = kind.canvas ? { id: size.id || "", name: size.name || "", w: size.w, h: size.h, unit: size.unit, dpi: size.dpi, pages: size.pages, bleed: size.bleed, facing: size.facing, bg: size.bg, transparent: size.transparent } : { id: size.id };
  app.setPref("kindSize", { ...(app.prefs.kindSize || {}), [kind.id]: keep });
}

export async function startEmpty(app, kindId, size = null) {
  const kind = kindById(kindId);
  if (!kind) throw new Error(t("There is no kind “{id}”.", { id: kindId }));
  const s = size || lastSize(app.prefs, kind);
  const doc = await (kind.canvas ? canvas(app, kind, s) : OTHER[kind.id](app, s?.make || {}));
  if (doc !== null) remember(app, kind, s);
  return doc;
}

async function canvas(app, kind, s) {
  const { createDocument, toPx } = await import("../ui/dialogs.js");
  const dd = app.prefs.newDocDefaults?.[kind.studio] || {};
  const width = Math.max(1, Math.round(toPx(s.w, s.unit, s.dpi)));
  const height = Math.max(1, Math.round(toPx(s.h, s.unit, s.dpi)));
  if (width * height > MAX_PIXELS) throw new Error(t("That canvas is too large (over 150 megapixels)."));
  const doc = createDocument(app, { studio: kind.studio, name: t("Untitled"), width, height, unit: s.unit, dpi: s.dpi, pages: s.pages || 1, bleed: s.bleed || 0, facing: !!s.facing, bg: s.bg ?? dd.bg ?? "#ffffff", transparent: s.transparent ?? dd.transparent ?? false });
  show(app, doc, kind.studio);
  return doc;
}

function show(app, doc, studio) {
  app.setStudio(studio);
  app.openDoc(doc);
  requestAnimationFrame(() => app.cv?.fitPage());
}

const office = (kind) => (app, make) => import("../ui/office/open.js").then((m) => m.createOfficeDocument(app, kind, { template: "blank", ...make }));
const OTHER = {
  document: office("document"),
  sheet: office("sheet"),
  slides: office("slides"),
  board: office("board"),
  code: (app) => import("../ui/code/start.js").then((m) => m.newEmptyWebsite(app)),
  proto: (app, make) => import("../proto/host.js").then((m) => m.newProto(app, make)),
  scene: async (app, make) => {
    const [{ newScene }, { emptyScene }] = await Promise.all([import("../scene/host.js"), import("../scene/model.js")]);
    return newScene(app, { model: emptyScene({ preset: make.preset || "1080p" }) });
  },
  sound: (app) => import("../sound/index.js").then((m) => m.newSound(app, { start: "empty" })),
  world: (app, make) => import("../world/host.js").then((m) => m.newWorld(app, make)),
  vibe: async (app) => {
    const { blankAction } = await import("../commands/new-blank.js");
    blankAction({ id: "vibe" })(app);
    return undefined;
  },
};

const german = () => String(locale() || "en").startsWith("de");
/** The formats a video template can be made in: the keys of scene/model.js ▸ PRESETS. */
export const VIDEO_FORMATS = ["1080p", "vertical", "square", "portrait"];

export async function startTemplate(app, entry, { format = "1080p", wanted = () => true } = {}) {
  if (typeof entry.open === "function") return entry.open(app); // a template of an extension
  const id = entry.template;
  switch (entry.studio) {
    case "office":
      return (await import("../ui/office/open.js")).createOfficeDocument(app, entry.kind, { template: id });
    case "code":
      return (await import("../ui/code/start.js")).newWebsiteFrom(app, id);
    case "scene": {
      const [{ buildTemplate }, { sceneFromTemplate }, { PRESETS }, { newScene }] = await Promise.all([import("../scene/templates/index.js"), import("../scene/templates/use.js"), import("../scene/model.js"), import("../scene/host.js")]);
      const p = PRESETS[format] || PRESETS["1080p"];
      const comp = await buildTemplate(id, { w: p.width, h: p.height, lang: german() ? "de" : "en" });
      return wanted() ? newScene(app, { title: comp.name, model: sceneFromTemplate(comp) }) : null;
    }
    case "proto":
      return (await import("../proto/host.js")).newProtoFromTemplate(app, id);
    case "sound":
      return (await import("../sound/index.js")).newSound(app, { start: id });
    case "world":
      return (await import("../world/host.js")).newIsle(app, { wanted });
    default: {
      const { buildDesignTemplate } = await import("./design/index.js");
      const doc = await buildDesignTemplate(id, { lang: german() ? "de" : "en" });
      if (!wanted()) return null;
      doc.saved = false;
      show(app, doc, entry.studio);
      return doc;
    }
  }
}
