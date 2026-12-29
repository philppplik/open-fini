// Scene Studio single assets: the parts of the templates, each one to drop into any film (see kit.js for the words used
// here). An asset has its own small frame without a background; S.u is the scale of the film it was made for.
import { k, E, wavePath } from "./kit.js";
import { swing, bike, paperBoat, whale, person, CLOUD } from "./figures.js";

const ink = (S, hex) => S.color("ink", S.L("Text", "Schrift"), hex);
const main = (S, hex) => S.color("accent", S.L("Color", "Farbe"), hex);
const second = (S, hex) => S.color("second", S.L("Second color", "Zweite Farbe"), hex);
const life = (S, a = 0.6) => k([0, 0, E.back], [a, 1], [S.dur - 0.45, 1, E.in], [S.dur, 0]);
const cast = (u, y = 10, blur = 24, opacity = 0.28) => [{ type: "shadow", p: { x: 0, y: y * u, blur: blur * u, color: "#120A20", opacity } }];
const STAR = "M50 0C52 36 64 48 100 50C64 52 52 64 50 100C48 64 36 52 0 50C36 48 48 36 50 0Z";

/** Tiles that open and turn in rhythm. */
function pattern(S) {
  const { W, H, dur } = S;
  const c = [S.color("c1", S.L("Color 1", "Farbe 1"), "#17130F"), main(S, "#F2441D"), second(S, "#1E3FAE"), S.color("c4", S.L("Color 4", "Farbe 4"), "#F6B21B"), S.color("c5", S.L("Color 5", "Farbe 5"), "#F2ECE0")];
  const D = ["M0 0H100A100 100 0 0 1 0 100Z", "M0 0H50A50 50 0 0 1 100 50V100H50A50 50 0 0 1 0 50Z", "M0 0H100A50 50 0 0 1 0 0Z", "M0 0H100A100 100 0 0 1 0 100V62A62 62 0 0 0 62 0H0Z", "M50 10A40 40 0 1 1 49.9 10Z"];
  const n = 4;
  const q = W / n;
  for (let r = 0; r < H / q - 0.01; r++)
    for (let i = 0; i < n; i++) {
      const at = 0.05 + (r + i) * 0.07;
      const o = dur - 0.8 + (r + i) * 0.04;
      const x = (i + 0.5) * q;
      const y = (r + 0.5) * q;
      const f = (r * 3 + i * 2) % 5;
      const turn = ((r + i) % 4) * 90;
      const t1 = 1.3 + ((r * 2 + i) % 4) * 0.15;
      S.rect({ x, y: y + q / 2, pin: { x: 0.5, y: 1 }, w: q + 1, h: q + 1, fill: c[f], sy: k([at, 0, E.inOut], [at + 0.6, 1], [o, 1, E.inOut], [o + 0.4, 0]) });
      S.path(D[(r * 2 + i) % 5], { x, y, w: q + 1, fill: c[(f + 1 + (r % 3)) % 5], rot: k([at, turn - 90, E.out], [at + 1, turn], [t1, turn, E.inOut], [t1 + 0.6, turn + 90], [t1 + 1.7, turn + 90, E.inOut], [t1 + 2.3, turn + 180]), s: k([at + 0.3, 0, E.back], [at + 0.9, 1], [t1, 1, E.sway], [t1 + 0.3, 0.7, E.sway], [t1 + 0.6, 1], [t1 + 1.7, 1, E.sway], [t1 + 2, 0.7, E.sway], [t1 + 2.3, 1], [o - 0.1, 1, E.in], [o + 0.2, 0]) });
    }
}

/** A number that counts, with a line of words below. */
function counter(S) {
  const { W, H, u, L } = S;
  const hot = main(S, "#FF5A36");
  const c = ink(S, "#FFFFFF");
  const value = S.number("value", L("Number", "Zahl"), 1250);
  const from = S.number("from", L("Starts at", "Beginnt bei"), 0);
  const unit = S.words("unit", L("After the number", "Nach der Zahl"), "+");
  const note = S.words("note", L("Words below", "Text darunter"), L("happy guests", "zufriedene Gäste"));
  const out = { by: "all", edge: "out", y: -0.3, o: 0, dur: 0.35 };
  S.text("{n}", { x: W / 2, y: H * 0.42, size: 250 * u, weight: 900, track: -0.06, color: hot, n: k([0.2, from, E.inOut], [2.2, value]), post: unit, fitW: W * 0.96, s: k([0, 0.7, E.back], [0.5, 1], [2.2, 1, E.soft], [2.3, 1.06, E.back], [2.7, 1]), ani: [{ by: "all", o: 0, dur: 0.25 }, out] });
  S.text(note, { x: W / 2, y: H * 0.82, size: 64 * u, weight: 700, track: -0.025, color: c, fitW: W * 0.96, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.7, step: 0.07, at: 0.5 }, out] });
}

