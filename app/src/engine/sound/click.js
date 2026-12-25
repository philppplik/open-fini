// The metronome. Pure: a hidden track for the plan that is played, so every click is exact to the sample, follows each
// change of tempo and meter and stays in time in loops. It is never part of the document or of an export.
//
//   withClick(model, bars = 8) → model      a click on every beat, a higher one on the first, for the length of the song
//                                           and at least `bars`
import { MASTER, nextOrd, defaultsOf } from "./model.js";
import { barTicks, framesToTicks, PPQ } from "./time.js";
import { songLength } from "./plan.js";

export const CLICK = "metronome-click";

export function withClick(model, bars = 8) {
  const end = Math.max(framesToTicks(model, songLength(model)), bars * barTicks(model.meter[0]));
  const patterns = { ...model.patterns };
  const clips = { ...model.clips };
  model.meter.forEach((m, i) => {
    const to = Math.min(end, model.meter[i + 1]?.at ?? end);
    if (to <= m.at) return;
    const beat = (4 * PPQ) / m.den;
    const id = `${CLICK}-${i}`;
    // a swing of exactly one half: clicks never lean
    patterns[id] = { len: barTicks(m), swing: 0.5, lanes: { 76: [[0, 110]], ...(m.num > 1 && { 77: Array.from({ length: m.num - 1 }, (_, k) => [(k + 1) * beat, 80]) }) } };
    clips[id] = { ...defaultsOf("clip", "pattern"), track: CLICK, at: m.at, len: to - m.at, pattern: id };
  });
  const pad = (tune) => ({ voice: "rim", tune, choke: 0 });
  return {
    ...model,
    patterns,
    clips,
    instruments: { ...model.instruments, [`${CLICK}-kit`]: { type: "drums", params: {}, pads: { 76: pad(12), 77: pad(5) } } },
    tracks: { ...model.tracks, [CLICK]: { ...defaultsOf("track", "pattern"), name: "", ord: nextOrd(model), inst: `${CLICK}-kit`, gain: -6, out: MASTER } },
  };
}
