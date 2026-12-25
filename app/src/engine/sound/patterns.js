// Patterns as a step grid (docs/concepts/sound-studio.md §3, Beat making). Pure: reads a model and returns the
// operations of ops.js that make a change, so the grid, the assistant and `ofini` write a beat in the same way.
//
//   A cell is one step of one row (lane). `pattern.step` is the width of a step; a hit belongs to the cell it lies in,
//   so rhythms on another grid stay visible and are never moved by themselves.
//
//   GRIDS, stepOf(p), stepsOf(p), cells(p, note) → Map(step → hit), rowsOf(instrument, p) → [{ note, name, role, pad }]
//   soloRows(model, rows) → a model for the plan in which only these rows sound
//   roleOf(pad, note)              kick | snare | hat | cymbal | tom | perc | bass: colors, variations and fills need it
//   setCell(p, id, note, step, { velocity?, extras? } | null, { cycle? }) → ops
//   paintCells(p, id, note, { <step>: { velocity?, extras? } | null }, { cycle? }) → ops       several cells at once
//        `cycle`: the row repeats every that many steps, so the change is written to every turn
//   repeatRow(p, id, note, steps)  writes the first `steps` steps over the whole pattern (3 against 4, 5 against 4 …)
//   shiftRow(p, id, note, by)      turns a row by steps, what leaves on one side comes back on the other
//   fillRow(p, id, note, every)    a hit on every n-th step      euclid(hits, steps, turn) → steps with an even spread
//   resize(model, id, steps)       longer: the rhythm is repeated; shorter: hits behind the end are kept for later
//   setGrid(p, id, step)           other step width at the same length
//   vary(p, id, { seed, roles })   another version that keeps the main beats      fill(…)   a run-up in the last beat
//   recordHits(model, track, hits, { strength, step }) → { ops, lost }       hits: [{ note, velocity, frame }]
//   nextRepeat(tick, every, swing) → the next tick of a note repeat           fromText("x..x", step) → lane
import { STEP, framesToTicks } from "./time.js";
import { lane, own, seededRandom, trackClips } from "./model.js";
import { swung } from "./plan.js";

/** Widths of a step: eighths, sixteenths, their triplets and thirty-seconds. */
export const GRIDS = Object.freeze([480, 320, 240, 160, 120]);
export const MAX_STEPS = 64;
export const DEFAULT_VELOCITY = 96;

export const stepOf = (p) => p.step ?? STEP;
export const stepsOf = (p) => Math.max(1, Math.ceil(p.len / stepOf(p)));
export const fromText = lane;
const laneOf = (p, note) => (own(p.lanes, note) ? p.lanes[note] : []);
const put = (id, note, hits) => ({ op: "pattern.lane", id, note: Number(note), hits: hits.length ? hits : null });
const clampVelocity = (v) => Math.max(1, Math.min(127, Math.round(v)));

