// Presentation app: the look of objects in PowerPoint files, both directions. Pure (no DOM), used by pptx.js, unit
// tested in tests/office/slides-look-files.test.js. The kinds of values are described in look.js.
//
//   writing: fillXml(e), lineXml(e), effectXml(e), geometryXml(e) → { xml, box }, srcRectXml(crop), transitionXml(t, morph)
//   reading: readGradient(gradFill, color), readAlpha(fill), readShadow(spPr), readDash(ln), readEnds(ln),
//            readGeometry(spPr, box) → { shape, path?, radius?, box, known }, readSrcRect(blipFill), readTransition(root)
import { child, children, find, findAll, attr } from "../../engine/office/xml.js";
import { normCrop, normGradient, normPath, parsePath } from "./look.js";

const EMU = 9525; // per px
const emu = (v) => Math.round((Number(v) || 0) * EMU);
const px = (v) => (Number(v) || 0) / EMU;
const hex = (c) => String(c || "#000000").slice(1).toUpperCase();
const r2 = (v) => Math.round(v * 100) / 100;
const frac = (v) => Math.round(v * 100000);

// ---------------------------------------------------------------- shapes

const OUT = {
  rect: "rect", roundRect: "roundRect", pill: "roundRect", ellipse: "ellipse", triangle: "triangle", diamond: "diamond", pentagon: "pentagon", hexagon: "hexagon", octagon: "octagon", star: "star5", heart: "heart", cloud: "cloud",
  speech: "wedgeRoundRectCallout", parallelogram: "parallelogram", trapezoid: "trapezoid", plus: "plus", ring: "donut", chevron: "chevron", arrow: "rightArrow", doubleArrow: "leftRightArrow", line: "line",
};
const IN = {
  ...Object.fromEntries(Object.entries(OUT).filter(([k]) => k !== "pill").map(([k, v]) => [v, k])),
  straightConnector1: "line", flowChartTerminator: "pill", flowChartProcess: "rect", flowChartDecision: "diamond", flowChartConnector: "ellipse", flowChartPreparation: "hexagon", homePlate: "arrow", wedgeRectCallout: "speech", wedgeEllipseCallout: "speech", cloudCallout: "cloud", mathPlus: "plus",
};

const alphaXml = (a) => (a != null && a < 1 ? `<a:alpha val="${frac(a)}"/>` : "");
/** A color, see-through when `alpha` is below 1. */
export const colorXml = (c, alpha) => {
  const a = alphaXml(alpha);
  return a ? `<a:srgbClr val="${hex(c)}">${a}</a:srgbClr>` : `<a:srgbClr val="${hex(c)}"/>`;
};

export function gradientXml(g, alpha) {
  const stops = g.stops.map((s) => [s.at, s.color]);
  const list = stops.map(([at, c]) => `<a:gs pos="${frac(at)}">${colorXml(c, alpha)}</a:gs>`).join("");
  return `<a:gradFill rotWithShape="1"><a:gsLst>${list}</a:gsLst>${g.type === "radial" ? '<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path>' : `<a:lin ang="${g.angle * 60000}" scaled="0"/>`}</a:gradFill>`;
}
export const fillXml = (e) => (e.gradient ? gradientXml(e.gradient, e.opacity) : e.fill ? `<a:solidFill>${colorXml(e.fill, e.opacity)}</a:solidFill>` : "<a:noFill/>");

export function lineXml(e) {
  if (!e.stroke || !e.strokeWidth) return "<a:ln><a:noFill/></a:ln>";
  const tip = (n) => `<a:${n} type="triangle"/>`;
  const start = e.ends === "start" || e.ends === "both", end = e.ends === "end" || e.ends === "both";
  return `<a:ln w="${emu(e.strokeWidth)}"><a:solidFill>${colorXml(e.stroke, e.opacity)}</a:solidFill>${e.dash ? `<a:prstDash val="${e.dash === "dot" ? "sysDot" : "dash"}"/>` : ""}${start ? tip("headEnd") : ""}${end ? tip("tailEnd") : ""}</a:ln>`;
}

