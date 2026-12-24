// Design system generator of the Proto Studio: variables with light and dark modes (a palette derived from one brand
// color), spacing and radius tokens, text and effect styles, and the base components with variants (buttons, inputs,
// cards, badges, avatars, checkboxes, switches, tabs, navigation items) on their own page. Used by the starter
// templates (proto/templates/) and by the assistant's proto_design_system and proto_app tools. Pure: no DOM; it works
// on a builder (proto/templates/builder.js), so the result is either a new model or one undo step.
//
//   designSystem(b, options) → { colors, space, page, components: { name: setOrComponentId }, styles: { name: id } }
//   options: { brand: "#4f46e5", neutral?: "slate"|"zinc"|"stone"|"gray"|"#hex", font?: "Inter", headingFont?,
//              radius?: 8, modes?: ["Light", "Dark"], page?: "Components", components?: [names], prefix? }
//   palette(brand, neutral) → { light: { token: hex }, dark: { token: hex } }   the color tokens (tested)
//   icon(name, { size?, color? }) → a vector layer spec (ICONS: original 24 px stroke icons)
//   contrast(a, b) → WCAG 2 contrast ratio of two hex colors
import { createResolver } from "../../engine/proto/resolve.js";
import { layout } from "../../engine/proto/layout.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Hex to { h, s, l } (degrees, 0..100, 0..100). */
export function toHsl(hex) {
  const n = parseInt(String(hex).slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

/** The lower edge of a top-level layer (laid out). */
export function bottomOf(model, id) {
  const r = createResolver(model).tree(id);
  const y = model.nodes[id].y;
  return (typeof y === "number" ? y : 0) + ((r && layout(r, { origin: true }).boxes.get(r.key)?.h) || 0);
}

/** { h, s, l } to #rrggbb. */
export function fromHsl({ h, s, l }) {
  const S = clamp(s, 0, 100) / 100;
  const L = clamp(l, 0, 100) / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;
}

const lum = (hex) => {
  const n = parseInt(String(hex).slice(1, 7), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
/** WCAG 2 contrast ratio. */
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// lightness steps of a ramp: 50 100 200 300 400 500 600 700 800 900 950
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const LIGHTNESS = [97.5, 95, 89, 80, 66, 54, 45, 37, 27, 18, 10];
const NEUTRALS = { slate: { h: 218, s: 22 }, zinc: { h: 240, s: 5 }, stone: { h: 30, s: 7 }, gray: { h: 220, s: 9 }, neutral: { h: 0, s: 0 } };

/** A ramp { 50: hex, …, 950: hex } around a hue and saturation. */
export function ramp(h, s) {
  return Object.fromEntries(STEPS.map((st, i) => [st, fromHsl({ h, s: s * (i < 2 || i > 8 ? 0.85 : 1), l: LIGHTNESS[i] })]));
}

/** The color tokens of a palette in light and dark mode. */
export function palette(brand = "#4f46e5", neutral = "slate") {
  const B = toHsl(brand);
  const nb = NEUTRALS[neutral] || (typeof neutral === "string" && neutral.startsWith("#") ? (({ h, s }) => ({ h, s: Math.min(s, 14) }))(toHsl(neutral)) : NEUTRALS.slate);
  const n = ramp(nb.h, nb.s);
  const p = ramp(B.h, Math.max(B.s, 35));
  // the brand itself in light mode when it is dark enough for white text, else the nearest step that is
  const brandLight = contrast(brand, "#ffffff") >= 4.5 ? brand : [p[600], p[700], p[800]].find((c) => contrast(c, "#ffffff") >= 4.5) || p[800];
  const brandDark = [p[400], p[300], p[200]].find((c) => contrast(c, n[950]) >= 5) || p[300];
  const onBrandDark = contrast(brandDark, "#ffffff") >= 4.5 ? "#ffffff" : n[950];
  // brand-colored text stays readable on the brand-subtle tint (light hues such as cyan need a darker step)
  // muted text keeps 4.5:1 on the muted surface (warm neutrals such as stone are lighter at the same step)
  const textMuted = (() => {
    for (let l = 45; l > 20; l--) {
      const c = fromHsl({ h: nb.h, s: nb.s, l });
      if (contrast(c, n[100]) >= 4.5) return c;
    }
    return n[700];
  })();
  const textMutedDark = (() => {
    for (let l = 66; l < 90; l++) {
      const c = fromHsl({ h: nb.h, s: nb.s, l });
      if (contrast(c, n[800]) >= 4.5) return c;
    }
    return n[300];
  })();
  const brandText = [p[700], p[800], p[900]].find((c) => contrast(c, p[50]) >= 4.5) || p[900];
  const hue = (h, s, l) => fromHsl({ h, s, l });
  return {
    light: {
      "color/bg": "#ffffff", "color/surface": n[50], "color/surface-raised": "#ffffff", "color/surface-muted": n[100],
      "color/border": n[200], "color/border-strong": n[300], "color/text": n[950], "color/text-muted": textMuted, "color/text-subtle": n[500],
      "color/brand": brandLight, "color/brand-hover": fromHsl({ ...toHsl(brandLight), l: toHsl(brandLight).l - 7 }), "color/brand-subtle": p[50], "color/brand-text": brandText, "color/on-brand": "#ffffff",
      "color/success": hue(152, 62, 28), "color/success-subtle": hue(150, 60, 94), "color/warning": hue(32, 92, 32), "color/warning-subtle": hue(42, 95, 92),
      "color/danger": hue(0, 70, 45), "color/danger-subtle": hue(0, 85, 96), "color/focus": p[400], "color/overlay": "#0f172a80",
    },
    dark: {
      "color/bg": n[950], "color/surface": fromHsl({ h: nb.h, s: nb.s, l: 13 }), "color/surface-raised": n[900], "color/surface-muted": n[800],
      "color/border": n[800], "color/border-strong": n[700], "color/text": n[50], "color/text-muted": textMutedDark, "color/text-subtle": n[500],
      "color/brand": brandDark, "color/brand-hover": fromHsl({ ...toHsl(brandDark), l: toHsl(brandDark).l + 7 }), "color/brand-subtle": fromHsl({ h: B.h, s: Math.max(B.s, 35) * 0.6, l: 16 }), "color/brand-text": p[300], "color/on-brand": onBrandDark,
      "color/success": hue(152, 55, 58), "color/success-subtle": hue(152, 40, 15), "color/warning": hue(38, 90, 60), "color/warning-subtle": hue(38, 50, 15),
      "color/danger": hue(0, 80, 70), "color/danger-subtle": hue(0, 45, 17), "color/focus": p[300], "color/overlay": "#000000b3",
    },
  };
}

/** Original 24 px stroke icons (SVG path data, drawn with a 2 px stroke). */
export const ICONS = Object.freeze({
  home: "M3 11 12 3l9 8M5 9.5V21h5v-6h4v6h5V9.5",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13M15.5 15.5 21 21",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 1 0 0-8M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5",
  users: "M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7M2.5 20c.8-4 3.4-5.5 6.5-5.5s5.7 1.5 6.5 5.5M16 5.3a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.6 2.4 3 5.2",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  chart: "M4 20V11M10 20V5M16 20v-6M21 20H3",
  plus: "M12 5v14M5 12h14",
  check: "M5 12.5 10 17.5 19.5 7",
  close: "M6 6l12 12M18 6 6 18",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  arrowLeft: "M19 12H5M11 6l-6 6 6 6",
  chevronRight: "M9 6l6 6-6 6",
  chevronDown: "M6 9l6 6 6-6",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  menu: "M4 6h16M4 12h16M4 18h16",
  heart: "M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z",
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  calendar: "M4 6h16v15H4zM4 10h16M8 3v5M16 3v5",
  folder: "M3 6h7l2 2h9v11H3z",
  inbox: "M3 13l3-8h12l3 8v6H3zM3 13h5l1 2h6l1-2h5",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z",
  lock: "M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  logout: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10",
  download: "M12 4v11M7 10l5 5 5-5M4 20h16",
  filter: "M4 5h16l-6 8v6l-4-2v-4z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  card: "M3 6h18v12H3zM3 10h18M7 15h4",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3",
  play: "M8 5v14l11-7z",
  bolt: "M13 3 5 13.5h6L10 21l8-10.5h-6z",
  shield: "M12 3l8 3v6c0 4.5-3.4 7.8-8 9-4.6-1.2-8-4.5-8-9V6z",
  message: "M4 5h16v11H9l-5 4z",
});

/** Scales SVG path data by k; the rotation and the two flags of arc commands stay as they are. */
function scalePath(d, k) {
  const num = (x) => String(Math.round(parseFloat(x) * k * 100) / 100);
  let cmd = "";
  let i = 0;
  const out = [];
  for (const t of d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g) || []) {
    if (/[a-zA-Z]/.test(t)) {
      cmd = t;
      i = 0;
      out.push(t);
      continue;
    }
    const arc = cmd === "a" || cmd === "A";
    out.push(arc && [2, 3, 4].includes(i++ % 7) ? t : num(t));
    if (!arc) i++;
  }
  return out.join(" ");
}

/** A vector layer spec of an icon (stroke drawn in `color`, which may be { $var }). */
export function icon(name, { size = 24, color = { $var: "color/text" }, label = null } = {}) {
  const d = ICONS[name] || ICONS.star;
  const k = size / 24;
  const scaled = k === 1 ? d : scalePath(d, k);
  return { type: "vector", name: `Icon/${name}`, w: size, h: size, d: scaled, fill: "none", stroke: { color, w: Math.max(1.5, Math.round(2 * k * 2) / 2), align: "center" }, ...(label ? { a11y: { label } } : {}) };
}

const TEXT_STYLES = (font, heading) => ({
  "Display": { font: heading, size: 56, weight: 700, lineHeight: { pct: 108 }, tracking: -1.5 },
  "Heading/H1": { font: heading, size: 40, weight: 700, lineHeight: { pct: 115 }, tracking: -1 },
  "Heading/H2": { font: heading, size: 30, weight: 650, lineHeight: { pct: 120 }, tracking: -0.5 },
  "Heading/H3": { font: heading, size: 22, weight: 600, lineHeight: { pct: 130 }, tracking: -0.2 },
  "Heading/H4": { font: heading, size: 18, weight: 600, lineHeight: { pct: 140 }, tracking: 0 },
  "Body/Large": { font, size: 18, weight: 400, lineHeight: { pct: 160 }, tracking: 0 },
  "Body/Regular": { font, size: 16, weight: 400, lineHeight: { pct: 155 }, tracking: 0 },
  "Body/Small": { font, size: 14, weight: 400, lineHeight: { pct: 150 }, tracking: 0 },
  "Label/Regular": { font, size: 14, weight: 600, lineHeight: { pct: 140 }, tracking: 0 },
  "Label/Small": { font, size: 12, weight: 600, lineHeight: { pct: 140 }, tracking: 0.2 },
  "Caption": { font, size: 12, weight: 500, lineHeight: { pct: 140 }, tracking: 0.2 },
  "Overline": { font, size: 12, weight: 700, lineHeight: { pct: 140 }, tracking: 1.2, case: "upper" },
});

const SPACE = { "space/0-5": 2, "space/1": 4, "space/2": 8, "space/3": 12, "space/4": 16, "space/5": 20, "space/6": 24, "space/8": 32, "space/10": 40, "space/12": 48, "space/16": 64, "space/20": 80, "space/24": 96 };

export const ALL_COMPONENTS = Object.freeze(["Button", "Input", "Card", "Badge", "Avatar", "Checkbox", "Switch", "Tab", "Nav item", "List item", "Stat"]);

const V = (name) => ({ $var: name });
const text = (t, style, color = "color/text", extra = {}) => ({ type: "text", text: t, style: { text: style }, color: V(color), ...extra });

/**
 * Builds the design system on builder `b`. Returns the ids of what it made. Every name is plain English design-tool
 * vocabulary so the assistant and the code export read it well (variables export as --color-brand, --space-4, …).
 */
export function designSystem(b, o = {}) {
  const font = o.font || "Inter";
  const heading = o.headingFont || font;
  const R = o.radius ?? 8;
  const modes = o.modes || ["Light", "Dark"];
  const pal = palette(o.brand || "#4f46e5", o.neutral || "slate");
  const out = { components: {}, styles: {} };
  // ---- variables
  const color = b.collection(o.colorCollection || "Color", modes);
  const [light, dark] = [modes[0], modes[1]];
  out.colors = b.vars(color.id, Object.keys(pal.light).map((k) => ({ name: k, type: "color", values: { [light]: pal.light[k], ...(dark ? { [dark]: pal.dark[k] } : {}) }, scopes: k.startsWith("color/text") || k === "color/on-brand" || k === "color/brand-text" ? ["text", "fill", "stroke"] : k.startsWith("color/border") || k === "color/focus" ? ["stroke", "effect"] : ["fill", "stroke", "effect", "text"] })));
  out.colorCollection = color;
  const space = b.collection(o.spaceCollection || "Space", ["Base"]);
  out.space = b.vars(space.id, [
    ...Object.entries(SPACE).map(([name, value]) => ({ name, type: "number", value, unit: "px", scopes: ["gap", "padding"] })),
    ...Object.entries({ "radius/sm": Math.max(2, Math.round(R / 2)), "radius/md": R, "radius/lg": Math.round(R * 1.5), "radius/xl": R * 2, "radius/full": 999 }).map(([name, value]) => ({ name, type: "number", value, unit: "px", scopes: ["radius"] })),
  ]);
  out.spaceCollection = space;
  // ---- styles
  for (const [name, value] of Object.entries(TEXT_STYLES(font, heading))) out.styles[name] = b.style(name, "text", value);
  out.styles["Elevation/1"] = b.style("Elevation/1", "effect", [{ type: "shadow", x: 0, y: 1, blur: 2, spread: 0, color: "#0f172a14" }, { type: "shadow", x: 0, y: 1, blur: 3, spread: 0, color: "#0f172a0f" }]);
  out.styles["Elevation/2"] = b.style("Elevation/2", "effect", [{ type: "shadow", x: 0, y: 4, blur: 12, spread: -2, color: "#0f172a1f" }]);
  out.styles["Elevation/3"] = b.style("Elevation/3", "effect", [{ type: "shadow", x: 0, y: 16, blur: 40, spread: -12, color: "#0f172a40" }]);
  // ---- components
  const want = new Set(o.components || ALL_COMPONENTS);
  const page = o.page === false ? b.firstPage : b.page(o.page || "Components", { bg: "#f3f4f6" });
  out.page = page;
  let y = 0;
  const place = (id) => {
    b.op({ op: "node.update", id, set: { x: 0, y } });
    y = Math.ceil(bottomOf(b.model, id) + 80);
  };
  if (want.has("Button")) {
    const list = [];
    for (const variant of ["primary", "secondary", "ghost", "danger"])
      for (const size of ["md", "sm"])
        for (const state of ["default", "hover"]) {
          const bg = variant === "primary" ? (state === "hover" ? "color/brand-hover" : "color/brand") : variant === "secondary" ? (state === "hover" ? "color/surface-muted" : "color/bg") : variant === "danger" ? "color/danger" : state === "hover" ? "color/surface-muted" : null;
          const fg = variant === "primary" ? "color/on-brand" : variant === "danger" ? "color/on-brand" : variant === "ghost" ? "color/brand-text" : "color/text";
          list.push({
            variant: { variant, size, state },
            spec: {
              layout: { type: "flex", dir: "row", gap: V("space/2"), pad: size === "md" ? [V("space/3"), V("space/5"), V("space/3"), V("space/5")] : [V("space/2"), V("space/3"), V("space/2"), V("space/3")], align: "center", justify: "center" },
              w: "hug", h: "hug", radius: V("radius/md"), tag: "button", fills: bg ? [{ type: "solid", color: V(bg) }] : [],
              ...(variant === "secondary" ? { stroke: { color: V("color/border-strong"), w: 1, align: "inside" } } : {}),
              ...(variant === "danger" && state === "hover" ? { opacity: 0.9 } : {}),
              ...(state === "default" ? { proto: [{ on: { type: "hover" }, do: [{ act: "variant", set: { state: "hover" } }] }] } : {}),
              children: [text("Button", size === "md" ? "Label/Regular" : "Label/Small", fg, { ref: "label", name: "Label" })],
            },
          });
        }
    out.components.Button = b.variants("Button", list, { page, props: { label: { type: "text", default: "Button" } }, binds: [{ prop: "label", ref: "label" }] }).id;
    place(out.components.Button);
  }
  if (want.has("Input")) {
    const list = ["default", "focus", "error", "disabled"].map((state) => ({
      variant: { state },
      spec: {
        layout: { type: "flex", dir: "column", gap: 6 }, w: 320, h: "hug", fills: [],
        children: [
          text("Email address", "Label/Regular", "color/text", { ref: "label", name: "Label" }),
          {
            type: "frame", name: "Field", w: "fill", h: 44, layout: { type: "flex", dir: "row", align: "center", gap: V("space/2"), pad: [0, V("space/3"), 0, V("space/3")] }, radius: V("radius/md"),
            fills: [{ type: "solid", color: V(state === "disabled" ? "color/surface-muted" : "color/bg") }],
            stroke: { color: V(state === "focus" ? "color/brand" : state === "error" ? "color/danger" : "color/border-strong"), w: state === "focus" ? 2 : 1, align: "inside" },
            ...(state === "focus" ? { effects: [{ type: "shadow", x: 0, y: 0, blur: 0, spread: 3, color: V("color/brand-subtle") }] } : {}),
            children: [text("you@company.com", "Body/Regular", state === "disabled" ? "color/text-subtle" : "color/text-muted", { ref: "value", name: "Value", w: "fill" })],
          },
          text(state === "error" ? "Enter a valid email address." : "We never share your email.", "Body/Small", state === "error" ? "color/danger" : "color/text-muted", { ref: "help", name: "Help text" }),
        ],
      },
    }));
    out.components.Input = b.variants("Input", list, { page, props: { label: { type: "text", default: "Email address" }, value: { type: "text", default: "you@company.com" }, help: { type: "text", default: "We never share your email." } }, binds: [{ prop: "label", ref: "label" }, { prop: "value", ref: "value" }, { prop: "help", ref: "help" }] }).id;
    place(out.components.Input);
  }
  if (want.has("Badge")) {
    const tones = { neutral: ["color/surface-muted", "color/text-muted"], brand: ["color/brand-subtle", "color/brand-text"], success: ["color/success-subtle", "color/success"], warning: ["color/warning-subtle", "color/warning"], danger: ["color/danger-subtle", "color/danger"] };
    const list = Object.entries(tones).map(([tone, [bg, fg]]) => ({ variant: { tone }, spec: { layout: { type: "flex", dir: "row", align: "center", pad: [2, V("space/2"), 2, V("space/2")] }, w: "hug", h: "hug", radius: V("radius/full"), fill: V(bg), children: [text("Active", "Label/Small", fg, { ref: "label", name: "Label" })] } }));
    out.components.Badge = b.variants("Badge", list, { page, props: { label: { type: "text", default: "Active" } }, binds: [{ prop: "label", ref: "label" }] }).id;
    place(out.components.Badge);
  }
  if (want.has("Checkbox")) {
    const list = ["false", "true"].map((checked) => ({
      variant: { checked },
      spec: {
        layout: { type: "flex", dir: "row", align: "center", gap: V("space/2") }, w: "hug", h: "hug", tag: "label", proto: [{ on: { type: "click" }, do: [{ act: "variant", set: { checked: checked === "true" ? "false" : "true" } }] }],
        children: [
          { type: "frame", name: "Box", w: 20, h: 20, radius: V("radius/sm"), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, fills: [{ type: "solid", color: V(checked === "true" ? "color/brand" : "color/bg") }], stroke: { color: V(checked === "true" ? "color/brand" : "color/border-strong"), w: 1.5, align: "inside" }, children: checked === "true" ? [icon("check", { size: 14, color: V("color/on-brand") })] : [] },
          text("Remember me", "Body/Small", "color/text", { ref: "label", name: "Label" }),
        ],
      },
    }));
    out.components.Checkbox = b.variants("Checkbox", list, { page, props: { label: { type: "text", default: "Remember me" } }, binds: [{ prop: "label", ref: "label" }] }).id;
    place(out.components.Checkbox);
  }
  if (want.has("Switch")) {
    const list = ["false", "true"].map((on) => ({
      variant: { on },
      spec: {
        layout: { type: "flex", dir: "row", align: "center", justify: on === "true" ? "end" : "start", pad: 2 }, w: 40, h: 24, radius: V("radius/full"), tag: "button", a11y: { role: "switch", label: "Toggle" },
        fills: [{ type: "solid", color: V(on === "true" ? "color/brand" : "color/border-strong") }], proto: [{ on: { type: "click" }, do: [{ act: "variant", set: { on: on === "true" ? "false" : "true" } }] }],
        children: [{ type: "ellipse", name: "Knob", w: 20, h: 20, fill: "#ffffff", shadow: "sm" }],
      },
    }));
    out.components.Switch = b.variants("Switch", list, { page }).id;
    place(out.components.Switch);
  }
  if (want.has("Tab")) {
    const list = ["active", "inactive"].map((state) => ({
      variant: { state },
      spec: { layout: { type: "flex", dir: "row", align: "center", justify: "center", pad: [V("space/2"), V("space/4"), V("space/2"), V("space/4")] }, w: "hug", h: "hug", radius: V("radius/md"), tag: "button", fills: state === "active" ? [{ type: "solid", color: V("color/surface-raised") }] : [], ...(state === "active" ? { effects: [{ type: "shadow", x: 0, y: 1, blur: 2, spread: 0, color: "#0f172a1f" }] } : {}), children: [text("Overview", "Label/Regular", state === "active" ? "color/text" : "color/text-muted", { ref: "label", name: "Label" })] },
    }));
    out.components.Tab = b.variants("Tab", list, { page, props: { label: { type: "text", default: "Overview" } }, binds: [{ prop: "label", ref: "label" }] }).id;
    place(out.components.Tab);
  }
  if (want.has("Nav item")) {
    const list = ["active", "default"].map((state) => ({
      variant: { state },
      spec: {
        layout: { type: "flex", dir: "row", align: "center", gap: V("space/3"), pad: [V("space/2"), V("space/3"), V("space/2"), V("space/3")] }, w: 224, h: "hug", radius: V("radius/md"), tag: "a",
        fills: state === "active" ? [{ type: "solid", color: V("color/brand-subtle") }] : [],
        children: [icon("home", { size: 20, color: V(state === "active" ? "color/brand-text" : "color/text-muted") }), text("Dashboard", "Label/Regular", state === "active" ? "color/brand-text" : "color/text-muted", { ref: "label", name: "Label", w: "fill" })],
      },
    }));
    out.components["Nav item"] = b.variants("Nav item", list, { page, props: { label: { type: "text", default: "Dashboard" } }, binds: [{ prop: "label", ref: "label" }] }).id;
    place(out.components["Nav item"]);
  }
  if (want.has("Avatar")) {
    const list = ["md", "sm", "lg"].map((size) => {
      const px = { sm: 28, md: 40, lg: 64 }[size];
      return { variant: { size }, spec: { layout: { type: "flex", dir: "row", align: "center", justify: "center" }, w: px, h: px, radius: V("radius/full"), fill: V("color/brand-subtle"), children: [text("AK", size === "lg" ? "Heading/H3" : size === "md" ? "Label/Regular" : "Label/Small", "color/brand-text", { ref: "initials", name: "Initials" })] } };
    });
    out.components.Avatar = b.variants("Avatar", list, { page, props: { initials: { type: "text", default: "AK" } }, binds: [{ prop: "initials", ref: "initials" }] }).id;
    place(out.components.Avatar);
  }
  if (want.has("Card")) {
    out.components.Card = b.component({
      name: "Card", layout: { type: "flex", dir: "column", gap: V("space/2"), pad: V("space/6") }, w: 320, h: "hug", radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" }, style: { effect: "Elevation/1" }, tag: "article",
      children: [text("Card title", "Heading/H4", "color/text", { ref: "title", name: "Title" }), text("Short supporting text that explains what this card is about.", "Body/Small", "color/text-muted", { ref: "body", name: "Body", w: "fill" })],
    }, { page, props: { title: { type: "text", default: "Card title" }, body: { type: "text", default: "Short supporting text that explains what this card is about." } }, binds: [{ prop: "title", ref: "title" }, { prop: "body", ref: "body" }] }).id;
    place(out.components.Card);
  }
  if (want.has("List item")) {
    out.components["List item"] = b.component({
      name: "List item", layout: { type: "flex", dir: "row", align: "center", gap: V("space/3"), pad: [V("space/3"), V("space/4"), V("space/3"), V("space/4")] }, w: 360, h: "hug", fill: V("color/surface-raised"),
      stroke: { color: V("color/border"), w: 1, align: "inside", sides: [0, 0, 1, 0] },
      children: [
        { type: "frame", name: "Text", w: "fill", layout: { type: "flex", dir: "column", gap: 2 }, children: [text("List item title", "Label/Regular", "color/text", { ref: "title", name: "Title" }), text("Secondary line", "Body/Small", "color/text-muted", { ref: "meta", name: "Meta" })] },
        icon("chevronRight", { size: 20, color: V("color/text-subtle") }),
      ],
    }, { page, props: { title: { type: "text", default: "List item title" }, meta: { type: "text", default: "Secondary line" } }, binds: [{ prop: "title", ref: "title" }, { prop: "meta", ref: "meta" }] }).id;
    place(out.components["List item"]);
  }
  if (want.has("Stat")) {
    out.components.Stat = b.component({
      name: "Stat", layout: { type: "flex", dir: "column", gap: V("space/2"), pad: V("space/5") }, w: 260, h: "hug", radius: V("radius/lg"), fill: V("color/surface-raised"), stroke: { color: V("color/border"), w: 1, align: "inside" },
      children: [text("Monthly revenue", "Body/Small", "color/text-muted", { ref: "label", name: "Label" }), text("$48,210", "Heading/H2", "color/text", { ref: "value", name: "Value" }), text("+12.4% vs last month", "Label/Small", "color/success", { ref: "delta", name: "Change" })],
    }, { page, props: { label: { type: "text", default: "Monthly revenue" }, value: { type: "text", default: "$48,210" }, delta: { type: "text", default: "+12.4% vs last month" } }, binds: [{ prop: "label", ref: "label" }, { prop: "value", ref: "value" }, { prop: "delta", ref: "delta" }] }).id;
    place(out.components.Stat);
  }
  return out;
}

