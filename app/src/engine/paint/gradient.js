// The shared gradient model of Vector and Layout fills and strokes, Pixel's Gradient tool and Proto fills
// (docs/file-format.md ▸ Gradients). Pure: no DOM. Tested in tests/vector/gradient-model.test.js.
//
// A gradient paint is { type: "linear" | "radial" | "conic", <geometry>, stops, steps?, spread?, space? }:
//   stops   [{ o, color, alpha, mid?, ease?, cmyk?, spot? }] sorted by `o` (0..1). `mid` (0.02..0.98, default 0.5) is
//           where the blend from this stop to the next is half way; `ease: "smooth"` eases that blend in and out.
//           Proto writes `at` instead of `o` and #rrggbbaa colors; every helper here accepts both spellings.
//   steps   absent or 0: smooth; n ≥ 2: n hard color bands sampled evenly from the ramp (first band = first color)
//   spread  "pad" (default) | "repeat" | "reflect": what the ramp does beyond its ends
//   space   "srgb" (default) | "linear" (linear-light RGB) | "oklab": the color space colors blend in
// Geometry stays where each studio keeps it (Vector: unit-box points, Proto: CSS angle and center).
//
// Renderers that only know plain linear blending of sorted stops (Canvas 2D, SVG, PDF) receive `expandStops`: hard
// stops for steps, dense samples for midpoints, easing and other color spaces, and repeated periods for
// repeat/reflect over the parameter range the shape covers (`spreadRange`).

export const SPREADS = Object.freeze(["pad", "repeat", "reflect"]);
export const SPACES = Object.freeze(["srgb", "linear", "oklab"]);
export const MAX_STEPS = 64;
/** Most stops `expandStops` returns (PDF stitching functions and SVG stay small). */
export const MAX_EXPANDED = 160;
const SAMPLES = 12; // samples per stop segment when the blend is not linear in sRGB

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const hex2 = (v) => {
  const n = Math.max(0, Math.min(255, Math.round(v)));
  return (n < 16 ? "0" : "") + n.toString(16);
};
export const toHex = (r, g, b) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** "#rgb", "#rgba", "#rrggbb", "#rrggbbaa" → [r, g, b, a] (0..255, a 0..1); null for anything else. */
export function parseHex(c) {
  if (typeof c !== "string") return null;
  let s = c.trim().toLowerCase();
  if (s[0] !== "#") return null;
  s = s.slice(1);
  if (s.length === 3 || s.length === 4) s = [...s].map((ch) => ch + ch).join("");
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) return null;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), s.length === 8 ? parseInt(s.slice(6, 8), 16) / 255 : 1];
}

/** The position of a stop (`o`, or Proto's `at`). */
export const stopPos = (s) => clamp01(num(s?.o, num(s?.at, 0)));

const isPlainStop = (s) => (s.mid === undefined || Math.abs(s.mid - 0.5) < 1e-6) && (!s.ease || s.ease === "linear");

/** Does the gradient need more than linear sRGB blending of its stops (steps, midpoints, easing, spread, space)? */
export function isPlainGradient(g) {
  if (!g || !Array.isArray(g.stops)) return true;
  if (g.steps >= 2 || (g.spread && g.spread !== "pad") || (g.space && g.space !== "srgb")) return false;
  return g.stops.every((s) => !s || isPlainStop(s));
}

/**
 * Sanitized stops in the document spelling: [{ o, color: "#rrggbb", alpha, mid?, ease?, cmyk?, spot? }], sorted, at
 * least two. Colors that are not hex (Proto variable bindings) keep their value and alpha 1.
 */
export function normalizeStops(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (!s || typeof s !== "object") continue;
    const p = parseHex(s.color);
    const st = { o: stopPos(s), color: p ? toHex(p[0], p[1], p[2]) : s.color ?? "#000000", alpha: clamp01(num(s.alpha, 1) * (p ? p[3] : 1)) };
    if (typeof s.mid === "number" && Number.isFinite(s.mid) && Math.abs(s.mid - 0.5) > 1e-6) st.mid = Math.min(0.98, Math.max(0.02, s.mid));
    if (s.ease === "smooth") st.ease = "smooth";
    if (Array.isArray(s.cmyk) && s.cmyk.length === 4) st.cmyk = s.cmyk.slice();
    if (typeof s.spot === "string") st.spot = s.spot;
    out.push(st);
  }
  out.sort((a, b) => a.o - b.o);
  if (!out.length) return [{ o: 0, color: "#000000", alpha: 1 }, { o: 1, color: "#ffffff", alpha: 1 }];
  if (out.length === 1) out.push({ ...out[0], o: 1 }), (out[0] = { ...out[0], o: 0 });
  return out;
}

