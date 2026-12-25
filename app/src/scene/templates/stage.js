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
  const d = S.wide ? H * 1.16 : S.tall ? W * 1.22 : W * 0.98;
  const sx = S.wide ? W * 0.74 : S.tall ? W * 0.6 : W * 0.68;
  const sy = S.wide ? H * 0.52 : S.tall ? H * 0.34 : H * 0.38;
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

/** Where the money, time or people go: a ring that sorts itself, with one number in the middle. */
function share(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#101B2D");
  const ink = S.color("ink", L("Text", "Schrift"), "#F2F5FA");
  const c = [S.color("c1", L("Color 1", "Farbe 1"), "#4DE1C1"), S.color("c2", L("Color 2", "Farbe 2"), "#FFB84D"), S.color("c3", L("Color 3", "Farbe 3"), "#FF6B8B"), S.color("c4", L("Color 4", "Farbe 4"), "#6C8CFF")];
  const title = S.words("title", L("Title", "Titel"), L("A day in the studio", "Ein Tag im Atelier"));
  const names = S.words("names", L("Names (one per line)", "Namen (einer pro Zeile)"), L("Drawing\nTalking\nSearching\nCoffee", "Zeichnen\nReden\nSuchen\nKaffee"), { lines: true });
  const parts = [S.number("v1", L("Percent 1", "Prozent 1"), 46, { min: 0, max: 100 }), S.number("v2", L("Percent 2", "Prozent 2"), 27, { min: 0, max: 100 }), S.number("v3", L("Percent 3", "Prozent 3"), 18, { min: 0, max: 100 }), S.number("v4", L("Percent 4", "Prozent 4"), 9, { min: 0, max: 100 })];
  S.solid(back, { fill2: back.mix("#ffffff", 0.09), ang: 60 });
  const d = S.wide ? H * 0.72 : S.tall ? W * 0.82 : W * 0.56;
  const x = S.wide ? W * 0.29 : cx;
  const y = S.wide ? cy : S.tall ? H * 0.38 : H * 0.4;
  // four rings, one inside the other: each fills to its own share, so numbers can change freely
  const wide = d * 0.082;
  const t0 = (i) => 0.6 + i * 0.28;
  parts.forEach((p, i) => {
    const q = d - i * wide * 2.75;
    S.shape("arc", { x, y, w: q, h: q, a0: 0, a1: 360, inner: 1 - (wide * 2) / q, fill: ink, opacity: k([0.1 + i * 0.08, 0], [0.7 + i * 0.08, 0.08]) });
    S.shape("arc", { x, y, w: q, h: q, a0: 0, a1: k([t0(i), 0, E.inOut], [t0(i) + 1.7, p.times(3.6)]), inner: 1 - (wide * 2) / q, fill: c[i] });
    // the round head of the arc runs along
    const h = S.group({ x, y, rot: k([t0(i), 0, E.inOut], [t0(i) + 1.7, p.times(3.6)]) });
    S.circle(wide, { parent: h, x: 0, y: -(q - wide) / 2, fill: c[i] });
    S.circle(wide, { x, y: y - (q - wide) / 2, fill: c[i], s: k([t0(i) - 0.2, 0, E.back], [t0(i) + 0.2, 1]) });
    S.circle(wide * 0.36, { parent: h, x: 0, y: -(q - wide) / 2, fill: back, s: k([t0(i) + 1.5, 0, E.back], [t0(i) + 1.9, 1]) });
  });
  const lx = S.wide ? W * 0.57 : 90 * u;
  const colW = S.wide ? W * 0.36 : W - 180 * u;
  const pin = pinL;
  S.text(title, { x: S.wide ? lx : cx, y: S.wide ? H * 0.17 : S.tall ? H * 0.1 : H * 0.055, pin: S.wide ? pin : undefined, align: S.wide ? "left" : "center", size: (S.wide ? 76 : S.tall ? 84 : 56) * u, weight: 700, track: -0.04, color: ink, fitW: colW, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.8, step: 0.07, at: 0.2 }] });
  parts.forEach((p, i) => {
    const grid = !S.wide && !S.tall;
    const yy = S.wide ? H * 0.33 + i * 150 * u : S.tall ? H * 0.68 + i * 116 * u : H * 0.79 + Math.floor(i / 2) * 110 * u;
    const xx = grid ? lx + (i % 2) * (colW / 2 + 20 * u) : lx;
    const cw = grid ? colW / 2 - 20 * u : colW;
    const at = t0(i);
    S.rect({ x: xx, y: yy + 52 * u, pin, w: cw, h: 3 * u, fill: ink, opacity: 0.16, sx: k([at, 0, E.out], [at + 0.8, 1]) });
    S.rect({ x: xx, y: yy, pin, w: 16 * u, h: 58 * u, radius: 8 * u, fill: c[i], sy: k([at, 0, E.back], [at + 0.5, 1]) });
    S.text(names.line(i), { x: xx + 44 * u, y: yy, pin, align: "left", size: (grid ? 42 : 56) * u, weight: 600, track: -0.025, color: ink, fitW: cw * 0.55, ani: [{ by: "all", y: 1.25, clip: true, dur: 0.7, at }] });
    S.text("{n}", { x: xx + cw, y: yy, pin: { x: 1, y: 0.5 }, align: "right", size: (grid ? 56 : 80) * u, weight: 800, track: -0.05, color: c[i], n: k([at, 0, E.inOut], [at + 1.7, p]), post: L("%", " %"), opacity: k([at, 0], [at + 0.2, 1]) });
  });
}

