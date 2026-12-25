// What can be measured in recorded sound: levels, pauses, loudness (ITU-R BS.1770), spectrum, onsets, tempo and beats.
// Pure functions on Float32Array samples; Scene Studio (scene/analysis.js) and the worker pool use them too.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const r3 = (v) => Math.round(v * 1000) / 1000;

/** Average of the channels (Float32Array[]) as one Float32Array. */
export function mixMono(channels) {
  const list = channels.filter(Boolean);
  if (!list.length) return new Float32Array(0);
  if (list.length === 1) return list[0];
  const n = Math.min(...list.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of list) for (let i = 0; i < n; i++) out[i] += c[i];
  for (let i = 0; i < n; i++) out[i] /= list.length;
  return out;
}

/** Linear resampling (with box averaging when it shrinks by more than two). */
export function resample(samples, inRate, outRate) {
  if (inRate === outRate || !samples.length) return samples;
  const ratio = inRate / outRate;
  const n = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(n);
  if (ratio >= 2) {
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio);
      const b = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let s = 0;
      for (let j = a; j < b; j++) s += samples[j];
      out[i] = b > a ? s / (b - a) : 0;
    }
    return out;
  }
  for (let i = 0; i < n; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * (x - i0);
  }
  return out;
}

/** RMS level in dBFS per hop (default 20 ms hops, 40 ms windows); -100 for digital silence. */
export function levelsDb(samples, rate, { hop = 0.02, win = 0.04 } = {}) {
  const h = Math.max(1, Math.round(hop * rate));
  const w = Math.max(h, Math.round(win * rate));
  const n = Math.max(0, Math.ceil(samples.length / h));
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i * h + Math.floor(h / 2) - Math.floor(w / 2));
    const b = Math.min(samples.length, a + w);
    let s = 0;
    for (let j = a; j < b; j++) s += samples[j] * samples[j];
    const ms = b > a ? s / (b - a) : 0;
    db[i] = ms > 1e-10 ? Math.max(-100, 10 * Math.log10(ms)) : -100;
  }
  return { hop: h / rate, db };
}

export function percentile(arr, p) {
  if (!arr.length) return -100;
  const s = Float32Array.from(arr).sort();
  return s[clamp(Math.floor(p * (s.length - 1)), 0, s.length - 1)];
}

/** The threshold "auto" picks: 30 % of the way from the noise floor (15th percentile) to the loud parts (85th). */
export function autoThreshold(db) {
  const lo = percentile(db, 0.15);
  const hi = percentile(db, 0.85);
  return clamp(lo + (hi - lo) * 0.3, -60, -20);
}

/**
 * Silent ranges from a level curve: runs below `thresholdDb` ("auto" = autoThreshold) that last at least `minDur`
 * seconds. Each range is shrunk by `pad` seconds on the sides that touch sound, so cuts keep a little air.
 * @returns {{ ranges: [number, number][], threshold: number }}
 */
export function detectSilence({ hop, db }, { thresholdDb = "auto", minDur = 0.5, pad = 0.1, duration = db.length * hop } = {}) {
  const thr = thresholdDb === "auto" || !Number.isFinite(+thresholdDb) ? autoThreshold(db) : +thresholdDb;
  const ranges = [];
  let start = -1;
  const close = (i) => {
    let a = start * hop;
    let b = Math.min(duration, i * hop);
    if (b - a >= minDur) {
      if (a > 0) a += pad;
      if (b < duration - 1e-6) b -= pad;
      if (b > a) ranges.push([r3(a), r3(b)]);
    }
    start = -1;
  };
  for (let i = 0; i < db.length; i++) {
    if (db[i] < thr) {
      if (start < 0) start = i;
    } else if (start >= 0) close(i);
  }
  if (start >= 0) close(db.length);
  return { ranges, threshold: Math.round(thr * 10) / 10 };
}

