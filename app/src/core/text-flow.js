// Text that runs on: new frames and pages for text that does not fit, and the table of contents. Loaded on first use.
//
// A new frame never covers anything: when the next page has something at that place, a new page goes in between.
import { t } from "../i18n/index.js";
import { clone } from "./util.js";
import { createNode, walk } from "./nodes.js";
import { pageBounds } from "./transform.js";
import { addTextNode, docUnit } from "./text-ops.js";
import { getStoryLayout } from "../engine/dl.js";

const MAX_NEW = 300; // frames in one go; more is nearly always a mistake such as a huge font size

/** Whether something of its own stands on `page` inside the rectangle (master items do not count). */
function occupied(page, r) {
  return page.root.children.some((n) => {
    if (n.visible === false) return false;
    const b = pageBounds(n);
    return b && b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y;
  });
}

const layoutOf = (doc, f) => getStoryLayout(doc, f, doc.pages.indexOf(f._page) + 1)?.result;

/** Adds a frame like `last` on the page after it, or on a new page when there is no room. */
function nextFrame(doc, last) {
  const i = doc.pages.indexOf(last._page);
  let page = doc.pages[i + 1];
  if (!page || occupied(page, pageBounds(last))) {
    page = doc.addPage({}, i + 1); // takes size, margins and master from the page before
    doc.relayoutPages(doc.settings.facing);
  }
  const node = createNode("text", {
    name: last.name, storyId: last.storyId, w: last.w, h: last.h, mode: "frame", columns: last.columns, gutter: last.gutter, insets: clone(last.insets), vAlign: last.vAlign,
    m: last.m.slice(), fill: clone(last.fill), linked: true, flowIndex: doc.framesOfStory(last.storyId).length,
  });
  doc.insert(node, page.root, page.root.children.length);
  if (!last.linked) doc.set(last, { linked: true, flowIndex: 0 });
  return node;
}

/** Flows the text of the selected frame on, one frame (`once`) or until all of it is visible. One undo step. */
export function flowText(app, { once = false } = {}) {
  const { doc } = app;
  const start = app.selection.find((n) => n.type === "text" && n.w != null && n.h != null && doc.stories[n.storyId]);
  if (!start) return app.toast(t("Select a text frame first."), "warning");
  let last = doc.framesOfStory(start.storyId).at(-1) || start;
  if (!doc.pages.includes(last._page) || last._parent !== last._page.root) return app.toast(t("Text can only run on from a frame that stands directly on a page, not on a master page or in a group."), "warning", 6000);
  if (!once && !layoutOf(doc, last)?.overflow) return app.toast(t("All of the text is visible already."), "success");
  const pages = doc.pages.length;
  let made = 0;
  let stuck = false;
  doc.tx(once ? "Flow into New Frame" : "Autoflow Text", () => {
    do {
      const node = nextFrame(doc, last);
      const lay = layoutOf(doc, node);
      made++;
      if (!once && !lay.frames.at(-1).lines.length) {
        doc.remove(node); // not even one line fits: more frames would not help
        stuck = true;
        break;
      }
      last = node;
      if (once || !lay.overflow) break;
    } while (made < MAX_NEW);
  });
  const rest = !once && (stuck || layoutOf(doc, last)?.overflow);
  if (once) app.setActivePage(last._page);
  app.select([once ? last : start]);
  if (once) app.cv?.fitPage(last._page);
  if (rest) return app.toast(t("Some text still does not fit. Make the frame larger or the text smaller."), "warning", 6000);
  if (once) return null;
  const n = doc.framesOfStory(start.storyId).length;
  const added = doc.pages.length - pages;
  return app.toast(`${t("Story now spans {n, plural, one {# frame} other {# frames}}.", { n })} ${added ? t("{n, plural, one {# page} other {# pages}} added.", { n: added }) : ""}`.trim(), "success");
}

// ---------------------------------------------------------------- table of contents

const LEVEL = /^(?:heading|überschrift)\s*([1-3])$/i;

function headings(doc, level) {
  const entries = [];
  const seen = new Set();
  doc.pages.forEach((page, pi) => {
    walk(page.root, (n) => {
      if (n.type !== "text" || !n.storyId || seen.has(n.storyId) || n.toc) return;
      seen.add(n.storyId);
      const entry = doc.stories[n.storyId];
      if (!entry) return;
      const lay = getStoryLayout(doc, n, pi + 1);
      entry.story.paragraphs.forEach((p, i) => {
        const lv = level.get(p.styleId);
        const title = lv && p.runs.map((r) => r.text).join("").trim();
        if (!title) return;
        const at = lay?.result.frames.find((fr) => fr.lines.some((l) => l.para === i));
        entries.push({ title, level: lv, page: doc.pages.indexOf(lay?.frames[at?.index]?._page) + 1 || pi + 1 });
      });
    });
  });
  return entries;
}

/** Writes the table of contents: into the one the document has, or on this page, or on a new page if this one is full. */
export function generateToc(app) {
  const { doc } = app;
  const level = new Map(Object.entries(doc.styles.paragraph).flatMap(([id, s]) => (LEVEL.test(s.name) ? [[id, Number(s.name.match(LEVEL)[1])]] : [])));
  if (!level.size) return app.toast(t("The table of contents is made from headings. Open “Styles”, press “Add defaults” and give your headings the style “Heading 1”."), "warning", 8000);
  if (!headings(doc, level).length) return app.toast(t("No heading found. Click into a heading and choose “Heading 1” in “Styles”."), "warning", 6000);
  const u = docUnit(doc);
  let node = null;
  doc.walkAll((n) => void (n.toc && doc.stories[n.storyId] && (node ||= n)));
  const old = node;
  let count = 0;
  doc.tx("Table of Contents", () => {
    if (!node) {
      let { page } = app;
      const m = page.margins || {};
      const r = { x: m.left || 40, y: m.top || 40, w: page.w - (m.left || 40) - (m.right || 40), h: page.h - (m.top || 40) - (m.bottom || 40) };
      if (!doc.pages.includes(page) || occupied(page, r)) {
        page = doc.addPage({}, doc.pages.indexOf(page) + 1);
        doc.relayoutPages(doc.settings.facing);
        app.setActivePage(page);
      }
      node = addTextNode(app, { text: "", ...r, parent: page.root, label: "Table of Contents", defaults: { char: { fontSize: 15 * u }, para: { align: "left" } } });
      doc.set(node, { toc: true, name: t("Table of Contents") });
    }
    // what a person changed in the title stays
    const title = (old && doc.stories[node.storyId].story.paragraphs[0]) || { runs: [{ text: t("Contents"), attrs: { fontSize: 32 * u, fontWeight: 700 } }], attrs: { spaceAfter: 14 * u } };
    const entries = headings(doc, level);
    count = entries.length;
    doc.setStory(node.storyId, {
      paragraphs: [title, ...entries.map((e) => ({
        runs: [{ text: e.title, attrs: e.level === 1 ? { fontWeight: 650 } : {} }, { text: "\t" }, { text: String(e.page) }],
        attrs: { indentLeft: (e.level - 1) * 20 * u, tabs: [{ pos: node.w, align: "right", leader: "." }], lineHeight: 1.5, align: "left" },
      }))],
    }, "Table of Contents");
  });
  app.select([node]);
  const text = old ? t("Table of contents updated: {n, plural, one {# entry} other {# entries}}.", { n: count }) : t("Table of contents with {n, plural, one {# entry} other {# entries}} created. Choose the command again to update it.", { n: count });
  return app.toast(text, "success", 6000);
}

