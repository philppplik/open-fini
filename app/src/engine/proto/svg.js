// SVG render of Proto layers without a browser (`ofini proto render` and `assets`, and SVG pictures in the app:
// proto/export-image.js; docs/concepts/proto-studio.md §4.4).
//
// The layer is resolved (engine/proto/resolve.js: instances, variables in the chosen modes, styles) and laid out by the
// pure solver (engine/proto/layout.js) inside its top-level frame, so fill and hug sizes come out as on the canvas;
// then every visible layer is drawn from the resolved fields: fills (solid, gradients, meshes, images),
// strokes (inside, center, outside, per-side widths), corner radii, drop shadows, layer blur, opacity, blend modes,
// rotation, clipping, vector paths and lines, and text from the solver's lines. The result is **approximate**: text
// uses the PDF base-14 metrics (no kerning, no real fonts), conic gradients are drawn as wedges, inner
// shadows, shadow spread and background blur are left out. Those omissions are listed in `notes`.
//
// Public API
//   renderSvg(model, key, opts?) → { svg, width, height, approximate: true, notes: string[], warnings }
//       key    a layer id, or an instance-inner key such as "n5/n22"
//       opts   { modes?: { collectionId: modeId }, measurer?, media?: "embed"|"link"|"none", scale?: number,
//                background?: string|null }   modes are set on the top-level layer (they win over its own choice)
//   renderSvgSheet(model, [{ id, x, y }], { w, h, background?, title?, scale?, … }) → { svg, notes }   several layers on one sheet
//   withModes(model, topId, modes) → model
import { createResolver } from "./resolve.js";
import { layout } from "./layout.js";
import { textStyleOf, fontStack, hexAlpha, bordersOf, visibleStrokes, layoutOf, nodeCss, fadedMesh } from "./css.js";
import { fillsMarkup } from "./codegen/svg-fills.js";
import { meshPng } from "../paint/mesh-image.js";
import { field } from "./schema.js";
import { ancestors } from "./tree.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const numOr = (v, d) => (finite(v) ? v : d);
const f = (n) => String(Math.round(n * 1000) / 1000);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const CONTAINERS = new Set(["frame", "component", "componentSet", "instance", "slot"]);
const MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg" };
const BLEND_OK = /^[a-z-]+$/;

/** A hex color (with an opacity) as SVG paint attributes: `fill="#rrggbb" fill-opacity="0.5"`. */
function paint(attr, hex, opacity = 1) {
  const c = hexAlpha(hex, opacity);
  if (!c) return null;
  if (c.length === 7) return `${attr}="${c}"`;
  const a = parseInt(c.slice(7, 9), 16) / 255;
  return `${attr}="${c.slice(0, 7)}" ${attr}-opacity="${f(a)}"`;
}

/** Corner radii made to fit the box as CSS does: all shrink by the same factor. */
function fitRadii(w, h, radii) {
  const [a, b, c, d] = radii;
  const k = Math.min(1, w / (a + b || 1), w / (c + d || 1), h / (a + d || 1), h / (b + c || 1));
  return radii.map((r) => r * k);
}

/** A rounded rectangle as SVG: a <rect> for equal radii, a path otherwise. */
function roundRect(x, y, w, h, radii, attrs) {
  w = Math.max(0, w);
  h = Math.max(0, h);
  const [tl, tr, br, bl] = fitRadii(w, h, radii);
  if (tl === tr && tr === br && br === bl) return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"${tl ? ` rx="${f(tl)}"` : ""} ${attrs}/>`;
  return `<path d="${roundPath(x, y, w, h, [tl, tr, br, bl])}" ${attrs}/>`;
}
function roundPath(x, y, w, h, [tl, tr, br, bl]) {
  return `M${f(x + tl)} ${f(y)}H${f(x + w - tr)}${tr ? `A${f(tr)} ${f(tr)} 0 0 1 ${f(x + w)} ${f(y + tr)}` : ""}V${f(y + h - br)}${br ? `A${f(br)} ${f(br)} 0 0 1 ${f(x + w - br)} ${f(y + h)}` : ""}H${f(x + bl)}${bl ? `A${f(bl)} ${f(bl)} 0 0 1 ${f(x)} ${f(y + h - bl)}` : ""}V${f(y + tl)}${tl ? `A${f(tl)} ${f(tl)} 0 0 1 ${f(x + tl)} ${f(y)}` : ""}Z`;
}

