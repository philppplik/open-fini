// Master pages: which master items a page shows, and how changed items on a page follow their master.
// Pure; part of the start-up code (core/doc.js and engine/dl.js), so the operations live in master-ops.js.
//
//   page.masterId      the master of a page; on a master: the master it is based on
//   master.spread      the left half of the master is for left pages, the right half for right pages
//   page.overridden    ids of master items the page does not take from the master (changed or removed there)
//   node.fromMaster    { item, dx, own }: this page item stands for master item `item`. The properties named in `own`
//                      belong to the page; all others follow the master ("story" stands for the text)
import { boundsInParent } from "../../core/nodes.js";
import { mul, translate } from "../../core/math.js";
import { clone, equal } from "../../core/util.js";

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

const LOCAL = new Set(["id", "children", "mask", "fromMaster", "storyId", "linked", "flowIndex", "locked"]);
const follows = (k) => !LOCAL.has(k) && k.charCodeAt(0) !== 95;
/** The value a page item has for property `k` while it follows the master. */
export const masterValue = (item, k, dx) => (k === "m" && dx ? mul(translate(dx, 0), item.m) : item[k]);

/** A page item that stands for `item`: new ids, its own text story, every property still following the master. */
export function linkedCopy(doc, item, dx = 0) {
  const c = doc.cloneNode(item);
  c.m = masterValue(item, "m", dx);
  const link = (copy, src, d) => {
    copy.fromMaster = { item: src.id, dx: d, own: [] };
    if (src.type === "text" && doc.stories[src.storyId]) {
      const { story, defaults } = doc.stories[src.storyId];
      copy.storyId = doc.createStory(clone(story));
      if (defaults) doc.stories[copy.storyId].defaults = clone(defaults);
      copy.linked = false;
      copy.flowIndex = 0;
    }
    (src.children || []).forEach((x, i) => link(copy.children[i], x, 0));
  };
  link(c, item, dx);
  return c;
}

/**
 * Runs at the end of every transaction (core/doc.js): what a person changed on a linked page item becomes the page's
 * own, and what changed on a master item goes to the linked items that still follow it. All of it is recorded in the
 * same undo step.
 */
export function syncMasterCopies(doc, ops) {
  const copies = new Map(); // master item id → page items that stand for it
  const eachCopy = (n, fn) => {
    if (n.fromMaster) fn(n);
    for (const c of n.children || []) eachCopy(c, fn);
  };
  for (const host of [...doc.masters, ...doc.pages]) {
    if (host.overridden?.length) eachCopy(host.root, (n) => copies.set(n.fromMaster.item, [...(copies.get(n.fromMaster.item) || []), n]));
  }
  if (!copies.size) return;
  const all = [...copies.values()].flat();
  const record = (fn) => {
    const from = ops.length;
    fn();
    for (let i = from; i < ops.length; i++) ops[i].synced = true;
  };
  const claim = (copy, keys, same) => {
    const { own } = copy.fromMaster;
    const next = own.filter((k) => !keys.includes(k)).concat(keys.filter((k) => !same(k)));
    if (next.length !== own.length || next.some((k) => !own.includes(k))) record(() => doc.set(copy, { fromMaster: { ...copy.fromMaster, own: next } }));
  };
  for (let i = 0; i < ops.length; i++) { // grows: a master item can itself follow another master
    const op = ops[i];
    if (op.keys) {
      const node = op.target;
      const keys = op.keys.filter(follows);
      const item = !op.synced && node.fromMaster && doc.find(node.fromMaster.item);
      if (item && keys.length) claim(node, keys, (k) => equal(node[k], masterValue(item, k, node.fromMaster.dx)));
      for (const c of copies.get(node.id) || []) {
        const patch = {};
        for (const k of keys) if (!c.fromMaster.own.includes(k)) patch[k] = masterValue(node, k, c.fromMaster.dx);
        record(() => doc.set(c, patch));
      }
    } else if (op.story) {
      const { story, defaults } = doc.stories[op.story] || {};
      for (const c of all) {
        const item = doc.find(c.fromMaster.item);
        const src = item && doc.stories[item.storyId];
        if (!src) continue;
        if (c.storyId === op.story && !op.synced) claim(c, ["story"], () => equal(story, src.story) && equal(defaults, src.defaults));
        else if (item.storyId === op.story && !c.fromMaster.own.includes("story")) {
          record(() => {
            doc.setStory(c.storyId, clone(story));
            if (defaults) doc.setStoryDefaults(c.storyId, defaults);
          });
        }
      }
    } else if (op.added && op.parent) {
      for (const p of copies.get(op.parent.id) || []) if (op.added._parent === op.parent) record(() => doc.insert(linkedCopy(doc, op.added), p, Math.min(op.parent.children.indexOf(op.added), p.children.length)));
    } else if (op.removed && !doc.find(op.removed.id)) {
      // an untouched copy goes with its master item; a changed one stays as a normal item
      for (const c of copies.get(op.removed.id) || []) {
        if (c._parent && doc.find(c.id)) record(() => (c.fromMaster.own.length ? doc.set(c, { fromMaster: undefined }) : doc.remove(c)));
      }
    }
  }
}
