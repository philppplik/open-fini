// Scene Studio templates: line drawings that draw themselves (see kit.js for the words used here).
import { k, E } from "./kit.js";
import { swing } from "./figures.js";
import { pointAt } from "../paths.js";

// one unbroken line, 4200 × 700, ground at y = 600: hill, house, tree, car, hills, sun, bird and a heart
const ONE = "M0 600C120 600 170 560 260 520S420 470 500 540S600 600 680 600H760V420L700 430L880 290L980 370V310H1020V400L1060 430L1000 420V600H930V490H860V600H930H1120C1180 600 1220 600 1236 596C1252 560 1250 500 1246 450C1170 470 1110 420 1140 360C1090 320 1130 250 1190 262C1200 190 1300 180 1322 246C1392 236 1420 320 1372 354C1402 420 1340 466 1264 450C1260 500 1262 560 1280 596C1330 604 1400 600 1470 600C1470 560 1500 540 1540 540L1590 470H1740L1800 540C1860 546 1880 560 1880 600H1840A44 44 0 1 0 1752 600H1628A44 44 0 1 0 1540 600H1628H1752H2000C2140 600 2200 440 2330 400S2520 520 2600 480S2760 330 2860 380S3000 600 3140 600H3200C3280 600 3290 520 3300 470C3310 430 3290 400 3330 372C3270 300 3240 250 3290 210C3330 180 3370 210 3380 250C3392 210 3440 180 3480 212C3526 254 3480 320 3380 400C3360 420 3352 470 3380 520C3400 570 3440 600 3520 600H4200";

