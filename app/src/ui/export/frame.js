// The common frame of the export dialogs: goals, own presets and settings in the sidebar, the preview in the middle, the
// options at the right, the files and the Export button below. It knows no studio: what it shows comes from a definition
// (engine/export/contract.js), what it does from a session. How to add a studio: docs/export.md, "A dialog for your studio".
//
//   openExportFrame(app, def, createSession, { format?, page? })
//
// @typedef {object} ExportSession      made by createSession(app, { onState }) (may be async)
//   doc, file, name                    the document, the line under the title, the name of the file without extension
//   env, schema                        facts for the option schema, and the schema (SCHEMA of engine/export/choice.js)
//   preview    { el, update({ st, fileName, tiles }), makeReal?(), dispose() }   reports to onState(state):
//              { phase: "busy"|"done"|"error"|"stopped", files, bytes, about, name, warnings, small, width, height, tiles }
//   check(st, { goal, state, fileName })  -> [{ id, level: "stop"|"warn"|"info", text, page?, key?, fix?: { label, settings } }]
//   fact(key, st, fileName) -> string  a line below a field
//   labelOf?(def, value) -> string     another word for a choice
//   custom     { [name]: ({ close }) -> { el, dispose? } }     parts that are no options
//   ext(st), formatName(st), run(st, fileName), email?(st, fileName), dispose()
import { h, empty } from "../../core/util.js";
import { t, N_, tm, formatDate } from "../../i18n/index.js";
import { platform } from "../../platform/index.js";
import { openDialog, isDialogOpen, promptDialog, confirmDialog } from "../dialogs.js";
import { iconEl } from "../toolbox.js";
import { openLink } from "../links.js";
import { nameField } from "../export-ask.js";
import { searchSettings } from "../settings-nav.js";
import { goalOf, goalFormats, isOld, searchEntries, shownOn, MAX_SHOWN } from "../../engine/export/contract.js";
import { createChoices, rememberDoc } from "../../engine/export/choice.js";
import { BUILTIN_PRESETS, validPresetList, presetFile, readPresetFile } from "../../engine/export/options.js";
import { fieldRow, formatTiles } from "./fields.js";
import { fileSize, errorText } from "./text.js";

const SHOWN_PRESETS = 5;
const NOTES = 2;

let css = null;
/** The styles of the export dialogs; loaded with the first one, before it shows. */
function loadCss() {
  css ||= new Promise((done) => {
    const link = h("link", { rel: "stylesheet", href: new URL("styles/export.css", document.baseURI).href });
    link.onload = link.onerror = done;
    document.head.append(link);
  });
  return css;
}

