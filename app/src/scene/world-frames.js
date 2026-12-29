// Pictures of 3D scene clips (docs/scene-studio.md ▸ 3D scenes): the part of the media store that turns a World document
// into frames. Loaded by scene/media.js with the first 3D scene of a film.
//
//   createWorldFrames({ getModel, onReady, preference }) → worlds
//     source(mediaId, time, clip) → picture        what the viewer draws now: the draft frame of that time, until it is
//                                                  there the last one of the clip, the poster or a labeled placeholder
//     frame(mediaId, time, { clip, width, height, samples, signal }) → Promise<canvas | null>   the exact final frame;
//                                                  null (and an entry in `problems`) when the scene cannot be drawn
//     load(mediaId) → Promise<{ model, facts }>    the scene of a media item (rejects with a readable error)
//     setPlaying(on) / problems (Map media id → message) / notes() / stats() / destroy()
//
// Drafts are at most 960 pixels wide. They are kept by content (scene bytes, view, time), so an undone change shows its
// old pictures at once: the ones around the playhead as bitmaps, all others compressed. While nothing plays, the frames of the
// clips on screen are drawn in the background, so the next playback only reads them. Both stores have a limit.
// One renderer serves every film and render of the app; it is released after a minute without work. It tries again by
// itself when the graphics card fails (world/render/steady.js). What still fails throws from `frame` when this scene was
// drawn before (its export can continue later) and shows the poster when it never was. Drafts get smaller first.
import { t } from "../i18n/index.js";
import { sourceTime } from "./evaluate.js";
import { unpackWorld, worldFacts, worldTime } from "./world-link.js";

const DRAFT_WIDTH = 960;
const DRAFT_SAMPLES = 4;
export const LIMITS = { bitmaps: 48, bytes: 96 * 1048576, ahead: 8, idle: 60000 };

// ------------------------------------------------------------------------------------------------ the shared renderer
let shared = null; // { p, users, timer, preference }
async function openRenderer(preference) {
  const { createSteady } = await import("../world/render/steady.js");
  return createSteady({ preference });
}
/** Runs `fn(offline)` on the app's one offline renderer. */
export async function withRenderer(preference, fn) {
  if (!shared || (shared.preference !== preference && !shared.users)) {
    shared?.release();
    const s = { preference, users: 0, timer: null, p: openRenderer(preference) };
    s.release = () => {
      clearTimeout(s.timer);
      if (shared === s) shared = null;
      s.p.then((r) => r.dispose()).catch(() => {});
    };
    s.p.catch(() => shared === s && (shared = null)); // the next request tries again
    shared = s;
  }
  const s = shared;
  s.users++;
  clearTimeout(s.timer);
  try {
    return await fn(await s.p);
  } finally {
    if (!--s.users) s.timer = setTimeout(s.release, LIMITS.idle);
  }
}

const canvasOf = (w, h) => (typeof OffscreenCanvas === "function" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h }));
/** A rendered frame as a canvas. */
export function frameCanvas({ data, width, height }) {
  const cv = canvasOf(width, height);
  cv.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
  return cv;
}

const contentIds = new WeakMap(); // bytes or live model → number
let contentSeq = 0;
export function contentId(md) {
  const o = md?.live || md?.bytes;
  if (!o) return 0;
  if (!contentIds.has(o)) contentIds.set(o, ++contentSeq);
  return contentIds.get(o);
}
const loaded = new WeakMap(); // bytes → Promise<{ model, facts }>

