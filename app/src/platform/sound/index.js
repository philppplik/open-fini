// The sound runtime: moves a plan (engine/sound/plan.js) into an engine and handles what can go wrong. The studios only
// see this interface (docs/adr/0044-sound-engine.md); which engine runs behind it is decided here.
//
//   createSoundRuntime({ now? }) → runtime          the engine that works on this device; never fails
//
// A runtime (positions are frames of the plan's song, times never come from Date)
//   kind                                "silent" | "worklet" | "worker" | "native"
//   load(plan, sources) → Promise       a new song. sources(id) → Promise<{ mime, name, bytes } | null> gives the file of a
//                                       plan source when the engine needs it (null: missing, reported as a problem)
//   patch(plan) → Promise               the same song after an edit: the whole new plan; the runtime works out the
//                                       difference (diffPlan) and unchanged tracks keep their state and their reverb tails
//   start(at = position(), { loop: [from, to] | null }) → Promise    must come from a click or a key the first time
//   stop() → position                   playing → boolean
//   position() → frames                 what is heard now, from the audio clock; call it once per picture
//   trigger(track, note, velocity) → release()   plays a note at once, also while stopped (pads, keys)
//   meters() → { tracks: { <id>: { peak: [L, R] } }, master: { peak: [L, R], lufs } }    dB; −Infinity is silence.
//                                       `lufs` is null until something was measured
//   renderOffline(plan, { from, to }?, { sources, onProgress?, signal? }?) → Promise<{ rate, channels: [Float32Array, Float32Array] }>
//   onProblem(cb) → off()               cb({ code, message, track?, clip?, source? }): "no-output", "suspended", "missing-source",
//                                       "too-slow", "effect-failed", "engine-lost". Playing goes on without the part
//   dispose()
//
// This version has one engine: the silent one. Its clock runs, so transport, playhead and loops work and can be tested;
// nothing is heard and offline renders are silence of the right length. The Rust engine takes its place (task SO-A2).

const SILENCE = Object.freeze({ peak: [-Infinity, -Infinity] });

export function createSoundRuntime({ now = () => performance.now() } = {}) {
  let plan = null;
  let since = null; // clock value at the last start, null while stopped
  let from = 0;
  let loop = null;
  const listeners = new Set();
  const need = () => {
    if (!plan) throw new Error("No song is loaded.");
    return plan;
  };

  return {
    kind: "silent",
    async load(next) {
      this.stop();
      plan = next;
      from = 0;
    },
    async patch(next) {
      need();
      // the song goes on from where it is, also when the rate changed
      if (next.rate !== plan.rate) {
        const at = Math.round((this.position() * next.rate) / plan.rate);
        plan = next;
        from = at;
        if (since !== null) since = now();
      } else plan = next;
    },
    async start(at = this.position(), { loop: range = null } = {}) {
      need();
      loop = range && range[1] > range[0] ? range : null;
      from = Math.max(0, Math.round(at));
      since = now();
    },
    stop() {
      from = this.position();
      since = null;
      return from;
    },
    get playing() {
      return since !== null;
    },
    position() {
      if (since === null || !plan) return from;
      const at = from + Math.round(((now() - since) * plan.rate) / 1000);
      return loop && at >= loop[1] && from < loop[1] ? loop[0] + ((at - loop[0]) % (loop[1] - loop[0])) : at;
    },
    trigger() {
      return () => {};
    },
    meters() {
      const tracks = Object.fromEntries((plan?.nodes || []).filter((n) => n.kind === "strip").map((n) => [n.id, SILENCE]));
      return { tracks, master: { ...SILENCE, lufs: null } };
    },
    async renderOffline(p, { from: a = p.from, to: b = p.to } = {}) {
      return { rate: p.rate, channels: [new Float32Array(b - a), new Float32Array(b - a)] };
    },
    onProblem(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    dispose() {
      since = null;
      plan = null;
      listeners.clear();
    },
  };
}
