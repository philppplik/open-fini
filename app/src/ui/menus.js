// Menubar and context menus, rendered from the command registry with Shoelace menus.
import { h, prettyShortcut, empty } from "../core/util.js";
import { OFFICE_MENUS } from "../studios/office.js";
import { SCENE_MENUS } from "../studios/scene.js";
import { PROTO_MENUS } from "../studios/proto.js";
import { WORLD_MENUS } from "../studios/world.js";
import { SOUND_MENUS } from "../studios/sound.js";
import { t } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { menuVisible, pixelItems, pixelState } from "./menubar-select.js";

// Labels in this table are English source text: extracted by scripts/i18n-extract.mjs and translated with t() at render time.
const DESIGN = ["vector", "pixel", "layout"];

/** '-' = separator, string = command id, {label,items} = submenu, {dynamic:'name'} = built at open time. */
export const MENUS = [
  {
    label: "File",
    items: ["file.new", { label: "New Blank", dynamic: "newBlank" }, "window.new", "file.open", "file.openFolder", { label: "Open Recent", dynamic: "recent" }, "-", "file.save", "file.saveAs", "file.saveAll", "-", "file.export", "world.export.glb", "world.export.gltf", "world.export.obj", "world.export.stl", "world.export.ply", "file.preflight", { label: "Quick Export", items: ["file.exportPNG", "file.exportJPG", "file.exportWEBP", "file.exportSVG", "file.exportPDF", "file.exportOra"] }, "-", "file.place", "proto.import", "world.import", "file.insertPdf", "file.extractPages", "file.importReport", { label: "Swatches", items: ["file.importPalette", "-", "file.exportPalette.gpl", "file.exportPalette.ase", "file.exportPalette.aco"] }, "file.docSetup", "assets.credits", "color.settings", { label: "Convert Colors", items: ["color.toCmyk", "color.toRgb"] }, "-", "window.popoutStudio", "window.returnToMain", "-", "file.close", "file.closeAll"],
  },
  {
    label: "Edit",
    studios: DESIGN,
    items: ["edit.undo", "edit.redo", "-", "edit.cut", "edit.copy", "edit.paste", "edit.pasteInPlace", "edit.duplicate", "edit.delete", "pixel.contentAwareFill", "-", "edit.selectAll", "edit.deselect", "-", "collab.addCommentHere", "collab.commentMode", "comments.panel", "-", "edit.preferences"],
  },
  {
    label: "Layer",
    studios: DESIGN,
    items: ["layer.newPixel", "layer.newGroup", { label: "New Adjustment", dynamic: "adjustments" }, { label: "New Live Filter", dynamic: "livefilters" }, "layer.addMask", "-", "edit.duplicate", "layer.delete", "-", "layer.mergeDown", "layer.rasterize", "layer.flatten", "-", "arrange.lock", "arrange.hide"],
  },
  {
    label: "Photo",
    studios: ["pixel"],
    items: ["photo.autoLevels", "photo.autoContrast", "photo.autoWhiteBalance", "-", "photo.removeBackground", "photo.replaceColor", "-", "photo.sharpen", "photo.denoise", "photo.vignette", "photo.tiltShift", "-", "photo.upscale"],
  },
  {
    label: "Arrange",
    studios: DESIGN,
    items: [
      "arrange.front", "arrange.forward", "arrange.backward", "arrange.back", "-", "arrange.group", "arrange.ungroup", "-", "arrange.moveTo",
      { label: "Align", items: ["align.left", "align.centerH", "align.right", "-", "align.top", "align.centerV", "align.bottom", "-", "distribute.h", "distribute.v"] },
      { label: "Flip & Rotate", items: ["arrange.flipH", "arrange.flipV", "-", "arrange.rotateCW", "arrange.rotateCCW"] },
    ],
  },
  { label: "Shape", studios: DESIGN, items: ["shape.convert", "shape.expandStroke", "-", "bool.union", "bool.subtract", "bool.intersect", "bool.xor", "bool.divide", "shape.builder", "-", { label: "Path", items: ["shape.offset", "shape.simplify", "shape.smooth", "shape.reverse", "shape.pixelGrid"] }, "text.outlines", "-", "assets.open", "shape.library", "shape.trace"] },
  {
    label: "Select",
    studios: DESIGN,
    items: ["select.all", "select.none", "select.reselect", "select.invert", "select.subject", "-", "select.feather", "select.grow", "select.shrink", "select.border", "select.smooth", "-", "select.colorRange", "-", "select.toLayer", "select.toMask", "select.toPath"],
  },
  { label: "Filter", studios: DESIGN, items: [{ dynamic: "filters" }] },
  {
    label: "Text",
    studios: DESIGN,
    items: ["text.insertPageNumber", "text.insertPageCount", "text.insertDate", "-", "text.outlines", "-", "layout.linkFrames", "layout.unlinkFrames", "layout.addFlowFrame", "layout.autoflow", "-", "layout.insertTable", "layout.insertChart", "layout.toc", "layout.dataMerge"],
  },
  {
    label: "Table",
    studios: ["layout"],
    items: ["layout.insertTable", "layout.insertChart", "layout.importTable", "-", "table.rowAbove", "table.rowBelow", "table.colLeft", "table.colRight", "table.deleteRows", "table.deleteCols", "-", "table.merge", "table.split", "table.distributeCols", "table.distributeRows", "table.fit", "-", "table.sortAsc", "table.sortDesc", "-", "table.exportCSV", "table.flow", "-", "chart.editData", "chart.gallery"],
  },
  {
    label: "Document",
    studios: DESIGN,
    items: ["doc.crop", "doc.cropToSelection", "doc.cropToContent", "doc.trimTransparent", "doc.trimColor", "doc.revealAll", "-", "doc.resize", "doc.canvasSize", "-", "doc.addPage", "doc.deletePage", { label: "Master Pages", items: ["doc.addMaster", "layout.applyMaster", "layout.masterOptions", "layout.duplicateMaster", "layout.deleteMaster", "-", "layout.overrideMasterItems", "layout.hideMasterItems", "layout.restoreMasterItems", "layout.detachMasterItems", "-", "layout.facingPages"] }, "-", "doc.flipH", "doc.flipV", "doc.rotate90", "doc.rotate90ccw", "doc.rotate180", "doc.rotateArbitrary", "doc.straightenHorizon"],
  },
  {
    label: "View",
    studios: DESIGN,
    items: ["view.zoomIn", "view.zoomOut", "view.zoom100", "view.fit", "view.fitAll", "view.fitSelection", "-", "view.rulers", "view.grid", "view.guides", "view.snapping", "view.snapGrid", "view.gridSettings", "view.angledGuide", "view.clipContent", "-", "view.proofColors", "view.gamutWarning", "-", "view.clipShadows", "view.clipHighlights", "-", "view.compare", "view.compareSetBefore", "-", "view.theme", "view.lowPower", "-", "window.popoutStudio"],
  },
  // ---- Code studio
  {
    label: "Edit",
    studios: ["code"],
    items: ["code.undo", "code.redo", "-", "code.cut", "code.copy", "code.paste", "code.duplicateElement", "code.deleteElement", "-", "code.find", "code.findInFiles", "code.gotoLine", "-", "code.format", "code.formatSelection", "code.formatOptions", "code.minify", "code.minifyCopy", "code.toggleComment", "code.syncHighlight", "-", "collab.addCommentHere", "collab.commentMode", "comments.panel", "-", "edit.preferences"],
  },
  {
    label: "Insert",
    studios: ["code"],
    items: [{ dynamic: "elements" }, "-", "code.newFile", "code.upload", "code.importFolder"],
  },
  {
    label: "View",
    studios: ["code"],
    items: ["code.viewDesign", "code.viewSplit", "code.viewCode", "-", "code.toggleSidebar", "code.toggleBottom", "code.previewMode", "code.reload", "code.openInBrowser", "code.previewFile", "code.measure", "-", "code.latexCompile", "code.latexExportPdf", "-", { label: "Split Layout", items: ["code.layout.codeLeft", "code.layout.codeRight", "code.layout.codeTop", "code.layout.codeBottom", "-", "code.layout.auto"] }, "code.rulers", "code.viewportRotate", { label: "Breakpoint", items: ["code.bp.desktop-2xl", "code.bp.desktop-xl", "code.bp.desktop", "code.bp.tablet", "code.bp.mobile-landscape", "code.bp.mobile-portrait"] }, "code.zoomFit", "code.zoomIn", "code.zoomOut", "code.zoom100", "-", "code.wordWrap", "code.spacingGuides", "code.syntaxTheme", "-", "view.theme", "view.lowPower"],
  },
  {
    label: "Go",
    studios: ["code"],
    items: ["code.quickOpen", "code.gotoElement", "code.gotoLine", "-", "code.showExplorer", "code.showAdd", "code.showNavigator", "code.showAssets", "-", "code.problems", "code.console", "-", "code.palette"],
  },
  {
    label: "Edit",
    studios: ["vibe"],
    items: ["vibe.newChat", "vibe.undoRun", "vibe.stop", "-", "edit.preferences"],
  },
  {
    label: "View",
    studios: ["vibe"],
    items: ["vibe.tabCanvas", "vibe.tabActivity", "vibe.tabModels", "vibe.tabTools", "vibe.tabSkills", "vibe.tabKnowledge", "-", "view.theme"],
  },
  ...OFFICE_MENUS,
  ...SCENE_MENUS,
  ...PROTO_MENUS,
  ...WORLD_MENUS,
  ...SOUND_MENUS,
  { label: "Window", studios: [...DESIGN, "code", "proto", "world", "sound", "office", "scene"], items: [{ dynamic: "dockPanels" }, "-", { label: "Workspace", dynamic: "workspaces" }, "-", "window.popout"] }, // ui/docking/view.js
  { label: "Studio", items: [{ dynamic: "studios" }, "-", "collab.open", "collab.addComment", "collab.saveVersion", "-", "ext.manage", { label: "Extension Commands", dynamic: "extCommands" }] },
  { label: "Help", items: ["help.palette", "help.showMe", "help.tour", "help.studioTour", "help.whatsThis", "-", "help.shortcuts", "help.whatsNew", "help.docs", "help.website", "help.askOpenFini", "help.issues", "help.troubleshoot", "help.doctor", "help.security", "help.commandLine", "-", "help.checkUpdates", "help.about"] },
];

