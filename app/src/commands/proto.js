// Commands of the Proto Studio (docs/proto-studio.md): menus (studios/proto.js ▸ PROTO_MENUS), the canvas context
// menu, the command palette and the keyboard shortcuts. Registered lazily by proto/host.js the first time the studio
// shows, so nothing here is start-up code. Keys that act on the canvas only (arrows, Tab, Enter, Escape, Space, +, −,
// Shift+0/1/2) are handled by the workspace while the canvas has focus; the shortcuts of those commands document them.
import { t, N_ } from "../i18n/index.js";
import { roots as rootIds, pageList } from "../engine/proto/tree.js";
import { isContainer, field } from "../engine/proto/schema.js";
import * as E from "../proto/tools/edit.js";
import * as V from "../proto/tools/vector.js";
import * as P from "../proto/panels/model.js";
import { lockedSet } from "../proto/tools/common.js";

let done = false;

export function registerProtoCommands(app) {
  if (done) return;
  done = true;
  const on = (a) => a.studio === "proto" && !!a.protoUI;
  const ws = () => app.protoUI;
  const editable = (a) => on(a) && !a.protoUI.readOnly;
  const hasSel = (a) => editable(a) && a.protoUI.selection.length > 0;
  const single = (a) => hasSel(a) && a.protoUI.selection.length === 1;
  const node = (a) => a.protoUI.model().nodes[a.protoUI.selection[0]];
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, studios: ["proto"], enabled: on, ...extra });
  const runOp = (op, label) => ws().apply(op, label);
  const sel = () => ws().selection;
  const model = () => ws().model();

  // tools (single keys while no text field has focus)
  const tool = (id, label, key, icon) => def(`proto.tool.${id}`, label, () => ws().tools.set(id), { icon, shortcut: key, checked: (a) => on(a) && (a.protoUI.tool === id || (id === "move" && a.protoUI.tool === "connect")) });
  tool("move", "Move Tool", "V", "cursor");
  tool("frame", N_("Frame Tool"), "F", "hash");
  tool("rect", N_("Rectangle Tool"), "R", "square");
  tool("ellipse", N_("Ellipse Tool"), "O", "circle");
  tool("shape", N_("Shape Tool"), "Shift+S", "pentagon");
  tool("line", N_("Line Tool"), "L", "slash-lg");
  tool("pen", N_("Pen Tool"), "P", "vector-pen");
  tool("pencil", N_("Pencil Tool"), "Shift+P", "pencil");
  tool("text", N_("Text Tool"), "T", "fonts");
  tool("image", N_("Image Tool"), "Shift+Mod+K", "image");
  tool("hand", "Hand Tool", "H", "hand-index");
  tool("zoom", N_("Zoom Tool"), "Z", "zoom-in");
  tool("comment", "Comment Tool", "C", "chat-quote");

  // insert
  def("proto.addFrame", "Desktop Frame", () => ws().addFrame("desktop"), { icon: "display", enabled: editable });
  def("proto.addLaptopFrame", "Laptop Frame", () => ws().addFrame("laptop"), { icon: "laptop", enabled: editable });
  def("proto.addTabletFrame", "Tablet Frame", () => ws().addFrame("tablet"), { icon: "tablet", enabled: editable });
  def("proto.addPhoneFrame", "Phone Frame", () => ws().addFrame("phone"), { icon: "phone", enabled: editable });
  def("proto.addWatchFrame", "Watch Frame", () => ws().addFrame("watch"), { icon: "stopwatch", enabled: editable });
  def("proto.addPage", "New Page", () => addPage(), { icon: "file-earmark-plus", enabled: editable });
  // import (task T8: proto/paste.js and engine/proto/import/)
  const paste = () => import("../proto/paste.js");
  def("proto.import", "Import into Proto…", () => paste().then((P) => P.chooseAndImport(ws(), app)), { icon: "box-arrow-in-down", enabled: editable, hideOutside: true });
  // Figma plugins (proto/plugins/host.js, engine/proto/plugins/; docs/figma-plugins.md)
  const plugins = () => import("../proto/plugins/host.js");
  def("proto.plugins", "Plugins…", () => plugins().then((P) => P.openPlugins(app, ws())), { icon: "puzzle", enabled: editable });
  def("proto.plugins.runLast", "Run Last Plugin", () => plugins().then((P) => P.runLast(app, ws())), { icon: "play-circle", enabled: editable });
  def("proto.plugins.installFolder", "Install Plugin from Folder…", () => plugins().then((P) => P.installFromFolder(app)), { icon: "folder-plus", enabled: on });
  def("proto.plugins.installZip", "Install Plugin from ZIP…", () => plugins().then((P) => P.installFromZip(app)), { icon: "file-zip", enabled: on });
  def("proto.plugins.dev", "Run Plugin from Folder (Development)…", () => plugins().then((P) => P.runFromFolder(app, ws())), { icon: "code-slash", enabled: editable });
  def("proto.plugins.stop", "Stop Plugin", () => plugins().then((P) => P.stopPlugin()), { icon: "stop-fill", enabled: on });
  def("proto.placeImage", "Image…", () => paste().then((P) => P.chooseImages(ws(), app)), { icon: "image", enabled: editable });

  // edit
  def("proto.copy", "Copy", () => ws().copy(), { icon: "copy", enabled: (a) => on(a) && a.protoUI.selection.length > 0, shortcut: "Mod+C" });
  def("proto.cut", "Cut", () => ws().cut(), { icon: "scissors", enabled: hasSel, shortcut: "Mod+X" });
  def("proto.paste", "Paste", () => ws().paste(), { icon: "clipboard", enabled: (a) => editable(a) && a.protoUI.canPaste, shortcut: "Mod+V" });
  def("proto.duplicate", "Duplicate", () => ws().duplicateSelection(), { icon: "copy", enabled: hasSel, shortcut: "Mod+D" });
  def("proto.delete", "Delete", () => ws().deleteSelection(), { icon: "trash", enabled: hasSel, shortcut: "Delete" });
  def("proto.selectAll", "Select All", () => ws().selectAll(), { shortcut: "Mod+A" });
  def("proto.deselect", "Deselect", () => ws().clear(), { enabled: (a) => on(a) && a.protoUI.selection.length > 0 });
  def("proto.selectParent", "Select Parent", () => ws().selectParent(), { enabled: (a) => on(a) && a.protoUI.selection.length > 0, shortcut: "Shift+Enter" });
  def("proto.selectChildren", "Select Children", () => ws().selectChildren(), { enabled: (a) => on(a) && a.protoUI.selection.length > 0 });
  def("proto.rename", "Rename", () => ws().rename(sel()[0]), { icon: "input-cursor-text", enabled: single, shortcut: "F2" });
  def("proto.editText", "Edit Text", () => ws().editText(sel()[0]), { icon: "fonts", enabled: (a) => single(a) && node(a)?.type === "text" });

  // object: layout
  def("proto.autoLayout", "Add Auto Layout", () => runOp(E.autoLayout(model(), sel(), "flex", ws().box), t("Auto layout")), { icon: "layout-three-columns", enabled: hasSel, shortcut: "Shift+A" });
  def("proto.gridLayout", "Add Grid Layout", () => runOp(E.autoLayout(model(), sel(), "grid", ws().box), t("Grid layout")), { icon: "grid-3x3", enabled: hasSel, shortcut: "Mod+Alt+G" });
  def("proto.removeAutoLayout", "Remove Auto Layout", () => runOp(E.batch(sel().map((id) => E.removeAutoLayout(model(), id, ws().box))), t("Remove auto layout")), {
    enabled: (a) => hasSel(a) && a.protoUI.selection.some((id) => ["flex", "grid"].includes(field(a.protoUI.model().nodes[id], "layout")?.type)),
    shortcut: "Alt+Shift+A",
  });
  def("proto.group", "Group Selection", () => runOp(E.group(model(), sel()), t("Group")), { icon: "bounding-box", enabled: hasSel, shortcut: "Mod+G" });
  def("proto.ungroup", "Ungroup", () => ungroup(), { enabled: (a) => hasSel(a) && a.protoUI.selection.some((id) => isContainer(a.protoUI.model().nodes[id]?.type)), shortcut: "Mod+Shift+G" });

  // vectors (tools/vector.js, tools/vedit.js)
  const canBool = (a) => hasSel(a) && !!V.booleanOp(a.protoUI.model(), a.protoUI.selection, "union") ;
  const outlined = (a) => hasSel(a) && a.protoUI.selection.some((id) => V.OUTLINED.includes(a.protoUI.model().nodes[id]?.type));
  const pickNew = (res) => {
    const made = (res?.ids || []).filter((id) => model().nodes[id]);
    if (made.length) ws().select(made);
  };
  def("proto.editVector", "Edit Vector", () => ws().editVector(sel()[0]), { icon: "bezier2", enabled: (a) => single(a) && V.canEdit(node(a)) });
  for (const [bool, label, icon, key] of [["union", "Union", "union", "U"], ["subtract", "Subtract", "subtract", "S"], ["intersect", "Intersect", "intersect", "I"], ["exclude", "Exclude", "exclude", "E"]])
    def(`proto.bool.${bool}`, label, () => pickNew(runOp(V.booleanOp(model(), sel(), bool), t("Boolean group"))), { icon, enabled: canBool, shortcut: `Alt+Shift+${key}`, checked: (a) => single(a) && node(a)?.bool === bool });
  def("proto.flatten", "Flatten", () => pickNew(runOp(V.flattenOp(model(), sel()), t("Flatten"))), { icon: "layers", enabled: outlined, shortcut: "Mod+E" });
  def("proto.outlineStroke", "Outline Stroke", () => pickNew(runOp(V.outlineStrokeOp(model(), sel()), t("Outline stroke"))), { icon: "border-width", enabled: outlined, shortcut: "Alt+Shift+O" });
  const pathFn = (fn, label, args = {}) => async () => {
    const op = await V.pathFnOp(model(), sel(), fn, args);
    if (op) runOp(op, t(label));
    else app.toast(t("Nothing is left of the path."), "warning");
  };
  def("proto.path.offset", "Offset Path…", async () => {
    const { promptDialog } = await import("../ui/dialogs.js");
    const v = await promptDialog({ title: t("Offset Path"), label: t("Distance in px (negative: inwards)"), value: "8" });
    const distance = Number(String(v ?? "").replace(",", "."));
    if (v != null && Number.isFinite(distance) && distance) await pathFn("offset", N_("Offset path"), { distance })();
  }, { enabled: outlined });
  def("proto.path.simplify", "Simplify Path", pathFn("simplify", N_("Simplify path"), { tolerance: 1 }), { enabled: outlined });
  def("proto.path.smooth", "Smooth Path", pathFn("smooth", N_("Smooth path")), { enabled: outlined });
  def("proto.path.reverse", "Reverse Path", pathFn("reverse", N_("Reverse path")), { enabled: outlined });
  def("proto.path.pixel", "Align to Pixel Grid", pathFn("pixel", N_("Align to pixel grid")), { enabled: outlined });
  def("proto.copySvg", "Copy as SVG", async () => {
    const svg = (await import("../proto/tools/svg-out.js")).selectionSvg(model(), sel());
    if (!svg) return app.toast(t("Select shapes or vectors with the same parent."), "warning");
    await navigator.clipboard.writeText(svg);
    app.toast(t("SVG copied."), "success");
  }, { icon: "filetype-svg", enabled: (a) => on(a) && a.protoUI.selection.length > 0 });

  // object: components (T6)
  const inst = (a) => single(a) && node(a)?.type === "instance";
  const pick = (res) => res?.ids?.[0] && ws().select([res.ids[0]]);
  def("proto.createComponent", "Create Component", () => pick(runOp(P.componentOp(model(), sel()), t("Create component"))), { icon: "grid", enabled: (a) => hasSel(a) && P.canCreateComponent(a.protoUI.model(), a.protoUI.selection), shortcut: "Mod+Alt+K" });
  def("proto.combineVariants", "Combine as Variants", () => pick(runOp(P.combineOp(model(), sel()), t("Combine as variants"))), { icon: "collection", enabled: (a) => hasSel(a) && P.canCombine(a.protoUI.model(), a.protoUI.selection) });
  def("proto.goToMain", "Go to Main Component", () => ws().goTo(P.mainOf(model(), sel()[0])?.id), { icon: "box-arrow-up-right", enabled: (a) => on(a) && a.protoUI.selection.length === 1 && !!P.mainOf(a.protoUI.model(), a.protoUI.selection[0]) });
  def("proto.resetInstance", "Reset Overrides", () => runOp({ op: "instance.reset", id: sel()[0] }, t("Reset overrides")), { icon: "arrow-counterclockwise", enabled: inst });
  def("proto.detachInstance", "Detach Instance", () => runOp({ op: "instance.detach", ids: sel().filter((id) => model().nodes[id]?.type === "instance") }, t("Detach instance")), { icon: "scissors", enabled: (a) => hasSel(a) && a.protoUI.selection.some((id) => a.protoUI.model().nodes[id]?.type === "instance"), shortcut: "Mod+Alt+B" });

  // object: order, visibility, lock
  const order = (where, label) => () => runOp(E.reorder(model(), sel(), where), t(label));
  def("proto.bringToFront", "Bring to Front", order("front", N_("Bring to front")), { enabled: hasSel, shortcut: "Mod+Shift+]" });
  def("proto.bringForward", "Bring Forward", order("forward", N_("Bring forward")), { enabled: hasSel, shortcut: "Mod+]" });
  def("proto.sendBackward", "Send Backward", order("backward", N_("Send backward")), { enabled: hasSel, shortcut: "Mod+[" });
  def("proto.sendToBack", "Send to Back", order("back", N_("Send to back")), { enabled: hasSel, shortcut: "Mod+Shift+[" });
  def("proto.toggleVisible", "Show/Hide", () => {
    const m = model();
    const show = sel().some((id) => m.nodes[id]?.visible === false);
    runOp(E.setFields(m, sel(), { visible: show }), show ? t("Show layers") : t("Hide layers"));
  }, { icon: "eye", enabled: hasSel, shortcut: "Mod+Shift+H" });
  def("proto.toggleLock", "Lock/Unlock", () => {
    const m = model();
    const unlock = sel().some((id) => m.nodes[id]?.locked);
    runOp(E.setFields(m, sel(), { locked: !unlock }), unlock ? t("Unlock layers") : t("Lock layers"));
    if (!unlock) ws().clear();
  }, { icon: "lock", enabled: hasSel, shortcut: "Mod+Shift+L" });

  // view
  def("proto.zoomIn", "Zoom In", () => ws().zoomIn(), { icon: "zoom-in" });
  def("proto.zoomOut", "Zoom Out", () => ws().zoomOut(), { icon: "zoom-out" });
  def("proto.zoom100", "Actual Size", () => ws().zoomTo(1), { shortcut: "Shift+0" });
  def("proto.zoomFit", "Zoom to Fit", () => ws().zoomToFit(), { icon: "arrows-expand", shortcut: "Shift+1" });
  def("proto.zoomSelection", "Zoom to Selection", () => ws().zoomToSelection(), { enabled: (a) => on(a) && a.protoUI.selection.length > 0, shortcut: "Shift+2" });

  // rulers, guides and layout grids (proto/rulers.js; which aids show is view state, guides and grids are in the model)
  const aid = (kind) => (a) => on(a) && !!a.protoUI.rulers?.shown(kind);
  def("proto.toggleRulers", "Rulers", () => ws().rulers.toggle("rulers"), { icon: "rulers", shortcut: "Shift+R", checked: aid("rulers") });
  def("proto.toggleGuides", "Guides", () => ws().rulers.toggle("guides"), { icon: "distribute-horizontal", checked: aid("guides") });
  def("proto.toggleLayoutGrids", "Layout Grids", () => ws().rulers.toggle("grids"), { icon: "layout-three-columns", shortcut: "Mod+Shift+4", checked: aid("grids") });
  def("proto.clearGuides", "Clear Guides", () => ws().rulers.clearGuides(), { icon: "x-lg", enabled: (a) => editable(a) && hasGuides(a) });
  def("proto.addLayoutGrid", "Add Layout Grid", () => addLayoutGrid(), { icon: "grid-3x3", enabled: (a) => single(a) && ["frame", "component"].includes(node(a)?.type) });

  function hasGuides(a) {
    const m = a.protoUI.model();
    if ((m.pages[a.protoUI.page]?.guides || []).length) return true;
    return Object.values(m.nodes).some((n) => n.page === a.protoUI.page && (n.guides || []).length);
  }
  function addLayoutGrid() {
    const n = model().nodes[sel()[0]];
    const w = n?.w?.mode === "fixed" ? n.w.value : 1440;
    // 12 columns on desktop widths, 8 on tablets, 4 on phones
    const g = w >= 1024 ? { count: 12, gutter: 24, margin: 80 } : w >= 600 ? { count: 8, gutter: 20, margin: 32 } : { count: 4, gutter: 16, margin: 16 };
    runOp({ op: "node.update", id: n.id, set: { grids: [...(n.grids || []), { type: "columns", ...g, align: "stretch", color: "#ff3b3b1a", visible: true }] } }, t("Add layout grid"));
    if (!ws().rulers.shown("grids")) ws().rulers.toggle("grids");
  }

  // prototype (T9)
  const mode = (m) => (a) => on(a) && a.protoUI.mode === m;
  def("proto.modeDesign", "Design Mode", () => ws().setMode("design"), { icon: "palette", checked: mode("design") });
  def("proto.modePrototype", "Prototype Mode", () => ws().setMode("prototype"), { icon: "bezier2", checked: mode("prototype") });
  def("proto.togglePrototype", "Switch Design and Prototype Mode", () => ws().setMode(ws().mode === "prototype" ? "design" : "prototype"), { shortcut: "Shift+E" });
  def("proto.play", "Preview Prototype", () => ws().play({}), { icon: "play-circle", shortcut: "Mod+Alt+Enter" });
  def("proto.playWindow", "Preview in New Window", () => ws().play({ window: true }), { icon: "box-arrow-up-right" });
  def("proto.exportPrototype", "Export Prototype as HTML…", () => import("../proto/panels/code.js").then((m) => m.downloadPrototype(ws())).catch((e) => app.toast?.(e?.message || String(e), "warning", 6000)), { icon: "filetype-html" });
  def("proto.exportImage", "Export Image…", (_a, format) => import("../proto/export-image.js").then((m) => m.exportImageDialog(ws(), format)).catch((e) => app.toast?.(e?.message || String(e), "warning", 6000)), { icon: "image" });
  def("proto.addFlow", "Add Flow Starting Point", () => addFlow(), { icon: "signpost-split", enabled: (a) => editable(a) && Object.values(a.protoUI.model().nodes).some((n) => n.parent == null && n.page === a.protoUI.page) });

  // Code studio link (T14: proto/code-link.js)
  const link = () => import("../proto/code-link.js");
  const linked = (a) => on(a) && !!a.protoUI.model().code?.project;
  const toast = (e) => app.toast?.(e?.message || String(e), "warning", 6000);
  const ctl = async () => (await link()).linkFor(app, app.doc);
  def("proto.linkCode", "Link to Code Project…", () => link().then((m) => m.linkDialog(app, app.doc)).catch(toast), { icon: "link-45deg", enabled: editable });
  def("proto.syncCode", "Sync with Code Project", () => ctl().then((c) => c.syncNow({ interactive: true })).catch(toast), { icon: "arrow-repeat", enabled: linked });
  def("proto.resolveCode", "Resolve Code Link Conflicts…", () => ctl().then((c) => c.resolve()).catch(toast), { enabled: linked });
  def("proto.openInCode", "Open in Code", () => ctl().then((c) => c.openInCode(sel()[0])).catch(toast), { icon: "code-slash", enabled: (a) => linked(a) && a.protoUI.selection.length === 1 });
  def("proto.refreshFromCode", "Update Layer from Code", () => ctl().then((c) => c.refreshFromCode(sel()[0])).catch(toast), { icon: "box-arrow-in-down", enabled: (a) => linked(a) && !a.protoUI.readOnly && a.protoUI.selection.length === 1 && !!a.protoUI.model().code?.links?.[a.protoUI.selection[0]] });
  def("proto.linkSelection", "Link Selection to Code", () => ctl().then((c) => c.setLinked(sel(), true)).catch(toast), { enabled: (a) => linked(a) && hasSel(a) && a.protoUI.selection.some((id) => !a.protoUI.model().code?.links?.[id]) });
  def("proto.unlinkSelection", "Unlink Selection from Code", () => ctl().then((c) => c.setLinked(sel(), false)).catch(toast), { enabled: (a) => linked(a) && hasSel(a) && a.protoUI.selection.some((id) => !!a.protoUI.model().code?.links?.[id]) });

  function addFlow() {
    const w = ws();
    const m = w.model();
    let n = w.selection[0] ? m.nodes[w.selection[0]] : null;
    while (n && n.parent != null) n = m.nodes[n.parent];
    n ||= Object.values(m.nodes).find((x) => x.parent == null && x.page === w.page);
    if (!n) return;
    const count = (m.pages[w.page]?.flows || []).length + 1;
    w.apply({ op: "flow.create", start: n.id, page: w.page, name: t("Flow {n}", { n: count }) }, t("Add flow"));
  }

  function addPage() {
    const w = ws();
    const res = w.apply({ op: "page.create", name: t("Page {n}", { n: pageList(w.model()).length + 1 }) }, t("Add page"));
    if (res?.ids?.[0]) w.setPage(res.ids[0]);
  }

  function ungroup() {
    const m = model();
    const ids = rootIds(m, sel()).filter((id) => isContainer(m.nodes[id]?.type) && !lockedSet(m).has(id));
    const kids = ids.flatMap((id) => [...(m.nodes[id] ? Object.values(m.nodes).filter((n) => n.parent === id).map((n) => n.id) : [])]);
    const op = E.batch(ids.map((id) => E.ungroup(m, id, ws().box)));
    if (runOp(op, t("Ungroup"))) ws().select(kids);
  }

  app.emit("commands");
}
