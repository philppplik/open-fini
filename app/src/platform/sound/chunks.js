// Which pieces of the recordings a stretch of a song needs. The engine holds only what sounds soon.

/** Frames of one piece (engines/crates/of-sound/src/bank.rs). */
export const CHUNK = 65536;
const MARGIN = 6000; // frames around a clip that a changed speed or length reads as well

/** The pieces needed between two frames of the song: Map "index/source" → { source, index }; source: index in the plan. */
export function neededChunks(plan, from, to, into = new Map()) {
  const add = (source, a, b) => {
    const last = Math.min(plan.sources[source].frames, b);
    for (let i = Math.floor(Math.max(0, a) / CHUNK); i * CHUNK < last; i++) into.set(`${i}/${source}`, { source, index: i });
  };
  for (const c of plan.clips) {
    if (c.at >= to) break; // sorted by position
    if (c.at + c.len <= from) continue;
    const s = plan.sources[c.source];
    const step = ((s.rate / plan.rate) * c.speed) / c.stretch;
    const a = (Math.max(from, c.at) - c.at) * step;
    const b = (Math.min(to, c.at + c.len) - c.at) * step;
    const margin = c.speed === 1 && c.stretch === 1 && c.semitones === 0 && s.rate === plan.rate ? 256 : MARGIN * Math.max(1, step);
    if (c.reverse) add(c.source, c.in + c.frames - b - margin, c.in + c.frames - a + margin);
    else add(c.source, c.in + a - margin, c.in + b + margin);
  }
  // pads are short and can be hit at any time
  for (const n of plan.nodes) for (const p of n.pads) if (p.source >= 0) add(p.source, 0, plan.sources[p.source].frames);
  return into;
}

/** Sides the engine holds of a source. */
const sides = (s) => Math.max(1, Math.min(2, s.channels));

/** One piece as the engine wants it: all frames of the left side, then of the right one. `channels`: the whole file. */
export function planarChunk(source, channels, index) {
  const n = Math.min(CHUNK, source.frames - index * CHUNK);
  const count = sides(source);
  const out = new Float32Array(n * count);
  for (let c = 0; c < count; c++) out.set(channels[Math.min(c, channels.length - 1)].subarray(index * CHUNK, index * CHUNK + n), c * n);
  return out;
}

/** More than two channels as left and right (ITU-R BS.775: center and surround at −3 dB, no deep channel). */
export function toStereo(channels) {
  if (channels.length <= 2) return channels;
  const k = Math.SQRT1_2;
  const [l, r, c] = channels;
  const [sl, sr] = channels.length >= 6 ? channels.slice(4) : channels.length === 5 ? channels.slice(3) : [channels[3], channels[3]];
  const mix = (a, s) => a.map((x, i) => x + k * c[i] + (s ? k * s[i] : 0));
  return [mix(l, sl), mix(r, sr)];
}