export function effectXml(e) {
  const s = e.shadow;
  if (!s) return "";
  const dir = ((Math.atan2(s.y, s.x) * 180) / Math.PI + 360) % 360;
  return `<a:effectLst><a:outerShdw blurRad="${emu(s.blur)}" dist="${emu(Math.hypot(s.x, s.y))}" dir="${Math.round(dir * 60000) % 21600000}" algn="ctr" rotWithShape="0">${colorXml("#000000", s.alpha * (e.opacity ?? 1))}</a:outerShdw></a:effectLst>`;
}

export const srcRectXml = (c) => (c ? `<a:srcRect${["l", "t", "r", "b"].map((k) => (c[k] ? ` ${k}="${frac(c[k])}"` : "")).join("")}/>` : "");

const CMD = { M: "moveTo", L: "lnTo", C: "cubicBezTo", Q: "quadBezTo" };
function customXml(path) {
  // whole numbers only: a fine grid keeps small icons sharp
  const k = 21600 / Math.max(path.w, path.h);
  const n = (v) => Math.round(v * k);
  const body = parsePath(path.d).map(([c, ...a]) => {
    if (c === "Z") return "<a:close/>";
    let pts = "";
    for (let i = 0; i < a.length; i += 2) pts += `<a:pt x="${n(a[i])}" y="${n(a[i + 1])}"/>`;
    return `<a:${CMD[c]}>${pts}</a:${CMD[c]}>`;
  }).join("");
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${n(path.w)}" h="${n(path.h)}">${body}</a:path></a:pathLst></a:custGeom>`;
}

const SPEECH = 0.8; // the bubble's share of the height, the rest is its pointer
/** The box of a speech bubble without its pointer, or (`back`) the whole object around such a box. */
function speechBox(e, back = false) {
  const h = back ? e.h / SPEECH : e.h * SPEECH;
  const d = ((h - e.h) / 2) * (e.flipV ? -1 : 1);
  const a = ((e.rot || 0) * Math.PI) / 180;
  const cx = e.x + e.w / 2 - Math.sin(a) * d, cy = e.y + e.h / 2 + Math.cos(a) * d;
  return { ...e, x: cx - e.w / 2, y: cy - h / 2, h };
}

