// Editing a texture of a material in the Pixel Studio: it opens as a document of its own, and File ▸ Save there writes
// the image back into the scene (one undo step in the scene). The hook is `doc.assetLink.save` of ui/code/asset-edit.js.
//
//   editTexture(ws, textureId)
import { t } from "../../i18n/index.js";
import { sha256 } from "../../engine/world/mesh-body.js";

const FORMAT = { "image/jpeg": "jpeg", "image/webp": "webp" };

export async function editTexture(ws, id) {
  const { app } = ws;
  const tex = ws.model().textures[id];
  const media = ws.model().media[tex?.media];
  if (!(media?.bytes instanceof Uint8Array)) return app.toast(t("The image is missing or cannot be read."), "warning", 4000);
  const open = app.docs.find((d) => d.assetLink?.world === ws && d.assetLink.texture === id);
  if (open) {
    app.activateDoc(open);
    return app.setStudio("pixel");
  }
  const scene = app.doc;
  const name = tex.name || t("Texture");
  try {
    const io = await import("../../core/io.js");
    const format = FORMAT[media.mime] || "png";
    const doc = await io.openImageAsDocument(app, { name: `${name}.${format}`, bytes: media.bytes });
    doc.assetLink = { world: ws, texture: id, sourceDoc: scene, path: name, save: (a, d, o) => d.saving(() => saveTexture(a, d, { ws, scene, id, name, format }, o)) };
    app.emit("docs");
    app.emit("docchange", {});
    app.toast(t("Editing the texture “{name}” of your scene. File ▸ Save writes it back.", { name }), "primary", 7000, { label: t("Save back"), run: () => doc.assetLink.save(app, doc, { back: true }) });
  } catch (err) {
    app.toast(err?.message || t("The image is missing or cannot be read."), "danger", 6000);
  }
}

async function saveTexture(app, doc, { ws, scene, id, name, format }, { back = false } = {}) {
  const tex = app.docs.includes(scene) && ws.model().textures[id];
  if (!tex) {
    app.toast(t("The scene of this texture is no longer open, or the texture was removed. Use File ▸ Save As to keep your changes."), "warning", 7000);
    return false;
  }
  if (app.doc !== doc) app.activateDoc(doc); // the exporter renders the active document
  try {
    const io = await import("../../core/io.js");
    const page = doc.pages[0];
    const { bytes, width, height } = await io.exportRaster(app, { page, format, scale: 1 });
    const hash = `sha256-${await sha256(bytes)}`;
    const m = ws.model();
    const known = Object.values(m.media).find((x) => x.hash === hash)?.id;
    const media = known || `md${hash.slice(7, 19)}`;
    const old = tex.media;
    const unused = old !== media && ![...Object.values(m.textures), ...Object.values(m.envs)].some((x) => x.id !== id && x.media === old);
    const ops = [
      ...(known ? [] : [{ op: "media.create", id: media, fields: { mime: `image/${format}`, name: `${name}.${format === "jpeg" ? "jpg" : format}`, size: bytes.length, hash, w: Math.round(width || page.w), h: Math.round(height || page.h), bytes } }]),
      { op: "texture.update", id, set: { media } },
      ...(unused ? [{ op: "media.delete", ids: [old] }] : []),
    ];
    if (old !== media && !ws.apply({ op: "batch", ops }, t("Edit texture"))) return false;
    doc.written();
    app.emit("saved");
    app.emit("docchange", {});
    const go = () => (app.activateDoc(scene), app.setStudio("world"));
    if (back) go();
    app.toast(t("Updated the texture “{name}” in the scene.", { name }), "success", 3500, back ? undefined : { label: t("Back to the scene"), run: go });
    return true;
  } catch (err) {
    app.toast(err?.message || t("The texture could not be saved."), "danger", 6000);
    return false;
  }
}
