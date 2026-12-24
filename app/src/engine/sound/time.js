// Musical time of a Sound document (docs/adr/0044-sound-engine.md, docs/concepts/sound-studio.md §5). Pure.
//
// Three units, and one place that converts between them:
//   tick    whole number, PPQ (960) per quarter note. "Beat" always means a quarter note, whatever the meter says.
//   frame   whole number, one sample at the document's rate (`model.rate`), counted from the start of the song
//   bar     a number counted from 0, whole at bar lines (2.5 is the middle of the third bar)
// Offsets inside an audio file are samples of that file (`sources[id].rate`), see `fileFrames`.
//
// The tempo holds from its `at` to the next entry (steps, no ramps in schema 1), so a position is a sum of straight
// parts. Positions are rounded once, at the end: errors never add up. Every tick is longer than one frame within the
// limits of the model (bpm and rate), so framesToTicks(ticksToFrames(t)) === t.
//
// Public API (`song` is a model or anything with { tempo, meter, rate })
//   ticksToFrames(song, ticks) → frames         framesToTicks(song, frames) → ticks
//   barsToTicks(song, bars) → ticks             ticksToBars(song, ticks) → bars
//   ticksToBeats(song, ticks) → { bar, beat, tick } counted from 1, 1 and 0 for display; beats of the meter
//   formatBars(song, ticks) → "5.3.02"          formatClock(frames, rate) → "00:01:04.250"
//   tempoAt(song, ticks) → bpm                  meterAt(song, ticks) → { at, num, den }     barTicks(meter)
//   framesBetween(song, at, len) → frames       length of a tick range that starts at `at`
//   fileFrames(frames, rate, fileRate)          document frames as samples of a file (and back with the rates swapped)
//   tempoSegments(song) → [{ tick, frame, bpm }]

export const PPQ = 960;
/** Ticks of a sixteenth note, the usual step of a pattern. */
export const STEP = PPQ / 4;

const cache = new WeakMap(); // tempo array → Map(rate → segments); arrays of a model never change in place

/** The straight parts of the tempo map; `frame` is not rounded here (sums stay exact until the end). */
function segments(song) {
  const tempo = song.tempo;
  let byRate = cache.get(tempo);
  if (!byRate) cache.set(tempo, (byRate = new Map()));
  let out = byRate.get(song.rate);
  if (out) return out;
  out = [];
  let frame = 0;
  tempo.forEach((e, i) => {
    if (i) frame += (e.at - tempo[i - 1].at) * out[i - 1].per;
    out.push({ tick: e.at, frame, bpm: e.bpm, per: (60 * song.rate) / (e.bpm * PPQ) });
  });
  byRate.set(song.rate, out);
  return out;
}

/** The last entry whose `key` is not after `x` (the first one for anything earlier). */
function entryAt(list, key, x) {
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid][key] <= x) lo = mid;
    else hi = mid - 1;
  }
  return list[lo];
}

export function ticksToFrames(song, ticks) {
  const s = entryAt(segments(song), "tick", ticks);
  return Math.round(s.frame + (ticks - s.tick) * s.per);
}

export function framesToTicks(song, frames) {
  const s = entryAt(segments(song), "frame", frames);
  return Math.round(s.tick + (frames - s.frame) / s.per);
}

export const framesBetween = (song, at, len) => ticksToFrames(song, at + len) - ticksToFrames(song, at);
export const tempoSegments = (song) => segments(song).map((s) => ({ tick: s.tick, frame: Math.round(s.frame), bpm: s.bpm }));
export const tempoAt = (song, ticks) => entryAt(song.tempo, "at", ticks).bpm;
export const meterAt = (song, ticks) => entryAt(song.meter, "at", ticks);

/** Ticks of one bar, and of one beat of the meter (an eighth in 6/8). */
export const barTicks = (m) => (m.num * 4 * PPQ) / m.den;
const beatTicks = (m) => (4 * PPQ) / m.den;

/** Meter changes stand on bar lines (validate.js checks it), so bars add up to whole numbers there. */
function meterBars(song) {
  let bar = 0;
  return song.meter.map((m, i) => {
    if (i) bar += (m.at - song.meter[i - 1].at) / barTicks(song.meter[i - 1]);
    return { ...m, bar };
  });
}

export function barsToTicks(song, bars) {
  const m = entryAt(meterBars(song), "bar", bars);
  return Math.round(m.at + (bars - m.bar) * barTicks(m));
}

export function ticksToBars(song, ticks) {
  const m = entryAt(meterBars(song), "at", ticks);
  return m.bar + (ticks - m.at) / barTicks(m);
}

export function ticksToBeats(song, ticks) {
  const m = entryAt(meterBars(song), "at", ticks);
  const rel = ticks - m.at;
  const bar = Math.floor(rel / barTicks(m));
  const rest = rel - bar * barTicks(m);
  const beat = Math.floor(rest / beatTicks(m));
  return { bar: Math.round(m.bar) + bar + 1, beat: beat + 1, tick: Math.round(rest - beat * beatTicks(m)) };
}

/** Bar, beat and hundredths of the beat, as the transport shows them. */
export function formatBars(song, ticks) {
  const { bar, beat, tick } = ticksToBeats(song, Math.max(0, ticks));
  const part = Math.floor((tick * 100) / beatTicks(meterAt(song, Math.max(0, ticks))));
  return `${bar}.${beat}.${String(part).padStart(2, "0")}`;
}

export function formatClock(frames, rate) {
  const ms = Math.floor((Math.max(0, frames) * 1000) / rate);
  const two = (n) => String(n).padStart(2, "0");
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, "0")}`;
}

/** Document frames as samples of a file with another rate. Swap the rates for the way back. */
export const fileFrames = (frames, rate, fileRate) => (rate === fileRate ? Math.round(frames) : Math.round((frames * fileRate) / rate));
