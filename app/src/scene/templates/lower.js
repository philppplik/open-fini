// Scene Studio templates: overlays without a background, made to lie over a video (see kit.js for the words used here).
// They keep to the safe area, follow the length of their text, and stay as long as their clip is.
import { k, E } from "./kit.js";

const pinL = { x: 0, y: 0.5 };
// On a phone everything is larger, and it stays clear of the zones where the apps put their own words and buttons:
// the lowest quarter and the right edge.
const big = (S) => S.u * (S.tall ? 1.32 : S.portrait ? 1.15 : 1);
const area = (S) => ({ m: (S.wide ? 110 : 70) * S.u, base: S.H - (S.tall ? S.H * 0.29 : S.wide ? 150 * S.u : 170 * S.u), room: S.wide ? S.W * 0.6 : S.W - (S.tall ? 300 : 260) * S.u });
const names = (S) => [S.words("name", S.L("Name", "Name"), S.L("Marina Seawater", "Marina Meerwasser")), S.words("role", S.L("Role", "Rolle"), S.L("Marine biologist", "Meeresbiologin"))];

/** Two slabs that open from one edge. */
function slab(S) {
  const { dur } = S;
  const u = big(S);
  const hot = S.color("accent", S.L("First slab", "Erste Fläche"), "#FF5A36");
  const dark = S.color("second", S.L("Second slab", "Zweite Fläche"), "#14161C");
  const [name, role] = names(S);
  const { m, base, room } = area(S);
  const o = dur - 0.65;
  const open = (d) => k([d, 0, E.out], [d + 0.7, 1], [o + (0.25 - d), 1, E.inOut], [o + 0.6 - d, 0]);
  const txt = (d) => [{ by: "word", y: 1.25, clip: true, dur: 0.7, step: 0.06, at: d }, { by: "all", edge: "out", y: 1.25, clip: true, dur: 0.35, at: 0.28 }];
  // the slab turns in from its lower left corner
  const g = S.group({ x: m, y: base, rot: k([0, 5, E.out], [0.8, 0]) });
  const P = { parent: g, pin: pinL };
  S.rect({ ...P, x: 0, y: 26 * u, hug: { to: ["role"], w: 64 * u, h: 38 * u }, w: 10, h: 10, sx: open(0.14), fill: dark });
  S.rect({ ...P, x: 0, y: -52 * u, hug: { to: ["name"], w: 72 * u, h: 36 * u }, w: 10, h: 10, sx: open(0), fill: hot });
  S.text(name, { ...P, id: "name", x: 34 * u, y: -52 * u, align: "left", size: 72 * u, weight: 800, track: -0.04, color: hot.on(), fitW: room, ani: txt(0.25) });
  S.text(role, { ...P, id: "role", x: 34 * u, y: 26 * u, align: "left", size: 38 * u, weight: 600, track: -0.01, color: dark.on(), fitW: room, ani: txt(0.42) });
}

/** A thin line grows, the words slide out from behind it. */
function hairline(S) {
  const { dur } = S;
  const u = big(S);
  const ink = S.color("ink", S.L("Text", "Schrift"), "#FFFFFF");
  const hot = S.color("accent", S.L("Line", "Linie"), "#FFD84D");
  const [name, role] = names(S);
  const { m, base, room } = area(S);
  const o = dur - 0.7;
  const shade = [{ type: "shadow", p: { x: 0, y: 2 * u, blur: 18 * u, color: "#000000", opacity: 0.55 } }];
  S.rect({ x: m, y: base - 14 * u, w: 7 * u, h: 148 * u, fill: hot, sy: k([0, 0, E.inOut], [0.5, 1], [o + 0.2, 1, E.inOut], [o + 0.7, 0]), rot: k([0, 90, E.inOut], [0.5, 0]) });
  const slide = (d) => [{ by: "all", x: -1.02, clip: true, dur: 0.85, at: 0.38 + d }, { by: "all", edge: "out", x: -1.02, clip: true, dur: 0.45, at: 0.2 - d }];
  S.text(name, { x: m + 34 * u, y: base - 46 * u, pin: pinL, align: "left", size: 76 * u, weight: 600, track: -0.035, color: ink, fitW: room, ani: slide(0), effects: shade });
  S.text(role, { x: m + 36 * u, y: base + 30 * u, pin: pinL, align: "left", size: 38 * u, weight: 400, color: ink, fitW: room, ani: slide(0.12), effects: shade });
}

