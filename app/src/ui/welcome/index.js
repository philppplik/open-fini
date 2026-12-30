// The welcome window (docs/welcome-window.md): one window over the empty workspace that asks what you want to make. It is
// drawn inside the main window, does not block the menus, and closes with the first document that opens.
//
//   openWelcome(app, { page, kind, purpose, studio, first })   page: "home" | "new" | "templates" | "recent" | "learn"
//   closeWelcome(), isWelcomeOpen()
//
// This file is the frame: title bar with the search field, sidebar, keys, focus, and what starting something means. The
// pages are in pages.js, new.js and search.js; they get `wl` (state and actions) and return elements.
import { h, prettyShortcut } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { allTemplates, listTemplates, nameOf, purposesOf } from "../../catalog/index.js";
import { extensionTemplates } from "../../catalog/extensions.js";
import { byUse, kindOfStudio, usableKinds } from "../../catalog/kinds.js";
import { startEmpty, startTemplate } from "../../catalog/start.js";
import { getRecentPicture, getRecents } from "../../core/storage.js";
import { visibleRecents } from "../../core/recents.js";

import { arrowKeys, icon } from "./parts.js";
import { homePage, templatesPage, recentPage, learnPage } from "./pages.js";
import { newPage } from "./new.js";
import { searchPage } from "./search.js";

const PAGES = [["home", N_("Home"), "house-door"], ["new", N_("New"), "plus-lg"], ["templates", N_("Templates"), "collection"], ["recent", N_("Recent"), "clock-history"], ["learn", N_("Learn"), "mortarboard"]];
let open = null;
let use = null; // how often each kind was used, as it was at the first look: the order never changes while you look

export const isWelcomeOpen = () => !!open;
export const closeWelcome = () => open?.close();
export function openWelcome(app, o = {}) {
  if (open) open.show(o);
  else open = createWindow(app, o);
  return open;
}

