// Scene Studio footage analysis (docs/scene-studio.md ▸ Understanding footage). Pure: no DOM, no app state; runs in
// the worker pool (core/workers/jobs.js "scene.audio", "scene.shots") or in the calling thread, and is unit-tested in
// tests/scene/analysis.test.js. The browser side (decoding, seeking frames, speech engines) is scene/ai-runtime.js.
//
// Results are stored per media item in `model.analysis[<mediaId>]`, in SOURCE seconds of that item:
//   transcript { engine, lang, estimated, words: [{ t0, t1, w }], segments: [{ t0, t1, text }] }
//   shots      [{ t0, t1, score }]                 scene cuts found by the frame-difference detector
//   silence    [[t0, t1]]                          ranges quieter than the threshold (see detectSilence)
//   loudness   { integrated, peak, threshold }     LUFS (ITU-R BS.1770 gating), dBFS, the silence threshold used
//   beats      { bpm, times: [t], onsets: [t] }    tempo, beat grid (dynamic programming), onsets
//   notes      [{ t0, t1, text }]                  frame or shot descriptions the assistant wrote (scene_index_note)
//
//   audio:  mixMono, resample, levelsDb, detectSilence, loudness, fft, onsetEnvelope, pickOnsets, estimateTempo,
//           trackBeats, analyzeAudio
//   video:  histogram, frameDistance, detectShots, analyzeFrames
//   speech: normalizeTranscript, wordsFromText, planChunks, findPhrase, fillerRanges, FILLERS
//   index:  buildIndex, searchIndex, tokenize
// Invariants: every function is deterministic and returns plain data; times are seconds, sorted ascending.

import { t } from "../i18n/index.js";
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const r3 = (v) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------------------------------------- audio

import { percentile } from "../engine/sound/analyze/index.js";
// lives with the sound engine, because Sound Studio measures the same things
export { mixMono, resample, levelsDb, autoThreshold, detectSilence, loudness, fft, onsetEnvelope, pickOnsets, estimateTempo, trackBeats, analyzeAudio } from "../engine/sound/analyze/index.js";

// ---------------------------------------------------------------------------------------------- video

/** 64-bin RGB histogram (4 levels per channel) of RGBA pixels, normalized to sum 1, plus the mean luma 0..1. */
export function histogram(rgba) {
  const h = new Float32Array(64);
  let luma = 0;
  const px = rgba.length >> 2;
  for (let i = 0; i < rgba.length; i += 4) {
    h[((rgba[i] >> 6) << 4) | ((rgba[i + 1] >> 6) << 2) | (rgba[i + 2] >> 6)]++;
    luma += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  }
  for (let i = 0; i < 64; i++) h[i] /= px || 1;
  return { h, luma: luma / (px || 1) / 255 };
}

/**
 * Difference of two frames (same size, RGBA) in 0..1: 70 % histogram chi-square distance (robust to motion) and
 * 30 % mean absolute luma difference per pixel (catches cuts between shots with similar colors).
 */
export function frameDistance(a, b) {
  const ha = histogram(a).h;
  const hb = histogram(b).h;
  let chi = 0;
  for (let i = 0; i < 64; i++) {
    const s = ha[i] + hb[i];
    if (s > 0) chi += ((ha[i] - hb[i]) ** 2) / s;
  }
  let pix = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 4) {
    const ya = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
    const yb = 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
    pix += Math.abs(ya - yb);
  }
  pix /= (n >> 2 || 1) * 255;
  return 0.7 * clamp(chi / 2, 0, 1) + 0.3 * pix;
}

/**
 * Shot boundaries from frame distances [{ t, d }] (d = difference between the frame at t and the one before): a cut
 * where d exceeds the threshold ("auto": median + 6 × median absolute deviation, at least 0.18), is the largest
 * value within two samples and lies at least `minShot` seconds after the previous cut.
 * @returns {[{ t0, t1, score }]} shots covering [0, duration]
 */
