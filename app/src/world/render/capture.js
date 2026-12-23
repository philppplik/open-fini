// Captures: stills with accumulation, transparent backgrounds and render passes (docs/concepts/world-studio.md §4.1,
// §4.4). Frame = f(model, time, camera, quality): the viewport, stills, turntables, Scene clips and the assistant's
// screenshots all render through here.
//
// A still renders `samples` frames into a linear float target with sub-pixel camera jitter (Halton 2, 3), sums them
// on the CPU and resolves the average with the CPU tone mapper (engine/world/tonemap.js, the same curves as the
// viewport), so edges are anti-aliased by accumulation and tone mapping happens once, after averaging, in linear light.
// Passes (`beauty`, `alpha`, `depth` (view distance, meters), `normal` (view space, encoded 0..1), `id` (node index
// colors)) render once each without jitter, through override materials.
//
// Readback is one copy per accumulated frame (simple and backend-neutral); a GPU-side accumulation buffer is the
// planned optimization when the 64-frame 2048² target (§17.1) is measured on the reference machines.
//
// Public API
//   halton(i, base) → number in [0, 1)
//   jitterSequence(n) → [[dx, dy] in pixels, −0.5..0.5]
//   accumulate(sum, frame, flipY, width, height)            adds a frame into a Float32Array sum (pure)
//   capture(THREE, renderer, scene, camera, { width, height, samples, tone, exposure, transparent, passes, onProgress })
//     → Promise<{ width, height, beauty: Uint8ClampedArray, alpha?, depth?: Float32Array, normal?, id? }>
import { resolveToRgba8 } from "../../engine/world/tonemap.js";
import { encodeId } from "./pick.js";

export function halton(i, base) {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** Sub-pixel offsets; the first is the pixel center. */
export function jitterSequence(n) {
  return Array.from({ length: Math.max(1, n) }, (_, i) => (i === 0 ? [0, 0] : [halton(i, 2) - 0.5, halton(i, 3) - 0.5]));
}

/** Adds one RGBA float frame to `sum`, flipping rows when the backend reads bottom-up. */
export function accumulate(sum, frame, flipY, width, height) {
  if (!flipY) {
    for (let i = 0; i < sum.length; i++) sum[i] += frame[i];
    return sum;
  }
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    const s = (height - 1 - y) * row;
    const d = y * row;
    for (let x = 0; x < row; x++) sum[d + x] += frame[s + x];
  }
  return sum;
}

/**
 * Tells three.js that a new moment begins. It redraws shadow maps and reads lights once per screen refresh; frames
 * rendered faster than that (or in a hidden window, which has no refresh) would keep the shadows of the frame before.
 */
export function newMoment(renderer) {
  renderer._nodes?.nodeFrame?.update(); // not public; tests/world/render/boundary.test.js checks that three.js has it
}

const MAX_SIDE = 8192;

/**
 * Renders a still.
 * @param {any} THREE
 * @param {any} renderer
 * @param {any} scene
 * @param {any} camera
 * @param {object} o
 */
export async function capture(THREE, renderer, scene, camera, o = {}) {
  const width = Math.max(1, Math.min(MAX_SIDE, Math.floor(o.width || 1024)));
  const height = Math.max(1, Math.min(MAX_SIDE, Math.floor(o.height || 1024)));
  const samples = Math.max(1, Math.min(4096, Math.floor(o.samples || 64)));
  const passes = new Set(o.passes || ["beauty"]);
  const flipY = !!renderer.backend?.isWebGLBackend;
  newMoment(renderer);
  const target = new THREE.RenderTarget(width, height, { type: THREE.FloatType, depthBuffer: true, samples: 0 });
  const saved = { tone: renderer.toneMapping, target: renderer.getRenderTarget(), bg: scene.background, override: scene.overrideMaterial, view: camera.view ? { ...camera.view } : null };
  const restoreView = () => {
    if (saved.view && saved.view.enabled) camera.setViewOffset(saved.view.fullWidth, saved.view.fullHeight, saved.view.offsetX, saved.view.offsetY, saved.view.width, saved.view.height);
    else camera.clearViewOffset();
  };
  if (camera.isPerspectiveCamera) camera.aspect = width / height;
  camera.updateProjectionMatrix();

  const frame = async () => {
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    return renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
  };
  const out = { width, height };
  try {
    renderer.toneMapping = THREE.NoToneMapping; // linear; tone mapping runs once on the average
    if (o.transparent) scene.background = null;
    const sum = new Float32Array(width * height * 4);
    const seq = jitterSequence(samples);
    for (let i = 0; i < seq.length; i++) {
      camera.setViewOffset(width, height, seq[i][0], seq[i][1], width, height);
      accumulate(sum, await frame(), flipY, width, height);
      o.onProgress?.((i + 1) / seq.length);
    }
    camera.clearViewOffset();
    out.beauty = resolveToRgba8(sum, width, height, { tone: o.tone || "agx", exposure: o.exposure || 0, divisor: seq.length, transparent: !!o.transparent });
    if (passes.has("alpha")) {
      out.alpha = new Uint8ClampedArray(width * height);
      for (let i = 0; i < width * height; i++) out.alpha[i] = Math.round(Math.min(1, sum[i * 4 + 3] / seq.length) * 255);
    }
    scene.background = null;
    const single = async (material) => {
      scene.overrideMaterial = material;
      const f = await frame();
      material.dispose();
      return accumulate(new Float32Array(width * height * 4), f, flipY, width, height);
    };
    if (passes.has("depth")) {
      const m = new THREE.MeshBasicNodeMaterial();
      m.colorNode = THREE.TSL.vec4(THREE.TSL.positionView.z.negate(), 0, 0, 1);
      const f = await single(m);
      out.depth = new Float32Array(width * height);
      for (let i = 0; i < width * height; i++) out.depth[i] = f[i * 4 + 3] > 0 ? f[i * 4] : Infinity;
    }
    if (passes.has("normal")) {
      const m = new THREE.MeshBasicNodeMaterial();
      m.colorNode = THREE.TSL.vec4(THREE.TSL.normalView.mul(0.5).add(0.5), 1);
      const f = await single(m);
      out.normal = Uint8ClampedArray.from(f, (v) => Math.round(v * 255));
    }
    if (passes.has("id")) {
      scene.overrideMaterial = null;
      const meshes = [];
      scene.traverseVisible((m) => m.isMesh && !m.userData.overlay && meshes.push(m));
      const mats = meshes.map((m) => m.material);
      const idMats = meshes.map((m, i) => {
        const [r, g, b] = encodeId(i + 1);
        const mm = new THREE.MeshBasicNodeMaterial();
        mm.color = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.LinearSRGBColorSpace);
        m.material = mm;
        return mm;
      });
      try {
        const f = accumulate(new Float32Array(width * height * 4), await frame(), flipY, width, height);
        out.id = Uint8ClampedArray.from(f, (v) => Math.round(v * 255));
        out.ids = meshes.map((m) => m.userData.worldId || null);
      } finally {
        meshes.forEach((m, i) => (m.material = mats[i]));
        idMats.forEach((m) => m.dispose());
      }
    }
  } finally {
    restoreView();
    renderer.toneMapping = saved.tone;
    renderer.setRenderTarget(saved.target);
    scene.background = saved.bg;
    scene.overrideMaterial = saved.override;
    target.dispose();
  }
  return out;
}
