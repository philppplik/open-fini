// Scene Studio templates: events, products, numbers, ends (see kit.js for the words used here).
import { k, E } from "./kit.js";
import { swing } from "./figures.js";

const pinL = { x: 0, y: 0.5 };
const shadow = (u, y = 24, blur = 60, opacity = 0.35, color = "#120A05") => [{ type: "shadow", p: { x: 0, y: y * u, blur: blur * u, color, opacity } }];

/** An event poster that comes alive: a sun of stripes, a huge date, three facts. */
function event(S) {
  const { W, H, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#0B6E4F");
  const hot = S.color("accent", L("Sun", "Sonne"), "#FF6B35");
  const light = S.color("light", L("Light", "Hell"), "#FBE9C6");
  const pink = S.color("second", L("Second color", "Zweite Farbe"), "#F9A8C9");
  const day = S.words("day", L("Day", "Tag"), "21");
  const month = S.words("month", L("Month", "Monat"), L("June", "Juni"));
  const title = S.words("title", L("Title", "Titel"), L("Summer\nin the yard", "Sommer\nim Hof"), { lines: true });
  const facts = S.words("facts", L("Facts (one per line)", "Angaben (eine pro Zeile)"), L("From 6 pm\nMill Street 4\nFree entry", "Ab 18 Uhr\nMühlstraße 4\nEintritt frei"), { lines: true });
  const m = (S.wide ? 100 : 76) * u;
  S.solid(back);
  const d = S.wide ? H * 1.16 : S.tall ? W * 1.22 : S.portrait ? W * 0.96 : W * 0.86;
  const sx = S.wide ? W * 0.74 : S.tall ? W * 0.6 : W * 0.68;
  const sy = S.wide ? H * 0.52 : S.tall ? H * 0.34 : S.portrait ? H * 0.34 : H * 0.325;
  // stripes fan out behind the sun, two colors in turn
  const R = Math.hypot(W, H);
  for (let i = 0; i < 2; i++)
    S.path("M0 0L1000 -66V66Z", { vw: 1000, vh: 132, w: R, x: sx, y: sy, pin: { x: 0, y: 0 }, fill: i ? pink : light, rep: { n: 12, mode: "radial", r: 0, rot: k([0, i * 15 - 70, E.out], [1.8, i * 15, E.lin], [dur, i * 15 + 7]) }, sx: k([0.1 + i * 0.12, 0, E.out], [1.3 + i * 0.12, 1]) });
  const g = S.group({ x: sx, y: sy, s: k([0.2, 0, E.back], [1.1, 1]), rot: k([0.2, -30, E.out], [1.4, 0]) });
  const P = { parent: g };
  S.circle(d * 0.72, { ...P, x: 0, y: 0, fill: hot });
  // scallops on the edge of the sun
  S.circle(d * 0.13, { ...P, x: 0, y: 0, fill: hot, rep: { n: 20, mode: "radial", r: d * 0.355, rot: k([0, 0, E.lin], [dur, 26]) } });
  S.text(day, { ...P, x: 0, y: d * 0.02, size: d * 0.46, weight: 900, track: -0.075, color: light, fitW: d * 0.62, s: k([0.7, 0.3, E.snap], [1.2, 1]), opacity: k([0.7, 0], [0.76, 1]) });
  S.text(month, { ...P, x: 0, y: d * 0.235, size: d * 0.092, weight: 800, track: -0.03, color: back, fitW: d * 0.4, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.6, step: 0.04, at: 1.1 }] });
  // the title stands on a paper corner
  const ty = S.wide ? H * 0.3 : S.tall ? H * 0.72 : H * 0.755;
  const size = (S.wide ? 176 : S.tall ? 164 : 116) * u;
  if (!S.wide) S.rect({ x: W / 2, y: k([0.8, H * 1.4, E.out], [1.6, ty + (H - ty) / 2 + 20 * u]), w: W + 60 * u, h: (H - ty) + size * 2.3, fill: back, rot: -3 });
  else S.rect({ x: k([0.4, -W * 0.4, E.out], [1.3, W * 0.17]), y: H / 2, w: W * 0.62, h: H * 1.4, fill: back, rot: 6 });
  for (const i of [0, 1]) S.text(title.line(i), { x: m, y: ty + i * size * 0.94, pin: pinL, align: "left", size, weight: 900, track: -0.055, color: i ? pink : light, fitW: S.wide ? W * 0.37 : W - m * 2, ani: [{ by: "char", y: 1.25, rot: 12, clip: true, dur: 0.8, step: 0.03, at: 1.1 + i * 0.18 }] });
  for (let i = 0; i < 3; i++) {
    const y = S.wide ? H * 0.66 + i * 82 * u : S.tall ? H * 0.865 + i * 66 * u : 0;
    const row = S.wide || S.tall;
    const x = row ? m : m + (i * (W - m * 2)) / 3;
    const yy = row ? y : H * 0.945;
    S.circle(26 * u, { x: x + 13 * u, y: yy, fill: hot, s: k([1.8 + i * 0.12, 0, E.back], [2.2 + i * 0.12, 1]) });
    S.text(facts.line(i), { x: x + 48 * u, y: yy, pin: pinL, align: "left", size: (row ? 52 : 38) * u, weight: 700, track: -0.02, color: light, fitW: row ? W * 0.4 : (W - m * 2) / 3 - 60 * u, ani: [{ by: "all", y: 1.25, clip: true, dur: 0.7, at: 1.8 + i * 0.12 }] });
  }
}

