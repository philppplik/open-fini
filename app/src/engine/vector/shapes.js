// Parametric shapes (Figma-style polygons, stars and ellipse arcs plus a shape library): each kind builds a VPath
// (engine/vector/path.js) that fills a w × h box, so a shape can be drawn by dragging a box and stays editable by its
// parameters. Pure. Proto's `vector` layers store one as `shape` and derive their path data from it
// (engine/proto/derive.js); the Vector studio's shape presets (presets.js) reuse the builders.
//
//   SHAPE_KINDS                         the kinds, in the order of the shape library
//   SHAPE_PARAMS[kind]                  { param: { min, max, step, def, unit? } } of the numeric parameters
//   normShape(shape) → shape            fills in defaults, clamps values (unknown kinds → null)
//   shapePath(shape, w, h) → vpath      the outline in the box (0, 0, w, h)
//   CORNER_KINDS                        per-corner styles of the "corners" kind
import { makeNode, ellipsePath, polygonPath, starPath, roundedPolygon, reverseSubpath, rectPath, KAPPA, transformPath, pathBBox, svgDToPath } from "./path.js";

export const SHAPE_KINDS = Object.freeze(["polygon", "star", "arc", "arrow", "cross", "heart", "bubble", "spiral", "corners"]);
export const ARROW_VARIANTS = Object.freeze(["right", "left", "up", "down", "double", "chevron", "pointer", "curved"]);
export const CORNER_KINDS = Object.freeze(["square", "round", "chamfer", "cut", "notch"]);
export const BUBBLE_TAILS = Object.freeze(["bottom-left", "bottom-right", "left", "right", "none"]);

const P = (min, max, step, def, unit) => Object.freeze({ min, max, step, def, ...(unit ? { unit } : {}) });
export const SHAPE_PARAMS = Object.freeze({
  polygon: { sides: P(3, 60, 1, 3), round: P(0, 1000, 1, 0, "px") },
  star: { points: P(3, 60, 1, 5), ratio: P(0.01, 1, 0.01, 0.38), round: P(0, 1000, 1, 0, "px") },
  arc: { start: P(-360, 360, 1, 0, "°"), sweep: P(-360, 360, 1, 360, "°"), ratio: P(0, 0.99, 0.01, 0) },
  arrow: { head: P(0.05, 0.95, 0.01, 0.4), shaft: P(0.05, 1, 0.01, 0.4) },
  cross: { thick: P(0.05, 0.95, 0.01, 0.33), round: P(0, 1000, 1, 0, "px") },
  heart: {},
  bubble: { radius: P(0, 1000, 1, 12, "px"), tail: P(0, 0.5, 0.01, 0.2) },
  spiral: { turns: P(0.5, 20, 0.5, 3), ratio: P(0, 0.9, 0.01, 0.05) },
  corners: {},
});

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A complete, clamped copy of a shape (null for an unknown kind). */
export function normShape(shape) {
  if (!isObj(shape) || !SHAPE_KINDS.includes(shape.kind)) return null;
  const out = { kind: shape.kind };
  for (const [k, p] of Object.entries(SHAPE_PARAMS[shape.kind])) {
    const v = typeof shape[k] === "number" && Number.isFinite(shape[k]) ? shape[k] : p.def;
    out[k] = p.step >= 1 && k !== "round" && k !== "radius" ? Math.round(clamp(v, p.min, p.max)) : clamp(v, p.min, p.max);
  }
  if (shape.kind === "arrow") out.variant = ARROW_VARIANTS.includes(shape.variant) ? shape.variant : "right";
  if (shape.kind === "bubble") out.side = BUBBLE_TAILS.includes(shape.side) ? shape.side : "bottom-left";
  if (shape.kind === "corners") {
    const list = Array.isArray(shape.corners) ? shape.corners : [];
    out.corners = [0, 1, 2, 3].map((i) => {
      const c = isObj(list[i]) ? list[i] : {};
      return { t: CORNER_KINDS.includes(c.t) ? c.t : "round", r: typeof c.r === "number" && Number.isFinite(c.r) ? clamp(c.r, 0, 100000) : 16 };
    });
  }
  return out;
}

const poly = (pts, closed = true) => ({ subpaths: [{ closed, nodes: pts.map(([x, y]) => makeNode(x, y)) }] });
const scalePts = (pts, w, h) => pts.map(([x, y]) => [x * w, y * h]);

