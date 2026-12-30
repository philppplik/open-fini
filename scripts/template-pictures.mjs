// Makes the pictures of the template catalog from the real templates (docs/templates.md ▸ Pictures):
//
//   node scripts/template-pictures.mjs                 all that are missing
//   node scripts/template-pictures.mjs --all           all of them again
//   node scripts/template-pictures.mjs document-letter page-menu …    only these (a beginning such as "scene-" works too)
//   --online   also websites that load a library: the headless browser may then reach the two library hosts the templates
//              name, and nothing else. Map tiles are never loaded: a drawn one takes their place.
//
// 480 × 300 WebP into app/assets/templates/: <id>.webp, and <id>.de.webp where the content is translated. Needs Chrome or
// Edge (CHROME_PATH). tests/catalog/pictures.test.js fails when one is missing.
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { evaluate, launchBrowser, newPage, sleep, waitFor } from "./lib/cdp.mjs";
import { allTemplates } from "../app/src/catalog/index.js";
import { getTemplate } from "../app/src/engine/web/templates.js";
import { loadStarter } from "../app/src/engine/web/starters.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "app/assets/templates");
const W = 480;
const H = 300;
const LIBRARY_HOSTS = ["cdn.jsdelivr.net", "cdnjs.cloudflare.com"];
/** Templates whose content follows the language of the app. */
const TRANSLATED = new Set(["document", "sheet", "slides", "board", "scene", "drawing", "photo", "page"]);

