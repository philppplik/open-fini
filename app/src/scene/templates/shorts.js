// Scene Studio templates: complete short 2D animations, drawn from paths (see kit.js for the words used here).
import { k, E, wavePath } from "./kit.js";
import { swing, paperBoat, whale, FLUKE, CLOUD } from "./figures.js";

/** A paper boat at night: waves, moon, a shooting star, and a whale that lifts it for a moment. */
function nightboat(S) {
  const { W, H, cx, u, L, dur } = S;
  const sky = S.color("sky", L("Night sky", "Nachthimmel"), "#141B45");
  const sea = S.color("sea", L("Sea", "Meer"), "#1E5C8C");
  const light = S.color("light", L("Moon and lantern", "Mond und Laterne"), "#FFD98A");
  const text = S.words("text", L("Closing words", "Schlussworte"), L("Sleep well.", "Schlaf gut."));
  const horizon = H * (S.tall ? 0.6 : 0.58);

  S.solid(sky, { fill2: sky.mix("#7A5BA8", 0.62), ang: 90 });
  // stars: three layers of scattered points that twinkle on their own time
  for (const [i, n, size] of [[0, 46, 4], [1, 30, 6], [2, 12, 9]])
    S.circle(size * u, { x: cx, y: horizon * 0.42, fill: "#ffffff", opacity: swing(dur, 0.25, 0.95, 1.7 + i * 0.8, i), rep: { n, mode: "line", jx: W * 0.52, jy: horizon * 0.44, jt: 3, js: 0.5, seed: 11 + i * 7 } });

  // the moon rises with a wide halo
  const mx = W * (S.tall ? 0.7 : 0.74);
  const my = H * (S.tall ? 0.2 : 0.25);
  const md = (S.tall ? 250 : 210) * u;
  const rise = k([0, my + 190 * u, E.out], [3.2, my]);
  S.circle(md * 3.6, { x: mx, y: rise, fill: light.a("55"), fill2: light.a("00"), grad: "radial", s: swing(dur, 0.94, 1.06, 5) });
  S.circle(md, { x: mx, y: rise, fill: light.mix("#ffffff", 0.35), fill2: light, ang: 120 });
  for (const [dx, dy, d] of [[-0.2, -0.12, 0.2], [0.16, 0.18, 0.28], [0.2, -0.24, 0.12]]) S.circle(md * d, { x: mx + dx * md, y: k([0, my + 190 * u + dy * md, E.out], [3.2, my + dy * md]), fill: light.mix("#a86f3a", 0.22), opacity: 0.6 });
  // a shooting star
  S.path("M0 0L100 40", { at: 1.7, dur: 1, x: W * 0.3, y: H * 0.13, vw: 100, vh: 40, w: 420 * u, stroke: "#ffffff", strokeW: 5 * u, trimS: k([0.12, 0, E.out], [0.8, 1]), trimE: k([0, 0, E.out], [0.55, 1]) });

  // clouds, cut like paper
  for (const [x, y, w, o, v] of [[0.07, 0.17, 360, 0.18, 60], [0.6, 0.47, 280, 0.12, 130], [0.93, 0.43, 440, 0.16, 110]])
    S.path(CLOUD, { vw: 164, vh: 90, w: w * u, x: k([0, W * x - v * u, E.lin], [dur, W * x + v * u]), y: H * y * (S.tall ? 0.92 : 1), fill: "#ffffff", opacity: o });

  // far hills
  S.path("M0 70C60 20 90 40 140 60S230 10 290 44S400 80 460 40S560 30 600 60V120H0Z", { vw: 600, vh: 120, w: Math.max(W * 1.06, 1500 * u), x: cx, y: horizon - 34 * u, fill: sky.mix("#3a3f86", 0.55) });

  // the sea, back to front; each layer runs at its own pace
  const wave = (depth, amp, len, speed, mix, white, bob) => {
    const n = Math.ceil(W / (len * u)) + 3;
    const p = wavePath(len * u, n, amp * u, H - depth + 160 * u);
    const x = p.vw / 2 - len * u * 1.5;
    S.path(p.d, { vw: p.vw, vh: p.vh, w: p.vw, h: p.vh, pin: { x: 0.5, y: 0 }, x: k([0, x, E.lin], [dur, x + len * u * Math.round(speed)]), y: swing(dur, depth - bob * u, depth + bob * u, 3.2 + speed * 0.3), fill: white ? sea.mix("#ffffff", mix) : sea.mix("#08102e", mix) });
  };
  wave(horizon - 12 * u, 9, 260, 1, 0.3, true, 3);
  wave(horizon + 34 * u, 14, 340, -1, 0.14, true, 5);
  // light of the moon on the water
  for (let i = 0; i < 7; i++) S.rect({ x: mx + Math.sin(i * 2.4) * 34 * u, y: horizon + (24 + i * 26) * u, w: swing(dur, (190 - i * 12) * u, (90 + i * 6) * u, 1.6 + (i % 3) * 0.5, i * 0.3), h: 7 * u, radius: 4 * u, fill: light, opacity: k([0, 0], [2.6, 0.55 - i * 0.05]) });

  const bx = S.tall ? cx : W * 0.42;
  const by = horizon + 92 * u;
  const lift = 4.9; // the whale comes up
  // the whale: back, fin and eye; it rises under the boat, blows, and dives
  const deep = by + 330 * u;
  const up = by + 6 * u;
  const G = { at: lift, dur: 6 };
  const body = S.group({ ...G, x: k([0, bx - 110 * u, E.lin], [6, bx + 90 * u]), y: k([0, deep, E.inOut], [1.3, up, E.sway], [2.7, up + 16 * u, E.sway], [3.9, up - 4 * u, E.inOut], [5.5, deep + 120 * u]), rot: k([0, -9, E.inOut], [1.5, 1, E.sway], [2.8, -3, E.sway], [3.9, 0, E.inOut], [5.4, 17]), s: 1.12 });
  whale(S, { ...G, parent: body }, { u, color: sea.mix("#1a1f55", 0.56), blow: 1.5 });
  // its tail comes up once more and waves goodbye
  S.path(FLUKE, { at: lift + 4.7, dur: 2.7, vw: 100, vh: 120, w: 210 * u, pin: { x: 0.5, y: 1 }, x: bx - 330 * u, y: k([0, by + 330 * u, E.out], [0.8, by + 96 * u, E.sway], [1.6, by + 104 * u, E.in], [2.6, by + 380 * u]), rot: k([0.3, -10, E.sway], [0.9, 9, E.sway], [1.4, -7, E.sway], [2, 6]), fill: sea.mix("#1a1f55", 0.5) });

  // the boat rides the swell; the whale lifts it
  const boat = S.group({
    x: k([0, bx - W * 0.42, E.soft], [4.2, bx, E.lin], [dur, bx + 40 * u]),
    y: k([0, by, E.sway], [0.8, by - 12 * u, E.sway], [1.6, by + 4 * u, E.sway], [2.4, by - 12 * u, E.sway], [3.2, by + 4 * u, E.sway], [4.2, by - 10 * u, E.sway], [lift + 0.6, by + 8 * u, E.inOut], [lift + 1.32, by - 112 * u, E.sway], [lift + 2.7, by - 96 * u, E.sway], [lift + 3.9, by - 116 * u, E.inOut], [lift + 4.9, by + 14 * u, E.sway], [lift + 5.8, by - 12 * u, E.sway], [lift + 6.8, by + 4 * u, E.sway], [dur, by - 8 * u]),
    rot: k([0, -5, E.sway], [0.8, 5, E.sway], [1.6, -5, E.sway], [2.4, 5, E.sway], [3.2, -4, E.sway], [4.2, 4, E.sway], [lift + 0.7, -3, E.inOut], [lift + 1.4, 7, E.sway], [lift + 2.6, -4, E.sway], [lift + 3.8, 4, E.inOut], [lift + 4.6, -9, E.sway], [lift + 5.6, 5, E.sway], [lift + 6.6, -4, E.sway], [dur, 3]),
  });
  paperBoat(S, { parent: boat }, { u, shade: sky, light, dur });

  wave(horizon + 118 * u, 20, 460, 1, 0.12, false, 8);
  wave(horizon + 210 * u, 24, 560, -1, 0.34, false, 10);
  if (S.portrait) wave(horizon + 360 * u, 28, 640, 1, 0.52, false, 12);

  // glints on the dark water
  S.rect({ x: cx, y: horizon + (H - horizon) * 0.72, w: 60 * u, h: 5 * u, radius: 3 * u, fill: "#ffffff", opacity: swing(dur, 0.02, 0.2, 2.6), rep: { n: 16, mode: "line", jx: W * 0.5, jy: (H - horizon) * 0.2, jt: 4, js: 0.6, seed: 5 } });

  S.text(text, { at: dur - 3.1, dur: 3.1, x: S.tall ? cx : W * 0.43, y: S.tall ? H * 0.4 : H * 0.29, size: (S.tall ? 130 : 120) * u, weight: 600, track: -0.03, color: "#ffffff", fitW: W * 0.84, ani: [{ by: "char", o: 0, y: 0.18, blur: 0.12, dur: 1.2, step: 0.05 }] });
  S.solid(sky.mix("#000000", 0.55), { opacity: k([0, 1, E.soft], [0.9, 0], [dur - 0.7, 0, E.in], [dur, 1]) });
}

