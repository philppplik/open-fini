// Scene Studio templates that share a style (templates/styles.js): the common controls, the page around a chart and the
// smallest sizes. Used by finance.js and desk.js; see kit.js for the words used here.
// Invariant: no text is set smaller than `least(S)`, so it can be read in a video and on a phone.
import { k, E } from "./kit.js";

export const TL = { x: 0, y: 0 };
export const BL = { x: 0, y: 1 };
export const ML = { x: 0, y: 0.5 };
export const MR = { x: 1, y: 0.5 };

/** Smallest size of any text in a frame: 2.7 % of the height of a wide picture, 2 % of a tall one (3.5 % of its width). */
export const least = (S) => Math.round(S.tall ? S.H * 0.02 : S.portrait ? S.H * 0.024 : S.H * 0.027);

/** The colors every template of a style has; `up`: also rising and falling. */
export function look(S, { back = true, accent = true, up = false } = {}) {
  S.follow();
  const s = S.style;
  return {
    back: back ? S.color("back", S.L("Background", "Hintergrund"), s.back) : null,
    ink: S.color("ink", S.L("Text", "Schrift"), s.ink),
    accent: accent ? S.color("accent", S.L("Accent", "Akzent"), s.accent) : null,
    up: up ? S.color("up", S.L("Good", "Gut"), s.up) : null,
    down: up ? S.color("down", S.L("Bad", "Schlecht"), s.down) : null,
  };
}
export const format = (S, def = "") => S.choice("format", S.L("Number format", "Zahlenformat"), def, [
  { v: "", label: S.L("Plain", "Schlicht") }, { v: "eur", label: "€" }, { v: "usd", label: "$" }, { v: "gbp", label: "£" }, { v: "chf", label: "CHF" }, { v: "pct", label: "%" }, { v: "pts", label: S.L("Points", "Punkte") },
  { v: "short", label: S.L("Short (K, M, B)", "Kurz (Tsd., Mio., Mrd.)") }, { v: "eurshort", label: S.L("€ short", "€ kurz") }, { v: "usdshort", label: S.L("$ short", "$ kurz") },
]);
export const locale = (S) => S.choice("numbers", S.L("Numbers written", "Schreibweise"), S.lang, [{ v: "en", label: S.L("English (1,234.5)", "Englisch (1,234.5)") }, { v: "de", label: S.L("German (1.234,5)", "Deutsch (1.234,5)") }]);
export const decimals = (S, def) => S.number("decimals", S.L("Decimals", "Nachkommastellen"), def, { min: 0, max: 4, step: 1 });
/** Whether a rise is good news: it decides the color, never the sign or the arrow. */
export const rise = (S, def = "good") => S.choice("rise", S.L("A rise is", "Ein Anstieg ist"), def, [{ v: "good", label: S.L("good", "gut") }, { v: "bad", label: S.L("bad", "schlecht") }, { v: "neutral", label: S.L("neither", "weder noch") }]);
export const months = (S) => S.L(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"]);

/** An invented course: the same numbers every time. */
export function walk(n, from, drift, vol, seed = 1) {
  let x = seed * 9301;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280) - 0.5;
  const out = [from];
  let push = 0;
  for (let i = 1; i < n; i++) {
    push = push * 0.55 + rnd() * vol;
    out.push(Math.max(0.01, out[i - 1] * (1 + drift + push)));
  }
  return out.map((v) => Math.round(v * 100) / 100);
}
export const days = (n, y = 2026, m = 1, d = 5) => {
  const out = [];
  for (let t = Date.UTC(y, m - 1, d); out.length < n; t += 864e5) if (new Date(t).getUTCDay() % 6) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

export const leave = (S, at = 0) => ({ by: "all", edge: "out", o: 0, y: -0.12, dur: 0.45, at });
/** How the style sets a headline. */
export const headType = (S) => {
  const h = S.style.head;
  return { weight: h.weight, track: h.track, ...(h.caps ? { caps: true } : {}), ...(h.italic ? { italic: true } : {}) };
};
export const frame = (S) => {
  const u = S.u * (S.tall ? 1.16 : 1);
  return { u, m: (S.wide ? 92 : 68) * u, top: S.tall ? S.H * 0.075 : (S.wide ? 84 : 70) * u, foot: S.tall ? S.H * 0.095 : (S.wide ? 52 : 46) * u };
};
/** The logo of the brand in the upper right corner; nothing is drawn while no picture is chosen. */
export function logo(S, x, y, h) {
  const pic = S.media("logo", S.L("Logo", "Logo"), S.logo);
  S.rect({ x, y, pin: { x: 1, y: 0 }, w: h * 2.6, h, fill: null, pic, picFit: "contain", opacity: k([0, 0, E.soft], [0.6, 1], [S.dur - 0.45, 1, E.in], [S.dur, 0]) });
}

/** Headline, what is measured, period, source and logo around a chart. Returns the box that is left for the chart. */
export function page(S, { title, unit, period, source }, { back, ink, accent }) {
  const { W, H, L, dur, style } = S;
  const { u, m, top, foot } = frame(S);
  const min = least(S);
  ground(S, back);
  const head = S.words("title", L("Headline", "Überschrift"), title);
  const what = S.words("unit", L("What is measured", "Was gemessen wird"), unit);
  const when = S.words("period", L("Period", "Zeitraum"), period);
  const src = S.words("source", L("Source", "Quelle"), source || L("Example data, invented", "Beispieldaten, frei erfunden"));
  const type = headType(S);
  const mark = style.mark;
  const caps = !!type.caps;
  const size = (S.wide ? (caps ? 84 : mark === "rule" ? 92 : 82) : caps ? 88 : mark === "rule" ? 94 : 84) * u;
  const lines = S.wide ? 1 : 2;
  const y0 = top + (mark === "band" ? 14 * u : 0);
  const box = mark === "block";
  // a short headline sits right above the line that explains the chart, and its mark follows it
  const low = y0 + 32 * u + size * 1.08 * lines + (box ? 20 * u : 0);
  const show = [0, 0, E.out];
  const gone = [[dur - 0.5, 1, E.in], [dur - 0.05, 0]];
  if (mark === "bar") S.rect({ x: m, y: low - 32 * u, stick: { to: "head", x: 0, y: 0 }, pin: TL, w: 56 * u, h: 8 * u, fill: accent, sx: k(show, [0.7, 1], ...gone) });
  if (mark === "rule") {
    S.rect({ x: m, y: y0, pin: TL, w: W - m * 2, h: 9 * u, fill: ink, sx: k(show, [0.9, 1], ...gone) });
    S.rect({ x: m, y: y0 + 16 * u, pin: TL, w: W - m * 2, h: 2 * u, fill: ink, sx: k([0.1, 0, E.out], [1.1, 1], ...gone) });
  }
  if (mark === "band") S.rect({ x: 0, y: 0, pin: TL, w: W, h: 22 * u, fill: accent, sx: k(show, [0.8, 1]) });
  if (box) S.rect({ x: m - 22 * u, y: low + 12 * u, pin: BL, hug: { to: ["head"], w: 44 * u, h: 26 * u }, w: 10, h: 10, radius: 16 * u, fill: ink, sx: k(show, [0.5, 1], ...gone) });
  const room = W - m * 2 - (S.logo ? 190 * u : 0);
  S.text(head, { id: "head", x: m, y: low, pin: BL, align: "left", size, ...type, lineHeight: 1.05, color: box ? back : ink, ...(lines > 1 ? { boxW: room, fitH: size * 2.14 } : { fitW: room }), ani: [{ by: "word", y: 1.1, clip: true, dur: 0.8, step: 0.05, at: 0.1 }, leave(S)] });
  const small = Math.max((S.wide ? 38 : 40) * u, min);
  const yy = low + small * 0.85 + (box ? 22 * u : 0);
  const sub = { size: small, weight: 500, color: ink.mix(back, 0.28), ani: [{ by: "all", o: 0, y: 0.5, dur: 0.6, at: 0.45 }, leave(S)] };
  // beside each other in a wide frame, below each other in the others: there neither has to shrink
  const full = W - m * 2;
  S.text(what, { ...sub, x: m, y: yy, pin: ML, align: "left", fitW: S.wide ? full * 0.64 : full });
  const y2 = yy + (S.wide ? 0 : small * 1.3);
  S.text(when, S.wide ? { ...sub, x: W - m, y: yy, pin: MR, align: "right", fitW: full * 0.33 } : { ...sub, x: m, y: y2, pin: ML, align: "left", fitW: full });
  const tiny = Math.max(29 * u, min);
  S.text(src, { ...sub, x: m, y: H - foot, pin: ML, align: "left", size: tiny, fitW: W - m * 2, color: ink.mix(back, 0.36) });
  logo(S, W - m, y0 + (mark === "rule" ? 34 : 0) * u, 84 * u);
  const y = y2 + small * 1.05;
  return { x: m, y, w: W - m * 2, h: H - foot - tiny * 1.5 - y, u, m, size: Math.max((S.wide ? 40 : 42) * u, min), least: min };
}
/** The background of a chart page; without it the chart lies over footage, or is exported with a transparent ground. */
export const ground = (S, back) => S.solid(back, { off: S.bool("ground", S.L("Show the background", "Hintergrund zeigen"), true).not() });
export const place = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h });
/** The chart runs from `a` to `z` seconds and leaves with the rest. */
export const play = (S, a, z, e = E.lin) => ({ p: k([a, 0, e], [z, 1]), opacity: k([S.dur - 0.5, 1, E.in], [S.dur - 0.05, 0]) });
/** What all charts of a page share. */
export const chartLook = (S, c, b) => ({ ink: c.ink, paper: c.back, ...(c.up ? { up: c.up, down: c.down } : {}), size: b.size, least: b.least ?? least(S), r: b.size * S.style.radius, lw: S.style.lw, pal: [c.accent, ...S.style.pal], ...(S.style.font ? { font: S.style.font } : {}) });

/** Overlays: larger on phones, and clear of the lowest quarter there. */
export const over = (S) => ({ u: S.u * (S.tall ? 1.35 : S.portrait ? 1.15 : 1), m: (S.wide ? 90 : 60) * S.u, low: S.H - (S.tall ? S.H * 0.27 : S.wide ? 90 * S.u : 110 * S.u), r: S.style.radius * 180 * S.u });
