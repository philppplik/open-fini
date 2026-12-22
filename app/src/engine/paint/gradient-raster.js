// Gradients rendered into RGBA pixels with the shared model (engine/paint/gradient.js): the Pixel Gradient tool
// (every shape, many stops, optional ordered dithering against banding) and the SVG backend's conic fallback image.
// Pure: no DOM. Tested in tests/vector/gradient-model.test.js.
//
//   gradientT(shape, geo) → (x, y) → t        ramp parameter of a point (not clamped: spread applies later)
//     shape  "linear" | "reflected" | "diamond" | "radial" | "conic"
//     geo    { p0: [x, y], p1: [x, y], focal?: [x, y] } (radial: center p0, radius |p1 − p0|; conic: center p0, start
//            angle toward p1; reflected and diamond: mirrored around p0) or, for conic, { cx, cy, angle } in radians
//   renderGradient(g, { width, height, shape, geo, dither?, transform? }) → { width, height, data: Uint8ClampedArray }
//     transform  pixel (x + 0.5, y + 0.5) → gradient space [a, b, c, d, e, f] (default identity)
import { gradientLut, spreadT } from "./gradient.js";

const TAU = Math.PI * 2;
// 8 × 8 Bayer matrix, values 0..63
const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];

export function gradientT(shape, geo) {
  if (shape === "conic" && geo.cx !== undefined) {
    const { cx, cy } = geo;
    const a0 = geo.angle || 0;
    return (x, y) => {
      let a = Math.atan2(y - cy, x - cx) - a0;
      a -= TAU * Math.floor(a / TAU);
      return a / TAU;
    };
  }
  const [x0, y0] = geo.p0;
  const [x1, y1] = geo.p1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  switch (shape) {
    case "reflected":
      return (x, y) => Math.abs((x - x0) * ux + (y - y0) * uy) / len;
    case "diamond":
      return (x, y) => {
        const px = x - x0;
        const py = y - y0;
        return (Math.abs(px * ux + py * uy) + Math.abs(-px * uy + py * ux)) / len;
      };
    case "radial": {
      const f = geo.focal;
      if (!f || (Math.abs(f[0] - x0) < 1e-9 && Math.abs(f[1] - y0) < 1e-9)) return (x, y) => Math.hypot(x - x0, y - y0) / len;
      // focal point f (radius 0) to the circle (p0, len): solve |q − t·d| = t·len for q = p − f, d = p0 − f
      let fx = f[0];
      let fy = f[1];
      const fd = Math.hypot(fx - x0, fy - y0);
      if (fd > len * 0.99) {
        const k = (len * 0.99) / fd; // keep the focal point inside the circle
        fx = x0 + (fx - x0) * k;
        fy = y0 + (fy - y0) * k;
      }
      const ddx = x0 - fx;
      const ddy = y0 - fy;
      const A = ddx * ddx + ddy * ddy - len * len; // < 0: focus inside
      return (x, y) => {
        const qx = x - fx;
        const qy = y - fy;
        const qd = qx * ddx + qy * ddy;
        const qq = qx * qx + qy * qy;
        const disc = qd * qd - A * qq;
        return (qd - Math.sqrt(Math.max(0, disc))) / A;
      };
    }
    case "conic": {
      const a0 = Math.atan2(dy, dx);
      return (x, y) => {
        let a = Math.atan2(y - y0, x - x0) - a0;
        a -= TAU * Math.floor(a / TAU);
        return a / TAU;
      };
    }
    default:
      return (x, y) => ((x - x0) * ux + (y - y0) * uy) / len;
  }
}

/** Renders gradient `g` (stops, steps, spread, space) into a new RGBA image. */
export function renderGradient(g, { width, height, shape = g.type || "linear", geo, dither = false, transform = null }) {
  const W = Math.max(1, width | 0);
  const H = Math.max(1, height | 0);
  const N = 1024;
  const lut = gradientLut(g, N);
  const tAt = gradientT(shape, geo);
  const spread = g.spread;
  const data = new Uint8ClampedArray(W * H * 4);
  const m = transform || [1, 0, 0, 1, 0, 0];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = x + 0.5;
      const sy = y + 0.5;
      const gx = m[0] * sx + m[2] * sy + m[4];
      const gy = m[1] * sx + m[3] * sy + m[5];
      const t = spreadT(tAt(gx, gy), spread);
      const j = Math.round(t * (N - 1)) * 4;
      const i = (y * W + x) * 4;
      // ordered dithering: ±½ of a level, in a pattern the eye averages out (removes banding in slow ramps)
      const d = dither ? (BAYER[((y & 7) << 3) | (x & 7)] + 0.5) / 64 - 0.5 : 0;
      data[i] = lut[j] + d;
      data[i + 1] = lut[j + 1] + d;
      data[i + 2] = lut[j + 2] + d;
      data[i + 3] = lut[j + 3] * 255 + d;
    }
  }
  return { width: W, height: H, data };
}

/**
 * A conic display-list paint (stops already expanded, `box` = the area to cover) as an image for renderers without
 * conic gradients (SVG): → { width, height, data, x, y, w, h } (the image spans x, y, w, h), null without a box.
 */
export function conicImage(paint, maxSide = 512) {
  const b = paint?.box;
  if (!b || !(b.w > 0) || !(b.h > 0) || !Array.isArray(paint.stops) || !paint.stops.length) return null;
  const s = Math.min(4, maxSide / Math.max(b.w, b.h));
  const img = renderGradient({ stops: paint.stops }, {
    width: Math.ceil(b.w * s),
    height: Math.ceil(b.h * s),
    shape: "conic",
    geo: { cx: paint.cx, cy: paint.cy, angle: paint.angle || 0 },
    transform: [1 / s, 0, 0, 1 / s, b.x, b.y],
  });
  return { ...img, x: b.x, y: b.y, w: b.w, h: b.h };
}
