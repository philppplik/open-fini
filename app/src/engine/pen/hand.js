// Handwriting: text → pen strokes with position, pressure and time. Pure (no DOM, no app code).
// How it was chosen and measured: docs/concepts/whiteboard-next.md ▸ Handwriting.
//
// How a stroke is made. A letter is a list of points the pen passes (letters.js), not an outline. Between two points
// the hand makes one short movement whose speed follows a bell curve that rises fast and falls slowly (lognormal, the
// kinematic theory of R. Plamondon). A movement starts before the last one has ended, so the pen never stops inside a
// letter, turns become round or open into small loops, and speed and pressure come from the movement itself.
//
// Where the variation comes from:
//   writer   every hand has its own habits: a fixed shift of each letter's points, drawn from the hand's own seed
//   letter   another form of the letter, another size, lean, reach and direction, each time
//   line     slow drift of baseline, size and lean, as in real lines
// Nothing is added to the finished curve: noise on a curve looks like a shaking font, noise in the movement does not.
import { LETTERS } from "./letters.js";

/** Small seeded generator (mulberry32) with a normal distribution. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // clipped at 2.2: a hand misses a little often and a lot never
  const normal = () => Math.max(-2.2, Math.min(2.2, Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())));
  return { next, normal };
}
const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Three invented hands, meant to be told apart at a glance.
 *   scale, wide, up, down   size of small letters, their width, reach of tall letters and of tails
 *   joined, join            how often a word is written in one line, and how often the pen then stays down
 *   gap, word               distance between letters and between words
 *   overlap                 how early the next movement starts: more is faster and rounder
 *   habit, loose            size of the hand's own letter habits, variation from letter to letter
 *   fade                    how much letters shrink towards the end of a word
 *   drift                   how far the line wanders up and down
 */
export const HANDS = {
  clear: { name: "Clear", seed: 11, scale: 1, slant: 0, wide: 1.3, up: 0.8, down: 0.78, join: 0, joined: 0, gap: 0.33, word: 0.95, overlap: 0.32, habit: 0.028, loose: 0.7, fade: 0.02, drift: 0.6, tempo: 0.74, pen: { base: 0.56, down: 0.04, fast: 0.06, width: 0.17 } },
  flowing: { name: "Flowing", seed: 29, scale: 0.95, slant: 0.36, wide: 0.9, up: 1.12, down: 1.1, join: 1, joined: 1, gap: 0.33, word: 0.75, overlap: 0.46, habit: 0.036, loose: 0.85, fade: 0.05, drift: 0.8, tempo: 0.62, pen: { base: 0.44, down: 0.42, fast: 0.2, width: 0.1 } },
  quick: { name: "Quick", seed: 77, scale: 0.68, slant: 0.14, wide: 1.12, up: 1.55, down: 1.35, join: 0.8, joined: 0.5, gap: 0.17, word: 0.95, overlap: 0.5, habit: 0.045, loose: 1.3, fade: 0.2, drift: 3.2, tempo: 0.5, pen: { base: 0.48, down: 0.14, fast: 0.28, width: 0.1 } },
};

// ------------------------------------------------------------------------------------------------ movement

const STEP = 1 / 120; // seconds between two samples
const SIGMA = 0.32;
const Q = Math.exp(2.6 * SIGMA); // the bell reaches from median / Q to median * Q

/** Part of a movement done after the share u (0..1) of its duration: the distribution function of a lognormal. */
function progress(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const z = Math.log(1 / Q + u * (Q - 1 / Q)) / SIGMA;
  const x = z / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * Math.abs(x));
  const e = 1 - ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return clamp((0.5 * (1 + Math.sign(x) * e) - 0.0047) / 0.9906, 0, 1);
}

