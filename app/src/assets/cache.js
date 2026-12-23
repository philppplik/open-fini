// The cache of online asset sources: answers of a server by key, kept on this device with a size limit. The least
// recently used entries leave first. It makes scrolling back cheap for the server and keeps icons that were seen
// available without a connection; placed icons never need it, they are part of the document.
//
//   createAssetCache({ limit, store }) → { get(key), set(key, value, { ttl? }), clear(), size() }
import { kvGet, kvSet, kvDelete } from "../core/storage.js";

const KEY = "assets:cache";
export const CACHE_LIMIT = 3 * 1024 * 1024;

export function createAssetCache({ limit = CACHE_LIMIT, store = { get: () => kvGet(KEY), set: (v) => kvSet(KEY, v), clear: () => kvDelete(KEY) }, now = Date.now, delay = 1500 } = {}) {
  /** @type {Map<string, { v: string, x: number }>} insertion order = age of the last use */
  let map = new Map();
  let bytes = 0;
  let timer = 0;
  const cost = (k, e) => k.length + e.v.length + 32;
  const drop = (k) => {
    const e = map.get(k);
    if (e && map.delete(k)) bytes -= cost(k, e);
  };
  const add = (k, e) => {
    drop(k);
    map.set(k, e);
    bytes += cost(k, e);
  };
  let loading = null;
  const load = () =>
    (loading ||= Promise.resolve(store.get()).catch(() => null).then((saved) => {
      const newer = map;
      map = new Map();
      bytes = 0;
      if (Array.isArray(saved)) for (const e of saved) if (Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string") add(e[0], { v: e[1], x: +e[2] || 0 });
      for (const [k, e] of newer) add(k, e);
    }));
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => Promise.resolve(store.set([...map].map(([k, e]) => [k, e.v, e.x]))).catch(() => {}), delay);
    timer.unref?.(); // Node (tests, CLI)
  };
  return {
    async get(key) {
      await load();
      const e = map.get(key);
      if (!e) return undefined;
      if (e.x && e.x < now()) return void drop(key);
      map.delete(key);
      map.set(key, e); // most recently used
      try {
        return JSON.parse(e.v);
      } catch {
        return void drop(key);
      }
    },
    async set(key, value, { ttl = 0 } = {}) {
      await load();
      const e = { v: JSON.stringify(value), x: ttl ? now() + ttl : 0 };
      if (cost(key, e) > limit / 4) return;
      add(key, e);
      for (const k of map.keys()) {
        if (bytes <= limit) break;
        drop(k);
      }
      save();
    },
    async clear() {
      await load();
      clearTimeout(timer);
      map.clear();
      bytes = 0;
      await store.clear();
    },
    async size() {
      await load();
      return bytes;
    },
  };
}