/** A chart that builds up from typed values. */
function chart(S) {
  const { W, H, u, L, dur } = S;
  const bar = second(S, "#8FA3B8");
  const hot = main(S, "#FF5A36");
  const c = ink(S, "#FFFFFF");
  const data = S.data("data", L("Values", "Werte"), [["Mo", 12], [L("Tu", "Di"), 18], [L("We", "Mi"), 15], [L("Th", "Do"), 24], ["Fr", 31]]);
  const type = S.choice("type", L("Kind of chart", "Art des Diagramms"), "bar", [{ v: "bar", label: L("Columns", "Säulen") }, { v: "hbar", label: L("Bars", "Balken") }, { v: "line", label: L("Line", "Linie") }, { v: "area", label: L("Area", "Fläche") }, { v: "donut", label: L("Ring", "Ring") }]);
  S.shape("chart", { x: W / 2, y: H / 2, w: W - 40 * u, h: H - 40 * u, fill: bar, p: k([0.1, 0, E.inOut], [1.8, 1], [dur - 0.6, 1, E.inOut], [dur, 0]), chart: { type, data, ink: c, hi: hot, size: 40 * u, gap: 0.2, r: 10 * u, post: "" } });
}

/** One share as a ring with its number in the middle. */
function ring(S) {
  const { W, u, L, dur } = S;
  const hot = main(S, "#4DE1C1");
  const c = ink(S, "#FFFFFF");
  const v = S.number("value", L("Percent", "Prozent"), 72, { min: 0, max: 100 });
  const o = dur - 0.7;
  const d = W * 0.92;
  const wide = d * 0.12;
  const P = { x: W / 2, y: W / 2 };
  S.shape("arc", { ...P, w: d, h: d, a0: 0, a1: 360, inner: 1 - (wide * 2) / d, fill: c, opacity: 0.18, s: life(S, 0.5) });
  const go = k([0.2, 0, E.inOut], [1.8, v.times(3.6)], [o, v.times(3.6), E.inOut], [o + 0.5, 0]);
  S.shape("arc", { ...P, w: d, h: d, a0: 0, a1: go, inner: 1 - (wide * 2) / d, fill: hot, s: life(S, 0.5) });
  const g = S.group({ ...P, rot: go });
  S.circle(wide, { parent: g, x: 0, y: -(d - wide) / 2, fill: hot, s: life(S, 0.4) });
  S.circle(wide, { x: W / 2, y: W / 2 - (d - wide) / 2, fill: hot, s: life(S, 0.4) });
  S.text("{n}", { ...P, size: 150 * u, weight: 800, track: -0.06, color: c, n: k([0.2, 0, E.inOut], [1.8, v], [o, v, E.inOut], [o + 0.5, 0]), post: L("%", " %"), fitW: d * 0.6, s: life(S, 0.5) });
}

/** A strip of sea: three waves, seamless. */
function sea(S) {
  const { W, H, u, L, dur } = S;
  const c = S.color("sea", L("Water", "Wasser"), "#1E6FA8");
  for (let i = 0; i < 3; i++) {
    const len = [320, 420, 560][i] * u;
    const p = wavePath(len, Math.ceil(W / len) + 3, [14, 20, 26][i] * u, H);
    const x = p.vw / 2 - len * 1.5;
    const y = H * (0.06 + i * 0.24);
    S.path(p.d, { vw: p.vw, vh: p.vh, w: p.vw, h: p.vh, pin: { x: 0.5, y: 0 }, x: k([0, x, E.lin], [dur, x + len * (i % 2 ? -1 : 1)]), y: k([0, y, E.sway], [dur / 2, y + 14 * u, E.sway], [dur, y]), fill: i === 0 ? c.mix("#ffffff", 0.24) : i === 1 ? c : c.mix("#06122E", 0.3) });
  }
}