/** What a map shows instead of the tiles of a map server. */
const TILE = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path fill="#eef0ea" d="M0 0h256v256H0z"/><path fill="#d3e6c8" d="M150 20h86v70h-86z"/><path fill="#bcdcec" d="M0 190q70-30 128 0t128 0v40q-70 30-128 0t-128 0z"/><path fill="none" stroke="#fff" stroke-width="12" d="M0 60h256M70 0v256M190 0v256M0 140h256"/><path fill="none" stroke="#f6d58a" stroke-width="16" d="M0 100 256 116"/></svg>`;

const args = process.argv.slice(2);
const online = args.includes("--online");
const only = args.filter((a) => !a.startsWith("--"));
const have = new Set(await readdir(OUT).catch(() => []));
const fileOf = (id, lang) => `${id}${lang === "de" ? ".de" : ""}.webp`;

const jobs = [];
for (const e of await allTemplates())
  for (const lang of TRANSLATED.has(e.kind) ? ["en", "de"] : ["en"]) {
    const wanted = only.length ? only.some((o) => e.id === o || (o.endsWith("-") && e.id.startsWith(o))) : args.includes("--all") || !have.has(fileOf(e.id, lang));
    if (wanted) jobs.push({ e, lang });
  }
const skipped = online ? [] : jobs.filter((j) => j.e.online);
const todo = jobs.filter((j) => online || !j.e.online);
if (skipped.length) console.log(`Needs --online: ${skipped.map((j) => j.e.id).join(", ")}`);

const serve = (root) => new Promise((ok) => {
  const s = createServer({ root });
  s.listen(0, "127.0.0.1", () => ok({ base: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }));
});
const hosts = ["127.0.0.1", ...(online ? LIBRARY_HOSTS : [])].map((x) => `EXCLUDE ${x}`).join(" , ");

await mkdir(OUT, { recursive: true });
const failed = [];
if (todo.length) {
  const app = await serve(join(ROOT, "app"));
  const tmp = await mkdtemp(join(tmpdir(), "ofini-templates-"));
  const browser = await launchBrowser([`--host-resolver-rules=MAP * ~NOTFOUND , ${hosts}`, "--lang=en-US", "--accept-lang=en-US"]);
  try {
    const open = async (url, width, height, scale = 1) => {
      const p = await newPage(browser.cdp);
      await p.s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
      await p.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
      return Object.assign(p, { go: () => p.s("Page.navigate", { url }) });
    };
    const painter = await open("about:blank", 800, 600);

    /** Any picture → 480 × 300: "cover" cuts from the top, "whole" shows all of a 16:9 picture and continues its top and bottom edge, "page" shows the whole page on a quiet ground. */
    const finish = async (dataUrl, file, fit = "cover") => {
      const url = await evaluate(painter.s, `(async () => {
        const img = new Image(); img.src = ${JSON.stringify(dataUrl)}; await img.decode();
        const c = Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} }); const x = c.getContext("2d"); x.imageSmoothingQuality = "high";
        const iw = img.width, ih = img.height;
        if (${JSON.stringify(fit)} === "page") {
          x.fillStyle = "#e9e9ee"; x.fillRect(0, 0, ${W}, ${H});
          const k = Math.min(${W - 40} / iw, ${H - 28} / ih), w = iw * k, h = ih * k;
          x.shadowColor = "rgb(20 20 40 / .22)"; x.shadowBlur = 14; x.shadowOffsetY = 4; x.fillStyle = "#fff"; x.fillRect((${W} - w) / 2, (${H} - h) / 2, w, h); x.shadowColor = "transparent";
          x.drawImage(img, (${W} - w) / 2, (${H} - h) / 2, w, h);
        } else {
          const k = Math.max(${W} / iw, ${H} / ih);
          x.fillStyle = "#fff"; x.fillRect(0, 0, ${W}, ${H}); x.drawImage(img, (${W} - iw * k) / 2, 0, iw * k, ih * k);
          if (${JSON.stringify(fit)} === "whole") { const w = ${W}, h = ih * w / iw; x.drawImage(img, 0, 0, iw, 1, 0, 0, w, (${H} - h) / 2 + 1); x.drawImage(img, 0, ih - 1, iw, 1, 0, (${H} + h) / 2 - 1, w, (${H} - h) / 2 + 1); x.drawImage(img, 0, (${H} - h) / 2, w, h); }
        }
        for (const q of [.86, .78, .7, .6, .5]) { const u = c.toDataURL("image/webp", q); if (u.length < 27000 || q === .5) return u; }
      })()`);
      await writeFile(join(OUT, file), Buffer.from(url.split(",")[1], "base64"));
    };
    const shoot = async (p, clip) => {
      const { data } = await p.s("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
      return `data:image/png;base64,${data}`;
    };

    const website = async ({ e }) => {
      const full = getTemplate(e.template) || (await loadStarter(e.template));
      const dir = join(tmp, e.template);
      for (const [f, v] of Object.entries(full.files)) {
        await mkdir(dirname(join(dir, f)), { recursive: true });
        await writeFile(join(dir, f), v);
      }
      const site = await serve(dir);
      const p = await open(`${site.base}/index.html`, 1200, 750);
      try {
        if (e.online) {
          await p.s("Fetch.enable", { patterns: [{ urlPattern: "*tile.openstreetmap.org*" }] });
          p.on((m) => {
            if (m.method === "Fetch.requestPaused") p.s("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "image/svg+xml" }, { name: "Access-Control-Allow-Origin", value: "*" }], body: Buffer.from(TILE).toString("base64") });
          });
        }
        await p.go();
        await sleep(e.online ? 4000 : 1000);
        await finish(await shoot(p), fileOf(e.id, "en"));
      } finally {
        await p.close();
        site.close();
      }
    };

    const inApp = async ({ e, lang }) => {
      const scale = { proto: 2, drawing: 1, photo: 1, page: 1 }[e.kind] || 1;
      const p = await open(`${app.base}/?notour&fresh&studio=vector`, 1600, 1000, scale);
      try {
        await p.go();
        await waitFor(p.s, "window.openfini && !document.querySelector('.of-splash')");
        await evaluate(p.s, `(async () => { const o = openfini; await o.i18n.set("${lang}"); o.setPref("theme", "light"); for (const k of ["labsProto", "labsWorld", "labsSound", "labsExplain"]) o.setPref(k, true); })()`);
        const type = await evaluate(p.s, `(async () => {
          const [{ allTemplates }, { startTemplate }] = await Promise.all([import("/src/catalog/index.js"), import("/src/catalog/start.js")]);
          const e = (await allTemplates()).find((x) => x.id === ${JSON.stringify(e.id)});
          if (e.studio !== "scene") { await startTemplate(openfini, e); return null; }
          const [T, R, M] = await Promise.all([import("/src/scene/templates/index.js"), import("/src/scene/render.js"), import("/src/scene/model.js")]);
          const x = T.TEMPLATE_LIST.find((t) => t.id === e.template), c = await T.buildTemplate(x.id, { w: 1920, h: 1080, lang: "${lang}" });
          const m = M.normalizeScene({ width: c.width, height: c.height, fps: 30, background: x.overlay ? "#3a4150" : "#000000", tracks: c.tracks, clips: c.clips });
          await document.fonts.load("800 40px Inter"); const cv = Object.assign(document.createElement("canvas"), { width: 960, height: 540 });
          R.createCompositor({ provider: { source: () => null } }).render(cv.getContext("2d"), m, x.still ?? M.duration(m) * .6, { scale: .5, frame: 60 }); return cv.toDataURL("image/png");
        })()`);
        if (type) return await finish(type, fileOf(e.id, lang), "whole");
        if (["vector", "pixel", "layout"].includes(e.studio)) {
          await sleep(800);
          const [url, wide] = await evaluate(p.s, `(async () => { const { renderExport } = await import("/src/core/export-run.js"); const pg = openfini.doc.pages[0]; const r = await renderExport(openfini, { format: "png", area: "page", pages: "current", scale: Math.min(1, 1200 / Math.max(pg.w, pg.h)) }); const b = r.files[0].bytes; let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return ["data:image/png;base64," + btoa(s), pg.w / pg.h]; })()`);
          return await finish(url, fileOf(e.id, lang), wide > 1.35 && wide < 2 ? "cover" : "page");
        }
        await evaluate(p.s, `(() => { const s = document.createElement("style"); s.textContent = ".of-oed__pb { visibility: hidden !important } * { caret-color: transparent !important } .of-oed__sheet::before, .of-nudge, sl-alert { display: none !important }"; document.head.append(s); document.activeElement?.blur?.(); })()`);
        await sleep({ world: 15000, proto: 3000, sound: 2500, board: 1200 }[e.kind] || 1500);
        if (e.kind === "board") await evaluate(p.s, `(async () => { try { openfini.run("board.zoomFit"); } catch {} await new Promise((r) => setTimeout(r, 700)); })()`);
        const clip = await evaluate(p.s, `(() => {
          const box = (q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r && r.width ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; };
          const e = ${JSON.stringify({ kind: e.kind, template: e.template })};
          if (e.kind === "document") { const r = box(".of-oed__sheet"); return { ...r, height: Math.min(r.height, r.width * .625) }; }
          if (e.kind === "sheet") return { x: 0, y: 175, width: 1060, height: 640 };
          if (e.kind === "slides") return box(".of-slides__stage svg, .of-slides__slide") || { x: 274, y: 156, width: 1250, height: 702 };
          if (e.kind === "board") return box(".of-board__stage");
          if (e.kind === "world") return box(".of-world__stage");
          if (e.kind === "sound") return box(".of-tl");
          return { marketing: { x: 345, y: 100, width: 900, height: 560 }, mobile: { x: 350, y: 100, width: 870, height: 545 }, dashboard: { x: 285, y: 283, width: 238, height: 150 }, "design-system": { x: 395, y: 325, width: 212, height: 118 }, portfolio: { x: 355, y: 108, width: 860, height: 540 } }[e.template] || { x: 345, y: 100, width: 880, height: 550 };
        })()`);
        await finish(await shoot(p, clip), fileOf(e.id, lang), e.kind === "slides" ? "whole" : "cover");
      } finally {
        await p.close();
      }
    };

    for (const j of todo) {
      const name = fileOf(j.e.id, j.lang);
      try {
        await (j.e.studio === "code" ? website(j) : inApp(j));
        console.log(`ok   ${name}`);
      } catch (err) {
        failed.push(name);
        console.log(`FAIL ${name}: ${String(err.message).slice(0, 300)}`);
      }
    }
  } finally {
    await browser.close();
    app.close();
    await rm(tmp, { recursive: true, force: true });
  }
}
// the list the app reads, so that it never asks for a picture that is not there (app/src/catalog/pictures.js)
const names = (await readdir(OUT)).filter((f) => f.endsWith(".webp")).map((f) => f.slice(0, -5)).sort();
await writeFile(join(ROOT, "app/src/catalog/pictures.gen.js"), `// Written by scripts/template-pictures.mjs: the pictures in app/assets/templates/, without ".webp".\nexport const PICTURES = ${JSON.stringify(names, null, 1)};\n`);
console.log(`${todo.length - failed.length} pictures made, ${failed.length} failed, ${skipped.length} left out.`);
process.exitCode = failed.length ? 1 : 0;
