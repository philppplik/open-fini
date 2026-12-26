// The sound runtime: moves a plan (engine/sound/plan.js) into an engine and handles what can go wrong. The studios only
// see this interface (docs/adr/0044-sound-engine.md); which engine runs behind it is decided here.
//
//   createSoundRuntime({ now?, prefer?, decode? }) → runtime          the engine that works on this device; never fails
//       now       clock of the silent engine, in milliseconds
//       prefer    "worklet" (default), "worker" or "page": where to begin; the later ones follow when it fails
//       decode    (file, source) → channels, or { read(index) → piece } for files that are read bit by bit (feeder.js)
//
// A runtime (positions are frames of the plan's song, times never come from Date)
//   kind                                "silent" | "worklet" | "worker" | "native"
//   load(plan, sources) → Promise       a new song. sources(id) → Promise<{ mime, name, bytes } | null> gives the file of a
//                                       plan source when the engine needs it (null: missing, reported as a problem)
//   patch(plan) → Promise               the same song after an edit: the whole new plan; the runtime works out the
//                                       difference (diffPlan) and unchanged tracks keep their state and their reverb tails
//   start(at = position(), { loop: [from, to] | null }) → Promise    must come from a click or a key the first time
//   seek(at) → Promise                  moves the playhead: a playing song goes on from there, with its loop; a resting one
//                                       stays silent and has the recordings ready
//   wake() → Promise<boolean>           opens the audio device ahead of the first note, so it does not come late. Only after
//                                       the person clicked or pressed a key; true when the device runs
//   stop() → position                   playing → boolean
//   position() → frames                 what is heard now, from the audio clock; call it once per picture
//   trigger(track, note, velocity) → release()   plays a note at once, also while stopped (pads, keys)
//   meters() → { tracks: { <id>: { peak: [L, R] } }, master: { peak: [L, R], lufs, momentary, integrated, truePeak, correlation }, effects: { <id>: dB } }
//                                       dB; −Infinity is silence. `lufs` is the loudness of the last three seconds, null
//                                       until something was measured. `effects`: how much an effect turns the level down
//   renderOffline(plan, { from, to }?, { sources, onProgress?, signal? }?) → Promise<{ rate, channels: [Float32Array, Float32Array] }>
//   onProblem(cb) → off()               cb({ code, message, track?, clip?, source?, effect? }): "no-output", "suspended",
//                                       "missing-source", "too-slow", "effect-failed", "engine-lost". Playing goes on
//                                       without the part
//   dispose()
//
// Without an audio device (Node.js) the engine is the silent one: its clock runs, so transport, playhead and loops work;
// nothing is heard and offline renders are silence of the right length. render.js makes real exports there.
import { diffPlan } from "../../engine/sound/plan.js";
import { encodePlan } from "../../engine/sound/plan-bin.js";
import { openStream, openWorklet } from "./backends.js";
import { createFeeder, decodeFile } from "./feeder.js";
import { createSilentClock } from "./silent.js";
import { hashId } from "./wasm.js";

const SILENCE = Object.freeze({ peak: [-Infinity, -Infinity] });
const IDLE = 30000; // ms of silence after which the audio device is released
const dB = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

let engine = null; // the module, loaded once and only when a song is played or exported
function engineCode() {
  engine ||= fetch(new URL("../../../vendor/engines/of-sound.wasm", import.meta.url)).then((res) => {
    if (!res.ok) throw new Error(`The sound engine could not be loaded (${res.status}).`);
    return res.arrayBuffer();
  });
  engine.catch(() => (engine = null)); // offline now, perhaps not later
  return engine;
}

