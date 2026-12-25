// Presentation app: the look of objects in OpenDocument presentations, both directions. Pure (no DOM), used by odp.js,
// unit tested in tests/office/slides-look-files.test.js. The kinds of values are described in look.js.
//
//   createOdfLooks() → { defs() (styles for office:styles), fill(gradient) → attributes, graphic(e, media) → attributes }
//   geometryOdf(e) → draw:enhanced-geometry      odfTransition(t) → attributes of drawing-page-properties
//   readLook(prop, styles, media) → look keys     readGeometryOdf(type, geometry, box) → { shape, path?, known }
//   readTransitionOdf(prop) → transition          pathOf(svg:d, viewBox) → path
import { attr, children } from "../../engine/office/xml.js";
import { parseSvgPathData } from "../../engine/vector/path.js";
import { normCrop, normGradient, normPath, shapePath } from "./look.js";

const cm = (px) => `${(Math.round(((Number(px) || 0) * 2.54 * 1000) / 96) / 1000).toFixed(3)}cm`;
const pct = (v) => `${Math.round(v * 100)}%`;
const r2 = (v) => Math.round(v * 100) / 100;

const TYPE = {
  rect: "rectangle", roundRect: "round-rectangle", pill: "flowchart-terminator", ellipse: "ellipse", triangle: "isosceles-triangle", diamond: "diamond", pentagon: "pentagon", hexagon: "hexagon", octagon: "octagon", star: "star5", heart: "heart", cloud: "cloud",
  speech: "round-rectangular-callout", parallelogram: "parallelogram", trapezoid: "trapezoid", plus: "cross", ring: "ring", chevron: "chevron", arrow: "right-arrow", doubleArrow: "left-right-arrow", path: "non-primitive",
};
const IN = {
  ...Object.fromEntries(Object.entries(TYPE).filter(([k]) => k !== "path").map(([k, v]) => [v, k])),
  circle: "ellipse", "cloud-callout": "cloud", "rectangular-callout": "speech", "round-callout": "speech", "pentagon-right": "arrow", "flowchart-process": "rect", "flowchart-decision": "diamond", "flowchart-connector": "ellipse", "flowchart-preparation": "hexagon", "flowchart-alternate-process": "roundRect",
};
// shapes every version draws the same; the others carry their outline
const PLAIN = ["rect", "roundRect", "ellipse", "triangle", "diamond", "arrow"];

export function geometryOdf(e) {
  const type = TYPE[e.shape] || "rectangle";
  const flips = `${e.flipH ? ' draw:mirror-horizontal="true"' : ""}${e.flipV ? ' draw:mirror-vertical="true"' : ""}`;
  if (e.shape === "roundRect" && e.radius != null) return `<draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="${type}"${flips} draw:modifiers="${Math.round(e.radius * 21600)}"/>`;
  if (PLAIN.includes(e.shape) || !TYPE[e.shape]) return `<draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="${type}"${flips}/>`;
  const k = 21600 / Math.max(e.w, e.h, 1);
  const d = shapePath(e.shape, e.w, e.h, e.path).map(([c, ...a]) => [c, ...a.map((v) => Math.round(v * k))].join(" ")).join(" ");
  return `<draw:enhanced-geometry svg:viewBox="0 0 ${Math.round(e.w * k)} ${Math.round(e.h * k)}" draw:type="${type}"${flips} draw:enhanced-path="${d} N"/>`;
}