/** A soft card with a picture that unfolds from a circle. */
function card(S) {
  const { dur, L } = S;
  const u = big(S);
  const paper = S.color("paper", L("Card", "Karte"), "#FFFFFF");
  const ink = S.color("ink", L("Text", "Schrift"), "#16181D");
  const hot = S.color("accent", L("Circle", "Kreis"), "#5B5BF0");
  const [name, role] = names(S);
  const letter = S.words("letter", L("Letter in the circle", "Buchstabe im Kreis"), "M");
  const pic = S.media("pic", L("Picture in the circle", "Bild im Kreis"));
  const { m, base, room } = area(S);
  const o = dur - 0.7;
  const d = 132 * u;
  const h = 172 * u;
  const cx = m + h / 2;
  const life = k([0, 0, E.back], [0.5, 1], [o + 0.35, 1, E.in], [o + 0.68, 0]);
  const wide = k([0.42, 0, E.out], [1.1, 1], [o, 1, E.inOut], [o + 0.4, 0]);
  const shadow = [{ type: "shadow", p: { x: 0, y: 12 * u, blur: 34 * u, color: "#0B1020", opacity: 0.32 } }];
  S.circle(h, { x: cx, y: base, fill: paper, s: life, effects: shadow });
  // it grows out of the middle of the circle; the second piece fills the notch of the round corners
  const out = { x: cx, y: base, pin: pinL, h, fill: paper, sx: wide, opacity: k([0, 0, E.hold], [0.42, 1, E.hold], [o + 0.4, 0]) };
  S.rect({ ...out, hug: { to: ["nm", "rl"], w: h / 2 + 66 * u, h: null }, w: 10, radius: h / 2 });
  S.rect({ ...out, w: h / 2 });
  S.circle(d, { x: cx, y: base, fill: hot, s: life });
  S.text(letter, { x: cx, y: base, size: 74 * u, weight: 800, color: hot.on(), s: life, fitW: d * 0.7 });
  S.circle(d, { x: cx, y: base, fill: null, pic, s: life });
  const tx = m + h + 6 * u;
  const ani = (t) => [{ by: "word", y: 0.5, o: 0, dur: 0.6, step: 0.06, at: 0.62 + t }, { by: "all", edge: "out", o: 0, dur: 0.2, at: 0.66 }];
  S.text(name, { id: "nm", x: tx, y: base - 26 * u, pin: pinL, align: "left", size: 58 * u, weight: 700, track: -0.035, color: ink, fitW: S.wide ? room * 0.86 : S.W - tx - (S.tall ? 190 : 120) * S.u, ani: ani(0) });
  S.text(role, { id: "rl", x: tx, y: base + 34 * u, pin: pinL, align: "left", size: 34 * u, weight: 500, color: ink.mix("#FFFFFF", 0.42), fitW: S.wide ? room * 0.86 : S.W - tx - (S.tall ? 190 : 120) * S.u, ani: ani(0.12) });
}