/** A copy of `g` with sanitized stops and options; defaults are left out so documents stay small. */
export function normalizeGradient(g) {
  const out = { ...g, stops: normalizeStops(g?.stops) };
  const steps = Math.round(num(g?.steps, 0));
  if (steps >= 2) out.steps = Math.min(MAX_STEPS, steps);
  else delete out.steps;
  if (SPREADS.includes(g?.spread) && g.spread !== "pad") out.spread = g.spread;
  else delete out.spread;
  if (SPACES.includes(g?.space) && g.space !== "srgb") out.space = g.space;
  else delete out.space;
  return out;
}

// ------------------------------------------------------------------ color spaces

const toLin = (c) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const fromLin = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055);

function linToOklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function oklabToLin(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** sRGB (0..255) → coordinates of `space`. */
function encode(space, r, g, b) {
  if (space === "linear") return [toLin(r), toLin(g), toLin(b)];
  if (space === "oklab") return linToOklab(toLin(r), toLin(g), toLin(b));
  return [r, g, b];
}
function decode(space, c) {
  if (space === "linear") return [fromLin(c[0]), fromLin(c[1]), fromLin(c[2])];
  if (space === "oklab") {
    const l = oklabToLin(c[0], c[1], c[2]);
    return [fromLin(l[0]), fromLin(l[1]), fromLin(l[2])];
  }
  return c;
}

// ------------------------------------------------------------------ sampling

/** The ramp position after `spread` (pad clamps, repeat wraps, reflect mirrors). */
export function spreadT(t, spread) {
  if (!Number.isFinite(t)) return 0;
  if (spread === "repeat") return t - Math.floor(t);
  if (spread === "reflect") {
    const m = t - 2 * Math.floor(t / 2);
    return m > 1 ? 2 - m : m;
  }
  return clamp01(t);
}

/** The ramp position after `steps` (n bands; band k shows the color at k / (n − 1)). */
export function stepT(t, steps) {
  if (!(steps >= 2)) return t;
  return Math.min(steps - 1, Math.floor(t * steps)) / (steps - 1);
}

/** Prepared stops for fast sampling: positions, encoded premultiplied and straight colors, alpha, midpoint exponents. */
const prepCache = new WeakMap(); // stops array → prepared stops (documents replace arrays on edit, so this stays fresh)
function prepare(g) {
  const space = SPACES.includes(g?.space) ? g.space : "srgb";
  const key = Array.isArray(g?.stops) ? g.stops : null;
  const hit = key && prepCache.get(key);
  if (hit && hit.space === space && hit.n === key.length) return hit;
  const stops = normalizeStops(g?.stops).map((s) => {
    const p = parseHex(s.color) || [128, 128, 128, 1];
    const c = encode(space, p[0], p[1], p[2]);
    return { o: s.o, a: s.alpha, u: c, c: [c[0] * s.alpha, c[1] * s.alpha, c[2] * s.alpha], k: s.mid ? Math.log(0.5) / Math.log(s.mid) : 1, smooth: s.ease === "smooth" };
  });
  const P = { space, stops, n: key ? key.length : 0 };
  if (key) prepCache.set(key, P);
  return P;
}

const mix3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

/** [r, g, b, a] (0..255, a 0..1) of the ramp at u (0..1), without spread and steps. */
function ramp(P, u) {
  const s = P.stops;
  if (u <= s[0].o) return out(P, s[0]);
  const last = s[s.length - 1];
  if (u >= last.o) return out(P, last);
  let i = 0;
  while (i < s.length - 2 && u >= s[i + 1].o) i++;
  const A = s[i];
  const B = s[i + 1];
  const span = B.o - A.o;
  let f = span > 0 ? (u - A.o) / span : 1;
  if (A.k !== 1) f = Math.pow(f, A.k);
  if (A.smooth) f = f * f * (3 - 2 * f);
  // premultiplied blending (as CSS does), straight colors where the result is fully transparent
  return out(P, { a: A.a + (B.a - A.a) * f, c: mix3(A.c, B.c, f), u: mix3(A.u, B.u, f) });
}
function out(P, st) {
  const a = st.a;
  const c = decode(P.space, a > 1e-4 ? [st.c[0] / a, st.c[1] / a, st.c[2] / a] : st.u);
  return [Math.max(0, Math.min(255, c[0])), Math.max(0, Math.min(255, c[1])), Math.max(0, Math.min(255, c[2])), Math.max(0, Math.min(1, a))];
}

/** The color of gradient `g` at parameter t (any real number: spread and steps apply) → [r, g, b, a]. */
export function sampleGradient(g, t) {
  const P = prepare(g);
  return ramp(P, stepT(spreadT(t, g?.spread), g?.steps));
}

/** The color at position o of the stops alone (no steps, no spread) as { color, alpha }: new stops take it. */
export function colorAt(g, o) {
  const c = ramp(prepare(g), clamp01(o));
  return { color: toHex(c[0], c[1], c[2]), alpha: Math.round(c[3] * 1000) / 1000 };
}

/** RGBA lookup table of n entries for t in 0..1 (steps applied; spread is applied by the caller). */
export function gradientLut(g, n = 1024) {
  const P = prepare(g);
  const lut = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const c = ramp(P, stepT(i / (n - 1), g?.steps));
    lut.set(c, i * 4);
  }
  return lut;
}

