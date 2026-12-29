// Pictures of the handwriting prototype: `node scripts/prototypes/handwriting/preview.mjs [out folder]`
//   handwriting-hands.svg   the German sentence in three hands, each written twice, and an English line with more letters
//   handwriting-live.svg    the pen writing, as an animated SVG (plays in every browser)
//   handwriting-live.gif    with --gif: the same at twice the speed, for programs that cannot play SVG
//                           (every picture is stored whole; an optimizer makes the file about 20 times smaller)
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { write, HANDS } from "./engine.mjs";
import { strokesSvg, outlinePath, page } from "./svg.mjs";

const out = resolve(process.argv[2] || "docs/concepts/images");
mkdirSync(out, { recursive: true });
const DE = "Heute lernen wir, wie Pflanzen aus Licht Zucker machen.";
const EN = "Today we learn how plants turn light into sugar. Süß, größer, Äpfel, Öl, Übung: 6 CO₂ + 6 H₂O → Zucker";
const label = (x, y, text) => `<text x="${x}" y="${y}" font-family="system-ui, sans-serif" font-size="15" fill="#7a7f8c">${text}</text>`;

let y = 40;
let body = "";
for (const hand of Object.keys(HANDS)) {
  body += label(40, y - 14, `${HANDS[hand].name}: twice the same sentence, then English, umlauts and digits`);
  y += 6;
  for (const seed of [1, 2]) {
    const r = write(DE, { hand, seed, size: 28, x: 40, y });
    body += strokesSvg(r.strokes);
    y += 28 * 3.35;
  }
  const r = write(EN, { hand, seed: 3, size: 21, x: 40, y, width: 1530 });
  body += strokesSvg(r.strokes, "#2b57b8");
  y += r.h + 44;
}
writeFileSync(join(out, "handwriting-hands.svg"), page(1600, y, body));

// The pen writing: three hands in three rows at the same time, at the speed of a person.
const LIVE = [DE, "Süße Äpfel, grüne Blätter und großes Glück: H₂O + CO₂", "Today we learn how plants turn light into sugar → food"];
const rows = Object.keys(HANDS).map((hand, i) => write(LIVE[i], { hand, seed: 5 + i, size: 20, x: 30, y: 6 + i * 84 }));
const W = 1080;
const H = 264;
const parts = [];
for (const r of rows) for (const s of r.strokes) {
  const t0 = s.points[0][3];
  const t1 = s.points[s.points.length - 1][3];
  parts.push({ s, t0, t1 });
}
const total = Math.max(...rows.map((r) => r.duration)) + 1.5;
// a clip line as wide as the ink runs along the stroke and uncovers it
let id = 0;
const live = parts.map(({ s, t0, t1 }) => {
  const line = s.points.map(([x, py], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${py.toFixed(1)}`).join("");
  const n = `m${id++}`;
  const wide = s.width * 2.4;
  return `<mask id="${n}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><path d="${line}" pathLength="1" fill="none" stroke="#fff" stroke-width="${wide.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 2" class="p" style="animation-delay:${t0.toFixed(2)}s;animation-duration:${Math.max(0.03, t1 - t0).toFixed(2)}s"/></mask><path d="${outlinePath(s)}" fill="#1d2433" mask="url(#${n})"/>`;
});
const css = `<style>.p{stroke-dashoffset:1.1;animation:w linear both}@keyframes w{from{stroke-dashoffset:1.1}to{stroke-dashoffset:0}}@media (prefers-reduced-motion:reduce){.p{animation:none;stroke-dashoffset:0}}</style>`;
writeFileSync(join(out, "handwriting-live.svg"), page(W, H, css + live.join("\n")));

// The same as a GIF, at twice the speed, written with the app's own GIF encoder.
if (process.argv.includes("--gif")) {
  const { createGifEncoder } = await import("../../../app/src/scene/gif.js");
  const FPS = 12;
  const FAST = 2;
  const shade = new Float32Array(W * H); // how much ink covers each pixel
  /** Draws the ink of one short piece of a stroke: a line that is thicker at one end. */
  const ink = (a, b, ra, rb) => {
    const r = Math.max(ra, rb) + 1;
    const len = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1e-9;
    for (let py = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)); py <= Math.min(H - 1, Math.max(a[1], b[1]) + r); py++) {
      for (let px = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)); px <= Math.min(W - 1, Math.max(a[0], b[0]) + r); px++) {
        const k = Math.max(0, Math.min(1, ((px + 0.5 - a[0]) * (b[0] - a[0]) + (py + 0.5 - a[1]) * (b[1] - a[1])) / len));
        const d = Math.hypot(px + 0.5 - a[0] - k * (b[0] - a[0]), py + 0.5 - a[1] - k * (b[1] - a[1]));
        const cover = Math.max(0, Math.min(1, ra + (rb - ra) * k - d + 0.5));
        if (cover > shade[py * W + px]) shade[py * W + px] = cover;
      }
    }
  };
  const radius = (s, p) => (s.width / 2) * (0.35 + 1.3 * p[2]);
  const pieces = parts.flatMap(({ s }) => s.points.slice(1).map((p, i) => ({ s, a: s.points[i], b: p }))).sort((p, q) => p.b[3] - q.b[3]);
  const gif = createGifEncoder(W, H, { fps: FPS, paletteFrames: 1 });
  const frame = new Uint8ClampedArray(W * H * 4);
  const paint = () => {
    for (let i = 0; i < shade.length; i++) {
      const k = Math.round(shade[i] * 7) / 7;
      for (let c = 0; c < 3; c++) frame[i * 4 + c] = [253, 252, 248][c] * (1 - k) + [29, 36, 51][c] * k;
      frame[i * 4 + 3] = 255;
    }
    gif.add(frame);
  };
  const all = () => pieces.forEach(({ s, a, b }) => ink(a, b, radius(s, a), radius(s, b)));
  all();
  paint(); // first the finished text: it fixes the palette and is what a program shows that does not play GIFs
  shade.fill(0);
  let next = 0;
  for (let f = 0; f / FPS < total / FAST; f++) {
    for (; next < pieces.length && pieces[next].b[3] <= (f / FPS) * FAST; next++) ink(pieces[next].a, pieces[next].b, radius(pieces[next].s, pieces[next].a), radius(pieces[next].s, pieces[next].b));
    paint();
  }
  writeFileSync(join(out, "handwriting-live.gif"), gif.finish());
}
console.log(rows.map((r) => `${r.duration.toFixed(1)} s`).join(", "));
