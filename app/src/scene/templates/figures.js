// Scene Studio templates: drawn figures that several templates and the single assets share (see kit.js for the words
// used here). A figure is drawn around the origin of a group; `g` = { parent, at, until } of that group.
import { k, E } from "./kit.js";

/** One endless sway: value between a and b over `dur` seconds, period p, starting `phase` seconds into it. */
export const swing = (dur, a, b, p, phase = 0) => {
  const list = [];
  for (let i = 0; i * (p / 2) - phase <= dur + p; i++) list.push([Math.max(0, i * (p / 2) - phase), i % 2 ? b : a, E.sway]);
  return k(...list.filter(([t], i) => t > 0 || (list[i + 1]?.[0] ?? 0) > 0));
};

// the figures below are drawn in a box of 200 × 200 whose lower edge is the ground (origin = middle of the ground)
const BOX = { vw: 200, vh: 200, w: 200, x: 0, y: -100 };

/** A person on a bicycle, 200 wide, riding to the right; `turns` = turns of the wheel in the time of the group. */
export function bike(S, g, { frame, skin, shirt, ink, time, turns }) {
  const spin = k([0, 0, E.lin], [time, 360 * turns]);
  const line = (d, o) => S.path(d, { ...g, ...BOX, ...o });
  // far leg
  const leg = { d2: "M82 100L123 109L96 150", morph: swing(time, 1, 0, time / turns / 0.9), stroke: ink, strokeW: 9 };
  line("M82 100L104 138L98 184", { ...leg, opacity: 0.55, morph: swing(time, 0, 1, time / turns / 0.9) });
  for (const x of [-54, 54]) {
    S.circle(74, { ...g, x, y: -37, fill: null, stroke: ink, strokeW: 6 });
    S.path("M50 0V100M7 25L93 75M93 25L7 75", { ...g, x, y: -37, w: 66, stroke: ink, strokeW: 1.6, rot: spin });
  }
  line("M46 163L96 163L136 108L78 108L96 163M46 163L78 108M72 98H88M136 108L154 163M136 108L132 94L148 90", { stroke: frame, strokeW: 7 });
  S.circle(16, { ...g, x: -4, y: -37, fill: ink });
  line("M82 100L104 138L98 184", leg);
  line("M82 98L112 54", { stroke: shirt, strokeW: 24 });
  line("M112 58L124 84L144 90", { stroke: shirt, strokeW: 9 });
  S.circle(30, { ...g, x: 24, y: -170, fill: skin });
  S.path("M0 50A50 50 0 0 1 100 50L112 54H0Z", { ...g, vw: 112, vh: 54, w: 40, x: 25, y: -180, rot: -8, fill: frame });
}

/** A paper boat, 300 wide, on the water line; `light` = its lantern. */
export function paperBoat(S, g, { u, shade, light, dur }) {
  S.circle(420 * u, { ...g, x: 0, y: -80 * u, fill: light.a("66"), fill2: light.a("00"), grad: "radial", s: swing(dur, 0.92, 1.08, 1.3) });
  const B = { ...g, vw: 300, vh: 200, w: 300 * u, x: 0, y: -64 * u };
  S.path("M150 0L212 108H88Z", { ...B, fill: "#ffffff" });
  S.path("M150 0L212 108H150Z", { ...B, fill: shade.mix("#ffffff", 0.78) });
  S.path("M0 88L88 108H212L300 88L236 190H64Z", { ...B, fill: "#F3EFE6" });
  S.path("M0 88L88 108L64 190Z", { ...B, fill: shade.mix("#ffffff", 0.86) });
  S.path("M300 88L212 108L236 190Z", { ...B, fill: shade.mix("#ffffff", 0.66) });
  S.circle(24 * u, { ...g, x: 0, y: -70 * u, fill: light });
}

