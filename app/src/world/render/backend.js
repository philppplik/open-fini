// Render backend: WebGPU or WebGL 2 through three.js's WebGPURenderer, device and context loss, capabilities and
// quality tiers (docs/concepts/world-studio.md §4.2 and §4.4, §16.1, ADR 0035).
//
// The choice is made once per session from the preference (Settings ▸ World ▸ Renderer: "auto", "webgpu", "webgl2";
// setting key `worldRenderer`; its settings row comes with the studio shell, T5) and the probed capabilities: WebGPU when an adapter is available, else WebGL 2, else
// "none" (the document opens read-only with the software preview, engine/world/raster.js). The adapter, limits and
// the GL renderer string go to the diagnostic report through `info()`.
//
// Loss: a lost WebGPU device or WebGL context drops the renderer and makes a new one on the same canvas (WebGL waits
// for "webglcontextrestored"), then calls `onRestored(renderer)` so the owner rebuilds the three.js scene from the
// model (cheap, since the model is the truth: sync.rebuild()). When that does not work (the context does not come back,
// the new renderer does not start, or the fourth loss within two minutes) it stops and calls `onFailed(error)` with the
// code "lost". A loss within 10 s of a custom shader activation
// (`noteShaderActivation()`) switches the document to shader safe mode (§16.1) and calls `onSafeMode()`.
//
// A graphics driver may never answer. `probe` waits a limited time for the adapter and then goes on without WebGPU;
// world/view.js limits the start as a whole and offers another try. An adapter without a device rejects with the code
// "webgpu": the owner starts again with "webgl2" on a new canvas (this one is bound to a context already).
//
// Pure parts (no DOM, no three.js; tested in Node): RENDERER_PREFS, TIERS, tierSettings, chooseBackend, within, probe
// (with an injected environment), toneMappingOf, frameBudget.
//
// Public API
//   RENDERER_PREFS, TIERS
//   probe(env = globalThis) → Promise<{ webgpu: {...} | null, webgl2: {...} | null }>
//   within(promise, ms) → Promise        rejects with the code "timeout" when there is no answer after ms
//   chooseBackend(preference, caps) → "webgpu" | "webgl2" | "none"
//   tierSettings(render, kind, { mobile? }) → resolved tier settings (anti-aliasing, shadows, pixel ratio, tone, ...)
//   toneMappingOf(THREE, name) → three.js tone mapping constant
//   createBackend(THREE, { canvas, preference?, caps?, render?, mobile?, onLost?, onRestored?, onSafeMode?, onFailed?,
//                          onTrouble?({ kind: "memory" | "invalid", message }), now? })
//     → Promise<Backend>  { kind, renderer, caps, settings, info(), applySettings(render), resize(w, h, dpr),
//                           noteShaderActivation(), safeMode, losses, simulateLoss(), dispose() }

import { drawnDepthClears, needsDrawnClears } from "./depth-clear.js";

export const RENDERER_PREFS = Object.freeze(["auto", "webgpu", "webgl2"]);

/**
 * Defaults per quality tier (§4.4). `aa` per backend: WebGPU uses TAA in Balanced (MSAA through TAA's resolve is
 * wasted work), WebGL 2 uses 4× MSAA. `shadows` are maxima: a light's own resolution is capped by them.
 */
export const TIERS = Object.freeze({
  draft: Object.freeze({ aa: { webgpu: "fxaa", webgl2: "fxaa" }, msaa: 0, taaFrames: 0, shadows: { kind: "hard", res: 1024, cascades: 1, soft: 0 }, ao: false, bloom: false, pixelRatioCap: 1, halfResWhileMoving: true }),
  balanced: Object.freeze({ aa: { webgpu: "taa", webgl2: "msaa" }, msaa: 4, taaFrames: 8, shadows: { kind: "pcf", res: 2048, cascades: 3, soft: 1 }, ao: true, bloom: true, pixelRatioCap: 2, halfResWhileMoving: false }),
  quality: Object.freeze({ aa: { webgpu: "taa", webgl2: "taa" }, msaa: 4, taaFrames: 32, shadows: { kind: "pcss", res: 4096, cascades: 4, soft: 1 }, ao: true, bloom: true, pixelRatioCap: 2, halfResWhileMoving: false }),
});