/** A product on a turning plinth: the picture slot, three claims, the price as a sticker. */
function product(S) {
  const { W, H, cx, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#E9D8FF");
  const second = S.color("second", L("Shape behind", "Form dahinter"), "#7A3FF2");
  const ink = S.color("ink", L("Text", "Schrift"), "#1C0F33");
  const hot = S.color("accent", L("Sticker", "Aufkleber"), "#FFDD33");
  const name = S.words("name", L("Product", "Produkt"), L("Morning cup", "Morgentasse"));
  const claims = S.words("claims", L("Claims (one per line)", "Aussagen (eine pro Zeile)"), L("Holds the heat\nFits the hand\nLasts for years", "Hält die Wärme\nLiegt in der Hand\nBleibt für Jahre"), { lines: true });
  const price = S.words("price", L("Price", "Preis"), L("$24", "24 €"));
  const pic = S.media("pic", L("Product picture (cut out)", "Produktbild (freigestellt)"));
  const px = S.wide ? W * 0.68 : cx;
  const py = S.wide ? H * 0.5 : S.tall ? H * 0.4 : H * 0.4;
  const d = S.wide ? H * 0.8 : S.tall ? W * 0.8 : W * 0.54;
  S.solid(back);
  // the shape behind changes from claim to claim
  const FORMS = ["M100 0C155 0 200 45 200 100S155 200 100 200S0 155 0 100S45 0 100 0Z", "M100 0C190 0 200 10 200 100S190 200 100 200S0 190 0 100S10 0 100 0Z", "M100 0C125 45 155 75 200 100C155 125 125 155 100 200C75 155 45 125 0 100C45 75 75 45 100 0Z"];
  const T = [0.2, 2.6, 5];
  T.forEach((t0, i) => {
    const next = i < 2 ? FORMS[i + 1] : FORMS[2];
    const until = i < 2 ? T[i + 1] : dur;
    S.path(FORMS[i], { at: t0, until, d2: next, morph: i < 2 ? k([until - t0 - 0.35, 0, E.inOut], [until - t0, 1]) : 0, vw: 200, vh: 200, w: d, x: px, y: py, fill: second, rot: k([0, i * 30, E.sway], [until - t0, i * 30 + 30]), s: i === 0 ? k([0, 0, E.back], [0.8, 1]) : i === 1 ? k([until - t0 - 0.35, 1, E.inOut], [until - t0, 1.18]) : 1.18 });
  });
  // the drawn cup: it sits in the slot until a picture is chosen
  const z = d / 860;
  const jump = T.slice(1).flatMap((t) => [[t - 0.35, 0, E.out], [t - 0.05, -70 * z, E.in], [t + 0.25, 0]]);
  const g = S.group({ x: px, y: k([0.4, py - H, E.out], [1.2, py], ...jump.map(([t, v, e]) => [t, py + v, e])), rot: k([0.4, -30, E.back], [1.5, -6, E.sway], [2.25, -6, E.inOut], [2.9, 7, E.sway], [4.65, 7, E.inOut], [5.3, -5, E.sway], [dur, 1]), s: z });
  const P = { parent: g };
  S.rect({ x: px, y: py + d * 0.36, w: d * 0.42, h: d * 0.05, radius: d * 0.025, fill: "#1C0F33", opacity: 0.28, effects: [{ type: "blur", p: { radius: 18 * u } }], s: k([0.8, 0.3, E.out], [1.2, 1]) });
  S.path("M0 40C70 -20 150 20 140 110S50 230 0 190", { ...P, x: 215, y: 10, vw: 140, vh: 230, w: 150, stroke: "#FFF8EE", strokeW: 44 });
  S.path("M0 0H400L372 330C366 392 330 420 270 420H130C70 420 34 392 28 330Z", { ...P, x: 0, y: 40, vw: 400, vh: 420, w: 420, fill: "#FFF8EE" });
  S.path("M300 0H400L372 330C366 392 330 420 270 420H200C300 400 300 250 300 0Z", { ...P, x: 0, y: 40, vw: 400, vh: 420, w: 420, fill: "#E6D5C8" });
  S.path("M0 0H400L392 96H8Z", { ...P, x: 0, y: -36, vw: 400, vh: 96, w: 420, fill: hot });
  S.path("M0 0C30 20 0 50 24 76S0 130 26 160", { ...P, x: 0, y: -290, vw: 26, vh: 160, w: 34, stroke: "#ffffff", strokeW: 16, opacity: 0.85, rep: { n: 3, x: 86, dt: 0.3 }, trimS: k([0, 0, E.sway], [1.4, 0.6], [2.8, 0]), trimE: k([0, 0.4, E.sway], [1.4, 1, E.sway], [2.8, 0.4]) });
  S.rect({ x: px, y: py, w: d * 0.92, h: d * 0.92, fill: null, pic, picFit: "contain", s: k([0.4, 0.6, E.back], [1.2, 1]), opacity: k([0.4, 0], [0.6, 1]) });
  // words
  const tx = S.wide ? W * 0.075 : cx;
  const pin = { x: S.wide ? 0 : 0.5, y: 0.5 };
  const align = S.wide ? "left" : "center";
  const ty = S.wide ? H * 0.42 : S.tall ? H * 0.755 : H * 0.79;
  T.forEach((t0, i) => {
    const until = i < 2 ? T[i + 1] - 0.05 : dur;
    S.text(claims.line(i), { at: t0 + 0.35, until, x: tx, y: ty, pin, align, size: (S.wide ? 136 : S.tall ? 132 : 100) * u, weight: 800, track: -0.05, lineHeight: 0.98, color: ink, boxW: S.wide ? W * 0.36 : W * 0.9, fitH: S.wide ? 0 : 280 * u, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.8, step: 0.08 }, ...(i < 2 ? [{ by: "word", edge: "out", y: -1.25, clip: true, dur: 0.35, step: 0.03 }] : [])] });
  });
  S.text(name, { x: tx, y: S.wide ? H * 0.12 : S.tall ? H * 0.1 : H * 0.07, pin, align, size: 50 * u, weight: 700, track: -0.02, color: ink, fitW: W * 0.7, ani: [{ by: "all", y: 1.25, clip: true, dur: 0.7, at: 0.5 }] });
  // the sticker
  const st = S.group({ x: px + d * 0.41, y: py - d * 0.3, s: k([5.6, 0, E.back], [6.1, 1]), rot: k([5.6, -60, E.out], [6.3, 10, E.sway], [dur, 14]) });
  const q = 290 * u * (S.wide || S.tall ? 1 : 0.8);
  S.circle(q * 0.9, { parent: st, x: 0, y: 0, fill: hot });
  S.circle(q * 0.2, { parent: st, x: 0, y: 0, fill: hot, rep: { n: 14, mode: "radial", r: q * 0.42 } });
  S.text(price, { parent: st, x: 0, y: 0, size: q * 0.36, weight: 900, track: -0.05, color: hot.on(), fitW: q * 0.78 });
}