function radiiOf(node) {
  const v = node.radius;
  if (Array.isArray(v) && v.length === 4) return v.map((x) => Math.max(0, numOr(x, 0)));
  const r = Math.max(0, numOr(v, 0));
  return [r, r, r, r];
}

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

class Painter {
  constructor(model, opts) {
    this.model = model;
    this.opts = opts;
    this.defs = [];
    this.notes = new Set();
    this.seq = 0;
  }
  id(prefix) {
    return `ofp-${this.opts.idPrefix || ""}${prefix}${++this.seq}`;
  }
  note(s) {
    this.notes.add(s);
  }

  /** The outline of a box layer as path data. */
  outline(r, b) {
    if (r.type !== "ellipse") return roundPath(b.x, b.y, b.w, b.h, fitRadii(b.w, b.h, radiiOf(r.node)));
    const [rx, ry] = [b.w / 2, b.h / 2];
    return `M${f(b.x)} ${f(b.y + ry)}A${f(rx)} ${f(ry)} 0 1 1 ${f(b.x + b.w)} ${f(b.y + ry)}A${f(rx)} ${f(ry)} 0 1 1 ${f(b.x)} ${f(b.y + ry)}Z`;
  }

  /** The SVG shape of a layer's outline (for fills, clips and shadows), offset by `grow` on every side. */
  shape(r, b, attrs, grow = 0) {
    if (r.type === "ellipse") return `<ellipse cx="${f(b.x + b.w / 2)}" cy="${f(b.y + b.h / 2)}" rx="${f(Math.max(0, b.w / 2 + grow))}" ry="${f(Math.max(0, b.h / 2 + grow))}" ${attrs}/>`;
    const radii = fitRadii(b.w, b.h, radiiOf(r.node)).map((x) => (x > 0 ? Math.max(0, x + grow) : 0));
    return roundRect(b.x - grow, b.y - grow, b.w + 2 * grow, b.h + 2 * grow, radii, attrs);
  }

  /** A picture or mesh fill of the box `b`, clipped to an SVG shape. */
  imageFill(shape, b, fill) {
    const media = this.model.media?.[fill.media];
    if (fill.type === "mesh") {
      const bytes = meshPng(fadedMesh(fill));
      if (!bytes) return "";
      const id = this.id("c");
      this.defs.push(`<clipPath id="${id}">${shape}</clipPath>`);
      return `<image href="data:image/png;base64,${bytesToBase64(bytes)}" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" preserveAspectRatio="none" clip-path="url(#${id})"/>`;
    }
    if (!isObj(media)) return "";
    let href;
    const mode = this.opts.media || "embed";
    if (mode === "none") return "";
    if (mode === "embed" && media.bytes instanceof Uint8Array && MIME_EXT[media.mime]) href = `data:${media.mime};base64,${bytesToBase64(media.bytes)}`;
    else href = `media/${fill.media}.${MIME_EXT[media.mime] || "bin"}`;
    const fit = fill.fit || "cover";
    const [px, py] = Array.isArray(fill.pos) ? fill.pos : [0.5, 0.5];
    const al = (v) => (numOr(v, 0.5) < 0.34 ? "Min" : numOr(v, 0.5) > 0.66 ? "Max" : "Mid");
    const clip = this.id("c");
    this.defs.push(`<clipPath id="${clip}">${shape}</clipPath>`);
    const op = numOr(fill.opacity, 1) < 1 ? ` opacity="${f(numOr(fill.opacity, 1))}"` : "";
    if (fit === "none" || fit === "tile") {
      const w = numOr(media.w, b.w);
      const h = numOr(media.h, b.h);
      if (fit === "tile") {
        const pat = this.id("p");
        this.defs.push(`<pattern id="${pat}" patternUnits="userSpaceOnUse" x="${f(b.x + (b.w - w) * numOr(px, 0.5))}" y="${f(b.y + (b.h - h) * numOr(py, 0.5))}" width="${f(w)}" height="${f(h)}"><image href="${esc(href)}" width="${f(w)}" height="${f(h)}"/></pattern>`);
        return `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="url(#${pat})" clip-path="url(#${clip})"${op}/>`;
      }
      return `<image href="${esc(href)}" x="${f(b.x + (b.w - w) * numOr(px, 0.5))}" y="${f(b.y + (b.h - h) * numOr(py, 0.5))}" width="${f(w)}" height="${f(h)}" clip-path="url(#${clip})"${op}/>`;
    }
    const par = fit === "fill" ? "none" : `x${al(px)}Y${al(py)} ${fit === "contain" ? "meet" : "slice"}`;
    return `<image href="${esc(href)}" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" preserveAspectRatio="${par}" clip-path="url(#${clip})"${op}/>`;
  }