function itemFor(app, cmdId) {
  const c = app.commands.get(cmdId);
  if (!c) return null;
  // studio commands listed in a shared menu (File ▸ Import into Proto) show only in their studios
  if (c.hideOutside && c.studios && !c.studios.includes(app.studio)) return null;
  if (c.desktopOnly && !platform.isDesktop) return null;
  const type = c.checked ? "checkbox" : undefined;
  const el = h("sl-menu-item", { value: cmdId, type, disabled: c.enabled ? !c.enabled(app) : false });
  el.dataset.key = cmdId;
  if (c.checked) el.checked = !!c.checked(app);
  const ic = c.icon;
  if (ic) {
    const [lib, name] = ic.includes(":") ? ic.split(":") : [undefined, ic];
    el.append(h("sl-icon", { slot: "prefix", name, library: lib === "of" ? "of" : undefined }));
  }
  el.append(c.label); // already translated (App.registerCommand)
  const sc = c.shortcut;
  if (sc) el.append(h("span", { slot: "suffix", class: "of-kbd" }, prettyShortcut(sc)));
  return el;
}

function fill(app, menu, items) {
  let lastSep = true;
  const push = (el) => {
    menu.append(el);
    lastSep = false;
  };
  for (const it of items) {
    if (it === "-") {
      if (!lastSep) {
        menu.append(h("sl-divider"));
        lastSep = true;
      }
      continue;
    }
    if (typeof it === "string") {
      const el = itemFor(app, it);
      if (el) push(el);
      continue;
    }
    if (it.dynamic) {
      const provider = app.menuProviders?.[it.dynamic];
      const sub = provider ? provider(app) : [];
      if (!sub.length) continue;
      if (it.label) {
        const parent = h("sl-menu-item", t(it.label));
        const sm = h("sl-menu", { slot: "submenu" });
        fill(app, sm, sub);
        parent.append(sm);
        besideOrBelow(parent);
        push(parent);
      } else fill(app, menu, sub);
      continue;
    }
    if (it.hidden) continue;
    if (it.note) {
      push(h("div.of-menunote", { role: "note" }, it.note)); // a sentence that explains the menu, already translated
      continue;
    }
    if (it.items) {
      const parent = h("sl-menu-item", { disabled: !!it.disabled }, t(it.label));
      if (it.icon) parent.prepend(h("sl-icon", { slot: "prefix", name: it.icon }));
      const sm = h("sl-menu", { slot: "submenu" });
      fill(app, sm, it.items);
      trimSeparators(sm);
      if (!sm.children.length) continue;
      parent.append(sm);
      besideOrBelow(parent);
      push(parent);
    } else if (it.run) {
      // ad-hoc item: {label, run, disabled, checked, icon, shortcut, hidden, id, title}
      const el = h("sl-menu-item", { type: it.checked !== undefined ? "checkbox" : undefined, disabled: !!it.disabled }, t(it.label));
      if (it.checked !== undefined) el.checked = !!it.checked;
      if (it.icon) el.prepend(h("sl-icon", { slot: "prefix", name: it.icon }));
      if (it.shortcut) el.append(h("span", { slot: "suffix", class: "of-kbd" }, prettyShortcut(it.shortcut)));
      if (it.title) el.title = it.title;
      if (it.id) el.dataset.key = it.id;
      el.addEventListener("click", () => it.run());
      el._run = it.run;
      push(el);
    }
  }
}