export function createWorldFrames({ getModel, onReady = () => {}, preference = () => "auto" }) {
  const bitmaps = new Map(); // key → ImageBitmap, most recently used last
  const blobs = new Map(); // key → Blob, oldest first
  const ready = new Map(); // content id → { model, facts } | { error }
  const wanted = new Map(); // clip id → { media, time, clip }   what the viewer asked for last
  const seen = new Map(); // clip id → key of the last frame it showed
  const posters = new Map(); // data URL → HTMLImageElement | "loading"
  const signs = new Map(); // text + size → canvas
  const problems = new Map();
  let bytes = 0;
  let playing = false;
  let busy = false;
  let dead = false;
  let failedAt = 0; // the renderer did not start: try again later, not with every frame
  let rendered = 0;
  let lean = 0; // drafts at 1, 1/2, 1/4 of their size after a failure
  let retry = 0;
  const drawn = new Set(); // media ids that had a final frame
  const notes = new Set();

  function load(id) {
    const md = getModel().media[id];
    if (md?.live) return Promise.resolve({ model: md.live, facts: worldFacts(md.live) });
    if (!md?.bytes) return Promise.reject(new Error(t("The 3D scene has no data.")));
    if (!loaded.has(md.bytes)) loaded.set(md.bytes, unpackWorld(md.bytes).then(({ model }) => ({ model, facts: worldFacts(model) })));
    return loaded.get(md.bytes);
  }

  /** The scene of an item when it is loaded, else null (and it is on its way). */
  function now(id) {
    const md = getModel().media[id];
    const cid = contentId(md);
    const got = ready.get(cid);
    if (got) return got === "loading" ? null : got;
    ready.set(cid, "loading");
    load(id).then((r) => ready.set(cid, r), (error) => (ready.set(cid, { error }), problems.set(id, error.message))).then(() => !dead && onReady());
    return null;
  }

  const viewOf = (clip) => clip?.view || { scene: null, camera: null, transparent: false };
  const timeOf = (sc, s) => (sc.facts.still ? sc.model.timeline?.start || 0 : worldTime(sc.model, s));
  const keyOf = (md, sc, s, clip) => {
    const v = viewOf(clip);
    return `${contentId(md)}|${v.scene || ""}|${v.camera || ""}|${v.transparent ? 1 : 0}|${md.w}x${md.h}|${Math.round(timeOf(sc, s) * 1000)}`;
  };

  const render = (sc, s, clip, o) =>
    withRenderer(preference(), async (r) => {
      rendered++;
      const px = await r.frame({ model: sc.model, t: timeOf(sc, s), ...viewOf(clip), ...o });
      r.notes().forEach((n) => notes.add(n));
      return px;
    });

  // ------------------------------------------------------------------ drafts
  function keepBitmap(key, bmp) {
    bitmaps.get(key)?.close?.();
    bitmaps.delete(key);
    bitmaps.set(key, bmp);
    while (bitmaps.size > LIMITS.bitmaps) {
      const [old, b] = bitmaps.entries().next().value;
      bitmaps.delete(old);
      b.close?.();
    }
  }
  function keepBlob(key, blob) {
    if (blobs.has(key)) return;
    blobs.set(key, blob);
    bytes += blob.size;
    while (bytes > LIMITS.bytes) {
      const [old, b] = blobs.entries().next().value;
      blobs.delete(old);
      bytes -= b.size;
    }
  }

  const requestOf = (media, time, clip) => {
    const md = getModel().media[media];
    const sc = md && now(media);
    return sc && !sc.error ? { md, sc, time, clip, key: keyOf(md, sc, time, clip) } : null;
  };

  /** The next draft worth drawing: what is on screen, then what comes next, then the rest of the clips on screen. */
  function next() {
    for (const w of wanted.values()) {
      const r = requestOf(w.media, w.time, w.clip);
      if (r && !bitmaps.has(r.key)) return r;
    }
    const fps = getModel().fps || 30;
    for (const w of wanted.values()) {
      const c = w.clip;
      if (!c?.dur || c.remap !== undefined) continue;
      const from = Math.round(((w.time - c.in) / c.speed) * fps);
      const count = Math.round(c.dur * fps);
      for (let i = 1; i <= (playing ? LIMITS.ahead : count); i++) {
        const f = playing ? from + i : (from + i) % count;
        if (f < 0 || f >= count) break;
        const r = requestOf(w.media, sourceTime(c, f / fps), c);
        if (!r || r.sc.facts.still) break;
        if (i <= LIMITS.ahead ? !bitmaps.has(r.key) : !blobs.has(r.key)) return i <= LIMITS.ahead ? r : bytes > LIMITS.bytes * 0.9 ? null : { ...r, store: true };
      }
    }
    return null;
  }

  async function pump() {
    if (busy || dead) return;
    busy = true;
    try {
      for (let r = next(); r && !dead; r = next()) {
        const onScreen = [...wanted.values()].some((w) => requestOf(w.media, w.time, w.clip)?.key === r.key);
        if (!onScreen && !playing) await new Promise((done) => setTimeout(done, document.hidden ? 1000 : 24)); // background work leaves room for the app
        if (blobs.has(r.key)) keepBitmap(r.key, await createImageBitmap(blobs.get(r.key)));
        else {
          const w = Math.round(Math.min(DRAFT_WIDTH, r.md.w || DRAFT_WIDTH) / 2 ** lean);
          const cv = frameCanvas(await render(r.sc, r.time, r.clip, { width: w, height: Math.max(1, Math.round((w * (r.md.h || 9)) / (r.md.w || 16))), samples: lean ? 1 : DRAFT_SAMPLES }));
          if (dead) return;
          if (!r.sc.facts.still && cv.convertToBlob) keepBlob(r.key, await cv.convertToBlob({ type: "image/webp", quality: 0.9 }));
          if (!r.store) keepBitmap(r.key, await createImageBitmap(cv));
        }
        if (onScreen) onReady();
      }
      failedAt = 0;
    } catch (err) {
      if (!dead && lean < 2 && err.code !== "no-gpu") {
        lean++;
        console.warn("3D scene clip, smaller drafts:", err.message);
        setTimeout(pump, 500);
      } else if (!dead) {
        failedAt = performance.now();
        for (const w of wanted.values()) problems.set(w.media, err.message);
        console.warn("3D scene clip:", err.message);
        onReady();
        clearTimeout(retry);
        if (err.code !== "no-gpu") retry = setTimeout(() => !dead && onReady(), 10500); // the viewer asks again
      }
    } finally {
      busy = false;
    }
  }

  function poster(id) {
    const url = getModel().links?.[id]?.poster;
    if (!url) return null;
    const got = posters.get(url);
    if (got) return got === "loading" ? null : got;
    posters.set(url, "loading");
    const img = new Image();
    img.onload = () => (posters.set(url, img), !dead && onReady());
    img.src = url;
    return null;
  }

  /** A picture that says what is wrong (or that the scene is on its way) without hiding the clip. */
  function sign(md, text, img) {
    const w = Math.min(DRAFT_WIDTH, md?.w || DRAFT_WIDTH);
    const h = Math.max(1, Math.round((w * (md?.h || 9)) / (md?.w || 16)));
    const key = `${text}|${w}x${h}|${img ? img.src.length : 0}`;
    if (signs.has(key)) return signs.get(key);
    const cv = canvasOf(w, h);
    const c = cv.getContext("2d");
    c.fillStyle = "#23232a";
    c.fillRect(0, 0, w, h);
    if (img) c.drawImage(img, 0, 0, w, h);
    else {
      c.strokeStyle = "#34343e";
      c.lineWidth = w / 60;
      for (let x = -h; x < w; x += w / 20) (c.beginPath(), c.moveTo(x, h), c.lineTo(x + h, 0), c.stroke());
    }
    const px = Math.max(12, Math.round(w / 34));
    c.font = `600 ${px}px system-ui, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const y = img ? h - px * 1.6 : h / 2;
    c.fillStyle = "rgba(0,0,0,0.65)";
    const tw = Math.min(w, c.measureText(text).width + px * 2);
    c.fillRect((w - tw) / 2, y - px, tw, px * 2);
    c.fillStyle = "#fff";
    c.fillText(text, w / 2, y, w - px * 2);
    signs.set(key, cv);
    if (signs.size > 24) signs.delete(signs.keys().next().value);
    return cv;
  }

  /** Playback runs between frames; drafts exist for whole frames of the film. */
  function onFrame(time, c) {
    if (!c?.dur || !c.speed || c.remap !== undefined) return time;
    const fps = getModel().fps || 30;
    return sourceTime(c, Math.floor(((time - c.in) / c.speed) * fps + 0.01) / fps);
  }

  function source(media, at, clip) {
    const md = getModel().media[media];
    if (!md) return null;
    const time = onFrame(at, clip);
    const sc = now(media);
    const id = clip?.id || media;
    if (sc?.error) return sign(md, t("This 3D scene cannot be read"), poster(media));
    if (!sc) return poster(media) || sign(md, t("Loading the 3D scene…"), null);
    const key = keyOf(md, sc, time, clip);
    wanted.set(id, { media, time, clip, at: performance.now() });
    const hit = bitmaps.get(key);
    if (hit) {
      bitmaps.delete(key);
      bitmaps.set(key, hit);
      seen.set(id, key);
      problems.delete(media);
    }
    if (!failedAt || performance.now() - failedAt > 10000) queueMicrotask(pump);
    if (hit) return hit;
    const last = bitmaps.get(seen.get(id));
    if (last && !failedAt) return last;
    if (failedAt) return sign(md, t("This 3D scene cannot be drawn on this device"), poster(media));
    return poster(media) || sign(md, t("Loading the 3D scene…"), null);
  }

  return {
    source,
    load,
    problems,
    async frame(media, time, { clip = null, width, height, samples = 8, signal = null } = {}) {
      const md = getModel().media[media];
      try {
        const sc = await load(media);
        const px = await render(sc, time, clip, { width, height, samples, signal });
        problems.delete(media);
        drawn.add(media);
        return frameCanvas(px);
      } catch (err) {
        if (err.name === "AbortError" || md?.live || drawn.has(media)) throw err;
        problems.set(media, err.message);
        const url = getModel().links?.[media]?.poster;
        const img = url && (await new Promise((done) => {
          const i = new Image();
          i.onload = () => done(i);
          i.onerror = () => done(null);
          i.src = url;
        }));
        if (!img) return null;
        const cv = canvasOf(width, height);
        cv.getContext("2d").drawImage(img, 0, 0, width, height);
        return cv;
      }
    },
    setPlaying(on) {
      playing = on;
    },
    /** Drops what belongs to clips that are gone or off screen for a while. */
    prune(live) {
      for (const [id, w] of wanted) if (!live.has(id) || performance.now() - w.at > 5000) wanted.delete(id);
      for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);
    },
    /** What the renderer had to do differently, for the person who gets the result (English, for t()). */
    notes: () => [...notes],
    stats: () => ({ bitmaps: bitmaps.size, stored: blobs.size, bytes, rendered }),
    destroy() {
      dead = true;
      clearTimeout(retry);
      for (const b of bitmaps.values()) b.close?.();
      bitmaps.clear();
      blobs.clear();
      wanted.clear();
    },
  };
}
