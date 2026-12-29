// Operations on master pages, shared by the capabilities (capabilities/defs/layout/masters.js) and the Pages panel.
// Pure: no UI, runs in Node. The model and the drawing are in masters.js. Every function records undo steps on `doc`;
// callers wrap several calls into one transaction.
import { t } from "../../i18n/index.js";
import { createNode, solid, walk } from "../../core/nodes.js";
import { translate } from "../../core/math.js";
import { storyFromPlain, applyCharAttrs } from "./text-model.js";
import { masterChain, masterItems } from "./masters.js";
import { linkedCopy } from "./master-sync.js";

// ------------------------------------------------------------------------------------------------ text with fields

const TOKENS = { page: "pageNumber", pages: "pageCount", title: "docName", date: "date", name: "pageName", heading: "heading" };

/** "Page {page} of {pages}" → a story with fields. {heading:Chapter} follows the paragraph style Chapter. */
export function storyFromTokens(doc, text) {
  const marks = [];
  let plain = "";
  let last = 0;
  for (const m of text.matchAll(/\{(\w+)(?::([^{}]+))?\}/g)) {
    let field = TOKENS[m[1].toLowerCase()];
    if (!field) continue; // other braces stay as they are
    if (m[2] && field === "heading") {
      const want = m[2].trim().toLowerCase();
      const id = Object.keys(doc.styles.paragraph).find((k) => k.toLowerCase() === want || String(doc.styles.paragraph[k].name).toLowerCase() === want);
      if (id && /^[\w.-]{1,50}$/.test(id)) field = `heading:${id}`;
    }
    plain += text.slice(last, m.index);
    marks.push([plain.length, field]);
    plain += "#";
    last = m.index + m[0].length;
  }
  plain += text.slice(last);
  return marks.reduce((s, [at, field]) => applyCharAttrs(s, at, at + 1, { field }), storyFromPlain(plain));
}

// ------------------------------------------------------------------------------------------------ headers and footers

const parts = (v, fallback) => (v === true ? { center: fallback } : typeof v === "string" ? { center: v } : { ...v });
const swapped = ({ left, right, ...rest }) => ({ ...rest, ...(right && { left: right }), ...(left && { right: left }) });

/**
 * Adds a header, a footer and a page number to a master page. Header and footer are a text (centered), `true` for the
 * usual content, or { left, center, right }. On a spread, left and right change places on the left-hand page, so
 * "right" is always the outer edge.
 */
export function addRunningText(doc, master, { header, footer, pageNumber } = {}) {
  const h = header ? parts(header, "{title}") : {};
  const f = footer ? parts(footer, "{page}") : {};
  if (pageNumber && !/\{page\}/i.test(JSON.stringify([h, f]))) {
    const at = typeof pageNumber === "string" ? pageNumber : f.center ? "right" : "center";
    f[at] = f[at] ? `${f[at]}  {page}` : "{page}";
  }
  const width = master.spread ? master.w / 2 : master.w;
  const M = master.margins;
  const inset = { left: M.left || width * 0.08, right: M.right || width * 0.08, top: M.top || master.h * 0.08, bottom: M.bottom || master.h * 0.08 };
  const fontSize = Math.round(Math.min(9 * (doc.dpi / 72), master.h * 0.03) * 10) / 10;
  const height = fontSize * 1.6;
  const made = [];
  const row = (label, side, spec, x0, center) => {
    const used = ["left", "center", "right"].filter((k) => spec[k]);
    const full = width - inset.left - inset.right;
    const w = used.length > 1 ? full / 3 : full;
    for (const k of used) {
      const storyId = doc.createStory(storyFromTokens(doc, spec[k]));
      doc.stories[storyId].defaults = { char: { fontFamily: "Inter", fontSize, fontWeight: 400, fontStyle: "normal" }, para: { align: k, lineHeight: 1.25 } };
      const x = x0 + inset.left + (used.length > 1 ? { left: 0, center: 1, right: 2 }[k] * w : 0);
      const name = label === "Footer" && /^\{page\}$/i.test(spec[k].trim()) ? "Page number" : used.length > 1 ? `${label} ${k}` : label;
      const node = createNode("text", { name: side ? `${name} (${side})` : name, storyId, w, h: height, mode: "frame", m: translate(x, center - height / 2), fill: solid("#111111"), flowIndex: 0 });
      made.push(doc.insert(node, master.root));
    }
  };
  for (const side of master.spread ? ["left", "right"] : [null]) {
    const spec = side === "left" ? swapped : (x) => x;
    const x0 = side === "right" ? width : 0;
    row("Header", side, spec(h), x0, inset.top / 2);
    row("Footer", side, spec(f), x0, master.h - inset.bottom / 2);
  }
  return made;
}

