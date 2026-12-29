// Packs the bundled extensions (extensions/<folder>/) into .ofext files and writes extensions/catalog.json.
//
//   npm run ext:pack-all                        build extensions/packages/*.ofext and extensions/catalog.json
//   node scripts/pack-extensions.mjs --check    fail when the committed packages/catalog are out of date (tests/CI)
//
// Source layout of an extension folder (see docs/bundled-extensions.md):
//   openfini-extension.json   manifest (validated here with app/src/extensions/manifest.js)
//   src/lib*.js               pure logic, importable by Node tests. `export` keywords are stripped and the files are
//                             concatenated (sorted by name) in front of main.js / panel.js when packed. They may import
//                             only from ../../_shared/*.js; those files are inlined first.
//   src/main.js               background script (commands) -> main.js in the package; not needed when src/lib.js exports TOOLS and
//                             nothing else runs (extensions/_shared/tools.js: panel, assistant and `ofini extension run` share them)
//   src/panel.js              optional panel script -> panel/panel.js in the package
//   locales/<code>.json       translations; the English text is the key ("%key%" in the manifest: see en.json)
//   preview.svg               the picture on the card in the manager (2:1), also written to extensions/previews/
//   panel/index.html          only needed when the panel has its own HTML
//   panel/, icon.svg, README.md, ...   copied as they are
// The extension runtime loads exactly one `main` file and inlines panel scripts, so shared code is bundled by
// concatenation (no module loader exists inside the sandbox). Output is deterministic.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFolder, zipFiles } from "../sdk/pack.mjs";
import { unzipSync } from "../app/vendor/fflate/fflate.js";
import { STUDIO_IDS, checkPackageFiles, validateManifest } from "../app/src/extensions/manifest.js";
import { schemaOf } from "../extensions/_shared/tools.js";
import { localizeManifest } from "../app/src/extensions/i18n.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const EXT_DIR = join(root, "extensions");
const enc = new TextEncoder();
const dec = new TextDecoder();

const IMPORT_RE = /^[ \t]*import\s[^;]*?from\s+["']([^"']+)["'];?[ \t]*$/gm;
const SHARED_RE = /^\.\.\/\.\.\/_shared\/([\w-]+\.js)$/;
/** A pure module of the app that extensions reuse; the packer inlines it. Only from a _shared file. */
const APP_RE = /^\.\.\/\.\.\/app\/src\/([\w/-]+\.js)$/;
const SIBLING_RE = /^\.\/[\w-]+\.js$/; // another src/lib*.js or _shared file: it is concatenated too, so the import is dropped

/** Removes `export` and shared imports so a lib file can be inlined into a plain script. */
export function stripExports(code) {
  for (const m of code.matchAll(IMPORT_RE)) {
    if (!SHARED_RE.test(m[1]) && !SIBLING_RE.test(m[1]) && !APP_RE.test(m[1])) throw new Error(`lib files may only import from ../../_shared/ or ./lib*.js (got ${m[1]}): the sandbox has no module loader.`);
  }
  return code
    .replace(IMPORT_RE, "")
    .replace(/^export\s+(async\s+function|function|const|let|class)\b/gm, "$1")
    .replace(/^export\s*\{[^}]*\}(\s*from\s*["'][^"']+["'])?;?[ \t]*$/gm, "");
}

