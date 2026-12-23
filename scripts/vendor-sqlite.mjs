// Bundles the pinned SQLite WebAssembly build (package.json devDependency "@sqlite.org/sqlite-wasm") into
// app/vendor/sqlite/: one minified ESM file, sqlite3.wasm and the license. Apps built in the Vibe Studio store their
// data with it (app/src/appdata/, docs/adr/0041-vibe-app-builder.md). It is loaded with the first app that uses data,
// is not precached and not part of the total download budget, like KaTeX and PDF.js.
//
//   node scripts/vendor-sqlite.mjs            (also run by npm run vendor)
import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function vendorSqlite({ out = join(root, "app", "vendor", "sqlite") } = {}) {
  const dir = join(root, "node_modules", "@sqlite.org", "sqlite-wasm");
  const { version } = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  await mkdir(out, { recursive: true });
  await build({
    stdin: { contents: 'export { default } from "@sqlite.org/sqlite-wasm";', resolveDir: root },
    outfile: join(out, "sqlite3.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    minify: true,
    legalComments: "none",
    target: "es2021",
    banner: { js: `/* SQLite ${version} compiled to WebAssembly. SQLite is in the public domain; the npm package is Apache-2.0, see LICENSE. */` },
  });
  await copyFile(join(dir, "dist", "sqlite3.wasm"), join(out, "sqlite3.wasm"));
  await copyFile(join(dir, "LICENSE.md"), join(out, "LICENSE"));
  console.log(`vendor: SQLite ${version} bundled ->`, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await vendorSqlite();
