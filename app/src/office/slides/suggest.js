// Presentation app: color sets, font pairs and layout suggestions for what is on a slide. Pure, unit tested in
// tests/office/slides-look.test.js.
//
//   COLOR_SETS, FONT_PAIRS         one click changes the whole deck (applyColors, applyFonts)
//   suggest(deck, slideId) → [{ id, name, slide }]
//       Arranges the present title, text and picture, table or chart in several ways. Nothing is lost: text stays text,
//       paragraphs that became cards are one body again in the next suggestion. What a suggestion adds is marked
//       (`part`: "deco" | "item"), so the next one can take it away. Other free objects stay as they are.
import { N_ } from "../../i18n/index.js";
import { THEMES, applyTheme, normElement, normSlide, slideById, fixOrder } from "./model.js";
import { legible } from "./contrast.js";
import { contrast, coverCrop, inkOn, luma, mixColor } from "./look.js";

export const COLOR_SETS = [
  ...THEMES.map(({ id, name, bg, text, accent, accent2 }) => ({ id, name, bg, text, accent, accent2 })),
  { id: "berry", name: N_("Berry"), bg: "#fdf2f8", text: "#4a044e", accent: "#a21caf", accent2: "#0891b2" },
  { id: "graphite", name: N_("Graphite"), bg: "#18181b", text: "#f4f4f5", accent: "#fb923c", accent2: "#22d3ee" },
  { id: "mint", name: N_("Mint"), bg: "#ffffff", text: "#134e4a", accent: "#0d9488", accent2: "#e11d48" },
  { id: "royal", name: N_("Royal"), bg: "#1e1b4b", text: "#eef2ff", accent: "#fbbf24", accent2: "#818cf8" },
  { id: "sand", name: N_("Sand"), bg: "#f5f0e6", text: "#292524", accent: "#9a3412", accent2: "#0f766e" },
  { id: "mono", name: N_("Black and white"), bg: "#ffffff", text: "#111111", accent: "#111111", accent2: "#737373" },
];
/** Typefaces that Windows, macOS or OpenFini bring along. */
export const FONT_PAIRS = [
  { id: "calibri", heading: "Calibri", body: "Calibri" },
  { id: "inter", heading: "Inter", body: "Inter" },
  { id: "georgia-inter", heading: "Georgia", body: "Inter" },
  { id: "georgia-verdana", heading: "Georgia", body: "Verdana" },
  { id: "trebuchet-segoe", heading: "Trebuchet MS", body: "Segoe UI" },
  { id: "arial-black", heading: "Arial Black", body: "Arial" },
  { id: "times-arial", heading: "Times New Roman", body: "Arial" },
  { id: "courier-inter", heading: "Courier New", body: "Inter" },
];

const colorsOf = (t) => ({ bg: t.bg, text: t.text, accent: t.accent, accent2: t.accent2 });
export const applyColors = (deck, id) => applyTheme(deck, deck.theme.id, { ...deck.theme, ...colorsOf(COLOR_SETS.find((c) => c.id === id) || deck.theme) });
export function applyFonts(deck, id) {
  const f = FONT_PAIRS.find((x) => x.id === id);
  return f ? applyTheme(deck, deck.theme.id, { ...deck.theme, heading: f.heading, body: f.body }) : deck;
}

// ---------------------------------------------------------------- reading a slide

const NUMBER = /^([€$£]?\d[\d.,:/]*\s?(?:%|€|\$|£|k|M|x|×|h|km|°C?|\+)?)(?=\s|$)\s*(.*)$/s;
const LEAD = /^([^:\n]{2,32}): (\S.*)$/s;
/** The text of a card, whose first line is a heading or a number, as the paragraph it came from. */
function joined(text) {
  const i = text.indexOf("\n");
  if (i < 0) return text;
  const head = text.slice(0, i);
  return `${head}${NUMBER.exec(head)?.[2] === "" ? " " : ": "}${text.slice(i + 1)}`;
}

