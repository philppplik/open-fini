// Exports: renders a plan without an audio device, faster than it plays. Used by worker.js and by Node.js.
import { encodePlan } from "../../engine/sound/plan-bin.js";
import { CHUNK, neededChunks } from "./chunks.js";
import { BLOCK, WasmEngine, hashId } from "./wasm.js";

const AHEAD = 4 * CHUNK; // frames for which recordings are fetched at a time

/**
 * renderPlan(code, plan, { from, to, pcm, onProgress, signal }) → { rate, channels: [left, right], missing: [source ids] }.
 * `pcm(id, index)` gives a piece of a source (planarChunk) or null. The first frame is `from` exactly: the delay of
 * the effects is taken off.
 */
export async function renderPlan(code, plan, { from = plan.from, to = plan.to, pcm = async () => null, onProgress = null, signal = null } = {}) {
  const engine = new WasmEngine(code);
  const error = engine.load(encodePlan(plan));
  if (error) throw new Error(error.message);
  const length = Math.max(0, to - from);
  const channels = [new Float32Array(length), new Float32Array(length)];
  const held = new Map();
  const missing = new Set();
  const skip = engine.latency;
  engine.start(from, null);
  let next = from; // recordings are here up to this frame
  for (let at = -skip; at < length; at += BLOCK) {
    if (engine.position + BLOCK > next) {
      if (signal?.aborted) throw new DOMException("The export was stopped.", "AbortError");
      onProgress?.(Math.max(0, at) / length);
      const need = neededChunks(plan, next, next + AHEAD);
      for (const [key, c] of held) if (!need.has(key)) held.delete(key), engine.dropChunk(hashId(plan.sources[c.source].id), c.index);
      for (const [key, c] of need) {
        if (held.has(key)) continue;
        const { id } = plan.sources[c.source];
        const data = missing.has(id) ? null : await pcm(id, c.index);
        if (data) engine.putChunk(hashId(id), c.index, data), held.set(key, c);
        else missing.add(id);
      }
      next += AHEAD;
    }
    const x = engine.process();
    const a = Math.max(0, -at);
    const b = Math.min(BLOCK, length - at);
    if (b > a) {
      channels[0].set(x.subarray(a, b), at + a);
      channels[1].set(x.subarray(BLOCK + a, BLOCK + b), at + a);
    }
  }
  onProgress?.(1);
  return { rate: plan.rate, channels, missing: [...missing] };
}
