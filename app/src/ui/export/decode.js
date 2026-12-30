// Opens the bytes of an exported file again, for the preview: what the person sees is the file, not a drawing of it.
// Pictures go through the browser's decoders; TIFF, PSD, OpenRaster and ICO through OpenFini's readers, PDF through pdf.js.
//   decodeFile(bytes, { format, mime, page?, maxPixels?, cmykToHex? }) -> { canvas, width, height }
//     width, height   the size of the file in pixels; the canvas is smaller when that is more than maxPixels
import { createCanvas, ctx2d } from "../../core/doc.js";

/** Draws a picture into a new canvas that has at most `max` pixels. */
function fit(source, width, height, max) {
  const k = Math.min(1, Math.sqrt(max / (width * height)));
  const canvas = createCanvas(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
  const g = ctx2d(canvas);
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, width, height };
}

function fromRgba(rgba, width, height, max) {
  const full = createCanvas(width, height);
  ctx2d(full).putImageData(new ImageData(rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), width, height), 0, 0);
  if (width * height <= max) return { canvas: full, width, height };
  const out = fit(full, width, height, max);
  full.width = full.height = 0;
  return out;
}

async function bitmap(bytes, mime, max) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  try {
    return fit(bmp, bmp.width, bmp.height, max);
  } finally {
    bmp.close();
  }
}

async function svg(bytes, max) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let width = img.naturalWidth;
    let height = img.naturalHeight;
    const box = /viewBox="([^"]+)"/.exec(new TextDecoder().decode(bytes.subarray(0, 2000)));
    if (box) [, , width, height] = box[1].split(/[\s,]+/).map(Number); // units and responsive files: the drawing's own size
    return fit(img, Math.round(width), Math.round(height), max);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** All sizes of an icon side by side, each pixel for pixel. */
async function ico(bytes) {
  const { images } = (await import("../../engine/formats/index.js")).readIco(bytes);
  const gap = 24;
  const list = await Promise.all(images.map(async (im) => (im.png ? bitmap(im.png, "image/png", 1e6) : fromRgba(im.rgba, im.width, im.height, 1e6))));
  const width = list.reduce((a, x) => a + x.width + gap, -gap);
  const height = Math.max(...list.map((x) => x.height));
  const canvas = createCanvas(width, height);
  let x = 0;
  for (const im of list) {
    ctx2d(canvas).drawImage(im.canvas, x, height - im.height);
    x += im.width + gap;
  }
  return { canvas, width, height, sizes: images.map((im) => im.width) };
}

async function pdf(bytes, page, max) {
  const src = await (await import("../../core/pdf-source.js")).openPdf(bytes);
  try {
    const p = await src.doc.getPage(page + 1);
    const size = p.getViewport({ scale: 1 });
    const scale = Math.min(4, Math.sqrt(Math.min(max, 6e6) / (size.width * size.height)));
    const viewport = p.getViewport({ scale });
    const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
    await p.render({ canvasContext: ctx2d(canvas), canvas, viewport }).promise;
    return { canvas, width: canvas.width, height: canvas.height, pages: src.pages };
  } finally {
    src.destroy();
  }
}

export async function decodeFile(bytes, { format, mime, page = 0, maxPixels = 16e6, cmykToHex = null }) {
  if (format === "svg") return svg(bytes, maxPixels);
  if (format === "pdf") return pdf(bytes, page, maxPixels);
  if (format === "ico") return ico(bytes);
  if (format === "tiff" || format === "psd" || format === "ora") {
    const F = await import("../../engine/formats/index.js");
    if (format === "ora") return bitmap(F.readOra(bytes).mergedPng, "image/png", maxPixels);
    if (format === "psd") {
      const d = F.readPsd(bytes);
      return fromRgba(d.composite.data, d.width, d.height, maxPixels);
    }
    const [p] = F.readTiff(bytes, { cmykToHex }).pages;
    return fromRgba(p.rgba, p.width, p.height, maxPixels);
  }
  return bitmap(bytes, mime, maxPixels);
}
