// World scenes as clips of the Scene Studio, the part without a renderer (docs/scene-studio.md ▸ 3D scenes): packing a
// scene into a media item, reading it back, its facts, and the operations that place, update and unlink it. Pure apart
// from core/ofini.js; used by both studios, the assistant (vibe/tools/suite.js) and the command line.
//
//   A media item of kind "world" holds a whole World document (.ofini bytes); model.links[<media id>] remembers the
//   original (core/links.js). A clip of type "world" shows it: `in`, `speed` and `remap` work as for a video, and
//   view: { scene, camera, transparent } picks what is seen (null: the first scene, its own camera with its cuts).
//
//   packWorld(model, { id, name }) → Promise<bytes>          unpackWorld(bytes) → Promise<{ model, id, name }>
//   worldVersion(model) → Promise<string>                    equal content, equal version
//   worldFacts(model, scene?) → { w, h, fps, duration, loop, still, cameras: [{ id, name }], scenes, transparent }
//   renderPlan(model, { width, height, fps, from, to, samples, transparent, camera, scene, time }) → the same, complete
//                                                            and within limits, plus frames and view
//   worldTime(model, s) → time on the World timeline of source second s (loops go round, others hold their end)
//   addWorld(scene, item, { start, track, view, dur }) → { model, media, clip }      one step: media, link, clip
//   sendWorld(scene, item, { original, view, from, dur, start, again }) → { model, media, clip, updated }   "Send to Scene":
//                                                            a film that shows this scene already gets its new version
//   replaceWorld(scene, mediaId, item) → model                Update: every clip keeps its place, length and look
//   item = { bytes, name, version, facts, link: { doc, path, poster } }
import { Doc } from "../core/doc.js";
import { OfficeProject } from "../core/office.js";
import { saveOfini, loadOfini, OFINI_MIME } from "../core/ofini.js";
import { isOriginal, versionOf, withLink } from "../core/links.js";
import { loadModel, storeModel } from "../engine/world/format.js";
import { isAnimated } from "../engine/world/evaluate.js";
import * as M from "./model.js";

export async function packWorld(model, { id = null, name = "" } = {}) {
  const doc = new Doc({ name: name || model.meta?.title || "Scene", studio: "world", width: 1920, height: 1080, pages: 1 });
  if (id) doc.id = id;
  doc.office = new OfficeProject(storeModel(model), "world");
  return saveOfini(doc);
}

export async function unpackWorld(bytes) {
  const doc = await loadOfini(bytes);
  if (doc.office?.kind !== "world") throw new Error("This file holds no 3D scene.");
  const res = loadModel(doc.office.model);
  if (res.errors?.length && !Object.keys(res.model?.scenes || {}).length) throw new Error("The 3D scene cannot be read.");
  return { model: res.model, id: doc.id, name: doc.name };
}

/** Equal scenes have equal versions, whoever saved them and when. */
export async function worldVersion(model) {
  const { created: _c, app: _a, ...meta } = model.meta || {};
  return versionOf(new OfficeProject(storeModel({ ...model, meta }), "world").manifest());
}

const sceneOf = (model, id) => (id && model.scenes?.[id] ? id : Object.keys(model.scenes || {})[0]);

export function worldFacts(model, scene = null) {
  const sid = sceneOf(model, scene);
  const render = model.renders?.[model.scenes?.[sid]?.render];
  const tl = model.timeline || {};
  const start = Number.isFinite(tl.start) ? tl.start : 0;
  const [w, h] = Array.isArray(render?.size) ? render.size : [1920, 1080];
  return {
    w,
    h,
    fps: tl.fps || 30,
    duration: Math.max(1 / (tl.fps || 30), (Number.isFinite(tl.end) ? tl.end : 4) - start),
    loop: tl.loop !== false,
    still: !isAnimated(model),
    scene: sid,
    scenes: Object.values(model.scenes || {}).map((s) => ({ id: s.id, name: s.name || s.id })),
    camera: model.scenes?.[sid]?.camera || null,
    cameras: Object.values(model.nodes || {}).filter((n) => n.type === "camera" && n.scene === sid).map((n) => ({ id: n.id, name: n.name || n.id })),
    transparent: render?.transparent === true,
    samples: Number.isInteger(render?.samples) ? render.samples : 4,
  };
}

const GOOD = 16;
const clean = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Number.isFinite(+v) && v !== null && v !== "" ? +v : d));

