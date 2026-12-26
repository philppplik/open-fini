// The render loop of one viewport: backend + sync + environment + anti-aliasing + overlay (docs/concepts/world-studio.md
// §4.1–4.4, §4.8). The studio shell (T5) owns the canvas and calls `update(model, sceneId)` with each model revision
// and `frame()` per animation frame; tests and the diagnostic page use it directly.
//
// Anti-aliasing per tier and backend (backend.js): MSAA through the renderer's samples, TAA through three.js's TRAA
// node in a render pipeline (WebGPU, Quality on WebGL 2), FXAA in Draft. Tone mapping is the renderer's (AgX by
// default), applied once at output. The overlay pass is composited inside the render pipeline when there is one (a
// second render to the canvas would replace the pipeline's frame on WebGPU) and drawn after the scene otherwise.
//
// Public API
//   createViewport({ canvas, preference?, render?, geometry?, live?, caps?, onChange? (an image arrived: draw again), onLost?, onRestored?, onSafeMode?, onFailed?, onTrouble? })
//     → Promise<{ backend, sync, scene, overlay, picker, prepare(model, sceneId, onStep) (before the first update of a scene),
//                 update(model, sceneId, { moving }), frame(camera?), frameViews(views), resize(w, h, dpr),
//                 camera(), capture(options), problems(), loadingImage(textureId), stats(), dispose() }>
import { loadThree } from "./three.js";
import { createBackend } from "./backend.js";
import { createSync } from "./sync.js";
import { createTextures } from "./textures.js";
import { createEnvironment } from "./env.js";
import { createOverlay } from "./overlay.js";
import { createPicker } from "./pick.js";
import { bakeTile } from "./bake.js";
import { capture } from "./capture.js";
import { MAX_TEXTURES } from "./materials.js";
import { imagesOf } from "../../engine/world/material/graph.js";

