// Contact sheets of the design templates (Vector, Pixel, Layout), drawn by the real app, to judge them before they ship:
//
//   node scripts/design-sheet.mjs <out folder> <template id…> [--size 900] [--pdf] [--lang de]
//
// Writes <id>-<page>.png for every page. --pdf also exports the PDF of a Layout template, runs the print check on it
// (docs/color-management.md ▸ Preflight) and prints what they say, and saves the document as .ofini. Needs Chrome or Edge (CHROME_PATH).
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { evaluate, launchBrowser, newPage, waitFor } from "./lib/cdp.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const size = Number(opt("--size", 900));
const lang = opt("--lang", "en");
const pdf = args.includes("--pdf");
const [out, ...ids] = args.filter((a) => !a.startsWith("--"));

await mkdir(out, { recursive: true });
const server = createServer({ root: join(ROOT, "app") });
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"]);
const b64 = `const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };`;
try {
  const p = await newPage(browser.cdp);
  await p.s("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await p.s("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?notour&fresh&studio=vector` });
  await waitFor(p.s, "window.openfini && !document.querySelector('.of-splash')");
  for (const id of ids) {
    const info = await evaluate(p.s, `(async () => {
      const { buildDesignTemplate } = await import("/src/catalog/design/index.js");
      for (const f of ['16px Inter', 'italic 16px Inter', '16px Domitian', 'italic 16px Domitian']) await document.fonts.load(f, "Hxg");
      const { ensurePaintEngines, ensureHyphenation, buildPageDL } = await import("/src/engine/dl.js");
      await ensurePaintEngines(); await ensureHyphenation();
      const doc = await buildDesignTemplate(${JSON.stringify(id)}, { lang: ${JSON.stringify(lang)} });
      openfini.setStudio(doc.studio); openfini.openDoc(doc);
      for (let i = 0; i < 100 && Object.values(doc.assets).some((a) => !a._bitmap); i++) { for (const pg of doc.pages) buildPageDL(doc, pg); await new Promise((r) => setTimeout(r, 100)); }
      for (const pg of doc.pages) buildPageDL(doc, pg);
      const over = []; doc.walkAll((n) => { if (n._overflow && !n.linked) over.push(n.name); });
      for (const sid of Object.keys(doc.stories)) { const f = doc.framesOfStory(sid); if (f.length > 1 && f.at(-1)._overflow) over.push(f.at(-1).name + " (last of " + f.length + ")"); }
      return { pages: doc.pages.length, over, pending: Object.values(doc.assets).filter((a) => !a._bitmap).map((a) => a.name) };
    })()`);
    console.log(id, JSON.stringify(info));
    for (let i = 0; i < info.pages; i++) {
      const png = await evaluate(p.s, `(async () => { ${b64}
        const { renderExport } = await import("/src/core/export-run.js"); const doc = openfini.doc, pg = doc.pages[${i}];
        
        const r = await renderExport(openfini, { format: "png", scope: "range", range: "${i + 1}", scale: ${size} / Math.max(pg.w, pg.h) });
        return b64(r.files[0].bytes);
      })()`);
      await writeFile(join(out, `${id}-${i + 1}.png`), Buffer.from(png, "base64"));
    }
    if (pdf) {
      const r = await evaluate(p.s, `(async () => { ${b64}
        const { renderExport } = await import("/src/core/export-run.js"); const V = await import("/src/core/export-vector.js"); const { preflight } = await import("/src/engine/color/preflight.js"); const { saveOfini } = await import("/src/core/ofini.js");
        const doc = openfini.doc, r = await renderExport(openfini, { format: "pdf", scope: "all", bleed: "document" });
        const lists = V.pdfPageLists(openfini, doc.pages, { rasterDpi: 300, bleed: Math.max(...doc.pages.map((x) => x.bleed || 0)) });
        const file = await saveOfini(doc); const bytes = file instanceof Uint8Array ? file : new Uint8Array(await (file.arrayBuffer ? file.arrayBuffer() : file));
        return { pdf: b64(r.files[0].bytes), warnings: r.warnings || r.files[0].warnings, issues: preflight(lists, { pages: doc.pages, dpi: doc.dpi }).issues, ofini: b64(bytes) };
      })()`);
      await writeFile(join(out, `${id}.pdf`), Buffer.from(r.pdf, "base64"));
      await writeFile(join(out, `${id}.ofini`), Buffer.from(r.ofini, "base64"));
      console.log("  file", Math.round(r.ofini.length * 0.75 / 1024), "KB, pdf", Math.round(r.pdf.length * 0.75 / 1024), "KB");
      console.log("  export:", JSON.stringify(r.warnings));
      for (const x of r.issues) console.log("  check:", x.severity, x.code, "page", x.page ?? "-", JSON.stringify(x.params));
    }
  }
} finally {
  await browser.close();
  server.close();
}
