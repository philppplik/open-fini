// How a built-in pattern is written down: one line of text per drum, sixteen characters per bar. All of them were written
// for OpenFini; they are the common figures of a style, not transcriptions of a recording.
//
//   beats(style, kit, [[name, bpm, swing, { <row>: text }, { humanize?, step? }?], …]) → patterns
//        text   X loud · x normal · o soft · 2 3 4 a roll of that many hits · ? a soft hit every other time · . nothing
//               spaces are only there to read the beats
//        row    one letter for a place of the kit (ROWS)
import { STEP } from "../../../engine/sound/time.js";

/** Letter → note (kits/kit.js ▸ PLACES). */
export const ROWS = Object.freeze({ k: 36, r: 37, s: 38, c: 39, g: 40, l: 41, h: 42, e: 43, a: 44, m: 45, o: 46, b: 47, t: 48, z: 49, p: 50, d: 51 });
const LOUD = { X: 118, x: 96, o: 62, 2: 88, 3: 90, 4: 92, "?": 68 };

export const beats = (style, kit, list) =>
  list.map(([name, bpm, swing, rows, { humanize, step = STEP } = {}]) => {
    let steps = 0;
    const lanes = {};
    for (const [row, text] of Object.entries(rows)) {
      const marks = [...text.replace(/ /g, "")];
      steps = Math.max(steps, marks.length);
      lanes[ROWS[row]] = marks.flatMap((c, i) => (LOUD[c] ? [[i * step, LOUD[c], ...(/\d/.test(c) ? [{ repeats: Number(c) }] : c === "?" ? [{ chance: 0.5 }] : [])]] : []));
    }
    return Object.freeze({ id: `${style}/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, style, kit, bpm, pattern: { len: steps * step, swing, ...(step !== STEP && { step }), ...(humanize && { humanize }), lanes } });
  });