const TONES = ["none", "linear", "reinhard", "aces", "agx", "neutral"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The effective settings of a render entry (renders[id], §4.4) on a backend: the tier's defaults refined by the
 * entry's own values, capped by the tier and the device class.
 * @param {object|null} render
 * @param {"webgpu"|"webgl2"} kind
 * @param {{ mobile?: boolean, maxTexture?: number }} [o]
 */
export function tierSettings(render, kind = "webgpu", { mobile = false, maxTexture = 0 } = {}) {
  const tier = TIERS[render?.tier] ? render.tier : "balanced";
  const t = TIERS[tier];
  const s = isObj(render?.shadows) ? render.shadows : {};
  const resCap = Math.min(t.shadows.res, mobile ? 2048 : 8192, maxTexture > 0 ? maxTexture : 8192);
  const shadows = {
    kind: ["off", "hard", "pcf", "pcss"].includes(s.kind) ? s.kind : t.shadows.kind,
    res: Math.min(Number.isInteger(s.res) ? s.res : t.shadows.res, resCap),
    cascades: Math.max(1, Math.min(Number.isInteger(s.cascades) ? s.cascades : t.shadows.cascades, t.shadows.cascades)),
    soft: typeof s.soft === "number" && s.soft >= 0 ? s.soft : t.shadows.soft,
  };
  const aa = t.aa[kind === "webgl2" ? "webgl2" : "webgpu"];
  return {
    tier,
    kind,
    aa,
    msaa: aa === "msaa" ? t.msaa : 0,
    taaFrames: aa === "taa" ? t.taaFrames : 0,
    samples: Number.isInteger(render?.samples) && render.samples > 0 ? render.samples : tier === "quality" ? 64 : tier === "draft" ? 1 : 4,
    tone: TONES.includes(render?.tone) ? render.tone : "agx",
    exposure: typeof render?.exposure === "number" && Number.isFinite(render.exposure) ? render.exposure : 0,
    transparent: render?.transparent === true,
    shadows,
    ao: render?.ao === undefined ? t.ao : render.ao === true && tier !== "draft",
    bloom: t.bloom,
    pixelRatioCap: mobile ? Math.min(t.pixelRatioCap, 1.5) : t.pixelRatioCap,
    halfResWhileMoving: t.halfResWhileMoving,
    maxTextureSize: mobile || kind === "webgl2" ? 4096 : 8192,
  };
}

const ADAPTER_LIMIT = 5000;

/** The promise, or a rejection with the code "timeout" when it has not settled after `ms`. */
export function within(promise, ms) {
  let timer = 0;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`No answer after ${ms / 1000} s.`), { code: "timeout" })), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Probes WebGPU and WebGL 2. `env` supplies `navigator` and `document` (or `OffscreenCanvas`), so tests inject fakes.
 * @param {any} [env]
 * @param {{ adapterLimit?: number }} [o] how long to wait for a WebGPU adapter, in milliseconds
 */
export async function probe(env = globalThis, { adapterLimit = ADAPTER_LIMIT } = {}) {
  const out = { webgpu: null, webgl2: null };
  try {
    const gpu = env.navigator?.gpu;
    const adapter = gpu ? await within(gpu.requestAdapter({ powerPreference: "high-performance" }), adapterLimit) : null;
    if (adapter) {
      const info = adapter.info || {};
      const limits = {};
      for (const k of ["maxTextureDimension2D", "maxBufferSize", "maxStorageBufferBindingSize", "maxComputeWorkgroupSizeX", "maxColorAttachments", "maxSampledTexturesPerShaderStage"]) if (adapter.limits && k in adapter.limits) limits[k] = Number(adapter.limits[k]);
      out.webgpu = {
        vendor: String(info.vendor || ""),
        architecture: String(info.architecture || ""),
        description: String(info.description || ""),
        fallback: adapter.isFallbackAdapter === true || info.isFallbackAdapter === true,
        features: adapter.features ? [...adapter.features].sort() : [],
        limits,
      };
    }
  } catch {
    out.webgpu = null;
  }
  try {
    const canvas = env.document?.createElement ? env.document.createElement("canvas") : typeof env.OffscreenCanvas === "function" ? new env.OffscreenCanvas(1, 1) : null;
    const gl = canvas?.getContext?.("webgl2", { failIfMajorPerformanceCaveat: false });
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      out.webgl2 = {
        renderer,
        vendor: String(dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)),
        maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0,
        software: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer),
        floatTargets: !!gl.getExtension("EXT_color_buffer_float"),
      };
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    out.webgl2 = null;
  }
  return out;
}