/** Names of the _shared files a source text imports, with the ones those import (dependencies first). */
export function sharedImports(code) {
  const out = [];
  const add = (f) => {
    if (out.includes(f)) return;
    for (const m of readFileSync(join(EXT_DIR, "_shared", f), "utf8").matchAll(IMPORT_RE)) if (!APP_RE.test(m[1])) add(m[1].replace(/^\.\//, ""));
    out.push(f);
  };
  for (const m of code.matchAll(IMPORT_RE)) if (SHARED_RE.test(m[1])) add(SHARED_RE.exec(m[1])[1]);
  return out;
}
const PANEL_HTML = '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"></head>\n<body><script src="panel.js"></script></body>\n</html>\n';
const MAIN_TOOLS = "async function activate(openfini) {\n  await serveTools(openfini, TOOLS);\n}\n";

/** The TOOLS of an extension (src/lib.js, see extensions/_shared/tools.js), or null. */
export async function toolsOf(dir) {
  const file = join(dir, "src", "lib.js");
  return existsSync(file) ? (await import(pathToFileURL(file).href)).TOOLS || null : null;
}

/** Builds the package file map of one extension folder. With `tools` their schemas are written into the manifest. */
export function stage(dir, tools = null) {
  const all = readFolder(dir);
  const files = {};
  for (const [path, bytes] of Object.entries(all)) {
    if (path.startsWith("src/") || path.startsWith("tests/") || path === "build-manifest.mjs") continue;
    // Line endings must not change the package (Windows checkouts may use CRLF): normalize text files to LF.
    files[path] = /\.(js|json|html|css|md|svg|txt)$/i.test(path) ? enc.encode(dec.decode(bytes).replace(/\r\n/g, "\n")) : bytes;
  }
  const read = (p) => (all[p] ? dec.decode(all[p]) : null);
  const libFiles = Object.keys(all).filter((p) => /^src\/lib[^/]*\.js$/.test(p)).sort();
  const shared = [...new Set([...libFiles, "src/main.js", "src/panel.js"].flatMap((p) => sharedImports(read(p) || "")))];
  const sharedCode = shared.map((f) => {
    const code = readFileSync(join(EXT_DIR, "_shared", f), "utf8");
    const app = [...code.matchAll(IMPORT_RE)].map((m) => APP_RE.exec(m[1])?.[1]).filter(Boolean);
    return [...app.map((p) => readFileSync(join(root, "app", "src", p), "utf8").replace(/\r\n/g, "\n")), code].map(stripExports).join("\n");
  });
  const lib = libFiles.length ? [...sharedCode, ...libFiles.map((p) => stripExports(read(p)))].join("\n") : null;
  const header = "// Generated by scripts/pack-extensions.mjs from src/. Edit the files in src/, not this one.\n";
  const manifest = JSON.parse(read("openfini-extension.json"));
  const bundle = (file, code = read(file)) => enc.encode(`${header}${lib ? `${lib}\n` : ""}${stripExports(code)}`);
  if (tools) {
    const list = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: schemaOf(t.controls) }));
    manifest.contributes = { ...manifest.contributes, vibeTools: list };
    files["openfini-extension.json"] = enc.encode(`${JSON.stringify(manifest, null, 2)}\n`);
  }
  for (const [path, bytes] of Object.entries(files)) {
    const code = /^locales\/([\w-]+)\.json$/.exec(path)?.[1];
    const common = code && join(EXT_DIR, "_shared", "locales", `${code}.json`);
    if (shared.length && common && existsSync(common)) files[path] = enc.encode(JSON.stringify({ ...JSON.parse(readFileSync(common, "utf8")), ...JSON.parse(dec.decode(bytes)) }));
  }
  if (read("src/main.js") != null) files[manifest.main || "main.js"] = bundle("src/main.js");
  else if (manifest.main && /export const TOOLS\b/.test(lib ? libFiles.map(read).join("") : "")) files[manifest.main] = bundle("", MAIN_TOOLS); // only offers its tools
  if (read("src/panel.js") != null && !files["panel/index.html"]) files["panel/index.html"] = enc.encode(PANEL_HTML);
  if (read("src/panel.js") != null) files["panel/panel.js"] = bundle("src/panel.js");
  const ordered = { "openfini-extension.json": files["openfini-extension.json"] };
  for (const k of Object.keys(files).sort()) ordered[k] = files[k];
  return { files: ordered, manifest };
}

/** Studios an extension is useful in, from its commands and panels (the design studios and Code when it does not restrict). */
export function studiosOf(manifest) {
  const c = manifest.contributes || {};
  const set = new Set();
  let unrestricted = false;
  for (const x of [...(c.commands || []), ...(c.panels || [])]) {
    if (x.studios?.length) x.studios.forEach((s) => set.add(s));
    else unrestricted = true;
  }
  if (unrestricted || !set.size) return ["vector", "pixel", "layout", "code"];
  return STUDIO_IDS.filter((s) => set.has(s));
}

/** Packs everything; returns { packages: {file: bytes}, previews: {file: bytes}, catalog }. Throws on an invalid manifest. */
export async function packAll({ hostVersion } = {}) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const dirs = readdirSync(EXT_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_") && existsSync(join(EXT_DIR, d.name, "openfini-extension.json"))).map((d) => d.name).sort();
  const packages = {};
  const previews = {};
  const entries = [];
  for (const name of dirs) {
    const { files, manifest: raw } = stage(join(EXT_DIR, name), await toolsOf(join(EXT_DIR, name)));
    const local = (code) => localizeManifest(raw, files, code);
    const en = local("en");
    const res = validateManifest(en, { hostVersion: hostVersion || pkg.version });
    const missing = res.ok ? checkPackageFiles(res.manifest, Object.keys(files)) : [];
    const errors = [...res.errors.map((e) => e.message), ...missing];
    if (errors.length) throw new Error(`extensions/${name}: ${errors.join("; ")}`);
    const bytes = await zipFiles(files);
    const file = `packages/${raw.id}-${raw.version}.ofext`;
    packages[file] = bytes;
    const texts = (m) => ({ name: m.name, description: m.description, panels: (m.contributes?.panels || []).map((p) => p.title), commands: (m.contributes?.commands || []).map((c) => c.title) });
    const codes = Object.keys(files).map((f) => /^locales\/([\w-]+)\.json$/.exec(f)?.[1]).filter((c) => c && c !== "en").sort();
    if (raw.preview) previews[`previews/${raw.id}${raw.preview.slice(raw.preview.lastIndexOf("."))}`] = files[raw.preview];
    entries.push({
      id: raw.id,
      ...texts(en),
      ...(codes.length && { text: Object.fromEntries(codes.map((c) => [c, texts(local(c))])) }),
      ...(raw.keywords && { keywords: raw.keywords }),
      ...(raw.preview && { preview: `previews/${raw.id}${raw.preview.slice(raw.preview.lastIndexOf("."))}` }),
      ...(raw.contributes?.vibeTools?.length && { tools: raw.contributes.vibeTools.length }),
      version: raw.version,
      engines: raw.engines.openfini,
      permissions: raw.permissions || [],
      studios: studiosOf(raw),
      icon: [raw.icon, raw.contributes?.commands?.[0]?.icon].find((i) => i && /^[a-z0-9-]+$/.test(i)) || "puzzle", // a Bootstrap Icons name for the gallery
      file,
    });
  }
  return { packages, previews, catalog: { version: 1, extensions: entries } };
}