/** Rows of large words run against each other. */
function rows(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#C8FF2E");
  const ink = S.color("ink", L("Text", "Schrift"), "#0C1F14");
  const hot = S.color("accent", L("Band", "Band"), "#FF4FA3");
  const words = S.words("words", L("Words (three lines)", "Wörter (drei Zeilen)"), L("Open air\nLoud\nAll night", "Draußen\nLaut\nBis früh"), { lines: true });
  const band = S.words("band", L("Text on the band", "Text auf dem Band"), L("Tickets now", "Karten ab jetzt"));
  S.solid(back);
  const g = S.group({ x: cx, y: cy, rot: k([0, 0, E.inOut], [1.4, -9, E.sway], [dur, -7]), s: k([0, 1.6, E.out], [1.4, 1.08]) });
  const n = S.wide ? 5 : S.tall ? 9 : 6;
  const rh = (H * 1.3) / n;
  const size = rh * 0.98;
  for (let i = 0; i < n; i++) {
    const dir = i % 2 ? -1 : 1;
    const w = words.line(i % 3);
    const y = (i - (n - 1) / 2) * rh;
    const move = k([0, dir * -W * 0.62, E.out], [1.6, dir * -W * 0.3, E.lin], [dur, dir * W * 0.12]);
    // filled and outlined words in turn on one line
    const line = [0, 1, 2];
    const step = Math.max(size * 4.1, W * 0.62);
    for (const j of line) S.text(w, { parent: g, x: k(...move.kf.map((q) => [q.t, q.v + (j - 1) * step, q.e])), y, size, weight: 900, track: -0.06, caps: true, fitW: step * 0.93, ...(((i + j) % 2) ? { color: back, stroke: ink, strokeW: 10 * u } : { color: ink }) });
  }
  // a band wraps around the picture
  const b = S.group({ x: cx, y: cy, rot: 11 });
  const bh = (S.wide ? 150 : 140) * u;
  S.rect({ parent: b, x: 0, y: 0, w: Math.hypot(W, H) * 1.2, h: bh, fill: hot, sx: k([1.5, 0, E.inOut], [2.2, 1]), effects: shadow(u, 14, 40, 0.3) });
  const bs = bh * 0.56;
  for (let j = 0; j < 7; j++) S.text(band, { parent: b, at: 1.7, x: k([0, (j - 3.4) * bs * 9.4, E.lin], [dur - 1.7, (j - 2.4) * bs * 9.4]), y: 0, size: bs, weight: 800, track: -0.03, color: hot.on(), fitW: bs * 8.4, opacity: k([0, 0], [0.4, 1]) });
  for (let j = 0; j < 7; j++) S.path("M50 0L61 39L100 50L61 61L50 100L39 61L0 50L39 39Z", { parent: b, at: 1.7, x: k([0, (j - 2.9) * bs * 9.4, E.lin], [dur - 1.7, (j - 1.9) * bs * 9.4]), y: 0, w: bs * 0.62, fill: hot.on(), rot: k([0, 0, E.lin], [dur, 360]), opacity: k([0, 0], [0.4, 1]) });
}

