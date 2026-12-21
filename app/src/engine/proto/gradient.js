// Proto gradient fills and the shared gradient model (engine/paint/gradient.js). Pure.
//
// A Proto gradient fill keeps CSS geometry and spelling:
//   { type: "linear" | "radial" | "conic", stops: [{ at, color, mid?, ease? }], angle?, center?, radius?, steps?, spread?,
//     period?, space?, opacity?, visible? }
//   angle   CSS degrees (linear: the direction, default 180; conic: the start, default 0)
//   center  [x, y] fractions of the box (radial, conic); radius [rx, ry] fractions of the box's width and height
//           (radial; absent: to the farthest corner, the CSS default)
//   period  with spread repeat/reflect: the part of the gradient line one ramp covers (0.01..1, default 0.25)
//
//   toModel(f) → document spelling ({ o, color: "#rrggbb", alpha, … }); fromModel(f, g) → `f` with the stops and options of g
//   gradientCss(f, color) → a CSS gradient; color(index | null, hex) prints a stop's color (null: a computed color)
//   gradientStopList(f) → [{ at, color, index }] plain hard/smooth stops for generators without steps, midpoints and spaces
import { expandStops, isPlainGradient, normalizeGradient, parseHex } from "../paint/gradient.js";

const numOr = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (v) => String(+v.toFixed(3));
const hexA = (color, alpha) => (alpha < 0.9985 ? `${color}${Math.round(alpha * 255).toString(16).padStart(2, "0")}` : color);

export const DEFAULT_PERIOD = 0.25;
export const isGradient = (f) => !!f && (f.type === "linear" || f.type === "radial" || f.type === "conic");
/** The part of the gradient line one ramp covers. */
export const periodOf = (f) => (f.spread === "repeat" || f.spread === "reflect" ? clamp(numOr(f.period, DEFAULT_PERIOD), 0.01, 1) : 1);

/** The stops and options of a fill in the shared model's spelling. */
export function toModel(f) {
  const { stops, steps, spread, space } = normalizeGradient({ stops: f.stops, steps: f.steps, spread: f.spread, space: f.space });
  return { type: f.type, stops, ...(steps ? { steps } : {}), ...(spread ? { spread } : {}), ...(space ? { space } : {}) };
}

/** `f` with the stops and options of model gradient `g`. Untouched variable bindings survive. */
export function fromModel(f, g) {
  const n = normalizeGradient(g);
  const out = { ...f };
  for (const k of ["steps", "spread", "space"]) {
    if (n[k] === undefined) delete out[k];
    else out[k] = n[k];
  }
  if (!out.spread) delete out.period;
  out.stops = n.stops.map((s) => ({
    at: Math.round(s.o * 10000) / 10000,
    color: typeof s.color === "string" ? hexA(s.color, s.alpha) : s.color,
    ...(s.mid !== undefined ? { mid: s.mid } : {}),
    ...(s.ease ? { ease: s.ease } : {}),
  }));
  return out;
}

const sortedStops = (f) =>
  (Array.isArray(f.stops) ? f.stops : [])
    .map((s, index) => ({ at: clamp(numOr(s?.at, 0), 0, 1), color: s?.color, mid: s?.mid, ease: s?.ease, index }))
    .filter((s) => typeof s.color === "string" && parseHex(s.color))
    .sort((a, b) => a.at - b.at);

const expanded = (f) => {
  const m = toModel(f);
  return expandStops({ stops: m.stops, steps: m.steps, space: m.space }).map((s) => ({ at: s.o, color: hexA(s.color, s.alpha ?? 1), index: null }));
};

/** Plain stops: the fill's own ones (with their index, for variable names) or computed ones where the model needs more. */
export function gradientStopList(f) {
  return isPlainGradient({ stops: f.stops, steps: f.steps, space: f.space }) ? sortedStops(f) : expanded(f);
}