/** Three marks on a road of years; the camera drives along. */
function years(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#F6F1E7");
  const ink = S.color("ink", L("Text", "Schrift"), "#1D2433");
  const hot = S.color("accent", L("Line", "Linie"), "#E4572E");
  const year = S.words("years", L("Years (one per line)", "Jahre (eins pro Zeile)"), "2009\n2016\n2021\n2026", { lines: true });
  const what = S.words("what", L("What happened (one per line)", "Was geschah (eins pro Zeile)"), L("Two friends and a garage\nThe first own workshop\nForty people, one kitchen\nAnd now: you", "Zwei Freunde und eine Garage\nDie erste eigene Werkstatt\nVierzig Leute, eine Küche\nUnd jetzt: du"), { lines: true });
  S.solid(back);
  const n = 4;
  const step = W * (S.wide ? 0.82 : 1.0);
  const stay = (dur - 0.6) / n;
  const go = 0.95;
  const keys = [[0, cx + step * 0.35, E.out], [0.9, cx, E.sway]];
  for (let i = 1; i < n; i++) keys.push([0.6 + i * stay - go * 0.5, cx - (i - 1) * step - 26 * u, E.inOut], [0.6 + i * stay + go * 0.5, cx - i * step, E.sway]);
  keys.push([dur, cx - (n - 1) * step - 30 * u]);
  const road = S.group({ x: k(...keys), y: cy });
  const amp = H * (S.tall ? 0.1 : 0.13);
  const ly = H * (S.tall ? 0.06 : 0.11);
  let d = "M0 0";
  for (let i = 0; i < 6; i++) d += `C${step * (i + 0.36)} ${i % 2 ? amp : -amp} ${step * (i + 0.64)} ${i % 2 ? -amp : amp} ${step * (i + 1)} 0`;
  const P = { parent: road };
  // years stand large and pale behind the road; they move faster than the rest
  for (let i = 0; i < n; i++) S.text(year.line(i), { x: k(...keys.map(([t, v, e]) => [t, cx + (v - cx + i * step) * 1.3, e])), y: cy - H * (S.tall ? 0.1 : 0.12), size: (S.wide ? 560 : 420) * u, weight: 900, track: -0.07, color: ink.mix("#F6F1E7", 0.88), fitW: W * 0.94 });
  S.path(d, { ...P, x: -step, y: ly, pin: { x: 0, y: 0 }, vw: step * 6, vh: amp, w: step * 6, stroke: ink.mix("#F6F1E7", 0.72), strokeW: 8 * u, dash: 1, gap: 26 * u });
  const run = keys.map(([t, v, e]) => [t, (step + (cx - v)) / (step * 6), e]);
  S.path(d, { ...P, x: -step, y: ly, pin: { x: 0, y: 0 }, vw: step * 6, vh: amp, w: step * 6, stroke: hot, strokeW: 14 * u, trimE: k(...run) });
  for (let i = 0; i < n; i++) {
    const t = i ? 0.6 + i * stay + go * 0.12 : 0.55;
    const x = i * step;
    S.circle(74 * u, { ...P, x, y: ly, fill: back, stroke: hot, strokeW: 14 * u, s: k([t, 0, E.back], [t + 0.5, 1]) });
    S.circle(26 * u, { ...P, x, y: ly, fill: hot, s: k([t + 0.15, 0, E.back], [t + 0.6, 1]) });
    S.circle(74 * u, { ...P, x, y: ly, fill: null, stroke: hot, strokeW: k([t + 0.1, 10 * u, E.out], [t + 1, 0]), s: k([t + 0.1, 1, E.out], [t + 1, 2.6]) });
    S.text(year.line(i), { ...P, x, y: ly - 118 * u, size: 92 * u, weight: 800, track: -0.05, color: hot, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.6, step: 0.04, at: t + 0.1 }] });
    S.text(what.line(i), { ...P, x, y: ly + (S.wide ? 130 : 150) * u, size: (S.wide ? 68 : 66) * u, weight: 700, track: -0.035, color: ink, boxW: S.wide ? W * 0.7 : W * 0.82, fitH: 170 * u, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.7, step: 0.06, at: t + 0.2 }] });
  }
}

