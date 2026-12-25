// What happens when the graphics card fails (docs/world-studio.md ▸ When something goes wrong): faults made on purpose
// in a real browser. Opt-in like gpu.test.js: OPENFINI_GPU_TESTS=1, Playwright from the project or OPENFINI_PLAYWRIGHT,
// another browser with OPENFINI_BROWSER.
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
async function run(name, backend, extra = "") {
  if (!browser) {
    const { createServer } = await import("../../../scripts/serve.mjs");
    server = createServer({ root });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    browser = await pw.chromium.launch({ headless: true, executablePath: process.env.OPENFINI_BROWSER || undefined, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=default"] });
  }
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/tests/world/render/resilience-page.html?case=${name}&backend=${backend}${extra}`);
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

test("webgl2: the second look finds that fault on a card nobody knew about, and avoids it", { skip }, async (t) => {
  const r = await run("look", "webgl2");
  assert.ok(r.info.repaired);
  assert.equal(r.after, 0, "every frame after the repair is right");
  assert.equal(r.notes.length, 1);
  t.diagnostic(`${r.before} wrong frames before it was found`);
});

for (const backend of ["webgpu", "webgl2"]) {
  test(`${backend}: a picture in tiles has the pixels of the whole picture`, { skip }, async (t) => {
    const r = await run("tiles", backend);
    if (r.backend !== backend) return t.skip(`${backend} is not available here`);
    for (const [parts, wrong, all, far] of r.out) {
      assert.ok(wrong < all * 0.002, `${parts} × ${parts}: ${wrong} of ${all} values differ`);
      assert.equal(far, 0, "none by more than rounding at an edge");
    }
  });
  test(`${backend}: the device is lost during a frame, and the frame still arrives`, { skip }, async (t) => {
    const r = await run("lost", backend);
    if (r.kind !== backend) return t.skip(`${backend} is not available here`);
    assert.deepEqual(r.wrong, [0, 0]);
    assert.ok(r.steps.length >= 1 && r.steps.every((s) => s.step === "again"), JSON.stringify(r.steps));
    assert.equal(r.after, backend);
    assert.deepEqual(r.notes, []);
  });
  test(`${backend}: a card without room for the whole picture draws it in parts`, { skip }, async () => {
    const r = await run("memory", backend);
    assert.equal(r.parts, 2, JSON.stringify(r.steps));
    assert.ok(r.wrong < r.size * 0.002, `${r.wrong} of ${r.size}`);
  });
  for (const format of ["frames", "webm", "mp4"])
    test(`${backend}: a stopped ${format} export goes on with the finished frames`, { skip }, async () => {
      const r = await run("resume", backend, `&format=${format}`);
      assert.ok(r.failed, "the export stops while no renderer starts");
      assert.ok(r.done > 10 && r.done < r.total, `${r.done} of ${r.total}`);
      assert.ok(r.first > 0.3, `it goes on at ${r.first}`);
      assert.ok(r.same, "finished frames are not drawn again");
      if (format === "frames") assert.ok(r.equal, "byte for byte the export without a stop");
      else assert.deepEqual(r.decoded, { n: 60, ordered: true, errors: [] });
    });
}

test("webgpu: shaders the card refuses are drawn with WebGL 2", { skip }, async (t) => {
  const r = await run("shader", "webgpu");
  if (!r.webgpu) return t.skip("webgpu is not available here");
  assert.equal(r.wrong, 0);
  assert.equal(r.steps[0]?.step, "simple", JSON.stringify(r));
  assert.equal(r.notes.length, 1);
});

for (const format of ["webm", "mp4"])
  test(`the ${format} encoder stops once: a new one goes on from the last key frame`, { skip }, async () => {
    const r = await run("encoder", "webgl2", `&format=${format}`);
    assert.deepEqual(r.decoded, { n: 90, ordered: true, errors: [] });
    assert.ok(r.encoded < 110, `${r.encoded} frames encoded for 90`);
  });