/** A news band: a label, and a line of text that runs through. */
function ticker(S) {
  const { W, H, L, dur } = S;
  const u = big(S);
  const hot = S.color("accent", L("Label", "Etikett"), "#E4002B");
  const paper = S.color("paper", L("Band", "Band"), "#FFFFFF");
  const label = S.words("label", L("Label text", "Text des Etiketts"), L("Live", "Live"));
  const text = S.words("text", L("Running text", "Laufender Text"), L("The night train to the coast runs again   •   Tickets from Monday   •   First ride on June 1", "Der Nachtzug an die Küste fährt wieder   •   Karten ab Montag   •   Erste Fahrt am 1. Juni"));
  const speed = S.number("speed", L("Distance (picture widths)", "Weg (Bildbreiten)"), 1.6, { min: 0, max: 20, step: 0.1 });
  const h = 104 * u;
  const y = H - (S.tall ? H * 0.27 : 118 * u);
  const o = dur - 0.6;
  const up = k([0, 0, E.out], [0.6, 1], [o, 1, E.in], [o + 0.5, 0]);
  S.rect({ x: W / 2, y: y + h / 2, pin: { x: 0.5, y: 1 }, w: W + 4, h, fill: paper, sy: up });
  S.rect({ x: W / 2, y: y + h / 2, w: W + 4, h: 7 * u, fill: hot, sx: k([0.1, 0, E.inOut], [0.9, 1], [o - 0.1, 1, E.inOut], [o + 0.4, 0]) });
  S.text(text, { at: 0.4, x: k([0, W * 0.42, E.lin], [dur - 0.4, speed.times(-W, W * 0.42)]), y, pin: pinL, align: "left", size: 50 * u, weight: 600, track: -0.015, color: paper.on(), opacity: k([0, 0], [0.4, 1], [o - 0.6, 1], [o - 0.3, 0]) });
  const lx = S.wide ? 110 * u : 40 * u;
  const box = { x: lx, y: y - 6 * u, pin: pinL, hug: { to: ["lab"], w: 128 * u, h: 62 * u }, w: 10, h: 10 };
  const inn = k([0.35, 0, E.out], [0.95, 1], [o - 0.25, 1, E.inOut], [o + 0.15, 0]);
  S.rect({ ...box, x: 0, y, hug: { to: ["lab"], w: 128 * u + lx, h: null }, h: h - 2, fill: paper, opacity: k([0, 0, E.hold], [0.6, 1, E.hold], [o - 0.2, 0]) });
  S.rect({ ...box, sx: inn, fill: hot });
  S.circle(20 * u, { x: lx + 42 * u, y: y - 6 * u, fill: hot.on(), opacity: k(...Array.from({ length: Math.ceil(dur / 0.5) }, (_, i) => [i * 0.5, i % 2 ? 0.25 : 1, E.sway])), s: inn });
  S.text(label, { id: "lab", x: lx + 72 * u, y: y - 6 * u, pin: pinL, align: "left", size: 48 * u, weight: 800, track: -0.02, caps: true, color: hot.on(), ani: [{ by: "char", y: 1.25, clip: true, dur: 0.5, step: 0.03, at: 0.6 }, { by: "all", edge: "out", y: 1.25, clip: true, dur: 0.3, at: 0.5 }] });
}

