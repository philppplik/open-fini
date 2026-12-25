// The sound engine in a real browser: what reaches the audio device is recorded and compared with the export, sample by
// sample, for the AudioWorklet and for both fallbacks. SOUND_EVIDENCE=folder also writes the recordings there as raw
// 32-bit samples (left, then right).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Everything that is connected to the audio device also goes to a recorder: window.recorded(from) → { rate, left, right }. */
const tap = async () => {
  const code = `registerProcessor("tap", class extends AudioWorkletProcessor {
    process([input]) { const [l, r] = input; this.port.postMessage(l ? [l.slice(), (r || l).slice()] : [new Float32Array(128), new Float32Array(128)]); return true; }
  });`;
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const connect = AudioNode.prototype.connect;
  const taps = new Map();
  window.tapReady = (ctx) => {
    if (!taps.has(ctx)) {
      const blocks = [];
      const node = ctx.audioWorklet.addModule(url).then(() => {
        const n = new AudioWorkletNode(ctx, "tap", { numberOfOutputs: 0 });
        n.port.onmessage = (e) => blocks.push(e.data);
        return n;
      });
      taps.set(ctx, { blocks, node });
      window.lastTap = taps.get(ctx);
    }
    return taps.get(ctx).node;
  };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination && this.context instanceof AudioContext) window.tapReady(this.context).then((n) => connect.call(this, n));
    return connect.call(this, to, ...rest);
  };
  window.recorded = () => {
    const { blocks } = window.lastTap;
    const side = (i) => {
      const out = new Float32Array(blocks.length * 128);
      blocks.forEach((b, k) => out.set(b[i], k * 128));
      return out;
    };
    return [side(0), side(1)];
  };
};

const play = async (prefer) => {
  const [{ createSoundRuntime }, { compilePlan }, { starterModel }] = await Promise.all([import("/src/platform/sound/index.js"), import("/src/engine/sound/plan.js"), import("/src/engine/sound/model.js")]);
  const rt = createSoundRuntime({ prefer });
  const problems = [];
  rt.onProblem((p) => problems.push(p.code));
  const plan = compilePlan(starterModel("beat"));
  await rt.load(plan);
  await new Promise((r) => setTimeout(r, 400)); // the recorder is a module of its own
  const wall = performance.now();
  await rt.start(0);
  const started = performance.now() - wall;
  const seconds = 4;
  let jumps = 0;
  let before = 0;
  while (rt.position() < seconds * plan.rate) {
    await new Promise((r) => setTimeout(r, 16));
    if (rt.position() < before) jumps++;
    before = rt.position();
  }
  const took = (performance.now() - wall) / 1000;
  const meters = rt.meters();
  const stopped = rt.stop();
  await new Promise((r) => setTimeout(r, 500));
  const [l, r] = window.recorded();
  const { channels } = await rt.renderOffline(plan, { from: 0, to: seconds * plan.rate });
  // where the song begins in the recording: the first sound of both
  const first = (x) => x.findIndex((v) => v !== 0);
  const shift = first(l) - first(channels[0]);
  let different = 0;
  const n = channels[0].length - plan.rate / 2;
  for (let i = 0; i < n; i++) if (l[i + shift] !== channels[0][i] || r[i + shift] !== channels[1][i]) different++;
  const top = channels[0].reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  let tail = 0;
  for (const x of l.subarray(-2400)) tail = Math.max(tail, Math.abs(x));
  window.take = [l.slice(shift, shift + n), r.slice(shift, shift + n)];
  rt.dispose();
  return { kind: rt.kind, problems, compared: n, different, top, tail, took, started, jumps, stopped, peak: meters.master.peak[0], lufs: meters.master.lufs, strips: Object.keys(meters.tracks).length };
};

const journey = (prefer, kind) => ({
  name: `sound-engine-${prefer}`,
  options: { studio: "vector" },
  async run(j) {
    await j.eval(tap);
    await j.click({ x: 640, y: 400 }); // sound needs a click first
    const r = await j.eval(play, prefer);
    j.log?.(JSON.stringify(r));
    if (process.env.SOUND_EVIDENCE) {
      console.log(JSON.stringify(r));
      const text = await j.eval(() => {
        const bytes = new Uint8Array(window.take[0].length * 8);
        window.take.forEach((c, i) => bytes.set(new Uint8Array(c.buffer), i * c.byteLength));
        let s = "";
        for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(s);
      });
      await writeFile(join(process.env.SOUND_EVIDENCE, `beat-${prefer}.f32`), Buffer.from(text, "base64"));
    }
    j.equal(r.kind, kind, "the engine that ran");
    j.equal(r.problems, [], "no problems");
    j.equal(r.different, 0, `every one of ${r.compared} samples is that of the export`);
    j.equal(r.top > 0.1 && r.peak > -40 && r.lufs > -60 && r.lufs < 0, true, `it can be heard (${r.top}, ${r.peak} dB, ${r.lufs} LUFS)`);
    j.equal(r.tail < 1e-3, true, "silence after stop");
    j.equal(r.jumps, 0, "the playhead only moves forward");
  },
});

export const journeys = [journey("worklet", "worklet"), journey("worker", "worker"), journey("page", "worker")];
