// Environments: HDRI, procedural sky, gradient or color → image-based lighting and background
// (docs/concepts/world-studio.md §3.5, §4.3).
//
// Every environment becomes an equirectangular linear float image: HDRIs are decoded by the pure readers
// (engine/world/formats/hdr.js, exr.js), the sky, the gradient, the plain color and the default studio (used when a
// scene has no environment) are generated here on the CPU (small: 256 × 128). three.js prefilters the image (PMREM)
// when it is assigned to `scene.environment`. Background modes: "env" (the image), "blur" (the image, blurred by
// `blur`), "color" (the entry's color) and "transparent" (nothing; captures keep alpha).
//
// The generators are pure (no three.js), tested in Node.
//
// Public API
//   decodeEnvImage(media) → { width, height, data }            media: { mime, bytes }
//   skyImage(sky, w = 256, h = 128) / gradientImage(stops, w, h) / colorImage(hex) / studioImage(w, h)
//   envImage(entry, model) → { width, height, data }            the image of an env entry (null → studio)
//   createEnvironment(THREE) → { apply(scene, entry, model), stats(), dispose() }
import { readHdr } from "../../engine/world/formats/hdr.js";
import { readExr } from "../../engine/world/formats/exr.js";
import { hexToLinear } from "../../engine/world/tonemap.js";

/** Decodes an HDR or EXR media entry (its `bytes`). */
export function decodeEnvImage(media) {
  if (!(media?.bytes instanceof Uint8Array)) throw new Error("The environment image has no data.");
  if (media.mime === "image/x-exr") return readExr(media.bytes);
  if (media.mime === "image/vnd.radiance") return readHdr(media.bytes);
  throw new Error(`Environment images must be Radiance HDR or OpenEXR, not ${media.mime}.`);
}

