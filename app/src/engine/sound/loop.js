// The loop of a song: off, the whole song, or a part of it. Pure.
//
//   songRange(model) → { ticks: [0, end], frames: [0, end] }     the whole song as it is repeated: with notes up to the end
//                                                                of its last bar, so the beat never stumbles; a song of
//                                                                recordings only to the last sample; an empty one four bars
//   loopFrames(model, mode, part) → [from, to] | null            what the engine turns in
//   nextLoop(model, mode, part) → mode                           what one more press on the button gives: off → song → part →
//                                                                off; the part is left out when there is none, or it is the whole song
//
// The saved loop (model.loop, optional) remembers `at` and `len` of the part also while it is off or the song is repeated.
import { STEP, barTicks, barsToTicks, framesToTicks, meterAt, ticksToBars, ticksToFrames } from "./time.js";
import { songLength } from "./plan.js";

export const LOOP_MODES = Object.freeze(["off", "song", "part"]);

export function songRange(model) {
  const length = songLength(model);
  const end = framesToTicks(model, length);
  if (!length) {
    const four = 4 * barTicks(meterAt(model, 0));
    return { ticks: [0, four], frames: [0, ticksToFrames(model, four)] };
  }
  if (!Object.values(model.clips).some((c) => c.type === "pattern")) return { ticks: [0, end], frames: [0, length] };
  // a recording may end a moment after the bar line without adding a whole bar of silence
  const bars = ticksToBars(model, end);
  const near = Math.round(bars);
  const over = end - barsToTicks(model, near);
  const to = barsToTicks(model, near > 0 && Math.abs(over) <= STEP / 2 ? near : Math.ceil(bars));
  return { ticks: [0, to], frames: [0, ticksToFrames(model, to)] };
}

export function loopFrames(model, mode, part) {
  if (mode === "song") return songRange(model).frames;
  return mode === "part" && part ? part.map((x) => ticksToFrames(model, x)) : null;
}

export function nextLoop(model, mode, part) {
  if (mode === "part") return "off";
  if (mode !== "song") return "song";
  const [, end] = songRange(model).ticks;
  return part && !(part[0] === 0 && part[1] === end) ? "part" : "off";
}
