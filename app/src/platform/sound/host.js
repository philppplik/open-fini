// Runs an engine next to the audio clock: takes the messages of the page and reports back. The AudioWorklet, the worker
// and the page itself (when neither works) all use this one, so they behave alike.
//
//   in    { t: "load" | "patch", plan, seq }   { t: "start", at, loop, run }   { t: "stop" }
//         a patch may carry { loop, run }: the loop that belongs to the changed song. { t: "loop", loop, run }: only that
//         { t: "trigger", key, track, note, velocity }   { t: "release", key }
//         { t: "chunk", source, index, data }   { t: "drop", source, index }
//   out   { t: "done", seq, error }                       after load and patch
//         { t: "state", run, frame, position, playing, latency, turns, sounding, meters, problems }    about 30 times a second
import { BLOCK, WasmEngine } from "./wasm.js";

export function createHost(code, post, rate) {
  const engine = new WasmEngine(code);
  const every = Math.max(1, Math.round(rate / 30 / BLOCK));
  let loaded = false;
  let playing = false;
  let start = null; // waits for the next block, so a stop right after it makes no sound
  let count = 0;
  let report = false; // a change is told at once
  let turns = 0;
  let run = 0;
  let loop = null;
  let quiet = 0; // blocks of silence
  const live = new Map();

  /** Another loop without a gap. `run` marks the states from now on: older ones speak of the old loop. */
  function turnIn(m, inside) {
    if (start) return void ((start.loop = m.loop), (start.run = m.run));
    if (!playing) return;
    engine.loop(m.loop, inside);
    ({ loop, run } = m);
    turns = 0;
    report = true;
  }

  return {
    handle(m) {
      if (m.t === "load" || m.t === "patch") {
        if (m.t === "load") {
          engine.stop();
          (playing = false), (start = null);
        }
        const error = m.t === "load" ? engine.load(m.plan) : engine.patch(m.plan);
        loaded ||= !error;
        if (!error && m.t === "patch" && m.run !== undefined) turnIn(m, false);
        post({ t: "done", seq: m.seq, error });
      } else if (m.t === "start") start = { ...m };
      else if (m.t === "loop") turnIn(m, true);
      else if (m.t === "stop") {
        if (start) start = null;
        if (playing) engine.stop();
        playing = false;
        report = true;
      } else if (m.t === "chunk") engine.putChunk(m.source, m.index, m.data);
      else if (m.t === "drop") engine.dropChunk(m.source, m.index);
      else if (m.t === "trigger") {
        const id = engine.trigger(m.track, m.note, m.velocity);
        if (id) live.set(m.key, id);
      } else if (m.t === "release") {
        engine.release(live.get(m.key) || 0);
        live.delete(m.key);
      }
    },

    /** The next 128 frames (see WasmEngine.process), or null before a song is loaded. `frame`: time of the audio clock. */
    block(frame) {
      if (!loaded) return null;
      if (start) {
        engine.start(start.at, start.loop);
        ({ loop, run } = start);
        start = null;
        playing = report = true;
        turns = 0;
      }
      const before = engine.position;
      const out = engine.process();
      const after = engine.position;
      if (loop && after < before) turns++;
      let top = 0;
      for (let i = 0; i < out.length; i += 7) top = Math.max(top, Math.abs(out[i]));
      quiet = top > 1e-6 ? 0 : quiet + 1;
      if (report || ++count >= every) {
        const problems = [];
        for (let p = engine.problem(); p; p = engine.problem()) problems.push(p);
        // the position after this block, at the time this block has ended
        post({ t: "state", run, frame: frame + BLOCK, position: after, playing, latency: engine.latency, turns, sounding: quiet < every * 30, meters: engine.meters(), problems });
        (count = 0), (report = false);
      }
      return out;
    },
  };
}