export function createSoundRuntime({ now, prefer = "worklet", decode = decodeFile } = {}) {
  const Context = globalThis.AudioContext;
  const listeners = new Set();
  const reported = new Set();
  const silent = Context ? null : createSilentClock(now);
  let kind = silent ? "silent" : prefer === "worklet" ? "worklet" : "worker";
  let plan = null;
  let files = async () => null;
  let ctx = null;
  let backend = null;
  let feeder = null;
  let level = ["worklet", "worker", "page"].indexOf(prefer); // how far the fallback went
  let crashes = 0;
  let queue = Promise.resolve(); // load and patch, one after the other
  let playing = false;
  let from = 0;
  let loop = null;
  let run = 0;
  let last = null; // newest state of the engine
  let heard = 0; // time of the last sound, for the pause of the device
  let resting = 0;
  let feeding = 0;
  let keys = 0;
  let calls = 0;
  let disposed = false;
  const waiting = new Map(); // number of a load or patch → resolve

  function problem(code, message, more = {}, once = true) {
    const key = JSON.stringify([code, more]);
    if (disposed || (once && reported.has(key))) return;
    reported.add(key);
    for (const cb of [...listeners]) cb({ code, message, ...more });
  }
  const need = () => {
    if (!plan) throw new Error("No song is loaded.");
    return plan;
  };

  // ----------------------------------------------------------------------------------------- messages of the engine

  function receive(m) {
    if (m.t === "done") return waiting.get(m.seq)?.(m.error);
    if (m.t === "load") return void (m.load > 0.85 && playing && problem("too-slow", "This device is too slow for all parts of the song. Freeze a track or switch effects off."));
    if (m.t !== "state") return;
    last = { ...m, at: performance.now() };
    for (const [what, index] of m.problems) {
      const n = plan?.nodes[index];
      if (!n) continue;
      if (what === 1) problem("effect-failed", "An effect stopped working and is switched off until the song is loaded again.", { track: n.track, effect: n.id });
      else if (what === 3) problem("effect-failed", "This version does not know an effect of the song. The sound passes through it unchanged.", { track: n.track, effect: n.id });
      else if (!feeding && !lacks(n.track)) problem("too-slow", "A recording did not arrive in time.", { track: n.track });
    }
    if (m.playing || m.sounding) heard = last.at;
    else if (!playing && last.at - heard > IDLE && ctx?.state === "running" && !resting) {
      resting = 1;
      ctx.suspend().finally(() => (resting = 0));
    }
    if (playing && m.run === run) feed(Math.max(0, m.position));
  }
  const absent = new Set();
  const lacks = (track) => plan.clips.some((c) => plan.nodes[c.node].track === track && absent.has(plan.sources[c.source].id)) || plan.nodes.some((n) => n.track === track && n.pads.some((p) => p.source >= 0 && absent.has(plan.sources[p.source].id)));

  let fed = null;
  /** Keeps the recordings around the playhead in the engine; once a second is enough. */
  function feed(at, force = false) {
    if (!force && fed !== null && Math.abs(at - fed) < plan.rate) return Promise.resolve();
    fed = at;
    feeding++;
    return feeder.update(at, loop).finally(() => feeding--);
  }

  // ----------------------------------------------------------------------------------------- the device and the engine

  function call(t, p) {
    const seq = ++calls;
    const done = new Promise((resolve) => waiting.set(seq, resolve));
    backend.send({ t, seq, plan: encodePlan(p) });
    // on a page nobody clicked yet some browsers do not start the audio thread: do not wait for it
    return Promise.race([done, wait(2000).then(() => null)]).finally(() => waiting.delete(seq));
  }

  async function open() {
    const code = await engineCode();
    if (!ctx || ctx.sampleRate !== plan.rate) {
      await ctx?.close().catch(() => {});
      try {
        ctx = new Context({ sampleRate: plan.rate, latencyHint: "interactive" });
      } catch (err) {
        ctx = null;
        problem("no-output", "There is no audio output that can play this song.");
        throw err;
      }
    }
    let gone = false;
    const lost = (message) => {
      if (gone || disposed) return;
      gone = true;
      recover(message);
    };
    if (level === 0)
      try {
        backend = await openWorklet(ctx, code, receive, lost);
      } catch {
        level = 1;
      }
    if (level > 0) backend = await openStream(ctx, code, receive, lost, { worker: level === 1 });
    kind = backend.kind;
  }

  async function setup() {
    backend?.close();
    backend = null;
    last = null;
    await open();
    const error = await call("load", plan);
    if (error) throw new Error(error.message);
    feeder.forget();
    fed = null;
  }

  /** The engine crashed: once again in the same place, then one step further back. */
  function recover(message) {
    const at = playing ? position() : from;
    problem("engine-lost", `${message} It was started again.`, {}, false);
    if (++crashes > 1) level = Math.min(2, level + 1);
    if (crashes > 4) return void (playing = false);
    inOrder(async () => {
      await setup();
      from = at;
      if (playing) await go(at);
      else feed(at, true).catch(() => {});
    }).catch(() => (playing = false));
  }

  const inOrder = (fn) => {
    const next = queue.then(fn);
    queue = next.catch(() => {});
    return next;
  };

  async function wake() {
    heard = performance.now();
    if (ctx.state === "running" && !resting) return true;
    // resume() stays open until someone clicked
    await Promise.race([ctx.resume().catch(() => {}), wait(1500)]);
    return ctx.state === "running";
  }

  async function go(at) {
    const mine = ++run;
    await feed(at, true);
    if (mine !== run) return; // stopped or started elsewhere meanwhile
    backend.send({ t: "start", at, loop, run });
  }

  function position() {
    if (silent) return silent.position();
    if (!playing || !last || last.run !== run || !last.playing || !ctx) return from;
    const now = (ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)) * ctx.sampleRate;
    let at = last.position - last.latency + (now - last.frame);
    const inside = loop && from < loop[1];
    if (last.turns > 0 && at < loop[0]) at += loop[1] - loop[0];
    else if (!last.turns) at = Math.max(at, from);
    if (inside && at >= loop[1]) at = loop[0] + ((at - loop[0]) % (loop[1] - loop[0]));
    return Math.max(0, Math.round(at));
  }

  return {
    get kind() {
      return kind;
    },
    load(next, sources = async () => null) {
      this.stop();
      reported.clear();
      absent.clear();
      if (silent) return Promise.resolve(silent.load(next, (plan = next)));
      return inOrder(async () => {
        plan = next;
        files = sources;
        from = 0;
        feeder = createFeeder({ post: (m, list) => backend?.send(m, list), files, decode, missing: (id, message) => (absent.add(id), problem("missing-source", message, { source: id })) });
        feeder.setPlan(plan);
        await setup();
        feed(0, true).catch(() => {}); // pads can be played as soon as their files are read
      });
    },
    patch(next) {
      need();
      if (silent) return Promise.resolve(silent.patch(next, (plan = next)));
      return inOrder(async () => {
        const before = plan;
        const at = Math.round((position() * next.rate) / before.rate);
        plan = next;
        feeder.setPlan(next);
        if (next.rate === before.rate && backend) {
          const error = await call("patch", diffPlan(before, next));
          if (!error) return void feed(playing && last ? Math.max(0, last.position) : from, true).catch(() => {});
          if (error.code !== 4) {
            plan = before;
            feeder.setPlan(before);
            throw new Error(error.message);
          }
        }
        await setup();
        from = at;
        if (playing) await go(at);
      });
    },
    async start(at = this.position(), { loop: range = null } = {}) {
      need();
      const to = Math.max(0, Math.round(at));
      const turn = range && range[1] > range[0] ? range.map(Math.round) : null;
      if (silent) return silent.start(to, turn);
      await queue;
      if (!backend) await inOrder(setup);
      from = to;
      loop = turn;
      playing = true;
      last = null;
      const awake = wake();
      await go(to);
      if (!(await awake)) problem("suspended", "The browser holds the sound back until you click into the page.", {}, false);
    },
    async seek(at) {
      need();
      const to = Math.max(0, Math.round(at));
      if (silent) return silent.seek(to);
      await queue;
      from = to;
      if (playing) {
        last = null;
        await go(to);
      } else feed(to, true).catch(() => {});
    },
    async wake() {
      if (silent || !ctx || disposed) return false;
      return wake();
    },
    stop() {
      if (silent) return silent.stop();
      if (!playing) return from;
      from = position();
      playing = false;
      run++;
      backend?.send({ t: "stop" });
      return from;
    },
    get playing() {
      return silent ? silent.playing : playing;
    },
    position,
    trigger(track, note, velocity = 100) {
      if (silent || !backend) return () => {};
      const key = ++keys;
      if (ctx.state !== "running" || resting) wake();
      heard = performance.now();
      backend.send({ t: "trigger", key, track: hashId(track), note, velocity });
      return () => backend?.send({ t: "release", key });
    },
    meters() {
      const strips = (plan?.nodes || []).filter((n) => n.kind === "strip");
      const m = last && performance.now() - last.at < 300 ? last.meters : null;
      const ok = m && m[0] === strips.length;
      const peaks = strips.map((n, i) => [n.id, ok ? { peak: [dB(m[8 + 2 * i]), dB(m[9 + 2 * i])] } : SILENCE]);
      const master = peaks.at(-1)?.[1] || SILENCE;
      const measured = (x) => (Number.isFinite(x) ? x : null);
      const effects = plan && ok ? plan.nodes.filter((n) => n.kind === "effect").map((n, i) => [n.id, m[8 + 2 * strips.length + i] ?? 0]) : [];
      return {
        tracks: Object.fromEntries(peaks),
        master: { ...master, lufs: ok ? measured(m[3]) : null, ...(ok && { momentary: measured(m[2]), integrated: measured(m[4]), truePeak: dB(m[5]), correlation: m[6] }) },
        effects: Object.fromEntries(effects),
      };
    },
    async renderOffline(p, { from: a = p.from, to: b = p.to } = {}, { sources = files, onProgress = null, signal = null } = {}) {
      if (silent) return { rate: p.rate, channels: [new Float32Array(b - a), new Float32Array(b - a)] };
      const { renderOffline } = await import("./offline.js");
      return renderOffline(await engineCode(), p, { from: a, to: b, files: sources, decode, onProgress, signal, missing: (id, message) => problem("missing-source", message, { source: id }) });
    },
    onProblem(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    dispose() {
      this.stop();
      disposed = true;
      backend?.close();
      ctx?.close().catch(() => {});
      backend = ctx = plan = null;
      listeners.clear();
    },
  };
}