  /** Fills of a box layer, bottom to top. Gradients and pictures lie inside its border, as in CSS. */
  fills(r, b) {
    const [t, rt, bt, l] = bordersOf(r);
    const pad = { x: b.x + l, y: b.y + t, w: Math.max(0, b.w - l - rt), h: Math.max(0, b.h - t - bt) };
    return this.fillList(r).map((fill) => {
      if (fill.type === "solid") {
        const p = paint("fill", fill.color, numOr(fill.opacity, 1));
        return p ? this.shape(r, b, p) : "";
      }
      if (fill.type === "image" || fill.type === "mesh") return this.imageFill(this.shape(r, b, ""), pad, fill);
      return `<g transform="translate(${f(pad.x)} ${f(pad.y)})">${fillsMarkup({ fills: [fill], d: this.outline(r, { ...b, x: -l, y: -t }), rule: "nonzero", w: pad.w, h: pad.h })}</g>`;
    }).join("");
  }

  fillList(r) {
    return (Array.isArray(r.node.fills) ? r.node.fills : []).filter((x) => isObj(x) && x.visible !== false);
  }

  /** The stroke dash of a dashed CSS border `w` px wide. */
  dash(s) {
    if (!Array.isArray(s.dash) || !s.dash.length) return "";
    return s.w >= 3 ? ` stroke-dasharray="${f(s.w * 2)} ${f(s.w)}"` : ` stroke-dasharray="${f(s.w * 3)} ${f(s.w * 2)}"`;
  }

  /** The border (first inside stroke) and the outline (first center stroke); the others are rings (boxShadows). */
  strokes(r, b) {
    const out = [];
    const strokes = visibleStrokes(r.node);
    const inside = strokes.find((s) => (s.align || "inside") === "inside");
    const center = strokes.find((s) => s.align === "center");
    if (inside) {
      const w = numOr(inside.w, 1);
      if (Array.isArray(inside.sides) && inside.sides.length === 4 && new Set(inside.sides.map((x) => numOr(x, 0))).size > 1) {
        // per-side widths: four strips (inside, as the CSS border; corner radii are not followed)
        const [t, rr, bb, l] = bordersOf(r);
        const c = paint("fill", inside.color);
        const strip = (x, y, sw, sh) => (sw > 0 && sh > 0 ? `<rect x="${f(x)}" y="${f(y)}" width="${f(sw)}" height="${f(sh)}" ${c}/>` : "");
        out.push(strip(b.x, b.y, b.w, t) + strip(b.x + b.w - rr, b.y, rr, b.h) + strip(b.x, b.y + b.h - bb, b.w, bb) + strip(b.x, b.y, l, b.h));
      } else out.push(this.shape(r, b, `fill="none" ${paint("stroke", inside.color)} stroke-width="${f(w)}"${this.dash(inside)}`, -w / 2));
    }
    if (center) out.push(this.shape(r, b, `fill="none" ${paint("stroke", center.color)} stroke-width="${f(center.w)}"${this.dash(center)}`));
    return out.join("");
  }

