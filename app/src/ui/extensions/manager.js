// Studio ▸ Extensions…: find, install, open, switch on and off, update and remove extensions. A grid of cards (all that
// ship with OpenFini, or the installed ones) and a page per extension (detail.js); the VS Code extensions have their own
// tab (vscode.js). Everything that only a developer needs is in the More menu and at the end of an extension's page.
import { h, empty } from "../../core/util.js";
import { t, localeTag } from "../../i18n/index.js";
import { STUDIOS } from "../../studios/index.js";
import { STUDIO_IDS } from "../../extensions/manifest.js";
import { fetchCatalog, installEntry } from "../../extensions/catalog.js";
import { openDialog } from "../dialogs.js";
import { button, segmented } from "../controls.js";
import { consentDialog } from "./dialogs.js";
import { buildItems, filterItems } from "./items.js";
import { detailPage, placeText, preview, toggle } from "./detail.js";
import { attempt, hostOf, installed, installFromFile, installFromFolder, installFromUrl, newExtension } from "./install.js";

export function openExtensionManager(app, { select } = {}) {
  let host = null;
  let entries = [];
  let catalogError = "";
  let loading = true;
  let view = select === "vscode" ? "vscode" : select ? "installed" : "discover"; // "discover" | "installed" | "vscode"
  let page = select && select !== "vscode" ? select : null; // id of the extension whose page is open
  let query = "";
  let studio = "";
  let vscodeTab = null;
  let off = null;
  let handle = null;

  const head = h("div.of-extm__head");
  const listEl = h("div.of-extm__list");
  const vscodeEl = h("div.of-ext-vscode", { hidden: true });
  const status = h("div.of-sr-only", { role: "status", "aria-live": "polite" });

  const items = () => (host ? buildItems(entries, host.list(), { tag: localeTag(), hostVersion: host.hostVersion }) : []);
  const install = async (item) => {
    await attempt(app, async () => installed(app, host, await installEntry(host, item.entry, consentDialog)));
    // the button that was pressed is gone: go on at the extension it belonged to
    setTimeout(() => listEl.isConnected && !listEl.contains(document.activeElement) && listEl.querySelector(page ? ".of-extp__main .of-btn" : `[data-id="${CSS.escape(item.id)}"] .of-extcard__open`)?.focus(), 60);
  };
  const close = () => handle.close();

  function open(id) {
    page = id;
    draw();
    listEl.scrollTop = 0;
    listEl.querySelector(".of-extp h2")?.focus();
  }
  function back() {
    const id = page;
    page = null;
    draw();
    listEl.querySelector(`[data-id="${CSS.escape(id)}"] .of-extcard__open`)?.focus();
  }

  function card(item) {
    const title = h("button.of-extcard__open", { type: "button" }, item.name);
    title.addEventListener("click", () => open(item.id));
    const foot = h("div.of-extcard__foot");
    const chip = (text, cls = "") => foot.append(h("span", { class: `of-ext-badge ${cls}` }, text));
    if (item.state === "available") foot.append(button(t("Install"), () => install(item), { title: t("Install {name}", { name: item.name }) }));
    else if (item.state === "update") foot.append(button(t("Update"), () => install(item), { variant: "primary", title: t("Update {name}", { name: item.name }) }));
    else if (item.state === "incompatible") chip(t("Needs a newer version of OpenFini."));
    else if (item.state === "broken") chip(item.ext.valid ? t("Stopped") : t("Cannot run"), "bad");
    else if (item.state === "off") chip(t("Off"));
    else {
      chip(t("Installed"), "ok");
      if (item.panels.length) foot.append(button(t("Open"), () => (host.openPanel(item.id), close()), { title: t("Open {name}", { name: item.name }) }));
    }
    return h("article.of-extcard", { "data-id": item.id }, preview(item), h("div.of-extcard__body", h("h3", title), h("p", item.description), h("small", placeText(item))), foot);
  }

  function drawList() {
    const shown = filterItems(items(), { query, studio, here: app.studio, view });
    if (shown.length) listEl.append(h("div.of-extcards", shown.map(card)));
    else if (loading) listEl.append(h("div.of-empty", t("Loading…")));
    else if (view === "discover" && catalogError) listEl.append(h("div.of-empty", catalogError));
    else if (query || studio) {
      listEl.append(h("div.of-empty", h("p", t("No extension matches.")), button(t("Show all"), () => {
        query = "";
        studio = "";
        drawHead();
        draw();
      })));
    } else listEl.append(h("div.of-empty", h("p", t("Nothing installed yet. Extensions add panels, commands and tools for special jobs.")), button(t("Discover extensions"), () => show("discover"), { variant: "primary" })));
    if (query) status.textContent = t("{n, plural, one {# extension} other {# extensions}}", { n: shown.length });
  }

  function draw() {
    if (view === "vscode") return;
    const top = listEl.scrollTop;
    const devOpen = !!listEl.querySelector(".of-extp__dev")?.open;
    const was = listEl.querySelector(".of-extp")?.dataset.id;
    empty(listEl);
    const item = page && items().find((i) => i.id === page);
    head.classList.toggle("of-extm__head--page", !!item);
    if (item) {
      const el = detailPage({ app, host, item, install, close, openDev: devOpen && was === page });
      el.dataset.id = page;
      const b = button(t("All extensions"), back, { icon: "arrow-left" });
      b.classList.add("of-extm__back");
      listEl.append(b, el);
    } else {
      if (page && !loading) page = null; // it was uninstalled
      drawList();
    }
    listEl.scrollTop = top;
  }

  function moreMenu() {
    const dev = !!app.prefs.extDeveloper;
    const item = (label, icon, run, props = {}) => {
      const el = h("sl-menu-item", props, icon ? h("sl-icon", { slot: "prefix", name: icon }) : null, label);
      el.addEventListener("click", run);
      return el;
    };
    const devItem = item(t("Developer mode"), "", () => {
      app.setPref("extDeveloper", !app.prefs.extDeveloper);
      drawHead();
    }, { type: "checkbox" });
    devItem.checked = dev;
    const menu = h("sl-menu",
      item(t("Install from a file…"), "file-earmark-zip", () => installFromFile(app)),
      item(t("Install from a link…"), "link-45deg", () => installFromUrl(app)),
      item(t("Install from a folder…"), "folder2-open", () => installFromFolder(app)),
      h("sl-divider"),
      devItem,
      dev ? item(t("Load a folder and follow its changes…"), "braces", () => installFromFolder(app, { dev: true })) : null,
      dev ? item(t("New extension…"), "plus-lg", () => newExtension(app)) : null,
    );
    return h("sl-dropdown", { hoist: true, placement: "bottom-end" }, h("sl-button", { slot: "trigger", size: "small", caret: true }, t("More")), menu);
  }

  function drawHead() {
    empty(head);
    const seg = segmented([{ value: "discover", label: t("Discover") }, { value: "installed", label: t("Installed") }, { value: "vscode", label: "VS Code", title: t("VS Code extensions from Open VSX or a .vsix file") }], view, show);
    head.append(seg.el);
    if (view === "vscode") return;
    const search = h("sl-input", { size: "small", type: "search", clearable: true, value: query, placeholder: t("Search extensions"), "aria-label": t("Search extensions"), class: "of-extm__search" }, h("sl-icon", { slot: "prefix", name: "search" }));
    search.addEventListener("sl-input", () => {
      query = search.value;
      page = null;
      draw();
    });
    search.addEventListener("keydown", (e) => e.stopPropagation());
    const pick = h("sl-select", { size: "small", hoist: true, value: studio || "all", "aria-label": t("Studio"), class: "of-extm__studio" }, h("sl-option", { value: "all" }, t("All studios")), STUDIO_IDS.filter((s) => s !== "vibe" && STUDIOS[s]).map((s) => h("sl-option", { value: s }, t(STUDIOS[s].label))));
    pick.addEventListener("sl-change", () => {
      studio = pick.value === "all" ? "" : pick.value;
      page = null;
      draw();
    });
    head.append(search, pick, moreMenu());
  }

  async function show(next) {
    view = next;
    page = null;
    vscodeEl.hidden = view !== "vscode";
    listEl.hidden = view === "vscode";
    drawHead();
    draw();
    if (view === "vscode" && !vscodeTab) vscodeTab = (await import("./vscode.js")).renderVscodeTab(app, vscodeEl);
  }

  hostOf(app).then(async (x) => {
    host = x;
    // a log line or a state change must not close an open menu or take the text someone is typing
    const busy = () => !!listEl.querySelector("sl-select[open]") || !!listEl.querySelector("sl-input:focus-within");
    const again = () => listEl.isConnected && !busy() && draw();
    const offs = [host.on("change", again), host.on("log", () => page && again())];
    off = () => offs.forEach((f) => f());
    draw();
    await fetchCatalog().then((list) => (entries = list), (err) => (catalogError = err.message));
    loading = false;
    if (listEl.isConnected) draw();
  }).catch((err) => {
    loading = false;
    catalogError = err.message;
    draw();
  });
  drawHead();
  handle = openDialog({
    title: t("Extensions"),
    body: h("div.of-extm", head, listEl, vscodeEl, status),
    width: 980,
    cls: "of-ext-manager",
    onClose: () => (off?.(), vscodeTab?.dispose()),
  });
  if (view === "vscode") show("vscode");
  else draw();
}

