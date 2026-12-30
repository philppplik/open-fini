// From rendered pixels to the bytes of a PNG, TIFF or ICO file, or to the finished pixels for the encoders of the browser
// (JPEG, WebP, AVIF). Pure, so it runs in a worker (core/workers/jobs.js "export.encode") and does not block the window.
//
//   encodeRaster(img, o) -> { bytes, alpha } | { img, alpha }
//     img   { width, height, data: RGBA }; it is changed
//     o     { format, st: the normalized export settings, pageTransparent, ppi, icc: { name, bytes } | null,
//             cmyk: { settings, profile } | null, meta: descriptive data or null }
//   opaque(data) -> boolean
import { luma, encodePng } from "./png.js";
import { encodeTiff } from "./tiff.js";
import { icoFromImage } from "./ico.js";
import { sharpenImage } from "./sharpen.js";
import { xmpPacket } from "./bytes.js";

export const opaque = (rgba) => {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return false;
  return true;
};

/** Lays the picture on white: for output that cannot be transparent. */
function onWhite(d) {
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 255) continue;
    for (let c = 0; c < 3; c++) d[i + c] = Math.round((d[i + c] * a + 255 * (255 - a)) / 255);
    d[i + 3] = 255;
  }
}

function toGray(d) {
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = luma(d[i], d[i + 1], d[i + 2]);
}

export async function encodeRaster(img, { format, st, pageTransparent = false, ppi, icc = null, cmyk = null, meta = null }) {
  const d = img.data;
  const gray = st.colorMode === "gray";
  if (st.sharpen !== "none") sharpenImage(img, st.sharpen);
  // a page without a color is transparent: the file keeps that where it can and gets white where it cannot
  const holes = pageTransparent && st.background === "page" && !opaque(d);
  const canAlpha = format === "png" || (format === "tiff" && st.colorMode === "rgb");
  const alpha = st.background === "transparent" || (holes && canAlpha);
  if (format === "png") {
    const color = st.colorMode === "indexed" ? "indexed" : gray ? (alpha ? "graya" : "gray") : alpha ? "rgba" : "rgb";
    const text = meta ? { Title: meta.title, Author: meta.author, Copyright: meta.rights, Description: meta.description, Software: "OpenFini", "Creation Time": meta.date.toUTCString(), "XML:com.adobe.xmp": xmpPacket(meta) } : {};
    return { bytes: encodePng(img, { color, colors: st.colors, dither: st.dither, interlace: st.interlace, level: st.pngLevel, ppi, icc, text }), alpha };
  }
  if (format === "tiff") {
    if (holes && !alpha) onWhite(d);
    let toCmyk = null;
    let profile = icc?.bytes || null;
    if (st.colorMode === "cmyk") {
      const { createColorContext } = await import("../color/context.js");
      let ctx;
      try {
        ctx = createColorContext(cmyk.settings, cmyk.profile);
      } catch {
        ctx = createColorContext({ ...cmyk.settings, cmyk: null }, null); // as in core/color-doc.js: an unusable profile
      }
      toCmyk = ctx.imageToCmyk;
      profile = st.embedProfile ? ctx.cmykIcc || null : null; // the built-in approximation has no profile to embed
    }
    const color = st.colorMode === "cmyk" ? "cmyk" : gray ? "gray" : alpha ? "rgba" : "rgb";
    return { bytes: encodeTiff(img, { color, toCmyk, compression: st.tiffCompression, ppi, icc: profile, meta: meta ? { title: meta.title, description: meta.description, author: meta.author, rights: meta.rights, software: "OpenFini", date: meta.date, xmp: xmpPacket(meta) } : { software: "OpenFini" } }), alpha };
  }
  if (gray) toGray(d);
  if (format === "ico") {
    const sizes = String(st.icoSizes || "").split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 256);
    return { bytes: icoFromImage(img, { sizes }), alpha: true };
  }
  return { img, alpha };
}
