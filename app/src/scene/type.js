// Scene Studio typography (docs/scene-studio.md ▸ Text): layout and animation of text that uses a format 6 feature
// (scene/extras.js): accent words, shrinking into a box, counters and text animators. Text without them is drawn by the
// original code in scene/render.js, so older files keep their pixels. Pure; measuring is passed in.
//
//   layoutRich(measure, tx) → { w, h, size, lines, units, n: { char, word, line, all } }
//       measure(str) → advance width at tx.size with tx.tracking; units are positioned around the block's center
//   unitState(a, unit, n, t, dur) → { x, y (em), s, rot, o, blur (em), color, mix } | null (at rest)
// Text animator a = { by, edge, order, at, dur, step, e, x, y, s, rot, o, blur, color, clip }: x … blur describe a unit
// that is fully out; "in" plays from there to rest, "out" back, "loop" swings around rest. `step` is the delay between
// units. A long text shortens it so that the last unit still arrives in the first half of the clip.
import { ease, isTrack } from "./keyframes.js";
import { formatValue } from "./numfmt.js";

/** True when the text needs this module. */
export const isRich = (tx) => !!(tx.ani || tx.accent || tx.color2 || tx.caps || tx.fitW || tx.fitH || tx.n !== undefined);

/** 1234.5 → "1.234,5" for grp ".", "1,234.5" for grp ",". */
export function formatNumber(v, { dec, grp = "", pre = "", post = "", fmt, loc, sign, scale } = {}) {
  if (fmt || loc) return pre + formatValue(v, { fmt, loc, sign, dec, scale }) + post;
  const neg = v < 0;
  const [i, f] = Math.abs(v).toFixed(dec ?? 0).split(".");
  const int = grp ? i.replace(/\B(?=(\d{3})+$)/g, grp) : i;
  const body = int + (f ? (grp === "." || grp === " " ? "," : ".") + f : "");
  return `${neg && +body.replace(/\D/g, "") ? "−" : ""}${pre}${body}${post}`;
}

/** The words of a text after counters and capitals (accent stars still inside). */
export function plainText(tx) {
  let s = String(tx.text);
  if (tx.n !== undefined && !isTrack(tx.n)) s = s.replaceAll("{n}", formatNumber(tx.n, tx));
  if (tx.caps) s = s.toUpperCase(); // a German ß becomes SS: ẞ reads like a small letter among capitals
  return s;
}

const seg = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
export const graphemes = (s) => (/^[\x20-\x7e]*$/.test(s) || !seg ? [...s] : [...seg.segment(s)].map((x) => x.segment));

// one source line → [{ s, acc }] words; "*" toggles the accent color when there is a closing one
function words(raw, accent) {
  const out = [];
  let acc = false;
  const runs = accent ? raw.split(/\*([^*]+)\*/) : [raw];
  runs.forEach((run, i) => {
    acc = i % 2 === 1;
    for (const part of run.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) out.push({ space: true });
      else if (out.length && !out[out.length - 1].space) out[out.length - 1].runs.push({ s: part, acc });
      else out.push({ runs: [{ s: part, acc }] });
    }
  });
  return out.filter((w, i) => !w.space || (i > 0 && !out[i - 1].space));
}
const strOf = (w) => w.runs.map((r) => r.s).join("");

