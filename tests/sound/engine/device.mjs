// An audio device for Node.js: AudioContext and AudioWorkletNode with the real engine behind them, moved by hand.
//   const d = fakeDevice(t); … d.play(seconds) → the frames that were heard: [left, right]
//   d.held = []  keeps what the engine says instead of delivering it, until d.deliver(list?) does
//   d.skip       frames the audio clock runs on without the engine, once: a drop-out of the device
//   d.contexts   every context that was opened      d.dead = true   the clock stands still although it says "running"
import { createHost } from "../../../app/src/platform/sound/host.js";
import { wasm } from "./all.mjs";

const BLOCK = 128;
export const tick = (ms = 0) => new Promise((r) => (ms ? setTimeout(r, ms) : setImmediate(r)));

/** Timers and performance.now() that only move when `run(seconds)` is called; the audio clock moves with them. */
export function fakeTime(t, d) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  let now = 1000;
  let ids = 0;
  const timers = new Map();
  const add = (every) => (fn, ms = 0) => {
    const id = { n: ++ids, unref() {}, [Symbol.toPrimitive]: () => ids };
    timers.set(id, { fn, at: now + ms, every: every ? Math.max(1, ms) : 0 });
    return id;
  };
  const drop = (id) => void timers.delete(id);
  Object.assign(globalThis, { setTimeout: add(false), setInterval: add(true), clearTimeout: drop, clearInterval: drop });
  Object.defineProperty(performance, "now", { value: () => now, configurable: true });
  t.after(() => (Object.assign(globalThis, real), delete performance.now));
  return async function run(seconds) {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      if (d.contexts.length) await d.play(0.1);
      now += 100;
      for (const [id, x] of [...timers]) if (timers.has(id) && x.at <= now) (x.every ? (x.at += x.every) : timers.delete(id)), x.fn();
      for (let k = 0; k < 8; k++) await tick();
    }
  };
}

export function fakeDevice(t, { allowed = true } = {}) {
  const code = wasm();
  const d = { contexts: [], dead: false, allowed, broken: false, fail: null, held: null, skip: 0 };
  d.deliver = (list = d.held) => ((d.held = null), list.forEach((send) => send()));
  class FakeContext {
    constructor({ sampleRate }) {
      if (d.fail) throw d.fail;
      Object.assign(this, { sampleRate, state: "suspended", frame: 0, outputLatency: 0, nodes: [], audioWorklet: { addModule: async () => {} } });
      d.contexts.push(this);
    }
    get currentTime() {
      return this.frame / this.sampleRate;
    }
    #become(state) {
      if (this.state === state) return;
      this.state = state;
      this.onstatechange?.();
    }
    async resume() {
      if (d.allowed && this.state !== "closed") this.#become("running");
      else return new Promise(() => {});
    }
    async suspend() {
      this.#become("suspended");
    }
    async close() {
      this.#become("closed");
    }
    interrupt() {
      this.#become("suspended");
    }
  }
  class FakeNode {
    constructor(ctx) {
      this.ctx = ctx;
      const port = (this.port = { onmessage: null, postMessage: (m) => m.t !== "close" && this.host.handle(m) });
      this.host = createHost(code, (data) => {
        const send = () => port.onmessage?.({ data });
        if (d.held) d.held.push(Object.assign(send, { data }));
        else queueMicrotask(send);
      }, ctx.sampleRate);
    }
    connect() {
      this.ctx.nodes.push(this);
    }
    disconnect() {
      this.ctx.nodes.length = 0;
    }
  }
  const before = { AudioContext: globalThis.AudioContext, AudioWorkletNode: globalThis.AudioWorkletNode, fetch: globalThis.fetch };
  globalThis.AudioContext = FakeContext;
  globalThis.AudioWorkletNode = FakeNode;
  globalThis.fetch = async () => (d.broken ? Promise.reject(new TypeError("Failed to fetch")) : { ok: true, arrayBuffer: async () => code });
  t.after(() => Object.assign(globalThis, before));
  /** Moves the audio clock on. The page gets its messages every few blocks, as in a browser. */
  d.play = async (seconds, { every = 24 } = {}) => {
    const ctx = d.contexts.at(-1);
    const blocks = Math.round((seconds * ctx.sampleRate) / BLOCK);
    const out = [new Float32Array(blocks * BLOCK), new Float32Array(blocks * BLOCK)];
    for (let i = 0; i < blocks; i++) {
      if (d.dead || ctx.state !== "running") break;
      const x = ctx.nodes[0]?.host.block(ctx.frame);
      ctx.frame += BLOCK + d.skip;
      d.skip = 0;
      if (x) out[0].set(x.subarray(0, BLOCK), i * BLOCK), out[1].set(x.subarray(BLOCK), i * BLOCK);
      if (i % every === every - 1) await tick();
    }
    await tick();
    return out;
  };
  return d;
}
