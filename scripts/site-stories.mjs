// Pictures for the story pages of the website (docs/website.md, "Story pages"). Like site-shots.mjs it serves app/,
// starts a headless Chromium-based browser and drives the real studios; nothing here is drawn by hand.
//
//   node scripts/site-stories.mjs                    everything (about ten minutes with a graphics card)
//   node scripts/site-stories.mjs --only cafe,world  parts: cafe, set, home, ai, world, ext, app
//   node scripts/site-stories.mjs --app ../other     takes the window pictures of the vision page from another checkout
//
// cafe   the example project of the vision page, piece by piece (scripts/lib/site-cafe.mjs), in English and German;
//        site/data/cafe.json says where each piece lies inside the next one
// set    its other pieces from Pixel, Layout, Vibe, Office and Proto (scripts/lib/site-set.mjs); cafe and set also save
//        the studios' own .ofini files into site/assets/stories/files, for visitors to open
// home   the same pictures, smaller, for the home page
// ai     the design that four requests change (scripts/lib/site-agents.mjs), and what the terminal printed
// world  Aurora Isle, one turn of its camera, from wireframe to light, as numbered frames in two sizes
// ext    the bundled extensions in the dock of Vector Studio
// app    windows of the World and Proto studios
//
// The World Studio needs WebGPU or WebGL 2 on a real graphics card to look right; OFINI_GPU_ARGS adds browser switches.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { evaluate, launchBrowser, newPage, sleep, waitFor } from "./lib/cdp.mjs";
import { unzipSync, zipSync } from "../app/vendor/fflate/fflate.js";
import { PAGE_HELPERS } from "./site-shots.mjs";
import { agents } from "./lib/site-agents.mjs";
import { appSetup, letterSetup, menuSetup, photoSetup, pricesSetup, protoSetup, slidesSetup } from "./lib/site-set.mjs";
import { FILM, TEXT, boardSetup, filmSetup, logoSetup, posterSetup, siteFiles, toSceneSetup, BOARD_RECT, FILM_RECT, LOGO_RECT } from "./lib/site-cafe.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "site", "assets", "stories");
const GPU = (process.env.OFINI_GPU_ARGS ?? (process.platform === "win32" ? "--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist --enable-unsafe-webgpu" : "--enable-gpu --ignore-gpu-blocklist")).split(" ").filter(Boolean);
const b64 = (buf) => Buffer.from(buf).toString("base64");