/** Sizes, times and look of a render, complete and within limits (pure). */
export function renderPlan(model, o = {}) {
  const f = worldFacts(model, o.scene);
  const { start = 0 } = model.timeline || {};
  const end = start + f.duration;
  const fps = clean(o.fps, 1, 120, f.fps);
  let from = clean(o.from, start, end, start);
  let to = clean(o.to, start, end, end);
  if (to < from) [from, to] = [to, from];
  if (o.camera && !f.cameras.some((c) => c.id === o.camera)) throw new Error(`There is no camera “${o.camera}”. Cameras: ${f.cameras.map((c) => `${c.id} (${c.name})`).join(", ") || "none"}.`);
  return {
    width: Math.round(clean(o.width, 16, 8192, f.w)),
    height: Math.round(clean(o.height, 16, 8192, f.h)),
    fps,
    from,
    to: Math.max(to, from + 1 / fps),
    frames: Math.max(1, Math.round((to - from) * fps)),
    samples: Math.round(clean(o.samples, 1, 256, GOOD)),
    transparent: o.transparent ?? f.transparent,
    view: { scene: f.scene, camera: o.camera || null, transparent: o.transparent ?? f.transparent },
    time: clean(o.time, start, end, start),
  };
}

export function worldTime(model, s) {
  const { start = 0, end = 4, loop = true } = model.timeline || {};
  const dur = Math.max(1e-3, end - start);
  const at = Math.max(0, Number.isFinite(s) ? s : 0);
  if (!loop) return start + Math.min(at, dur);
  const turn = at % dur;
  return start + (dur - turn < 1e-5 ? 0 : turn); // the end frame of a loop is its start
}

/** Everything a film needs to know about a World scene, ready for addWorld and replaceWorld. */
export async function worldItem(model, { id = null, path = null, name = "", poster = null, linked = true } = {}) {
  const title = name || model.meta?.title || "Scene";
  const [bytes, version] = await Promise.all([packWorld(model, { id, name: title }), worldVersion(model)]);
  return { bytes, name: title, version, facts: worldFacts(model), link: { kind: "world", name: title, version, poster: poster || undefined, ...(linked ? { doc: id || undefined, path: path || undefined } : {}) } };
}

/** Puts a World scene on the timeline of a sequence, filling its frame. */
export function addWorld(m, item, { start = null, track = null, view = {}, dur = null, reuse = null } = {}) {
  const at = start === null ? M.duration(m) : M.snapT(m, start);
  let next = m;
  let media = reuse && m.media[reuse]?.kind === "world" ? reuse : null;
  if (!media) {
    const r = M.addMedia(m, { kind: "world", mime: OFINI_MIME, name: item.name, duration: item.facts.duration, w: m.width, h: m.height, hasAudio: false, bytes: item.bytes });
    next = withLink(r.model, r.id, item.link);
    media = r.id;
  }
  const length = dur ?? (item.facts.still ? 5 : item.facts.duration);
  const c = M.addClip(next, { type: "world", media, name: item.name, start: at, dur: length, track: track || undefined, view: { camera: null, scene: null, transparent: item.facts.transparent, ...view } });
  return { model: c.model, media, clip: c.id };
}

/**
 * What *Send to Scene* does to a film. `original`: { id, path, office } of the World document when the clip is linked;
 * `from`: seconds into the scene; `start`: where on the timeline (null: the end); `again`: a second clip on purpose;
 * `freeze`: one moment (`from`) held for the length of the clip.
 */
export function sendWorld(m, item, { original = null, view = {}, from = 0, dur = null, start = null, again = false, freeze = false } = {}) {
  const known = original && Object.values(m.media).find((x) => x.kind === "world" && isOriginal(m.links?.[x.id], original));
  const used = known && Object.values(m.clips).find((c) => c.media === known.id);
  const fresh = known && m.links[known.id].version !== item.version ? replaceWorld(m, known.id, item) : m;
  if (used && !again && !freeze) return { model: fresh, media: known.id, clip: used.id, updated: true };
  const res = addWorld(fresh, item, { start, view, dur, reuse: known?.id || null });
  const { [res.clip]: c } = res.model.clips;
  if (freeze) return { ...res, model: M.updateClip(res.model, c.id, { remap: from }), updated: false };
  return { ...res, model: from > 0 ? { ...res.model, clips: { ...res.model.clips, [c.id]: { ...c, in: from } } } : res.model, updated: false };
}

/** A newer version of a scene for every clip that shows it. */
export function replaceWorld(model, mediaId, item) {
  const old = model.media[mediaId];
  if (old?.kind !== "world") throw new Error(`There is no 3D scene “${mediaId}” in this film.`);
  const media = { ...model.media, [mediaId]: { ...old, name: item.name, duration: item.facts.duration, bytes: item.bytes } };
  return withLink({ ...model, media }, mediaId, { ...item.link, poster: item.link.poster || model.links?.[mediaId]?.poster });
}
