// Scene Studio templates: moving type (see kit.js for the words used here).
import { k, E } from "./kit.js";

/** One word per beat, each beat with its own trick; the lines of one text field are the beats. */
function beat(S) {
  const { W, H, cx, cy, u, L } = S;
  const paper = S.color("paper", L("Light", "Hell"), "#F4F1EA");
  const ink = S.color("ink", L("Dark", "Dunkel"), "#0E0E10");
  const hot = S.color("accent", L("Main color", "Hauptfarbe"), "#FF3D2E");
  const cool = S.color("second", L("Second color", "Zweite Farbe"), "#C8F04B");
  const words = S.words("words", L("Words (one line per beat)", "Wörter (eine Zeile pro Takt)"), L("Ideas\nneed\nno\npermission.\nOnly\na first\nstep.", "Ideen\nbrauchen\nkeine\nErlaubnis.\nNur\nden ersten\nSchritt."), { lines: true });
  const fit = W * 0.88;
  const big = Math.min(W * (S.portrait ? 0.5 : 0.34), H * 0.62);
  const T = { weight: 900, track: -0.045, lineHeight: 1, fitW: fit, size: big };
  const b = 0.72; // one beat
  const at = (i) => i * b;

  // 1: the word drops in and keeps growing
  S.solid(paper, { at: 0, dur: b });
  S.text(words.line(0), { ...T, at: 0, dur: b, color: ink, s: k([0, 2.4, E.out], [0.26, 1.02, E.lin], [b, 1.08]), opacity: k([0, 0], [0.07, 1]) });

  // 2: echoes of the word fill the frame and roll
  S.solid(hot, { at: at(1), dur: b });
  const rowH = W * (S.portrait ? 0.25 : 0.145);
  const n = Math.ceil(H / rowH) + 3;
  const roll = S.group({ at: at(1), dur: b, y: k([0, cy + rowH * 1.6, E.out], [b, cy]) });
  S.text(words.line(1), { ...T, size: rowH * 1.24, at: at(1), dur: b, parent: roll, x: 0, y: -Math.floor(n / 2) * rowH, color: hot, stroke: ink, strokeW: 7 * u, rep: { n, y: rowH } });
  S.text(words.line(1), { ...T, size: rowH * 1.24, at: at(1), dur: b, parent: roll, x: 0, y: 0, color: ink });

  // 3: letters fall together from a wide setting
  S.solid(ink, { at: at(2), dur: b });
  S.text(words.line(2), { ...T, at: at(2), dur: b, color: cool, size: big * 0.8, tracking: k([0, big * 1.1, E.out], [0.5, -big * 0.04]), s: k([0.45, 1, E.lin], [b, 1.05]), fitW: 0 });

  // 4: cut in two halves that slide against each other and lock
  S.solid(cool, { at: at(3), dur: b * 1.5 });
  S.rect({ at: at(3), dur: b * 1.5, x: cx, y: k([0, H * 1.25, E.out], [0.42, H * 0.75 + 1]), w: W + 2, h: H / 2 + 2, fill: ink });
  const slide = W * 0.55;
  const L4 = { ...T, at: at(3), dur: b * 1.5, color: ink };
  S.text(words.line(3), { ...L4, x: k([0, cx - slide, E.out], [0.42, cx], [b * 1.12, cx, E.in], [b * 1.5, cx + slide * 0.4]), mask: { shape: "rect", x: -1, y: -0.5, w: 3, h: 1 } });
  S.text(words.line(3), { ...L4, x: k([0, cx + slide, E.out], [0.42, cx], [b * 1.12, cx, E.in], [b * 1.5, cx - slide * 0.4]), color: cool, mask: { shape: "rect", x: -1, y: 0.5, w: 3, h: 1 } });

  // 5: a spot opens and shows the word in the other color
  const t5 = at(4) + b * 0.5;
  S.solid(paper, { at: t5, dur: b });
  S.text(words.line(4), { ...T, at: t5, dur: b, color: ink, s: k([0, 0.94, E.lin], [b, 1.02]) });
  for (const id of ["disc", "spot"]) S.circle(100, { at: t5, dur: b, id, s: k([0.1, 0, E.inOut], [0.62, Math.hypot(W, H) / 96]), fill: hot });
  S.text(words.line(4), { ...T, at: t5, dur: b, color: paper, s: k([0, 0.94, E.lin], [b, 1.02]), matte: { clip: "spot", mode: "alpha" } });

  // 6: turned by the wind of the cut
  const t6 = t5 + b;
  S.solid(ink, { at: t6, dur: b });
  S.text(words.line(5), { ...T, at: t6, dur: b, color: paper, ani: [{ by: "char", y: 1.15, rot: 18, clip: true, dur: 0.5, step: 0.025 }], s: k([0, 1, E.lin], [b, 1.05]) });
  S.rect({ at: t6, dur: b, x: cx, y: cy + big * 0.42, h: big * 0.07, w: k([0.22, 0, E.out], [0.6, W * 0.5]), fill: hot });

  // 7: the last word lands, everything around it answers
  const t7 = t6 + b;
  const end = S.dur - t7;
  S.solid(hot, { at: t7, dur: end });
  const R = Math.hypot(W, H) * 0.5;
  S.path("M50 100L30 0H70Z", { at: t7, dur: end, w: R * 0.9, h: R * 1.1, fill: hot.mix("#000000", 0.13), rep: { n: 10, mode: "radial", r: R * 0.55 }, rot: k([0, 0], [end, 14]), opacity: k([0.1, 0], [0.45, 1]) });
  S.rect({ at: t7, dur: end, w: 20 * u, h: R * 0.36, fill: ink, radius: 5 * u, rep: { n: 28, mode: "radial", r: k([0.02, R * 0.2, E.out], [0.7, R * 0.98]) }, sy: k([0.02, 0.2, E.out], [0.35, 1, E.out], [0.95, 0]), rot: k([0, 0, E.out], [1, 12]) });
  S.circle(100, { at: t7, dur: end, s: k([0, 0, E.out], [0.7, R / 46]), stroke: ink, fill: null, strokeW: k([0, 14, E.out], [0.7, 0]) });
  S.text(words.line(6), { ...T, at: t7, dur: end, color: paper, s: k([0, 0.2, E.snap], [0.34, 1, E.lin], [end, 1.05]) });
}

export const type = {
  beat: { build: beat, dur: 6.2, stretch: [5.5, 0.1] },
};
