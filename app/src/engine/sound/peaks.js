// Peaks of a sound file for drawing waveforms. Pure; peaks are a cache and never part of the document.
//
//   buildPeaks(channels, { base }?) → peaks           lowest and highest value of every `base` samples of all channels
//                                                     together, and of coarser pieces above them (a pyramid)
//   peakRange(peaks, from, to) → [low, high]          between two samples, −1 … 1; about 32 values are read at any zoom
export const BASE = 64;
const GROW = 8;
const FULL = 32767;

export function buildPeaks(channels, { base = BASE } = {}) {
  const frames = channels.reduce((n, c) => Math.max(n, c.length), 0);
  const n = Math.ceil(frames / base);
  const first = new Int16Array(2 * n);
  for (let i = 0; i < n; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of channels)
      for (let k = i * base, end = Math.min(c.length, k + base); k < end; k++) {
        const x = c[k];
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
    // damaged files can hold anything
    first[2 * i] = Math.round(Math.max(-1, Math.min(1, Number.isFinite(lo) ? lo : 0)) * FULL);
    first[2 * i + 1] = Math.round(Math.max(-1, Math.min(1, Number.isFinite(hi) ? hi : 0)) * FULL);
  }
  const levels = [{ size: base, data: first }];
  while (levels.at(-1).data.length > 2 * GROW) {
    const { size, data } = levels.at(-1);
    const m = Math.ceil(data.length / 2 / GROW);
    const next = new Int16Array(2 * m);
    for (let i = 0; i < m; i++) [next[2 * i], next[2 * i + 1]] = scan(data, i * GROW, Math.min(data.length / 2, (i + 1) * GROW));
    levels.push({ size: size * GROW, data: next });
  }
  return { frames, levels };
}

function scan(data, from, to) {
  let lo = data[2 * from];
  let hi = data[2 * from + 1];
  for (let i = from + 1; i < to; i++) {
    if (data[2 * i] < lo) lo = data[2 * i];
    if (data[2 * i + 1] > hi) hi = data[2 * i + 1];
  }
  return [lo, hi];
}

export function peakRange({ frames, levels }, from, to) {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(frames, Math.max(from, to));
  if (b <= a) return [0, 0];
  let level = levels[0];
  for (const l of levels) if (l.size * 4 <= b - a) level = l;
  const first = Math.floor(a / level.size);
  const [lo, hi] = scan(level.data, first, Math.max(first + 1, Math.min(level.data.length / 2, Math.ceil(b / level.size))));
  return [lo / FULL, hi / FULL];
}
