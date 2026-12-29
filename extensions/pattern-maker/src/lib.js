// Seamless patterns: one tile that repeats without a seam, or a filled area. Shapes that cross an edge of the area are cut there.
import { N_, tr } from "../../_shared/text.js";
import { circle, clip, f, path, poly, polar, random, rect, svg } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

/** A circle; it stays a true curve unless the edge of the area cuts it. */
const disc = (x, y, r) => ({ x, y, r });
const outline = ({ x, y, r }, n = 48) => Array.from({ length: n }, (_, i) => polar(x, y, r, (i / n) * Math.PI * 2));
const ring = (x, y, r, w, from = 0, to = Math.PI * 2) => {
  const n = Math.ceil(((to - from) / (Math.PI * 2)) * 48);
  const at = (rr) => Array.from({ length: n + 1 }, (_, i) => polar(x, y, rr, from + ((to - from) * i) / n));
  return [...at(r + w / 2), ...at(r - w / 2).reverse()];
};
const shift = (p, dx, dy) => (Array.isArray(p) ? p.map(([x, y]) => [x + dx, y + dy]) : { ...p, x: p.x + dx, y: p.y + dy });
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const bar = (x1, y1, x2, y2, w) => {
  const l = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [dx, dy] = [(-(y2 - y1) / l) * (w / 2), ((x2 - x1) / l) * (w / 2)];
  return [[x1 + dx, y1 + dy], [x2 + dx, y2 + dy], [x2 - dx, y2 - dy], [x1 - dx, y1 - dy]];
};

/**
 * Every pattern draws one tile: `{ w, h, shapes: [[polygon or circle, color index]] }`, s = size of the motif, k = weight 0.05-1.
 * Shapes may stick out of the tile; repeating them closes the gap on the other side.
 */
