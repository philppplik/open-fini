// The sound engine in a real browser: what reaches the audio device is recorded and compared with the export, sample by
// sample, for the AudioWorklet and for both fallbacks. SOUND_EVIDENCE=folder also writes the recordings there as raw
// 32-bit samples (left, then right).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Everything that is connected to the audio device also goes to a recorder: window.recorded(from) → { rate, left, right }. */
export const tap = async () => {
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
  // The AudioWorklet gives exactly the samples of the export. The fallback goes through AudioBufferSourceNode, and Chromium
  // reads that at a place that is a hair beside the sample: about one in 120,000 differs by 4e-12 (measured without our
  // engine). 1e-9 is -180 dB.
  const limit = rt.kind === "worklet" ? 0 : 1e-9;
  let most = 0;
  for (let i = 0; i < n; i++) {
    const off = Math.max(Math.abs(l[i + shift] - channels[0][i]), Math.abs(r[i + shift] - channels[1][i]));
    most = Math.max(most, off);
    if (!(off <= limit)) different++;
  }
  const top = channels[0].reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  let tail = 0;
  for (const x of l.subarray(-2400)) tail = Math.max(tail, Math.abs(x));
  window.take = [l.slice(shift, shift + n), r.slice(shift, shift + n)];
  rt.dispose();
  return { kind: rt.kind, problems, compared: n, different, most, top, tail, took, started, jumps, stopped, peak: meters.master.peak[0], lufs: meters.master.lufs, strips: Object.keys(meters.tracks).length };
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

/** The things that go wrong: no AudioWorklet module, a missing file, a crash; and pads while the song rests. */
const trouble = async () => {
  const [{ createSoundRuntime }, { compilePlan }, { starterModel, emptyModel }, { applyAll }] = await Promise.all([import("/src/platform/sound/index.js"), import("/src/engine/sound/plan.js"), import("/src/engine/sound/model.js"), import("/src/engine/sound/ops.js")]);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const loud = (rt) => Math.max(...rt.meters().master.peak);
  const out = {};

  // pads: from the call to the first sample at the device
  let rt = createSoundRuntime();
  const plan = compilePlan(starterModel("beat"));
  await rt.load(plan);
  await wait(500);
  const tap = window.lastTap;
  out.pads = [];
  for (let i = 0; i < 8; i++) {
    const at = tap.blocks.length;
    const t = performance.now();
    rt.trigger("t1", 38, 120)();
    while (!tap.blocks.slice(at).some(([l]) => l.some((x) => Math.abs(x) > 1e-4))) await wait(1);
    out.pads.push(Math.round(performance.now() - t));
    await wait(700);
  }

  // a change while playing keeps the place, a seek jumps, a loop turns
  await rt.start(0, { loop: [0, 24000] });
  await wait(900);
  out.inLoop = rt.position() < 24000 && loud(rt) > -60;
  const next = structuredClone(plan);
  next.nodes.find((n) => n.kind === "strip" && n.id !== "master").params.mute = true;
  await rt.patch(next);
  await wait(400);
  out.muted = loud(rt);
  rt.dispose();

  // the module of the AudioWorklet cannot be loaded
  const add = AudioWorklet.prototype.addModule;
  AudioWorklet.prototype.addModule = function (url, ...rest) {
    return /worklet\.js/.test(url) ? Promise.reject(new Error("blocked")) : add.call(this, url, ...rest);
  };
  rt = createSoundRuntime();
  await rt.load(plan);
  await rt.start(0);
  await wait(900);
  out.fallback = [rt.kind, loud(rt) > -60, rt.position() > 20000];
  rt.dispose();
  AudioWorklet.prototype.addModule = add;

  // one recording is there (a WAV of a tone at another rate), the other one is missing
  const wav = (rate, n) => {
    const b = new DataView(new ArrayBuffer(44 + 2 * n));
    [...`RIFF____WAVEfmt `].forEach((c, i) => b.setUint8(i, c.charCodeAt(0)));
    b.setUint32(4, 36 + 2 * n, true), b.setUint32(16, 16, true), b.setUint16(20, 1, true), b.setUint16(22, 1, true), b.setUint32(24, rate, true), b.setUint32(28, rate * 2, true), b.setUint16(32, 2, true), b.setUint16(34, 16, true);
    [...`data`].forEach((c, i) => b.setUint8(36 + i, c.charCodeAt(0)));
    b.setUint32(40, 2 * n, true);
    for (let i = 0; i < n; i++) b.setInt16(44 + 2 * i, 16000 * Math.sin((2 * Math.PI * 441 * i) / rate), true);
    return new Uint8Array(b.buffer);
  };
  const source = (id, name) => ({ op: "source.create", id, media: { mime: "audio/wav", name }, fields: { name, rate: 44100, channels: 1, frames: 88200, license: "own", origin: "imported" } });
  const song = applyAll(emptyModel({ title: "Files", seed: 1 }), [source("s1", "a.wav"), source("s2", "b.wav"), { op: "track.create", id: "t1", type: "audio", fields: { name: "A" } }, { op: "track.create", id: "t2", type: "audio", fields: { name: "B" } }, { op: "clip.create", id: "c1", track: "t1", fields: { src: "s1", at: 0, frames: 88200 } }, { op: "clip.create", id: "c2", track: "t2", fields: { src: "s2", at: 0, frames: 88200 } }], { random: Math.random }).model;
  const files = async (id) => (id === "s1" ? { mime: "audio/wav", name: "a.wav", bytes: wav(44100, 88200) } : null);
  rt = createSoundRuntime();
  const problems = [];
  rt.onProblem((p) => problems.push([p.code, p.source || p.track || ""].join(" ")));
  const files2 = compilePlan(song);
  await rt.load(files2, files);
  await rt.start(0);
  await wait(700);
  out.file = Math.round(loud(rt));
  out.missing = [...problems];
  const { channels } = await rt.renderOffline(files2);
  let ups = 0;
  for (let i = 1; i < 48000; i++) if (channels[0][i - 1] <= 0 && channels[0][i] > 0) ups++;
  out.exported = [channels[0].length, ups];
  rt.dispose();
  return out;
};

export const journeys = [
  journey("worklet", "worklet"),
  journey("worker", "worker"),
  journey("page", "worker"),
  {
    name: "sound-engine-trouble",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(tap);
      await j.click({ x: 640, y: 400 });
      const r = await j.eval(trouble);
      if (process.env.SOUND_EVIDENCE) console.log(JSON.stringify(r));
      j.equal(r.pads.length, 8, "every pad sounded");
      j.equal([r.inLoop, r.muted < -200], [true, true], "the loop turns, a muted track is silent");
      j.equal(r.fallback, ["worker", true, true], "without the AudioWorklet the worker plays");
      j.equal([r.file, r.missing], [-6, ["missing-source s2"]], "one file plays, the other one is named once");
      // a second begins and ends at a crossing, so one more or less is the same tone
      j.equal([r.exported[0], Math.abs(r.exported[1] - 441) <= 1], [96000, true], "a file of 44.1 kHz keeps its pitch");
    },
  },
  {
    // cold, the first note needs 0.6 to 1.5 seconds: the engine is loaded and the audio device opened. So both happen
    // when a song is opened, and the first touch of a pad answers like every other one
    name: "sound-engine-first-touch",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(tap);
      await j.eval(() => window.openfini.setStudio("sound"));
      await j.until(() => document.querySelectorAll(".of-sound-start__card").length === 3, "the start screen");
      await j.click('[data-start="beat"]');
      await j.until(() => window.lastTap?.blocks.length > 200, "the audio device to run before anything was played");
      const ms = await j.eval(async () => {
        const at = window.lastTap.blocks.length;
        const t = performance.now();
        window.openfini.soundUI.runtime.trigger("t1", 38, 110)();
        while (!window.lastTap.blocks.slice(at).some(([l]) => l.some((x) => Math.abs(x) > 1e-4))) await new Promise((r) => setTimeout(r, 1));
        return Math.round(performance.now() - t);
      });
      if (process.env.SOUND_EVIDENCE) console.log(`first touch: ${ms} ms`);
      j.ok(ms < 400, `the first note was heard after ${ms} ms`);
    },
  },
  {
    // a song that is restored at the start: nobody has clicked yet, so the device opens with the first touch of a pad
    name: "sound-engine-first-gesture",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(async () => void (await (await import("/src/sound/index.js")).newSound(window.openfini, { start: "beat" })));
      await j.until(() => !!window.openfini.soundUI, "the song");
      await new Promise((r) => setTimeout(r, 3500)); // the engine loads without a gesture
      await j.eval(() =>
        window.addEventListener("pointerdown", async () => {
          const t = performance.now();
          const { runtime } = window.openfini.soundUI;
          runtime.trigger("t1", 38, 110)();
          while (!(runtime.meters().tracks.t1?.peak[0] > -60) && performance.now() - t < 5000) await new Promise((r) => setTimeout(r, 1));
          window.firstNote = Math.round(performance.now() - t);
        }, { once: true }),
      );
      await j.click(".of-sound-tracks");
      await j.until(() => window.firstNote > 0, "the note", 8000);
      const ms = await j.eval(() => window.firstNote);
      if (process.env.SOUND_EVIDENCE) console.log(`first gesture: ${ms} ms`);
      j.ok(ms < 1000, `the first note was heard after ${ms} ms`);
    },
  },
];
