// Builds the Café Aurora templates (docs/templates.md) with the app itself: every piece is made by the studio it belongs
// to, from the sources in scripts/templates/aurora, and saved as one .ofini file with a small picture beside it.
//
//   node scripts/templates-aurora.mjs                       everything; the island's pictures need a graphics card
//   node scripts/templates-aurora.mjs --only poster,menu    single pieces ("pictures" renders the island again)
//   node scripts/templates-aurora.mjs --look <folder>       also saves large pictures of each piece, in both languages
//
// The files are English. German texts travel in the same file (l10n/de.json, and l10n/de/ for whole files); see
// app/src/templates/index.js, which puts them in place when a template is opened.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { evaluate, launchBrowser, newPage, sleep, waitFor } from "./lib/cdp.mjs";
import { unzipSync, zipSync } from "../app/vendor/fflate/fflate.js";
import { PIECES } from "./templates/aurora/pieces.mjs";
import { SHOTS, CROPS } from "./templates/aurora/pictures.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "app", "assets", "templates", "aurora");
const PICTURES = join(root, "scripts", "templates", "aurora", "pictures");
const GPU = (process.env.OFINI_GPU_ARGS ?? (process.platform === "win32" ? "--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist --enable-unsafe-webgpu" : "--enable-gpu --ignore-gpu-blocklist")).split(" ").filter(Boolean);
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const b64 = (buf) => Buffer.from(buf).toString("base64");
const TO_B64 = "const toB64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };";

/** Helpers for the code of a piece: `tool` runs one of the app's own tools; `files` holds pictures as base64. */
const HELPERS = (files) => `${TO_B64}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const files = ${JSON.stringify(files)};
  const bytesOf = (name) => Uint8Array.from(atob(files[name]), (c) => c.charCodeAt(0));
  const mime = (name) => (name.endsWith(".webp") ? "image/webp" : name.endsWith(".svg") ? "image/svg+xml" : "image/jpeg");
  const uri = (name) => "data:" + mime(name) + ";base64," + files[name];
  const list = (await import("/src/vibe/tools/index.js")).createOpenFiniTools(openfini, { attachments: () => Object.keys(files).map((name) => ({ name, type: mime(name), file: new File([bytesOf(name)], name, { type: mime(name) }) })) });
  const tool = async (name, input) => { const hit = list.find((x) => x.name === name); if (!hit) throw new Error("no tool " + name); return hit.run(input); };
  const place = async (file, { name, x, y, w, h }) => {
    const { placeFile } = await import("/src/core/io.js");
    await placeFile(openfini, { name: file, bytes: bytesOf(file) }, { x: x + w / 2, y: y + h / 2 });
    const node = openfini.selection[0];
    await tool("transform_layers", { ids: [node.id], x, y, w, h });
    await tool("set_style", { ids: [node.id], name });
  };
  const openPicture = async (file, name) => {
    const { openImageAsDocument } = await import("/src/core/io.js");
    await openImageAsDocument(openfini, { name: name + ".jpg", bytes: bytesOf(file) });
  };`;