/** In a narrow window a submenu fits on neither side: it opens below its entry instead of outside the window. */
function besideOrBelow(parent) {
  if (innerWidth > 640) return;
  customElements.whenDefined("sl-menu-item").then(() => requestAnimationFrame(async () => {
    await parent.updateComplete;
    const popup = parent.shadowRoot?.querySelector("sl-popup");
    if (popup) Object.assign(popup, { flipFallbackPlacements: "left-start bottom-end", shift: true });
  }));
}

function trimSeparators(menu) {
  const kids = [...menu.children];
  while (kids.length && kids[kids.length - 1].tagName === "SL-DIVIDER") kids.pop().remove();
  while (menu.firstElementChild?.tagName === "SL-DIVIDER") menu.firstElementChild.remove();
}

export function buildMenu(app, items) {
  const menu = h("sl-menu");
  fill(app, menu, items);
  trimSeparators(menu);
  menu.addEventListener("sl-select", (e) => {
    const item = e.detail.item;
    if (item._run) return;
    if (item.value) app.run(item.value);
  });
  return menu;
}

/** Top menubar. */
export function createMenubar(app) {
  const bar = h("nav.of-menubar", { role: "menubar" });
  const dropdowns = [];
  let openDd = null;
  for (const m of MENUS) {
    const trigger = h("button.of-menubtn", { type: "button", slot: "trigger", role: "menuitem" }, t(m.label));
    trigger.dataset.src = m.label;
    const dd = h("sl-dropdown", { distance: 2, hoist: true }, trigger);
    // The menu is rebuilt on every open so enabled/checked states are always current.
    dd.append(h("sl-menu"));
    dd.addEventListener("sl-show", (e) => {
      if (e.target !== dd) return;
      openDd = dd;
      for (const c of [...dd.children]) if (c.tagName === "SL-MENU") c.remove();
      const own = app.studio === "pixel" ? pixelItems(m.items, pixelState(app)) : m.items;
      const all = app.extMenuItems ? own.concat(app.extMenuItems(m.label, app.studio)) : own;
      dd.append(buildMenu(app, app.customize ? app.customize.filterMenu(all) : all)); // hidden items: Settings > Toolbox and menus
    });
    dd.addEventListener("sl-after-hide", (e) => {
      if (e.target !== dd) return;
      if (openDd === dd) openDd = null;
    });
    trigger.addEventListener("pointerenter", () => {
      if (openDd && openDd !== dd) {
        openDd.hide();
        dd.show();
      }
    });
    dd.dataset.studios = m.studios ? m.studios.join(" ") : "";
    dd._entry = m;
    dd.dataset.menu = m.label;
    dropdowns.push(dd);
    bar.append(dd);
  }
  // a dialog that opens from a command or the keyboard must not leave a menu hanging open behind it
  document.addEventListener("sl-show", (e) => {
    if (e.target?.tagName === "SL-DIALOG" && openDd) openDd.hide();
  });
  const syncStudio = () => {
    for (const dd of dropdowns) {
      // start page (no document): File, View, Studio, Help only (ui/menubar-select.js)
      const show = menuVisible(dd._entry, { doc: app.doc, studio: app.studio, officeKind: app.officeUI?.kind || null, worldMode: app.worldUI?.mode });
      dd.classList.toggle("hidden", !show || !!app.customize?.isMenuHidden(dd.dataset.menu));
    }
  };
  app.on("openmenu", (label) => (label ? dropdowns.find((dd) => dd.dataset.menu === label)?.show() : openDd?.hide())); // voice control
  app.on("locale", () => {
    for (const b of bar.querySelectorAll(".of-menubtn")) b.textContent = t(b.dataset.src);
  });
  app.on("studio", syncStudio);
  app.on("doc", syncStudio);
  app.on("menuschanged", syncStudio);
  app.on("officekind", syncStudio);
  syncStudio();
  return bar;
}

