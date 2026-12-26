// Lettering for the example files: text set in Domitian as outlines, so a file looks the same on a computer without the
// font. OpenFini's .ofini files name fonts but do not carry them.
import { readFileSync } from "node:fs";

const FONT = JSON.parse(readFileSync(new URL("./lettering.json", import.meta.url), "utf8"));
const r = (n) => Math.round(n * 100) / 100;

/** One line of text as path data. `x` is its left edge, middle or right edge by `align`; `y` is the baseline. */
export function outline(text, { x = 0, y = 0, size = 100, align = "left", track = 0 } = {}) {
  const k = size / 1000;
  const chars = [...text];
  let at = 0;
  const run = chars.map((c, i) => {
    const g = FONT.glyphs[c];
    if (!g) throw new Error(`lettering: no outline for "${c}"`);
    const spot = { d: g[1], at };
    at += g[0] + (FONT.kern[c + chars[i + 1]] ?? 0) + track;
    return spot;
  });
  const width = (at - track) * k;
  const x0 = x - (align === "center" ? width / 2 : align === "right" ? width : 0);
  const d = run.filter((s) => s.d).map((s) => place(s.d, x0 + s.at * k, y, k)).join("");
  return { d, width };
}

/** Moves and scales a glyph (absolute M L H V C Q Z, y up) into the page (y down). */
function place(d, dx, dy, k) {
  return d.replace(/([MLHVCQZ])([^MLHVCQZ]*)/g, (_, c, args) => {
    const n = (args.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (c === "H") return `H${r(dx + n[0] * k)}`;
    if (c === "V") return `V${r(dy - n[0] * k)}`;
    return c + n.map((v, i) => r(i % 2 ? dy - v * k : dx + v * k)).join(" ");
  });
}
