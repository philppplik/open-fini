// GPU render regression (docs/concepts/world-studio.md §4, §17.1, task T4): the fixture scene of gpu-page.js rendered on
// WebGPU and on WebGL 2 in Chromium through Playwright, compared with each other (and with a stored reference when one
// exists) within tolerance, and a simulated device / context loss that must rebuild the scene without errors.
//
// Runs only where Playwright and a GPU are available: set OPENFINI_GPU_TESTS=1 (Playwright resolved from the project
// or from OPENFINI_PLAYWRIGHT, a directory with node_modules/playwright). OPENFINI_BROWSER: another Chromium browser, for
// example Edge where Playwright's own gives no WebGPU device. Otherwise every test is skipped, as on CI
// runners without a GPU. OPENFINI_UPDATE_REFS=1 writes tests/world/render/ref/fixture-<backend>.json.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const enabled = process.env.OPENFINI_GPU_TESTS === "1";

async function loadPlaywright() {
  try {
    const base = process.env.OPENFINI_PLAYWRIGHT ? join(process.env.OPENFINI_PLAYWRIGHT, "package.json") : join(root, "package.json");
    const path = createRequire(base).resolve("playwright");
    const m = await import(pathToFileURL(path).href);
    return m.chromium ? m : m.default; // CommonJS builds only have a default export
  } catch {
    return null;
  }
}

const pw = enabled ? await loadPlaywright() : null;
const skip = !enabled ? "set OPENFINI_GPU_TESTS=1 on a machine with a GPU" : !pw ? "Playwright is not installed" : false;

let server = null;
let browser = null;
let origin = "";

async function setup() {
  if (browser) return;
  const { createServer } = await import("../../../scripts/serve.mjs");
  server = createServer({ root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await pw.chromium.launch({ headless: true, executablePath: process.env.OPENFINI_BROWSER || undefined, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=default"] });
}

async function render(backend, extra = "") {
  await setup();
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}/tests/world/render/gpu-page.html?backend=${backend}${extra}`);
    await page.waitForFunction(() => window.__result, null, { timeout: 180000 });
    return await page.evaluate(() => window.__result);
  } finally {
    await page.close();
  }
}

/** Mean absolute difference per channel (0–255) and the share of pixels differing by more than 24. */
function compare(a, b) {
  let sum = 0;
  let bad = 0;
  for (let i = 0; i < a.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a[i + c] - b[i + c]));
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    if (d > 24) bad++;
  }
  return { mean: sum / ((a.length / 4) * 3), bad: bad / (a.length / 4) };
}

const results = {};

test.after(async () => {
  await browser?.close();
  server?.close();
});

for (const backend of ["webgpu", "webgl2"]) {
  test(`the fixture renders on ${backend}`, { skip }, async (t) => {
    const r = await render(backend);
    if (["no-gpu", "webgpu"].includes(r.error)) return t.skip("no GPU in this browser");
    assert.equal(r.error, undefined, r.error);
    if (r.backend !== backend) return t.skip(`${backend} is not available here (got ${r.backend})`);
    assert.deepEqual(r.errors, []);
    assert.equal(r.beauty.length, 96 * 96 * 4);
    const center = r.beauty.slice((48 * 96 + 48) * 4, (48 * 96 + 48) * 4 + 3);
    assert.ok(center[0] > center[1] + 30, `the red cube is in the middle, got ${center}`);
    assert.ok(r.depthCenter > 2 && r.depthCenter < 6, `depth pass in meters, got ${r.depthCenter}`);
    assert.ok(r.ids.includes("n1"));
    assert.ok(r.held[1] <= r.held[0], `textures on the graphics card grow with every edit: ${r.held}`);
    results[backend] = r;
    const ref = join(here, "ref", `fixture-${backend}.json`);
    if (process.env.OPENFINI_UPDATE_REFS === "1") {
      mkdirSync(dirname(ref), { recursive: true });
      writeFileSync(ref, JSON.stringify({ width: 96, height: 96, beauty: r.beauty }));
    } else if (existsSync(ref)) {
      const c = compare(r.beauty, JSON.parse(readFileSync(ref, "utf8")).beauty);
      assert.ok(c.mean < 3 && c.bad < 0.02, `differs from the reference: ${JSON.stringify(c)}`);
    }
  });
}

test("WebGPU and WebGL 2 agree within tolerance", { skip }, (t) => {
  if (!results.webgpu || !results.webgl2) return t.skip("needs both backends");
  const c = compare(results.webgpu.beauty, results.webgl2.beauty);
  assert.ok(c.mean < 6 && c.bad < 0.05, JSON.stringify(c));
});

for (const backend of ["webgpu", "webgl2"]) {
  test(`a ${backend} loss rebuilds the scene without errors`, { skip }, async (t) => {
    const r = await render(backend, "&loss=1");
    if (["no-gpu", "webgpu"].includes(r.error) || r.backend !== backend) return t.skip(`${backend} is not available here`);
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.restored, 1);
    assert.equal(r.objectsAfterLoss, r.stats.objects);
    assert.deepEqual(r.errors.filter((e) => !/Device Lost|context lost/i.test(e)), []);
  });
}

for (const backend of ["webgpu", "webgl2"]) {
  test(`material nodes on ${backend} match the CPU`, { skip }, async (t) => {
    const r = await render(backend, "&materials=1");
    if (["no-gpu", "webgpu"].includes(r.error) || (r.backend && r.backend !== backend)) return t.skip(`${backend} is not available here`);
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual(r.errors, []);
    // hard edges (cells, checkers) may fall on another pixel; everything else is within a few steps of 255
    const off = r.report.filter((x) => x.mean > 2.5 || x.bad > 0.03 || x.problems.length);
    assert.deepEqual(off, []);
    assert.ok(r.report.filter((x) => x.varies).length > r.report.length * 0.75, "the probes show something");
    assert.ok(r.lean.risesRight < r.lean.flat - 5 && r.lean.fallsRight > r.lean.flat + 5, JSON.stringify(r.lean));
    assert.ok(r.lean.risesDown > r.lean.flat + 5 && r.lean.risesUp < r.lean.flat - 5, JSON.stringify(r.lean));
    assert.deepEqual(r.bakes.filter((b) => !(Math.max(b.baseColor, b.orm) < 1 && b.normal < 3)), [], "baked tiles match the CPU");
    assert.deepEqual(r.slider, { compiled: 0, changed: true });
    assert.deepEqual({ compiled: r.playing.compiled, changed: r.playing.changed }, { compiled: 0, changed: true }, "playing builds no material");
    t.diagnostic(`a frame of a moving material: ${r.playing.median.toFixed(1)} ms, worst ${r.playing.worst.toFixed(1)} ms`);
    // chrome and glass only mirror their surroundings, which are black here
    const mirrors = ["chrome", "glass"];
    assert.deepEqual(r.presets.filter((p) => p.problems.length || (!mirrors.includes(p.id) && !(p.light > 2))), []);
  });
}
