// Pictures and short animations for README.md. Like site-shots.mjs and site-stories.mjs it serves app/, starts a headless
// Chromium-based browser and drives the real studios with sample content of the project; nothing here is drawn by hand.
//
//   node scripts/readme-media.mjs                    everything
//   node scripts/readme-media.mjs --only curves      parts: suite, world, assistant, curves, showme, scene, sound, code
//   node scripts/readme-media.mjs --only curves --stills out/   also saves some frames as PNG, to look at them
//
// Output: docs/media/<part>.webp, 1200 pixels wide. An animation holds only the part of the window that changes.
// Record a part again when its studio looks different, and look at the frames before you commit. chrome-headless-shell
// (CHROME_PATH) works well; the World Studio wants a graphics card (OFINI_GPU_ARGS, see site-stories.mjs).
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
import { boardSetup, logoSetup, posterSetup, siteFiles } from "./lib/site-cafe.mjs";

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

  /** Records real time as the browser paints it: for the sound engine, whose clock cannot run slower. */
  async live(seconds) {
    const shots = [];
    const { s, page } = this.j;
    page.on((method, p) => {
      if (method !== "Page.screencastFrame") return;
      s("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
      shots.push({ at: p.metadata.timestamp, png: Buffer.from(p.data, "base64") });
    });
    await s("Page.startScreencast", { format: "jpeg", quality: 95, everyNthFrame: 1 });
    while (!shots.length || shots.at(-1).at - shots[0].at < seconds) await sleep(100);
    await s("Page.stopScreencast");
    const end = shots[0].at + seconds;
    let from = null; // at most 15 pictures a second
    for (const shot of shots.filter((x) => x.at < end)) {
      if (from && shot.at - from.at < 0.06) continue;
      if (from) await this.add(from.png, (shot.at - from.at) * 1000);
      from = shot;
    }
    await this.add(from.png, (end - from.at) * 1000);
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
  await j.s("Emulation.setLocaleOverride", { locale: "en-US" }); // numbers with a point on every computer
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

// the page of the café gets rules for narrow windows
const NARROW = `@media (max-width: 1000px) {
  main { grid-template-columns: 1fr; gap: 34px; padding: 40px 60px; }
  h1 { font-size: 76px; }
}
`;

/** Creates the café's website in Code Studio: code on the left, preview on the right, the panels at the sides closed. */
const website = (media, files = siteFiles("en")) => `await tool("create_website", { name: "Café Aurora", template: "blank", files: ${JSON.stringify({ ...files, "css/style.css": files["css/style.css"] + NARROW })} });
  for (const [path, data] of Object.entries(${JSON.stringify(Object.fromEntries(Object.entries(media).map(([n, b]) => [n, b64(b)])))})) openfini.doc.web.create(path, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  await sleep(1500); openfini.run("code.toggleSidebar"); openfini.dock.toggleRegion("right", true);
  await tool("set_code_layout", { layout: "left" }); await tool("set_viewport", { width: 820, height: 800 }); await sleep(3500);`;

const cafeMedia = async () => ({
  "media/film.mp4": await readFile(join(STORIES, "cafe", "film.en.mp4")),
  "media/film.jpg": await readFile(join(STORIES, "cafe", "film.en.webp")),
  "fonts/domitian.woff2": await readFile(join(root, "site", "fonts", "domitian-latin-400-normal.woff2")),
});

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

  /** World Studio: the frames of the World page of the website (scripts/site-stories.mjs, part "world"), from wireframe to light. */
  async world({ browser, base }) {
    const enc = await encoder(browser, base);
    enc.width = 960; // the size the frames were rendered in
    const { looks, frames } = JSON.parse(await readFile(join(root, "site", "data", "turn.json"), "utf8"));
    const picture = (look, i) => readFile(join(STORIES, "world", `${look}-${String(i).padStart(2, "0")}.webp`));
    const rec = new Recorder({ name: "world" }, enc, { quality: 0.5 });
    const first = await picture(looks[0][0], 0);
    let last;
    for (let i = 0; i < frames; i++) {
      const on = looks.filter(([, a, b]) => i >= a && i <= b);
      last = await picture(on.at(-1)[0], i);
      const ms = i === frames - 1 ? 800 : 70;
      if (on.length > 1) await rec.add(last, ms, await picture(on[0][0], i), (i - on[1][1] + 1) / (on[0][2] - on[1][1] + 2));
      else if (!i) await rec.add(last, ms);
      else rec.frames.push({ x: 0, y: 0, w: enc.size.width, h: enc.size.height, ms, webp: last }); // as it is
    }
    await rec.close(first, last, 6);
    await rec.save("world-isle", enc.size);
  },

  /** One made-up café in four studios: mark, poster, 3D scene and website. */
  async suite(ctx) {
    const shots = [];
    const window = async (name, options, setup) => {
      const j = await open(ctx, name, options);
      try {
        const kept = await setup(j);
        const png = await new Recorder(j, ctx.enc).png();
        if (STILLS) await writeFile(join(STILLS, `suite-${name}.png`), png);
        shots.push(png);
        return kept;
      } finally { await j.close(); }
    };
    await window("logo", { studio: "vector" }, (j) => j.js(`${logoSetup()} openfini.dock.reveal("layers"); openfini.run("view.fit"); await sleep(1200);`));
    const poster = await window("poster", { studio: "layout" }, (j) => j.js(`${posterSetup("en")} openfini.run("view.fit"); await sleep(1200);
      const { exportRaster } = await import("/src/core/io.js"); const r = await exportRaster(openfini, { page: openfini.page, format: "png", scale: 1 });
      let s = ""; for (let i = 0; i < r.bytes.length; i += 32768) s += String.fromCharCode(...r.bytes.subarray(i, i + 32768)); return btoa(s);`));
    await window("isle", { studio: "vector", prefs: { labsWorld: true } }, async (j) => {
      await j.js(`openfini.setStudio("world"); await (await import("/src/world/host.js")).newIsle(openfini);`);
      await j.until(() => !!window.openfini.worldUI, "the island", 90000);
      await sleep(15000); // shaders compile in the background
      await j.js(`${boardSetup(poster)} openfini.run("world.deselect"); openfini.run("world.anim.timeline"); await sleep(6000);`);
    });
    await window("website", { studio: "code" }, async (j) => {
      await j.js(website(await cafeMedia()));
      await sleep(2500);
    });
    const rec = new Recorder({ name: "suite" }, ctx.enc, { quality: 0.82 });
    for (const [i, png] of shots.entries()) {
      if (!i) await rec.add(png, 1500);
      await rec.close(shots[(i + 1) % shots.length], png, 5);
      if (i + 1 < shots.length) await rec.add(shots[i + 1], 1500);
    }
    await rec.save("suite");
  },

  /** The assistant changes a poster in Vector Studio. The answers of the model are a script; the app does the rest. */
  async assistant(ctx) {
    const j = await open(ctx, "assistant", { studio: "vector", motion: true });
    await j.js(`
      await tool("new_document", { name: "Harbor concert", width: 1200, height: 800, studio: "vector" });
      const add = async (type, o) => JSON.parse(JSON.stringify(await tool("add_shape", { type, ...o })));
      await add("rect", { x: 0, y: 0, w: 1200, h: 800, radius: 0, name: "Sky", fill: "#dfe3ea" });
      await add("ellipse", { x: 90, y: 90, w: 150, h: 150, name: "Sun", fill: "#aeb6c2" });
      await add("polygon", { sides: 3, x: 0, y: 420, w: 700, h: 380, name: "Hill", fill: "#8b95a5" });
      await add("polygon", { sides: 3, x: 520, y: 340, w: 680, h: 460, name: "Mountain", fill: "#6d7789" });
      await tool("add_text", { text: "Harbor concert", x: 90, y: 300, fontSize: 96, color: "#2b303a", fontWeight: 800, name: "Title" });
      await sleep(400); openfini.run("edit.deselect"); openfini.dock.reveal("layers"); openfini.run("view.fit"); openfini.doc.history.clear();
      const { getVibeHub } = await import("/src/vibe/hub.js");
      const { createMockProvider } = await import("/src/ai/providers/mock.js");
      const hub = getVibeHub(openfini), id = (name) => openfini.page.root.children.find((n) => n.name === name).id;
      const evening = { type: "linear", angle: 90, stops: [{ offset: 0, color: "#2a1f55" }, { offset: 0.55, color: "#b8306a" }, { offset: 1, color: "#f07d45" }] };
      const calls = [
        ["set_style", { ids: [id("Sky")], fill: evening }],
        ["transform_layers", { ids: [id("Sun")], x: 800, y: 110, w: 300, h: 300 }],
        ["set_style", { ids: [id("Sun")], fill: "#ffd9a0" }],
        ["set_style", { ids: [id("Mountain")], fill: "#3a2350" }],
        ["set_style", { ids: [id("Hill")], fill: "#1f1636" }],
        ["set_style", { ids: [id("Title")], fill: "#ffffff" }],
        ["add_text", { text: "Friday, 8 pm at the pier", x: 94, y: 430, fontSize: 44, color: "#ffd9a0", fontWeight: 600, name: "Date" }],
      ];
      hub.providerFor = async () => createMockProvider({ script: async function* () {
        const c = calls.shift();
        await new Promise((r) => setTimeout(r, 420));
        yield c ? { type: "tool_call", name: c[0], input: c[1] } : { type: "text", delta: "The poster shows an evening now, with the date below the title." };
      } });
      hub.active.setOverrides({ approval: "auto" });
      window.recFailed = [];
      hub.active.on("event", (ev) => ev.type === "tool_end" && ev.isError && recFailed.push(ev.name + JSON.stringify(ev.result)));
      window.recHub = hub;`);
    const rec = new Recorder(j, ctx.enc);
    const first = await rec.png();
    await rec.add(first, 700);
    await j.eval(() => void window.recHub.active.send("Make it a warm evening and add the date below the title."));
    await rec.watch(9, 14, () => !window.recHub.running.length);
    j.equal(await j.eval(() => window.recFailed), [], "no step failed");
    await sleep(4000);
    const last = await rec.png();
    await rec.add(last, 1300);
    await rec.close(first, last);
    await rec.save("assistant");
    await j.close();
  },

  /** Help ▸ Show Me: the pointer of the app shows the place, the person (the second pointer) does it. */
  async showme(ctx) {
    const j = await open(ctx, "showme", { studio: "vector", theme: "light", motion: true });
    await j.js(`
      await tool("new_document", { name: "Voucher", width: 1200, height: 800, studio: "vector" });
      await tool("add_shape", { type: "rect", x: 0, y: 0, w: 1200, h: 800, radius: 0, name: "Paper", fill: "#f8ecda" });
      await tool("add_shape", { type: "rect", x: 200, y: 170, w: 800, h: 460, radius: 0, name: "Card", fill: "#141a3a" });
      await tool("add_text", { text: "One coffee", x: 270, y: 300, fontSize: 92, color: "#f8ecda", fontWeight: 700, name: "Title" });
      await tool("add_text", { text: "on the house, at Café Aurora", x: 274, y: 430, fontSize: 38, color: "#7fe3c8", fontWeight: 500, name: "Line" });
      await sleep(400); openfini.run("edit.deselect"); openfini.run("view.fit"); await sleep(600);`);
    const split = await j.at(".of-dock__split");
    await j.drag(split, { x: split.x, y: split.y + 110 }); // more room for the upper panels
    await j.pointer();
    await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", x: 420, y: 560, button: "none" });
    j.mouse = { x: 420, y: 560 };
    const rec = new Recorder(j, ctx.enc);
    const first = await rec.png();
    await rec.add(first, 500);
    await j.eval(() => void window.openfini.run("help.showMe", { question: "How do I round the corners?" }));
    await j.until(() => !!document.querySelector(".of-coach.is-guide"), "the card");
    await rec.watch(1.7, 10);
    await rec.move(await j.point(300, 560), { steps: 6 });
    await rec.press();
    await rec.release();
    await rec.watch(1.6, 10);
    const field = '[data-field="Corner radius"] input';
    await rec.move(field, { steps: 9 });
    for (let i = 1; i <= 3; i++) for (const type of ["mousePressed", "mouseReleased"]) await j.s("Input.dispatchMouseEvent", { type, ...j.mouse, button: "left", clickCount: i });
    await rec.frame(200);
    for (const c of "48") await j.type(c), await rec.frame(200);
    await j.key("Enter");
    await rec.watch(0.8, 10);
    const last = await rec.png();
    await rec.add(last, 1300);
    await rec.close(first, last);
    await rec.save("show-me");
    await j.close();
  },

  /** Scene Studio: an animated template plays. The picture is taken at each point in time, so nothing is dropped. */
  async scene(ctx) {
    const j = await open(ctx, "scene", { studio: "scene" });
    await j.js(`const [{ sceneFromTemplate }, { buildTemplate }, { newScene }] = await Promise.all([import("/src/scene/templates/use.js"), import("/src/scene/templates/index.js"), import("/src/scene/host.js")]);
      const comp = await buildTemplate(${JSON.stringify(arg("--template") ?? "oneline")}, { w: 1920, h: 1080, lang: "en" });
      newScene(openfini, { title: comp.name, model: sceneFromTemplate(comp) }); await sleep(1500);
      openfini.run("scene.templates"); openfini.run("scene.zoomFit"); await sleep(6000); document.activeElement.blur(); await sleep(300);`); // the panel draws its small pictures
    const rec = new Recorder(j, ctx.enc, { quality: 0.8 });
    const at = async (t) => {
      await j.eval((x) => window.openfini.sceneUI.seek(x), t);
      await j.settle();
      await sleep(60);
      return rec.png();
    };
    const [from, to, step] = [1.4, 8.1, 0.1];
    // the finished picture comes first, for people who see animations as a still
    const last = await at(to);
    await rec.add(last, 1000);
    await rec.close(await at(from), last);
    for (let t = from; t < to; t += step) await rec.add(await at(t), step * 1000);
    await rec.save("scene-template");
    await j.close();
  },

  /** Sound Studio: a beat plays in the step grid, in real time. */
  async sound(ctx) {
    const j = await open(ctx, "sound", { theme: "light", prefs: { labsSound: true } });
    await j.eval(() => window.openfini.setStudio("sound"));
    await j.until(() => document.querySelectorAll(".of-sound-start__card").length === 3, "the start screen");
    await j.click('[data-start="beat"]');
    await j.until(() => document.querySelectorAll(".of-steps__row").length === 16, "the grid");
    await sleep(1500);
    await j.click(".of-sound-transport__play");
    await j.until(() => window.openfini.soundUI.transport.position() > 24000, "the beat playing", 40000).catch(async (err) => {
      if (STILLS) await writeFile(join(STILLS, "sound-failed.png"), await new Recorder(j, ctx.enc).png());
      throw new Error(`${err.message} ${JSON.stringify(await j.eval(() => ({ playing: window.openfini.soundUI.transport.playing, at: window.openfini.soundUI.transport.position() })))} ${j.errors.join("; ")}`);
    });
    await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 230, button: "none" }); // no tooltip
    await sleep(600);
    const rec = new Recorder(j, ctx.enc);
    await rec.live(5.217); // two bars at 92 beats a minute
    await rec.save("sound-steps");
    await j.close();
  },

  /** Code Studio: words typed in the code change the page at once. */
  async code(ctx) {
    const j = await open(ctx, "code", { studio: "code", theme: "light" });
    await j.js(website(await cafeMedia()));
    const word = await j.eval(() => { // behind the last word of the headline
      const line = [...document.querySelectorAll(".cm-line")].find((l) => l.textContent.includes("<h1>"));
      line.scrollIntoView({ block: "center" });
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) if (walk.currentNode.data.includes("light")) break;
      const range = document.createRange();
      range.setStart(walk.currentNode, walk.currentNode.data.indexOf("light") + 5);
      const r = range.getBoundingClientRect();
      return { x: r.x, y: r.y + r.height / 2 };
    });
    await j.click(word);
    await j.eval(() => { for (const el of document.querySelectorAll(".cm-scroller")) el.scrollLeft = 0; });
    await sleep(1200);
    const rec = new Recorder(j, ctx.enc);
    const first = await rec.png();
    await rec.add(first, 1100);
    for (const key of [..."\b\b\b\b\b", ..."café"]) {
      if (key === "\b") await j.key("Backspace");
      else await j.type(key);
      await sleep(500); // the preview follows
      await rec.frame(key === "\b" ? 110 : 190);
    }
    const last = await rec.png();
    j.ok(await j.eval(() => window.openfini.doc.web.text("index.html").includes("<h1>The harbor has a new café</h1>")), "the words are in the file");
    await rec.add(last, 1600);
    await rec.close(first, last);
    await rec.save("code-website");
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
  const browser = await launchBrowser([...GPU, "--disable-audio-output"]); // the sound engine runs on a computer without a sound device, too
  try {
    const enc = await encoder(browser, base);
    for (const name of only) await PARTS[name]({ browser, base, enc });
  } finally {
    await browser.close();
    server.close();
  }
}

await main();
