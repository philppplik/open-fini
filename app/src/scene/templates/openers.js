// Scene Studio templates: title openers (see kit.js for the words used here).
import { k, E } from "./kit.js";

const QUARTER = "M0 0H100A100 100 0 0 1 0 100Z";
const LEAF = "M0 0H50A50 50 0 0 1 100 50V100H50A50 50 0 0 1 0 50Z";
const HALF = "M0 0H100A50 50 0 0 1 0 0Z";
const RING = "M0 0H100A100 100 0 0 1 0 100V62A62 62 0 0 0 62 0H0Z";
const STAIRS = "M0 0H25V25H50V50H75V75H100V100H0Z";

/** Bauhaus tiles that turn in a rhythm beside a large title. */
function tiles(S) {
  const { W, H, u, L } = S;
  const paper = S.color("paper", L("Background", "Hintergrund"), "#F2ECE0");
  const ink = S.color("ink", L("Text", "Schrift"), "#17130F");
  const c1 = S.color("accent", L("Main color", "Hauptfarbe"), "#F2441D");
  const c2 = S.color("second", L("Second color", "Zweite Farbe"), "#1E3FAE");
  const c3 = S.color("third", L("Third color", "Dritte Farbe"), "#F6B21B");
  const kicker = S.words("kicker", L("Line above", "Zeile darüber"), L("Design talks · Episode 04", "Designgespräche · Folge 04"));
  const title = S.words("title", L("Title", "Titel"), L("Form\nfollows\nrhythm", "Form\nfolgt\nRhythmus"), { lines: true });
  const sub = S.words("sub", L("Line below", "Zeile darunter"), L("A conversation about shape, sound and time", "Ein Gespräch über Form, Klang und Zeit"));
  S.solid(paper);

  const side = S.wide;
  const cols = side ? 3 : 4;
  const rows = side ? 4 : S.tall ? 4 : S.portrait ? 3 : 2;
  const q = side ? H / rows : W / cols;
  const x0 = side ? W - cols * q : 0;
  const kinds = [
    [QUARTER, ink, c1, 0], [LEAF, c3, c2, 0], [RING, paper, ink, 90], [HALF, c2, paper, 0],
    ["dot", c1, paper, 0], [QUARTER, c2, c3, 180], [STAIRS, paper, c1, 0], [QUARTER, c3, ink, 270],
    [HALF, ink, c3, 90], ["dot", c3, c2, 0], [LEAF, c1, ink, 90], [RING, c2, paper, 180],
    [QUARTER, paper, c2, 90], [STAIRS, c1, c3, 180], ["dot", ink, c1, 0], [HALF, c3, c1, 180],
  ];
  const out = S.dur - 0.9;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [d, back, front, turn] = kinds[(r * cols + c) % kinds.length];
      const d0 = 0.05 + (cols - 1 - c + r) * 0.07;
      const x = x0 + (c + 0.5) * q;
      const y = (r + 0.5) * q;
      const flip = (r + c) % 2;
      const o = out + (c + r) * 0.05;
      const grow = k([d0, 0, E.inOut], [d0 + 0.6, 1], [o, 1, E.inOut], [o + 0.45, 0]);
      // the tile opens from one edge
      S.rect({ x: flip ? x - q / 2 : x, y: flip ? y : y + q / 2, pin: flip ? { x: 0, y: 0.5 } : { x: 0.5, y: 1 }, w: q + 1, h: q + 1, [flip ? "sx" : "sy"]: grow, fill: back });
      const t1 = 1.45 + ((r * 2 + c) % 4) * 0.12;
      const step = (r * cols + c) % 3 === 1 ? 180 : 90;
      const spin = k([d0 + 0.3, turn - 90, E.out], [d0 + 1, turn], [t1, turn, E.inOut], [t1 + 0.55, turn + step], [t1 + 1.6, turn + step, E.inOut], [t1 + 2.15, turn + step * 2]);
      // small enough while it turns to stay inside its tile
      const size = k([d0 + 0.3, 0, E.back], [d0 + 0.95, 1], [t1, 1, E.sway], [t1 + 0.24, 0.7, E.sway], [t1 + 0.55, 1], [t1 + 1.6, 1, E.sway], [t1 + 1.84, 0.7, E.sway], [t1 + 2.15, 1], [o - 0.1, 1, E.in], [o + 0.25, 0]);
      if (d === "dot") S.circle(q * 0.62, { x, y, s: k([d0 + 0.3, 0, E.back], [d0 + 0.95, 1], [t1, 1, E.inOut], [t1 + 0.55, 1.42], [t1 + 1.6, 1.42, E.inOut], [t1 + 2.15, 0.6], [o - 0.1, 0.6, E.in], [o + 0.25, 0]), fill: front });
      else S.path(d, { x, y, w: q + 1, h: q + 1, fill: front, rot: spin, s: size });
    }

  const m = 84 * u;
  const tw = side ? x0 - m * 1.7 : W - m * 2;
  const top = side ? 0 : rows * q;
  const space = H - top;
  const size = side ? 190 * u : S.tall ? 178 * u : S.portrait ? 128 * u : 122 * u;
  const pinL = { x: 0, y: 0.5 };
  if (side) {
    S.text(kicker, { x: m, y: m + 14 * u, pin: pinL, align: "left", size: 28 * u, weight: 600, color: ink, fitW: tw, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.7, step: 0.05, at: 0.7 }, { by: "all", edge: "out", y: -1.25, clip: true, dur: 0.4 }] });
    S.rect({ x: m, y: m + 58 * u, pin: pinL, h: 3 * u, w: tw, sx: k([0.7, 0, E.inOut], [1.6, 1], [out, 1, E.inOut], [out + 0.6, 0]), fill: ink });
  }
  const base = side ? H - m - 96 * u : top + space * (S.tall ? 0.44 : 0.42);
  S.text(title, { x: m - 6 * u, y: base, pin: side ? { x: 0, y: 1 } : pinL, align: "left", size, weight: 800, track: -0.045, lineHeight: 0.93, color: ink, fitW: tw, fitH: side ? H - m * 2 - 210 * u : space * 0.62, ani: [{ by: "line", y: 1.25, clip: true, dur: 0.95, step: 0.13, at: 0.55 }, { by: "line", edge: "out", y: -1.25, clip: true, dur: 0.5, step: 0.06, at: 0.1 }] });
  S.text(sub, { x: m, y: side ? H - m - 18 * u : H - m * 0.95, pin: { x: 0, y: 1 }, align: "left", size: (side ? 34 : 36) * u, weight: 500, lineHeight: 1.25, color: ink, boxW: tw, fitH: 96 * u, ani: [{ by: "word", y: 1.2, clip: true, dur: 0.8, step: 0.045, at: 1.15 }, { by: "all", edge: "out", o: 0, dur: 0.35 }] });
}

export const openers = {
  tiles: { build: tiles, dur: 6, stretch: [4.4, 1] },
};
