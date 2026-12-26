// Commands of the Presentation app (Office Suite kind "slides"): menus (studios/office.js OFFICE_MENUS with officeKinds
// ["slides"]), the ribbon, context menus and the editor keys run these. Registered lazily the first time the app loads
// (office/slides/app.js), so nothing here is start-up code. Shortcuts shown in menus are handled by the slide canvas
// itself (office/slides/view.js ▸ onKey), because the word processor owns the same keys in the Office studio.
import { registerContextProvider } from "../ui/context-menu/index.js";
import * as M from "../office/slides/model.js";
import * as O from "../office/slides/objects.js";
import { N_, t } from "../i18n/index.js";

const S = ["office"];
let done = false;

export function registerSlidesCommands(app) {
  if (done) return;
  done = true;
  const on = (a) => a.studio === "office" && a.officeUI?.kind === "slides";
  const v = () => app.officeUI;
  const hasSel = (a) => on(a) && a.officeUI.sel.size > 0;
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, studios: S, enabled: on, ...extra });
  const deckOp = (label, fn) => () => {
    const view = v();
    view.commit(label, fn(view.deck, view.slide, view));
  };

  const PICTURES = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
  const pickFile = async (name, extensions) => (await (await import("../platform/index.js")).platform.openFiles({ accept: [{ name, extensions }] }))?.[0];

  // ---- slides
  def("slides.newSlide", "New Slide", (a, o) => {
    const view = v();
    const r = M.addSlide(view.deck, { layout: o?.layout || (view.slide.layout === "title" ? "title-content" : view.slide.layout), after: view.slide.id });
    view.commit("New Slide", r.deck);
    view.goTo(r.id);
  }, { icon: "plus-lg", shortcut: "Mod+M" });
  def("slides.duplicateSlide", "Duplicate Slide", () => {
    const view = v();
    let deck = view.deck, id = null;
    for (const s of view.slideIds()) ({ deck, id } = M.duplicateSlide(deck, s));
    view.commit("Duplicate Slide", deck);
    view.goTo(id);
  }, { icon: "files" });
  def("slides.deleteSlide", "Delete Slide", deckOp("Delete Slide", (d, s, view) => M.deleteSlides(d, view.slideIds())), { icon: "trash" });
  def("slides.hideSlide", "Hide Slide in Show", deckOp("Hide Slide", (d, s, view) => view.slideIds().reduce((x, id) => M.updateSlide(x, id, { hidden: !s.hidden }), d)), { icon: "eye-slash", checked: (a) => on(a) && !!a.officeUI.slide.hidden });
  def("slides.moveUp", "Move Slide Up", deckOp("Move Slide", (d, s) => M.moveSlides(d, [s.id], Math.max(0, M.slideIndex(d, s.id) - 1))), { icon: "arrow-up" });
  def("slides.moveDown", "Move Slide Down", deckOp("Move Slide", (d, s) => M.moveSlides(d, [s.id], M.slideIndex(d, s.id) + 1)), { icon: "arrow-down" });
  def("slides.layout", "Apply Layout", (a, o) => v().commit("Apply Layout", M.applyLayout(v().deck, v().slide.id, o?.layout || "title-content")), { icon: "layout-split" });
  def("slides.background", "Slide Background", (a, o) => v().commit("Slide Background", M.updateSlide(v().deck, v().slide.id, { background: o?.gradient ? { gradient: o.gradient } : o?.color ? { color: o.color } : null })), { icon: "paint-bucket" });
  def("slides.backgroundImage", "Background Picture…", async () => {
    const f = await pickFile("Images", PICTURES);
    if (f) await (await import("../office/slides/insert.js")).setBackgroundPicture(v(), f.bytes, f.name);
  }, { icon: "image" });
  def("slides.backgroundVideo", "Background Video…", async () => {
    const f = await pickFile("Videos", ["mp4", "webm", "m4v"]);
    if (f) await (await import("../office/slides/insert.js")).setBackgroundVideo(v(), f.bytes, f.name);
  }, { icon: "film" });
  def("slides.backgroundAll", "Use This Background on All Slides", deckOp("Slide Background", (d, s) => ({ ...d, slides: d.slides.map((x) => M.normSlide({ ...x, background: s.background })) })), { icon: "files", enabled: (a) => on(a) && !M.isPseudo(a.officeUI.cur) });
  def("slides.transition", "Slide Transition", (a, o) => v().commit("Transition", v().slideIds().reduce((d, id) => M.updateSlide(d, id, (s) => ({ transition: { ...s.transition, ...(o?.type === "morph" && s.transition.duration < 0.8 ? { duration: 0.8 } : {}), ...(o || { type: "none" }) } })), v().deck)), { icon: "collection" });
  def("slides.transitionAll", "Use This Transition on All Slides", deckOp("Transition", (d, s) => ({ ...d, slides: d.slides.map((x) => ({ ...x, transition: { ...s.transition } })) })), { icon: "files" });
  def("slides.section", "Section…", async () => {
    const view = v();
    const { promptDialog } = await import("../ui/dialogs.js");
    const s = view.slide;
    const name = await promptDialog({ title: s.section ? t("Rename section") : t("New section"), label: "Name of the section that starts with this slide", value: s.section || "" });
    if (name?.trim()) view.commit("Section", M.updateSlide(view.deck, s.id, { section: name }));
  }, { icon: "bookmark", enabled: (a) => on(a) && !M.isPseudo(a.officeUI.cur) });
  const inSection = (a) => on(a) && !!a.officeUI.slide.section;
  def("slides.sectionRemove", "Remove Section, Keep Slides", deckOp("Remove Section", (d, s) => M.updateSlide(d, s.id, { section: null })), { enabled: inSection });
  def("slides.sectionUp", "Move Section Up", deckOp("Move Section", (d, s) => M.moveSection(d, s.id, -1)), { icon: "arrow-up", enabled: inSection });
  def("slides.sectionDown", "Move Section Down", deckOp("Move Section", (d, s) => M.moveSection(d, s.id, 1)), { icon: "arrow-down", enabled: inSection });
  for (const [type, label] of [["none", "No Transition"], ["fade", "Fade Transition"], ["slide", "Slide-in Transition"], ["morph", "Morph Transition"]]) {
    def(`slides.transition.${type}`, label, () => app.run("slides.transition", { type }), { checked: (a) => on(a) && a.officeUI.slide.transition.type === type });
  }
  def("slides.animate", "Animate", (a, o) => v().animate(o?.what || "in:fade"), { icon: "stars", enabled: hasSel });
  for (const [what, label] of [["in:fade", N_("Fade In")], ["in:fly", N_("Fly In")], ["emphasis:pulse", N_("Pulse")], ["out:fade", N_("Fade Out")], ["path:right", N_("Motion Path")], ["none", N_("Remove Animations")]]) def(`slides.animate.${what.replace(":", "-")}`, label, () => v().animate(what), { enabled: hasSel });
  def("slides.animations", "Animations Panel", () => v().toggleAnimations(), { icon: "list-ol", checked: (a) => on(a) && !!a.officeUI.anims });
  def("slides.previewAnimations", "Preview Animations", () => v().previewAnims(), { icon: "play-circle", enabled: (a) => on(a) && !!a.officeUI.slide.anims });
  def("slides.theme", "Apply Theme", (a, o) => v().commit("Apply Theme", M.applyTheme(v().deck, o?.theme || "office")), { icon: "palette" });
  def("slides.themeDialog", "Themes…", () => v().themeDialog(), { icon: "palette" });
  def("slides.design","Apply Design", (a, o) => v().commit("Apply Design", M.applyDesign(v().deck, o?.design || "pitch")), { icon: "stars" });

  // ---- master, layouts and footers
  def("slides.footer", "Header and Footer…", () => v().footerDialog(), { icon: "layout-text-window-reverse" });
  def("slides.editMaster", "Edit Slide Master", (a, o) => v().editMaster(o?.target || M.MASTER_ID), { icon: "layout-wtf", checked: (a) => on(a) && M.isPseudo(a.officeUI.cur) });
  def("slides.closeMaster", "Close Master View", () => v().closeMaster(), { enabled: (a) => on(a) && M.isPseudo(a.officeUI.cur) });
  def("slides.resetLayout", "Reset Layout", () => {
    const view = v();
    if (!view.cur.startsWith(M.LAYOUT_PREFIX)) return;
    view.commit("Reset Layout", M.resetLayout(view.deck, view.cur.slice(M.LAYOUT_PREFIX.length)));
  }, { enabled: (a) => on(a) && String(a.officeUI.cur).startsWith(M.LAYOUT_PREFIX) });
  def("slides.hideMasterGraphics", "Hide Master Graphics", deckOp("Hide Master Graphics", (d, s) => M.updateSlide(d, s.id, { hideMaster: !s.hideMaster })), { checked: (a) => on(a) && !!a.officeUI.slide.hideMaster, enabled: (a) => on(a) && !M.isPseudo(a.officeUI.cur) });

  // ---- list levels (Tab / Shift+Tab while editing; these change whole selected text boxes)
  const levelOp = (label, delta) => () => {
    const view = v();
    let d = view.deck;
    for (const e of view.selected.filter((x) => typeof x.text === "string")) d = M.setLevels(d, view.slide.id, e.id, 0, e.text.length, { delta });
    if (d !== view.deck) view.commit(label, d);
  };
  def("slides.levelUp", "Increase List Level", levelOp("Increase List Level", 1), { icon: "text-indent-left", enabled: hasSel });
  def("slides.levelDown", "Decrease List Level", levelOp("Decrease List Level", -1), { icon: "text-indent-right", enabled: hasSel });

  // ---- inserting
  def("slides.insertText", "Text Box", () => v().insertText(), { icon: "fonts" });
  def("slides.insertShape", "Shape", (a, o) => v().insertShape(o?.shape || "rect"), { icon: "square" });
  def("slides.insertIcon", "Icon…", async () => (await import("../office/slides/insert.js")).iconDialog(v()), { icon: "star" });
  def("slides.insertImage", "Picture…", async () => {
    const { platform } = await import("../platform/index.js");
    const files = await platform.openFiles({ accept: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }], multiple: true });
    for (const f of files || []) await v().insertImageBytes(f.bytes, f.name);
  }, { icon: "image" });
  def("slides.insertTable", "Table", () => v().insertTable(), { icon: "table" });
  def("slides.insertChart", "Chart from Spreadsheet…", () => v().chartDialog(), { icon: "bar-chart" });
  def("slides.refreshCharts", "Refresh Chart Data", () => v().refreshCharts(), { icon: "arrow-repeat", enabled: (a) => on(a) && a.officeUI.deck.slides.some((s) => s.elements.some((e) => e.type === "chart" && e.source)) });

  // ---- elements
  def("slides.cut", "Cut", () => v().copy(true), { icon: "scissors", enabled: hasSel });
  def("slides.copy", "Copy", () => v().copy(false), { icon: "files", enabled: hasSel });
  def("slides.paste", "Paste", () => v().paste(), { icon: "clipboard" });
  def("slides.duplicate", "Duplicate", () => {
    const view = v();
    const r = M.duplicateElements(view.deck, view.slide.id, [...view.sel]);
    view.commit("Duplicate", r.deck);
    view.select(r.ids);
  }, { enabled: hasSel, shortcut: "Mod+D" });
  def("slides.delete", "Delete", () => {
    const view = v();
    view.commit("Delete", M.deleteElements(view.deck, view.slide.id, [...view.sel]));
    view.select([]);
  }, { icon: "trash", enabled: hasSel });
  def("slides.selectAll", "Select All", () => v().select(v().slide.elements.map((e) => e.id)), {});
  def("slides.editText", "Edit Text", () => v().editText([...v().sel][0]), { enabled: (a) => hasSel(a) && a.officeUI.sel.size === 1 });

  // ---- formatting
  def("slides.format", "Format", (a, o) => v().format(o || {}), { enabled: on });
  def("slides.bold", "Bold", () => v().toggleStyle("bold", "Bold"), {});
  def("slides.italic", "Italic", () => v().toggleStyle("italic", "Italic"), {});
  def("slides.underline", "Underline", () => v().toggleStyle("underline", "Underline"), {});
  def("slides.bullets", "Bullets", () => v().toggleStyle("bullets", "Bullets"), { icon: "list-ul" });
  def("slides.alignLeft", "Align Text Left", () => v().format({ style: { align: "left" } }, "Align"), { icon: "text-left" });
  def("slides.alignCenter", "Center Text", () => v().format({ style: { align: "center" } }, "Align"), { icon: "text-center" });
  def("slides.alignRight", "Align Text Right", () => v().format({ style: { align: "right" } }, "Align"), { icon: "text-right" });

  // ---- arranging
  for (const [id, label, icon, key] of [["front", "Bring to Front", "front", "Mod+Shift+]"], ["back", "Send to Back", "back", "Mod+Shift+["], ["forward", "Bring Forward", "layer-forward", "Mod+]"], ["backward", "Send Backward", "layer-backward", "Mod+["]]) {
    def(`slides.${id}`, label, () => v().commit(label, M.arrange(v().deck, v().slide.id, [...v().sel], id)), { icon, enabled: hasSel, shortcut: key });
  }
  def("slides.align", "Align Objects", (a, o) => v().commit("Align", O.align(v().deck, v().slide.id, [...v().sel], o?.how || "center", o?.to)), { icon: "align-center", enabled: hasSel });
  for (const [how, label] of [["left", t("Align Left Edges")], ["center", "Align Centers"], ["right", t("Align Right Edges")], ["top", "Align Tops"], ["middle", "Align Middles"], ["bottom", "Align Bottoms"]]) {
    def(`slides.align.${how}`, label, () => app.run("slides.align", { how }), { enabled: hasSel });
  }
  const several = (n) => (a) => hasSel(a) && a.officeUI.sel.size >= n;
  const objects = (fn) => () => fn(v().deck, v().slide.id, [...v().sel]);
  def("slides.distributeH", "Distribute Horizontally", objects((d, s, ids) => v().commit("Distribute", O.distribute(d, s, ids, "horizontal"))), { icon: "distribute-horizontal", enabled: several(3) });
  def("slides.distributeV", "Distribute Vertically", objects((d, s, ids) => v().commit("Distribute", O.distribute(d, s, ids, "vertical"))), { icon: "distribute-vertical", enabled: several(3) });
  def("slides.group", "Group", objects((d, s, ids) => v().commit("Group", O.group(d, s, ids).deck)), { icon: "intersect", enabled: several(2), shortcut: "Mod+G" });
  def("slides.ungroup", "Ungroup", objects((d, s, ids) => v().commit("Ungroup", O.ungroup(d, s, ids))), { icon: "union", enabled: (a) => hasSel(a) && a.officeUI.selected.some((e) => e.group), shortcut: "Mod+Shift+G" });
  for (const [id, key, label] of [["flipH", "flipH", "Flip Horizontally"], ["flipV", "flipV", "Flip Vertically"]]) def(`slides.${id}`, label, objects((d, s, ids) => v().commit(label, M.updateElements(d, s, ids, (e) => ({ [key]: !e[key] })))), { icon: id === "flipH" ? "symmetry-vertical" : "symmetry-horizontal", enabled: hasSel });

  // ---- look
  let format = null; // copied with Mod+Shift+C
  def("slides.formatPanel", "Format Panel", () => v().toggleLook(), { icon: "sliders", checked: (a) => on(a) && !!a.officeUI.look });
  def("slides.formatPainter", "Copy Format to Another Object", () => v().setPainter(v().painter ? null : O.takeFormat(v().selected[0])), { icon: "brush", enabled: hasSel, checked: (a) => on(a) && !!a.officeUI.painter });
  def("slides.copyFormat", "Copy Format", () => (format = O.takeFormat(v().selected[0])), { enabled: hasSel, shortcut: "Mod+Shift+C" });
  def("slides.pasteFormat", "Paste Format", objects((d, s, ids) => format && v().commit("Paste Format", O.applyFormat(d, s, ids, format))), { enabled: (a) => hasSel(a) && !!format, shortcut: "Mod+Shift+V" });
  const hasImage = (a) => hasSel(a) && a.officeUI.selected.some((e) => e.type === "image");
  def("slides.crop", "Crop Picture", () => v().toggleCrop(), { icon: "crop", enabled: hasImage, checked: (a) => on(a) && !!a.officeUI.cropping });
  def("slides.fillSlide", "Fill the Slide with the Picture", () => v().fillSlide(), { icon: "aspect-ratio", enabled: hasImage });
  def("slides.replaceImage", "Replace Picture…", async () => {
    const f = await pickFile("Images", PICTURES);
    if (f) await v().replaceImage(f.bytes, f.name);
  }, { icon: "arrow-repeat", enabled: hasImage });
  def("slides.rotate", "Rotate 90°", () => v().commit("Rotate", M.updateElements(v().deck, v().slide.id, [...v().sel], (e) => ({ rot: ((e.rot || 0) + 90) % 360 }))), { icon: "arrow-clockwise", enabled: hasSel });

  // ---- view and show
  def("slides.sorter", "Slide Sorter", () => v().setSorter(), { icon: "grid-3x3-gap", checked: (a) => on(a) && a.officeUI.mode === "sorter" });
  def("slides.present", "Present from Beginning", () => v().present(), { icon: "play-btn", shortcut: "F5" });
  def("slides.presentCurrent", "Present from Current Slide", () => v().present({ fromCurrent: true }), { icon: "play-circle", shortcut: "Shift+F5" });
  def("slides.presenterView", "Presenter View", () => v().present({ fromCurrent: true, presenter: true }), { icon: "display", shortcut: "Alt+F5" });
  def("slides.export", "Export Presentation…", () => v().exportDialog(), { icon: "box-arrow-up" });

  // ---- context menus (docs/context-menus.md)
  const isSlides = (ctx) => ctx.kind === "office-slides" && !!ctx.data?.view;
  registerContextProvider({
    id: "slides.element",
    priority: 50,
    matches: (ctx) => isSlides(ctx) && ctx.data.target === "element",
    items: () => ["slides.cut", "slides.copy", "slides.paste", "slides.duplicate", "slides.delete", "-", "slides.editText", "slides.crop", "slides.fillSlide", "slides.replaceImage", "-", "slides.formatPanel", "slides.copyFormat", "slides.pasteFormat", "-", "slides.group", "slides.ungroup", { label: "Arrange", icon: "layers", items: ["slides.front", "slides.forward", "slides.backward", "slides.back", "-", "slides.flipH", "slides.flipV"] }, { label: "Align", icon: "align-center", items: ["slides.align.left", "slides.align.center", "slides.align.right", "-", "slides.align.top", "slides.align.middle", "slides.align.bottom", "-", "slides.distributeH", "slides.distributeV"] }, "slides.rotate", { label: "Animate", icon: "stars", items: ["slides.animate.in-fade", "slides.animate.in-fly", "slides.animate.emphasis-pulse", "slides.animate.out-fade", "slides.animate.path-right", "-", "slides.animate.none", "-", "slides.animations"] }],
  });
  registerContextProvider({
    id: "slides.slide",
    priority: 50,
    matches: (ctx) => isSlides(ctx) && ctx.data.target === "slide",
    items: () => ["slides.paste", "slides.selectAll", "-", "slides.insertText", "slides.insertShape", "slides.insertIcon", "slides.insertImage", "slides.insertTable", "-", { label: "Background", icon: "image-alt", items: ["slides.backgroundImage", "slides.backgroundVideo", "slides.backgroundAll"] }, "slides.formatPanel", { label: "Transition", icon: "collection", items: ["slides.transition.none", "slides.transition.fade", "slides.transition.slide", "slides.transition.morph"] }, "slides.newSlide"],
  });
  registerContextProvider({
    id: "slides.thumb",
    priority: 50,
    matches: (ctx) => isSlides(ctx) && ctx.data.target === "thumb",
    items: () => ["slides.newSlide", "slides.duplicateSlide", "slides.deleteSlide", "slides.hideSlide", "-", "slides.moveUp", "slides.moveDown", "-", "slides.section", "slides.sectionUp", "slides.sectionDown", "slides.sectionRemove", "-", "slides.presentCurrent"],
  });
}
