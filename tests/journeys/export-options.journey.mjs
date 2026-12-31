// Every option of the export does what it says, for every format that offers it: the option is changed, the file is
// written, opened again and compared. The readers are not the counterparts of our writers: the browser's decoders for
// PNG, JPEG, WebP, AVIF, ICO and SVG, pdf.js for PDF, the TIFF reader of the import, and for PSD and ORA a small reader
// here. An option without an entry in CASES fails, so a new option needs its proof.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { installState } from "./lib.mjs";

/** In the page: a document in which every option can show an effect, and window.X with the readers. */
async function setup(fontB64) {
  const app = window.openfini;
  for (const d of [...app.docs]) d.saved = true, app.closeDoc(d);
  const { tool } = window.jt;
  const [{ registerFont }, O, R, F, { makeAsset }, { createNode }, { translate, scale: scaleM, mul }] = await Promise.all(["core/fonts.js", "engine/export/options.js", "core/export-run.js", "engine/formats/index.js", "core/io.js", "core/nodes.js", "core/math.js"].map((f) => import(`/src/${f}`)));
  const font = Uint8Array.from(atob(fontB64), (c) => c.charCodeAt(0));
  await registerFont("Proof", font.buffer.slice(0));
  app.fonts.set("Proof", font);
  await tool("new_document", { name: "Proof", width: 240, height: 160, studio: "pixel" });
  const doc = app.doc;
  // a photograph: noise on a gradient, so that quality, dither and sharpening have something to work on
  const photo = Object.assign(document.createElement("canvas"), { width: 200, height: 120 });
  const g = photo.getContext("2d");
  const img = g.createImageData(200, 120);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < img.data.length; i += 4) {
    const x = (i / 4) % 200;
    const y = Math.floor(i / 800);
    const hard = (x >> 4) % 2 === (y >> 4) % 2 ? 40 : 0;
    img.data.set([Math.min(255, x + hard + rnd() * 20), 60 + y + hard + rnd() * 20, 200 - x / 2 + rnd() * 20, 255], i);
  }
  g.putImageData(img, 0, 0);
  const jpeg = new Uint8Array(await (await new Promise((r) => photo.toBlob(r, "image/jpeg", 0.95))).arrayBuffer());
  app.commands.get("layer.newPixel").run(app);
  const px = app.activeNode;
  doc.getPixels(px).getContext("2d").drawImage(photo, 20, 20);
  doc.touch(px);
  await tool("add_text", { text: "Proof", x: 40, y: 60, fontSize: 40, name: "Text", fontFamily: "Proof" });
  doc.tx("Pages", () => { while (doc.pages.length < 3) doc.addPage({}); });
  doc.tx("Set up", () => {
    for (const p of doc.pages) Object.assign(p, { bg: "#ffe0c0", bleed: 6 });
    doc.settings.facing = true;
  });
  // a JPEG photograph placed small (many pixels per inch) and a shadow, which PDF and SVG have to turn into pixels
  const a = await makeAsset(doc, { name: "photo", bytes: jpeg, mime: "image/jpeg" });
  const p1 = doc.pages[0];
  const pic = createNode("image", { name: "Photo", assetId: a.id, w: 200, h: 120, m: mul(translate(150, 100), scaleM(0.4, 0.4)) });
  doc.tx("Photo", () => doc.insert(pic, p1.root, 1));
  // and an opaque painted part, which a PDF may write as JPEG
  const part = createNode("pixel", { name: "Part", w: 60, h: 40, m: translate(170, 6) });
  const small = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
  small.getContext("2d").drawImage(photo, 0, 0);
  doc.pixels.set(part.id, small);
  doc.tx("Part", () => doc.insert(part, p1.root, 2));
  await tool("add_shape", { type: "ellipse", x: 10, y: 100, w: 40, h: 40, name: "Dot", fill: "#22aa66" });
  const dot = p1.root.children.find((n) => n.name === "Dot") || app.activeNode;
  doc.tx("Shadow", () => { dot.fx = [{ type: "dropShadow", enabled: true, color: "#000000", alpha: 0.6, blur: 6, dx: 3, dy: 3 }]; doc.touch(dot); });
  app.setStudio("pixel");
  app.select([p1.root.children.find((n) => n.name === "Dot") || p1.root.children[0]]);
  await window.jt.quiet?.();

  const te = (b, off = 0, n = b.length) => new TextDecoder("latin1").decode(b.subarray(off, off + n));
  const draw = async (blob) => {
    const im = await createImageBitmap(blob);
    const c = Object.assign(document.createElement("canvas"), { width: im.width, height: im.height });
    c.getContext("2d").drawImage(im, 0, 0);
    return c.getContext("2d").getImageData(0, 0, c.width, c.height);
  };
  const readers = {
    async png(b) {
      const dv = new DataView(b.buffer, b.byteOffset, b.length);
      const o = { depth: b[24], type: b[25], interlace: b[28], chunks: [], text: "" };
      for (let at = 8; at < b.length; ) {
        const n = dv.getUint32(at);
        const id = te(b, at + 4, 4);
        o.chunks.push(id);
        if (id === "pHYs") o.ppi = Math.round(dv.getUint32(at + 8) * 0.0254);
        if (id === "PLTE") o.palette = n / 3;
        if (id === "iTXt" || id === "tEXt") o.text += new TextDecoder().decode(b.subarray(at + 8, at + 8 + n));
        at += n + 12;
      }
      o.icc = o.chunks.includes("iCCP");
      return { ...o, img: await draw(new Blob([b], { type: "image/png" })) };
    },
    async jpeg(b) {
      const o = { icc: false, text: "" };
      for (let at = 2; b[at] === 0xff && b[at + 1] !== 0xda; ) {
        const n = (b[at + 2] << 8) | b[at + 3];
        const seg = b.subarray(at + 4, at + 2 + n);
        if (b[at + 1] === 0xe0 && te(seg, 0, 4) === "JFIF") o.ppi = seg[7] === 1 ? (seg[8] << 8) | seg[9] : 0;
        if (b[at + 1] === 0xe1) o.text += new TextDecoder().decode(seg);
        if (b[at + 1] === 0xe2 && te(seg, 0, 11) === "ICC_PROFILE") o.icc = (o.icc || 0) + 1;
        at += n + 2;
      }
      return { ...o, img: await draw(new Blob([b], { type: "image/jpeg" })) };
    },
    webp: async (b) => ({ img: await draw(new Blob([b], { type: "image/webp" })) }),
    avif: async (b) => ({ img: await draw(new Blob([b], { type: "image/avif" })) }),
    async ico(b) {
      const n = b[4];
      const url = URL.createObjectURL(new Blob([b], { type: "image/x-icon" }));
      const im = new Image();
      im.src = url;
      await im.decode(); // the browser takes the file as an icon
      const entries = Array.from({ length: n }, (_, i) => ({ size: b[6 + i * 16] || 256, off: new DataView(b.buffer, b.byteOffset).getUint32(6 + i * 16 + 12, true), len: new DataView(b.buffer, b.byteOffset).getUint32(6 + i * 16 + 8, true) }));
      const big = entries.reduce((a, e) => (e.size > a.size ? e : a));
      return { sizes: entries.map((e) => e.size).sort((x, y) => x - y), browser: im.naturalWidth, img: await draw(new Blob([b.slice(big.off, big.off + big.len)], { type: "image/png" })) };
    },
    async tiff(b) {
      const dv = new DataView(b.buffer, b.byteOffset, b.length);
      const le = b[0] === 0x49;
      const ifd = dv.getUint32(4, le);
      const tag = {};
      for (let i = 0; i < dv.getUint16(ifd, le); i++) {
        const at = ifd + 2 + i * 12;
        const type = dv.getUint16(at + 2, le);
        const n = dv.getUint32(at + 4, le);
        const off = dv.getUint32(at + 8, le);
        tag[dv.getUint16(at, le)] = type === 5 ? dv.getUint32(off, le) / dv.getUint32(off + 4, le) : type === 3 && n === 1 ? dv.getUint16(at + 8, le) : type === 2 || type === 1 || type === 7 ? new TextDecoder().decode(b.subarray(n > 4 ? off : at + 8, (n > 4 ? off : at + 8) + n)) : off;
      }
      const [p] = F.readTiff(b).pages;
      return { ppi: Math.round(tag[282]), compression: tag[259], photometric: tag[262], samples: tag[277], icc: 34675 in tag, text: `${tag[270]}|${tag[315]}|${tag[33432]}|${tag[700]}`, img: new ImageData(new Uint8ClampedArray(p.rgba), p.width, p.height) };
    },
    async svg(b) {
      const text = new TextDecoder().decode(b);
      const xml = new DOMParser().parseFromString(text, "image/svg+xml");
      if (xml.querySelector("parsererror")) throw new Error("the SVG is not well formed");
      const e = xml.documentElement;
      const url = URL.createObjectURL(new Blob([b], { type: "image/svg+xml" }));
      const im = new Image();
      im.src = url;
      await im.decode();
      const [, , w, h] = e.getAttribute("viewBox").split(/[\s,]+/).map(Number);
      const c = Object.assign(document.createElement("canvas"), { width: Math.round(w), height: Math.round(h) });
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      const inner = [...xml.querySelectorAll("image")].map((i) => i.getAttribute("href") || i.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "");
      const pics = await Promise.all(inner.map(async (u) => { const q = new Image(); q.src = u; await q.decode(); return q.naturalWidth * q.naturalHeight; }));
      return { text, w: e.getAttribute("width"), h: e.getAttribute("height"), pics, img: c.getContext("2d").getImageData(0, 0, c.width, c.height) };
    },
    async pdf(b) {
      const { openPdf } = await import("/src/core/pdf-source.js");
      const src = await openPdf(b);
      const p = await src.doc.getPage(1);
      const v = p.getViewport({ scale: 1 });
      const c = Object.assign(document.createElement("canvas"), { width: Math.round(v.width), height: Math.round(v.height) });
      await p.render({ canvasContext: c.getContext("2d"), canvas: c, viewport: v }).promise;
      const words = (await p.getTextContent()).items.map((i) => i.str).join(" ");
      const layout = await src.doc.getPageLayout();
      const m = await src.doc.getMetadata();
      const raw = te(b);
      const out = { pages: src.pages, w: v.width, h: v.height, words, layout, text: Object.values(m.info).flat().join("|"), raw, pics: [...raw.matchAll(/\/Subtype \/Image[^>]*?\/Width (\d+)|\/Width (\d+)/g)].map((x) => Number(x[1] || x[2])), img: c.getContext("2d").getImageData(0, 0, c.width, c.height) };
      src.destroy();
      return out;
    },
    /** Header, layer count and the merged picture (raw or RLE), read from the public description of the format. */
    async psd(b) {
      const dv = new DataView(b.buffer, b.byteOffset, b.length);
      if (te(b, 0, 4) !== "8BPS") throw new Error("no PSD");
      const [n, h, w] = [dv.getUint16(12), dv.getUint32(14), dv.getUint32(18)];
      let at = 26;
      at += 4 + dv.getUint32(at);
      at += 4 + dv.getUint32(at);
      const layers = Math.abs(dv.getInt16(at + 8));
      at += 4 + dv.getUint32(at);
      const rle = dv.getUint16(at) === 1;
      at += 2;
      const planes = [];
      const lens = [];
      if (rle) for (let i = 0; i < n * h; i++, at += 2) lens.push(dv.getUint16(at));
      for (let c = 0; c < n; c++) {
        const out = new Uint8Array(w * h);
        let o = 0;
        if (!rle) out.set(b.subarray(at, (at += w * h)));
        else for (let y = 0; y < h; y++) {
          const end = at + lens[c * h + y];
          while (at < end) {
            const k = dv.getInt8(at++);
            if (k >= 0) { out.set(b.subarray(at, at + k + 1), o); at += k + 1; o += k + 1; } else if (k > -128) { out.fill(b[at++], o, o + 1 - k); o += 1 - k; }
          }
        }
        planes.push(out);
      }
      const img = new ImageData(w, h);
      for (let i = 0; i < w * h; i++) img.data.set([planes[0][i], planes[1][i], planes[2][i], planes[3] ? planes[3][i] : 255], i * 4);
      return { layers, img };
    },
    async ora(b) {
      const { unzipSync, strFromU8 } = await import("/vendor/fflate/fflate.js");
      const z = unzipSync(b);
      if (strFromU8(z.mimetype) !== "image/openraster") throw new Error("no OpenRaster file");
      const layers = [...new DOMParser().parseFromString(strFromU8(z["stack.xml"]), "text/xml").querySelectorAll("layer")].map((l) => l.getAttribute("src"));
      for (const l of layers) await draw(new Blob([z[l]], { type: "image/png" }));
      return { layers: layers.length, img: await draw(new Blob([z["mergedimage.png"]], { type: "image/png" })) };
    },
  };
  const date = new Date(2026, 11, 30, 12, 0, 0);
  const files = new Map();
  async function make(settings) {
    const key = JSON.stringify(settings);
    if (!files.has(key)) files.set(key, (await R.renderExport(app, settings, { date })).files);
    return files.get(key);
  }
  const px4 = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
  const env = () => R.exportEnv(app);
  window.X = {
    O, R, app, env, make, readers,
    async read(settings) {
      const st = O.normalizeExportSettings(settings, env());
      const list = await make(settings);
      const r = await readers[st.format](list[0].bytes);
      const d = r.img.data;
      const colors = new Set();
      let gray = true;
      let see = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (colors.size < 5000) colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
        if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > (st.format === "webp" ? 4 : 0)) gray = false; // WebP rounds its color planes
        if (d[i + 3] < 255) see++;
      }
      return { ...r, files: list.length, names: list.map((f) => f.name), size: list[0].bytes.length, sizes: r.sizes, width: r.img.width, height: r.img.height, corner: px4(r.img, 1, st.format === "ico" ? r.img.height / 2 : 1), // an icon is a square: its corners are empty, its left edge is the page
        colors: colors.size, gray, see };
    },
    diff(a, b) {
      if (a.width !== b.width || a.height !== b.height) return Infinity;
      let sum = 0;
      for (let i = 0; i < a.img.data.length; i++) sum += Math.abs(a.img.data[i] - b.img.data[i]);
      return sum / a.img.data.length;
    },
    same: (x, y) => x.length === y.length && x.every((f, i) => f.name === y[i].name && f.bytes.length === y[i].bytes.length && f.bytes.every((v, k) => v === y[i].bytes[k])),
  };
  await R.detectEncoders();
  return { formats: O.availableFormats(env()).map((f) => f.id), env: { ...env(), encoders: [...env().encoders] }, options: O.EXPORT_OPTIONS.map((o) => ({ key: o.key, formats: o.formats, type: o.type, values: o.choices?.map((c) => c.value) })), children: p1.root.children.map((n) => `${n.type}:${n.name}`) };
}

