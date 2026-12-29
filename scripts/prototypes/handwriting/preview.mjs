// Pictures of the handwriting prototype: `node scripts/prototypes/handwriting/preview.mjs [out folder] [--gif]`
//   handwriting-hands.svg     the German sentence in three hands, each written twice, and a line with more letters
//   handwriting-live.svg      the pen writing, as an animated SVG (plays in every browser)
//   explain-symmetry.svg      "Explain the symmetry of a rectangle" as steps on the board, animated
//   explain-signs.svg         signs, geometry, little drawings and connecting arrows
// With --gif both animations also as GIF, the first at twice the speed. Every picture in it is stored whole; an optimizer that
// keeps only what changes makes the files about 20 times smaller.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { write, HANDS } from "../../../app/src/engine/pen/hand.js";
import { createBoard, symmetryAxes } from "./board.mjs";
import { strokesSvg, outlinePath, page } from "./svg.mjs";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const out = resolve(args[0] || "docs/concepts/images");
mkdirSync(out, { recursive: true });
const INK = "#1d2433";
const BLUE = "#2b57b8";
const RED = "#c2352b";
const DE = "Heute lernen wir, wie Pflanzen aus Licht Zucker machen.";
const EN = "Today we learn how plants turn light into sugar. Süß, größer, Äpfel, Öl, Übung: 6 CO₂ + 6 H₂O → Zucker";

// ---------------------------------------------------------------------------------------------- the overview

const label = (x, y, text) => `<text x="${x}" y="${y}" font-family="system-ui, sans-serif" font-size="15" fill="#7a7f8c">${text}</text>`;
let y = 40;
let body = "";
for (const hand of Object.keys(HANDS)) {
  body += label(40, y - 14, `${HANDS[hand].name}: twice the same sentence, then English, umlauts and digits`);
  y += 6;
  for (const seed of [1, 2]) {
    body += strokesSvg(write(DE, { hand, seed, size: 28, x: 40, y }).strokes, INK);
    y += 28 * 3.35;
  }
  const r = write(EN, { hand, seed: 3, size: 21, x: 40, y, width: 1530 });
  body += strokesSvg(r.strokes, BLUE);
  y += r.h + 44;
}
writeFileSync(join(out, "handwriting-hands.svg"), page(1600, y, body));

// ---------------------------------------------------------------------------------------------- animations

const later = (strokes, t) => strokes.map((s) => ({ ...s, points: s.points.map(([a, b, p, q]) => [a, b, p, q + t]) }));
const color = (strokes, ink) => strokes.map((s) => ({ ...s, ink }));
const endOf = (strokes) => Math.max(...strokes.map((s) => s.points[s.points.length - 1][3]));

/** Three hands in three rows at the same time, at the speed of a person. */
function liveScene() {
  const texts = [DE, "Süße Äpfel, grüne Blätter und großes Glück: H₂O + CO₂", "Today we learn how plants turn light into sugar → food"];
  const strokes = Object.keys(HANDS).flatMap((hand, i) => color(write(texts[i], { hand, seed: 5 + i, size: 19, x: 30, y: 6 + i * 80 }).strokes, INK));
  return { w: 1130, h: 250, strokes };
}

/** The owner's example: the symmetry of a rectangle. Nothing here is a coordinate of a mark, only of the figure itself. */
function symmetryScene() {
  const b = createBoard({ width: 1130, height: 500, hand: "clear", seed: 5, size: 23, tempo: 0.4 });
  const figure = [430, 230];
  b.run([
    { write: "Symmetrie eines Rechtecks", id: "title", at: [40, 24], px: 27 },
    { underline: "title" },
    { draw: "rect", id: "r", size: figure, at: [130, 160] },
    { label: "a", side: "below", of: "r" },
    { label: "b", side: "left", of: "r" },
    { wait: 0.4 },
    { pen: "red" },
    { axis: "vertical", of: "r" },
    { fold: "vertical", of: "r" },
    { equal: "top", of: "r" },
    { pen: "blue" },
    { axis: "horizontal", of: "r" },
    { fold: "horizontal", of: "r" },
    { pen: "black" },
  ]);
  const n = symmetryAxes(b.things.r.corners).length; // the sentence says what was computed
  const NUMBER = ["keine", "eine Symmetrieachse", "zwei Symmetrieachsen", "drei Symmetrieachsen", "vier Symmetrieachsen"];
  b.run([
    { write: `Ein Rechteck hat genau ${NUMBER[n]}.`, id: "result", at: [680, 185], width: 420 },
    { pen: "red" },
    { circle: "result", word: NUMBER[n].split(" ")[0] },
  ]);
  return { w: b.width, h: b.height, strokes: b.strokes };
}