/** Collects the named styles that looks refer to. */
export function createOdfLooks() {
  const defs = [];
  const names = new Map();
  const named = (key, make) => {
    if (!names.has(key)) {
      names.set(key, `look${names.size + 1}`);
      defs.push(make(names.get(key)));
    }
    return names.get(key);
  };
  const fill = (g) => {
    const name = named(`g${JSON.stringify(g)}`, (n) => {
      // radial gradients are written from the rim to the middle
      const radial = g.type === "radial";
      const stops = radial ? g.stops.map((s) => ({ at: r2(1 - s.at), color: s.color })).reverse() : g.stops;
      const more = stops.length > 2 || stops[0].at > 0 || stops.at(-1).at < 1 ? stops.map((s) => `<loext:gradient-stop svg:offset="${s.at}" loext:color-type="rgb" loext:color-value="${s.color}"/>`).join("") : "";
      return `<draw:gradient draw:name="${n}" draw:style="${g.type}"${radial ? ' draw:cx="50%" draw:cy="50%"' : ` draw:angle="${(450 - g.angle) % 360}deg"`} draw:start-color="${stops[0].color}" draw:end-color="${stops.at(-1).color}" draw:start-intensity="100%" draw:end-intensity="100%" draw:border="0%">${more}</draw:gradient>`;
    });
    return ` draw:fill="gradient" draw:fill-gradient-name="${name}"`;
  };
  return {
    defs: () => defs.join(""),
    fill,
    graphic(e, m = null) {
      const line = e.stroke && e.strokeWidth;
      let out = e.gradient ? fill(e.gradient) : ` draw:fill="${e.fill ? "solid" : "none"}"${e.fill ? ` draw:fill-color="${e.fill}"` : ""}`;
      out += ` draw:stroke="${!line ? "none" : e.dash ? "dash" : "solid"}"${e.stroke ? ` svg:stroke-color="${e.stroke}" svg:stroke-width="${cm(e.strokeWidth)}"` : ""}`;
      if (line && e.dash) out += ` draw:stroke-dash="${named(`d${e.dash}`, (n) => `<draw:stroke-dash draw:name="${n}" draw:style="rect" draw:dots1="1" draw:dots1-length="${e.dash === "dash" ? "400%" : "100%"}" draw:distance="${e.dash === "dash" ? "300%" : "200%"}"/>`)}"`;
      if (line && e.ends) {
        const tip = named("arrow", (n) => `<draw:marker draw:name="${n}" svg:viewBox="0 0 20 20" svg:d="M10 0L0 20 20 20Z"/>`);
        const w = cm(Math.max(6, e.strokeWidth * 3.5));
        if (e.ends !== "end") out += ` draw:marker-start="${tip}" draw:marker-start-width="${w}"`;
        if (e.ends !== "start") out += ` draw:marker-end="${tip}" draw:marker-end-width="${w}"`;
      }
      // a gradient that fades: one transparency for the whole object is all that is written
      const fade = e.gradient?.stops.some((s) => s.alpha < 1) ? e.gradient.stops.reduce((n, s) => n + (s.alpha ?? 1), 0) / e.gradient.stops.length : 1;
      if (fade < 1) out += ` draw:opacity="${pct(fade * (e.opacity ?? 1))}"`;
      else if (e.opacity < 1) out += e.type === "image" ? ` draw:image-opacity="${pct(e.opacity)}"` : ` draw:opacity="${pct(e.opacity)}"${line ? ` svg:stroke-opacity="${pct(e.opacity)}"` : ""}`;
      if (e.shadow) out += ` draw:shadow="visible" draw:shadow-offset-x="${cm(e.shadow.x)}" draw:shadow-offset-y="${cm(e.shadow.y)}" draw:shadow-color="#000000" draw:shadow-opacity="${pct(e.shadow.alpha)}" loext:shadow-blur="${cm(e.shadow.blur)}"`;
      if (e.type === "image" && (e.flipH || e.flipV)) out += ` style:mirror="${[e.flipV && "vertical", e.flipH && "horizontal"].filter(Boolean).join(" ")}"`;
      if (e.crop && m?.w && m?.h) out += ` fo:clip="rect(${cm(e.crop.t * m.h)}, ${cm(e.crop.r * m.w)}, ${cm(e.crop.b * m.h)}, ${cm(e.crop.l * m.w)})"`;
      return out;
    },
  };
}

// ---------------------------------------------------------------- transitions

// [smil:type, smil:subtype, reversed] for every direction things move in
const MOVES = {
  slide: { left: ["pushWipe", "fromRight"], right: ["pushWipe", "fromLeft"], up: ["pushWipe", "fromBottom"], down: ["pushWipe", "fromTop"] },
  cover: { left: ["slideWipe", "fromRight"], right: ["slideWipe", "fromLeft"], up: ["slideWipe", "fromBottom"], down: ["slideWipe", "fromTop"] },
  wipe: { left: ["barWipe", "leftToRight", true], right: ["barWipe", "leftToRight"], up: ["barWipe", "topToBottom", true], down: ["barWipe", "topToBottom"] },
};
export function odfTransition(t) {
  const [type, sub, back] = MOVES[t.type]?.[t.dir || "left"] || (t.type === "zoom" ? ["zoom", "rotateIn"] : t.type === "none" ? [] : ["fade", "crossfade"]);
  return `${type ? ` smil:type="${type}" smil:subtype="${sub}" smil:dur="${t.duration}s"${back ? ' smil:direction="reverse"' : ""}` : ""}${t.after != null ? ` presentation:transition-type="automatic" presentation:duration="PT${t.after}S"` : ""}`;
}
export function readTransitionOdf(prop) {
  const smil = prop("smil:type"), sub = prop("smil:subtype"), back = prop("smil:direction") === "reverse";
  let type = "none", dir = null;
  if (smil) type = { fade: "fade", dissolve: "fade", zoom: "zoom", barWipe: "wipe", slideWipe: "cover" }[smil] || "slide";
  for (const [d, [k, s, b]] of Object.entries(MOVES[type] || {})) if (k === smil && s === sub && !!b === back) dir = d;
  const dur = parseFloat(prop("smil:dur") || "");
  const auto = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(prop("presentation:duration") || "");
  return {
    type,
    duration: dur > 0 ? dur : prop("presentation:transition-speed") === "slow" ? 1 : 0.5,
    ...(dir ? { dir } : {}),
    ...(auto && prop("presentation:transition-type") === "automatic" ? { after: (+auto[1] || 0) * 3600 + (+auto[2] || 0) * 60 + (+auto[3] || 0) } : {}),
  };
}

