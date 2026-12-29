// Application shell: assembles header, tabs, context bar, toolbox, canvas, dock and status bar.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { ta, tspan } from "../i18n/dom.js";
import { formatDate } from "../i18n/index.js";
import { CanvasView } from "./canvas-view.js";
import { createMenubar, buildMenu } from "./menus.js";
import { initContextMenus, markContext } from "./context-menu/index.js";
import { createToolbox, iconEl } from "./toolbox.js";
import { createContextBar } from "./contextbar.js";
import { createDock } from "./dock.js";
import { createStatusBar } from "./statusbar.js";
import { createDocTabs } from "./tabs.js";
import { visibleRecents } from "../core/recents.js";
import { iconButton } from "./controls.js";
import { activity } from "../core/activity.js";
import { STUDIOS, listStudios, onStudioRegistered, studioIconSpec } from "../studios/registry.js";
import { createStudioBar } from "./studio-bar.js";
import { installTitleBar } from "./titlebar.js";
import { applyAppearance } from "./appearance.js";
import { mountQuickActions } from "./customize/quick-actions.js";
import { newDocumentDialog, preferencesDialog, shortcutsDialog, colorDialog } from "./dialogs.js";

export function applyTheme(app) {
  applyAppearance(app); // theme, accent, density, scale and the accessibility preferences
}