export async function createViewport(o) {
  const THREE = await loadThree();
  const scene = new THREE.Scene();
  let model = null;
  let sceneId = null;
  let pipeline = null;
  let pipelineCamera = null;
  let pipelineKey = "";
  const keyOf = (s) => `${s.aa}|${s.tone}`; // the settings makePipeline() reads
  let scenePass = null;
  let warm = 0; // how many shaders were compiled when the last frame was drawn
  let size = [o.canvas.width || 1, o.canvas.height || 1];
  const textures = createTextures(THREE, {
    onReady(id) {
      if (!model) return;
      sync.refreshTextures([id]);
      sync.apply(model, sceneId);
      o.onChange?.();
    },
  });
  let release = null; // what prepare() holds until the next update
  const sync = createSync(THREE, { geometry: o.geometry, live: o.live, texture: (id, m) => textures.get(m, id) });
  const env = createEnvironment(THREE);
  const overlay = createOverlay(THREE);
  scene.add(sync.root);
  const fallbackCamera = new THREE.PerspectiveCamera(40, 1, 0.05, 1000);
  fallbackCamera.position.set(3, 2.2, 4);
  fallbackCamera.lookAt(0, 0.5, 0);

  const backend = await createBackend(THREE, {
    ...o,
    onRestored(renderer) {
      dropPipeline();
      env.dispose(); // textures of the lost device are re-created and uploaded again
      if (model) {
        sync.rebuild(model, sceneId);
        env.apply(scene, model.envs?.[model.scenes?.[sceneId]?.env] || null, model);
      }
      o.onRestored?.(renderer);
    },
  });
  sync.setSettings(backend.settings);
  const picker = createPicker(THREE, () => backend.renderer);

  // RenderPipeline.dispose() frees only its own quad: the passes and the temporal history own render targets in the size
  // of the picture (about 80 MB at 1280 × 720), which stay on the graphics card until they are disposed one by one
  let passes = [];
  function dropPipeline() {
    pipeline?.dispose?.();
    for (const p of passes) p.dispose?.();
    passes = [];
    pipeline = scenePass = pipelineCamera = null;
  }

  function makePipeline(camera) {
    const s = backend.settings;
    pipelineKey = keyOf(s);
    if (s.aa !== "taa" && s.aa !== "fxaa") return null;
    const { TSL } = THREE;
    const p = new THREE.RenderPipeline(backend.renderer);
    scenePass = TSL.pass(scene, camera);
    // the overlay is composited inside the pipeline: a separate render to the canvas after it would replace the frame
    const overlayPass = TSL.pass(overlay.scene, camera);
    const over = (base) => TSL.mix(base, TSL.vec4(overlayPass.rgb, 1), overlayPass.a);
    if (s.aa === "taa") {
      scenePass.setMRT(TSL.mrt({ output: TSL.output, velocity: TSL.velocity }));
      const history = THREE.traa(scenePass.getTextureNode("output"), scenePass.getTextureNode("depth"), scenePass.getTextureNode("velocity"), camera);
      passes = [scenePass, overlayPass, history];
      p.outputNode = over(history);
    } else {
      const edges = THREE.fxaa(TSL.renderOutput(scenePass));
      passes = [scenePass, overlayPass, edges, edges.textureNode?.renderTarget].filter(Boolean);
      p.outputColorTransform = false;
      p.outputNode = over(edges);
    }
    return p;
  }

  const api = {
    backend,
    sync,
    scene,
    overlay,
    picker,
    async prepare(next, sid, onStep) {
      release?.();
      release = await sync.prepare(next, sid, onStep);
    },
    /** `moving`: a frame of a playing or scrubbed animation; the pipeline and its history stay unless the camera cuts. */
    update(next, sid, { moving = false } = {}) {
      const cut = model?.scenes?.[sceneId]?.camera !== next.scenes?.[sid || sceneId]?.camera;
      model = next;
      sceneId = sid || Object.keys(next.scenes || {})[0];
      sync.apply(next, sceneId);
      release = void release?.();
      textures.sweep(next);
      const s = next.scenes?.[sceneId];
      backend.applySettings(next.renders?.[s?.render] || null);
      sync.setSettings(backend.settings);
      env.apply(scene, next.envs?.[s?.env] || null, next);
      if (cut || pipelineKey !== keyOf(backend.settings)) pipelineCamera = null; // edits keep the pipeline and its history
    },
    camera() {
      return sync.camera(size[0] / size[1]) || ((fallbackCamera.aspect = size[0] / size[1]), fallbackCamera.updateProjectionMatrix(), fallbackCamera);
    },
    async frame(camera = api.camera()) {
      const r = backend.renderer;
      if (!r) return; // between a loss and the rebuild
      if (pipelineCamera !== camera) {
        dropPipeline();
        pipeline = makePipeline(camera);
        pipelineCamera = camera;
      }
      const shaders = sync.stats().compiled;
      if (shaders !== warm) {
        // new shaders are built beside the running app; the last picture stays until they are ready
        warm = shaders;
        o.onCompile?.();
        try {
          await (pipeline && scenePass ? scenePass.compileAsync(r) : r.compileAsync(scene, camera));
        } catch {
          /* the frame itself compiles what is missing and reports problems */
        }
        if (backend.renderer !== r) return;
      }
      if (pipeline) pipeline.render();
      else {
        r.render(scene, camera);
        overlay.render(r, camera);
      }
      await picker.flush(scene, camera, size[0], size[1]);
    },
    /**
     * Several views of the scene side by side (the four-view layout): [{ camera, x, y, w, h, before() }] in CSS pixels,
     * drawn straight to the canvas without the temporal pipeline, which keeps its history for one camera.
     */
    async frameViews(views) {
      const r = backend.renderer;
      if (!r) return;
      const gl = !!r.backend?.isWebGLBackend;
      const auto = [r.autoClear, r.autoClearColor, r.autoClearDepth, r.autoClearStencil];
      r.setScissorTest(true);
      try {
        views.forEach((v, i) => {
          v.before?.();
          r.setViewport(v.x, v.y, v.w, v.h);
          r.setScissor(v.x, v.y, v.w, v.h);
          r.autoClear = r.autoClearColor = r.autoClearDepth = r.autoClearStencil = i === 0 || gl; // a WebGPU clear covers the whole canvas, a WebGL one the scissor
          r.render(scene, v.camera);
        });
      } finally {
        [r.autoClear, r.autoClearColor, r.autoClearDepth, r.autoClearStencil] = auto;
        r.setScissorTest(false);
        r.setViewport(0, 0, size[0], size[1]);
        r.setScissor(0, 0, size[0], size[1]);
      }
    },
    /** `canvas: false`: only the proportions of the picture; it goes to a render target. */
    resize(w, h, dpr = 1, { canvas = true } = {}) {
      size = [Math.max(1, w), Math.max(1, h)];
      if (canvas) backend.resize(w, h, dpr);
    },
    capture(opts = {}) {
      const s = backend.settings;
      return capture(THREE, backend.renderer, scene, opts.camera || api.camera(), { tone: s.tone, exposure: s.exposure, transparent: s.transparent, samples: s.tier === "quality" ? s.samples : 64, ...opts });
    },
    /** A tile of baked maps (bake.js), or null when the CPU has to do it. */
    async bake(entry, options) {
      const ids = imagesOf(entry);
      if (!backend.renderer || ids.length > MAX_TEXTURES) return null;
      ids.forEach((id) => textures.get(model, id));
      for (let i = 0; i < 100 && ids.some((id) => textures.loading(id)); i++) await new Promise((r) => setTimeout(r, 50));
      if (ids.some((id) => !textures.get(model, id))) return null;
      return bakeTile(THREE, backend.renderer, entry, options, (id) => textures.get(model, id));
    },
    /** True while an image of a material is on its way to the graphics card. */
    loadingImage: (id) => textures.loading(id),
    stats() {
      const sy = sync.stats();
      const en = env.stats();
      return { ...sy, ...en, textures: en.textures + textures.stats().textures, gpuBytes: sy.geometryBytes + en.textureBytes + textures.stats().textureBytes, backend: backend.info() };
    },
    /** Images still on their way to the GPU. */
    loading: () => Object.keys(model?.textures || {}).filter((id) => textures.loading(id)).length,
    /** What materials could not show: { [materialId]: [{ node, socket?, code, message }] }; images still loading are left out. */
    problems() {
      const out = {};
      for (const [id, list] of Object.entries(sync.problems())) {
        const loading = imagesOf(model?.materials?.[id]).some((t) => textures.loading(t));
        const rest = loading ? list.filter((p) => p.code !== "missing-image") : list;
        if (rest.length) out[id] = rest;
      }
      return out;
    },
    dispose() {
      dropPipeline();
      picker.dispose();
      overlay.dispose();
      sync.dispose();
      env.dispose();
      textures.dispose();
      backend.dispose();
    },
  };
  return api;
}
