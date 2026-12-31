// The pages Home (daily and first start), Templates, Recent and Learn of the welcome window.
import { h } from "../../core/util.js";
import { t, tm } from "../../i18n/index.js";
import { STUDIOS } from "../../studios/registry.js";
import { filterTemplates } from "../../catalog/index.js";
import { homeKinds, kindById, kindOfStudio } from "../../catalog/kinds.js";
import { lastSize } from "../../catalog/start.js";
import { markContext } from "../context-menu/index.js";
import { ago, head, icon, kindOfRecent, moreButton, nameOfRecent, placeOf, recentGroup, recentPicture, skeleton, templateCard } from "./parts.js";

// ------------------------------------------------------------------ Home: three rows at most
/** A first look at what there is: different things, and pictures that say what they are. */
const PICKS = ["scene-papercut", "document-proposal", "code-landing", "slides-pitch", "proto-mobile", "board-kanban", "sheet-budget"];
const FIRST = ["scene-event", "document-newsletter", "code-portfolio", "slides-pitch", "board-kanban"];

/** One template of each design studio where there is one, then the picks; only what this person can use. */
export function homePicks(list, n, first = false) {
  const by = (id) => list.find((e) => e.id === id);
  const designs = ["vector", "pixel", "layout"].map((s) => list.find((e) => e.studio === s)).filter(Boolean).slice(0, 2);
  const picks = (first ? FIRST : PICKS).map(by).filter(Boolean);
  return [...new Set([picks[0], ...designs, ...picks.slice(1), ...list])].filter(Boolean).slice(0, n);
}

const emptyRow = (wl) => h("div.of-wl__kinds", { "data-keys": "button" },
  homeKinds({ ...wl.app.prefs, kindUse: wl.use }).map((k) => {
    const s = k.canvas ? lastSize(wl.app.prefs, k) : null;
    const el = h("button.of-wl__kind", { type: "button", "data-kind": k.id, title: s ? t("Empty, {w} × {h} {unit}", { w: s.w, h: s.h, unit: s.unit }) : t("Empty") }, h("i", icon(k.icon)), h("span", t(k.short), h("small", t(STUDIOS[k.studio]?.label || k.studio))));
    el.addEventListener("click", () => wl.useEmpty(k.id, null, el));
    return el;
  }),
  h("button.of-wl__kind.is-more", { type: "button", onclick: () => wl.go({ page: "new" }) }, h("i", icon("three-dots")), h("span", t("More"), h("small", t("{n} kinds", { n: wl.kinds.length })))));

const allButton = (wl) => (wl.templates ? moreButton(innerWidth <= 640 ? t("All {n}", { n: wl.templates.length }) : t("All {n} templates", { n: wl.templates.length }), () => wl.go({ page: "templates" })) : null);
const templateRow = (wl, n, first) => h("div.of-wl__row", { style: { "--n": n }, "data-keys": ".of-wl__item" }, wl.templates ? homePicks(wl.templates, innerWidth <= 640 ? 4 : n, first).map((e) => templateCard(wl, e)) : skeleton(n));

export function homePage(wl) {
  const w = innerWidth;
  if (wl.state.first) {
    return [
      h("div.of-wl__first", h("h1", t("What do you want to make?")), h("p", wl.app.prefs.aiEnabled ? t("Pick one, or say it in your own words in the field above. Your files stay on this device.") : t("Pick one, or search for it in the field above. Your files stay on this device."))),
      h("section", { "aria-label": t("Start empty") }, emptyRow(wl)),
      h("section", head(t("Or start from a template"), null, allButton(wl)), templateRow(wl, 4, true)),
      h("div.of-wl__tour", h("p", h("b", t("New to OpenFini?")), t("A one-minute tour shows where things are. You can stop at any time.")), h("button.of-wl__btn", { type: "button", onclick: () => tour(wl) }, t("Show me around"))),
    ];
  }
  const files = wl.recents.slice(0, w <= 640 ? 2 : 4);
  return [
    files.length ? h("section", head(t("Continue"), null, moreButton(t("All recent files"), () => wl.go({ page: "recent" }))), h("div.of-wl__row", { "data-keys": ".of-wl__item" }, files.map((r) => {
      const kind = kindOfRecent(r);
      const el = h("button.of-wl__item", { type: "button", title: r.path || r.name }, recentPicture(wl, r), h("b", nameOfRecent(r)), h("small", [kind && t(kind.short), ago(r.time)].filter(Boolean).join(" · ")));
      el.addEventListener("click", () => wl.openRecent(r));
      return markContext(el, "welcome-recent", { recent: r });
    }))) : null,
    h("section", head(t("Start empty")), emptyRow(wl)),
    h("section", head(t("Start from a template"), null, allButton(wl)), templateRow(wl, w <= 1100 ? 4 : 5, false)),
  ];
}

