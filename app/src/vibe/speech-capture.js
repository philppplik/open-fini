// Records utterances from the microphone as 16 kHz mono PCM for batch speech-to-text engines (the `transcribe`
// shape of an `stt` engine, platform/engines.js). Lazy: loaded only when such an engine is used. The audio stays in memory
// and goes only to the chosen engine.
//
//   resampleMono(chunks, inRate, outRate = 16000) -> Float32Array      (pure, tested)
//   rms(samples) -> number                                              (pure, tested)
//   createEndpointer({ ... }) -> { push(level, ms) -> "listening" | "speaking" | "pause" | "done", spoke }   (pure, tested)
//   recordUtterances({ ... }) -> Promise<void>                          microphone (browser)

export const CAPTURE = Object.freeze({ rate: 16000, maxMs: 30_000, startTimeoutMs: 8000, threshold: 0.012, pauseMs: 600, silenceMs: 1200, longestMs: 2200, before: 500, settleMs: 400 });

/** Concatenates Float32 chunks and resamples them linearly to `outRate`. */
export function resampleMono(chunks, inRate, outRate = CAPTURE.rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const src = new Float32Array(n);
  let o = 0;
  for (const c of chunks) {
    src.set(c, o);
    o += c.length;
  }
  if (inRate === outRate || !n) return src;
  const len = Math.max(1, Math.floor((n * outRate) / inRate));
  const out = new Float32Array(len);
  const step = inRate / outRate;
  for (let i = 0; i < len; i++) {
    const x = i * step;
    const i0 = Math.floor(x);
    const i1 = Math.min(n - 1, i0 + 1);
    const f = x - i0;
    out[i] = src[i0] * (1 - f) + src[i1] * f;
  }
  return out;
}

export function rms(samples) {
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
  return samples.length ? Math.sqrt(s / samples.length) : 0;
}

/**
 * Decides when an utterance is over. "listening" until the level first exceeds the threshold, then "speaking".
 *
 * There is no fixed silence after which people are cut off:
 *   - After `pauseMs` of silence it says "pause", once per pause. Whoever listens may end there when what was said is already
 *     a whole command (listenLocal in speech-runtime.js).
 *   - Otherwise it waits: `silenceMs`, and longer for somebody who pauses inside a sentence, 1.5 times the longest pause so
 *     far plus 300 ms, at most `longestMs`. Then "done".
 * The first `settleMs` belong to the click on the button or key that opened the microphone: only sound that goes on after
 * them is speech.
 * "done" also after `maxMs` in total, or when nobody spoke within `startTimeoutMs`.
 */
export function createEndpointer({ threshold, pauseMs, silenceMs, longestMs, maxMs, startTimeoutMs, settleMs } = {}) {
  const c = { ...CAPTURE, ...Object.fromEntries(Object.entries({ threshold, pauseMs, silenceMs, longestMs, maxMs, startTimeoutMs, settleMs }).filter(([, v]) => v != null)) };
  let t = 0;
  let quiet = 0;
  let longest = 0; // pause inside this utterance
  let spoke = false;
  return {
    get spoke() {
      return spoke;
    },
    push(level, ms) {
      t += ms;
      const before = quiet;
      if (level >= c.threshold && (spoke || t > c.settleMs)) {
        if (spoke) longest = Math.max(longest, quiet);
        spoke = true;
        quiet = 0;
      } else quiet += ms;
      if (t >= c.maxMs || (!spoke && t >= c.startTimeoutMs)) return "done";
      if (!spoke) return "listening";
      if (quiet >= Math.min(c.longestMs, Math.max(c.silenceMs, longest * 1.5 + 300))) return "done";
      return before < c.pauseMs && quiet >= c.pauseMs ? "pause" : "speaking";
    },
  };
}

/**
 * Records one utterance (`once`) or one after the other with an open microphone, until nobody speaks for a while.
 * `onPause(pcm)` gets what was said so far at a pause; when it resolves to true and the person is still silent, the utterance
 * ends there. `onUtterance(pcm)` gets the whole one. `signal` ends at once and drops what was not handed over;
 * `finish` (a signal too) hands over what was said and ends.
 */
export async function recordUtterances({ signal, finish, once = true, onPause, onUtterance }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot record from the microphone.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).catch((e) => {
    const code = { NotAllowedError: "not-allowed", NotFoundError: "audio-capture" }[e?.name];
    throw Object.assign(new Error(code === "not-allowed" ? "Microphone access was denied." : `The microphone could not be opened (${e?.message || e}).`), { code });
  });
  const ctx = new AudioContext();
  let node = null;
  try {
    if (signal?.aborted || finish?.aborted) return;
    const source = ctx.createMediaStreamSource(stream);
    // ScriptProcessorNode is deprecated but universally available and needs no extra worklet file
    node = ctx.createScriptProcessor(2048, 1, 1);
    await new Promise((resolve, reject) => {
      let chunks = [];
      let end = createEndpointer();
      let at = 0; // counts utterances and the pauses in them, so that a late answer about an old pause ends nothing
      let silent = false;
      const sound = () => resampleMono(chunks, ctx.sampleRate);
      const over = () => {
        const spoke = end.spoke;
        if (spoke) onUtterance(sound());
        chunks = [];
        end = createEndpointer();
        at++;
        silent = false;
        if (once || !spoke) resolve();
      };
      signal?.addEventListener("abort", () => resolve(), { once: true });
      finish?.addEventListener("abort", () => (over(), resolve()), { once: true });
      node.onaudioprocess = (e) => {
        if (signal?.aborted || finish?.aborted) return;
        const data = new Float32Array(e.inputBuffer.getChannelData(0));
        const ms = (data.length / ctx.sampleRate) * 1000;
        chunks.push(data);
        const level = rms(data);
        const state = end.push(level, ms);
        // before somebody speaks only the last moment is kept: a soft beginning belongs to the word
        if (state === "listening") return void (chunks.length * ms > CAPTURE.before && chunks.shift());
        if (level >= CAPTURE.threshold && silent) (silent = false), at++;
        if (state === "done") return over();
        if (state !== "pause") return;
        silent = true;
        const asked = at;
        onPause?.(sound()).then((whole) => whole && silent && asked === at && !signal?.aborted && !finish?.aborted && over(), () => {});
      };
      source.connect(node);
      node.connect(ctx.destination);
      ctx.resume().catch(reject);
    });
  } finally {
    if (node) (node.onaudioprocess = null), node.disconnect();
    for (const tr of stream.getTracks()) tr.stop();
    ctx.close().catch(() => {});
  }
}
