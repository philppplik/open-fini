// Mesh gradients as PNG images, for renderers that can only show pictures (CSS backgrounds of the Proto canvas, the
// player and the prototype export; image assets of the code export). Pure: no DOM (engine/export/png.js encodes).
//
//   meshPng(fill, size?) → Uint8Array      the mesh's unit square stretched over size × size pixels (cached)
//   meshDataUrl(fill, size?) → string      the same as a data:image/png;base64 URL, "" when the grid is unusable
import { normalizeMesh, meshKey, rasterizeMesh } from "./mesh-gradient.js";
import { encodePng } from "../export/png.js";

export const MESH_IMAGE_SIZE = 256; // stretched to the box: mesh colors are smooth, so a small image is enough
const cache = new Map(); // `${key}|${size}` → { png, url }, least recently used first

function entry(fill, size) {
  const mesh = normalizeMesh(fill);
  if (!mesh) return null;
  const k = `${meshKey(mesh)}|${size}`;
  let e = cache.get(k);
  if (e) {
    cache.delete(k);
    cache.set(k, e);
    return e;
  }
  const img = rasterizeMesh(mesh, { width: size, height: size });
  e = { png: encodePng(img), url: null };
  cache.set(k, e);
  while (cache.size > 32) cache.delete(cache.keys().next().value);
  return e;
}

export function meshPng(fill, size = MESH_IMAGE_SIZE) {
  return entry(fill, size)?.png || null;
}

function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function meshDataUrl(fill, size = MESH_IMAGE_SIZE) {
  const e = entry(fill, size);
  if (!e) return "";
  return (e.url ||= `data:image/png;base64,${base64(e.png)}`);
}