/**
 * Per option: [{ value, base?, only?, not?, check }]. `base`: settings on both sides; `check(a, b, X, f)` gets the file
 * without and with the change, the readers, the format and the value, and returns true, or what is wrong.
 */
const META = (key, value, where = "(r) => r.text") => [{ value, check: `(a, b, X, f, v) => (${where})(b).includes(v) && !(${where})(a).includes(v)` }];
const SAME = "X.diff(a, b) === 0";
const CASES = {
  scope: [
    { value: "all", check: "(a, b, X, f) => (f === 'pdf' ? a.pages === 1 && b.pages === 3 : a.files === 1 && b.files === 3)" },
    { value: "range", base: { range: "2-3" }, check: "(a, b, X, f) => (f === 'pdf' ? b.pages === 2 : b.files === 2)" },
    { value: "selection", not: ["pdf", "psd", "ora"], check: "(a, b) => b.width < a.width && b.width >= 16" },
    { value: "layers", not: ["pdf", "psd", "ora"], check: "(a, b) => b.files === 5 && b.names.some((n) => n.includes('Text'))" },
  ],
  range: [{ value: "1, 3", base: { scope: "range", range: "2" }, check: "(a, b, X, f) => (f === 'pdf' ? a.pages === 1 && b.pages === 2 : a.files === 1 && b.files === 2)" }],
  spreads: [{ value: true, base: { scope: "all" }, check: "(a, b) => a.pages === 3 && b.pages === 2" }],
  padding: [{ value: 10, base: { scope: "selection", scale: 2 }, check: "(a, b, X, f) => (f === 'ico' ? X.diff(a, b) > 1 : f === 'svg' ? b.width === a.width + 20 : b.width === a.width + 40)" }],
  sizeMode: [
    { value: "width", base: { width: 100 }, check: "(a, b, X, f) => (f === 'ico' ? b.width === 64 : b.width === 100 && b.height === 67)" },
    { value: "height", base: { height: 80 }, check: "(a, b, X, f) => (f === 'ico' ? b.width === 64 : b.height === 80 && b.width === 120)" },
    { value: "ppi", base: { ppi: 192 }, check: "(a, b, X, f) => (f === 'ico' ? b.width === 256 : b.width === Math.round((240 * 192) / X.env().dpi) && (b.ppi === undefined || Math.abs(b.ppi - 192) <= 1))" },
  ],
  scale: [{ value: 0.5, check: "(a, b, X, f) => (f === 'ico' ? b.width === 64 && a.width === 128 : b.width === 120 && b.height === 80)" }],
  width: [{ value: 60, base: { sizeMode: "width", width: 120 }, check: "(a, b, X, f) => (f === 'ico' ? b.width === 48 : a.width === 120 && b.width === 60)" }],
  height: [{ value: 40, base: { sizeMode: "height", height: 80 }, check: "(a, b, X, f) => (f === 'ico' ? b.width === 48 : a.height === 80 && b.height === 40)" }],
  ppi: [{ value: 48, base: { sizeMode: "ppi", ppi: 96 }, check: "(a, b, X, f) => b.width < a.width && (b.ppi === undefined || Math.abs(b.ppi - 48) <= 1)" }],
  keepSmall: [{ value: true, base: { sizeMode: "width", width: 480 }, check: "(a, b, X, f) => (f === 'ico' ? a.width === 256 && b.width === 128 : a.width === 480 && b.width === 240)" }],
  sharpen: [
    { value: "screen", check: "(a, b, X) => X.diff(a, b) > 0.2" },
    { value: "matte", check: "(a, b, X) => X.diff(a, b) > 0.4" },
    { value: "glossy", check: "(a, b, X) => X.diff(a, b) > 0.3" },
  ],
  density: [{ value: 300, check: `(a, b, X, f) => Math.abs(b.ppi - 300) <= 1 && a.ppi !== b.ppi && ${SAME}` }],
  sizes: [{ value: "1x, 2x, 60w", check: "(a, b) => b.files === 3 && new Set(b.names).size === 3" }],
  quality: [{ value: 20, check: "(a, b, X) => b.size < a.size * 0.95 && X.diff(a, b) > 0.2 && X.diff(a, b) < 20", base: { svgImages: "jpeg" } }],
  maxKB: [{ value: 5, base: { quality: 100 }, check: "(a, b, X) => a.size > 5000 && b.size <= 5000 && b.size > 3000 && X.diff(a, b) < 25" }],
  background: [
    { value: "transparent", not: ["jpeg"], check: "(a, b, X, f) => a.corner[3] === 255 && b.corner[3] === 0" },
    { value: "white", check: "(a, b, X, f) => (b.corner.every((v) => v > 250) && a.corner[2] < 215)" },
    { value: "custom", base: { bgColor: "#2040c0" }, check: "(a, b, X, f) => (Math.abs(b.corner[2] - 0xc0) < 8 && b.corner[0] < 50)" },
  ],
  bgColor: [{ value: "#c02040", base: { background: "custom", bgColor: "#2040c0" }, check: "(a, b, X, f) => (b.corner[0] > 180 && a.corner[0] < 50)" }],
  colorMode: [
    { value: "gray", check: "(a, b, X, f) => !a.gray && b.gray && (f !== 'png' || b.type === 0) && (f !== 'tiff' || b.photometric === 1)" },
    { value: "indexed", only: ["png"], check: "(a, b, X) => b.type === 3 && b.colors <= 256 && b.size < a.size && X.diff(a, b) < 12" },
    { value: "cmyk", only: ["tiff"], check: "(a, b) => b.photometric === 5 && b.samples === 4" },
  ],
  colors: [{ value: 8, base: { colorMode: "indexed" }, check: "(a, b) => b.palette <= 8 && b.colors <= 8 && a.colors > 8" }],
  dither: [{ value: false, base: { colorMode: "indexed", colors: 16 }, check: "(a, b, X) => X.diff(a, b) > 0.5 && b.size < a.size" }],
  embedProfile: [{ value: true, check: "(a, b, X, f) => b.icc && (f === 'jpeg' ? b.icc === 1 && b.text !== undefined && b.size !== a.size : !a.icc)" }],
  icoSizes: [{ value: "16, 48", check: "(a, b) => b.sizes.join() === '16,48' && a.sizes.join() === '16,24,32,48,64,128'" }],
  interlace: [{ value: true, check: `(a, b, X) => a.interlace === 0 && b.interlace === 1 && ${SAME}` }],
  pngLevel: [{ value: 0, check: `(a, b, X) => b.size > a.size * 1.1 && ${SAME}` }, { value: 9, check: `(a, b, X) => b.size <= a.size && ${SAME}` }],
  tiffCompression: [["deflate", 8], ["packbits", 32773], ["none", 1]].map(([value, id]) => ({ value, check: `(a, b, X) => a.compression === 5 && b.compression === ${id} && ${SAME}` })),
  svgBackground: [{ value: false, check: "(a, b) => a.corner[3] === 255 && b.corner[3] === 0" }],
  svgUnit: ["pt", "mm", "cm", "in"].map((u) => ({ value: u, check: `(a, b) => b.w.endsWith("${u}") && Math.abs(parseFloat(b.w) - (240 / X.env().dpi) * ${{ pt: 72, mm: 25.4, cm: 2.54, in: 1 }[u]}) < 0.02` })),
  svgResponsive: [{ value: true, check: "(a, b) => !!a.w && !b.w && !b.h" }],
  svgPrecision: [{ value: 0, check: "(a, b, X) => b.size < a.size && X.diff(a, b) < 12" }],
  svgImages: [{ value: "jpeg", check: "(a, b, X) => !a.text.includes('data:image/jpeg') && b.text.includes('data:image/jpeg') && b.size < a.size && X.diff(a, b) < 4" }],
  svgFonts: [{ value: "embed", check: "(a, b) => !a.text.includes('@font-face') && /@font-face[^}]*base64/.test(b.text)" }],
  standard: [
    { value: "x1a", check: "(a, b) => !a.raw.includes('GTS_PDFX') && /PDF\\/X-1/.test(b.raw) && b.raw.includes('/DeviceCMYK')" },
    { value: "x4", check: "(a, b) => /PDF\\/X-4/.test(b.raw) && b.raw.includes('/OutputIntent')" },
  ],
  pdfColor: [{ value: "cmyk", check: "(a, b) => !a.raw.includes('/DeviceCMYK') && b.raw.includes('/DeviceCMYK')" }],
  bleed: [
    { value: "document", check: "(a, b) => Math.abs(b.w - a.w - (12 * 72) / X.env().dpi) < 0.5 && b.raw.includes('/BleedBox')" },
    { value: "custom", base: { bleedMm: 5 }, check: "(a, b) => Math.abs(b.w - a.w - (10 / 25.4) * 72) < 0.5" },
  ],
  bleedMm: [{ value: 9, base: { bleed: "custom", bleedMm: 3 }, check: "(a, b) => Math.abs(b.w - a.w - (12 / 25.4) * 72) < 0.5" }],
  cropMarks: [{ value: true, check: "(a, b) => b.w > a.w + 10" }],
  registrationMarks: [{ value: true, base: { cropMarks: true }, check: "(a, b, X) => b.w === a.w && X.diff(a, b) > 0.01" }],
  colorBars: [{ value: true, base: { cropMarks: true }, check: "(a, b, X) => b.w === a.w && X.diff(a, b) > 0.01" }],
  pageInfo: [{ value: true, check: "(a, b) => !a.words.includes('Proof.pdf') && b.words.includes('Proof.pdf')" }],
  rasterDpi: [{ value: 600, base: { rasterDpi: 96 }, check: "(a, b) => Math.max(...b.pics) > Math.max(...a.pics)" }],
  downsample: [{ value: true, base: { downsamplePpi: 72 }, check: "(a, b, X) => Math.max(...b.pics) <= Math.max(...a.pics) && b.size < a.size && X.diff(a, b) < 12" }],
  downsamplePpi: [{ value: 36, base: { downsample: true, downsamplePpi: 72 }, check: "(a, b) => b.size < a.size" }],
  imageCompression: [
    { value: "jpeg", check: "(a, b, X) => (b.raw.match(/DCTDecode/g) || []).length > (a.raw.match(/DCTDecode/g) || []).length && X.diff(a, b) < 6" },
    { value: "zip", check: "(a, b, X) => a.raw.includes('DCTDecode') && !b.raw.includes('DCTDecode') && b.raw.includes('FlateDecode') && X.diff(a, b) < 6" },
  ],
  imageQuality: [{ value: 15, base: { imageCompression: "jpeg" }, check: "(a, b, X) => b.size < a.size && X.diff(a, b) > 0" }],
  embedFonts: [{ value: false, check: "(a, b) => a.raw.includes('/FontFile2') && !b.raw.includes('/FontFile2') && b.size < a.size && b.words.includes('Proof')" }],
  compress: [{ value: false, check: `(a, b, X) => b.size > a.size && ${SAME}` }],
  pageLayout: [["single", "SinglePage"], ["continuous", "OneColumn"], ["facing", "TwoColumnLeft|TwoPageLeft"], ["facingCover", "TwoColumnRight|TwoPageRight"]].map(([value, re]) => ({ value, check: `(a, b) => !a.layout && /^(${re})$/.test(b.layout)` })),
  naming: [{ value: "{name}-{page}-{date}", check: "(a, b) => a.names[0].startsWith('Proof.') && b.names[0].startsWith('Proof-1-2026-12-30.')" }],
  metadata: [{ value: false, base: { metaAuthor: "Ada Example" }, check: "(a, b) => a.text.includes('Ada Example') && !b.text.includes('Ada Example') && b.size < a.size" }],
  metaTitle: META("metaTitle", "A title of its own"),
  metaAuthor: META("metaAuthor", "Ada Example"),
  metaCopyright: META("metaCopyright", "Some rights kept", "(r) => r.text + (r.raw || '')"),
  metaDescription: META("metaDescription", "What it shows"),
  metaKeywords: META("metaKeywords", "summerlight"),
};