/** Rain on the window, a cat on the sill, a short visit. */
function cat(S) {
  const { W, H, cx, u, L, dur } = S;
  const wall = S.color("wall", L("Wall", "Wand"), "#C8553D");
  const frame = S.color("frame", L("Window frame", "Fensterrahmen"), "#F6E7CB");
  const sky = S.color("sky", L("Sky", "Himmel"), "#3E5C76");
  const fur = S.color("fur", L("Cat", "Katze"), "#22202B");
  const bird = S.color("bird", L("Bird", "Vogel"), "#FFC857");
  const text = S.words("text", L("Closing words", "Schlussworte"), L("Stay in today.", "Bleib heute drin."));
  const sill = H * (S.tall ? 0.63 : 0.76);
  const ww = Math.min(W * 0.8, 1180 * u);
  const wh = S.tall ? H * 0.44 : H * 0.62;
  const top = sill - wh;
  const wy = sill - wh / 2;
  S.solid(sky, { fill2: sky.mix("#F2C6A0", 0.55), ang: 90 });
  // the town in the rain: three rows of roofs
  const ROOFS = "M0 60L30 30L60 60V44H76V60L110 20L150 60V38H190V60L224 26L258 60H300L340 34V22H352V44L378 60V48H420V60L450 28L480 60V200H0Z";
  for (const [i, y, z] of [[0, 0.46, 0.75], [1, 0.62, 1], [2, 0.82, 1.4]]) S.path(ROOFS, { x: cx + (i - 1) * 90 * u, y: top + wh * y, pin: { x: 0.5, y: 0 }, vw: 480, vh: 200, w: Math.max(ww * 1.1, 1180 * u) * z, fill: sky.mix("#141826", 0.28 + i * 0.2) });
  for (let i = 0; i < 9; i++) S.rect({ x: cx + ((i * 0.37) % 1 - 0.5) * ww * 0.86, y: top + wh * (0.72 + ((i * 0.23) % 0.2)), w: 20 * u, h: 28 * u, fill: "#FFD98A", opacity: k([0, i % 3 ? 0 : 0.9, E.hold], [1.2 + i * 0.7, 0.9]) });
  // rain falls in slanted strokes, then stops
  const wet = k([0, 0.55], [6.6, 0.55, E.inOut], [8, 0]);
  for (const i of [0, 1, 2]) {
    const fall = [];
    const T = 0.62 + i * 0.13;
    for (let t = 0; t < 8; t += T) fall.push([t, top - wh * 0.6, E.lin], [t + T - 0.001, top + wh * 0.6, E.hold]);
    S.rect({ x: cx, y: k(...fall), w: 3 * u, h: (54 + i * 16) * u, rot: 8, fill: "#ffffff", opacity: wet, rep: { n: 34, jx: ww * 0.6, jy: wh * 0.62, seed: 3 + i * 5 } });
  }
  // drops that run down the glass
  for (let i = 0; i < 7; i++) {
    const x = cx + ((i * 0.618) % 1 - 0.5) * ww * 0.88;
    const t = 0.4 + i * 0.85;
    S.path("M10 0C16 14 20 20 20 28A10 10 0 0 1 0 28C0 20 4 14 10 0Z", { at: t, until: 8.4, vw: 20, vh: 38, w: 15 * u, x, y: k([0, top + wh * 0.1, E.in], [1.1, top + wh * 0.32, E.soft], [1.7, top + wh * 0.34, E.in], [3, top + wh * 1.05]), fill: "#ffffff", opacity: 0.6 });
  }
  // the bird arrives, looks, sings, leaves
  const bx = cx + ww * 0.22;
  const by = sill - 62 * u;
  const B = S.group({ at: 2.6, until: 7.4, x: k([0, cx + ww * 0.7, E.out], [0.9, bx, E.hold], [3.7, bx, E.in], [4.6, cx - ww * 0.1]), y: k([0, top - 80 * u, E.out], [0.9, by, E.hold], [1.6, by, E.out], [1.75, by - 26 * u, E.in], [1.9, by, E.hold], [2.4, by, E.out], [2.55, by - 26 * u, E.in], [2.7, by, E.hold], [3.7, by, E.in], [4.6, top - 200 * u]), rot: k([0, -14, E.out], [0.9, 0, E.hold], [3.7, 0, E.out], [3.9, 14]), s: 1.25 * u });
  const Q = { parent: B, at: 2.6, until: 7.4 };
  S.path("M0 14L62 0L56 28Z", { ...Q, vw: 62, vh: 28, w: 62, x: 66, y: 4, fill: bird.mix("#8A4B00", 0.35) });
  S.path("M0 40C0 10 26 0 52 0C92 0 108 26 104 54C98 84 66 92 44 88C16 82 0 66 0 40Z", { ...Q, vw: 108, vh: 90, w: 96, x: 0, y: 0, fill: bird });
  S.path("M0 0C34 -8 56 14 52 40C26 44 4 30 0 0Z", { ...Q, vw: 54, vh: 42, w: 52, x: 14, y: 6, fill: bird.mix("#8A4B00", 0.3), rot: k(...Array.from({ length: 12 }, (_, i) => [i * 0.08, i % 2 ? -50 : 10, E.sway]), [1, 0, E.hold], ...Array.from({ length: 12 }, (_, i) => [3.7 + i * 0.08, i % 2 ? -50 : 10, E.sway])) });
  S.circle(9, { ...Q, x: -28, y: -14, fill: "#22202B" });
  S.path("M0 8L22 0V16Z", { ...Q, vw: 22, vh: 16, w: 20, x: -54, y: -6, fill: "#E4572E", sy: k([1.7, 1, E.hold], [1.8, 1.7, E.hold], [1.95, 1, E.hold], [2.5, 1.7, E.hold], [2.65, 1]) });
  for (const [t, dx] of [[4.35, 0], [5.1, 52]]) S.path("M0 40V6L26 0V32M0 40A10 8 0 1 1 0 39M26 32A10 8 0 1 1 26 31", { at: t, dur: 1.4, x: k([0, bx - 90 * u + dx * u], [1.4, bx - 150 * u + dx * u]), y: k([0, by - 60 * u, E.soft], [1.4, by - 190 * u]), vw: 40, vh: 48, w: 44 * u, stroke: "#ffffff", strokeW: 5 * u, rot: k([0, -10, E.sway], [0.7, 12, E.sway], [1.4, -8]), opacity: k([0, 0], [0.2, 1], [0.9, 1], [1.4, 0]) });
  // sun after the rain
  S.circle(ww * 1.2, { x: cx - ww * 0.36, y: top + wh * 0.1, fill: "#FFD98A", fill2: "#FFD98A00", grad: "radial", opacity: k([6.8, 0, E.sway], [9, 0.85]) });
  // the wall with a hole for the window, frame and sill
  const x0 = cx - ww / 2;
  S.path(`M-20 -20H${W + 20}V${H + 20}H-20ZM${x0} ${top}V${sill}H${x0 + ww}V${top}Z`, { x: 0, y: 0, pin: { x: 0, y: 0 }, vw: W, vh: H, w: W, evenodd: true, fill: wall });
  S.path(`M-20 -20H${W + 20}V${H + 20}H-20ZM${x0} ${top}V${sill}H${x0 + ww}V${top}Z`, { x: 0, y: 0, pin: { x: 0, y: 0 }, vw: W, vh: H, w: W, evenodd: true, fill: "#FFD98A", opacity: k([6.8, 0, E.sway], [9, 0.16]) });
  const bar = 26 * u;
  S.rect({ x: cx, y: wy, w: ww + bar, h: wh + bar, fill: null, stroke: frame, strokeW: bar, effects: [{ type: "shadow", p: { x: 0, y: 8 * u, blur: 20 * u, color: "#3A0F08", opacity: 0.35 } }] });
  S.rect({ x: cx, y: wy, w: bar * 0.8, h: wh, fill: frame });
  S.rect({ x: cx, y: sill + 26 * u, w: ww + 150 * u, h: 52 * u, radius: 8 * u, fill: frame.mix("#ffffff", 0.35), effects: [{ type: "shadow", p: { x: 0, y: 18 * u, blur: 26 * u, color: "#3A0F08", opacity: 0.35 } }] });
  // a plant on the other side
  const px = cx + ww * 0.4;
  const leaf = "M50 200C-16 140 0 44 50 0C100 44 116 140 50 200Z";
  for (const [r, z, d] of [[-38, 0.85, 0], [36, 0.9, 0.4], [-12, 1.15, 0.8], [14, 1, 1.2]]) S.path(leaf, { x: px, y: sill - 96 * u, pin: { x: 0.5, y: 1 }, vw: 100, vh: 200, w: 74 * z * u, fill: z > 1 ? "#4C8B5B" : "#35704A", rot: swing(dur, r - 2, r + 2, 2.6, d) });
  S.path("M0 0H140L118 120H22Z", { x: px, y: sill, pin: { x: 0.5, y: 1 }, vw: 140, vh: 120, w: 130 * u, fill: wall.mix("#ffffff", 0.35) });
  // the cat from behind: body, tail over the sill, head that follows the bird
  const C = S.group({ x: cx - ww * (S.wide || S.tall ? 0.2 : 0.29), y: sill + 4 * u, s: (S.tall ? 1.15 : 1.12) * u });
  const K = { parent: C };
  S.path("M0 0C6 80 -60 120 -26 180S70 200 60 150", { ...K, vw: 100, vh: 200, w: 100, x: 118, y: -26, pin: { x: 0.5, y: 0 }, stroke: fur, strokeW: 34, d2: "M0 0C6 80 60 110 30 180S-60 210 -66 160", morph: k([0, 0, E.sway], [1.6, 1, E.sway], [3, 0.1, E.sway], [3.5, 0.8, E.sway], [4, 0.1, E.sway], [4.6, 0.9, E.sway], [5.2, 0.1, E.sway], [7, 1, E.sway], [9, 0, E.sway], [dur, 0.7]) });
  S.path("M150 0C226 0 262 110 280 220C300 330 268 372 150 372S0 330 20 220C38 110 74 0 150 0Z", { ...K, vw: 300, vh: 372, w: 290, x: 0, y: 0, pin: { x: 0.5, y: 1 }, fill: fur, sx: swing(dur, 1, 1.025, 1.7) });
  const h = S.group({ ...K, x: k([3, 0, E.inOut], [3.4, 16, E.hold], [6.3, 16, E.inOut], [6.9, -14, E.sway], [9, 0]), y: -386, rot: k([0, 0], [3, 0, E.inOut], [3.4, 11, E.hold], [6.3, 11, E.inOut], [6.9, -12, E.inOut], [8.4, -4, E.sway], [dur, -7]) });
  const E1 = { parent: h };
  S.path("M0 80L14 0L66 44Z", { ...E1, vw: 66, vh: 80, w: 72, x: -62, y: -62, fill: fur, rot: k([2.9, 0, E.soft], [3, -16, E.back], [3.3, 0, E.hold], [4.2, 0, E.soft], [4.3, -14, E.back], [4.6, 0]) });
  S.path("M66 80L52 0L0 44Z", { ...E1, vw: 66, vh: 80, w: 72, x: 62, y: -62, fill: fur, rot: k([2.9, 0, E.soft], [3.05, 16, E.back], [3.35, 0, E.hold], [5, 0, E.soft], [5.1, 14, E.back], [5.4, 0]) });
  S.rect({ ...E1, x: 0, y: 0, w: 206, h: 168, radius: 84, fill: fur });
  // whiskers and the collar catch the light
  for (const s of [-1, 1]) S.path("M0 0L46 -10M0 12L48 14", { ...E1, vw: 48, vh: 24, w: 48, x: s * 118, y: 24, sx: s, stroke: fur, strokeW: 4 });
  S.path("M0 0C40 26 100 26 140 0", { ...K, vw: 140, vh: 22, w: 150, x: 0, y: -312, stroke: bird, strokeW: 15 });
  // the words keep clear of the tail: below it in tall pictures, beside it in the others
  const beside = S.tall ? {} : { pin: { x: 0, y: 0.5 }, align: "left" };
  const tx = S.tall ? cx : S.wide ? cx + 10 * u : cx - 20 * u;
  S.text(text, { at: 8.4, x: tx, y: S.tall ? H * 0.82 : S.portrait ? H * 0.89 : H * 0.915, ...beside, size: (S.tall ? 118 : 84) * u, weight: 700, track: -0.04, color: frame, fitW: S.tall ? W * 0.86 : Math.min(W - tx - 60 * u, 800 * u), ani: [{ by: "word", y: 1.25, clip: true, dur: 0.9, step: 0.1 }] });
  S.adjustment({ effects: [{ type: "grain", p: { amount: 0.05 } }] });
}