  /** Drop shadows and outside strokes of a box layer: copies of its outline under the fills, not under the layer itself. */
  shadows(r, b) {
    const out = [];
    let reach = 10;
    for (const e of Array.isArray(r.node.effects) ? r.node.effects : []) {
      if (!isObj(e) || e.visible === false || e.type !== "shadow") continue;
      if (e.inset) {
        this.note("inner shadows are left out");
        continue;
      }
      if (numOr(e.spread, 0)) this.note("shadow spread is approximated by growing the outline");
      const p = paint("fill", e.color);
      if (!p) continue;
      const blur = Math.max(0, numOr(e.blur, 0));
      let filter = "";
      if (blur > 0) {
        const id = this.id("s");
        const m = blur * 1.5 + 2;
        const g = b.w && b.h ? [b.x - m - Math.max(0, numOr(e.spread, 0)), b.y - m - Math.max(0, numOr(e.spread, 0)), b.w + 2 * (m + Math.max(0, numOr(e.spread, 0))), b.h + 2 * (m + Math.max(0, numOr(e.spread, 0)))] : [b.x - m, b.y - m, b.w + 2 * m, b.h + 2 * m];
        this.defs.push(`<filter id="${id}" filterUnits="userSpaceOnUse" x="${f(g[0])}" y="${f(g[1])}" width="${f(g[2])}" height="${f(g[3])}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${f(blur / 2)}"/></filter>`);
        filter = ` filter="url(#${id})"`;
      }
      reach = Math.max(reach, blur * 2 + Math.abs(numOr(e.x, 0)) + Math.abs(numOr(e.y, 0)) + Math.abs(numOr(e.spread, 0)) + 10);
      out.push(`<g transform="translate(${f(numOr(e.x, 0))} ${f(numOr(e.y, 0))})"${filter}>${this.shape(r, b, p, numOr(e.spread, 0))}</g>`);
    }
    const rings = [];
    let far = 0;
    for (const s of visibleStrokes(r.node)) {
      if (s.align !== "outside") continue;
      far += numOr(s.w, 1);
      rings.unshift(this.shape(r, b, paint("fill", s.color), far));
    }
    out.push(...rings);
    if (!out.length) return "";
    if (this.fillList(r).some((x) => x.type === "solid" && hexAlpha(x.color, numOr(x.opacity, 1))?.length === 7)) return out.join("");
    reach += far;
    const id = this.id("c");
    this.defs.push(`<clipPath id="${id}"><path clip-rule="evenodd" d="M${f(b.x - reach)} ${f(b.y - reach)}h${f(b.w + 2 * reach)}v${f(b.h + 2 * reach)}h${f(-b.w - 2 * reach)}Z${this.outline(r, b)}"/></clipPath>`);
    return `<g clip-path="url(#${id})">${out.join("")}</g>`;
  }

