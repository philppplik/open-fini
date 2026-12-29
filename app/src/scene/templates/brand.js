// Scene Studio templates: logo reveals and end cards (see kit.js for the words used here).
import { k, E } from "./kit.js";

const PETAL = "M0 0H50A50 50 0 0 1 100 50V100H50A50 50 0 0 1 0 50Z";

/** Four pieces travel in on arcs, lock into a mark, and the name slides out from behind it. */
function assemble(S) {
  const { W, H, cx, cy, u, L } = S;
  const back = S.color("back", L("Background", "Hintergrund"), "#10122B");
  const ink = S.color("ink", L("Text", "Schrift"), "#FFFFFF");
  const c = [S.color("c1", L("Color 1", "Farbe 1"), "#FF6B4A"), S.color("c2", L("Color 2", "Farbe 2"), "#FFC24B"), S.color("c3", L("Color 3", "Farbe 3"), "#3DD6B5"), S.color("c4", L("Color 4", "Farbe 4"), "#6C7BFF")];
  const name = S.words("name", L("Name", "Name"), L("Four Petals", "Vier Blätter"));
  const claim = S.words("claim", L("Claim", "Claim"), L("Studio for good things", "Studio für gute Dinge"));
  const own = S.bool("mark", L("Show the drawn mark", "Gezeichnetes Zeichen zeigen"), true);
  const logo = S.media("logo", L("Your logo (picture)", "Dein Logo (Bild)"));
  S.solid(back);
  S.circle(Math.hypot(W, H) * 1.1, { fill: back.mix("#ffffff", 0.13), fill2: back, grad: "radial", opacity: k([0, 0, E.soft], [1.6, 1]) });

  const stack = !S.wide;
  const q = (stack ? 186 : 158) * u; // one petal
  const gap = 8 * u;
  const lock = 1.25;
  const move = 1.95;
  // where the finished mark sits
  const mx = stack ? cx : W * 0.5 - 440 * u;
  const my = stack ? cy - 150 * u : cy;
  const rig = S.group({
    x: k([move, cx, E.inOut], [move + 0.75, mx]),
    y: k([move, cy, E.inOut], [move + 0.75, my]),
    rot: k([0.2, -180, E.inOut], [lock + 0.25, 0], [S.dur - 0.75, 0, E.in], [S.dur, 90]),
    s: k([lock - 0.05, 1.5, E.in], [lock + 0.12, 1.32, E.back], [lock + 0.55, 1.5], [move, 1.5, E.inOut], [move + 0.75, 1], [S.dur - 0.7, 1, E.in], [S.dur - 0.1, 0]),
  });
  // rings answer the moment it locks
  for (const [i, w] of [[0, 10], [1, 5]])
    S.circle(200 * u, { x: cx, y: cy, at: lock + 0.05 + i * 0.12, dur: 1.1, fill: null, stroke: c[i ? 2 : 1], strokeW: k([0, w * u, E.out], [1, 0]), s: k([0, 1.1, E.out], [1.05, 5.5 - i * 1.6]) });
  S.rect({ x: cx, y: cy, at: lock + 0.04, dur: 0.8, w: 6 * u, h: 60 * u, radius: 3 * u, fill: ink, rep: { n: 16, mode: "radial", r: k([0, 210 * u, E.out], [0.7, 520 * u]) }, sy: k([0, 0, E.out], [0.18, 1, E.out], [0.7, 0]) });
  const from = [[-1, -1, 0], [1, -1, 90], [1, 1, 180], [-1, 1, 270]];
  from.forEach(([sx, sy, turn], i) => {
    const d = 0.05 + i * 0.1;
    const fx = sx * (q + gap) * 0.5;
    const fy = sy * (q + gap) * 0.5;
    S.path(PETAL, {
      parent: rig,
      w: q,
      x: k([d, sx * W * 0.42, E.out], [lock - 0.05, fx * 2.1, E.in], [lock + 0.12, fx]),
      y: k([d, sy * H * 0.42, E.out], [lock - 0.05, fy * 2.1, E.in], [lock + 0.12, fy]),
      s: k([d, 0, E.out], [d + 0.7, 0.8, E.inOut], [lock + 0.1, 1]),
      rot: turn,
      fill: c[i],
      off: own.not(),
      mblur: true,
    });
  });
  S.rect({ parent: rig, x: 0, y: 0, w: q * 2.1, h: q * 2.1, fill: null, pic: logo, picFit: "contain", s: k([lock - 0.2, 0, E.back], [lock + 0.35, 1]) });

  const size = (stack ? 168 : 190) * u;
  const tx = stack ? cx : mx + q + 80 * u;
  const pin = stack ? { x: 0.5, y: 0.5 } : { x: 0, y: 0.5 };
  const align = stack ? "center" : "left";
  const room = stack ? W * 0.84 : W - tx - 90 * u;
  S.text(name, { at: move + 0.25, x: tx, y: stack ? my + q + 140 * u : cy - 32 * u, pin, align, size, weight: 700, track: -0.04, color: ink, fitW: room, ani: [stack ? { by: "char", y: 1.25, clip: true, dur: 0.8, step: 0.028 } : { by: "char", x: -0.7, o: 0, dur: 0.75, step: 0.028 }, { by: "all", edge: "out", o: 0, dur: 0.3, at: 0.25 }] });
  S.text(claim, { at: move + 0.6, x: tx + (stack ? 0 : 6 * u), y: stack ? my + q + 262 * u : cy + 104 * u, pin, align, size: 62 * u, weight: 500, track: -0.01, color: ink.mix("#b9bfe6", 0.4), fitW: room, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.8, step: 0.06 }, { by: "all", edge: "out", o: 0, dur: 0.3, at: 0.35 }] });
}

export const brand = {
  assemble: { build: assemble, dur: 5.5, stretch: [3.7, 1] },
};
