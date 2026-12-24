// Effects for websites that are hard to write by hand: gradients, soft shadows, cut-out shapes, text that grows with the screen.
import { tr } from "../../_shared/text.js";
import { contrastRatio, parseColor } from "../../_shared/color.js";
import {} from "../../_shared/tools.js";
import {} from "../../_shared/project.js";

const n = (x, d = 2) => String(+x.toFixed(d));
const rgba = (hex, a) => `rgb(${parseColor(hex).join(" ")} / ${n(a, 3)})`;

export const SHAPES = {
  slant: (k) => [[0, 0], [100, 0], [100, 100 - k], [0, 100]],
  arrow: (k) => [[0, 0], [100 - k, 0], [100, 50], [100 - k, 100], [0, 100]],
  notch: (k) => [[k, 0], [100 - k, 0], [100, k], [100, 100 - k], [100 - k, 100], [k, 100], [0, 100 - k], [0, k]],
  hexagon: (k) => [[k, 0], [100 - k, 0], [100, 50], [100 - k, 100], [k, 100], [0, 50]],
  ribbon: (k) => [[0, 0], [100, 0], [100, 100], [50, 100 - k], [0, 100]],
  zigzag: (k) => [[0, 0], [100, 0], ...Array.from({ length: 21 }, (_, i) => [100 - i * 5, i % 2 ? 100 : 100 - k / 3])],
  star: (k) => Array.from({ length: 10 }, (_, i) => [50 + (i % 2 ? 50 - k : 50) * Math.sin((i * Math.PI) / 5), 50 - (i % 2 ? 50 - k : 50) * Math.cos((i * Math.PI) / 5)]),
};

/** font-size that grows evenly from `small` px at `from` px screen width to `large` px at `to` px. */
export function fluid(small, large, from, to) {
  if (to <= from) throw new Error(tr("The wide screen must be wider than the narrow one."));
  const slope = (large - small) / (to - from);
  const base = small - slope * from;
  const [lo, hi] = [Math.min(small, large), Math.max(small, large)];
  return `clamp(${n(lo / 16, 4)}rem, ${n(base / 16, 4)}rem ${slope < 0 ? "-" : "+"} ${n(Math.abs(slope) * 100, 4)}vw, ${n(hi / 16, 4)}rem)`;
}

/** Several shadows, each larger and weaker than the one before: softer and more natural than one. */
export function layered(v) {
  const layers = v.soft ? 5 : 1;
  const angle = (v.light * Math.PI) / 180;
  return Array.from({ length: layers }, (_, i) => {
    const d = v.height * (layers === 1 ? 1 : ((i + 1) / layers) ** 2);
    return `${v.inset ? "inset " : ""}${n(-Math.sin(angle) * d, 1)}px ${n(Math.cos(angle) * d, 1)}px ${n(d * 1.6, 1)}px ${rgba(v.shade, (v.strength / 100) * (layers === 1 ? 1 : 0.42))}`;
  });
}

const RULES = {
  gradient(v) {
    const stops = [v.color1, ...(v.three ? [v.color2] : []), v.color3];
    const how = v.smooth ? " in oklab" : "";
    const list = stops.join(", ");
    const make = (h) => (v.shape === "linear" ? `linear-gradient(${v.angle}deg${h}, ${list})` : v.shape === "radial" ? `radial-gradient(circle at 30% 20%${h}, ${list})` : `conic-gradient(from ${v.angle}deg at 50% 50%${h}, ${list}, ${v.color1})`);
    return { css: [...(v.smooth ? [["background", make("")]] : []), ["background", make(how)]], notes: v.smooth ? [{ kind: "ok", text: tr("Mixed without gray in the middle; older browsers get the simple version.") }] : [] };
  },
  shadow: (v) => ({ css: [["border-radius", `${v.radius}px`], ["box-shadow", layered(v).join(",\n    ")]] }),
  glass(v) {
    return { css: [["background", rgba(v.color1, 1 - v.clear / 100)], ["backdrop-filter", `blur(${v.blur}px) saturate(140%)`], ["border", `1px solid ${rgba("#ffffff", 0.35)}`], ["border-radius", `${v.radius}px`]], notes: [{ kind: "warning", text: tr("Check the text on it: what lies behind can make it hard to read.") }] };
  },
  shape: (v) => ({ css: [["clip-path", `polygon(${SHAPES[v.cut](v.depth).map(([x, y]) => `${n(x, 1)}% ${n(y, 1)}%`).join(", ")})`]], notes: [{ kind: "warning", text: tr("Shadows and outlines are cut off too.") }] }),
  type(v) {
    const r = fluid(v.small, v.large, v.narrow, v.wide);
    const notes = [{ kind: "ok", text: tr("{small} px on narrow screens, {large} px on wide ones.", { small: v.small, large: v.large }) }];
    if (v.large > v.small * 2.5) notes.push({ kind: "warning", text: tr("With more than 2.5 times the size, zooming in the browser may no longer enlarge the text enough.") });
    if (v.small < 16 && v.large < 24) notes.push({ kind: "warning", text: tr("Text for reading should have at least 16 px.") });
    return { css: [["font-size", r], ["line-height", v.large > 30 ? "1.15" : "1.55"]], notes };
  },
  button(v) {
    const ink = contrastRatio("#ffffff", v.color1) >= 4.5 || contrastRatio("#ffffff", v.color1) >= contrastRatio("#111111", v.color1) ? "#ffffff" : "#111111";
    const [r, g, b] = parseColor(v.color1);
    const mix = (k, to) => `#${[r, g, b].map((c) => Math.round(c + (to - c) * k).toString(16).padStart(2, "0")).join("")}`;
    return { css: [["display", "inline-block"], ["padding", "0.75em 1.4em"], ["border", "0"], ["border-radius", `${v.radius}px`], ["background", v.color1], ["color", ink], ["font", "inherit"], ["font-weight", "600"], ["text-decoration", "none"], ["cursor", "pointer"], ["transition", "background 0.15s, transform 0.15s"]], more: [[":hover", [["background", mix(0.15, ink === "#ffffff" ? 0 : 255)]]], [":active", [["transform", "translateY(1px)"]]], [":focus-visible", [["outline", `3px solid ${v.color1}`], ["outline-offset", "3px"]]]], tail: (c) => `@media (prefers-reduced-motion: reduce) {\n  ${c} {\n    transition: none;\n  }\n}`, notes: [{ kind: contrastRatio(ink, v.color1) >= 4.5 ? "ok" : "warning", text: tr("Contrast of the text {ratio}:1", { ratio: n(contrastRatio(ink, v.color1), 1) }) }] };
  },
};