/** Arc of an ellipse in the box from `a0` to `a1` (radians) as cubic nodes [{x,y,ix,iy,ox,oy}] (first and last included). */
function arcNodes(cx, cy, rx, ry, a0, a1) {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
  const da = (a1 - a0) / n;
  const k = (4 / 3) * Math.tan(da / 4);
  const nodes = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + da * i;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const node = makeNode(cx + rx * c, cy + ry * s);
    if (i > 0) {
      node.ix = cx + rx * (c + k * s);
      node.iy = cy + ry * (s - k * c);
    }
    if (i < n) {
      node.ox = cx + rx * (c - k * s);
      node.oy = cy + ry * (s + k * c);
    }
    nodes.push(node);
  }
  return nodes;
}

/** Figma-style ellipse arc: start angle and sweep in degrees (clockwise on screen), inner radius ratio. */
function arcPath(w, h, { start, sweep, ratio }) {
  const cx = w / 2;
  const cy = h / 2;
  const full = Math.abs(sweep) >= 360 - 1e-6;
  if (full && ratio <= 0) return ellipsePath(w, h);
  if (full) {
    const outer = ellipsePath(w, h);
    const inner = transformPath(ellipsePath(w * ratio, h * ratio), [1, 0, 0, 1, cx - (w * ratio) / 2, cy - (h * ratio) / 2]);
    reverseSubpath(inner.subpaths[0]);
    return { subpaths: [outer.subpaths[0], inner.subpaths[0]] };
  }
  const a0 = (start * Math.PI) / 180;
  const a1 = ((start + sweep) * Math.PI) / 180;
  const outer = arcNodes(cx, cy, w / 2, h / 2, a0, a1);
  let nodes;
  if (ratio > 0) {
    const inner = arcNodes(cx, cy, (w / 2) * ratio, (h / 2) * ratio, a1, a0);
    nodes = [...outer, ...inner];
  } else nodes = [...outer, makeNode(cx, cy)];
  return { subpaths: [{ closed: true, nodes }] };
}

function arrowPath(w, h, { variant, head, shaft }) {
  const s0 = 0.5 - shaft / 2;
  const s1 = 0.5 + shaft / 2;
  const hx = 1 - head;
  switch (variant) {
    case "left":
      return poly(scalePts([[1, s0], [head, s0], [head, 0], [0, 0.5], [head, 1], [head, s1], [1, s1]], w, h));
    case "up":
      return poly(scalePts([[s0, 1], [s0, head], [0, head], [0.5, 0], [1, head], [s1, head], [s1, 1]], w, h));
    case "down":
      return poly(scalePts([[s0, 0], [s0, hx], [0, hx], [0.5, 1], [1, hx], [s1, hx], [s1, 0]], w, h));
    case "double": {
      const hd = Math.min(head, 0.5) / 1;
      return poly(scalePts([[0, 0.5], [hd, 0], [hd, s0], [1 - hd, s0], [1 - hd, 0], [1, 0.5], [1 - hd, 1], [1 - hd, s1], [hd, s1], [hd, 1]], w, h));
    }
    case "chevron": {
      const t = shaft * 0.6;
      return poly(scalePts([[0, 0], [1 - t, 0], [1, 0.5], [1 - t, 1], [0, 1], [t, 0.5]], w, h));
    }
    case "pointer":
      return poly(scalePts([[0, 0], [hx, 0], [1, 0.5], [hx, 1], [0, 1]], w, h));
    case "curved": {
      // a quarter-turn arrow: a thick arc ending in a head
      const t = shaft * 0.35;
      const R = 1 - head * 0.5;
      const cx = 0;
      const cy = 1 - head * 0.6; // the arc ends where the head begins
      const out = arcNodes(cx, cy, R, R, -Math.PI / 2, 0).map((n) => ({ ...n }));
      const inn = arcNodes(cx, cy, R - t, R - t, 0, -Math.PI / 2);
      const tipY = 1;
      const nodes = [
        ...out.slice(0, -1),
        { ...out[out.length - 1], ox: null, oy: null },
        makeNode(R + head * 0.3, tipY - head * 0.6),
        makeNode(R - t / 2, tipY),
        makeNode(R - t - head * 0.3, tipY - head * 0.6),
        { ...inn[0], ix: null, iy: null },
        ...inn.slice(1),
      ];
      const path = { subpaths: [{ closed: true, nodes }] };
      const b = pathBBox(path);
      return transformPath(path, [w / b.w, 0, 0, h / b.h, (-b.x * w) / b.w, (-b.y * h) / b.h]);
    }
    default:
      return poly(scalePts([[0, s0], [hx, s0], [hx, 0], [1, 0.5], [hx, 1], [hx, s1], [0, s1]], w, h));
  }
}