const TILES = {
  dots: (s, k) => ({ w: s, h: s, shapes: [[disc(s / 2, s / 2, s * 0.48 * k), 0]] }),
  polka: (s, k) => ({ w: s, h: s, shapes: [[disc(s / 4, s / 4, s * 0.24 * k), 0], [disc(s * 0.75, s * 0.75, s * 0.24 * k), 1]] }),
  stripes: (s, k) => {
    const w = s * k * 0.7071;
    return { w: s, h: s, shapes: [-1, 0, 1].map((i) => [bar(i * s - s * 0.1, s * 1.1, i * s + s * 1.1, -s * 0.1, w), 0]) };
  },
  lines: (s, k) => ({ w: s, h: s, shapes: [[box(0, (s - s * k) / 2, s, s * k), 0]] }),
  checker: (s) => ({ w: s, h: s, shapes: [[box(0, 0, s / 2, s / 2), 0], [box(s / 2, s / 2, s / 2, s / 2), 0]] }),
  gingham: (s) => ({ w: s, h: s, shapes: [[box(0, 0, s / 2, s), 2], [box(0, 0, s, s / 2), 2], [box(0, 0, s / 2, s / 2), 0]] }),
  zigzag: (s, k) => {
    const w = s * 0.5 * k;
    return { w: s, h: s / 2 + w * 0.6, shapes: [[[[0, s * 0.4], [s / 2, 0], [s, s * 0.4], [s, s * 0.4 + w], [s / 2, w], [0, s * 0.4 + w]], 0]] };
  },
  waves: (s, k) => {
    const w = s * 0.4 * k;
    const top = Array.from({ length: 25 }, (_, i) => [(i / 24) * s, s * 0.25 + Math.sin((i / 12) * Math.PI) * s * 0.16 - w / 2]);
    return { w: s, h: s / 2, shapes: [[[...top, ...top.map(([x, y]) => [x, y + w]).reverse()], 0]] };
  },
  scales: (s, k) => {
    // every row covers the one above it, so rows are painted from top to bottom
    const row = (y, off) => [[0.5, 0], [0.5 - 0.16 * k, "bg"], [0.3, 1], [0.3 - 0.12 * k, "bg"]].flatMap(([r, c]) => [-1, 0, 1].map((i) => [disc(off + i * s, y, s * r), c]));
    return { w: s, h: s / 2, rows: true, shapes: [...row(0, 0), ...row(s / 4, s / 2)] };
  },
  hexagons: (s, k) => {
    const h = s * Math.sqrt(3);
    const hex = (x, y) => Array.from({ length: 6 }, (_, i) => polar(x, y, (s / Math.sqrt(3)) * (0.55 + 0.42 * k), Math.PI / 2 + (i * Math.PI) / 3));
    return { w: s, h, shapes: [[hex(s / 2, h / 2), 0], ...[[0, 0], [s, 0], [0, h], [s, h]].map(([x, y]) => [hex(x, y), 1])] };
  },
  triangles: (s) => {
    const h = s * 0.866;
    return { w: s, h: h * 2, shapes: [[[[0, h], [s, h], [s / 2, 0]], 0], [[[0, h], [s, h], [s / 2, h * 2]], 1], [[[-s / 2, 0], [s / 2, 0], [0, h]], 2], [[[s / 2, 0], [s * 1.5, 0], [s, h]], 2]] };
  },
  crosses: (s, k) => {
    const w = s * 0.3 * k;
    const at = (x, y, c) => [[box(x - s * 0.17, y - w / 2, s * 0.34, w), c], [box(x - w / 2, y - s * 0.17, w, s * 0.34), c]];
    return { w: s, h: s, shapes: [...at(s / 4, s / 4, 0), ...at(s * 0.75, s * 0.75, 1)] };
  },
  herringbone: (s, k) => {
    // bricks of 1 × 2 in the classic diagonal lattice; the tile holds 4 × 4 units
    const u = s / 4;
    const g = u * 0.5 * (1 - k);
    const shapes = [];
    for (let i = -8; i < 8; i++) for (let j = -8; j < 8; j++) {
      const [x, y] = [(i + 2 * j) * u, (i - 2 * j) * u];
      shapes.push([box(x + g / 2, y + g / 2, 2 * u - g, u - g), 0], [box(x + 2 * u + g / 2, y + g / 2 - u, u - g, 2 * u - g), 1]);
    }
    return { w: s, h: s, cut: true, shapes };
  },
  arcs: (s, k, rnd) => {
    // quarter circles, turned at random; the ends always meet
    const n = 5;
    const shapes = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const [x, y] = [i * s, j * s];
      const turn = rnd() < 0.5;
      const w = s * 0.42 * k;
      const c = rnd() < 0.5 ? 0 : 1;
      const parts = turn ? [[x, y, 0], [x + s, y + s, Math.PI]] : [[x + s, y, Math.PI / 2], [x, y + s, -Math.PI / 2]];
      for (const [cx, cy, a] of parts) shapes.push([ring(cx, cy, s / 2, w, a, a + Math.PI / 2), c]);
    }
    return { w: n * s, h: n * s, shapes };
  },
  terrazzo: (s, k, rnd) => {
    const n = 7;
    const shapes = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const r = s * (0.2 + 0.28 * rnd()) * (0.4 + 0.8 * k);
      const [cx, cy] = [(i + 0.5 + (rnd() - 0.5) * 0.4) * s, (j + 0.5 + (rnd() - 0.5) * 0.4) * s];
      const m = 5 + Math.floor(rnd() * 3);
      const a0 = rnd() * 6;
      const stone = Array.from({ length: m }, (_, q) => polar(cx, cy, r * (0.75 + 0.25 * rnd()), a0 + (q / m) * Math.PI * 2));
      const c = Math.floor(rnd() * 3);
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) shapes.push([shift(stone, dx * n * s, dy * n * s), c]);
    }
    return { w: n * s, h: n * s, shapes };
  },
  confetti: (s, k, rnd) => {
    const n = 6;
    const shapes = [];
    for (let i = 0; i < n * n; i++) {
      const [cx, cy] = [((i % n) + 0.5 + (rnd() - 0.5) * 0.7) * s, (Math.floor(i / n) + 0.5 + (rnd() - 0.5) * 0.7) * s];
      const a = rnd() * Math.PI;
      const kind = Math.floor(rnd() * 3);
      const r = s * 0.24 * (0.5 + 0.7 * k);
      const p = kind === 0 ? disc(cx, cy, r * 0.55) : kind === 1 ? bar(...polar(cx, cy, r, a), ...polar(cx, cy, r, a + Math.PI), r * 0.4) : [0, 1, 2].map((q) => polar(cx, cy, r * 0.8, a + (q * Math.PI * 2) / 3));
      const c = Math.floor(rnd() * 3);
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) shapes.push([shift(p, dx * n * s, dy * n * s), c]);
    }
    return { w: n * s, h: n * s, shapes };
  },
};

/** Path of a shape as far as it lies in the area w × h. */
function inside(shape, w, h) {
  if (Array.isArray(shape)) return poly(clip(shape, w, h));
  const { x, y, r } = shape;
  if (x - r >= 0 && y - r >= 0 && x + r <= w && y + r <= h) return circle(x, y, r);
  return x + r <= 0 || y + r <= 0 || x - r >= w || y - r >= h ? "" : poly(clip(outline(shape), w, h));
}