// ------------------------------------------------------------------ expansion for plain renderers

/** Knots [u, r, g, b, a] over 0..1 whose linear interpolation is the ramp (duplicates make hard edges). */
function knots(g) {
  const P = prepare(g);
  const kn = [];
  const push = (u, c) => kn.push([u, c[0], c[1], c[2], c[3]]);
  if (g.steps >= 2) {
    for (let k = 0; k < g.steps; k++) {
      const c = ramp(P, k / (g.steps - 1));
      push(k / g.steps, c);
      push((k + 1) / g.steps, c);
    }
    return kn;
  }
  const s = P.stops;
  const plainBlend = P.space === "srgb";
  if (s[0].o > 0) push(0, ramp(P, 0));
  for (let i = 0; i < s.length; i++) {
    push(s[i].o, out(P, s[i])); // each stop's own color (two stops at one place make a hard edge)
    if (i === s.length - 1) break;
    const A = s[i];
    const B = s[i + 1];
    if (B.o - A.o <= 1e-6) continue;
    if (plainBlend && A.k === 1 && !A.smooth) continue;
    for (let j = 1; j < SAMPLES; j++) {
      // samples gather where the curve is steep: near the stops in the linear and OKLab spaces (gamma), at the start of
      // a blend with an early midpoint
      let f = j / SAMPLES;
      if (!plainBlend) f = 0.5 - 0.5 * Math.cos(Math.PI * f);
      if (A.k < 1) f *= f;
      const u = A.o + (B.o - A.o) * f;
      push(u, ramp(P, u));
    }
  }
  if (s[s.length - 1].o < 1) push(1, ramp(P, 1));
  return kn;
}

const knotStop = (k, o) => ({ o, color: toHex(k[1], k[2], k[3]), alpha: Math.round(k[4] * 10000) / 10000 });

/**
 * Display-list stops ({ o, color, alpha } over 0..1) that reproduce gradient `g` with plain linear blending over the
 * parameter range t0..t1 (wider than 0..1 when repeat/reflect must show more periods; see `spreadRange`).
 * Plain gradients over 0..1 come back unchanged (their CMYK and spot values travel along).
 */
export function expandStops(g, t0 = 0, t1 = 1) {
  const spread = SPREADS.includes(g?.spread) ? g.spread : "pad";
  if (spread === "pad" || !(t1 > t0)) (t0 = 0), (t1 = 1);
  if (isPlainGradient(g) && t0 === 0 && t1 === 1) return Array.isArray(g?.stops) ? g.stops : [];
  const base = knots(g);
  const p0 = Math.floor(t0);
  const p1 = Math.ceil(t1);
  const periods = p1 - p0;
  const res = [];
  const span = t1 - t0;
  if (periods * base.length > MAX_EXPANDED) {
    // very many periods: sample evenly (fine detail cannot show at this density anyway)
    for (let i = 0; i < MAX_EXPANDED; i++) {
      const t = t0 + (span * i) / (MAX_EXPANDED - 1);
      const c = sampleGradient(g, t);
      res.push(knotStop([0, ...c], i / (MAX_EXPANDED - 1)));
    }
    return res;
  }
  const all = [];
  for (let p = p0; p < p1; p++) {
    const mirror = spread === "reflect" && (p & 1) !== 0;
    const list = mirror ? base.map((k) => [1 - k[0], k[1], k[2], k[3], k[4]]).reverse() : base;
    for (const k of list) all.push([p + k[0], k[1], k[2], k[3], k[4]]);
  }
  // clip to t0..t1 (interpolating the boundary colors)
  const lerpK = (a, b, t) => {
    const f = b[0] - a[0] > 0 ? (t - a[0]) / (b[0] - a[0]) : 0;
    return [t, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f, a[4] + (b[4] - a[4]) * f];
  };
  for (let i = 0; i < all.length; i++) {
    const k = all[i];
    if (k[0] < t0) {
      const n = all[i + 1];
      if (n && n[0] > t0) res.push(knotStop(lerpK(k, n, t0), 0));
      continue;
    }
    if (k[0] > t1) {
      const pr = all[i - 1];
      if (pr && pr[0] < t1) res.push(knotStop(lerpK(pr, k, t1), 1));
      break;
    }
    res.push(knotStop(k, (k[0] - t0) / span));
  }
  return res;
}