/** The outline of an element and the box PowerPoint measures it with. */
export function geometryXml(e) {
  const shape = e.type === "image" ? e.mask || "rect" : e.type === "shape" ? e.shape : "rect";
  if (shape === "path") return { xml: e.path ? customXml(e.path) : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', box: e };
  const m = Math.min(e.w, e.h) || 1;
  const gd = { roundRect: e.radius == null ? null : [["adj", frac(e.radius)]], pill: [["adj", 50000]], hexagon: [["adj", 29000], ["vf", 115470]], arrow: [["adj1", 50000], ["adj2", frac(Math.min(e.w * 0.5, e.h) / m)]], doubleArrow: [["adj1", 50000], ["adj2", frac(Math.min(e.w * 0.4, e.h / 2) / m)]], speech: [["adj1", -30000], ["adj2", 75000], ["adj3", 16667]] }[shape];
  const av = gd ? `<a:avLst>${gd.map(([n, v]) => `<a:gd name="${n}" fmla="val ${v}"/>`).join("")}</a:avLst>` : "<a:avLst/>";
  // a picture's box is its frame: a bubble as a mask keeps it, with the pointer inside
  if (shape === "speech" && e.type === "image") return { xml: '<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>', box: e };
  return { xml: `<a:prstGeom prst="${OUT[shape] || "rect"}">${av}</a:prstGeom>`, box: shape === "speech" ? speechBox(e) : e };
}

// ---------------------------------------------------------------- transitions

const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const P14 = 'xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"';
const P159 = 'xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main"';
const DIR = { left: "l", right: "r", up: "u", down: "d" };
const DIR_IN = { l: "left", r: "right", u: "up", d: "down" };

/** A slide's transition: exact for new versions of PowerPoint, the nearest speed (and a fade for morph) for old ones. */
export function transitionXml(t) {
  const dir = DIR[t.dir] || "l";
  const kind = { fade: "<p:fade/>", slide: `<p:push dir="${dir}"/>`, wipe: `<p:wipe dir="${dir}"/>`, cover: `<p:cover dir="${dir}"/>`, zoom: '<p:zoom dir="in"/>', morph: "<p:fade/>" }[t.type] || "";
  const after = t.after != null ? ` advTm="${Math.round(t.after * 1000)}"` : "";
  if (!kind) return after ? `<p:transition${after}/>` : "";
  const spd = t.duration >= 1 ? "slow" : "med";
  const morph = t.type === "morph";
  const exact = `<p:transition spd="${spd}" p14:dur="${Math.round(t.duration * 1000)}"${after}>${morph ? '<p159:morph option="byObject"/>' : kind}</p:transition>`;
  return `<mc:AlternateContent ${MC}><mc:Choice ${morph ? `${P159} ` : ""}${P14} Requires="${morph ? "p159" : "p14"}">${exact}</mc:Choice><mc:Fallback><p:transition spd="${spd}"${after}>${kind}</p:transition></mc:Fallback></mc:AlternateContent>`;
}

/** → { transition, simplified } of a slide. */
export function readTransition(root) {
  const tr = find(root, "transition");
  if (!tr) return { transition: { type: "none", duration: 0.5 }, simplified: false };
  const el = children(tr).find((c) => c.local !== "sndAc" && c.local !== "extLst");
  const kind = el?.local;
  const type = !kind ? "none" : { fade: "fade", dissolve: "fade", push: "slide", wipe: "wipe", cover: "cover", pull: "cover", zoom: "zoom", morph: "morph" }[kind] || "slide";
  const dur = Number(attr(tr, "dur")) / 1000;
  const dir = DIR_IN[attr(el, "dir")];
  const after = Number(attr(tr, "advTm"));
  return {
    transition: {
      type,
      duration: dur > 0 ? dur : { slow: 1, med: 0.75, fast: 0.5 }[attr(tr, "spd")] || 0.5,
      ...(dir && ["slide", "wipe", "cover"].includes(type) ? { dir } : {}),
      ...(attr(tr, "advTm") != null && Number.isFinite(after) ? { after: after / 1000 } : {}),
    },
    simplified: !!kind && !["fade", "push", "wipe", "cover", "zoom", "morph"].includes(kind),
  };
}

// ---------------------------------------------------------------- reading

/** Alpha of the first color inside a fill (1 when it is opaque). */
export function readAlpha(fill) {
  const a = attr(find(fill, "alpha"), "val");
  return a == null ? 1 : Math.max(0, Math.min(1, Number(a) / 100000)) || 0;
}

export function readGradient(el, color) {
  if (!el) return null;
  const stops = findAll(child(el, "gsLst"), "gs").map((g) => ({ at: Number(attr(g, "pos")) / 100000, color: color(g) })).filter((s) => s.color);
  const path = child(el, "path");
  return normGradient({ type: path ? "radial" : "linear", angle: path ? 90 : Number(attr(child(el, "lin"), "ang") || 0) / 60000, stops });
}

export function readShadow(spPr) {
  const s = find(child(spPr, "effectLst"), "outerShdw");
  if (!s) return null;
  const dist = px(attr(s, "dist")), a = (Number(attr(s, "dir") || 0) / 60000) * (Math.PI / 180);
  return { x: r2(dist * Math.cos(a)), y: r2(dist * Math.sin(a)), blur: r2(px(attr(s, "blurRad"))), alpha: readAlpha(s) };
}

export function readDash(ln) {
  const v = attr(child(ln, "prstDash"), "val");
  return !v || v === "solid" ? null : /dot$/i.test(v) && !/dash/i.test(v) ? "dot" : "dash";
}
export function readEnds(ln) {
  const on = (n) => !["none", undefined].includes(attr(child(ln, n), "type"));
  const s = on("headEnd"), e = on("tailEnd");
  return s && e ? "both" : s ? "start" : e ? "end" : null;
}
export function readSrcRect(blipFill) {
  const r = child(blipFill, "srcRect");
  return r ? normCrop(Object.fromEntries(["l", "t", "r", "b"].map((k) => [k, Math.max(0, Number(attr(r, k) || 0) / 100000)]))) : null;
}

/** An elliptical arc of a:arcTo as cubic curves; angles in degrees, the pen at (x, y). */
function arc(x, y, wR, hR, st, sw) {
  const rad = (d) => (d * Math.PI) / 180;
  // PowerPoint measures the angle on the ellipse as it is drawn; the curve needs the angle of its circle
  const circle = (d) => Math.atan2(Math.sin(rad(d)) * wR, Math.cos(rad(d)) * hR);
  const a0 = circle(st);
  let da = circle(st + sw) - a0;
  if (sw > 0) while (da <= 1e-9) da += 2 * Math.PI;
  else while (da >= -1e-9) da -= 2 * Math.PI;
  const cx = x - Math.cos(a0) * wR, cy = y - Math.sin(a0) * hR;
  const n = Math.max(1, Math.ceil(Math.abs(da) / (Math.PI / 2)));
  const d = da / n, k = (4 / 3) * Math.tan(d / 4);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = a0 + d * i, q = p + d;
    out.push(["C", cx + wR * (Math.cos(p) - k * Math.sin(p)), cy + hR * (Math.sin(p) + k * Math.cos(p)), cx + wR * (Math.cos(q) + k * Math.sin(q)), cy + hR * (Math.sin(q) - k * Math.cos(q)), cx + wR * Math.cos(q), cy + hR * Math.sin(q)]);
  }
  return out;
}

