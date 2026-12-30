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
//   patch(plan, { loop }?) → Promise    the same song after an edit: the whole new plan; the runtime works out the
//                                       difference (diffPlan) and unchanged tracks keep their state and their reverb tails.
//                                       `loop`: where it lies now; a changed tempo moves it, and the playhead with the music
//   start(at = position(), { loop: [from, to] | null }) → Promise<boolean>    must come from a click or a key the first
//                                       time; false when a stop or another start came in between
//   loop([from, to] | null) → Promise   another loop while the song goes on, without a gap; a playhead outside moves in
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
//                                       "missing-source", "too-slow", "effect-failed", "engine-lost" (it plays again),
//                                       "no-answer" (a new device is silent too; the next try follows). Playing goes on
//                                       without the part
//   onState(cb) → off()                 cb(state, code?): "ended" at the end of a song without a loop; "blocked" while
//                                       the browser or the system holds the sound back and "running" when it is let go;
//                                       "failed" when nothing helped and playing stopped (code "no-output": no device)
//   release() → Promise                 lets go of the engine and the device; the next load() begins with new ones
//   dispose()
//
// Playing never ends in silence: once a second the runtime looks whether the engine still answers. A device that only
// paused goes on by itself. One that was pulled out or did not survive the sleep of the computer is closed and opened
// again in the same place, three times with growing pauses; then the state is "failed" and nothing is tried any more.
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
const PAUSES = [5000, 8000, 12000]; // ms without an answer before each new try with another device; after the last one: failed
const PATIENCE = 15000; // ms for opening the device and loading the engine
const limited = (work, ms = PATIENCE) => {
  let timer;
  return Promise.race([work, new Promise((_, fail) => (timer = setTimeout(() => fail(new Error("The sound did not answer in time.")), ms)))]).finally(() => clearTimeout(timer));
};
/** A loop the engine can turn in (MIN_LOOP of the engine), or null. */
const usable = (range) => (range && range[1] - range[0] >= 256 ? range.map(Math.round) : null);
const equal = (a, b) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);
const into = ([a, b], at) => a + ((((at - a) % (b - a)) + (b - a)) % (b - a));

/** Where a frame of one plan lies in another: the same place in the music. */
function moved(before, next, at) {
  const same = before.rate === next.rate && before.tempo.length === next.tempo.length && before.tempo.every((t, i) => t.tick === next.tempo[i].tick && t.bpm === next.tempo[i].bpm);
  if (same) return at;
  const per = (t, p) => (60 * p.rate) / (t.bpm * 960);
  const a = before.tempo.findLast((t) => t.frame <= at) || before.tempo[0];
  const tick = a.tick + (at - a.frame) / per(a, before);
  const b = next.tempo.findLast((t) => t.tick <= tick) || next.tempo[0];
  return Math.max(0, Math.round(b.frame + (tick - b.tick) * per(b, next)));
}

let engine = null; // the module, loaded once and only when a song is played or exported
function engineCode() {
  engine ||= fetch(new URL("../../../vendor/engines/of-sound.wasm", import.meta.url), { signal: AbortSignal.timeout?.(PATIENCE) }).then((res) => {
    if (!res.ok) throw new Error(`The sound engine could not be loaded (${res.status}).`);
    return res.arrayBuffer();
  });
  engine.catch(() => (engine = null)); // offline now, perhaps not later
  return engine;
}

