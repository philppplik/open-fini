// A World scene as footage for Scene Studio: renders the animation (or one moment) through the camera, encodes it on
// the device and opens a new Scene with the clip on its timeline. The clip is a copy: a later change of the World scene
// needs a new rendering (a linked clip is task T17 of docs/concepts/world-studio.md).
//
//   toScene(app, ws, { still, start, end, width, fps, camera, signal }) → Promise<{ name, seconds, width, height, frames }>
import { t } from "../i18n/index.js";
import { commitOffice } from "../core/office.js";
import { evaluateAt } from "../engine/world/evaluate.js";

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
export const MAX_SECONDS = 60;

export async function toScene(app, ws, { still = false, start, end, width = 1280, fps, camera, signal } = {}) {
  const model = ws.project.model;
  const sid = ws.scene;
  const sc = model.scenes[sid];
  const tl = model.timeline;
  if (!camera && !model.nodes[sc.camera]) throw new Error(t("The scene has no camera. Add one, then try again."));
  const size = model.renders[sc.render]?.size || [1920, 1080];
  const w = even(Math.min(width, 3840));
  const h = even((w * size[1]) / size[0]);
  const from = start ?? tl.start;
  const to = end ?? tl.end;
  const rate = fps || tl.fps;
  if (!still && !(to > from)) throw new Error(t("The end must be later than the start."));
  if (!still && to - from > MAX_SECONDS) throw new Error(t("At most {n} seconds in one go. Choose a shorter range.", { n: MAX_SECONDS }));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const frame = async (at) => {
    const m = evaluateAt(model, at);
    const img = await ws.picture({ model: m, scene: sid, camera: camera || m.scenes[sid].camera, width: w, height: h, samples: 4 });
    if (!img) throw new Error(t("Rendering needs a graphics card that the browser can use."));
    ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), w, h), 0, 0);
    return canvas;
  };
  const name = ws.doc.name || t("Scene");
  const [{ exportScene, exportSupport }, { newScene }, S, { probeMedia }] = await Promise.all([import("../scene/export.js"), import("../scene/host.js"), import("../scene/model.js"), import("../scene/media.js")]);
  let file;
  try {
    if (still) {
      const cv = await frame(from);
      const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
      file = { name: `${name}.png`, mime: "image/png", bytes: new Uint8Array(await blob.arrayBuffer()) };
    } else {
      const can = await exportSupport();
      const format = can.mp4 ? "mp4" : can.webm ? "webm" : null;
      if (!format) throw new Error(can.reason);
      const r = await exportScene({}, { width: w, height: h, fps: rate, clips: {}, media: {} }, {
        format,
        length: to - from,
        quality: 0.9,
        audio: false,
        signal,
        renderer: { render: (_m, at) => frame(from + at) },
        onProgress: (p) => app.status(t("Rendering for Scene Studio: {n} %", { n: Math.round(p * 100) })),
      });
      file = { name: `${name}.${r.ext}`, mime: r.mime, bytes: r.bytes };
    }
  } finally {
    app.status("");
  }
  const item = await probeMedia(file.bytes, file.name, file.mime);
  const scene = S.addMedia(S.emptyScene({ title: name, width: size[0], height: size[1], fps: still ? 30 : rate }), { ...item, hasAudio: false });
  const doc = newScene(app, { title: name });
  commitOffice(doc, "Import Media", S.placeMedia(scene.model, scene.id, { start: 0 }).model);
  doc.history.clear();
  return { name: doc.name, seconds: still ? 5 : to - from, width: w, height: h, frames: still ? 1 : Math.round((to - from) * rate) };
}
