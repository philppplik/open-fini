// i18n catalog tooling. See docs/i18n.md.
//
//   node scripts/i18n-extract.mjs            extract + report (writes app/src/i18n/locales/en.json)
//   node scripts/i18n-extract.mjs --check    CI mode: nothing is written; exits 1 when en.json is stale, a locale file has
//                                            keys that are not in the catalog, placeholders differ from English or a plural
//                                            message has invalid syntax. Missing translations are only reported
//                                            (add --strict to fail on them as well).
//   node scripts/i18n-extract.mjs --missing de   list the untranslated keys of one locale
//
// What is scanned in app/src: t("text"), t("text", {params}), t("id", "Default text"), N_("text") and, because command and menu
// tables are static data that is translated at render time, the implicit patterns in IMPLICIT below.
// Dynamic keys (template literals with ${}) cannot be extracted and are reported as warnings.

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { findTexts, handling, isName } from "./lib/ui-texts.mjs";
import { placeholders, validateMessage } from "../app/src/i18n/format.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SRC = join(root, "app", "src");
export const LOCALE_DIR = join(SRC, "i18n", "locales");

/** Files whose static tables are translated at render time: [path test, regex with the text in group 1 (double-quoted literal)]. */
const STR = String.raw`"((?:[^"\\\n]|\\.)*)"`;
const sceneFile = (p) => p.startsWith("scene/") || p === "studios/scene.js";
const slidesFile = (p) => p.startsWith("office/slides/") || p === "commands/office-slides.js";
export const IMPLICIT = [
  { test: (p) => p === "ui/menus.js" || p === "studios/office.js" || p === "studios/proto.js" || p === "studios/world.js" || p === "world/menus.js", re: new RegExp(String.raw`\blabel:\s*${STR}`, "g") },
  { test: (p) => p.startsWith("commands/"), re: new RegExp(String.raw`\bdef\(\s*"[\w.\-]+"\s*,\s*${STR}`, "g") },
  // Office Suite app manifests (office/<kind>/manifest.js): app, format and template texts, translated by the launcher
  { test: (p) => /^office\/[\w-]+\/manifest\.js$/.test(p), re: new RegExp(String.raw`\b(?:label|description|blurb):\s*${STR}`, "g") },
  // context-menu items of the whiteboard (translated by the context-menu service)
  { test: (p) => p === "commands/office-board.js", re: new RegExp(String.raw`\blabel:\s*${STR}`, "g") },
  // DOM helpers (i18n/dom.js) and icon buttons (their label is the tooltip and aria-label, translated by iconButton itself)
  { test: () => true, re: new RegExp(String.raw`\btspan\(\s*${STR}`, "g") },
  { test: () => true, re: new RegExp(String.raw`\bta\(\{([^}]*)\}\)`, "g"), inner: new RegExp(String.raw`:\s*${STR}`, "g") },
  { test: () => true, re: new RegExp(String.raw`\biconButton\(\{[^}]*?\blabel:\s*${STR}`, "g") },
  // static content tables, translated by their renderers (tour.js, onboarding.js, shell.js, studio-bar.js, titlebar.js)
  { test: (p) => p === "ui/tour-steps.js" || p === "ui/whats-new.js", re: new RegExp(String.raw`\b(?:title|body|text):\s*${STR}`, "g") },
  { test: (p) => p === "studios/index.js", re: new RegExp(String.raw`\bblurb:\s*${STR}`, "g") },
  // titles of the dockable panels (translated by the docking engine)
  { test: (p) => p === "ui/panels/index.js", re: new RegExp(String.raw`\btitle:\s*${STR}`, "g") },
  { test: (p) => p === "ui/titlebar.js", re: new RegExp(String.raw`\bcontrolButton\(\s*"\w+"\s*,\s*${STR}`, "g") },
  { test: (p) => p === "ui/titlebar.js", re: new RegExp(String.raw`const label = on \? ${STR} : ${STR}`, "g") },
  // dialogs, import/export and the context menus: property texts and literal toasts (translated centrally by the helpers
  // in ui/controls.js, ui/dialogs.js, ui/menus.js and the toast listener in ui/shell.js)
  { test: (p) => ["ui/export-dialog.js", "ui/import-dialogs.js", "ui/context-menu/providers.js", "ui/dialogs.js", "ui/color-settings.js", "ui/master-dialogs.js", "ui/master-canvas.js", "ui/panels/layout.js"].includes(p), re: new RegExp(String.raw`\b(?:label|title|hint|placeholder|message|ok|cancel):\s*${STR}`, "g") },
  { test: (p) => ["ui/export-dialog.js", "ui/import-dialogs.js", "ui/dialogs.js"].includes(p) || p === "commands/file.js" || p === "commands/edit.js", re: new RegExp(String.raw`\.toast\(\s*${STR}`, "g") },
  { test: (p) => p === "ui/dialogs.js", re: new RegExp(String.raw`\["((?:[^"\\\n]|\\.)*)",\s*[\d.]+,\s*[\d.]+,\s*"(?:px|mm|in)"`, "g") },
  { test: (p) => p === "ui/dialogs.js", re: new RegExp(String.raw`^\s{2}(Screen|Print|Photo|Social|Icon):`, "gm") },
  // settings schema: property texts and the sw()/seg()/num() helpers (translated by tr() when the dialog renders)
  { test: (p) => p === "ui/settings-dialog.js", re: new RegExp(String.raw`\b(?:label|text|hint|title|lead|button|placeholder):\s*${STR}`, "g") },
  { test: (p) => p === "ui/settings-dialog.js", re: new RegExp(String.raw`\b(?:sw|seg)\(\s*"[\w.]+"\s*,\s*${STR}(?:\s*,\s*${STR})?`, "g") },
  { test: (p) => p === "ui/settings-dialog.js", re: new RegExp(String.raw`\bnum\(\s*"[\w.]+"\s*,\s*${STR}\s*,[^"\n]*"[^"\n]*"(?:\s*,\s*${STR})?`, "g") },
  { test: (p) => p === "ui/settings-dialog.js", re: new RegExp(String.raw`\}\]\s*,\s*${STR}[,)]`, "g") },
  // capability definitions: labels, confirmations and messages, marked with a local N_ (they run without the i18n runtime)
  // extension permissions in plain words, marked with a local N_ (the validator also runs without the i18n runtime)
  { test: (p) => p === "extensions/manifest.js", re: new RegExp(String.raw`\bN_\(\s*${STR}`, "g") },
  { test: (p) => p.startsWith("capabilities/defs/"), re: new RegExp(String.raw`\bnew CapabilityError\("\w+", (?:on === m \? )?${STR}`, "g") }, // menu commands show them in a message
  { test: (p) => p.startsWith("capabilities/defs/"), re: new RegExp(String.raw`\bN_\(\s*${STR}`, "g") },
  { test: (p) => p.startsWith("commands/"), re: new RegExp(String.raw`\bregisterCommand\(\s*"[\w.\-]+"\s*,\s*\{\s*label:\s*${STR}`, "g") },
  // the short helpers of the command files (`refine("select.grow", "Grow…", …)`): a dotted command id, then its label
  { test: (p) => /(^|\/)commands(\/|\.js$)/.test(p), re: new RegExp(String.raw`(?<!\bimport)\(\s*"[a-z]\w*(?:\.[\w-]+)+"\s*,\s*${STR}`, "g") },
  // sliders of the paint tools: mk("hardness", "Hardness", …) (translated by sliderField)
  { test: (p) => p.startsWith("studios/tools/") || p === "ui/panels/pixel.js", re: new RegExp(String.raw`\bmk\(\s*"\w+"\s*,\s*${STR}`, "g") },
  // categories on the start page of the Office Studio (office/launcher.js)
  { test: (p) => /^office\/\w+\/manifest\.js$/.test(p), re: new RegExp(String.raw`\bcategory:\s*${STR}`, "g") },
  // color management: button() labels (translated by ui/controls.js) and the preflight message templates of the pure
  // engine and the Doctor checks (core/doctor/), which mark them with a local N_ (they cannot import the i18n runtime)
  { test: (p) => p === "ui/color-settings.js", re: new RegExp(String.raw`\bbutton\(\s*${STR}`, "g") },
  { test: (p) => p === "engine/color/preflight.js" || p === "engine/export/options.js" || p === "engine/layout/merge-source.js" || p.startsWith("core/doctor/"), re: new RegExp(String.raw`\bN_\(\s*${STR}`, "g") },
  // confirmation dialogs with literal texts on one line (confirmDialog and the dialog buttons translate them)
  { test: () => true, re: new RegExp(String.raw`(?<=confirmDialog\(\{[^\n]*)\b(?:title|message|ok|extra):\s*${STR}`, "g") },
  // AI actions of the context menus: name of the action, title and field of its question (translated by runQuickAction and promptDialog)
  { test: (p) => p === "vibe/quick-actions.js", re: new RegExp(String.raw`\b(?:run|ask)\(\s*${STR}(?:\s*,\s*${STR}\s*,\s*${STR}\s*,\s*\()?`, "g") },
  // the menus of the Office apps: ["Title", "command command …"]
  { test: (p) => p === "studios/office.js", re: new RegExp(String.raw`^\s*\[${STR},\s*"[\w.]+ `, "gm") },
  // the word processor (ui/office/): toolbar groups and context-menu labels, literal toasts (translated by the toolkit, the menu service and app.toast)
  { test: (p) => p === "ui/office/workspace.js" || p === "ui/office/context-menu.js", re: new RegExp(String.raw`\blabel:\s*${STR}`, "g") },
  { test: (p) => p.startsWith("ui/office/") || p === "commands/office.js", re: new RegExp(String.raw`\.toast\(\s*${STR}`, "g") },
  // Office Suite apps: toolkit control and dialog texts, manifests, undo labels and model errors (translated by the
  // toolkit, openDialog, commitOffice callers and the apps' toasts)
  { test: (p) => p.startsWith("office/sheet/") || p.startsWith("office/toolkit/"), re: new RegExp(String.raw`\b(?:label|title|description|blurb):\s*${STR}`, "g") },
  { test: (p) => p.startsWith("office/sheet/"), re: /\bcommit\(([^,]*?),/g, inner: new RegExp(String.raw`(?:^\s*|[?:]\s*)${STR}`, "g") },
  { test: (p) => p === "office/sheet/model.js", re: new RegExp(String.raw`\bnew Error\(\s*${STR}`, "g") },
  // collaboration UI: literal toasts and dialog texts (translated by app.toast / confirmDialog / promptDialog) and tab labels
  { test: (p) => p.startsWith("ui/collab/"), re: new RegExp(String.raw`\.toast\(\s*${STR}`, "g") },
  { test: (p) => p.startsWith("ui/collab/"), re: new RegExp(String.raw`\b(?:title|message|ok|label):\s*${STR}`, "g") },
  // Presentation app: static labels (manifest, layouts, themes, menus), toolkit buttons and undo-step names
  { test: slidesFile, re: new RegExp(String.raw`\b(?:label|description|blurb):\s*${STR}`, "g") },
  { test: slidesFile, re: /\bname:\s*"([A-Z][^"\\\n]*)"/g },
  { test: slidesFile, re: new RegExp(String.raw`\b(?:cmd|btn)\(\s*"[\w-]+"\s*,\s*${STR}`, "g") },
  { test: slidesFile, re: new RegExp(String.raw`\b(?:commit|deckOp|insertElement)\(\s*${STR}`, "g") },
  { test: slidesFile, re: new RegExp(String.raw`\b(?:toggleStyle|format)\([^;]*?,\s*${STR}\)`, "g") },
  { test: (p) => p === "office/slides/model.js", re: /"(Click to add [a-z]+)"/g },
  // Scene Studio: static labels (tools, presets, templates, effects, menus), panel rows and buttons, undo-step names
  // and the texts the pure engine marks with a local N_ (translated by the workspace, the inspector and the dialogs)
  { test: sceneFile, re: new RegExp(String.raw`\b(?:label|description|blurb):\s*${STR}`, "g") },
  { test: sceneFile, re: new RegExp(String.raw`\bN_\(\s*${STR}`, "g") },
  { test: sceneFile, re: new RegExp(String.raw`\b(?:section|row|btn)\(\s*${STR}`, "g") },
  { test: sceneFile, re: new RegExp(String.raw`\b(?:ibtn|addBtn|animRow)\(\s*(?:id|"[\w-]+")\s*,\s*${STR}`, "g") },
  { test: sceneFile, re: /\b(?:commit(?:Seq|Draft)?|editSelected)\(([^,]*?),/g, inner: new RegExp(String.raw`(?:^\s*|[?:]\s*)${STR}`, "g") },
  // World Studio: notes of the final renderer, which runs without the i18n runtime (translated by the dialogs)
  { test: (p) => p === "world/render/steady.js", re: new RegExp(String.raw`\bN_\(\s*${STR}`, "g") },
  { test: (p) => p === "scene/effects.js", re: new RegExp(String.raw`\b[PC]\(\s*${STR}`, "g") },
];

/**
 * Tables of plain data whose names and descriptions a person reads: English in the table, translated where they are
 * shown (t() around the name). Every group of the pattern that holds a quoted string is a text.
 */
const Q = String.raw`("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')`;
const fields = (names) => new RegExp(String.raw`(?<![\w$])(?:${names}):\s*${Q}`, "g");
const DATA = [
  { test: (p) => p.startsWith("studios/tools/"), re: new RegExp(String.raw`\bstatic label = ${Q}`, "g") },
  { test: (p) => p === "engine/web/syntax-themes.js", re: /"(High Contrast \w+)"/g }, // the other themes have names of products
  { test: (p) => p === "engine/pixel/effects-catalog.js", re: new RegExp(String.raw`(?<=: |, |\{ |^ {6})(?:"[\w-]+"|\w+): ${Q}`, "gm") },
  { test: (p) => p === "engine/pixel/effects-catalog.js", re: /^ {4}(?=(\w+): \{)/gm },
  { test: (p) => p === "engine/pixel/histogram-analysis.js", re: new RegExp(String.raw`\bissues\.push\(\s*${Q}`, "g") },
  { test: (p) => p === "engine/layout/table-styles.js" || p === "engine/layout/chart-data.js", re: new RegExp(String.raw`(?<=^\s*(?:\w+: )?\{ (?:id: '[\w-]+', )?)name: ${Q}`, "gm") },
  // the sample data of the chart gallery (translated when a chart is made from it); years, numbers and Q1 stay
  { test: (p) => p === "engine/layout/chart-data.js", re: /(?:\btitle: |\bname: (?=[^{}\n]*values: )|(?<=(?:categories: |^const MONTHS = )\[(?:'[^']*', )*))('(?=[^'\n]*[a-z]{2})[^'\n]*')/gm },
  { test: (p) => p === "engine/web/texttools-catalog.js", re: new RegExp(String.raw`\bI\("\w+", ${Q}(?:[^\n]*\bneedsArg: ${Q})?`, "g") },
  { test: (p) => p === "engine/web/charcodec.js", re: new RegExp(String.raw`^ {2}(?:"[\w-]+"|\w+): ${Q},$`, "gm") },
  { test: (p) => p === "engine/web/starters.js", re: new RegExp(String.raw`\bS\("[\w-]+", ${Q}, ${Q}, ${Q}`, "g") },
  { test: (p) => /^engine\/web\/tpl\//.test(p), re: new RegExp(String.raw`^ {2}name: ${Q},\n {2}description: ${Q}`, "gm") },
  { test: (p) => p === "engine/web/libs.js", re: fields("description|group") },
  { test: (p) => p === "engine/web/css-props.js" || p === "engine/web/viewport.js" || p === "engine/office/design.js", re: fields("label") },
  { test: (p) => p === "ui/themes.js", re: new RegExp(String.raw`^ {4}(?:name|description): ${Q}`, "gm") },
  { test: (p) => p === "customize/toolbox-model.js", re: new RegExp(String.raw`(?:\badd\(|\[\{ name: )${Q}(?:, ${Q})?`, "g") },
  { test: (p) => p === "customize/keymap.js", re: new RegExp(String.raw`^ {4}name: ${Q}|\{ id: "default", name: ${Q}`, "gm") },
  { test: (p) => p === "customize/profile.js" || p === "ui/panels/pixel.js", re: new RegExp(String.raw`(?:^ {4}|\{ (?:id: "\w+", )?)name: ${Q}`, "gm") },
  { test: (p) => p === "ui/security-center.js", re: new RegExp(String.raw`\baction\(${Q}`, "g") },
  { test: (p) => p.startsWith("commands/"), re: /\["[\w-]+", ("[A-Z](?:[^"\\\n]|\\.)*")/g }, // [["left", "Align Left", …], …]
  { test: (p) => p === "vibe/tools/index.js", re: /^ {2}(?:([A-Z]\w+)|("[A-Z][^"]+")): \["/gm }, // groups of tools in the settings
  { test: (p) => p.startsWith("vibe/tools/"), re: /"AI: ([A-Z][^"]*)"/g },
];

/** Implicit patterns also hit units, numbers and technical tokens that need no translation. */
const NOISE = new Set(["px", "mm", "cm", "in", "pt", "max", "min", "dpi", "DPI", "MB", "KB"]);
const isNoise = (s) => !/\p{L}/u.test(s) || NOISE.has(s) || s.length < 2;

function unescapeJs(s, quote) {
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, c) => {
    if (c[0] === "u" && c.length > 1) return String.fromCodePoint(parseInt(c.replace(/^u\{?|\}$/g, ""), 16));
    if (c[0] === "x" && c.length > 1) return String.fromCharCode(parseInt(c.slice(1), 16));
    return { n: "\n", t: "\t", r: "\r", "\n": "" }[c] ?? c;
  });
}

const LIT = String.raw`("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|` + "`(?:[^`\\\\]|\\\\.)*`)";
const CALL = new RegExp(String.raw`(?<![\w$.])(t|tr|N_)\(\s*${LIT}(?:\s*,\s*${LIT})?`, "g");
const DYN = new RegExp(String.raw`(?<![\w$.])(?:t|tr|N_)\(\s*\x60[^\x60]*\$\{`, "g");

function litValue(lit) {
  const q = lit[0];
  return unescapeJs(lit.slice(1, -1), q);
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "locales") continue;
      walk(full, out);
    } else if (/\.m?js$/.test(e.name)) out.push(full);
  }
  return out;
}

export const sourceFiles = () => walk(SRC).map((f) => ({ path: f, text: readFileSync(f, "utf8") }));

/** Fragments and argument checks of the file codecs ("truncated DIB", "writePsd: too many layers") and lines of MTL files. */
const isInternal = (rel, s) => /^engine\/(formats|export|world\/formats|web\/texttools)/.test(rel) && (/^[a-z]/.test(s) || /^(RLE|ZIP) (channel|image) data/.test(s) || /^[A-Z][a-z]{1,2} [\d{]/.test(s));

/** Extracts {catalog: {key: defaultText}, warnings: string[], uses: {key: [file:line]}} from sources (default: app/src). */
export function extract(files = sourceFiles(), base = SRC) {
  const catalog = {};
  const uses = {};
  const warnings = [];
  const add = (key, def, file, text, index) => {
    const line = text.slice(0, index).split("\n").length;
    const where = `${file}:${line}`;
    if (key in catalog && catalog[key] !== def) warnings.push(`${where}: id "${key}" is used with different default texts`);
    catalog[key] = def;
    (uses[key] ||= []).push(where);
  };
  for (const { path, text } of files) {
    const rel = relative(base, path).split(sep).join("/");
    if (rel.startsWith("i18n/")) continue;
    // Only files that import the i18n runtime call the real t(); other files may have a local helper named t.
    const usesI18n = /from\s+["'][^"']*i18n\/index\.js["']/.test(text);
    for (const m of usesI18n ? text.matchAll(CALL) : []) {
      const first = litValue(m[2]);
      if (m[2][0] === "`" && m[2].includes("${")) continue;
      if (m[3] !== undefined && m[1] !== "N_") add(first, litValue(m[3]), rel, text, m.index);
      else add(first, first, rel, text, m.index);
    }
    for (const m of usesI18n ? text.matchAll(DYN) : []) warnings.push(`${rel}:${text.slice(0, m.index).split("\n").length}: dynamic t() key cannot be extracted`);
    // step names, errors and the texts of the pure engines: English in the data, translated where they are shown (tm())
    for (const x of findTexts(text)) if (handling(rel, x) === "show" && !isName(x.value) && !isNoise(x.value) && !isInternal(rel, x.value)) add(x.value, x.value, rel, text, x.from);
    // plural(n, "list paragraph") and its siblings in the importers: "3 list paragraphs"
    if (/^(engine|core)\//.test(rel))
      for (const m of text.matchAll(/\b(?:plural|nodes|pl)\([\w$.]+, "([a-z][a-z -]+)"(?:, "([a-z][a-z -]+)")?\)/g)) {
        const key = `{n, plural, one {# ${m[1]}} other {# ${m[2] || `${m[1]}s`}}}`;
        add(key, key, rel, text, m.index);
      }
    for (const rule of IMPLICIT) {
      if (!rule.test(rel)) continue;
      for (const m of text.matchAll(rule.re)) {
        const found = rule.inner ? [...m[1].matchAll(rule.inner)].map((x) => x[1]) : m.slice(1);
        for (const g of found) if (g && !isNoise(g)) add(unescapeJs(g), unescapeJs(g), rel, text, m.index);
      }
    }
  }
  for (const { path, text } of files) {
    const rel = relative(base, path).split(sep).join("/");
    for (const { test, re } of DATA) {
      if (!test(rel)) continue;
      for (const m of text.matchAll(re)) {
        for (const g of m.slice(1)) {
          const s = g && (/^["']/.test(g) ? unescapeJs(g.slice(1, -1)) : g);
          if (s && !isNoise(s) && !isName(s)) add(s, s, rel, text, m.index);
        }
      }
    }
  }
  const sorted = Object.fromEntries(Object.entries(catalog).sort(([a], [b]) => a.localeCompare(b, "en")));
  return { catalog: sorted, warnings, uses };
}

export function readLocale(code) {
  const p = join(LOCALE_DIR, `${code}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
}

export const localeCodes = () => readdirSync(LOCALE_DIR).filter((f) => f.endsWith(".json") && f !== "en.json").map((f) => f.slice(0, -5));

/** Compares a locale to the catalog. Returns {errors, missing, unused}. */
export function checkLocale(code, data, catalog) {
  const errors = [];
  const missing = [];
  const unused = [];
  for (const [key, value] of Object.entries(data)) {
    if (!(key in catalog)) {
      unused.push(key);
      errors.push(`${code}: key not in the catalog: ${JSON.stringify(key)}`);
      continue;
    }
    if (typeof value !== "string") {
      errors.push(`${code}: value of ${JSON.stringify(key)} is not a string`);
      continue;
    }
    const bad = validateMessage(value);
    if (bad) errors.push(`${code}: invalid message syntax in ${JSON.stringify(key)}: ${bad}`);
    const want = placeholders(catalog[key]).join(",");
    const got = placeholders(value).join(",");
    if (!bad && want !== got) errors.push(`${code}: placeholders differ in ${JSON.stringify(key)} (English: ${want || "none"}; ${code}: ${got || "none"})`);
  }
  for (const key of Object.keys(catalog)) if (!(key in data) || data[key] === "") missing.push(key);
  return { errors, missing, unused };
}

export function checkEnglishMessages(catalog) {
  return Object.entries(catalog).flatMap(([k, v]) => {
    const bad = validateMessage(v);
    return bad ? [`en: invalid message syntax in ${JSON.stringify(k)}: ${bad}`] : [];
  });
}

const stringify = (o) => JSON.stringify(o, null, 2) + "\n";

function main(argv) {
  const check = argv.includes("--check");
  const strict = argv.includes("--strict");
  const mi = argv.indexOf("--missing");
  const { catalog, warnings } = extract();
  const enPath = join(LOCALE_DIR, "en.json");
  const errors = checkEnglishMessages(catalog);
  const current = existsSync(enPath) ? readFileSync(enPath, "utf8").replace(/\r\n/g, "\n") : "";
  if (check) {
    if (current !== stringify(catalog)) errors.push("en.json is out of date: run `npm run i18n:extract` and commit the result.");
  } else if (current !== stringify(catalog)) {
    writeFileSync(enPath, stringify(catalog));
    console.log(`Wrote ${relative(root, enPath)} (${Object.keys(catalog).length} keys).`);
  }
  for (const w of warnings) console.warn(`warning: ${w}`);
  let missingTotal = 0;
  for (const code of localeCodes()) {
    const data = readLocale(code);
    const r = checkLocale(code, data, catalog);
    errors.push(...r.errors);
    missingTotal += r.missing.length;
    const pct = Math.round(((Object.keys(catalog).length - r.missing.length) / Math.max(1, Object.keys(catalog).length)) * 100);
    console.log(`${code}: ${pct}% translated, ${r.missing.length} missing, ${r.unused.length} unused`);
    if (mi >= 0 && argv[mi + 1] === code) for (const k of r.missing) console.log(`  missing: ${JSON.stringify(k)}`);
  }
  if (strict && missingTotal) errors.push(`${missingTotal} untranslated keys (--strict).`);
  for (const e of errors) console.error(`error: ${e}`);
  console.log(`${Object.keys(catalog).length} catalog keys.`);
  process.exit(errors.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