  /** A filter for layer blur and the drop shadows of vectors and text (as `filter: drop-shadow()` in css.js). */
  layerFilter(r, path) {
    const parts = [];
    let src = "SourceGraphic";
    for (const e of Array.isArray(r.node.effects) ? r.node.effects : []) {
      if (!isObj(e) || e.visible === false) continue;
      if (e.type === "blur" && numOr(e.radius, 0) > 0) {
        parts.push(`<feGaussianBlur in="${src}" stdDeviation="${f(numOr(e.radius, 0))}" result="b${parts.length}"/>`);
        src = `b${parts.length - 1}`;
      } else if (e.type === "backgroundBlur") this.note("background blur is left out");
    }
    if (path) {
      for (const e of Array.isArray(r.node.effects) ? r.node.effects : []) {
        if (!isObj(e) || e.visible === false || e.type !== "shadow" || e.inset) continue;
        const c = hexAlpha(e.color);
        if (!c) continue;
        const op = c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1;
        parts.push(`<feDropShadow in="${src}" dx="${f(numOr(e.x, 0))}" dy="${f(numOr(e.y, 0))}" stdDeviation="${f(Math.max(0, numOr(e.blur, 0)) / 2)}" flood-color="${c.slice(0, 7)}" flood-opacity="${f(op)}" result="d${parts.length}"/>`);
        src = `d${parts.length - 1}`;
      }
    }
    if (!parts.length) return "";
    const id = this.id("f");
    this.defs.push(`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">${parts.join("")}</filter>`);
    return ` filter="url(#${id})"`;
  }

  /** A vector or line as in the browser (css.js ▸ svgOf): every fill, caps, joins and arrowheads. */
  vector(r, b) {
    const v = nodeCss(r, {}).svg;
    const s = visibleStrokes(r.node)[0];
    const color = s && paint("stroke", s.color);
    const ends = `${v.cap ? ` stroke-linecap="${v.cap}"` : ""}${v.join ? ` stroke-linejoin="${v.join}"` : ""}`;
    const stroke = color ? `${color} stroke-width="${v.strokeWidth}"${v.dash ? ` stroke-dasharray="${v.dash}"` : ""}${ends}` : 'stroke="none"';
    let out;
    if (r.type === "line") out = `<line x1="0" y1="0" x2="${f(b.w)}" y2="${f(b.h)}" ${stroke}/>`;
    else {
      if (!v.d) return "";
      const fills = this.fillList(r);
      const d = `d="${esc(v.d)}" fill-rule="${v.rule}"`;
      if (fills.every((x) => x.type === "solid")) {
        const top = fills[fills.length - 1];
        out = fills.slice(0, -1).map((x) => `<path ${d} ${paint("fill", x.color, numOr(x.opacity, 1)) || 'fill="none"'}/>`).join("") + `<path ${d} ${(top && paint("fill", top.color, numOr(top.opacity, 1))) || 'fill="none"'} ${stroke}/>`;
      } else {
        const box = { x: 0, y: 0, w: b.w, h: b.h };
        out = fills.map((x) => (x.type === "image" || x.type === "mesh" ? this.imageFill(`<path ${d.replace("fill-rule", "clip-rule")}/>`, box, x) : fillsMarkup({ fills: [x], d: v.d, rule: v.rule, w: b.w, h: b.h }))).join("") + (color ? `<path ${d} fill="none" ${stroke}/>` : "");
      }
    }
    if (color && v.arrows?.fill) out += `<path d="${v.arrows.fill}" ${paint("fill", s.color)}/>`;
    if (color && v.arrows?.line) out += `<path d="${v.arrows.line}" fill="none" ${color} stroke-width="${v.strokeWidth}" stroke-linecap="${v.cap || "round"}" stroke-linejoin="round"/>`;
    return `<g transform="translate(${f(b.x)} ${f(b.y)})">${out}</g>`;
  }