// biquad coefficients of the BS.1770 K-weighting at any sample rate (pre-filter shelf and RLB high-pass)
function kWeighting(rate) {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf = { b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const hp = { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [shelf, hp];
}

function biquad(x, { b, a }) {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/**
 * Integrated loudness (LUFS, ITU-R BS.1770-4: K-weighting, 400 ms blocks with 75 % overlap, absolute gate -70 LUFS,
 * relative gate -10 LU) and the sample peak in dBFS. Channels are weighted 1 (mono or stereo).
 */
export function loudness(channels, rate) {
  const list = channels.filter(Boolean);
  const n = list.length ? Math.min(...list.map((c) => c.length)) : 0;
  let peak = 0;
  for (const c of list) for (let i = 0; i < n; i++) {
    const v = c[i] < 0 ? -c[i] : c[i];
    if (v > peak) peak = v;
  }
  const filters = kWeighting(rate);
  const weighted = list.map((c) => filters.reduce((x, f) => biquad(x, f), c.subarray ? c.subarray(0, n) : c));
  const block = Math.round(0.4 * rate);
  const step = Math.round(0.1 * rate);
  const z = [];
  for (let s = 0; s + block <= n; s += step) {
    let sum = 0;
    for (const w of weighted) {
      let e = 0;
      for (let i = s; i < s + block; i++) e += w[i] * w[i];
      sum += e / block;
    }
    z.push(sum);
  }
  const lufs = (ms) => -0.691 + 10 * Math.log10(ms);
  const above = z.filter((v) => v > 0 && lufs(v) > -70);
  let integrated = -70;
  if (above.length) {
    const rel = lufs(above.reduce((a, v) => a + v, 0) / above.length) - 10;
    const gated = above.filter((v) => lufs(v) > rel);
    if (gated.length) integrated = lufs(gated.reduce((a, v) => a + v, 0) / gated.length);
  }
  return { integrated: Math.round(Math.max(-70, integrated) * 10) / 10, peak: Math.round((peak > 1e-5 ? 20 * Math.log10(peak) : -100) * 10) / 10 };
}

/** In-place radix-2 FFT of (re, im); the length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/**
 * Onset strength per hop: spectral flux of the log-compressed magnitude spectrum (Hann window), half-wave rectified
 * and normalized to a maximum of 1.
 * @returns {{ hop: number, env: Float32Array }} hop in seconds
 */
export function onsetEnvelope(samples, rate, { size = 1024, hop = 512 } = {}) {
  const frames = Math.max(0, Math.floor((samples.length - size) / hop) + 1);
  const env = new Float32Array(frames);
  const win = new Float32Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  let prev = new Float32Array(size / 2);
  let cur = new Float32Array(size / 2);
  let max = 0;
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    for (let i = 0; i < size; i++) {
      re[i] = samples[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    for (let k = 1; k < size / 2; k++) {
      cur[k] = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const d = cur[k] - prev[k];
      if (d > 0 && f > 0) flux += d;
    }
    env[f] = flux;
    if (flux > max) max = flux;
    [prev, cur] = [cur, prev];
  }
  if (max > 0) for (let i = 0; i < frames; i++) env[i] /= max;
  return { hop: hop / rate, env };
}

/** Onset times: local maxima of the envelope above its moving mean plus `delta`, at least `minGap` seconds apart. */
export function pickOnsets({ hop, env }, { win = 0.3, delta = 0.07, minGap = 0.08 } = {}) {
  const w = Math.max(1, Math.round(win / hop));
  const gap = Math.max(1, Math.round(minGap / hop));
  const out = [];
  let last = -Infinity;
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    let s = 0;
    let c = 0;
    let isMax = true;
    for (let j = Math.max(0, i - w); j <= Math.min(env.length - 1, i + w); j++) {
      s += env[j];
      c++;
      if (env[j] > env[i] && Math.abs(j - i) <= gap) isMax = false;
    }
    if (isMax && env[i] > s / c + delta && i - last >= gap) {
      out.push(r3(i * hop));
      last = i;
    }
  }
  return out;
}

/**
 * Tempo from the autocorrelation of the onset envelope between `min` and `max` BPM, weighted toward 120 BPM (a
 * log-Gaussian prior) so octave errors stay rare.
 * @returns {{ bpm: number, period: number, confidence: number }} period in hops
 */
export function estimateTempo({ hop, env }, { min = 60, max = 180 } = {}) {
  const n = env.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += env[i];
  mean /= n || 1;
  const x = Float32Array.from(env, (v) => v - mean);
  const lo = Math.max(1, Math.floor(60 / max / hop));
  const hi = Math.min(n - 1, Math.ceil(60 / min / hop));
  let zero = 0;
  for (let i = 0; i < n; i++) zero += x[i] * x[i];
  let best = 0;
  let bestLag = 0;
  let bestRaw = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += x[i] * x[i - lag];
    const bpm = 60 / (lag * hop);
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    if (s * prior > best) {
      best = s * prior;
      bestLag = lag;
      bestRaw = s;
    }
  }
  if (!bestLag) return { bpm: 0, period: 0, confidence: 0 };
  // refine the lag with a parabola through the neighbors
  const ac = (lag) => {
    let s = 0;
    for (let i = lag; i < n; i++) s += x[i] * x[i - lag];
    return s;
  };
  const a = ac(bestLag - 1);
  const b = bestRaw;
  const c = ac(bestLag + 1);
  const shift = a - 2 * b + c ? clamp((0.5 * (a - c)) / (a - 2 * b + c), -0.5, 0.5) : 0;
  const period = bestLag + shift;
  return { bpm: Math.round((60 / (period * hop)) * 10) / 10, period, confidence: Math.round(clamp(zero ? bestRaw / zero : 0, 0, 1) * 100) / 100 };
}

/**
 * Beat times by dynamic programming (Ellis 2007): each beat maximizes onset strength plus the best predecessor about
 * one period earlier, penalized by how far the gap is from the period (log-squared, `tightness`).
 */
export function trackBeats({ hop, env }, period, { tightness = 100 } = {}) {
  const n = env.length;
  if (!(period > 1) || n < 2) return [];
  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let p = t - hi; p <= t - lo; p++) {
      if (p < 0) continue;
      const v = score[p] - tightness * Math.log((t - p) / period) ** 2;
      if (arg < 0 || v > best) {
        best = v;
        arg = p;
      }
    }
    score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // start from the best score in the last period
  let t = n - 1;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) if (score[i] > score[t]) t = i;
  const beats = [];
  while (t >= 0) {
    beats.push(r3(t * hop));
    t = back[t];
  }
  return beats.reverse();
}