function boat(S) {
  const { W, H, u, L, dur } = S;
  const light = S.color("light", L("Lantern", "Laterne"), "#FFD98A");
  const shade = S.color("shade", L("Shadows", "Schatten"), "#27306B");
  const g = S.group({ x: W / 2, y: swing(dur, H * 0.84, H * 0.8, dur / 2), rot: swing(dur, -5, 5, dur / 2, 0.4), s: 1.5 });
  paperBoat(S, { parent: g }, { u, shade, light, dur });
}

function whales(S) {
  const { W, H, u, L, dur } = S;
  const c = S.color("color", L("Whale", "Wal"), "#28478C");
  const g = S.group({ x: k([0, W * 0.44, E.sway], [dur, W * 0.52]), y: swing(dur, H * 0.66, H * 0.61, dur / 2), rot: swing(dur, -3, 3, dur / 2, 0.5), s: 1.15 });
  whale(S, { parent: g }, { u, color: c, blow: 1 });
}

function rider(S) {
  const { W, H, u, L, dur } = S;
  const g = S.group({ x: W / 2, y: swing(dur, H * 0.96, H * 0.95, 0.4), s: 2.9 * u });
  bike(S, { parent: g }, { frame: S.color("frame", L("Bicycle", "Rad"), "#0F7B5F"), shirt: S.color("shirt", L("Shirt", "Trikot"), "#E8A33D"), skin: S.color("skin", L("Skin", "Haut"), "#9C5B3C"), ink: S.color("ink", L("Tires and trousers", "Reifen und Hose"), "#1B1A17"), time: dur, turns: Math.round(dur * 1.4) });
}

/** A phone with a place for a picture or a video. */
function phone(S) {
  const { W, H, u, L, dur } = S;
  const body = S.color("body", L("Phone", "Telefon"), "#16181D");
  const back = main(S, "#6C4DF6");
  const pic = S.media("screen", L("Screen (picture or video)", "Bildschirm (Bild oder Video)"));
  const g = S.group({ x: W / 2, y: k([0, H * 1.5, E.out], [1, H / 2], [dur - 0.5, H / 2, E.in], [dur, H * 1.5]), rot: k([0, 14, E.out], [1.2, -3, E.sway], [dur - 0.5, 3]), s: u });
  const P = { parent: g };
  S.rect({ ...P, x: 0, y: 0, w: 412, h: 832, radius: 68, fill: body, effects: cast(1, 26, 50, 0.36) });
  S.rect({ ...P, x: 0, y: 0, w: 384, h: 804, radius: 54, fill: back, fill2: back.mix("#ffffff", 0.45), ang: 60 });
  for (let i = 0; i < 3; i++) S.circle(130 + i * 90, { ...P, x: 0, y: 0, fill: null, stroke: "#ffffff", strokeW: 5, opacity: 0.4 - i * 0.1, s: swing(dur, 0.92, 1.06, 2, i * 0.25) });
  S.path(STAR, { ...P, x: 0, y: 0, w: 100, fill: "#ffffff", rot: k([0, 0, E.lin], [dur, 120]) });
  S.rect({ ...P, x: 0, y: 0, w: 384, h: 804, radius: 54, fill: null, pic });
  S.rect({ ...P, x: 0, y: -374, w: 104, h: 28, radius: 14, fill: body });
}

/** Rays shoot out of the middle. */
function burst(S) {
  const { W, u } = S;
  const a = main(S, "#FFD23F");
  const b = second(S, "#FF4FA3");
  const P = { x: W / 2, y: W / 2 };
  for (const i of [0, 1]) S.rect({ ...P, at: i * 0.1, w: (i ? 14 : 22) * u, h: (i ? 80 : 130) * u, radius: 11 * u, fill: i ? b : a, rep: { n: 16, mode: "radial", rot: i * 11.25, r: k([0, W * 0.06, E.out], [0.75, W * (0.43 - i * 0.07)]) }, sy: k([0, 0, E.out], [0.18, 1, E.out], [0.8, 0]) });
  S.circle(26 * u, { ...P, at: 0.12, fill: a, rep: { n: 8, mode: "radial", rot: 22, r: k([0, W * 0.05, E.out], [0.85, W * 0.4]) }, s: k([0, 1, E.in], [0.85, 0]) });
}