/** Removes what addRunningText made, so that new text takes its place. */
export function clearRunningText(doc, master, { header, footer, pageNumber } = {}) {
  const old = [...(header !== undefined ? ["Header"] : []), ...(footer !== undefined || pageNumber !== undefined ? ["Footer", "Page number"] : [])];
  for (const n of [...master.root.children]) if (old.some((label) => n.name === label || n.name.startsWith(`${label} `))) doc.remove(n);
}

// ------------------------------------------------------------------------------------------------ masters

export const masterName = (doc) => {
  for (let i = 0; ; i++) {
    const name = t("Master {letter}", { letter: i < 26 ? String.fromCharCode(65 + i) : i + 1 });
    if (!doc.masters.some((m) => m.name === name)) return name;
  }
};
export const usersOf = (doc, master) => [...doc.pages, ...doc.masters].filter((p) => p.masterId === master.id);
/** Would basing `master` on `base` close a circle? */
export const wouldLoop = (doc, master, base) => base === master || masterChain(doc, base).includes(master);

const copiesOn = (host) => {
  const out = [];
  walk(host.root, (n) => {
    if (n.fromMaster) out.push(n);
  });
  return out;
};
const topCopies = (host) => copiesOn(host).filter((n) => !n._parent?.fromMaster);
/** Turns a linked item (and what is in it) into a normal one. */
const unlink = (doc, node) => walk(node, (n) => void (n.fromMaster && doc.set(n, { fromMaster: undefined })));
const isChanged = (node) => {
  let hit = false;
  walk(node, (n) => {
    if (n.fromMaster?.own.length) hit = true; // no return value: false would skip the children
  });
  return hit;
};

/**
 * Gives a page (or a master: "based on") another master or none. Items that were changed on the page stay on it as
 * normal items; untouched linked items go. Returns the number of items that stayed.
 */
export function setMaster(doc, host, master) {
  if ((host.masterId || null) === (master?.id || null)) return 0;
  doc.set(host, { masterId: master?.id || null }, "Apply Master");
  const known = new Set();
  for (const m of masterChain(doc, host)) walk(m.root, (n) => known.add(n.id));
  let kept = 0;
  for (const c of topCopies(host)) {
    if (known.has(c.fromMaster.item)) continue;
    if (isChanged(c)) unlink(doc, c), kept++;
    else doc.remove(c);
  }
  if (host.overridden) setOverridden(doc, host, host.overridden.filter((id) => known.has(id)));
  return kept;
}

const setOverridden = (doc, host, ids) => doc.set(host, { overridden: ids.length ? ids : undefined });

/** Deletes a master. Its pages get `replacement` (default: none); `keepItems` leaves normal copies of its items on them. */
export function deleteMaster(doc, master, { replacement = null, keepItems = false } = {}) {
  let kept = 0;
  for (const host of usersOf(doc, master)) {
    if (keepItems) detachItems(doc, host);
    // a master based on this one is based on what this one was based on, unless there is a replacement
    const next = replacement && !wouldLoop(doc, host, replacement) ? replacement : doc.masters.includes(host) ? doc.masters.find((m) => m.id === master.masterId) : null;
    kept += setMaster(doc, host, next || null);
  }
  // masters further up may still know items of this one
  for (const host of [...doc.pages, ...doc.masters]) {
    if (!host.overridden || host === master) continue;
    const gone = new Set();
    walk(master.root, (n) => gone.add(n.id));
    for (const c of topCopies(host)) if (gone.has(c.fromMaster.item)) isChanged(c) ? (unlink(doc, c), kept++) : doc.remove(c);
    setOverridden(doc, host, host.overridden.filter((id) => !gone.has(id)));
  }
  doc.removeMaster(master);
  return kept;
}

