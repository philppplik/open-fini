// Global command palette (Ctrl/Cmd+K or F1): every registered command, fuzzy search, shortcuts, recent commands and
// studio-aware ranking. Lists the commands that can run right now. Ranking lives in command-search.js.
import { t, tm } from "../i18n/index.js";
import { h, empty, prettyShortcut, uid as makeUid } from "../core/util.js";
import { STUDIOS } from "../studios/index.js";
import { rankCommands, pushRecent } from "./command-search.js";

/** Commands that need arguments from their caller and make no sense in a list. */
const NOT_LISTED = new Set(["file.openRecent", "file.placeFiles", "help.palette"]);

/**
 * Commands for the pages of a design. They have no `studios` (four studios share them), and a workspace studio such as
 * Office or Code hides those pages: there they would change something nobody sees.
 */
const CANVAS = /^(shape|select|pixel|layer|doc|text|layout|chart|adjust|filter|arrange|align|distribute|bool)\.|^edit\.(cut|copy|paste\w*|duplicate|delete|selectAll|deselect)$|^view\.(zoom\w+|fit\w*|rulers|grid\w*|guides|snap\w*|angledGuide|clip\w+|compare\w*)$|^file\.(place|pasteSystem|docSetup|insertPdf|extractPages|(import|export)Palette[\w.]*|export(PNG|JPG|WEBP|SVG|PDF))$/;
const hidesPages = (app) => app.studio !== "vibe" && !!STUDIOS[app.studio]?.workspace;

let open = null;

/** The commands the palette (and the Vibe `list_commands` tool) can offer right now. */
export function paletteEntries(app, { onlyEnabled = true } = {}) {
  const out = [];
  for (const c of app.commands.values()) {
    if (!c.label || NOT_LISTED.has(c.id) || c.palette === false) continue;
    if (c.studios && !c.studios.includes(app.studio)) continue;
    if (!c.studios && hidesPages(app) && CANVAS.test(c.id)) continue;
    if (onlyEnabled && c.enabled && !c.enabled(app)) continue;
    out.push({ id: c.id, label: c.label, shortcut: c.shortcut, studios: c.studios, icon: c.icon });
  }
  return out;
}

export function openCommandPalette(app, initial = "") {
  if (open) {
    open.close();
    return;
  }
  const previous = document.activeElement;
  const uid = makeUid("of-cp");
  const input = h("input.of-palette__input", { type: "text", value: initial, spellcheck: false, autocomplete: "off", role: "combobox", "aria-expanded": "true", "aria-controls": `${uid}-list`, "aria-autocomplete": "list", "aria-label": t("Search commands"), placeholder: t("Type a command…") });
  const list = h("div.of-palette__list", { role: "listbox", id: `${uid}-list`, "aria-label": t("Commands") });
  const foot = h("div.of-palette__foot", h("span", h("kbd", "↑↓"), " ", t("navigate")), h("span", h("kbd", "Enter"), " ", t("run")), h("span", h("kbd", "Esc"), " ", t("close")));
  const box = h("div.of-palette__box", { role: "dialog", "aria-modal": "true", "aria-label": t("Command palette") }, input, list, foot);
  const back = h("div.of-palette", box);
  const entries = paletteEntries(app);
  let items = [];
  let guideFor = null; // "how do I …" is answered by a guide (guide/guides.js)
  let sel = 0;

  function paint() {
    empty(list);
    if (!items.length) list.append(h("div.of-empty", input.value ? t("No matching command") : t("Nothing to run right now")));
    let lastSection = null;
    items.forEach((it, i) => {
      const heading = input.value.trim() ? null : it.recent ? t("Recent") : it.section;
      if (heading && heading !== lastSection) list.append(h("div.of-palette__section", { role: "presentation" }, t(heading)));
      lastSection = heading;
      const ent = entries.find((e) => e.id === it.id);
      const icon = ent?.icon;
      const row = h("div.of-palette__item", { role: "option", id: `${uid}-${i}`, class: i === sel ? "active" : "", "aria-selected": String(i === sel) },
        icon ? h("sl-icon", { name: icon.includes(":") ? icon.split(":")[1] : icon, library: icon.startsWith("of:") ? "of" : undefined }) : h("span.of-palette__sp"),
        h("span.of-palette__label", it.label),
        input.value.trim() ? h("span.of-palette__tag", t(it.section)) : null,
        it.shortcut ? h("span.of-palette__hint", prettyShortcut(it.shortcut)) : null);
      row.addEventListener("pointermove", () => sel !== i && setSel(i, false));
      row.addEventListener("click", () => choose(i));
      list.append(row);
    });
    input.setAttribute("aria-activedescendant", items.length ? `${uid}-${sel}` : "");
  }
  function setSel(i, scroll = true) {
    sel = (i + items.length) % Math.max(1, items.length);
    for (const [k, el] of [...list.querySelectorAll(".of-palette__item")].entries()) {
      el.classList.toggle("active", k === sel);
      el.setAttribute("aria-selected", String(k === sel));
      if (k === sel && scroll) el.scrollIntoView({ block: "nearest" });
    }
    input.setAttribute("aria-activedescendant", `${uid}-${sel}`);
  }
  function refresh() {
    items = rankCommands(entries, input.value, { studio: app.studio, recent: app.prefs.recentCommands || [] });
    const guide = guideFor?.(input.value, app);
    if (guide) items.unshift({ id: "help.showMe", label: t("Show me: {what}", { what: tm(guide.title) }), section: "Help", question: input.value });
    sel = 0;
    paint();
  }
  function close() {
    open = null;
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    if (previous?.isConnected && previous.focus) previous.focus();
  }
  function choose(i) {
    const it = items[i];
    if (!it) return;
    close();
    app.setPref("recentCommands", pushRecent(app.prefs.recentCommands || [], it.id));
    // let the palette disappear and focus return before the command (which may open a dialog) runs
    setTimeout(() => app.run(it.id, it.question && { question: it.question }), 0);
  }
  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel(sel + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel(sel - 1);
    } else if (e.key === "Home" && e.target !== input) setSel(0);
    else if (e.key === "End" && e.target !== input) setSel(items.length - 1);
    else if (e.key === "PageDown") setSel(Math.min(items.length - 1, sel + 8));
    else if (e.key === "PageUp") setSel(Math.max(0, sel - 8));
    else if (e.key === "Enter") {
      e.preventDefault();
      choose(sel);
    } else if (e.key === "Tab") {
      e.preventDefault(); // keep focus in the field: the list is driven from it
    }
  }
  input.addEventListener("input", refresh);
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("pointerdown", (e) => e.target === back && close());
  document.body.append(back);
  open = { close };
  refresh();
  // synonyms ("parent page" finds master pages) come from the generated capability catalog
  import("../capabilities/catalog.gen.js").then(({ CATALOG }) => {
    for (const c of CATALOG) {
      const e = c.command && entries.find((x) => x.id === c.command);
      if (e) e.keywords = c.keywords;
    }
    if (input.value) refresh();
  }, () => {});
  import("./guide/guides.js").then((m) => {
    guideFor = m.guideFor;
    if (input.value) refresh();
  }, () => {});
  input.focus();
  input.select();
}
