// No dead ends in the app when the graphics card fails (docs/world-studio.md ▸ When something goes wrong): the 3D view,
// the render card and the export dialog of the Scene Studio, with devices taken away on purpose.
// Opt-in like gpu.test.js: OPENFINI_GPU_TESTS=1, OPENFINI_PLAYWRIGHT, OPENFINI_BROWSER. OPENFINI_SHOTS=<folder> keeps screenshots.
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

/** In the page before the app: `lose()` takes every graphics device away, `block(on)` lets no new one start. */
function breaker() {
  const contexts = [];
  const devices = [];
  let blocked = false;
  let everywhere = false;
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    if (blocked && type === "webgl2" && (everywhere || this.isConnected)) return null; // in the view the probe still finds WebGL 2; the renderer fails
    const c = getContext.call(this, type, ...a);
    if (type === "webgl2" && c) contexts.push(c);
    return c;
  };
  if (globalThis.GPUAdapter) {
    const { requestDevice } = GPUAdapter.prototype;
    GPUAdapter.prototype.requestDevice = async function (...a) {
      if (blocked) throw new Error("no device, on purpose");
      const d = await requestDevice.apply(this, a);
      const entry = { d, tell: null };
      const lost = new Promise((r) => (entry.tell = r));
      Object.defineProperty(d, "lost", { value: lost });
      devices.push(entry);
      return d;
    };
  }
  window.__lose = ({ restore = true } = {}) => {
    for (const { d, tell } of devices.splice(0)) {
      d.destroy();
      tell({ reason: "unknown", message: "on purpose" });
    }
    for (const gl of contexts.splice(0)) {
      const ext = gl.isContextLost() ? null : gl.getExtension("WEBGL_lose_context");
      if (!ext) continue;
      ext.loseContext();
      if (restore) (setTimeout(() => ext.restoreContext(), 50), contexts.push(gl));
    }
  };
  window.__block = (on, all = false) => ((blocked = on), (everywhere = all));
}

async function open(backend, locale) {
  if (!browser) {
    const { createServer } = await import("../../../scripts/serve.mjs");
    server = createServer({ root });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    browser = await pw.chromium.launch({ headless: true, executablePath: process.env.OPENFINI_BROWSER || undefined, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=default"] });
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale });
  const page = await context.newPage();
  await page.addInitScript((prefs) => localStorage.setItem("openfini.prefs.v1", JSON.stringify(prefs)), { labsWorld: true, worldRenderer: backend, onboarded: true });
  await page.addInitScript(breaker);
  await page.goto(`http://127.0.0.1:${server.address().port}/app/`);
  await page.waitForFunction(() => window.openfini && document.querySelector(".of-layout"), null, { timeout: 60000 });
  await page.evaluate(async () => (await import("/app/src/world/host.js")).newWorld(window.openfini, { starter: "studio" }));
  await page.waitForFunction(() => window.openfini.worldUI?.view.mode === "gpu", null, { timeout: 40000 });
  await page.locator(".of-splash").waitFor({ state: "detached", timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1200);
  return { page, close: () => context.close() };
}
const mode = (page, m) => page.waitForFunction((x) => window.openfini.worldUI.view.mode === x, m, { timeout: 60000 });
/** Counts the colors in the middle of the view: an empty or dead canvas has one. */
const colors = async (page) => {
  const box = await page.evaluate(() => { const r = document.querySelector(".of-world__gl").getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.3, width: r.width * 0.4, height: r.height * 0.4 }; });
  const png = (await page.screenshot({ clip: box })).toString("base64");
  return page.evaluate(async (b) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
    c.drawImage(bmp, 0, 0);
    const d = new Uint32Array(c.getImageData(0, 0, bmp.width, bmp.height).data.buffer);
    return new Set(d).size;
  }, png);
};