async function open(browser, base, { studio, w = 1440, h = 900, dpr = 1, lang = "en" }) {
  const page = await newPage(browser.cdp);
  const { s } = page;
  await s("Page.bringToFront");
  await s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await s("Page.navigate", { url: `${base}/?studio=vector&notour` });
  await waitFor(s, "window.openfini && !document.querySelector('.of-splash')", 90000);
  await evaluate(s, `(async () => { openfini.setPref("theme", "light"); openfini.setPref("language", ${JSON.stringify(lang)}); openfini.setPref("labsWorld", true); openfini.setPref("labsProto", true);
    await Promise.all(["400 20px Domitian", "italic 400 20px Domitian", "600 20px Inter"].map((f) => document.fonts.load(f))); openfini.setStudio(${JSON.stringify(studio)}); })()`);
  page.run = (code, files = {}) => evaluate(s, `(async () => { ${HELPERS(files)} ${code} })()`);
  page.shot = async (clip) => Buffer.from((await s("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip: { scale: 1, ...clip } } : {}) })).data, "base64");
  return page;
}

/** Resizes and encodes with the browser's canvas; no image library needed. `part` is a cut in shares of the picture. */
export async function encoder(browser, base) {
  const page = await newPage(browser.cdp);
  await page.s("Page.navigate", { url: `${base}/manifest.webmanifest` });
  await sleep(300);
  return async (bytes, { w, quality = 0.8, type = "image/webp", part = [0, 0, 1, 1], ratio }) => Buffer.from(await evaluate(page.s, `(async () => { ${TO_B64}
    const all = await createImageBitmap(await (await fetch("data:image/png;base64,${b64(bytes)}")).blob());
    let [px, py, pw, ph] = ${JSON.stringify(part)}.map((v, i) => v * (i % 2 ? all.height : all.width));
    const r = ${ratio ?? 0}; // the largest cut of this shape, from the top left of the part
    if (r) { const k = Math.min(pw, ph * r); px += (pw - k) / 2; pw = k; ph = k / r; }
    const c = new OffscreenCanvas(${w}, Math.round(${w} * ph / pw));
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(all, px, py, pw, ph, 0, 0, c.width, c.height);
    return toB64(new Uint8Array(await (await c.convertToBlob({ type: "${type}", quality: ${quality} })).arrayBuffer()));
  })()`), "base64");
}

/** Pictures of Aurora Isle from World Studio, seen by cameras that suit the pieces. */
async function pictures(browser, base, enc) {
  await mkdir(PICTURES, { recursive: true });
  const page = await open(browser, base, { studio: "world", w: 1600, h: 1000 });
  try {
    await page.run(`await (await import("/src/world/host.js")).newIsle(openfini);`);
    await waitFor(page.s, "openfini.worldUI", 60000);
    await sleep(12000); // shaders compile in the background
    await page.run(`const st = document.createElement("style");
      st.textContent = ".of-world__stage{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:99999!important}.of-world__overlay,.of-world__stage>:not(canvas){display:none!important}";
      document.head.append(st);`);
    for (const [name, { size: [w, h], eye, target, fov, quality = 0.84, width = w }] of Object.entries(SHOTS)) {
      await page.s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await page.run(`const ws = openfini.worldUI, m = ws.model(), c = m.nodes.nharborcam, f = m.nodes.nfocus2;
        const at = (n, p) => { const { q, ...xf } = n.xf; return { ...xf, p }; };
        ws.apply({ op: "batch", ops: [{ op: "node.update", id: "nharborcam", set: { xf: at(c, ${JSON.stringify(eye)}), cam: { ...c.cam, fov: ${fov} } } }, { op: "node.update", id: "nfocus2", set: { xf: at(f, ${JSON.stringify(target)}) } }] }, "Camera");
        ws.lookThrough("nharborcam");`);
      await sleep(4500);
      const out = await enc(await page.shot(), { w: width, quality });
      await writeFile(join(PICTURES, `${name}.webp`), out);
      console.log(`templates: picture ${name} ${(out.length / 1024).toFixed(0)} KB`);
    }
  } finally { await page.close(); }
}

/** Packs a saved document: meshes, pictures of pixel layers and texts are stored uncompressed by the app. */
async function pack(bytes, enc, { words, extra }) {
  const { mimetype, "thumbnail.png": _, ...rest } = unzipSync(new Uint8Array(bytes));
  const mtime = new Date("2026-12-25T12:00:00");
  const files = {};
  for (const [name, data] of Object.entries(rest)) {
    // a photo as a layer: WebP instead of PNG, a tenth of the size (the app reads what is inside, not the name)
    const photo = name.startsWith("pixels/") && data.length > 300000;
    files[name] = [photo ? new Uint8Array(await enc(data, { w: data[16] * 2 ** 24 + data[17] * 65536 + data[18] * 256 + data[19], quality: 0.86 })) : data, { level: photo ? 0 : 9, mtime }];
  }
  if (Object.keys(words).length) files["l10n/de.json"] = [new TextEncoder().encode(JSON.stringify(words)), { level: 9, mtime }];
  for (const [name, data] of Object.entries(extra)) files[`l10n/de/${name}`] = [new Uint8Array(Buffer.from(data)), { level: 9, mtime }];
  return Buffer.from(zipSync({ mimetype: [mimetype, { level: 0, mtime }], ...files }));
}

/** What a piece looks like: the page of a design, the first slide or sheet, or the running website. */
const LOOK = {
  page: `const { exportRaster } = await import("/src/core/io.js"); const p = openfini.page;
    return toB64((await exportRaster(openfini, { page: p, format: "png", scale: Math.min(2, 1600 / Math.max(p.w, p.h)) })).bytes);`,
  office: `const r = await tool("office_screenshot", { maxSize: 1600 }); return r.find((x) => x.type === "image").data;`,
  scene: (at) => `const r = await tool("scene_render_frame", { times: [${at}], maxSize: 1600 }); return r.find((x) => x.type === "image").data;`,
};

/** A preview can stop answering in a headless browser: give up after a while, so the step can run again in a new one. */
const within = (ms, work) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error("no answer from the page")), ms); })]).finally(() => clearTimeout(timer)); };

