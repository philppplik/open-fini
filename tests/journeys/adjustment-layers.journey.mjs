// Adjustments and live filters: added to one layer only, exported to SVG and PDF without turning the page into a picture,
// and the same grain and dots at every zoom. The functions run in the page (they are sent as text), so they must not use
// anything from this file.

const setup = (j) =>
  j.eval(async () => {
    const { createNode, solid } = await import("/src/core/nodes.js");
    const app = window.openfini;
    await (await import("/src/engine/pixel/registry.js")).loadPixelEngine?.();
    window.at = {
      node: createNode,
      fresh(bg = "#ffe0a0") {
        app.newDoc({ name: "Adjust", width: 400, height: 300 });
        app.doc.set(app.page, { bg });
        return app.page.root;
      },
      rect: (x, y, w, h, color, more = {}) => createNode("rect", { w, h, m: [1, 0, 0, 1, x, y], fill: solid(color), stroke: null, ...more }),
      text(string, x, y, parent = app.page.root, size = 24) {
        const storyId = app.doc.createStory({ paragraphs: [{ runs: [{ text: string, attrs: { fontSize: size } }] }] });
        app.doc.insert(createNode("text", { storyId, mode: "artistic", m: [1, 0, 0, 1, x, y], fill: solid("#112244") }), parent);
      },
      adjust: (group, id, more = {}) => createNode("adjust", { effect: { group, id }, params: {}, ...more }),
      async pixels(bytes, type, w, h) {
        const url = URL.createObjectURL(new Blob([bytes], { type }));
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = new OffscreenCanvas(w, h).getContext("2d");
        c.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        return c.getImageData(0, 0, w, h).data;
      },
      async pdf(bytes) {
        const lib = await import("/vendor/pdfjs/pdf.min.mjs");
        lib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
        const doc = await lib.getDocument({ data: bytes.slice(), wasmUrl: "/vendor/pdfjs/wasm/", iccUrl: "/vendor/pdfjs/iccs/" }).promise;
        const page = await doc.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 800 / base.width });
        const c = document.createElement("canvas");
        c.width = 800;
        c.height = 600;
        await page.render({ canvasContext: c.getContext("2d"), viewport }).promise;
        const text = (await page.getTextContent()).items.map((i) => i.str).join(" ");
        return { text, data: c.getContext("2d").getImageData(0, 0, 800, 600).data };
      },
      /** Share of clearly different pixels in percent (edges of text and shapes are smoothed a little differently). */
      off(a, b) {
        let n = 0;
        for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 60) n++;
        return Math.round((n / (a.length / 4)) * 10000) / 100;
      },
    };
  });

/** The page as the editor shows it, as PNG export, SVG and PDF; the text that is left as text. */
const compare = async () => {
  const app = window.openfini;
  const io = await import("/src/core/io.js");
  const { buildPageDL } = await import("/src/engine/dl.js");
  const { drawDisplayList, CanvasPool } = await import("/src/engine/backends/canvas.js");
  // like ui/canvas-view.js: the paper, then the layers as one picture
  const c = new OffscreenCanvas(800, 600).getContext("2d");
  const l = new OffscreenCanvas(800, 600);
  drawDisplayList(l.getContext("2d", { willReadFrequently: true }), buildPageDL(app.doc, app.page), { base: [2, 0, 0, 2, 0, 0], pool: new CanvasPool({ cpu: true }) });
  c.fillStyle = app.page.bg;
  c.fillRect(0, 0, 800, 600);
  c.drawImage(l, 0, 0);
  const editor = c.getImageData(0, 0, 800, 600).data;
  const png = await io.exportRaster(app, { scale: 2 });
  const vector = await import("/src/core/export-vector.js");
  const svg = vector.exportSvg(app);
  const pdf = await window.at.pdf(await vector.exportPdf(app, [app.page]));
  return {
    png: window.at.off(editor, await window.at.pixels(png.bytes, png.mime, 800, 600)),
    svg: window.at.off(editor, await window.at.pixels(svg.svg, "image/svg+xml", 800, 600)),
    pdf: window.at.off(editor, pdf.data),
    svgText: [...svg.svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]).join(" "),
    pdfText: pdf.text.replace(/\s+/g, " ").trim(),
    pictures: svg.svg.split("<image").length - 1,
    warnings: svg.warnings.length,
  };
};