function crossPath(w, h, { thick, round }) {
  const a = 0.5 - thick / 2;
  const b = 0.5 + thick / 2;
  const pts = scalePts([[a, 0], [b, 0], [b, a], [1, a], [1, b], [b, b], [b, 1], [a, 1], [a, b], [0, b], [0, a], [a, a]], w, h);
  return { subpaths: [{ closed: true, nodes: roundedPolygon(pts, round) }] };
}

const HEART = svgDToPath("M50 90C10 60 0 35 15 18C28 4 46 8 50 24C54 8 72 4 85 18C100 35 90 60 50 90Z");
function heartPath(w, h) {
  const b = pathBBox(HEART);
  return transformPath(HEART, [w / b.w, 0, 0, h / b.h, (-b.x * w) / b.w, (-b.y * h) / b.h]);
}

function bubblePath(w, h, { radius, tail, side }) {
  if (side === "none") return rectPath(w, h, radius);
  const vertical = side === "left" || side === "right";
  const th = (vertical ? w : h) * tail; // tail length
  const bw = vertical ? w - th : w;
  const bh = vertical ? h : h - th;
  const r = Math.max(0, Math.min(radius, bw / 2, bh / 2));
  const k = 1 - KAPPA;
  const nodes = [];
  const push = (x, y, ix = null, iy = null, ox = null, oy = null) => nodes.push(makeNode(x, y, ix, iy, ox, oy));
  const ox = side === "left" ? th : 0;
  // clockwise rounded rectangle from the top-left with the tail inserted on its side
  const L = ox;
  const R = ox + bw;
  const T = 0;
  const B = bh;
  const tw = Math.min(bw, bh) * 0.25; // tail base width
  push(L + r, T, L + r * k, T, null, null);
  push(R - r, T, null, null, R - r * k, T);
  push(R, T + r, R, T + r * k, null, null);
  if (side === "right") {
    const my = B * 0.6;
    push(R, my - tw / 2);
    push(R + th, my + tw * 0.9);
    push(R, my + tw / 2);
  }
  push(R, B - r, null, null, R, B - r * k);
  push(R - r, B, R - r * k, B, null, null);
  if (side === "bottom-right") {
    push(R - r - tw * 0.2, B);
    push(R - r - tw * 0.1, B + th);
    push(R - r - tw * 1.2, B);
  } else if (side === "bottom-left") {
    push(L + r + tw * 1.2, B);
    push(L + r + tw * 0.1, B + th);
    push(L + r + tw * 0.2, B);
  }
  push(L + r, B, null, null, L + r * k, B);
  push(L, B - r, L, B - r * k, null, null);
  if (side === "left") {
    const my = B * 0.6;
    push(L, my + tw / 2);
    push(L - th, my + tw * 0.9);
    push(L, my - tw / 2);
  }
  push(L, T + r, null, null, L, T + r * k);
  for (const n of nodes) {
    // zero radius: drop the handles that collapsed onto their nodes
    if (n.ix != null && Math.abs(n.ix - n.x) < 1e-9 && Math.abs(n.iy - n.y) < 1e-9) n.ix = n.iy = null;
    if (n.ox != null && Math.abs(n.ox - n.x) < 1e-9 && Math.abs(n.oy - n.y) < 1e-9) n.ox = n.oy = null;
  }
  return { subpaths: [{ closed: true, nodes: r > 0 ? nodes : dedupe(nodes) }] };
}

function dedupe(nodes) {
  return nodes.filter((n, i) => {
    const p = nodes[(i + nodes.length - 1) % nodes.length];
    return Math.abs(p.x - n.x) > 1e-9 || Math.abs(p.y - n.y) > 1e-9;
  });
}