/** The curtain falls: pleats close from both sides, the thanks stand in the light, two pictures come down on ropes. */
function ending(S) {
  const { W, H, cx, u, L, dur } = S;
  const cloth = S.color("back", L("Curtain", "Vorhang"), "#A3182E");
  const gold = S.color("second", L("Trim", "Borte"), "#E9B44C");
  const light = S.color("light", L("Light and text", "Licht und Schrift"), "#FFF1D6");
  const thanks = S.words("thanks", L("Line", "Zeile"), L("Thanks for watching", "Danke fürs Zuschauen"));
  const next = S.words("next", L("Above the videos (two lines)", "Über den Videos (zwei Zeilen)"), L("Watch next\nThe whole series", "Als Nächstes\nDie ganze Reihe"), { lines: true });
  const a = S.media("pic1", L("Picture or video 1", "Bild oder Video 1"));
  const b = S.media("pic2", L("Picture or video 2", "Bild oder Video 2"));
  S.solid("#150508", { fill2: "#3A0D14", ang: 90 });
  const half = S.wide ? 9 : S.square ? 6 : 5; // pleats per side
  const fw = W / 2 / half;
  const floor = H * (S.wide ? 0.93 : 0.95);
  S.rect({ x: cx, y: floor, pin: { x: 0.5, y: 0 }, w: W + 4, h: H - floor + 4, fill: "#2B1410" });
  for (const m of [-1, 1])
    for (let i = half - 1; i >= 0; i--) {
      // pleat 0 hangs in the middle, the last one at the edge; the cloth swings on after it has closed
      const x = cx + m * (i + 0.5) * fw;
      const from = cx + m * (W / 2 + (i + 0.5) * fw * 0.36);
      const t = 0.1 + i * 0.03;
      const wave = (q) => 1.04 + 0.13 * Math.sin(i * 1.3 + q * 2.1 + (m > 0 ? 1 : 0));
      const wide = k([t, 0.7, E.inOut], [1.5, 1.25, E.sway], [2.3, 0.98, E.sway], [3.4, wave(1), E.sway], [dur * 0.55, wave(2), E.sway], [dur * 0.78, wave(3), E.sway], [dur, wave(4)]);
      const at = { x: k([t, from, E.inOut], [1.5, x + m * -8 * u, E.sway], [2.3, x + m * 3 * u, E.sway], [3.2, x]), pin: { x: 0.5, y: 1 } };
      const hem = floor + (8 + (i % 2) * 7) * u;
      S.rect({ ...at, y: hem, w: fw + 3, h: hem + 10, fill: cloth.mix("#1D0008", 0.62), fill2: cloth.mix("#FF8A6B", 0.12), ang: 0, sx: wide });
      S.rect({ ...at, y: hem - 26 * u, w: fw + 3, h: 16 * u, fill: gold.mix("#3A1400", 0.45), fill2: gold, ang: 0, sx: wide });
    }
  // the light finds its place
  const ly = H * (S.wide ? 0.27 : S.tall ? 0.23 : S.portrait ? 0.27 : 0.28);
  const spot = (S.wide ? W * 0.62 : W * 1.25);
  S.circle(spot, { x: k([1.5, W * 0.12, E.inOut], [2.5, cx]), y: k([1.5, H * 0.8, E.inOut], [2.5, ly]), sy: S.wide ? 0.62 : 0.6, fill: light.a("8C"), fill2: light.a("00"), grad: "radial", opacity: k([1.5, 0, E.soft], [1.8, 0.9, E.sway], [dur, 0.75]) });
  // two pictures on ropes
  const vw = S.wide ? W * 0.31 : S.tall ? W * 0.74 : W * 0.42;
  const vh = (vw * 9) / 16;
  [a, b].forEach((pic, i) => {
    const x = S.tall ? cx : cx + (i ? 1 : -1) * (S.wide ? W * 0.19 : W * 0.235);
    const y = S.wide ? H * 0.68 : S.tall ? H * (i ? 0.79 : 0.5) : H * (S.portrait ? 0.68 : 0.7);
    const t = 2.9 + (S.tall ? 1 - i : i) * 0.25;
    // each hangs from a point high above and swings to rest
    const far = y + H * 0.5;
    const g = S.group({ x, y: k([t, -H * 0.5 - y - vh, E.out], [t + 1.1, -H * 0.5]), rot: k([t, i ? -5 : 5, E.sway], [t + 0.9, i ? 2.4 : -2.4, E.sway], [t + 1.8, i ? -1.4 : 1.4, E.sway], [t + 2.8, i ? 0.7 : -0.7, E.sway], [t + 4, 0]) });
    const P = { parent: g };
    for (const m of [-1, 1]) S.rect({ ...P, x: m * vw * 0.4, y: 0, pin: { x: 0.5, y: 0 }, w: 7 * u, h: far - vh / 2, fill: gold.mix("#6B3B12", 0.35) });
    S.rect({ ...P, x: 0, y: far, w: vw, h: vh, radius: 14 * u, fill: "#F7E8CC", effects: shadow(u, 22, 44, 0.5, "#1D0008") });
    S.rect({ ...P, x: 0, y: far, w: vw - 22 * u, h: vh - 22 * u, radius: 8 * u, fill: "#2A0C16", fill2: cloth.mix("#2A0C16", 0.55), ang: 90 });
    S.circle(vh * 0.34, { ...P, x: 0, y: far, fill: gold, s: swing(dur, 0.94, 1.06, 0.9, i * 0.4) });
    S.path("M0 0L86 50L0 100Z", { ...P, x: vh * 0.018, y: far, vw: 86, vh: 100, w: vh * 0.11, fill: "#2A0C16" });
    S.rect({ ...P, x: 0, y: far, w: vw - 22 * u, h: vh - 22 * u, radius: 8 * u, fill: null, pic });
    // a small board on the lower edge carries the words
    S.rect({ ...P, x: 0, y: far + vh / 2, hug: { to: [`n${i}`], w: 52 * u, h: 30 * u }, w: 10, h: 10, radius: 10 * u, fill: gold });
    S.text(next.line(i), { ...P, id: `n${i}`, x: 0, y: far + vh / 2, size: (S.wide ? 40 : S.tall ? 50 : 36) * u, weight: 700, track: -0.025, color: gold.on(), fitW: vw * 0.86 });
  });
  S.text(thanks, { x: cx, y: ly, size: (S.wide ? 150 : S.tall ? 164 : 128) * u, weight: 900, track: -0.055, lineHeight: 0.95, color: light, fitW: W * (S.wide ? 0.8 : 0.84), fitH: H * (S.wide ? 0.16 : 0.24), ani: [{ by: "char", y: 1.25, clip: true, dur: 0.8, step: 0.025, at: 2.3 }], effects: shadow(u, 6, 22, 0.55, "#1D0008") });
  // the valance hides where everything hangs
  const vn = S.wide ? 12 : 6;
  const q = W / vn;
  const vy = H * (S.wide ? 0.05 : 0.035);
  S.circle(q * 1.04, { x: 0, y: vy + 12 * u, fill: gold, sy: 0.62, rep: { n: vn + 1, mode: "line", x: q } });
  S.circle(q * 1.04, { x: 0, y: vy, fill: cloth.mix("#FF8A6B", 0.08), fill2: cloth.mix("#1D0008", 0.45), ang: 90, sy: 0.62, rep: { n: vn + 1, mode: "line", x: q } });
  S.rect({ x: cx, y: 0, pin: { x: 0.5, y: 0 }, w: W + 4, h: vy, fill: cloth.mix("#1D0008", 0.3) });
}