const VISUAL = new Set(["image", "chart", "table"]);
/** Sorts a slide's objects into title, subtitle, body paragraphs, the main visual and everything that stays. */
export function contentOf(slide) {
  const c = { title: null, sub: null, body: [], items: [], visual: null, rest: [] };
  for (const e of slide.elements) {
    if (e.part === "deco") continue;
    if (e.part === "item") c.items.push(e);
    else if (e.ph === "title") c.title = e;
    else if (e.ph === "subtitle") c.sub = e;
    else if (e.ph === "body" || e.ph === "body2") c.body.push(e);
    else if (VISUAL.has(e.type) && (!c.visual || e.w * e.h > c.visual.w * c.visual.h)) {
      if (c.visual) c.rest.push(c.visual);
      c.visual = e;
    } else c.rest.push(e);
  }
  c.paras = [...c.body.map((e) => e.text), ...c.items.map((e) => joined(e.text))].flatMap((x) => x.split("\n")).map((s) => s.trim()).filter(Boolean);
  return c;
}

/** The body as one text box; formatting survives when it still is the one box it was. */
function bodyBox(c, box, style = {}) {
  const from = c.body[0];
  const whole = !c.items.length && c.body.length === 1;
  return normElement({ ...(from || {}), id: from?.id, type: "text", ph: "body", group: undefined, ...box, text: whole ? from.text : c.paras.join("\n"), spans: whole ? from.spans : undefined, levels: whole ? from.levels : undefined, style: { ...(from?.style || {}), bullets: true, valign: "top", align: "left", color: null, ...style } });
}
const WIDE = { text: 0.52, title: 0.62, digits: 0.58 }; // the width of a letter against its size
/**
 * The largest letter size (pt, `max` down to `min`) that lets the paragraphs fit into a box, by an estimate of their width.
 * `wide`: width of a letter against its size; `head`: how much larger the first paragraph is, a bold heading.
 */
export function textSize(paras, box, max = 28, min = 12, { wide = WIDE.text, head = 1 } = {}) {
  const rows = paras.map((p, i) => ({ length: p.length, word: Math.max(0, ...p.split(/\s+/).map((x) => x.length)), k: i ? 1 : head, wide: !i && head > 1 ? WIDE.title : wide }));
  for (let s = max; s > min; s -= s > 40 ? 4 : s > 20 ? 2 : 1) {
    const px = s * (4 / 3);
    if (rows.some((r) => r.word * px * r.k * (r.wide + (r.wide === WIDE.title ? 0.17 : 0.05)) > box.w - 14)) continue; // no word breaks in two
    const height = rows.reduce((n, r) => n + Math.max(1, Math.ceil(r.length / Math.max(4, Math.floor((box.w - 20) / (px * r.k * r.wide))))) * px * r.k * 1.22, 0);
    if (height <= box.h - 10) return s;
  }
  return min;
}

// ---------------------------------------------------------------- arrangements

const deco = (o) => normElement({ type: "shape", shape: "rect", strokeWidth: 0, ...o, part: "deco" });
const item = (o) => normElement({ type: "shape", shape: "roundRect", strokeWidth: 0, ...o, part: "item" });
const HEAD = 1.3; // a heading in a card against its text
/** Heading and text of "Fast: opens in one second" or "2024 First roof", or null. */
const parts = (p) => {
  const m = LEAD.exec(p) || NUMBER.exec(p);
  return m?.[2] ? [m[1].trim(), m[2]] : null;
};
/** The text size at which paragraphs, with their larger headings, fit into boxes of this size. */
const partSize = (paras, box, max, min) => Math.min(...paras.map((p) => (parts(p) ? textSize(parts(p), box, max, min, { head: HEAD }) : textSize([p], box, max, min))));
/** One paragraph as an object of its own, its heading larger on a line above the text. */
function piece(p, size, color, o, { head = HEAD, headColor = null } = {}) {
  const m = parts(p);
  return item({ radius: 0.07, ...o, text: m ? m.join("\n") : p, spans: m ? [{ start: 0, end: m[0].length, bold: true, size: Math.round(size * head), ...(headColor ? { color: headColor } : {}) }] : undefined, style: { size, align: "center", valign: "middle", color, ...o.style } });
}