/**
 * The backend for a preference and probed capabilities. A forced backend that is missing falls back to the other one;
 * WebGPU's software fallback adapter is used only when nothing else exists.
 */
export function chooseBackend(preference, caps) {
  const gpu = !!caps?.webgpu && !caps.webgpu.fallback;
  const gl = !!caps?.webgl2;
  if (preference === "webgl2") return gl ? "webgl2" : gpu ? "webgpu" : caps?.webgpu ? "webgpu" : "none";
  if (gpu) return "webgpu";
  if (gl) return "webgl2";
  return caps?.webgpu ? "webgpu" : "none";
}

/** three.js's constant for a tone mapping name of the schema (TONE_MAPPINGS). */
export function toneMappingOf(THREE, name) {
  switch (name) {
    case "agx":
      return THREE.AgXToneMapping;
    case "neutral":
      return THREE.NeutralToneMapping;
    case "aces":
      return THREE.ACESFilmicToneMapping;
    case "reinhard":
      return THREE.ReinhardToneMapping;
    case "linear":
      return THREE.LinearToneMapping;
    default:
      return THREE.NoToneMapping;
  }
}

const SAFE_MODE_WINDOW = 10000;
const RESTORE_LIMIT = 8000; // ms until a lost WebGL context has to be back
const REBUILD_LIMIT = 20000;
const LOSSES = { count: 3, within: 120000 }; // more losses than this are no accident
const lostError = (message) => Object.assign(new Error(message), { code: "lost" });

/**
 * Creates the renderer on a canvas.
 * @param {any} THREE the namespace from loadThree()
 * @param {object} o
 */
