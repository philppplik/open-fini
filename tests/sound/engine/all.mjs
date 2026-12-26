// A plan with every effect, every drum, the synthesizer in several settings and clips read in every way, and a recipe for
// its recordings. The Rust engine and the WebAssembly module must give the same bits for it.
//
//   node tests/sound/engine/all.mjs       writes all.ofsp and hashes.json after a deliberate change of the engine
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import catalog from "../../../app/src/platform/sound/catalog.js";
import { decodePlan, encodePlan } from "../../../app/src/engine/sound/plan-bin.js";
import { planarChunk } from "../../../app/src/platform/sound/chunks.js";
import { renderPlan } from "../../../app/src/platform/sound/render.js";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
export const wasm = () => readFileSync(here("../../../app/vendor/engines/of-sound.wasm"));

/** Recordings for tests, made of whole numbers so that every system has the same. */
export const noise = (i) => (((i * 7919) % 2003) - 1000) / 4000 + (((i % 200) - 100) / 100) * 0.25;
export function pcmFor(plan) {
  const made = new Map();
  return async (id, index) => {
    const s = plan.sources.find((x) => x.id === id);
    if (!made.has(id)) made.set(id, [Float32Array.from({ length: s.frames }, (_, i) => noise(i))]);
    return planarChunk(s, made.get(id), index);
  };
}

export function everything() {
  const plan = { version: 1, rate: 48000, from: 0, to: 192000, length: 192000, tempo: [{ frame: 0, tick: 0, bpm: 120 }, { frame: 96000, tick: 3840, bpm: 97.3 }], meter: [{ frame: 0, num: 4, den: 4 }], sources: [], nodes: [], connections: [], notes: [], clips: [], curves: [] };
  const node = (id, kind, type = "", params = {}, pads = []) => plan.nodes.push({ id, kind, track: id, type, preset: "", on: true, params, pads }) - 1;
  const connect = (from, to, gain = 0, port = 0) => plan.connections.push({ from, to, port, gain }) - 1;
  const source = (id, rate, channels, frames) => plan.sources.push({ id, kind: "media", ref: id, rate, channels, frames }) - 1;
  const [a, b] = [source("s1", 48000, 1, 150000), source("s2", 44100, 2, 150000)];
  const strips = [];
  const strip = (id, last, params = {}) => {
    const s = node(id, "strip", "", { gain: -9, pan: 0, mute: false, ...params });
    connect(last, s);
    return strips.push(s) - 1;
  };
  const pads = catalog.drumVoices.map((voice, i) => ({ note: 36 + i, source: -1, params: { voice, tune: (i % 5) - 2, pan: ((i % 3) - 1) / 2, ...(i === 3 && { choke: 1 }), ...(i === 2 && { choke: 1, cutoff: 6000, resonance: 0.5, drive: 0.3 }) } }));
  pads.push({ note: 60, source: a, params: { tune: 3, decay: 0.4 } });
  const drums = node("drums", "instrument", "drums", {}, pads);
  pads.forEach((p, i) => plan.notes.push({ at: i * 5003, len: 100, node: drums, note: p.note, velocity: 60 + i * 4, gain: 0 }, { at: 90001 + i * 3001, len: 100, node: drums, note: p.note, velocity: 127, gain: -3 }));
  strip("t1", drums);
  const synths = [{}, { wave1: "square", wave2: "triangle", tune2: 7, slope: "24", resonance: 0.8, drive: 0.4, lfoCutoff: 1, lfoPitch: 12 }, { mono: true, glide: 0.2, sub: 0.6, noise: 0.2, filter: "bandpass" }];
  synths.forEach((params, k) => {
    const n = node(`syn${k}`, "instrument", "synth", params);
    for (let i = 0; i < 12; i++) plan.notes.push({ at: i * 15000 + k * 777, len: 14000 + k * 4000, node: n, note: 40 + ((i * 7) % 24) + k * 5, velocity: 50 + i * 6, gain: 0 });
    strip(`t${k + 2}`, n, { pan: (k - 1) * 0.7 });
  });
  const player = node("aud", "player");
  const clip = (id, at, more) => plan.clips.push({ at, len: 40000, node: player, id, source: a, in: 0, frames: 40000, gain: -6, fadeIn: 500, fadeOut: 9000, shapeIn: "power", shapeOut: "smooth", speed: 1, stretch: 1, semitones: 0, reverse: false, ...more });
  clip("c1", 0, {});
  clip("c2", 30000, { source: b, in: 70000, shapeIn: "sharp", shapeOut: "linear" });
  clip("c3", 60000, { speed: 1.7, reverse: true, frames: 68000 });
  clip("c4", 95000, { stretch: 1.25, semitones: -3, frames: 32000 });
  clip("c5", 130000, { source: b, stretch: 0.8, frames: 50000, shapeIn: "hold" });
  strip("t9", player);
  const input = node("sum", "sum");
  strips.forEach((s, i) => connect(s, input, -i));
  let last = input;
  for (const e of catalog.effects) {
    const params = Object.fromEntries(e.params.map((p, i) => [p.id, p.type === "range" ? p.default + (p.max - p.default) * 0.1 * (i % 3) : p.type === "choice" ? p.options[i % p.options.length] : p.default]));
    if ("mix" in params) params.mix = 0.5;
    const n = node(e.id, "effect", e.id, params);
    connect(last, n);
    if (e.id === "compressor" || e.id === "gate") connect(strips[0], n, 0, 1);
    last = n;
  }
  const master = node("master", "strip", "", { gain: 0, pan: 0, mute: false });
  connect(last, master);
  plan.curves.push({ target: "node", index: strips[1], param: "gain", points: [[0, -30, "smooth"], [60000, -6, "hold"], [120000, -14, "linear"]] });
  plan.curves.push({ target: "node", index: strips[2], param: "pan", points: [[0, -1, "linear"], [190000, 1, "linear"]] });
  plan.notes.sort((x, y) => x.at - y.at);
  return plan;
}

/** Two numbers over the bits of a sound; `hash` in engines/crates/of-sound/tests/equal.rs is the same. */
export function hashSound(channels) {
  let [a, b] = [0x811c9dc5, 1];
  for (const c of channels)
    for (const w of new Uint32Array(c.buffer, c.byteOffset, c.length)) {
      a = Math.imul(a ^ w, 0x01000193) >>> 0;
      b = (Math.imul((b << 5) | (b >>> 27), 0x9e3779b1) + w) >>> 0;
    }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

export const CASES = ["../model/fixtures/beat", "../model/fixtures/song", "../model/fixtures/audio", "../model/fixtures/speech", "./all"];
export async function renderCase(name) {
  const plan = decodePlan(new Uint8Array(readFileSync(here(`${name}.ofsp`))));
  return renderPlan(wasm(), plan, { from: 0, to: Math.min(plan.length, 240000), pcm: pcmFor(plan) });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(here("all.ofsp"), encodePlan(everything()));
  const hashes = {};
  for (const name of CASES) hashes[name] = hashSound((await renderCase(name)).channels);
  writeFileSync(here("hashes.json"), `${JSON.stringify(hashes, null, 2)}\n`);
  console.log(hashes);
}