/** A pattern in the area w × h: one path for each color, or for each layer where rows cover each other. */
export function draw(v, w, h) {
  const t = TILES[v.kind](v.size, v.weight / 100, random(v.seed));
  const colors = [v.color1, v.color2, v.color3];
  const cols = Math.ceil(w / t.w);
  const rows = Math.ceil(h / t.h);
  const runs = [];
  const put = (c, d) => {
    let run = t.rows ? runs.at(-1) : runs.find((r) => r.c === c);
    if (run?.c !== c) runs.push((run = { c, d: new Set() }));
    if (d) run.d.add(d); // neighbors repeat what sticks out of a tile
  };
  for (let j = t.rows ? -1 : 0; j < rows + (t.rows ? 1 : 0); j++) for (const [shape, c] of t.shapes) for (let i = 0; i < cols; i++) put(c, inside(shift(t.cut ? clip(shape, t.w, t.h) : shape, i * t.w, j * t.h), w, h));
  return path(rect(0, 0, w, h), { fill: v.background, id: "Background" }) + runs.map((r) => path([...r.d].join(""), { fill: r.c === "bg" ? v.background : colors[r.c], id: r.c === "bg" ? "Gap" : `Color ${r.c + 1}` })).join("");
}

export function make(v) {
  if (v.output === "tile") {
    const { w, h } = TILES[v.kind](v.size, v.weight / 100, random(v.seed));
    return { svg: svg(w, h, draw(v, w, h)), name: "Pattern Tile", width: w, height: h, notes: [{ kind: "ok", text: tr("One tile of {w} × {h} px. It repeats without a seam.", { w: f(w), h: f(h) }) }] };
  }
  const cells = (v.width / v.size) * (v.height / v.size);
  if (cells > 12000) throw new Error(tr("That is a lot of very small shapes. Choose a larger pattern or insert one tile."));
  return { svg: svg(v.width, v.height, draw(v, v.width, v.height)), name: "Pattern", width: v.width, height: v.height };
}

/** The tile as a CSS background. */
export function css(v) {
  const t = make({ ...v, output: "tile" });
  const uri = t.svg.replace(/"/g, "'").replace(/[#%<>]/g, (c) => encodeURIComponent(c));
  return `background: ${v.background} url("data:image/svg+xml,${uri}");`;
}

export const CONTROLS = [
  { name: "kind", label: "Pattern", type: "select", default: "polka", options: [
    { value: "dots", label: "Dots", group: "Simple" }, { value: "polka", label: "Two-color dots", group: "Simple" }, { value: "stripes", label: "Diagonal stripes", group: "Simple" }, { value: "lines", label: "Lines", group: "Simple" }, { value: "checker", label: "Checkerboard", group: "Simple" }, { value: "gingham", label: "Gingham", group: "Simple" }, { value: "crosses", label: "Plus signs", group: "Simple" },
    { value: "zigzag", label: "Zigzag", group: "Geometric" }, { value: "waves", label: "Waves", group: "Geometric" }, { value: "scales", label: "Fish scales", group: "Geometric" }, { value: "hexagons", label: "Hexagons", group: "Geometric" }, { value: "triangles", label: "Triangles", group: "Geometric" }, { value: "herringbone", label: "Herringbone", group: "Geometric" },
    { value: "arcs", label: "Arcs", group: "Random" }, { value: "terrazzo", label: "Terrazzo", group: "Random" }, { value: "confetti", label: "Confetti", group: "Random" }] },
  { name: "size", label: "Size", type: "range", min: 6, max: 240, default: 48, unit: "px", about: "Size of one motif in px" },
  { name: "weight", label: "Weight", type: "range", min: 10, max: 100, default: 60, unit: "%", when: (v) => !["checker", "gingham", "triangles"].includes(v.kind) },
  { name: "background", label: "Background", type: "color", default: "#f6efe4" },
  { name: "color1", label: "Color 1", type: "color", default: "#2f5d62" },
  { name: "color2", label: "Color 2", type: "color", default: "#e07a5f", when: (v) => ["polka", "scales", "hexagons", "triangles", "crosses", "herringbone", "arcs", "terrazzo", "confetti"].includes(v.kind) },
  { name: "color3", label: "Color 3", type: "color", default: "#f2cc8f", when: (v) => ["gingham", "triangles", "terrazzo", "confetti"].includes(v.kind) },
  { name: "seed", label: "Variation", type: "number", min: 1, max: 9999, default: 1, when: (v) => ["arcs", "terrazzo", "confetti"].includes(v.kind), about: "Number of the random variation" },
  { name: "output", label: "Insert", type: "segmented", options: [{ value: "area", label: "Filled area" }, { value: "tile", label: "One tile" }], more: true, about: "area: a filled rectangle; tile: one seamless tile" },
  { name: "width", label: "Width", type: "number", min: 20, max: 4000, default: 600, unit: "px", when: (v) => v.output === "area", more: true },
  { name: "height", label: "Height", type: "number", min: 20, max: 4000, default: 400, unit: "px", when: (v) => v.output === "area", more: true },
];
export const TOOLS = {
  make: { description: "Draws a seamless pattern (dots, stripes, gingham, waves, fish scales, hexagons, herringbone, terrazzo, confetti …) in chosen colors and places it as shapes.", controls: CONTROLS, run: make },
  css: { description: "Returns a seamless pattern as a CSS background with an embedded SVG tile.", controls: CONTROLS.filter((c) => !["output", "width", "height"].includes(c.name)), run: (v) => ({ text: css(v) }) },
};