export function run(v) {
  const name = v.name.trim().replace(/^\./, "");
  if (!/^-?[_a-zA-Z][\w-]*$/.test(name)) throw new Error(tr("The name may have letters, digits, - and _ and starts with a letter."));
  const r = RULES[v.kind](v);
  const rule = (sel, list) => `${sel} {\n${list.map(([k, x]) => `  ${k}: ${x};`).join("\n")}\n}`;
  const text = [rule(`.${name}`, r.css), ...(r.more || []).map(([s, l]) => rule(`.${name}${s}`, l)), ...(r.tail ? [r.tail(`.${name}`)] : [])].join("\n\n");
  return { text, name: `${name}.css`, notes: r.notes || [], data: { css: Object.fromEntries(r.css) } };
}

const is = (...kinds) => (v) => kinds.includes(v.kind);
export const CONTROLS = [
  { name: "kind", label: "What do you need?", type: "select", default: "gradient", options: [{ value: "gradient", label: "Color gradient" }, { value: "shadow", label: "Soft shadow" }, { value: "glass", label: "Frosted glass" }, { value: "shape", label: "Cut-out shape" }, { value: "button", label: "Button with all states" }, { value: "type", label: "Text that grows with the screen" }] },
  { name: "shape", label: "Direction", type: "segmented", default: "linear", options: [{ value: "linear", label: "Straight" }, { value: "radial", label: "Circle" }, { value: "conic", label: "Around" }], when: is("gradient") },
  { name: "color1", label: "Color", type: "color", default: "#5b4be0", when: is("gradient", "glass", "button") },
  { name: "three", label: "Color in the middle", type: "switch", default: false, when: is("gradient") },
  { name: "color2", label: "Middle color", type: "color", default: "#e0559a", when: (v) => v.kind === "gradient" && v.three },
  { name: "color3", label: "Second color", type: "color", default: "#ffb25e", when: is("gradient") },
  { name: "angle", label: "Angle", type: "range", min: 0, max: 360, default: 135, unit: "°", when: (v) => v.kind === "gradient" && v.shape !== "radial" },
  { name: "smooth", label: "Cleaner mix of colors", type: "switch", default: true, more: true, when: is("gradient") },
  { name: "height", label: "Height above the page", type: "range", min: 1, max: 80, default: 24, unit: "px", when: is("shadow") },
  { name: "strength", label: "Strength", type: "range", min: 2, max: 80, default: 22, unit: "%", when: is("shadow") },
  { name: "light", label: "Light from", type: "range", min: -80, max: 80, default: 0, unit: "°", more: true, when: is("shadow") },
  { name: "soft", label: "Several soft layers", type: "switch", default: true, more: true, when: is("shadow") },
  { name: "inset", label: "Shadow inside", type: "switch", default: false, more: true, when: is("shadow") },
  { name: "shade", label: "Shadow color", type: "color", default: "#101828", more: true, when: is("shadow") },
  { name: "clear", label: "How clear", type: "range", min: 10, max: 95, default: 65, unit: "%", when: is("glass") },
  { name: "blur", label: "Blur", type: "range", min: 0, max: 40, default: 14, unit: "px", when: is("glass") },
  { name: "cut", label: "Shape", type: "select", default: "slant", options: [{ value: "slant", label: "Slanted edge" }, { value: "zigzag", label: "Zigzag edge" }, { value: "arrow", label: "Arrow" }, { value: "notch", label: "Cut corners" }, { value: "hexagon", label: "Hexagon" }, { value: "ribbon", label: "Ribbon" }, { value: "star", label: "Star" }], when: is("shape") },
  { name: "depth", label: "Depth", type: "range", min: 1, max: 45, default: 20, unit: "%", when: is("shape") },
  { name: "radius", label: "Round corners", type: "range", min: 0, max: 60, default: 12, unit: "px", when: is("shadow", "glass", "button") },
  { name: "small", label: "Size on a phone", type: "number", min: 8, max: 200, default: 28, unit: "px", when: is("type") },
  { name: "large", label: "Size on a large screen", type: "number", min: 8, max: 300, default: 56, unit: "px", when: is("type") },
  { name: "narrow", label: "Narrow screen", type: "number", min: 200, max: 2000, default: 360, unit: "px", more: true, when: is("type") },
  { name: "wide", label: "Wide screen", type: "number", min: 300, max: 4000, default: 1280, unit: "px", more: true, when: is("type") },
  { name: "name", label: "Class name", type: "text", code: true, default: "my-effect", more: true },
];
export const TOOLS = { run: { description: "Writes modern CSS for effects that are hard to get right by hand: gradient, layered shadow, frosted glass, clip-path shape, accessible button with states, fluid font size. Returns one class; it changes no file.", controls: CONTROLS, run } };
