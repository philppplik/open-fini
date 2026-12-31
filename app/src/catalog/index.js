// The template catalog: every template of every studio in one form (docs/templates.md, catalog/format.js). The studios'
// own lists are the source, so a template added to a studio appears here by itself. No DOM: the welcome window, the
// assistant, MCP and the command line tool all use it. Loaded on demand, never at the start of the app.
//
//   await allTemplates()                     → entry[]   everything that ships, also what a Labs switch hides
//   await listTemplates({ prefs, extra })    → entry[]   what this person can use now; `extra`: entries of extensions
//   findTemplate(list, id)                   → entry | null   by catalog id, or by the id inside its studio when it is unique
//   purposesOf(list)                         → [{ id, label, count }]
//   filterTemplates(list, { purpose, studio, kind })
//   nameOf(entry), aboutOf(entry), kindOf(entry)         in the language of the app
import { locale, t } from "../i18n/index.js";
import { DESIGN_TEMPLATES } from "./design/index.js";
import { KIND_LABELS, PURPOSES } from "./format.js";

/** What a design template of each studio makes: the first part of its catalog id. */
export const DESIGN_KIND = Object.freeze({ vector: "drawing", pixel: "photo", layout: "page" });

const entry = (kind, studio, x, more = {}) => ({ id: `${kind}-${x.id}`, studio, kind, template: x.id, name: x.label || x.name, about: x.description || x.about, for: x.for || [], words: x.words || "", ...more });

let cache = null;
export function allTemplates() {
  return (cache ||= collect().catch((err) => {
    cache = null; // a part that failed to load may be asked for again
    throw err;
  }));
}

async function collect() {
  const [office, web, starters, scene, proto, sound, world] = await Promise.all([
    import("../office/index.js"),
    import("../engine/web/templates.js"),
    import("../engine/web/starters.js"),
    import("../scene/templates/index.js"),
    import("../proto/templates/index.js"),
    import("../sound/start/templates.js"),
    import("../world/templates/index.js"),
  ]);
  const out = DESIGN_TEMPLATES.map((x) => entry(DESIGN_KIND[x.studio], x.studio, x, x.size ? { size: x.size } : {}));
  for (const m of office.officeApps()) for (const x of m.templates) if (x.id !== "blank") out.push(entry(m.kind, "office", x, x.labs ? { labs: x.labs } : {}));
  // a library from the web: named in `libs`; the generated Markdown sites have an empty list and need nothing
  for (const x of [...web.TEMPLATES, ...starters.STARTERS]) if (x.id !== "blank") out.push(entry("code", "code", x, { accent: x.accent, ...(x.libs?.length ? { online: true, libs: x.libs } : {}) }));
  for (const x of scene.TEMPLATE_LIST) out.push(entry("scene", "scene", { ...x, name: x.name[0], about: x.about[0] }, { names: { de: x.name[1] }, abouts: { de: x.about[1] }, overlay: !!x.overlay }));
  for (const x of proto.TEMPLATES) out.push(entry("proto", "proto", x, { labs: "labsProto" }));
  for (const x of sound.SOUND_TEMPLATES) out.push(entry("sound", "sound", x, { labs: "labsSound" }));
  for (const x of world.WORLD_TEMPLATES) out.push(entry("world", "world", x, { labs: "labsWorld" }));
  return Object.freeze(out.map(Object.freeze));
}

export const usable = (list, prefs) => list.filter((e) => !e.labs || prefs?.[e.labs]);

export async function listTemplates({ prefs = {}, extra = [] } = {}) {
  return [...usable(await allTemplates(), prefs), ...extra];
}

export function findTemplate(list, id) {
  const exact = list.find((e) => e.id === id);
  if (exact) return exact;
  const inner = list.filter((e) => e.template === id);
  return inner.length === 1 ? inner[0] : null;
}

export function purposesOf(list) {
  return PURPOSES.map((p) => ({ ...p, count: list.filter((e) => e.for.includes(p.id)).length })).filter((p) => p.count);
}

export const filterTemplates = (list, { purpose = null, studio = null, kind = null } = {}) => {
  const hits = list.filter((e) => (!purpose || e.for.includes(purpose)) && (!studio || e.studio === studio) && (!kind || e.kind === kind));
  // the templates made for this purpose come before those that also fit
  return purpose ? hits.map((e, i) => [e, e.for.indexOf(purpose), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([e]) => e) : hits;
};

const lang = () => String(locale() || "en").split("-")[0];
export const nameOf = (e, l = lang()) => e.names?.[l] || (e.own ? e.name : t(e.name));
export const aboutOf = (e, l = lang()) => (e.about ? e.abouts?.[l] || (e.own ? e.about : t(e.about)) : "");
export const kindOf = (e) => (KIND_LABELS[e.kind] ? t(KIND_LABELS[e.kind]) : e.kind);
