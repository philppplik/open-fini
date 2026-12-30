// The contract between the export dialog and a studio, as code. Pure (no DOM), so the dialog, the assistant's tools, the
// command line and the tests read the same goals. How to register a studio: docs/export.md ("A dialog for your studio").
//
//   defineExport(def) -> def          checks a registration and returns it; throws with a sentence that says what is wrong
//   goalOf(def, id)                   a goal by id, or null
//   goalSettings(goal, env, formats, format?)   the settings of a goal for this document and one of its formats
//   goalFormats(goal, formats)       the formats a goal offers, only those that can be written here
//   shownOn(goal, format)             the fields of a goal in one of its formats
//   pageOfOption(def, key)            the page that holds an option
//   searchEntries(def, options, tr)   entries for searchSettings() of ui/settings-nav.js
//
// @typedef {object} ExportGoal
//   id, label, icon, hint            what it is for, in words of everyday life; the hint is one sentence
//   more        boolean              stands behind "More goals"
//   settings    object | (env, format) => object   values of the option schema that differ from its defaults
//   show        string[]             option keys on the goal itself, "format" first, at most MAX_SHOWN
//   only        { [option]: formats }    a field that the goal shows only for some of its formats
//   formats     string[]             formats to choose from on the goal, best first
//   checked, source                  date (YYYY-MM-DD) and links, when limits of a platform stand behind it
// @typedef {object} ExportPage
//   id, label, icon, hint
//   groups      [{ title?, options: string[] }]   every option of the schema stands on exactly one page
//   custom      string               name of a part that the session draws (session.custom[name])
const N_ = (s) => s; // marks text for the i18n extractor (engine code does not import the i18n runtime)

export const MAX_SHOWN = 5;
export const MAX_GOALS = 4;
export const MAX_PAGES = 9;

const ID = /^[a-z][a-z0-9-]*$/;
const fail = (studio, text) => {
  throw new Error(`Export dialog of ${studio || "a studio"}: ${text}`);
};

export function defineExport(def) {
  const { studio, goals = [], pages = [] } = def || {};
  if (!studio) fail("", "`studio` is missing");
  if (!goals.length) fail(studio, "needs at least one goal");
  if (goals.filter((g) => !g.more).length > MAX_GOALS) fail(studio, `shows more than ${MAX_GOALS} goals; mark the others with \`more: true\``);
  if (pages.length > MAX_PAGES) fail(studio, `has more than ${MAX_PAGES} pages`);
  const seen = new Set();
  const names = new Set();
  for (const [what, list] of [["goal", goals], ["page", pages]]) {
    for (const x of list) {
      if (!ID.test(x.id || "")) fail(studio, `a ${what} has no usable id (${x.id})`);
      if (seen.has(`${what}:${x.id}`)) fail(studio, `two ${what}s are called ${x.id}`);
      seen.add(`${what}:${x.id}`);
      if (!x.label || !x.icon || !x.hint) fail(studio, `the ${what} ${x.id} needs a label, an icon and a hint`);
      if (names.has(x.label)) fail(studio, `“${x.label}” names two entries of the sidebar`);
      names.add(x.label);
    }
  }
  for (const g of goals) {
    if (!g.settings || !Array.isArray(g.show) || !g.formats?.length) fail(studio, `the goal ${g.id} needs settings, show and formats`);
    if (g.show.length > MAX_SHOWN) fail(studio, `the goal ${g.id} shows more than ${MAX_SHOWN} fields`);
    if (g.checked && !(/^\d{4}-\d\d-\d\d$/.test(g.checked) && g.source?.length)) fail(studio, `the goal ${g.id} needs the date and the source of its limits`);
  }
  const keys = new Set();
  for (const p of pages) {
    if (!p.groups?.length && !p.custom) fail(studio, `the page ${p.id} is empty`);
    for (const k of (p.groups || []).flatMap((x) => x.options)) {
      if (keys.has(k)) fail(studio, `the option ${k} stands on two pages`);
      keys.add(k);
    }
  }
  return def;
}

export const goalOf = (def, id) => def.goals.find((g) => g.id === id) || null;

/** The goal's formats that can be written here; `formats` is the list of the schema ([{ id }]). */
export function goalFormats(goal, formats) {
  const can = new Set(formats.map((f) => f.id));
  return goal.formats.filter((id) => can.has(id));
}

/** Settings of a goal in one of its formats, or in its first possible one (a browser that cannot write WebP gets the next). */
export function goalSettings(goal, env, formats, format = null) {
  const can = goalFormats(goal, formats);
  const id = format || can[0] || "png";
  return { ...(typeof goal.settings === "function" ? goal.settings(env || {}, id) : goal.settings), format: id };
}

export const shownOn = (goal, format) => goal.show.filter((k) => !goal.only?.[k] || goal.only[k].includes(format));
export const pageOfOption = (def, key) => def.pages.find((p) => p.groups?.some((g) => g.options.includes(key))) || null;

/** True when the limits behind a goal were looked up more than a year before `now`. */
export const isOld = (goal, now = new Date()) => !!goal.checked && now - new Date(goal.checked) > 366 * 86400e3;

/** One search entry per goal, page and option; `words` are other names people type ("dpi" finds Resolution). */
export function searchEntries(def, options, tr = (s) => s, words = {}) {
  const both = (...l) => l.filter(Boolean).flatMap((s) => [s, tr(s)]).join(" ").toLowerCase();
  const out = [];
  for (const g of def.goals) out.push({ view: `goal:${g.id}`, label: tr(g.label), path: tr(N_("Goals")), isPage: true, title: both(g.label), text: `${both(g.label, g.hint)} ${g.words || ""}` });
  for (const p of def.pages) {
    out.push({ view: `page:${p.id}`, label: tr(p.label), path: tr(N_("Settings")), isPage: true, title: both(p.label), text: `${both(p.label, p.hint)} ${p.words || ""}` });
    for (const key of (p.groups || []).flatMap((g) => g.options)) {
      const o = options.find((x) => x.key === key);
      if (o) out.push({ view: `page:${p.id}`, key, label: tr(o.label), path: tr(p.label), title: both(o.label), text: `${both(o.label, o.hint, ...(o.choices || []).map((c) => c.label))} ${words[key] || ""}`.toLowerCase() });
    }
  }
  return out;
}
