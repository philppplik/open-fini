// What happens when the graphics card fails (docs/world-studio.md ▸ When something goes wrong): faults made on purpose
// in a real browser. Opt-in like gpu.test.js: OPENFINI_GPU_TESTS=1, Playwright from the project or OPENFINI_PLAYWRIGHT.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const enabled = process.env.OPENFINI_GPU_TESTS === "1";
async function loadPlaywright() {
  try {
    const base = process.env.OPENFINI_PLAYWRIGHT ? join(process.env.OPENFINI_PLAYWRIGHT, "package.json") : join(root, "package.json");
    const m = await import(pathToFileURL(createRequire(base).resolve("playwright")).href);
    return m.chromium ? m : m.default;
  } catch {
    return null;
  }
}
const pw = enabled ? await loadPlaywright() : null;
const skip = !enabled ? "set OPENFINI_GPU_TESTS=1 on a machine with a GPU" : !pw ? "Playwright is not installed" : false;

let server = null;
let browser = null;
test.after(async () => {
  await browser?.close();
  server?.close();
});
async function run(name, backend) {
  if (!browser) {
    const { createServer } = await import("../../../scripts/serve.mjs");
    server = createServer({ root });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    browser = await pw.chromium.launch({ headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=default"] });
  }
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/tests/world/render/resilience-page.html?case=${name}&backend=${backend}`);
    await page.waitForFunction(() => window.__result, null, { timeout: 90000 });
    const r = await page.evaluate(() => window.__result);
    assert.equal(r.error, undefined, r.error);
    return r;
  } finally {
    await page.close();
  }
}

test("webgl2: a depth buffer the driver did not clear leaves no holes in the next frame", { skip }, async () => {
  const r = await run("depth", "webgl2");
  assert.ok(r.without.some((n) => n > 1000), `the fault shows without the sure clears: ${r.without}`);
  assert.deepEqual(r.withFix.filter(Boolean), []);
});
