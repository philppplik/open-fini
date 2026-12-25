// The fills of an outline as plain SVG for standalone files (Copy as SVG, SwiftUI assets), which other programs open:
// native linear and radial gradients, conic gradients as wedges, mesh gradients as their average color. Images are left
// out. Browsers get the CSS paint instead (css.js `svg.paint`). Pure.
//
//   fillsMarkup(s) → SVG elements, bottom to top       s: css.js `svg` with fills, d, rule, w and h
import { sampleGradient } from "../../paint/gradient.js";
import { meshMean } from "../css.js";
import { gradientPaint, gradientStopList, isGradient, linearLine, periodOf, radialRadii, toModel } from "../gradient.js";
import { escHtml } from "./util.js";

const WEDGES = 180;
const numOr = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const f3 = (v) => String(+v.toFixed(3));

/** Ids depend on the content only, so an export is reproducible and equal gradients may share one. */
function idOf(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `g${h.toString(36)}`;
}

/** "#rrggbbaa" → a color and an opacity attribute, which every SVG reader knows. */
function colorAttrs(hex, name, opacity = 1) {
  const long = hex.length <= 5 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
  const a = (long.length === 9 ? parseInt(long.slice(7), 16) / 255 : 1) * opacity;
  return `${name}="${escHtml(long.slice(0, 7))}"${a < 0.9985 ? ` ${name === "fill" ? "fill" : "stop"}-opacity="${f3(a)}"` : ""}`;
}

function gradientDef(f, w, h) {
  const p = periodOf(f);
  const stops = gradientPaint({ ...f, spread: undefined }, w, h).stops.map((s) => `<stop offset="${f3(s.at)}" ${colorAttrs(s.color, "stop-color")}/>`).join("");
  const spread = f.spread === "repeat" || f.spread === "reflect" ? ` spreadMethod="${f.spread}"` : "";
  if (f.type === "linear") {
    const [x0, y0, x1, y1] = linearLine(f.angle, w, h);
    const at = `x1="${f3(x0)}" y1="${f3(y0)}" x2="${f3(x0 + (x1 - x0) * p)}" y2="${f3(y0 + (y1 - y0) * p)}"`;
    return (id) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${at}${spread}>${stops}</linearGradient>`;
  }
  const [rx, ry] = radialRadii(f, w, h);
  const c = [numOr(f.center?.[0], 0.5) * w, numOr(f.center?.[1], 0.5) * h];
  return (id) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${f3(c[0])} ${f3(c[1])}) scale(${f3(rx * p)} ${f3(ry * p)})"${spread}>${stops}</radialGradient>`;
}

/** A conic gradient as wedges around its center, clipped to the path. */
function conic(f, s, w, h, opacity) {
  const cx = numOr(f.center?.[0], 0.5) * w;
  const cy = numOr(f.center?.[1], 0.5) * h;
  const r = 2 * (Math.hypot(w, h) + Math.hypot(cx - w / 2, cy - h / 2));
  const model = toModel(f);
  const p = periodOf(f);
  const at = (deg) => {
    const a = ((numOr(f.angle, 0) + deg - 90) * Math.PI) / 180;
    return `${f3(cx + r * Math.cos(a))} ${f3(cy + r * Math.sin(a))}`;
  };
  let out = "";
  for (let i = 0; i < WEDGES; i++) {
    const c = sampleGradient(model, (i + 0.5) / WEDGES / p);
    const hex = `#${[c[0], c[1], c[2], c[3] * 255].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
    // opaque wedges reach under the next one, so no seams show
    out += `<path d="M${f3(cx)} ${f3(cy)}L${at((i * 360) / WEDGES)}L${at(((i + (c[3] > 0.99 && i < WEDGES - 1 ? 1.5 : 1)) * 360) / WEDGES)}Z" ${colorAttrs(hex, "fill")}/>`;
  }
  const id = idOf(s.d + s.rule);
  return `<clipPath id="${id}"><path d="${escHtml(s.d)}" clip-rule="${s.rule}"/></clipPath><g clip-path="url(#${id})"${opacity < 1 ? ` opacity="${f3(opacity)}"` : ""}>${out}</g>`;
}

export function fillsMarkup(s) {
  const w = s.w || 24;
  const h = s.h || 24;
  const shape = (paint) => `<path d="${escHtml(s.d)}" fill-rule="${s.rule}" ${paint}/>`;
  return (s.fills || [])
    .map((f) => {
      const op = Math.max(0, Math.min(1, numOr(f.opacity, 1)));
      const color = f.type === "solid" ? f.color : f.type === "mesh" ? meshMean(f) : null;
      if (typeof color === "string") return shape(colorAttrs(color, "fill", op));
      if (!isGradient(f) || !gradientStopList(f).length) return "";
      if (f.type === "conic") return conic(f, s, w, h, op);
      const def = gradientDef(f, w, h);
      const id = idOf(def(""));
      return `<defs>${def(id)}</defs>${shape(`fill="url(#${id})"${op < 1 ? ` fill-opacity="${f3(op)}"` : ""}`)}`;
    })
    .join("");
}