/** One line, one trip: the camera follows the pen. */
function oneline(S) {
  const { W, H, cx, u, L, dur } = S;
  const paper = S.color("paper", L("Background", "Hintergrund"), "#FBF4E6");
  const ink = S.color("ink", L("Line", "Linie"), "#1D2A44");
  const spot = S.color("accent", L("Color spots", "Farbflecken"), "#FF8A5C");
  const spot2 = S.color("second", L("Second color", "Zweite Farbe"), "#7CC6B8");
  const title = S.words("title", L("Title", "Titel"), L("The way home", "Der Weg nach Hause"));
  const sub = S.words("sub", L("Line below", "Zeile darunter"), L("A story in one line", "Eine Geschichte in einer Linie"));
  S.solid(paper);
  const z = (S.tall ? 1.3 : S.wide ? 1.34 : 1.15) * u;
  const VW = 4200;
  const ground = H * (S.tall ? 0.6 : S.wide ? 0.7 : 0.66);
  const end = 6.9; // the pen has arrived
  // where the pen is at every moment, and a camera that keeps it in the right half, a little lazily
  const steps = 26;
  const pen = Array.from({ length: steps + 1 }, (_, i) => {
    const q = i / steps;
    const p = 0.93 * (q < 0.5 ? 2 * q * q * 0.7 + q * 0.3 : 1 - ((1 - q) * (1 - q) * 2 * 0.7 + (1 - q) * 0.3));
    return { t: 0.1 + q * (end - 0.1), p, x: pointAt(ONE, p).x };
  });
  const cam = pen.map(({ t }, i) => {
    const near = pen.slice(Math.max(0, i - 1), i + 4);
    const x = near.reduce((n, q) => n + q.x, 0) / near.length;
    return [t, Math.min(W * 0.14, W * (S.wide ? 0.62 : 0.72) - x * z), E.lin];
  });
  cam.push([end + 0.9, cx - 3385 * z]);
  cam[cam.length - 2][2] = E.soft;
  const world = S.group({ x: k(...cam), y: ground - 600 * z, s: z });
  const at = (x, y, o) => ({ parent: world, x, y, ...o });
  // color spots lie loosely behind the drawing, as if printed out of register
  const pop = (t0) => k([t0, 0, E.back], [t0 + 0.7, 1]);
  S.rect(at(888, 512, { w: 236, h: 178, radius: 6, fill: spot2, opacity: 0.75, rot: -2, s: pop(2.2) }));
  S.circle(230, at(1270, 340, { fill: spot2.mix("#2F7D4F", 0.35), opacity: 0.75, s: pop(3) }));
  S.rect(at(1700, 566, { w: 330, h: 66, radius: 26, fill: spot, opacity: 0.85, rot: 1, s: pop(3.8) }));
  S.circle(260, at(2470, 260, { fill: spot, opacity: 0.8, s: pop(4.7) }));
  S.path("M50 90C10 60 0 40 0 24C0 8 12 0 25 0C38 0 47 10 50 20C53 10 62 0 75 0C88 0 100 8 100 24C100 40 90 60 50 90Z", at(3392, 300, { vw: 100, vh: 90, w: 236, fill: spot, s: k([end - 0.4, 0, E.back], [end + 0.3, 1, E.sway], [end + 0.8, 1.07, E.sway], [end + 1.3, 1, E.sway], [end + 1.8, 1.07, E.sway], [end + 2.3, 1]) }));
  // smoke and birds, drawn on their own
  for (const [i, x] of [[0, 1004], [1, 1024]]) S.path("M10 90C-6 66 26 56 12 34S26 14 14 0", at(x, 240 - i * 20, { at: 2.4 + i * 0.3, vw: 30, vh: 90, w: 30, stroke: ink, strokeW: 6, opacity: 0.6, trimS: k([0.6, 0, E.sway], [1.9, 1]), trimE: k([0, 0, E.sway], [1.3, 1]) }));
  for (const [i, x, y] of [[0, 2190, 190], [1, 2280, 240], [2, 2150, 270]]) S.path("M0 14C14 0 30 0 40 16C50 0 66 0 80 14", at(x, y, { vw: 80, vh: 16, w: 74, sy: swing(dur, 1, 0.3, 0.8, i * 0.2), stroke: ink, strokeW: 6, trimE: k([4.2 + i * 0.15, 0, E.out], [4.7 + i * 0.15, 1]) }));
  S.path(ONE, at(VW / 2, 350, { vw: VW, vh: 700, w: VW, stroke: ink, strokeW: 11, trimE: k(...pen.map(({ t, p }, i) => [t, p, i === steps ? E.out : E.lin]), [end + 1.4, 1]) }));

  const ty = S.tall ? H * 0.72 : S.wide ? H * 0.845 : H * 0.8;
  S.text(title, { at: end - 0.1, x: cx, y: ty, size: (S.tall ? 118 : 104) * u, weight: 700, track: -0.045, color: ink, fitW: W * 0.86, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.8, step: 0.03 }] });
  S.text(sub, { at: end + 0.4, x: cx, y: ty + 88 * u, size: 38 * u, weight: 500, color: ink.mix("#FBF4E6", 0.3), fitW: W * 0.86, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.7, step: 0.07 }] });
  S.adjustment({ effects: [{ type: "grain", p: { amount: 0.04 } }] });
}

