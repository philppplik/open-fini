// Master items on the canvas: Ctrl+Shift+click (Cmd+Shift on a Mac) makes the one under the pointer editable on this
// page, and the context menu offers what can be done with it. Loaded with the Pages panel, so only layouts have it.
import { registerContextProvider } from "./context-menu/service.js";
import { pick } from "../engine/hit.js";
import { boundsInParent } from "../core/nodes.js";
import { masterItemAt } from "../engine/layout/master-ops.js";
import { t } from "../i18n/index.js";

/** The master item under a canvas event, if no item of the page lies above it. */
function itemUnder(app, ev) {
  const page = ev?.page;
  if (!page?.masterId || !app.doc.pages.includes(page)) return null;
  if (pick(page.root, ev.x, ev.y, 0)) return null;
  const node = masterItemAt(app.doc, page, ev.x, ev.y, boundsInParent);
  return node && { page, node };
}
const edit = (app, { page, node }) => app.run("layout.overrideMasterItems", { pages: page.id, items: [node.id] });

export function initMasterCanvas(app) {
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.shiftKey || !(e.ctrlKey || e.metaKey) || !app.doc || !app.cv?.stage.contains(e.target)) return;
    const hit = itemUnder(app, app.cv.makeEvent(e));
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    edit(app, hit);
  }, true);

  registerContextProvider({
    id: "layout.master-items",
    priority: 90,
    matches: (c) => !!c.app.doc && ["canvas-empty", "canvas-layers", "canvas-text"].includes(c.kind),
    items: (c) => {
      const { app } = c;
      const linked = (c.selection || []).filter((n) => n.fromMaster);
      if (linked.length) return ["layout.restoreMasterItems", "layout.detachMasterItems"];
      const hit = c.kind === "canvas-empty" && itemUnder(app, c.data?.canvasEvent);
      if (!hit) return null;
      const args = { pages: hit.page.id, items: [hit.node.id] };
      const master = hit.node._page;
      return [
        { label: t("Edit “{name}” on This Page", { name: hit.node.name }), icon: "pencil", shortcut: "Mod+Shift+Click", run: () => edit(app, hit) },
        { label: "Hide on This Page", icon: "eye-slash", run: () => app.run("layout.hideMasterItems", args) },
        { label: t("Open Master Page “{name}”", { name: master.name }), icon: "file-earmark-text", run: () => {
          app.setActivePage(master);
          app.cv?.fitPage(master);
        } },
      ];
    },
  });
}
