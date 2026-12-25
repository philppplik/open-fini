// Page items that stand for a master item follow it, except for what the page changed (model: masters.js).
import { mul, translate } from "../../core/math.js";
import { clone, equal } from "../../core/util.js";
import { masterSync } from "./masters.js";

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
      for (const p of copies.get(op.parent.id) || []) if (op.added._parent === op.parent) record(() => doc.insert(linkedCopy(doc, op.added), p, Math.min(op.parent.children.indexOf(op.added), p.children?.length ?? 0)));
    } else if (op.removed && !doc.find(op.removed.id)) {
      // an untouched copy goes with its master item; a changed one stays as a normal item
      for (const c of copies.get(op.removed.id) || []) {
        if (c._parent && doc.find(c.id)) record(() => (c.fromMaster.own.length ? doc.set(c, { fromMaster: undefined }) : doc.remove(c)));
      }
    }
  }
}

masterSync.run = syncMasterCopies;