/** EXPORT_FILES=<folder>: one file of each format with special settings, to open them with other programs. */
async function keepFiles(j, formats, dir) {
  await mkdir(dir, { recursive: true });
  const meta = { metaTitle: "Proof title", metaAuthor: "Ada Example" };
  const SPECIAL = { png: [{}, { colorMode: "indexed", colors: 16, density: 300, ...meta }, { interlace: true, embedProfile: true, background: "transparent" }], jpeg: [{}, { quality: 30, density: 300, embedProfile: true, ...meta }], tiff: [{}, { colorMode: "cmyk", density: 300 }, ...["deflate", "packbits", "none"].map((tiffCompression) => ({ tiffCompression, embedProfile: true, ...meta })), { colorMode: "gray" }], pdf: [{}, { scope: "all", bleed: "document", cropMarks: true, ...meta }, { standard: "x4" }, { pdfColor: "cmyk" }] };
  for (const format of formats) {
    for (const [i, more] of (SPECIAL[format] || [{}]).entries()) {
      const b64 = await j.eval(async (st) => { const [f] = await window.X.make(st); let s = ""; for (let k = 0; k < f.bytes.length; k += 32768) s += String.fromCharCode(...f.bytes.subarray(k, k + 32768)); return btoa(s); }, { format, ...more });
      await writeFile(`${dir}/${format}-${i}.${{ jpeg: "jpg", tiff: "tif" }[format] || format}`, Buffer.from(b64, "base64"));
    }
  }
}

