// The search of the welcome window: templates, an empty document of a size or kind, your files, help, and at the end
// always Vibe (when AI is on). The field keeps the focus; the arrow keys move the mark, Enter takes it.
import { h, prettyShortcut } from "../../core/util.js";
import { t, tm } from "../../i18n/index.js";
import { STUDIOS } from "../../studios/registry.js";
import { aboutOf, kindOf, nameOf } from "../../catalog/index.js";
import { sizesOf } from "../../catalog/kinds.js";
import { norm, parseSize, searchItems } from "../../catalog/search.js";
import { ago, icon, kindOfRecent, placeOf, recentPicture, templatePicture } from "./parts.js";
import { guideIcon, guideStudio, loadGuides, startGuideOf } from "./pages.js";

let guides = [];
let chosen = null; // the row that was marked by hand, for the words it was marked for

/** What fits the words: { templates, empty: [{ kind, size, name }], files, help }. Pure apart from the language. */
export function results(query, { templates = [], kinds = [], recents = [], help = [] }) {
  const items = (list, f) => searchItems(query, list.map((x) => ({ x, ...f(x) }))).map((r) => r.x);
  const found = items(templates, (e) => ({ name: [t(e.name), e.name, ...Object.values(e.names || {})].join(" "), words: `${e.words} ${kindOf(e)}`, about: aboutOf(e) })).slice(0, 5);
  const byKind = items(kinds.filter((k) => k.id !== "vibe"), (k) => ({ name: `${t(k.label)} ${t(k.short)}`, words: `${k.words} ${t(STUDIOS[k.studio]?.label || k.studio)} ${k.studio}` }));
  const size = parseSize(query);
  const canvas = byKind.filter((k) => k.canvas);
  let empty = [];
  if (size) empty = [{ kind: canvas[0] || kinds.find((k) => k.id === "drawing"), size: { ...size, id: "", name: "", dpi: size.unit === "px" ? 96 : 300 } }];
  else {
    const q = norm(query).trim();
    const named = kinds.filter((k) => k.canvas || k.id === "document").flatMap((k) => sizesOf(k).filter((s) => q.length > 1 && (norm(t(s.name)) === q || norm(s.name) === q || q.split(/\s+/).includes(norm(s.name)))).map((s) => ({ kind: k, size: s })));
    empty = [...(canvas.length ? named.filter((n) => canvas.includes(n.kind)) : named), ...byKind.map((kind) => ({ kind, size: null }))].slice(0, 3);
  }
  const files = items(recents, (r) => ({ name: r.name, words: r.path || "" })).slice(0, 4);
  const byWords = help.filter((g) => g.match?.test(query));
  return { templates: found, empty: empty.filter((e) => e.kind), files, help: [...new Set([...byWords, ...items(help, (g) => ({ name: tm(g.title) }))])].slice(0, 3) };
}