/** A whale, 700 wide, facing right; it blows at `blow` (seconds) and blinks after that. */
export function whale(S, g, { u, color, blow }) {
  for (const [d, x] of [["M50 100C50 60 50 40 50 0", 0], ["M10 100C12 50 34 14 90 30", 42], ["M90 100C88 50 66 14 10 30", -42]])
    S.path(d, { ...g, x: 226 * u + x * u, y: -146 * u, w: 104 * u, stroke: "#ffffff", strokeW: 12 * u, opacity: 0.92, trimS: k([blow + 0.4, 0, E.out], [blow + 1.4, 1]), trimE: k([blow, 0, E.out], [blow + 0.6, 1]) });
  S.path("M626 96C596 34 506 0 390 6C286 12 206 60 156 76C126 84 106 60 110 24C86 30 66 44 60 62C42 48 20 44 0 50C14 88 46 108 86 112C126 150 226 178 366 178C506 178 606 160 626 96Z", { ...g, x: 0, y: 0, vw: 626, vh: 178, w: 700 * u, fill: color, fill2: color.mix("#ffffff", 0.1), ang: 90 });
  // the light belly with its folds, the fin, and a calm eye
  S.path("M0 20C70 44 190 44 262 0C250 48 190 70 110 66C60 64 20 48 0 20Z", { ...g, vw: 262, vh: 70, w: 290 * u, x: 192 * u, y: 56 * u, fill: "#ffffff", opacity: 0.16 });
  const blink = k([blow + 1.3, 1, E.inOut], [blow + 1.38, 0.1, E.inOut], [blow + 1.5, 1]);
  S.circle(19 * u, { ...g, x: 262 * u, y: -10 * u, fill: "#ffffff", sy: blink });
  S.circle(10 * u, { ...g, x: 265 * u, y: -9 * u, fill: "#0c1030", sy: blink });
  S.path("M0 0C20 14 44 14 64 2", { ...g, vw: 64, vh: 14, w: 62 * u, x: 290 * u, y: 30 * u, stroke: "#ffffff", strokeW: 4 * u, opacity: 0.7 });
}

export const FLUKE = "M42 120C50 84 48 60 40 44C24 46 8 34 0 6C18 6 38 12 50 30C62 12 82 6 100 6C92 34 76 46 60 44C52 60 58 88 72 120Z";
export const CLOUD = "M12 60A24 24 0 0 1 34 34A34 34 0 0 1 98 26A28 28 0 0 1 144 40A20 20 0 0 1 150 80H14A14 14 0 0 1 12 60Z";

/**
 * A standing person, about 230 × 560, feet at the origin of the group; arms are stroked paths that move between two
 * poses. `arms` = [left, right], each { d, d2?, morph? } in a box of 300 × 560 whose lower middle is the origin.
 */
export function person(S, g, { skin, hair, shirt, pants, shoes = "#22252E", style = "short", arms, look = 1, blink = 2.3, dur }) {
  const BOX = { ...g, vw: 300, vh: 560, w: 300, x: 0, y: -280 };
  const limb = (a, o = {}) => {
    S.path(a.d, { ...BOX, d2: a.d2, morph: a.morph, stroke: shirt.mix("#000000", o.back ? 0.16 : 0.07), strokeW: 38 });
    const hand = a.hand || [0, 0];
    S.circle(38, { ...g, x: a.hx || hand[0] - 150, y: a.hy || hand[1] - 560, fill: skin });
  };
  if (arms[0]) limb(arms[0], { back: true });
  // legs and shoes
  S.path("M128 330L122 540M172 330L180 540", { ...BOX, stroke: pants, strokeW: 48, cap: "butt" });
  S.path("M96 560C96 536 112 530 146 532V560ZM156 532C190 530 206 536 206 560H156Z", { ...BOX, fill: shoes });
  S.path("M136 118H164V166H136Z", { ...BOX, fill: skin.mix("#000000", 0.1) });
  S.path("M150 150C202 150 222 172 222 214L212 372H88L78 214C78 172 98 150 150 150Z", { ...BOX, fill: shirt });
  if (arms[1]) limb(arms[1]);
  // head
  const h = S.group({ ...g, x: 0, y: -470, rot: swing(dur, -2.5, 3, 3.1, blink) });
  const F = { ...g, parent: h };
  if (style === "bun") S.circle(54, { ...F, x: -look * 34, y: -78, fill: hair });
  if (style === "long") S.path("M0 50A50 50 0 0 1 100 50V120C100 132 0 132 0 120Z", { ...F, vw: 100, vh: 130, w: 126, x: 0, y: 14, fill: hair });
  S.rect({ ...F, x: 0, y: 0, w: 100, h: 118, radius: 50, fill: skin });
  S.path(style === "short" ? "M0 66C-6 14 30 -6 66 6C96 0 118 24 108 62C96 40 80 34 60 36C36 40 14 44 0 66Z" : "M-2 78C-8 16 30 -6 56 -2C92 -4 114 26 110 78C104 50 90 34 66 28C46 48 22 52 -2 78Z", { ...F, vw: 108, vh: 70, w: 116, x: 0, y: -34, sx: look, fill: hair });
  for (const x of [-16, 24]) S.circle(11, { ...F, x: x * look, y: 6, fill: "#22252E", sy: k([0, 1, E.hold], [blink, 0.1, E.hold], [blink + 0.12, 1, E.hold], [blink + 2.9, 0.1, E.hold], [blink + 3.02, 1]) });
  S.path("M0 0C8 9 22 9 30 0", { ...F, vw: 30, vh: 8, w: 28, x: 6 * look, y: 32, stroke: "#22252E", strokeW: 5 });
}