/**
 * Calls `gone` when the person scrolls what `anchor` is part of, so that it moves away. What scrolls by itself (a timeline
 * that follows its song, a chat that follows the answer) and what is scrolled elsewhere does not count. Scroll bars and
 * touch begin with a pointerdown, which closes a menu anyway. Returns the function that stops watching.
 */
export function onScrolledAway(anchor, gone) {
  const from = anchor.getBoundingClientRect();
  let wheel = null; // the last turn of the wheel: { on, at }
  const turned = (e) => {
    wheel = { on: e.target, at: performance.now() };
    if (e.target === anchor && /^(canvas|svg)$/i.test(anchor.tagName)) gone(); // a canvas stays in place, its picture moves
  };
  const scrolled = (e) => {
    if (!wheel || performance.now() - wheel.at > 400 || !e.target.contains(anchor) || !e.target.contains(wheel.on)) return;
    const now = anchor.getBoundingClientRect();
    if (Math.abs(now.left - from.left) > 1 || Math.abs(now.top - from.top) > 1) gone();
  };
  document.addEventListener("wheel", turned, { capture: true, passive: true });
  document.addEventListener("scroll", scrolled, true);
  return () => {
    document.removeEventListener("wheel", turned, { capture: true });
    document.removeEventListener("scroll", scrolled, true);
  };
}

