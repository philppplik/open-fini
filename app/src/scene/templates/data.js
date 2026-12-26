// Scene Studio templates: stories with numbers (see kit.js for the words used here).
import { k, E } from "./kit.js";
import { bike } from "./figures.js";

/** Someone rides along the foot of the chart; behind the wheel the bars grow, and the number counts with them. */
function growth(S) {
  const { W, H, u, L } = S;
  const paper = S.color("paper", L("Background", "Hintergrund"), "#F5F2EA");
  const ink = S.color("ink", L("Text", "Schrift"), "#1B1A17");
  const bar = S.color("bar", L("Bars", "Balken"), "#CFC8B8");
  const hot = S.color("accent", L("Highlight", "Hervorhebung"), "#0F7B5F");
  const title = S.words("title", L("Headline", "Überschrift"), L("More people ride to work", "Immer mehr fahren mit dem Rad zur Arbeit"));
  const value = S.number("value", L("Number", "Zahl"), 38);
  const unit = S.words("unit", L("After the number", "Nach der Zahl"), " %");
  const note = S.words("note", L("What it means", "Was sie bedeutet"), L("of commuters took the bike in 2026", "der Pendelnden nahmen 2026 das Rad"));
  const data = S.data("data", L("Values", "Werte"), [["2020", 14], ["2021", 19], ["2022", 21], ["2023", 26], ["2024", 29], ["2025", 33], ["2026", 38]]);
  const source = S.words("source", L("Source", "Quelle"), L("Example data", "Beispieldaten"));
  S.solid(paper);
  const m = 96 * u;
  const out = S.dur - 0.7;
  const pinTL = { x: 0, y: 0 };
  const side = S.wide;
  const colW = side ? W * 0.36 : W - m * 2;
  const leave = { by: "all", edge: "out", o: 0, y: -0.25, dur: 0.4 };

  // a disc of the highlight color sits behind the number and breathes
  const numY = side ? H * 0.5 : S.tall ? H * 0.3 : S.portrait ? H * 0.31 : H * 0.36;
  S.text(title, { x: m, y: m * 0.9, pin: pinTL, align: "left", size: (side ? 74 : 78) * u, weight: 700, track: -0.03, lineHeight: 1.08, color: ink, boxW: side ? colW : W - m * 2, fitH: side ? 230 * u : S.tall ? 260 * u : 170 * u, ani: [{ by: "word", y: 1.25, clip: true, dur: 0.85, step: 0.06, at: 0.15 }, leave] });
  S.rect({ x: m, y: m * 0.9 - 34 * u, pin: { x: 0, y: 0.5 }, h: 10 * u, w: 130 * u, sx: k([0, 0, E.inOut], [0.8, 1], [out, 1, E.in], [out + 0.5, 0]), fill: hot });
  const numSize = (side ? 370 : S.tall ? 430 : 260) * u;
  S.text("{n}", { x: m - numSize * 0.05, y: numY, pin: { x: 0, y: 0.5 }, align: "left", size: numSize, weight: 800, track: -0.055, lineHeight: 0.9, color: hot, n: k([0.9, 0, E.inOut], [3.4, value]), post: unit, fitW: side ? colW * 1.12 : W - m * 2, ani: [{ by: "all", y: 0.35, o: 0, dur: 0.7, at: 0.6 }, leave] });
  S.text(note, { x: m, y: numY + numSize * 0.56, pin: pinTL, align: "left", size: (side ? 44 : 46) * u, weight: 500, lineHeight: 1.2, color: ink, boxW: side ? colW * 0.92 : W - m * 2, fitH: 110 * u, ani: [{ by: "line", y: 1.25, clip: true, dur: 0.8, step: 0.1, at: 1.1 }, leave] });

  const chX = side ? W * 0.45 : m;
  const chW = W - chX - m;
  const chT = side ? H * 0.075 : numY + numSize * 0.56 + (S.tall ? 200 : 128) * u;
  const chB = H - m * 1.2;
  S.shape("chart", {
    x: chX + chW / 2, y: (chT + chB) / 2, w: chW, h: chB - chT, fill: bar, p: k([0.95, 0, E.lin], [5.2, 1], [out - 0.6, 1, E.lin], [out + 0.75, 0]),
    chart: { type: "bar", data, ink, hi: hot, size: (side ? 38 : 32) * u, gap: 0.12, r: 4 * u, post: "" },
  });
  const road = chB - (side ? 38 : 32) * 1.7 * u;
  S.rect({ x: chX, y: road, pin: { x: 0, y: 0.5 }, h: 5 * u, w: chW, sx: k([0.2, 0, E.inOut], [1, 1], [out + 0.1, 1, E.inOut], [out + 0.7, 0]), fill: ink });
  // the ride there builds the chart, the ride back clears it
  const z = (side ? 1.5 : 1.25) * u;
  const far = 130 * z;
  const colors = { frame: hot, shirt: S.color("shirt", L("Shirt", "Trikot"), "#E8A33D"), skin: S.color("skin", L("Skin", "Haut"), "#9C5B3C"), ink };
  const bump = (time) => k(...Array.from({ length: 9 }, (_, i) => [(i * time) / 8, road - (i % 2 ? 5 : 0) * u - 2 * u, E.sway]));
  const there = S.group({ at: 0.35, dur: 2.9, x: k([0, chX - far * 1.6, E.lin], [2.9, W + far]), y: bump(2.9), rot: k([0, -3, E.sway], [0.7, 0]), s: z });
  bike(S, { parent: there, at: 0.35, dur: 2.9 }, { ...colors, time: 2.9, turns: 5 });
  const back = S.group({ at: out - 0.75, dur: 1.45, x: k([0, W + far, E.lin], [1.45, chX - far * 1.6]), y: bump(1.45), sx: -z, sy: z });
  bike(S, { parent: back, at: out - 0.75, dur: 1.45 }, { ...colors, time: 1.45, turns: 4 });
  S.text(source, { x: m, y: H - m * 0.72, pin: { x: 0, y: 0.5 }, align: "left", size: 24 * u, weight: 500, color: ink.mix("#F5F2EA", 0.45), fitW: W - m * 2, ani: [{ by: "all", o: 0, dur: 0.6, at: 1.6 }, leave] });
}

export const data = {
  growth: { build: growth, dur: 8, stretch: [5.3, 1.5] },
};