export function detectShots(dists, { threshold = "auto", minShot = 0.6, duration } = {}) {
  const ds = dists.map((x) => x.d);
  const end = duration ?? (dists.length ? dists[dists.length - 1].t : 0);
  let thr = +threshold;
  if (threshold === "auto" || !Number.isFinite(thr)) {
    const med = percentile(ds, 0.5);
    const mad = percentile(ds.map((d) => Math.abs(d - med)), 0.5);
    thr = Math.max(0.18, med + 6 * mad);
  }
  const cuts = [];
  for (let i = 0; i < dists.length; i++) {
    const d = ds[i];
    if (d < thr) continue;
    let isMax = true;
    for (let j = Math.max(0, i - 2); j <= Math.min(ds.length - 1, i + 2); j++) if (ds[j] > d) isMax = false;
    const t = dists[i].t;
    if (!isMax || t < minShot || end - t < minShot / 2) continue;
    if (cuts.length && t - cuts[cuts.length - 1].t < minShot) {
      if (d > cuts[cuts.length - 1].d) cuts[cuts.length - 1] = { t, d };
      continue;
    }
    cuts.push({ t, d });
  }
  const shots = [];
  let t0 = 0;
  let score = 1;
  for (const c of cuts) {
    shots.push({ t0: r3(t0), t1: r3(c.t), score: Math.round(score * 100) / 100 });
    t0 = c.t;
    score = c.d;
  }
  if (end > t0) shots.push({ t0: r3(t0), t1: r3(end), score: Math.round(score * 100) / 100 });
  return shots;
}

/** Shots of sampled frames [{ t, data: RGBA }] (all the same size), the job the worker runs. */
export function analyzeFrames(frames, opts = {}) {
  const dists = [];
  for (let i = 1; i < frames.length; i++) dists.push({ t: frames[i].t, d: frameDistance(frames[i - 1].data, frames[i].data) });
  return detectShots(dists, opts);
}

// ---------------------------------------------------------------------------------------------- speech

/** Words spread over [t0, t1] by their length in characters (for engines that return text without times). */
export function wordsFromText(text, t0, t1) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const total = words.reduce((a, w) => a + w.length + 1, 0);
  const out = [];
  let pos = t0;
  for (const w of words) {
    const d = ((t1 - t0) * (w.length + 1)) / (total || 1);
    out.push({ t0: r3(pos), t1: r3(pos + d * 0.92), w });
    pos += d;
  }
  return out;
}