  text(r, b) {
    if (!Array.isArray(b.lines) || !b.lines.length) return "";
    const base = textStyleOf(r.node);
    const runs = Array.isArray(r.node.text?.runs) ? r.node.text.runs : [];
    const s0 = visibleStrokes(r.node)[0];
    const strokeAttr = s0 ? ` ${paint("stroke", s0.color) || ""} stroke-width="${f(Math.max(0, numOr(s0.w, 1)))}"` : "";
    const out = [];
    for (const line of b.lines) {
      let start = true;
      const spans = line.segs.map((seg) => {
        const s = { ...base, ...(isObj(runs[seg.run]?.s) ? runs[seg.run].s : {}) };
        const attrs = [`x="${f(b.x + line.x + seg.x)}"`, `font-family="${esc(fontStack(s.font))}"`, `font-size="${f(Math.max(0.5, numOr(s.size, 16)))}"`];
        if (numOr(s.weight, 400) !== 400) attrs.push(`font-weight="${f(numOr(s.weight, 400))}"`);
        if (s.italic) attrs.push('font-style="italic"');
        if (numOr(s.tracking, 0)) attrs.push(`letter-spacing="${f(numOr(s.tracking, 0))}"`);
        if (s.decoration === "underline" || s.decoration === "strike") attrs.push(`text-decoration="${s.decoration === "strike" ? "line-through" : "underline"}"`);
        attrs.push(paint("fill", s.color) || 'fill="#000000"');
        const t = s.case === "upper" ? seg.text.toUpperCase() : s.case === "lower" ? seg.text.toLowerCase() : s.case === "title" && start ? seg.text.charAt(0).toUpperCase() + seg.text.slice(1) : seg.text;
        start = /\s$/.test(seg.text);
        return `<tspan ${attrs.join(" ")}>${esc(t)}</tspan>`;
      });
      out.push(`<text y="${f(b.y + line.baseline)}" xml:space="preserve"${strokeAttr}>${spans.join("")}</text>`);
    }
    return out.join("");
  }

  node(r, boxes) {
    const b = boxes.get(r.key);
    if (!b) return ""; // hidden
    const node = r.node;
    const attrs = [`data-key="${esc(r.key)}"`];
    const opacity = Math.max(0, Math.min(1, numOr(field(node, "opacity"), 1)));
    if (opacity < 1) attrs.push(`opacity="${f(opacity)}"`);
    const blend = field(node, "blend");
    if (blend && blend !== "normal" && BLEND_OK.test(blend)) attrs.push(`style="mix-blend-mode:${blend}"`);
    const rot = numOr(field(node, "rot"), 0);
    if (rot) attrs.push(`transform="rotate(${f(rot)} ${f(b.x + b.w / 2)} ${f(b.y + b.h / 2)})"`);
    const path = r.type === "vector" || r.type === "line" || r.type === "boolean";
    const filter = this.layerFilter(r, path || r.type === "text");
    let body = "";
    if (path) body = this.vector(r, b);
    else {
      // text shadows are drop shadows of the glyphs (layerFilter), not of the box
      body = (r.type === "text" ? "" : this.shadows(r, b)) + this.fills(r, b);
      if (r.type !== "text") body += this.strokes(r, b);
      if (r.type === "text") body += this.text(r, b);
    }
    const order = CONTAINERS.has(r.type) && layoutOf(node).reverseZ ? [...r.children].reverse() : r.children;
    let kids = r.type === "boolean" ? "" : order.map((c) => this.node(c, boxes)).join("");
    if (kids && CONTAINERS.has(r.type) && (field(node, "clip") === true || field(node, "scroll") !== "none")) {
      const id = this.id("c");
      // what a frame cuts off, it cuts inside its border
      const [t, rt, bt, l] = bordersOf(r);
      const even = t === rt && rt === bt && bt === l;
      this.defs.push(`<clipPath id="${id}">${even ? this.shape(r, b, "", -t) : roundRect(b.x + l, b.y + t, b.w - l - rt, b.h - t - bt, radiiOf(node).map((x) => Math.max(0, x - Math.max(t, rt, bt, l))), "")}</clipPath>`);
      kids = `<g clip-path="url(#${id})">${kids}</g>`;
    }
    return `<g ${attrs.join(" ")}${filter}>${body}${kids}</g>`;
  }
}

/**
 * The model with `modes` set on a top-level layer, so a --mode choice wins over the mode the layer itself picks
 * (layers deeper inside that pick their own mode keep it, as on the canvas). The input is not changed.
 */
