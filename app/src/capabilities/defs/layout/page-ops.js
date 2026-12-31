// Page operations on the document model that more than one capability (or tool) needs. Pure: no UI, runs in Node.
import { t } from "../../../i18n/index.js";
import { clone } from "../../../core/util.js";
import { walk, remapLinks } from "../../../core/nodes.js";

/** Copies nodes with new ids; every text story is copied once, so later edits stay independent. */
export function copyNodes(doc, nodes, parent) {
  const storyMap = new Map();
  const copies = nodes.map((n) => {
    const c = doc.cloneNode(n);
    walk(c, (t) => {
      if (t.type !== "text" || !t.storyId) return;
      const src = doc.stories[t.storyId];
      if (src && !storyMap.has(t.storyId)) {
        const sid = doc.createStory(clone(src.story));
        if (src.defaults) doc.stories[sid].defaults = clone(src.defaults);
        storyMap.set(t.storyId, sid);
      }
      if (storyMap.has(t.storyId)) t.storyId = storyMap.get(t.storyId);
      t.linked = false;
      t.flowIndex = 0;
    });
    doc.insert(c, parent, parent.children.length);
    return c;
  });
  remapLinks(nodes, copies);
  return copies;
}

/** Items that follow a master keep following it on a copy of their page (or master page). */
export function keepLinks(doc, page, copy, copies) {
  if (!page.overridden) return;
  const relink = (src, dst) => {
    if (src.fromMaster) doc.set(dst, { fromMaster: clone(src.fromMaster) });
    (src.children || []).forEach((c, i) => relink(c, dst.children[i]));
  };
  doc.set(copy, { overridden: [...page.overridden] });
  page.root.children.forEach((n, i) => relink(n, copies[i]));
}

/** Duplicates a page with all of its content right after the original and rearranges the pasteboard. */
export function duplicatePage(doc, page) {
  let copy;
  doc.tx("Duplicate Page", () => {
    copy = doc.addPage({ w: page.w, h: page.h, bg: page.bg, margins: { ...page.margins }, columns: page.columns, gutter: page.gutter, bleed: page.bleed, masterId: page.masterId, name: t("{name} copy", { name: page.name }) }, doc.pages.indexOf(page) + 1);
    const copies = copyNodes(doc, page.root.children, copy.root);
    keepLinks(doc, page, copy, copies);
    doc.relayoutPages(doc.settings.facing);
  });
  return copy;
}

/** Rearranges the pasteboard when two pages lie on top of each other (a page was added in the middle). */
export function arrangeIfOverlapping(doc) {
  const p = doc.pages;
  const hit = p.some((a, i) => p.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
  if (hit) doc.relayoutPages(doc.settings.facing);
}

export function pageInfo(doc, page) {
  const master = page.masterId && doc.masters.find((m) => m.id === page.masterId);
  return { id: page.id, number: doc.pages.indexOf(page) + 1, name: page.name, width: page.w, height: page.h, layers: page.root.children.length, ...(master && { master: { id: master.id, name: master.name } }) };
}
