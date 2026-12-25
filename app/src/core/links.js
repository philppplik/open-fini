// Linked objects: content of one document used in another one (docs/concepts/ai-native-suite.md ▸ Studios working
// together, IX-1). A link says where a part came from, which version of the original it shows and, as a picture, how it
// looked last. The content itself travels inside the document that uses it, so a missing original never breaks anything:
// the link only answers "is there a newer version?" and "where is the original?".
//
//   Every project model (core/office.js) may carry   links: { <part id>: Link }
//     part id = whatever uses the content (Scene Studio: a media item)
//   Link { kind, name, version, doc?, path?, poster? }
//     kind      kind of the original ("world" …)              name     its name when it was linked
//     version   fingerprint of the content that is used       doc      id of the original document
//     path      its file on this computer (never sent to other people)
//     poster    small picture (data URL), shown when the content cannot be drawn
//   Unlinked content keeps the entry without `doc` and `path`.
//
// Pure (no DOM, no app state): unit-tested in tests/core/links.test.js.
const POSTER_MAX = 300000;
const str = (v, max) => (typeof v === "string" && v ? v.slice(0, max) : undefined);

/** A valid link from stored or foreign data, or null. */
export function normalizeLink(raw) {
  if (!raw || typeof raw !== "object" || !/^[a-z][a-z0-9-]{1,23}$/.test(raw.kind)) return null;
  const out = { kind: raw.kind, name: str(raw.name, 200) || "", version: str(raw.version, 100) || "" };
  if (/^[\w-]{1,80}$/.test(raw.doc || "")) out.doc = raw.doc;
  if (str(raw.path, 4096) && raw.path.length <= 4096) out.path = raw.path;
  if (typeof raw.poster === "string" && raw.poster.length <= POSTER_MAX && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw.poster)) out.poster = raw.poster;
  return out;
}

/** The links of a model whose parts exist (`has(id)`). */
export function normalizeLinks(raw, has = () => true) {
  const out = {};
  for (const [id, v] of Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})) {
    const l = has(id) ? normalizeLink(v) : null;
    if (l) out[id] = l;
  }
  return out;
}

export const isLinked = (l) => !!(l && (l.doc || l.path));
/** Model with the link of a part set (null removes it). */
export function withLink(model, id, link) {
  const { [id]: _old, ...links } = model.links || {};
  const l = link && normalizeLink(link);
  return { ...model, links: l ? { ...links, [id]: l } : links };
}
/** The content stays, the original is forgotten. */
export function unlink(model, id) {
  const l = model.links?.[id];
  if (!isLinked(l)) return model;
  const { doc: _d, path: _p, ...rest } = l;
  return withLink(model, id, rest);
}
/** What may leave this computer: everything but the path. */
export function sharedLink({ path: _p, ...l }) {
  return l;
}
/** True when `doc` ({ id, path, office }) is the original of a link. */
export const isOriginal = (l, doc) => isLinked(l) && doc?.office?.kind === l.kind && ((!!l.doc && doc.id === l.doc) || (!!l.path && doc.path === l.path));

/** Fingerprint of any JSON value or text ("v1:<hex>"), for `version`. */
export async function versionOf(value) {
  const bytes = new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return `v1:${Array.from(d.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