function sun(S) {
  const { W, u, dur } = S;
  const c = main(S, "#FFC94D");
  const P = { x: W / 2, y: W / 2 };
  S.rect({ ...P, w: 20 * u, h: 74 * u, radius: 10 * u, fill: c, rep: { n: 14, mode: "radial", r: W * 0.4, rot: k([0, 0, E.lin], [dur, 360 / 14]) }, sy: swing(dur, 0.8, 1.1, dur / 3) });
  S.circle(W * 0.56, { ...P, fill: c, effects: cast(u, 6, 18, 0.18) });
}

function moon(S) {
  const { W, u, L, dur } = S;
  const c = S.color("light", L("Moon and stars", "Mond und Sterne"), "#FFE9B8");
  S.circle(W, { x: W / 2, y: W / 2, fill: c.a("40"), fill2: c.a("00"), grad: "radial", s: swing(dur, 0.9, 1, dur / 2) });
  S.path("M62 4A46 46 0 1 0 92 78A38 38 0 1 1 62 4Z", { x: W * 0.46, y: W * 0.52, w: W * 0.52, fill: c, rot: swing(dur, -6, 4, dur) });
  for (const [x, y, d, p] of [[0.78, 0.26, 70, 0], [0.86, 0.56, 42, 0.5], [0.62, 0.5, 30, 0.9]]) S.path(STAR, { x: W * x, y: W * y, w: d * u, fill: c, s: swing(dur, 0.5, 1.1, dur / 2, p) });
}

function cloud(S) {
  const { W, H, u, L, dur } = S;
  const c = S.color("color", L("Cloud", "Wolke"), "#FFFFFF");
  const rain = S.bool("rain", L("Rain", "Regen"), true);
  const p = 0.7;
  for (let i = 0; i < 7; i++)
    for (let j = 0; j < 2; j++) {
      const keys = [];
      for (let t = -((i * 0.37 + j * 0.5) % 1) * p; t < dur; t += p) keys.push([Math.max(0, t), H * 0.5 + (t < 0 ? (-t / p) * H * 0.5 : 0), E.in], [t + p - 0.001, H * 1.05, E.hold]);
      S.rect({ x: W * (0.24 + i * 0.087), y: k(...keys), w: 9 * u, h: 38 * u, radius: 5 * u, fill: "#4E9CC2", off: rain.not() });
    }
  S.path(CLOUD, { x: k([0, W * 0.49, E.sway], [dur / 2, W * 0.51, E.sway], [dur, W * 0.49]), y: H * 0.36, vw: 164, vh: 90, w: W * 0.88, fill: c, effects: cast(u) });
}

const PETAL = "M30 0C52 24 60 60 46 96C40 110 20 110 14 96C0 60 8 24 30 0Z";
function flower(S) {
  const { W, H, u, L, dur } = S;
  const petal = S.color("petal", L("Petals", "Blütenblätter"), "#F0563D");
  const mid = S.color("mid", L("Middle", "Mitte"), "#FFC94D");
  const leaf = S.color("leaf", L("Leaves", "Blätter"), "#2F8055");
  const x = W / 2;
  S.path("M52 460C30 360 74 260 50 170C40 120 48 50 50 0", { x, y: H, pin: { x: 0.5, y: 1 }, vw: 100, vh: 460, w: 100 * u, stroke: leaf, strokeW: 18 * u, trimE: k([0, 0, E.inOut], [1.4, 1]) });
  for (const [y, t, m] of [[0.86, 0.7, 1], [0.72, 1, -1]]) S.path("M0 60C30 0 110 -6 170 20C130 70 60 92 0 60Z", { x: x + 4 * u, y: H * y, pin: { x: 0, y: 0.75 }, vw: 170, vh: 80, w: 180 * u, fill: m > 0 ? leaf : leaf.mix("#ffffff", 0.14), sx: k([t, 0, E.back], [t + 0.7, m]), sy: k([t, 0, E.back], [t + 0.7, 1]), rot: swing(dur, m * -14, m * -6, 2.4) });
  const y = H - 462 * u;
  for (const [i, n, r, sz] of [[0, 9, 96, 92], [1, 7, 58, 70]]) S.path(PETAL, { x, y, vw: 60, vh: 106, w: sz * u, fill: i ? petal.mix("#ffffff", 0.3) : petal, rep: { n, mode: "radial", r: k([1.2 + i * 0.15, 0, E.back], [2.1 + i * 0.15, r * u]), rot: k([1.2, -80, E.out], [2.6, i * 20, E.sway], [dur, i * 20 + 12]) }, s: k([1.2 + i * 0.15, 0, E.back], [2 + i * 0.15, 1]), effects: cast(u, 5, 12) });
  S.circle(94 * u, { x, y, fill: mid, s: k([1.3, 0, E.back], [2, 1]) });
}