/** The hits of a row by step; of several hits inside one step the first one. */
export function cells(p, note) {
  const step = stepOf(p);
  const out = new Map();
  for (const hit of laneOf(p, note)) {
    const s = Math.floor(hit[0] / step);
    if (hit[0] < p.len && !out.has(s)) out.set(s, hit);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- rows

const BY_VOICE = { kick: "kick", snare: "snare", clap: "snare", snap: "snare", rim: "snare", "hat-closed": "hat", "hat-open": "hat", shaker: "hat", crash: "cymbal", ride: "cymbal", tom: "tom" };
const BY_NOTE = { 35: "kick", 36: "kick", 37: "snare", 38: "snare", 39: "snare", 40: "snare", 41: "tom", 42: "hat", 43: "tom", 44: "hat", 45: "tom", 46: "hat", 47: "bass", 48: "tom", 49: "cymbal", 51: "cymbal" };
/** What a row does in a beat. A kick with a long tail is played as a bass. */
export const roleOf = (pad, note) => (pad?.voice === "kick" && (pad.params?.decay || 1) >= 2.5 ? "bass" : BY_VOICE[pad?.voice] || (pad?.voice ? "perc" : BY_NOTE[note] || "perc"));

/** The rows of a pattern: every pad of the instrument and every note it plays besides, from low to high. */
export function rowsOf(instrument, p) {
  const pads = instrument?.pads || {};
  const notes = new Set([...Object.keys(pads), ...Object.keys(p?.lanes || {})]);
  return [...notes].map(Number).sort((a, b) => a - b).map((note) => ({ note, name: pads[note]?.name || "", role: roleOf(pads[note], note), pad: pads[note] || null }));
}
/** The model with only some rows of a kit switched on: `rows` { <track>: [notes] }. Personal, so it never enters the song. */
export function soloRows(model, rows = {}) {
  const alone = Object.entries(rows).filter(([id, notes]) => notes.length && own(model.tracks, id) && model.instruments[model.tracks[id].inst]?.type === "drums");
  if (!alone.length) return model;
  const instruments = { ...model.instruments };
  for (const [id, notes] of alone) {
    const inst = instruments[model.tracks[id].inst];
    const played = trackClips(model, id).flatMap((c) => Object.keys(model.patterns[c.pattern]?.lanes || {}));
    const all = new Set([...Object.keys(inst.pads || {}), ...played]);
    instruments[model.tracks[id].inst] = { ...inst, pads: Object.fromEntries([...all].map((n) => [n, notes.includes(Number(n)) ? inst.pads?.[n] || {} : { ...inst.pads?.[n], mute: true }])) };
  }
  return { ...model, instruments };
}
export const rolesOf = (instrument, p) => Object.fromEntries(rowsOf(instrument, p).map((r) => [r.note, r.role]));

// ------------------------------------------------------------------------------------------------- editing

const cleanExtras = (x) => {
  const out = Object.fromEntries(Object.entries(x || {}).filter(([k, v]) => v !== undefined && v !== null && !(k === "chance" && v >= 1) && !(k === "repeats" && v <= 1) && !(k === "shift" && v === 0)));
  return Object.keys(out).length ? out : null;
};
const hitOf = (tick, velocity, extras) => {
  const x = cleanExtras(extras);
  return x ? [tick, clampVelocity(velocity), x] : [tick, clampVelocity(velocity)];
};

export function paintCells(p, id, note, changes, { cycle = 0 } = {}) {
  const step = stepOf(p);
  const steps = stepsOf(p);
  const every = cycle > 0 && cycle < steps ? cycle : steps;
  const wanted = new Map();
  for (const [s, value] of Object.entries(changes)) for (let at = Number(s) % every; at < steps; at += every) wanted.set(at, value);
  const old = cells(p, note);
  const rest = laneOf(p, note).filter(([tick]) => tick >= p.len || !wanted.has(Math.floor(tick / step)));
  const added = [...wanted].filter(([s, v]) => v && s >= 0).map(([s, v]) => {
    const [tick, velocity, extras] = old.get(s) || [s * step, DEFAULT_VELOCITY];
    return hitOf(tick, v.velocity ?? velocity, { ...extras, ...v.extras });
  });
  return [put(id, note, [...rest, ...added].sort((a, b) => a[0] - b[0]))];
}
export const setCell = (p, id, note, step, value, options) => paintCells(p, id, note, { [step]: value }, options);

export function repeatRow(p, id, note, steps) {
  const len = Math.max(1, Math.floor(steps)) * stepOf(p);
  const part = laneOf(p, note).filter(([t]) => t < Math.min(len, p.len));
  const out = [];
  for (let at = 0; at < p.len; at += len) for (const [t, ...rest] of part) if (at + t < p.len) out.push([at + t, ...rest]);
  return [put(id, note, out)];
}

export function shiftRow(p, id, note, by) {
  const move = by * stepOf(p);
  const inside = laneOf(p, note).filter(([t]) => t < p.len).map(([t, ...rest]) => [(((t + move) % p.len) + p.len) % p.len, ...rest]);
  return [put(id, note, [...inside, ...laneOf(p, note).filter(([t]) => t >= p.len)].sort((a, b) => a[0] - b[0]))];
}

export function fillRow(p, id, note, every, velocity = DEFAULT_VELOCITY) {
  const out = [];
  for (let s = 0; s < stepsOf(p); s += every) out.push([s * stepOf(p), s % (every * 2) ? clampVelocity(velocity * 0.8) : velocity]);
  return [put(id, note, out)];
}

/** `hits` spread over `steps` as evenly as whole steps allow; the first one stands on 0 before the turn. */
export function euclid(hits, steps, turn = 0) {
  const n = Math.max(0, Math.min(hits, steps));
  return Array.from({ length: n }, (_, i) => (Math.ceil((i * steps) / n) + (((turn % steps) + steps) % steps)) % steps).sort((a, b) => a - b);
}

export function resize(model, id, steps) {
  const p = model.patterns[id];
  const len = Math.max(1, Math.min(MAX_STEPS, Math.round(steps))) * stepOf(p);
  const ops = [{ op: "pattern.update", id, set: { len } }];
  // what lies behind the end was cut off before: it comes back as it was, and nothing is repeated over it
  if (len > p.len && !Object.values(p.lanes).some((l) => l.some(([t]) => t >= p.len)))
    for (const note of Object.keys(p.lanes)) ops.push(...repeatRow({ ...p, len }, id, note, stepsOf(p)));
  return ops;
}

export const setGrid = (p, id, step) => (Math.ceil(p.len / step) > MAX_STEPS ? [] : [{ op: "pattern.update", id, set: { step } }]);

// ------------------------------------------------------------------------------------------------- variations

/**
 * Another version of the same beat: the hits on the main beats of kick and snare stay, the hats move a little, soft hits
 * come and go between them. The same seed gives the same version.
 */
export function vary(p, id, { seed = 1, roles = {} } = {}) {
  const random = seededRandom(seed);
  const step = stepOf(p);
  const steps = stepsOf(p);
  const beat = Math.max(1, Math.round(960 / step));
  const ops = [];
  for (const note of Object.keys(p.lanes)) {
    const role = roles[note] || "perc";
    const have = cells(p, note);
    if (!have.size || role === "cymbal") continue;
    const out = new Map(have);
    const loud = Math.max(...[...have.values()].map((h) => h[1]));
    for (let s = 0; s < steps; s++) {
      const main = s % beat === 0;
      const hit = have.get(s);
      const dice = random();
      if (hit) {
        if (!main && have.size > 2 && dice < (role === "kick" || role === "bass" ? 0.25 : 0.14)) out.delete(s);
        else if (role === "hat" && !main && dice > 0.9) out.set(s, hitOf(hit[0], hit[1], { ...hit[2], repeats: 2 }));
        else if (role !== "kick") out.set(s, hitOf(hit[0], hit[1] + (random() - 0.5) * 22, hit[2]));
      } else if (!main && dice < { kick: 0.1, bass: 0.05, snare: 0.05, hat: 0.1, perc: 0.08, tom: 0.05 }[role]) out.set(s, hitOf(s * step, loud * (role === "snare" ? 0.4 : 0.68)));
    }
    const hits = [...out.values(), ...laneOf(p, note).filter(([t]) => t >= p.len)].sort((a, b) => a[0] - b[0]);
    ops.push(put(id, note, hits));
  }
  return ops;
}

/** A run-up in the last beat (or `beats`): kick and snare make room for a roll that grows louder. */
export function fill(p, id, { seed = 1, roles = {}, beats = 1 } = {}) {
  const random = seededRandom(seed);
  const notes = Object.keys(roles);
  const pick = (...want) => want.map((r) => notes.filter((n) => roles[n] === r)).find((l) => l.length) || [];
  const drums = [...pick("snare").slice(0, 1), ...pick("tom", "perc").slice().reverse()];
  if (!drums.length) return [];
  const from = Math.max(0, p.len - beats * 960);
  const lanes = {};
  for (const n of Object.keys(p.lanes)) if (roles[n] !== "hat" && roles[n] !== "cymbal") lanes[n] = laneOf(p, n).filter(([t]) => t < from || t >= p.len);
  const count = Math.round((p.len - from) / STEP);
  for (let i = 0; i < count; i++) {
    if (count > 4 && i % 2 && random() < 0.35) continue;
    const n = drums[Math.min(drums.length - 1, Math.floor((i / count) * drums.length))];
    (lanes[n] ||= [...laneOf(p, n)]).push(hitOf(from + i * STEP, 70 + (48 * (i + 1)) / count, i === count - 1 && random() < 0.5 ? { repeats: 2 } : null));
  }
  return Object.entries(lanes).map(([n, hits]) => put(id, n, hits.sort((a, b) => a[0] - b[0])));
}

// ------------------------------------------------------------------------------------------------- playing by hand

/** The tick of the grid that is heard at `at` with this swing. */
export function unswung(at, swing) {
  if (swing === 0.5) return at;
  const pair = 2 * STEP;
  const pos = ((at % pair) + pair) % pair;
  const half = pair * swing;
  return at - pos + (pos < half ? (pos / half) * STEP : STEP + ((pos - half) / (pair - half)) * STEP);
}

/**
 * Hits played by hand as notes of the patterns that were heard at that moment.
 * @param {object} model
 * @param {string} track
 * @param {{ note: number, velocity: number, frame: number }[]} hits   `frame`: position in the song that was heard
 * @param {{ strength?: number }} [o]   1 puts every hit on the grid, 0 keeps it as it was played
 * @returns {{ ops: object[], lost: number }}   `lost`: hits where the track has no pattern
 */
export function recordHits(model, track, hits, { strength = 1 } = {}) {
  const clips = trackClips(model, track).filter((c) => c.type === "pattern");
  const found = new Map(); // pattern id → Map("note/tick" → row)
  let lost = 0;
  for (const { note, velocity, frame } of hits) {
    const at = framesToTicks(model, Math.max(0, frame));
    // the first hit of a bar is often a little early: it belongs to the clip that begins there
    const clip = clips.find((c) => at >= c.at && at < c.at + c.len) || clips.find((c) => at < c.at && c.at - at < STEP / 2);
    if (!clip) {
      lost++;
      continue;
    }
    const p = model.patterns[clip.pattern];
    const step = stepOf(p);
    const swing = p.swing ?? model.swing;
    const inside = at - clip.at + (clip.offset || 0);
    const grid = Math.round(unswung(inside, swing) / step) * step;
    const shift = Math.max(-step, Math.min(step, Math.round((inside - swung(grid, swing)) * (1 - strength))));
    const tick = ((grid % p.len) + p.len) % p.len;
    const rows = found.get(clip.pattern) || found.set(clip.pattern, new Map()).get(clip.pattern);
    const key = `${note}/${tick}`;
    if (!rows.has(key) || rows.get(key)[2] < velocity) rows.set(key, [note, ...hitOf(tick, velocity, { shift })]);
  }
  return { ops: [...found].map(([id, rows]) => ({ op: "pattern.notes", id, add: [...rows.values()] })), lost };
}

/** The first tick after `tick` where a repeated note sounds, on the same swung grid as the pattern. */
export function nextRepeat(tick, every, swing = 0.5) {
  let n = Math.max(0, Math.floor(unswung(tick, swing) / every));
  while (swung(n * every, swing) <= tick) n++;
  return swung(n * every, swing);
}
