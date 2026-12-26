// Code studio commands (palette, views, files, breakpoints, element editing). They only exist in the Code studio:
// `studios: ["code"]` keeps their shortcuts from clashing with the design studios' commands.
import { t } from "../i18n/index.js";
export function registerCodeCommands(app) {
  const ws = () => app.codeUI;
  const live = (a) => a.studio === "code" && !!a.codeUI?.built;
  const sel = (a) => live(a) && !!a.codeUI.selection;
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, studios: ["code"], enabled: live, ...extra });

  // ---- navigation
  def("code.palette", "Show All Commands", () => ws().palette(), { shortcut: "Mod+Shift+P", icon: "terminal" });
  def("code.quickOpen", "Go to File…", () => ws().quickOpen(), { shortcut: "Mod+P", icon: "search" });
  def("code.gotoLine", "Go to Line…", () => ws().editors.gotoLine(), { shortcut: "Mod+G" });
  def("code.gotoElement", "Go to Element…", () => ws().openPalette("#"), { shortcut: "Mod+Shift+O", icon: "diagram-3" });
  def("code.findInFiles", "Find in Files", () => ws().showSide("search"), { shortcut: "Mod+Shift+F", icon: "search" });
  def("code.find", "Find in File", () => ws().editors.find(), { shortcut: "Mod+F" });
  def("code.closeTab", "Close Editor", () => ws().editors.active && ws().editors.close(ws().editors.active), { shortcut: "Mod+W", enabled: (a) => live(a) && !!a.codeUI.editors.active });
  def("code.closeAllTabs", "Close All Editors", () => ws().editors.closeAll());

  // ---- views and panels
  def("code.viewDesign", "Design View", () => ws().setView("design"), { shortcut: "Mod+Alt+1", checked: (a) => a.codeUI?.view === "design", icon: "palette2" });
  def("code.viewSplit", "Split View", () => ws().setView("split"), { shortcut: "Mod+Alt+2", checked: (a) => a.codeUI?.view === "split", icon: "layout-split" });
  def("code.viewCode", "Code View", () => ws().setView("code"), { shortcut: "Mod+Alt+3", checked: (a) => a.codeUI?.view === "code", icon: "code-slash" });
  def("code.toggleSidebar", "Toggle Sidebar", () => ws().toggleSidebar(), { shortcut: "Mod+B", icon: "layout-sidebar" });
  def("code.toggleBottom", "Toggle Console and Problems", () => ws().bottom.toggle(), { shortcut: "Mod+J", icon: "layout-text-window-reverse" });
  def("code.showExplorer", "Show Explorer", () => ws().showSide("explorer"), { icon: "files" });
  def("code.showAdd", "Show Add Elements", () => ws().showSide("add"), { icon: "plus-square" });
  def("code.showNavigator", "Show Navigator", () => ws().showSide("outline"), { icon: "diagram-3" });
  def("code.showAssets", "Show Assets", () => ws().showSide("assets"), { icon: "images" });
  def("code.problems", "Show Problems", () => ws().bottom.show("problems"), { icon: "exclamation-triangle" });
  def("code.console", "Show Console", () => ws().bottom.show("console"), { icon: "terminal" });
  def("code.terminal", "Show Terminal", () => ws().bottom.show("terminal"), { shortcut: "Mod+Alt+T", icon: "terminal-fill" });
  // an image opened from a project with "Edit in Pixel/Vector Studio" (ui/code/asset-edit.js); lives in the design studios
  def("code.assetSaveBack", "Save Back and Return", async (a) => (await import("../ui/code/asset-edit.js")).saveAssetBack(a, a.doc, { returnToCode: true }), { studios: ["pixel", "vector"], enabled: (a) => !!a.doc?.assetLink, icon: "box-arrow-in-left" });
  def("code.previewMode", "Toggle Design Mode / Live Preview", () => ws().preview.setMode(!ws().preview.edit), { shortcut: "Mod+Alt+P", icon: "play-circle" });
  def("code.reload", "Reload Preview", () => ws().preview.rebuild(), { shortcut: "Mod+Alt+R", icon: "arrow-repeat" });
  const lp = (fn) => () => ws().local().then(fn).catch((err) => app.toast(err.message, "danger", 6000));
  def("code.openInBrowser", "Open Preview in Browser", lp((l) => l.openInBrowser()), { icon: "box-arrow-up-right" });
  def("code.previewFile", "Preview File…", () => import("../ui/code/local-preview.js").then((m) => m.previewFileDialog(app)), { enabled: () => true, icon: "eye" });
  const tex = (a) => live(a) && /\.(tex|latex)$/i.test(a.codeUI.editors.active || "");
  def("code.latexCompile", "Compile LaTeX", () => ws().docPreview.compile(), { enabled: tex, icon: "file-earmark-pdf" });
  def("code.latexExportPdf", "Export LaTeX as PDF…", () => ws().docPreview.compile({ save: true }), { enabled: tex, icon: "file-earmark-arrow-down" });
  def("code.measure", "Measure Tool", () => {
    if (ws().view === "code") ws().setView("split");
    ws().preview.setMeasure(!ws().preview.measuring);
  }, { shortcut: "M", checked: (a) => !!a.codeUI?.preview?.measuring, icon: "rulers" });
  def("code.previewScrollbar", "Show Scrollbar in the Preview", () => ws().preview.setScrollbar(!ws().preview.showScrollbar), { checked: (a) => !!a.codeUI?.preview?.showScrollbar, icon: "layout-sidebar-inset-reverse" });
  def("code.rulers", "Show Rulers and Breakpoint Markers", () => ws().preview.setRulers(!ws().preview.rulersOn), { checked: (a) => a.codeUI?.preview?.rulersOn !== false, icon: "rulers" });
  def("code.viewportRotate", "Rotate Preview (Swap Width and Height)", () => ws().preview.rotate(), { icon: "arrow-repeat" });
  for (const [id, label, icon] of [["codeLeft", t("Split Layout: Code Left, Preview Right"), "layout-sidebar"], ["codeRight", t("Split Layout: Preview Left, Code Right"), "layout-sidebar-inset-reverse"], ["codeTop", t("Split Layout: Code Above, Preview Below"), "layout-text-window"], ["codeBottom", t("Split Layout: Preview Above, Code Below"), "layout-text-window-reverse"]]) {
    def(`code.layout.${id}`, label, () => ws().setLayout(id), { checked: (a) => !!a.codeUI?.built && a.codeUI.layoutChoice === id, icon });
  }
  def("code.layout.auto", "Split Layout: Automatic (Stack When Narrow)", () => ws().setLayout("auto"), { checked: (a) => !!a.codeUI?.built && a.codeUI.layoutChoice === "auto" });
  def("code.wordWrap", "Toggle Word Wrap", () => ws().editors.setWordWrap(!ws().web.settings.wordWrap), { shortcut: "Alt+Z", checked: (a) => !!a.codeUI?.web?.settings.wordWrap });
  def("code.spacingGuides", "Toggle Margin and Padding Guides", () => ws().toggleSpacingGuides(), { checked: (a) => a.codeUI?.spacingGuides !== false });
  def("code.zoomFit", "Preview Zoom: Fit", () => ws().preview.setZoom("fit"));
  def("code.zoomIn", "Preview Zoom In", () => ws().preview.setZoom(Math.min(4, +(ws().preview.scale + 0.25).toFixed(2))), { shortcut: "Mod+=" });
  def("code.zoomOut", "Preview Zoom Out", () => ws().preview.setZoom(Math.max(0.1, +(ws().preview.scale - 0.25).toFixed(2))), { shortcut: "Mod+-" });
  def("code.zoom100", "Preview Zoom: 100%", () => ws().preview.setZoom(1), { shortcut: "Mod+1" });
  for (const [id, label] of [["desktop-2xl", "Desktop 1920"], ["desktop-xl", "Desktop 1440"], ["desktop", "Desktop"], ["tablet", "Tablet"], ["mobile-landscape", "Mobile Landscape"], ["mobile-portrait", "Mobile Portrait"]]) {
    def(`code.bp.${id}`, () => t("Breakpoint: {name}", { name: t(label) }), () => ws().preview.setBreakpoint(id), { checked: (a) => a.codeUI?.preview?.bp.id === id });
  }

  // ---- files
  def("code.newFile", "New File…", () => ws().explorer.newFile(), { shortcut: "Mod+Alt+N", icon: "file-earmark-plus" });
  def("code.upload", "Upload Files…", () => ws().explorer.upload(), { icon: "upload" });
  def("code.importFolder", "Import Website Folder…", () => ws().explorer.importFolder(), { icon: "folder2-open" });
  def("code.setHome", "Set Current Page as Home Page", () => ws().web.setEntry(ws().page), { enabled: (a) => live(a) && !!a.codeUI.page && a.codeUI.page !== a.codeUI.web.entry });
  def("code.publish", "Export Website…", (a) => import("../ui/export-dialog.js").then((m) => m.exportDialog(a, { tab: "website" })), { icon: "globe2" });

  // ---- libraries, documents (Markdown, LaTeX) and Markdown sites
  def("code.libraries", "Libraries…", () => import("../ui/code/libraries-ui.js").then((m) => m.openLibrariesDialog(ws())), { icon: "stack" });
  def("code.showLibraries", "Show Libraries", () => ws().showSide("libs"), { icon: "stack" });
  const docKind = (a) => live(a) && !!a.codeUI.documentKind;
  def("code.docExportHtml", "Document: Export Preview as HTML Page", () => ws().docPreview.exportToProject(), { enabled: docKind, icon: "code-slash" });
  def("code.docPrint", "Document: Print or Save Preview as PDF", () => ws().docPreview.print(), { enabled: docKind, icon: "file-earmark-text" });
  def("code.docSave", "Document: Save This File to Your Computer…", () => ws().docPreview.saveSource(), { enabled: docKind, icon: "download" });
  def("code.buildMarkdownSite", "Build Pages from Markdown (content/ and layouts/)", () => import("../ui/code/mdsite.js").then((m) => m.buildNow(ws(), { toast: true })), { icon: "journal-text", enabled: (a) => live(a) && a.codeUI.web.paths.some((p) => p.startsWith("content/")) });
  def("code.newMarkdown", "New Markdown Document", () => import("../ui/code/mdsite.js").then((m) => m.newDocument(ws(), "md")), { icon: "filetype-md" });
  def("code.newLatex", "New LaTeX Document", () => import("../ui/code/mdsite.js").then((m) => m.newDocument(ws(), "tex")), { icon: "file-earmark-text" });

  // ---- editing
  def("code.syntaxTheme", "Syntax Color Theme…",(a) => import("../ui/code/editor-settings.js").then((m) => m.openSyntaxThemeDialog(a)), { enabled: () => true, icon: "palette" });
  def("code.format", "Format Document", () => ws().editors.format(), { shortcut: "Shift+Alt+F", icon: "text-indent-left" });
  def("code.formatSelection", "Format Selection", () => ws().editors.formatSelection(), { icon: "text-indent-left" });
  def("code.formatOptions", "Formatting Options…", (a) => import("../ui/code/format-options.js").then((m) => m.openFormatOptions(a)), { enabled: () => true, icon: "sliders" });
  def("code.minify", "Minify File", () => ws().editors.minify(), { enabled: (a) => live(a) && !!a.codeUI.editors.active, icon: "file-zip" });
  def("code.minifyCopy", "Minify into a .min File", () => ws().editors.minify(undefined, { copy: true }), { enabled: (a) => live(a) && !!a.codeUI.editors.active, icon: "file-zip" });
  def("code.syncHighlight", "Sync Highlighting between Preview and Code", (a) => a.setPref("codeSyncHighlight", !a.prefs.codeSyncHighlight), { checked: (a) => a.prefs.codeSyncHighlight !== false });
  def("code.toggleComment", "Toggle Line Comment", () => ws().editors.toggleComment(), { shortcut: "Mod+/" });
  def("code.foldAll", "Fold All", () => ws().editors.foldAll());
  def("code.unfoldAll", "Unfold All", () => ws().editors.unfoldAll());
  def("code.undo", "Undo", () => ws().undo(), { shortcut: "Mod+Z", icon: "arrow-counterclockwise", enabled: (a) => live(a) && a.codeUI.canUndo() });
  def("code.redo", "Redo", () => ws().redo(), { shortcut: "Mod+Shift+Z", altShortcut: "Mod+Y", icon: "arrow-clockwise", enabled: (a) => live(a) && a.codeUI.canRedo() });
  def("code.cut", "Cut", () => (ws().editors.hasFocus() ? document.execCommand("cut") : ws().cutSelected()), { shortcut: "Mod+X" });
  def("code.copy", "Copy", () => (ws().editors.hasFocus() ? document.execCommand("copy") : ws().copySelected()), { shortcut: "Mod+C" });
  def("code.paste", "Paste", async () => {
    if (ws().editors.hasFocus()) {
      const text = await navigator.clipboard.readText().catch(() => "");
      const v = ws().editors.view;
      if (text && v) v.dispatch(v.state.replaceSelection(text), { scrollIntoView: true });
    } else ws().pasteElement();
  }, { shortcut: "Mod+V" });
  def("code.duplicateElement", "Duplicate Element", () => ws().duplicateSelected(), { shortcut: "Mod+D", enabled: sel, icon: "files" });
  def("code.deleteElement", "Delete Element", () => ws().deleteSelected(), { shortcut: "Delete", altShortcut: "Backspace", enabled: sel, icon: "trash3" });
  def("code.selectParent", "Select Parent Element", () => ws().selectParent(), { enabled: sel });
  def("code.selectChild", "Select First Child Element", () => ws().selectChild(), { enabled: sel });
  def("code.wrapDiv", "Wrap Element in Div", () => ws().wrapSelected("div"), { enabled: sel });
  def("code.unwrap", "Unwrap Element", () => ws().unwrapSelected(), { enabled: sel });
  def("code.showInCode", "Show Selected Element in Code", () => ws().revealInCode(ws().selection.id), { enabled: sel, icon: "code-slash" });

  // ---- Insert menu: the element catalog (built lazily so the engine stays out of the shell bundle)
  app.menuProviders ||= {};
  app.menuProviders.elements = (a) => {
    const ws2 = a.codeUI;
    const cats = ws2?.built ? ws2.elementCategories?.() : null;
    if (!cats) return [];
    return cats.map((c) => ({ label: c.label, items: c.items.map((i) => ({ label: i.label, icon: i.icon, run: () => ws2.insertElement(i) })) }));
  };
}
