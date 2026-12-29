// Pictures and short animations for README.md. Like site-shots.mjs and site-stories.mjs it serves app/, starts a headless
// Chromium-based browser and drives the real studios with sample content of the project; nothing here is drawn by hand.
//
//   node scripts/readme-media.mjs                    everything
//   node scripts/readme-media.mjs --only curves      parts: suite, world, assistant, curves, showme, scene, sound, code
//   node scripts/readme-media.mjs --only curves --stills out/   also saves some frames as PNG, to look at them
//
// Output: docs/media/<part>.webp, 1200 pixels wide. An animation holds only the part of the window that changes.
// Three things are added for the recording: a mouse pointer (a headless browser has none), a clock that runs slowly
// while pictures are taken, so that movements stay smooth, and a script in place of an AI model (assistant).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { evaluate, launchBrowser, newPage, sleep } from "./lib/cdp.mjs";
import { Journey } from "./lib/journey.mjs";
import { PAGE_HELPERS } from "./site-shots.mjs";
import { animatedWebp } from "./lib/webp-anim.mjs";
import { photoSetup } from "./lib/site-set.mjs";
import { posterSetup, siteFiles } from "./lib/site-cafe.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "docs", "media");
const STORIES = join(root, "site", "assets", "stories");
const VIEW = { width: 1080, height: 675 }; // shown 1200 pixels wide: texts stay readable in the column of a GitHub page
const WIDTH = 1200;
const GPU = (process.env.OFINI_GPU_ARGS ?? (process.platform === "win32" ? "--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist --enable-unsafe-webgpu" : "--enable-gpu --ignore-gpu-blocklist")).split(" ").filter(Boolean);
const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const STILLS = arg("--stills");
const b64 = (buf) => Buffer.from(buf).toString("base64");

/** A clock in the page that can run `rate` times slower. Must be installed before the app. */
const CLOCK = `(() => {
  let rate = 1, real0 = performance.now(), page0 = real0;
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window), later = window.setTimeout.bind(window);
  const now = () => page0 + (real() - real0) / rate;
  performance.now = now;
  window.requestAnimationFrame = (fn) => raf(() => fn(now()));
  window.setTimeout = (fn, ms = 0, ...a) => later(fn, ms * rate, ...a);
  window.ofSlow = (r) => { page0 = now(); real0 = real(); rate = r; };
  window.ofRealTimeout = later;
})()`;

/** The pointer of the person in front of the screen. */
const POINTER = `(() => {
  const el = document.createElement("div");
  el.id = "rec-pointer";
  el.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:22px;height:22px;transform:translate(-100px,-100px)";
  el.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l0 15.5 4.2-3.9 2.7 6 2.7-1.2-2.7-5.9 5.7-.5z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  document.documentElement.append(el);
  addEventListener("mousemove", (e) => (el.style.transform = "translate(" + (e.clientX - 3) + "px," + (e.clientY - 2) + "px)"), true);
})()`;

class Recorder {
  constructor(j, enc, { quality = 0.86 } = {}) {
    Object.assign(this, { j, enc, quality, frames: [], n: 0 });
  }

