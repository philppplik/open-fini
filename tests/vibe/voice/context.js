// The app as the voice commands see it, for tests: every real command of the command modules (none switched off, the
// hardest case), the real studios, panels and menus, and a small flyer with six things on it.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const noop = new Proxy(function () {}, { get: (_t, k) => (k === "then" || k === Symbol.iterator ? undefined : noop), apply: () => noop });
globalThis.window ??= noop;
export const GERMAN = JSON.parse(readFileSync(join(root, "app/src/i18n/locales/de.json"), "utf8"));
const names = (s) => [...new Set([GERMAN[s] || s, s])];

const all = new Map();
for (const file of readdirSync(join(root, "app/src/commands")).filter((f) => f.endsWith(".js") && f !== "index.js")) {
  const mod = await import(pathToFileURL(join(root, "app/src/commands", file)).href);
  const base = { commands: new Map(), prefs: {}, platform: {}, registerCommand: (id, def) => typeof def.label === "string" && all.set(id, { id, ...def }) };
  const app = new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) });
  for (const [name, fn] of Object.entries(mod)) if (/^register\w*Commands$/.test(name)) fn(app);
}
const KIND = { document: /^office\./, sheet: /^sheet\./, slides: /^slides\./, board: /^board\./ };
const CANVAS = /^(shape|select|pixel|layer|doc|text|layout|chart|adjust|filter|arrange|align|distribute|bool)\.|^edit\.(cut|copy|paste\w*|duplicate|delete|selectAll|deselect)$|^view\.(zoom\w+|fit\w*|rulers|grid\w*|guides|snap\w*|angledGuide|clip\w+|compare\w*)$|^file\.(place|pasteSystem|docSetup|insertPdf|extractPages|(import|export)Palette[\w.]*|export(PNG|JPG|WEBP|SVG|PDF))$/;

const STUDIO_NAMES = { vector: "Vector", pixel: "Pixel", layout: "Layout", code: "Code", vibe: "Vibe", office: "Office", scene: "Scene", proto: "Proto", world: "World" };
const PANELS = { layers: "Layers", appearance: "Appearance", transform: "Transform", color: "Color", history: "History", navigator: "Navigator", type: "Type", pages: "Pages", styles: "Styles", comments: "Comments", assets: "Assets" };

/** `where`: a studio, or an Office app ("document", "sheet", "slides"). */
export function context(lang, where = "vector", more = {}) {
  const studio = KIND[where] ? "office" : where;
  const page = ["vector", "pixel", "layout"].includes(where);
  const commands = [...all.values()]
    .filter((c) => (c.studios ? c.studios.includes(studio) : page || !CANVAS.test(c.id)) && (studio !== "office" || !/^(office|sheet|slides|board)\./.test(c.id) || KIND[where].test(c.id)))
    .map((c) => ({ id: c.id, names: names(c.label), toggle: !!c.checked, own: !!c.studios }));
  const de = lang === "de";
  return {
    lang, studio, commands,
    studios: Object.entries(STUDIO_NAMES).map(([id, n]) => ({ id, names: [`${n} Studio`, n] })),
    panels: page ? Object.entries(PANELS).map(([id, n]) => ({ id, names: names(n) })) : [],
    menus: ["File", "Edit", "View", "Studio", "Help"].map((id) => ({ id, names: names(id) })),
    docs: [{ id: "flyer", name: "Flyer" }, { id: "prices", name: de ? "Preisliste" : "Price list" }, { id: "web", name: de ? "Sommerseite" : "Summer page" }],
    objects: page ? [
      { id: "headline", name: de ? "Sommerfest" : "Summer Festival", type: "text", size: 96, x: 40, y: 40, w: 500, h: 100 },
      { id: "subtitle", name: de ? "Musik im Park" : "Music in the park", type: "text", size: 32, x: 40, y: 160, w: 300, h: 40 },
      { id: "button", name: "Button", type: "rect", x: 40, y: 480, w: 160, h: 50 },
      { id: "photo", name: de ? "Foto" : "Photo", type: "image", x: 40, y: 220, w: 300, h: 220 },
      { id: "logo", name: "Logo", type: "image", x: 640, y: 30, w: 100, h: 100 },
      { id: "sun", name: de ? "Sonne" : "Sun", type: "ellipse", x: 600, y: 200, w: 120, h: 120 },
    ] : null,
    selection: page ? ["button"] : [], pages: page ? { n: 2, count: 4 } : null, ...more,
  };
}

/** A result in the short form of the command lists. */
export function short(r) {
  if (r.type !== "run") return r.type;
  return r.steps.map((s) => ({
    studio: () => `studio:${s.id}`, panel: () => `panel${s.open ? "" : ".close"}:${s.id}`, doc: () => `doc:${s.id}`, tab: () => `doc.${s.to}`, menu: () => `menu:${s.id}`,
    command: () => `cmd:${s.id}`, page: () => (typeof s.to === "number" ? `page:${s.to}` : `page.${s.to}`), undo: () => (s.that ? "undo.last" : "undo"),
    object: () => `obj.${s.op === "paint" ? "color" : s.op}:${s.ids.join(",") === "button" && s.self ? "selection" : s.ids.join(",")}`, micOff: () => "mic.off", fix: () => (s.other ? "fix.other" : `fix:${s.text}`),
  }[s.do]?.() || s.do)).join("+");
}
