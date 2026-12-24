// Renders that leave the World Studio (docs/world-studio.md ▸ Render and send, concept task T17): pictures, videos, the
// 3D scene as a linked clip of a film, and pictures as Pixel documents. No dialogs here (world/render-dialog.js), so the
// assistant and scripts use the same functions as the buttons.
//
//   RENDER_PRESETS / QUALITY                     sizes and samples the dialog offers
//   renderVideo(model, o) → { bytes, mime, ext, notes, … }     o: { format: "mp4"|"webm"|"gif"|"frames", width, height,
//                                                fps, from, to, samples, quality, transparent, camera, scene, preference,
//                                                signal, onProgress, job (scene/export.js: continue after a failure) }   every frame exactly at its time
//   renderStill(model, o) → { bytes, mime, ext, canvas, layers }        o.time; o.passes: also depth, normal, objects
//   sendToScene(app, { doc, model, film, view, linked, camera, … }) → { film, media, clip, created, updated }
//   films(app) → open film documents, the one used last first
//   stillToPixel(app, model, o) → doc            layers: the picture and, on request, its passes (hidden)
//
// A video is a film with one 3D scene clip, exported by the Scene Studio (scene/export.js), so both studios write the
// same frames with the same encoders. The model is an immutable snapshot: editing goes on during a render.
import { t } from "../i18n/index.js";
import { Doc, createCanvas, ctx2d } from "../core/doc.js";
import { createNode } from "../core/nodes.js";
import { commitOffice } from "../core/office.js";
import { downloadName } from "../core/util.js";
import * as M from "../scene/model.js";
import { exportScene } from "../scene/export.js";
import { createMediaStore } from "../scene/media.js";
import { frameCanvas, withRenderer } from "../scene/world-frames.js";
import { renderPlan, sendWorld, worldFacts, worldItem } from "../scene/world-link.js";

export { renderPlan };
const N_ = (s) => s;
export const RENDER_PRESETS = [
  { id: "scene", label: N_("As set in the scene") },
  { id: "hd", label: N_("Wide 16:9, Full HD"), width: 1920, height: 1080 },
  { id: "4k", label: N_("Wide 16:9, 4K"), width: 3840, height: 2160 },
  { id: "square", label: N_("Square 1:1, product"), width: 1080, height: 1080 },
  { id: "story", label: N_("Tall 9:16, story"), width: 1080, height: 1920 },
];
export const QUALITY = [
  { id: "draft", label: N_("Draft"), samples: 4 },
  { id: "good", label: N_("Good"), samples: 16 },
  { id: "best", label: N_("Best"), samples: 64 },
];
/** The film with one clip a video is exported from (pure). */
export function renderFilm(model, plan) {
  const { start = 0 } = model.timeline || {};
  const base = M.emptyScene({ width: plan.width, height: plan.height, fps: plan.fps });
  const film = { ...base, media: { w: { id: "w", kind: "world", mime: "", name: "", duration: plan.to - start, w: plan.width, h: plan.height, hasAudio: false, live: model } } };
  return M.addClip(film, { type: "world", media: "w", start: 0, dur: plan.frames / plan.fps, in: plan.from - start, view: plan.view }).model;
}

export async function renderVideo(model, o = {}) {
  const plan = renderPlan(model, o);
  const asked = JSON.stringify(plan);
  const job = o.job || {};
  const film = job.world === model && job.plan === asked ? job.model : renderFilm(model, plan); // the same film goes on where it stopped
  const store = createMediaStore(() => film, undefined, { preference: () => o.preference || "auto" });
  try {
    const res = await exportScene(store, film, { format: o.format || "mp4", samples: plan.samples, quality: o.quality ?? 0.8, transparent: plan.transparent, audio: false, job, signal: o.signal, onProgress: o.onProgress, fps: o.format === "gif" ? Math.min(plan.fps, 25) : plan.fps });
    if (plan.transparent && ["mp4", "webm", "gif"].includes(o.format || "mp4")) res.notes.push(N_("Videos and GIFs have no transparency; the empty parts are black. Choose PNG images, or send the scene to a film."));
    return { ...res, frames: plan.frames, width: res.width || plan.width, height: res.height || plan.height, fps: plan.fps };
  } finally {
    Object.assign(job, { world: model, plan: asked });
    store.destroy();
  }
}

