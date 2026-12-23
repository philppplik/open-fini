// Images of the World Studio's materials in the browser: importing files as textures, and decoded pixels for the
// software previews and for baking (the viewport has its own GPU textures, world/render/textures.js).
//
//   importImage(ws, file, { srgb }) → Promise<{ ops, texture, alpha }>   operations that add the image (and its media,
//                                        when it is new) to the model; `alpha`: it has transparent pixels
//   pixels(model, textureId, maxSide?) → Promise<image | null>           { width, height, data, srgb, wrap, filter }
//   imagesFor(model, material, maxSide?) → Promise<{ [textureId]: image }>
//   stackRunner(model()) → run(args)     the modifier job (world/evaluate.js), with the images its materials read
//   bakeWorkers                          { rows, png } for bakeImages, bakeOps and bakeForExport
//   thumb(model, textureId) → canvas     a small picture that fills in when it is decoded
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { runJob } from "../../core/workers/index.js";
import { entryDefaults, LIMITS } from "../../engine/world/schema.js";
import { newId, ID_PREFIX } from "../../engine/world/ids.js";
import { sha256 } from "../../engine/world/mesh-body.js";
import { imagesOf } from "../../engine/world/material/graph.js";

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp,image/svg+xml";
export const isImageFile = (f) => IMAGE_ACCEPT.split(",").includes(f?.type);

const cache = new Map(); // media hash + size → Promise<{ width, height, data }>

async function decode(bytes, mime, maxSide) {
  const img = await createImageBitmap(new Blob([bytes], { type: mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const [w, hh] = [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))];
  const canvas = new OffscreenCanvas(w, hh);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, hh);
  const out = { width: w, height: hh, data: ctx.getImageData(0, 0, w, hh).data, full: [img.width, img.height] };
  img.close();
  return out;
}

export async function pixels(model, id, maxSide = 256) {
  const entry = model.textures?.[id];
  const media = entry && model.media?.[entry.media];
  if (!(media?.bytes instanceof Uint8Array)) return null;
  const key = `${media.hash || entry.media}|${maxSide}`;
  if (!cache.has(key)) {
    cache.set(key, decode(media.bytes, media.mime, maxSide).catch(() => null));
    if (cache.size > 48) cache.delete(cache.keys().next().value);
  }
  const img = await cache.get(key);
  return img && { width: img.width, height: img.height, data: img.data, srgb: entry.color === "srgb", wrap: entry.wrap, filter: entry.filter };
}

export async function imagesFor(model, material, maxSide = 256) {
  const ids = imagesOf(material);
  const list = await Promise.all(ids.map((id) => pixels(model, id, maxSide)));
  return Object.fromEntries(ids.map((id, i) => [id, list[i]]).filter(([, v]) => v));
}

export const stackRunner = (model) => async (args) => {
  if (!args.materials) return runJob("world.evaluate", args);
  const m = model();
  return runJob("world.evaluate", { ...args, images: Object.assign({}, ...(await Promise.all(Object.values(args.materials).map((x) => imagesFor(m, x, 1024))))) });
};

/** Baking in the worker pool (engine/world/material/bake-run.js). */
export const bakeWorkers = { rows: (args) => runJob("world.bake", args), png: (args) => runJob("world.png", args) };

export function thumb(model, id, size = 40) {
  const el = h("canvas", { width: size, height: size, "aria-hidden": "true" });
  pixels(model, id, 256).then(async (img) => {
    if (!img) return;
    const bmp = await createImageBitmap(new ImageData(img.data, img.width, img.height));
    el.getContext("2d").drawImage(bmp, 0, 0, size, size);
  });
  return el;
}

export async function importImage(ws, file, { srgb = true, bytes: given = null } = {}) {
  const bytes = given || new Uint8Array(await file.arrayBuffer());
  const mime = file.type || "image/png";
  let img;
  try {
    img = await decode(bytes, mime, 256);
  } catch {
    throw new Error(t("“{name}” is not an image that can be read here.", { name: file.name }));
  }
  const [w, hh] = img.full;
  if (Math.max(w, hh) > LIMITS.textureSize) throw new Error(t("“{name}” is larger than {n} pixels.", { name: file.name, n: LIMITS.textureSize }));
  const m = ws.model();
  const hash = `sha256-${await sha256(bytes)}`;
  const known = Object.values(m.media).find((x) => x.hash === hash);
  const mediaId = known?.id || `md${hash.slice(7, 19)}`;
  const ops = known ? [] : [{ op: "media.create", id: mediaId, fields: { mime, name: file.name, size: bytes.length, hash, w, h: hh, bytes } }];
  const color = srgb ? "srgb" : "linear";
  // the same image in the same color space is one texture
  const same = Object.values(m.textures).find((x) => x.media === mediaId && x.color === color && !x.wrap?.some((k) => k !== "repeat"));
  const texture = same?.id || newId(ID_PREFIX.texture, new Set(Object.keys(m.textures)));
  if (!same) ops.push({ op: "texture.create", id: texture, fields: { ...entryDefaults("texture"), name: file.name.replace(/\.[^.]+$/, "") || t("Texture"), media: mediaId, color } });
  let alpha = false;
  for (let i = 3; i < img.data.length && !alpha; i += 4) alpha = img.data[i] < 250;
  return { ops, texture, alpha };
}