/** Direction of an equirectangular pixel center (+Y up, u = 0.5 is +X and 0.25 is −Z, as three.js maps it: equirectUV). */
function dir(x, y, w, h) {
  const phi = ((x + 0.5) / w) * 2 * Math.PI - Math.PI;
  const theta = ((y + 0.5) / h) * Math.PI;
  return [Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
}

function image(w, h, fn) {
  const data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = fn(dir(x, y, w, h), x, y);
      data.set([c[0], c[1], c[2], 1], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

/** A plain color. */
export const colorImage = (hex) => image(8, 4, () => hexToLinear(hex || "#202024"));

/** A vertical gradient from `stops` ([{ at: 0 (bottom) … 1 (top), color }]). */
export function gradientImage(stops, w = 64, h = 32) {
  const s = (Array.isArray(stops) && stops.length ? stops : [{ at: 0, color: "#1a1a1e" }, { at: 1, color: "#6a7080" }]).slice().sort((a, b) => a.at - b.at).map((x) => ({ at: x.at, c: hexToLinear(x.color) }));
  return image(w, h, (d) => {
    const t = (d[1] + 1) / 2;
    if (t <= s[0].at) return s[0].c;
    for (let i = 1; i < s.length; i++)
      if (t <= s[i].at) {
        const k = (t - s[i - 1].at) / Math.max(1e-6, s[i].at - s[i - 1].at);
        return s[i - 1].c.map((v, j) => v + (s[i].c[j] - v) * k);
      }
    return s[s.length - 1].c;
  });
}

/**
 * A simple analytic daylight sky: a horizon-to-zenith gradient whose color depends on turbidity and sun height, a sun
 * disk with a glow, and a ground color below the horizon. `sky`: { sun: [elevation°, azimuth°], turbidity, ground }.
 */
export function skyImage(sky = {}, w = 256, h = 128) {
  const [elev, azim] = Array.isArray(sky.sun) ? sky.sun : [35, 135];
  const turb = Math.min(10, Math.max(1, Number.isFinite(sky.turbidity) ? sky.turbidity : 3));
  const ground = hexToLinear(sky.ground || "#3a3630");
  const e = elev * (Math.PI / 180);
  const a = azim * (Math.PI / 180);
  const sun = [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
  const day = Math.max(0.05, Math.sin(Math.max(e, 0.02)));
  const zenith = [0.12 + 0.02 * turb, 0.28 + 0.02 * turb, 0.7].map((v) => v * day * 1.5);
  const horizon = [0.75, 0.78, 0.82].map((v, i) => v * day * (1 + 0.04 * turb) * (i === 2 ? 1 : 1 + (1 - day) * 0.6));
  return image(w, h, (d) => {
    if (d[1] < 0) return ground.map((v) => v * day * 0.8);
    const t = Math.pow(1 - d[1], 3);
    const c = zenith.map((z, i) => z + (horizon[i] - z) * t);
    const cos = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2];
    const glow = Math.pow(Math.max(0, cos), 64) * 2 + Math.pow(Math.max(0, cos), 8) * 0.25;
    const disk = cos > 0.99996 ? 400 : 0;
    return c.map((v) => v + (glow + disk) * day);
  });
}

/** The default neutral studio: a soft dark gradient with a large key softbox, a fill and a rim. */
export function studioImage(w = 256, h = 128) {
  const boxes = [
    { d: [-0.5, 0.6, 0.62], size: 0.25, k: 6 },
    { d: [0.75, 0.25, 0.6], size: 0.3, k: 1.6 },
    { d: [0.1, 0.45, -0.9], size: 0.2, k: 3 },
  ].map((b) => {
    const l = Math.hypot(...b.d);
    return { ...b, d: b.d.map((v) => v / l) };
  });
  return image(w, h, (d) => {
    const base = 0.04 + 0.1 * Math.max(0, d[1]) + (d[1] < 0 ? 0.03 : 0);
    let v = base;
    for (const b of boxes) {
      const cos = d[0] * b.d[0] + d[1] * b.d[1] + d[2] * b.d[2];
      if (cos > 1 - b.size * b.size) v += b.k * Math.min(1, (cos - (1 - b.size * b.size)) / (b.size * b.size * 0.2));
    }
    return [v, v, v * 1.02];
  });
}

/** The environment image of an env entry (null gives the default studio). */
export function envImage(entry, model) {
  if (!entry) return studioImage();
  switch (entry.type) {
    case "hdri":
      return decodeEnvImage(model?.media?.[entry.media]);
    case "sky":
      return skyImage(entry.sky || {});
    case "gradient":
      return gradientImage(entry.stops);
    default:
      return colorImage(entry.color);
  }
}

/** The rows of an RGBA float image in reverse order. */
export function bottomUp({ data, width, height }) {
  const out = new Float32Array(data.length);
  const n = width * 4;
  for (let y = 0; y < height; y++) out.set(data.subarray(y * n, (y + 1) * n), (height - 1 - y) * n);
  return out;
}

/**
 * Applies environments to a three.js scene; the texture is rebuilt only when the entry (or its media) changed.
 * @param {any} THREE
 */
export function createEnvironment(THREE) {
  let key = null;
  let texture = null;
  let bytes = 0;
  return {
    apply(scene, entry, model) {
      const media = entry?.type === "hdri" ? model?.media?.[entry.media] : null;
      const k = entry ? JSON.stringify([entry.type, entry.color, entry.stops, entry.sky, entry.media, media?.hash || media?.bytes?.length]) : "studio";
      if (k !== key) {
        texture?.dispose();
        texture = null;
        bytes = 0;
        let img = null;
        try {
          img = envImage(entry, model);
        } catch {
          img = studioImage(); // a broken HDRI never blocks the viewport; the inspector reports the error
        }
        // images start with the top row, textures with the bottom one (flipY does not work the same on both backends)
        texture = new THREE.DataTexture(bottomUp(img), img.width, img.height, THREE.RGBAFormat, THREE.FloatType);
        texture.mapping = THREE.EquirectangularReflectionMapping;
        texture.colorSpace = THREE.LinearSRGBColorSpace;
        texture.minFilter = texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        bytes = img.data.byteLength;
        key = k;
      }
      const intensity = Number.isFinite(entry?.intensity) ? entry.intensity : 1;
      const rot = ((Number.isFinite(entry?.rot) ? entry.rot : 0) * Math.PI) / 180;
      scene.environment = texture;
      scene.environmentIntensity = intensity;
      if (scene.environmentRotation) scene.environmentRotation.set(0, rot, 0);
      const bg = entry?.bg || "env";
      if (bg === "transparent") scene.background = null;
      else if (bg === "color") scene.background = new THREE.Color(entry?.color || "#202024");
      else {
        scene.background = texture;
        scene.backgroundIntensity = intensity;
        scene.backgroundBlurriness = bg === "blur" ? (Number.isFinite(entry?.blur) ? entry.blur : 0.2) : 0;
        if (scene.backgroundRotation) scene.backgroundRotation.set(0, rot, 0);
      }
      return texture;
    },
    stats: () => ({ textures: texture ? 1 : 0, textureBytes: bytes }),
    dispose() {
      texture?.dispose();
      texture = null;
      key = null;
    },
  };
}