async function main() {
  const only = arg("--only")?.split(",");
  const look = arg("--look");
  await mkdir(OUT, { recursive: true });
  if (look) await mkdir(look, { recursive: true });
  const server = createServer({ root: join(root, "app") });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser = null;
  let enc = null;
  const start = async () => {
    await browser?.close();
    browser = await launchBrowser(GPU);
    enc = await encoder(browser, base);
  };
  const step = async (name, work, ms = 120000) => {
    for (let round = 1; ; round++) {
      try { return await within(ms, work()); } catch (err) {
        if (round === 3) throw err;
        console.log(`templates: ${name}: ${err.message.split("\n")[0]}; again`);
        await start();
      }
    }
  };
  try {
    await start();
    if (only ? only.includes("pictures") : !existsSync(join(PICTURES, "island.webp"))) await step("pictures", () => pictures(browser, base, enc), 180000);
    const files = {};
    for (const [name, { from, ...how }] of Object.entries(CROPS)) files[name] = b64(await enc(await readFile(join(PICTURES, `${from}.webp`)), { type: "image/jpeg", quality: 0.84, ...how }));
    for (const piece of PIECES) {
      if (only && !only.includes(piece.id)) continue;
      const words = {};
      const word = (en, de) => { if (words[en] && words[en] !== de) throw new Error(`${piece.id}: two translations of “${en}”`); if (en !== de) words[en] = de; };
      const t = (en, de) => {
        word(en, de);
        // the design studios store each line of a text by itself
        const [a, b] = [en.split("\n"), de.split("\n")];
        if (a.length > 1 && a.length === b.length) a.forEach((line, i) => word(line, b[i]));
        return en;
      };
      const { code, extra = {} } = await piece.make(t, { root, pictures: PICTURES });
      const mine = Object.fromEntries((piece.uses ?? []).map((n) => [n, files[n]]));
      const saved = await step(piece.id, async () => {
        const page = await open(browser, base, { studio: piece.studio, ...piece.window });
        await page.run(code, mine);
        await sleep(600);
        const raw = await page.run(`const { saveOfini } = await import("/src/core/ofini.js"); return toB64(await saveOfini(openfini.doc, { embedMedia: true }));`);
        await page.close();
        return pack(Buffer.from(raw, "base64"), enc, { words, extra });
      });
      await writeFile(join(OUT, `${piece.id}.ofini`), saved);
      // both languages as the app opens them; the small picture in the gallery is the English one
      for (const lang of look ? ["en", "de"] : ["en"]) {
        const png = await step(`${piece.id} (${lang})`, async () => {
          const view = await open(browser, base, { studio: piece.studio, lang, ...piece.window });
          await view.run(`const { openTemplate } = await import("/src/templates/index.js"); await openTemplate(openfini, ${JSON.stringify(`aurora/${piece.id}`)}); await sleep(${piece.wait ?? 1200});`);
          const shot = piece.shoot ? await piece.shoot(view, { evaluate, sleep }) : Buffer.from(await view.run(typeof piece.look === "number" ? LOOK.scene(piece.look) : LOOK[piece.look ?? "page"]), "base64");
          await view.close();
          return shot;
        });
        if (look) await writeFile(join(look, `${piece.id}.${lang}.png`), png);
        if (lang === "en") await writeFile(join(OUT, `${piece.id}.webp`), await enc(png, { w: 480, ratio: 4 / 3, quality: 0.76, ...piece.thumb }));
      }
      console.log(`templates: ${piece.id} ${(saved.length / 1024).toFixed(0)} KB, ${Object.keys(words).length} texts in German`);
    }
  } finally {
    await browser?.close();
    server.close();
  }
}

await main();
process.exit(0);
