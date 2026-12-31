// Master pages on the canvas. While one is open, a bar above it says so, counts its pages and leads back; Escape with
// nothing selected leads back as well. On a page, a double-click or a right-click on a master item offers what can be
// done with it, and Ctrl+Shift+click (Cmd+Shift on a Mac) makes it editable there at once. Loaded with the Pages panel.
import { registerContextProvider, openContextMenu } from "./context-menu/service.js";
import { h } from "../core/util.js";
import { button } from "./controls.js";
import { pick } from "../engine/hit.js";
import { boundsInParent, walk } from "../core/nodes.js";
import { overflowMark } from "./canvas-view.js";
import { masterItemAt } from "../engine/layout/master-ops.js";
import { masterChain } from "../engine/layout/masters.js";
import { t } from "../i18n/index.js";

/** The master item under a canvas event, if no item of the page lies above it. */
function itemUnder(app, ev) {
  const page = ev?.page;
  if (!page?.masterId || !app.doc.pages.includes(page)) return null;
  if (pick(page.root, ev.x, ev.y, 0)) return null;
  const node = masterItemAt(app.doc, page, ev.x, ev.y, boundsInParent);
  return node && { page, node };
}
// the names master-ops.js gives to header and footer; shown translated, kept in English in the file for the tools
const N_ = (s) => s;
export const ITEM_NAMES = [N_("Header"), N_("Header left"), N_("Header center"), N_("Header right"), N_("Footer"), N_("Footer left"), N_("Footer center"), N_("Footer right"), N_("Page number")];
const cameFrom = new WeakMap(); // document → the page that was open before a master page
export const isMaster = (app, page = app.page) => !!page && !!app.doc?.masters?.includes(page);

function show(app, page) {
  app.setActivePage(page);
  app.cv?.fitPage(page);
}
/** Opens a master page: the given one, else the one of this page, else the first; without any it offers a new one. */
export function openMaster(app, master) {
  const { doc, page } = app;
  const m = master || doc.masters.find((x) => x.id === page?.masterId) || doc.masters[0];
  return m ? show(app, m) : app.run("doc.addMaster");
}
/** Back to the page that was open before. */
export function closeMaster(app) {
  const { doc } = app;
  const last = cameFrom.get(doc);
  show(app, doc.pages.includes(last) ? last : doc.pages[0]);
}

function masterBar(app) {
  const text = h("span.of-masterbar__text", { role: "status" });
  const el = h("div.of-masterbar", { role: "group", "aria-label": t("Master page"), hidden: true }, h("sl-icon", { name: "layers" }), text, button(t("Done editing master"), () => closeMaster(app), { variant: "primary" }));
  document.querySelector(".of-canvasarea")?.append(el);
  const update = () => {
    const { doc, page } = app;
    if (doc?.pages.includes(page)) cameFrom.set(doc, page);
    el.hidden = !isMaster(app) || app.studio !== "layout";
    if (el.hidden) return;
    const n = doc.pages.filter((p) => masterChain(doc, p).includes(page)).length;
    const words = `${t("You are editing the master page “{name}”.", { name: page.name })} ${n ? t("Changes appear on {n, plural, one {# page} other {# pages}}.", { n }) : t("No page uses it yet.")}`;
    if (text.textContent !== words) text.textContent = words;
  };
  for (const ev of ["doc", "page", "docchange", "studio", "locale"]) app.on(ev, update);
  update();
}

const edit = (app, { page, node }) => app.run("layout.overrideMasterItems", { pages: page.id, items: [node.id] });

function itemMenu(app, hit) {
  const args = { pages: hit.page.id, items: [hit.node.id] };
  const master = hit.node._page;
  return [
    { label: t("Edit “{name}” on This Page", { name: ITEM_NAMES.includes(hit.node.name) ? t(hit.node.name) : hit.node.name }), icon: "pencil", shortcut: "Mod+Shift+Click", run: () => edit(app, hit) },
    { label: "Hide on This Page", icon: "eye-slash", run: () => app.run("layout.hideMasterItems", args) },
    { label: t("Open Master Page “{name}”", { name: master.name }), icon: "file-earmark-text", run: () => openMaster(app, master) },
  ];
}

export function initMasterCanvas(app) {
  masterBar(app);
  document.addEventListener("dblclick", (e) => {
    if (!app.doc || app.tool?.id !== "move" || !app.cv?.stage.contains(e.target)) return;
    const hit = itemUnder(app, app.cv.makeEvent(e));
    if (hit) openContextMenu(app, { kind: "layout-master-item", x: e.clientX, y: e.clientY, event: e, data: hit, base: itemMenu(app, hit) });
  });
  // the red plus of a text frame: what can be done with the text that does not fit
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || app.studio !== "layout" || !["move", "node", "text", "frame-text"].includes(app.tool?.id) || !app.cv?.stage.contains(e.target)) return;
    const { sx, sy } = app.cv.makeEvent(e);
    let frame = null;
    for (const p of app.doc.pages.includes(app.page) ? app.doc.pages : [app.page]) {
      walk(p.root, (n) => {
        const at = overflowMark(app, n);
        if (at && Math.abs(at[0] - sx) < 10 && Math.abs(at[1] - sy) < 10) frame = n;
      });
    }
    if (!frame) return;
    e.preventDefault();
    e.stopPropagation();
    app.select([frame]);
    openContextMenu(app, { kind: "layout-overflow", x: e.clientX, y: e.clientY, event: e, data: frame, base: ["layout.autoflow", "layout.addFlowFrame"] });
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !isMaster(app) || app.studio !== "layout") return;
    // Escape first ends what is in progress: typing, a tool, a selection, an open menu or dialog
    if (app.textEditor || app.selection.length || app.state.group || app.cv?.drag || app.tool?.id !== "move") return;
    if (e.target.closest?.("input, textarea, select, sl-input, sl-select, sl-menu, [contenteditable]") || document.querySelector("sl-dialog[open], sl-dropdown[open]")) return;
    e.preventDefault();
    e.stopPropagation();
    closeMaster(app);
  }, true);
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
      return itemMenu(app, hit);
    },
  });
}
