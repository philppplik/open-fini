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
import { coverCrop, inkOn, luma, mixColor } from "./look.js";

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
  return normElement({ ...(from || {}), id: from?.id, type: "text", ph: "body", group: undefined, ...box, text: whole ? from.text : c.paras.join("\n"), spans: whole ? from.spans : undefined, levels: whole ? from.levels : undefined, style: { ...(from?.style || {}), bullets: true, valign: "top", align: "left", size: textSize(c.paras, box), color: null, ...style } });
}
/** The largest of a few letter sizes (pt) that lets the paragraphs fit into a box, by an estimate of their width. */
export function textSize(paras, box, sizes = [28, 26, 24, 22, 20, 18, 16, 14, 12]) {
  const word = Math.max(0, ...paras.flatMap((p) => p.split(/\s+/)).map((x) => x.length));
  for (const s of sizes) {
    const px = s * (4 / 3);
    if (word * px * 0.58 > box.w - 10 && s !== sizes.at(-1)) continue; // no word breaks in two
    const perLine = Math.max(4, Math.floor((box.w - 50) / (px * 0.52)));
    const lines = paras.reduce((n, p) => n + Math.ceil(p.length / perLine), 0);
    if (lines * px * 1.25 <= box.h - 10) return s;
  }
  return sizes.at(-1);
}

// ---------------------------------------------------------------- arrangements

const deco = (o) => normElement({ type: "shape", shape: "rect", strokeWidth: 0, ...o, part: "deco" });
const item = (o) => normElement({ type: "shape", shape: "roundRect", strokeWidth: 0, ...o, part: "item" });
/** A card of "Fast: opens in one second" (heading and text) or of a plain paragraph. `size` is that of the text. */
function card(p, size, color, o) {
  const m = LEAD.exec(p);
  const text = m ? `${m[1]}\n${m[2]}` : p;
  return item({ radius: 0.07, ...o, text, spans: m ? [{ start: 0, end: m[1].length, bold: true, size: Math.round(size * 1.25) }] : undefined, style: { size, align: "center", valign: "middle", color } });
}
/** "Fast: open in one second" → the part before the colon in bold. */
const lead = (p) => (/^[^:]{2,32}: \S/.test(p) ? [{ start: 0, end: p.indexOf(":"), bold: true }] : undefined);