// ---------------------------------------------------------------- reading

const HEX = /^#[0-9a-f]{6}$/i;
const share = (v, d = 1) => (/%$/.test(v || "") ? parseFloat(v) / 100 : v ? parseFloat(v) : d);

export function readGradientOdf(el) {
  if (!el) return null;
  const style = attr(el, "draw:style");
  const radial = style !== "linear" && style !== "axial";
  const raw = attr(el, "draw:angle") || "0";
  const angle = /deg$/.test(raw) ? parseFloat(raw) : /rad$/.test(raw) ? (parseFloat(raw) * 180) / Math.PI : parseFloat(raw) / 10;
  let stops = children(el).filter((c) => c.local === "gradient-stop").map((s) => ({ at: +attr(s, "svg:offset"), color: attr(s, "color-value") }));
  if (stops.length < 2) stops = [{ at: 0, color: attr(el, "draw:start-color") }, { at: 1, color: attr(el, "draw:end-color") }];
  if (style === "axial") stops = [{ at: 0, color: stops.at(-1).color }, { at: 0.5, color: stops[0].color }, { at: 1, color: stops.at(-1).color }];
  if (radial) stops = stops.map((s) => ({ at: 1 - s.at, color: s.color }));
  return normGradient({ type: radial ? "radial" : "linear", angle: 450 - angle, stops });
}

/** `prop(name)`: a graphic property, `named(kind, name)`: a definition such as draw:gradient, `len`: length → px. */
export function readLook(prop, named, len, image = null) {
  const out = {};
  if (prop("draw:fill") === "gradient") {
    const g = readGradientOdf(named("draw:gradient", prop("draw:fill-gradient-name")));
    if (g) out.gradient = g;
  }
  if (prop("draw:stroke") === "dash") {
    const d = named("draw:stroke-dash", prop("draw:stroke-dash"));
    const l = attr(d, "draw:dots1-length");
    out.dash = !l || (/%$/.test(l) ? parseFloat(l) <= 150 : len(l) <= 1.5 * len(prop("svg:stroke-width"), 1)) ? "dot" : "dash";
  }
  const a = !!prop("draw:marker-start"), b = !!prop("draw:marker-end");
  if ((a || b) && !image) out.ends = a && b ? "both" : a ? "start" : "end";
  const op = share(image ? prop("draw:image-opacity") : prop("draw:opacity"));
  if (op < 1) out.opacity = op;
  if (prop("draw:shadow") === "visible") out.shadow = { x: len(prop("draw:shadow-offset-x")), y: len(prop("draw:shadow-offset-y")), blur: len(prop("loext:shadow-blur") || prop("draw:shadow-blur")), alpha: share(prop("draw:shadow-opacity")) };
  if (image && /horizontal/.test(prop("style:mirror") || "")) out.flipH = true;
  if (image && /vertical/.test(prop("style:mirror") || "")) out.flipV = true;
  const clip = /^rect\(([^)]+)\)$/.exec(prop("fo:clip") || "");
  if (clip && image?.w && image?.h) {
    const [t, r, bt, l] = clip[1].trim().split(/[\s,]+/).map((v) => Math.max(0, len(v)));
    const crop = normCrop({ l: l / image.w, t: t / image.h, r: r / image.w, b: bt / image.h });
    if (crop) out.crop = crop;
  }
  return out;
}

/** An outline in SVG notation (relative commands and arcs included) as the path of an element. */
export function pathOf(d, viewBox) {
  try {
    const [, , w, h] = String(viewBox || "").trim().split(/\s+/).map(Number);
    if (!(w > 0 && h > 0)) return null;
    const k = 1000 / Math.max(w, h);
    return normPath({ d: parseSvgPathData(d).map(([c, ...a]) => c + a.map((v) => r2(v * k)).join(" ")).join(""), w: r2(w * k), h: r2(h * k) });
  } catch {
    return null;
  }
}

export function readGeometryOdf(type, g) {
  const m = type === "round-rectangle" ? parseFloat(attr(g, "draw:modifiers")) : NaN;
  if (Number.isFinite(m)) return { shape: "roundRect", radius: m / 21600, known: true };
  if (IN[type]) return { shape: IN[type], known: true };
  const d = attr(g, "draw:enhanced-path");
  // the commands of enhanced paths that are the same in SVG; formulas and other arcs have no equivalent
  if (d && /^[\sMLCQZN\d.,e-]+$/.test(d)) {
    const path = pathOf(d.replace(/N/g, " "), attr(g, "svg:viewBox"));
    if (path) return { shape: "path", path, known: true };
  }
  return { shape: "rect", known: false };
}