/** Groups words into segments at pauses longer than `gap` or after sentence punctuation. */
export function segmentsFromWords(words, { gap = 0.8, maxDur = 12 } = {}) {
  const out = [];
  let cur = null;
  for (const w of words) {
    if (cur && (w.t0 - cur.t1 > gap || w.t1 - cur.t0 > maxDur)) {
      out.push(cur);
      cur = null;
    }
    if (!cur) cur = { t0: w.t0, t1: w.t1, text: "" };
    cur.text = cur.text ? `${cur.text} ${w.w}` : w.w;
    cur.t1 = w.t1;
    if (/[.!?…]$/.test(w.w)) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * A valid transcript from engine output or user input: words ({ t0, t1, w } or { start, end, text }) and / or
 * segments ({ t0, t1, text }). Missing words are estimated from segments (flagged `estimated`), missing segments
 * are built from words. Times are clamped to [0, duration].
 */
export function normalizeTranscript(raw, duration = Infinity) {
  const time = (v) => clamp(Number.isFinite(+v) ? +v : 0, 0, duration);
  const words = (Array.isArray(raw?.words) ? raw.words : [])
    .map((w) => ({ t0: time(w.t0 ?? w.start), t1: time(w.t1 ?? w.end), w: String(w.w ?? w.word ?? w.text ?? "").trim() }))
    .filter((w) => w.w && w.t1 >= w.t0)
    .sort((a, b) => a.t0 - b.t0)
    .slice(0, 200000);
  let segments = (Array.isArray(raw?.segments) ? raw.segments : [])
    .map((s) => ({ t0: time(s.t0 ?? s.start), t1: time(s.t1 ?? s.end), text: String(s.text ?? "").trim() }))
    .filter((s) => s.text && s.t1 > s.t0)
    .sort((a, b) => a.t0 - b.t0)
    .slice(0, 50000);
  let estimated = !!raw?.estimated;
  let w = words;
  if (!w.length && segments.length) {
    w = segments.flatMap((s) => wordsFromText(s.text, s.t0, s.t1));
    estimated = true;
  }
  if (!segments.length) segments = segmentsFromWords(w);
  const r = (o) => ({ ...o, t0: r3(o.t0), t1: r3(o.t1) });
  return { engine: String(raw?.engine || "manual").slice(0, 64), lang: String(raw?.lang || "").slice(0, 16), estimated, words: w.map(r), segments: segments.map(r) };
}

/**
 * Chunks of at most `max` seconds for a batch recognizer, cut in the middle of silent ranges where possible (so no
 * word is split), covering only the speech parts of [0, duration].
 * @param {[number, number][]} silence
 */
export function planChunks(silence, duration, { max = 28, min = 0.3 } = {}) {
  const speech = [];
  let pos = 0;
  for (const [a, b] of silence) {
    if (a > pos) speech.push([pos, a]);
    pos = Math.max(pos, b);
  }
  if (duration > pos) speech.push([pos, duration]);
  const out = [];
  let cur = null;
  for (const [a, b] of speech) {
    if (b - a < min) continue;
    if (cur && b - cur[0] <= max) {
      cur[1] = b;
      continue;
    }
    if (cur) out.push(cur);
    // a speech run longer than max is split into equal parts
    const parts = Math.ceil((b - a) / max);
    for (let i = 0; i < parts - 1; i++) out.push([a + ((b - a) * i) / parts, a + ((b - a) * (i + 1)) / parts]);
    cur = [a + ((b - a) * (parts - 1)) / parts, b];
  }
  if (cur) out.push(cur);
  return out.map(([a, b]) => [r3(a), r3(b)]);
}

const fold = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");
const wordKey = (w) => fold(w).replace(/[^\p{L}\p{N}']+/gu, "");

/**
 * Where a phrase is spoken: every run of consecutive words that matches the phrase (case, accents and punctuation
 * ignored). @returns {[{ i0, i1, t0, t1 }]} word indices (inclusive) and source times
 */
export function findPhrase(words, phrase) {
  const want = String(phrase).split(/\s+/).map(wordKey).filter(Boolean);
  if (!want.length) return [];
  const keys = words.map((w) => wordKey(w.w));
  const out = [];
  for (let i = 0; i + want.length <= keys.length; i++) {
    let ok = true;
    for (let j = 0; j < want.length && ok; j++) if (keys[i + j] !== want[j]) ok = false;
    if (ok) {
      out.push({ i0: i, i1: i + want.length - 1, t0: words[i].t0, t1: words[i + want.length - 1].t1 });
      i += want.length - 1;
    }
  }
  return out;
}

/** Filler words per language (single tokens; "soft" fillers are real words that are often fillers). */
export const FILLERS = {
  en: { hard: ["um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "hmm", "mm", "mhm"], soft: ["like", "basically", "actually", "literally", "so", "well", "you know", "i mean", "kind of", "sort of"] },
  de: { hard: ["äh", "ähm", "äähm", "öhm", "ehm", "hm", "hmm", "mh", "ähh"], soft: ["also", "halt", "quasi", "sozusagen", "irgendwie", "genau", "eigentlich", "ne", "weißt du"] },
  fr: { hard: ["euh", "heu", "hum", "bah", "ben"], soft: ["genre", "en fait", "du coup", "voilà"] },
  es: { hard: ["eh", "em", "este", "mmm"], soft: ["o sea", "pues", "bueno", "como"] },
};

/**
 * Filler words of a transcript as source ranges (each extended to the neighbors' edges by at most `pad` seconds so
 * the cut does not leave a click). `soft` also matches the soft list; `extra` adds words or phrases.
 * @returns {[{ t0, t1, w, i0, i1 }]}
 */
export function fillerRanges(words, { lang = "", soft = false, extra = [], pad = 0.04 } = {}) {
  const langs = lang && FILLERS[lang.slice(0, 2)] ? [FILLERS[lang.slice(0, 2)]] : Object.values(FILLERS);
  const list = new Set([...langs.flatMap((l) => [...l.hard, ...(soft ? l.soft : [])]), ...extra.map((x) => String(x).toLowerCase())]);
  const out = [];
  const taken = new Set(); // word indices already matched (longer phrases first; "äh" and "ah" fold alike)
  for (const p of [...list].sort((x, y) => y.split(" ").length - x.split(" ").length)) {
    for (const hit of findPhrase(words, p)) {
      if (taken.has(hit.i0) || taken.has(hit.i1)) continue;
      for (let i = hit.i0; i <= hit.i1; i++) taken.add(i);
      const before = words[hit.i0 - 1];
      const after = words[hit.i1 + 1];
      out.push({ t0: r3(Math.max(before ? before.t1 : 0, hit.t0 - pad)), t1: r3(Math.min(after ? after.t0 : Infinity, hit.t1 + pad)), w: words.slice(hit.i0, hit.i1 + 1).map((w) => w.w).join(" "), i0: hit.i0, i1: hit.i1 });
    }
  }
  return out.sort((a, b) => a.t0 - b.t0);
}

// ---------------------------------------------------------------------------------------------- index and search

const STOP = new Set("a an the and or of to in on at is are was were be it this that with for from by as do does did where when what who how which there here i you he she we they me my our your their not no yes ein eine einer eines einem einen der die das den dem des und oder zu im in am an ist sind war waren es mit für von bei als wo wann was wer wie welche hier da ich du er sie wir ihr nicht nein ja".split(" "));

/** Search tokens: folded, letters and digits only, stop words dropped (when anything else is left). */
export function tokenize(text) {
  const all = fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kept = all.filter((w) => !STOP.has(w));
  return kept.length ? kept : all;
}

/**
 * The searchable entries of a scene: transcript segments, shots (with the notes that overlap them), notes, markers
 * and captions. Media entries are in source seconds; markers and captions in timeline seconds (media null).
 */
export function buildIndex(model) {
  const entries = [];
  for (const [media, a] of Object.entries(model.analysis || {})) {
    if (!model.media?.[media]) continue;
    for (const s of a.transcript?.segments || []) entries.push({ kind: "speech", media, t0: s.t0, t1: s.t1, text: s.text });
    for (const n of a.notes || []) entries.push({ kind: "visual", media, t0: n.t0, t1: n.t1, text: n.text });
    (a.shots || []).forEach((s, i) => entries.push({ kind: "shot", media, t0: s.t0, t1: s.t1, text: t("shot {value}", { value: i + 1 }) }));
  }
  for (const k of model.markers || []) if (k.name) entries.push({ kind: "marker", media: null, t0: k.t, t1: k.t, text: k.name });
  for (const c of Object.values(model.clips || {})) if (c.caption && c.text?.text) entries.push({ kind: "caption", media: null, t0: c.start, t1: c.start + c.dur, text: c.text.text });
  return entries;
}

/**
 * Ranks index entries for a query: each query token found as a whole word scores 1, as a prefix 0.6; the whole
 * phrase found adds 2. Entries of kind "shot" only match by number ("shot 3").
 * @returns {[{ kind, media, t0, t1, text, score }]} best first
 */
export function searchIndex(entries, query, { limit = 10, kinds = null } = {}) {
  const q = tokenize(query);
  const phrase = fold(query).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!q.length) return [];
  const hits = [];
  for (const e of entries) {
    if (kinds && !kinds.includes(e.kind)) continue;
    const toks = tokenize(e.text);
    if (!toks.length) continue;
    let score = 0;
    for (const w of q) {
      if (toks.includes(w)) score += 1;
      else if (w.length >= 3 && toks.some((x) => x.startsWith(w) || (x.length >= 4 && w.startsWith(x)))) score += 0.6;
    }
    if (!score) continue;
    if (q.length > 1 && fold(e.text).replace(/[^\p{L}\p{N}]+/gu, " ").includes(phrase)) score += 2;
    hits.push({ ...e, score: Math.round((score / q.length) * 100) / 100 });
  }
  return hits.sort((a, b) => b.score - a.score || a.t0 - b.t0).slice(0, limit);
}