function bee(S) {
  const { W, H, u, L, dur } = S;
  const c = S.color("color", L("Bee", "Biene"), "#FFC22E");
  const g = S.group({ x: W / 2, y: swing(dur, H * 0.62, H * 0.54, dur / 4), rot: swing(dur, -7, 7, dur / 2), s: 3 * u });
  const B = { parent: g };
  S.path("M0 0L16 6L0 12Z", { ...B, vw: 16, vh: 12, w: 16, x: 38, y: 2, fill: "#2A1C14" });
  for (const m of [-1, 1]) S.circle(44, { ...B, x: m * 9 + 2, y: -30, sx: 0.55, sy: swing(dur, 0.55, 1.1, dur / 40), rot: m * 22, fill: "#ffffff", opacity: 0.9 });
  S.circle(68, { ...B, x: 0, y: 0, sy: 0.74, fill: c });
  for (const [x, h] of [[-2, 49], [16, 42]]) S.rect({ ...B, x, y: 0, w: 9, h, radius: 4, fill: "#2A1C14" });
  S.circle(6, { ...B, x: -21, y: -6, fill: "#2A1C14" });
  S.path("M0 16C2 4 8 0 14 0", { ...B, vw: 14, vh: 16, w: 13, x: -30, y: -26, sx: -1, stroke: "#2A1C14", strokeW: 3 });
}

function someone(S) {
  const { W, H, u, L, dur } = S;
  const shirt = S.color("shirt", L("Shirt", "Oberteil"), "#3F6BE0");
  const skin = S.color("skin", L("Skin", "Haut"), "#8A5238");
  const hair = S.color("hair", L("Hair", "Haare"), "#1F1A24");
  const pants = S.color("pants", L("Trousers", "Hose"), "#2B2F45");
  const g = S.group({ x: W * 0.47, y: swing(dur, H * 0.985, H * 0.98, dur / 2), s: 1.36 * u });
  const beat = dur / 5; // one wave of the hand
  person(S, { parent: g }, { skin, hair, shirt, pants, style: "bun", dur, arms: [
    { d: "M96 192C60 230 60 270 92 296", hand: [92, 298] },
    { d: "M204 192C250 226 276 180 262 112", d2: "M204 192C256 220 304 176 312 112", morph: swing(dur, 0, 1, beat), hx: swing(dur, 112, 162, beat), hy: -462 },
  ] });
}

/** A speech bubble that fits around its words. */
function bubble(S) {
  const { W, H, u, L } = S;
  const c = main(S, "#FFFFFF");
  const words = S.words("text", L("Words", "Text"), L("Good question!", "Gute Frage!"));
  const right = S.bool("right", L("Tail on the right", "Spitze rechts"), false);
  const s = life(S, 0.45);
  for (const m of [-1, 1]) S.path("M0 0H60C54 30 60 46 84 60C40 58 12 40 0 0Z", { x: W / 2 + m * 130 * u, y: H * 0.42 + 78 * u, pin: { x: 0.5, y: 0 }, sx: m, vw: 84, vh: 60, w: 90 * u, fill: c, sy: s, off: m > 0 ? right.not() : right });
  S.rect({ x: W / 2, y: H * 0.42, hug: { to: ["t"], w: 110 * u, h: 82 * u }, w: 10, h: 10, radius: 84 * u, fill: c, s });
  S.text(words, { id: "t", x: W / 2, y: H * 0.42, size: 76 * u, weight: 700, track: -0.03, color: c.on(), fitW: W - 150 * u, s, ani: [{ by: "word", y: 0.5, o: 0, dur: 0.5, step: 0.06, at: 0.18 }] });
}