/** Opens the app in a fresh page, with the preview studios switched on. */
async function open(browser, base, { studio, theme = "dark", lang = "en", w = 1440, h = 900, dpr = 1 }) {
  const page = await newPage(browser.cdp);
  const { s } = page;
  await s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await s("Page.navigate", { url: `${base}/?studio=vector&notour` });
  await waitFor(s, "window.openfini && !document.querySelector('.of-splash')");
  await evaluate(s, `openfini.setPref("theme", ${JSON.stringify(theme)}); openfini.setPref("language", ${JSON.stringify(lang)}); openfini.setPref("labsWorld", true); openfini.setPref("labsProto", true); openfini.setStudio(${JSON.stringify(studio)}); 1`);
  page.run = (code) => evaluate(s, `(async () => { ${PAGE_HELPERS} ${code} })()`);
  page.shot = async (clip) => Buffer.from((await s("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip: { scale: 1, ...clip } } : {}) })).data, "base64");
  /** The open document as the app saves it, with its media inside. */
  page.save = async () => Buffer.from(await page.run(`const { saveOfini } = await import("/src/core/ofini.js"); const bytes = await saveOfini(openfini.doc, { embedMedia: true });
    let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s);`), "base64");
  page.text = (selector) => evaluate(s, `document.querySelector(${JSON.stringify(selector)})?.textContent`);
  return page;
}

/** Saves a studio's own file for visitors. The app stores meshes and media as they are; here everything is packed. */
async function keep(name, bytes) {
  const { mimetype, ...rest } = unzipSync(new Uint8Array(bytes));
  const mtime = new Date("2026-12-24T12:00:00");
  const out = zipSync({ mimetype: [mimetype, { level: 0, mtime }], ...Object.fromEntries(Object.entries(rest).map(([n, b]) => [n, [b, { level: 9, mtime }]])) });
  await writeFile(join(OUT, "files", `${name}.ofini`), out);
  console.log(`site-stories: ${name}.ofini ${(out.length / 1024).toFixed(0)} KB`);
}

/** Encodes and resizes with the browser's canvas; no image library needed. */
async function encoder(browser, base) {
  const page = await newPage(browser.cdp);
  await page.s("Page.navigate", { url: `${base}/manifest.webmanifest` });
  await sleep(300);
  return async (png, file, w, quality = 0.8, type = "image/webp", part = [0, 0, 1, 1]) => {
    const out = await evaluate(page.s, `(async () => {
      const all = await createImageBitmap(await (await fetch("data:image/png;base64,${b64(png)}")).blob()); const [px, py, pw, ph] = ${JSON.stringify(part)};
      const bmp = await createImageBitmap(all, px * all.width, py * all.height, pw * all.width, ph * all.height);
      const w = ${w} || bmp.width; const c = new OffscreenCanvas(w, Math.round(w * bmp.height / bmp.width));
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, 0, 0, c.width, c.height);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: "${type}", quality: ${quality} })).arrayBuffer());
      let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s);
    })()`);
    const buf = Buffer.from(out, "base64");
    if (file) {
      await writeFile(file, buf);
      console.log(`site-stories: ${file.slice(root.length + 1)} ${(buf.length / 1024).toFixed(0)} KB`);
    }
    return buf;
  };
}

/** The page of the open design document as PNG bytes, through the app's own export. */
const exportPage = async (page, scale) => Buffer.from(await page.run(`
  const { exportRaster } = await import("/src/core/io.js");
  const r = await exportRaster(openfini, { page: openfini.page, format: "png", scale: ${scale} });
  let out = ""; for (let i = 0; i < r.bytes.length; i += 32768) out += String.fromCharCode(...r.bytes.subarray(i, i + 32768)); return btoa(out);`), "base64");

/** Shows only the 3D picture, without gizmos, in the whole window. */
const FULL_VIEW = `const st = document.createElement("style");
  st.textContent = ".of-world__stage{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:99999!important}.of-world__overlay,.of-world__stage>:not(canvas){display:none!important}";
  document.head.append(st);`;

async function openIsle(browser, base, opts) {
  const page = await open(browser, base, { studio: "world", ...opts });
  await page.run(`await (await import("/src/world/host.js")).newIsle(openfini); return 1;`);
  await waitFor(page.s, "openfini.worldUI", 60000);
  await sleep(12000); // shaders compile in the background
  return page;
}

async function cafe(browser, base, enc, windows) {
  const dir = join(OUT, "cafe");
  const rects = { logo: LOGO_RECT, poster: BOARD_RECT, world: FILM_RECT, film: {}, site: {} };
  const step = async (opts, fn, from = base) => {
    const page = await open(browser, from, opts);
    try { return await fn(page); } finally { await page.close(); }
  };
  // the mark carries no words besides the name, so one logo serves both languages
  const logo = await step({ studio: "vector" }, async (p) => { await p.run(logoSetup()); await keep("logo", await p.save()); return exportPage(p, 1.2); });
  await enc(logo, join(dir, "logo.webp"), 1000, 0.9);
  const draft = await step({ studio: "vector" }, async (p) => { await p.run(logoSetup({ draft: true })); return exportPage(p, 1.2); });
  await enc(draft, join(dir, "logo-draft.webp"), 1000, 0.9);
  for (const lang of Object.keys(TEXT)) {
    const poster = await step({ studio: "layout" }, async (p) => { await p.run(posterSetup(lang)); await keep(`poster.${lang}`, await p.save()); return exportPage(p, 1.2); });
    await enc(poster, join(dir, `poster.${lang}.webp`), 1000, 0.86);
    const { world, frame, film, light } = await (async () => {
      const page = await openIsle(browser, base, { w: 1920, h: 1080 });
      try {
        await page.run(FULL_VIEW);
        await page.run(`${boardSetup(b64(poster))} return 1;`);
        await sleep(5000);
        if (lang === "en") await keep("island", await page.save()); // one scene for both languages
        const world = await page.shot();
        await page.run(`${toSceneSetup()} return 1;`);
        const r = await page.run(filmSetup(lang));
        await keep(`film.${lang}`, await page.save());
        return { world, frame: Buffer.from(r.frame, "base64"), film: Buffer.from(r.film, "base64"), light: Buffer.from(r.light, "base64") };
      } finally { await page.close(); }
    })();
    await enc(world, join(dir, `world.${lang}.webp`), 1600, 0.8);
    await enc(frame, join(dir, `film.${lang}.webp`), 1600, 0.82);
    await writeFile(join(dir, `film.${lang}.mp4`), film);
    console.log(`site-stories: film ${lang} ${(film.length / 1024).toFixed(0)} KB, ${FILM.seconds} s`);
    const jpg = await enc(frame, null, 960, 0.82, "image/jpeg");
    const files = siteFiles(lang);
    const extra = { "media/film.mp4": light, "media/film.jpg": jpg, "fonts/domitian.woff2": await readFile(join(root, "site/fonts/domitian-latin-400-normal.woff2")), "fonts/Domitian-OFL.txt": await readFile(join(root, "site/fonts/Domitian-OFL.txt")) };
    const website = `
        await tool("create_website", { name: "Café Aurora", template: "blank", files: ${JSON.stringify(files)} });
        for (const [path, data] of Object.entries(${JSON.stringify(Object.fromEntries(Object.entries(extra).map(([n, b]) => [n, b64(b)])))})) { const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); openfini.doc.web.create(path, path.endsWith(".txt") ? new TextDecoder().decode(bytes) : bytes); }
        await sleep(1500); await tool("set_code_layout", { layout: "bottom" }); await tool("set_viewport", { width: 1440, height: 900 }); await sleep(3500);`;
    await step({ studio: "code", w: 1440, h: 900, lang }, async (p) => { await p.run(website); await keep(`website.${lang}`, await p.save()); });
    await step({ studio: "code", w: 1440, h: 900, lang, dpr: 2 }, async (p) => {
      await p.run(website);
      const box = await evaluate(p.s, `(() => { const r = [...document.querySelectorAll("iframe")].map((f) => f.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return [r.x, r.y, r.width, r.height]; })()`);
      rects.site[lang] = box.map((v, i) => v / (i % 2 ? 900 : 1440));
      await enc(await p.shot(), join(dir, `app.${lang}.webp`), 2160, 0.8);
    }, windows);
    // the finished page by itself, as a visitor sees it
    const page = await newPage(browser.cdp);
    try {
      const { s } = page;
      await s("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1.25, mobile: false });
      const { frameTree } = await s("Page.getFrameTree");
      const html = files["index.html"].replace('<link rel="stylesheet" href="css/style.css">', `<style>${files["css/style.css"].replace("../fonts/domitian.woff2", `data:font/woff2;base64,${b64(extra["fonts/domitian.woff2"])}`)}</style>`)
        .replace('src="img/mark.svg"', `src="data:image/svg+xml;base64,${b64(files["img/mark.svg"])}"`).replace(/<video[^>]*><\/video>/, `<img class="film" src="data:image/jpeg;base64,${b64(jpg)}" alt="">`);
      await s("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
      await sleep(900);
      rects.film[lang] = await evaluate(s, `(() => { const r = document.querySelector(".film").getBoundingClientRect(); return [r.x / 1440, r.y / 900, r.width / 1440, r.height / 900]; })()`);
      const shot = Buffer.from((await s("Page.captureScreenshot", { format: "png" })).data, "base64");
      await enc(shot, join(dir, `site.${lang}.webp`), 1600, 0.84);
    } finally { await page.close(); }
  }
  await writeFile(join(root, "site", "data", "cafe.json"), `${JSON.stringify(rects, (k, v) => (typeof v === "number" ? Math.round(v * 1e5) / 1e5 : v), 1)}\n`);
}

/** The states of the AI page's design, drawn by `ofini proto render` and photographed with the page's fonts. */
async function ai(browser, base, enc) {
  const logs = {};
  for (const lang of Object.keys(TEXT)) {
    const { frames, log } = await agents(root, lang);
    logs[lang] = log;
    for (const [i, svg] of frames.entries()) {
      const page = await newPage(browser.cdp);
      try {
        await page.s("Emulation.setDeviceMetricsOverride", { width: 390, height: 680, deviceScaleFactor: 2, mobile: false });
        const { frameTree } = await page.s("Page.getFrameTree");
        await page.s("Page.setDocumentContent", { frameId: frameTree.frame.id, html: `<style>@font-face{font-family:Domitian;src:url(data:font/woff2;base64,${b64(await readFile(join(root, "site/fonts/domitian-latin-400-normal.woff2")))})}body{margin:0}svg{display:block}</style>${svg.slice(svg.indexOf("<svg"))}` });
        await sleep(300);
        await enc(Buffer.from((await page.s("Page.captureScreenshot", { format: "png" })).data, "base64"), join(OUT, "ai", `state-${i}.${lang}.webp`), 780, 0.86);
      } finally { await page.close(); }
    }
  }
  await writeFile(join(root, "site", "data", "agents.json"), `${JSON.stringify(logs, null, 1)}\n`);
}

/** The harbor as a "photo", its retouched version, and the pieces around it. */
async function set(browser, base, enc) {
  const dir = join(OUT, "set");
  const step = async (opts, fn) => {
    const page = await open(browser, base, { theme: "light", ...opts });
    try { return await fn(page); } finally { await page.close(); }
  };
  const view = (page, tool, args = {}) => page.run(`const r = await tool(${JSON.stringify(tool)}, ${JSON.stringify(args)}); return r.find((x) => x.type === "image").data;`).then((s) => Buffer.from(s, "base64"));
  const isle = await openIsle(browser, base, { w: 1600, h: 900 });
  let raw;
  try {
    await isle.run(`${FULL_VIEW} openfini.worldUI.lookThrough("nharborcam"); await sleep(4000); return 1;`);
    raw = await enc(await isle.shot(), null, 1600, 0.86, "image/jpeg");
  } finally { await isle.close(); }
  const photo = await step({ studio: "pixel" }, async (p) => {
    await p.run(photoSetup(b64(raw)));
    await keep("photo", await p.save());
    return exportPage(p, 1);
  });
  await enc(photo, join(dir, "photo.webp"), 1200, 0.8);
  await enc(raw, join(dir, "photo-before.webp"), 1200, 0.8);
  const wide = await enc(photo, null, 960, 0.82, "image/jpeg");
  const tall = await enc(photo, null, 900, 0.82, "image/jpeg", [0.3, 0, 0.48, 1]);
  for (const lang of Object.keys(TEXT)) {
    const pic = (name) => join(dir, `${name}.${lang}.webp`);
    await step({ studio: "layout", lang }, async (p) => { await p.run(menuSetup(lang)); await keep(`menu.${lang}`, await p.save()); await enc(await exportPage(p, 1), pic("menu"), 800, 0.84); });
    await step({ studio: "office", lang }, async (p) => { await p.run(letterSetup(lang)); await keep(`letter.${lang}`, await p.save()); await enc(await view(p, "office_screenshot", { maxSize: 1400 }), pic("letter"), 800, 0.84); });
    await step({ studio: "office", lang }, async (p) => { await p.run(pricesSetup(lang)); await keep(`prices.${lang}`, await p.save()); await enc(await view(p, "office_screenshot", { maxSize: 1600 }), pic("prices"), 1000, 0.84); });
    await step({ studio: "office", lang }, async (p) => { await p.run(slidesSetup(lang, b64(wide), b64(tall))); await keep(`slides.${lang}`, await p.save()); await enc(await view(p, "office_screenshot", { maxSize: 1600 }), pic("slides"), 1000, 0.84); });
    await step({ studio: "vector", lang }, async (p) => {
      const { made } = await p.run(protoSetup(lang));
      await keep(`prototype.${lang}`, await p.save());
      const shots = [];
      for (const id of made) shots.push(b64(await view(p, "proto_screenshot", { id, scale: 1.5 })));
      const row = await p.run(`const c = new OffscreenCanvas(1320, 900); const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
        for (const [i, s] of ${JSON.stringify(shots)}.entries()) { const b = await createImageBitmap(await (await fetch("data:image/png;base64," + s)).blob()); g.save(); g.beginPath(); g.roundRect(i * 452, 0, 416, 900, 34); g.clip(); g.drawImage(b, i * 452, 0, 416, 900); g.restore(); }
        const u = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s);`);
      await enc(Buffer.from(row, "base64"), pic("prototype"), 1100, 0.84);
    });
    await step({ studio: "code", lang, h: 2000, dpr: 2 }, async (p) => {
      await p.run(`${appSetup(lang)} return 1;`);
      await keep(`app.${lang}`, await p.save());
      await p.run(`openfini.run("code.previewMode"); await sleep(1500); return 1;`);
      const box = await evaluate(p.s, `(() => { const r = [...document.querySelectorAll("iframe")].map((f) => f.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return [r.x, r.y, r.width, r.height]; })()`);
      const at = (x, y) => ({ x: box[0] + (x / 390) * box[2], y: box[1] + (y / 844) * box[3] });
      const click = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await p.s("Input.dispatchMouseEvent", { type, ...at(x, y), button: "left", clickCount: 1 }); await sleep(250); };
      // a real order, clicked like a guest would: one coffee, two buns, a name
      await click(347, 243); await click(347, 309); await click(347, 309); await click(190, 511);
      await p.s("Input.insertText", { text: "Mila" }); await click(190, 573); await sleep(900);
      await click(347, 243); await sleep(300);
      await enc(await p.shot({ x: box[0], y: box[1], width: box[2], height: box[3] }), pic("app"), 480, 0.86);
    });
  }
}

/** Small copies for the home page, which has a budget of 500 KB for everything. */
async function home(browser, base, enc) {
  const dir = join(OUT, "cafe");
  await enc(await readFile(join(dir, "logo.webp")), join(OUT, "home", "logo.webp"), 360, 0.8);
  for (const lang of Object.keys(TEXT)) {
    for (const [name, w] of [["poster", 420], ["world", 900], ["film", 640], ["site", 760]]) await enc(await readFile(join(dir, `${name}.${lang}.webp`)), join(OUT, "home", `${name}.${lang}.webp`), w, 0.72);
  }
}

/** Less than half a turn of the island's camera (site/data/turn.json, which the page reads too). Each look covers a part
 *  of it and overlaps with the next, where the page wipes from one to the other. */
const TURN = JSON.parse(await readFile(join(root, "site", "data", "turn.json"), "utf8"));

async function world(browser, base, enc) {
  const page = await openIsle(browser, base, { w: 1600, h: 900 });
  try {
    await page.run(FULL_VIEW);
    for (const [look, from, last] of TURN.looks) {
      const to = last + 1;
      const plain = look === "wireframe" || look === "solid";
      await page.run(`const ws = openfini.worldUI;
        // beams and smoke are light, not shape: they would hide the island as solid gray bodies
        const ids = Object.values(ws.model().nodes).filter((n) => n.name === "Light beam" || / smoke$/.test(n.name)).map((n) => n.id);
        ws.apply({ op: "batch", ops: ids.map((id) => ({ op: "node.update", id, set: { visible: ${!plain} } })) }, "Beams");
        ws.setShading("${look}"); return 1;`);
      await sleep(5000);
      for (let i = from; i < to; i++) {
        await page.run(`openfini.worldUI.animation.seek(${(24 * (TURN.from + (TURN.degrees * i) / (TURN.frames - 1))) / 360}); for (let k = 0; k < 6; k++) await new Promise(requestAnimationFrame); return 1;`);
        await sleep(260);
        const png = await page.shot();
        const name = `${look}-${String(i).padStart(2, "0")}.webp`;
        await enc(png, join(OUT, "world", name), 960, look === "wireframe" ? 0.3 : 0.5);
        await enc(png, join(OUT, "world", "s", name), 480, look === "wireframe" ? 0.3 : 0.5);
      }
    }
  } finally { await page.close(); }
}

/** Windows of the studios with the island: the World Studio as it opens it, in both themes. */
async function app(browser, base, enc, windows) {
  for (const theme of ["dark", "light"]) {
    const page = await openIsle(browser, windows, { w: 1440, h: 900, dpr: 1.5, theme });
    try { await enc(await page.shot(), join(OUT, "app", `world-${theme}.webp`), 2160, 0.8); } finally { await page.close(); }
  }
}

const EXTENSIONS = ["palette-pro", "batch-export", "data-filler", "a11y-checker"];
/** The lower group of the dock in a 1440 × 900 window: where the panels land (site/assets/story.css uses it too). */
const DOCK = { x: 1137, y: 493, width: 303, height: 382 };

/** The window without extensions, and the panel of each bundled one cut out of the same window once it is docked. */
async function ext(browser, base, enc) {
  for (const theme of ["dark", "light"]) {
    const page = await open(browser, base, { studio: "layout", theme, dpr: 2 });
    try {
      await page.run(`${posterSetup("en")} openfini.run("view.fit"); return 1;`);
      await sleep(800);
      const before = await page.shot();
      await enc(before, join(OUT, "ext", `before-${theme}.webp`), 2160, 0.8);
      await enc(before, join(OUT, "ext", `before-${theme}-small.webp`), 1080, 0.5);
      for (const name of EXTENSIONS) {
        await page.run(`await openfini.extensionsReady; const { fetchCatalog, installEntry } = await import("/src/extensions/catalog.js"); const list = await fetchCatalog();
          await installEntry(openfini.extensions, list.find((e) => e.id === "openfini.${name}"), async () => true);
          const e = openfini.extensions.get("openfini.${name}"); openfini.dock.reveal(e.panelIds.get(e.manifest.contributes.panels[0].id)); return 1;`);
        await sleep(2500);
        if (name === "a11y-checker") {
          for (const type of ["mousePressed", "mouseReleased"]) await page.s("Input.dispatchMouseEvent", { type, x: 1181, y: 552, button: "left", clickCount: 1 });
          await sleep(2000);
        }
        await enc(await page.shot(DOCK), join(OUT, "ext", `${name}-${theme}.webp`), 606, 0.86);
      }
    } finally { await page.close(); }
  }
}

const PARTS = { cafe, set, home, ai, world, ext, app };

async function main() {
  const at = process.argv.indexOf("--only");
  const only = at > 0 ? process.argv[at + 1].split(",") : Object.keys(PARTS);
  for (const d of ["cafe", "home", "ai", "world/s", "ext", "app", "set", "files"]) await mkdir(join(OUT, d), { recursive: true });
  const other = process.argv.indexOf("--app");
  const servers = [root, ...(other > 0 ? [resolve(process.argv[other + 1])] : [])].map((r) => createServer({ root: join(r, "app") }));
  for (const s of servers) await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const [base, windows = base] = servers.map((s) => `http://127.0.0.1:${s.address().port}`);
  const browser = await launchBrowser(GPU);
  try {
    const enc = await encoder(browser, base);
    for (const name of only) await PARTS[name](browser, base, enc, windows);
  } finally {
    await browser.close();
    for (const s of servers) s.close();
  }
}

await main();