export function createSoundRuntime({ now, prefer = "worklet", decode = decodeFile } = {}) {
  const Context = globalThis.AudioContext;
  const listeners = new Set();
  const watchers = new Set();
  const reported = new Set();
  const silent = Context ? null : createSilentClock(now);
  let kind = silent ? "silent" : prefer === "worklet" ? "worklet" : "worker";
  let plan = null;
  let files = async () => null;
  let ctx = null;
  let backend = null;
  let feeder = null;
  const first = ["worklet", "worker", "page"].indexOf(prefer);
  let level = first; // how far the fallback went
  let crashes = 0;
  let mended = null; // what went wrong before a repair that is not heard yet
  let retry = 0;
  let queue = Promise.resolve(); // load and patch, one after the other
  let playing = false;
  let from = 0;
  let loop = null;
  let run = 0; // number of the last change of place or loop; states of the engine with another one are old
  let wish = 0; // the last start or stop somebody asked for
  let launch = 0; // the last start that waits for its recordings
  let launched = false; // the engine was told to start
  let floor = null; // the playhead does not go before this frame while the first sound is on its way
  let shown = null; // { run, at }: the last answer of position()
  let watching = 0;
  let setups = 0;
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
  const tell = (state, code = "") => {
    if (!disposed) for (const cb of [...watchers]) cb(state, code);
  };
  const need = () => {
    if (!plan) throw new Error("No song is loaded.");
    return plan;
  };

  // ----------------------------------------------------------------------------------------- messages of the engine

  function receive(m) {
    if (m.t === "done") return waiting.get(m.seq)?.(m.error);
    if (m.t === "load") return void (m.load > 0.85 && playing && problem("too-slow", "This device is too slow for all parts of the song. Freeze a track or switch effects off."));
    if (m.t !== "state") return;
    // one that comes late, from before a jump or another loop, says nothing about now: only the newest is the clock
    const late = !!last && (m.run < last.run || (m.run === last.run && m.frame < last.frame));
    if (!late) last = { ...m, at: performance.now() };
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
    if (late || !playing || m.run !== run) return;
    if (mended && m.playing) {
      problem("engine-lost", `${mended} It was started again.`, {}, false); // only now: the new one may be silent as well
      mended = null;
    }
    if (m.playing && m.position >= plan.length && !(loop && m.position <= loop[1]) && position() >= plan.length) return ended();
    feed(Math.max(0, m.position)).catch(() => {});
  }
  /** The end of the song. A playhead that ran behind the loop goes back to it. */
  function ended() {
    if (loop) return void go((from = loop[0]));
    halt(plan.length);
    tell("ended");
  }
  function halt(at) {
    from = at;
    playing = false;
    wish++;
    launch++;
    run++;
    clearInterval(watching);
    clearTimeout(retry);
    mended = null;
    backend?.send({ t: "stop" });
  }
  const absent = new Set();
  const lacks = (track) => plan.clips.some((c) => plan.nodes[c.node].track === track && absent.has(plan.sources[c.source].id)) || plan.nodes.some((n) => n.track === track && n.pads.some((p) => p.source >= 0 && absent.has(plan.sources[p.source].id)));

  let fed = null;
  /** Keeps the recordings around the playhead in the engine; once a second is enough. */
  function feed(at, force = false, range = loop) {
    if (!force && fed !== null && Math.abs(at - fed) < plan.rate) return Promise.resolve();
    fed = at;
    feeding++;
    return feeder.update(at, range).finally(() => feeding--);
  }

  // ----------------------------------------------------------------------------------------- the device and the engine

  function call(t, p, more = {}) {
    const seq = ++calls;
    const done = new Promise((resolve) => waiting.set(seq, resolve));
    backend.send({ t, seq, plan: encodePlan(p), ...more });
    // on a page nobody clicked yet some browsers do not start the audio thread: do not wait for it
    return Promise.race([done, wait(2000).then(() => null)]).finally(() => waiting.delete(seq));
  }

  async function closeDevice() {
    const old = ctx;
    ctx = null;
    resting = 0;
    if (!old) return;
    old.onstatechange = old.onerror = null;
    if (old.state !== "closed") await Promise.race([old.close().catch(() => {}), wait(1000)]);
  }

  /** The device was stopped by somebody else (a call, the sleep of the computer) or runs again. */
  function deviceChanged() {
    if (!playing || !ctx) return;
    if (ctx.state === "running") return tell("running");
    if (ctx.state === "closed") return recover("The sound output was closed.", { device: true });
    if (!resting) wake().then((ok) => !ok && playing && blocked());
  }
  function blocked() {
    problem("suspended", "The browser holds the sound back until you click into the page.", {}, false);
    tell("blocked");
  }

  async function open(mine) {
    const code = await engineCode();
    if (!ctx || ctx.state === "closed" || ctx.sampleRate !== plan.rate) {
      await closeDevice();
      try {
        ctx = new Context({ sampleRate: plan.rate, latencyHint: "interactive" });
      } catch (err) {
        ctx = null;
        problem("no-output", "There is no audio output that can play this song.", {}, false);
        throw Object.assign(err, { code: "no-output" });
      }
      ctx.onstatechange = deviceChanged;
      ctx.onerror = () => playing && recover("The sound output failed.", { device: true });
    }
    let gone = false;
    const lost = (message) => {
      if (gone || disposed) return;
      gone = true;
      recover(message);
    };
    let made = null;
    if (level === 0)
      try {
        made = await openWorklet(ctx, code, receive, lost);
      } catch {
        level = 1;
      }
    if (level > 0) made = await openStream(ctx, code, receive, lost, { worker: level === 1 });
    if (mine !== setups || disposed) return (gone = true), made.close(); // too late: somebody opened another one
    backend = made;
    kind = backend.kind;
  }

  async function setup() {
    const mine = ++setups;
    backend?.close();
    backend = null;
    last = null;
    try {
      await limited(open(mine));
    } catch (err) {
      if (mine === setups) setups++; // what still arrives is closed
      throw err;
    }
    if (!backend) throw new Error("The sound was closed.");
    const error = await call("load", plan);
    if (error) throw new Error(error.message);
    feeder.forget();
    fed = null;
  }

  function failed(code) {
    if (!playing) return;
    halt(from);
    tell("failed", code);
  }

  /** The engine crashed or the device is gone (`device`): once again in the same place, then one step further back. */
  function recover(message, { device = false } = {}) {
    from = position();
    launched = false;
    run++;
    if (++crashes > 1 && !device) level = Math.min(2, level + 1);
    clearTimeout(retry);
    if (crashes > PAUSES.length) return failed();
    if (mended && playing) problem("no-answer", "The sound output does not answer yet. Another try follows.", {}, false);
    mended = message;
    inOrder(async () => {
      if (device) {
        backend?.close();
        backend = null;
        await closeDevice();
      }
      await setup();
      if (!playing) return void feed(from, true).catch(() => {});
      const awake = wake();
      await go(from);
      if (!(await awake) && playing) blocked();
    }).catch((err) => {
      if (!playing || !device || crashes >= PAUSES.length) return failed(err.code);
      // no device at all: perhaps it is plugged in again
      problem("no-answer", "There is no sound output at the moment. Another try follows.", {}, false);
      clearTimeout(retry);
      retry = setTimeout(() => playing && recover(message, { device }), PAUSES[crashes]);
      retry.unref?.();
    });
  }

  /** While a song plays: does the engine still answer? Timers sleep on hidden pages, and a late one proves nothing. */
  function watch() {
    clearInterval(watching);
    let seen = null;
    let silentFor = 0;
    let well = 0;
    let before = performance.now();
    watching = setInterval(() => {
      const now = performance.now();
      const late = now - before > 2500;
      before = now;
      const mark = last?.frame ?? null;
      if (late || !launched || ctx?.state !== "running" || mark !== seen) {
        silentFor = 0;
        if (mark !== seen && ++well > 60) crashes = 0;
        seen = mark;
      } else if (++silentFor * 1000 >= PAUSES[Math.min(crashes, PAUSES.length - 1)]) {
        silentFor = 0;
        recover("The sound output did not answer.", { device: true });
      }
    }, 1000);
    watching.unref?.();
  }

  const inOrder = (fn) => {
    const next = queue.then(fn);
    queue = next.catch(() => {});
    return next;
  };

  /** A pad that is hit while the song rests: a device that is gone is opened again as well. */
  let asked = 0;
  function answers() {
    if (asked || playing) return;
    const since = performance.now();
    asked = setTimeout(() => {
      asked = 0;
      if (!disposed && !playing && ctx?.state === "running" && !((last?.at ?? 0) > since) && performance.now() - since < 4000) recover("The sound output did not answer.", { device: true });
    }, 2500);
    asked.unref?.();
  }

  async function wake() {
    heard = performance.now();
    if (ctx.state === "running" && !resting) return true;
    // resume() stays open until someone clicked
    await Promise.race([ctx.resume().catch(() => {}), wait(1500)]);
    return ctx.state === "running";
  }

  async function go(at) {
    const mine = ++launch;
    launched = false;
    run++;
    from = floor = at;
    await feed(at, true);
    if (mine !== launch || !playing) return; // stopped or started elsewhere meanwhile
    launched = true;
    // an edit may have moved the place in the meantime
    floor = from;
    backend?.send({ t: "start", at: from, loop, run });
  }

  function position() {
    if (silent) return silent.position();
    if (!playing || !last || last.run !== run || !last.playing || !ctx) return from;
    const now = (ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)) * ctx.sampleRate;
    let at = last.position - last.latency + (now - last.frame);
    if (loop && last.turns > 0 && at < loop[0]) at += loop[1] - loop[0];
    else if (!last.turns && floor !== null) at = Math.max(at, floor);
    if (loop && last.position <= loop[1] && at >= loop[1]) at = into(loop, at);
    at = Math.max(0, Math.round(at));
    // browsers correct their guess of the delay of the device while it plays: the playhead waits instead of going back
    const back = shown?.run === run ? shown.at - at : 0;
    if (back > 0 && back < 0.1 * plan.rate && !(loop && loop[1] - loop[0] < 0.4 * plan.rate)) return shown.at;
    shown = { run, at };
    return at;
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
    patch(next, { loop: range } = {}) {
      need();
      if (silent) {
        const at = moved(plan, next, silent.position());
        return Promise.resolve(silent.patch((plan = next), at, range === undefined ? undefined : usable(range)));
      }
      return inOrder(async () => {
        const [before, was] = [plan, loop];
        const turn = range === undefined ? loop : usable(range);
        const now = position();
        const at = moved(before, next, now);
        const moves = at !== now || !equal(turn, was);
        plan = next;
        loop = turn;
        feeder.setPlan(next);
        if (next.rate === before.rate && backend) {
          if (moves) (from = at), (floor = null), run++;
          const error = await call("patch", diffPlan(before, next), moves && playing ? { loop, run } : {});
          if (!error) return void feed(playing && last?.run === run ? Math.max(0, last.position) : from, true).catch(() => {});
          if (error.code !== 4) {
            plan = before;
            loop = was;
            feeder.setPlan(before);
            if (moves) (from = moved(next, before, at)), playing && (await go(from));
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
      const turn = usable(range);
      if (silent) return silent.start(to, turn), true;
      const mine = ++wish;
      if (ctx?.state === "suspended") ctx.resume().catch(() => {}); // some browsers want this in the click itself
      await queue;
      if (mine === wish && !backend) await inOrder(() => backend || setup());
      if (mine !== wish) return false;
      loop = turn;
      playing = true;
      last = null;
      watch();
      const awake = wake();
      await go(to);
      if (!(await awake) && mine === wish) blocked();
      return mine === wish;
    },
    async loop(range) {
      need();
      const next = usable(range);
      if (silent) {
        const at = silent.position();
        return silent.loop(next, next && silent.playing && (at < next[0] || at >= next[1]) ? into(next, at) : at);
      }
      if (!playing) return void (loop = next);
      const mine = wish;
      await queue;
      if (mine !== wish) return;
      const at = position();
      if (next && (at < next[0] || at >= next[1])) {
        loop = next;
        return go(into(next, at));
      }
      if (!launched) return void (loop = next); // the start that waits takes it along
      await feed(at, true, next);
      if (mine !== wish) return;
      from = position();
      floor = null;
      loop = next;
      run++;
      backend?.send({ t: "loop", loop, run });
      feed(from, true).catch(() => {});
    },
    async seek(at) {
      need();
      const to = Math.max(0, Math.round(at));
      if (silent) return silent.seek(to);
      await queue;
      from = to;
      if (playing) await go(to);
      else feed(to, true).catch(() => {});
    },
    async wake() {
      if (silent || !ctx || disposed) return false;
      return wake();
    },
    stop() {
      if (silent) return silent.stop();
      wish++; // also a start that is still on its way
      if (playing) halt(position());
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
      answers();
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
    onState(cb) {
      watchers.add(cb);
      return () => watchers.delete(cb);
    },
    async release() {
      this.stop();
      if (silent) return;
      setups++; // one that is on its way is closed when it arrives
      queue = Promise.resolve();
      crashes = 0;
      level = first;
      reported.clear();
      backend?.close();
      backend = last = null;
      await closeDevice();
    },
    dispose() {
      this.stop();
      disposed = true;
      setups++;
      clearInterval(watching);
      backend?.close();
      closeDevice();
      backend = plan = null;
      listeners.clear();
      watchers.clear();
    },
  };
}
