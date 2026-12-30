// Small pictures of recent files for the welcome window (docs/welcome-window.md ▸ Pictures of recent files). Drawn on this
// device from the open document, at most 20 KB each, kept in the browser or app profile, encrypted with the app lock.
// Websites and sounds have none: the window shows their sign instead.
//   pictureSoon(app, doc, id)    when the document has settled; does nothing when it is closed before
//   drawRecent(app, doc)         → canvas | null
import { setRecentPicture } from "./storage.js";

const W = 384;
const H = 240;
const MAX_BYTES = 20 * 1024;
const waiting = new Map(); // id → timer: several saves in a row make one picture

export function pictureSoon(app, doc, id, wait = 1500) {
  clearTimeout(waiting.get(id));
  waiting.set(id, setTimeout(async () => {
    waiting.delete(id);
    if (!app.docs.includes(doc) || app.prefs.recentPictures === false || app.prefs.showRecent === false) return;
    try {
      const picture = await drawRecent(app, doc);
      const bytes = picture && (await encode(picture));
      if (!bytes) return;
      await setRecentPicture(id, bytes);
      app.emit("recentpicture", id);
    } catch (err) {
      app.log?.info("storage", /* i18n-ignore: log */ "No small picture for a recent file", err);
    }
  }, wait));
}

/** A page is shown from its top; something wide fills the picture. */
function fit(source, w, h) {
  const c = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.fillStyle = "#fff";
  x.fillRect(0, 0, W, H);
  const k = Math.max(W / w, H / h);
  x.drawImage(source, (W - w * k) / 2, h * k > H * 1.6 ? 0 : (H - h * k) / 2, w * k, h * k);
  return c;
}
async function fromBytes(bytes, mime = "image/png") {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const c = fit(bmp, bmp.width, bmp.height);
  bmp.close();
  return c;
}

export async function drawRecent(app, doc) {
  const kind = doc.office?.kind;
  if (kind === "scene") {
    const [{ createCompositor }, { duration }] = await Promise.all([import("../scene/render.js"), import("../scene/model.js")]);
    const live = app.doc === doc && document.querySelector(".of-scene-view__canvas");
    if (live?.width > 100) return fit(live, live.width, live.height);
    const m = doc.office.model;
    const k = W / m.width;
    const c = Object.assign(document.createElement("canvas"), { width: W, height: Math.round(m.height * k) });
    createCompositor({ provider: { source: () => null } }).render(c.getContext("2d"), m, duration(m) * 0.4, { scale: k, frame: 60 });
    return fit(c, c.width, c.height);
  }
  if (kind === "proto") {
    const m = doc.office.model;
    const first = Object.values(m.nodes || {}).find((n) => n.parent == null);
    if (!first) return null;
    const { renderImage } = await import("../proto/ai-runtime.js");
    const out = await renderImage({ model: () => m }, first.id, { maxSize: 700 });
    const data = out.find((x) => x.type === "image")?.data;
    return data ? fromBytes(Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))) : null;
  }
  if (kind === "world" || kind === "sound" || doc.web) return null;
  if (kind) {
    const { officePreview } = await import("../office/preview.js");
    const r = await officePreview(doc, { maxPx: 700 });
    return r?.bytes ? fromBytes(r.bytes) : null;
  }
  if (app.doc !== doc) return null; // the drawing engine works on the document that is shown
  const page = doc.pages[0];
  const { exportRaster } = await import("./io.js");
  const { canvas } = await exportRaster(app, { page, scale: Math.min(1, 700 / Math.max(page.w, page.h)), encode: false });
  return fit(canvas, canvas.width, canvas.height);
}

async function encode(canvas) {
  for (const type of ["image/webp", "image/jpeg"]) // Safari writes no WebP
    for (const q of [0.8, 0.65, 0.5, 0.35]) {
      const blob = await new Promise((ok) => canvas.toBlob(ok, type, q));
      if (blob?.type === type && blob.size <= MAX_BYTES) return new Uint8Array(await blob.arrayBuffer());
    }
  return null;
}
