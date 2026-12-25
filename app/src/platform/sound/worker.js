// The engine in a worker: exports, and playing where the browser has no working AudioWorklet (stream.js).
import { createHost } from "./host.js";
import { BLOCK } from "./wasm.js";
import { renderPlan } from "./render.js";

let host = null;
let frame = 0;
let rendering = null;
const asked = new Map(); // "source/index" → resolve

self.onmessage = async ({ data: m }) => {
  if (m.t === "open") {
    host = createHost(m.code, (x) => self.postMessage(x), m.rate);
    return self.postMessage({ t: "open" });
  }
  if (m.t === "pull") {
    const channels = [new Float32Array(m.frames), new Float32Array(m.frames)];
    for (let at = 0; at < m.frames; at += BLOCK, frame += BLOCK) {
      const x = host.block(frame);
      if (!x) continue;
      channels[0].set(x.subarray(0, BLOCK), at);
      channels[1].set(x.subarray(BLOCK), at);
    }
    return self.postMessage({ t: "sound", channels }, channels.map((c) => c.buffer));
  }
  if (m.t === "pcm") {
    const done = asked.get(m.key);
    asked.delete(m.key);
    if (typeof done === "function") done(m.data);
    return;
  }
  if (m.t === "abort") return rendering?.abort();
  if (m.t === "render") {
    rendering = new AbortController();
    try {
      const pcm = (id, index) =>
        new Promise((done) => {
          const key = `${index}/${id}`;
          asked.set(key, done);
          self.postMessage({ t: "need", key, id, index });
        });
      const res = await renderPlan(m.code, m.plan, { from: m.from, to: m.to, pcm, signal: rendering.signal, onProgress: (part) => self.postMessage({ t: "progress", part }) });
      return self.postMessage({ t: "rendered", ...res }, res.channels.map((c) => c.buffer));
    } catch (err) {
      return self.postMessage({ t: "failed", message: err.message });
    }
  }
  host?.handle(m);
};