/** A small train rides from the afternoon into the night. */
function train(S) {
  const { W, H, cx, u, L, dur } = S;
  const sky = S.color("sky", L("Sky", "Himmel"), "#FFC9A3");
  const night = S.color("night", L("Night", "Nacht"), "#16204A");
  const land = S.color("land", L("Land", "Land"), "#5E8C61");
  const coat = S.color("train", L("Train", "Zug"), "#D7383B");
  const text = S.words("text", L("Closing words", "Schlussworte"), L("Next stop: home", "Nächster Halt: Zuhause"));
  const base = H * (S.tall ? 0.72 : 0.78);
  const dusk = k([0, 0], [2.4, 0, E.sway], [6.4, 1]);
  S.solid(sky, { fill2: sky.mix("#FFF3DC", 0.6), ang: 90 });
  S.circle(230 * u, { x: k([0, W * 0.62, E.lin], [6, W * 0.76]), y: k([0, H * 0.3, E.in], [6, base]), fill: "#FFF3DC" });
  S.solid(night, { opacity: dusk, fill2: night.mix("#B0567A", 0.55), ang: 90 });
  S.circle(5 * u, { x: cx, y: H * 0.26, fill: "#ffffff", opacity: k([4.4, 0, E.sway], [7, 0.9]), rep: { n: 70, jx: W * 0.52, jy: H * 0.26, js: 0.6, seed: 9 } });
  S.path("M62 4A46 46 0 1 0 92 78A38 38 0 1 1 62 4Z", { x: W * 0.17, y: k([4.6, H * 0.45, E.out], [8, H * 0.14]), vw: 100, vh: 100, w: 120 * u, fill: "#FFE9B8", opacity: k([4.6, 0], [5.6, 1]) });
  // layers of land, each with its own speed; the night lies over them
  const strip = (make, len, y, speed, color, dark) => {
    let d = "";
    const n = Math.ceil((speed * dur + W / u) / len) + 1; // long enough for the whole ride
    for (let i = 0; i < n; i++) d += make(i, i * len);
    const o = { vw: len * n, vh: 400, w: len * n * u, h: 400 * u, pin: { x: 0, y: 0 }, x: k([0, -60 * u, E.lin], [dur, -60 * u - speed * dur * u]), y };
    S.path(d, { ...o, fill: color });
    S.path(d, { ...o, fill: night, opacity: k([0, 0], [2.4, 0, E.sway], [6.4, dark]) });
  };
  const mountain = (i, x) => `M${x - 60} 400L${x + 150 + (i % 3) * 40} ${60 + (i % 2) * 90}L${x + 250 + (i % 3) * 30} ${150 + (i % 2) * 60}L${x + 340} ${100 + (i % 3) * 40}L${x + 640} 400Z`;
  const hill = (a, b) => (i, x) => `M${x - 2} 400V${a}C${x + 160} ${a - b} ${x + 340} ${a + b} ${x + 502} ${a}V400Z`;
  const trees = (i, x) => [0, 1, 2, 3].map((j) => { const q = x + 30 + j * 118 + ((i * 37 + j * 53) % 60); const h = 120 + ((i * 29 + j * 41) % 70); return `M${q} 200L${q + 34} ${200 - h}L${q + 68} 200ZM${q + 28} 196H${q + 40}V240H${q + 28}Z`; }).join("");
  strip(mountain, 500, base - 420 * u, 40, sky.mix(night, 0.35), 0.72);
  strip(hill(170, 80), 500, base - 330 * u, 90, land.mix("#ffffff", 0.35), 0.78);
  strip(hill(150, 50), 500, base - 215 * u, 170, land.mix("#ffffff", 0.12), 0.8);
  strip(trees, 500, base - 236 * u, 260, land.mix("#0B2E22", 0.35), 0.72);
  strip(hill(60, 10), 500, base - 60 * u, 420, land, 0.74);
  S.rect({ x: cx, y: base + 300 * u, pin: { x: 0.5, y: 0 }, w: W + 4, h: H, fill: land });
  S.rect({ x: cx, y: base + 300 * u, pin: { x: 0.5, y: 0 }, w: W + 4, h: H, fill: night, opacity: k([0, 0], [2.4, 0, E.sway], [6.4, 0.74]) });
  // a bridge under the rails
  const span = 420;
  let arches = "";
  for (let i = 0; i < 22; i++) arches += `M${i * span} 0H${(i + 1) * span}V600H${(i + 1) * span - 50}V190A160 130 0 0 0 ${i * span + 50} 190V600H${i * span}Z`;
  const by = base + 20 * u;
  for (const [f, o] of [["#B98B6A", 1], [night, k([0, 0], [2.4, 0, E.sway], [6.4, 0.66])]]) S.path(arches, { vw: span * 22, vh: 600, w: span * 22 * u, h: 600 * u, pin: { x: 0, y: 0 }, x: k([0, 0, E.lin], [dur, -span * u * 16]), y: by, fill: f, opacity: o });
  S.rect({ x: cx, y: by, w: W + 4, h: 16 * u, fill: "#3B2A2A" });
  // the train comes in, keeps its place with a little shake
  const len = S.tall ? 2 : 3;
  const cw = 430;
  const z = (S.tall ? 0.92 : 1.05) * u;
  const mid = S.tall ? cx + 110 * u : cx + 260 * u;
  const T = S.group({ x: k([0, -W * 0.9, E.out], [2.2, mid, E.sway], [6, mid + 50 * u, E.sway], [dur, mid - 10 * u]), y: swing(dur, by - 8 * u, by - 12 * u, 0.34), s: z });
  const P = { parent: T };
  // light of the lamp in the night
  S.path("M0 60L900 0V190Z", { ...P, vw: 900, vh: 190, w: 900, x: 232, y: -64, pin: { x: 0, y: 0.4 }, fill: "#FFE9A8", fill2: "#FFE9A800", ang: 0, opacity: k([4, 0, E.sway], [6, 0.55]) });
  for (let c = 0; c <= len; c++) {
    const x = -c * (cw + 26);
    if (c) S.rect({ ...P, x: x + cw / 2 + 13, y: -60, w: 40, h: 16, fill: "#22202B" });
    if (!c) S.path("M0 0H290C370 0 420 70 430 190V206H0Z", { ...P, vw: 430, vh: 206, w: cw, x, y: -44, pin: { x: 0.5, y: 1 }, fill: coat });
    else S.rect({ ...P, x, y: -44, pin: { x: 0.5, y: 1 }, w: cw, h: 206, radius: 26, fill: coat });
    S.rect({ ...P, x: x - (c ? 0 : 6), y: -86, w: cw - (c ? 0 : 8), h: 16, fill: "#FFE9D2" });
    const n = c ? 4 : 2;
    const wx = c ? x - cw / 2 + 66 : x - cw / 2 + 60;
    const lit = k([0, 0], [3.4 + c * 0.35, 0, E.hold], [3.5 + c * 0.35, 1, E.hold], [3.58 + c * 0.35, 0.2, E.hold], [3.66 + c * 0.35, 1]);
    S.rect({ ...P, x: wx, y: -176, w: 76, h: 78, radius: 14, fill: "#2E3550", rep: { n, x: 99 } });
    S.rect({ ...P, x: wx, y: -176, w: 76, h: 78, radius: 14, fill: "#FFDF8E", opacity: lit, rep: { n, x: 99 } });
    if (!c) S.path("M0 0H40C80 10 100 44 104 78H0Z", { ...P, vw: 104, vh: 78, w: 104, x: x + 98, y: -176, fill: "#2E3550" });
    // someone sits in the second window of every coach and nods
    if (c) {
      S.circle(34, { ...P, x: wx + 99, y: swing(dur, -170, -167, 1.3, c * 0.4), fill: "#22202B" });
      S.rect({ ...P, x: wx + 99, y: -145, w: 50, h: 18, radius: 9, fill: "#22202B" });
    }
    for (const q of [-140, -76, 76, 140]) S.path("M50 0A50 50 0 1 1 49.9 0ZM50 14V86M14 50H86", { ...P, x: x + q, y: -30, w: 56, fill: "#22202B", stroke: "#8E93A6", strokeW: 6, rot: k([0, 0, E.lin], [dur, 360 * dur * 1.2]) });
  }
  // poles pass in front
  const step = 900;
  for (const o of [0, 1]) S.rect({ x: k([0, W * 0.2, E.lin], [dur, W * 0.2 - step * u * 12]), y: by - (o ? 480 * u : 0), pin: { x: 0.5, y: 1 }, w: (o ? 110 : 16) * u, h: (o ? 12 : 530) * u, fill: "#2A2430", rep: { n: 16, x: step * u } });
  S.text(text, { at: dur - 3.6, dur: 3.6, x: cx, y: H * (S.tall ? 0.34 : 0.33), size: (S.tall ? 128 : 124) * u, weight: 700, track: -0.045, lineHeight: 1, color: "#FFF3DC", boxW: W * 0.84, fitH: H * 0.26, ani: [{ by: "char", o: 0, y: 0.4, dur: 0.8, step: 0.035 }] });
  S.solid(night, { at: dur - 0.6, dur: 0.6, opacity: k([0, 0, E.in], [0.6, 1]) });
}

export const shorts = {
  nightboat: { build: nightboat, dur: 14.6, stretch: null },
  cat: { build: cat, dur: 11.5, stretch: null },
  train: { build: train, dur: 11, stretch: null },
};
