// Scene Studio templates: complete short 2D animations, drawn from paths (see kit.js for the words used here).
import { k, E, wavePath } from "./kit.js";

// one endless sway: value between a and b over the whole clip, period p
const swing = (dur, a, b, p, phase = 0) => {
  const list = [];
  for (let i = 0; i * (p / 2) - phase <= dur + p; i++) list.push([Math.max(0, i * (p / 2) - phase), i % 2 ? b : a, E.sway]);
  const from = list.filter(([t], i) => t > 0 || (list[i + 1]?.[0] ?? 0) > 0);
  return k(...from);
};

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
  const cloud = "M12 60A24 24 0 0 1 34 34A34 34 0 0 1 98 26A28 28 0 0 1 144 40A20 20 0 0 1 150 80H14A14 14 0 0 1 12 60Z";
  for (const [x, y, w, o, v] of [[0.14, 0.2, 400, 0.2, 90], [0.56, 0.44, 300, 0.13, 150], [0.92, 0.42, 460, 0.16, 120]])
    S.path(cloud, { vw: 164, vh: 90, w: w * u, x: k([0, W * x - v * u, E.lin], [dur, W * x + v * u]), y: H * y * (S.tall ? 0.92 : 1), fill: "#ffffff", opacity: o });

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
  const G = { at: lift, dur: 4.6 };
  const whale = S.group({ ...G, x: k([0, bx - 80 * u, E.lin], [4.6, bx + 60 * u]), y: k([0, deep, E.inOut], [1.3, up, E.sway], [2.7, up + 14 * u, E.inOut], [4.4, deep + 80 * u]), rot: k([0, -8, E.inOut], [1.5, 1, E.sway], [2.8, -2, E.inOut], [4.3, 14]) });
  const BODY = "M626 96C596 34 506 0 390 6C286 12 206 60 156 76C126 84 106 60 110 24C86 30 66 44 60 62C42 48 20 44 0 50C14 88 46 108 86 112C126 150 226 178 366 178C506 178 606 160 626 96Z";
  // the spout: three jets that rise, bend and fall away
  for (const [d, x] of [["M50 100C50 60 50 40 50 0", 0], ["M10 100C12 50 34 14 90 30", 42], ["M90 100C88 50 66 14 10 30", -42]])
    S.path(d, { ...G, parent: whale, x: 226 * u + x * u, y: -146 * u, w: 104 * u, stroke: "#ffffff", strokeW: 12 * u, opacity: 0.92, trimS: k([1.6, 0, E.out], [2.6, 1]), trimE: k([1.2, 0, E.out], [1.8, 1]) });
  S.path(BODY, { ...G, parent: whale, x: 0, y: 0, vw: 626, vh: 178, w: 700 * u, fill: sea.mix("#1a1f55", 0.62), fill2: sea.mix("#1a1f55", 0.3), ang: 90 });
  S.circle(17 * u, { ...G, parent: whale, x: 270 * u, y: -8 * u, fill: "#ffffff" });
  S.circle(9 * u, { ...G, parent: whale, x: 273 * u, y: -8 * u, fill: "#0c1030" });
  S.path("M0 0C20 14 44 14 64 2", { ...G, parent: whale, vw: 64, vh: 14, w: 60 * u, x: 292 * u, y: 30 * u, stroke: "#ffffff", strokeW: 4 * u, opacity: 0.7 });

  // the boat rides the swell; the whale lifts it
  const boat = S.group({
    x: k([0, bx - W * 0.42, E.soft], [4.2, bx, E.lin], [dur, bx + 40 * u]),
    y: k([0, by, E.sway], [0.8, by - 12 * u, E.sway], [1.6, by + 4 * u, E.sway], [2.4, by - 12 * u, E.sway], [3.2, by + 4 * u, E.sway], [4.2, by - 10 * u, E.sway], [lift + 0.6, by + 8 * u, E.inOut], [lift + 1.32, by - 100 * u, E.sway], [lift + 2.7, by - 86 * u, E.inOut], [lift + 3.5, by + 12 * u, E.sway], [lift + 4.5, by - 10 * u, E.sway], [dur, by]),
    rot: k([0, -5, E.sway], [0.8, 5, E.sway], [1.6, -5, E.sway], [2.4, 5, E.sway], [3.2, -4, E.sway], [4.2, 4, E.sway], [lift + 0.7, -3, E.inOut], [lift + 1.4, 7, E.sway], [lift + 2.4, -3, E.inOut], [lift + 3.2, -8, E.sway], [lift + 4.2, 5, E.sway], [dur, -3]),
  });
  S.circle(420 * u, { parent: boat, x: 0, y: -80 * u, fill: light.a("66"), fill2: light.a("00"), grad: "radial", s: swing(dur, 0.92, 1.08, 1.3) });
  const B = { parent: boat, vw: 300, vh: 200, w: 300 * u, x: 0, y: -64 * u };
  S.path("M150 0L212 108H88Z", { ...B, fill: "#ffffff" });
  S.path("M150 0L212 108H150Z", { ...B, fill: sky.mix("#ffffff", 0.78) });
  S.path("M0 88L88 108H212L300 88L236 190H64Z", { ...B, fill: "#F3EFE6" });
  S.path("M0 88L88 108L64 190Z", { ...B, fill: sky.mix("#ffffff", 0.86) });
  S.path("M300 88L212 108L236 190Z", { ...B, fill: sky.mix("#ffffff", 0.66) });
  S.circle(24 * u, { parent: boat, x: 0, y: -70 * u, fill: light });

  wave(horizon + 118 * u, 20, 460, 1, 0.12, false, 8);
  wave(horizon + 210 * u, 24, 560, -1, 0.34, false, 10);
  if (S.portrait) wave(horizon + 360 * u, 28, 640, 1, 0.52, false, 12);

  // glints on the dark water
  S.rect({ x: cx, y: horizon + (H - horizon) * 0.72, w: 60 * u, h: 5 * u, radius: 3 * u, fill: "#ffffff", opacity: swing(dur, 0.02, 0.2, 2.6), rep: { n: 16, mode: "line", jx: W * 0.5, jy: (H - horizon) * 0.2, jt: 4, js: 0.6, seed: 5 } });

  S.text(text, { at: dur - 3.1, dur: 3.1, x: S.tall ? cx : W * 0.42, y: S.tall ? H * 0.42 : H * 0.24, size: (S.tall ? 130 : 120) * u, weight: 600, track: -0.03, color: "#ffffff", fitW: W * 0.84, ani: [{ by: "char", o: 0, y: 0.18, blur: 0.12, dur: 1.2, step: 0.05 }] });
  S.solid(sky.mix("#000000", 0.55), { opacity: k([0, 1, E.soft], [0.9, 0], [dur - 0.7, 0, E.in], [dur, 1]) });
}

export const shorts = {
  nightboat: { build: nightboat, dur: 12.5, stretch: null },
};