/** Points at something in the picture: a pulse, a line with a bend, a label. */
function callout(S) {
  const { W, H, L, dur } = S;
  const u = big(S);
  const ink = S.color("ink", L("Text", "Schrift"), "#FFFFFF");
  const box = S.color("box", L("Label", "Etikett"), "#10131A");
  const hot = S.color("accent", L("Point and line", "Punkt und Linie"), "#3DF0A2");
  const head = S.words("title", L("Title", "Titel"), L("Handmade", "Von Hand gemacht"));
  const text = S.words("text", L("Text", "Text"), L("Every edge is planed twice.", "Jede Kante wird zweimal gehobelt."));
  const px = S.number("x", L("Point X (percent)", "Punkt X (Prozent)"), S.wide ? 38 : 15, { min: 0, max: 100 });
  const py = S.number("y", L("Point Y (percent)", "Punkt Y (Prozent)"), 62, { min: 0, max: 100 });
  const o = dur - 0.7;
  const g = S.group({ x: px.times(W / 100), y: py.times(H / 100) });
  const P = { parent: g };
  for (const d of [0.1, 1.6, 3.1]) if (d + 1.3 < dur) S.circle(120 * u, { ...P, at: d, dur: 1.3, x: 0, y: 0, fill: null, stroke: hot, strokeW: k([0, 8 * u, E.out], [1.3, 0]), s: k([0, 0.25, E.out], [1.3, 1.5]) });
  const pop = k([0, 0, E.back], [0.4, 1], [o + 0.35, 1, E.in], [o + 0.65, 0]);
  S.circle(44 * u, { ...P, x: 0, y: 0, fill: box, s: pop });
  S.circle(26 * u, { ...P, x: 0, y: 0, fill: hot, s: pop });
  const lx = (S.wide ? 200 : 96) * u;
  const ly = -230 * u;
  S.path("M0 230L120 0H200", { ...P, vw: 200, vh: 230, w: lx, h: 230 * u, x: lx / 2, y: ly / 2, stroke: hot, strokeW: 6 * u, trimE: k([0.25, 0, E.inOut], [0.9, 1], [o + 0.1, 1, E.inOut], [o + 0.5, 0]) });
  S.rect({ ...P, x: lx, y: ly - 18 * u, pin: { x: 0, y: 0.18 }, hug: { to: ["t1", "t2"], w: 80 * u, h: null }, w: 10, h: 182 * u, radius: 22 * u, fill: box, sx: k([0.75, 0, E.out], [1.3, 1], [o - 0.1, 1, E.inOut], [o + 0.3, 0]) });
  const ani = (t) => [{ by: "word", y: 0.6, o: 0, dur: 0.6, step: 0.05, at: 1 + t }, { by: "all", edge: "out", o: 0, dur: 0.2, at: 0.65 }];
  S.text(head, { ...P, id: "t1", x: lx + 40 * u, y: ly + 8 * u, pin: pinL, align: "left", size: 56 * u, weight: 700, track: -0.03, color: ink, fitW: Math.min(640 * u, S.wide ? W * 0.8 - 280 * u : W * 0.8 - 176 * u), ani: ani(0) });
  S.text(text, { ...P, id: "t2", x: lx + 40 * u, y: ly + 72 * u, pin: pinL, align: "left", size: 34 * u, weight: 500, color: ink, opacity: 0.78, fitW: Math.min(640 * u, S.wide ? W * 0.8 - 280 * u : W * 0.8 - 176 * u), ani: ani(0.12) });
}

/** Spoken words as large captions: each word jumps in with the accent color and settles. */
function spoken(S) {
  const { W, H, cx, u, L, dur } = S;
  const ink = S.color("ink", L("Text", "Schrift"), "#FFFFFF");
  const edge = S.color("edge", L("Outline", "Kontur"), "#101014");
  const hot = S.color("accent", L("Spoken word", "Gesprochenes Wort"), "#FFE53B");
  const text = S.words("text", L("Lines (one per line)", "Zeilen (eine pro Zeile)"), L("I tried this\nfor thirty days\nand it changed\nmy mornings", "Ich habe das\ndreißig Tage getestet\nund mein Morgen\nist ein anderer"), { lines: true });
  const n = 4;
  const each = dur / n;
  const y = S.tall ? H * 0.6 : S.wide ? H * 0.8 : H * 0.74;
  const size = (S.wide ? 118 : S.tall ? 176 : 146) * u;
  // narrow pictures break a line instead of making it small
  const fit = S.wide ? { fitW: W * 0.88 } : { fitW: W * (S.tall ? 0.8 : 0.86), fitH: size * 2.3, lineHeight: 0.98 };
  for (let i = 0; i < n; i++) {
    const T = { at: i * each, dur: each, x: cx, y, size, weight: 900, track: -0.035, caps: true, ...fit, rot: i % 2 ? 1.5 : -1.5, s: k([0, 1, E.lin], [each, 1.04]) };
    const step = Math.min(0.24, (each - 0.45) / 4);
    const hop = (o) => [{ by: "word", y: 0.42, s: 0.72, o: 0, dur: 0.3, step, e: E.back, ...o }];
    S.text(text.line(i), { ...T, color: edge, stroke: edge, strokeW: 26 * u, ani: hop({}) });
    S.text(text.line(i), { ...T, color: ink, ani: [...hop({}), { by: "word", color: hot, dur: 0.12, step, at: 0.24, e: "hold" }].reverse() });
  }
}

