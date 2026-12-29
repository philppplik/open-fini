// What the extension manager shows: the extensions that ship with OpenFini (extensions/catalog.json) and the installed
// ones as one list of items, so a card and a page look the same whether something is installed or not. No DOM.
import { entryState } from "../../extensions/catalog.js";
import { localeCandidates } from "../../extensions/i18n.js";
import { dataUri } from "../../extensions/html.js";

/** The texts of a catalog entry in the app's language. */
export function entryText(entry, tag) {
  const code = localeCandidates(tag).find((c) => entry.text?.[c]);
  return { name: entry.name, description: entry.description, panels: entry.panels || [], commands: entry.commands || [], ...(code && entry.text[code]) };
}

/**
 * @typedef {{ id: string, name: string, description: string, icon: string, preview: string|null, studios: string[],
 *   panels: string[], commands: string[], permissions: string[], tools: number, keywords: string,
 *   state: "available"|"installed"|"update"|"incompatible"|"off"|"broken", entry: object|null, ext: object|null }} Item
 */

/** @returns {Item[]} */
export function buildItems(entries, installed, { tag = "en", hostVersion } = {}) {
  const byId = new Map(installed.map((e) => [e.id, e]));
  const items = entries.map((entry) => {
    const ext = byId.get(entry.id) || null;
    byId.delete(entry.id);
    const text = entryText(entry, tag);
    let state = entryState(entry, ext, hostVersion);
    if (ext && state !== "update") state = stateOf(ext);
    return { id: entry.id, ...text, icon: entry.icon || "puzzle", preview: entry.preview ? `./extensions/${entry.preview}` : null, studios: entry.studios || [], permissions: entry.permissions || [], tools: entry.tools || 0, keywords: [entry.name, entry.description, ...(entry.keywords || [])].join(" "), state, entry, ext };
  });
  for (const ext of byId.values()) {
    const m = ext.manifest;
    const c = m?.contributes;
    const places = [...(c?.commands || []), ...(c?.panels || [])];
    const icon = [m?.icon, c?.panels[0]?.icon, c?.commands[0]?.icon].find((i) => i && /^[a-z0-9-]+$/.test(i));
    items.push({
      id: ext.id, name: ext.name, description: m?.description || "", icon: icon || "puzzle",
      preview: m?.preview && ext.rec.files[m.preview] ? dataUri(m.preview, ext.rec.files[m.preview]) : null,
      studios: places.some((x) => !x.studios) ? [] : [...new Set(places.flatMap((x) => x.studios))],
      panels: (c?.panels || []).map((p) => p.title), commands: (c?.commands || []).map((x) => x.title), permissions: m?.permissions || [], tools: c?.vibeTools.length || 0,
      keywords: ext.id, state: stateOf(ext), entry: null, ext,
    });
  }
  return items;
}

const stateOf = (ext) => (!ext.valid || ext.state === "error" ? "broken" : ext.state === "disabled" ? "off" : "installed");

/** Every word has to appear somewhere. Extensions for the studio in front come first, then by name. */
export function filterItems(items, { query = "", studio = "", here = "", view = "discover" } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (i, s) => !i.studios.length || i.studios.includes(s);
  return items
    .filter((i) => (view === "installed" ? i.ext : i.entry) && (!studio || fits(i, studio)))
    .filter((i) => {
      const hay = `${i.name} ${i.description} ${i.keywords} ${i.commands.join(" ")} ${i.panels.join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => Number(b.state === "update") - Number(a.state === "update") || Number(fits(b, here)) - Number(fits(a, here)) || a.name.localeCompare(b.name));
}
