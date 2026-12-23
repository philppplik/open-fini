// Bundles the pinned xterm.js and three of its addons (package.json devDependencies "@xterm/...") into
// app/vendor/xterm/: one minified ESM file, the stylesheet and the license. The Code studio loads it with the first
// terminal (app/src/ui/code/terminal-view.js, desktop only); it is not precached and not part of the total download
// budget, like KaTeX and PDF.js.
//
//   node scripts/vendor-xterm.mjs            (also run by npm run vendor)
//   OPENFINI_XTERM_DIR=<dir> node scripts/vendor-xterm.mjs   use <dir>/node_modules instead of the repository's
import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function vendorXterm({ from = process.env.OPENFINI_XTERM_DIR || root, out = join(root, "app", "vendor", "xterm") } = {}) {
  const modules = join(resolve(from), "node_modules");
  const dir = join(modules, "@xterm", "xterm");
  const { version } = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  await mkdir(out, { recursive: true });
  await build({
    entryPoints: [join(root, "scripts", "xterm-entry.mjs")],
    outfile: join(out, "xterm.js"),
    nodePaths: [modules],
    bundle: true,
    format: "esm",
    minify: true,
    legalComments: "none",
    target: "es2021",
    banner: { js: `/* xterm.js ${version} with the fit, search and web-links addons. Copyright 2017-2026 The xterm.js authors. MIT License, see LICENSE. */` },
  });
  await copyFile(join(dir, "css", "xterm.css"), join(out, "xterm.css"));
  await copyFile(join(dir, "LICENSE"), join(out, "LICENSE"));
  console.log(`vendor: xterm.js ${version} bundled ->`, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await vendorXterm();
