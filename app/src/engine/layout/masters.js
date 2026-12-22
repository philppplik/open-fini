// Master pages: which master items a page shows, and how changed items on a page follow their master.
// Pure; part of the start-up code (core/doc.js and engine/dl.js), so the operations live in master-ops.js and what keeps
// changed items in step in master-sync.js.
//
//   page.masterId      the master of a page; on a master: the master it is based on
//   master.spread      the left half of the master is for left pages, the right half for right pages
//   page.overridden    ids of master items the page does not take from the master (changed or removed there)
//   node.fromMaster    { item, dx, own }: this page item stands for master item `item`. The properties named in `own`
//                      belong to the page; all others follow the master ("story" stands for the text)
import { boundsInParent } from "../../core/nodes.js";

/** Page 1 is a right-hand page; then left and right take turns. By id: exports draw copies of a page object. */
export const pageSide = (doc, page) => (doc.pages.findIndex((p) => p.id === page.id) % 2 === 1 ? "left" : "right");

/** The master of a page (or the base of a master) and everything it is based on, the base first. */
export function masterChain(doc, host) {
  const out = [];
  let m = host;
  while ((m = m.masterId && doc.masters.find((x) => x.id === m.masterId)) && m !== host && !out.includes(m)) out.unshift(m);
  return out;
}

/** Master items a page never shows: replaced or removed on the page or on a master in between. */
export function skippedItems(doc, host, chain = masterChain(doc, host)) {
  const out = new Set(host.overridden);
  for (const m of chain) for (const id of m.overridden || []) out.add(id);
  return out;
}

/**
 * The master items on a page, back to front: [{ node, dx, master }]. `dx` moves an item from master to page
 * coordinates; a spread shown on a spread keeps its place, a single master fills both halves of one.
 */
export function masterItems(doc, host, { all = false } = {}) {
  const chain = masterChain(doc, host);
  const skip = all ? new Set() : skippedItems(doc, host, chain);
  const view = host.spread ? "both" : pageSide(doc, host);
  const out = [];
  for (const master of chain) {
    const half = master.w / 2;
    for (const node of master.root.children) {
      if (skip.has(node.id)) continue;
      if (!master.spread) {
        out.push({ node, dx: 0, master });
        if (view === "both") out.push({ node, dx: host.w / 2, master });
      } else if (view === "both" || onSide(node, view, half)) out.push({ node, dx: view === "right" ? -half : 0, master });
    }
  }
  return out;
}

function onSide(node, side, half) {
  // a text line without a frame gets its size only when it is drawn: its anchor decides
  const b = node.type === "text" && node.w == null ? { x: node.m[4], w: 0 } : boundsInParent(node) || { x: node.m[4], w: 0 };
  return side === "right" ? b.x + b.w > half + 0.5 || b.x >= half : b.x < half - 0.5;
}

/**
 * Following the master (master-sync.js) is only needed once a page has changed master items, so it is not start-up code.
 * It registers itself here; master-ops.js imports it, and opening or drawing such a document loads it.
 */
export const masterSync = { run: null };
export const usesOverrides = (doc) => [...doc.pages, ...doc.masters].some((p) => p.overridden?.length);
export const loadMasterSync = () => import("./master-sync.js");