export function withModes(model, topId, modes) {
  const n = model.nodes?.[topId];
  if (!modes || !Object.keys(modes).length || !isObj(n)) return model;
  return { ...model, nodes: { ...model.nodes, [topId]: { ...n, modes: { ...(isObj(n.modes) ? n.modes : {}), ...modes } } } };
}

/** Finds the resolved node with a key in a resolved tree. */
function findKey(root, key) {
  const stack = [root];
  while (stack.length) {
    const r = stack.pop();
    if (r.key === key) return r;
    for (const c of r.children) stack.push(c);
  }
  return null;
}

/**
 * Renders one layer as an SVG document (see the header).
 * @param {object} model
 * @param {string} key
 * @param {{ modes?: object, measurer?: object, media?: "embed"|"link"|"none", scale?: number, background?: string|null }} [opts]
 */
export function renderSvg(model, key, opts = {}) {
  const realId = String(key).split("/")[0];
  if (!isObj(model.nodes?.[realId])) throw new Error(`No layer “${key}”.`);
  const up = ancestors(model, realId);
  const topId = up.length ? up[up.length - 1] : realId;
  model = withModes(model, topId, opts.modes);
  const resolver = createResolver(model, opts.modes ? { modes: opts.modes } : {});
  const top = resolver.tree(topId);
  const target = top && findKey(top, key);
  if (!target) throw new Error(`No layer “${key}” in the resolved design.`);
  const L = layout(top, { origin: true, measurer: opts.measurer });
  const box = L.boxes.get(target.key);
  if (!box) throw new Error(`The layer “${key}” is hidden; nothing to render.`);
  const P = new Painter(model, opts);
  const body = P.node(target, L.boxes);
  const scale = numOr(opts.scale, 1) > 0 ? numOr(opts.scale, 1) : 1;
  const w = Math.max(1, box.w);
  const h = Math.max(1, box.h);
  const bg = opts.background ? paint("fill", opts.background) : null;
  const name = String(target.node?.name || target.key);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w * scale)}" height="${f(h * scale)}" viewBox="${f(box.x)} ${f(box.y)} ${f(w)} ${f(h)}" data-approximate="true">`,
    `<title>${esc(name)}</title>`,
    `<desc>Rendered by ofini proto (pure layout solver, approximate: base-14 font metrics).</desc>`,
    P.defs.length ? `<defs>${P.defs.join("")}</defs>` : "",
    bg ? `<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(w)}" height="${f(h)}" ${bg}/>` : "",
    body,
    "</svg>",
    "",
  ].join("\n");
  return { svg, width: w * scale, height: h * scale, approximate: true, notes: [...P.notes], warnings: resolver.warnings.slice() };
}

/**
 * Several layers of a page as one SVG document: each at its place on a sheet of w × h px.
 * @param {object} model
 * @param {{ id: string, x: number, y: number }[]} parts
 * @param {{ w: number, h: number, background?: string|null, title?: string, scale?: number, measurer?: object }} opts
 */
export function renderSvgSheet(model, parts, { w, h, background = null, title = "", scale = 1, ...opts }) {
  const notes = new Set();
  const inner = parts.map((p, i) => {
    const r = renderSvg(model, p.id, { ...opts, idPrefix: `${i}-` });
    for (const n of r.notes) notes.add(n);
    return r.svg.trim().replace("<svg ", `<svg x="${f(p.x)}" y="${f(p.y)}" overflow="visible" `);
  });
  const bg = background ? paint("fill", background) : null;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w * scale)}" height="${f(h * scale)}" viewBox="0 0 ${f(w)} ${f(h)}">`,
    title ? `<title>${esc(title)}</title>` : "",
    bg ? `<rect width="${f(w)}" height="${f(h)}" ${bg}/>` : "",
    ...inner,
    "</svg>",
    "",
  ].join("\n");
  return { svg, notes: [...notes] };
}