/** The first of these colors that stands out from every ground (3:1), else the readable one of black and white. */
export const visibleOn = (colors, ...grounds) => colors.find((c) => grounds.every((g) => contrast(c, g) >= 3)) || inkOn(grounds[0]);

export function suggest(deck, slideId) {
  const s = slideById(deck, slideId);
  if (!s) return [];
  const c = contentOf(s);
  const { w: W, h: H } = deck.size;
  const t = deck.theme;
  const u = (fx, fy, fw, fh) => ({ x: Math.round(fx * W), y: Math.round(fy * H), w: Math.round(fw * W), h: Math.round(fh * H) });
  const soft = mixColor(t.accent, t.bg, luma(t.bg) < 0.45 ? 0.8 : 0.88);
  const faint = mixColor(t.accent, t.bg, 0.6);
  const strong = visibleOn([t.accent, t.accent2], t.bg), second = visibleOn([t.accent2, t.accent], t.bg);
  const on = inkOn(t.accent);
  const deep = luma(t.bg) < 0.25 ? t.bg : mixColor(t.accent, "#000000", 0.75);
  const title = (box, max = 44, style = {}) => (c.title ? [normElement({ ...c.title, ...box, rot: 0, style: { ...c.title.style, align: "left", valign: "middle", color: null, size: textSize([c.title.text || "Title"], box, max, 18, { wide: WIDE.title }), ...style } })] : []);
  const sub = (box, style = {}) => (c.sub ? [normElement({ ...c.sub, ...box, style: { ...c.sub.style, align: "left", valign: "top", color: null, size: textSize([c.sub.text || "Subtitle"], box, 28), ...style } })] : []);
  const body = (box, style = {}, max = 28) => (c.paras.length || (c.body.length && !c.visual) ? [bodyBox(c, box, { size: textSize(c.paras, box, max), ...(c.paras.length === 1 ? { bullets: false } : {}), ...style })] : []);
  const crop = (e, box) => {
    const m = deck.media[e.media];
    return m?.w ? coverCrop(m.w, m.h, box.w, box.h) : null;
  };
  const picture = (e, box, mask) => normElement({ ...e, ...box, rot: 0, mask: mask || null, crop: crop(e, box) });
  const visual = (box, mask) => (!c.visual ? [] : c.visual.type === "image" ? [picture(c.visual, box, mask)] : [normElement({ ...c.visual, ...box })]);
  const out = [];
  const hit = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const offer = (id, name, elements, extra = {}) => {
    const used = new Set(elements.map((e) => e.id));
    const rest = c.rest.filter((e) => !used.has(e.id));
    // free objects stay where they are: an arrangement that would lie on one of them is none
    if (id !== "classic" && rest.some((r) => elements.some((e) => e.w * e.h < W * H * 0.95 && hit(r, e) > 0.1 * r.w * r.h))) return;
    const kept = fixOrder([...elements, ...rest].map((e) => ({ ...e, z: undefined })), "z");
    out.push({ id, name, slide: normSlide({ ...s, ...extra, elements: kept, anims: (s.anims || []).filter((a) => kept.some((e) => e.id === a.el)) }) });
  };
  const n = c.paras.length;
  const short = c.paras.every((p) => p.length <= 110);
  const image = c.visual?.type === "image";

  offer("classic", N_("Title and text"), c.visual
    ? [...title(u(0.06, 0.06, 0.88, 0.16)), ...body(u(0.06, 0.26, 0.42, 0.64)), ...sub(u(0.06, 0.2, 0.88, 0.07)), ...visual(n ? u(0.52, 0.26, 0.42, 0.64) : u(0.06, 0.26, 0.88, 0.64))]
    : [...title(u(0.06, 0.06, 0.88, 0.16)), ...sub(u(0.06, 0.22, 0.88, 0.08)), ...body(u(0.06, c.sub ? 0.32 : 0.26, 0.88, c.sub ? 0.58 : 0.64))]);

  if (image) {
    const white = { color: "#ffffff" };
    // dark towards the text, clear where the picture speaks
    offer("picture-full", N_("Picture as background"), [...visual(u(0, 0, 1, 1)),
      deco({ ...u(0, 0, 1, 1), gradient: { type: "linear", angle: 90, stops: [{ at: 0, color: deep, alpha: n > 2 ? 0.45 : 0.1 }, { at: 0.45, color: deep, alpha: n > 2 ? 0.75 : 0.5 }, { at: 1, color: deep, alpha: 0.95 }] } }),
      ...title(n || c.sub ? u(0.06, n > 2 ? 0.1 : 0.32, 0.84, 0.32) : u(0.06, 0.5, 0.84, 0.4), 80, { ...white, valign: "bottom" }), ...sub(u(0.06, n ? 0.43 : 0.66, 0.7, 0.12), white), ...body(u(0.06, c.sub ? 0.56 : n > 2 ? 0.46 : 0.67, 0.72, c.sub ? 0.36 : n > 2 ? 0.46 : 0.26), { ...white, bullets: n > 1 })]);
    const m = deck.media[c.visual.media];
    const pw = m?.w / m?.h < 0.85 ? Math.max(0.3, (H * m.w) / m.h / W) : 0.5; // an upright picture shows all of itself
    const tw = 0.92 - pw;
    offer("picture-right", N_("Picture to the edge"), [...visual(u(1 - pw, 0, pw, 1)), ...title(u(0.05, 0.08, tw, n || c.sub ? 0.38 : 0.84), 64, { valign: n || c.sub ? "bottom" : "middle" }), ...sub(u(0.05, 0.48, tw, 0.1)), ...body(u(0.05, c.sub ? 0.6 : 0.5, tw, c.sub ? 0.34 : 0.44))]);
    offer("picture-bleed", N_("Picture over the corner"), [deco({ ...u(0.62, 0, 0.38, 0.5), fill: strong }), ...visual(u(0.42, 0.13, 0.58, 0.87)),
      ...title(u(0.05, 0.1, 0.35, 0.42), 54, { valign: "bottom" }), ...sub(u(0.05, 0.54, 0.35, 0.1)), ...body(u(0.05, c.sub ? 0.65 : 0.55, 0.35, c.sub ? 0.3 : 0.4), {}, 24)]);
    offer("picture-top", N_("Wide picture"), [...visual(u(0, 0, 1, 0.56)), ...title(u(0.05, 0.6, n || c.sub ? 0.42 : 0.9, 0.34), 60, { valign: "top" }), ...(n ? [...sub(u(0.5, 0.6, 0.45, 0.08)), ...body(u(0.5, c.sub ? 0.69 : 0.6, 0.45, c.sub ? 0.26 : 0.35), {}, 24)] : sub(u(0.5, 0.62, 0.45, 0.3)))]);
    offer("picture-left", N_("Picture on the left"), [...visual(u(0, 0, 0.42, 1)), ...title(u(0.47, 0.08, 0.48, n || c.sub ? 0.38 : 0.84), 64, { valign: n || c.sub ? "bottom" : "middle" }), ...sub(u(0.47, 0.48, 0.48, 0.1)), ...body(u(0.47, c.sub ? 0.6 : 0.5, 0.48, c.sub ? 0.34 : 0.44))]);
    const d = Math.round(Math.min(W * 0.42, H * 0.8));
    offer("picture-round", N_("Round picture"), [...visual({ x: Math.round(W * 0.95 - d), y: Math.round((H - d) / 2), w: d, h: d }, "ellipse"), ...title(u(0.06, 0.08, 0.44, 0.38), 60, { valign: "bottom" }), ...sub(u(0.06, 0.48, 0.44, 0.1)), ...body(u(0.06, c.sub ? 0.6 : 0.5, 0.44, c.sub ? 0.34 : 0.44))]);
  }

  if (c.visual && !image) {
    offer("data", N_("Data with its message"), [...title(u(0.05, 0.08, 0.28, n || c.sub ? 0.44 : 0.84), 48, { valign: "top" }), ...sub(u(0.05, 0.54, 0.28, 0.1)), ...body(u(0.05, c.sub ? 0.65 : 0.55, 0.28, c.sub ? 0.3 : 0.38), { bullets: n > 1 }, 24), ...visual(u(0.36, 0.08, 0.59, 0.84))]);
    offer("data-large", N_("Data over the whole slide"), [...title(u(0.05, 0.05, 0.9, 0.14), 40), ...visual(u(0.05, 0.22, 0.9, n || c.sub ? 0.58 : 0.72)), ...sub(u(0.05, 0.82, 0.9, 0.08), n ? { size: 14 } : {}), ...body(u(0.05, c.sub ? 0.9 : 0.83, 0.9, c.sub ? 0.09 : 0.14), { bullets: false }, 24)]);
  }

  // one sentence as a quotation, the title is whose it is
  if ((!c.visual || image) && n === 1 && c.paras[0].length >= 20 && c.paras[0].length <= 240) {
    const x = image ? 0.4 : 0.08, w = 0.94 - x;
    offer("quote", N_("Quote"), [...(image ? [picture(c.visual, { x: Math.round(W * 0.06), y: Math.round(H * 0.5 - W * 0.14), w: Math.round(W * 0.28), h: Math.round(W * 0.28) }, "ellipse")] : []),
      deco({ type: "text", ...u(x - 0.01, 0.06, 0.2, 0.32), text: "“", style: { size: 160, bold: true, color: strong, valign: "top", align: "left" } }),
      ...body(u(x, 0.28, w, 0.44), { bullets: false, italic: true, valign: "middle" }, 48), deco({ ...u(x + 0.01, 0.77, 0.07, 0.01), fill: second }), ...title(u(x, 0.79, w, 0.12), 26, { valign: "middle" }), ...sub(u(x, 0.9, w, 0.07), { size: 16 })]);
  }

  const head = (max = 48, y = 0.06, h = 0.16) => [...title(u(0.06, y, 0.88, h), max), ...sub(u(0.06, y + h, 0.88, 0.08))];
  const top = c.sub ? 0.32 : 0.27, x0 = Math.round(W * 0.06), y0 = Math.round(H * top);

  // pictures of the people beside what is said about them; without pictures their initials
  if (n >= 2 && n <= 4 && c.paras.every((p) => p.length <= 90)) {
    const pics = [c.visual, ...c.rest].filter((e) => e?.type === "image").sort((a, b) => a.x - b.x);
    const named = c.paras.every((p) => LEAD.test(p));
    if (pics.length === n || (!c.visual && named)) {
      const cw = (W - 2 * x0) / n, d = Math.round(Math.min(cw * 0.78, H * 0.38));
      const size = partSize(c.paras, { w: cw - 16, h: H * 0.24 }, 24);
      offer("team", N_("Portraits"), [...head(), ...c.paras.flatMap((p, i) => {
        const at = { x: Math.round(x0 + cw * i + (cw - d) / 2), y: y0, w: d, h: d };
        return [pics.length === n ? picture(pics[i], at, "ellipse") : deco({ shape: "ellipse", ...at, fill: i % 2 ? soft : t.accent, text: (parts(p)?.[0] || p).split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join(""), style: { size: Math.round(d * 0.3), bold: true, align: "center", valign: "middle", color: i % 2 ? inkOn(soft) : on } }),
          piece(p, size, t.text, { type: "text", x: Math.round(x0 + cw * i + 4), y: Math.round(y0 + d + H * 0.02), w: Math.round(cw - 8), h: Math.round(H * 0.95 - y0 - d - H * 0.02), style: { valign: "top" } })];
      })]);
    }
  }

  if (!c.visual && n >= 1 && n <= 4) {
    // the first number is the message, the rest explains it
    const k = c.paras.findIndex((p) => NUMBER.exec(p)?.[2]);
    if (k >= 0 && short) {
      const [num] = parts(c.paras[k]);
      const wide = n === 1 ? 0.88 : 0.54;
      const big = textSize([num], u(0, 0, wide - 0.02, 0.5), 200, 48, { wide: WIDE.digits }), rows = n - 1, rh = rows ? (H * 0.62) / rows : 0;
      const size = rows ? partSize(c.paras.filter((_, i) => i !== k), { w: W * 0.32, h: rh * 0.85 }, 26) : 0;
      let row = 0;
      offer("number-hero", N_("One large number"), [...head(32, 0.06, 0.12), ...c.paras.flatMap((p, i) => {
        if (i === k) return [piece(p, textSize([parts(p)[1]], u(0, 0, wide, 0.2), 36), t.text, { type: "text", ...u(0.06, 0.24, wide, 0.7), style: { align: "left" } }, { head: big / textSize([parts(p)[1]], u(0, 0, wide, 0.2), 36), headColor: strong })];
        const y = Math.round(H * 0.28 + rh * row++);
        return [deco({ x: Math.round(W * 0.64), y, w: Math.round(W * 0.3), h: 3, fill: second }), piece(p, size, t.text, { type: "text", x: Math.round(W * 0.63), y: y + 6, w: Math.round(W * 0.32), h: Math.round(rh - 12), style: { align: "left", valign: "top" } })];
      })]);
    }
  }

  if (!c.visual && n >= 2 && n <= 6 && short) {
    // a large title on one side, the points as rows on the other
    const rh = (H * 0.84) / n, rx = Math.round(W * 0.46), rw = Math.round(W * 0.49);
    const size = partSize(c.paras, { w: rw, h: rh * 0.86 }, 32);
    offer("split", N_("Large title and list"), [...title(u(0.05, 0.08, 0.38, c.sub ? 0.6 : 0.84), 72, { valign: "top" }), ...sub(u(0.05, 0.7, 0.38, 0.22)), ...c.paras.flatMap((p, i) => {
      const y = Math.round(H * 0.08 + rh * i);
      return [deco({ x: rx + 8, y, w: rw - 8, h: i ? 2 : 6, fill: i ? faint : strong }), piece(p, size, t.text, { type: "text", x: rx, y: y + 8, w: rw, h: Math.round(rh - 14), style: { align: "left" } })];
    })]);

    // from left to right along a line through the whole slide, the steps evenly over the width
    if (n >= 3 && c.paras.every((p) => p.length <= 90)) {
      const cw = (W - x0) / n, y = Math.round(H * 0.42), size = partSize(c.paras, { w: cw - 12, h: H * 0.42 }, 28);
      offer("timeline", N_("Timeline"), [...head(56, 0.06, 0.24), deco({ x: 0, y: y - 2, w: W, h: 4, fill: faint }), ...c.paras.flatMap((p, i) => {
        const x = Math.round(x0 / 2 + cw * i + 6), d = i ? 24 : 36;
        return [deco({ shape: "ellipse", x: Math.round(x + (cw - 12 - d) / 2), y: Math.round(y - d / 2), w: d, h: d, fill: i ? strong : second }), piece(p, size, t.text, { type: "text", x, y: y + 26, w: Math.round(cw - 12), h: Math.round(H * 0.94 - y - 26), style: { align: "center", valign: "top" } }, { headColor: strong })];
      })]);
    }

    const cols = n <= 4 ? (n === 4 ? 2 : n) : 3, rows = Math.ceil(n / cols), gap = Math.round(W * 0.02);
    // one row of cards leaves room for a larger title
    const cy = Math.round(H * (rows === 1 ? 0.4 : top)), ch = Math.round((H * 0.93 - cy - gap * (rows - 1)) / rows), cw = Math.round((W - 2 * x0 - gap * (cols - 1)) / cols);
    const heading = rows === 1 ? head(64, 0.06, c.sub ? 0.22 : 0.3) : head();
    const inner = (w) => ({ w: w - 24, h: ch * 0.84 });
    const cell = (i) => ({ x: x0 + (i % cols) * (cw + gap), y: cy + Math.floor(i / cols) * (ch + gap), w: cw, h: ch });
    const plain = partSize(c.paras, inner(cw), 32);
    offer("cards", N_("Cards"), [...heading, ...c.paras.map((p, i) => piece(p, plain, inkOn(soft) === inkOn(t.bg) ? t.text : inkOn(soft), { ...cell(i), fill: soft }))]);
    // the first card leads: larger, in the accent color
    const lead = rows === 1 ? Math.round((W - 2 * x0 - gap * (n - 1)) * (n === 2 ? 0.6 : 0.42)) : cw;
    const others = rows === 1 ? Math.round((W - 2 * x0 - gap * (n - 1) - lead) / (n - 1)) : cw;
    const small = partSize(c.paras.slice(1), inner(others), 28);
    offer("cards-color", N_("One card leads"), [...heading, ...c.paras.map((p, i) => {
      const box = rows > 1 ? cell(i) : { x: i ? x0 + lead + gap + (i - 1) * (others + gap) : x0, y: cy, w: i ? others : lead, h: ch };
      return piece(p, i ? small : partSize([p], inner(lead), 44), i ? (inkOn(soft) === inkOn(t.bg) ? t.text : inkOn(soft)) : on, { ...box, fill: i ? soft : t.accent });
    })]);

    const numbers = c.paras.map((p) => NUMBER.exec(p));
    if (n <= 4 && numbers.every((m) => m?.[2])) {
      const nw = (W - 2 * x0) / n;
      const large = Math.min(...numbers.map((m) => textSize([m[1].trim()], { w: nw - 20, h: 200 }, 96, 28, { wide: WIDE.digits })));
      const label = Math.min(...numbers.map((m) => textSize([m[2]], { w: nw - 20, h: H * 0.2 }, 28)));
      offer("numbers", N_("Large numbers"), [...head(56, 0.06, 0.24), ...c.paras.flatMap((p, i) => [
        ...(i ? [deco({ x: Math.round(x0 + nw * i), y: Math.round(H * 0.42), w: 2, h: Math.round(H * 0.4), fill: faint })] : []),
        piece(p, label, t.text, { type: "text", x: Math.round(x0 + nw * i), y: Math.round(H * 0.34), w: Math.round(nw), h: Math.round(H * 0.56) }, { head: large / label, headColor: strong }),
      ])]);
    }

    const sh = Math.min(H * 0.23, (H * 0.94 - y0) / n), d = Math.round(Math.min(84, sh * 0.72));
    const step = partSize(c.paras, { w: W - 2 * x0 - d - 24, h: sh * 0.9 }, 34);
    offer("steps", N_("Numbered steps"), [...head(),
      deco({ x: x0 + d / 2 - 1.5, y: Math.round(y0 + sh / 2), w: 3, h: Math.round(sh * (n - 1)), fill: faint }),
      ...c.paras.flatMap((p, i) => [
        deco({ shape: "ellipse", x: x0, y: Math.round(y0 + sh * i + (sh - d) / 2), w: d, h: d, fill: t.accent, text: String(i + 1), style: { size: Math.round(d * 0.4), bold: true, align: "center", valign: "middle", color: on } }),
        piece(p, step, t.text, { type: "text", x: x0 + d + 20, y: Math.round(y0 + sh * i), w: W - 2 * x0 - d - 20, h: Math.round(sh), style: { align: "left" } }),
      ])]);
  }

  // two sides against each other: both text boxes of a slide, or two points
  if (!c.visual && c.title && (c.body.filter((e) => e.text.trim()).length === 2 || (n === 2 && short))) {
    const sides = [[u(0, 0.27, 0.5, 0.73), soft, inkOn(soft) === inkOn(t.bg) ? t.text : inkOn(soft)], [u(0.5, 0.27, 0.5, 0.73), t.accent, on]];
    const boxes = [u(0.05, 0.33, 0.4, 0.6), u(0.55, 0.33, 0.4, 0.6)];
    const two = c.body.filter((e) => e.text.trim());
    const size = two.length === 2 ? Math.min(...two.map((e, i) => textSize(e.text.split("\n"), boxes[i], 34))) : partSize(c.paras, boxes[0], 36);
    offer("compare", N_("Comparison"), [...title(u(0.05, 0.05, 0.9, 0.18), 54), ...sides.map(([box, fill]) => deco({ ...box, fill })),
      ...(two.length === 2 ? two.map((e, i) => normElement({ ...e, ...boxes[i], style: { ...e.style, align: "left", valign: "top", size, color: sides[i][2] } })) : c.paras.map((p, i) => piece(p, size, sides[i][2], { type: "text", ...boxes[i], style: { align: "left", valign: "top" } }, { head: 1.6 })))]);
  }

  if (c.title) {
    if (n || c.visual) offer("panel", N_("Colored panel"), [deco({ ...u(0, 0, 0.4, 1), fill: t.accent }), ...title(u(0.03, 0.08, 0.34, c.sub ? 0.56 : 0.84), 64, { color: on, valign: "top" }), ...sub(u(0.03, 0.66, 0.34, 0.26), { color: on }), ...(c.visual ? [...visual(n ? u(0.44, 0.08, 0.52, 0.48) : u(0.44, 0.08, 0.52, 0.84)), ...body(u(0.44, 0.6, 0.52, 0.34))] : body(u(0.45, 0.08, 0.5, 0.84), { valign: "middle" }, 40))]);
    if (!c.visual && n <= 1) {
      const more = n || c.sub;
      const dark = mixColor(t.accent, "#000000", 0.4);
      const sides = (style, bar) => [deco({ ...u(0.075, 0.12, 0.12, 0.016), fill: bar }), ...title(u(0.065, 0.18, 0.87, more ? 0.54 : 0.7), 96, { valign: more ? "bottom" : "middle", ...style }), ...sub(u(0.065, 0.75, 0.75, n ? 0.08 : 0.17), { ...style }), ...body(u(0.065, c.sub ? 0.83 : 0.75, 0.75, c.sub ? 0.13 : 0.19), { bullets: false, ...style })];
      const middle = (style, bar) => [...title(u(0.06, 0.12, 0.88, 0.46), 88, { align: "center", valign: "bottom", ...style }), deco({ ...u(0.45, 0.62, 0.1, 0.012), fill: bar }), ...sub(u(0.12, 0.67, 0.76, n ? 0.09 : 0.2), { align: "center", ...style }), ...body(u(0.12, c.sub ? 0.77 : 0.67, 0.76, c.sub ? 0.18 : 0.26), { align: "center", bullets: false, ...style })];
      const gradient = legible({ type: "linear", angle: 45, stops: [{ at: 0, color: t.accent }, { at: 1, color: dark }] });
      const ink = { color: on }, bar = visibleOn([t.accent2, on], ...gradient.stops.map((x) => x.color));
      const ground = { background: { gradient } };
      offer("statement", N_("Large statement"), sides({}, second));
      offer("statement-color", N_("Statement on color"), sides(ink, bar), ground);
      offer("statement-center", N_("Statement in the middle"), middle({}, second));
      offer("statement-center-color", N_("Statement in the middle, on color"), middle(ink, bar), ground);
    }
  }
  // a background that an earlier suggestion set does not stay behind the next one
  for (const o of out) if (!o.id.endsWith("-color") && s.background?.gradient && s.elements.some((e) => e.part === "deco")) o.slide = { ...o.slide, background: null };
  return out;
}