const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const dir = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Direction of travel through b: between both chords, nearer to the longer one, so long stems stay straight and hooks small. */
function through(a, b, c) {
  const d1 = dir(a, b);
  const d2 = dir(b, c);
  const l1 = Math.pow(dist(a, b) || 1e-6, 0.6);
  const l2 = Math.pow(dist(b, c) || 1e-6, 0.6);
  return d1 + (norm(d2 - d1) * l2) / (l1 + l2);
}

/** One movement from a to b that leaves in direction `from` and arrives in direction `to`: positions by path share. */
function arc(a, b, from, to) {
  const chord = dir(a, b);
  const d0 = clamp(norm(from - chord), -2.3, 2.3);
  const d1 = clamp(norm(to - chord), -2.3, 2.3);
  const N = 16;
  let bend = -3 * (d0 + d1) / 2;
  let xs;
  let ys;
  // find the bend with which the curve arrives at b (secant steps on the sideways error)
  const run = (c) => {
    xs = [0];
    ys = [0];
    for (let i = 0; i < N; i++) {
      const s = (i + 0.5) / N;
      const phi = d0 + (d1 - d0) * s + c * s * (1 - s);
      xs.push(xs[i] + Math.cos(phi) / N);
      ys.push(ys[i] + Math.sin(phi) / N);
    }
    return Math.atan2(ys[N], xs[N]);
  };
  let c0 = bend + 0.5;
  let e0 = run(c0);
  for (let i = 0; i < 8; i++) {
    const e1 = run(bend);
    if (Math.abs(e1) < 1e-4 || e1 === e0) break;
    const next = clamp(bend - (e1 * (bend - c0)) / (e1 - e0), -9, 9);
    c0 = bend;
    e0 = e1;
    bend = next;
  }
  run(bend);
  const reach = Math.hypot(xs[N], ys[N]) || 1;
  const k = dist(a, b) / reach;
  const cos = Math.cos(chord);
  const sin = Math.sin(chord);
  return {
    length: k,
    at(s) {
      const p = clamp(s, 0, 1) * N;
      const i = Math.min(N - 1, Math.floor(p));
      const x = lerp(xs[i], xs[i + 1], p - i) * k;
      const y = lerp(ys[i], ys[i + 1], p - i) * k;
      return [x * cos - y * sin, x * sin + y * cos];
    },
  };
}

/** Runs the pen through the points of one stroke: [{ x, y, t }], t in seconds from the start of the stroke. */
export function move(points, hand, tempo) {
  const n = points.length - 1;
  const run = (P) => {
    const out = [];
    const into = [];
    for (let i = 1; i < n; i++) if (!P[i].corner) into[i] = out[i] = through(P[i - 1], P[i], P[i + 1]);
    for (let i = 0; i < n; i++) {
      const chord = dir(P[i], P[i + 1]);
      if (out[i] === undefined && into[i + 1] === undefined) out[i] = into[i + 1] = chord;
      // a free end follows the curve of the rest, but only half as much: people start and stop almost straight
      else if (out[i] === undefined) out[i] = chord - norm(into[i + 1] - chord) * 0.6;
      else if (into[i + 1] === undefined) into[i + 1] = chord - norm(out[i] - chord) * 0.6;
    }
    let t = 0;
    const segs = [];
    for (let i = 0; i < n; i++) {
      const a = arc(P[i], P[i + 1], out[i], into[i + 1]);
      // a longer way takes only a little longer (isochrony)
      const T = (0.1 + 0.115 * Math.pow(a.length, 0.55)) * tempo;
      segs.push({ a, t, T });
      t += T * (1 - (P[i + 1].corner ? hand.overlap * 0.62 : hand.overlap));
    }
    const end = segs[n - 1].t + segs[n - 1].T;
    const count = Math.max(2, Math.ceil(end / STEP));
    const samples = [];
    for (let k = 0; k <= count; k++) {
      const time = (end * k) / count;
      let { x, y } = P[0];
      for (const g of segs) {
        if (time <= g.t) break;
        const [dx, dy] = g.a.at(progress((time - g.t) / g.T));
        x += dx;
        y += dy;
      }
      samples.push({ x, y, t: time });
    }
    return { samples, segs };
  };
  // Movements that run into each other cut corners. The hand knows and aims a little further: two corrections.
  let aim = points;
  let res = run(aim);
  for (let pass = 0; pass < 2 && n > 1; pass++) {
    aim = aim.map((p, i) => {
      if (!i || i === n) return p;
      const mid = (res.segs[i].t + res.segs[i - 1].t + res.segs[i - 1].T) / 2;
      let best = null;
      for (const s of res.samples) if (Math.abs(s.t - mid) < res.segs[i].T * 0.5 && (!best || dist(s, points[i]) < dist(best, points[i]))) best = s;
      const k = points[i].corner ? 0.55 : 0.8;
      return best ? { ...p, x: p.x + clamp(points[i].x - best.x, -0.2, 0.2) * k, y: p.y + clamp(points[i].y - best.y, -0.2, 0.2) * k } : p;
    });
    res = run(aim);
  }
  return res.samples;
}