/** Archimedean spiral from the center outwards (an open path), fitted into the box. */
function spiralPath(w, h, { turns, ratio }) {
  const steps = Math.max(4, Math.ceil(turns * 8));
  const total = turns * Math.PI * 2;
  const r0 = ratio;
  const rOf = (a) => r0 + ((1 - r0) * a) / total;
  const nodes = [];
  const da = total / steps;
  for (let i = 0; i <= steps; i++) {
    const a = da * i;
    const r = rOf(a);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    // derivative of (r cos a, r sin a) by a, with dr/da constant
    const dr = (1 - r0) / total;
    const tx = dr * Math.cos(a) - r * Math.sin(a);
    const ty = dr * Math.sin(a) + r * Math.cos(a);
    const k = da / 3;
    nodes.push(makeNode(x, y, i > 0 ? x - tx * k : null, i > 0 ? y - ty * k : null, i < steps ? x + tx * k : null, i < steps ? y + ty * k : null, "smooth"));
  }
  const path = { subpaths: [{ closed: false, nodes }] };
  const b = pathBBox(path);
  return transformPath(path, [w / (b.w || 1), 0, 0, h / (b.h || 1), (-b.x * w) / (b.w || 1), (-b.y * h) / (b.h || 1)]);
}

/** A rectangle with a style per corner: square, round, chamfer (45° cut), cut (concave quarter circle), notch (square bite). */
function cornersPath(w, h, { corners }) {
  const lim = Math.min(w, h) / 2;
  const C = [
    { x: 0, y: 0, in: [0, 1], out: [1, 0] },
    { x: w, y: 0, in: [-1, 0], out: [0, 1] },
    { x: w, y: h, in: [0, -1], out: [-1, 0] },
    { x: 0, y: h, in: [1, 0], out: [0, -1] },
  ];
  const nodes = [];
  C.forEach((c, i) => {
    const { t, r: r0 } = corners[i];
    const r = Math.max(0, Math.min(r0, lim));
    // `in` points from the corner back along the incoming side, `out` along the outgoing side
    const A = [c.x + c.in[0] * r, c.y + c.in[1] * r];
    const B = [c.x + c.out[0] * r, c.y + c.out[1] * r];
    if (t === "square" || r <= 0) nodes.push(makeNode(c.x, c.y));
    else if (t === "chamfer") nodes.push(makeNode(...A), makeNode(...B));
    else if (t === "round") {
      const k = KAPPA * r;
      nodes.push(makeNode(A[0], A[1], null, null, A[0] - c.in[0] * k, A[1] - c.in[1] * k), makeNode(B[0], B[1], B[0] - c.out[0] * k, B[1] - c.out[1] * k, null, null));
    } else if (t === "cut") {
      // concave: the arc bulges towards the inside (center at the corner)
      const k = KAPPA * r;
      nodes.push(makeNode(A[0], A[1], null, null, A[0] + c.out[0] * k, A[1] + c.out[1] * k), makeNode(B[0], B[1], B[0] + c.in[0] * k, B[1] + c.in[1] * k, null, null));
    } else if (t === "notch") {
      const M = [c.x + (c.in[0] + c.out[0]) * r, c.y + (c.in[1] + c.out[1]) * r];
      nodes.push(makeNode(...A), makeNode(...M), makeNode(...B));
    } else nodes.push(makeNode(c.x, c.y));
  });
  return { subpaths: [{ closed: true, nodes }] };
}

/** The outline of a shape in the box (0, 0, w, h). */
export function shapePath(shape, w, h) {
  const s = normShape(shape);
  const W = Math.max(0, Number(w) || 0);
  const H = Math.max(0, Number(h) || 0);
  if (!s || W <= 0 || H <= 0) return { subpaths: [] };
  switch (s.kind) {
    case "polygon":
      return polygonPath(W, H, s.sides, s.round);
    case "star":
      return starPath(W, H, s.points, s.ratio, s.round);
    case "arc":
      return arcPath(W, H, s);
    case "arrow":
      return arrowPath(W, H, s);
    case "cross":
      return crossPath(W, H, s);
    case "heart":
      return heartPath(W, H);
    case "bubble":
      return bubblePath(W, H, s);
    case "spiral":
      return spiralPath(W, H, s);
    case "corners":
      return cornersPath(W, H, s);
    default:
      return { subpaths: [] };
  }
}

/** True for open shapes (drawn with a stroke and no fill by default). */
export const isOpenShape = (shape) => shape?.kind === "spiral";
