// Small helpers for extensions that draw SVG.
export const f = (n) => String(Math.round(n * 1000) / 1000);
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => ` ${k}="${esc(typeof v === "number" ? f(v) : v)}"`).join("");
export const path = (d, o = {}) => (d ? `<path d="${d}"${attrs(o)}/>` : "");
export const text = (x, y, s, o = {}) => `<text x="${f(x)}" y="${f(y)}"${attrs({ "font-family": "Inter, Arial, sans-serif", ...o })}>${esc(s)}</text>`;
/** A named layer. */
export const group = (name, body, o = {}) => (body ? `<g id="${esc(name)}"${attrs(o)}>${body}</g>` : "");
export const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}" height="${f(h)}" viewBox="0 0 ${f(w)} ${f(h)}">${body}</svg>`;
export const poly = (pts, close = true) => (pts.length ? `M${pts.map((p) => `${f(p[0])} ${f(p[1])}`).join("L")}${close ? "Z" : ""}` : "");
export const rect = (x, y, w, h) => `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z`;
export const circle = (x, y, r) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0z`;
export const line = (x1, y1, x2, y2) => `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`;
export const polar = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];

/** Small seeded generator (mulberry32): the same number always gives the same drawing. */
export function random(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cuts a polygon at the box 0,0,w,h (Sutherland-Hodgman): drawings are placed as shapes, nothing clips them later. */
export function clip(pts, w, h) {
  const edges = [[0, 0, 1], [0, w, -1], [1, 0, 1], [1, h, -1]];
  let out = pts;
  for (const [axis, at, sign] of edges) {
    const src = out;
    out = [];
    const inside = (p) => (p[axis] - at) * sign >= -1e-9;
    src.forEach((a, i) => {
      const b = src[(i + 1) % src.length];
      const k = (at - a[axis]) / (b[axis] - a[axis]);
      const cut = () => (axis ? [a[0] + (b[0] - a[0]) * k, at] : [at, a[1] + (b[1] - a[1]) * k]);
      if (inside(a)) out.push(a);
      if (inside(a) !== inside(b)) out.push(cut());
    });
  }
  return out.length > 2 ? out : [];
}

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast of two #rrggbb colors, and whether the first is the darker one. */
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)];
  return { ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), darker: x < y };
}