/** Pressure from the movement: more on the way down, less when fast, soft at both ends. */
export function press(samples, pen, level, tempo) {
  const n = samples.length;
  const raw = samples.map((s, i) => {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(n - 1, i + 1)];
    const dt = Math.max(1e-6, b.t - a.t);
    const v = Math.hypot(b.x - a.x, b.y - a.y) / dt;
    const down = v > 0.3 ? (a.y - b.y) / dt / v : 0;
    return pen.base + pen.down * down * 0.6 - pen.fast * (clamp((v * tempo) / 9, 0, 1.4) - 0.5) + level;
  });
  let p = raw[0];
  const fwd = raw.map((r) => (p += (r - p) * 0.3));
  p = fwd[n - 1];
  for (let i = n - 1; i >= 0; i--) fwd[i] = p += (fwd[i] - p) * 0.3;
  const end = samples[n - 1].t;
  return samples.map((s, i) => clamp(fwd[i] * (0.62 + 0.38 * Math.min(1, s.t / Math.min(0.04 * tempo, end * 0.2), (end - s.t) / Math.min(0.055 * tempo, end * 0.25))), 0.06, 1));
}

// ------------------------------------------------------------------------------------------------ writer

/** Small digits and letters below or above the line: the same movements, smaller. */
const SMALL = {};
[..."₀₁₂₃₄₅₆₇₈₉"].forEach((c, i) => (SMALL[c] = { as: String(i), y: -0.42 }));
[..."⁰¹²³⁴⁵⁶⁷⁸⁹"].forEach((c, i) => (SMALL[c] = { as: String(i), y: 1.05 }));
const KNOWN = new Set("der die das und ist in zu den von mit ein eine es im auf wir wie aus für the of and to in is it a on we how at by for".split(" "));
const RAISED = new Set(["-", "–", "+", "=", "·", "×", "→", "±", "≠", "≈", "≤", "≥"]);

/**
 * A pen that writes word after word, so it can start while the text is still arriving. Positions are in letter units
 * (small letters are 1 high) with y down; `write()` below lays out a whole text.
 *   const w = createWriter({ hand: "flowing", seed: 1 });
 *   w.word("Heute") → { width, strokes: [{ points: [[x, y, pressure, seconds]], from, to }], duration }
 */