  async png(clip) {
    return Buffer.from((await this.j.s("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip: { scale: 1, ...clip } } : {}) })).data, "base64");
  }

  /** Takes the window as it is now and keeps it for `ms`. */
  async frame(ms) {
    await this.add(await this.png(), ms);
  }

  async add(png, ms, over = null, mix = 1) {
    if (STILLS && this.n % 6 === 0) await writeFile(join(STILLS, `${this.j.name}-${String(this.n).padStart(3, "0")}.png`), png);
    this.n++;
    const part = await this.enc.part(png, this.quality, { first: !this.frames.length, over, mix });
    if (part) this.frames.push({ ...part, ms });
    else this.frames.at(-1).ms += ms; // nothing changed
  }

  /** Records what happens by itself, `seconds` of the app's time, with a clock that runs `rate` times slower. */
  async watch(seconds, rate = 5, until = null) {
    const { s } = this.j;
    await s("Animation.enable");
    await s("Animation.setPlaybackRate", { playbackRate: 1 / rate });
    await evaluate(s, `ofSlow(${rate})`);
    const t0 = Date.now();
    let last = t0;
    let png = await this.png();
    while (last - t0 < seconds * 1000 * rate) {
      const next = await this.png();
      const now = Date.now();
      await this.add(png, (now - last) / rate);
      png = next;
      last = now;
      if (until && (await this.j.eval(until))) break;
      await sleep(Math.max(0, 66 * rate - (Date.now() - now)));
    }
    await this.add(png, 40);
    await evaluate(s, "ofSlow(1)");
    await s("Animation.setPlaybackRate", { playbackRate: 1 });
  }

  /** Moves the pointer to a place in `steps` pictures, with a soft start and end. */
  async move(target, { steps = 9, ms = 45, buttons = 0 } = {}) {
    const to = await this.j.at(target);
    const from = { ...this.j.mouse };
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2;
      const at = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
      await this.j.s("Input.dispatchMouseEvent", { type: "mouseMoved", ...at, button: buttons ? "left" : "none", buttons });
      await this.j.settle();
      await this.frame(ms);
    }
    this.j.mouse = to;
  }

  async click(target, hold = 300) {
    await this.move(target);
    await this.press();
    await this.release();
    await sleep(350);
    await this.frame(hold);
  }

  press() {
    return this.j.s("Input.dispatchMouseEvent", { type: "mousePressed", ...this.j.mouse, button: "left", buttons: 1, clickCount: 1 });
  }

  release() {
    return this.j.s("Input.dispatchMouseEvent", { type: "mouseReleased", ...this.j.mouse, button: "left", clickCount: 1 });
  }

  /** Fades back to the first picture, so that the loop has no jump. */
  async close(first, last, steps = 5) {
    for (let i = 1; i <= steps; i++) await this.add(first, 60, last, i / (steps + 1));
  }

  async save(name) {
    const { width, height } = this.enc.size;
    const file = animatedWebp({ width, height, frames: this.frames });
    await writeFile(join(OUT, `${name}.webp`), file);
    const s = this.frames.reduce((n, f) => n + f.ms, 0) / 1000;
    console.log(`readme-media: ${name}.webp ${width} × ${height}, ${this.frames.length} frames, ${s.toFixed(1)} s, ${(file.length / 1024).toFixed(0)} KB`);
  }
}

/** Compares and encodes pictures with the browser's canvas; no image library needed. */
async function encoder(browser, base) {
  const page = await newPage(browser.cdp);
  await page.s("Page.navigate", { url: `${base}/manifest.webmanifest` });
  await sleep(300);
  await evaluate(page.s, `(() => {
    const load = async (s) => createImageBitmap(await (await fetch("data:application/octet-stream;base64," + s)).blob());
    const out = async (c, q) => { const u = new Uint8Array(await (await c.convertToBlob({ type: "image/webp", quality: q })).arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
    let old = null;
    window.part = async (png, q, { first, over, mix, width }) => {
      const b = await load(png);
      const w = width, h = Math.round((width * b.height) / b.width / 2) * 2;
      const c = new OffscreenCanvas(w, h), g = c.getContext("2d", { alpha: false, willReadFrequently: true });
      g.imageSmoothingQuality = "high";
      if (over) g.drawImage(await load(over), 0, 0, w, h), (g.globalAlpha = mix);
      g.drawImage(b, 0, 0, w, h);
      const now = g.getImageData(0, 0, w, h);
      let x0 = 0, y0 = 0, x1 = w, y1 = h;
      if (!first && old) {
        const a = old.data, n = now.data;
        x0 = w; y0 = h; x1 = 0; y1 = 0;
        for (let i = 0, y = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (Math.abs(a[i] - n[i]) + Math.abs(a[i + 1] - n[i + 1]) + Math.abs(a[i + 2] - n[i + 2]) > 6) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; if (y >= y1) y1 = y + 1; }
        if (x1 <= x0) return null;
        x0 &= ~1; y0 &= ~1;
      }
      old = now;
      const p = new OffscreenCanvas(x1 - x0, y1 - y0);
      p.getContext("2d", { alpha: false }).putImageData(now, -x0, -y0);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, W: w, H: h, webp: await out(p, q) };
    };
  })()`);
  const enc = {
    size: null,
    width: WIDTH,
    async part(png, quality, o) {
      const r = await evaluate(page.s, `part(${JSON.stringify(b64(png))}, ${quality}, ${JSON.stringify({ ...o, over: o.over && b64(o.over), width: enc.width })})`);
      if (!r) return null;
      enc.size = { width: r.W, height: r.H };
      return { x: r.x, y: r.y, w: r.w, h: r.h, webp: Buffer.from(r.webp, "base64") };
    },
    async still(png, name, quality = 0.88) {
      const { webp } = await enc.part(png, quality, { first: true, over: null, mix: 1 });
      await writeFile(join(OUT, `${name}.webp`), webp);
      console.log(`readme-media: ${name}.webp ${enc.size.width} × ${enc.size.height}, ${(webp.length / 1024).toFixed(0)} KB`);
    },
  };
  return enc;
}

/** Opens the app in a fresh page and returns a journey (scripts/lib/journey.mjs) with a few additions. */
async function open(ctx, name, { studio = "vector", theme = "dark", motion = false, view = VIEW, prefs = {} } = {}) {
  const page = await newPage(ctx.browser.cdp);
  const j = new Journey(page, { base: ctx.base, log() {} });
  j.name = name;
  await j.s("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK });
  await j.open({ studio, theme, view, prefs });
  await j.s("Emulation.setDeviceMetricsOverride", { ...view, deviceScaleFactor: WIDTH / view.width, mobile: false });
  await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: motion ? "no-preference" : "reduce" }] });
  j.js = (code) => evaluate(j.s, `(async () => { ${PAGE_HELPERS} ${code} })()`);
  j.pointer = () => evaluate(j.s, POINTER);
  j.close = () => page.close();
  await sleep(600);
  return j;
}