/** A dotted way across a drawn city map, from pin to pin. */
function route(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const land = S.color("land", L("Land", "Land"), "#EFE9DC");
  const water = S.color("water", L("Water", "Wasser"), "#9CCFE0");
  const park = S.color("park", L("Parks", "Parks"), "#BFD8A6");
  const ink = S.color("ink", L("Text", "Schrift"), "#22303C");
  const hot = S.color("accent", L("Route", "Strecke"), "#E8452C");
  const a = S.words("from", L("From", "Von"), L("Old harbor", "Alter Hafen"));
  const b = S.words("to", L("To", "Nach"), L("Market hall", "Markthalle"));
  const km = S.number("km", L("Kilometers", "Kilometer"), 3.2, { step: 0.1 });
  const day = S.words("day", L("Line above", "Zeile darüber"), L("A walk", "Ein Spaziergang"));
  // the map is a square of 2400 units; its middle part is always in view
  const go = 1.3;
  const arrive = 4.6;
  const base = (Math.max(W, H) / 1600) * (S.wide ? 0.82 : 0.9);
  const A = S.tall ? [970, 1440] : S.wide ? [560, 1330] : [880, 1360];
  const B = S.tall ? [1360, 700] : S.wide ? [1700, 940] : [1530, 780];
  const way = S.wide ? `M${A[0]} ${A[1]}C760 1440 960 1400 980 1210S1120 930 1280 1040S1540 1200 ${B[0]} ${B[1]}` : `M${A[0]} ${A[1]}C1200 1500 1420 1360 1240 1160S960 930 1130 840S${B[0] - 90} 880 ${B[0]} ${B[1]}`;
  const map = S.group({ x: k([0, cx + 260 * u, E.out], [1.6, cx + 60 * u, E.sway], [arrive, cx + (S.wide ? -20 : 50) * u, E.sway], [dur, cx + (S.wide ? -30 : 56) * u]), y: k([0, cy + 200 * u, E.out], [1.6, cy], [dur, cy]), s: k([0, base * 1.7, E.out], [1.6, base * 1.02, E.sway], [arrive, base * 1.08, E.sway], [dur, base * 1.12]), rot: k([0, -14, E.out], [1.8, -7, E.sway], [dur, -3]) });
  const M = { parent: map, vw: 2400, vh: 2400, w: 2400, x: 0, y: 0 };
  S.solid(land);
  S.path("M0 0H2400V2400H0Z", { ...M, fill: land, s: 1.4 });
  S.path("M-300 1900C200 1700 500 1960 900 1800S1300 1300 1700 1420S2300 1200 2800 1300V1520C2300 1420 2000 1600 1720 1610S1260 1700 1040 1930S300 1980 -300 2160Z", { ...M, fill: water });
  S.path("M1500 500C1640 440 1840 480 1860 620S1700 760 1580 720S1400 560 1500 500ZM420 980C540 900 700 960 700 1080S560 1240 460 1180S320 1050 420 980ZM1980 1760C2100 1720 2200 1800 2180 1900S2020 1980 1960 1900S1890 1790 1980 1760Z", { ...M, fill: park });
  // streets: small ones, then the wide ones
  let small = "";
  for (let i = 0; i < 16; i++) small += `M${i * 160 - 100} -200L${i * 160 + 220} 2600M-200 ${i * 170 - 60}L2600 ${i * 170 - 300}`;
  S.path(small, { ...M, stroke: "#ffffff", strokeW: 9, opacity: 0.85 });
  S.path("M-200 1240C400 1100 900 1180 1300 700S1900 200 2600 260M700 -200C760 500 1100 900 1180 1400S1500 2100 1500 2600M-200 520C500 480 1300 260 1800 1000S2200 1900 2600 2000", { ...M, stroke: "#ffffff", strokeW: 34 });
  // the way: a soft white bed, then dots of the route
  const pace = k([go, 0, E.inOut], [arrive, 1]);
  S.path(way, { ...M, stroke: "#ffffff", strokeW: 46, trimE: pace });
  S.path(way, { ...M, stroke: hot, strokeW: 20, dash: 1, gap: 44, trimE: pace });
  const pin = (id, p, t0, text) => {
    const g = S.group({ parent: map, x: p[0] - 1200, y: p[1] - 1200, rot: k([0, 14, E.out], [1.8, 7, E.sway], [dur, 3]), s: k([t0, 0, E.back], [t0 + 0.6, 1]) });
    S.circle(90, { parent: g, at: t0, x: 0, y: 0, fill: null, stroke: hot, strokeW: k([0, 14, E.out], [0.9, 0]), s: k([0, 0.5, E.out], [0.9, 2.6]) });
    S.circle(56, { parent: g, x: 0, y: 0, fill: "#ffffff" });
    S.circle(32, { parent: g, x: 0, y: 0, fill: hot });
    S.rect({ parent: g, x: 0, y: -98, hug: { to: [id], w: 64, h: 40 }, w: 10, h: 10, radius: 60, fill: ink });
    S.path("M0 0H40L20 24Z", { parent: g, vw: 40, vh: 24, w: 44, x: 0, y: -44, fill: ink });
    S.text(text, { id, parent: g, x: 0, y: -98, size: 62, weight: 700, track: -0.02, color: ink.on() });
  };
  pin("ta", A, 0.7, a);
  // the traveller: a disc with an arrow that turns with the way
  S.circle(84, { parent: map, at: go, until: arrive + 0.3, mp: { d: way.replace(/(-?\d+(?:\.\d+)?)/g, (n) => String(+n - 1200)), p: k([0, 0, E.inOut], [arrive - go, 1]) }, fill: hot, stroke: "#ffffff", strokeW: 10, s: k([0, 0, E.back], [0.4, 1], [arrive - go, 1, E.in], [arrive - go + 0.25, 0]) });
  S.path("M0 0L100 50L0 100L24 50Z", { parent: map, at: go, until: arrive + 0.3, vw: 100, vh: 100, w: 44, mp: { d: way.replace(/(-?\d+(?:\.\d+)?)/g, (n) => String(+n - 1200)), p: k([0, 0, E.inOut], [arrive - go, 1]), orient: true }, fill: "#ffffff", s: k([0, 0, E.back], [0.4, 1], [arrive - go, 1, E.in], [arrive - go + 0.25, 0]) });
  pin("tb", B, arrive, b);

  // the card
  const m = 70 * u;
  const cw = (S.wide ? 560 : 620) * u;
  const ch = 300 * u;
  const card = S.group({ x: k([0.9, S.wide ? W + cw : cx, E.out], [1.7, S.wide ? W - m - cw / 2 : cx], [dur - 0.5, S.wide ? W - m - cw / 2 : cx, E.in], [dur, S.wide ? W + cw : cx]), y: S.wide ? H - m - ch / 2 : k([0.9, H + ch, E.out], [1.7, H - m - ch / 2 - (S.tall ? 90 * u : 0)], [dur - 0.5, H - m - ch / 2 - (S.tall ? 90 * u : 0), E.in], [dur, H + ch]) });
  const C = { parent: card };
  const pin0 = { x: 0, y: 0.5 };
  const left = -cw / 2 + 46 * u;
  S.rect({ ...C, x: 0, y: 0, w: cw, h: ch, radius: 34 * u, fill: "#ffffff", effects: [{ type: "shadow", p: { x: 0, y: 14 * u, blur: 40 * u, color: "#22303C", opacity: 0.24 } }] });
  S.text(day, { ...C, x: left, y: -ch / 2 + 62 * u, pin: pin0, align: "left", size: 34 * u, weight: 700, color: hot, fitW: cw - 92 * u });
  S.text("{n}", { ...C, id: "km", x: left - 4 * u, y: 8 * u, pin: pin0, align: "left", size: 136 * u, weight: 800, track: -0.055, color: ink, n: k([go, 0, E.inOut], [arrive, km]), dec: 1, grp: L("", "."), post: " km", fitW: cw - 92 * u });
  S.rect({ ...C, x: left, y: ch / 2 - 50 * u, pin: pin0, w: cw - 92 * u, h: 12 * u, radius: 6 * u, fill: ink.mix("#ffffff", 0.86) });
  S.rect({ ...C, x: left, y: ch / 2 - 50 * u, pin: pin0, w: k([go, 12 * u, E.inOut], [arrive, cw - 92 * u]), h: 12 * u, radius: 6 * u, fill: hot });
}