/** Signs, geometry, drawings and connections on one board. */
function signsScene() {
  const b = createBoard({ width: 1600, height: 900, hand: "clear", seed: 21, size: 24, tempo: 0.7 });
  b.run([
    { math: [{ frac: ["1", "2"] }, "+", { frac: ["1", "4"] }, "=", { frac: ["3", "4"] }], at: [50, 90] },
    { math: ["c =", { root: "a² + b²" }], at: [450, 90] },
    { math: [{ sum: ["k=1", "n"] }, "k =", { frac: ["n(n+1)", "2"] }], at: [890, 90] },
    { math: [{ int: ["0", "1"] }, "x² dx =", { frac: ["1", "3"] }], at: [1270, 90] },
    { math: ["A = π · r²"], at: [50, 235] },
    { math: ["α + β + γ = 180°"], at: [390, 235] },
    { math: ["x ≤ 7,  y ≠ 0,  Δt ≈ 3"], at: [900, 235] },
    { draw: "triangle", id: "t", size: [330, 190], at: [70, 330], apex: 0 },
    { pen: "red" }, { square: 0, of: "t" }, { angle: 2, of: "t", name: "α" },
    { pen: "blue" }, { label: "a", side: "left", of: "t" }, { label: "b", side: "below", of: "t" },
    { pen: "black" }, { draw: "rect", id: "box", size: [280, 170], at: [560, 330] },
    { pen: "green" }, { hatch: "left", of: "box" },
    { pen: "blue" }, { measure: "width", of: "box", scale: 1 / 40, unit: "cm" }, { equal: "sides", of: "box", n: 2 },
    { pen: "black" }, { draw: "circle", id: "c", size: [180], at: [960, 325] },
    { pen: "red" }, { axis: 0, of: "c", over: 10 },
    { pen: "blue" }, { write: "d = 2r", id: "d", at: [1200, 390] }, { connect: ["d", "c"] },
    { pen: "orange" }, { draw: "sun", size: 120, at: [60, 650] },
    { pen: "green" }, { draw: "leaf", size: 115, at: [330, 625] },
    { pen: "blue" }, { draw: "drop", size: 85, at: [345, 805] },
    { pen: "black" }, { write: "Zucker", id: "sugar", at: [620, 700] },
    { pen: "red" }, { circle: "sugar" }, { connect: ["sun", "leaf"] }, { connect: ["drop", "leaf"], bow: 0 }, { connect: ["leaf", "sugar"] },
    { pen: "black" }, { draw: "person", size: 130, at: [900, 660] }, { draw: "house", size: 125, at: [1050, 660] },
    { pen: "orange" }, { draw: "lamp", size: 125, at: [1235, 655] }, { draw: "star", size: 95, at: [1370, 675] },
    { pen: "red" }, { draw: "heart", size: 95, at: [1480, 675] }, { connect: ["sugar", "person"] },
  ]);
  return { w: b.width, h: b.height, strokes: b.strokes };
}