let pressed = null; // what the person pressed last: a menu belongs to it
globalThis.document?.addEventListener?.("pointerdown", (e) => (pressed = { on: e.composedPath()[0], at: performance.now() }), true);

/** Floating context menu at client coordinates. */
let ctxHost = null;
const LAST_KEY = "openfini.ctx.last";
function readLast() {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) || "{}");
  } catch {
    return {};
  }
}

/** Closes the floating context menu, if one is open. */
export function closeContextMenu(restoreFocus = true) {
  if (!ctxHost?.classList.contains("open")) return;
  ctxHost.classList.remove("open");
  ctxHost._unwatch?.();
  const back = ctxHost._returnTo;
  ctxHost._returnTo = null;
  ctxHost._onClose?.();
  ctxHost._onClose = null;
  if (restoreFocus && back?.isConnected) back.focus?.({ preventScroll: true });
}

/**
 * Floating context menu at client coordinates. It keeps to the viewport, scrolls when taller than the window,
 * supports the keyboard (arrows, Home/End, Enter, Escape, type-ahead) and returns focus when it closes.
 * @param {object} [opts]
 * @param {string} [opts.label] accessible name of the menu
 * @param {string} [opts.lastKey] remembers the chosen item under this key and marks it as "last used" next time
 * @param {() => void} [opts.onClose]
 */
