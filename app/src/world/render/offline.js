// Final frames of a World scene without a viewport (docs/concepts/world-studio.md §13, task T17): the renderer behind
// *Render*, *Send to Scene*, the World clips of the Scene Studio and stills for the Pixel Studio. It has a canvas and a
// renderer of its own, so a studio on screen keeps its viewport, and it never shows a half-finished picture: a frame is
// drawn when its modifier stacks, images and shaders are ready.
//
// Frame = f(model, time, camera, size, samples). Samples are averaged on the graphics card (linear float, a running
// mean over the jittered frames of capture.js), tone mapped there with the curve of the viewport and read back once
// as 8-bit RGBA, so a frame costs one small copy however many samples it has. Targets are kept between frames of the same
// size: memory does not grow with the length of a render.
//
// Public API
//   frameModel(model, t, { scene, camera }) → { model, scene }   the evaluated model with a camera override (pure)
//   createOffline({ preference }) → Promise<Offline>             fails like a viewport (backend.js), after 20 s at the latest
//     Offline.frame({ model, t, scene, camera, transparent, width, height, samples, signal })
//       → Promise<{ width, height, data: Uint8ClampedArray, colorSpace: "srgb" }>   straight alpha, top row first
//     Offline.passes({ …the same, passes }) → capture.js result: beauty, alpha, depth, normal, id
//     Offline.info() / Offline.dispose()
// Frames run one after the other; calls queue up.
import { evaluateAt } from "../../engine/world/evaluate.js";
import { createEvaluator } from "../evaluate.js";
import { stackRunner } from "../material/images.js";
import { imagesOf } from "../../engine/world/material/graph.js";
import { loadThree } from "./three.js";
import { createViewport } from "./viewport.js";
import { toneMappingOf, within } from "./backend.js";
import { capture, jitterSequence, newMoment } from "./capture.js";

const START_LIMIT = 20000;
const READY_LIMIT = 60000; // ms for modifier stacks and images of one frame
export const MAX_SIDE = 8192;

/** The model at time t as a final frame shows it: `camera` replaces the scene's camera and its cuts. */
export function frameModel(model, t, { scene = null, camera = null } = {}) {
  const sid = scene && model.scenes?.[scene] ? scene : Object.keys(model.scenes || {})[0];
  const now = evaluateAt(model, t);
  const s = now.scenes?.[sid];
  if (!camera || !s || s.camera === camera || now.nodes?.[camera]?.type !== "camera" || now.nodes[camera].scene !== sid) return { model: now, scene: sid };
  return { model: { ...now, scenes: { ...now.scenes, [sid]: { ...s, camera } } }, scene: sid };
}

const aborted = (signal) => {
  if (signal?.aborted) throw new DOMException("Rendering cancelled.", "AbortError");
};