export function createWriter({ hand = "clear", seed = 1 } = {}) {
  const H = typeof hand === "string" ? HANDS[hand] : hand;
  if (!H) throw new Error(`Unknown hand "${hand}"`);
  const r = rng(hash(`${seed}/${H.name}`));
  const drift = { lean: 0, size: 0, base: 0, tempo: 0 }; // slow changes along the line
  const wander = (key, keep, step) => (drift[key] = drift[key] * keep + r.normal() * step);
  const last = {}; // the form used last for each character

  /** The hand's own habits for one form: always the same for the same hand. */
  const habits = new Map();
  const habit = (ch, i) => {
    const key = `${ch}${i}`;
    if (!habits.has(key)) {
      const h = rng(hash(`${H.seed}/${key}`));
      const same = rng(H.seed); // shared by all letters of the hand
      const wide = 1 + same.normal() * 0.05 + h.normal() * 0.05;
      habits.set(key, { wide, shift: Array.from({ length: 60 }, () => [h.normal() * H.habit, h.normal() * H.habit * 0.8]) });
    }
    return habits.get(key);
  };

  const choose = (raw, joined) => {
    const ch = SMALL[raw]?.as || raw;
    const all = LETTERS[ch] || LETTERS[ch.normalize("NFD")[0]] || LETTERS["·"];
    let list = all.map((g, i) => ({ g, i })).filter(({ g }) => g.kind.includes(joined ? "j" : "p"));
    if (!list.length) list = all.map((g, i) => ({ g, i }));
    // a hand has a favorite form; another one comes in now and then, more often right after the same letter
    const usual = list.filter(({ g }) => !g.rare).length;
    const fav = hash(`${H.seed}/${ch}/fav`) % usual;
    const weights = list.map(({ g }, k) => (k === fav ? 1 : g.rare ? Math.max(0, H.loose - 1) * 0.3 : 0.1 + 0.12 * H.loose) * (last[ch] === k ? 0.75 : 1));
    let pick = r.next() * weights.reduce((a, b) => a + b, 0);
    let k = 0;
    while (k < list.length - 1 && (pick -= weights[k]) > 0) k++;
    last[ch] = k;
    return list[k];
  };

  /** One letter as this hand draws it this time. */
  const letter = (ch, { g, i }, joined, place) => {
    const own = habit(ch, `${g.kind}${i}`);
    const loose = 0.034 * H.loose;
    const mini = SMALL[ch];
    const wide = H.wide * own.wide * (1 + r.normal() * loose * 1.3);
    const tall = 1 + drift.size + r.normal() * loose * 1.1 + place * H.fade;
    const lean = H.slant + drift.lean + r.normal() * loose * 0.8;
    const lift = drift.base + r.normal() * loose * 0.7;
    let n = 0;
    const shape = (p) => {
      const [hx, hy] = own.shift[n++ % 60];
      let y = p.y + hy + r.normal() * loose;
      const x = p.x * wide + hx + r.normal() * loose;
      if (y > 1.12) y = 1.12 + (y - 1.12) * H.up;
      if (y < 0) y *= H.down;
      y = y * tall * (mini ? 0.52 : 1) + lift + (mini?.y || 0);
      return { x: x * (mini ? 0.6 : 1) + y * lean, y, corner: p.corner, tail: p.tail };
    };
    return { ch, g, strokes: g.strokes.map((s) => s.map(shape)), marks: g.marks.map((s) => s.map(shape)), joined };
  };

  /** Left and right edge of points per height band, for spacing by eye. */
  const edges = (paths, side) => {
    const out = {};
    const see = (x, y) => {
      const b = Math.round(y * 3);
      for (const k of [b - 1, b, b + 1]) out[k] = out[k] === undefined ? x : side * x > side * out[k] ? x : out[k];
    };
    for (const s of paths) for (let i = 0; i < s.length; i++) for (let k = 0; k <= 4; k++) {
      const q = s[Math.min(i + 1, s.length - 1)];
      see(lerp(s[i].x, q.x, k / 4), lerp(s[i].y, q.y, k / 4));
    }
    return out;
  };

  const word = (text) => {
    const chars = [...text];
    const runs = []; // strokes in writing order, in letter units: { points, from, to }
    const later = []; // marks written after the word
    let pen = null; // the open run
    let placed = [];
    let x = 0;
    wander("tempo", 0.6, 0.05);
    const known = KNOWN.has(text.toLowerCase().replace(/[^a-zäöüß]/g, "")) ? 0.82 : 1; // short words one writes all the time
    const cursive = r.next() < H.joined + (H.joined > 0 && H.joined < 1 ? 0.1 : 0);
    const small = (c) => !!c && /[a-zäöü]/.test(c);
    const forms = chars.map((ch) => choose(ch, cursive && small(ch)));
    // the pen can stay down only when the next letter can be reached without a long way up
    const reach = (i) => small(chars[i]) && !forms[i].g.fresh && (forms[i].g.flow || forms[i].g.strokes[0][0].y < 1.3);
    chars.forEach((ch, i) => {
      wander("lean", 0.85, 0.012 * H.loose);
      wander("size", 0.85, 0.014 * H.loose);
      wander("base", 0.92, 0.014 * H.drift);
      const canJoin = small(ch);
      const L = letter(ch, forms[i], canJoin && cursive, i === 0 ? 0.6 : -Math.min(1, (i / Math.max(4, chars.length)) * 1.2));
      // spacing: move the letter left until the gap to the earlier letters looks like this hand's gap
      const left = edges([...L.strokes, ...(L.marks.length && L.g.marks[0][0].y < 1.2 ? [L.marks[0]] : [])], -1);
      const right = edges(placed, 1);
      let shift = -Infinity;
      for (const b of Object.keys(left)) if (right[b] !== undefined) shift = Math.max(shift, right[b] - left[b]);
      if (shift === -Infinity) shift = x;
      const link = pen && canJoin;
      const gap = H.gap * (link ? 0.95 : 1) * (1 + r.normal() * 0.13 * H.loose) + (RAISED.has(ch) ? 0.12 : 0) + (small(ch) && i && !small(chars[i - 1]) ? (/[PFTVWY]/.test(chars[i - 1]) ? 0.2 - H.gap * 0.4 : 0.07) : 0);
      shift = i ? Math.max(shift + gap, x - 0.45) : 0;
      const go = (s) => s.map((p) => ({ ...p, x: p.x + shift }));
      const strokes = L.strokes.map(go);
      const marks = L.marks.map(go);
      strokes.forEach((s, k) => {
        if (k === 0 && link) pen.points.push({ ...s[0], corner: s[0].corner || !L.g.flow }, ...s.slice(1));
        else {
          if (pen) runs.push(pen);
          pen = { points: s, from: i, to: i };
        }
        pen.to = i;
      });
      const body = pen.points;
      const next = chars[i + 1];
      const stay = canJoin && reach(i + 1) && !L.g.lift && body[body.length - 1].tail && r.next() < H.join;
      if (stay) body.pop(); // no end swing: the pen runs on
      else {
        // the swing at a word's end differs most of all
        if (body[body.length - 1].tail) {
          const e = body[body.length - 1];
          const v = body[body.length - 2];
          const k = clamp((next ? 0.7 : 0.9) + r.normal() * 0.16 * H.loose, 0.5, 1.4);
          Object.assign(e, { x: lerp(v.x, e.x, k), y: lerp(v.y, e.y, k), tail: false });
        }
        runs.push(pen);
        pen = null;
      }
      const wait = cursive && !L.g.now;
      for (const m of marks) (wait ? later : runs).push({ points: m, from: i, to: i, mark: true });
      placed = [...placed.slice(-3), ...strokes, ...(L.g.marks.length && L.g.marks[0][0].y < 1.2 ? marks : [])];
      x = Math.max(...strokes.flat().map((p) => p.x), i ? x : 0);
    });
    if (pen) runs.push(pen);

    // the pen moves
    const strokes = [];
    let t = 0;
    let from = null;
    const level = r.normal() * 0.03;
    for (const run of [...runs, ...later]) {
      const P = run.points;
      if (from) t += (0.07 + 0.05 * Math.sqrt(dist(from, P[0]))) * H.tempo; // through the air
      const samples = move(P, H, H.tempo * known * Math.exp(drift.tempo));
      const pressure = press(samples, H.pen, level, H.tempo);
      const pts = [];
      samples.forEach((s, k) => {
        const q = pts[pts.length - 1];
        if (!q || k === samples.length - 1 || Math.hypot(s.x - q[0], -s.y - q[1]) > 0.035) pts.push([s.x, -s.y, pressure[k], t + s.t]);
      });
      strokes.push({ points: pts, from: run.from, to: run.to, thin: SMALL[chars[run.from]] || chars[run.from] === "°" ? 0.66 : 1 });
      t += samples[samples.length - 1].t;
      from = P[P.length - 1];
    }
    // distances between words are seen at the height of small letters, not at the tip of a tall one
    const all = strokes.flatMap((s) => s.points);
    const low = all.filter(([, y]) => y > -1.2 && y < 0.2).map((p) => p[0]);
    const xs = (low.length ? low : all.map((p) => p[0])).map((v) => v * H.scale);
    for (const p of all) {
      p[0] *= H.scale;
      p[1] *= H.scale;
    }
    return { text, strokes, width: Math.max(...xs), left: Math.min(...xs), duration: t };
  };

  const space = () => H.word * H.scale * (1 + r.normal() * 0.05 * H.loose);
  /** New line: the hand starts again a little higher or lower and further in or out. */
  const line = () => {
    drift.base = r.normal() * 0.03 * H.drift;
    drift.size *= 0.5;
    return { indent: r.normal() * 0.18 * H.loose, slope: r.normal() * 0.006 * H.drift };
  };
  return { hand: H, word, space, line, random: r };
}