/** An arrow drawn by hand. */
function arrow(S) {
  const { W, H, u, dur } = S;
  const c = main(S, "#FF3D2E");
  const o = dur - 0.6;
  const O = { x: W / 2, y: H / 2, vw: 400, vh: 240, w: W * 0.9, stroke: c, strokeW: 20 * u };
  const gone = (a) => ({ trimE: k([a, 0, E.inOut], [a + (a ? 0.3 : 0.75), 1]), trimS: k([o + (a ? 0.2 : 0), 0, E.inOut], [o + 0.5, 1]) });
  S.path("M12 40C70 -10 150 20 140 90S60 130 76 70S230 20 366 196", { ...O, ...gone(0) });
  S.path("M286 190C320 196 346 200 370 204C372 176 372 150 366 118", { ...O, ...gone(0.65) });
}

/** A ring drawn around something, twice around. */
function circleIt(S) {
  const { W, H, u, dur } = S;
  const c = main(S, "#FF3D2E");
  S.path("M330 30C220 -8 40 10 16 100S120 232 230 226S408 160 384 88S230 4 120 26S6 120 40 172S220 240 330 200", { x: W / 2, y: H / 2, vw: 400, vh: 240, w: W * 0.93, stroke: c, strokeW: 13 * u, trimE: k([0, 0, E.inOut], [1.1, 1]), trimS: k([dur - 0.6, 0, E.inOut], [dur, 1]) });
}

/** A marker line under words. */
function underline(S) {
  const { W, H, u, dur } = S;
  const c = main(S, "#FFD23F");
  S.path("M6 30C90 14 230 6 392 16C300 20 190 30 96 48C180 42 260 42 330 50", { x: W / 2, y: H / 2, vw: 400, vh: 56, w: W * 0.94, stroke: c, strokeW: 17 * u, trimE: k([0, 0, E.inOut], [0.8, 1]), trimS: k([dur - 0.5, 0, E.inOut], [dur, 1]) });
}

/** A round sticker with a short word. */
function sticker(S) {
  const { W, u, L, dur } = S;
  const c = main(S, "#FFDD33");
  const words = S.words("text", L("Words (one or two lines)", "Text (eine oder zwei Zeilen)"), L("New\nin June", "Neu\nim Juni"), { lines: true });
  const g = S.group({ x: W / 2, y: W / 2, s: life(S, 0.55), rot: k([0, -70, E.out], [0.9, -8, E.sway], [dur - 0.45, 6, E.in], [dur, 60]) });
  const P = { parent: g, x: 0, y: 0 };
  S.circle(W * 0.78, { ...P, fill: c, effects: cast(u, 12, 30, 0.3) });
  S.circle(W * 0.17, { ...P, fill: c, rep: { n: 16, mode: "radial", r: W * 0.38, rot: k([0, 0, E.lin], [dur, 45]) } });
  S.text(words, { ...P, size: W * 0.2, weight: 900, track: -0.05, lineHeight: 0.95, color: c.on(), fitW: W * 0.7, fitH: W * 0.5 });
}

/** Paper falls through the picture. */
function confetti(S) {
  const { W, H, u, L, dur } = S;
  const c = [main(S, "#FF4FA3"), second(S, "#FFD23F"), S.color("c3", L("Color 3", "Farbe 3"), "#3FA9F5"), S.color("c4", L("Color 4", "Farbe 4"), "#5CE08A")];
  for (let i = 0; i < 96; i++) {
    const x = ((i * 0.618034) % 1) * W;
    const at = i ? ((i * 0.7548777 + i * i * 0.317) % 1) * 1.4 : 1.4;
    const fall = i ? 2.2 + ((i * 0.7) % 1) * 1.2 : 3.4;
    const z = 1.2 + ((i * 0.29) % 1) * 0.8;
    S.rect({ at, dur: fall, x: k([0, x, E.sway], [fall / 3, x + 60 * u, E.sway], [(fall * 2) / 3, x - 30 * u, E.sway], [fall, x + 50 * u]), y: k([0, -60 * u, [0.35, 0.25, 0.8, 0.85]], [fall, H + 60 * u]), w: (i % 3 ? 26 : 20) * z * u, h: (i % 3 ? 15 : 20) * z * u, radius: (i % 3 ? 2 : 10) * u, fill: c[i % 4], rot: k([0, i * 40, E.lin], [fall, i * 40 + (i % 2 ? 500 : -420)]), sy: swing(fall, 1, 0.1, 0.5 + (i % 4) * 0.12) });
  }
}

