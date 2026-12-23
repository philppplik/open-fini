// The gate every vector asset passes, whatever source it comes from (docs/assets.md ▸ Security). Pure: no DOM.
//
// An SVG from a server or an extension is untrusted. `cleanSvg` never repairs the text: it parses it with the parser of
// the SVG importers (engine/office/xml.js: no DOM, no entities, no DTD), reads only shapes, groups, gradients and
// presentation attributes from an allow-list, and WRITES A NEW document from those values. Scripts, event handlers,
// style sheets, links, images, text, foreign content and references outside the file have no way through. The result is
// what the preview shows (in an <img>, never as markup of the page) and what the normal SVG importers get.
//
//   cleanSvg(text, { color?, mono? }) → { svg, width, height, mono, notes }     throws AssetError
//     color   what `currentColor` becomes (#rrggbb)
//     mono    treat unpainted and black shapes like `currentColor` (sets that declare one color)
//     mono (result)   every paint follows `color`, so the asset takes one color
//     notes   what was left out and changes how the picture looks (texts for the user)
//
// One-color icons are also simplified: shapes that can share a layer without changing the picture (same stroke, or
// fills that do not touch) become one path, so an icon is one thing to recolor instead of five lines.
import { parseXml, escAttr } from "../engine/office/xml.js";
import { svgDToPath, pathToSvgD, pathBBox, ellipsePath, rectPath, polylineSubpath, transformPath } from "../engine/vector/path.js";
import { mul, translate, scale, rotate, skew, det, ident, isIdentity } from "../core/math.js";
import { t } from "../i18n/index.js";

export class AssetError extends Error {
  constructor(message, code = "asset") {
    super(message);
    this.name = "AssetError";
    this.code = code;
  }
}

export const SVG_LIMITS = Object.freeze({ bytes: 512 * 1024, depth: 32, elements: 4000, size: 1e5 });

