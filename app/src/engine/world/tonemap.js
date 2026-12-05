// Tone mapping and display encoding on the CPU (docs/concepts/world-studio.md §4.3 and §4.4). Pure: no DOM, no GPU.
//
// The GPU viewport tone-maps in three.js (renderer.toneMapping); captures accumulate linear HDR frames and resolve them
// here, and the software rasterizer (raster.js) uses the same curves, so a capture, a CLI preview and the viewport
// agree. The operators follow three.js's ToneMappingFunctions (MIT): AgX (Blender / Filament's fit), Khronos PBR
// Neutral and the ACES filmic fit by Stephen Hill, plus linear and Reinhard.
//
// Public API
//   TONE_MAPPERS                                   names (schema.TONE_MAPPINGS)
//   toneMap(name, r, g, b, exposure = 1) → [r, g, b]   linear in, linear display-referred out (0..1)
//   exposureScale(ev) → 2^ev
//   linearToSrgb(v) / srgbToLinear(v)              the sRGB transfer function on one channel
//   hexToLinear("#rrggbb") → [r, g, b]             a hex color as linear RGB
//   resolveToRgba8(hdr, width, height, { tone, exposure, divisor, transparent }) → Uint8ClampedArray
//       hdr: Float32Array of linear RGBA (premultiplied by nothing), summed over `divisor` frames
export const TONE_MAPPERS = Object.freeze(["none", "linear", "reinhard", "aces", "agx", "neutral"]);

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 2 to the power of an exposure in EV. */
export const exposureScale = (ev) => Math.pow(2, Number.isFinite(ev) ? ev : 0);

export function linearToSrgb(v) {
  if (!(v > 0)) return 0;
  if (v >= 1) return 1;
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function srgbToLinear(v) {
  if (!(v > 0)) return 0;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** "#rrggbb" (or "#rgb") as linear RGB; anything else is mid gray. */
export function hexToLinear(hex) {
  let s = typeof hex === "string" ? hex.trim().replace(/^#/, "") : "";
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}/i.test(s)) return [0.5, 0.5, 0.5].map(srgbToLinear);
  return [0, 2, 4].map((i) => srgbToLinear(parseInt(s.slice(i, i + 2), 16) / 255));
}

// 3 × 3 matrices as rows (out.r = row0 · rgb).
const mul3 = (m, r, g, b) => [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
const ACES_IN = [0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777];
const ACES_OUT = [1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602];
// three.js writes these as GLSL column vectors; transposed here into rows.
const SRGB_TO_2020 = [0.6274, 0.3293, 0.0433, 0.0691, 0.9195, 0.0113, 0.0164, 0.088, 0.8956];
const REC2020_TO_SRGB = [1.6605, -0.5876, -0.0728, -0.1246, 1.1329, -0.0083, -0.0182, -0.1006, 1.1187];
const AGX_INSET = [0.856627153315983, 0.0951212405381588, 0.0482516061458583, 0.137318972929847, 0.761241990602591, 0.101439036467562, 0.11189821299995, 0.0767994186031903, 0.811302368396859];
const AGX_OUTSET = [1.1271005818144368, -0.11060664309660323, -0.016493938717834573, -0.1413297634984383, 1.157823702216272, -0.016493938717834257, -0.14132976349843826, -0.11060664309660294, 1.2519364065950405];
const AGX_MIN_EV = -12.47393;
const AGX_MAX_EV = 4.026069;

const rrtOdt = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);

function aces(r, g, b) {
  const [x, y, z] = mul3(ACES_IN, r / 0.6, g / 0.6, b / 0.6);
  return mul3(ACES_OUT, rrtOdt(x), rrtOdt(y), rrtOdt(z)).map(clamp01);
}

function agxContrast(x) {
  const x2 = x * x;
  const x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

function agx(r, g, b) {
  let c = mul3(AGX_INSET, ...mul3(SRGB_TO_2020, r, g, b));
  c = c.map((v) => agxContrast(clamp01((Math.log2(Math.max(v, 1e-10)) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV))));
  c = mul3(AGX_OUTSET, ...c).map((v) => Math.pow(Math.max(0, v), 2.2));
  return mul3(REC2020_TO_SRGB, ...c).map(clamp01);
}

function neutral(r, g, b) {
  const start = 0.8 - 0.04;
  const desat = 0.15;
  const x = Math.min(r, g, b);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  r -= offset;
  g -= offset;
  b -= offset;
  const peak = Math.max(r, g, b);
  if (peak < start) return [r, g, b].map(clamp01);
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  const k = newPeak / peak;
  r *= k;
  g *= k;
  b *= k;
  const t = 1 - 1 / (desat * (peak - newPeak) + 1);
  return [r + (newPeak - r) * t, g + (newPeak - g) * t, b + (newPeak - b) * t].map(clamp01);
}

/**
 * Tone-maps one linear color. `exposure` is a linear factor (exposureScale(ev)).
 * @returns {number[]} linear display-referred RGB in 0..1 (encode with linearToSrgb)
 */
export function toneMap(name, r, g, b, exposure = 1) {
  r *= exposure;
  g *= exposure;
  b *= exposure;
  switch (name) {
    case "agx":
      return agx(r, g, b);
    case "neutral":
      return neutral(r, g, b);
    case "aces":
      return aces(r, g, b);
    case "reinhard":
      return [r / (1 + r), g / (1 + g), b / (1 + b)].map(clamp01);
    default:
      return [clamp01(r), clamp01(g), clamp01(b)];
  }
}

/**
 * Resolves an accumulated linear HDR buffer (RGBA floats, summed over `divisor` frames) to sRGB RGBA bytes. With
 * `transparent`, alpha is kept (and color is un-premultiplied by nothing: frames are rendered straight, not premultiplied).
 * @param {Float32Array} hdr
 * @param {number} width
 * @param {number} height
 * @param {{ tone?: string, exposure?: number, divisor?: number, transparent?: boolean, flipY?: boolean }} [o]
 */
export function resolveToRgba8(hdr, width, height, { tone = "agx", exposure = 0, divisor = 1, transparent = false, flipY = false } = {}) {
  const out = new Uint8ClampedArray(width * height * 4);
  const k = exposureScale(exposure);
  const inv = 1 / Math.max(1, divisor);
  for (let y = 0; y < height; y++) {
    const sy = flipY ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const i = (sy * width + x) * 4;
      const o = (y * width + x) * 4;
      const [r, g, b] = toneMap(tone, hdr[i] * inv, hdr[i + 1] * inv, hdr[i + 2] * inv, k);
      out[o] = Math.round(linearToSrgb(r) * 255);
      out[o + 1] = Math.round(linearToSrgb(g) * 255);
      out[o + 2] = Math.round(linearToSrgb(b) * 255);
      out[o + 3] = transparent ? Math.round(clamp01(hdr[i + 3] * inv) * 255) : 255;
    }
  }
  return out;
}