/** A tick in a circle. */
function check(S) {
  const { W, u } = S;
  const c = main(S, "#22B573");
  const P = { x: W / 2, y: W / 2 };
  const s = life(S, 0.45);
  S.circle(W * 0.72, { ...P, fill: null, stroke: c, strokeW: k([0.35, 26 * u, E.out], [1, 0]), s: k([0.35, 1, E.out], [1, 1.32]) });
  S.circle(W * 0.72, { ...P, fill: c, s });
  S.path("M0 50L36 84L100 0", { ...P, vw: 100, vh: 84, w: W * 0.34, stroke: "#ffffff", strokeW: 34 * u, trimE: k([0.3, 0, E.out], [0.7, 1]), s });
}

/** A record that turns, with a place for the cover. */
function record(S) {
  const { W, u, L, dur } = S;
  const c = S.color("label", L("Label", "Etikett"), "#E5442B");
  const pic = S.media("cover", L("Cover (picture)", "Cover (Bild)"));
  const d = W * 0.92;
  const P = { x: W / 2, y: W / 2 };
  S.circle(d, { ...P, fill: "#17130F", effects: cast(u, 10, 24, 0.35) });
  for (let i = 0; i < 9; i++) S.circle(d * (0.95 - i * 0.062), { ...P, fill: null, stroke: "#ffffff", strokeW: 1.6 * u, opacity: i % 3 === 2 ? 0.2 : 0.09 });
  for (const a of [28, 208]) S.shape("arc", { ...P, w: d * 0.97, h: d * 0.97, a0: a - 11, a1: a + 11, inner: 0.42, fill: "#ffffff", opacity: 0.13, effects: [{ type: "blur", p: { radius: 14 * u } }] });
  const g = S.group({ ...P, rot: k([0, 0, E.lin], [dur, 360 * Math.round(dur / 1.8)]) });
  const T = { parent: g, x: 0, y: 0 };
  S.circle(d * 0.38, { ...T, fill: c });
  S.shape("arc", { ...T, w: d * 0.38, h: d * 0.38, a0: 0, a1: 180, inner: 0, fill: c.mix("#ffffff", 0.18) });
  S.circle(d * 0.38, { ...T, fill: null, pic });
  S.circle(d * 0.03, { ...P, fill: "#F4EFE6" });
}

/** Bars that move like sound at 120 beats a minute; it loops. */
function levels(S) {
  const { W, H, dur } = S;
  const c = main(S, "#FF5A36");
  const n = 24;
  const steps = Math.round(dur / 0.25);
  for (let i = 0; i < n; i++) {
    const at = (j) => {
      const wave = 0.5 + 0.5 * Math.sin(i * 0.9 + j * 1.05) * Math.sin(i * 0.37 - j * 0.66);
      return Math.max(0.06, (j % 4 === 0 ? 0.98 : j % 4 === 2 ? 0.66 : 0.34) * (0.3 + 0.75 * wave));
    };
    S.rect({ x: (W * (i + 0.5)) / n, y: H / 2, w: (W / n) * 0.56, h: H, fill: c, sy: k(...Array.from({ length: steps + 1 }, (_, j) => [j * 0.25, at(j % steps), E.sway])) });
  }
}

/** A pointer that comes and clicks. */
function click(S) {
  const { W, H, u, dur } = S;
  const c = main(S, "#FF2E63");
  const x = W * 0.42;
  const y = H * 0.4;
  S.circle(200 * u, { x, y, fill: null, stroke: c, strokeW: k([1, 16 * u, E.out], [1.6, 0]), s: k([1, 0.2, E.out], [1.6, 1.2]) });
  S.rect({ at: 1, x, y, w: 16 * u, h: 56 * u, radius: 8 * u, fill: c, rep: { n: 10, mode: "radial", r: k([0, 40 * u, E.out], [0.6, 150 * u]) }, sy: k([0, 1, E.lin], [0.6, 0]) });
  S.path("M0 0L0 82L22 64L38 100L56 92L40 57L68 55Z", { vw: 68, vh: 100, w: 104 * u, pin: { x: 0, y: 0 }, x: k([0, W * 1.05, E.inOut], [0.85, x, E.hold], [dur - 0.6, x, E.in], [dur, W * 1.1]), y: k([0, H * 1.05, E.inOut], [0.85, y, E.hold], [dur - 0.6, y, E.in], [dur, H * 1.1]), fill: "#16181D", stroke: "#ffffff", strokeW: 9 * u, s: k([0.88, 1, E.soft], [1, 0.8, E.back], [1.3, 1]), effects: cast(u, 6, 14) });
}