export function createShell(app, root) {
  const cv = new CanvasView(app);
  app.cv = cv;

  // ---- header: brand, menus, studio switcher, quick actions
  // The brand opens the application menu: settings, save all, shortcuts, about …
  const brandBtn = h("button.of-brand", { type: "button", slot: "trigger", ...ta({ "aria-label": t("OpenFini menu") }), "aria-haspopup": "menu" }, h("span.of-logo.of-brand__logo", { "aria-hidden": "true" }), h("span", "OpenFini"), h("sl-icon.of-brand__caret", { name: "chevron-down" }));
  const brand = h("sl-dropdown.of-brandmenu", { distance: 4, hoist: true }, brandBtn);
  brand.addEventListener("sl-show", (e) => {
    if (e.target !== brand) return;
    for (const c of [...brand.children]) if (c.tagName === "SL-MENU") c.remove();
    brand.append(buildMenu(app, ["help.about", "-", "edit.preferences", "file.saveAll", "file.closeAll", "file.openFolder", "-", "collab.open", "file.lock", "-", "help.palette", "help.shortcuts", "help.tour", "help.docs", "help.issues", "help.troubleshoot"]));
  });
  const studioBar = createStudioBar(app); // max five studios + a More menu (ui/studio-bar.js)
  const undo = iconButton({ icon: "arrow-counterclockwise", label: "Undo", shortcut: "Mod+Z", onClick: () => app.run("edit.undo") });
  const redo = iconButton({ icon: "arrow-clockwise", label: "Redo", shortcut: "Mod+Shift+Z", onClick: () => app.run("edit.redo") });
  const theme = iconButton({ icon: "circle-half", label: "Toggle light / dark", onClick: () => app.run("view.theme") });
  const dockToggle = iconButton({ icon: "layout-sidebar-inset-reverse", label: "Show / hide panels", cls: "of-dock-toggle", onClick: () => app.dock?.toggleDrawer() });
  // Export is a popup (formats, slices, website) available from every studio — not a studio of its own.
  const exportBtn = h("button.of-export-btn", { type: "button", ...ta({ tip: "Export… (formats, slices, website)", "aria-label": t("Export") }), "data-shortcut": "Mod+Shift+E" }, iconEl("box-arrow-up"), tspan("Export"));
  exportBtn.addEventListener("click", () => app.run("file.export"));
  const header = h("header.of-header", brand, createMenubar(app), studioBar.el, h("div.of-header__actions", undo, redo, theme, exportBtn, dockToggle));

  undo.dataset.cmd = "edit.undo";
  redo.dataset.cmd = "edit.redo";
  theme.dataset.cmd = "view.theme";
  exportBtn.dataset.cmd = "file.export";
  installTitleBar(app, header); // desktop app: the header is the window's title bar

  // which header buttons show, and in what order, is a setting (Settings > Toolbox and menus > Quick actions)
  mountQuickActions(app, header.querySelector(".of-header__actions"), { undo, redo, theme, export: exportBtn, panels: dockToggle });

  import("./header-fit.js").then((m) => m.installHeaderFit(app, header, { studioBar })).catch((err) => console.error(err)); // lazy: responsive header (ResizeObserver)

  const tabs = createDocTabs(app);
  const context = createContextBar(app);
  const toolbox = createToolbox(app);
  const dock = createDock(app);
  const status = createStatusBar(app);
  markContext(status.el, "status-bar");
  markContext(cv.hRuler, "ruler", { cv, axis: "h" });
  markContext(cv.vRuler, "ruler", { cv, axis: "v" });
  const welcome = createWelcome(app);

  // the first visit to a studio loads it: say so when that takes a moment
  const opening = (id, work) => {
    const a = activity.begin({ label: t("Opening {studio}…", { studio: t(STUDIOS[id].label) }) });
    return work.finally(a.end);
  };

  // Code studio: its sidebar and workbench are mounted lazily (the module is loaded the first time it is needed)
  const codeMain = h("div.of-codearea");
  const canvasArea = h("main.of-canvasarea", cv.el, codeMain, welcome.el);
  const layout = h("div.of-layout", header, tabs.el, context.el, dock.hosts[0], toolbox.el, canvasArea, dock.hosts[1], dock.el, status.el);
  root.append(layout);
  app.dock = dock;
  dock.start(layout); // lazy: the docking engine (ui/docking/)
  import("./tool-pill.js").then((m) => m.mountToolPill(app)).catch((err) => console.error(err)); // lazy: floating context actions

  // Vibe Studio (the AI workspace) is also loaded on first use; it does not need an open document
  const vibeArea = h("div.of-vibearea");
  canvasArea.append(vibeArea);
  let vibeMod = null;
  let vibeMounted = false;
  async function syncVibe() {
    if (app.studio !== "vibe") return;
    vibeMod ||= opening("vibe", import("./vibe/workspace.js"));
    try {
      const mod = await vibeMod;
      const v = mod.vibeStudio(app);
      if (!vibeMounted) {
        vibeArea.replaceChildren(v.el);
        vibeMounted = true;
      }
      v.activate();
    } catch (err) {
      console.error(err);
      app.toast(t("Vibe Studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
    }
  }
  app.on("studio", syncVibe);

  // Office Studio (the Office Suite host, office/host.js, and its apps) is also loaded on first use
  const officeArea = h("div.of-officearea");
  canvasArea.append(officeArea);
  const syncOffice = () => {
    if (app.studio !== "office" && !app.officeUI) return;
    opening("office", import("../office/host.js").then((m) => m.syncOfficeSuite(app, officeArea))).catch((err) => {
      console.error(err);
      app.toast(t("Office Studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
    });
  };
  for (const ev of ["studio", "doc", "docs"]) app.on(ev, syncOffice);

  // Scene Studio (video editing and motion design, scene/host.js) is also loaded on first use
  const sceneArea = h("div.of-scenearea");
  canvasArea.append(sceneArea);
  const syncScene = () => {
    if (app.studio !== "scene" && !app.sceneUI) return;
    opening("scene", import("../scene/host.js").then((m) => m.syncScene(app, sceneArea))).catch((err) => {
      console.error(err);
      app.toast(t("The Scene Studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
    });
  };
  for (const ev of ["studio", "doc", "docs"]) app.on(ev, syncScene);

  // Proto Studio (Labs: studios/proto.js, proto/host.js) is also loaded on first use; its stylesheet comes with it
  const protoArea = h("div.of-protoarea", { hidden: true });
  canvasArea.append(protoArea);
  const syncProto = () => {
    protoArea.hidden = app.studio !== "proto";
    if (app.studio !== "proto" && !app.protoUI) return;
    opening("proto", import("../proto/host.js").then((m) => m.syncProto(app, protoArea))).catch((err) => {
      console.error(err);
      app.toast(t("The Proto Studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
    });
  };
  for (const ev of ["studio", "doc", "docs"]) app.on(ev, syncProto);

  // World Studio (Labs: studios/world.js, world/host.js), loaded on first use like the others
  const worldArea = h("div.of-worldarea", { hidden: true });
  canvasArea.append(worldArea);
  const syncWorld = () => {
    worldArea.hidden = app.studio !== "world";
    if (app.studio !== "world" && !app.worldUI) return;
    opening("world", import("../world/host.js").then((m) => m.syncWorld(app, worldArea))).catch((err) => {
      console.error(err);
      app.toast(t("The World Studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
    });
  };
  for (const ev of ["studio", "doc", "docs"]) app.on(ev, syncWorld);

  // Sound Studio (Labs: studios/sound.js, sound/index.js), loaded on first use like the others
  const soundArea = h("div.of-soundarea", { hidden: true });
  canvasArea.append(soundArea);
  const syncSound = () => {
    soundArea.hidden = app.studio !== "sound";
    if (app.studio !== "sound" && !app.soundUI) return;
    import("../sound/index.js").then((m) => m.syncSound(app, soundArea)).catch((err) => {
      console.error(err);
      app.toast(t("The Sound Studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
    });
  };
  for (const ev of ["studio", "doc", "docs"]) app.on(ev, syncSound);

  let codeModule = null;
  let mountedCode = null;
  async function syncCode() {
    if (app.studio !== "code" || !app.doc) return;
    codeModule ||= opening("code", import("./code/workspace.js"));
    const doc = app.doc;
    let mod;
    try {
      mod = await codeModule;
    } catch (err) {
      console.error(err);
      app.toast(t("The Code studio could not be loaded: {message}", { message: err.message }), "danger", 6000);
      return;
    }
    if (app.studio !== "code" || app.doc !== doc) return;
    const ws = mod.workspaceFor(app, doc);
    if (mountedCode !== ws) {
      ws.publishPanels(); // the sidebar and bottom panels are dockable panels (ui/panels/slots.js)
      codeMain.replaceChildren(ws.main);
      mountedCode = ws;
      ws.on("built", () => {
        if (mountedCode !== ws) return;
        ws.publishPanels();
        codeMain.replaceChildren(ws.main);
        app.emit("contextbar");
        app.emit("codeui", ws);
      });
    }
    app.codeUI = ws;
    ws.activate();
    app.emit("contextbar");
    app.emit("codeui", ws);
  }
  app.on("studio", syncCode);
  app.on("doc", syncCode);
  let knownDocs = new Set();
  app.on("docs", () => {
    for (const d of knownDocs) if (!app.docs.includes(d)) codeModule?.then((m) => m.disposeWorkspace(d));
    knownDocs = new Set(app.docs);
    if (!app.docs.length) {
      app.codeUI = null;
      mountedCode = null;
      import("./panels/slots.js").then((m) => m.clearPanelSlots(app, "code-"));
      codeMain.replaceChildren();
    }
  });

  function sync() {
    studioBar.sync();
    undo.disabled = !app.isEnabled("edit.undo");
    redo.disabled = !app.isEnabled("edit.redo");
    exportBtn.disabled = !app.isEnabled("file.export");
    welcome.el.classList.toggle("hidden", !!app.doc || app.studio === "vibe" || app.studio === "scene" || app.studio === "proto" || app.studio === "world" || app.studio === "sound");
    layout.classList.toggle("no-doc", !app.doc && app.studio !== "vibe"); // Vibe works without a document, its panels too
    layout.dataset.studio = app.studio;
    const d = app.doc;
    document.title = d ? /* i18n-ignore: names */ `${d.saved ? "" : "• "}${d.name} — OpenFini` : "OpenFini";
  }
  for (const ev of ["studio", "doc", "docs", "docchange", "saved", "locale"]) app.on(ev, sync);
  sync();

  app.on("toast", async ({ message, variant, duration, action }) => {
    // a raw text of the desktop side says nothing to a person
    if (globalThis.window?.__TAURI__ && /by ACL|on window|^Command \S+ not|main window\.|os error \d/i.test(message)) {
      const plain = await import("./vibe/native-help.js").then((m) => m.refusalToast(app, message)).catch(() => null);
      if (plain) ({ message, action = action } = plain), (duration = Math.max(duration, 8000));
    }
    const icon = { primary: "info-circle", success: "check2-circle", warning: "exclamation-triangle", danger: "exclamation-octagon", neutral: "gear" }[variant] || "info-circle";
    const a = h("sl-alert", { variant, closable: true, duration }, h("sl-icon", { slot: "icon", name: icon }), message);
    for (const ac of [].concat(action || [])) {
      if (!ac?.run) continue;
      const b = h("button.of-toast-action", { type: "button" }, ac.label || t("Details"));
      b.addEventListener("click", () => {
        a.hide?.();
        ac.run();
      });
      a.append(" ", b);
    }
    document.body.append(a);
    // <sl-alert> is registered lazily by the Shoelace autoloader; toast() exists once it is defined
    customElements.whenDefined("sl-alert").then(() => a.toast());
  });

  app.on("dialog", (d) => {
    switch (d.id) {
      case "new":
      {
        // each studio decides what "New" means: a canvas dialog (default), its own start dialog (Code: website
        // templates), or just opening the studio (workspace studios such as Vibe)
        const target = STUDIOS[d.studio || app.studio];
        if (target?.newDocument) return target.newDocument(app, d);
        if (d.studio && target?.workspace) return app.setStudio(d.studio);
        return newDocumentDialog(app, d);
      }
      case "preferences":
        return preferencesDialog(app, d.section, { tab: d.tab, find: d.find });
      case "about":
        return import("./about-dialog.js").then((m) => m.aboutDialog(app));
      case "shortcuts":
        return shortcutsDialog(app);
      case "color":
        return colorDialog(app, d.which);
      default:
        app.emit(`dialog:${d.id}`, d);
    }
  });

  // right-click menus: one service decides the menu from the target (ui/context-menu/, docs/context-menus.md)
  initContextMenus(app);

  return { cv, toolbox, dock, context, status, welcome, sync };
}

function createWelcome(app) {
  const recent = h("div.of-welcome__recent");
  // one card per registered studio (a studio registered later adds its card)
  const card = (s) => {
    const b = h("button.of-welcome__card", { type: "button" }, h("span.of-welcome__icon", iconEl(studioIconSpec(s))), h("strong", t("{studio} Studio", { studio: t(s.label) })), h("span", t(s.blurb)));
    b.addEventListener("click", () => app.emit("dialog", { id: "new", studio: s.id }));
    return b;
  };
  const cards = h("div.of-welcome__cards", listStudios().map(card));
  onStudioRegistered(() => cards.replaceChildren(...listStudios().map(card)));
  app.on("locale", () => {
    cards.replaceChildren(...listStudios().map(card));
    renderRecent();
  });
  const el = h(
    "div.of-welcome",
    h("div.of-welcome__inner",
      h("span.of-logo", { "aria-hidden": "true" }),
      h("h1", "OpenFini"),
      h("p", { "data-i18n": "Design, code and publish — in one lightweight app." }, t("Design, code and publish — in one lightweight app.")),
      cards,
      h("div.of-welcome__actions",
        h("sl-button", { variant: "primary", onclick: () => app.run("file.new") }, h("sl-icon", { slot: "prefix", name: "plus-lg" }), tspan("New Document")),
        h("sl-button", { onclick: () => app.run("file.open") }, h("sl-icon", { slot: "prefix", name: "folder2-open" }), tspan("Open…"))),
      recent,
      h("p.of-hint", { "data-i18n": "Tip: drop an image or SVG anywhere to start. Everything stays on your device." }, t("Tip: drop an image or SVG anywhere to start. Everything stays on your device.")),
    ),
  );
  // recent files: Clear recent (with Undo, command file.clearRecent) and a remove button per entry
  let recents = [];
  const renderRecent = () => {
    recent.replaceChildren();
    const list = visibleRecents(recents, app.prefs.showRecent);
    if (!list.length) return;
    const clear = h("button.of-welcome__clear", { type: "button", onclick: () => app.run("file.clearRecent") }, t("Clear recent"));
    const row = (r) => {
      const open = h("button.of-welcome__recent-item", { type: "button", onclick: () => app.run("file.openRecent", r) }, h("sl-icon", { name: r.isDir ? "folder2-open" : "file-earmark-image" }), h("span", r.name), h("small", formatDate(r.time)));
      const x = h("button.of-welcome__recent-x", { type: "button", "aria-label": t("Remove {name} from recent files", { name: r.name }), title: t("Remove from recent files") }, h("sl-icon", { name: "x-lg" }));
      x.addEventListener("click", async () => app.emit("recents", await (await import("../core/storage.js")).removeRecent(r.id)));
      return markContext(h("div.of-welcome__recent-row", open, x), "welcome-recent", { recent: r });
    };
    recent.append(h("div.of-welcome__recent-head", h("h3", { "data-i18n": "Recent" }, t("Recent")), clear), ...list.map(row));
  };
  app.on("recents", (list) => {
    recents = list || [];
    renderRecent();
  });
  app.on("prefs", (k) => (k === "showRecent" || k === "*") && renderRecent());
  return { el };
}
