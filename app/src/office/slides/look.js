// Presentation app: the look of objects beyond a plain color. Pure (no DOM), unit tested in tests/office/slides-look.test.js,
// shared by the screen (slide-dom.js), PDF and PNG (render.js) and the PowerPoint and OpenDocument codecs.
//
//   Gradient = { type: "linear" | "radial", angle (degrees, clockwise; 0 = left to right, 90 = top to bottom),
//                stops: [{ at: 0..1, color: "#rrggbb", alpha? }] (2 to 8, sorted) }
//   Shadow   = { x, y, blur (px), alpha 0..1 }, black
//   Path     = { d (absolute M L C Q Z commands), w, h (the box of `d`) }, the outline of shape "path" (icons)
//   Crop     = { l, t, r, b } cut from each side as fractions of the picture (0..0.95)
//
//   radius   = corners of a rounded rectangle as a share of its shorter side, 0..0.5 (default 0.167)
//   part     = "deco" | "item": added by a layout suggestion (suggest.js), replaced by the next one
//   ends     = "end" | "start" | "both", the arrowheads of a line
//
//   normLook(e, type) → the optional look keys of an element: gradient, opacity, shadow, dash, path, crop, mask, group
//   outline(e) → display-list path commands of an element in its own box (0..w, 0..h)
//   gradientLine(g, w, h) → { x0, y0, x1, y1 } | { cx, cy, r }      gradientPaint(g, w, h) → display-list Paint
//   gradientCss(g) → CSS image

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, d = 0) => (Number.isFinite(+v) && v !== null && v !== "" ? +v : d);
const hex = (v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
const r2 = (v) => Math.round(v * 100) / 100;

export const DASHES = ["dash", "dot"];
/** Where a line has arrowheads. */
export const ENDS = ["end", "start", "both"];
/** Closed shapes, in the order menus show them, then line and path (icons). */
export const SHAPES = ["rect", "roundRect", "pill", "ellipse", "triangle", "diamond", "pentagon", "hexagon", "octagon", "star", "heart", "cloud", "speech", "parallelogram", "trapezoid", "plus", "ring", "chevron", "arrow", "doubleArrow", "line", "path"];
export const MASKS = SHAPES.filter((s) => s !== "line" && s !== "path" && s !== "rect");

// ---------------------------------------------------------------- normalizing

export function normGradient(g) {
  if (!g || !Array.isArray(g.stops)) return null;
  const stops = g.stops.map((s) => ({ at: r2(clamp(num(s?.at), 0, 1)), color: hex(s?.color), ...(num(s?.alpha, 1) < 1 ? { alpha: r2(clamp(num(s.alpha, 1), 0, 1)) } : {}) })).filter((s) => s.color).sort((a, b) => a.at - b.at).slice(0, 8);
  if (stops.length < 2) return null;
  return { type: g.type === "radial" ? "radial" : "linear", angle: ((Math.round(num(g.angle, 90)) % 360) + 360) % 360, stops };
}

export function normCrop(c) {
  if (!c) return null;
  const v = Object.fromEntries(["l", "t", "r", "b"].map((k) => [k, Math.round(clamp(num(c[k]), 0, 0.95) * 10000) / 10000]));
  if (v.l + v.r > 0.98 || v.t + v.b > 0.98 || !(v.l || v.t || v.r || v.b)) return null;
  return v;
}

const PATH_MAX = 60000;
export function normPath(p) {
  if (typeof p?.d !== "string" || p.d.length > PATH_MAX || !/^\s*M[MLCQZ\d\s.,e-]*$/.test(p.d)) return null;
  const w = num(p.w), h = num(p.h);
  return w > 0 && h > 0 && parsePath(p.d).length > 1 ? { d: p.d, w, h } : null;
}

export function normLook(e, type) {
  const out = {};
  const box = type === "text" || type === "shape";
  if (box) {
    const g = normGradient(e.gradient);
    if (g) out.gradient = g;
    if (type === "shape" && e.shape === "path") {
      const p = normPath(e.path);
      if (p) out.path = p;
    }
  }
  if (type === "image") {
    const crop = normCrop(e.crop);
    if (crop) out.crop = crop;
    if (MASKS.includes(e.mask)) out.mask = e.mask;
  }
  if ((box || type === "image") && DASHES.includes(e.dash)) out.dash = e.dash;
  if (type === "shape" && e.shape === "line" && ENDS.includes(e.ends)) out.ends = e.ends;
  if ((e.shape === "roundRect" || out.mask === "roundRect") && Number.isFinite(e.radius)) out.radius = r2(clamp(e.radius, 0, 0.5));
  const op = clamp(num(e.opacity, 1), 0, 1);
  if (op < 1) out.opacity = r2(op);
  if (e.shadow && typeof e.shadow === "object") {
    const s = { x: r2(clamp(num(e.shadow.x), -200, 200)), y: r2(clamp(num(e.shadow.y, 4), -200, 200)), blur: r2(clamp(num(e.shadow.blur, 12), 0, 200)), alpha: r2(clamp(num(e.shadow.alpha, 0.25), 0, 1)) };
    if (s.alpha) out.shadow = s;
  }
  if (e.part === "deco" || e.part === "item") out.part = e.part;
  if (typeof e.group === "string" && e.group) out.group = e.group.slice(0, 64);
  if (typeof e.twin === "string" && e.twin) out.twin = e.twin.slice(0, 64);
  return out;
}

// ---------------------------------------------------------------- outlines

const poly = (pts) => [...pts.map(([x, y], i) => [i ? "L" : "M", x, y]), ["Z"]];
/** Points of a regular polygon stretched to the box, the first one at the top. */
function regular(n, w, h, inner = 0) {
  const k = inner ? n * 2 : n;
  const raw = Array.from({ length: k }, (_, i) => {
    const a = (i / k) * Math.PI * 2 - Math.PI / 2;
    const r = inner && i % 2 ? inner : 1;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sx = w / (Math.max(...xs) - x0), sy = h / (Math.max(...ys) - y0);
  return poly(raw.map(([x, y]) => [(x - x0) * sx, (y - y0) * sy]));
}

const K = 0.5523;
const oval = (x, y, w, h, back = false) => {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  const p = [[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]];
  if (back) return [["M", ...p[0]], ["C", cx + rx, cy - ry * K, cx + rx * K, cy - ry, ...p[3]], ["C", cx - rx * K, cy - ry, cx - rx, cy - ry * K, ...p[2]], ["C", cx - rx, cy + ry * K, cx - rx * K, cy + ry, ...p[1]], ["C", cx + rx * K, cy + ry, cx + rx, cy + ry * K, ...p[0]], ["Z"]];
  return [["M", ...p[0]], ["C", cx + rx, cy + ry * K, cx + rx * K, cy + ry, ...p[1]], ["C", cx - rx * K, cy + ry, cx - rx, cy + ry * K, ...p[2]], ["C", cx - rx, cy - ry * K, cx - rx * K, cy - ry, ...p[3]], ["C", cx + rx * K, cy - ry, cx + rx, cy - ry * K, ...p[0]], ["Z"]];
};
function rounded(w, h, r, y1 = h, tail = null) {
  const c = r * (1 - K);
  return [["M", r, 0], ["L", w - r, 0], ["C", w - c, 0, w, c, w, r], ["L", w, y1 - r], ["C", w, y1 - c, w - c, y1, w - r, y1], ...(tail || []), ["L", r, y1], ["C", c, y1, 0, y1 - c, 0, y1 - r], ["L", 0, r], ["C", 0, c, c, 0, r, 0], ["Z"]];
}
const scaled = (cmds, sx, sy) => cmds.map(([c, ...a]) => [c, ...a.map((v, i) => v * (i % 2 ? sy : sx))]);
// drawn in a unit box
const HEART = [["M", 0.5, 1], ["C", 0.2, 0.75, 0, 0.55, 0, 0.3], ["C", 0, 0.12, 0.13, 0, 0.28, 0], ["C", 0.38, 0, 0.46, 0.06, 0.5, 0.16], ["C", 0.54, 0.06, 0.62, 0, 0.72, 0], ["C", 0.87, 0, 1, 0.12, 1, 0.3], ["C", 1, 0.55, 0.8, 0.75, 0.5, 1], ["Z"]];
const CLOUD = [["M", 0.24, 1], ["C", 0.1, 1, 0, 0.88, 0, 0.72], ["C", 0, 0.57, 0.08, 0.46, 0.19, 0.44], ["C", 0.2, 0.18, 0.34, 0, 0.52, 0], ["C", 0.66, 0, 0.77, 0.11, 0.81, 0.29], ["C", 0.92, 0.31, 1, 0.46, 1, 0.64], ["C", 1, 0.85, 0.9, 1, 0.77, 1], ["Z"]];

/** Corner radius of a rounded rectangle as a share of its shorter side, unless `radius` says otherwise. */
export const ROUND = 0.16667;

/** Outline of a shape in a w×h box as display-list path commands. */
export function shapePath(shape, w, h, path = null, radius = ROUND) {
  const m = Math.min(w, h);
  switch (shape) {
    case "ellipse": return oval(0, 0, w, h);
    case "roundRect": return rounded(w, h, m * radius);
    case "pill": return rounded(w, h, m / 2);
    case "triangle": return poly([[w / 2, 0], [w, h], [0, h]]);
    case "diamond": return poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
    case "pentagon": return regular(5, w, h);
    case "hexagon": {
      const q = Math.min(w / 2, m * 0.29);
      return poly([[q, 0], [w - q, 0], [w, h / 2], [w - q, h], [q, h], [0, h / 2]]);
    }
    case "octagon": {
      const q = m * 0.29289;
      return poly([[q, 0], [w - q, 0], [w, q], [w, h - q], [w - q, h], [q, h], [0, h - q], [0, q]]);
    }
    case "star": return regular(5, w, h, 0.382);
    case "heart": return scaled(HEART, w, h);
    case "cloud": return scaled(CLOUD, w, h);
    case "speech": {
      const y1 = h * 0.8;
      return rounded(w, h, Math.min(w, y1) * 0.16667, y1, [["L", w * 0.42, y1], ["L", w * 0.2, h], ["L", w * 0.24, y1]]);
    }
    case "parallelogram": return poly([[Math.min(w, m * 0.25), 0], [w, 0], [w - Math.min(w, m * 0.25), h], [0, h]]);
    case "trapezoid": return poly([[Math.min(w / 2, m * 0.25), 0], [w - Math.min(w / 2, m * 0.25), 0], [w, h], [0, h]]);
    case "plus": {
      const q = m * 0.25;
      return poly([[q, 0], [w - q, 0], [w - q, q], [w, q], [w, h - q], [w - q, h - q], [w - q, h], [q, h], [q, h - q], [0, h - q], [0, q], [q, q]]);
    }
    case "ring": return [...oval(0, 0, w, h), ...oval(m * 0.25, m * 0.25, w - m * 0.5, h - m * 0.5, true)];
    case "chevron": {
      const q = Math.min(w, m * 0.5);
      return poly([[0, 0], [w - q, 0], [w, h / 2], [w - q, h], [0, h], [q, h / 2]]);
    }
    case "arrow": {
      const q = Math.min(w * 0.5, h);
      return poly([[0, h * 0.25], [w - q, h * 0.25], [w - q, 0], [w, h / 2], [w - q, h], [w - q, h * 0.75], [0, h * 0.75]]);
    }
    case "doubleArrow": {
      const q = Math.min(w * 0.4, h / 2);
      return poly([[0, h / 2], [q, 0], [q, h * 0.25], [w - q, h * 0.25], [w - q, 0], [w, h / 2], [w - q, h], [w - q, h * 0.75], [q, h * 0.75], [q, h]]);
    }
    case "line": return [["M", 0, 0], ["L", w, h]];
    case "path": return path ? scaled(parsePath(path.d), w / path.w, h / path.h) : poly([[0, 0], [w, 0], [w, h], [0, h]]);
    default: return poly([[0, 0], [w, 0], [w, h], [0, h]]);
  }
}

const ARGS = { M: 2, L: 2, C: 6, Q: 4, Z: 0 };
/** "M0 0L10 0Z" → path commands; repeated coordinates continue a command, anything broken ends the path. */
export function parsePath(d) {
  const out = [];
  for (const m of String(d).matchAll(/([MLCQZ])([^MLCQZ]*)/g)) {
    const n = ARGS[m[1]];
    if (!n) {
      out.push(["Z"]);
      continue;
    }
    const v = (m[2].match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) || []).map(Number);
    if (v.length < n || v.length % n) return out;
    for (let i = 0; i < v.length; i += n) out.push([i && m[1] === "M" ? "L" : m[1], ...v.slice(i, i + n)]);
  }
  return out;
}

/** The outline an element is filled, clipped and cast a shadow with. */
export const outline = (e) => (e.type === "image" ? shapePath(e.mask || "rect", e.w, e.h, null, e.radius) : shapePath(e.type === "shape" ? e.shape : "rect", e.w, e.h, e.path, e.radius));

/** The arrowheads of a line (closed triangles in its stroke color), or null. */
export function arrowHeads(e) {
  if (e.shape !== "line" || !e.ends || !e.strokeWidth) return null;
  const len = Math.hypot(e.w, e.h) || 1;
  const ux = e.w / len, uy = e.h / len;
  const size = Math.max(6, e.strokeWidth * 3.5);
  const tip = (x, y, dir) => {
    const bx = x - ux * size * dir, by = y - uy * size * dir;
    return poly([[x + ux * e.strokeWidth * dir, y + uy * e.strokeWidth * dir], [bx - uy * size * 0.5, by + ux * size * 0.5], [bx + uy * size * 0.5, by - ux * size * 0.5]]);
  };
  return [...(e.ends === "start" ? [] : tip(e.w, e.h, 1)), ...(e.ends === "end" ? [] : tip(0, 0, -1))];
}

/** Where the whole picture lies relative to the element's box when a part of it is cropped away. */
export function cropBox(e) {
  const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
  const w = e.w / (1 - c.l - c.r), h = e.h / (1 - c.t - c.b);
  return { x: -c.l * w || 0, y: -c.t * h || 0, w, h };
}

/** The crop that fills a box of the given size with a picture of nw×nh pixels, without distortion, centered. */
export function coverCrop(nw, nh, w, h) {
  if (!(nw > 0 && nh > 0 && w > 0 && h > 0)) return null;
  const a = nw / nh, b = w / h;
  const cut = a > b ? (1 - b / a) / 2 : (1 - a / b) / 2;
  return normCrop(a > b ? { l: cut, r: cut } : { t: cut, b: cut });
}

// ---------------------------------------------------------------- gradients and strokes

/** A gradient's geometry in a w×h box; linear lines are as long as CSS and PowerPoint draw them (corner to corner). */
export function gradientLine(g, w, h) {
  if (g.type === "radial") return { cx: w / 2, cy: h / 2, r: Math.hypot(w, h) / 2 };
  const a = (g.angle * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const l = (Math.abs(w * c) + Math.abs(h * s)) / 2;
  return { x0: w / 2 - c * l, y0: h / 2 - s * l, x1: w / 2 + c * l, y1: h / 2 + s * l };
}
export const gradientPaint = (g, w, h) => ({ type: g.type, ...gradientLine(g, w, h), stops: g.stops.map((s) => ({ o: s.at, color: s.color, alpha: s.alpha ?? 1 })) });
export function gradientCss(g) {
  const stops = g.stops.map((s) => `${s.alpha == null ? s.color : `${s.color}${Math.round(s.alpha * 255).toString(16).padStart(2, "0")}`} ${r2(s.at * 100)}%`).join(", ");
  return g.type === "radial" ? `radial-gradient(farthest-corner at center, ${stops})` : `linear-gradient(${g.angle + 90}deg, ${stops})`;
}
/** Dash lengths of a line of this width, or null. */
export const dashArray = (dash, width) => (dash === "dash" ? [width * 4, width * 3] : dash === "dot" ? [width, width * 2] : null);

/** Halfway between two colors (t = 0 → a, 1 → b). */
export function mixColor(a, b, t) {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}
/** Perceived brightness 0..1. */
export const luma = (c) => {
  const v = parseInt(String(c || "#ffffff").slice(1), 16);
  return (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255;
};
/** Contrast of two colors as WCAG measures it, 1 to 21. */
export function contrast(a, b) {
  const l = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const x = l(a), y = l(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** White or near-black, whichever reads better on `c`; white wins as soon as it reads well. */
export const inkOn = (c) => (!c || contrast("#ffffff", c) >= 4.5 || contrast("#ffffff", c) >= contrast("#111827", c) ? "#ffffff" : "#111827");

// ---------------------------------------------------------------- pictures in frames

/**
 * The crop of a picture (nw×nh pixels) whose frame gets the size w×h by dragging one side: the picture keeps its
 * scale and never distorts; it grows only when the frame would show more than there is.
 */
export function refitCrop(e, nw, nh, w, h) {
  if (!(nw > 0 && nh > 0 && w > 0 && h > 0)) return e.crop || null;
  const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
  const s = Math.max(e.w / ((1 - c.l - c.r) * nw), e.h / ((1 - c.t - c.b) * nh));
  const k = Math.min(1, (nw * s) / w, (nh * s) / h);
  const fw = Math.min(1, ((w * k) / s) / nw), fh = Math.min(1, ((h * k) / s) / nh);
  const at = (mid, f) => clamp(mid - f / 2, 0, 1 - f);
  const l = at((c.l + 1 - c.r) / 2, fw), t = at((c.t + 1 - c.b) / 2, fh);
  return normCrop({ l, t, r: 1 - fw - l, b: 1 - fh - t });
}

/** The crop when the frame's sides move to L, T, R, B (px in the old frame) while the picture stays in place. */
export function cropSides(e, { L = 0, T = 0, R = e.w, B = e.h }) {
  const f = cropBox(e);
  // a mirrored object shows its picture mirrored, so its sides swap
  const [l0, r0] = e.flipH ? [e.w - R, e.w - L] : [L, R];
  const [t0, b0] = e.flipV ? [e.h - B, e.h - T] : [T, B];
  return normCrop({ l: (l0 - f.x) / f.w, r: (f.x + f.w - r0) / f.w, t: (t0 - f.y) / f.h, b: (f.y + f.h - b0) / f.h });
}

/** The crop after moving the picture by dx, dy (px on the slide) inside its frame. */
export function cropShift(e, dx, dy) {
  const f = cropBox(e);
  const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
  const sx = clamp((e.flipH ? -dx : dx) / f.w, -c.r, c.l), sy = clamp((e.flipV ? -dy : dy) / f.h, -c.b, c.t);
  return normCrop({ l: c.l - sx, r: c.r + sx, t: c.t - sy, b: c.b + sy });
}