/** True when two ZIPs hold the same files with the same bytes (compressed bytes may differ between zlib builds). */
export function sameContent(a, b) {
  const x = unzipSync(new Uint8Array(a));
  const y = unzipSync(new Uint8Array(b));
  const kx = Object.keys(x).sort();
  return kx.join(" ") === Object.keys(y).sort().join(" ") && kx.every((k) => Buffer.compare(Buffer.from(x[k]), Buffer.from(y[k])) === 0);
}

/** extensions/tools.js: the tools of the extensions for `ofini extension` (literal imports, so the CLI bundler finds them). */
export async function toolIndex() {
  const rows = [];
  for (const d of readdirSync(EXT_DIR, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name).sort()) {
    const dir = join(EXT_DIR, d);
    const tools = !d.startsWith("_") && existsSync(join(dir, "openfini-extension.json")) && (await toolsOf(dir));
    if (!tools) continue;
    const m = JSON.parse(readFileSync(join(dir, "openfini-extension.json"), "utf8"));
    rows.push(`  ${JSON.stringify(d)}: { name: ${JSON.stringify(m.name)}, description: ${JSON.stringify(m.description)}, load: () => import("./${d}/src/lib.js") },`);
  }
  return `// Generated by scripts/pack-extensions.mjs: the extensions whose tools \`ofini extension run\` can use.\nexport const EXTENSIONS = {\n${rows.join("\n")}\n};\n`;
}

export const catalogText = (catalog) => `${JSON.stringify(catalog, null, 2)}\n`;

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const check = process.argv.includes("--check");
  try {
    const { packages, previews, catalog } = await packAll();
    const stale = [];
    const out = join(EXT_DIR, "packages");
    mkdirSync(out, { recursive: true });
    if (!check) for (const f of readdirSync(out)) if (f.endsWith(".ofext") && !(`packages/${f}` in packages)) rmSync(join(out, f));
    for (const [file, bytes] of Object.entries(packages)) {
      const target = join(EXT_DIR, file);
      if (check) {
        if (!existsSync(target) || !sameContent(bytes, readFileSync(target))) stale.push(file);
      } else writeFileSync(target, bytes);
    }
    mkdirSync(join(EXT_DIR, "previews"), { recursive: true });
    if (!check) for (const f of readdirSync(join(EXT_DIR, "previews"))) if (!(`previews/${f}` in previews)) rmSync(join(EXT_DIR, "previews", f));
    for (const [file, bytes] of Object.entries(previews)) {
      const target = join(EXT_DIR, file);
      if (!check) writeFileSync(target, bytes);
      else if (!existsSync(target) || Buffer.compare(Buffer.from(dec.decode(readFileSync(target)).replace(/\r\n/g, "\n")), Buffer.from(bytes))) stale.push(file);
    }
    const cat = join(EXT_DIR, "catalog.json");
    const index = join(EXT_DIR, "tools.js");
    if (check) {
      if (!existsSync(index) || readFileSync(index, "utf8").replace(/\r\n/g, "\n") !== (await toolIndex())) stale.push("tools.js");
      if (!existsSync(cat) || readFileSync(cat, "utf8") !== catalogText(catalog)) stale.push("catalog.json");
      if (stale.length) {
        console.error(`pack-extensions: out of date: ${stale.join(", ")}. Run: npm run ext:pack-all`);
        process.exit(1);
      }
      console.log("pack-extensions: packages and catalog are up to date");
    } else {
      writeFileSync(cat, catalogText(catalog));
      writeFileSync(index, await toolIndex());
      for (const e of catalog.extensions) console.log(`packed ${e.id}@${e.version} (${packages[e.file].length} bytes)`);
    }
  } catch (err) {
    console.error(`pack-extensions: ${err.message}`);
    process.exit(1);
  }
}