/** Makes a master two-sided or single. Going two-sided, its items move to both halves. */
export function setSpread(doc, master, spread) {
  if (!!master.spread === spread) return;
  const items = [...master.root.children];
  if (spread) {
    const w = master.w;
    doc.set(master, { spread: true, w: w * 2 });
    for (const n of items) {
      const c = linkedCopy(doc, n, w); // same content on the right half …
      unlinkNew(c);
      doc.insert(c, master.root);
    }
  } else {
    const half = master.w / 2;
    const right = masterSide(master, "right");
    for (const n of items) if (!right.includes(n)) doc.remove(n);
    for (const n of right) doc.set(n, { m: translateBy(n.m, -half) });
    doc.set(master, { spread: undefined, w: half });
  }
}
const translateBy = (m, dx) => [m[0], m[1], m[2], m[3], m[4] + dx, m[5]];
const masterSide = (master, side) => master.root.children.filter((n) => {
  const x = n.m[4] + (n.w || 0) / 2;
  return side === "right" ? x >= master.w / 2 : x < master.w / 2;
});
const unlinkNew = (node) => walk(node, (n) => delete n.fromMaster); // not in the document yet

// ------------------------------------------------------------------------------------------------ items on a page

/** Master items on a page with their state: from the master, changed, or removed. */
export function pageMasterItems(doc, host) {
  const copies = new Map(topCopies(host).map((c) => [c.fromMaster.item, c]));
  const over = new Set(host.overridden);
  return masterItems(doc, host, { all: true }).map(({ node, dx, master }) => {
    const copy = copies.get(node.id);
    return { node, dx, master, copy: copy || null, state: copy ? (isChanged(copy) ? "changed" : "editable") : over.has(node.id) ? "removed" : "master" };
  }).filter((x) => x.state !== "master" || !masterChain(doc, host).some((m) => m.overridden?.includes(x.node.id)));
}

/** Makes one master item editable on one page: a linked item in its place. Returns it. */
export function overrideItem(doc, host, item) {
  const have = topCopies(host).find((c) => c.fromMaster.item === item.id);
  if (have) return have;
  const at = masterItems(doc, host, { all: true }).filter((x) => x.node === item);
  if (!at.length) return null;
  // master items lie under the page's own; the order among the linked ones stays that of the master
  const order = masterItems(doc, host, { all: true }).map((x) => x.node.id);
  const made = at.map(({ dx }) => {
    const index = host.root.children.filter((c) => c.fromMaster && order.indexOf(c.fromMaster.item) <= order.indexOf(item.id)).length;
    return doc.insert(linkedCopy(doc, item, dx), host.root, index);
  });
  if (!host.overridden?.includes(item.id)) setOverridden(doc, host, [...(host.overridden || []), item.id]);
  return made[0];
}

/** Leaves a master item out on one page. */
export function removeItem(doc, host, item) {
  for (const c of topCopies(host)) if (c.fromMaster.item === item.id) doc.remove(c);
  if (!host.overridden?.includes(item.id)) setOverridden(doc, host, [...(host.overridden || []), item.id]);
}

/** Gives master items back to the master: all of a page, or only `ids`. Returns how many. */
export function restoreItems(doc, host, ids = null) {
  const back = (host.overridden || []).filter((id) => !ids || ids.includes(id));
  for (const c of topCopies(host)) if (back.includes(c.fromMaster.item)) doc.remove(c);
  if (back.length) setOverridden(doc, host, host.overridden.filter((id) => !back.includes(id)));
  return back.length;
}

/** Turns master items into normal items of the page that no longer follow the master. Returns them. */
export function detachItems(doc, host, ids = null) {
  const want = pageMasterItems(doc, host).filter((x) => x.state !== "removed" && (!ids || ids.includes(x.node.id))).map((x) => x.node);
  for (const item of want) overrideItem(doc, host, item);
  const out = topCopies(host).filter((c) => want.some((item) => item.id === c.fromMaster.item));
  for (const c of out) unlink(doc, c);
  return out;
}

/** The topmost master item at a point of a page (page coordinates), or null. */
export function masterItemAt(doc, page, x, y, boundsOf) {
  for (const { node, dx } of masterItems(doc, page).reverse()) {
    const b = node.visible !== false && boundsOf(node);
    if (b && x >= b.x + dx && x <= b.x + dx + b.w && y >= b.y && y <= b.y + b.h) return node;
  }
  return null;
}
