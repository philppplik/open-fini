// Scene Studio templates: cut paper (see kit.js for the words used here). Every sheet casts a soft shadow on the next.
import { k, E } from "./kit.js";
import { swing, CLOUD } from "./figures.js";

/** A closed smooth outline around (cx, cy): `n` points on a wobbling radius; the same seed gives the same outline. */
export function blob(cx, cy, rx, ry, n, wobble, seed) {
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const r = 1 + wobble * (Math.sin(a * 2 + seed) * 0.5 + Math.sin(a * 3 + seed * 2.3) * 0.32 + Math.sin(a * 5 + seed * 4.1) * 0.18);
    return [cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r];
  });
  const f = (v) => Math.round(v * 10) / 10;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((q) => pts[(i + q + n) % n]);
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d}Z`;
}
const cast = (u, y = 10, blur = 22, opacity = 0.34) => [{ type: "shadow", p: { x: 0, y: y * u, blur: blur * u, color: "#1a0f2e", opacity } }];

/** Sheets with cut-out holes open one behind the other; the title stands in the deepest one. */
function papercut(S) {
  const { W, H, cx, cy, u, L, dur } = S;
  const front = S.color("front", L("Front sheet", "Vorderes Blatt"), "#F4EDE4");
  const mid = S.color("mid", L("Middle sheets", "Mittlere Blätter"), "#F08A5D");
  const deep = S.color("deep", L("Deepest sheet", "Tiefstes Blatt"), "#3B1C5A");
  const ink = S.color("ink", L("Text", "Schrift"), "#FFF6E9");
  const title = S.words("title", L("Title", "Titel"), L("Beneath\nthe surface", "Unter der\nOberfläche"), { lines: true });
  const sub = S.words("sub", L("Line below", "Zeile darunter"), L("Stories from the deep", "Geschichten aus der Tiefe"));
  const out = dur - 1;

  S.solid(deep, { fill2: deep.mix("#000000", 0.45), grad: "radial" });
  // fish pass behind the sheets
  const FISH = "M0 30C22 4 60 0 88 22C96 14 108 8 118 8C112 22 112 38 118 52C108 52 96 46 88 38C60 60 22 56 0 30Z";
  for (const [i, y, sz, t0, dir] of [[0, -0.2, 150, 0.9, 1], [1, 0.24, 190, 1.6, -1], [2, 0.2, 100, 2.1, -1], [1, -0.24, 90, 2.6, 1], [0, -0.17, 120, 3.4, -1]])
    S.path(FISH, { at: t0, dur: dur - t0 - 0.4, vw: 118, vh: 60, w: sz * u, x: k([0, cx + dir * W * 0.42, E.lin], [dur - t0, cx - dir * W * 0.5]), y: swing(dur, cy + H * y, cy + H * y + 26 * u, 2.4, i * 0.6), sx: dir, rot: swing(dur, -4, 4, 2.4, i * 0.6), fill: mid.mix("#ffffff", 0.15 + i * 0.2), effects: cast(u, 6, 12) });

  const n = 5;
  const big = Math.hypot(W, H) * 1.32;
  for (let i = n - 1; i >= 0; i--) {
    // i = 0 is the front sheet
    const rx = W * (S.tall ? 0.39 : S.wide ? 0.29 : 0.37) + i * -14 * u + (n - 1 - i) * (S.tall ? 10 : S.wide ? 62 : 28) * u;
    const ry = H * (S.tall ? 0.23 : S.wide ? 0.27 : 0.31) + (n - 1 - i) * (S.tall ? 66 : 32) * u;
    const c = big / 2;
    const color = i === 0 ? front : i < 3 ? mid.mix("#ffffff", 0.42 - i * 0.24) : mid.mix("#3B1C5A", (i - 2) * 0.34);
    const d0 = 0.1 + i * 0.13;
    const o = out + (n - 1 - i) * 0.07;
    S.path(`M0 0H${big}V${big}H0Z${blob(c, c, rx, ry, 9, 0.2, 1.3 + i * 0.9)}`, {
      vw: big, vh: big, w: big, evenodd: true, x: cx, y: cy, fill: color,
      s: k([d0, 3.4, E.out], [d0 + 1.5, 1.04, E.sway], [out - 0.1 + i * 0.05, 1, E.in], [o + 0.75, 0.02]),
      rot: k([d0, 50 - i * 8, E.out], [d0 + 1.9, i % 2 ? 3 : -3, E.sway], [out, i % 2 ? -5 : 5]),
      opacity: k([d0, 0], [d0 + 0.05, 1]),
      effects: cast(u, 8 + i, 26),
    });
  }
  // after the sheets have closed, the front color fills the frame
  S.solid(front, { at: out + 0.72, dur: dur - out - 0.72, opacity: k([0, 0], [0.12, 1]) });
  const room = W * (S.wide ? 0.42 : 0.56);
  S.text(title, { until: out + 0.3, x: cx, y: cy - 22 * u, size: (S.wide ? 126 : 98) * u, weight: 800, track: -0.045, lineHeight: 0.96, color: ink, fitW: room, fitH: H * 0.24, ani: [{ by: "char", y: 1.25, clip: true, dur: 0.9, step: 0.03, at: 1 }, { by: "all", edge: "out", s: 0.6, o: 0, dur: 0.4 }] });
  S.text(sub, { until: out + 0.3, x: cx, y: cy + (S.tall ? 150 : 158) * u, size: 40 * u, weight: 500, color: ink.mix("#F08A5D", 0.3), fitW: room, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.8, step: 0.07, at: 1.7 }, { by: "all", edge: "out", o: 0, dur: 0.3 }] });
  S.adjustment({ effects: [{ type: "grain", p: { amount: 0.05 } }] });
}

/** From a seed to a flower: rain, roots, stem, leaves, bloom, and a visitor. */
function seed(S) {
  const { W, H, cx, u, L, dur } = S;
  const sky = S.color("sky", L("Sky", "Himmel"), "#BFE3E0");
  const soil = S.color("soil", L("Soil", "Erde"), "#5B3A2A");
  const leaf = S.color("leaf", L("Leaves", "Blätter"), "#2F7D4F");
  const petal = S.color("petal", L("Flower", "Blüte"), "#F2603C");
  const sun = S.color("sun", L("Sun", "Sonne"), "#FFC94D");
  const text = S.words("text", L("Closing words", "Schlussworte"), L("Good things\ntake time.", "Gutes\nbraucht Zeit."), { lines: true });
  const side = S.wide; // text beside the flower
  const px = side ? W * 0.66 : cx;
  const ground = H * (S.tall ? 0.72 : 0.72);
  const q = (S.tall ? 1.25 : S.wide ? 1 : 0.95) * u;

  S.solid(sky, { fill2: sky.mix("#ffffff", 0.62), ang: 90 });
  // the sun arrives after the rain
  const sx = side ? W * 0.2 : S.tall ? W * 0.8 : W * 0.17;
  const sy = H * (S.tall ? 0.11 : S.wide ? 0.19 : 0.36);
  const sunny = (d) => k([0, H * 0.75, E.inOut], [4.4, H * 0.75, E.out], [6, sy + d]);
  S.rect({ x: sx, y: sunny(0), w: 16 * u, h: 62 * u, radius: 8 * u, fill: sun, rep: { n: 14, mode: "radial", r: 156 * u, rot: k([0, 0, E.lin], [dur, 80]) }, s: k([5.2, 0, E.back], [6.2, 1]) });
  S.circle(210 * u, { x: sx, y: sunny(0), fill: sun, effects: cast(u, 6, 18, 0.2) });
  // hills of paper
  S.path("M0 90C120 10 240 40 360 70S600 0 760 60S940 90 1000 50V260H0Z", { vw: 1000, vh: 260, w: Math.max(W * 1.08, 1500 * u), h: 420 * u, x: cx, y: ground - 20 * u, fill: leaf.mix("#BFE3E0", 0.62), effects: cast(u, -4, 20, 0.18) });
  S.path("M0 60C140 110 260 0 420 40S640 110 780 40S940 20 1000 80V260H0Z", { vw: 1000, vh: 260, w: Math.max(W * 1.08, 1600 * u), h: 360 * u, x: cx, y: ground + 50 * u, fill: leaf.mix("#BFE3E0", 0.38), effects: cast(u, -4, 20, 0.2) });
  // soil in two sheets
  S.path("M0 30C160 0 320 44 500 24S840 0 1000 30V300H0Z", { vw: 1000, vh: 300, w: Math.max(W * 1.06, 1400 * u), h: H * 0.42, x: cx, y: ground + H * 0.2, fill: soil.mix("#ffffff", 0.16), effects: cast(u, -5, 22, 0.28) });
  S.path("M0 40C200 10 360 60 560 30S860 50 1000 20V300H0Z", { vw: 1000, vh: 300, w: Math.max(W * 1.06, 1400 * u), h: H * 0.36, x: cx, y: ground + H * 0.29, fill: soil, effects: cast(u, -4, 18, 0.24) });
  S.circle(20 * u, { x: cx, y: ground + H * 0.18, sy: 0.7, fill: soil.mix("#ffffff", 0.34), rep: { n: 26, mode: "line", jx: W * 0.5, jy: H * 0.09, js: 0.7, jr: 90, seed: 9 } });

  // the seed falls, hits, and settles
  const down = ground + 70 * q;
  S.path("M26 0C44 18 52 40 44 60C38 74 14 74 8 60C0 40 8 18 26 0Z", { vw: 52, vh: 72, w: 54 * q, x: k([0.3, px - 120 * q, E.soft], [1.3, px]), y: k([0.3, -60 * u, E.in], [1.3, ground - 4 * q, E.out], [1.8, down]), rot: k([0.3, -200, E.lin], [1.3, 0]), sx: k([1.28, 1, E.out], [1.36, 1.35, E.out], [1.6, 1]), fill: soil.mix("#F2C078", 0.62), effects: cast(u, 4, 8, 0.4) });
  S.path("M0 30L18 0M40 26L42 0M80 30L64 2", { at: 1.3, dur: 0.6, vw: 80, vh: 30, w: 110 * q, x: px, y: ground - 34 * q, stroke: soil, strokeW: 7 * q, trimS: k([0.1, 0, E.out], [0.55, 1]), trimE: k([0, 0, E.out], [0.35, 1]) });

  // a cloud waters it
  const cl = S.group({ x: k([1.5, side ? W * 1.2 : W * 1.35, E.out], [2.8, px, E.sway], [4.4, px - 30 * u, E.in], [5.6, side ? W * 1.25 : -W * 0.4]), y: H * (S.tall ? 0.24 : 0.17) });
  for (let i = 0; i < 9; i++) {
    const t0 = 2.7 + ((i * 0.23) % 0.36);
    const fall = ground - H * (S.tall ? 0.24 : 0.17);
    for (let j = 0; j < 5; j++) S.rect({ parent: cl, at: t0 + j * 0.36, dur: 0.55, x: (i - 4) * 34 * u, y: k([0, 60 * u, E.in], [0.55, fall]), w: 8 * u, h: 32 * u, radius: 4 * u, fill: "#4E9CC2" });
  }
  S.path(CLOUD, { parent: cl, x: 0, y: 0, vw: 164, vh: 90, w: 400 * u, fill: "#ffffff", effects: cast(u, 8, 18, 0.22) });

  // roots, stem, leaves
  const P = (d, vw, vh, w, x, y, o) => S.path(d, { vw, vh, w: w * q, x: px + x * q, y: ground + y * q, ...o });
  P("M100 0C96 40 110 70 102 130M100 30C76 50 60 60 34 62M101 50C130 66 142 84 170 88M103 90C84 104 78 120 58 128", 200, 130, 220, 0, 156, { stroke: soil.mix("#F2D6B3", 0.72), strokeW: 8 * q, trimE: k([3.4, 0, E.inOut], [6.4, 1]), trimSeq: true });
  P("M52 460C30 360 74 260 50 170C40 120 48 50 50 0", 100, 460, 100, 0, -172, { stroke: leaf, strokeW: 18 * q, trimE: k([4, 0, E.inOut], [6.6, 1]) });
  const LEAF = "M0 60C30 0 110 -6 170 20C130 70 60 92 0 60Z";
  for (const [i, x, y, t0, m, sz] of [[0, 14, -84, 5, 1, 190], [1, 4, -196, 5.5, -1, 170], [2, 2, -270, 5.9, 1, 130]])
    P(LEAF, 170, 80, sz, x, y, { pin: { x: 0, y: 0.75 }, sx: k([t0, 0, E.back], [t0 + 0.8, m]), sy: k([t0, 0, E.back], [t0 + 0.8, 1]), rot: swing(dur, m * -14, m * -6, 2.6, i * 0.5), fill: i % 2 ? leaf.mix("#ffffff", 0.14) : leaf, effects: cast(u, 6, 12, 0.26) });

  // the bloom opens in two rings and nods
  const fx = px - 2 * q;
  const fy = ground - 410 * q;
  const PETAL = "M30 0C52 24 60 60 46 96C40 110 20 110 14 96C0 60 8 24 30 0Z";
  for (const [i, n, r, sz, t0, c] of [[0, 9, 84, 80, 6.5, petal], [1, 7, 52, 62, 6.75, petal.mix("#ffffff", 0.3)]])
    S.path(PETAL, { x: fx, y: fy, vw: 60, vh: 106, w: sz * q, fill: c, rep: { n, mode: "radial", r: k([t0, 0, E.back], [t0 + 1, r * q]), rot: k([t0, -80, E.out], [t0 + 1.4, i * 20, E.sway], [dur, i * 20 + 12]) }, s: k([t0, 0, E.back], [t0 + 0.9, 1]), rot: k([t0, 40, E.out], [t0 + 1.4, 8]), effects: cast(u, 5, 12, 0.26) });
  S.circle(84 * q, { x: fx, y: fy, fill: sun, s: k([6.7, 0, E.back], [7.4, 1]), effects: cast(u, 4, 10, 0.26) });

  // a bee comes by on a looping way
  const from = 7.3;
  const bee = S.group({ at: from, dur: dur - from, mp: { d: `M${W * 1.1} ${fy - 220 * u}C${px + 380 * q} ${fy - 330 * q} ${px + 420 * q} ${fy + 40 * q} ${px + 260 * q} ${fy - 20 * q}S${px + 220 * q} ${fy - 260 * q} ${px + 90 * q} ${fy - 60 * q}`, p: k([0, 0, E.soft], [2.2, 1]) }, rot: swing(5, -8, 8, 0.7), s: 1 });
  const B = { parent: bee, at: from, dur: dur - from };
  for (const m of [-1, 1]) S.circle(44 * q, { ...B, x: m * 8 * q + 4 * q, y: -30 * q, sx: 0.55, sy: swing(5, 0.55, 1.1, 0.11), rot: m * 22, fill: "#ffffff", opacity: 0.85 });
  S.circle(64 * q, { ...B, x: 0, y: 0, sy: 0.72, fill: sun });
  for (const x of [-4, 14]) S.rect({ ...B, x: x * q, y: 0, w: 9 * q, h: (x < 0 ? 45 : 40) * q, radius: 4 * q, fill: "#2A1C14" });
  S.circle(8 * q, { ...B, x: -22 * q, y: -5 * q, fill: "#2A1C14" });

  const tx = side ? W * 0.075 : cx;
  S.text(text, { at: 7.6, x: tx, y: side ? H * 0.49 : H * (S.tall ? 0.29 : 0.12), pin: side ? { x: 0, y: 0.5 } : undefined, align: side ? "left" : "center", size: (S.tall ? 124 : side ? 124 : 96) * u, weight: 800, track: -0.045, lineHeight: 0.98, color: soil, fitW: side ? W * 0.44 : W * 0.86, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.9, step: 0.12 }] });
  S.adjustment({ effects: [{ type: "grain", p: { amount: 0.05 } }] });
}

export const paper = {
  papercut: { build: papercut, dur: 7, stretch: [4, 1.4] },
  seed: { build: seed, dur: 11.5, stretch: null },
};
