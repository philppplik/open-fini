// Shared parts of the Layout journeys: a small document, points on any page, menus, and save and reopen.
import { installState } from "./lib.mjs";

/** An empty layout with `pages` pages of 600 x 800 px, the Pages panel in front. */
export async function newLayout(j, pages = 4, { dpi = 96 } = {}) {
  await installState(j);
  await j.eval(async (n, d) => {
    await window.jt.tool("new_document", { name: "Layout", width: 600, height: 800, studio: "layout" });
    const { doc } = window.openfini;
    doc.dpi = d;
    for (let i = 1; i < n; i++) await window.jt.tool("add_page", {});
    window.openfini.setActivePage(doc.pages[0]);
    window.openfini.cv.fitPage(doc.pages[0]);
  }, pages, dpi);
  await openTab(j, "pages");
}
/** Brings a panel of the dock to the front by its id. */
export async function openTab(j, id) {
  await j.eval((x) => window.openfini.dock.showPanel(x), id);
  await j.settle();
}
/** A point on page `i` (0 = first) as window pixels. */
export const onPage = (j, i, x, y) => j.eval((n, px, py) => {
  const app = window.openfini;
  const [sx, sy] = app.pageToScreen(px, py, app.doc.pages[n]);
  const r = app.cv.stage.getBoundingClientRect();
  return { x: r.left + sx, y: r.top + sy };
}, i, x, y);
/** Saves to .ofini bytes and opens them as a new document, as after a restart. */
export async function reopen(j) {
  await j.eval(async () => {
    const app = window.openfini;
    const { saveOfini, loadOfini } = await import("/src/core/ofini.js");
    app.openDoc(await loadOfini(new Uint8Array(await saveOfini(app.doc))));
    await window.jt.quiet();
  });
  await j.settle();
}
/** The texts each page shows, its own and those of its master, in order from top to bottom. */
export const pageTexts = (j) => j.eval(async () => {
  const { pageMasterItems } = await import("/src/engine/layout/master-ops.js");
  const { plainText } = await import("/src/engine/layout/text-model.js");
  const { doc } = window.openfini;
  const say = (n) => plainText(doc.stories[n.storyId].story).trim();
  return doc.pages.map((p) => {
    const nodes = [...pageMasterItems(doc, p).filter((x) => x.state === "master").map((x) => x.node), ...p.root.children];
    return nodes.filter((n) => n.type === "text").sort((a, b) => a.m[5] - b.m[5]).map(say).join(" / ");
  });
});