export const journeys = [
  {
    name: "export-options",
    timeout: 600000,
    options: { studio: "pixel" },
    async run(j) {
      await installState(j);
      const info = await j.eval(setup, (await readFile(new URL("../../setup/fonts/Regular.ttf", import.meta.url))).toString("base64"));
      const missing = info.options.filter((o) => !CASES[o.key]).map((o) => o.key);
      j.equal(missing, [], "options without a proof");
      const choices = info.options.filter((o) => o.values).flatMap((o) => o.values.filter((v) => !CASES[o.key].some((c) => c.value === v)).slice(1).map((v) => `${o.key}=${v}`)); // one is the default
      j.equal(choices, [], "choices without a proof");
      const faults = [];
      let n = 0;
      for (const o of info.options) {
        for (const f of info.formats) {
          for (const c of CASES[o.key]) {
            const offered = o.formats.includes(f) && !(c.only && !c.only.includes(f)) && !(c.not && c.not.includes(f));
            const r = await j.eval(async (key, format, value, base, check, on) => {
              const X = window.X;
              const [a, b] = [{ format, ...base }, { format, ...base, [key]: value }];
              try {
                if (!on) {
                  // the option is not there for this format: it must not be shown, and setting it must change nothing
                  const def = X.O.optionDef(key);
                  const st = X.O.normalizeExportSettings(b, X.env());
                  const shown = X.O.visibleOptions(st, X.env()).some((d) => d.key === key) && (!def.choices || X.O.choicesOf(def, st, X.env()).some((x) => x.value === value));
                  if (shown) return "is shown although it does nothing here";
                  return X.same(await X.make(a), await X.make(b)) ? "" : "is not shown but changes the file";
                }
                const st = X.O.normalizeExportSettings(b, X.env());
                if (st[key] !== value) return `cannot be chosen (${st[key]})`;
                if (!X.O.visibleOptions(X.O.normalizeExportSettings(a, X.env()), X.env()).some((d) => d.key === key)) return "is not shown";
                const [ra, rb] = [await X.read(a), await X.read(b)];
                const ok = new Function("X", `return (${check})`)(X)(ra, rb, X, format, value);
                if (ok) return "";
                const brief = (r) => JSON.stringify({ ...r, img: undefined, raw: undefined, text: String(r.text || "").slice(0, 200) }).slice(0, 600);
                return `has no proven effect (difference ${X.diff(ra, rb)})\n      without ${brief(ra)}\n      with    ${brief(rb)}`;
              } catch (err) {
                return `fails: ${err.stack || err}`;
              }
            }, o.key, f, c.value, c.base || {}, c.check, offered);
            n++;
            if (r) faults.push(`${f}: ${o.key} = ${c.value} ${r}`);
          }
        }
        await j.eval(() => window.X.trim?.());
      }
      if (process.env.EXPORT_VERBOSE) console.log(`${n} cases, ${info.formats.join(" ")}`);
      if (process.env.EXPORT_FILES) await keepFiles(j, info.formats, process.env.EXPORT_FILES);
      j.ok(!faults.length, `${faults.length} of ${n} cases:\n    ${faults.slice(0, 40).join("\n    ")}`);
      j.ok(n > 500, `only ${n} cases were run`);
    },
  },
];
