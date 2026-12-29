// The horizontal axis of a timeline for sound: positions, the lines of the ruler, snapping and zoom. Pure.
//
//   makeAxis(song) → axis          `song` has { tempo, meter, rate, start }. One unit is a tick, so all bars are equally
//                                  wide; in speech, which has no bars, it is a frame of the song
//       axis.musical               axis.toFrames(u) / axis.fromFrames(frames)       not rounded: a clip stands where it sounds
//       axis.toTicks(u) / axis.fromTicks(ticks)       whole ticks                   axis.format(u) → "5.3.00" or a clock time
//   rulerLines(song, axis, from, to, zoom) → [{ u, level, label? }]     level 0: bars (or numbered times), 1: beats, 2: finer
//   finestStep(song, axis, u, zoom) → distance of the finest lines the ruler shows there
//   gridAt(song, axis, u, step) → the nearest line of a grid of `step` units, counted from the last change of meter
//   snap(u, points, reach) → { u, hit }                 the nearest of `points` within `reach`; `hit` is null when none is
//   zoomAt({ zoom, scroll }, next, x) → { zoom, scroll }          keeps what is under the pixel `x` in its place
import { PPQ, barTicks, formatBars, formatClock, framesToTicks, meterAt, tempoSegments, ticksToBars, ticksToBeats, ticksToFrames } from "../../engine/sound/time.js";

const segmentAt = (list, key, x) => {
  let i = 0;
  while (i + 1 < list.length && list[i + 1][key] <= x) i++;
  return list[i];
};

export function makeAxis(song) {
  if (song.start === "speech")
    return { musical: false, toFrames: (u) => u, fromFrames: (f) => f, toTicks: (u) => framesToTicks(song, u), fromTicks: (n) => ticksToFrames(song, n), format: (u) => formatClock(u, song.rate) };
  const segments = tempoSegments(song);
  const per = (s) => (60 * song.rate) / (s.bpm * PPQ);
  return {
    musical: true,
    toFrames(u) {
      const s = segmentAt(segments, "tick", u);
      return s.frame + (u - s.tick) * per(s);
    },
    fromFrames(f) {
      const s = segmentAt(segments, "frame", f);
      return s.tick + (f - s.frame) / per(s);
    },
    toTicks: (u) => Math.round(u),
    fromTicks: (n) => n,
    format: (u) => formatBars(song, Math.round(u)),
  };
}

const LABEL = 54; // pixels between two numbers
const LINE = 11; // pixels between two lines
const SECONDS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

/** Distances of the three kinds of lines at a place, in units. */
function steps(song, axis, u, zoom) {
  if (!axis.musical) {
    const main = (SECONDS.find((s) => s * song.rate * zoom >= LABEL) || 3600) * song.rate;
    return { main, beat: main / 5, fine: 0 };
  }
  const m = meterAt(song, u);
  const bar = barTicks(m);
  let main = bar;
  while (main * zoom < LABEL) main *= 2;
  const beat = (4 * PPQ) / m.den;
  let fine = beat;
  while (fine > 15 && (fine / 2) * zoom >= LINE) fine /= 2;
  return { main, beat: beat * zoom >= LINE ? beat : main > bar && bar * zoom >= LINE ? bar : 0, fine: beat * zoom >= LINE && fine < beat ? fine : 0 };
}

export function finestStep(song, axis, u, zoom) {
  const s = steps(song, axis, u, zoom);
  return s.fine || s.beat || s.main;
}

export function gridAt(song, axis, u, step) {
  if (!step) return u;
  const from = axis.musical ? meterAt(song, Math.max(0, u)).at : 0;
  return Math.max(0, from + Math.round((u - from) / step) * step);
}

export function rulerLines(song, axis, from, to, zoom) {
  const out = [];
  const start = Math.max(0, from);
  if (!axis.musical) {
    const { main, beat } = steps(song, axis, 0, zoom);
    for (let i = Math.floor(start / beat); i * beat <= to && out.length < 4000; i++) out.push(i % 5 ? { u: i * beat, level: 1 } : { u: i * beat, level: 0, label: clock(i * beat, song.rate, main / song.rate) });
    return out;
  }
  // each stretch with one meter has lines of its own
  song.meter.forEach((m, i) => {
    const end = song.meter[i + 1]?.at ?? Infinity;
    if (end <= start || m.at > to) return;
    const s = steps(song, axis, m.at, zoom);
    const step = s.fine || s.beat || s.main;
    const bar = barTicks(m);
    const every = s.main / bar;
    const first = Math.round(ticksToBars(song, m.at));
    for (let n = Math.max(0, Math.floor((start - m.at) / step)); out.length < 4000; n++) {
      const rel = n * step;
      const u = m.at + rel;
      if (u >= end || u > to) break;
      if (rel % bar === 0) {
        const number = first + Math.round(rel / bar);
        out.push(number % every === 0 || rel === 0 ? { u, level: 0, label: String(number + 1) } : { u, level: 1 });
      } else if (s.beat && rel % s.beat === 0) {
        const { bar: b, beat } = ticksToBeats(song, u);
        out.push({ u, level: 1, ...(s.beat * zoom >= LABEL && { label: `${b}.${beat}` }) });
      } else out.push({ u, level: 2 });
    }
  });
  return out;
}

function clock(frames, rate, step) {
  const s = frames / rate;
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const rest = (s % 60).toFixed(digits).padStart(digits ? digits + 3 : 2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

export function snap(u, points, reach) {
  let hit = null;
  let best = reach;
  for (const p of points) {
    const d = Math.abs(p - u);
    if (d <= best) (best = d), (hit = p);
  }
  return { u: hit ?? u, hit };
}

export function zoomAt({ zoom, scroll }, next, x) {
  const u = (x + scroll) / zoom;
  return { zoom: next, scroll: Math.max(0, u * next - x) };
}
