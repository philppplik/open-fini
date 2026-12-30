// The Rust engine (engines/wasm/of-sound-wasm) as an object. Runs in an AudioWorklet, a worker, the page and Node.js, so
// it uses nothing but WebAssembly. Positions are frames of the song.
export const BLOCK = 128;

/** Not for the audio thread, which has no TextEncoder. The hash the engine finds sources and tracks by (FNV-1a over the UTF-8 bytes of an id). */
export function hashId(id) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(id)) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}

export class WasmEngine {
  #x;
  #view = null;

  /** `code`: the bytes of of-sound.wasm or a WebAssembly.Module. */
  constructor(code) {
    const module = code instanceof WebAssembly.Module ? code : new WebAssembly.Module(code);
    this.#x = new WebAssembly.Instance(module, {}).exports;
  }

  #input(bytes) {
    const at = this.#x.of_input(bytes.byteLength);
    if (!at) throw new Error("The sound is too large for the engine.");
    new Uint8Array(this.#x.memory.buffer, at, bytes.byteLength).set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  }

  /** null, or { code, message }: 1 damaged, 2 too new, 3 over a limit, 4 a patch that does not fit. */
  #result(code) {
    if (code === 0) return null;
    const x = this.#x;
    const text = code < 0 ? "no song is loaded" : String.fromCharCode(...new Uint8Array(x.memory.buffer, x.of_message(), x.of_message_length()));
    return { code, message: `The song cannot be played: ${text}.` };
  }

  load(plan) {
    this.#input(plan);
    return this.#result(this.#x.of_load());
  }
  patch(plan) {
    this.#input(plan);
    return this.#result(this.#x.of_patch());
  }
  /** `data`: the frames of the left side, then those of the right one. False when the song does not use the source. */
  putChunk(source, index, data) {
    this.#input(data);
    return this.#x.of_put_chunk(source, index) === 1;
  }
  dropChunk(source, index) {
    this.#x.of_drop_chunk(source, index);
  }
  start(at, loop) {
    this.#x.of_start(at, loop ? loop[0] : 0, loop ? loop[1] : 0);
  }
  /** Another loop while the song goes on. `inside`: a playhead outside of it moves in. */
  loop(loop, inside = true) {
    this.#x.of_loop(loop ? loop[0] : 0, loop ? loop[1] : 0, inside ? 1 : 0);
  }
  stop() {
    this.#x.of_stop();
  }
  reset() {
    this.#x.of_reset();
  }
  get position() {
    return this.#x.of_position();
  }
  get latency() {
    return this.#x.of_latency();
  }
  trigger(track, note, velocity) {
    return this.#x.of_trigger(track, note, velocity);
  }
  release(live) {
    this.#x.of_release(live);
  }

  /** The next 128 frames: a view of 256 numbers, left then right, valid until the next call. */
  process() {
    const at = this.#x.of_process();
    const buffer = this.#x.memory.buffer;
    if (this.#view?.buffer !== buffer || this.#view.byteOffset !== at) this.#view = new Float32Array(buffer, at, 2 * BLOCK);
    return this.#view;
  }

  /** A copy of the meters, in the order of_meters() describes. */
  meters() {
    const at = this.#x.of_meters();
    if (!at) return null;
    const head = new Float32Array(this.#x.memory.buffer, at, 8);
    return new Float32Array(this.#x.memory.buffer, at, 8 + 2 * head[0] + head[1]).slice();
  }

  /** [problem, index of the node], or null. */
  problem() {
    const at = this.#x.of_problem();
    return at ? [...new Uint32Array(this.#x.memory.buffer, at, 2)] : null;
  }
}
