// Scene Studio frame-accurate rendering: the frame at time t with every video source seeked exactly (the viewer
// draws what its playing elements show; the exporter, thumbnails of the sequence and the assistant's tools need the
// exact frame). Shared by scene/export.js, scene/analysis.js and vibe/tools/scene.js.
//
//   renderExact(store, model, t, { seq, scale, ... }) → Promise<canvas>
//   createExactRenderer(store, { fast }) → { render(model, t, opts) → Promise<canvas>, canvas }   reuses one canvas
//     `samples` in opts: quality of 3D scene clips (default 8), `signal` stops one of their frames
//     (export loop); `fast`: sources are decoded sequentially with WebCodecs where possible (store.frameAt)
// Invariant: sources are captured as bitmaps per clip before drawing, so two clips of the same media item at
// different times (picture in picture, a dissolve into the same file) each get their own frame.
import { frameState, layerAt } from "./evaluate.js";
import { valuedModel } from "./controls.js";
import { sequence, MAX_NESTING } from "./model.js";
import { isTrack } from "./keyframes.js";
import { createCompositor, makeCanvas } from "./render.js";
import { repeatCopy, picTime } from "./draw.js";

// A clip at a source time: a composition used twice at different times shows the same clip at two times.
const keyOf = (clipId, time) => `${clipId}@${Math.round((time ?? 0) * 1e5)}`;

/** Pixels a 3D scene clip needs at `scale`: its size on screen at its largest, so an enlarged clip stays sharp. */
export function worldSize(md, c, scale) {
  const most = (v) => (isTrack(v) ? Math.max(...v.kf.map((k) => Math.abs(k.v))) : Math.abs(v ?? 1));
  const k = Math.max(0.05, Math.min(4, Math.max(most(c.sx), most(c.sy)))) * scale;
  const fit = Math.min(k, 8192 / Math.max(md.w, md.h, 1));
  return { width: Math.max(2, Math.round(md.w * fit)), height: Math.max(2, Math.round(md.h * fit)) };
}

// Collects every media layer of the frame (through nested compositions) as { key → { media, time } }.
function wanted(model, t, seq, out = new Map(), depth = 0) {
  const state = frameState(model, t, { seq });
  const layers = state.mattes ? [...state.layers, ...Object.values(state.mattes).filter((l) => l !== true)] : state.layers;
  for (const first of layers) {
    const list = [first];
    // the copies of a repeater may show other moments of the source
    if (first.clip.rep && first.time !== undefined) for (let i = 1; i < first.clip.rep.n; i++) list.push(layerAt(sequence(model, seq).clips[first.clip.id], first.local - repeatCopy(first.clip.rep, i).delay));
    for (const layer of list) {
      const c = layer.clip;
      if (c.type === "video" || c.type === "image" || c.type === "world") out.set(keyOf(c.id, layer.time), { media: c.media, time: layer.time ?? 0, ...(c.type === "world" ? { clip: c } : {}) });
      else if (c.type === "shape" && c.shape.pic && model.media[c.shape.pic]) {
        const time = picTime(model, c.shape.pic, layer.local);
        out.set(`pic ${c.shape.pic}@${time}`, { media: c.shape.pic, time });
      }
      else if (c.type === "comp" && depth < MAX_NESTING && model.comps[c.comp]) wanted(c.vals ? valuedModel(model, c) : model, layer.time, c.comp, out, depth + 1);
    }
  }
  return out;
}

export function createExactRenderer(store, { fast = false } = {}) {
  const frames = new Map(); // keyOf(clip id, time) → bitmap for the frame being drawn
  const owned = new Set();
  const comp = createCompositor({ provider: { source: (media, time, clip) => frames.get(clip?.type === "shape" ? `pic ${media}@${time}` : keyOf(clip?.id, time)) || null } });
  let canvas = null;
  return {
    get canvas() {
      return canvas;
    },
    async render(model, t, opts = {}) {
      const scale = opts.scale || 1;
      const m = sequence(model, opts.seq);
      const w = Math.max(1, Math.round(m.width * scale));
      const h = Math.max(1, Math.round(m.height * scale));
      if (!canvas || canvas.width !== w || canvas.height !== h) canvas = makeCanvas(w, h);
      for (const b of owned) b.close?.(); // only bitmaps captured here; images belong to the store
      owned.clear();
      frames.clear();
      // sequential on purpose: one element per media item serves all its clips
      for (const [id, need] of wanted(model, t, opts.seq)) {
        const world = need.clip ? { clip: need.clip, ...worldSize(model.media[need.media], need.clip, scale), samples: opts.samples, signal: opts.signal } : {};
        const src = await store.frameAt(need.media, need.time, fast || need.clip ? { fast, ...world } : undefined);
        if (!src) continue;
        try {
          if (src instanceof ImageBitmap || src instanceof HTMLImageElement) frames.set(id, src);
          else {
            const bmp = await createImageBitmap(src);
            owned.add(bmp);
            frames.set(id, bmp);
          }
        } catch {
          /* a frame that cannot be captured is skipped like a missing source */
        }
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      comp.render(ctx, model, t, { ...opts, scale, frame: Math.round(t * model.fps) });
      return canvas;
    },
  };
}

/** One exact frame on a fresh canvas. */
export async function renderExact(store, model, t, opts = {}) {
  return createExactRenderer(store).render(model, t, opts);
}
