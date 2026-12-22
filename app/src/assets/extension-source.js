// Asset sources of extensions (`openfini.assets.registerSource`, permission "assets"). The extension answers searches and
// hands over SVG text from its sandbox; both are untrusted, like a server's: records are checked in sources.js and the
// SVG goes through cleanSvg (svg.js). It never sees the document or where an asset was placed.
import { t } from "../i18n/index.js";
import { AssetError } from "./svg.js";
import { cleanUrl } from "./credits.js";

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * @param {{ id: string, name: string }} ext the extension
 * @param {{ id: string, name: string, description?: string, url?: string }} decl what it registered
 * @param {(op: "search" | "load", arg: object) => Promise<any>} invoke calls its handler
 */
export function extensionSource(ext, decl, invoke) {
  const seen = new Map(); // ref → item, so that `find` can answer for a search result
  const ask = async (op, arg, signal) => {
    const res = await invoke(op, arg);
    signal?.throwIfAborted?.();
    return res;
  };
  return {
    id: `ext:${ext.id}:${decl.id}`.toLowerCase(),
    name: str(decl.name, 60) || ext.name,
    online: false, // its own network access is limited by its network:<origin> permissions and by Offline mode
    get terms() {
      return { summary: str(decl.description, 300), sends: t("From the extension “{name}”, which gets your search words.", { name: ext.name }), url: cleanUrl(decl.url) || undefined };
    },
    async search({ query, limit, signal }) {
      const res = await ask("search", { query, limit }, signal);
      const items = (Array.isArray(res) ? res : Array.isArray(res?.items) ? res.items : []).slice(0, limit).map((x) => {
        const ref = str(x?.id, 200);
        return { ref, credit: { name: str(x?.name, 120) || ref, set: str(x?.set, 120) || str(decl.name, 60), author: x?.author, license: x?.license, licenseName: x?.licenseName, licenseUrl: x?.licenseUrl, url: x?.url } };
      });
      if (seen.size > 5000) seen.clear();
      for (const i of items) seen.set(i.ref, i);
      return { items, more: res?.more === true };
    },
    find: async (ref) => seen.get(ref) || null,
    async load(item, { signal } = {}) {
      const res = await ask("load", { id: item.ref }, signal);
      const svg = typeof res === "string" ? res : res?.svg;
      if (typeof svg !== "string") throw new AssetError(t("The source did not return an SVG image."), "format");
      return { svg, mono: res?.mono === true };
    },
  };
}
