// The Assets panel (docs/assets.md): search icons and pictures from every source, see license and author, and place one
// with Enter, a double click or by dragging it onto the canvas. One module for all studios, loaded when it opens. In
// Vector, Pixel and Layout it is a dock panel that starts closed; the Proto Studio's Assets panel (proto/panels/assets.js)
// passes its components and styles as `own`, shown above the sources and searched with the same field.
//
//   createAssetPanel(app, { own? }) → { el, show(), destroy() }
//   own = { search, actions, list, items() → focusable elements, count() → number }
//
// Results are list boxes, one per source: arrow keys move through all of them, the marked result is described below
// with its license, and Enter places it. Pictures are drawn from the cleaned SVG (svg.js) as image data, never as markup.
import { h, debounce, kids } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { showContextMenu } from "../ui/menus.js";
import { openLink } from "../ui/links.js";
import { assetSources, describeItem } from "./sources.js";
import { licenseInfo, licenseLabel, LICENSE_HINTS } from "./credits.js";
import { placeAsset, canPlace, dropPoint } from "./place.js";

const DRAG_TYPE = "application/x-openfini-asset";
const PAGE = 64;
const FILTERS = [
  ["all", N_("All licenses")],
  ["simple", N_("No visible credit needed")],
  ["free", N_("Public domain")],
];

