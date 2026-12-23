// Image textures of the viewport (docs/concepts/world-studio.md §7.4): decodes a texture entry's media once, keeps it
// as a three.js texture with the entry's color space, wrapping and filtering, and shares it between materials.
//
// Public API
//   createTextures(THREE, { onReady(textureId) }) → {
//     get(model, textureId) → THREE.Texture | null (null while it loads: `onReady` follows; or when it cannot be read)
//     loading(textureId) → boolean
//     sweep(model)           disposes textures whose entry is gone
//     stats() → { textures, textureBytes, scaled } · dispose() }
/** Larger images are scaled down for the viewport (every GPU we run on takes this size). */
const MAX_EDGE = 4096;
const WRAP = { repeat: "RepeatWrapping", clamp: "ClampToEdgeWrapping", mirror: "MirroredRepeatWrapping" };
const DECODES = /^image\/(png|jpeg|webp|avif|gif|bmp|svg\+xml)$/;

export function createTextures(THREE, { onReady } = {}) {
  const recs = new Map(); // texture id → { key, texture, bytes, scaled }
  let gone = false;

  async function load(id, rec, entry, media) {
    try {
      if (!DECODES.test(media.mime)) throw new Error(`cannot decode ${media.mime}`);
      const blob = new Blob([media.bytes], { type: media.mime });
      const o = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
      let img = await createImageBitmap(blob, o);
      const k = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
      if (k < 1) {
        const [w, h] = [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))];
        img.close();
        img = await createImageBitmap(blob, { ...o, resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
        rec.scaled = true;
      }
      if (gone || recs.get(id) !== rec) return img.close();
      const t = new THREE.Texture(img);
      t.flipY = false; // UV coordinates start at the top left, as in glTF
      t.colorSpace = entry.color === "srgb" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = THREE[WRAP[entry.wrap?.[0]] || WRAP.repeat];
      t.wrapT = THREE[WRAP[entry.wrap?.[1]] || WRAP.repeat];
      const near = entry.filter === "nearest";
      const mip = entry.mip !== false;
      t.magFilter = near ? THREE.NearestFilter : THREE.LinearFilter;
      t.minFilter = near ? (mip ? THREE.NearestMipmapNearestFilter : THREE.NearestFilter) : mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      t.generateMipmaps = mip;
      t.anisotropy = near ? 1 : 8;
      t.needsUpdate = true;
      rec.texture = t;
      rec.bytes = Math.round(img.width * img.height * 4 * (mip ? 4 / 3 : 1));
      onReady?.(id);
    } catch {
      rec.failed = true; // the material reports the missing image
      if (!gone && recs.get(id) === rec) onReady?.(id);
    }
  }
  const drop = (rec) => {
    rec.texture?.dispose();
    rec.texture?.image?.close?.();
  };

  return {
    get(model, id) {
      const entry = model?.textures?.[id];
      const media = entry?.media ? model.media?.[entry.media] : null;
      if (!(media?.bytes instanceof Uint8Array)) return null;
      const key = JSON.stringify([entry.media, media.hash || media.bytes.length, entry.color, entry.wrap, entry.filter, entry.mip]);
      let rec = recs.get(id);
      if (!rec || rec.key !== key) {
        if (rec) drop(rec);
        rec = { key, texture: null, bytes: 0 };
        recs.set(id, rec);
        load(id, rec, entry, media);
      }
      return rec.texture;
    },
    loading: (id) => !!recs.get(id) && !recs.get(id).texture && !recs.get(id).failed,
    sweep(model) {
      for (const [id, rec] of recs)
        if (!model?.textures?.[id]) {
          drop(rec);
          recs.delete(id);
        }
    },
    stats: () => ({ textures: recs.size, textureBytes: [...recs.values()].reduce((s, r) => s + r.bytes, 0), scaled: [...recs.values()].filter((r) => r.scaled).length }),
    dispose() {
      gone = true;
      for (const rec of recs.values()) drop(rec);
      recs.clear();
    },
  };
}