const pngOf = async (cv) => new Uint8Array(await (cv.convertToBlob ? await cv.convertToBlob({ type: "image/png" }) : await new Promise((r) => cv.toBlob(r, "image/png"))).arrayBuffer());

/** The passes of a capture as pictures: nearer is lighter in the depth picture. */
function passPictures(p) {
  const n = p.width * p.height;
  const pic = (fn) => {
    const data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) data.set(fn(i), i * 4);
    return frameCanvas({ data, width: p.width, height: p.height });
  };
  let near = Infinity;
  let far = 0;
  for (const d of p.depth) if (Number.isFinite(d)) (d < near && (near = d), d > far && (far = d));
  const span = Math.max(1e-6, far - near);
  return [
    { name: t("Depth"), canvas: pic((i) => (Number.isFinite(p.depth[i]) ? [...Array(3).fill(255 * (1 - (p.depth[i] - near) / span)), 255] : [0, 0, 0, 255])) },
    { name: t("Normals"), canvas: pic((i) => [p.normal[i * 4], p.normal[i * 4 + 1], p.normal[i * 4 + 2], p.normal[i * 4 + 3] ? 255 : 0]) },
    { name: t("Objects"), canvas: pic((i) => {
      const id = (p.id[i * 4] << 16) | (p.id[i * 4 + 1] << 8) | p.id[i * 4 + 2]; // encodeId (world/render/pick.js)
      return id ? [(id * 97) % 206 + 50, (id * 57) % 206 + 50, (id * 151) % 206 + 50, 255] : [0, 0, 0, 0]; // a flat color each, easy to select
    }) },
  ];
}

export async function renderStill(model, o = {}) {
  const plan = renderPlan(model, { ...o, samples: o.samples || 64 });
  const base = { model, t: plan.time, ...plan.view, width: plan.width, height: plan.height, samples: plan.samples, signal: o.signal };
  return withRenderer(o.preference || "auto", async (r) => {
    const canvas = frameCanvas(await r.frame(base));
    const layers = o.passes ? passPictures(await r.passes({ ...base, samples: 1, passes: ["depth", "normal", "id"] })) : [];
    return { canvas, layers, width: plan.width, height: plan.height, bytes: o.encode === false ? null : await pngOf(canvas), mime: "image/png", ext: "png", notes: r.notes() };
  });
}

export async function stillToPixel(app, model, o = {}) {
  const { canvas, layers, width, height } = await renderStill(model, { ...o, encode: false });
  const doc = new Doc({ name: o.name || t("Render"), width, height, dpi: 72, studio: "pixel", bg: null });
  const add = (name, cv, props = {}) => {
    const node = createNode("pixel", { name, w: width, h: height, ...props });
    const px = createCanvas(width, height);
    ctx2d(px).drawImage(cv, 0, 0);
    doc.pixels.set(node.id, px);
    doc.pages[0].root.children.push(node);
  };
  for (const l of layers) add(l.name, l.canvas, { visible: false });
  add(t("Picture"), canvas);
  doc.relink();
  doc.history.clear();
  doc.saved = false;
  app.setStudio("pixel");
  app.openDoc(doc);
  requestAnimationFrame(() => app.cv?.fitPage());
  return doc;
}

// ------------------------------------------------------------------------------------------------ into a film
const lastFilm = new WeakMap(); // app → film document used last
export function films(app) {
  const open = app.docs.filter((d) => d.office?.kind === "scene");
  const last = lastFilm.get(app);
  return open.includes(last) ? [last, ...open.filter((d) => d !== last)] : open.reverse();
}