for (const [backend, locale] of [["auto", "en-US"], ["webgl2", "de-DE"]]) {
  const shot = async (page, n) => process.env.OPENFINI_SHOTS && page.screenshot({ path: join(process.env.OPENFINI_SHOTS, `dead-ends-${backend}-${n}.png`) });

  test(`${backend}: the 3D view comes back by itself, and asks when it cannot`, { skip, timeout: 170000 }, async (t) => {
    const { page, close } = await open(backend, locale);
    try {
      const before = await colors(page);
      assert.ok(before > 50, `a picture to begin with (${before} colors)`);
      await page.evaluate(() => window.__lose());
      await page.waitForTimeout(2500);
      await mode(page, "gpu");
      assert.ok((await colors(page)) > 50, "the picture is back after one loss");
      assert.equal(await page.locator(".of-world__fail").count(), 0);

      // nothing starts any more: a sentence and a way out, and the scene stays editable
      await page.evaluate(() => (window.__block(true), window.__lose({ restore: false })));
      await page.locator(".of-world__fail").waitFor({ timeout: 60000 });
      await shot(page, "view");
      assert.equal(await page.evaluate(() => {
        const ws = window.openfini.worldUI;
        const id = Object.keys(ws.project.model.nodes)[0];
        ws.apply({ op: "node.update", id, set: { name: "Edited meanwhile" } }, "Rename");
        return ws.project.model.nodes[id].name;
      }), "Edited meanwhile");
      await page.evaluate(() => window.__block(false));
      await page.locator(".of-world__fail .is-primary").click();
      await mode(page, "gpu");
      await page.waitForTimeout(1500);
      assert.ok((await colors(page)) > 50, "the picture is back after Try again");
      t.diagnostic(await page.evaluate(() => window.openfini.worldUI.view.stats().backend.backend));
    } finally {
      await close();
    }
  });

  test(`${backend}: a stopped render waits on its card, continues and keeps a file that could not be saved`, { skip, timeout: 170000 }, async () => {
    const { page, close } = await open(backend, locale);
    try {
      await page.evaluate(async () => {
        const ws = window.openfini.worldUI;
        const box = Object.values(ws.project.model.nodes).find((n) => n.type === "mesh" && /box/i.test(n.name));
        ws.apply({ op: "node.update", id: box.id, set: { anim: { "xf.r.1": { kf: [{ t: 0, v: 0, e: "linear" }, { t: 4, v: 360 }] } } } }, "Animate");
        const { startRender } = await import("/app/src/world/render-dialog.js");
        startRender(window.openfini, { doc: window.openfini.doc, model: ws.project.model, what: "video", options: { width: 640, height: 360, samples: 4, format: "webm", fps: 30, from: 0, to: 4, preference: window.openfini.prefs.worldRenderer } });
      });
      await page.waitForFunction(() => +document.querySelector(".of-world-job progress")?.value > 25, null, { timeout: 60000 });
      await page.evaluate(() => {
        window.__block(true, true);
        window.__lose({ restore: false });
      });
      const card = page.locator(".of-world-job");
      await card.locator(".of-world-job__text[role=alert]").waitFor({ timeout: 60000 });
      await shot(page, "card");
      const said = await card.innerText();
      assert.match(said, /\d+ (of|von) 120/, said);
      assert.equal(await card.locator(".is-primary").count(), 1);
      await page.evaluate(() => window.__block(false));
      await card.locator(".is-primary").click();
      await page.waitForFunction(() => !document.querySelector(".of-world-job progress") && document.querySelector(".of-world-job .is-primary"), null, { timeout: 60000 });
      await page.evaluate(async () => {
        const { platform } = await import("/app/src/platform/index.js");
        window.__saved = [];
        platform.saveFile = async (f) => {
          if (!window.__saved.push(f.bytes.length) || window.__saved.length === 1) throw new Error("There is not enough space on the disk.");
          return { name: f.suggestedName };
        };
      });
      await card.locator(".is-primary").click();
      await card.locator(".of-world-job__text[role=alert]").waitFor();
      await shot(page, "save");
      await card.locator(".is-primary").click();
      await card.waitFor({ state: "detached" });
      const saved = await page.evaluate(() => window.__saved);
      assert.equal(saved.length, 2);
      assert.equal(saved[0], saved[1]);
    } finally {
      await close();
    }
  });

  test(`${backend}: the export dialog of a film goes on after a stop`, { skip, timeout: 170000 }, async () => {
    const { page, close } = await open(backend, locale);
    try {
      await page.evaluate(async () => {
        const app = window.openfini;
        const ws = app.worldUI;
        const box = Object.values(ws.project.model.nodes).find((n) => n.type === "mesh" && /box/i.test(n.name));
        ws.apply({ op: "node.update", id: box.id, set: { anim: { "xf.r.1": { kf: [{ t: 0, v: 0, e: "linear" }, { t: 4, v: 360 }] } } } }, "Animate");
        await ws.toScene({ from: 0, to: 3 });
        const { platform } = await import("/app/src/platform/index.js");
        window.__saved = [];
        platform.saveFile = async (f) => (window.__saved.push(f.bytes.length), window.__saved.length === 1 ? null : { name: f.suggestedName });
        await (await import("/app/src/scene/export-dialog.js")).sceneExportDialog(app);
      });
      const dialog = page.locator("sl-dialog", { has: page.locator(".of-scene-export") });
      const go = dialog.locator("sl-button[variant=primary]");
      const status = dialog.locator("[role=status]");
      await dialog.locator("select").nth(0).selectOption("webm");
      await dialog.locator("select").nth(1).selectOption("0.25");
      await go.click();
      await page.waitForFunction(() => +document.querySelector(".of-scene-export sl-progress-bar").value > 25, null, { timeout: 60000 });
      await page.evaluate(() => (window.__block(true, true), window.__lose({ restore: false })));
      await page.waitForFunction(() => /\d+ (of|von) \d+/.test(document.querySelector(".of-scene-export [role=status]").textContent), null, { timeout: 60000 });
      await shot(page, "dialog");
      await page.evaluate(() => window.__block(false));
      await go.click();
      await page.waitForFunction(() => window.__saved.length === 1, null, { timeout: 60000 });
      assert.ok(await dialog.isVisible(), "closing the save window does not lose the export");
      assert.ok((await status.textContent()).length > 10);
      await go.click();
      await dialog.waitFor({ state: "detached", timeout: 10000 });
      const saved = await page.evaluate(() => window.__saved);
      assert.equal(saved[0], saved[1]);
    } finally {
      await close();
    }
  });
}