async function tour(wl) {
  wl.close();
  (await import("../onboarding.js")).runTour(wl.app, "welcome");
}

// ------------------------------------------------------------------ Templates
export function templatesPage(wl) {
  const { state, templates } = wl;
  const purposes = templates ? wl.purposes() : [];
  const title = state.purpose ? purposes.find((p) => p.id === state.purpose)?.label : t("Templates");
  const pick = templates ? wl.pick(t("Purpose"), purposes, state.purpose || "", (v) => ({ page: "templates", purpose: v || null, studio: state.studio })) : null;
  if (!templates) return [head(title), h("div.of-wl__row.is-grid", skeleton(8))];
  const inPurpose = filterTemplates(templates, { purpose: state.purpose });
  const count = (s) => inPurpose.filter((e) => e.studio === s).length;
  const studios = [...new Set(templates.map((e) => e.studio))].filter((s) => count(s) || s === state.studio);
  const chip = (id, label, n) => h("button", { type: "button", class: id === state.studio ? "is-on" : "", "aria-pressed": String(id === state.studio), "data-studio": id || "all", onclick: () => (wl.go({ page: "templates", purpose: state.purpose, studio: id }), document.querySelector(`.of-wl__chips [data-studio="${id || "all"}"]`)?.focus({ preventScroll: true })) }, label, h("small", String(n)));
  const list = filterTemplates(inPurpose, { studio: state.studio });
  const grid = h("div.of-wl__row.is-grid", { "data-keys": ".of-wl__item" }, mixed(list, !state.studio && !state.purpose).map((e, i) => templateCard(wl, e, i > 11)));
  wl.say(t("{n, plural, one {# template} other {# templates}}", { n: list.length }));
  return [
    head(title, null, pick),
    h("div.of-wl__chips", { role: "group", "aria-label": t("Studio"), "data-keys": "button" }, chip(null, t("All studios"), inPurpose.length), studios.map((s) => chip(s, t(STUDIOS[s]?.label || s), count(s)))),
    list.length ? grid : h("p.of-wl__none", t("No template of this studio has this purpose.")),
  ];
}
/** Without a filter the studios take turns, so that the first pictures show how much there is. */
export function mixed(list, on = true) {
  if (!on) return list;
  const by = new Map();
  for (const e of list) by.set(e.studio, [...(by.get(e.studio) || []), e]);
  const out = [];
  for (let i = 0; out.length < list.length; i++) for (const l of by.values()) if (l[i]) out.push(l[i]);
  return [...new Set([...homePicks(list, 8), ...out])];
}

// ------------------------------------------------------------------ Recent
const gone = new Set(); // ids of files that are not in their folder any more (desktop app)

export function recentPage(wl) {
  const { app, state } = wl;
  const list = wl.recents.filter((r) => (state.recents === "pinned" ? r.pin : state.recents === "folders" ? r.isDir : true));
  const filters = wl.recentFilters();
  const title = head(t("Recent files"), null, [wl.recents.length ? h("button.of-wl__more", { type: "button", onclick: () => app.run("file.clearRecent") }, t("Clear recent")) : null, filters.length > 1 ? wl.pick(t("Which files"), filters, state.recents, (v) => ({ page: "recent", recents: v })) : null]);
  if (!list.length) {
    const off = app.prefs.showRecent === false || Number(app.prefs.recentLimit) === 0;
    return [title, h("div.of-wl__none", h("p", off ? t("The list of recent files is switched off.") : t("Files that you open or save appear here.")), off ? h("button.of-wl__btn", { type: "button", onclick: () => app.run("edit.preferences") }, t("Open Settings")) : h("button.of-wl__btn", { type: "button", onclick: () => app.run("file.open") }, t("Open file…")))];
  }
  checkFiles(wl, list);
  const groups = [["pinned", t("Pinned")], ["new", t("Today and yesterday")], ["old", t("Earlier")]];
  return [title, h("div.of-wl__list", { "data-keys": ".of-wl__file" }, groups.map(([id, label]) => {
    const rows = list.filter((r) => recentGroup(r) === id);
    return rows.length ? h("div.of-wl__group", h("h3", label), rows.map((r) => fileRow(wl, r))) : null;
  }))];
}

