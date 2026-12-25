// The texts of a bundled extension that people read, for its locales/<code>.json (the English text is the key):
// tr("…"), t("…"), N_("…"), the STRINGS object, the static HTML of panels, and names and titles of the manifest.
//
//   node scripts/ext-strings.mjs                lists missing and unused translations of every extension
//   node scripts/ext-strings.mjs <folder>       prints the untranslated texts of one extension as JSON
// tests/extensions-bundled/locales.test.js keeps every extension complete.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EXT_DIR, sharedImports } from "./pack-extensions.mjs";

const STR = String.raw`"((?:[^"\\\n]|\\.)*)"`;
const CALL = new RegExp(String.raw`(?<![\w.])(?:kit\.)?(?:tr|t|N_|i18n\.t)\(\s*${STR}`, "g");
const lit = (s) => JSON.parse(`"${s}"`);

function fromCode(code, out) {
  const strings = /const STRINGS = \{([\s\S]*?)\n\};/.exec(code)?.[1] || "";
  const keys = new Set();
  for (const m of strings.matchAll(new RegExp(String.raw`^\s*(\w+): ${STR}`, "gm"))) {
    keys.add(m[1]);
    if (m[1] !== "title") out.add(lit(m[2]));
  }
  for (const m of code.matchAll(CALL)) out.add(lit(m[1]));
  // both arms of tr(x ? "a" : "b")
  for (const m of code.matchAll(new RegExp(String.raw`(?<![\w.])tr\([^"()]*\? ${STR} : ${STR}`, "g"))) out.add(lit(m[1])), out.add(lit(m[2]));
  for (const k of keys) out.delete(k);
}

/** Has words to translate: not a number, a format or a language name. */
const words = (s) => /[A-Za-z]{2}/.test(s) && !/^(PNG|JPG|WebP|SVG|PDF|HTML|CSS|JSON|html|css|js|javascript|json|my-card|https?:\S+)$/.test(s);

/** Texts of the shared code, translated once in _shared/locales; the packer adds them to every extension that uses _shared. */
const sharedLocale = (code) => JSON.parse(readFileSync(join(EXT_DIR, "_shared", "locales", `${code}.json`), "utf8"));

export function extensionStrings(folder) {
  const dir = join(EXT_DIR, folder);
  const out = new Set();
  const src = existsSync(join(dir, "src")) ? readdirSync(join(dir, "src")).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(dir, "src", f), "utf8")) : [];
  const keys = new Set(src.flatMap((c) => [...(/const STRINGS = \{([\s\S]*?)\n\};/.exec(c)?.[1] || "").matchAll(/^\s*(\w+): "/gm)].map((m) => m[1])));
  for (const c of src) fromCode(c, out);
  for (const f of new Set(src.flatMap(sharedImports))) fromCode(readFileSync(join(EXT_DIR, "_shared", f), "utf8"), out);
  if (src.some((c) => sharedImports(c).includes("tools.js"))) for (const m of src.join("\n").matchAll(new RegExp(String.raw`(?<![\w.])(?:label|hint|placeholder|group|title): ${STR}`, "g"))) if (/[A-Z ]/.test(m[1])) out.add(lit(m[1])); // fields of kit controls
  for (const k of keys) out.delete(k);
  if (existsSync(join(dir, "panel"))) {
    for (const f of readdirSync(join(dir, "panel")).filter((x) => x.endsWith(".html"))) {
      const html = readFileSync(join(dir, "panel", f), "utf8").replace(/^[\s\S]*<body>/, "");
      for (const m of html.matchAll(/>([^<]+)</g)) if (words(m[1])) out.add(m[1].trim());
      for (const m of html.matchAll(/\b(?:title|placeholder|aria-label)="([^"]+)"/g)) if (words(m[1])) out.add(m[1]);
    }
  }
  const m = JSON.parse(readFileSync(join(dir, "openfini-extension.json"), "utf8"));
  out.add(m.name);
  out.add(m.description);
  const c = m.contributes || {};
  for (const x of [...(c.commands || []), ...(c.panels || []), ...(c.importers || []), ...(c.exporters || [])]) out.add(x.title);
  for (const x of [...(c.templates || []), ...(c.themes || [])]) out.add(x.label);
  return new Set([...out].filter(words));
}

export const extensionFolders = () => readdirSync(EXT_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(EXT_DIR, d.name, "openfini-extension.json"))).map((d) => d.name);

/** { missing: string[], unused: string[] } of one extension and language. */
export function compareLocale(folder, code = "de") {
  const want = extensionStrings(folder);
  const file = join(EXT_DIR, folder, "locales", `${code}.json`);
  const have = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const shared = existsSync(join(EXT_DIR, folder, "src")) && readdirSync(join(EXT_DIR, folder, "src")).some((f) => sharedImports(readFileSync(join(EXT_DIR, folder, "src", f), "utf8")).length) ? sharedLocale(code) : {};
  return { missing: [...want].filter((s) => !have[s] && !shared[s]), unused: Object.keys(have).filter((s) => !want.has(s)), have };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv[2]) console.log(JSON.stringify(compareLocale(process.argv[2]).missing, null, 1));
  else for (const f of extensionFolders()) {
    const { missing, unused } = compareLocale(f);
    console.log(`${f}: ${missing.length} missing, ${unused.length} unused${unused.length ? ` (${unused.map((s) => JSON.stringify(s)).join(", ")})` : ""}`);
  }
}
