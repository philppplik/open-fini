// Adds the database engine to a published app that stores data (appdata/module.js). Loaded with the first export.
import { usesData } from "./module.js";

const FILES = [
  ["data-engine/worker.js", () => new URL("./worker.js", import.meta.url)],
  ["data-engine/sqlite3.js", () => new URL("../../vendor/sqlite/sqlite3.js", import.meta.url)],
  ["data-engine/sqlite3.wasm", () => new URL("../../vendor/sqlite/sqlite3.wasm", import.meta.url)],
  ["data-engine/LICENSE.txt", () => new URL("../../vendor/sqlite/LICENSE", import.meta.url)],
];

/**
 * Completes the result of buildSite (engine/web/site.js) in place. The person's own data is never part of it.
 * @param {{ files: {path: string, bytes: Uint8Array}[], warnings: string[] }} site
 */
export async function addDataEngine(site, web, { single = false } = {}) {
  if (!usesData(web)) return site;
  if (single) {
    site.warnings.push("This app stores data and needs its own files: export it as a ZIP or folder, not as a single file.");
    return site;
  }
  for (const [path, url] of FILES) {
    const res = await fetch(url());
    if (!res.ok) throw new Error(`The database engine could not be loaded (${path}).`);
    site.files.push({ path, bytes: new Uint8Array(await res.arrayBuffer()) });
  }
  return site;
}
