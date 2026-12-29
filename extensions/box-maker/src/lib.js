// Flat patterns of boxes, sleeves, trays and envelopes with cut and fold lines, in millimeters.
import { N_, tr } from "../../_shared/text.js";
import { f, group, line, path, poly, svg } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

const PAD = 5;
/** Collects cut outlines and folds; `flat(name, w, h)` finishes the drawing around everything drawn. */
function sheet() {
  const cuts = [];
  const folds = [];
  const glue = [];
  const pts = [];
  const see = (list) => (pts.push(...list), list);
  return {
    cut: (list, close = false) => cuts.push([see(list), close]),
    fold: (x1, y1, x2, y2) => folds.push(see([[x1, y1], [x2, y2]])),
    glue: (list) => glue.push(see(list)),
    size() {
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    },
    draw(v) {
      const b = this.size();
      const at = (list) => list.map(([x, y]) => [x - b.x + PAD, y - b.y + PAD]);
      const stroke = { fill: "none", "stroke-width": 0.25 };
      const body = (v.glue ? group("Glue", path(glue.map((g) => poly(at(g))).join(""), { fill: "#f6e7b4" })) : "") + group("Fold", path(folds.map((l) => line(...at(l)[0], ...at(l)[1])).join(""), { ...stroke, stroke: "#1f6fd1", "stroke-dasharray": "3 2" })) + group("Cut", path(cuts.map(([l, c]) => poly(at(l), c)).join(""), { ...stroke, stroke: "#d6322d" }));
      return { svg: svg(b.w + 2 * PAD, b.h + 2 * PAD, body), width: b.w + 2 * PAD, height: b.h + 2 * PAD, flat: { w: b.w, h: b.h } };
    },
  };
}

/** Quarter circle from angle a to b (degrees) as points. */
const arc = (cx, cy, r, a, b) => Array.from({ length: 9 }, (_, i) => {
  const t = ((a + ((b - a) * i) / 8) * Math.PI) / 180;
  return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
});

const SHAPES = {
  /** Folding box: four walls in a row, lids that tuck in at the top and bottom of the back wall. */
  carton(s, { l, w, h, t }) {
    const g = Math.max(8, Math.min(15, w * 0.6)); // glue strip
    const tuck = Math.max(8, Math.min(18, w * 0.5));
    const dust = Math.min(l / 2 - 1, w * 0.7);
    const x = [g, g + l, g + l + w, g + 2 * l + w, g + 2 * l + 2 * w - t];
    s.glue([[g, 0], [0, 4], [0, h - 4], [g, h]]);
    s.cut([[g, 0], [0, 4], [0, h - 4], [g, h]]);
    for (const e of [0, 1, 2, 3]) s.fold(x[e], 0, x[e], h);
    s.cut([[x[4], 0], [x[4], h]]);
    for (const [y, d] of [[0, -1], [h, 1]]) {
      // front wall: a plain edge with a thumb notch; the two sides: dust flaps; back wall: lid with tuck flap
      const thumb = Math.min(8, l * 0.15);
      s.cut([[x[0], y], [x[0] + l / 2 - thumb, y], ...arc(x[0] + l / 2, y, thumb, 180, d < 0 ? 0 : 360).map(([px, py]) => [px, y - d * Math.abs(py - y)]), [x[1], y]]);
      for (const [a, b] of [[x[1], x[2]], [x[3], x[4]]]) {
        s.fold(a, y, b, y);
        s.cut([[a, y], [a + 1, y + d * dust * 0.35], [a + w * 0.15, y + d * dust], [b - w * 0.15, y + d * dust], [b - 1, y + d * dust * 0.35], [b, y]]);
      }
      const r = Math.min(tuck * 0.6, l * 0.2);
      const [a, b] = [x[2] + t / 2, x[3] - t / 2];
      const lid = y + d * (w - t / 2);
      const end = lid + d * tuck;
      s.fold(x[2], y, x[3], y);
      s.fold(a, lid, b, lid);
      s.cut([[x[2], y], [a, y + d], [a, lid], ...arc(a + r, end - d * r, r, 180, d < 0 ? 270 : 90), ...arc(b - r, end - d * r, r, d < 0 ? 270 : 90, d < 0 ? 360 : 0), [b, lid], [b, y + d], [x[3], y]]);
    }
  },
  /** Sleeve around a box or a jar: four walls and a glue strip. */
  sleeve(s, { l, w, h }) {
    const g = Math.max(8, Math.min(15, w * 0.8));
    const x = [g, g + l, g + l + w, g + 2 * l + w, g + 2 * l + 2 * w];
    s.glue([[g, 0], [0, 3], [0, h - 3], [g, h]]);
    s.cut([[g, 0], [0, 3], [0, h - 3], [g, h], [x[4], h], [x[4], 0]], true);
    for (const e of [0, 1, 2, 3]) s.fold(x[e], 0, x[e], h);
  },
  /** Open tray (or its lid): a base with four walls and four glue tabs. */
  tray(s, { l, w, h, t }) {
    const tab = Math.max(6, Math.min(h * 0.8, 20, w / 2 - 1));
    const k = Math.min(tab * 0.3, h * 0.2);
    const [x0, x1, y0, y1] = [h, h + l, h, h + w];
    s.fold(x0, y0, x1, y0), s.fold(x0, y1, x1, y1), s.fold(x0, y0, x0, y1), s.fold(x1, y0, x1, y1);
    for (const [y, d] of [[y0, -1], [y1, 1]]) for (const [x, e] of [[x0, -1], [x1, 1]]) {
      s.fold(x, y, x, y + d * h);
      s.glue([[x, y + d * t], [x + e * tab, y + d * (k + t)], [x + e * tab, y + d * (h - k)], [x, y + d * h]]);
    }
    s.cut([
      [x0, y0 - h], [x1, y0 - h], [x1 + tab, y0 - h + k], [x1 + tab, y0 - k - t], [x1, y0 - t], [x1, y0],
      [x1 + h, y0], [x1 + h, y1], [x1, y1], [x1, y1 + t], [x1 + tab, y1 + k + t], [x1 + tab, y1 + h - k], [x1, y1 + h],
      [x0, y1 + h], [x0 - tab, y1 + h - k], [x0 - tab, y1 + k + t], [x0, y1 + t], [x0, y1],
      [x0 - h, y1], [x0 - h, y0], [x0, y0], [x0, y0 - t], [x0 - tab, y0 - k - t], [x0 - tab, y0 - h + k],
    ], true);
  },
  /** Envelope for a card of l × h: front, back with side flaps, closing flap. */
  envelope(s, { l, h }) {
    const side = Math.min(18, l * 0.12);
    const flap = h * 0.42;
    const back = h * 0.75;
    const [x0, x1] = [side, side + l];
    s.fold(x0, 0, x1, 0), s.fold(x0, h, x1, h), s.fold(x0, 0, x0, h), s.fold(x1, 0, x1, h);
    s.glue([[x0, 0], [0, side * 0.6], [0, h - side * 0.6], [x0, h]]), s.glue([[x1, 0], [x1 + side, side * 0.6], [x1 + side, h - side * 0.6], [x1, h]]);
    s.cut([[x0, 0], [x0 + l * 0.12, -flap], ...[[x1 - l * 0.12, -flap]], [x1, 0], [x1 + side, side * 0.6], [x1 + side, h - side * 0.6], [x1, h], [x1 - 1.5, h + back], [x0 + 1.5, h + back], [x0, h], [0, h - side * 0.6], [0, side * 0.6]], true);
  },
};