function readCustom(geom, box) {
  let W = 0, H = 0;
  const cmds = [];
  for (const p of children(child(geom, "pathLst"), "path")) {
    const w = Number(attr(p, "w")) || box.w * EMU, h = Number(attr(p, "h")) || box.h * EMU;
    if (!W) (W = w), (H = h);
    const sx = W / w, sy = H / h;
    let at = [0, 0];
    for (const c of children(p)) {
      if (c.local === "close") cmds.push(["Z"]);
      else if (c.local === "arcTo") {
        const [wR, hR, st, sw] = ["wR", "hR", "stAng", "swAng"].map((k) => Number(attr(c, k)));
        for (const s of arc(at[0], at[1], wR, hR, st / 60000, sw / 60000)) {
          at = s.slice(-2);
          cmds.push([s[0], ...s.slice(1).map((v, i) => v * (i % 2 ? sy : sx))]);
        }
      } else {
        const op = Object.keys(CMD).find((k) => CMD[k] === c.local);
        const pts = children(c, "pt").map((q) => [Number(attr(q, "x")), Number(attr(q, "y"))]);
        if (!op || !pts.length) continue;
        at = pts.at(-1);
        cmds.push([op, ...pts.flatMap(([x, y]) => [x * sx, y * sy])]);
      }
    }
  }
  if (!cmds.length || cmds.some((c) => c.slice(1).some((v) => !Number.isFinite(v)))) return null; // points from formulas
  const k = 1000 / Math.max(W, H);
  return normPath({ d: cmds.map(([c, ...a]) => c + a.map((v) => r2(v * k)).join(" ")).join(""), w: r2(W * k), h: r2(H * k) });
}

export function readGeometry(spPr, box) {
  const cust = child(spPr, "custGeom");
  if (cust) {
    const path = readCustom(cust, box);
    return path ? { shape: "path", path, box, known: true } : { shape: "rect", box, known: false };
  }
  const geom = child(spPr, "prstGeom");
  const prst = attr(geom, "prst") || "rect";
  const adj = (n) => Number(/(-?\d+)/.exec(attr(findAll(geom, "gd").find((g) => attr(g, "name") === n), "fmla") || "")?.[1] ?? NaN);
  let shape = IN[prst] || "rect";
  if (prst === "roundRect" && adj("adj") >= 45000) shape = "pill";
  else if (prst === "roundRect" && Number.isFinite(adj("adj"))) return { shape, radius: adj("adj") / 100000, box, known: true };
  // our bubble has its pointer at the bottom left, inside its box
  if (shape === "speech") return { shape, box: adj("adj2") > 50000 ? speechBox(box, true) : box, known: true };
  return { shape, box, known: prst in IN };
}
