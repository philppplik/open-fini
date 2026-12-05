// Bundles the pinned three.js (package.json devDependency "three") into app/vendor/three/three.webgpu.js: the WebGPU
// build with its WebGL 2 backend, TSL and a few addons, minified into one ESM file. The World Studio loads it on demand
// (app/src/world/render/three.js); it is not precached and not part of the total download budget (like KaTeX and
// PDF.js), the service worker caches it on first use.
//
//   node scripts/vendor-three.mjs            (also run by npm run vendor)
//   OPENFINI_THREE_DIR=<dir> node scripts/vendor-three.mjs   use an unpacked three package instead of node_modules/three
import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Maps the bare "three" specifiers to files of the package; "three" itself is the WebGPU build (it exports the core). */
function threeResolver(threeDir) {
  return {
    name: "three-paths",
    setup(b) {
      b.onResolve({ filter: /^three(\/.*)?$/ }, (args) => {
        const sub = args.path.slice("three".length);
        if (sub === "" || sub === "/webgpu") return { path: join(threeDir, "build", "three.webgpu.js") };
        if (sub === "/tsl") return { path: join(threeDir, "build", "three.tsl.js") };
        if (sub.startsWith("/examples/jsm/")) return { path: join(threeDir, sub.slice(1)) };
        return { errors: [{ text: `vendor-three: unexpected import “${args.path}”` }] };
      });
    },
  };
}

export async function vendorThree({ threeDir = process.env.OPENFINI_THREE_DIR || join(root, "node_modules", "three"), out = join(root, "app", "vendor", "three") } = {}) {
  threeDir = resolve(threeDir);
  const pkg = JSON.parse(await readFile(join(threeDir, "package.json"), "utf8"));
  await mkdir(out, { recursive: true });
  await build({
    entryPoints: [join(root, "scripts", "three-entry.mjs")],
    outfile: join(out, "three.webgpu.js"),
    bundle: true,
    format: "esm",
    minify: true,
    legalComments: "none",
    target: "es2022",
    plugins: [threeResolver(threeDir)],
    banner: { js: `/* three.js r${pkg.version.split(".")[1]} (${pkg.version}) WebGPU build with TSL and addons. Copyright 2010-2026 three.js authors. MIT License, see LICENSE. */` },
  });
  await copyFile(join(threeDir, "LICENSE"), join(out, "LICENSE"));
  console.log(`vendor: three.js ${pkg.version} bundled ->`, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await vendorThree();