export function suggest(deck, slideId) {
  const s = slideById(deck, slideId);
  if (!s) return [];
  const c = contentOf(s);
  const { w: W, h: H } = deck.size;
  const t = deck.theme;
  const u = (fx, fy, fw, fh) => ({ x: Math.round(fx * W), y: Math.round(fy * H), w: Math.round(fw * W), h: Math.round(fh * H) });
  const dark = luma(t.bg) < 0.45;
  const soft = mixColor(t.accent, t.bg, dark ? 0.8 : 0.88);
  const title = (box, style = {}) => (c.title ? [normElement({ ...c.title, ...box, rot: 0, style: { ...c.title.style, align: "left", valign: "middle", color: null, size: Math.min(44, textSize([c.title.text || "Title"], box, [44, 40, 36, 32, 28, 24, 20])), ...style } })] : []);
  const sub = (box, style = {}) => (c.sub ? [normElement({ ...c.sub, ...box, style: { ...c.sub.style, align: "left", valign: "top", color: null, ...style } })] : []);
  const body = (box, style) => (c.paras.length || (c.body.length && !c.visual) ? [bodyBox(c, box, style)] : []);
  const media = c.visual?.type === "image" ? deck.media[c.visual.media] : null;
  const fit = (box, mask) => normElement({ ...c.visual, ...(c.visual.type === "image" ? { ...box, rot: 0, mask: mask || null, crop: media?.w ? coverCrop(media.w, media.h, box.w, box.h) : null } : { ...box }) });
  const visual = (box, mask) => (c.visual ? [fit(box, mask)] : []);
  const out = [];
  const hit = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const offer = (id, name, elements, extra = {}) => {
    // free objects stay where they are: an arrangement that would lie on one of them is none
    if (id !== "classic" && c.rest.some((r) => elements.some((e) => e.w * e.h < W * H * 0.95 && hit(r, e) > 0.1 * r.w * r.h))) return;
    const kept = fixOrder([...elements, ...c.rest].map((e) => ({ ...e, z: undefined })), "z");
    out.push({ id, name, slide: normSlide({ ...s, ...extra, elements: kept, anims: (s.anims || []).filter((a) => kept.some((e) => e.id === a.el)) }) });
  };
  const n = c.paras.length;
  const short = c.paras.every((p) => p.length <= 110);

  offer("classic", N_("Title and text"), c.visual
    ? [...title(u(0.06, 0.06, 0.88, 0.16)), ...body(u(0.06, 0.26, 0.42, 0.64)), ...sub(u(0.06, 0.2, 0.88, 0.07)), ...visual(n ? u(0.52, 0.26, 0.42, 0.64) : u(0.06, 0.26, 0.88, 0.64))]
    : [...title(u(0.06, 0.06, 0.88, 0.16)), ...sub(u(0.06, 0.22, 0.88, 0.08)), ...body(u(0.06, c.sub ? 0.32 : 0.26, 0.88, c.sub ? 0.58 : 0.64))]);

  if (c.visual?.type === "image") {
    offer("picture-right", N_("Picture to the edge"), [...visual(u(0.52, 0, 0.48, 1)), ...title(u(0.05, 0.1, 0.43, 0.24), { valign: "bottom" }), ...sub(u(0.05, 0.35, 0.43, 0.1)), ...body(u(0.05, c.sub ? 0.46 : 0.38, 0.43, c.sub ? 0.46 : 0.54))]);
    offer("picture-left", N_("Picture on the left"), [...visual(u(0, 0, 0.45, 1)), ...title(u(0.5, 0.1, 0.45, 0.24), { valign: "bottom" }), ...sub(u(0.5, 0.35, 0.45, 0.1)), ...body(u(0.5, c.sub ? 0.46 : 0.38, 0.45, c.sub ? 0.46 : 0.54))]);
    const white = { color: "#ffffff" };
    offer("picture-full", N_("Picture as background"), [...visual(u(0, 0, 1, 1)),
      deco({ ...u(0, 0, 1, 1), fill: "#000000", opacity: 0.52 }),
      ...title(u(0.07, n ? 0.12 : 0.5, 0.8, 0.24), { ...white, valign: "bottom", size: 44 }), ...sub(u(0.07, n ? 0.37 : 0.75, 0.8, 0.12), white), ...body(u(0.07, c.sub ? 0.5 : 0.4, 0.7, c.sub ? 0.42 : 0.52), white)]);
    offer("picture-round", N_("Round picture"), [...visual({ x: Math.round(W * 0.62), y: Math.round((H - W * 0.3) / 2), w: Math.round(W * 0.3), h: Math.round(W * 0.3) }, "ellipse"), ...title(u(0.06, 0.1, 0.5, 0.24), { valign: "bottom" }), ...sub(u(0.06, 0.35, 0.5, 0.1)), ...body(u(0.06, c.sub ? 0.46 : 0.38, 0.5, c.sub ? 0.46 : 0.54))]);
  }

  if (!c.visual && n >= 2 && n <= 6 && short) {
    const cols = n <= 4 ? (n === 4 ? 2 : n) : 3, rows = Math.ceil(n / cols);
    const gap = Math.round(W * 0.025), x0 = Math.round(W * 0.06), y0 = Math.round(H * (c.sub ? 0.32 : 0.27));
    const cw = Math.round((W - 2 * x0 - gap * (cols - 1)) / cols), ch = Math.round((H * 0.92 - y0 - gap * (rows - 1)) / rows);
    const size = Math.min(...c.paras.map((p) => textSize(p.split(/: (?=\S)/), { w: (cw - 20) / (LEAD.test(p) ? 1.25 : 1), h: ch * 0.7 }, [ 26, 24, 22, 20, 18, 16, 14, 12])));
    const cell = (i) => ({ x: x0 + (i % cols) * (cw + gap), y: y0 + Math.floor(i / cols) * (ch + gap), w: cw, h: ch });
    const head = [...title(u(0.06, 0.06, 0.88, 0.16)), ...sub(u(0.06, 0.22, 0.88, 0.08))];
    offer("cards", N_("Cards"), [...head, ...c.paras.map((p, i) => card(p, size, t.text, { ...cell(i), fill: soft }))]);
    offer("cards-color", N_("Colored cards"), [...head, ...c.paras.map((p, i) => {
      const fill = i % 2 ? mixColor(t.accent, t.bg, dark ? 0.35 : 0.22) : t.accent;
      return card(p, size, inkOn(fill), { ...cell(i), fill });
    })]);
    const numbers = c.paras.map((p) => NUMBER.exec(p));
    if (n <= 4 && numbers.every((m) => m?.[2])) {
      const nw = (W - 2 * x0) / n;
      const large = Math.min(...numbers.map((m) => textSize([m[1]], { w: nw - 20, h: 200 }, [72, 60, 54, 48, 44, 40, 36, 32, 28])));
      offer("numbers", N_("Large numbers"), [...head, ...numbers.flatMap((m, i) => [
        ...(i ? [deco({ x: Math.round(x0 + nw * i), y: Math.round(H * 0.4), w: 2, h: Math.round(H * 0.36), fill: mixColor(t.accent, t.bg, 0.6) })] : []),
        item({ type: "text", x: Math.round(x0 + nw * i), y: Math.round(H * 0.32), w: Math.round(nw), h: Math.round(H * 0.52), text: `${m[1].trim()}\n${m[2]}`, spans: [{ start: 0, end: m[1].trim().length, bold: true, size: large, color: t.accent }], style: { size: 22, align: "center", valign: "middle" } }),
      ])]);
    }
    const rh = Math.min(H * 0.21, (H * 0.92 - y0) / n), d = Math.round(Math.min(64, rh * 0.62));
    const step = Math.min(...c.paras.map((p) => textSize([p], { w: W * 0.8, h: rh }, [28, 26, 24, 22, 20, 18, 16, 14])));
    offer("steps", N_("Numbered steps"), [...head,
      deco({ x: x0 + d / 2 - 1.5, y: Math.round(y0 + rh / 2), w: 3, h: Math.round(rh * (n - 1)), fill: mixColor(t.accent, t.bg, 0.6) }),
      ...c.paras.flatMap((p, i) => [
        normElement({ type: "shape", shape: "ellipse", x: x0, y: Math.round(y0 + rh * i + (rh - d) / 2), w: d, h: d, fill: t.accent, text: String(i + 1), style: { size: Math.round(d * 0.4), bold: true, align: "center", valign: "middle", color: inkOn(t.accent) }, part: "deco" }),
        item({ type: "text", x: x0 + d + 20, y: Math.round(y0 + rh * i), w: W - 2 * x0 - d - 20, h: Math.round(rh), text: p, spans: lead(p), style: { size: step, valign: "middle" } }),
      ])]);
  }

  if (c.title) {
    const alone = !n && !c.visual;
    const on = inkOn(t.accent);
    if (!alone) offer("panel", N_("Colored panel"), [deco({ ...u(0, 0, 0.36, 1), fill: t.accent }), ...title(u(0.03, 0.12, 0.3, 0.5), { color: on, valign: "top", size: textSize([c.title.text || "Title"], u(0, 0, 0.27, 0.46), [36, 32, 28, 24, 20]) }), ...sub(u(0.03, 0.66, 0.3, 0.26), { color: on }), ...(c.visual ? [...visual(n ? u(0.41, 0.08, 0.54, 0.44) : u(0.41, 0.08, 0.54, 0.84)), ...body(u(0.41, 0.56, 0.54, 0.38))] : body(u(0.41, 0.1, 0.54, 0.82), { valign: "middle", size: textSize(c.paras, u(0, 0, 0.5, 0.6), [30, 28, 26, 24, 22, 20, 18, 16, 14, 12]) }))]);
    if (!c.visual && n <= 1) {
      const big = { align: "center", valign: "bottom", size: textSize([c.title.text || "Title"], u(0, 0, 0.84, 0.4), [72, 60, 54, 48, 44, 40, 36, 32]) };
      const center = [...title(u(0.08, 0.14, 0.84, 0.42), big), deco({ x: Math.round(W / 2 - 40), y: Math.round(H * 0.6), w: 80, h: 5, fill: t.accent2 }), ...sub(u(0.12, 0.65, 0.76, 0.2), { align: "center" }), ...body(u(0.12, 0.65, 0.76, 0.26), { align: "center", bullets: false })];
      offer("statement", N_("Large statement"), center);
      offer("statement-color", N_("Statement on color"), center.map((e) => (e.part ? e : normElement({ ...e, style: { ...e.style, color: on } }))), { background: { gradient: { type: "linear", angle: 45, stops: [{ at: 0, color: t.accent }, { at: 1, color: mixColor(t.accent, "#000000", 0.4) }] } } });
    }
  }
  // a background that an earlier suggestion set does not stay behind the next one
  for (const o of out) if (o.id !== "statement-color" && s.background?.gradient && s.elements.some((e) => e.part === "deco")) o.slide = { ...o.slide, background: null };
  return out;
}