export async function createOffline({ preference = "auto" } = {}) {
  const THREE = await loadThree();
  const { TSL } = THREE;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 4;
  let source = null;
  const stale = new Set();
  const evaluator = createEvaluator({ run: stackRunner(() => source), onReady: (id) => stale.add(id), mode: "render" });
  let arrived = 0; // images that finished loading
  const starting = createViewport({ canvas, preference, geometry: evaluator.resolve, live: evaluator.live, onChange: () => arrived++, onRestored: () => dropTargets() });
  let vp;
  try {
    vp = await within(starting, START_LIMIT);
  } catch (err) {
    starting.then((late) => late.dispose()).catch(() => {});
    throw err;
  }
  vp.overlay.scene.visible = false;

  // ------------------------------------------------------------------ targets and the two full-screen drawings
  let size = null; // { w, h, frame, mean: [a, b], out }
  let quad = null;
  let compiled = -1;
  const target = (w, h, type, depthBuffer = false) => {
    const rt = new THREE.RenderTarget(w, h, { type, depthBuffer, samples: 0, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    rt.texture.generateMipmaps = false;
    return rt;
  };
  function dropTargets() {
    if (size) for (const rt of [size.frame, ...size.mean, size.out]) rt.dispose();
    size = null;
    if (quad) for (const q of Object.values(quad.meshes)) q.material.dispose();
    quad = null;
    compiled = -1;
  }
  function targets(w, h) {
    if (size?.w === w && size?.h === h) return size;
    dropTargets();
    size = { w, h, frame: target(w, h, THREE.FloatType, true), mean: [target(w, h, THREE.FloatType), target(w, h, THREE.FloatType)], out: target(w, h, THREE.UnsignedByteType) };
    return size;
  }
  function quads(tone) {
    if (quad?.tone === tone) return quad;
    if (quad) for (const q of Object.values(quad.meshes)) q.material.dispose();
    const at = (rt) => TSL.texture(rt.texture, TSL.uv());
    const weight = TSL.uniform(1);
    const exposure = TSL.uniform(1);
    const alpha = TSL.uniform(0); // 1: keep the coverage, 0: opaque
    const make = (node) => {
      const m = new THREE.NodeMaterial();
      m.fragmentNode = node;
      m.depthTest = m.depthWrite = false;
      m.blending = THREE.NoBlending;
      return new THREE.QuadMesh(m);
    };
    const resolve = (rt) => {
      const px = at(rt);
      const mapped = TSL.toneMapping(toneMappingOf(THREE, tone), exposure, px.rgb);
      return make(TSL.vec4(TSL.sRGBTransferOETF(mapped.rgb.clamp(0, 1)), TSL.mix(TSL.float(1), px.a.clamp(0, 1), alpha)));
    };
    const [a, b] = size.mean;
    quad = {
      tone,
      weight,
      exposure,
      alpha,
      meshes: { intoA: make(TSL.mix(at(b), at(size.frame), weight)), intoB: make(TSL.mix(at(a), at(size.frame), weight)), fromA: resolve(a), fromB: resolve(b) },
    };
    return quad;
  }

  // ------------------------------------------------------------------ readiness
  const imagesLoading = (model) => {
    const used = new Set(Object.values(model.nodes).flatMap((n) => (Array.isArray(n.mats) ? n.mats : [])));
    return [...used].some((id) => model.materials?.[id] && imagesOf(model.materials[id]).some((x) => vp.loadingImage(x)));
  };

  /** Brings the scene to a model and waits until nothing is missing: stacks, images. */
  async function settle(model, scene, signal) {
    const end = performance.now() + READY_LIMIT;
    for (;;) {
      aborted(signal);
      for (const id of evaluator.changed(model)) stale.add(id);
      if (stale.size) vp.sync.invalidate(stale);
      stale.clear();
      vp.update(model, scene, { moving: true });
      await evaluator.idle();
      if (!stale.size && !imagesLoading(model)) break;
      if (performance.now() > end) break; // an image that never arrives must not hold up a render for ever
      if (!stale.size) await new Promise((r) => setTimeout(r, 30));
    }
    // objects switched off for renders and boolean cutters; a layer hides an object without its children
    const hidden = evaluator.cutters(model);
    vp.sync.root.traverse((obj) => {
      const id = obj.userData.worldId;
      if (!id || obj.isLight || obj.isCamera) return;
      hidden.has(id) || model.nodes[id]?.render === false ? obj.layers.disable(0) : obj.layers.enable(0);
    });
  }

  const cleanSize = (v, d) => Math.max(1, Math.min(MAX_SIDE, Math.round(Number.isFinite(v) ? v : d)));

  /** Everything up to the drawing: the model at t, its camera and the settings. */
  async function stage(o) {
    source = o.model;
    const now = frameModel(o.model, o.t || 0, o);
    await settle(now.model, now.scene, o.signal);
    const width = cleanSize(o.width, 1920);
    const height = cleanSize(o.height, 1080);
    vp.resize(width, height, 1);
    const camera = vp.camera();
    const set = vp.backend.settings;
    return { width, height, camera, set };
  }

  async function draw(o) {
    const { width, height, camera, set } = await stage(o);
    const r = vp.backend.renderer;
    if (!r) throw new Error("The graphics device was lost. Try again.");
    const { scene } = vp;
    newMoment(r);
    const t = targets(width, height);
    const q = quads(set.tone);
    q.exposure.value = Math.pow(2, set.exposure || 0);
    q.alpha.value = o.transparent ? 1 : 0;
    const saved = { tone: r.toneMapping, bg: scene.background };
    const samples = Math.max(1, Math.min(256, Math.floor(o.samples || 8)));
    let into = 0;
    try {
      r.toneMapping = THREE.NoToneMapping;
      if (o.transparent) scene.background = null;
      const shaders = vp.stats().compiled;
      if (shaders !== compiled) {
        r.setRenderTarget(t.frame);
        await r.compileAsync(scene, camera).catch(() => {});
        compiled = shaders;
      }
      const seq = jitterSequence(samples);
      for (let i = 0; i < seq.length; i++) {
        aborted(o.signal);
        camera.setViewOffset(width, height, seq[i][0], seq[i][1], width, height);
        r.setRenderTarget(t.frame);
        r.clear();
        r.render(scene, camera);
        into = i % 2;
        q.weight.value = 1 / (i + 1);
        r.setRenderTarget(t.mean[into]);
        (into ? q.meshes.intoB : q.meshes.intoA).render(r);
        if (i % 8 === 7) await new Promise((done) => setTimeout(done, 0)); // the app keeps answering
      }
      r.setRenderTarget(t.out);
      (into ? q.meshes.fromB : q.meshes.fromA).render(r);
      const px = await r.readRenderTargetPixelsAsync(t.out, 0, 0, width, height);
      const data = new Uint8ClampedArray(px.buffer, px.byteOffset, width * height * 4);
      if (r.backend?.isWebGLBackend) flipRows(data, width, height);
      return { width, height, data, colorSpace: "srgb" };
    } finally {
      camera.clearViewOffset();
      r.setRenderTarget(null);
      r.toneMapping = saved.tone;
      scene.background = saved.bg;
    }
  }

  let chain = Promise.resolve();
  const queued = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };

  return {
    frame: (o) => queued(() => draw(o)),
    passes: (o) =>
      queued(async () => {
        const { width, height, camera, set } = await stage(o);
        return capture(THREE, vp.backend.renderer, vp.scene, camera, { width, height, samples: o.samples || 16, tone: set.tone, exposure: set.exposure, transparent: !!o.transparent, passes: o.passes || ["beauty"], onProgress: o.onProgress });
      }),
    info: () => ({ backend: vp.backend.kind, images: arrived, ...vp.stats() }),
    dispose() {
      dropTargets();
      vp.dispose();
    },
  };
}

function flipRows(data, width, height) {
  const row = width * 4;
  const tmp = new Uint8ClampedArray(row);
  for (let y = 0; y < height >> 1; y++) {
    const a = y * row;
    const b = (height - 1 - y) * row;
    tmp.set(data.subarray(a, a + row));
    data.copyWithin(a, b, b + row);
    data.set(tmp, b);
  }
}