export function layoutRich(measure0, tx) {
  const memo = new Map();
  const measure = (s) => {
    let v = memo.get(s);
    if (v === undefined) memo.set(s, (v = measure0(s)));
    return v;
  };
  const digits = tx.n !== undefined; // counters: digits of equal width, so the number does not tremble
  const zero = digits ? measure("0") : 0;
  const widthOf = (s) => {
    if (!digits || !/\d/.test(s)) return measure(s);
    let w = 0;
    for (const ch of s) w += /\d/.test(ch) ? zero : measure(ch);
    return w;
  };
  const paras = plainText(tx).split("\n").map((l) => words(l, !!tx.accent));
  const lineW = (ws) => (ws.length ? widthOf(ws.map(strOf).join(" ")) - tx.tracking : 0);
  const wrapAt = (max) => {
    const lines = [];
    for (const p of paras) {
      const ws = p.filter((w) => !w.space);
      let cur = [];
      for (const w of ws) {
        if (max > 0 && cur.length && lineW([...cur, w]) > max) {
          lines.push(cur);
          cur = [w];
        } else cur.push(w);
      }
      lines.push(cur);
    }
    return lines;
  };
  const wrapW = tx.boxW || (tx.fitH ? tx.fitW || 0 : 0);
  const maxW = tx.fitW || (tx.fitH ? tx.boxW : 0) || 0;
  const lh0 = tx.size * tx.lineHeight;
  const widest = (lines) => Math.max(1, ...lines.map(lineW));
  const fits = (k) => {
    const lines = wrapAt(wrapW ? wrapW / k : 0);
    return (!maxW || widest(lines) * k <= maxW + 0.5) && (!tx.fitH || lines.length * lh0 * k <= tx.fitH + 0.5);
  };
  let k = 1;
  if ((maxW || tx.fitH) && !fits(1)) {
    let lo = 0.05;
    let hi = 1;
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    k = lo;
  }
  let rows = wrapAt(wrapW ? wrapW / k : 0);
  // even out wrapped lines (no single word left over): the narrowest width that keeps the number of lines
  if (wrapW && rows.length > paras.length && rows.length <= 6) {
    let lo = (wrapW / k) * 0.45;
    let hi = wrapW / k;
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2;
      const r = wrapAt(mid);
      if (r.length <= rows.length && widest(r) <= mid) hi = mid;
      else lo = mid;
    }
    rows = wrapAt(hi);
  }
  const W = widest(rows) * k;
  const lh = lh0 * k;
  const H = Math.max(lh, lh * rows.length);
  const size = tx.size * k;
  const lines = [];
  const units = []; // characters with the word and line they belong to
  let wi = 0;
  let ci = 0;
  rows.forEach((ws, li) => {
    const w = lineW(ws) * k;
    const x0 = tx.align === "left" ? -W / 2 : tx.align === "right" ? W / 2 - w : -w / 2;
    const y = -H / 2 + lh * li + lh / 2 + size * 0.35;
    lines.push({ x: x0, w, y, top: y - size * 1.02, bottom: y + size * 0.3 });
    let before = "";
    for (const wd of ws) {
      const wx = x0 + (before ? widthOf(before + " ") : 0) * k;
      const word = strOf(wd);
      const ww = (widthOf(word) - tx.tracking) * k;
      const word0 = { x: wx, w: ww };
      let pre = "";
      for (const r of wd.runs) {
        for (const ch of graphemes(r.s)) {
          let x = wx + (pre ? widthOf(pre) : 0) * k;
          const cw = (widthOf(ch) - tx.tracking) * k;
          if (digits && /\d/.test(ch)) x += ((zero - measure(ch)) * k) / 2;
          units.push({ s: ch, x, w: cw, y, acc: r.acc, ci: ci++, wi, li, word: word0 });
          pre += ch;
        }
      }
      wi++;
      before = before ? `${before} ${word}` : word;
    }
  });
  return { w: W, h: H, lh, size, k, lines, units, n: { char: Math.max(1, ci), word: Math.max(1, wi), line: rows.length, all: 1 } };
}

/** Units merged to what has to be drawn separately: characters, else runs of one word, else runs of one line. */
export function drawUnits(L, by, digits) {
  if (by === "char" || digits) return L.units;
  const out = [];
  for (const u of L.units) {
    const p = out[out.length - 1];
    if (p && p.li === u.li && p.acc === u.acc && (by === "word" ? p.wi === u.wi : true)) {
      if (p.wi2 !== u.wi) p.s += " ";
      p.s += u.s;
      p.wi2 = u.wi;
      p.w = u.x + u.w - p.x;
    } else out.push({ ...u, wi2: u.wi });
  }
  return out;
}

