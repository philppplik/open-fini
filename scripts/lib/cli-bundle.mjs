// Bundles the command line (cli/ofini.mjs with every app module it can reach) for the standalone `ofini` program of
// cli/native (docs/adr/0038-installed-cli.md): split ES modules, minified, `node:` imports answered by cli/native/js,
// modules that only draw the app's window left out, all packed into one raw-deflate archive the program embeds.
import { readFileSync } from "node:fs";
import { resolve, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const JS = resolve(ROOT, "cli/native/js");
const slash = (p) => p.replace(/\\/g, "/");

/**
 * Modules that need a window. They are reached only through dynamic imports (an Office app's view, a panel, the PDF
 * renderer), never run headless, and would add 5 MB. Importing one in the program fails with a message that says so.
 */
export const WINDOW_ONLY = [/^app\/src\/ui\//, /^app\/src\/(office|scene|proto|world)\/(.+\/)?(view|host|workspace)\.js$/, /^app\/src\/sound\/(index|workspace|export\/index)\.js$/, /^app\/src\/studios\//, /^app\/vendor\/(pdfjs|codemirror|codemirror-modes|katex)\//];

/** The one exception: it also builds the Document templates of `ofini new document --template`. */
const HEADLESS_UI = "app/src/ui/office/dialogs.js";

const isWindowOnly = (rel) => rel !== HEADLESS_UI && WINDOW_ONLY.some((re) => re.test(rel));

const plugin = {
  name: "ofini-native",
  setup(b) {
    b.onResolve({ filter: /^node:/ }, (a) => ({ path: resolve(JS, `${a.path.slice(5)}.mjs`) }));
    b.onResolve({ filter: /^\.\.?\// }, (a) => {
      if (a.pluginData === "raw") return undefined;
      const abs = resolve(a.resolveDir, a.path);
      const rel = slash(relative(ROOT, abs));
      if (a.kind === "dynamic-import" && isWindowOnly(rel)) return { path: rel, namespace: "window-only" };
      // the WebAssembly file is an asset of the archive, not a file next to the script
      if (rel === "app/vendor/manifold/manifold.js" && !slash(a.importer).startsWith(slash(JS))) return { path: resolve(JS, "manifold.mjs") };
      if (rel === "cli/lib/sound-engine.mjs") return { path: resolve(JS, "sound-engine.mjs") };
      return undefined;
    });
    b.onLoad({ filter: /.*/, namespace: "window-only" }, (a) => ({ contents: `throw Object.assign(new Error(${JSON.stringify(`${a.path} needs the OpenFini app window`)}), { code: "OFINI_WINDOW_ONLY" });`, loader: "js" }));
  },
};

/** Bundles the CLI → { files: Map<name, Uint8Array>, warnings }. */
export async function bundleCli({ version, minify = true } = {}) {
  const { build } = await import("esbuild");
  const res = await build({
    absWorkingDir: ROOT,
    entryPoints: [{ in: resolve(JS, "entry.mjs"), out: "entry" }],
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    target: "es2023",
    minify,
    keepNames: false,
    write: false,
    outdir: "out",
    chunkNames: "[hash]",
    metafile: true,
    legalComments: "none",
    logLevel: "error",
    define: { "globalThis.__OFINI_VERSION__": JSON.stringify(version), "import.meta.url": '"ofini://app/x/x/x/module.js"' },
    plugins: [plugin],
  });
  const files = new Map();
  for (const f of res.outputFiles) files.set(slash(relative(resolve(ROOT, "out"), f.path)), f.contents);
  files.set("manifold.wasm", readFileSync(resolve(ROOT, "app/vendor/manifold/manifold.wasm")));
  files.set("of-sound.wasm", readFileSync(resolve(ROOT, "app/vendor/engines/of-sound.wasm")));
  return { files, metafile: res.metafile };
}

/**
 * The archive: u32 count, then per file u16 name length, name, u32 packed size, u32 size, and the raw-deflate bytes
 * (all little endian). Files stay separate so a command unpacks only the modules it uses.
 */
export function packArchive(files) {
  const parts = [];
  const u = (n, size) => {
    const b = Buffer.alloc(size);
    b.writeUIntLE(n, 0, size);
    return b;
  };
  parts.push(u(files.size, 4));
  for (const [name, data] of [...files].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const packed = deflateRawSync(data, { level: 9 });
    const n = Buffer.from(name);
    parts.push(u(n.length, 2), n, u(packed.length, 4), u(data.length, 4), packed);
  }
  return Buffer.concat(parts);
}