/** The pause after a word, in seconds: people breathe at a comma and think at a full stop. */
export const pause = (word, hand) => (/[.!?:]$/.test(word) ? 0.55 : /[,;]$/.test(word) ? 0.3 : 0.14) * hand.tempo;

/**
 * What a teacher does with the pen besides writing, as strokes like those of letters. Boxes are [x, y, w, h] in px,
 * size as in write().
 *   underline(box), circle(box), arrow([x, y], [x, y])
 */
export function createMarks({ hand = "clear", seed = 1, size = 24 } = {}) {
  const H = typeof hand === "string" ? HANDS[hand] : hand;
  const r = rng(hash(`${seed}/marks/${H.name}`));
  const near = (v, d) => v + r.normal() * d;
  const draw = (paths, start) => {
    let t = start;
    return paths.map((path) => {
      const samples = move(path.map(([x, y, corner]) => ({ x: x / size, y: -y / size, corner: !!corner })), H, H.tempo * 1.25);
      const p = press(samples, H.pen, 0.05, H.tempo);
      const points = samples.map((s, i) => [s.x * size, -s.y * size, p[i], t + s.t]);
      t += samples[samples.length - 1].t + 0.16 * H.tempo;
      return { points, width: H.pen.width * size * 1.35 * (0.4 + 0.6 * H.scale) };
    });
  };
  const s = size;
  return {
    underline: ([x, y, w, h], t = 0) => {
      const b = y + h;
      return draw([[[near(x - 0.2 * s, 0.12 * s), near(b, 0.06 * s)], [x + w * 0.5, near(b + 0.08 * s, 0.05 * s)], [near(x + w + 0.25 * s, 0.15 * s), near(b - 0.04 * s, 0.07 * s)]]], t);
    },
    circle: ([x, y, w, h], t = 0) => {
      const [cx, cy, a, b] = [x + w / 2, y + h / 2, (w / 2) * 1.1 + 0.62 * s, (h / 2) * 1.22 + 0.5 * s];
      // starts at the upper left, runs over its own beginning, never closes exactly
      const from = -2.2 + r.normal() * 0.12;
      return draw([Array.from({ length: 10 }, (_, i) => {
        const w0 = from - (i / 9) * (Math.PI * 2 + 0.45);
        const k = 1.01 + (i / 9) * 0.1 + r.normal() * 0.015; // outwards, so that its end does not run into the word
        return [cx + Math.cos(w0) * a * k, cy + Math.sin(w0) * b * k];
      })], t);
    },
    arrow: ([x0, y0], [x1, y1], t = 0) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const [ux, uy] = [(x1 - x0) / len, (y1 - y0) / len];
      const bow = near(0.1, 0.03) * len;
      const at = (back, side) => [x1 - ux * back - uy * side, y1 - uy * back + ux * side];
      // the head follows the way the shaft arrives, which the bow has turned
      const turn = Math.atan2(4 * bow, len) * 0.9;
      const head = (q) => at(0.75 * s * Math.cos(q), 0.75 * s * Math.sin(q));
      return draw([
        [[x0, y0], [(x0 + x1) / 2 + uy * bow, (y0 + y1) / 2 - ux * bow], [x1, y1]],
        [head(0.55 - turn), [x1, y1, true], head(-0.6 - turn)],
      ], t);
    },
  };
}