/** A map pin with a name. */
function pin(S) {
  const { W, H, u, L, dur } = S;
  const c = main(S, "#E8452C");
  const name = S.words("name", L("Place", "Ort"), L("Old harbor", "Alter Hafen"));
  const s = life(S, 0.6);
  const s2 = k([0.45, 0, E.back], [0.9, 1], [dur - 0.45, 1, E.in], [dur - 0.1, 0]);
  S.circle(90 * u, { x: W / 2, y: H * 0.9, sy: 0.35, fill: "#000000", opacity: 0.25, sx: s });
  S.path("M50 130C44 108 0 84 0 48A50 48 0 0 1 100 48C100 84 56 108 50 130ZM50 28A21 21 0 1 0 50.1 28Z", { x: W / 2, y: k([0, H * 0.4, E.in], [0.32, H * 0.9, E.out], [0.45, H * 0.82, E.in], [0.6, H * 0.9]), pin: { x: 0.5, y: 1 }, vw: 100, vh: 130, w: 170 * u, evenodd: true, fill: c, s });
  S.rect({ x: W / 2, y: H * 0.2, hug: { to: ["n"], w: 70 * u, h: 38 * u }, w: 10, h: 10, radius: 46 * u, fill: c.mix("#101318", 0.86), s: s2 });
  S.text(name, { id: "n", x: W / 2, y: H * 0.2, size: 64 * u, weight: 700, track: -0.025, color: "#ffffff", fitW: W - 90 * u, s: s2 });
}

export const parts = {
  "a-tiles": { build: pattern, dur: 5, stretch: [3.8, 0.9] },
  "a-counter": { build: counter, dur: 5, stretch: [2.8, 0.5] },
  "a-chart": { build: chart, dur: 5, stretch: [1.9, 0.7] },
  "a-ring": { build: ring, dur: 5, stretch: [1.9, 0.8] },
  "a-sea": { build: sea, dur: 6, stretch: null },
  "a-boat": { build: boat, dur: 5, stretch: null },
  "a-whale": { build: whales, dur: 6, stretch: null },
  "a-rider": { build: rider, dur: 5, stretch: null },
  "a-phone": { build: phone, dur: 6, stretch: [1.3, 0.6] },
  "a-person": { build: someone, dur: 5, stretch: null },
  "a-sun": { build: sun, dur: 6, stretch: null },
  "a-moon": { build: moon, dur: 6, stretch: null },
  "a-cloud": { build: cloud, dur: 5.6, stretch: null },
  "a-flower": { build: flower, dur: 5, stretch: [2.8, 0.1] },
  "a-bee": { build: bee, dur: 4, stretch: null },
  "a-record": { build: record, dur: 5.4, stretch: null },
  "a-bubble": { build: bubble, dur: 4, stretch: [1.2, 0.5] },
  "a-arrow": { build: arrow, dur: 4, stretch: [1.1, 0.7] },
  "a-circle": { build: circleIt, dur: 4, stretch: [1.2, 0.7] },
  "a-underline": { build: underline, dur: 4, stretch: [0.9, 0.6] },
  "a-sticker": { build: sticker, dur: 5, stretch: [1, 0.5] },
  "a-burst": { build: burst, dur: 1, stretch: null },
  "a-confetti": { build: confetti, dur: 4.8, stretch: null },
  "a-check": { build: check, dur: 3, stretch: [1.1, 0.5] },
  "a-levels": { build: levels, dur: 4, stretch: null },
  "a-click": { build: click, dur: 3, stretch: [1.7, 0.7] },
  "a-pin": { build: pin, dur: 4, stretch: [1, 0.5] },
};