export async function openExportFrame(app, def, createSession, { format = null, page = null } = {}) {
  if (isDialogOpen("export")) return; // never a second one
  let onState = () => {};
  const [session] = await Promise.all([createSession(app, { onState: (s) => onState(s) }), loadCss()]);
  if (isDialogOpen("export")) return session.dispose();
  const { env, schema, doc } = session;

  // ---------------------------------------------------------------- the choice
  const own = () => (validPresetList(app.prefs.exportPresets) ? app.prefs.exportPresets : []);
  const ready = BUILTIN_PRESETS.map((p) => ({ name: t(p.name), settings: p.settings }));
  const presets = () => [...own(), ...ready.filter((p) => !own().some((x) => x.name === p.name))];
  const choices = createChoices({ def, env, schema, presets });
  let choice = choices.start({ remembered: app.prefs.exportDocs?.[doc.id], last: app.prefs.exportLast?.[def.studio], defaults: app.prefs.exportDefaults || {}, format });
  let st = choices.settings(choice);
  const kept = new Map(); // changes of a goal or preset, for when the person comes back to it
  let fileName = session.name;
  let state = { phase: "busy", files: 0, bytes: 0, warnings: [], tiles: {} };
  let query = "";
  let more = !!goalOf(def, choice.goal)?.more;
  let morePresets = false;
  const viewOf = (c) => (c.goal ? `goal:${c.goal}` : c.preset ? `preset:${c.preset}` : `page:${def.pages[0].id}`);
  let view = page ? `page:${page}` : viewOf(choice);
  let parts = []; // custom parts on the page that is open

  // ---------------------------------------------------------------- elements
  const live = h("div.of-set__status", { role: "status" });
  const search = h("input.of-set__search", { type: "search", placeholder: t("Find a setting"), "aria-label": t("Find a setting"), spellcheck: false });
  const tabs = h("div.of-set__tabs");
  const closeBtn = (cls) => h("button.of-ibtn.of-exp__close", { type: "button", class: cls, "aria-label": t("Close"), title: t("Close"), onclick: () => close() }, iconEl("x-lg"));
  const nav = h("nav.of-set__nav", { "aria-label": t("Goals and settings") }, closeBtn("in-list"), h("div.of-exp__title", { "aria-hidden": "true" }, t("Export")), h("div.of-exp__file", { title: session.file }, session.file), h("div.of-exp__search", iconEl("search"), search), tabs);
  const options = h("div.of-exp__options", { role: "region", "aria-label": t("Settings") });
  const notes = h("div.of-exp__notes");
  const total = h("strong");
  const target = h("button.of-exp__name", { type: "button", title: t("Change the file name"), onclick: () => go(nameView(), { key: "name" }) });
  const goBtn = h("button.of-btn.of-btn--primary.of-exp__go", { type: "button", onclick: () => finish("run") }, t("Export"));
  const mail = session.email ? h("button.of-btn.of-exp__mail", { type: "button", onclick: () => finish("email") }, iconEl("envelope"), h("span", t("Send by email…"))) : null;
  const root = h(
    "div.of-set.of-exp", live, nav,
    h("div.of-exp__mid", h("section.of-exp__preview", { "aria-label": t("Preview") }, session.preview.el, notes), options),
    h("div.of-exp__foot", h("div.of-exp__sum", total, h("div", target)), mail, goBtn),
  );
  const nameView = () => `page:${(def.pages.find((p) => p.custom === "name") || def.pages.at(-1)).id}`;
  const narrow = () => getComputedStyle(tabs).getPropertyValue("--narrow").trim() === "1";

  // A button that is replaced while it is pressed never gets its click: redraws that a person did not ask for wait.
  let pressed = false;
  const waiting = new Map();
  const whenFree = (id, fn) => (pressed ? void waiting.set(id, fn) : fn());
  const release = () => setTimeout(() => { // after the click
    pressed = false;
    const list = [...waiting.values()];
    waiting.clear();
    if (root.isConnected) for (const fn of list) fn();
  });
  root.addEventListener("pointerdown", () => (pressed = true), true);
  for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, release, true);

  // ---------------------------------------------------------------- changes
  /** `final` is false while something is dragged or typed: the controls stay as they are. */
  function set(key, value, final = true) {
    choice = choices.set(choice, key, value);
    settle(key, final);
  }
  function apply(settings) {
    for (const [k, v] of Object.entries(settings)) choice = choices.set(choice, k, v);
    settle(null, true);
  }
  function settle(key, final) {
    st = choices.settings(choice);
    if (key && key !== "format") drawn.values[key] = st[key]; // its control shows the change already
    refreshFacts();
    if (final) {
      // after the event, so that Tab has moved on and the new field gets the focus back
      clearTimeout(redraw);
      redraw = setTimeout(() => whenFree("redraw", () => {
        if (!root.isConnected) return;
        if (isDrawn()) renderReset();
        else renderOptions(document.activeElement?.closest?.(".of-exp__options [data-key]")?.dataset.key);
        renderNav();
      }));
    }
    renderFoot();
    ask();
  }
  function ask(now = false) {
    const goal = view.startsWith("goal:") ? goalOf(def, choice.goal) : null;
    const tiles = goal ? Object.fromEntries(goalFormats(goal, schema.formats(env)).map((id) => [id, choices.settings(choice, id)])) : {};
    if (tiles[st.format]) tiles[st.format] = st;
    session.preview.update({ st, fileName, tiles }, now);
  }
  function choose(next) {
    const id = viewOf(choice);
    kept.set(id, choice);
    const to = viewOf(next);
    if (to === id && (next.goal || next.preset)) return go(to);
    choice = kept.get(to) || next;
    st = choices.settings(choice);
    state = { ...state, phase: "busy", tiles: {} };
    go(to);
    ask(true);
  }

  // ---------------------------------------------------------------- sidebar
  function item(id, label, icon, { mark = null, quiet = false, expanded, onClick } = {}) {
    const active = view === id;
    const b = h("button.of-set__tab", {
      type: "button", tabindex: "-1", title: label, class: `${active ? "active" : ""}${quiet ? " of-exp__quiet" : ""}`,
      "aria-current": active ? "page" : undefined, "aria-expanded": expanded === undefined ? undefined : String(expanded), "data-nav": id,
    }, iconEl(icon), h("span", label), mark);
    b.addEventListener("click", onClick || (() => go(id)));
    return b;
  }
  const said = (text) => h("span.of-exp__said", `, ${text}`);
  function renderNav() {
    const hadFocus = tabs.contains(document.activeElement) ? document.activeElement.dataset.nav : null;
    const top = tabs.scrollTop;
    empty(tabs);
    if (query) return renderHits();
    const group = (title, ...rows) => tabs.append(h("div.of-set__navgroup", { role: "group", "aria-label": title }, h("div.of-set__group-title", { "aria-hidden": "true" }, title), rows));
    const check = (on) => (on ? h("b", iconEl("check-lg"), said(t("chosen"))) : null);
    const goalRow = (g) => item(`goal:${g.id}`, t(g.label), g.icon, { mark: check(choice.goal === g.id), onClick: () => choose({ goal: g.id, preset: null, format: null, edits: {} }) });
    const front = def.goals.filter((g) => !g.more);
    const rest = def.goals.filter((g) => g.more);
    group(t("Goals"), front.map(goalRow), rest.length ? item("more-goals", t("More goals"), more ? "chevron-down" : "chevron-right", { quiet: true, expanded: more, onClick: () => ((more = !more), renderNav()) }) : null, more ? rest.map(goalRow) : null);

    const mine = own();
    const presetRow = (p, mineToo) => {
      const b = item(`preset:${p.name}`, p.name, mineToo ? "bookmark-star" : "bookmark", { mark: check(choice.preset === p.name), onClick: () => choose({ goal: null, preset: p.name, format: null, edits: {} }) });
      if (mineToo) {
        b.addEventListener("contextmenu", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const { showContextMenu } = await import("../menus.js");
          showContextMenu(app, e.clientX, e.clientY, presetActions(p).map((a) => ({ label: a.label, icon: a.icon, run: a.run })), { label: p.name });
        });
      }
      return b;
    };
    const chosenHidden = choice.preset && !mine.slice(0, SHOWN_PRESETS).some((p) => p.name === choice.preset);
    group(
      t("My presets"),
      mine.slice(0, morePresets ? undefined : SHOWN_PRESETS).map((p) => presetRow(p, true)),
      !morePresets && chosenHidden ? presets().filter((p) => p.name === choice.preset).map((p) => presetRow(p, mine.includes(p))) : null,
      item("more-presets", t("More presets"), morePresets ? "chevron-down" : "chevron-right", { quiet: true, expanded: morePresets, onClick: () => ((morePresets = !morePresets), renderNav()) }),
      morePresets ? [
        ready.map((p) => presetRow(p, false)),
        item("import-presets", t("Import presets…"), "box-arrow-in-right", { quiet: true, onClick: importPresets }),
        mine.length ? item("export-presets", t("Export presets…"), "box-arrow-up", { quiet: true, onClick: () => savePresets(mine) }) : null,
      ] : null,
    );

    const changed = choices.changed(choice);
    const problems = session.check(st, facts());
    group(t("Settings"), def.pages.filter((p) => pageFields(p).length || p.custom).map((p) => {
      const n = problems.filter((x) => x.page === p.id && x.level !== "info").length;
      const isChanged = p.groups?.some((g) => g.options.some((k) => changed.has(k)));
      const mark = n ? h("b.of-exp__count", String(n), said(t("{n, plural, one {# problem} other {# problems}}", { n }))) : isChanged ? h("b.of-exp__dot", said(t("changed"))) : null;
      return item(`page:${p.id}`, t(p.label), p.icon, { mark });
    }));
    tabs.scrollTop = top;
    const here = [...rows()].find((x) => x.dataset.nav === hadFocus) || tabs.querySelector('[aria-current="page"]') || tabs.querySelector(".of-set__tab");
    here.tabIndex = 0;
    if (hadFocus) here.focus({ preventScroll: true });
  }
  const rows = () => [...tabs.querySelectorAll(".of-set__tab")];
  const focusRow = (b) => {
    if (!b) return;
    for (const x of rows()) x.tabIndex = x === b ? 0 : -1;
    b.focus();
  };
  tabs.addEventListener("keydown", (e) => {
    const b = e.target.closest(".of-set__tab");
    if (!b || e.ctrlKey || e.metaKey || e.altKey) return;
    const list = rows();
    const i = list.indexOf(b);
    const open = b.getAttribute("aria-expanded");
    if (e.key === "ArrowDown") focusRow(list[i + 1]);
    else if (e.key === "ArrowUp") i ? focusRow(list[i - 1]) : search.focus();
    else if (e.key === "Home") focusRow(list[0]);
    else if (e.key === "End") focusRow(list.at(-1));
    else if ((e.key === "ArrowRight" && open === "false") || (e.key === "ArrowLeft" && open === "true")) b.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---------------------------------------------------------------- search
  let index = null;
  function renderHits() {
    index ||= searchEntries(def, schema.options, t, def.words);
    const usable = new Set(schema.visible(st, env).map((d) => d.key));
    const hits = searchSettings(index, query);
    for (const e of hits) {
      const off = e.key && e.key !== "format" && !usable.has(e.key);
      const b = h("button.of-set__tab.of-set__hit", { type: "button", tabindex: "-1", title: e.label, "data-nav": `${e.view}#${e.key || ""}` }, h("span", h("b", e.label), h("small", off ? t("Not for {format} with these settings", { format: session.formatName(st) }) : e.path)));
      b.addEventListener("click", () => {
        search.value = query = "";
        if (e.view.startsWith("goal:")) choose({ goal: e.view.slice(5), preset: null, format: null, edits: {} });
        else go(e.view, { key: off ? null : e.key });
      });
      tabs.append(b);
    }
    if (!hits.length) tabs.append(h("div.of-set__empty", t("No settings match “{query}”.", { query })));
    else rows()[0].tabIndex = 0;
    live.textContent = hits.length ? t("{n, plural, one {# setting found} other {# settings found}}", { n: hits.length }) : t("No settings match “{query}”.", { query });
    tabs.scrollTop = 0;
  }
  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase();
    root.classList.remove("is-page");
    renderNav();
  });
  search.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && !search.value) return;
    e.stopPropagation();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusRow(tabs.querySelector('.of-set__tab[tabindex="0"]'));
    } else if (e.key === "Enter" && query) tabs.querySelector(".of-set__hit")?.click();
    else if (e.key === "Escape") {
      e.preventDefault();
      search.value = query = "";
      renderNav();
    }
  });

  // ---------------------------------------------------------------- options
  const visible = () => new Map(schema.visible(st, env).map((d) => [d.key, d]));
  function pageFields(p) {
    const can = visible();
    return (p.groups || []).flatMap((g) => g.options).filter((k) => k === "format" || can.has(k));
  }
  /** Keys on the open view, in groups. */
  function groupsOf(id) {
    const [kind, name] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    const can = visible();
    const use = (keys) => keys.filter((k) => k === "format" || can.has(k));
    if (kind === "goal") return [{ options: use(shownOn(goalOf(def, name), st.format)) }];
    if (kind === "preset") {
      const p = presets().find((x) => x.name === name);
      const keys = ["format", ...Object.keys(p?.settings || {}), "quality", "sizeMode", "background"];
      return [{ options: use([...new Set(keys)]).filter((k) => k !== "naming" && k !== "metadata").slice(0, MAX_SHOWN) }];
    }
    return (def.pages.find((p) => p.id === name)?.groups || []).map((g) => ({ ...g, options: use(g.options) })).filter((g) => g.options.length);
  }
  let rowFacts = new Map();
  let tiles = null;
  let redraw = 0;
  let drawn = { shape: "", values: {} };
  /** The fields on the open view with their choices. */
  const shapeOf = () => JSON.stringify([view, st.format, groupsOf(view).flatMap((g) => g.options).map((k) => {
    const d = schema.options.find((o) => o.key === k);
    return [k, d?.type === "enum" ? schema.choices(d, st, env).map((c) => c.value) : 0];
  })]);
  const isDrawn = () => shapeOf() === drawn.shape && Object.entries(drawn.values).every(([k, v]) => st[k] === v);
  function refreshFacts() {
    for (const [k, el] of rowFacts) el.textContent = session.fact(k, st, fileName);
  }
  function renderOptions(focusKey = null) {
    for (const p of parts) p.dispose?.();
    parts = [];
    rowFacts = new Map();
    tiles = null;
    const top = options.scrollTop;
    const had = options.contains(document.activeElement);
    const [kind, name] = [view.slice(0, view.indexOf(":")), view.slice(view.indexOf(":") + 1)];
    const goal = kind === "goal" ? goalOf(def, name) : null;
    const pg = kind === "page" ? def.pages.find((p) => p.id === name) : null;
    const preset = kind === "preset" ? presets().find((p) => p.name === name) : null;
    const back = h("button.of-set__back", { type: "button", onclick: toList }, iconEl("chevron-left"), h("span", t("All settings")));
    const fact = (key) => {
      const el = h("small.of-exp__fact");
      el.textContent = session.fact(key, st, fileName);
      rowFacts.set(key, el);
      return el;
    };
    const row = (key) => {
      if (key === "format") {
        const all = schema.formats(env);
        const ids = goal ? goalFormats(goal, all) : null;
        const formats = ids ? ids.map((id) => all.find((f) => f.id === id)) : all;
        if (!formats.some((f) => f.id === st.format)) formats.push(all.find((f) => f.id === st.format));
        const made = formatTiles({ formats, value: st.format, sizes: goal ? state.tiles : {}, onChange: (v) => set("format", v, true) });
        if (goal) tiles = made;
        made.el.append(fact("format"));
        return made.el;
      }
      return fieldRow(schema.options.find((o) => o.key === key), { st, env, schema, labelOf: session.labelOf, fact: fact(key), set });
    };
    const body = [];
    for (const g of groupsOf(view)) body.push(g.title ? h("h3", t(g.title)) : null, g.options.map(row));
    if (pg?.custom === "name") body.unshift(nameRow());
    else if (pg?.custom) {
      const part = session.custom[pg.custom]({ close });
      parts.push(part);
      body.push(part.el);
    }
    if (goal?.checked) body.push(source(goal));
    if (preset && own().includes(preset)) body.push(h("div.of-exp__actions", presetActions(preset).map((a) => h("button.of-btn", { type: "button", onclick: a.run }, iconEl(a.icon), t(a.label)))));
    empty(options).append(
      back, closeBtn("in-page"),
      h("h2", { tabindex: "-1" }, goal || pg ? t((goal || pg).label) : name),
      h("p.of-exp__lead", goal || pg ? t((goal || pg).hint) : t("Your saved settings. Everything else is on the pages under Settings.")),
      ...body.flat().filter(Boolean),
      resetRow,
    );
    renderReset();
    drawn = { shape: shapeOf(), values: Object.fromEntries(groupsOf(view).flatMap((g) => g.options).map((k) => [k, st[k]])) };
    options.scrollTop = top;
    if (focusKey) focusField(focusKey);
    else if (had) options.querySelector("h2").focus({ preventScroll: true });
  }
  const resetRow = h("div.of-exp__reset");
  function renderReset() {
    const had = resetRow.contains(document.activeElement);
    const isChanged = !!(choice.goal || choice.preset) && (choice.format !== null || Object.keys(choice.edits).length > 0);
    const undo = () => {
      choice = choices.reset(choice);
      settle(null, true);
    };
    resetRow.replaceChildren(
      ...(isChanged ? [h("button", { type: "button", onclick: undo }, iconEl("arrow-counterclockwise"), choice.goal ? t("Back to the goal") : t("Back to the preset"))] : []),
      h("button", { type: "button", onclick: savePreset }, iconEl("bookmark-plus"), t("Save as preset")),
    );
    if (had) options.querySelector("h2").focus({ preventScroll: true }); // the button is gone
  }
  function nameRow() {
    const f = nameField(fileName);
    f.input.addEventListener("keydown", (e) => e.key === "Enter" && f.input.blur());
    f.input.addEventListener("sl-input", () => {
      fileName = String(f.input.value || "").trim() || session.name;
      refreshFacts();
      renderFoot();
      ask();
    });
    return h("div.of-exp__row.wide", { "data-key": "name" }, h("span", { "aria-hidden": "true" }, t("File name")), f.input);
  }
  function source(goal) {
    const date = formatDate(new Date(`${goal.checked}T12:00:00`));
    return h("p.of-exp__source", isOld(goal) ? t("Sizes checked on {date}; they may have changed since.", { date }) : t("Sizes checked on {date}.", { date }), " ",
      goal.source.map((url, i) => h("button", { type: "button", title: url, onclick: () => openLink(url, { app }) }, goal.source.length > 1 ? t("Source {n}", { n: i + 1 }) : t("Source"))));
  }
  const FIELD = "sl-switch, sl-select, sl-range, sl-input, input, [role=radio][aria-checked=true], button";
  async function focusField(key, mark = false) {
    const el = options.querySelector(`[data-key="${key}"]`);
    const ctl = el?.querySelector(FIELD);
    if (!ctl) return;
    if (ctl.localName.includes("-")) await customElements.whenDefined(ctl.localName).then(() => ctl.updateComplete);
    if (!ctl.isConnected) return;
    ctl.focus({ preventScroll: !mark });
    if (!mark) return;
    el.scrollIntoView({ block: "nearest" });
    el.classList.add("is-hit");
    setTimeout(() => el.classList.remove("is-hit"), 2000);
  }

  /** Shows a goal, a preset or a page; with `key` that field gets the focus. */
  function go(id, { key = null } = {}) {
    const from = view;
    view = id;
    if (id.startsWith("goal:") && goalOf(def, id.slice(5))?.more) more = true;
    if (query) search.value = query = "";
    renderNav();
    renderOptions();
    renderFoot();
    options.scrollTop = 0;
    root.classList.add("is-page");
    if (key) focusField(key, true);
    else if (narrow()) options.querySelector("h2").focus();
    if (id.startsWith("goal:") && from !== id && !Object.keys(state.tiles || {}).length) ask(true);
  }
  function toList() {
    root.classList.remove("is-page");
    focusRow(tabs.querySelector('[aria-current="page"]') || rows()[0]);
  }

  // ---------------------------------------------------------------- presets
  const keepPresets = (list) => app.setPref("exportPresets", list.slice(-100));
  async function savePreset() {
    const name = (await promptDialog({ title: t("Save export preset"), label: t("Preset name"), value: "" }))?.trim().slice(0, 80);
    if (!name) return;
    keepPresets(own().filter((p) => p.name !== name).concat({ name, settings: schema.changed(st, env) }));
    choice = { goal: null, preset: name, format: null, edits: {} };
    go(viewOf(choice));
    app.toast(t("Preset “{name}” saved.", { name }), "success", 2000);
  }
  const presetActions = (p) => [
    { label: N_("Rename"), icon: "pencil", run: async () => {
      const name = (await promptDialog({ title: t("Rename preset"), label: t("Preset name"), value: p.name }))?.trim().slice(0, 80);
      if (!name || name === p.name) return;
      if (own().some((x) => x.name === name)) return app.toast(t("There is already a preset with this name."), "warning");
      keepPresets(own().map((x) => (x.name === p.name ? { ...x, name } : x)));
      if (choice.preset === p.name) choice = { ...choice, preset: name };
      go(view === `preset:${p.name}` ? `preset:${name}` : view);
    } },
    { label: N_("Share as a file…"), icon: "box-arrow-up", run: () => savePresets([p]) },
    { label: N_("Delete"), icon: "trash3", run: async () => {
      if (!(await confirmDialog({ title: t("Delete preset"), message: t("Delete the preset “{name}”?", { name: p.name }), ok: t("Delete"), danger: true }))) return;
      const at = view === `preset:${p.name}`;
      if (choice.preset === p.name) choice = { goal: null, preset: null, format: null, edits: schema.changed(st, env) }; // the settings stay as they are
      keepPresets(own().filter((x) => x.name !== p.name));
      go(at ? viewOf(choice) : view);
    } },
  ];
  const savePresets = (list) => platform.saveFile({ suggestedName: list.length === 1 ? `${list[0].name.replace(/[\\/:*?"<>|]+/g, "_")}.json` : "openfini-export-presets.json", bytes: new TextEncoder().encode(presetFile(list)), mime: "application/json", filters: [{ name: t("Export presets"), extensions: ["json"] }] });
  async function importPresets() {
    const [file] = await platform.openFiles({ accept: [{ name: t("Export presets"), extensions: ["json"] }], multiple: false });
    if (!file) return;
    try {
      const list = readPresetFile(new TextDecoder().decode(file.bytes));
      const names = new Set(list.map((p) => p.name));
      keepPresets(own().filter((p) => !names.has(p.name)).concat(list));
      renderNav();
      app.toast(t("Imported {n, plural, one {# preset} other {# presets}}.", { n: list.length }), "success", 2000);
    } catch (err) {
      app.toast(errorText(err), "danger", 5000);
    }
  }

  // ---------------------------------------------------------------- notes and footer
  const facts = () => ({ goal: goalOf(def, choice.goal), state, fileName });
  let lastSaid = "";
  function renderFoot() {
    const problems = session.check(st, facts());
    const list = [...problems];
    if (state.small) list.unshift({ id: "small", level: "info", text: state.bytes ? t("This picture is large, so the preview is a smaller version. The size is an estimate.") : t("This picture is large. The file is made when you export it."), fix: session.preview.makeReal ? { label: t("Make the real file"), run: () => session.preview.makeReal() } : null });
    for (const w of state.warnings || []) list.push({ id: "render", level: "warn", text: tm(w) });
    if (state.phase === "error" && !problems.some((p) => p.level === "stop")) list.unshift({ id: "error", level: "stop", text: state.error });
    if (state.phase === "stopped") list.unshift({ id: "stopped", level: "info", text: t("The preview was stopped."), fix: { label: t("Show again"), run: () => ask(true) } });
    const key = JSON.stringify(list.map((x) => [x.text, x.fix?.label]));
    if (notes.dataset.key !== key) whenFree("notes", () => {
      notes.dataset.key = key;
      const show = (x) => (x.page && view !== `page:${x.page}` ? h("button.of-btn", { type: "button", onclick: () => go(`page:${x.page}`, { key: x.key }) }, t("Show")) : null);
      const fix = (x) => (x.fix ? h("button.of-btn", { type: "button", onclick: () => (x.fix.run ? x.fix.run() : apply(x.fix.settings)) }, x.fix.label) : null);
      const note = (x) => h("div.of-exp__note", { class: `is-${x.level}` }, iconEl(x.level === "info" ? "info-circle" : "exclamation-triangle-fill"), h("p", x.text), show(x), fix(x));
      const hidden = list.length - NOTES;
      notes.replaceChildren(...list.slice(0, NOTES).map(note), ...(hidden > 0 ? [h("details", h("summary", t("{n, plural, one {# more note} other {# more notes}}", { n: hidden })), list.slice(NOTES).map(note))] : []));
    });
    const stop = problems.some((p) => p.level === "stop");
    goBtn.disabled = stop;
    if (mail) mail.disabled = stop;
    const n = state.files || 1;
    const size = state.phase === "busy" ? "…" : !state.bytes ? "" : state.about ? t("about {size}", { size: fileSize(state.bytes) }) : fileSize(state.bytes);
    total.textContent = stop ? t("Cannot be exported yet") : [t("{n, plural, one {# file} other {# files}}", { n }), size].filter(Boolean).join(" · ");
    target.textContent = n > 1 ? `${fileName}.zip` : state.name || `${fileName}.${session.ext(st)}`;
    target.hidden = stop;
    goBtn.textContent = n > 1 ? t("Export {n} files", { n }) : t("Export");
  }
  onState = (s) => {
    state = s;
    tiles?.sizes(s.tiles || {});
    renderFoot();
    if (s.phase !== "done") return;
    whenFree("nav", () => query || renderNav()); // the number of problems can depend on the picture
    const text = s.small ? total.textContent : t("Preview, {format}, {w} by {h} pixels, {size}", { format: session.formatName(st), w: s.width, h: s.height, size: fileSize(s.bytes) });
    if (text !== lastSaid) live.textContent = lastSaid = text; // said once, when it has settled
  };

  // ---------------------------------------------------------------- the end
  function remember() {
    app.setPref("exportLast", { ...(app.prefs.exportLast || {}), [def.studio]: choices.last(choice) });
    app.setPref("exportDocs", rememberDoc(app.prefs.exportDocs, doc.id, { goal: choice.goal, preset: choice.preset, format: choice.format, edits: choice.edits, at: Date.now() }));
  }
  let done = false; // a double click must start one export, not two
  async function finish(how) {
    if (done || goBtn.disabled) return;
    done = true;
    remember();
    const work = session[how](st, fileName); // takes the finished files before the dialog lets go of them
    close();
    try {
      await work;
    } catch (err) {
      console.error(err);
      app.toast(errorText(err), "danger", 6000);
    }
  }

  const dialog = openDialog({ key: "export", title: "Export", body: root, width: 1180, cls: "of-settings of-exportframe", noHeader: true, onClose: () => {
    for (const p of parts) p.dispose?.();
    offLang();
    document.removeEventListener("keydown", onKey, true);
    for (const ev of ["pointerup", "pointercancel"]) document.removeEventListener(ev, release, true);
    session.dispose();
  } });
  const close = () => dialog.close();
  dialog.dlg.ofActions = { buttons: [{ label: "Export", run: () => finish("run") }, ...(mail ? [{ label: "Send by email…", run: () => finish("email") }] : []), { label: "Cancel", run: close }], close }; // for the voice control
  const onKey = (e) => {
    if (!(e.ctrlKey || e.metaKey) || [...document.querySelectorAll("sl-dialog[open]")].pop() !== dialog.dlg) return;
    if (e.key === "Enter") finish("run");
    else if (e.key.toLowerCase() === "f") {
      if (narrow()) root.classList.remove("is-page");
      search.focus();
      search.select();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener("keydown", onKey, true); // the focus may be on nothing after a click
  dialog.dlg.addEventListener("sl-initial-focus", (e) => {
    e.preventDefault();
    goBtn.focus({ preventScroll: true }); // the last goal is ready: Enter exports
  });
  const offLang = app.on("locale", () => close());

  root.classList.add("is-page");
  renderNav();
  renderOptions();
  renderFoot();
  ask(true);
}
