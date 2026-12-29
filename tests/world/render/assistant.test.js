// The assistant builds a scene in the real app (docs/concepts/world-studio.md, task T15): a scripted model answers "Build
// me a small island with a lighthouse" with the worked example of the skill world-scene-building, one tool call per turn.
// The scene has to grow call by call, every change is one undo step, the model gets a picture from the graphics card, and
// the finished scene goes to Scene Studio as a clip.
//
// Opt-in like gpu.test.js: OPENFINI_GPU_TESTS=1, Playwright from the project or OPENFINI_PLAYWRIGHT.
// OPENFINI_SHOTS=<folder> keeps screenshots.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WORLD_SKILLS } from "../../../app/src/ai/packs/world.js";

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

const example = [...WORLD_SKILLS.find((s) => s.includes("name: world-scene-building")).matchAll(/^(world_\w+) (\{.*\})$/gm)].map((m) => ({ name: m[1], input: JSON.parse(m[2]) }));
const steps = [{ name: "world_new", input: { title: "Lighthouse island" } }, ...example, { name: "world_screenshot", input: { width: 640 } }];

let server = null;
let browser = null;
test.after(async () => {
  await browser?.close();
  server?.close();
});
async function open(backend, locale) {
  if (!browser) {
    const { createServer } = await import("../../../scripts/serve.mjs");
    server = createServer({ root });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    browser = await pw.chromium.launch({ headless: true, executablePath: process.env.OPENFINI_BROWSER || undefined, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--ignore-gpu-blocklist", "--use-angle=default"] });
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/build-info.json/.test(m.location().url) && errors.push(`${m.text()} ${m.location().url}`));
  await page.addInitScript((prefs) => localStorage.setItem("openfini.prefs.v1", JSON.stringify(prefs)), { labsWorld: true, worldRenderer: backend });
  await page.goto(`http://127.0.0.1:${server.address().port}/app/`);
  await page.waitForFunction(() => window.openfini && document.querySelector(".of-layout"), null, { timeout: 60000 });
  return { page, errors, close: () => context.close() };
}

for (const [backend, locale] of [["webgpu", "en-US"], ["webgl2", "de-DE"]]) {
  test(`a scripted model builds an island on ${backend}`, { skip, timeout: 420000 }, async (t) => {
    const { page, errors, close } = await open(backend, locale);
    const shot = async (n) => process.env.OPENFINI_SHOTS && page.screenshot({ path: join(process.env.OPENFINI_SHOTS, `assistant-${backend}-${n}.png`) });
    try {
      await page.evaluate(async (list) => {
        const app = window.openfini;
        const [{ getVibeHub }, { createMockProvider }] = await Promise.all([import("/app/src/vibe/hub.js"), import("/app/src/ai/providers/mock.js")]);
        const hub = await getVibeHub(app);
        const log = (window.__log = []);
        const count = () => {
          const d = app.doc;
          return d?.office?.kind === "world" ? { nodes: Object.keys(d.office.model.nodes).length, undo: d.history.length ?? d.history.undo?.length ?? null, rev: d.rev } : null;
        };
        window.__count = count;
        let turn = 0;
        const provider = createMockProvider({
          async *script(request) {
            if (turn) {
              const blocks = [request.messages.at(-1).content].flat();
              log.push({ call: list[turn - 1].name, ...count(), results: blocks.filter((b) => b.type === "tool_result").map((b) => ({ error: !!b.isError, text: JSON.stringify(b.content).slice(0, 300), image: JSON.stringify(b.content).includes('"image"') })) });
            }
            const s = list[turn++];
            if (!s) yield { type: "text", delta: "Done." };
            else yield* [{ type: "text", delta: `Next: ${s.name}. ` }, { type: "tool_call", id: `c${turn}`, name: s.name, input: s.input }];
            await new Promise((r) => setTimeout(r, 150));
          },
        });
        hub.providerFor = async () => provider;
        window.__hub = hub;
        window.__run = hub.active.send("Build me a small island with a lighthouse").then(() => (window.__done = true), (e) => (window.__done = String(e)));
      }, steps);
      await page.waitForFunction(() => window.__done || window.__hub.active.pendingApprovals.length, null, { timeout: 300000 });
      const { done, log, asks } = await page.evaluate(() => ({ done: window.__done, log: window.__log, asks: window.__hub.active.pendingApprovals.length }));
      assert.equal(asks, 0, "building asks for nothing");
      assert.equal(done, true);
      assert.equal(log.length, steps.length);
      for (const l of log) assert.ok(!l.results.some((r) => r.error), `${l.call}: ${l.results[0]?.text}`);
      const creates = log.filter((l) => ["world_create", "world_arrange"].includes(l.call));
      creates.reduce((a, b) => (assert.ok(b.nodes > a, "the scene grows"), b.nodes), 0);
      assert.ok(log.at(-1).results[0].image, "the model sees a picture");
      await page.waitForFunction(() => window.openfini.worldUI?.loading?.() !== true);
      assert.equal(await page.evaluate(() => window.openfini.worldUI.shading), "rendered", "materials and light are on show");
      await page.waitForTimeout(1500);
      await shot("built");
      assert.match(await page.evaluate(async () => {
        const { createOpenFiniTools } = await import("/app/src/vibe/tools/index.js");
        const all = [].concat(createOpenFiniTools(window.openfini));
        const r = await all.find((x) => x.name === "world_screenshot").run({ width: 640 }, {});
        return JSON.stringify(r).slice(0, 4000);
      }), /engine[^a-z]+gpu/, "rendered on the graphics card");

      // every change is one step: undo them all, then redo
      const writes = steps.filter((s) => !["world_new", "world_lint", "world_screenshot"].includes(s.name)).length;
      const r = await page.evaluate((n) => {
        const app = window.openfini;
        const full = Object.keys(app.doc.office.model.nodes).length;
        const seen = [];
        for (let i = 0; i < n; i++) app.doc.history.undo(), seen.push(Object.keys(app.doc.office.model.nodes).length);
        const more = app.doc.history.canUndo;
        for (let i = 0; i < n; i++) app.doc.history.redo();
        return { full, seen, more, again: Object.keys(app.doc.office.model.nodes).length };
      }, writes);
      assert.equal(!!r.more, false, "nothing is left to undo");
      assert.equal(r.again, r.full);
      assert.ok(r.seen.at(-1) < 5, `back to the start: ${r.seen}`);

      // the finished scene as a clip in Scene Studio
      const clip = await page.evaluate(async () => {
        const app = window.openfini;
        const r = await app.worldUI.toScene({ from: 0, to: 0.5 });
        const m = app.doc.office.model;
        return { r: { created: r.created, updated: r.updated }, linked: Object.values(m.links).length, kind: app.doc.office.kind, clips: Object.values(m.clips).map((c) => [c.type, c.dur]) };
      });
      assert.equal(clip.kind, "scene");
      assert.equal(clip.clips.length, 1);
      assert.equal(clip.clips[0][0], "world");
      assert.equal(clip.linked, 1);
      assert.ok(Math.abs(clip.clips[0][1] - 0.5) < 0.05, `the clip is as long as the range: ${clip.clips[0]}`);
      await page.waitForTimeout(1000);
      await shot("scene");
      assert.deepEqual(errors, []);
      t.diagnostic(JSON.stringify(clip.r));
    } finally {
      await close();
    }
  });
}