export function createAssetPanel(app, { own = null } = {}) {
  const sources = assetSources(app);
  let filter = "all";
  let limits = {}; // source id → results asked for
  let run = null; // AbortController of the current search
  let groups = [];
  let asked = ""; // what the shown results answer
  let current = null; // { item, el }
  let dragging = null;
  let pointer = false; // the marked result was pressed, not reached by key

  const search = own?.search || assetSearch();
  const more = h("button.of-assets__more", { type: "button", "aria-label": t("Filter, sources and credits"), "aria-haspopup": "menu", title: t("Filter, sources and credits") }, h("sl-icon", { name: "sliders" }));
  const results = h("div.of-assets__results");
  const detail = h("div.of-assets__detail", { hidden: true });
  const status = h("div.of-assets__sr", { role: "status", "aria-live": "polite" });
  const el = h("div.of-assets", { role: "region", "aria-label": t("Assets") }, h("div.of-assets__bar", search, more), own && [own.actions, own.list], results, detail, status);

  const later = debounce(() => start(), 350);
  search.addEventListener("input", () => {
    limits = {};
    later();
  });
  search.addEventListener("keydown", (e) => {
    e.stopPropagation(); // typing is not a shortcut of the studio
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const mine = own?.items()[0];
      if (mine) mine.focus();
      else focusItem(options()[0]);
    } else if (e.key === "Enter") start();
    else if (e.key === "Escape" && search.value) {
      e.preventDefault();
      search.value = "";
      search.dispatchEvent(new Event("input")); // the document's own list listens too
      start();
    }
  });
  // the arrow keys lead on from the document's own list to the results of the sources
  own?.list.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    if (e.key === "ArrowUp") search.focus();
    else focusItem(options()[0]);
    e.preventDefault();
    e.stopPropagation();
  });
  own?.list.addEventListener("focusin", () => deselect());
  more.addEventListener("click", () => {
    const r = more.getBoundingClientRect();
    showContextMenu(app, r.left, r.bottom + 4, [
      ...FILTERS.map(([id, label]) => ({
        label: t(label),
        checked: filter === id,
        run: () => {
          filter = id;
          more.classList.toggle("active", id !== "all");
          start();
        },
      })),
      "-",
      { label: t("Sources…"), icon: "cloud", run: () => dialogs().then((m) => m.sourcesDialog(app)) },
      { label: t("Credits…"), icon: "card-text", run: () => dialogs().then((m) => m.creditsDialog(app)) },
    ], { label: t("Filter, sources and credits") });
  });

  const dialogs = () => import("./dialogs.js");

  // ---------------------------------------------------------------- searching

  async function start() {
    later.cancel?.();
    run?.abort();
    const mine = (run = new AbortController());
    const query = search.value.trim();
    await sources.ready;
    if (mine.signal.aborted) return;
    el.classList.add("is-busy");
    results.setAttribute("aria-busy", "true");
    const order = sources.list().map((s) => s.id);
    const next = [];
    // a new search shows each source as it answers; asking again keeps the old results until all are there
    const fresh = asked !== `${filter} ${query}`;
    asked = `${filter} ${query}`;
    const show = () => {
    app.assetsShown = true; // extensions switched on later start at once (extensions/host.js)
      groups = next.slice().sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
      render(query);
    };
    try {
      await Promise.all(sources.list().map((s) => sources.search({ query, filter, source: s.id, limit: limits[s.id] || PAGE, signal: mine.signal, onGroup: (g) => {
        if (mine.signal.aborted) return;
        next.push(g);
        if (fresh) show();
      } })));
      if (mine.signal.aborted) return;
      show();
      const n = groups.reduce((a, g) => a + g.items.length, own && query ? own.count() : 0);
      status.textContent = n ? t("{n, plural, one {# result} other {# results}}", { n }) : t("Nothing found.");
    } catch (err) {
      if (!mine.signal.aborted) throw err;
      return;
    }
    el.classList.remove("is-busy");
    results.removeAttribute("aria-busy");
  }

  function render(query) {
    const keep = current?.item.id;
    const hadFocus = results.contains(document.activeElement);
    seen.disconnect();
    current = null;
    const parts = [];
    for (const g of groups) {
      if (!g.items.length && !g.error) continue;
      const head = h("h3.of-assets__head", g.name);
      parts.push(head);
      if (g.error) parts.push(h("p.of-assets__note", { role: "alert" }, g.error, " ", h("button.of-assets__link", { type: "button", onClick: start }, t("Try again"))));
      if (g.items.length) parts.push(h("div.of-assets__grid", { role: "listbox", "aria-label": g.name }, ...g.items.map(cell)));
      if (g.more) parts.push(h("button.of-assets__link", { type: "button", onClick: () => {
        limits[g.source] = (limits[g.source] || PAGE) + PAGE * 2;
        start();
      } }, t("Show more")));
    }
    if (!parts.length && !(query && own?.count())) parts.push(h("p.of-assets__note", query ? t("Nothing found for “{query}”.", { query }) : t("Type to search.")), ...(filter !== "all" ? [h("p.of-assets__note", t("A license filter is on."))] : []));
    parts.push(...onlineHint(query));
    results.replaceChildren(...parts);
    const all = options();
    const again = all.find((o) => o._item.id === keep);
    if (again) select(again);
    else {
      if (all[0]) all[0].tabIndex = 0;
      detail.hidden = true;
    }
    if (hadFocus) (again || all[0] || search).focus({ preventScroll: true });
    for (const o of all) seen.observe(o);
  }

  /** One quiet line for online sources that are off or paused. */
  function onlineHint(query) {
    const list = sources.list().filter((s) => s.online);
    const paused = list.filter((s) => sources.blocked(s.id) === "offline");
    if (paused.length) return [h("p.of-assets__note", t("Offline mode is on, so {names} is paused.", { names: paused.map((s) => s.name).join(", ") }))];
    return list
      .filter((s) => sources.blocked(s.id) === "off" && s.terms?.sends)
      .map((s) => h("button.of-assets__offer", { type: "button", onClick: () => dialogs().then((m) => m.enableDialog(app, s)) }, h("sl-icon", { name: "cloud" }), h("span", query ? t("Search {name} too…", { name: s.name }) : t("More icons with {name}…", { name: s.name }))));
  }

  // ---------------------------------------------------------------- results

  const options = () => [...results.querySelectorAll('[role="option"]')];

  function cell(item) {
    const o = h("div.of-assets__item", { role: "option", tabIndex: -1, "aria-selected": "false", "aria-label": describeItem(item), title: item.name, draggable: true }, h("span.of-assets__pic"));
    o._item = item;
    o.addEventListener("pointerdown", () => (pointer = true));
    o.addEventListener("focus", () => select(o));
    o.addEventListener("click", () => {
      select(o);
      o.focus({ preventScroll: true });
      pointer = false;
    });
    o.addEventListener("dblclick", () => place(item));
    o.addEventListener("dragstart", (e) => {
      if (!canPlace(app)) return e.preventDefault();
      focusItem(o);
      e.dataTransfer.setData(DRAG_TYPE, item.id);
      e.dataTransfer.effectAllowed = "copy";
      dragging = item;
      document.addEventListener("dragover", over, true);
      document.addEventListener("drop", drop, true);
    });
    o.addEventListener("dragend", endDrag);
    return o;
  }

  results.addEventListener("keydown", (e) => {
    const o = e.target.closest?.('[role="option"]');
    if (!o || e.ctrlKey || e.metaKey || e.altKey) return;
    const all = options();
    const i = all.indexOf(o);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Enter") place(o._item);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = nearest(all, o, e.key === "ArrowDown" ? 1 : -1);
      if (next) focusItem(next);
      else if (e.key === "ArrowUp") (own?.items().at(-1) || search).focus();
    } else if (to !== undefined) focusItem(all[Math.max(0, Math.min(all.length - 1, to))]);
    else if (e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
  });

  /** The option in the next row, closest to the same column. */
  function nearest(all, from, dir) {
    const r = from.getBoundingClientRect();
    let best = null;
    let cost = Infinity;
    for (const o of all) {
      const b = o.getBoundingClientRect();
      const dy = (b.top - r.top) * dir;
      if (dy < r.height / 2) continue;
      const c = dy * 1000 + Math.abs(b.left - r.left);
      if (c < cost) [best, cost] = [o, c];
    }
    return best;
  }

  function focusItem(o) {
    if (!o) return;
    pointer = false;
    select(o);
    showDetail();
    o.focus({ preventScroll: true });
    o.scrollIntoView({ block: "nearest" });
  }

  function deselect() {
    current?.el.setAttribute("aria-selected", "false");
    current = null;
    detail.hidden = true;
  }

  function select(o) {
    if (current?.el === o) return;
    for (const x of options()) {
      x.tabIndex = x === o ? 0 : -1;
      x.setAttribute("aria-selected", String(x === o));
    }
    current = { item: o._item, el: o };
    const c = o._item.credit;
    const kind = c ? licenseInfo(c.license).kind : "";
    const href = c && (c.licenseUrl || licenseInfo(c.license).url);
    const ext = (label, url) => (url ? h("button.of-assets__link", { type: "button", title: url, onClick: () => openLink(url, { app }) }, label) : h("span", label));
    detail.replaceChildren(...kids(
      h("strong.of-assets__name", o._item.name),
      h("sl-button", { size: "small", variant: "primary", onClick: () => place(o._item) }, t("Place")),
      c ? h("span.of-assets__by", ext(c.set || t("Unknown set"), c.url), c.author && c.author !== c.set ? ` · ${c.author}` : "") : h("span.of-assets__by", t("In this document")),
      c ? h("span.of-assets__license", { class: `is-${kind}` }, ext(licenseLabel(c), href), h("span", t(LICENSE_HINTS[kind]))) : null,
    ));
    if (!pointer) return showDetail();
    // after a click the details wait a moment, so they never slide under the second click of a double click
    setTimeout(() => {
      if (current?.el !== o) return;
      showDetail();
      o.scrollIntoView({ block: "nearest" });
    }, 350);
  }

  function showDetail() {
    detail.hidden = false;
    el.style.setProperty("--of-assets-detail", `${detail.offsetHeight + 6}px`); // keeps the marked result above it
  }

  // ---------------------------------------------------------------- pictures: loaded when they come into view

  const seen = new IntersectionObserver((list) => {
    for (const e of list) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      picture(e.target);
    }
  });

  async function picture(o) {
    const box = o.firstChild;
    const { signal } = run;
    try {
      if (o._item.local) {
        const url = await o._item.thumb();
        const img = h("img", { src: url, alt: "" });
        if (url.startsWith("blob:")) img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
        box.replaceChildren(img);
        return;
      }
      const a = await sources.asset(o._item, { signal });
      const url = `data:image/svg+xml,${encodeURIComponent(a.svg)}`;
      if (a.mono) {
        box.classList.add("is-mono"); // drawn in the text color, so it is visible in every theme
        box.style.maskImage = `url("${url}")`;
      } else box.replaceChildren(h("img", { src: url, alt: "" }));
    } catch (err) {
      if (signal.aborted) return;
      box.replaceChildren(h("sl-icon", { name: "question-circle" }));
      o.title = `${o._item.name}: ${err.message}`;
    }
  }

  // ---------------------------------------------------------------- placing

  async function place(item, at = null) {
    try {
      el.classList.add("is-busy");
      const res = await placeAsset(app, item, { at });
      const kind = item.credit ? licenseInfo(item.credit.license).kind : "";
      const credit = kind === "credit" || kind === "share";
      status.textContent = t("{name} placed.", { name: item.name });
      if (res.notes.length) app.toast(res.notes.join(" "), "warning", 6000);
      else if (credit) app.toast(t("{name} placed. Its license needs a credit; File ▸ Credits writes the list.", { name: item.name }), "primary", 5000);
    } catch (err) {
      app.toast(err.message, "warning", 5000);
    } finally {
      el.classList.remove("is-busy");
    }
  }

  function over(e) {
    if (!dragging) return;
    const at = dropPoint(app, e);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  }
  function drop(e) {
    const item = dragging;
    const at = item && dropPoint(app, e);
    endDrag();
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    place(item, at);
  }
  function endDrag() {
    dragging = null;
    document.removeEventListener("dragover", over, true);
    document.removeEventListener("drop", drop, true);
  }

  const visible = () => el.isConnected && el.offsetParent !== null;
  const offs = [sources.on("change", debounce(() => visible() && start(), 50))];
  let shownDoc = null;
  const show = () => {
    app.extensions?.activateAssets(); // extensions with a source start now, not with the app
    if (app.assetsFocus) {
      app.assetsFocus = false; // opened by its command: ready to type
      requestAnimationFrame(() => search.focus());
    }
    if (shownDoc === app.doc && groups.length) return;
    shownDoc = app.doc;
    start();
  };
  offs.push(
    app.on("prefs", (key) => key === "offlineMode" && visible() && start()),
    app.on("assets:open", () => visible() && show()),
    app.on("doc", () => visible() && show()),
  );
  const destroy = () => {
    for (const off of offs) off();
    run?.abort();
    seen.disconnect();
    endDrag();
  };
  return { el, show, destroy };
}

const assetSearch = () => h("input.of-assets__search", { type: "search", placeholder: t("Search assets"), "aria-label": t("Search assets"), spellcheck: false, autocomplete: "off" });
