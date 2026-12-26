// The 64 boxes of the Sound page and where each one is in the five arrangements. Used by the page's script and by the
// site generator, which draws the same arrangements as pictures for readers without motion.
// Box i belongs to instrument r = i >> 4 (kick, snare, hat, tone) and step c = i & 15.

const X = 1;
const o = 0;
export const BEAT = [
  [X, o, o, o, X, o, o, X, X, o, o, o, X, o, o, o],
  [o, o, o, o, X, o, o, o, o, o, o, o, X, o, o, X],
  [X, o, X, o, X, o, X, o, X, o, X, o, X, X, X, o],
  [X, o, o, X, o, o, X, o, o, X, o, X, o, o, X, o],
];
/** Scale steps of the melody (null: silence), and the bass below it. */
export const TUNE = [0, null, 2, 4, null, 4, 5, null, 7, null, 5, 4, null, 2, 1, null];
export const BASS = [0, null, null, 0, null, null, 3, null, 3, null, null, 4, null, null, 4, null];
/** How loud each of the 64 slices of the spoken sentence is; 0 is a pause. */
export const VOICE = [3, 6, 8, 5, 7, 4, 6, 2, 0, 0, 0, 0, 0, 4, 8, 6, 9, 5, 7, 3, 5, 0, 0, 0, 0, 0, 0, 0, 3, 7, 9, 8, 6, 7, 4, 6, 8, 5, 2, 0, 0, 0, 0, 0, 5, 8, 6, 9, 7, 5, 8, 6, 4, 7, 3, 2, 0, 0, 0, 0, 0, 0, 4, 2];
export const INKS = ["#f2785c", "#e0b98a", "#5fcfb4", "#9d8cf8"];
export const NAMES = ["pads", "steps", "notes", "speech", "song"];

/** [x, y, w, h, filled 0..1, opacity] of box i in an arrangement, in a field 1000 wide and 560 high. */
export function box(name, i) {
  const r = i >> 4;
  const c = i & 15;
  if (name === "pads") { // four boxes lie on each other and make one pad
    const hit = BEAT[0][c] || BEAT[1][c] || BEAT[3][c];
    return [500 - 262 + (c & 3) * 134, 14 + (c >> 2) * 134, 122, 122, r === 0 ? (hit ? 1 : 0) : 0, r === 0 ? 1 : 0];
  }
  if (name === "steps") return [20 + c * 60 + (c >> 2) * 4, 60 + r * 112, 50, 92, BEAT[r][c], 1];
  if (name === "notes") {
    if (r === 3) return TUNE[c] === null ? [20 + c * 60, 300, 50, 4, 0, 0] : [20 + c * 60, 250 - TUNE[c] * 28, 56, 22, 1, 1];
    if (r === 0) return BASS[c] === null ? [20 + c * 60, 400, 50, 4, 0, 0] : [20 + c * 60, 400 - BASS[c] * 14, 116, 22, 1, 1];
    return [20 + c * 60, r === 1 ? 470 : 510, 50, 14, BEAT[r][c], 0.7];
  }
  if (name === "speech") { // the slices in order, the pauses as thin outlines
    const v = VOICE[i];
    const h = v ? 40 + v * 44 : 90;
    return [16 + i * 15.2, 280 - h / 2, 11, h, v ? 1 : 0, 1];
  }
  // song: drums, bass, melody as clips of boxes; the voice has lost its pauses
  if (r < 2) return [20 + c * 60, 40 + r * 62, 59, 48, BEAT[r][c] ? 1 : 0.35, 1];
  if (r === 2) return TUNE[c] === null ? [20 + c * 60, 230, 59, 10, 0.35, 1] : [20 + c * 60, 262 - TUNE[c] * 13, 59, 14, 1, 1];
  const h = 24 + VOICE.filter(Boolean)[c * 2] * 13;
  return [20 + c * 60, 440 - h / 2, 40, h, 1, 1];
}