/** A neon sign: the tube traces its frame, the letters flicker, and it buzzes alive. */
function neon(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const wall = S.color("wall", L("Wall", "Wand"), "#1B1426");
  const tube = S.color("accent", L("Letters", "Buchstaben"), "#FF4FA0");
  const tube2 = S.color("second", L("Frame", "Rahmen"), "#38E1FF");
  const name = S.words("name", L("Name", "Name"), L("Night Shift", "Nachtschicht"));
  const claim = S.words("claim", L("Line below", "Zeile darunter"), L("open late", "bis spät geöffnet"));
  // bricks
  S.solid(wall);
  const bw = 150 * u;
  const bh = 58 * u;
  const cols = Math.ceil(W / bw) + 2;
  const rows = Math.ceil(H / (bh * 2)) + 1;
  for (const o of [0, 1]) S.rect({ x: cx + (o ? bw / 2 : 0), y: cy + (o ? bh : 0), w: bw - 7 * u, h: bh - 7 * u, radius: 3 * u, fill: wall.mix("#ffffff", o ? 0.055 : 0.075), rep: { n: Math.min(400, cols * rows), cols, mode: "grid", x: bw, y: bh * 2, js: 0.012, seed: 3 + o } });
  const on = 1.9;
  const off = dur - 0.35;
  // power: dark, stutter, on; one short dip later
  const power = (d, lo = 0) => k([0, lo, E.hold], [on + d, 1, E.hold], [on + d + 0.06, lo + 0.1, E.hold], [on + d + 0.14, 0.85, E.hold], [on + d + 0.2, lo + 0.2, E.hold], [on + d + 0.32, 1, E.hold], [on + 2.1 + d, 0.55, E.hold], [on + 2.16 + d, 1, E.hold], [off, lo, E.hold]);
  // the light on the wall
  const R = Math.min(W, H * 1.7);
  S.circle(R * 1.25, { x: cx, y: cy, sy: 0.62, fill: tube.a("66"), fill2: tube.a("00"), grad: "radial", opacity: power(0) });
  S.circle(R * 1.6, { x: cx, y: cy, sy: 0.7, fill: tube2.a("3a"), fill2: tube2.a("00"), grad: "radial", opacity: k([0.2, 0, E.soft], [1.6, 1], [off, 1, E.hold], [off + 0.01, 0]) });
  // the frame: a rounded box that draws itself, with a gap where the cable goes in
  const size = (S.wide ? 210 : S.tall ? 190 : 170) * u;
  const fw = S.wide ? W * 0.76 : W * 0.86;
  const fh = (S.wide ? 480 : 440) * u;
  const r = 90;
  const vh = (fh / fw) * 1000;
  const FR = `M560 ${vh}H${1000 - r}A${r} ${r} 0 0 0 1000 ${vh - r}V${r}A${r} ${r} 0 0 0 ${1000 - r} 0H${r}A${r} ${r} 0 0 0 0 ${r}V${vh - r}A${r} ${r} 0 0 0 ${r} ${vh}H440`;
  const trace = k([0.25, 0, E.inOut], [1.7, 1]);
  const dim = k([0, 1, E.hold], [off, 0.16]);
  const F = { x: cx, y: cy, vw: 1000, vh, w: fw, trimE: trace, opacity: dim };
  S.path(FR, { ...F, stroke: tube2, strokeW: 34 * u, effects: [{ type: "blur", p: { radius: 22 * u } }] });
  S.path(FR, { ...F, stroke: tube2, strokeW: 13 * u });
  S.path(FR, { ...F, stroke: tube2.mix("#ffffff", 0.8), strokeW: 5 * u });
  S.path("M0 0C-10 60 26 90 4 160S30 300 10 400", { x: cx - 0.06 * fw, y: cy + fh / 2, pin: { x: 0.5, y: 0 }, vw: 30, vh: 400, w: 40 * u, stroke: "#0B0710", strokeW: 9 * u });
  // the letters: unlit glass, then glow, tube and hot core
  const T = { x: cx, y: cy - 34 * u, size, weight: 500, track: -0.01, fitW: fw * 0.86 };
  S.text(name, { ...T, color: wall.mix("#ffffff", 0.16) });
  S.text(name, { ...T, color: tube, stroke: tube, strokeW: 22 * u, opacity: power(0), effects: [{ type: "blur", p: { radius: 26 * u } }] });
  S.text(name, { ...T, color: tube.mix("#ffffff", 0.82), stroke: tube, strokeW: 8 * u, opacity: power(0) });
  const C = { x: cx, y: cy + (S.wide ? 146 : 132) * u, size: 66 * u, weight: 500, track: 0.08, fitW: fw * 0.8 };
  S.text(claim, { ...C, color: wall.mix("#ffffff", 0.13) });
  S.text(claim, { ...C, color: tube2, stroke: tube2, strokeW: 10 * u, opacity: power(0.7), effects: [{ type: "blur", p: { radius: 14 * u } }] });
  S.text(claim, { ...C, color: tube2.mix("#ffffff", 0.75), stroke: tube2, strokeW: 3 * u, opacity: power(0.7) });
  S.adjustment({ effects: [{ type: "vignette", p: { amount: 0.45, size: 0.6, softness: 0.7 } }, { type: "grain", p: { amount: 0.07 } }] });
}

export const line = {
  oneline: { build: oneline, dur: 10, stretch: null },
  route: { build: route, dur: 7, stretch: [5.4, 0.6] },
  neon: { build: neon, dur: 6, stretch: [4.4, 0.5] },
};