/**
 * Writes a text into a width. size = height of small letters in px; `air` = indexes of words that need room around them.
 * → { strokes: [{ points: [[x, y, pressure, seconds]], width, word }], words: [{ text, box, line, start, end }], w, h, duration }
 */
export function write(text, { hand = "clear", seed = 1, size = 24, width = Infinity, x = 0, y = 0, leading = 3.3, air = [] } = {}) {
  const pen = createWriter({ hand, seed });
  const strokes = [];
  const words = [];
  let line = pen.line();
  let row = 0;
  let cx = line.indent;
  let t = 0;
  let right = 0;
  const feed = () => {
    row++;
    line = pen.line();
    cx = line.indent;
    t += 0.35 * pen.hand.tempo;
  };
  for (const para of String(text).split("\n")) {
    if (words.length) feed();
    for (const part of para.split(/\s+/).filter(Boolean)) {
      const w = pen.word(part);
      if (cx > 0.5 && (cx + w.width) * size > width) feed();
      cx -= Math.min(0, w.left);
      if (cx > 0.5 && air.includes(words.length)) cx += 0.9;
      const top = 2.4 + row * leading;
      const put = ([px, py, p, pt]) => [x + (cx + px) * size, y + (top + py + (cx + px) * line.slope) * size, p, t + pt];
      for (const s of w.strokes) {
        const [xs, ys] = [0, 1].map((k) => s.points.map((p) => p[k]));
        const dot = Math.max(...xs) - Math.min(...xs) < 0.16 && Math.max(...ys) - Math.min(...ys) < 0.22; // a pen rests on a dot, so it is thicker than a line
        const points = s.points.map(put).map((p) => (dot ? [p[0], p[1], Math.max(0.62, p[2]), p[3]] : p));
        strokes.push({ points, width: pen.hand.pen.width * size * 1.35 * (0.4 + 0.6 * pen.hand.scale) * s.thin * (dot ? 1.5 : 1), word: words.length, line: row });
      }
      words.push({ text: part, line: row, start: t, end: t + w.duration, box: [x + (cx + w.left) * size, y + (top - 2.2) * size, (w.width - w.left) * size, 3.2 * size] });
      right = Math.max(right, (cx + w.width) * size);
      cx += w.width + pen.space() + (air.includes(words.length - 1) ? 0.9 : 0);
      t += w.duration + pause(part, pen.hand);
    }
  }
  return { strokes, words, w: right, h: (2.4 + row * leading + 1.2) * size, duration: t };
}

/** The characters of a text that no hand can write (they would become a dot). */
export const unwritable = (text) => [...new Set([...String(text)].filter((c) => !/\s/.test(c) && !SMALL[c] && !LETTERS[c] && !LETTERS[c.normalize("NFD")[0]]))];
