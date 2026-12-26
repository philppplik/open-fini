// The engine on the audio thread. Loaded with audioWorklet.addModule(); scripts/build.mjs bundles it in place.
import { createHost } from "./host.js";
import { BLOCK } from "./wasm.js";

/* global AudioWorkletProcessor, registerProcessor, currentFrame, sampleRate */
const clock = globalThis.performance ? () => performance.now() : () => Date.now();

class SoundProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.alive = true;
    this.busy = 0;
    this.blocks = 0;
    this.host = createHost(processorOptions.code, (m) => this.port.postMessage(m), sampleRate);
    this.port.onmessage = ({ data }) => {
      if (data.t === "close") this.alive = false;
      else this.host.handle(data);
    };
  }

  process(_inputs, [out]) {
    const before = clock();
    const n = out[0].length;
    for (let at = 0; at + BLOCK <= n; at += BLOCK) {
      const x = this.host.block(currentFrame + at);
      if (!x) break;
      // subarray() would make garbage in every block
      const [l, r] = out;
      for (let i = 0; i < BLOCK; i++) {
        l[at + i] = x[i];
        if (r) r[at + i] = x[BLOCK + i];
      }
    }
    // the clock is coarse, but over two seconds its errors cancel out
    this.busy += clock() - before;
    this.blocks += n;
    if (this.blocks >= 2 * sampleRate) {
      const load = (this.busy * sampleRate) / (this.blocks * 1000);
      this.port.postMessage({ t: "load", load });
      this.busy = this.blocks = 0;
    }
    return this.alive;
  }
}
registerProcessor("openfini-sound", SoundProcessor);