export async function createBackend(THREE, o) {
  const { canvas, preference = "auto", mobile = false, now = () => Date.now() } = o;
  const caps = o.caps || (await probe());
  const kind = chooseBackend(preference, caps);
  if (kind === "none") {
    const err = new Error("This device has neither WebGPU nor WebGL 2; the World document opens read-only.");
    err.code = "no-gpu";
    throw err;
  }
  let renderer = null;
  let settings = tierSettings(o.render || null, kind, { mobile, maxTexture: kind === "webgl2" ? caps.webgl2?.maxTextureSize : caps.webgpu?.limits?.maxTextureDimension2D });
  let disposed = false;
  let restoring = false;
  let waiting = 0;
  let losses = []; // when
  let lastShader = -Infinity;
  let drawnClears = kind === "webgl2" && needsDrawnClears(caps.webgl2);
  const self = {
    kind,
    caps,
    get renderer() {
      return renderer;
    },
    get settings() {
      return settings;
    },
    safeMode: false,
    losses: 0,
    info,
    applySettings,
    resize,
    /** Clears depth buffers the slow, sure way from now on (depth-clear.js). False when that is the case already. */
    drawClears() {
      if (kind !== "webgl2" || !renderer) return false;
      drawnClears = true;
      return drawnDepthClears(renderer.backend.gl, true);
    },
    noteShaderActivation: () => (lastShader = now()),
    simulateLoss,
    dispose,
  };

  async function make() {
    const r = new THREE.WebGPURenderer({ canvas, antialias: settings.msaa > 0, samples: settings.msaa, forceWebGL: kind === "webgl2", alpha: true, powerPreference: "high-performance" });
    await r.init();
    if (kind === "webgpu" && r.backend.isWebGLBackend) {
      // three.js goes on with WebGL 2 by itself when an adapter gives no device; everything here would still count on WebGPU
      r.dispose();
      throw Object.assign(new Error("WebGPU has an adapter but no device here."), { code: "webgpu" });
    }
    if (kind === "webgl2") drawnDepthClears(r.backend.gl, drawnClears);
    r.onDeviceLost = (lossInfo) => onLoss(r, lossInfo);
    const trouble = (kind, message) => {
      if (r !== renderer && renderer) return;
      console.warn(`World renderer (${kind}):`, message);
      o.onTrouble?.({ kind, message });
    };
    r.onError = (e) => trouble(e.type === "GPUOutOfMemoryError" ? "memory" : "invalid", e.message);
    const device = r.backend.device;
    if (device) {
      // three.js only logs a pipeline that cannot be built and leaves its objects out
      const pop = device.popErrorScope.bind(device);
      device.popErrorScope = () => pop().then((err) => (err && trouble("invalid", err.message), err));
    }
    r.debug.onShaderError = (gl, program) => trouble("invalid", gl.getProgramInfoLog(program) || "A shader could not be built.");
    r.shadowMap.enabled = settings.shadows.kind !== "off";
    r.shadowMap.type = settings.shadows.kind === "hard" ? THREE.BasicShadowMap : THREE.PCFShadowMap; // PCSS-like contact hardening comes with the Quality passes
    r.toneMapping = toneMappingOf(THREE, settings.tone);
    r.toneMappingExposure = Math.pow(2, settings.exposure);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.setClearColor(0x000000, 0); // scenes draw their own background; overlays and transparent captures need alpha 0
    return r;
  }

  function onContextLost(e) {
    e.preventDefault(); // allows "webglcontextrestored"
  }
  async function onContextRestored() {
    if (disposed || kind !== "webgl2") return;
    clearTimeout(waiting);
    await rebuild();
  }
  if (kind === "webgl2" && canvas?.addEventListener) {
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);
  }

  function onLoss(r, lossInfo) {
    if (disposed || r !== renderer || restoring) return;
    if (lossInfo?.reason === "destroyed" && disposed) return;
    self.losses++;
    if (now() - lastShader < SAFE_MODE_WINDOW && !self.safeMode) {
      self.safeMode = true;
      o.onSafeMode?.();
    }
    o.onLost?.(lossInfo);
    // WebGPU: a new device right away. WebGL 2: wait for "webglcontextrestored".
    losses = [...losses.filter((t) => now() - t < LOSSES.within), now()];
    if (losses.length > LOSSES.count) return giveUp(lostError("The graphics device was lost several times."));
    if (kind === "webgpu") queueMicrotask(() => rebuild());
    else {
      clearTimeout(waiting);
      waiting = setTimeout(() => giveUp(lostError("The graphics context did not come back.")), RESTORE_LIMIT);
    }
  }

  function giveUp(err) {
    if (disposed) return;
    renderer = null;
    restoring = true; // nothing brings this one back; the owner starts another
    o.onFailed?.(err);
  }

  async function rebuild() {
    if (restoring || disposed) return;
    restoring = true;
    try {
      const old = renderer;
      renderer = null;
      try {
        old?.dispose();
      } catch {
        // a lost renderer may fail to release what is already gone
      }
      renderer = await within(make(), REBUILD_LIMIT);
      o.onRestored?.(renderer);
    } catch (err) {
      if (!disposed) o.onFailed?.(err);
    } finally {
      restoring = false;
    }
  }

  /** Simulates a loss (tests and the diagnostic page): WEBGL_lose_context, or destroying the WebGPU device. */
  async function simulateLoss() {
    if (kind === "webgl2") {
      const ext = renderer?.backend?.gl?.getExtension("WEBGL_lose_context");
      if (!ext) throw new Error("WEBGL_lose_context is not available.");
      ext.loseContext();
      setTimeout(() => ext.restoreContext(), 0);
    } else {
      // three.js ignores losses with the reason "destroyed" (its own disposal), so report this one ourselves
      const r = renderer;
      r?.backend?.device?.destroy();
      onLoss(r, { api: "WebGPU", message: "Simulated device loss", reason: "destroyed" });
    }
  }

  function info() {
    return {
      backend: kind,
      preference,
      adapter: kind === "webgpu" ? caps.webgpu : null,
      gl: kind === "webgl2" ? caps.webgl2 : null,
      tier: settings.tier,
      aa: settings.aa,
      losses: self.losses,
      safeMode: self.safeMode,
    };
  }

  function applySettings(render) {
    const prevMsaa = settings.msaa;
    settings = tierSettings(render, kind, { mobile, maxTexture: kind === "webgl2" ? caps.webgl2?.maxTextureSize : caps.webgpu?.limits?.maxTextureDimension2D });
    if (!renderer) return settings;
    renderer.toneMapping = toneMappingOf(THREE, settings.tone);
    renderer.toneMappingExposure = Math.pow(2, settings.exposure);
    renderer.shadowMap.enabled = settings.shadows.kind !== "off";
    if (prevMsaa !== settings.msaa) renderer.samples = settings.msaa;
    return settings;
  }

  function resize(width, height, dpr = 1) {
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(dpr, settings.pixelRatioCap));
    renderer.setSize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), false);
  }

  function dispose() {
    disposed = true;
    clearTimeout(waiting);
    if (canvas?.removeEventListener) {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
    }
    try {
      renderer?.dispose();
    } finally {
      renderer = null;
    }
  }

  renderer = await make();
  return self;
}