export const journeys = [
  {
    name: "adjust-one-layer",
    options: { studio: "pixel" },
    async run(j) {
      await setup(j);
      for (const type of ["shape", "pixel", "text"]) {
        const r = await j.eval(async (type) => {
          const app = window.openfini;
          const { addEffectLayer } = await import("/src/core/raster.js");
          const root = window.at.fresh("#ffffff");
          app.doc.insert(window.at.rect(200, 50, 80, 80, "#00ff00"), root);
          if (type === "text") window.at.text("Hello", 40, 100);
          else if (type === "shape") app.doc.insert(window.at.rect(20, 50, 80, 80, "#ff0000"), root);
          else {
            const c = document.createElement("canvas");
            c.width = c.height = 80;
            const g = c.getContext("2d");
            g.fillStyle = "#ff0000";
            g.fillRect(0, 0, 80, 80);
            const n = window.at.node("pixel", { w: 80, h: 80, m: [1, 0, 0, 1, 20, 50] });
            app.doc.pixels.set(n.id, c);
            app.doc.insert(n, root);
          }
          const node = root.children.at(-1);
          app.select([node]);
          const before = JSON.stringify(Object.keys(node).filter((k) => k[0] !== "_"));
          await addEffectLayer(app, "adjustment", "invert", { nested: true });
          const io = await import("/src/core/io.js");
          const shot = async () => {
            const g = (await io.exportRaster(app, { encode: false })).canvas.getContext("2d");
            return [[...g.getImageData(60, 90, 1, 1).data], [...g.getImageData(240, 90, 1, 1).data]].map((p) => p.slice(0, 3).join());
          };
          const out = { kids: node.children.length, shot: await shot() };
          const { exportPsd } = await import("/src/core/export-psd.js");
          out.psd = (await exportPsd(app)).bytes.length > 1000;
          const { saveOfini, loadOfini } = await import("/src/core/ofini.js");
          const back = await loadOfini(await saveOfini(app.doc));
          out.saved = back.pages[0].root.children[1].children?.[0]?.effect.id;
          app.select([node]);
          app.run("edit.copy");
          app.run("edit.pasteInPlace");
          await new Promise((r) => setTimeout(r, 50));
          out.pasted = app.page.root.children.at(-1).children?.length;
          app.doc.undo();
          app.doc.undo();
          out.undone = JSON.stringify(Object.keys(node).filter((k) => k[0] !== "_" && k !== "_open")) === before;
          out.after = await shot();
          return out;
        }, type);
        j.equal(r.kids, 1, `${type}: the adjustment is inside the layer`);
        if (type !== "text") j.equal(r.shot.join(" "), "0,255,255 0,255,0", `${type}: it changes this layer only`);
        else j.equal(r.shot[1], "0,255,0", "text: other layers keep their color");
        j.ok(r.psd, `${type}: a Photoshop file can be written`);
        j.equal(r.saved, "invert", `${type}: it is in the saved file`);
        j.equal(r.pasted, 1, `${type}: a copy has it too`);
        j.ok(r.undone, `${type}: undo leaves nothing behind`);
        if (type !== "text") j.equal(r.after[0], "255,0,0", `${type}: undo brings the color back`);
      }
      const problems = await j.eval(() => document.querySelectorAll("sl-alert[variant=danger]").length);
      j.equal(problems, 0, "no error message");
    },
  },
  {
    name: "adjust-export-keeps-text",
    options: { studio: "layout" },
    async run(j) {
      await setup(j);
      const check = (r, name, { gone = "", stays, warnings = 1 }) => {
        for (const k of ["png", "svg", "pdf"]) j.ok(r[k] < 1.2, `${name}: ${k} looks like the editor (${r[k]} % differ)`);
        for (const [k, text] of [["SVG", r.svgText], ["PDF", r.pdfText]]) {
          for (const word of stays.split(" ")) j.ok(text.includes(word), `${name}: “${word}” is text in ${k} (${text})`);
          if (gone) j.ok(!text.includes(gone), `${name}: what the picture shows is not in ${k} a second time (${text})`);
        }
        j.equal(r.warnings, warnings, `${name}: a note says what became a picture`);
      };
      await j.eval(() => {
        const { rect, text, adjust, fresh } = window.at;
        const root = fresh();
        const doc = window.openfini.doc;
        doc.insert(rect(20, 20, 150, 100, "#cc3300"), root);
        text("Below", 30, 160);
        doc.insert(adjust("adjustment", "invert"), root);
        doc.insert(rect(100, 60, 200, 100, "#66ccff", { blend: "multiply" }), root);
        text("Above", 30, 240);
      });
      check(await j.eval(compare), "whole page", { gone: "Below", stays: "Above" });

      await j.eval(() => {
        const { rect, text, adjust, fresh } = window.at;
        const root = fresh();
        const doc = window.openfini.doc;
        doc.insert(rect(20, 20, 100, 60, "#cc3300"), root);
        text("Outside", 30, 250);
        text("Secret", 210, 60);
        doc.insert(adjust("filter", "pixelate", { params: { size: 12 }, mask: rect(200, 20, 150, 60, "#000000") }), root);
        text("Above", 200, 250);
      });
      check(await j.eval(compare), "masked", { gone: "Secret", stays: "Outside Above" });

      await j.eval(() => {
        const { rect, text, adjust, fresh, node } = window.at;
        const root = fresh();
        const doc = window.openfini.doc;
        text("Under", 20, 40);
        const g = node("group", { opacity: 0.6, m: [0.94, 0.34, -0.34, 0.94, 120, 40] });
        doc.insert(g, root);
        doc.insert(rect(0, 0, 160, 90, "#cc3300"), g);
        text("Inner", 10, 40, g);
        doc.insert(adjust("filter", "halftone", { params: { size: 14 } }), g);
        text("Top", 90, 70, g);
        const own = rect(250, 180, 100, 80, "#cc3300");
        doc.insert(own, root);
        doc.insert(adjust("adjustment", "invert"), own);
        text("Over", 20, 260);
      });
      check(await j.eval(compare), "inside a group", { gone: "Inner", stays: "Under Top Over" });

      await j.eval(() => {
        const { rect, text, adjust, fresh, node } = window.at;
        const root = fresh();
        const doc = window.openfini.doc;
        const g = node("group", { m: [1, 0, 0, 1, 10, 10] });
        doc.insert(rect(0, 0, 120, 80, "#228833"), root);
        doc.insert(g, root);
        text("Low", 10, 40, g);
        doc.insert(adjust("adjustment", "invert"), g);
        text("High", 10, 120, g);
      });
      check(await j.eval(compare), "plain group", { gone: "Low", stays: "High" });

      // print files: text stays, nothing forces the whole page into one picture
      for (const standard of ["x4", "x1a"]) {
        const r = await j.eval(async (standard) => {
          const { printPdf } = await import("/src/core/color-doc.js");
          const app = window.openfini;
          const p = await printPdf(app, [app.page], { standard, rasterDpi: 150 });
          return { text: (await window.at.pdf(p.bytes)).text, issues: p.preflight.issues.filter((i) => i.severity === "error").map((i) => i.code) };
        }, standard);
        j.ok(r.text.includes("High") && !r.text.includes("Low"), `PDF/${standard}: the text above is text (${r.text})`);
      }

      // a page without adjustments has no note
      await j.eval(() => {
        window.at.fresh();
        window.at.text("Plain", 20, 40);
      });
      check(await j.eval(compare), "no adjustment", { stays: "Plain", warnings: 0 });
    },
  },
  {
    name: "adjust-grain-at-every-zoom",
    options: { studio: "pixel" },
    async run(j) {
      await setup(j);
      const r = await j.eval(async () => {
        const { rect, adjust, fresh } = window.at;
        const app = window.openfini;
        const io = await import("/src/core/io.js");
        const out = {};
        for (const [id, params] of [["noise-add", { amount: 40 }], ["halftone", { size: 16, mode: "gray" }]]) {
          const root = fresh("#ffffff");
          app.doc.insert(rect(0, 0, 400, 300, "#808080"), root);
          app.doc.insert(adjust("filter", id, { params }), root);
          const read = async (o) => {
            const { canvas: c } = await io.exportRaster(app, { encode: false, ...o });
            const s = new OffscreenCanvas(o.to[0], o.to[1]).getContext("2d");
            s.imageSmoothingQuality = "high";
            s.drawImage(c, 0, 0, o.to[0], o.to[1]);
            return s.getImageData(0, 0, o.to[0], o.to[1]).data;
          };
          const mean = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
          const half = await read({ scale: 1, to: [200, 150] });
          out[id] = [mean(half, await read({ scale: 0.5, to: [200, 150] })), mean(half, await read({ scale: 2, to: [200, 150] }))];
        }
        return out;
      });
      for (const [id, [small, large]] of Object.entries(r)) j.ok(small < 9 && large < 9, `${id} is the same at 50 %, 100 % and 200 % (${small.toFixed(1)}, ${large.toFixed(1)})`);
    },
  },
];