const hash = (i, seed) => {
  const s = Math.sin(i * 127.1 + seed * 311.7 + 74.7) * 43758.5453;
  return s - Math.floor(s);
};
const perms = new Map();
function permutation(n, seed) {
  const key = `${n}|${seed}`;
  let p = perms.get(key);
  if (!p) {
    const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => hash(a, seed) - hash(b, seed));
    p = [];
    idx.forEach((v, rank) => (p[v] = rank));
    if (perms.size > 200) perms.clear();
    perms.set(key, p);
  }
  return p;
}

/** Position of unit i of n in the order of an animator (0 = first), and the last position. */
export function rankOf(order, i, n, seed = 1) {
  if (order === "reverse") return n - 1 - i;
  if (order === "center") return Math.abs(i - (n - 1) / 2);
  if (order === "edges") return (n - 1) / 2 - Math.abs(i - (n - 1) / 2);
  if (order === "random") return permutation(n, seed)[i] ?? i;
  return i;
}
const lastRank = (order, n) => (order === "center" || order === "edges" ? (n - 1) / 2 : n - 1);

/** Delay between units, shortened for long texts, and the time the whole animator takes. */
export function timing(a, n, dur) {
  const last = Math.max(0, lastRank(a.order, n));
  const room = Math.max(0, dur * 0.5 - (a.at || 0) - a.dur * 0.5);
  const step = last > 0 ? Math.min(a.step, Math.max(room / last, 0.004)) : 0;
  return { step, total: last * step + a.dur };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function unitState(a, i, n, t, dur) {
  const rank = rankOf(a.order, i, n, a.seed);
  const { step, total } = timing(a, n, dur);
  if (a.edge === "loop") {
    const ph = Math.sin(2 * Math.PI * ((t - (a.at || 0) - rank * a.step) / a.dur));
    return { x: (a.x || 0) * ph, y: (a.y || 0) * ph, s: 1 + ((a.s ?? 1) - 1) * (0.5 + ph / 2), rot: (a.rot || 0) * ph, o: 1 - (1 - (a.o ?? 1)) * (0.5 + ph / 2), blur: 0, mix: a.color ? 0.5 + ph / 2 : 0, color: a.color };
  }
  const start = a.edge === "out" ? Math.max(0, dur - (a.at || 0) - total) : a.at || 0;
  const p = clamp01((t - start - rank * step) / a.dur);
  if (a.edge === "out" ? p <= 0 : p >= 1) return null;
  const q = ease(a.e || (a.edge === "out" ? [0.6, 0, 0.9, 0.3] : [0.16, 1, 0.3, 1]), p);
  const k = a.edge === "out" ? q : 1 - q; // 1 = fully out
  const kk = clamp01(k);
  return { x: (a.x || 0) * k, y: (a.y || 0) * k, s: Math.max(0, 1 + ((a.s ?? 1) - 1) * k), rot: (a.rot || 0) * k, o: a.o === undefined ? 1 : 1 + (a.o - 1) * kk, blur: (a.blur || 0) * kk, mix: a.color ? kk : 0, color: a.color };
}

/** The original per-text animations (text.anim) as animators, for texts that also use a format 6 feature. */
export function legacyAnimators(anim) {
  const make = (type, edge, dur) => {
    const o = { edge, by: "all", dur, step: 0, o: 0 };
    if (type === "slide-up") return { ...o, y: 0.9 };
    if (type === "slide-down") return { ...o, y: -0.9 };
    if (type === "slide-left") return { ...o, x: 0.9 };
    if (type === "slide-right") return { ...o, x: -0.9 };
    if (type === "pop") return { ...o, s: 0, e: "back" };
    if (type === "blur") return { ...o, blur: 0.25 };
    if (type === "typewriter") return { ...o, by: "char", dur: 0.02, step: dur / 20, e: "hold" };
    if (type === "chars" || type === "words") return { ...o, by: type === "chars" ? "char" : "word", y: 0.5, dur: dur * 0.5, step: dur / 20 };
    return o;
  };
  const out = [];
  if (anim?.in && anim.in !== "none") out.push(make(anim.in, "in", anim.inDur));
  if (anim?.out && anim.out !== "none") out.push(make(anim.out, "out", anim.outDur));
  return out;
}

const N_ = (s) => s; // marks texts for the catalog (scripts/i18n-extract.mjs)
/** Named text animations of the inspector, the library and the assistant: id → { label, ani (in), out }. */
export const TEXT_PRESETS = {
  "rise-letters": { label: N_("Letters rise from the line"), ani: { by: "char", y: 1.1, clip: true, dur: 0.7, step: 0.03 } },
  "rise-words": { label: N_("Words rise from the line"), ani: { by: "word", y: 1.1, clip: true, dur: 0.8, step: 0.08 } },
  "rise-lines": { label: N_("Lines rise"), ani: { by: "line", y: 1.1, clip: true, dur: 0.9, step: 0.12 } },
  "drop-letters": { label: N_("Letters drop in"), ani: { by: "char", y: -1.1, clip: true, dur: 0.6, step: 0.03 } },
  "soft-words": { label: N_("Words fade up softly"), ani: { by: "word", y: 0.35, o: 0, blur: 0.12, dur: 0.9, step: 0.07 } },
  "focus-letters": { label: N_("Letters come into focus"), ani: { by: "char", o: 0, blur: 0.35, s: 1.15, dur: 0.8, step: 0.025, order: "random" } },
  "pop-words": { label: N_("Words pop"), ani: { by: "word", s: 0.3, o: 0, dur: 0.45, step: 0.09, e: [0.34, 1.56, 0.64, 1] } },
  "pop-letters": { label: N_("Letters pop"), ani: { by: "char", s: 0, dur: 0.5, step: 0.03, e: [0.34, 1.56, 0.64, 1] } },
  "swing-letters": { label: N_("Letters swing in"), ani: { by: "char", y: 0.8, rot: 24, o: 0, dur: 0.7, step: 0.03, e: [0.34, 1.4, 0.64, 1] } },
  "slam-words": { label: N_("Words slam down"), ani: { by: "word", s: 2.6, o: 0, blur: 0.15, dur: 0.35, step: 0.16, e: [0.5, 0, 0.1, 1] } },
  "from-center": { label: N_("Letters open from the center"), ani: { by: "char", x: 0, y: 0.6, o: 0, dur: 0.7, step: 0.045, order: "center" } },
  "slide-lines": { label: N_("Lines slide in"), ani: { by: "line", x: -1.2, o: 0, dur: 0.8, step: 0.1 } },
  typewriter: { label: N_("Typewriter"), ani: { by: "char", o: 0, dur: 0.02, step: 0.045, e: "hold" } },
  "highlight-words": { label: N_("Words light up one by one"), ani: { by: "word", o: 0.22, dur: 0.25, step: 0.22 } },
  wave: { label: N_("Wave (continuous)"), loop: true, ani: { by: "char", edge: "loop", y: 0.09, dur: 1.6, step: 0.07 } },
  sway: { label: N_("Sway (continuous)"), loop: true, ani: { by: "word", edge: "loop", rot: 3, dur: 2.4, step: 0.2 } },
};

/** Animators of a preset for one edge, or null. */
export function textPreset(id, edge = "in", over = {}) {
  const p = TEXT_PRESETS[id];
  if (!p) return null;
  if (p.loop) return [{ ...p.ani, ...over }];
  const a = { ...p.ani, ...over, edge };
  if (edge === "out") {
    a.dur = Math.min(a.dur, 0.5);
    a.step = a.step * 0.6;
    if (a.y && a.clip) a.y = -a.y;
    delete a.e;
  }
  return [a];
}