/** A follow button: the pointer comes, clicks, and the button answers. */
function follow(S) {
  const { W, L, dur } = S;
  const u = S.tall ? S.u * 1.25 : S.u;
  const paper = S.color("paper", L("Card", "Karte"), "#FFFFFF");
  const hot = S.color("accent", L("Button", "Knopf"), "#FF2E63");
  const name = S.words("name", L("Name", "Name"), L("@your.name", "@dein.name"));
  const sub = S.words("sub", L("Line below", "Zeile darunter"), L("New film every Friday", "Jeden Freitag ein neuer Film"));
  const go = S.words("go", L("Button before", "Knopf vorher"), L("Follow", "Folgen"));
  const done = S.words("done", L("Button after", "Knopf nachher"), L("Following", "Gefolgt"));
  const letter = S.words("letter", L("Letter in the circle", "Buchstabe im Kreis"), L("Y", "D"));
  const pic = S.media("pic", L("Picture in the circle", "Bild im Kreis"));
  const { base } = area(S);
  // a phone gets the button below the name, over the whole width
  const two = S.tall;
  const cw = two ? 640 * u : Math.min(W - 100 * u, 960 * u);
  const ch = (two ? 356 : 196) * u;
  const ay = two ? -74 * u : 0;
  const o = dur - 0.6;
  const click = 1.75;
  const g = S.group({ x: W / 2, y: k([0, base + 420 * u, E.out], [0.8, base], [o, base, E.in], [o + 0.55, base + 420 * u]), rot: k([0, -5, E.out], [0.9, 0], [o, 0, E.in], [o + 0.5, 4]) });
  const P = { parent: g };
  S.rect({ ...P, x: 0, y: 0, w: cw, h: ch, radius: 98 * u, fill: paper, effects: [{ type: "shadow", p: { x: 0, y: 14 * u, blur: 40 * u, color: "#0B1020", opacity: 0.34 } }] });
  const ax = -cw / 2 + 98 * u;
  const d = 144 * u;
  S.circle(d + 14 * u, { ...P, x: ax, y: ay, fill: null, stroke: hot, strokeW: 6 * u, trimE: k([0.6, 0, E.inOut], [1.4, 1]), rot: -90 });
  S.circle(d - 6 * u, { ...P, x: ax, y: ay, fill: hot.mix("#FFC27A", 0.45), fill2: hot, ang: 60 });
  S.text(letter, { ...P, x: ax, y: ay, size: 76 * u, weight: 800, color: "#ffffff", fitW: d * 0.7 });
  S.circle(d - 6 * u, { ...P, x: ax, y: ay, fill: null, pic });
  const tx = ax + 104 * u;
  const bw = two ? cw - 72 * u : 268 * u;
  const bx = two ? 0 : cw / 2 - bw / 2 - 40 * u;
  const by = two ? 92 * u : 0;
  const room = two ? cw / 2 - tx - 40 * u : bx - bw / 2 - tx - 26 * u;
  S.text(name, { ...P, x: tx, y: ay - 24 * u, pin: pinL, align: "left", size: 50 * u, weight: 700, track: -0.035, color: paper.on(), fitW: room });
  S.text(sub, { ...P, x: tx, y: ay + 32 * u, pin: pinL, align: "left", size: 32 * u, weight: 500, color: paper.on(), opacity: 0.6, fitW: room });
  const press = k([click - 0.12, 1, E.soft], [click, 0.9, E.back], [click + 0.4, 1]);
  for (let i = 0; i < 2; i++) S.rect({ ...P, at: click, x: bx, y: by, w: 9 * u, h: 30 * u, radius: 5 * u, fill: i ? hot : hot.mix("#FFC27A", 0.6), rep: { n: 14, mode: "radial", rot: i * 13, r: k([0, 60 * u, E.out], [0.7, (190 + i * 34) * u]) }, sy: k([0, 1, E.out], [0.7, 0]) });
  S.rect({ ...P, until: click, x: bx, y: by, w: bw, h: 100 * u, radius: 50 * u, fill: hot, s: press });
  S.text(go, { ...P, until: click, x: bx, y: by, size: 42 * u, weight: 700, color: hot.on(), fitW: bw - 50 * u, s: press });
  const after = k([0, 0.9, E.back], [0.4, 1]);
  S.rect({ ...P, at: click, x: bx, y: by, w: bw, h: 100 * u, radius: 50 * u, fill: hot.mix("#ffffff", 0.84), s: after });
  S.path("M0 22L18 40L52 0", { ...P, at: click, x: bx - bw / 2 + 42 * u, y: by, vw: 52, vh: 40, w: 28 * u, stroke: hot, strokeW: 8 * u, trimE: k([0.1, 0, E.out], [0.45, 1]) });
  S.text(done, { ...P, at: click, x: bx + 24 * u, y: by, size: 38 * u, weight: 700, color: hot, fitW: bw - 112 * u, s: after });
  S.path("M0 0L0 82L22 64L38 100L56 92L40 57L68 55Z", { ...P, at: 0.9, until: click + 1, vw: 68, vh: 100, w: 52 * u, pin: { x: 0, y: 0 }, x: k([0, 300 * u + bx, E.inOut], [0.75, bx + 20 * u, E.hold], [1.1, bx + 20 * u, E.in], [1.8, bx + 380 * u]), y: k([0, 340 * u, E.inOut], [0.75, 6 * u, E.hold], [1.1, 6 * u, E.in], [1.8, 420 * u]), fill: "#16181D", stroke: "#ffffff", strokeW: 6 * u, s: k([0.73, 1, E.soft], [0.85, 0.82, E.back], [1.1, 1]) });
}