function fileRow(wl, r) {
  const kind = kindOfRecent(r);
  const lost = gone.has(r.id);
  const label = nameOfRecent(r);
  const what = [r.isDir ? t("Folder") : null, kind && t(kind.short)].filter(Boolean).join(" · ");
  const main = h("button.of-wl__file", { type: "button", title: r.path || r.name }, recentPicture(wl, r), h("span", h("b", r.name), h("small", lost ? t("Not in its folder any more") : what)), h("span.d", placeOf(r)), h("span.d", ago(r.time)));
  main.addEventListener("click", () => (lost ? wl.app.run("file.open") : wl.openRecent(r)));
  const more = h("button.of-wl__dots", { type: "button", "aria-label": t("More for {name}", { name: label }), "aria-haspopup": "menu" }, icon(r.pin ? "pin-angle-fill" : "three-dots"));
  const row = h("div.of-wl__filerow", { class: `${lost ? "is-gone" : ""}${r.pin ? " is-pinned" : ""}` }, main,
    lost ? h("span.of-wl__lost", h("button.of-wl__btn", { type: "button", onclick: () => wl.app.run("file.open") }, t("Find…")), h("button.of-wl__btn", { type: "button", onclick: () => remove(wl, r) }, t("Remove"))) : more);
  more.addEventListener("click", () => {
    const b = more.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left, clientY: b.bottom }));
  });
  return markContext(row, "welcome-recent", { recent: r });
}
async function remove(wl, r) {
  wl.app.emit("recents", await (await import("../../core/storage.js")).removeRecent(r.id));
}
/** Desktop app: looks once per window whether the files are still there. A place it may not look at counts as there. */
async function checkFiles(wl, list) {
  if (wl.checked) return;
  wl.checked = true;
  const { platform } = await import("../../platform/index.js");
  if (!platform.fileExists) return;
  const before = [...gone].join();
  await Promise.all(list.filter((r) => r.path).map(async (r) => ((await platform.fileExists(r.path)) === false ? gone.add(r.id) : gone.delete(r.id))));
  if ([...gone].join() !== before && wl.state.page === "recent") wl.draw();
}

// ------------------------------------------------------------------ Learn
let guides = null;
/** The guides that lead somewhere now: not those of a studio that is switched off. */
export async function loadGuides(app) {
  guides ||= (await import("../guide/guides.js")).GUIDES;
  return guides.filter((g) => !g.studio || STUDIOS[g.studio] || (kindById(g.studio)?.studio === "office"));
}
export const guideStudio = (g) => (g.studio ? t(kindById(g.studio)?.label || STUDIOS[g.studio]?.label || g.studio) : t("Every studio"));
export const guideIcon = (g) => (g.studio ? kindById(g.studio)?.icon || kindOfStudio(g.studio)?.icon : null) || "mortarboard";
export async function startGuideOf(wl, g) {
  wl.close();
  (await import("../guide/show.js")).startGuide(wl.app, g);
}

export function learnPage(wl) {
  const row = (name, sub, ic, run) => h("button.of-wl__res", { type: "button", onclick: run }, h("span.of-wl__ic", icon(ic)), h("span", h("b", name), h("small", sub)), h("span.of-wl__btn", { "aria-hidden": "true" }, t("Show me")));
  const list = h("div.of-wl__list", { "data-keys": ".of-wl__res" }, row(t("Where is what?"), t("Tools, panels, undo, zoom. One minute"), "compass", () => tour(wl)));
  loadGuides(wl.app).then((gs) => {
    list.append(...gs.map((g) => row(tm(g.title), guideStudio(g), guideIcon(g), () => startGuideOf(wl, g))));
    for (const b of [...list.children].slice(1)) b.tabIndex = -1;
  });
  return [head(t("Learn by doing"), t("A pointer leads you through the real app. You do every click yourself.")), list];
}
