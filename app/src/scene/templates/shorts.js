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

export const shorts = {
  nightboat: { build: nightboat, dur: 14.6, stretch: null },
};