/**
 * Everything the audio tools store for one media item, from its channels.
 * @returns {{ silence, loudness, beats, duration }}
 */
export function analyzeAudio(channels, rate, { thresholdDb = "auto", minSilence = 0.5, pad = 0.1, beats = true } = {}) {
  const mono = mixMono(channels);
  const duration = mono.length / rate;
  const lv = levelsDb(mono, rate);
  const sil = detectSilence(lv, { thresholdDb, minDur: minSilence, pad, duration });
  const loud = loudness(channels, rate);
  let beatInfo = null;
  if (beats && duration >= 2) {
    const lowRate = Math.min(rate, 22050);
    const low = resample(mono, rate, lowRate);
    const size = 2 ** Math.round(Math.log2(lowRate * 0.046)); // about 46 ms windows, half overlapping
    const env = onsetEnvelope(low, lowRate, { size, hop: size / 2 });
    const tempo = estimateTempo(env);
    beatInfo = { bpm: tempo.bpm, confidence: tempo.confidence, times: tempo.period ? trackBeats(env, tempo.period) : [], onsets: pickOnsets(env).slice(0, 5000) };
  }
  return { duration: r3(duration), silence: sil.ranges, loudness: { ...loud, threshold: sil.threshold }, ...(beatInfo ? { beats: beatInfo } : {}) };
}