async function posterOf(model, view, time, preference) {
  try {
    const f = worldFacts(model, view.scene);
    const width = 480;
    const canvas = await withRenderer(preference, async (r) => frameCanvas(await r.frame({ model, t: time, ...view, width, height: Math.max(1, Math.round((width * f.h) / f.w)), samples: 8 })));
    const blob = await canvas.convertToBlob({ type: view.transparent ? "image/webp" : "image/jpeg", quality: 0.8 });
    return await new Promise((done, fail) => {
      const r = new FileReader();
      r.onload = () => done(r.result);
      r.onerror = fail;
      r.readAsDataURL(blob);
    });
  } catch {
    return null; // a device without a renderer can still send the scene
  }
}

/**
 * Puts a World document into a film as a linked clip. `film`: a film document, "new", or nothing (the film used last,
 * else a new one). A film that shows this scene already gets its new version instead of a second clip, unless
 * `again` asks for one. `view`: { scene, camera, transparent }; `from` / `to` / `start`: seconds.
 * `still`: the moment `from`, held for five seconds.
 */
export async function sendToScene(app, { doc = app.doc, model = doc.office.model, film = null, view = {}, from = null, to = null, start = null, linked = true, again = false, still = false, time = null, show = true } = {}) {
  const preference = app.prefs?.worldRenderer || "auto";
  const plan = renderPlan(model, { from, to, camera: view.camera, scene: view.scene, transparent: view.transparent });
  const poster = await posterOf(model, plan.view, time ?? plan.from, preference);
  const item = await worldItem(model, { id: doc.id, path: doc.path || null, name: doc.name, poster, linked });
  const facts = item.facts;
  let target = film === "new" ? null : film || films(app)[0] || null;
  const o = { original: linked ? doc : null, view: plan.view, from: plan.from - (model.timeline?.start || 0), dur: still ? 5 : facts.still && from === null && to === null ? null : plan.to - plan.from, freeze: still, again: again || start !== null };
  let res;
  const created = !target;
  if (created) {
    res = sendWorld(M.emptyScene({ width: facts.w, height: facts.h, fps: facts.fps, title: doc.name }), item, { ...o, start: 0 });
    const { newScene } = await import("../scene/host.js");
    target = newScene(app, { title: t("{name}, film", { name: doc.name }), model: res.model });
  } else {
    const prj = target.office;
    if (prj.model?._raw || prj.model?.version !== M.SCENE_VERSION) prj.model = M.normalizeScene(prj.model || {});
    const v = prj.view.scene;
    res = sendWorld(prj.model, item, { ...o, start: start ?? (v?.seq && v.seq !== "main" ? null : v?.t ?? null) });
    // an update leaves the look of the clip alone, apart from what was asked for now
    const asked = { ...(view.camera ? { camera: view.camera } : {}), ...(typeof view.transparent === "boolean" ? { transparent: view.transparent } : {}) };
    if (res.updated && Object.keys(asked).length) res.model = M.updateClip(res.model, res.clip, { view: { ...res.model.clips[res.clip].view, ...asked } });
    if (res.model !== prj.model) commitOffice(target, res.updated ? t("Update 3D Scene") : t("Add 3D Scene"), res.model);
  }
  lastFilm.set(app, target);
  if (show) {
    app.activateDoc(target);
    app.setStudio("scene");
    for (let i = 0; i < 40 && app.sceneUI?.doc !== target; i++) await new Promise((r) => setTimeout(r, 50));
    if (app.sceneUI?.doc === target) (app.sceneUI.openSequence?.("main"), app.sceneUI.select([res.clip]));
  }
  return { film: target, media: res.media, clip: res.clip, created, updated: res.updated };
}

export const renderName = (doc, ext) => downloadName(doc.name || t("Scene"), ext);
