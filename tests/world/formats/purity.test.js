// The format modules are pure: no DOM or GPU, no three.js, only relative imports inside engine/ (concept §9, ADR 0035).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DIR = join(ROOT, "app", "src", "engine", "world", "formats");
const FILES = [...readdirSync(DIR).filter((f) => f.endsWith(".js")).map((f) => join(DIR, f)), join(ROOT, "app", "src", "engine", "world", "optimize.js")];
const MINE = ["common.js", "interchange.js", "materials.js", "gltf.js", "obj.js", "mtl.js", "stl.js", "ply.js", "import.js", "export.js", "index.js", "optimize.js"];
const BANNED = ["window", "document", "navigator", "HTMLCanvasElement", "OffscreenCanvas", "createImageBitmap", "WebGL2RenderingContext", "GPUDevice", "localStorage", "fetch", "XMLHttpRequest"];

test("format sources reference no DOM, network or GPU API and never import three.js", () => {
  for (const f of FILES.filter((x) => MINE.some((n) => x.endsWith(`${sep}${n}`)))) {
    const src = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    const code = src.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, "\"\"");
    for (const name of BANNED) assert.ok(!new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(code), `${relative(ROOT, f)} mentions ${name}`);
    for (const [, a, b] of src.matchAll(/(?:import|export)[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = a || b;
      assert.ok(spec.startsWith("."), `${relative(ROOT, f)}: bare import ${spec}`);
      assert.ok(!/three/i.test(spec), `${relative(ROOT, f)} imports ${spec}`);
      const target = resolve(dirname(f), spec);
      assert.ok(target.startsWith(join(ROOT, "app", "src", "engine") + sep) || target.startsWith(join(ROOT, "app", "src", "collab") + sep) || target === join(ROOT, "app", "src", "scene", "keyframes.js"), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
});

test("every format module imports in plain Node with DOM globals poisoned", async () => {
  const saved = {};
  for (const g of ["window", "document", "navigator"]) {
    saved[g] = Object.getOwnPropertyDescriptor(globalThis, g);
    Object.defineProperty(globalThis, g, { get: () => { throw new Error(`touched ${g}`); }, configurable: true });
  }
  try {
    for (const f of FILES) await import(pathToFileURL(f).href);
  } finally {
    for (const [g, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, g, d);
      else delete globalThis[g];
    }
  }
});