/** The Settings ▸ Extensions section. */
export function extensionsSettingsPane(app) {
  const el = h("div.of-set__group");
  const row = (label, hint, ctl) => h("div.of-set__row", h("div", h("div.of-set__label", label), h("div.of-set__hint", hint)), h("div.of-set__ctl", ctl));
  const draw = () => {
    const n = app.extensions?.list().length ?? 0;
    el.replaceChildren(
      row(t("Extensions"), app.extensions ? t("{n, plural, =0 {None installed.} one {# installed.} other {# installed.}} They add panels, commands, themes and assistant tools, run apart from the app and can do only what you allow.", { n }) : t("Loading…"), button(t("Manage…"), () => openExtensionManager(app), { icon: "puzzle" })),
      row(t("Run extensions"), t("Turn this off to start OpenFini without any extension (safe mode). Takes effect after a reload."), toggle(app.prefs.extensionsEnabled !== false, t("Run extensions"), (on) => app.setPref("extensionsEnabled", on))),
      row(t("Developer mode"), t("For people who write extensions: load a folder, follow its changes, start a new extension."), toggle(!!app.prefs.extDeveloper, t("Developer mode"), (on) => app.setPref("extDeveloper", on))),
      row(t("Network access"), t("Extensions can only reach addresses they name and you allow, and never while offline mode is on."), null),
    );
  };
  draw();
  app.extensionsReady?.then(draw).catch(() => {});
  return el;
}