/** The length of the clip as a line with a runner; the chapters wait as dots. */
function progress(S) {
  const { W, H, L, dur } = S;
  const u = big(S);
  const hot = S.color("accent", L("Progress", "Fortschritt"), "#FF8A00");
  const ink = S.color("ink", L("Text and line", "Schrift und Linie"), "#FFFFFF");
  const label = S.words("chapters", L("Chapters (one per line)", "Kapitel (eins pro Zeile)"), L("Start\nBuild\nTest\nReady", "Start\nBauen\nTesten\nFertig"), { lines: true });
  const m = (S.wide ? 110 : 80) * u;
  const y = H - (S.tall ? H * 0.27 : 120 * u);
  const w = W - m * (S.tall ? 2.4 : 2);
  const n = 4;
  const a = 0.7;
  const b = dur - 0.7;
  const shade = [{ type: "shadow", p: { x: 0, y: 2 * u, blur: 14 * u, color: "#000000", opacity: 0.5 } }];
  const life = k([0, 0, E.inOut], [0.7, 1], [b + 0.05, 1, E.inOut], [dur, 0]);
  S.rect({ x: m, y, pin: pinL, w, h: 12 * u, radius: 6 * u, fill: ink, opacity: 0.4, sx: life });
  S.rect({ x: m, y, pin: pinL, w: k([a, 12 * u, E.lin], [b, w]), h: 12 * u, radius: 6 * u, fill: hot, opacity: k([0.5, 0], [0.7, 1], [b + 0.2, 1], [b + 0.5, 0]) });
  for (let i = 0; i < n; i++) {
    const x = m + (w * i) / (n - 1);
    const t = a + ((b - a) * i) / (n - 1);
    const shown = 0.25 + i * 0.1;
    S.circle(34 * u, { x, y, fill: ink, s: k([shown, 0, E.back], [shown + 0.4, 1], [b + 0.1 + i * 0.05, 1, E.in], [b + 0.4 + i * 0.05, 0]), effects: shade });
    S.circle(22 * u, { x, y, fill: hot, s: k([t, 0, E.back], [t + 0.35, 1], [Math.max(t + 0.36, b + 0.1 + i * 0.05), 1, E.in], [Math.max(t + 0.5, b + 0.4 + i * 0.05), 0]) });
    S.text(label.line(i), { x, y: y - 52 * u, pin: { x: i === 0 ? 0.2 : i === n - 1 ? 0.8 : 0.5, y: 0.5 }, size: 40 * u, weight: 700, track: -0.02, color: ink, fitW: (w / n) * 0.92, opacity: k([0, 0.55, E.hold], [Math.max(0.01, t), 1]), s: k([t, 1, E.back], [t + 0.35, 1.14]), effects: shade, ani: [{ by: "all", y: 1.25, clip: true, dur: 0.6, at: shown }, { by: "all", edge: "out", y: 1.25, clip: true, dur: 0.35 }] });
  }
}

