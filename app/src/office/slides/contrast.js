// Presentation app: keeps what was visible visible when the colors of a deck change. Pure, unit tested in
// tests/office/slides-look.test.js.
//
//   keepVisible(next, prev, groundOf) → deck    lettering and decorations whose contrast to what lies behind them was
//       enough before and is not any more get the nearest theme color that stands out (or black or white)
import { contrast, inkOn, mixColor } from "./look.js";

const holds = (e, x, y) => x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h;
/** The colors behind the middle of an object: the topmost filled object below it, or the slide; null on a picture. */
export function groundsOf(elements, i, slideColors) {
  const e = elements[i];
  for (let k = i - 1; k >= 0; k--) {
    const b = elements[k];
    if (!holds(b, e.x + e.w / 2, e.y + e.h / 2)) continue;
    if (b.type === "image") return null;
    if (b.opacity < 1 || b.gradient?.stops.some((s) => s.alpha < 1)) return null;
    if (b.gradient) return b.gradient.stops.map((s) => s.color);
    if (b.fill) return [b.fill];
  }
  return slideColors;
}
const worst = (c, grounds) => Math.min(...grounds.map((g) => contrast(c, g)));

const oneInk = (g) => ["#ffffff", "#111827"].some((c) => worst(c, g.stops.map((s) => s.color)) >= 4.5);
/** A gradient on which one color of lettering reads well everywhere: its other colors move away from that color. */
export function legible(g) {
  if (oneInk(g)) return g;
  const ink = inkOn(g.stops[0].color), away = ink === "#ffffff" ? "#000000" : "#ffffff";
  return { ...g, stops: g.stops.map((s, i) => {
    if (contrast(ink, s.color) >= 4.5) return s;
    let color = s.color;
    for (let k = i ? 0.35 : 0.1; contrast(ink, color) < 4.5 && k <= 1; k += 0.1) color = mixColor(g.stops[0].color, away, k);
    return { ...s, color };
  }) };
}

export function keepVisible(next, prev, backgroundOf) {
  const slideColors = (deck, s) => {
    const b = backgroundOf(deck, s);
    return b?.gradient ? b.gradient.stops.map((x) => x.color) : b?.media ? null : [b?.color || deck.theme.bg];
  };
  const t = next.theme;
  const slides = next.slides.map((s, si) => {
    const old = prev.slides[si];
    if (!old) return s;
    const g = s.background?.gradient, g0 = old.background?.gradient;
    if (g && g0 && oneInk(g0) && !oneInk(g)) s = { ...s, background: { gradient: legible(g) } };
    const now = slideColors(next, s), before = slideColors(prev, old);
    const elements = s.elements.map((e, i) => {
      const p = old.elements[i];
      if (!p || p.id !== e.id) return e;
      const own = (x) => (x.gradient ? x.gradient.stops.map((g) => g.color) : x.fill ? [x.fill] : null);
      const g = groundsOf(s.elements, i, now), g0 = groundsOf(old.elements, i, before);
      const fix = (c, c0, on, on0, need) => (!c || !c0 || !on || !on0 || worst(c, on) >= need || worst(c0, on0) < need ? c : [t.text, t.accent, t.accent2, inkOn(on[0]), "#ffffff", "#111827"].sort((a, b) => (need > 3 ? 0 : (a === t.text) - (b === t.text))).find((x) => worst(x, on) >= need) || inkOn(on[0]));
      let out = e;
      if (e.part === "deco" && e.fill && !e.gradient) {
        const fill = fix(e.fill, p.fill, g, g0, 3);
        if (fill !== e.fill) out = { ...out, fill };
      }
      const on = own(out) || g, on0 = own(p) || g0;
      if (out.style?.color && p.style?.color) {
        const color = fix(out.style.color, p.style.color, on, on0, out.style.size >= 24 ? 3 : 4.5);
        if (color !== out.style.color) out = { ...out, style: { ...out.style, color } };
      }
      if (out.spans?.some((x) => x.color)) out = { ...out, spans: out.spans.map((x, k) => (x.color ? { ...x, color: fix(x.color, p.spans?.[k]?.color, on, on0, 3) } : x)) };
      return out;
    });
    return elements.some((e, i) => e !== s.elements[i]) ? { ...s, elements } : s;
  });
  return { ...next, slides };
}