const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,24}|(rgb|hsl)a?\([\d\s.,%/+-]{1,60}\))$/i;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(px|%)?$/i;
const URL_REF = /^url\(\s*(["']?)#([\w.:-]{1,128})\1\s*\)/;
const PATH_D = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;
const word = (...list) => (v) => (list.includes(v) ? v : null);
const number = (v) => (NUMBER.test(v) ? v : null);
const paint = (v) => {
  const ref = URL_REF.exec(v);
  return ref ? `url(#${ref[2]})` : COLOR.test(v) ? v : null;
};
/** Presentation attributes that are read, each with its check. Nothing else is. */
const STYLE = {
  fill: paint, stroke: paint, color: (v) => (COLOR.test(v) ? v : null),
  "fill-opacity": number, "stroke-opacity": number, opacity: number,
  "fill-rule": word("nonzero", "evenodd"),
  "stroke-width": number, "stroke-linecap": word("butt", "round", "square"), "stroke-linejoin": word("miter", "round", "bevel"), "stroke-miterlimit": number,
  "stroke-dasharray": (v) => (/^[\d\s.,e-]{1,400}$/i.test(v) ? v : null), "stroke-dashoffset": number,
  display: word("none"), visibility: word("hidden", "visible"),
};
const INHERIT = Object.keys(STYLE).filter((k) => k !== "opacity" && k !== "display");
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const tagOf = (el) => String(el.local || "").toLowerCase();
const kids = (el) => el.children.filter((c) => typeof c !== "string");
const num = (v, d = 0) => {
  const n = parseFloat(v);
  return Number.isFinite(n) && Math.abs(n) <= SVG_LIMITS.size ? n : d;
};

function transformOf(v) {
  let m = ident();
  if (!v || v.length > 2000) return m;
  for (const [, fn, args] of v.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const a = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!a.length || !a.every((x) => Number.isFinite(x) && Math.abs(x) <= SVG_LIMITS.size)) continue;
    const rad = (a[0] * Math.PI) / 180;
    if (fn === "matrix" && a.length === 6) m = mul(m, a);
    else if (fn === "translate") m = mul(m, translate(a[0], a[1] || 0));
    else if (fn === "scale") m = mul(m, scale(a[0], a[1] ?? a[0]));
    else if (fn === "rotate") m = mul(m, a.length >= 3 ? mul(translate(a[1], a[2]), mul(rotate(rad), translate(-a[1], -a[2]))) : rotate(rad));
    else if (fn === "skewX") m = mul(m, skew(rad, 0));
    else if (fn === "skewY") m = mul(m, skew(0, rad));
  }
  return m;
}

/** The element's own style: presentation attributes, then its style attribute, then where a finished animation ends. */
function styleOf(el) {
  const out = {};
  const put = (k, v) => {
    const ok = own(STYLE, k)?.(String(v).trim());
    if (ok != null) out[k] = ok;
  };
  for (const k of Object.keys(STYLE)) if (own(el.attrs, k) !== undefined) put(k, el.attrs[k]);
  const css = own(el.attrs, "style");
  if (css && css.length < 4000) {
    for (const d of css.split(";")) {
      const i = d.indexOf(":");
      if (i > 0) put(d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).replace(/!important/i, ""));
    }
  }
  // icons that draw themselves start invisible: take the last frame
  for (const a of kids(el)) {
    if (!/^(animate|set)$/.test(tagOf(a)) || own(a.attrs, "fill") !== "freeze") continue;
    const k = own(a.attrs, "attributeName");
    const end = own(a.attrs, "to") ?? String(own(a.attrs, "values") || "").split(";").filter((s) => s.trim()).pop();
    if (k && end !== undefined && k in STYLE) {
      put(k, end);
      if (k === "stroke-dashoffset" && num(end) === 0) out["stroke-dasharray"] = null; // fully drawn: a plain line
    }
  }
  return out;
}

function shapePath(el, tag) {
  const a = (k, d = 0) => num(own(el.attrs, k), d);
  switch (tag) {
    case "path": {
      const d = own(el.attrs, "d") || "";
      return PATH_D.test(d) ? svgDToPath(d) : null;
    }
    case "rect": {
      const [w, h] = [a("width"), a("height")];
      if (!(w > 0 && h > 0)) return null;
      const r = Math.min(Math.max(0, own(el.attrs, "rx") !== undefined ? a("rx") : a("ry")), w / 2, h / 2);
      return transformPath(rectPath(w, h, r), translate(a("x"), a("y")));
    }
    case "circle":
    case "ellipse": {
      const rx = tag === "circle" ? a("r") : a("rx");
      const ry = tag === "circle" ? rx : a("ry");
      return rx > 0 && ry > 0 ? transformPath(ellipsePath(rx * 2, ry * 2), translate(a("cx") - rx, a("cy") - ry)) : null;
    }
    case "line":
      return { subpaths: [polylineSubpath([[a("x1"), a("y1")], [a("x2"), a("y2")]], false)] };
    case "polyline":
    case "polygon": {
      const n = String(own(el.attrs, "points") || "").split(/[\s,]+/).filter(Boolean).map((x) => num(x, NaN));
      const pts = [];
      for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
      return pts.length > 1 && pts.flat().every(Number.isFinite) ? { subpaths: [polylineSubpath(pts, tag === "polygon")] } : null;
    }
    default:
      return null;
  }
}

const GRADIENT_ATTRS = ["x1", "y1", "x2", "y2", "cx", "cy", "r", "fx", "fy"];

/** A gradient written again from checked values; `href` chains are followed for stops and geometry. */
function gradient(el, byId, id, resolve) {
  const chain = [el];
  while (chain.length < 8) {
    const last = chain[chain.length - 1];
    const next = byId.get(String(own(last.attrs, "href") ?? own(last.attrs, "xlink:href") ?? "").replace(/^#/, ""));
    if (!next || chain.includes(next) || !/gradient$/.test(tagOf(next))) break;
    chain.push(next);
  }
  const attrs = [];
  const first = (k) => chain.map((g) => own(g.attrs, k)).find((v) => v !== undefined);
  for (const k of GRADIENT_ATTRS) {
    const v = first(k);
    if (v !== undefined && number(v.trim())) attrs.push(` ${k}="${v.trim()}"`);
  }
  if (first("gradientUnits") === "userSpaceOnUse") attrs.push(' gradientUnits="userSpaceOnUse"');
  const m = transformOf(first("gradientTransform"));
  if (!isIdentity(m)) attrs.push(` gradientTransform="matrix(${m.join(" ")})"`);
  const holder = chain.find((g) => kids(g).some((c) => tagOf(c) === "stop"));
  const stops = kids(holder || { children: [] }).filter((c) => tagOf(c) === "stop").slice(0, 64).map((s) => {
    const css = Object.fromEntries(String(own(s.attrs, "style") || "").split(";").map((d) => d.split(":").map((x) => x.trim())).filter((p) => p.length === 2));
    const c = String(own(css, "stop-color") ?? own(s.attrs, "stop-color") ?? "#000000").trim();
    const o = String(own(css, "stop-opacity") ?? own(s.attrs, "stop-opacity") ?? "1").trim();
    const at = String(own(s.attrs, "offset") ?? "0").trim();
    return `<stop offset="${number(at) || 0}" stop-color="${escAttr(resolve(COLOR.test(c) ? c : "#000000"))}" stop-opacity="${number(o) || 1}"/>`;
  });
  if (!stops.length) return null;
  const name = tagOf(el) === "radialgradient" ? "radialGradient" : "linearGradient";
  return `<${name} id="${id}"${attrs.join("")}>${stops.join("")}</${name}>`;
}

export function cleanSvg(source, { color = "#000000", mono = false } = {}) {
  const src = String(source ?? "");
  if (!src.trim()) throw new AssetError(t("The asset is empty."), "empty");
  if (src.length > SVG_LIMITS.bytes) throw new AssetError(t("The asset is too large to be an icon."), "too-large");
  if (!/^#[0-9a-f]{6}$/i.test(color)) color = "#000000";
  const doc = parseXml(src, { maxDepth: SVG_LIMITS.depth * 2, maxNodes: SVG_LIMITS.elements * 2 });
  const root = kids(doc).find((el) => tagOf(el) === "svg");
  if (!root) throw new AssetError(t("The source did not return an SVG image."), "format");

  const vb = String(own(root.attrs, "viewBox") ?? own(root.attrs, "viewbox") ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
  const ok = vb.length === 4 && vb.every((n) => Number.isFinite(n) && Math.abs(n) <= SVG_LIMITS.size) && vb[2] > 0 && vb[3] > 0;
  const size = (k, d) => (/%$/.test(own(root.attrs, k) || "") ? d : Math.max(0, num(own(root.attrs, k), d))) || d;
  const box = ok ? vb : [0, 0, size("width", 24), size("height", 24)];
  if (!(box[2] > 0 && box[3] > 0)) throw new AssetError(t("The asset has no size."), "format");

  const byId = new Map();
  const index = (el) => {
    const id = own(el.attrs, "id");
    if (id && !byId.has(id)) byId.set(id, el);
    for (const c of kids(el)) index(c);
  };
  index(root);

  const notes = new Set();
  const shapes = [];
  const gradients = new Map(); // element → { id, markup }
  let budget = SVG_LIMITS.elements;
  let oneColor = true;

  const isCurrent = (v) => /^currentcolor$/i.test(v);
  const isBlack = (v) => /^(#000|#000000|black)$/i.test(v);
  /** A paint in its final form, or "none". `cur` is the inherited `color`, when an element sets one. */
  function resolve(v, cur) {
    if (v === "none" || v === "transparent") return "none";
    if (v.startsWith("url(")) {
      const el = byId.get(v.slice(5, -1));
      if (el && /^(linear|radial)gradient$/.test(tagOf(el))) {
        if (!gradients.has(el)) {
          const id = `g${gradients.size}`;
          gradients.set(el, { id, markup: gradient(el, byId, id, (c) => (isCurrent(c) ? color : c)) });
        }
        const g = gradients.get(el);
        oneColor = false;
        if (g.markup) return `url(#${g.id})`;
      }
      notes.add(t("A pattern was replaced by a plain color."));
      return color;
    }
    if (isCurrent(v) && (!cur || isCurrent(cur))) return color;
    if (isCurrent(v)) v = cur;
    if (mono && isBlack(v)) return color;
    oneColor = false;
    return v;
  }

  function visit(el, parent, M, depth, chain) {
    if (--budget < 0 || depth > SVG_LIMITS.depth) throw new AssetError(t("The asset is too complex to be an icon."), "too-large");
    const tag = tagOf(el);
    const st = styleOf(el);
    if (st.display === "none") return;
    const s = { opacity: parent.opacity * Math.max(0, Math.min(1, num(st.opacity, 1))) };
    for (const k of INHERIT) s[k] = st[k] !== undefined ? st[k] : parent[k];
    for (const k of ["filter", "mask", "clip-path"]) if (own(el.attrs, k) && own(el.attrs, k) !== "none") notes.add(t("Masks and filters are not kept, so the icon can look different."));
    const m = mul(M, transformOf(own(el.attrs, "transform")));
    if (tag === "svg" || tag === "g" || tag === "a" || tag === "symbol") {
      for (const c of kids(el)) visit(c, s, m, depth + 1, chain);
      return;
    }
    if (tag === "use") {
      const ref = byId.get(String(own(el.attrs, "href") ?? own(el.attrs, "xlink:href") ?? "").replace(/^#/, ""));
      if (ref && !chain.includes(ref) && chain.length < 8) visit(ref, s, mul(m, translate(num(own(el.attrs, "x")), num(own(el.attrs, "y")))), depth + 1, [...chain, ref]);
      return;
    }
    if (tag === "text" || tag === "image" || tag === "foreignobject") notes.add(t("Text and pictures inside the icon are not kept."));
    if (s.visibility === "hidden") return;
    const path = shapePath(el, tag);
    if (!path?.subpaths.length) return;
    const fill = tag === "line" ? "none" : resolve(s.fill ?? (mono ? "currentColor" : "#000000"), s.color);
    const k = Math.sqrt(Math.abs(det(m))) || 1;
    const width = num(s["stroke-width"], 1) * k;
    const stroke = s.stroke && width > 0 ? resolve(s.stroke, s.color) : "none";
    if (fill === "none" && stroke === "none") return;
    const grad = fill.startsWith("url(") || stroke.startsWith("url(");
    shapes.push({
      // gradients in user space are relative to the shape's own coordinates: those shapes keep their matrix
      path: grad ? path : transformPath(path, m),
      m: grad && !isIdentity(m) ? m : null,
      fill, stroke,
      fo: num(s["fill-opacity"], 1), so: num(s["stroke-opacity"], 1), o: s.opacity,
      rule: s["fill-rule"] === "evenodd" ? "evenodd" : "nonzero",
      width: grad ? num(s["stroke-width"], 1) : width,
      cap: s["stroke-linecap"] || "butt", join: s["stroke-linejoin"] || "miter", miter: num(s["stroke-miterlimit"], 4),
      dash: s["stroke-dasharray"] ? s["stroke-dasharray"].split(/[\s,]+/).filter(Boolean).slice(0, 16).map((x) => num(x) * (grad ? 1 : k)) : null,
    });
  }
  for (const c of kids(root)) visit(c, { ...rootStyle(root), opacity: 1 }, ident(), 1, []);
  if (!shapes.length) throw new AssetError(t("The asset has no shapes that can be edited."), "empty");

  const list = oneColor ? simplify(shapes) : shapes;
  const n = (v) => String(+(+v).toFixed(4));
  const markup = list.map((s) => {
    const a = [` d="${escAttr(pathToSvgD(s.path, undefined, 4))}"`, ` fill="${escAttr(s.fill)}"`];
    if (s.rule === "evenodd") a.push(' fill-rule="evenodd"');
    if (s.fo < 1) a.push(` fill-opacity="${n(s.fo)}"`);
    if (s.stroke !== "none") {
      a.push(` stroke="${escAttr(s.stroke)}" stroke-width="${n(s.width)}" stroke-linecap="${s.cap}" stroke-linejoin="${s.join}" stroke-miterlimit="${n(s.miter)}"`);
      if (s.so < 1) a.push(` stroke-opacity="${n(s.so)}"`);
      if (s.dash?.some((d) => d > 0)) a.push(` stroke-dasharray="${s.dash.map(n).join(" ")}"`);
    }
    if (s.o < 1) a.push(` opacity="${n(s.o)}"`);
    if (s.m) a.push(` transform="matrix(${s.m.map(n).join(" ")})"`);
    return `<path${a.join("")}/>`;
  });
  const defs = [...gradients.values()].map((g) => g.markup).filter(Boolean).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n(box[2])}" height="${n(box[3])}" viewBox="${box.map(n).join(" ")}">${defs ? `<defs>${defs}</defs>` : ""}${markup.join("")}</svg>`;
  return { svg, width: box[2], height: box[3], mono: oneColor, notes: [...notes] };
}

const rootStyle = (root) => {
  const st = styleOf(root);
  return Object.fromEntries(INHERIT.filter((k) => st[k] !== undefined).map((k) => [k, st[k]]));
};

/** Joins the shapes of a one-color icon where that cannot change the picture. */
function simplify(shapes) {
  if (shapes.some((s) => s.o < 1 || s.fo < 1 || s.so < 1)) return shapes;
  const touch = (a, b) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
  const out = [];
  for (const s of shapes) {
    const box = pathBBox(s.path) || { x: 0, y: 0, w: 0, h: 0 };
    const line = s.stroke !== "none";
    const same = (o) => (o.stroke !== "none") === line && (o.fill === "none") === (s.fill === "none") && o.rule === s.rule && (!line || (Math.abs(o.width - s.width) < 1e-6 && o.cap === s.cap && o.join === s.join && o.miter === s.miter && String(o.dash) === String(s.dash)));
    const home = out.find((o) => same(o) && (s.fill === "none" || o.boxes.every((b) => !touch(b, box))));
    if (home) {
      home.path = { subpaths: [...home.path.subpaths, ...s.path.subpaths] };
      home.boxes.push(box);
    } else out.push({ ...s, boxes: [box] });
  }
  return out;
}