/** Five, four, three, two, one: a wiping disc behind every number. */
function countdown(S) {
  const { W, H, cx, cy, u, L } = S;
  const paper = S.color("paper", L("Light", "Hell"), "#F3E9D2");
  const ink = S.color("ink", L("Dark", "Dunkel"), "#1C1A17");
  const hot = S.color("accent", L("Highlight", "Hervorhebung"), "#D8432B");
  const go = S.words("go", L("Last word", "Letztes Wort"), L("Go!", "Los!"));
  const R = Math.hypot(W, H) * 1.02;
  const d = Math.min(W, H) * 0.74;
  for (let i = 0; i < 5; i++) {
    const at = i;
    const [a, b] = i % 2 ? [ink, paper] : [paper, ink];
    S.solid(a, { at, dur: 1 });
    // the hand of the old film leader sweeps once per second
    S.shape("arc", { at, dur: 1, x: cx, y: cy, w: R, h: R, a0: 0, a1: k([0, 0, E.lin], [1, 360]), inner: 0, fill: b, opacity: 0.16 });
    S.rect({ at, dur: 1, x: cx, y: cy, w: W + 4, h: 3 * u, fill: b, opacity: 0.5 });
    S.rect({ at, dur: 1, x: cx, y: cy, w: 3 * u, h: H + 4, fill: b, opacity: 0.5 });
    for (const q of [1, 0.88]) S.circle(d * q, { at, dur: 1, x: cx, y: cy, fill: null, stroke: b, strokeW: 5 * u, s: k([0, 0.9, E.out], [0.3, 1]) });
    S.rect({ at, dur: 1, x: cx, y: cy, w: 6 * u, h: R / 2, pin: { x: 0.5, y: 1 }, rot: k([0, 0, E.lin], [1, 360]), fill: hot });
    S.circle(d * 0.6, { at, dur: 1, x: cx, y: cy, fill: a });
    S.text(String(5 - i), { at, dur: 1, x: k([0, cx + ((i * 7) % 5 - 2) * 4 * u, E.hold], [0.14, cx - ((i * 3) % 5 - 2) * 3 * u, E.hold], [0.3, cx]), y: cy, size: d * 0.62, weight: 900, track: -0.05, color: b, s: k([0, 1.25, E.out], [0.22, 1, E.lin], [1, 0.95]) });
  }
  const t = 5;
  S.solid(hot, { at: t });
  S.rect({ at: t, x: cx, y: cy, w: 22 * u, h: R * 0.3, fill: paper, rep: { n: 24, mode: "radial", r: k([0, R * 0.12, E.out], [0.8, R * 0.62]) }, sy: k([0, 0.2, E.out], [0.3, 1, E.out], [0.9, 0]) });
  S.text(go, { at: t, x: cx, y: cy, size: Math.min(W * 0.36, H * 0.6), weight: 900, track: -0.055, color: paper, fitW: W * 0.88, s: k([0, 0.2, E.snap], [0.3, 1, E.lin], [1.2, 1.05]) });
  S.adjustment({ effects: [{ type: "grain", p: { amount: 0.13 } }, { type: "vignette", p: { amount: 0.3, size: 0.65, softness: 0.6 } }] });
}

export const lower = {
  slab: { build: slab, dur: 5, stretch: [1.4, 1] },
  hairline: { build: hairline, dur: 5, stretch: [1.5, 1] },
  card: { build: card, dur: 5, stretch: [1.6, 1] },
  ticker: { build: ticker, dur: 10, stretch: [1.2, 0.9] },
  callout: { build: callout, dur: 5, stretch: [1.9, 1] },
  spoken: { build: spoken, dur: 6, stretch: null },
  follow: { build: follow, dur: 5, stretch: [3, 0.8] },
  progress: { build: progress, dur: 8, stretch: [0.7, 0.7] },
  countdown: { build: countdown, dur: 6.2, stretch: null },
};
