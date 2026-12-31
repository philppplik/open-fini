// Small helpers for the design templates: places shapes, pictures and live text on a page in the units of the designer.
// Runs in Node: no DOM. Coordinates are page coordinates; `u` turns millimeters (or pixels) into document pixels.
import { Doc } from "../../core/doc.js";
import { createNode, solid } from "../../core/nodes.js";
import { svgDToPath, transformPath } from "../../engine/vector/path.js";

export const SERIF = "Domitian";
export const SANS = "Inter";
/** Where the first baseline of a line of text sits below the top of its frame, for a font size of 1. */
const RISE = { [SERIF]: 0.322, [SANS]: 0.3638 };

export const paint = (c, alpha = 1) => (typeof c === "string" ? solid(c, alpha) : c || null);
export const line = (color, width, more = {}) => ({ fill: paint(color), width, align: "center", cap: "round", join: "round", miterLimit: 4, dash: null, dashOffset: 0, ...more });

/** Repeatable chance: a template looks the same each time it is opened. */
export function chance(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Turns "plain *slanted* plain" into runs. */
export function runs(text) {
  return String(text).split("*").map((s, i) => ({ text: s, ...(i % 2 ? { attrs: { fontStyle: "italic" } } : {}) })).filter((r) => r.text);
}

export function kit(options, { unit = 1, swatches = [], styles = {} } = {}) {
  const doc = new Doc(options);
  const u = (v) => v * unit;
  if (swatches.length) doc.swatches = swatches.map(([name, color], i) => ({ id: `sw${i}`, name, color }));
  doc.styles = { paragraph: styles, character: {} };
  const put = (parent, type, props) => {
    const n = createNode(type, props);
    doc.insert(n, parent.root || parent);
    return n;
  };
  const turn = (x, y, w, h, deg = 0) => {
    // turned around the middle of the thing
    const a = (deg * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return [c, s, -s, c, x + w / 2 - (c * w) / 2 + (s * h) / 2, y + h / 2 - (s * w) / 2 - (c * h) / 2];
  };
  const k = {
    doc, u, put,
    group: (parent, name, more = {}) => put(parent, "group", { name, ...more }),
    rect: (parent, name, x, y, w, h, fill, { r = 0, deg = 0, ...more } = {}) =>
      put(parent, "rect", { name, w: u(w), h: u(h), r: (Array.isArray(r) ? r : [r, r, r, r]).map(u), fill: paint(fill), m: turn(u(x), u(y), u(w), u(h), deg), ...more }),
    /** by its middle */
    circle: (parent, name, cx, cy, rx, fill, { ry = rx, deg = 0, ...more } = {}) =>
      put(parent, "ellipse", { name, w: u(rx * 2), h: u(ry * 2), fill: paint(fill), m: turn(u(cx - rx), u(cy - ry), u(rx * 2), u(ry * 2), deg), ...more }),
    /** SVG path data in page coordinates */
    path: (parent, name, d, fill, more = {}) => {
      const p = svgDToPath(d);
      return put(parent, "path", { name, path: unit === 1 ? p : transformPath(p, [unit, 0, 0, unit, 0, 0]), fill: paint(fill), stroke: null, ...more });
    },
    /** A picture inside a frame that cuts it; the picture can be moved and replaced. `focus`: which part stays visible */
    picture: (parent, name, asset, x, y, w, h, { zoom = 1, fx = 0.5, fy = 0.5, r = 0, ...more } = {}) => {
      const a = doc.assets[asset];
      const s = Math.max(u(w) / a.w, u(h) / a.h) * zoom;
      const frame = k.rect(parent, name, x, y, w, h, "#d8d2c8", { r, ...more });
      frame.children = [];
      put(frame, "image", { name: "Picture (replace me)", assetId: asset, w: a.w * s, h: a.h * s, m: [1, 0, 0, 1, (u(w) - a.w * s) * fx, (u(h) - a.h * s) * fy] });
      return frame;
    },
    image: (parent, name, asset, x, y, w, more = {}) => {
      const a = doc.assets[asset];
      const h = (w * a.h) / a.w;
      const { deg = 0, ...rest } = more;
      return put(parent, "image", { name, assetId: asset, w: u(w), h: u(h), m: turn(u(x), u(y), u(w), u(h), deg), ...rest });
    },
    /**
     * Live text in a frame. `body`: a text, or paragraphs [{ s: style id, t: "with *slanted* words", a: paragraph attributes }].
     * `base` puts the first baseline at y instead of the top of the frame.
     */
    text: (parent, name, x, y, w, h, body, { size = 12, font = SANS, weight = 400, italic = false, lh = 1.25, track = 0, color = "#111111", align = "left", caps, base = false, columns = 1, gutter = 0, vAlign = "top", deg = 0, ...more } = {}) => {
      const list = Array.isArray(body) ? body : String(body).split("\n").map((t) => ({ t }));
      const story = { paragraphs: list.map((p) => ({ runs: p.runs || runs(p.t), ...(p.s ? { styleId: p.s } : {}), ...(p.a ? { attrs: p.a } : {}) })) };
      const storyId = doc.createStory(story);
      doc.stories[storyId].defaults = {
        char: { fontFamily: font, fontSize: size, fontWeight: weight, fontStyle: italic ? "italic" : "normal", ...(track ? { tracking: track } : {}), ...(caps ? { caps } : {}) },
        para: { align, lineHeight: lh },
      };
      const top = base ? u(y) - size * (lh / 2 + RISE[font]) : u(y);
      return put(parent, "text", { name, storyId, w: u(w), h: h == null ? null : u(h), mode: "frame", columns, gutter: u(gutter), vAlign, fill: paint(color), m: turn(u(x), top, u(w), h == null ? 0 : u(h), deg), flowIndex: 0, ...more });
    },
    /** Another frame that the same text flows into. */
    flow: (first, parent, name, x, y, w, h, { columns = 1, gutter = 0 } = {}) => {
      const n = doc.framesOfStory(first.storyId).length;
      first.linked = true;
      return put(parent, "text", { name, storyId: first.storyId, w: u(w), h: u(h), mode: "frame", columns, gutter: u(gutter), fill: first.fill, m: [1, 0, 0, 1, u(x), u(y)], flowIndex: n, linked: true });
    },
    /** A layer that changes everything below it; inside a picture only that picture. */
    adjust: (parent, name, group, id, params, more = {}) => put(parent, "adjust", { name, effect: { group, id }, params, ...more }),
    asset: async (media, file, w, h) => {
      const bytes = await media(file);
      return doc.addAsset({ name: file, mime: file.endsWith(".jpg") ? "image/jpeg" : "image/webp", w, h, bytes });
    },
    /** Notes for the person who opens the template, outside the page. */
    done: () => {
      doc.relink();
      doc.history.clear();
      return doc;
    },
  };
  return k;
}

/** The size of a font given in points, in document pixels. */
export const points = (dpi) => (v) => (v * dpi) / 72;

/** The torn edge of a sheet of paper from left to right: SVG path pieces with a rough line. `rough`: how far it strays */
export function torn(rand, pts, rough = 12, step = 9) {
  const out = [];
  let [a, b, c] = [0, 0, 0];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const l = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(l / step));
    const [nx, ny] = [-(y1 - y0) / l, (x1 - x0) / l];
    for (let j = i ? 1 : 0; j <= n; j++) {
      a = a * 0.93 + (rand() - 0.5) * 0.5;
      b = b * 0.6 + (rand() - 0.5) * 0.7;
      c = (rand() - 0.5) * 0.35;
      const d = (a + b + c) * rough;
      const t = j / n;
      out.push([x0 + (x1 - x0) * t + nx * d, y0 + (y1 - y0) * t + ny * d]);
    }
  }
  return out;
}
export const toPath = (pts, close = true) => `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${close ? "Z" : ""}`;
