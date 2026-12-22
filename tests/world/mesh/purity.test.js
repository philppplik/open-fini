// The mesh kernel is pure: it imports in Node without DOM or GPU globals, touches none of them, and depends only
// on its own modules, the OFWM codec and the Vector path flattener.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DIR = join(ROOT, "app", "src", "engine", "world", "mesh");

function files(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out.sort();
}

const BANNED = ["window", "document", "navigator", "self", "HTMLCanvasElement", "OffscreenCanvas", "WebGLRenderingContext", "WebGL2RenderingContext", "GPUDevice", "requestAnimationFrame", "localStorage", "Image", "Worker"];

test("every kernel module imports with DOM and GPU globals poisoned", async () => {
  const saved = {};
  const trap = (name) => new Proxy(function () {}, {
    get() {
      throw new Error(`mesh kernel touched ${name}`);
    },
    apply() {
      throw new Error(`mesh kernel called ${name}`);
    },
  });
  for (const g of ["window", "document", "navigator", "HTMLCanvasElement", "OffscreenCanvas", "GPUDevice", "WebGL2RenderingContext"]) {
    saved[g] = Object.getOwnPropertyDescriptor(globalThis, g);
    Object.defineProperty(globalThis, g, { value: trap(g), configurable: true, writable: true });
  }
  try {
    const list = files(DIR);
    assert.ok(list.length >= 25, `found ${list.length} modules`);
    for (const f of list) await import(pathToFileURL(f).href);
    const k = await import(pathToFileURL(join(DIR, "index.js")).href);
    // exercise a little of everything with the traps in place
    const m = k.primitive({ kind: "mascot", segments: 12 });
    const r = k.runOp("bevel", m, k.random(m, { seed: 1, ratio: 0.2, mode: "e" }), { amount: 0.01 });
    assert.deepEqual(k.validateMesh(r.mesh), []);
    k.shapeMesh({ svg: "M0 0 H10 V10 Z" }, { kind: "extrude" });
    k.meshFromBody(k.meshToBody(m));
  } finally {
    for (const [g, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, g, d);
      else delete globalThis[g];
    }
  }
});

test("kernel sources reference no DOM or GPU API and import only allowed modules", () => {
  const allowed = [join(ROOT, "app", "src", "engine", "world", "mesh-body.js"), join(ROOT, "app", "src", "engine", "world", "prim-params.js"), join(ROOT, "app", "src", "engine", "vector", "path.js")];
  for (const f of files(DIR)) {
    const src = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const name of BANNED) assert.ok(!new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(src), `${relative(ROOT, f)} mentions ${name}`);
    for (const [, spec] of src.matchAll(/(?:import|export)[^"']*?from\s*["']([^"']+)["']/g)) {
      assert.ok(spec.startsWith("."), `${relative(ROOT, f)}: bare import ${spec}`);
      const target = resolve(dirname(f), spec);
      assert.ok(target.startsWith(DIR + sep) || allowed.includes(target), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
});