const harbor = () => readFile(join(STORIES, "set", "photo-before.webp"));

const PARTS = {
  /** Pixel Studio: a curve is dragged in the Adjust panel, and the photo follows. */
  async curves(ctx) {
    const j = await open(ctx, "curves", { studio: "pixel" });
    await j.js(`await dropFile("data:image/webp;base64,${b64(await harbor())}", "harbor.webp", "image/webp"); await sleep(1500);
      openfini.dock.reveal("adjustments"); openfini.run("view.fit"); await sleep(700);`);
    await j.pointer();
    const rec = new Recorder(j, ctx.enc);
    await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", x: 560, y: 400, button: "none" });
    j.mouse = { x: 560, y: 400 };
    const first = await rec.png();
    await rec.add(first, 700);
    await rec.click('.of-adj__item[data-effect="curves"]', 500);
    const spot = (x, y) => j.eval((u, v) => { const r = document.querySelector(".of-cv__canvas").getBoundingClientRect(); return { x: r.x + r.width * u, y: r.y + r.height * v }; }, x, y);
    for (const [a, b, steps] of [[[0.28, 0.72], [0.28, 0.84], 9], [[0.66, 0.34], [0.62, 0.24], 12]]) {
      await rec.move(await spot(...a));
      await rec.press();
      await rec.move(await spot(...b), { steps, ms: 70, buttons: 1 });
      await rec.release();
      await sleep(400);
      await rec.frame(400);
    }
    await rec.frame(1400);
    await rec.close(first, await rec.png());
    await rec.save("pixel-curves");
    await j.close();
  },
};

async function main() {
  const only = arg("--only")?.split(",") ?? Object.keys(PARTS);
  await mkdir(OUT, { recursive: true });
  if (STILLS) await mkdir(STILLS, { recursive: true });
  const server = createServer({ root: join(root, "app") });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchBrowser(GPU);
  try {
    const enc = await encoder(browser, base);
    for (const name of only) await PARTS[name]({ browser, base, enc });
  } finally {
    await browser.close();
    server.close();
  }
}

await main();
