// Text that fills itself in: page number, page count, date, document and page name, and running headings. A run with
// `attrs.field` shows the value for the page it is drawn on (text-layout.js); on a master page that is every page.
import { localeTag } from "../../i18n/index.js";
import { walk } from "../../core/nodes.js";

const NONE = new Set();
const cache = new WeakMap(); // stories are replaced, never changed in place

/** Names of the fields in a story. */
export function fieldsOf(story) {
  if (!story) return NONE;
  let out = cache.get(story);
  if (!out) {
    out = NONE;
    for (const p of story.paragraphs || []) for (const r of p.runs || []) if (r.attrs?.field) (out === NONE ? (out = new Set()) : out).add(r.attrs.field);
    cache.set(story, out);
  }
  return out;
}

const HEADING = /^(heading|title|überschrift|titel)/i;
/**
 * The text of the first heading on a page, or the last one before it, like a running header in a book.
 * Field "heading" takes every paragraph style named Heading or Title, "heading:<style id>" one style.
 */
function runningHeading(doc, pageNo, field, layout) {
  const id = field.slice(8);
  const styles = new Set(id ? [id] : Object.keys(doc.styles.paragraph).filter((k) => HEADING.test(doc.styles.paragraph[k].name || k)));
  if (!styles.size) return "";
  for (let i = Math.min(pageNo, doc.pages.length) - 1; i >= 0; i--) {
    const found = [];
    walk(doc.pages[i].root, (n) => {
      const story = n.type === "text" && n.visible !== false && doc.stories[n.storyId]?.story;
      if (!story || !story.paragraphs.some((p) => styles.has(p.styleId)) || fieldsOf(story).size) return;
      const lay = layout(doc, n, i + 1);
      for (const l of lay?.result.frames[lay.index]?.lines || []) {
        const p = story.paragraphs[l.para];
        if (styles.has(p?.styleId) && l.lineInPara === 0) found.push({ y: n.m[5] + l.y, text: p.runs.map((r) => r.text).join("") });
      }
    });
    found.sort((a, b) => a.y - b.y);
    // on the page itself the first heading counts; from an earlier page the last one still applies
    if (found.length) return (i === pageNo - 1 ? found[0] : found.at(-1)).text.replace(/\s+/g, " ").trim();
  }
  return "";
}

/** Values of the used fields on page `pageNo`; `layout` is getStoryLayout (engine/dl.js). */
export function fieldValues(doc, pageNo, used, layout) {
  const out = { pageNumber: String(pageNo), pageCount: String(doc.pages.length), date: new Date().toLocaleDateString(localeTag()), docName: doc.name, pageName: doc.pages[pageNo - 1]?.name || "" };
  for (const f of used) if (/^heading(:|$)/.test(f)) out[f] = runningHeading(doc, pageNo, f, layout);
  return out;
}