export function gradientCss(f, color) {
  if (!isGradient(f)) return null;
  const own = sortedStops(f);
  if (!own.length) return null;
  const spread = f.spread === "repeat" || f.spread === "reflect" ? f.spread : null;
  const period = periodOf(f);
  // steps and easing need computed colors; midpoints are CSS color hints and spaces CSS interpolation methods
  const computed = f.steps >= 2 || own.some((s) => s.ease === "smooth");
  let items = []; // { u, c } stops and { u } hints over 0..1
  if (computed) items = expanded(f).map((s) => ({ u: s.at, c: color(null, s.color) }));
  else
    own.forEach((s, i) => {
      items.push({ u: s.at, c: color(s.index, s.color) });
      const n = own[i + 1];
      if (n && typeof s.mid === "number" && Math.abs(s.mid - 0.5) > 1e-6 && n.at > s.at) items.push({ u: s.at + (n.at - s.at) * clamp(s.mid, 0.02, 0.98) });
    });
  items = items.filter((x) => x.c !== null);
  if (!items.length) return null;
  if (spread) {
    // CSS repeats from the first to the last stop: make one period span exactly 0..1 (reflect: there and back)
    if (items[0].u > 0) items.unshift({ ...items[0], u: 0 });
    if (items[items.length - 1].u < 1) items.push({ ...items[items.length - 1], u: 1 });
    if (spread === "reflect") items = items.concat(items.slice(0, -1).reverse().map((x) => ({ ...x, u: 2 - x.u })));
  }
  const list = items.map((x) => (x.c === undefined ? `${fmt(x.u * period * 100)}%` : `${x.c} ${fmt(x.u * period * 100)}%`)).join(", ");
  const space = computed ? "" : f.space === "oklab" ? " in oklab" : f.space === "linear" ? " in srgb-linear" : "";
  const at = Array.isArray(f.center) ? `${fmt(numOr(f.center[0], 0.5) * 100)}% ${fmt(numOr(f.center[1], 0.5) * 100)}%` : "50% 50%";
  const fn = `${spread ? "repeating-" : ""}${f.type}-gradient`;
  if (f.type === "linear") return `${fn}(${fmt(numOr(f.angle, 180))}deg${space}, ${list})`;
  if (f.type === "conic") return `${fn}(from ${fmt(numOr(f.angle, 0))}deg at ${at}${space}, ${list})`;
  const r = Array.isArray(f.radius) ? `${fmt(Math.max(0.1, numOr(f.radius[0], 0.5) * 100))}% ${fmt(Math.max(0.1, numOr(f.radius[1], 0.5) * 100))}% ` : "";
  return `${fn}(${r}at ${at}${space}, ${list})`;
}

/** The CSS gradient line of a linear fill in a w × h box: [x0, y0, x1, y1]. */
export function linearLine(angle, w, h) {
  const a = (numOr(angle, 180) * Math.PI) / 180;
  const s = Math.sin(a);
  const c = -Math.cos(a);
  const l = (Math.abs(w * s) + Math.abs(h * c)) / 2;
  return [w / 2 - s * l, h / 2 - c * l, w / 2 + s * l, h / 2 + c * l];
}

/** Radii of a radial fill in pixels (absent: CSS farthest-corner of an ellipse). */
export function radialRadii(f, w, h) {
  if (Array.isArray(f.radius)) return [Math.max(0.001, numOr(f.radius[0], 0.5)) * w, Math.max(0.001, numOr(f.radius[1], 0.5)) * h];
  const cx = numOr(f.center?.[0], 0.5);
  const cy = numOr(f.center?.[1], 0.5);
  // the ellipse has the ratio of farthest-side and passes through the farthest corner
  return [Math.max(cx, 1 - cx) * w * Math.SQRT2, Math.max(cy, 1 - cy) * h * Math.SQRT2];
}

/** Parses "in oklab" / "in srgb-linear" out of a gradient's first argument → [rest, space | null]. */
export function takeSpace(arg) {
  const m = /\s*\bin\s+(oklab|srgb-linear|srgb)\b/i.exec(arg);
  if (!m) return [arg, null];
  return [(arg.slice(0, m.index) + arg.slice(m.index + m[0].length)).trim(), { oklab: "oklab", "srgb-linear": "linear" }[m[1].toLowerCase()] || null];
}