/** Closing credits that roll at reading speed. */
function credits(S) {
  const { W, H, cx, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#0D0D0F");
  const ink = S.color("ink", L("Text", "Schrift"), "#F4EFE6");
  const hot = S.color("accent", L("Highlight", "Hervorhebung"), "#D9A441");
  const film = S.words("film", L("Film", "Film"), L("The way home", "Der Weg nach Hause"));
  const jobs = S.words("jobs", L("Jobs (one per line)", "Aufgaben (eine pro Zeile)"), L("Directed by\nCamera\nEdited by\nSound\nMusic\nDrawings\nWith thanks to", "Regie\nKamera\nSchnitt\nTon\nMusik\nZeichnungen\nDank an"), { lines: true });
  const names = S.words("names", L("Names (one per line)", "Namen (einer pro Zeile)"), L("Noa\nMara and Ida\nTomo\nJules\nThe Tuesday band\nAda\nLena, Karl and Bo", "Noa\nMara und Ida\nTomo\nJules\nDie Dienstagsband\nAda\nLena, Karl und Bo"), { lines: true });
  const end = S.words("end", L("Last line", "Letzte Zeile"), L("Made with patience", "Mit Geduld gemacht"));
  S.solid(back);
  const n = 7;
  const size = (S.wide ? 52 : 50) * u;
  const rh = size * (S.wide ? 1.95 : 2.9);
  const h0 = 330 * u;
  const total = h0 + n * rh + 200 * u;
  const roll = S.group({ x: cx, y: k([0, H * 0.42, E.lin], [0.8, H * 0.42, E.in], [1.5, H * 0.42 - total * 0.045, E.lin], [dur - 1.6, H * 0.5 - total, E.out], [dur - 0.6, H * 0.5 - total]) });
  const P = { parent: roll };
  S.text(film, { ...P, x: 0, y: 0, size: 128 * u, weight: 300, track: -0.045, color: ink, fitW: W * 0.86, ani: [{ by: "char", o: 0, dur: 1, step: 0.03 }] });
  S.rect({ ...P, x: 0, y: 116 * u, w: 90 * u, h: 3 * u, fill: hot, sx: k([0.4, 0, E.inOut], [1.2, 1]) });
  const gap = 34 * u;
  for (let i = 0; i < n; i++) {
    const y = h0 + i * rh;
    if (S.wide) {
      S.text(jobs.line(i), { ...P, x: -gap, y, pin: { x: 1, y: 0.5 }, align: "right", size: size * 0.82, weight: 400, color: ink, opacity: 0.6, fitW: W * 0.4 });
      S.text(names.line(i), { ...P, x: gap, y, pin: pinL, align: "left", size, weight: 600, track: -0.02, color: ink, fitW: W * 0.4 });
    } else {
      S.text(jobs.line(i), { ...P, x: 0, y: y - size * 0.56, size: size * 0.66, weight: 400, color: hot, fitW: W * 0.8 });
      S.text(names.line(i), { ...P, x: 0, y: y + size * 0.4, size: size * 1.16, weight: 600, track: -0.025, color: ink, fitW: W * 0.86 });
    }
  }
  S.text(end, { ...P, x: 0, y: total, size: 66 * u, weight: 300, track: -0.03, color: hot, fitW: W * 0.86, s: k([dur - 1.6, 0.96, E.out], [dur, 1.04]) });
  // names come out of the dark and go back into it
  for (const s of [0, 1]) S.rect({ x: cx, y: s ? H - H * 0.13 : H * 0.13, w: W + 4, h: H * 0.26 + 2, fill: back, fill2: back.a("00"), ang: s ? 270 : 90, opacity: s ? 1 : k([0, 0], [1.2, 1]) });
}

export const stages = {
  event: { build: event, dur: 7, stretch: null },
  product: { build: product, dur: 8.5, stretch: null },
  rows: { build: rows, dur: 6, stretch: null },
  ending: { build: ending, dur: 10, stretch: null },
  credits: { build: credits, dur: 14, stretch: null },
};