/**
 * The gradient parameter range a box covers, for repeat/reflect: linear projects the box corners on the gradient
 * line, radial divides the farthest corner distance by the radius. → [t0, t1] (at most 64 periods).
 * @param {object} p a display-list paint (linear: x0, y0, x1, y1; radial: cx, cy, r)
 * @param {{x:number,y:number,w:number,h:number}} box
 */
export function spreadRange(p, box) {
  const C = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]];
  let t0 = 0;
  let t1 = 1;
  if (p.type === "linear") {
    const dx = p.x1 - p.x0;
    const dy = p.y1 - p.y0;
    const l2 = dx * dx + dy * dy;
    if (!(l2 > 0)) return [0, 1];
    for (const [x, y] of C) {
      const t = ((x - p.x0) * dx + (y - p.y0) * dy) / l2;
      t0 = Math.min(t0, t);
      t1 = Math.max(t1, t);
    }
  } else if (p.type === "radial") {
    if (!(p.r > 0)) return [0, 1];
    for (const [x, y] of C) t1 = Math.max(t1, Math.hypot(x - p.cx, y - p.cy) / p.r);
  } else return [0, 1];
  t0 = Math.max(-32, Math.floor(t0 * 1000) / 1000);
  t1 = Math.min(32, Math.ceil(t1 * 1000) / 1000);
  return [t0, t1];
}

/**
 * Applies the model to a display-list paint built from a gradient fill: expanded stops and, for repeat/reflect,
 * geometry stretched over the box (`box`: the shape's bounds in the paint's coordinates). Returns a new paint.
 */
export function resolvePaint(fill, paint, box) {
  if (!paint || paint.type === "solid" || isPlainGradient(fill)) return paint;
  const spread = fill.spread;
  let [t0, t1] = spread === "repeat" || spread === "reflect" ? spreadRange(paint, box || { x: 0, y: 0, w: 0, h: 0 }) : [0, 1];
  const out = { ...paint };
  if (t0 !== 0 || t1 !== 1) {
    if (paint.type === "linear") {
      const dx = paint.x1 - paint.x0;
      const dy = paint.y1 - paint.y0;
      Object.assign(out, { x0: paint.x0 + dx * t0, y0: paint.y0 + dy * t0, x1: paint.x0 + dx * t1, y1: paint.y0 + dy * t1 });
    } else if (paint.type === "radial") {
      t0 = 0;
      out.r = paint.r * t1;
    }
  }
  out.stops = expandStops(fill, t0, t1).map((s) => ({ o: s.o, color: s.color, alpha: s.alpha ?? 1 }));
  return out;
}

// ------------------------------------------------------------------ stop editing

/** Stops with a new one at position o (taking the color there); returns { stops, index }. */
export function addStop(g, o) {
  const at = clamp01(o);
  const c = colorAt(g, at);
  const stops = normalizeStops(g.stops).concat([{ o: at, color: c.color, alpha: c.alpha }]).sort((a, b) => a.o - b.o);
  return { stops, index: stops.findIndex((s) => s.o === at && s.color === c.color) };
}

/** Mirrors the stops (positions and midpoints). */
export function reverseStops(stops) {
  const s = normalizeStops(stops);
  const rev = s.map((st) => ({ ...st, o: 1 - st.o })).reverse();
  // the midpoint of a segment belongs to its left stop: shift them one place and mirror
  for (let i = 0; i < rev.length; i++) {
    const src = s[s.length - 2 - i];
    delete rev[i].mid;
    delete rev[i].ease;
    if (src && i < rev.length - 1) {
      if (src.mid !== undefined) rev[i].mid = 1 - src.mid;
      if (src.ease) rev[i].ease = src.ease;
    }
  }
  return rev;
}

/** Spaces the stops evenly from 0 to 1 (order kept). */
export function distributeStops(stops) {
  const s = normalizeStops(stops);
  return s.map((st, i) => ({ ...st, o: Math.round((i / (s.length - 1)) * 10000) / 10000 }));
}

/** Uses any document gradient fill a plain object written by an older version may hold (o/at, offsets, missing alpha). */
export function migrateGradientFill(f) {
  if (!f || typeof f !== "object" || !["linear", "radial", "conic"].includes(f.type)) return f;
  const stops = (Array.isArray(f.stops) ? f.stops : []).map((s) => (s && typeof s === "object" && s.o === undefined && typeof s.offset === "number" ? { ...s, o: s.offset } : s));
  const n = normalizeGradient({ ...f, stops });
  n.stops = n.stops.map((s) => {
    const { at: _at, offset: _off, ...rest } = s;
    return rest;
  });
  return n;
}