/** The end of a video: two video slots, a round picture, thanks. */
function ending(S) {
  const { W, H, cx, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#FF4D2E");
  const dark = S.color("second", L("Blob", "Fleck"), "#C81E4A");
  const light = S.color("light", L("Light", "Hell"), "#FFE8CF");
  const thanks = S.words("thanks", L("Line", "Zeile"), L("Thanks for watching", "Danke fürs Zuschauen"));
  const next = S.words("next", L("Above the videos (two lines)", "Über den Videos (zwei Zeilen)"), L("Watch next\nThe whole series", "Als Nächstes\nDie ganze Reihe"), { lines: true });
  const a = S.media("pic1", L("Picture or video 1", "Bild oder Video 1"));
  const b = S.media("pic2", L("Picture or video 2", "Bild oder Video 2"));
  S.solid(back);
  const R = Math.max(W, H);
  const F = "M100 6C150 -6 196 40 194 96C192 150 168 196 108 194C46 192 4 160 8 98C12 44 50 18 100 6Z";
  const G = "M96 14C140 10 182 26 188 84C194 142 150 184 96 186C40 188 14 140 10 92C6 42 46 18 96 14Z";
  S.path(F, { d2: G, morph: swing(dur, 0, 1, 3.4), vw: 200, vh: 200, w: R * 0.95, x: W * 0.12, y: H * 0.95, fill: dark, rot: k([0, 0, E.lin], [dur, 60]) });
  S.path(G, { d2: F, morph: swing(dur, 0, 1, 2.9), vw: 200, vh: 200, w: R * 0.5, x: W * 0.96, y: H * 0.04, fill: dark, rot: k([0, 0, E.lin], [dur, -70]) });
  const m = (S.wide ? 110 : 80) * u;
  const vw = S.wide ? (W - m * 2 - 70 * u) / 2 : S.tall ? W - m * 2 : (W - m * 2 - 40 * u) / 2;
  const vh = (vw * 9) / 16;
  const two = !S.tall;
  const y0 = S.wide ? H * 0.6 : S.tall ? H * 0.42 : H * 0.62;
  S.text(thanks, { x: two ? m : cx, y: S.wide ? H * 0.165 : S.tall ? H * 0.13 : H * 0.2, pin: two ? pinL : undefined, align: two ? "left" : "center", size: (S.wide ? 150 : S.tall ? 150 : 130) * u, weight: 900, track: -0.055, lineHeight: 0.95, color: light, boxW: S.wide ? undefined : W - m * 2, fitW: S.wide ? W - m * 2 : 0, fitH: S.wide ? 0 : H * 0.16, ani: [{ by: "char", y: 1.25, rot: 10, clip: true, dur: 0.8, step: 0.025, at: 0.15 }] });
  [a, b].forEach((pic, i) => {
    const x = two ? m + vw / 2 + i * (W - m * 2 - vw) : cx;
    const y = two ? y0 : y0 + i * (vh + 130 * u);
    const at = 0.55 + i * 0.16;
    const g = S.group({ x, y: k([at, y + H * 0.7, E.out], [at + 1, y]), rot: k([at, i ? -14 : 14, E.out], [at + 1.1, 0]) });
    S.rect({ parent: g, x: 0, y: 0, w: vw, h: vh, radius: 34 * u, fill: light, effects: shadow(u, 20, 50, 0.3, "#4A0A12") });
    S.circle(vh * 0.34, { parent: g, x: 0, y: 0, fill: back, s: swing(dur, 0.94, 1.06, 0.9, i * 0.4) });
    S.path("M0 0L86 50L0 100Z", { parent: g, x: vh * 0.018, y: 0, vw: 86, vh: 100, w: vh * 0.11, fill: light, stroke: light, strokeW: 6 * u });
    S.rect({ parent: g, x: 0, y: 0, w: vw - 20 * u, h: vh - 20 * u, radius: 26 * u, fill: null, pic });
    S.text(next.line(i), { parent: g, x: -vw / 2, y: -vh / 2 - 46 * u, pin: pinL, align: "left", size: (S.square ? 38 : 48) * u, weight: 700, track: -0.025, color: light, fitW: vw });
  });
}

/** Closing credits that roll at reading speed. */
function credits(S) {
  const { W, H, cx, u, L, dur } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#0D0D0F");
  const ink = S.color("ink", L("Text", "Schrift"), "#F4EFE6");
  const hot = S.color("accent", L("Highlight", "Hervorhebung"), "#D9A441");
  const film = S.words("film", L("Film", "Film"), L("The way home", "Der Weg nach Hause"));
  const jobs = S.words("jobs", L("Jobs (one per line)", "Aufgaben (eine pro Zeile)"), L("Directed by\nCamera\nEdited by\nSound\nMusic\nDrawings\nWith thanks to", "Regie\nKamera\nSchnitt\nTon\nMusik\nZeichnungen\nDank an"), { lines: true });
  const names = S.words("names", L("Names (one per line)", "Namen (einer pro Zeile)"), "Noa Berg\nMara Lindholm\nTomo Arai\nIda Falk\nJules Okoro\nAda Winter\nLena, Karl & Bo", { lines: true });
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
  share: { build: share, dur: 6, stretch: [3.4, 0.2] },
  years: { build: years, dur: 11, stretch: null },
  ending: { build: ending, dur: 10, stretch: null },
  credits: { build: credits, dur: 14, stretch: null },
};
