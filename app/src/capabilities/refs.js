// References to things in a document, the same in every capability (docs/adr/0039-capability-registry.md):
//   p_c31pit3                       an id: always safe
//   page:3 · page:3-8 · page:5- · page:first · page:last · page:odd · page:even · page:inner · page:all
//   page:current                    what the person sees; only with a window
//   "page:2-9,!page:5"              a list; "!" takes pages out again ("all,!1" works too, the prefix is optional)
//   master:Chapter                  by name; the bare name or the id work as well
import { CapabilityError } from "./errors.js";

const pageCandidates = (doc) => doc.pages.map((p, i) => ({ ref: `page:${i + 1}`, name: p.name }));

/**
 * Resolves a page reference to pages in document order.
 * @param {import("../core/doc.js").Doc} doc
 * @param {string|number|(string|number)[]} ref
 * @param {{ current?: object|null, path?: string }} [o] `current`: the page in the window, null without one
 */
export function resolvePages(doc, ref, { current = null, path = "pages" } = {}) {
  const pages = doc.pages;
  const n = pages.length;
  const picked = new Set();
  const range = (a, b) => pages.slice(Math.max(0, a - 1), b);
  const one = (raw) => {
    const s = String(raw).trim().replace(/^pages?:/i, "").trim();
    const low = s.toLowerCase();
    const byId = pages.find((p) => p.id === s);
    if (byId) return [byId];
    if (low === "all") return pages;
    if (low === "first") return range(1, 1);
    if (low === "last") return range(n, n);
    if (low === "odd") return pages.filter((_, i) => i % 2 === 0);
    if (low === "even") return pages.filter((_, i) => i % 2 === 1);
    if (low === "inner") return range(2, n - 1); // without the front and the back cover
    if (low === "current") {
      if (!current) throw new CapabilityError("needs_window", "page:current needs an open window. Name the page instead, for example page:1.", { path });
      if (!pages.includes(current)) throw new CapabilityError("not_found", "A master page is open, not a page of the document. Name the page instead, for example page:1.", { path, candidates: pageCandidates(doc) });
      return [current];
    }
    const m = /^(\d+)(?:\s*(?:-|–|\.\.)\s*(\d+|last)?)?$/.exec(low);
    if (m) {
      const a = Number(m[1]);
      const open = low.length > m[1].length;
      const b = m[2] ? (m[2] === "last" ? n : Number(m[2])) : open ? n : a;
      if (a < 1 || b < a || a > n || b > n) throw new CapabilityError("not_found", `Page ${raw} does not exist. The document has ${n} page${n === 1 ? "" : "s"}.`, { path, candidates: pageCandidates(doc) });
      return range(a, b);
    }
    const named = pages.filter((p) => p.name === s);
    if (named.length > 1) throw new CapabilityError("ambiguous", `${named.length} pages are named “${s}”. Use a page number or an id.`, { path, candidates: named.map((p) => ({ ref: p.id, name: `page ${pages.indexOf(p) + 1}` })) });
    if (named.length) return named;
    throw new CapabilityError("not_found", `There is no page “${raw}”.`, { path, candidates: pageCandidates(doc), hint: "Use a number (page:3), a range (page:3-8), odd, even, inner, last, all or a page id." });
  };
  const parts = (Array.isArray(ref) ? ref : [ref]).flatMap((x) => (pages.some((p) => p.id === x || p.name === x) ? [x] : String(x).split(","))).map((x) => String(x).trim()).filter(Boolean);
  if (!parts.length) throw new CapabilityError("invalid_input", "No page is named.", { path });
  const minus = parts.filter((p) => p[0] === "!");
  const plus = parts.filter((p) => p[0] !== "!");
  for (const p of plus.length ? plus : ["all"]) for (const x of one(p)) picked.add(x);
  for (const p of minus) for (const x of one(p.slice(1))) picked.delete(x);
  return pages.filter((p) => picked.has(p));
}

/** One page; more than one is an error. */
export function resolvePage(doc, ref, o = {}) {
  const list = resolvePages(doc, ref, { path: "page", ...o });
  if (list.length !== 1) throw new CapabilityError(list.length ? "ambiguous" : "not_found", list.length ? `“${ref}” names ${list.length} pages; one is needed.` : `“${ref}” names no page.`, { path: o.path || "page", candidates: pageCandidates(doc) });
  return list[0];
}

/** A master page by id, "master:Name" or name (case does not matter when only one fits). */
export function resolveMaster(doc, ref, { path = "master", current = null } = {}) {
  const s = String(ref).trim();
  const name = s.replace(/^master:/i, "").trim();
  if (name.toLowerCase() === "current" && current && doc.masters.includes(current)) return current;
  const byId = doc.masters.find((m) => m.id === s || m.id === name);
  if (byId) return byId;
  let hits = doc.masters.filter((m) => m.name === name);
  if (!hits.length) hits = doc.masters.filter((m) => m.name.toLowerCase() === name.toLowerCase());
  if (hits.length === 1) return hits[0];
  const candidates = (hits.length ? hits : doc.masters).map((m) => ({ ref: m.id, name: m.name }));
  if (hits.length) throw new CapabilityError("ambiguous", `${hits.length} master pages are named “${name}”. Use the id.`, { path, candidates });
  throw new CapabilityError("not_found", doc.masters.length ? `No master page is named “${name}”.` : "The document has no master pages yet.", { path, candidates, hint: doc.masters.length ? undefined : "Create one first." });
}