export function make(v) {
  const kind = v.kind === "lid" ? "tray" : v.kind;
  const t = v.thickness;
  // a lid slips over the tray: a little larger than the box, for the paper on both sides
  const more = v.kind === "lid" ? 2 * t + 1 : v.kind === "envelope" ? 6 : v.kind === "sleeve" ? 1 : 0;
  const m = { l: v.length + more, w: v.width + more, h: v.height + (v.kind === "envelope" ? 6 : 0), t };
  if (kind === "carton" && m.w > m.l * 1.6) throw new Error(tr("This box is much deeper than wide. Swap width and depth."));
  const s = sheet();
  SHAPES[kind](s, m);
  const d = s.draw(v);
  const cm = (n) => f(Math.ceil(n));
  const notes = [{ kind: "ok", text: tr("Flat size: {w} × {h} mm. Red lines are cut, dashed blue lines are folded.", { w: cm(d.flat.w), h: cm(d.flat.h) }) }];
  const fits = (a, b) => (d.width <= a && d.height <= b) || (d.width <= b && d.height <= a);
  notes.push(fits(210, 297) ? { kind: "ok", text: tr("Fits on A4 paper.") } : fits(297, 420) ? { kind: "warning", text: tr("Too large for A4; it fits on A3 paper.") } : { kind: "warning", text: tr("Larger than A3 paper: it needs a print shop, a plotter or several sheets.") });
  return { svg: d.svg, name: "Box", title: tr("Box"), width: d.width, height: d.height, unit: "mm", notes, data: { flat: d.flat } };
}

export const CONTROLS = [
  { name: "kind", label: "What do you need?", type: "select", default: "carton", options: [{ value: "carton", label: "Folding box with lid" }, { value: "tray", label: "Open tray" }, { value: "lid", label: "Lid for a tray" }, { value: "sleeve", label: "Sleeve around a box" }, { value: "envelope", label: "Envelope for a card" }], about: "carton: folding box; tray; lid (slips over a tray of the same size); sleeve; envelope" },
  { name: "length", label: "Width", type: "number", min: 15, max: 600, default: 60, unit: "mm", about: "Width of the content in mm" },
  { name: "width", label: "Depth", type: "number", min: 8, max: 600, default: 30, unit: "mm", when: (v) => v.kind !== "envelope", about: "Depth of the content in mm (not for envelope)" },
  { name: "height", label: "Height", type: "number", min: 10, max: 600, default: 90, auto: (v) => (["tray", "lid"].includes(v.kind) ? 25 : 90), unit: "mm", about: "Height of the content in mm" },
  { name: "thickness", label: "Thickness of the paper", type: "number", min: 0.1, max: 4, step: 0.1, default: 0.4, unit: "mm", hint: "Card stock is about 0.3 to 0.5 mm.", more: true },
  { name: "glue", label: "Mark where glue goes", type: "switch", default: true, more: true },
];
export const TOOLS = { make: { description: "Draws the flat cutting pattern of a folding box, tray, lid, sleeve or envelope for a content size in mm, with separate layers for cut and fold lines and glue areas.", controls: CONTROLS, run: make } };