export function showContextMenu(app, x, y, items, opts = {}) {
  if (!ctxHost) {
    ctxHost = h("div.of-ctxmenu");
    document.body.append(ctxHost);
    document.addEventListener("pointerdown", (e) => {
      if (!ctxHost.contains(e.target)) closeContextMenu(false);
    }, true);
    window.addEventListener("blur", () => closeContextMenu(false));
    window.addEventListener("resize", () => closeContextMenu(false));
    ctxHost.addEventListener("contextmenu", (e) => e.preventDefault());
    ctxHost.addEventListener("keydown", (e) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        closeContextMenu(true);
      }
    });
    document.addEventListener("keydown", (e) => e.key === "Escape" && closeContextMenu(true));
  }
  closeContextMenu(false);
  empty(ctxHost);
  const menu = buildMenu(app, items);
  menu.setAttribute("aria-label", opts.label ? t(opts.label) : t("Context menu"));
  const last = opts.lastKey ? readLast()[opts.lastKey] : null;
  if (last && menu.querySelectorAll("sl-menu-item").length > 5) {
    const mark = [...menu.querySelectorAll("sl-menu-item")].find((el) => el.dataset.key === last && !el.querySelector("sl-menu"));
    if (mark) {
      mark.classList.add("of-ctx-last");
      mark.append(h("span", { slot: "suffix", class: "of-ctx-lastbadge", "aria-label": t("last used") }, t("last")));
    }
  }
  menu.addEventListener("sl-select", (e) => {
    const key = e.detail.item?.dataset?.key || e.detail.item?.value;
    if (opts.lastKey && key) {
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify({ ...readLast(), [opts.lastKey]: key }));
      } catch {
        /* storage may be unavailable */
      }
    }
    closeContextMenu(true);
  });
  ctxHost._returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  ctxHost._onClose = opts.onClose || null;
  const anchor = pressed && performance.now() - pressed.at < 1500 ? pressed.on : ctxHost._returnTo;
  ctxHost._unwatch = anchor instanceof Element ? onScrolledAway(anchor, () => closeContextMenu(false)) : null;
  ctxHost.append(menu);
  ctxHost.style.left = `${Math.max(8, Math.min(x, innerWidth - 240))}px`;
  ctxHost.style.top = `${Math.max(8, Math.min(y, innerHeight - 60))}px`;
  ctxHost.style.setProperty("--of-ctx-max", `${innerHeight - 16}px`);
  ctxHost.classList.add("open");
  const place = () => {
    const r = ctxHost.getBoundingClientRect();
    let left = Math.max(8, Math.min(x, innerWidth - r.width - 8));
    let top = y;
    if (top + r.height > innerHeight - 8) top = y - r.height >= 8 && y > innerHeight / 2 ? y - r.height : innerHeight - r.height - 8;
    ctxHost.style.left = `${left}px`;
    ctxHost.style.top = `${Math.max(8, top)}px`;
  };
  requestAnimationFrame(() => {
    place();
    // the entries get their full width only when they have drawn themselves
    const grown = new ResizeObserver(() => (menu.isConnected ? place() : grown.disconnect()));
    grown.observe(menu);
    customElements.whenDefined("sl-menu-item").then(() => {
      const first = menu.querySelector("sl-menu-item:not([disabled])");
      if (first && ctxHost.classList.contains("open")) {
        menu.setCurrentItem?.(first);
        first.focus({ preventScroll: true });
      }
    });
  });
}
