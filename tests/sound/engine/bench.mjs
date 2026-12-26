// How much of one processor core a full song needs: 24 tracks (drums, 8 synthesizers with chords, 15 recordings of which
// half have another sample rate), 2 buses, 40 effects, 3 minutes.
//
//   node tests/sound/engine/bench.mjs
import { encodePlan } from "../../../app/src/engine/sound/plan-bin.js";
import { diffPlan } from "../../../app/src/engine/sound/plan.js";
import { neededChunks } from "../../../app/src/platform/sound/chunks.js";
import { fileURLToPath } from "node:url";
import { WasmEngine, hashId } from "../../../app/src/platform/sound/wasm.js";
import { pcmFor, wasm } from "./all.mjs";

export function bigSong(seconds = 180) {
  const rate = 48000;
  const length = seconds * rate;
  const plan = { version: 1, rate, from: 0, to: length, length, tempo: [{ frame: 0, tick: 0, bpm: 120 }], meter: [{ frame: 0, num: 4, den: 4 }], sources: [], nodes: [], connections: [], notes: [], clips: [], curves: [] };
  const node = (id, kind, type = "", params = {}, pads = []) => plan.nodes.push({ id, kind, track: id.split(":")[0], type, preset: "", on: true, params, pads }) - 1;
  const connect = (from, to, gain = 0, port = 0) => plan.connections.push({ from, to, port, gain }) - 1;
  for (let i = 0; i < 4; i++) plan.sources.push({ id: `s${i}`, kind: "media", ref: "", rate: i % 2 ? 44100 : 48000, channels: 1 + (i >> 1), frames: 30 * rate });
  const kinds = ["eq", "compressor", "saturation", "chorus", "gate", "filter"];
  let effects = 0;
  const strips = [];
  const beat = rate / 2;
  for (let t = 0; t < 24; t++) {
    let last;
    if (t === 0) {
      last = node("t0:in", "instrument", "drums");
      for (let at = 0; at < length; at += beat / 4) for (const [note, every] of [[42, 1], [36, 4], [38, 8], [46, 6], [39, 16]]) if ((at / (beat / 4)) % every === 0) plan.notes.push({ at, len: 1000, node: last, note, velocity: 100, gain: 0 });
    } else if (t < 9) {
      last = node(`t${t}:in`, "instrument", "synth", { release: 0.4 });
      for (let at = 0; at < length; at += 2 * beat) for (const n of [48, 55, 60, 64]) plan.notes.push({ at, len: 2 * beat, node: last, note: n + (t % 5), velocity: 90, gain: 0 });
    } else {
      last = node(`t${t}:in`, "player");
      for (let at = 0; at < length; at += 20 * rate) plan.clips.push({ at, len: Math.min(20 * rate, length - at), node: last, id: `c${t}-${at}`, source: t % 4, in: 1000 * t, frames: 20 * rate, gain: -6, fadeIn: 200, fadeOut: 200, shapeIn: "power", shapeOut: "power", speed: 1, stretch: 1, semitones: 0, reverse: false });
    }
    for (let k = 0; k < (t < 13 ? 2 : 1); k++) {
      const type = kinds[(t + k * 2) % kinds.length];
      const n = node(`t${t}:f${k}`, "effect", type);
      connect(last, n);
      last = n;
      effects++;
    }
    const s = node(`t${t}`, "strip", "", { gain: -14, pan: ((t % 5) - 2) / 3, mute: false });
    connect(last, s);
    strips.push(s);
  }
  const buses = ["reverb", "delay"].map((type, i) => {
    const input = node(`b${i}:in`, "sum");
    strips.forEach((s) => connect(s, input, -15));
    const f = node(`b${i}:f`, "effect", type, { mix: 1 });
    connect(input, f);
    const s = node(`b${i}`, "strip", "", { gain: 0, pan: 0, mute: false });
    connect(f, s);
    effects++;
    return s;
  });
  let last = node("master:in", "sum");
  for (const s of [...strips, ...buses]) connect(s, last);
  for (const type of ["limiter"]) {
    const f = node("master:f", "effect", type);
    connect(last, f);
    last = f;
    effects++;
  }
  connect(last, node("master", "strip", "", { gain: 0, pan: 0, mute: false }));
  plan.notes.sort((a, b) => a.at - b.at);
  plan.clips.sort((a, b) => a.at - b.at);
  return { plan, effects };
}

async function main() {
  const { plan, effects } = bigSong();
  const code = wasm();
  const ms = (f) => {
    const t = performance.now();
    const r = f();
    return [performance.now() - t, r];
  };
  const [encode, bytes] = ms(() => encodePlan(plan));
  const engine = new WasmEngine(code);
  const [load] = ms(() => engine.load(bytes));
  // The same 10 seconds several times; the quickest run of every piece of 0.2 seconds is what the engine needs when
  // other programs do not take the processor away.
  const pcm = pcmFor(plan);
  const pieces = Array(50).fill(Infinity);
  let whole = 0;
  let top = 0;
  for (let round = 0; round < 6; round++) {
    const e = new WasmEngine(code);
    e.load(bytes);
    for (const c of neededChunks(plan, 0, 10 * plan.rate).values()) e.putChunk(hashId(plan.sources[c.source].id), c.index, await pcm(plan.sources[c.source].id, c.index));
    e.start(0, null);
    for (let p = 0; p < pieces.length; p++) {
      const [t] = ms(() => {
        for (let i = 0; i < 75; i++) top = Math.max(top, e.process()[9]);
      });
      pieces[p] = Math.min(pieces[p], t);
      whole += t;
    }
  }
  const quiet = pieces.reduce((a, b) => a + b) / 1000 / 10;
  console.log(`${effects} effects, ${plan.notes.length} notes, ${plan.clips.length} clips, peak ${top.toFixed(2)}`);
  console.log(`undisturbed ${(quiet * 100).toFixed(1)} % of one core, so 3 minutes export in ${(quiet * 180).toFixed(1)} s; measured with everything else that runs here: ${((whole / 60000) * 100).toFixed(1)} %`);
  const next = structuredClone(plan);
  next.nodes.find((n) => n.id === "t3").params.gain = -9;
  const [diff, patch] = ms(() => encodePlan(diffPlan(plan, next)));
  engine.start(0, null);
  const blocks = [];
  for (let i = 0; i < 4000; i++) blocks.push(ms(() => engine.process())[0]);
  const [apply] = ms(() => engine.patch(patch));
  blocks.sort((a, b) => a - b);
  console.log(`plan: encode ${encode.toFixed(1)} ms, load ${load.toFixed(1)} ms; patch: make ${diff.toFixed(1)} ms, apply ${apply.toFixed(2)} ms`);
  console.log(`one block lasts 2.67 ms, computing it takes ${blocks[2000].toFixed(3)} ms (middle), ${blocks[3960].toFixed(3)} ms (99 of 100), ${blocks.at(-1).toFixed(3)} ms (most)`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
