// Pure logic of the recent-files list (no storage, no DOM), unit tested in tests/core/recents.test.js.
//
// Public API
//   clampRecentLimit(v)            -> integer 0..50 (default 12 for junk input)
//   pushRecent(list, entry, limit) -> new list: entry first, same file de-duplicated, capped at `limit`
//   dropRecent(list, id)           -> new list without `id`
//   pinRecent(list, id, pin)      -> new list with the pin of one entry changed; pinned files are never pushed out
//   cleanRecent(entry)             -> the entry with text as text, or null; names come from files of other people
//   recentKind(doc)                -> "drawing", "document", "scene" …
//   visibleRecents(list, show, n)  -> what the welcome window shows ([] when the pref is off)
// Invariants: inputs are never mutated; a limit of 0 always yields an empty list.

export const DEFAULT_RECENT_LIMIT = 12;
export const MAX_RECENT_LIMIT = 50;

export function clampRecentLimit(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return DEFAULT_RECENT_LIMIT;
  return Math.min(MAX_RECENT_LIMIT, Math.max(0, n));
}

/** Same file: equal path, or (web, no path) equal name. */
const sameFile = (a, b) => a.id === b.id || (b.path ? a.path === b.path : !a.path && a.name === b.name);

export function pushRecent(list, entry, limit = DEFAULT_RECENT_LIMIT) {
  const max = clampRecentLimit(limit);
  if (max === 0) return [];
  const kept = list.find((r) => sameFile(r, entry))?.pin ? { ...entry, pin: true } : entry;
  let n = 0;
  return [kept, ...list.filter((r) => !sameFile(r, entry))].filter((r) => r.pin || n++ < max); // a pinned file is never pushed out
}

export const dropRecent = (list, id) => list.filter((r) => r.id !== id);

export const pinRecent = (list, id, pin) => list.map((r) => (r.id === id ? { ...r, pin: pin ? true : undefined } : r));

const text = (v, max = 1000) => (typeof v === "string" ? v.slice(0, max) : "");

/** Nothing but plain values reaches the list and what draws it, whatever a file or an older list says. */
export function cleanRecent(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string") return null;
  const { id, path, isDir, kind, pin, time, size } = r;
  return { id, name: text(r.name) || "Untitled", ...(text(path) ? { path } : {}), ...(isDir === true ? { isDir } : {}), ...(text(kind) ? { kind } : {}), ...(pin === true ? { pin } : {}), time: Number.isFinite(time) ? time : 0, size: Number.isFinite(size) ? size : 0 };
}

/** What a document is, for the list: a kind of catalog/kinds.js. */
export function recentKind(doc) {
  if (!doc) return "";
  return doc.office?.kind || (doc.web && doc.studio === "code" ? "code" : { vector: "drawing", pixel: "photo", layout: "page", code: "code" }[doc.studio] || "");
}

export function visibleRecents(list, show = true, count = 6) {
  return show === false ? [] : (list || []).slice(0, count);
}
