// Asset sources (docs/assets.md): one small interface for every place assets come from, and the registry the Assets
// panel, the assistant's tools and extensions share. No DOM.
//
//   source = {
//     id, name,               "iconify", "Iconify"
//     online,                 true when it uses the network: off until the person switches it on, and in Offline mode
//     terms: { summary, sends?, url? }       what the person is told before switching it on
//     defaultUrl?             the server address; a person may enter their own (settings.url)
//     search({ query, filter, limit, signal }) → { items, more }
//     load(item, { signal }) → { svg, mono }  the untrusted SVG text of an item (the caller runs cleanSvg on it)
//     find?(ref, { signal }) → item | null    an item by the id part a search returned, for the assistant
//   }
//   item = { id: "<source>:<ref>", ref, source, name, credit }     `credit` is the record of credits.js, so license and
//                                                                   author are known before anything is placed
//   A `local` source holds what the document already has: its items carry `thumb()` and `place(at)` and no credit.
//
// Folders and `.ofinipack` packs become sources of their own through `register` (concept, S2.9 and S2.11).
import { Emitter } from "../core/util.js";
import { t } from "../i18n/index.js";
import { allowedBy, cleanCredit, licenseLabel } from "./credits.js";
import { cleanSvg, AssetError } from "./svg.js";
import { createAssetCache } from "./cache.js";
import { realApp } from "../core/real-app.js";

export { AssetError };
/** Preference with the person's choices: { [source id]: { on?: boolean, url?: string } }. */
export const SOURCES_PREF = "assetSources";
export const MAX_ITEMS = 600;
const ORDER = ["document", "openfini", "iconify"];
const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);
const ID = /^[a-z0-9][a-z0-9.:_-]{0,139}$/;

/** The app's registry (one per app). Built-in sources are added here; extensions add theirs through the host. */
export function assetSources(app) {
  app = realApp(app);
  return (app.assetSources ||= createSources(app));
}

export function createSources(app, { builtin = true, cache = createAssetCache() } = {}) {
  const list = new Map();
  const api = new Emitter();
  const prefs = () => app.prefs?.[SOURCES_PREF] || {};

  Object.assign(api, {
    cache,
    /** Adds (or replaces) a source; returns a function that removes it. */
    register(source) {
      if (!ID.test(source?.id || "") || typeof source.search !== "function" || typeof source.load !== "function") throw new TypeError("An asset source needs an id, search() and load()");
      list.set(source.id, source);
      api.emit("change");
      return () => {
        if (list.get(source.id) === source && list.delete(source.id)) api.emit("change");
      };
    },
    /** What the document has first, then the included icons, Iconify and the sources of extensions. */
    list: () => [...list.values()].sort((a, b) => rank(a.id) - rank(b.id)),
    get: (id) => list.get(id) || null,
    settings: (id) => ({ url: list.get(id)?.defaultUrl || "", ...prefs()[id], on: isOn(list.get(id)) }),
    /** Stores the person's choice for a source. Only the user interface calls this, never a tool or an extension. */
    configure(id, patch) {
      app.setPref(SOURCES_PREF, { ...prefs(), [id]: { ...prefs()[id], ...patch } });
      api.emit("change");
    },
    /** Why a source cannot be used now ("off", "offline"), or "". */
    blocked(id) {
      const s = list.get(id);
      if (!isOn(s)) return "off";
      return s.online && app.network && !app.network.allowed("assets", api.settings(id).url) ? "offline" : "";
    },
    /**
     * Searches every usable source, or one. Resolves with one group per source, in order; a source that fails has an
     * `error` text instead of failing the search. `onGroup` receives each group as soon as it is there.
     */
    async search({ query, filter = "all", source = null, limit = 64, signal, onGroup } = {}) {
      const q = String(query || "").trim().slice(0, 100);
      const use = (source ? [list.get(source)].filter(Boolean) : api.list()).filter((s) => !api.blocked(s.id));
      return Promise.all(use.map(async (s) => {
        const group = { source: s.id, name: s.name, online: !!s.online, items: [], more: false, error: "" };
        try {
          const res = await s.search({ query: q, filter, limit: Math.min(limit, MAX_ITEMS), signal });
          for (const raw of res?.items || []) {
            const item = normalizeItem(s, raw);
            if (item && (item.local || allowedBy(filter, item.credit.license)) && group.items.push(item) >= MAX_ITEMS) break;
          }
          group.more = !!res?.more;
        } catch (err) {
          if (signal?.aborted) throw err;
          group.error = err?.message || t("The source did not answer.");
        }
        onGroup?.(group);
        return group;
      }));
    },
    /** The checked SVG of an item: `{ svg, width, height, mono, notes }` (svg.js). */
    async asset(item, { color, signal } = {}) {
      const s = list.get(item.source);
      if (!s) throw new AssetError(t("The source of this asset is not available any more."), "gone");
      if (!isOn(s)) throw new AssetError(t("{name} is switched off. Turn it on in the Assets panel.", { name: s.name }), "off");
      const raw = await s.load(item, { signal });
      return cleanSvg(raw?.svg, { color, mono: !!raw?.mono });
    },
    /** An item by its full id ("<source>:<ref>"), as search returned it. */
    async find(id, o = {}) {
      const s = api.list().filter((x) => String(id).startsWith(`${x.id}:`)).sort((a, b) => b.id.length - a.id.length)[0];
      if (!s) throw new AssetError(t("There is no asset “{id}”. Search first and use an id from the results.", { id: String(id).slice(0, 80) }), "not-found");
      const why = api.blocked(s.id);
      if (why === "off") throw new AssetError(t("{name} is switched off. Turn it on in the Assets panel.", { name: s.name }), "off");
      const raw = await s.find?.(String(id).slice(s.id.length + 1), o);
      const item = raw && normalizeItem(s, raw);
      if (!item) throw new AssetError(t("There is no asset “{id}”. Search first and use an id from the results.", { id: String(id).slice(0, 80) }), "not-found");
      return item;
    },
  });

  const isOn = (s) => !!s && (s.online ? prefs()[s.id]?.on === true : prefs()[s.id]?.on !== false);
  if (builtin) {
    // loaded when the first search needs them: each file stays small and the panel opens at once
    api.ready = Promise.all([import("./bundled.js"), import("./iconify.js"), import("./document.js")]).then(([b, i, d]) => {
      api.register(d.documentSource(app));
      api.register(b.bundledSource());
      api.register(i.iconifySource({ cache, url: () => api.settings("iconify").url, network: app.network }));
    });
  } else api.ready = Promise.resolve();
  return api;
}

function normalizeItem(source, raw) {
  const ref = typeof raw?.ref === "string" ? raw.ref.slice(0, 200) : "";
  if (ref && source.local) return { id: `${source.id}:${ref}`, ref, source: source.id, name: raw.name || ref, local: true, credit: null, thumb: raw.thumb, place: raw.place };
  const credit = cleanCredit({ ...raw?.credit, source: source.id });
  return ref && credit ? { id: `${source.id}:${ref}`, ref, source: source.id, name: credit.name || ref, credit } : null;
}

/** "house, Lucide, ISC, by Lucide Contributors": what a screen reader hears for a result. */
export function describeItem(item) {
  const c = item.credit;
  if (!c) return `${item.name}, ${t("In this document")}`;
  return [item.name, c.set, licenseLabel(c), c.author ? t("by {name}", { name: c.author }) : ""].filter(Boolean).join(", ");
}