export function searchPage(wl) {
  const { app, state } = wl;
  const q = state.query;
  if (!guides.length) loadGuides(app).then((g) => ((guides = g), state.query && wl.draw()));
  const r = results(q, { templates: wl.templates || [], kinds: wl.kinds, recents: wl.recents, help: guides });
  const rows = [];
  const addRow = (id, pic, name, sub, run) => {
    const el = h("div.of-wl__res", { role: "option", id: `of-wl-${rows.length}`, "data-id": id, "aria-selected": "false" }, pic, h("span", h("b", name), h("small", sub)), h("kbd", { "aria-hidden": "true" }));
    el.addEventListener("click", () => run(el));
    el.addEventListener("pointermove", () => mark(rows.findIndex((x) => x.el === el)));
    rows.push({ id, el, run });
    return el;
  };
  const sign = (name) => h("span.of-wl__ic", { "aria-hidden": "true" }, icon(name));
  const group = (label, list) => (list.length ? h("div.of-wl__group", { role: "group", "aria-label": label }, h("h3", { "aria-hidden": "true" }, label), list) : null);

  const none = !r.templates.length && !r.files.length && !r.help.length;
  const empties = () => r.empty.map(({ kind, size }) => addRow(`new:${kind.id}:${size?.w || ""}`, sign(kind.icon),
    size ? t("Empty {kind}, {w} × {h} {unit}", { kind: t(kind.short), w: size.w, h: size.h, unit: size.unit }) : t("Empty {kind}", { kind: t(kind.short) }),
    [size?.name && t(size.name), t("Opens in {studio}", { studio: t(STUDIOS[kind.studio]?.label || kind.studio) })].filter(Boolean).join(" · "), (el) => wl.useEmpty(kind.id, size, el)));
  const sized = !!parseSize(q);
  const groups = [
    sized ? group(t("Start empty"), empties()) : null,
    group(t("Templates"), r.templates.map((e) => addRow(e.id, templatePicture(e), nameOf(e), [kindOf(e), aboutOf(e)].filter(Boolean).join(" · "), (el) => wl.useTemplate(e, el)))),
    sized ? null : group(t("Start empty"), empties()),
    group(t("Your files"), r.files.map((f) => addRow(`file:${f.id}`, recentPicture(wl, f), f.name, [kindOfRecent(f) && t(kindOfRecent(f).short), placeOf(f), ago(f.time)].filter(Boolean).join(" · "), () => wl.openRecent(f)))),
    group(t("Help"), r.help.map((g) => addRow(`help:${g.id}`, sign(guideIcon(g)), tm(g.title), `${guideStudio(g)} · ${t("Show me how, step by step")}`, () => startGuideOf(wl, g)))),
  ];
  const n = rows.length;
  const vibe = app.prefs.aiEnabled ? h("div.of-wl__vibe", addRow("vibe", sign("of:vibe"), none && !sized ? t("Ask Vibe to make it") : t("Ask Vibe to make “{words}”", { words: q }), t("The assistant builds it while you watch. Uses the AI you have set up."), () => wl.askVibe(q))) : null;

  let at = -1;
  function mark(i) {
    if (!rows.length) return;
    at = (i + rows.length) % rows.length;
    for (const [k, { el, id }] of rows.entries()) {
      const on = k === at;
      el.classList.toggle("is-hot", on);
      el.setAttribute("aria-selected", String(on));
      el.querySelector("kbd").textContent = id === "vibe" ? prettyShortcut("Mod+Enter") : on ? t("Enter") : "";
    }
    chosen = { q, id: rows[at].id };
    document.querySelector(".of-wl__find input")?.setAttribute("aria-activedescendant", rows[at].el.id);
  }
  wl.searchKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      mark(at + (e.key === "ArrowDown" ? 1 : -1));
      rows[at]?.el.scrollIntoView({ block: "nearest" });
      return true;
    }
    if (e.key !== "Enter" || e.isComposing) return false;
    const hit = e.ctrlKey || e.metaKey ? rows.find((x) => x.id === "vibe") : rows[at];
    hit?.run(hit.el);
    return true;
  };
  // Vibe is never what Enter does by itself: only a hit, or a row that was chosen with the arrow keys
  const again = chosen?.q === q ? rows.findIndex((x) => x.id === chosen.id) : -1;
  if (again >= 0) mark(again);
  else if (n) mark(0);
  else {
    at = -1;
    if (rows.length) rows[0].el.querySelector("kbd").textContent = prettyShortcut("Mod+Enter");
  }
  wl.say(t("{n, plural, =0 {No results} one {# result} other {# results}}", { n }));
  const list = h("div.of-wl__list", { id: "of-wl-results", role: "listbox", "aria-label": t("Results") }, groups, vibe);
  if (!none || (sized && !none)) return [list];
  return [h("div.of-wl__first.is-none", h("h2", t("No template, file or help for “{words}”", { words: q })), h("p", rows.length ? t("Try fewer words, or start one of these:") : t("Try fewer words, or other ones."))), list];
}