function createWindow(app, o) {
  use ||= { ...(app.prefs.kindUse || {}) };
  const before = document.activeElement;
  const life = new AbortController();
  const off = [];
  const on = (ev, fn) => off.push(app.on(ev, fn));
  const state = { page: "home", purpose: null, studio: null, recents: "all", kind: null, query: "", first: false };
  const urls = new Map();
  let templates = null;
  let recents = [];
  let run = 0; // counts the starts: a newer one, Esc or closing makes the older ones unwanted
  let busy = null;

  const wl = {
    app,
    state,
    get templates() {
      return templates;
    },
    get recents() {
      return app.prefs.showRecent === false ? [] : recents;
    },
    get kinds() {
      return usableKinds(app.prefs);
    },
    use,
    go,
    draw,
    close,
    recentPicture(id) {
      if (app.prefs.recentPictures === false) return Promise.resolve(null);
      if (!urls.has(id)) urls.set(id, getRecentPicture(id).then((b) => (b?.length ? URL.createObjectURL(new Blob([b], { type: b[0] === 0xff ? "image/jpeg" : "image/webp" })) : null)).catch(() => null));
      return urls.get(id);
    },
    useTemplate: async (entry, el, opts = {}) => {
      if (entry.online && (app.prefs.offlineMode || navigator.onLine === false)) {
        const { confirmDialog } = await import("../dialogs.js");
        if (!(await confirmDialog({ title: t("This template needs the internet"), message: t("“{name}” loads {libs} from the web. You can open it now, but the preview stays empty until you are online.", { name: nameOf(entry), libs: entry.libs?.join(", ") || t("a library") }), ok: t("Open anyway") }))) return;
      }
      return start((wanted) => startTemplate(app, entry, { ...opts, wanted }), el);
    },
    useEmpty: (kind, size, el) => start(() => startEmpty(app, kind, size), el),
    openRecent: (r) => app.run("file.openRecent", r),
    askVibe,
    playOnHover(el, pic, entry) {
      el.addEventListener("pointerenter", (e) => e.pointerType === "mouse" && import("./play.js").then((m) => m.play(app, el, pic, entry)));
    },
    say: (text) => (spoken.textContent = text),
  };

  // ------------------------------------------------------------------ frame
  const spoken = h("span.of-sr-only", { role: "status" });
  const input = h("input", { type: "text", role: "combobox", autocomplete: "off", spellcheck: false, "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": "of-wl-results", enterKeyHint: "go" });
  const clear = h("button.of-wl__clear", { type: "button", hidden: true, onclick: () => (setQuery(""), input.focus()) }, icon("x-circle-fill"));
  const find = h("label.of-wl__find", icon("search"), input, h("kbd", { "aria-hidden": "true" }, prettyShortcut("Mod+K")), clear);
  const openFile = h("button.of-wl__x.of-wl__xopen", { type: "button", onclick: () => app.run("file.open") }, icon("folder2-open"));
  const x = h("button.of-wl__x", { type: "button", onclick: () => close() }, icon("x-lg"));
  const brand = h("div.of-wl__brand");
  const side = h("aside.of-wl__side");
  const main = h("main.of-wl__main", { tabIndex: -1 });
  const tabs = h("nav.of-wl__tabs");
  const win = h("div.of-wl__win", { role: "dialog", tabIndex: -1 }, h("div.of-wl__bar", brand, find, h("span.of-wl__acts", openFile, x)), side, main, tabs, spoken);
  const el = h("div.of-wl", win);
  const oneStop = arrowKeys(win);

  function frame() {
    win.setAttribute("aria-label", t("Welcome to OpenFini"));
    brand.replaceChildren(h("span.of-logo", { "aria-hidden": "true" }), t("Welcome"));
    input.placeholder = innerWidth <= 640 ? t("Search, or say what to make") : app.prefs.aiEnabled ? t("Search, or describe what you want to make") : t("Search templates, sizes, files and help");
    input.setAttribute("aria-label", t("Search templates, sizes, your files and help"));
    clear.setAttribute("aria-label", t("Clear the search"));
    openFile.setAttribute("aria-label", t("Open file…"));
    openFile.title = t("Open file…");
    x.setAttribute("aria-label", t("Close"));
    x.title = `${t("Close")} (Esc)`;
    main.setAttribute("aria-label", t("Contents"));
    nav();
  }

  function nav() {
    const current = state.query ? null : state.page;
    const sub = { new: kindRows, templates: purposeRows, recent: recentRows }[current];
    const item = ([id, label, ic]) => h("button", { type: "button", "data-page": id, "aria-current": id === current ? "page" : null, onclick: () => go({ page: id }) }, icon(ic), t(label));
    const check = h("input", { type: "checkbox", checked: app.prefs.showWelcome !== false });
    check.addEventListener("change", () => app.setPref("showWelcome", check.checked));
    const held = side.contains(document.activeElement) ? document.activeElement.dataset : null;
    const key = held && (held.page ? `[data-page="${held.page}"]` : held.sub ? `[data-sub="${held.sub}"]` : null);
    side.replaceChildren(
      h("nav.of-wl__nav", { "aria-label": t("Welcome"), "data-keys": "button" }, PAGES.flatMap((p) => [item(p), p[0] === current && sub ? h("div.of-wl__sub", { role: "group", "aria-label": t(p[1]) }, sub()) : null])),
      h("div.of-wl__open", h("button", { type: "button", onclick: () => app.run("file.open") }, icon("folder2-open"), t("Open file…")), h("button", { type: "button", onclick: () => app.run("file.openFolder") }, icon("folder-symlink"), t("Open folder…"))),
      h("label.of-wl__start", check, h("span.of-wl__check", { "aria-hidden": "true" }, icon("check-lg")), t("Show at start")));
    tabs.setAttribute("aria-label", t("Welcome"));
    tabs.replaceChildren(...PAGES.map(item));
    if (key) side.querySelector(key)?.focus({ preventScroll: true });
  }
  const subRow = (id, label, count, isOn, to) => h("button", { type: "button", "data-sub": id, class: isOn ? "is-on" : "", "aria-pressed": String(isOn), onclick: () => go(to) }, h("span", label), count != null ? h("small", String(count)) : null);
  const kindRows = () => wl.kinds.map((k) => subRow(k.id, t(k.label), null, k.id === state.kind, { page: "new", kind: k.id }));
  const purposeRows = () => (templates ? wl.purposes().map((p) => subRow(p.id || "all", p.label, p.count, (p.id || null) === state.purpose, { page: "templates", purpose: p.id || null, studio: state.studio })) : []);
  const recentRows = () => wl.recentFilters().map((f) => subRow(f.id, f.label, f.count, f.id === state.recents, { page: "recent", recents: f.id }));
  wl.purposes = () => [{ id: "", label: t("All purposes"), count: templates.length }, ...purposesOf(templates).map((p) => ({ ...p, label: t(p.label) }))];
  wl.recentFilters = () => [{ id: "all", label: t("All files"), count: wl.recents.length }, { id: "pinned", label: t("Pinned"), count: wl.recents.filter((r) => r.pin).length }, { id: "folders", label: t("Folders"), count: wl.recents.filter((r) => r.isDir).length }].filter((f) => f.id === "all" || f.count || f.id === state.recents);
  /** The same choice as in the sidebar, as a menu above the content, for a small window. */
  wl.pick = (label, rows, value, to) => {
    const sel = h("select.of-wl__pick", { "aria-label": label }, rows.map((r) => h("option", { value: r.id, selected: r.id === value }, r.count != null ? `${r.label} (${r.count})` : r.label)));
    sel.addEventListener("change", () => go(to(sel.value)));
    return sel;
  };

  // ------------------------------------------------------------------ pages
  function go(to) {
    const page = to.page || state.page;
    if (to.purpose !== undefined || page !== state.page) state.purpose = to.purpose ?? null;
    if (to.studio !== undefined || page !== state.page) state.studio = to.studio ?? null;
    if (to.recents) state.recents = to.recents;
    if (to.kind !== undefined) state.kind = to.kind || kindOfStudio(to.of)?.id || state.kind;
    state.page = page;
    state.first = !!to.first;
    if (page === "new" && !wl.kinds.some((k) => k.id === state.kind)) state.kind = kindOfStudio(app.studio)?.id || byUse(wl.kinds, use)[0].id;
    if (!wl.kinds.some((k) => k.id === state.kind)) state.kind = "drawing";
    if (state.query) setQuery("", false);
    main.scrollTop = 0;
    draw();
  }
  function draw() {
    nav();
    const page = state.query ? searchPage : { home: homePage, new: newPage, templates: templatesPage, recent: recentPage, learn: learnPage }[state.page];
    win.dataset.page = state.query ? "search" : state.page;
    win.classList.toggle("is-first", !state.query && state.page === "home" && state.first);
    main.replaceChildren(...page(wl).flat().filter(Boolean));
    input.setAttribute("aria-expanded", String(!!state.query));
    if (!state.query) input.removeAttribute("aria-activedescendant");
    oneStop();
  }
  function setQuery(q, redraw = true) {
    state.query = q.trim();
    if (input.value.trim() !== state.query) input.value = q;
    clear.hidden = !input.value;
    find.classList.toggle("is-on", !!state.query);
    if (redraw) draw();
  }
  input.addEventListener("input", () => setQuery(input.value));

  async function loadTemplates() {
    const extra = await Promise.resolve(app.extensionsReady).then(() => extensionTemplates(app)).catch(() => []);
    templates = await listTemplates({ prefs: app.prefs, extra });
    if (open && !["recent", "learn", "new"].includes(state.page)) draw();
  }
  const load = () => {
    // what ships is there at once, the templates of extensions when these have started
    allTemplates().then(async () => {
      if (!templates) (templates = await listTemplates({ prefs: app.prefs })), open && draw();
      await loadTemplates();
    }).catch((err) => fail(err, load));
  };

  // ------------------------------------------------------------------ starting something
  async function start(make, from) {
    const my = ++run;
    busy?.classList.remove("is-busy");
    busy = from || null;
    from?.classList.add("is-busy");
    from?.setAttribute("aria-busy", "true");
    main.querySelector(".of-wl__fail")?.remove();
    const wanted = () => my === run && !!open;
    try {
      const doc = await make(wanted);
      if (wanted() && doc !== null) close();
    } catch (err) {
      console.error(err);
      if (wanted()) fail(err, () => start(make, from));
    } finally {
      from?.classList.remove("is-busy");
      from?.removeAttribute("aria-busy");
      if (my === run) busy = null;
    }
  }
  function fail(err, again) {
    if (!open) return;
    main.querySelector(".of-wl__fail")?.remove();
    main.prepend(h("div.of-wl__fail", { role: "alert" }, icon("exclamation-triangle"), h("span", t("That did not work: {message}", { message: err?.message || String(err) })), h("button.of-wl__btn", { type: "button", onclick: again }, t("Try again"))));
    main.scrollTop = 0;
  }
  async function askVibe(text) {
    close();
    app.setStudio("vibe", { user: true });
    for (let i = 0; i < 100 && !app.vibe; i++) await new Promise((r) => setTimeout(r, 50));
    await app.vibe?.ready;
    const vs = app.vibe?.vs;
    if (!vs?.chat) return;
    const { vibeStore } = await import("../../vibe/store.js");
    vs.session?.newChat?.();
    if (!text) return vs.chat.focus();
    // without a model of their own people see their words in the field first, and what is missing beside it
    if (vibeStore.settings.model) vs.chat.send(text);
    else vs.chat.setInput(text);
  }

  // ------------------------------------------------------------------ keys, focus, closing
  win.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (busy) {
        run++;
        busy.classList.remove("is-busy");
        busy = null;
        return wl.say(t("Stopped."));
      }
      if (state.query) return setQuery(""), input.focus();
      return close();
    }
    if (e.target === input && state.query && wl.searchKey?.(e)) return e.preventDefault(), e.stopPropagation();
    if (e.target === input && !state.query && e.key === "ArrowDown") return e.preventDefault(), main.querySelector("[tabindex='0'], button")?.focus();
    // the letters that choose a tool stay away from the drawing behind the window
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\d/.test(e.key)) e.stopPropagation();
  });
  const mine = () => !document.querySelector("sl-dialog[open], .of-palette");
  window.addEventListener("keydown", (e) => {
    if (!mine()) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      e.stopImmediatePropagation();
      input.focus();
      input.select();
    } else if (e.key === "Escape" && (document.activeElement === document.body || !document.activeElement) && !document.querySelector("sl-dropdown[open], .of-ctxmenu[open], .of-nudge")) close();
  }, { capture: true, signal: life.signal });

  function close() {
    if (open !== api) return;
    open = null;
    run++;
    life.abort();
    for (const f of off) f?.();
    for (const u of urls.values()) u.then((s) => s && URL.revokeObjectURL(s));
    const hadFocus = win.contains(document.activeElement);
    el.classList.add("is-closing");
    el.inert = true;
    setTimeout(() => el.remove(), document.documentElement.classList.contains("of-reduce-motion") ? 0 : 160);
    app.emit("welcome", false);
    if (!hadFocus) return;
    const back = [before, document.querySelector(".of-bare button")].find((b) => b?.isConnected && b !== document.body && b.offsetParent);
    // a document that has just opened keeps the focus it took; otherwise it goes back to where it was
    requestAnimationFrame(() => (document.activeElement === document.body || !document.activeElement) && (app.doc ? document.querySelector(".of-canvasarea") : back)?.focus?.({ preventScroll: true }));
  }

  const api = { close, show, get el() { return win; } };
  function show(to = {}) {
    go({ page: "home", ...to });
    focus();
  }
  function focus() {
    // on a phone the keyboard would cover half of the window
    (matchMedia("(pointer: coarse)").matches ? win : input).focus({ preventScroll: true });
  }

  open = api;
  frame();
  document.body.append(el);
  load();
  show(o);
  getRecents().then((list) => {
    recents = visibleRecents(list, true, 50);
    if (open === api && ["home", "recent"].includes(state.page)) draw();
  });
  on("recents", (list) => {
    recents = list || [];
    if (["home", "recent"].includes(state.page) || state.query) draw();
  });
  on("recentpicture", (id) => (urls.delete(id), ["home", "recent"].includes(state.page) && !state.query && !main.contains(document.activeElement) && draw()));
  on("doc", () => app.doc && close()); // whatever opened it: a file, a template, the assistant
  on("studio", (id) => {
    if (busy) return;
    if (id === "vibe") return close();
    const has = templates?.some((e) => e.studio === id);
    if (state.page === "new" || !has) go({ page: "new", kind: kindOfStudio(id)?.id });
    else go({ page: "templates", studio: id });
  });
  on("prefs", (k) => {
    if (/^(labs|\*)/.test(k)) loadTemplates().then(() => open && go({ ...state }));
    else if (["aiEnabled", "showRecent", "recentPictures"].includes(k)) frame(), draw();
    else if (k === "showWelcome") nav(), oneStop();
  });
  on("locale", () => (frame(), draw()));
  let size = innerWidth <= 640;
  window.addEventListener("resize", () => size !== innerWidth <= 640 && ((size = !size), frame(), draw()), { signal: life.signal });
  app.emit("welcome", true);
  return api;
}
