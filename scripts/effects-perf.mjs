// Speed of adjustments and layer effects in the editor: the real app in its own headless browser, a page of
// 2400 × 1600 px with 0 to 4 Hue layers, and a layer with four effects of its own.
//
//   npm run build is not needed; CHROME_PATH=… node scripts/effects-perf.mjs [--json] [--root app]
//
// Every number is the median of several runs in ms (CPU canvases, one thread). "editor redraw" is what happens after
// each change on the page: the whole visible page is drawn again.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { launchBrowser } from "./lib/cdp.mjs";
import { runJourney } from "./lib/journey.mjs";

const args = process.argv.slice(2);
const root = args.includes("--root") ? resolve(args[args.indexOf("--root") + 1]) : join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "app");

async function measure() {
  const app = window.openfini;
  const { createNode, solid } = await import("/src/core/nodes.js");
  const { buildPageDL } = await import("/src/engine/dl.js");
  const { renderToCanvas } = await import("/src/engine/backends/canvas.js");
  await (await import("/src/engine/pixel/registry.js")).loadPixelEngine();
  const W = 2400;
  const H = 1600;
  const median = (list) => Math.round([...list].sort((a, b) => a - b)[list.length >> 1] * 10) / 10;
  const time = async (n, fn, prepare) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      await new Promise((r) => setTimeout(r, 30));
      prepare?.(i);
      const t = performance.now();
      fn(i);
      out.push(performance.now() - t);
    }
    return median(out);
  };
  const photo = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    const img = g.createImageData(W, H);
    let s = 12345;
    for (let y = 0, j = 0; y < H; y++)
      for (let x = 0; x < W; x++, j += 4) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const n = ((s >>> 24) / 255 - 0.5) * 8; // the noise of a camera
        img.data[j] = 128 + 100 * Math.sin(x / 261) + n;
        img.data[j + 1] = 128 + 100 * Math.cos(y / 247) + n;
        img.data[j + 2] = 60 + (x / W) * 150 + n;
        img.data[j + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    return c;
  };
  const picture = photo();
  const result = {};
  for (const kind of ["photo", "design"]) {
    const doc = app.newDoc({ name: kind, width: W, height: H, studio: "pixel" }) || app.doc;
    void doc;
    const root = app.page.root;
    if (kind === "photo") {
      const n = createNode("pixel", { w: W, h: H });
      app.doc.pixels.set(n.id, picture);
      app.doc.insert(n, root);
    } else for (let i = 0; i < 60; i++) app.doc.insert(createNode("rect", { w: 300, h: 180, r: [20, 20, 20, 20], m: [1, 0, 0, 1, (i % 10) * 235, Math.floor(i / 10) * 260], fill: solid(`hsl(${i * 6} 70% 55%)`.startsWith("hsl") ? "#" + ((i * 2654435) & 0xffffff).toString(16).padStart(6, "0") : "#888888"), stroke: null }), root);
    const r = (result[kind] = { layers: [] });
    const canvas = () => renderToCanvas(buildPageDL(app.doc, app.page), {});
    const hues = [];
    // the page at 100 % in a window as large as the page
    const { cv } = app;
    const show = () => {
      cv.size = { w: W, h: H, dpr: 1 };
      cv.main.width = W;
      cv.main.height = H;
      app.state.view.resize(W, H, 1);
      Object.assign(app.state.view, { zoom: 1, panX: 0, panY: 0 });
      cv.render();
    };
    for (let k = 0; k <= 4; k++) {
      if (k) {
        const a = createNode("adjust", { effect: { group: "adjustment", id: "hsl" }, params: { hue: 20 * k, saturation: 10, lightness: 0 } });
        hues.push(a);
        app.doc.insert(a, root);
      }
      r.layers.push(await time(5, canvas));
    }
    show();
    r.redraw = await time(5, () => cv.render());
    const above = createNode("rect", { w: 200, h: 200, m: [1, 0, 0, 1, 100, 100], fill: solid("#ffffff"), stroke: null });
    app.doc.insert(above, root);
    cv.render();
    r.moveAbove = await time(7, () => cv.render(), (i) => app.doc.set(above, { m: [1, 0, 0, 1, 100 + i * 7, 100] }));
    r.slider3 = await time(7, () => cv.render(), (i) => app.doc.set(hues[2], { params: { hue: i * 9, saturation: 5, lightness: 0 } }));
    // one layer with four effects of its own (nested adjustments: the only way before the effect stack)
    for (const n of [...root.children]) if (n.type !== "rect" && n !== root.children[0]) app.doc.remove(n);
    app.doc.remove(above);
    const own = createNode("rect", { w: 900, h: 700, m: [1, 0, 0, 1, 100, 100], fill: solid("#3377cc"), stroke: null });
    app.doc.insert(own, root);
    for (let k = 1; k <= 3; k++) app.doc.insert(createNode("adjust", { effect: { group: "adjustment", id: "hsl" }, params: { hue: 20 * k } }), own);
    app.doc.insert(createNode("adjust", { effect: { group: "filter", id: "gaussian-blur" }, params: { radius: 8 } }), own);
    cv.render();
    r.moveOwn = await time(7, () => cv.render(), (i) => app.doc.set(own, { m: [1, 0, 0, 1, 100 + i * 7, 100 + i * 3] }));
  }
  return result;
}

const server = createServer({ root });
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--disable-gpu", "--disable-background-timer-throttling"]);
let result = null;
try {
  const def = { name: "effects-perf", options: { studio: "pixel" }, run: async (j) => (result = await j.eval(measure)) };
  const r = await runJourney(browser.cdp, def, { base: `http://localhost:${server.address().port}`, timeout: 240000 });
  if (r.error) throw r.error;
} finally {
  await browser.close();
  server.close();
}
if (args.includes("--json")) console.log(JSON.stringify(result));
else
  for (const [kind, r] of Object.entries(result)) {
    console.log(`${kind}, 2400 × 1600`);
    console.log(`  whole page with 0, 1, 2, 3, 4 Hue layers   ${r.layers.join(", ")} ms`);
    console.log(`  editor redraw, nothing changed             ${r.redraw} ms`);
    console.log(`  a layer above them moves                   ${r.moveAbove} ms`);
    console.log(`  slider of the third one                    ${r.slider3} ms`);
    console.log(`  a 900 × 700 layer with 4 own effects moves ${r.moveOwn} ms`);
  }