/** An SVG in which a mask as wide as the ink runs along each stroke and uncovers it. */
function animatedSvg({ w, h, strokes }) {
  const paths = strokes.map((s, i) => {
    const line = s.points.map(([px, py], k) => `${k ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join("");
    const [t0, t1] = [s.points[0][3], s.points[s.points.length - 1][3]];
    return `<mask id="m${i}" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><path d="${line}" pathLength="1" fill="none" stroke="#fff" stroke-width="${(s.width * 2.4).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 2" class="p" style="animation-delay:${t0.toFixed(2)}s;animation-duration:${Math.max(0.03, t1 - t0).toFixed(2)}s"/></mask><path d="${outlinePath(s)}" fill="${s.ink}" mask="url(#m${i})"/>`;
  });
  const css = "<style>.p{stroke-dashoffset:1.1;animation:w linear both}@keyframes w{from{stroke-dashoffset:1.1}to{stroke-dashoffset:0}}@media (prefers-reduced-motion:reduce){.p{animation:none;stroke-dashoffset:0}}</style>";
  return page(w, h, css + paths.join("\n"));
}

/** The same as a GIF, written with the app's own GIF encoder. */
async function animatedGif({ w, h, strokes }, { fps = 12, fast = 2, hold = 2 } = {}) {
  const { createGifEncoder } = await import("../../../app/src/scene/gif.js");
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const paper = [253, 252, 248];
  const cover = new Float32Array(w * h); // how much ink covers each pixel
  const frame = new Uint8ClampedArray(w * h * 4);
  const clear = () => {
    cover.fill(0);
    for (let i = 0; i < w * h; i++) frame.set([...paper, 255], i * 4);
  };
  const radius = (s, p) => (s.width / 2) * (0.35 + 1.3 * p[2]);
  /** Draws one short piece of a stroke: a line that is thicker at one end. */
  const draw = ({ s, a, b }) => {
    const [ra, rb] = [radius(s, a), radius(s, b)];
    const r = Math.max(ra, rb) + 1;
    const ink = rgb(s.ink);
    const len = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1e-9;
    for (let py = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)); py <= Math.min(h - 1, Math.max(a[1], b[1]) + r); py++) {
      for (let px = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)); px <= Math.min(w - 1, Math.max(a[0], b[0]) + r); px++) {
        const k = Math.max(0, Math.min(1, ((px + 0.5 - a[0]) * (b[0] - a[0]) + (py + 0.5 - a[1]) * (b[1] - a[1])) / len));
        const d = Math.hypot(px + 0.5 - a[0] - k * (b[0] - a[0]), py + 0.5 - a[1] - k * (b[1] - a[1]));
        const c = Math.round(Math.max(0, Math.min(1, ra + (rb - ra) * k - d + 0.5)) * 6) / 6;
        const at = py * w + px;
        if (c <= cover[at]) continue;
        cover[at] = c;
        for (let i = 0; i < 3; i++) frame[at * 4 + i] = paper[i] * (1 - c) + ink[i] * c;
      }
    }
  };
  const pieces = strokes.flatMap((s) => s.points.slice(1).map((b, i) => ({ s, a: s.points[i], b }))).sort((p, q) => p.b[3] - q.b[3]);
  const gif = createGifEncoder(w, h, { fps, paletteFrames: 1 });
  clear();
  pieces.forEach(draw);
  gif.add(frame); // first the finished board: it fixes the palette and is what programs show that do not play GIFs
  clear();
  const total = (endOf(strokes) / fast + hold) * fps;
  for (let f = 0, next = 0; f < total; f++) {
    for (; next < pieces.length && pieces[next].b[3] <= (f / fps) * fast; next++) draw(pieces[next]);
    gif.add(frame);
  }
  return gif.finish();
}

const signs = signsScene();
writeFileSync(join(out, "explain-signs.svg"), page(signs.w, signs.h, signs.strokes.map((s) => strokesSvg([s], s.ink)).join("\n")));

for (const [name, scene, fast] of [["handwriting-live", liveScene(), 2], ["explain-symmetry", symmetryScene(), 1]]) {
  writeFileSync(join(out, `${name}.svg`), animatedSvg(scene));
  if (process.argv.includes("--gif")) writeFileSync(join(out, `${name}.gif`), await animatedGif(scene, { fast }));
  console.log(`${name}: ${endOf(scene.strokes).toFixed(1)} s of writing, ${scene.strokes.length} strokes`);
}
